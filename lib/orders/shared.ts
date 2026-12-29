/*
 * Steps common to every order conversion: the main catalog's
 * (from-checkout.ts) and the client stores' (from-store-checkout.ts).
 */

import { randomBytes } from "node:crypto";

import type Stripe from "stripe";
import { eq, sql } from "drizzle-orm";

import { db, type Tx } from "@/lib/db/client";
import { newId } from "@/lib/db/id";
import { customers, orders } from "@/drizzle/schema";
import { inngest } from "@/inngest/client";

export async function nextOrderNumber(): Promise<string> {
  const yr = new Date().getFullYear();
  const rows = await db.execute<{ count: number }>(
    sql`SELECT count(*)::int as count FROM orders WHERE order_number LIKE ${"SF-" + yr + "-%"}`,
  );
  const seq = (rows[0]?.count ?? 0) + 1;
  return `SF-${yr}-${String(seq).padStart(4, "0")}`;
}

export async function ensureCustomer(email: string, displayName: string | null): Promise<string> {
  const [existing] = await db
    .select()
    .from(customers)
    .where(eq(customers.email, email))
    .limit(1);
  if (existing) return existing.id;
  const id = newId();
  await db.insert(customers).values({
    id,
    email,
    displayName,
  });
  return id;
}

/** For orders.tracking_token: the link is the only credential. */
export function newTrackingToken(): string {
  return randomBytes(24).toString("base64url");
}

export function paymentIntentId(cs: Stripe.Checkout.Session): string | null {
  return typeof cs.payment_intent === "string"
    ? cs.payment_intent
    : (cs.payment_intent?.id ?? null);
}

export async function findOrderIdByPaymentIntent(
  tx: Tx,
  intentId: string | null,
): Promise<string | null> {
  if (!intentId) return null;
  const [row] = await tx
    .select({ id: orders.id })
    .from(orders)
    .where(eq(orders.stripePaymentIntentId, intentId))
    .limit(1);
  return row?.id ?? null;
}

export function shippingAddressFrom(cs: Stripe.Checkout.Session) {
  const details = cs.shipping_details;
  if (!details?.address) return null;
  return {
    name: details.name,
    line1: details.address.line1,
    line2: details.address.line2,
    city: details.address.city,
    region: details.address.state,
    postalCode: details.address.postal_code,
    country: details.address.country,
  };
}

/** The event id makes a repeat send a no-op at Inngest, so a retried webhook
 *  can safely announce an order whose first announcement may have failed. */
export async function announceOrderPaid(orderId: string): Promise<void> {
  await inngest.send({
    id: `order.paid:${orderId}`,
    name: "order.paid",
    data: { orderId },
  });
}
