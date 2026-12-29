import Link from "next/link";

import { requireAdmin } from "@/lib/auth";

import { PageTitle, StoreForm } from "../_forms";

export default async function NewStorePage() {
  await requireAdmin();
  return (
    <div className="max-w-2xl">
      <PageTitle eyebrow={<Link href="/admin/stores">← Client stores</Link>}>New store.</PageTitle>
      <StoreForm />
    </div>
  );
}
