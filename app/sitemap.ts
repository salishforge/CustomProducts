import { eq } from "drizzle-orm";
import type { MetadataRoute } from "next";

import { db } from "@/lib/db/client";
import { products } from "@/drizzle/schema";
import { getListedStores } from "@/lib/queries/stores";

const APP_URL = process.env.NEXT_PUBLIC_APP_URL ?? "https://salishforge.com";

/** Without this the list would be fixed at build time. */
export const revalidate = 3600;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const now = new Date();
  const productRows = await db
    .select({ slug: products.slug, updatedAt: products.updatedAt })
    .from(products)
    .where(eq(products.status, "active"));

  const listedStores = await getListedStores();

  return [
    { url: `${APP_URL}/`, lastModified: now, changeFrequency: "weekly", priority: 1.0 },
    { url: `${APP_URL}/products`, lastModified: now, changeFrequency: "weekly", priority: 0.9 },
    { url: `${APP_URL}/about`, lastModified: now, changeFrequency: "monthly", priority: 0.5 },
    ...productRows.map((p) => ({
      url: `${APP_URL}/products/${p.slug}`,
      lastModified: p.updatedAt,
      changeFrequency: "weekly" as const,
      priority: 0.8,
    })),
    ...(listedStores.length > 0
      ? [{ url: `${APP_URL}/shops`, lastModified: now, changeFrequency: "weekly" as const, priority: 0.6 }]
      : []),
    ...listedStores.map((s) => ({
      url: `${APP_URL}/s/${s.slug}`,
      lastModified: s.updatedAt,
      changeFrequency: "weekly" as const,
      priority: 0.6,
    })),
  ];
}
