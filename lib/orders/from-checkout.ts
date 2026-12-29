/*
 * Converts a Stripe checkout.session.completed event into a paid order row +
 * order_items with full snapshots. Called from the Stripe webhook handler.
 *
 * Idempotency: order rows are uniqued on stripe_payment_intent_id, so a
 * duplicated webhook delivery becomes a no-op via ON CONFLICT.
 *
 * Snapshotting: copies product, variant, and design_draft state into the
 * order_item rows so the rest of the system can't drift them.
 */

import type Stripe from "stripe";
import { and, eq } from "drizzle-orm";

import { db } from "@/lib/db/client";
import { newId } from "@/lib/db/id";
import {
  cartItems,
  carts,
  designDrafts,
  orderItems,
  orders,
  productVariants,
  products,
} from "@/drizzle/schema";
import { createJob } from "@/lib/jobs/transitions";
import {
  announceOrderPaid,
  ensureCustomer,
  findOrderIdByPaymentIntent,
  newTrackingToken,
  nextOrderNumber,
  paymentIntentId,
  shippingAddressFrom,
} from "@/lib/orders/shared";

export async function createOrderFromCheckoutSession(
  cs: Stripe.Checkout.Session,
): Promise<string | null> {
  const cartId = cs.metadata?.cartId;
  if (!cartId) return null;

  // Hydrate cart contents.
  const lines = await db
    .select({
      item: cartItems,
      product: products,
      variant: productVariants,
      draft: designDrafts,
    })
    .from(cartItems)
    .innerJoin(productVariants, eq(productVariants.id, cartItems.productVariantId))
    .innerJoin(products, eq(products.id, productVariants.productId))
    .leftJoin(designDrafts, eq(designDrafts.id, cartItems.designDraftId))
    .where(eq(cartItems.cartId, cartId));

  if (lines.length === 0) return null;

  const email = cs.customer_details?.email ?? cs.customer_email ?? null;
  const displayName = cs.customer_details?.name ?? null;
  if (!email) {
    console.warn("[orders] checkout session has no customer email", cs.id);
    return null;
  }

  const customerId = await ensureCustomer(email, displayName);

  const orderNumber = await nextOrderNumber();
  const orderId = newId();
  const subtotalCents = cs.amount_subtotal ?? 0;
  const taxCents = cs.total_details?.amount_tax ?? 0;
  const shippingCents = cs.total_details?.amount_shipping ?? 0;
  const totalCents = cs.amount_total ?? subtotalCents + taxCents + shippingCents;

  // Order creation is transactional: the order row, its items, draft-status
  // updates, and cart conversion commit together or not at all. Without it, a
  // mid-loop failure would leave a paid order with partial items and an
  // un-converted cart. ON CONFLICT DO NOTHING on the unique
  // stripe_payment_intent_id index makes a duplicate webhook delivery a no-op;
  // an order_number collision (TOCTOU on nextOrderNumber) throws, rolls the
  // whole order back, and Stripe's retry recomputes a fresh number.
  const paidAt = new Date();
  const resolvedOrderId = await db.transaction(async (tx) => {
    const inserted = await tx
      .insert(orders)
      .values({
        id: orderId,
        customerId,
        orderNumber,
        trackingToken: newTrackingToken(),
        status: "paid",
        subtotalCents,
        taxCents,
        shippingCents,
        totalCents,
        stripePaymentIntentId: paymentIntentId(cs),
        stripeCheckoutSessionId: cs.id,
        shippingAddress: shippingAddressFrom(cs),
        billingAddress: null,
        placedAt: paidAt,
        paidAt,
      })
      .onConflictDoNothing({ target: orders.stripePaymentIntentId })
      .returning({ id: orders.id });

    const oid = inserted[0]?.id;
    // Duplicate webhook — order already exists; commit the empty txn.
    if (!oid) return findOrderIdByPaymentIntent(tx, paymentIntentId(cs));

    for (const line of lines) {
      const unitPriceCents = line.item.unitPriceCents;
      const lineTotalCents = unitPriceCents * line.item.quantity;
      const orderItemId = newId();
      await tx.insert(orderItems).values({
        id: orderItemId,
        orderId: oid,
        productVariantId: line.variant.id,
        quantity: line.item.quantity,
        unitPriceCents,
        lineTotalCents,
        productSnapshot: {
          name: line.product.name,
          slug: line.product.slug,
          category: line.product.category,
          decorationMethod: line.product.decorationMethod,
          sku: line.variant.sku,
          variantName: line.variant.name,
          attributes: line.variant.attributes,
          dimensionsMm: line.variant.dimensionsMm,
          weightGrams: line.variant.weightGrams,
        },
        customizationSnapshot: line.draft?.designState ?? null,
      });
      await createJob(tx, {
        orderItemId,
        payoutCents: null,
        paidAt,
        leadTimeDays: line.product.leadTimeDays,
      });

      if (line.draft) {
        await tx
          .update(designDrafts)
          .set({ status: "converted_to_order" })
          .where(eq(designDrafts.id, line.draft.id));
      }
    }

    await tx
      .update(carts)
      .set({ status: "converted", updatedAt: new Date() })
      .where(and(eq(carts.id, cartId), eq(carts.status, "open")));

    return oid;
  });

  if (!resolvedOrderId) return null;

  // Fan out only after the order is durably committed, so a rolled-back order
  // never triggers print-file generation or the confirmation email.
  await announceOrderPaid(resolvedOrderId);

  return resolvedOrderId;
}
