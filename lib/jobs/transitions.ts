/*
 * The only writer of jobs and job_events.
 *
 * Every change locks the order first, then its jobs, so shipping, refunds and
 * bench updates on one order happen one at a time.
 */

import { eq } from "drizzle-orm";

import { db, type Tx } from "@/lib/db/client";
import { newId } from "@/lib/db/id";
import {
  jobEvents,
  jobs,
  orderItems,
  orders,
  type Job,
  type JobState,
  type Order,
} from "@/drizzle/schema";
import {
  PLATFORM_ORGANIZATION_ID,
  canStep,
  orderStatusFrom,
  type Carrier,
} from "@/lib/jobs/states";
import { postLedgerTransaction } from "@/lib/ledger/post";

/** A refusal the operator can act on. Its message is shown to them. */
export class JobError extends Error {}

export async function lockOrder(tx: Tx, orderId: string): Promise<{ order: Order; jobs: Job[] }> {
  const [order] = await tx.select().from(orders).where(eq(orders.id, orderId)).for("update");
  if (!order) throw new JobError("That order no longer exists");
  const rows = await tx
    .select({ job: jobs })
    .from(jobs)
    .innerJoin(orderItems, eq(orderItems.id, jobs.orderItemId))
    .where(eq(orderItems.orderId, orderId));
  return { order, jobs: rows.map((r) => r.job) };
}

export async function createJob(
  tx: Tx,
  input: { orderItemId: string; payoutCents: number | null; paidAt: Date; leadTimeDays: number },
): Promise<void> {
  const jobId = newId();
  const dueAt = new Date(input.paidAt);
  dueAt.setUTCDate(dueAt.getUTCDate() + input.leadTimeDays);
  await tx.insert(jobs).values({
    id: jobId,
    orderItemId: input.orderItemId,
    producerOrganizationId: PLATFORM_ORGANIZATION_ID,
    payoutCents: input.payoutCents,
    dueAt,
  });
  await tx.insert(jobEvents).values({ id: newId(), jobId, state: "claimed", actor: "system" });
}

async function setState(
  tx: Tx,
  job: Job,
  state: JobState,
  event: { actor: string; note?: string; photoAssetId?: string },
  changes: Partial<Pick<Job, "trackingCarrier" | "trackingNumber">> = {},
): Promise<void> {
  await tx
    .update(jobs)
    .set({ state, ...changes, updatedAt: new Date() })
    .where(eq(jobs.id, job.id));
  await tx.insert(jobEvents).values({
    id: newId(),
    jobId: job.id,
    state,
    actor: event.actor,
    note: event.note ?? null,
    photoAssetId: event.photoAssetId ?? null,
  });
}

/** Bring orders.status in line with the jobs. A refunded order keeps that. */
async function syncOrderStatus(tx: Tx, order: Order): Promise<void> {
  if (order.status === "refunded" || order.status === "cancelled") return;
  const { jobs: current } = await lockOrder(tx, order.id);
  const status = orderStatusFrom(current.map((j) => j.state));
  if (!status || status === order.status) return;
  const now = new Date();
  await tx
    .update(orders)
    .set({
      status,
      updatedAt: now,
      ...(status === "shipped" ? { shippedAt: now } : {}),
      ...(status === "delivered" ? { deliveredAt: now } : {}),
    })
    .where(eq(orders.id, order.id));
}

export async function stepJob(input: {
  jobId: string;
  to: JobState;
  actor: string;
  photoAssetId?: string;
}): Promise<void> {
  await db.transaction(async (tx) => {
    const [ref] = await tx
      .select({ orderId: orderItems.orderId })
      .from(jobs)
      .innerJoin(orderItems, eq(orderItems.id, jobs.orderItemId))
      .where(eq(jobs.id, input.jobId));
    if (!ref) throw new JobError("That job no longer exists");
    const { order, jobs: all } = await lockOrder(tx, ref.orderId);
    const job = all.find((j) => j.id === input.jobId);
    if (!job || !canStep(job.state, input.to)) {
      throw new JobError("This job has already moved. Reload to see where it is");
    }
    if (input.to === "qc_submitted" && !input.photoAssetId) {
      throw new JobError("Add a photo of the finished piece first");
    }
    await setState(tx, job, input.to, input);
    await syncOrderStatus(tx, order);
  });
}

/** Ship every finished job on an order in one package. Returns their ids. */
export async function shipOrder(input: {
  orderId: string;
  carrier: Carrier;
  trackingNumber: string;
  actor: string;
}): Promise<string[]> {
  return db.transaction(async (tx) => {
    const { order, jobs: all } = await lockOrder(tx, input.orderId);
    const ready = all.filter((j) => j.state === "qc_submitted");
    if (ready.length === 0) throw new JobError("Nothing on this order is ready to ship");

    for (const job of ready) {
      await setState(tx, job, "shipped", input, {
        trackingCarrier: input.carrier,
        trackingNumber: input.trackingNumber,
      });
      // The payout is earned on shipping. Salishforge is the producer, so it
      // becomes our revenue instead of a transfer to someone else.
      if (job.payoutCents) {
        await postLedgerTransaction(tx, {
          kind: "production",
          orderId: order.id,
          memo: order.orderNumber,
          actor: input.actor,
          lines: [
            { account: "producer_payable", amountCents: job.payoutCents },
            { account: "platform_revenue", amountCents: -job.payoutCents },
          ],
        });
      }
    }
    await syncOrderStatus(tx, order);
    return ready.map((j) => j.id);
  });
}

/** Cancel whatever hasn't shipped, for a fully refunded order. The caller holds
 *  the order lock. */
export async function cancelUnshippedJobs(
  tx: Tx,
  all: Job[],
  event: { actor: string; note: string },
): Promise<Job[]> {
  const open = all.filter((j) =>
    (["claimed", "in_production", "qc_submitted"] as JobState[]).includes(j.state),
  );
  for (const job of open) await setState(tx, job, "cancelled", event);
  return open;
}

/** Mark a delivered package: every shipped job on the order. */
export async function markDelivered(orderId: string, actor: string): Promise<void> {
  await db.transaction(async (tx) => {
    const { order, jobs: all } = await lockOrder(tx, orderId);
    const shipped = all.filter((j) => j.state === "shipped");
    if (shipped.length === 0) throw new JobError("Nothing on this order is in transit");
    for (const job of shipped) await setState(tx, job, "delivered", { actor });
    await syncOrderStatus(tx, order);
  });
}
