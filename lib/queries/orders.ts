/*
 * Order reads for the buyer's and the operator's order pages.
 */

import { asc, desc, eq, inArray } from "drizzle-orm";

import { db } from "@/lib/db/client";
import {
  jobEvents,
  jobs,
  orderItems,
  orders,
  refunds,
  stores,
  type Job,
  type JobEvent,
  type Order,
  type OrderItem,
  type Refund,
  type Store,
} from "@/drizzle/schema";

export async function getCustomerOrders(customerId: string): Promise<Order[]> {
  return db
    .select()
    .from(orders)
    .where(eq(orders.customerId, customerId))
    .orderBy(desc(orders.placedAt));
}

export type OrderLine = {
  item: OrderItem;
  job: Job;
  /** Oldest first. */
  events: JobEvent[];
};

export type OrderDetail = {
  order: Order;
  store: Store | null;
  lines: OrderLine[];
  refunds: Refund[];
  refundedCents: number;
};

async function loadDetail(order: Order | undefined): Promise<OrderDetail | null> {
  if (!order) return null;
  const [storeRows, rows, refundRows] = await Promise.all([
    order.storeId ? db.select().from(stores).where(eq(stores.id, order.storeId)) : [],
    db
      .select({ item: orderItems, job: jobs })
      .from(orderItems)
      .innerJoin(jobs, eq(jobs.orderItemId, orderItems.id))
      .where(eq(orderItems.orderId, order.id))
      .orderBy(asc(orderItems.createdAt), asc(orderItems.id)),
    db
      .select()
      .from(refunds)
      .where(eq(refunds.orderId, order.id))
      .orderBy(asc(refunds.createdAt)),
  ]);
  const events =
    rows.length === 0
      ? []
      : await db
          .select()
          .from(jobEvents)
          .where(inArray(jobEvents.jobId, rows.map((r) => r.job.id)))
          .orderBy(asc(jobEvents.createdAt));
  return {
    order,
    store: storeRows[0] ?? null,
    lines: rows.map((r) => ({ ...r, events: events.filter((e) => e.jobId === r.job.id) })),
    refunds: refundRows,
    refundedCents: refundRows.reduce((a, r) => a + (r.failed ? 0 : r.amountCents), 0),
  };
}

export async function getOrderDetail(orderId: string): Promise<OrderDetail | null> {
  const [order] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
  return loadDetail(order);
}

/** The token is the credential, so this needs no session. */
export async function getOrderByTrackingToken(token: string): Promise<OrderDetail | null> {
  const [order] = await db
    .select()
    .from(orders)
    .where(eq(orders.trackingToken, token))
    .limit(1);
  return loadDetail(order);
}
