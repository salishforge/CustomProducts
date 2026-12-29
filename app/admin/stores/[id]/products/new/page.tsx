import Link from "next/link";
import { eq } from "drizzle-orm";
import { notFound } from "next/navigation";

import { stores } from "@/drizzle/schema";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db/client";

import { listBlanks } from "../../../_blanks";
import { PageTitle, StoreProductForm } from "../../../_forms";

export const dynamic = "force-dynamic";

export default async function NewStoreProductPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireAdmin();
  const { id } = await params;
  const [store] = await db.select().from(stores).where(eq(stores.id, id)).limit(1);
  if (!store) notFound();
  return (
    <div className="max-w-2xl">
      <PageTitle eyebrow={<Link href={`/admin/stores/${id}` as never}>← {store.name}</Link>}>
        New product.
      </PageTitle>
      <StoreProductForm storeId={id} blanks={await listBlanks()} />
    </div>
  );
}
