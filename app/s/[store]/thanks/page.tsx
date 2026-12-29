import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { getVisibleStore } from "@/lib/queries/stores";

export const metadata: Metadata = { title: "Order placed" };

/*
 * Stripe's return page. The order itself is created by the webhook, which may
 * not have arrived yet, so this doesn't look one up.
 */
export default async function StoreThanksPage({
  params,
}: {
  params: Promise<{ store: string }>;
}) {
  const store = await getVisibleStore((await params).store);
  if (!store) notFound();
  return (
    <div className="max-w-xl">
      <h1
        className="font-display text-4xl md:text-5xl leading-[1.05]"
        style={{ fontVariationSettings: '"opsz" 72, "wght" 400' }}
      >
        Thank you. Your order is in.
      </h1>
      <p className="mt-6 text-[color:var(--color-ink-800)]" style={{ textWrap: "pretty" }}>
        A confirmation with your order number is on its way to your email.
        Salishforge makes and ships {store.name} orders, so that name will be on
        your card statement.
      </p>
      <p className="mt-8">
        <Link href={`/s/${store.slug}` as never} className="underline underline-offset-4">
          Back to {store.name}
        </Link>
      </p>
    </div>
  );
}
