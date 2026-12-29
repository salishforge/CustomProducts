import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { StoreShell } from "@/components/store/StoreShell";
import { getVisibleStore } from "@/lib/queries/stores";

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
  return (
    <StoreShell store={store} preview={store.status === "draft"}>
      {store.status === "paused" ? (
        <p className="max-w-md text-[color:var(--color-ink-800)]">
          {store.name} is taking a break and isn&rsquo;t accepting orders right
          now. Orders already placed are still being made and shipped.
        </p>
      ) : (
        children
      )}
    </StoreShell>
  );
}
