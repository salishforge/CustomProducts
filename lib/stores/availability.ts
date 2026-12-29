/*
 * How many units of a store product can still be sold.
 *
 * Units inside an open checkout are held until it completes or lapses, so two
 * buyers can't both reach Stripe with the last one.
 */

import { and, eq, gt, inArray, sql } from "drizzle-orm";

import type { DbOrTx } from "@/lib/db/client";
import {
  storeCheckoutLines,
  storeCheckouts,
  type StoreProduct,
} from "@/drizzle/schema";

type StockFields = Pick<
  StoreProduct,
  "fulfillmentMode" | "editionSize" | "unitsSold" | "stockOnHand"
>;

/** Null means unlimited. */
export function unitsAvailable(product: StockFields, held: number): number | null {
  switch (product.fulfillmentMode) {
    case "made_to_order":
      return null;
    case "limited_edition":
      return Math.max(0, (product.editionSize ?? 0) - product.unitsSold - held);
    case "stocked":
      return Math.max(0, (product.stockOnHand ?? 0) - held);
  }
}

export async function heldUnits(
  exec: DbOrTx,
  storeProductIds: string[],
): Promise<Map<string, number>> {
  if (storeProductIds.length === 0) return new Map();
  const rows = await exec
    .select({
      storeProductId: storeCheckoutLines.storeProductId,
      held: sql<number>`sum(${storeCheckoutLines.quantity})::int`,
    })
    .from(storeCheckoutLines)
    .innerJoin(storeCheckouts, eq(storeCheckouts.id, storeCheckoutLines.checkoutId))
    .where(
      and(
        inArray(storeCheckoutLines.storeProductId, storeProductIds),
        eq(storeCheckouts.status, "open"),
        gt(storeCheckouts.expiresAt, new Date()),
      ),
    )
    .groupBy(storeCheckoutLines.storeProductId);
  return new Map(rows.map((r) => [r.storeProductId, r.held]));
}
