/*
 * Fixtures for the *.db.test.ts files. Import this before anything else that
 * touches the database: it points DATABASE_URL at TEST_DATABASE_URL.
 */

import assert from "node:assert/strict";
import type Stripe from "stripe";

import { db } from "../../lib/db/client";
import { newId } from "../../lib/db/id";
import {
  cartItems,
  carts,
  productVariants,
  products,
  storeProducts,
  stores,
  type StoreProduct,
} from "../../drizzle/schema";
import { openStoreCheckout } from "../../lib/stores/checkout";

const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;

/** For describe(): these suites are skipped without a test database. */
export const needsDatabase = { skip: url ? false : "TEST_DATABASE_URL not set" };

export async function closeDatabase(): Promise<void> {
  await globalThis.__sf_pg__?.end();
}

export async function makeStore(product: Partial<StoreProduct> = {}) {
  const [storeId, productId, variantId, storeProductId] = [newId(), newId(), newId(), newId()];
  await db.insert(products).values({
    id: productId,
    slug: productId,
    name: "Blank tumbler",
    category: "drinkware",
    basePriceCents: 3000,
    decorationMethod: "uv_print",
  });
  await db.insert(productVariants).values({ id: variantId, productId, sku: variantId, name: "20 oz" });
  await db.insert(stores).values({
    id: storeId,
    organizationId: newId(),
    slug: storeId,
    name: "Test store",
    status: "live",
    contactEmail: "client@example.com",
    flatShippingCents: 595,
  });
  await db.insert(storeProducts).values({
    id: storeProductId,
    storeId,
    productVariantId: variantId,
    slug: "coldfire",
    name: "Coldfire",
    retailPriceCents: 3500,
    producerPayoutCents: 1500,
    platformFeeCents: 300,
    status: "active",
    ...product,
  });
  return { storeId, storeProductId, variantId };
}

type Made = Awaited<ReturnType<typeof makeStore>>;

export async function makeCart(s: Made, quantity: number, unitPriceCents = 3500) {
  const cartId = newId();
  await db.insert(carts).values({ id: cartId, sessionToken: newId(), storeId: s.storeId });
  await db.insert(cartItems).values({
    id: newId(),
    cartId,
    productVariantId: s.variantId,
    storeProductId: s.storeProductId,
    quantity,
    unitPriceCents,
  });
  return cartId;
}

export async function open(cartId: string): Promise<string> {
  const r = await openStoreCheckout(cartId);
  assert.ok(r.ok, `checkout refused: ${r.ok ? "" : r.problem}`);
  return r.checkoutId;
}

export function paid(checkoutId: string, retail: number, over: Partial<Stripe.Checkout.Session> = {}) {
  return {
    id: `cs_${checkoutId}`,
    metadata: { storeCheckoutId: checkoutId },
    payment_status: "paid",
    payment_intent: `pi_${checkoutId}`,
    customer_details: { email: `${checkoutId}@example.com`, name: "Buyer" },
    amount_total: retail + 595 + 300,
    total_details: { amount_tax: 300, amount_shipping: 595 },
    ...over,
  } as unknown as Stripe.Checkout.Session;
}
