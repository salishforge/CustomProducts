import Link from "next/link";
import { asc } from "drizzle-orm";

import { stores } from "@/drizzle/schema";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db/client";
import { formatPriceCents } from "@/lib/display/product";
import { storeBalanceCents } from "@/lib/ledger/post";

import { PageTitle } from "./_forms";

export const dynamic = "force-dynamic";

export default async function AdminStores() {
  await requireAdmin();
  const rows = await db.select().from(stores).orderBy(asc(stores.name));
  const balances = await Promise.all(rows.map((s) => storeBalanceCents(s.id)));

  return (
    <div className="max-w-5xl">
      <div className="flex items-start justify-between">
        <PageTitle eyebrow="Commerce">Client stores.</PageTitle>
        <Link
          href="/admin/stores/new"
          className="inline-flex items-center px-5 py-2.5 bg-[color:var(--color-ink-950)] text-[color:var(--color-paper-50)] font-mono text-xs uppercase tracking-[0.22em] hover:bg-[color:var(--color-ember-900)] transition-colors"
        >
          + New store
        </Link>
      </div>
      {rows.length === 0 ? (
        <p className="text-sm text-[color:var(--color-ink-600)]">
          No stores yet. Create one, add products, then set it live.
        </p>
      ) : (
        <table className="w-full border-collapse">
          <thead>
            <tr className="border-b border-[color:var(--color-paper-300)] text-left font-mono text-[0.65rem] uppercase tracking-[0.22em] text-[color:var(--color-ink-600)]">
              <th className="py-3 font-normal">Store</th>
              <th className="py-3 font-normal">Status</th>
              <th className="py-3 font-normal">Visibility</th>
              <th className="py-3 font-normal text-right">You owe</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((s, i) => (
              <tr key={s.id} className="border-b border-[color:var(--color-paper-200)]">
                <td className="py-4">
                  <Link href={`/admin/stores/${s.id}` as never} className="font-display text-lg hover:underline">
                    {s.name}
                  </Link>
                  <div className="font-mono text-xs text-[color:var(--color-ink-600)]">/s/{s.slug}</div>
                </td>
                <td className="py-4 text-sm">{s.status}</td>
                <td className="py-4 text-sm">{s.listed ? "listed" : "link only"}</td>
                <td className="py-4 text-right font-mono text-sm nums-tabular">
                  {formatPriceCents(balances[i] ?? 0)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
