import Link from "next/link";
import { notFound } from "next/navigation";

import { formatPriceCents } from "@/lib/display/product";
import { getStoreListings, getVisibleStore } from "@/lib/queries/stores";

import { ProductPicture, availabilityText } from "../_components";

export const dynamic = "force-dynamic";

export default async function StoreHome({
  params,
}: {
  params: Promise<{ store: string }>;
}) {
  const store = await getVisibleStore((await params).store);
  if (!store) notFound();
  const listings = await getStoreListings(store.id);

  return (
    <>
      <h1 className="sr-only">{store.name}</h1>
      {store.blurb ? (
        <p
          className="max-w-2xl mb-12 text-[color:var(--color-ink-800)]"
          style={{ textWrap: "pretty" }}
        >
          {store.blurb}
        </p>
      ) : null}
      {listings.length === 0 ? (
        <p className="text-[color:var(--color-ink-800)]">
          Nothing for sale yet. Check back soon.
        </p>
      ) : (
        <ul className="grid grid-cols-2 lg:grid-cols-3 gap-x-4 md:gap-x-8 gap-y-10 md:gap-y-14">
          {listings.map((listing) => {
            const { storeProduct } = listing;
            const availability = availabilityText(listing);
            return (
              <li key={storeProduct.id}>
                <Link
                  href={`/s/${store.slug}/p/${storeProduct.slug}` as never}
                  className="group block"
                >
                  <ProductPicture listing={listing} className="mb-4" />
                  <h2
                    className="font-display text-lg md:text-2xl leading-tight underline-offset-4 decoration-[color:var(--store-accent)] group-hover:underline"
                    style={{ fontVariationSettings: '"opsz" 28, "wght" 440' }}
                  >
                    {storeProduct.name}
                  </h2>
                  <p className="mt-1 font-mono text-sm nums-tabular">
                    {formatPriceCents(storeProduct.retailPriceCents)}
                  </p>
                  {availability ? (
                    <p className="mt-1 text-sm text-[color:var(--color-ink-600)] nums-tabular">
                      {availability}
                    </p>
                  ) : null}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
