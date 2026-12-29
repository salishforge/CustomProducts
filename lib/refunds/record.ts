/*
 * Records a Stripe refund against its order: the refund row, the ledger, and
 * for a full refund the order's status, its unfinished jobs and any held stock.
 *
 * Called with the refund itself both by the admin action that created it and by
 * the webhook, so a refund made in the Stripe dashboard is handled the same way
 * and either one arriving first is fine.
 */

import type Stripe from "stripe";
import { and, eq, inArray, sql } from "drizzle-orm";

import { db, type Tx } from "@/lib/db/client";
import { newId } from "@/lib/db/id";
import {
  ledgerAccounts,
  ledgerEntries,
  orderItems,
  orders,
  refunds,
  storeProducts,
  type Job,
  type LedgerAccountKind,
  type Order,
  type OrderItem,
  type Refund,
} from "@/drizzle/schema";
import { cancelUnshippedJobs, lockOrder } from "@/lib/jobs/transitions";
import { postLedgerTransaction } from "@/lib/ledger/post";
import { refundTotals, type RefundAccounts } from "@/lib/refunds/split";

function causeFrom(refund: Stripe.Refund): Refund["cause"] {
  const cause = refund.metadata?.cause;
  return cause === "request" || cause === "defect" ? cause : "unspecified";
}

export async function recordRefund(refund: Stripe.Refund): Promise<void> {
  const intentId =
    typeof refund.payment_intent === "string" ? refund.payment_intent : refund.payment_intent?.id;
  if (!intentId) return;
  const [match] = await db
    .select({ id: orders.id })
    .from(orders)
    .where(eq(orders.stripePaymentIntentId, intentId))
    .limit(1);
  if (!match) {
    // The Stripe account also takes invoice payments, which aren't orders here.
    console.warn("[refunds] no order for payment", intentId, refund.id);
    return;
  }

  const failed = refund.status === "failed" || refund.status === "canceled";
  const actor = refund.metadata?.actor ?? "stripe";
  await db.transaction(async (tx) => {
    const { order, jobs } = await lockOrder(tx, match.id);

    await tx
      .insert(refunds)
      .values({
        id: newId(),
        orderId: order.id,
        stripeRefundId: refund.id,
        amountCents: refund.amount,
        cause: causeFrom(refund),
        actor,
      })
      .onConflictDoNothing({ target: refunds.stripeRefundId });
    // Only ever towards failed: a late "created" event can't undo a failure.
    if (failed) {
      const newlyFailed = await tx
        .update(refunds)
        .set({ failed: true })
        .where(and(eq(refunds.stripeRefundId, refund.id), eq(refunds.failed, false)))
        .returning({ id: refunds.id });
      if (newlyFailed.length > 0) {
        const note = `REFUND FAILED: the buyer's bank returned ${refund.id}. Arrange another way to pay them back.`;
        await tx
          .update(orders)
          .set({ internalNotes: sql`concat_ws(' ', ${orders.internalNotes}, ${note}::text)` })
          .where(eq(orders.id, order.id));
      }
    }

    const active = await tx
      .select()
      .from(refunds)
      .where(and(eq(refunds.orderId, order.id), eq(refunds.failed, false)));
    const refunded = active.reduce((a, r) => a + r.amountCents, 0);

    let cancelled = jobs.filter((j) => j.state === "cancelled");
    if (refunded >= order.totalCents && order.status !== "refunded") {
      const newly = await cancelUnshippedJobs(tx, jobs, { actor, note: "Order refunded" });
      cancelled = [...cancelled, ...newly];
      await returnStock(tx, newly);
      await tx
        .update(orders)
        .set({ status: "refunded", updatedAt: new Date() })
        .where(eq(orders.id, order.id));
    }

    // Direct sales have no split to unwind, so they aren't in the ledger.
    if (order.storeId) await settleLedger(tx, order, order.storeId, active, cancelled, actor);
  });
}

/** Held stock that never left goes back on sale. Edition numbers are retired
 *  instead, since a numbered piece may already exist. */
async function returnStock(tx: Tx, cancelledJobs: Job[]): Promise<void> {
  const items = await itemsOf(tx, cancelledJobs);
  for (const item of items) {
    if (!item.storeProductId) continue;
    await tx
      .update(storeProducts)
      .set({
        stockOnHand: sql`${storeProducts.stockOnHand} + ${item.quantity}`,
        unitsSold: sql`${storeProducts.unitsSold} - ${item.quantity}`,
      })
      .where(
        and(
          eq(storeProducts.id, item.storeProductId),
          eq(storeProducts.fulfillmentMode, "stocked"),
        ),
      );
  }
}

async function itemsOf(tx: Tx, of: Job[]): Promise<OrderItem[]> {
  if (of.length === 0) return [];
  return tx
    .select()
    .from(orderItems)
    .where(inArray(orderItems.id, of.map((j) => j.orderItemId)));
}

async function settleLedger(
  tx: Tx,
  order: Order,
  storeId: string,
  active: Refund[],
  cancelled: Job[],
  actor: string,
): Promise<void> {
  const [credit] = await tx
    .select({ sum: sql<number>`coalesce(sum(${orderItems.storeCreditCents}), 0)::int` })
    .from(orderItems)
    .where(eq(orderItems.orderId, order.id));
  const target = refundTotals({
    order,
    storeCreditCents: credit?.sum ?? 0,
    cancelledPayoutCents: cancelled.reduce((a, j) => a + (j.payoutCents ?? 0), 0),
    refunds: active,
  });

  const posted = await tx
    .select({
      kind: ledgerAccounts.kind,
      sum: sql<number>`sum(${ledgerEntries.amountCents})::int`,
    })
    .from(ledgerEntries)
    .innerJoin(ledgerAccounts, eq(ledgerAccounts.id, ledgerEntries.accountId))
    .where(and(eq(ledgerEntries.orderId, order.id), eq(ledgerEntries.kind, "refund")))
    .groupBy(ledgerAccounts.kind);
  const already = new Map(posted.map((p) => [p.kind, p.sum]));

  const lines = (Object.keys(target) as Array<keyof RefundAccounts & LedgerAccountKind>).map(
    (account) => ({
      account,
      ...(account === "store_payable" ? { storeId } : {}),
      amountCents: target[account] - (already.get(account) ?? 0),
    }),
  );
  await postLedgerTransaction(tx, {
    kind: "refund",
    orderId: order.id,
    memo: `${order.orderNumber} refund`,
    actor,
    lines,
  });
}
