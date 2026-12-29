import Link from "next/link";
import { eq } from "drizzle-orm";
import { notFound } from "next/navigation";

import { SiteFooter } from "@/components/brand/SiteFooter";
import { SiteHeader } from "@/components/brand/SiteHeader";
import { OrderProgress } from "@/components/order/OrderProgress";
import { requireSession } from "@/lib/auth";
import { db } from "@/lib/db/client";
import { customers } from "@/drizzle/schema";
import { getOrderDetail } from "@/lib/queries/orders";

export const dynamic = "force-dynamic";

export default async function CustomerOrderDetail({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await requireSession();
  const [customer] = await db
    .select()
    .from(customers)
    .where(eq(customers.email, session.user.email))
    .limit(1);
  const detail = await getOrderDetail(id);
  if (!customer || detail?.order.customerId !== customer.id) notFound();

  return (
    <>
      <SiteHeader />
      <main className="px-6 md:px-14 pt-12 md:pt-20 pb-12">
        <Link
          href="/account"
          className="inline-block mb-6 font-mono text-[0.65rem] uppercase tracking-[0.22em] text-[color:var(--color-ink-600)] hover:text-[color:var(--color-ink-950)] transition-colors"
        >
          ← Account
        </Link>
        <OrderProgress detail={detail} />
      </main>
      <SiteFooter />
    </>
  );
}
