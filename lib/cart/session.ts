/*
 * Cart session resolver.
 *
 * Authed customers: carts are owned by customers.id.
 * Guests: a random session_token in an HttpOnly cookie identifies the shopper.
 * The token is created lazily on the first cart mutation.
 *
 * Either way a shopper has at most one open cart per store, where a null
 * storeId is the main Salishforge catalog.
 */

import { cookies } from "next/headers";
import { and, eq, isNull, type SQL } from "drizzle-orm";

import { db } from "@/lib/db/client";
import { newId } from "@/lib/db/id";
import { carts, type Cart } from "@/drizzle/schema";

const CART_COOKIE = "sf_cart";
const COOKIE_MAX_AGE = 60 * 60 * 24 * 30; // 30 days

async function findOpenCart(owner: SQL, storeId: string | null): Promise<Cart | null> {
  const [existing] = await db
    .select()
    .from(carts)
    .where(
      and(
        owner,
        eq(carts.status, "open"),
        storeId ? eq(carts.storeId, storeId) : isNull(carts.storeId),
      ),
    )
    .limit(1);
  return existing ?? null;
}

export async function getOrCreateCart(
  customerId: string | null,
  storeId: string | null = null,
): Promise<Cart> {
  const existing = await findCurrentCart(customerId, storeId);
  if (existing) return existing;

  let sessionToken: string | null = null;
  if (!customerId) {
    // Keep a token the shopper already has: it may also identify open carts in
    // other stores, which a new token would orphan.
    const jar = await cookies();
    sessionToken = jar.get(CART_COOKIE)?.value ?? `g_${newId()}`;
    jar.set(CART_COOKIE, sessionToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: COOKIE_MAX_AGE,
    });
  }

  const [created] = await db
    .insert(carts)
    .values({ id: newId(), customerId, sessionToken, storeId, status: "open" })
    .returning();
  if (!created) throw new Error("cart not found after insert");
  return created;
}

export async function findCurrentCart(
  customerId: string | null,
  storeId: string | null = null,
): Promise<Cart | null> {
  if (customerId) return findOpenCart(eq(carts.customerId, customerId), storeId);
  const jar = await cookies();
  const token = jar.get(CART_COOKIE)?.value;
  return token ? findOpenCart(eq(carts.sessionToken, token), storeId) : null;
}
