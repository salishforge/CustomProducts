/*
 * Store checkout → order → ledger, against a real Postgres.
 *
 * Skipped unless TEST_DATABASE_URL points at a migrated, disposable database.
 * Every test makes its own store, so runs don't need a clean database.
 */

import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { eq, inArray } from "drizzle-orm";

import { closeDatabase, makeCart, makeStore, needsDatabase, open, paid } from "./helpers/store-fixtures";
import { db } from "../lib/db/client";
import {
  cartItems,
  carts,
  editionSerials,
  ledgerEntries,
  orderItems,
  orders,
  storeCheckouts,
  storeProducts,
  stores,
} from "../drizzle/schema";
import { storeBalanceCents } from "../lib/ledger/post";
import { recordStoreOrder } from "../lib/orders/from-store-checkout";
import { expireStoreCheckout, openStoreCheckout } from "../lib/stores/checkout";

const productRow = async (id: string) =>
  (await db.select().from(storeProducts).where(eq(storeProducts.id, id)))[0]!;

describe("store orders", needsDatabase, () => {
  after(closeDatabase);

  it("records the order, its serials and a balanced ledger", async () => {
    const s = await makeStore({ fulfillmentMode: "limited_edition", editionSize: 100, unitsSold: 4 });
    const cartId = await makeCart(s, 2);
    const orderId = await recordStoreOrder(paid(await open(cartId), 7000));
    assert.ok(orderId);

    const [order] = await db.select().from(orders).where(eq(orders.id, orderId));
    assert.equal(order?.storeId, s.storeId);
    assert.equal(order?.totalCents, 7895);
    const [item] = await db.select().from(orderItems).where(eq(orderItems.orderId, orderId));
    assert.deepEqual((item?.productSnapshot as { serials: number[] }).serials, [5, 6]);
    // 2 × (3500 − 1500 − 300) − (2.9% of 7000 + 30)
    assert.equal(item?.storeCreditCents, 3167);
    assert.equal(await storeBalanceCents(s.storeId), 3167);

    const entries = await db.select().from(ledgerEntries).where(eq(ledgerEntries.orderId, orderId));
    assert.equal(entries.reduce((a, e) => a + e.amountCents, 0), 0);
    const [cart] = await db.select().from(carts).where(eq(carts.id, cartId));
    assert.equal(cart?.status, "converted");
    assert.equal((await productRow(s.storeProductId)).unitsSold, 6);
  });

  it("makes one order from a redelivered webhook", async () => {
    const s = await makeStore();
    const cs = paid(await open(await makeCart(s, 1)), 3500);
    const first = await recordStoreOrder(cs);
    assert.equal(await recordStoreOrder(cs), first);
    const rows = await db.select().from(orders).where(eq(orders.storeId, s.storeId));
    assert.equal(rows.length, 1);
    assert.equal((await productRow(s.storeProductId)).unitsSold, 1);
  });

  it("lets only one of two simultaneous buyers hold the last unit", async () => {
    const s = await makeStore({ fulfillmentMode: "limited_edition", editionSize: 10, unitsSold: 9 });
    const [a, b] = await Promise.all([makeCart(s, 1), makeCart(s, 1)]);
    const results = await Promise.all([openStoreCheckout(a), openStoreCheckout(b)]);
    assert.equal(results.filter((r) => r.ok).length, 1);
    assert.deepEqual(results.find((r) => !r.ok), { ok: false, problem: "sold_out" });
  });

  it("returns held units when a checkout expires or lapses", async () => {
    const s = await makeStore({ fulfillmentMode: "stocked", stockOnHand: 1 });
    const cartId = await makeCart(s, 1);
    const first = await open(cartId);
    assert.equal((await openStoreCheckout(cartId)).ok, false);
    await expireStoreCheckout(first);
    const second = await open(cartId);
    await db
      .update(storeCheckouts)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(storeCheckouts.id, second));
    await open(cartId);
  });

  it("numbers concurrent orders without repeating a serial", async () => {
    const s = await makeStore({ fulfillmentMode: "limited_edition", editionSize: 50 });
    const checkouts: string[] = [];
    for (let i = 0; i < 5; i++) checkouts.push(await open(await makeCart(s, 2)));
    // Order numbers can collide under concurrency; Stripe's retry covers that.
    const settle = async (id: string) => {
      for (let attempt = 0; attempt < 10; attempt++) {
        try {
          return await recordStoreOrder(paid(id, 7000));
        } catch (err) {
          if (attempt === 9) throw err;
        }
      }
    };
    await Promise.all(checkouts.map(settle));
    const serials = await db
      .select()
      .from(editionSerials)
      .where(eq(editionSerials.storeProductId, s.storeProductId));
    assert.deepEqual(
      serials.map((r) => r.serial).sort((x, y) => x - y),
      Array.from({ length: 10 }, (_, i) => i + 1),
    );
  });

  it("charges for what was frozen, not a cart or price changed since", async () => {
    const s = await makeStore();
    const cartId = await makeCart(s, 1);
    const checkoutId = await open(cartId);
    await db.update(cartItems).set({ quantity: 9 }).where(eq(cartItems.cartId, cartId));
    await db
      .update(storeProducts)
      .set({ retailPriceCents: 9900, producerPayoutCents: 9000 })
      .where(eq(storeProducts.id, s.storeProductId));
    const orderId = await recordStoreOrder(paid(checkoutId, 3500));
    const [item] = await db.select().from(orderItems).where(eq(orderItems.orderId, orderId!));
    assert.equal(item?.quantity, 1);
    assert.equal(item?.lineTotalCents, 3500);
    assert.equal(item?.storeCreditCents, 1568);
  });

  it("shows the buyer a changed price before charging it", async () => {
    const s = await makeStore();
    const cartId = await makeCart(s, 1, 2900);
    assert.deepEqual(await openStoreCheckout(cartId), { ok: false, problem: "price_changed" });
    assert.ok((await openStoreCheckout(cartId)).ok);
  });

  it("refuses a paused store and an inactive product", async () => {
    const s = await makeStore();
    const cartId = await makeCart(s, 1);
    await db.update(storeProducts).set({ status: "archived" }).where(eq(storeProducts.id, s.storeProductId));
    assert.deepEqual(await openStoreCheckout(cartId), { ok: false, problem: "unavailable" });
    await db.update(stores).set({ status: "paused" }).where(eq(stores.id, s.storeId));
    assert.deepEqual(await openStoreCheckout(cartId), { ok: false, problem: "store_closed" });
  });

  it("keeps a paid order that arrives after its hold was resold, and flags it", async () => {
    const s = await makeStore({ fulfillmentMode: "limited_edition", editionSize: 1 });
    const late = await open(await makeCart(s, 1));
    await expireStoreCheckout(late);
    await recordStoreOrder(paid(await open(await makeCart(s, 1)), 3500));
    const orderId = await recordStoreOrder(paid(late, 3500));
    const [order] = await db.select().from(orders).where(eq(orders.id, orderId!));
    assert.match(order?.internalNotes ?? "", /OVERSOLD/);
  });

  it("rolls everything back when Stripe's total doesn't match", async () => {
    const s = await makeStore({ fulfillmentMode: "stocked", stockOnHand: 5 });
    const cs = paid(await open(await makeCart(s, 1)), 3500, { amount_total: 1 });
    await assert.rejects(recordStoreOrder(cs), /out of balance/);
    assert.equal((await productRow(s.storeProductId)).stockOnHand, 5);
    const rows = await db.select().from(orders).where(inArray(orders.storeId, [s.storeId]));
    assert.equal(rows.length, 0);
  });
});
