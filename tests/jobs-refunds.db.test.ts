/*
 * Making, shipping and refunding store orders against a real Postgres.
 * See store-orders.db.test.ts for how these run.
 */

import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import type Stripe from "stripe";
import { eq, sql } from "drizzle-orm";

import { closeDatabase, makeCart, makeStore, needsDatabase, open, paid } from "./helpers/store-fixtures";
import { db } from "../lib/db/client";
import { ledgerAccounts, ledgerEntries, orders, storeProducts } from "../drizzle/schema";
import { JobError, markDelivered, shipOrder, stepJob } from "../lib/jobs/transitions";
import { storeBalanceCents } from "../lib/ledger/post";
import { recordStoreOrder } from "../lib/orders/from-store-checkout";
import { getOrderDetail } from "../lib/queries/orders";
import { recordRefund } from "../lib/refunds/record";

const actor = "op@example.com";

async function placeOrder(product: Parameters<typeof makeStore>[0] = {}) {
  const s = await makeStore(product);
  const orderId = await recordStoreOrder(paid(await open(await makeCart(s, 2)), 7000));
  assert.ok(orderId);
  return { ...s, orderId };
}

async function detailOf(orderId: string) {
  const d = await getOrderDetail(orderId);
  assert.ok(d);
  return { ...d, job: d.lines[0]!.job };
}

async function finish(orderId: string) {
  const { job } = await detailOf(orderId);
  await stepJob({ jobId: job.id, to: "in_production", actor });
  await stepJob({ jobId: job.id, to: "qc_submitted", actor, photoAssetId: "photo" });
}

const ship = (orderId: string) =>
  shipOrder({ orderId, carrier: "USPS", trackingNumber: "9400100000000000000000", actor });

let refundCount = 0;
async function refund(orderId: string, amount: number, over: Partial<Stripe.Refund> = {}) {
  const { order } = await detailOf(orderId);
  const r = {
    id: `re_${orderId}_${refundCount++}`,
    amount,
    status: "succeeded",
    payment_intent: order.stripePaymentIntentId,
    metadata: { cause: "request", actor },
    ...over,
  } as Stripe.Refund;
  await recordRefund(r);
  return r;
}

/** Net of every entry on an order, by account. Zero-sum by construction. */
async function books(orderId: string): Promise<Record<string, number>> {
  const rows = await db
    .select({ kind: ledgerAccounts.kind, sum: sql<number>`sum(${ledgerEntries.amountCents})::int` })
    .from(ledgerEntries)
    .innerJoin(ledgerAccounts, eq(ledgerAccounts.id, ledgerEntries.accountId))
    .where(eq(ledgerEntries.orderId, orderId))
    .groupBy(ledgerAccounts.kind);
  assert.equal(rows.reduce((a, r) => a + r.sum, 0), 0);
  return Object.fromEntries(rows.map((r) => [r.kind, r.sum]));
}

