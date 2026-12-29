"use server";

/*
 * Operator actions on an order: move its jobs along, ship it, refund it.
 */

import { revalidatePath } from "next/cache";
import type { ZodError } from "zod";

import type { FormResult } from "@/components/admin/ActionForm";
import { inngest } from "@/inngest/client";
import { requireAdmin } from "@/lib/auth";
import { formatPriceCents } from "@/lib/display/product";
import { preparePhoto } from "@/lib/jobs/photo";
import { JobError, markDelivered, shipOrder, stepJob } from "@/lib/jobs/transitions";
import {
  finishJobSchema,
  jobStepSchema,
  refundOrderSchema,
  shipOrderSchema,
} from "@/lib/parse/orders";
import { getOrderDetail } from "@/lib/queries/orders";
import { recordRefund } from "@/lib/refunds/record";
import { stripeClient } from "@/lib/stripe/client";

const problems = (error: ZodError): FormResult => ({
  errors: error.issues.map((i) => i.message),
});

function refreshAdmin(): void {
  revalidatePath("/admin", "layout");
}

/** Run a job change, turning a refusal into a message on the form. */
async function attempt(change: () => Promise<unknown>): Promise<FormResult> {
  try {
    await change();
  } catch (err) {
    if (err instanceof JobError) return { errors: [err.message] };
    throw err;
  }
  refreshAdmin();
  return { saved: true };
}

/** Plain buttons: a refusal just means the page was stale, so it reloads. */
export async function stepJobAction(formData: FormData): Promise<void> {
  const session = await requireAdmin();
  const { jobId, to } = jobStepSchema.parse(Object.fromEntries(formData));
  await attempt(() => stepJob({ jobId, to, actor: session.user.email }));
  refreshAdmin();
}

export async function markDeliveredAction(formData: FormData): Promise<void> {
  const session = await requireAdmin();
  const orderId = formData.get("orderId");
  if (typeof orderId !== "string") throw new Error("Missing orderId");
  await attempt(() => markDelivered(orderId, session.user.email));
  refreshAdmin();
}

export async function finishJobAction(jobId: string, photoAssetId: string): Promise<FormResult> {
  const session = await requireAdmin();
  const parsed = finishJobSchema.safeParse({ jobId, photoAssetId });
  if (!parsed.success) return problems(parsed.error);
  if (!(await preparePhoto(parsed.data.photoAssetId, session.user.id))) {
    return { errors: ["That photo didn't upload. Try again"] };
  }
  return attempt(() =>
    stepJob({ ...parsed.data, to: "qc_submitted", actor: session.user.email }),
  );
}

export async function shipOrderAction(_: FormResult, formData: FormData): Promise<FormResult> {
  const session = await requireAdmin();
  const parsed = shipOrderSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return problems(parsed.error);
  return attempt(async () => {
    const jobIds = await shipOrder({ ...parsed.data, actor: session.user.email });
    // Already committed, so a failure here must not read as "not shipped".
    await inngest
      .send({
        id: `order.shipped:${jobIds.join(",")}`,
        name: "order.shipped",
        data: { orderId: parsed.data.orderId, jobIds },
      })
      .catch((err: unknown) => {
        console.error("[orders] shipped, but the email event failed", parsed.data.orderId, err);
      });
  });
}

export async function refundOrderAction(_: FormResult, formData: FormData): Promise<FormResult> {
  const session = await requireAdmin();
  const parsed = refundOrderSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return problems(parsed.error);
  const { orderId, amountCents, cause } = parsed.data;

  const detail = await getOrderDetail(orderId);
  if (!detail?.order.stripePaymentIntentId) {
    return { errors: ["This order has no Stripe payment to refund"] };
  }
  const left = detail.order.totalCents - detail.refundedCents;
  if (amountCents > left) return { errors: [`Only ${formatPriceCents(left)} is left to refund`] };

  let refund;
  try {
    refund = await stripeClient().refunds.create(
      {
        payment_intent: detail.order.stripePaymentIntentId,
        amount: amountCents,
        metadata: { cause, actor: session.user.email },
      },
      // A double click is one refund; refunding the same amount again later isn't.
      { idempotencyKey: `refund:${orderId}:${detail.refunds.length}:${amountCents}` },
    );
  } catch (err) {
    return { errors: [err instanceof Error ? `Stripe: ${err.message}` : "Stripe refused the refund"] };
  }
  // The webhook would record it too; doing it here means the page is right now.
  await recordRefund(refund);
  refreshAdmin();
  return { saved: true };
}
