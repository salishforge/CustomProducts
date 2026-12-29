import { asc, eq, ne } from "drizzle-orm";

import { productVariants, products } from "@/drizzle/schema";
import { db } from "@/lib/db/client";

/** Catalog variants a store product can be made on. */
export async function listBlanks() {
  return db
    .select({ variant: productVariants, product: products })
    .from(productVariants)
    .innerJoin(products, eq(products.id, productVariants.productId))
    .where(ne(products.status, "archived"))
    .orderBy(asc(products.name), asc(productVariants.name));
}
