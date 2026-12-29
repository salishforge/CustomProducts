/*
 * Shipping email: one per package, on 'order.shipped'.
 */

import { eq } from "drizzle-orm";

import { customers } from "@/drizzle/schema";
import { inngest } from "@/inngest/client";
import { db } from "@/lib/db/client";
import { renderOrderShippedHtml } from "@/lib/email/order-shipped";
import { emailConfigured, sendEmail } from "@/lib/email/send";
import { getOrderDetail } from "@/lib/queries/orders";

export const sendOrderShipped = inngest.createFunction(
  {
    id: "send-order-shipped",
    name: "Send shipping email",
    concurrency: { limit: 10 },
    retries: 2,
  },
  { event: "order.shipped" },
  async ({ event, step, logger }) => {
    const { orderId, jobIds } = event.data;
    if (!emailConfigured()) {
      logger.warn({ orderId }, "RESEND_API_KEY not set; skipping email send");
      return { ok: false, reason: "resend_not_configured" };
    }

    const message = await step.run("render", async () => {
      const detail = await getOrderDetail(orderId);
      if (!detail) throw new Error(`order ${orderId} not found`);
      const shipped = detail.lines.filter((l) => jobIds.includes(l.job.id));
      const job = shipped[0]?.job;
      const [customer] = await db
        .select({ email: customers.email })
        .from(customers)
        .where(eq(customers.id, detail.order.customerId))
        .limit(1);
      if (!customer || !job?.trackingCarrier || !job.trackingNumber) return null;
      return {
        to: customer.email,
        subject: `Order ${detail.order.orderNumber} has shipped`,
        html: renderOrderShippedHtml({
          order: detail.order,
          itemNames: shipped.map(
            ({ item }) => (item.productSnapshot as { name?: string }).name ?? "Your piece",
          ),
          moreToCome: detail.lines.some((l) =>
            ["claimed", "in_production", "qc_submitted"].includes(l.job.state),
          ),
          carrier: job.trackingCarrier,
          trackingNumber: job.trackingNumber,
          storeName: detail.store?.name ?? null,
          appUrl: process.env.NEXT_PUBLIC_APP_URL ?? "https://salishforge.com",
        }),
      };
    });
    if (!message) return { ok: false, reason: "nothing_to_send" };
    await step.run("send-email", () => sendEmail(message));
    return { ok: true };
  },
);
