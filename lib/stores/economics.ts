/*
 * How one store sale splits.
 *
 *   retail = producer payout + platform fee + processing fee share + store credit
 *
 * The store owner sets retail; the store credit is what's left for them. The
 * processing fee is an estimate at Stripe's standard US card rate, because the
 * real fee isn't known until after the charge settles. It covers the retail
 * portion only: the fee on shipping and tax is Salishforge's cost.
 */

const CARD_RATE_BPS = 290;
const CARD_FIXED_CENTS = 30;

export type UnitEconomics = {
  quantity: number;
  retailPriceCents: number;
  producerPayoutCents: number;
  platformFeeCents: number;
};

/** The store's share of the estimated fee on one order's retail subtotal. */
export function processingFeeCents(
  retailSubtotalCents: number,
  feeShareBps: number,
): number {
  const full = (retailSubtotalCents * CARD_RATE_BPS) / 10_000 + CARD_FIXED_CENTS;
  return Math.round((full * feeShareBps) / 10_000);
}

/** Split `total` across `weights` in whole cents, largest remainder first, so
 *  the parts always add back up to `total`. */
export function allocateCents(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum <= 0) throw new Error("allocateCents needs a positive total weight");
  const exact = weights.map((w) => (total * w) / sum);
  const parts = exact.map(Math.floor);
  const byRemainder = exact
    .map((e, i) => ({ i, remainder: e - Math.floor(e) }))
    .sort((a, b) => b.remainder - a.remainder || a.i - b.i);
  const leftover = total - parts.reduce((a, b) => a + b, 0);
  for (const { i } of byRemainder.slice(0, leftover)) {
    parts[i] = (parts[i] ?? 0) + 1;
  }
  return parts;
}

/** Whole-line processing fee for each line of an order. */
export function lineProcessingFees(
  lines: UnitEconomics[],
  feeShareBps: number,
): number[] {
  const totals = lines.map((l) => l.retailPriceCents * l.quantity);
  const subtotal = totals.reduce((a, b) => a + b, 0);
  return allocateCents(processingFeeCents(subtotal, feeShareBps), totals);
}

/** What the store owner keeps on a line, given that line's processing fee. */
export function lineStoreCreditCents(
  line: UnitEconomics,
  lineFeeCents: number,
): number {
  const perUnit =
    line.retailPriceCents - line.producerPayoutCents - line.platformFeeCents;
  return perUnit * line.quantity - lineFeeCents;
}

/** Margin on a single-unit order: the worst case, since the fixed part of the
 *  fee isn't shared with anything. Negative means the retail price is too low. */
export function unitMarginCents(
  unit: Omit<UnitEconomics, "quantity">,
  feeShareBps: number,
): number {
  return lineStoreCreditCents(
    { ...unit, quantity: 1 },
    processingFeeCents(unit.retailPriceCents, feeShareBps),
  );
}
