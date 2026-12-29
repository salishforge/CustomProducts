import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { getSession } from "@/lib/auth";
import { formatPriceCents } from "@/lib/display/product";
import { getStoreCart, getVisibleStore } from "@/lib/queries/stores";
import type { CheckoutProblem } from "@/lib/stores/checkout";

import {
  removeStoreCartItemAction,
  startStoreCheckoutAction,
  updateStoreCartItemAction,
} from "../../_actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Cart" };

const NOTICES: Record<Exclude<CheckoutProblem, "empty">, string> = {
  sold_out:
    "There aren't enough left of something in your cart. Lower the quantity or remove it, then check out again.",
  unavailable: "Something in your cart is no longer for sale. Remove it to check out.",
  price_changed: "A price changed since you added it. The cart now shows the current price.",
  store_closed: "This store isn't accepting orders right now.",
};

export default async function StoreCartPage({
  params,
  searchParams,
}: {
  params: Promise<{ store: string }>;
  searchParams: Promise<{ notice?: string }>;
}) {
  const store = await getVisibleStore((await params).store);
  if (!store) notFound();
  const { notice } = await searchParams;
  const session = await getSession().catch(() => null);
  const { lines, subtotalCents } = await getStoreCart(session?.user?.id ?? null, store.id);
  const message = Object.entries(NOTICES).find(([key]) => key === notice)?.[1];

  return (
    <div className="max-w-3xl">
      <h1
        className="font-display text-4xl md:text-5xl leading-[1.05] mb-8"
        style={{ fontVariationSettings: '"opsz" 72, "wght" 400' }}
      >
        Cart
      </h1>
      {message ? (
        <p role="status" className="mb-8 p-4 border border-[color:var(--color-ink-800)]">
          {message}
        </p>
      ) : null}

      {lines.length === 0 ? (
        <p className="text-[color:var(--color-ink-800)]">
          Your cart is empty.{" "}
          <Link href={`/s/${store.slug}` as never} className="underline underline-offset-4">
            Back to {store.name}
          </Link>
        </p>
      ) : (
        <>
          <ul>
            {lines.map(({ item, storeProduct }) => (
              <li
                key={item.id}
                className="py-5 border-t border-[color:var(--color-paper-300)] flex flex-wrap items-center justify-between gap-x-6 gap-y-3"
              >
                <Link
                  href={`/s/${store.slug}/p/${storeProduct.slug}` as never}
                  className="basis-full sm:basis-auto sm:flex-1 font-display text-xl"
                  style={{ fontVariationSettings: '"opsz" 24, "wght" 440' }}
                >
                  {storeProduct.name}
                </Link>
                <div className="flex items-center gap-4">
                  <form action={updateStoreCartItemAction} className="flex items-center gap-2">
                    <input type="hidden" name="storeId" value={store.id} />
                    <input type="hidden" name="cartItemId" value={item.id} />
                    <input
                      type="number"
                      name="quantity"
                      aria-label={`Quantity of ${storeProduct.name}`}
                      min={1}
                      max={99}
                      defaultValue={item.quantity}
                      className="w-16 px-2 py-2 text-center border border-[color:var(--color-paper-300)] focus:border-[color:var(--color-ink-800)] focus:outline-none nums-tabular"
                    />
                    <button type="submit" className="py-2 text-sm underline underline-offset-4">
                      Update
                    </button>
                  </form>
                  <form action={removeStoreCartItemAction}>
                    <input type="hidden" name="storeId" value={store.id} />
                    <input type="hidden" name="cartItemId" value={item.id} />
                    <button type="submit" className="py-2 text-sm underline underline-offset-4">
                      Remove
                    </button>
                  </form>
                </div>
                <p className="w-24 text-right font-mono nums-tabular">
                  {formatPriceCents(item.unitPriceCents * item.quantity)}
                </p>
              </li>
            ))}
          </ul>
          <dl className="py-5 border-t border-[color:var(--color-ink-800)] flex flex-col gap-2 nums-tabular">
            <div className="flex justify-between">
              <dt>Subtotal</dt>
              <dd className="font-mono">{formatPriceCents(subtotalCents)}</dd>
            </div>
            <div className="flex justify-between text-[color:var(--color-ink-600)]">
              <dt>Shipping</dt>
              <dd className="font-mono">
                {store.flatShippingCents === 0 ? "Free" : formatPriceCents(store.flatShippingCents)}
              </dd>
            </div>
          </dl>
          <form action={startStoreCheckoutAction}>
            <input type="hidden" name="storeId" value={store.id} />
            <button
              type="submit"
              className="w-full px-6 py-4 bg-[color:var(--color-ink-950)] text-[color:var(--color-paper-50)] font-mono text-xs uppercase tracking-[0.18em] hover:bg-[color:var(--color-ink-800)] transition-colors"
            >
              Checkout
            </button>
          </form>
          <p className="mt-3 text-sm text-[color:var(--color-ink-600)]">
            Ships to US addresses. Any sales tax is added on the payment page.
          </p>
        </>
      )}
    </div>
  );
}