describe("jobs and refunds", needsDatabase, () => {
  after(closeDatabase);

  it("takes an order from queue to delivered, moving the payout when it ships", async () => {
    const { orderId } = await placeOrder();
    assert.equal((await detailOf(orderId)).job.state, "claimed");
    assert.equal((await books(orderId)).producer_payable, -3000);
    await finish(orderId);
    assert.equal((await detailOf(orderId)).order.status, "in_production");
    await ship(orderId);
    const shipped = await detailOf(orderId);
    assert.equal(shipped.order.status, "shipped");
    assert.ok(shipped.order.shippedAt);
    assert.equal((await books(orderId)).producer_payable, 0);
    await markDelivered(orderId, actor);
    const done = await detailOf(orderId);
    assert.equal(done.order.status, "delivered");
    assert.deepEqual(
      done.lines[0]?.events.map((e) => e.state),
      ["claimed", "in_production", "qc_submitted", "shipped", "delivered"],
    );
  });

  it("won't finish without a photo, skip a step, or ship twice", async () => {
    const { orderId } = await placeOrder();
    const { job } = await detailOf(orderId);
    await assert.rejects(ship(orderId), JobError);
    await assert.rejects(stepJob({ jobId: job.id, to: "qc_submitted", actor, photoAssetId: "p" }), JobError);
    await stepJob({ jobId: job.id, to: "in_production", actor });
    await assert.rejects(stepJob({ jobId: job.id, to: "qc_submitted", actor }), /photo/);
    await stepJob({ jobId: job.id, to: "qc_submitted", actor, photoAssetId: "p" });
    const results = await Promise.allSettled([ship(orderId), ship(orderId)]);
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal((await books(orderId)).producer_payable, 0);
  });

  it("cancels unshipped work and clears the books on a full refund", async () => {
    const { orderId, storeId, storeProductId } = await placeOrder({
      fulfillmentMode: "stocked",
      stockOnHand: 5,
    });
    await refund(orderId, 7895);
    const d = await detailOf(orderId);
    assert.equal(d.order.status, "refunded");
    assert.equal(d.job.state, "cancelled");
    assert.equal(await storeBalanceCents(storeId), 0);
    const b = await books(orderId);
    assert.equal(b.stripe_clearing, 0);
    assert.equal(b.producer_payable, 0);
    assert.equal(b.sales_tax_payable, 0);
    const [p] = await db.select().from(storeProducts).where(eq(storeProducts.id, storeProductId));
    assert.equal(p?.stockOnHand, 5);
    assert.equal(p?.unitsSold, 0);
  });

  it("keeps the client's share when a shipped order was defective", async () => {
    const { orderId, storeId } = await placeOrder();
    await finish(orderId);
    await ship(orderId);
    await refund(orderId, 7895, { metadata: { cause: "defect" } });
    const d = await detailOf(orderId);
    assert.equal(d.order.status, "refunded");
    assert.equal(d.job.state, "shipped");
    assert.equal(await storeBalanceCents(storeId), 3167);
    assert.equal((await books(orderId)).stripe_clearing, 0);
  });

  it("counts a refund once however many times Stripe reports it", async () => {
    const { orderId, storeId } = await placeOrder();
    const r = await refund(orderId, 2000);
    await Promise.all([recordRefund(r), recordRefund(r)]);
    const d = await detailOf(orderId);
    assert.equal(d.refundedCents, 2000);
    assert.equal(d.order.status, "paid");
    assert.equal(d.job.state, "claimed");
    assert.equal(await storeBalanceCents(storeId), 3167 - Math.round((3167 * 2000) / 7895));
    await refund(orderId, 5895);
    assert.equal(await storeBalanceCents(storeId), 0);
    assert.equal((await books(orderId)).stripe_clearing, 0);
  });

  it("puts the money back when a refund fails, and says so once", async () => {
    const { orderId, storeId } = await placeOrder();
    const r = await refund(orderId, 2000);
    const failure = { ...r, status: "failed" };
    await recordRefund(failure);
    await recordRefund(failure);
    await recordRefund(r);
    assert.equal(await storeBalanceCents(storeId), 3167);
    const { order, refundedCents } = await detailOf(orderId);
    assert.equal(refundedCents, 0);
    assert.equal(order.internalNotes?.match(/REFUND FAILED/g)?.length, 1);
  });

  it("ignores refunds of payments that aren't orders", async () => {
    await recordRefund({ id: "re_x", payment_intent: "pi_invoice", amount: 1 } as Stripe.Refund);
  });

  it("gives every order its own tracking link", async () => {
    const [a, b] = [await placeOrder(), await placeOrder()];
    const tokens = await Promise.all(
      [a, b].map(async (o) => (await db.select().from(orders).where(eq(orders.id, o.orderId)))[0]!.trackingToken),
    );
    assert.notEqual(tokens[0], tokens[1]);
    assert.ok(tokens.every((t) => t.length >= 32));
  });
});
