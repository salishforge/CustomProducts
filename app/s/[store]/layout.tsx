import type { Metadata } from "next";
import type { CSSProperties } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";

import { imageUrl } from "@/lib/cloudflare-images/client";
import { getVisibleStore } from "@/lib/queries/stores";

/*
 * Client store shell. The client's name and color lead; Salishforge appears
 * once, in the footer, as the maker. --store-accent is decorative only, since a
 * client can pick a color that would be unreadable as text or on a button.
 */

type Params = { params: Promise<{ store: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const store = await getVisibleStore((await params).store);
  if (!store) return {};
  const indexable = store.status === "live" && store.listed;
  return {
    title: { absolute: store.name, template: `%s · ${store.name}` },
    description: store.blurb ?? `${store.name} merchandise, made by Salishforge.`,
    robots: indexable ? undefined : { index: false, follow: false },
  };
}

export default async function StoreLayout({
  children,
  params,
}: Params & { children: React.ReactNode }) {
  const store = await getVisibleStore((await params).store);
  if (!store) notFound();
  const home = `/s/${store.slug}` as never;
  const accent = {
    "--store-accent": store.accentColor ?? "var(--color-ember-500)",
  } as CSSProperties;

  return (
    <div style={accent} className="min-h-dvh flex flex-col">
      <div aria-hidden className="h-1 bg-[color:var(--store-accent)]" />
      {store.status === "draft" ? (
        <p className="px-6 md:px-14 py-3 bg-[color:var(--color-paper-200)] font-mono text-xs uppercase tracking-[0.18em]">
          Draft preview. Only you can see this store.
        </p>
      ) : null}
      <header className="px-6 pt-8 pb-6 md:px-14 md:pt-10 md:pb-8 flex items-center justify-between gap-6">
        <Link
          href={home}
          className="font-display text-2xl md:text-3xl tracking-tight flex items-center gap-4"
          style={{ fontVariationSettings: '"opsz" 32, "wght" 460' }}
        >
          {store.logoImageId ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img src={imageUrl(store.logoImageId)} alt="" className="h-12 w-auto" />
          ) : null}
          {store.name}
        </Link>
        {store.status === "paused" ? null : (
          <Link
            href={`/s/${store.slug}/cart` as never}
            className="py-3 font-mono text-xs uppercase tracking-[0.18em] text-[color:var(--color-ink-800)] hover:text-[color:var(--color-ink-950)] transition-colors"
          >
            Cart
          </Link>
        )}
      </header>

      <main className="flex-1 px-6 md:px-14 pt-6 md:pt-10 pb-12">
        {store.status === "paused" ? (
          <p className="max-w-md text-[color:var(--color-ink-800)]">
            {store.name} is taking a break and isn&rsquo;t accepting orders right
            now. Orders already placed are still being made and shipped.
          </p>
        ) : (
          children
        )}
      </main>

      <footer className="px-6 md:px-14 mt-20 pb-12">
        <p className="hairline hairline-t pt-8 font-mono text-xs uppercase tracking-[0.18em] text-[color:var(--color-ink-600)]">
          Made and shipped by{" "}
          <Link href="/" className="underline underline-offset-4">
            Salishforge
          </Link>
        </p>
      </footer>
    </div>
  );
}
