/*
 * Freezing a store cart for payment.
 *
 * openStoreCheckout re-checks the cart against live data under row locks, then
 * records quantities, prices and the split that the order will be built from.
 * No Stripe calls here: the action in app/s/[store] owns those.
 */

import { and, asc, eq, inArray } from "drizzle-orm";

import { db } from "@/lib/db/client";
import { newId } from "@/lib/db/id";
import {
  cartItems,
  carts,
  storeCheckoutLines,
  storeCheckouts,
  storeProducts,
  stores,
  type Store,
  type StoreCheckout,
  type StoreProduct,
} from "@/drizzle/schema";
import { heldUnits, unitsAvailable } from "@/lib/stores/availability";
import { lineProcessingFees } from "@/lib/stores/economics";

/** Stripe's minimum session lifetime is 30 minutes from its own clock. */
export const STRIPE_SESSION_MINUTES = 31;
/** The hold outlasts the session, so a payment made in its last seconds still
 *  finds its units reserved. */
const HOLD_MINUTES = STRIPE_SESSION_MINUTES + 10;

export type CheckoutProblem =
  | "empty"
  | "store_closed"
  | "unavailable"
  | "sold_out"
  | "price_changed";

export type OpenCheckoutResult =
  | {
      ok: true;
      checkoutId: string;
      store: Store;
      lines: Array<{ product: StoreProduct; quantity: number }>;
    }
  | { ok: false; problem: CheckoutProblem };

export async function openStoreCheckout(cartId: string): Promise<OpenCheckoutResult> {
  return db.transaction(async (tx): Promise<OpenCheckoutResult> => {
    const [cart] = await tx
      .select()
      .from(carts)
      .where(and(eq(carts.id, cartId), eq(carts.status, "open")))
      .for("update");
    if (!cart?.storeId) return { ok: false, problem: "empty" };

    const [store] = await tx.select().from(stores).where(eq(stores.id, cart.storeId));
    if (store?.status !== "live") return { ok: false, problem: "store_closed" };

    const items = await tx.select().from(cartItems).where(eq(cartItems.cartId, cartId));
    const productIds = items.flatMap((i) => (i.storeProductId ? [i.storeProductId] : []));
    if (productIds.length === 0) return { ok: false, problem: "empty" };

    // Locked in id order here and in order conversion, so two checkouts for the
    // same products queue instead of deadlocking.
    const locked = await tx
      .select()
      .from(storeProducts)
      .where(and(inArray(storeProducts.id, productIds), eq(storeProducts.storeId, store.id)))
      .orderBy(asc(storeProducts.id))
      .for("update");
    const byId = new Map(locked.map((p) => [p.id, p]));
    const held = await heldUnits(tx, productIds);

    // Summed per product: two quick "add" clicks can leave two rows for one.
    const wanted = new Map<string, number>();
    let priceChanged = false;
    for (const item of items) {
      const product = byId.get(item.storeProductId ?? "");
      if (product?.status !== "active") return { ok: false, problem: "unavailable" };
      wanted.set(product.id, (wanted.get(product.id) ?? 0) + item.quantity);
      if (item.unitPriceCents !== product.retailPriceCents) {
        priceChanged = true;
        await tx
          .update(cartItems)
          .set({ unitPriceCents: product.retailPriceCents })
          .where(eq(cartItems.id, item.id));
      }
    }
    const lines = locked.map((product) => ({
      product,
      quantity: wanted.get(product.id) ?? 0,
    }));
    for (const { product, quantity } of lines) {
      const available = unitsAvailable(product, held.get(product.id) ?? 0);
      if (available !== null && quantity > available) {
        return { ok: false, problem: "sold_out" };
      }
    }
    // Show the buyer the new price in the cart before they see it on Stripe.
    if (priceChanged) return { ok: false, problem: "price_changed" };

    const checkoutId = newId();
    await tx.insert(storeCheckouts).values({
      id: checkoutId,
      storeId: store.id,
      cartId,
      expiresAt: new Date(Date.now() + HOLD_MINUTES * 60_000),
    });
    const fees = lineProcessingFees(
      lines.map((l) => ({ ...l.product, quantity: l.quantity })),
      store.processingFeeShareBps,
    );
    await tx.insert(storeCheckoutLines).values(
      lines.map((l, i) => ({
        id: newId(),
        checkoutId,
        storeProductId: l.product.id,
        quantity: l.quantity,
        retailPriceCents: l.product.retailPriceCents,
        producerPayoutCents: l.product.producerPayoutCents,
        platformFeeCents: l.product.platformFeeCents,
        processingFeeCents: fees[i] ?? 0,
      })),
    );
    return { ok: true, checkoutId, store, lines };
  });
}

export async function openCheckoutsForCart(cartId: string): Promise<StoreCheckout[]> {
  return db
    .select()
    .from(storeCheckouts)
    .where(and(eq(storeCheckouts.cartId, cartId), eq(storeCheckouts.status, "open")));
}

export async function attachStripeSession(checkoutId: string, sessionId: string): Promise<void> {
  await db
    .update(storeCheckouts)
    .set({ stripeCheckoutSessionId: sessionId })
    .where(eq(storeCheckouts.id, checkoutId));
}

/** Release a checkout's holds. A completed checkout is left alone. */
export async function expireStoreCheckout(checkoutId: string): Promise<void> {
  await db
    .update(storeCheckouts)
    .set({ status: "expired" })
    .where(and(eq(storeCheckouts.id, checkoutId), eq(storeCheckouts.status, "open")));
}
