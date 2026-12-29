/*
 * Stripe webhook handler.
 *
 * - Reads the raw request body (Next.js Route Handlers preserve this when we
 *   call `.text()` on the request and don't go through any JSON middleware).
 * - Verifies the signature against STRIPE_WEBHOOK_SECRET.
 * - Idempotency: writes (provider, event_id) to webhook_events with a UNIQUE
 *   constraint before doing work. Duplicate deliveries become no-ops. If the
 *   work then fails, the row is removed so Stripe's retry is not mistaken for
 *   a duplicate; order creation is itself idempotent on the payment intent.
 * - Translates Stripe events into Inngest events that downstream functions
 *   consume.
 */

import type Stripe from "stripe";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";

import { db } from "@/lib/db/client";
import { newId } from "@/lib/db/id";
import { webhookEvents } from "@/drizzle/schema";
import { stripeClient } from "@/lib/stripe/client";
import { createOrderFromCheckoutSession } from "@/lib/orders/from-checkout";
import { createOrderFromStoreCheckout } from "@/lib/orders/from-store-checkout";
import { recordRefund } from "@/lib/refunds/record";
import { expireStoreCheckout } from "@/lib/stores/checkout";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const signature = request.headers.get("stripe-signature");
  if (!signature) {
    return NextResponse.json({ error: "missing signature" }, { status: 400 });
  }

  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) {
    return NextResponse.json({ error: "server not configured" }, { status: 500 });
  }

  const rawBody = await request.text();
  let event: Stripe.Event;
  try {
    event = stripeClient().webhooks.constructEvent(rawBody, signature, secret);
  } catch (err) {
    const message = err instanceof Error ? err.message : "unknown";
    return NextResponse.json({ error: `invalid signature: ${message}` }, { status: 400 });
  }

  // Idempotency gate. No row back means this event was already claimed. A
  // database error throws instead, so Stripe retries.
  const claimed = await db
    .insert(webhookEvents)
    .values({
      id: newId(),
      provider: "stripe",
      eventId: event.id,
      payloadSummary: { type: event.type, livemode: event.livemode },
    })
    .onConflictDoNothing({ target: [webhookEvents.provider, webhookEvents.eventId] })
    .returning({ id: webhookEvents.id });
  const claim = claimed[0];
  if (!claim) return NextResponse.json({ ok: true, duplicate: true });

  try {
    await handleEvent(event);
  } catch (err) {
    console.error("[stripe] event failed; releasing it for retry", event.id, err);
    await db.delete(webhookEvents).where(eq(webhookEvents.id, claim.id));
    return NextResponse.json({ error: "processing failed" }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}

async function handleEvent(event: Stripe.Event): Promise<void> {
  switch (event.type) {
    case "checkout.session.completed": {
      const cs = event.data.object;
      if (cs.metadata?.storeCheckoutId) {
        await createOrderFromStoreCheckout(cs);
      } else {
        await createOrderFromCheckoutSession(cs);
      }
      break;
    }
    case "checkout.session.expired": {
      const checkoutId = event.data.object.metadata?.storeCheckoutId;
      if (checkoutId) await expireStoreCheckout(checkoutId);
      break;
    }
    // Not charge.refunded: that one doesn't say which refund it was.
    case "refund.created":
    case "refund.updated":
    case "refund.failed":
      await recordRefund(event.data.object);
      break;
    default:
      // Unhandled events are intentionally a no-op — we acknowledge so Stripe
      // doesn't retry, but we don't pretend to process them.
      break;
  }
}
