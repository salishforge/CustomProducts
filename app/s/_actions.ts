"use server";

/*
 * Buyer actions for client stores. These are public endpoints: every one works
 * only on the caller's own cart, resolved from their session or cookie.
 */

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ZodType, ZodTypeDef } from "zod";

import { db } from "@/lib/db/client";
import { newId } from "@/lib/db/id";
import { cartItems, storeProducts, stores, type Store } from "@/drizzle/schema";
import { getSession } from "@/lib/auth";
import { findCurrentCart, getOrCreateCart } from "@/lib/cart/session";
import {
  addStoreProductSchema,
  storeCartLineSchema,
  storeCartQuantitySchema,
  storeCheckoutSchema,
} from "@/lib/parse/stores";
import { stripeClient } from "@/lib/stripe/client";
import {
  STRIPE_SESSION_MINUTES,
  attachStripeSession,
  expireStoreCheckout,
  openCheckoutsForCart,
  openStoreCheckout,
} from "@/lib/stores/checkout";

function parseForm<T>(schema: ZodType<T, ZodTypeDef, unknown>, formData: FormData): T {
  return schema.parse(Object.fromEntries(formData));
}

async function currentCustomerId(): Promise<string | null> {
  const session = await getSession().catch(() => null);
  return session?.user?.id ?? null;
}

function cartPath(store: Pick<Store, "slug">, notice?: string): never {
  redirect(`/s/${store.slug}/cart${notice ? `?notice=${notice}` : ""}` as never);
}

async function storeById(storeId: string): Promise<Store> {
  const [store] = await db.select().from(stores).where(eq(stores.id, storeId)).limit(1);
  if (!store) throw new Error("Store not found");
  return store;
}

export async function addStoreProductAction(formData: FormData): Promise<void> {
  const { storeProductId, quantity } = parseForm(addStoreProductSchema, formData);
  const [row] = await db
    .select({ product: storeProducts, store: stores })
    .from(storeProducts)
    .innerJoin(stores, eq(stores.id, storeProducts.storeId))
    .where(eq(storeProducts.id, storeProductId))
    .limit(1);
  if (!row) throw new Error("Product not found");
  const { product, store } = row;
  if (store.status !== "live") cartPath(store, "store_closed");
  if (product.status !== "active") cartPath(store, "unavailable");

  const cart = await getOrCreateCart(await currentCustomerId(), store.id);
  const [existing] = await db
    .select()
    .from(cartItems)
    .where(and(eq(cartItems.cartId, cart.id), eq(cartItems.storeProductId, product.id)))
    .limit(1);
  if (existing) {
    await db
      .update(cartItems)
      .set({
        quantity: Math.min(99, existing.quantity + quantity),
        unitPriceCents: product.retailPriceCents,
      })
      .where(eq(cartItems.id, existing.id));
  } else {
    await db.insert(cartItems).values({
      id: newId(),
      cartId: cart.id,
      productVariantId: product.productVariantId,
      storeProductId: product.id,
      quantity,
      unitPriceCents: product.retailPriceCents,
    });
  }
  cartPath(store);
}

export async function updateStoreCartItemAction(formData: FormData): Promise<void> {
  const { storeId, cartItemId, quantity } = parseForm(storeCartQuantitySchema, formData);
  const cart = await findCurrentCart(await currentCustomerId(), storeId);
  if (!cart) return;
  await db
    .update(cartItems)
    .set({ quantity })
    .where(and(eq(cartItems.id, cartItemId), eq(cartItems.cartId, cart.id)));
  revalidatePath("/s/[store]/cart", "page");
}

export async function removeStoreCartItemAction(formData: FormData): Promise<void> {
  const { storeId, cartItemId } = parseForm(storeCartLineSchema, formData);
  const cart = await findCurrentCart(await currentCustomerId(), storeId);
  if (!cart) return;
  await db
    .delete(cartItems)
    .where(and(eq(cartItems.id, cartItemId), eq(cartItems.cartId, cart.id)));
  revalidatePath("/s/[store]/cart", "page");
}

/** Close any payment page the buyer left open for this cart, so the cart can't
 *  be paid twice. Returns true if one of them was already paid. */
async function closeEarlierCheckouts(cartId: string): Promise<boolean> {
  const stripe = stripeClient();
  for (const previous of await openCheckoutsForCart(cartId)) {
    const sessionId = previous.stripeCheckoutSessionId;
    if (sessionId) {
      const session = await stripe.checkout.sessions.retrieve(sessionId);
      if (session.status === "complete") return true;
      if (session.status === "open") await stripe.checkout.sessions.expire(sessionId);
    }
    await expireStoreCheckout(previous.id);
  }
  return false;
}

export async function startStoreCheckoutAction(formData: FormData): Promise<void> {
  const { storeId } = parseForm(storeCheckoutSchema, formData);
  const store = await storeById(storeId);
  const cart = await findCurrentCart(await currentCustomerId(), storeId);
  if (!cart) cartPath(store);

  if (await closeEarlierCheckouts(cart.id)) {
    // Paid moments ago; the webhook is still on its way.
    redirect(`/s/${store.slug}/thanks` as never);
  }

  const opened = await openStoreCheckout(cart.id);
  if (!opened.ok) cartPath(store, opened.problem === "empty" ? undefined : opened.problem);

  const url = await createStripeSession(opened).catch(async (err: unknown) => {
    await expireStoreCheckout(opened.checkoutId);
    throw err;
  });
  redirect(url as never);
}

async function createStripeSession(
  opened: Extract<Awaited<ReturnType<typeof openStoreCheckout>>, { ok: true }>,
): Promise<string> {
  const { store, checkoutId, lines } = opened;
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
  const collectTax = process.env.STRIPE_TAX_ENABLED === "true";
  const taxBehavior = collectTax ? ({ tax_behavior: "exclusive" } as const) : {};

  const session = await stripeClient().checkout.sessions.create({
    mode: "payment",
    line_items: lines.map(({ product, quantity }) => ({
      quantity,
      price_data: {
        currency: "usd",
        unit_amount: product.retailPriceCents,
        ...taxBehavior,
        product_data: { name: product.name, metadata: { storeProductId: product.id } },
      },
    })),
    payment_method_types: ["card"],
    automatic_tax: { enabled: collectTax },
    shipping_address_collection: { allowed_countries: ["US"] },
    shipping_options: [
      {
        shipping_rate_data: {
          type: "fixed_amount",
          display_name: "Standard shipping",
          fixed_amount: { amount: store.flatShippingCents, currency: "usd" },
          ...taxBehavior,
        },
      },
    ],
    custom_text: {
      submit: { message: `${store.name} orders are made, billed and shipped by Salishforge.` },
    },
    expires_at: Math.floor(Date.now() / 1000) + STRIPE_SESSION_MINUTES * 60,
    metadata: { storeCheckoutId: checkoutId },
    success_url: `${appUrl}/s/${store.slug}/thanks`,
    cancel_url: `${appUrl}/s/${store.slug}/cart`,
  });
  if (!session.url) throw new Error("Stripe did not return a checkout URL");
  await attachStripeSession(checkoutId, session.id);
  return session.url;
}
