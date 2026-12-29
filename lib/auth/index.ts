/*
 * Auth helpers.
 *
 * Wraps @workos-inc/authkit-nextjs so the rest of the app reads from a
 * narrow interface. Role gate for admin lives here so adding new admin
 * routes is one import.
 */

import { withAuth } from "@workos-inc/authkit-nextjs";
import { redirect } from "next/navigation";

const ADMIN_EMAIL_ALLOWLIST = (process.env.ADMIN_EMAIL_ALLOWLIST ?? "")
  .split(",")
  .map((s) => s.trim().toLowerCase())
  .filter(Boolean);

/** Get the current session if any; null for anonymous. */
export async function getSession() {
  return withAuth();
}

/** Require authentication, otherwise redirect to sign-in. */
export async function requireSession() {
  const session = await withAuth({ ensureSignedIn: true });
  return session;
}

function isAdminEmail(email: string | undefined): boolean {
  return email !== undefined && ADMIN_EMAIL_ALLOWLIST.includes(email.toLowerCase());
}

/** Whether the visitor is the operator. For pages that show the operator more,
 *  not for guarding actions: those use requireAdmin. */
export async function isAdmin(): Promise<boolean> {
  const session = await getSession().catch(() => null);
  return isAdminEmail(session?.user?.email);
}

/** Require an admin session. Operator-only paths use this. */
export async function requireAdmin() {
  const session = await withAuth({ ensureSignedIn: true });
  if (!isAdminEmail(session.user.email)) {
    redirect("/");
  }
  return session;
}
