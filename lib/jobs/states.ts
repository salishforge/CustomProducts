/*
 * The job lifecycle as pure rules. No database, so client components and tests
 * can use it too.
 */

import type { JobState } from "@/drizzle/schema";

/** Salishforge's own organization row, created by migration 0004. */
export const PLATFORM_ORGANIZATION_ID = "platform";

/** Steps the operator takes one at a time. Shipping and delivery have their own
 *  actions, since they cover a whole package. Going back is for a mis-click, and stops at shipping,
 *  where money moves and the buyer has been emailed. */
const STEPS: Partial<Record<JobState, JobState[]>> = {
  claimed: ["in_production"],
  in_production: ["qc_submitted", "claimed"],
  qc_submitted: ["in_production"],
};

export function canStep(from: JobState, to: JobState): boolean {
  return STEPS[from]?.includes(to) ?? false;
}

export type FulfillmentStatus = "paid" | "in_production" | "shipped" | "delivered";

/** An order is as far along as its slowest job. Cancelled jobs don't count;
 *  null means they all are, so the order's own status stands. */
export function orderStatusFrom(states: JobState[]): FulfillmentStatus | null {
  const active = states.filter((s) => s !== "cancelled");
  if (active.length === 0) return null;
  if (active.every((s) => s === "delivered")) return "delivered";
  if (active.every((s) => s === "delivered" || s === "shipped")) return "shipped";
  if (active.every((s) => s === "claimed")) return "paid";
  return "in_production";
}

export const JOB_STATE_LABELS: Record<JobState, string> = {
  claimed: "Queue",
  in_production: "In production",
  qc_submitted: "Ready to ship",
  shipped: "Shipped",
  delivered: "Delivered",
  cancelled: "Cancelled",
};

export const CARRIERS = ["USPS", "UPS", "FedEx"] as const;
export type Carrier = (typeof CARRIERS)[number];

const TRACKING_URLS: Record<Carrier, string> = {
  USPS: "https://tools.usps.com/go/TrackConfirmAction?tLabels=",
  UPS: "https://www.ups.com/track?tracknum=",
  FedEx: "https://www.fedex.com/fedextrack/?trknbr=",
};

/** Null for a carrier we don't have a link for, such as on migrated orders. */
export function trackingUrl(carrier: string | null, number: string | null): string | null {
  const known = CARRIERS.find((c) => c === carrier);
  return known && number ? TRACKING_URLS[known] + encodeURIComponent(number) : null;
}
