/*
 * "It shipped" email. Same look as the order confirmation, much shorter: the
 * tracking number is the point.
 */

import type { Order } from "@/drizzle/schema";
import { escape, orderUrl } from "@/lib/email/order-confirmation";
import { trackingUrl } from "@/lib/jobs/states";

export function renderOrderShippedHtml(input: {
  order: Pick<Order, "orderNumber" | "trackingToken">;
  itemNames: string[];
  /** Other pieces on the order are still being made. */
  moreToCome: boolean;
  carrier: string;
  trackingNumber: string;
  storeName: string | null;
  appUrl: string;
}): string {
  const { order, carrier, trackingNumber, storeName } = input;
  const carrierLink = trackingUrl(carrier, trackingNumber);
  const number = escape(trackingNumber);
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Order ${escape(order.orderNumber)} shipped</title></head>
<body style="margin:0;padding:48px 16px;background:#fbf6ef;color:#1a1410;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:16px;line-height:1.6;">
  <table cellpadding="0" cellspacing="0" border="0" align="center" style="max-width:560px;width:100%;background:#fff;border:1px solid #eee;">
    <tr><td style="padding:40px;">
      <p style="margin:0;color:#666;">${escape(storeName ?? "Salishforge")}, order ${escape(order.orderNumber)}</p>
      <h1 style="margin:12px 0 0;font-family:Georgia,serif;font-weight:400;font-size:36px;line-height:1.1;">Your order has shipped</h1>
      <ul style="margin:24px 0 0;padding-left:20px;">
        ${input.itemNames.map((n) => `<li>${escape(n)}</li>`).join("")}
      </ul>
      <p style="margin:24px 0 0;">${escape(carrier)} tracking: ${
        carrierLink ? `<a href="${escape(carrierLink)}" style="color:#1a1410;">${number}</a>` : number
      }</p>
      ${input.moreToCome ? `<p style="margin:16px 0 0;">The rest of your order is still being made. We'll email you when it ships.</p>` : ""}
      <p style="margin:24px 0 0;"><a href="${escape(orderUrl(input.appUrl, order))}" style="color:#1a1410;">See your order</a></p>
      ${storeName ? `<p style="margin:32px 0 0;color:#666;">Made and shipped by Salishforge</p>` : ""}
    </td></tr>
  </table>
</body>
</html>`;
}
