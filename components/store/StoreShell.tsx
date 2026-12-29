import type { CSSProperties, ReactNode } from "react";
import Link from "next/link";

import type { Store } from "@/drizzle/schema";
import { imageUrl } from "@/lib/cloudflare-images/client";

/*
 * Client store shell, used by the store's own pages and by its buyers' order
 * pages. The client's name and color lead; Salishforge appears once, in the
 * footer, as the maker. --store-accent is decorative only, since a client can
 * pick a color that would be unreadable as text or on a button.
 */
export function StoreShell({
  store,
  preview = false,
  children,
}: {
  store: Store;
  /** The operator is looking at a store nobody else can open yet. */
  preview?: boolean;
  children: ReactNode;
}) {
  const accent = {
    "--store-accent": store.accentColor ?? "var(--color-ember-500)",
  } as CSSProperties;

  return (
    <div style={accent} className="min-h-dvh flex flex-col">
      <div aria-hidden className="h-1 bg-[color:var(--store-accent)]" />
      {preview ? (
        <p className="px-6 md:px-14 py-3 bg-[color:var(--color-paper-200)] font-mono text-xs uppercase tracking-[0.18em]">
          Draft preview. Only you can see this store.
        </p>
      ) : null}
      <header className="px-6 pt-8 pb-6 md:px-14 md:pt-10 md:pb-8 flex items-center justify-between gap-6">
        <Link
          href={`/s/${store.slug}` as never}
          className="font-display text-2xl md:text-3xl tracking-tight flex items-center gap-4"
          style={{ fontVariationSettings: '"opsz" 32, "wght" 460' }}
        >
          {store.logoImageId ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img src={imageUrl(store.logoImageId)} alt="" className="h-12 w-auto" />
          ) : null}
          {store.name}
        </Link>
        {store.status === "live" || preview ? (
          <Link
            href={`/s/${store.slug}/cart` as never}
            className="py-3 font-mono text-xs uppercase tracking-[0.18em] text-[color:var(--color-ink-800)] hover:text-[color:var(--color-ink-950)] transition-colors"
          >
            Cart
          </Link>
        ) : null}
      </header>

      <main className="flex-1 px-6 md:px-14 pt-6 md:pt-10 pb-12">{children}</main>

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
