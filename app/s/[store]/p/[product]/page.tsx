import type { Metadata } from "next";
import { notFound } from "next/navigation";

import {
  displayDecoration,
  formatDimensionsMm,
  formatPriceCents,
} from "@/lib/display/product";
import { getStoreListings, getVisibleStore } from "@/lib/queries/stores";

import { addStoreProductAction } from "../../../_actions";
import { ProductPicture, availabilityText } from "../../../_components";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ store: string; product: string }> };

async function load({ params }: Params) {
  const { store: storeSlug, product } = await params;
  const store = await getVisibleStore(storeSlug);
  if (!store) return null;
  const [listing] = await getStoreListings(store.id, product);
  return listing ?? null;
}

export async function generateMetadata(props: Params): Promise<Metadata> {
  const listing = await load(props);
  return listing ? { title: listing.storeProduct.name } : {};
}

export default async function StoreProductPage(props: Params) {
  const listing = await load(props);
  if (!listing) notFound();
  const { storeProduct, product, variant, available } = listing;
  const dimensions = formatDimensionsMm(variant.dimensionsMm);
  const availability = availabilityText(listing);
  const soldOut = available === 0;

  return (
    <article className="grid grid-cols-1 md:grid-cols-12 gap-8 md:gap-16">
      <ProductPicture listing={listing} className="md:col-span-7" />
      <div className="md:col-span-5">
        <h1
          className="font-display text-4xl md:text-5xl leading-[1.05]"
          style={{ fontVariationSettings: '"opsz" 72, "wght" 400', textWrap: "balance" }}
        >
          {storeProduct.name}
        </h1>
        <p
          className="mt-5 font-display text-3xl nums-tabular"
          style={{ fontVariationSettings: '"opsz" 36, "wght" 440' }}
        >
          {formatPriceCents(storeProduct.retailPriceCents)}
        </p>
        {availability ? (
          <p className="mt-2 text-[color:var(--color-ink-800)] nums-tabular">{availability}</p>
        ) : null}

        {storeProduct.description ? (
          <p
            className="mt-6 whitespace-pre-line text-[color:var(--color-ink-800)]"
            style={{ textWrap: "pretty" }}
          >
            {storeProduct.description}
          </p>
        ) : null}

        <form action={addStoreProductAction} className="mt-8 flex gap-3">
          <input type="hidden" name="storeProductId" value={storeProduct.id} />
          <label className="sr-only" htmlFor="quantity">
            Quantity
          </label>
          <input
            id="quantity"
            name="quantity"
            type="number"
            min={1}
            max={Math.min(99, available ?? 99)}
            defaultValue={1}
            disabled={soldOut}
            className="w-20 px-3 py-4 text-center border border-[color:var(--color-paper-300)] focus:border-[color:var(--color-ink-800)] focus:outline-none nums-tabular disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={soldOut}
            className="flex-1 px-6 py-4 bg-[color:var(--color-ink-950)] text-[color:var(--color-paper-50)] font-mono text-xs uppercase tracking-[0.18em] hover:bg-[color:var(--color-ink-800)] transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {soldOut ? "Sold out" : "Add to cart"}
          </button>
        </form>

        <dl className="mt-10 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm nums-tabular">
          <dt className="text-[color:var(--color-ink-600)]">Finish</dt>
          <dd>{displayDecoration(product.decorationMethod)}</dd>
          {dimensions ? (
            <>
              <dt className="text-[color:var(--color-ink-600)]">Size</dt>
              <dd>{dimensions}</dd>
            </>
          ) : null}
          <dt className="text-[color:var(--color-ink-600)]">Ships in</dt>
          <dd>{product.leadTimeDays} days</dd>
        </dl>
      </div>
    </article>
  );
}
