import type { Metadata } from "next";
import Link from "next/link";

import { SiteFooter } from "@/components/brand/SiteFooter";
import { SiteHeader } from "@/components/brand/SiteHeader";
import { getListedStores } from "@/lib/queries/stores";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Partner shops",
  description: "Shops whose merchandise is made by Salishforge.",
};

export default async function ShopsPage() {
  const shops = await getListedStores();
  return (
    <>
      <SiteHeader />
      <main className="px-6 md:px-14 pt-12 md:pt-20 pb-12">
        <h1
          className="font-display text-4xl md:text-6xl leading-[1.05] mb-12"
          style={{ fontVariationSettings: '"opsz" 96, "wght" 400' }}
        >
          Partner shops.
        </h1>
        {shops.length === 0 ? (
          <p className="text-[color:var(--color-ink-800)]">No shops are listed yet.</p>
        ) : (
          <ul className="max-w-3xl">
            {shops.map((s) => (
              <li key={s.id} className="border-t border-[color:var(--color-paper-300)]">
                <Link href={`/s/${s.slug}` as never} className="group block py-6">
                  <h2
                    className="font-display text-2xl md:text-3xl underline-offset-4 group-hover:underline"
                    style={{ fontVariationSettings: '"opsz" 32, "wght" 440' }}
                  >
                    {s.name}
                  </h2>
                  {s.blurb ? (
                    <p className="mt-2 text-[color:var(--color-ink-800)]">{s.blurb}</p>
                  ) : null}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </main>
      <SiteFooter />
    </>
  );
}
