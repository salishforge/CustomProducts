/*
 * Client store reads. Uncached: availability changes with every checkout, and
 * a paused store has to stop selling at once.
 */

import { cache } from "react";
import { unstable_cache } from "next/cache";
import { and, asc, eq } from "drizzle-orm";

import { db } from "@/lib/db/client";
import {
  cartItems,
  productVariants,
  products,
  storeProducts,
  stores,
  type CartItem,
  type Product,
  type ProductVariant,
  type Store,
  type StoreProduct,
} from "@/drizzle/schema";
import { isAdmin } from "@/lib/auth";
import { findCurrentCart } from "@/lib/cart/session";
import { heldUnits, unitsAvailable } from "@/lib/stores/availability";

/** The store as this visitor may see it. Drafts resolve for the operator only,
 *  as a preview; closed stores resolve for nobody. */
export const getVisibleStore = cache(async (slug: string): Promise<Store | null> => {
  const [store] = await db.select().from(stores).where(eq(stores.slug, slug)).limit(1);
  if (!store || store.status === "closed") return null;
  if (store.status === "draft" && !(await isAdmin())) return null;
  return store;
});

export type StoreListing = {
  storeProduct: StoreProduct;
  variant: ProductVariant;
  product: Product;
  /** Null means unlimited. */
  available: number | null;
};

export async function getStoreListings(
  storeId: string,
  productSlug?: string,
): Promise<StoreListing[]> {
  const rows = await db
    .select({ storeProduct: storeProducts, variant: productVariants, product: products })
    .from(storeProducts)
    .innerJoin(productVariants, eq(productVariants.id, storeProducts.productVariantId))
    .innerJoin(products, eq(products.id, productVariants.productId))
    .where(
      and(
        eq(storeProducts.storeId, storeId),
        eq(storeProducts.status, "active"),
        productSlug === undefined ? undefined : eq(storeProducts.slug, productSlug),
      ),
    )
    .orderBy(asc(storeProducts.sortOrder), asc(storeProducts.name));
  const held = await heldUnits(db, rows.map((r) => r.storeProduct.id));
  return rows.map((r) => ({
    ...r,
    available: unitsAvailable(r.storeProduct, held.get(r.storeProduct.id) ?? 0),
  }));
}

export async function getListedStores(): Promise<Store[]> {
  return db
    .select()
    .from(stores)
    .where(and(eq(stores.status, "live"), eq(stores.listed, true)))
    .orderBy(asc(stores.name));
}

/** For the footer, which is on every page: cached, unlike the rest. */
export const hasListedStores = unstable_cache(
  async () => (await getListedStores()).length > 0,
  ["stores", "has-listed"],
  { tags: ["stores"], revalidate: 300 },
);

export async function getStoreCart(
  customerId: string | null,
  storeId: string,
): Promise<{
  cartId: string | null;
  lines: Array<{ item: CartItem; storeProduct: StoreProduct }>;
  subtotalCents: number;
}> {
  const cart = await findCurrentCart(customerId, storeId);
  if (!cart) return { cartId: null, lines: [], subtotalCents: 0 };
  const lines = await db
    .select({ item: cartItems, storeProduct: storeProducts })
    .from(cartItems)
    .innerJoin(storeProducts, eq(storeProducts.id, cartItems.storeProductId))
    .where(eq(cartItems.cartId, cart.id))
    .orderBy(asc(cartItems.createdAt));
  return {
    cartId: cart.id,
    lines,
    subtotalCents: lines.reduce((a, l) => a + l.item.unitPriceCents * l.item.quantity, 0),
  };
}
