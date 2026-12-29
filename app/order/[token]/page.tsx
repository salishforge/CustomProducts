import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { SiteFooter } from "@/components/brand/SiteFooter";
import { SiteHeader } from "@/components/brand/SiteHeader";
import { OrderProgress } from "@/components/order/OrderProgress";
import { StoreShell } from "@/components/store/StoreShell";
import { getOrderByTrackingToken } from "@/lib/queries/orders";

/*
 * Order tracking for buyers, most of whom have no account. The emailed link is
 * the credential: kept out of search engines and out of the Referer header.
 */

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: { absolute: "Your order" },
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function OrderPage({ params }: { params: Promise<{ token: string }> }) {
  const detail = await getOrderByTrackingToken((await params).token);
  if (!detail) notFound();
  if (detail.store) {
    return (
      <StoreShell store={detail.store}>
        <OrderProgress detail={detail} />
      </StoreShell>
    );
  }
  return (
    <>
      <SiteHeader />
      <main className="px-6 md:px-14 pt-12 md:pt-20 pb-12">
        <OrderProgress detail={detail} />
      </main>
      <SiteFooter />
    </>
  );
}
