/*
 * Converts a paid store checkout into an order.
 *
 * Reads the frozen store_checkout rows, never the cart. In one transaction:
 * the order and its items, edition serials or stock, the ledger posting, and
 * the checkout and cart status. The order is always recorded, even if a limit
 * was somehow exceeded, because the buyer has already paid; that case is
 * flagged in the order's internal notes for the operator.
 */

import type Stripe from "stripe";
import { and, asc, eq, inArray } from "drizzle-orm";

import { db } from "@/lib/db/client";
import { newId } from "@/lib/db/id";
import {
  carts,
  editionSerials,
  orderItems,
  orders,
  productVariants,
  products,
  storeCheckoutLines,
  storeCheckouts,
  storeProducts,
} from "@/drizzle/schema";
import { createJob } from "@/lib/jobs/transitions";
import { postLedgerTransaction, salePosting } from "@/lib/ledger/post";
import {
  announceOrderPaid,
  ensureCustomer,
  findOrderIdByPaymentIntent,
  newTrackingToken,
  nextOrderNumber,
  paymentIntentId,
  shippingAddressFrom,
} from "@/lib/orders/shared";
import { lineStoreCreditCents } from "@/lib/stores/economics";

export async function createOrderFromStoreCheckout(
  cs: Stripe.Checkout.Session,
): Promise<string | null> {
  const orderId = await recordStoreOrder(cs);
  // After commit, so a rolled-back order never sends email or print files.
  if (orderId) await announceOrderPaid(orderId);
  return orderId;
}

