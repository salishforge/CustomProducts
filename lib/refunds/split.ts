/*
 * Who bears a refund.
 *
 * Worked out from the order's refunds as a whole and compared with what is
 * already posted, so several partial refunds land on exactly the same cent as
 * one full refund would.
 *
 *   - Tax and shipping come back in proportion to the amount refunded.
 *   - The store gives back that proportion of its credit, unless the refund was
 *     for a defect.
 *   - The payout on cancelled work is no longer owed to the producer.
 *   - Salishforge bears the rest, including the card fee, which Stripe keeps.
 */

import { allocateCents } from "@/lib/stores/economics";

export type RefundAccounts = {
  sales_tax_payable: number;
  shipping_revenue: number;
  store_payable: number;
  producer_payable: number;
  platform_revenue: number;
  stripe_clearing: number;
};

/** Total posted to each account by an order's refunds: debits positive. */
export function refundTotals(input: {
  order: { subtotalCents: number; taxCents: number; shippingCents: number };
  storeCreditCents: number;
  cancelledPayoutCents: number;
  refunds: Array<{ amountCents: number; cause: "request" | "defect" | "unspecified" }>;
}): RefundAccounts {
  const { order, refunds } = input;
  const total = order.subtotalCents + order.taxCents + order.shippingCents;
  const refunded = refunds.reduce((a, r) => a + r.amountCents, 0);
  const chargedToStore = refunds
    .filter((r) => r.cause !== "defect")
    .reduce((a, r) => a + r.amountCents, 0);

  const [tax = 0, shipping = 0] = allocateCents(refunded, [
    order.taxCents,
    order.shippingCents,
    order.subtotalCents,
  ]);
  const store = Math.round((input.storeCreditCents * chargedToStore) / total);
  const producer = input.cancelledPayoutCents;
  return {
    sales_tax_payable: tax,
    shipping_revenue: shipping,
    store_payable: store,
    producer_payable: producer,
    platform_revenue: refunded - tax - shipping - store - producer,
    stripe_clearing: -refunded,
  };
}