export async function recordStoreOrder(
  cs: Stripe.Checkout.Session,
): Promise<string | null> {
  const checkoutId = cs.metadata?.storeCheckoutId;
  if (!checkoutId) return null;
  if (cs.payment_status !== "paid") {
    throw new Error(`Store checkout ${checkoutId} completed but is ${cs.payment_status}`);
  }
  const intentId = paymentIntentId(cs);
  const email = cs.customer_details?.email ?? cs.customer_email;
  if (!intentId || !email) {
    throw new Error(`Store checkout ${checkoutId} is paid but has no payment intent or email`);
  }

  const customerId = await ensureCustomer(email, cs.customer_details?.name ?? null);
  const orderNumber = await nextOrderNumber();
  const taxCents = cs.total_details?.amount_tax ?? 0;
  const shippingCents = cs.total_details?.amount_shipping ?? 0;

  return db.transaction(async (tx) => {
    const [checkout] = await tx
      .select()
      .from(storeCheckouts)
      .where(eq(storeCheckouts.id, checkoutId))
      .for("update");
    if (!checkout) throw new Error(`Store checkout ${checkoutId} not found`);
    // Redelivered webhook: hand back the order it already made.
    if (checkout.status === "completed") {
      return findOrderIdByPaymentIntent(tx, intentId);
    }

    const lines = await tx
      .select()
      .from(storeCheckoutLines)
      .where(eq(storeCheckoutLines.checkoutId, checkoutId));
    const locked = await tx
      .select()
      .from(storeProducts)
      .where(inArray(storeProducts.id, lines.map((l) => l.storeProductId)))
      .orderBy(asc(storeProducts.id))
      .for("update");
    const byId = new Map(locked.map((p) => [p.id, p]));
    const blanks = await tx
      .select({ variant: productVariants, product: products })
      .from(productVariants)
      .innerJoin(products, eq(products.id, productVariants.productId))
      .where(inArray(productVariants.id, locked.map((p) => p.productVariantId)));
    const blankById = new Map(blanks.map((b) => [b.variant.id, b]));

    const subtotalCents = lines.reduce((a, l) => a + l.retailPriceCents * l.quantity, 0);
    const orderId = newId();
    const now = new Date();
    await tx.insert(orders).values({
      id: orderId,
      customerId,
      orderNumber,
      trackingToken: newTrackingToken(),
      storeId: checkout.storeId,
      status: "paid",
      subtotalCents,
      taxCents,
      shippingCents,
      totalCents: subtotalCents + taxCents + shippingCents,
      stripePaymentIntentId: intentId,
      stripeCheckoutSessionId: cs.id,
      shippingAddress: shippingAddressFrom(cs),
      billingAddress: null,
      placedAt: now,
      paidAt: now,
    });

    const split = { producer: 0, platform: 0, processing: 0, store: 0 };
    const flags: string[] = [];
    for (const line of lines) {
      const sp = byId.get(line.storeProductId);
      const blank = sp && blankById.get(sp.productVariantId);
      if (!sp || !blank) {
        throw new Error(`Store product ${line.storeProductId} or its blank is missing`);
      }
      const orderItemId = newId();

      const serials: number[] = [];
      if (sp.fulfillmentMode === "limited_edition") {
        for (let n = sp.unitsSold + 1; n <= sp.unitsSold + line.quantity; n++) {
          if (n <= (sp.editionSize ?? 0)) serials.push(n);
        }
        const over = line.quantity - serials.length;
        if (over > 0) flags.push(`${sp.name}: ${over} unit(s) sold past the edition size`);
      }
      const stockLeft = (sp.stockOnHand ?? 0) - line.quantity;
      if (sp.fulfillmentMode === "stocked" && stockLeft < 0) {
        flags.push(`${sp.name}: ${-stockLeft} unit(s) sold past stock on hand`);
      }

      const producerPayoutCents = line.producerPayoutCents * line.quantity;
      const platformFeeCents = line.platformFeeCents * line.quantity;
      const storeCreditCents = lineStoreCreditCents(line, line.processingFeeCents);
      split.producer += producerPayoutCents;
      split.platform += platformFeeCents;
      split.processing += line.processingFeeCents;
      split.store += storeCreditCents;

      await tx.insert(orderItems).values({
        id: orderItemId,
        orderId,
        productVariantId: blank.variant.id,
        storeProductId: sp.id,
        quantity: line.quantity,
        unitPriceCents: line.retailPriceCents,
        lineTotalCents: line.retailPriceCents * line.quantity,
        producerPayoutCents,
        platformFeeCents,
        processingFeeCents: line.processingFeeCents,
        storeCreditCents,
        productSnapshot: {
          name: sp.name,
          slug: sp.slug,
          category: blank.product.category,
          decorationMethod: blank.product.decorationMethod,
          sku: blank.variant.sku,
          variantName: blank.variant.name,
          attributes: blank.variant.attributes,
          dimensionsMm: blank.variant.dimensionsMm,
          weightGrams: blank.variant.weightGrams,
          ...(serials.length > 0 ? { serials, editionSize: sp.editionSize } : {}),
        },
        customizationSnapshot: sp.designSnapshot ?? null,
      });
      await createJob(tx, {
        orderItemId,
        payoutCents: producerPayoutCents,
        paidAt: now,
        leadTimeDays: blank.product.leadTimeDays,
      });
      if (serials.length > 0) {
        await tx.insert(editionSerials).values(
          serials.map((serial) => ({ id: newId(), storeProductId: sp.id, serial, orderItemId })),
        );
      }
      await tx
        .update(storeProducts)
        .set({
          unitsSold: sp.unitsSold + line.quantity,
          ...(sp.fulfillmentMode === "stocked" ? { stockOnHand: Math.max(0, stockLeft) } : {}),
          updatedAt: now,
        })
        .where(eq(storeProducts.id, sp.id));
    }

    // Stripe's own total is the cash side. If it ever disagrees with the frozen
    // lines, the posting is out of balance and the whole order rolls back.
    await postLedgerTransaction(tx, {
      kind: "sale",
      orderId,
      memo: orderNumber,
      actor: "system",
      lines: salePosting({
        storeId: checkout.storeId,
        totalCents: cs.amount_total ?? 0,
        taxCents,
        shippingCents,
        producerPayoutCents: split.producer,
        platformFeeCents: split.platform,
        processingFeeCents: split.processing,
        storeCreditCents: split.store,
      }),
    });

    if (flags.length > 0) {
      await tx
        .update(orders)
        .set({ internalNotes: `OVERSOLD. ${flags.join("; ")}` })
        .where(eq(orders.id, orderId));
    }
    await tx
      .update(storeCheckouts)
      .set({ status: "completed" })
      .where(eq(storeCheckouts.id, checkoutId));
    await tx
      .update(carts)
      .set({ status: "converted", updatedAt: now })
      .where(and(eq(carts.id, checkout.cartId), eq(carts.status, "open")));
    return orderId;
  });
}
