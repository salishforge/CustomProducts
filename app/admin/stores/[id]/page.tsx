import Link from "next/link";
import { asc, desc, eq } from "drizzle-orm";
import { notFound } from "next/navigation";

import { ledgerAccounts, ledgerEntries, storeProducts, stores } from "@/drizzle/schema";
import { ActionForm } from "@/components/admin/ActionForm";
import { Field, NumberInput, SelectInput, TextInput } from "@/components/admin/Field";
import { StoreImageUpload } from "@/components/admin/StoreImageUpload";
import { requireAdmin } from "@/lib/auth";
import { imageUrl } from "@/lib/cloudflare-images/client";
import { db } from "@/lib/db/client";
import { formatPriceCents } from "@/lib/display/product";
import { storeBalanceCents } from "@/lib/ledger/post";
import { unitMarginCents } from "@/lib/stores/economics";

import { recordLedgerEntryAction } from "../_actions";
import { PageTitle, SectionTitle, StoreForm } from "../_forms";

export const dynamic = "force-dynamic";

const LEDGER_ROWS = 50;

export default async function AdminStorePage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdmin();
  const { id } = await params;
  const [store] = await db.select().from(stores).where(eq(stores.id, id)).limit(1);
  if (!store) notFound();

  const [listings, balance, entries] = await Promise.all([
    db
      .select()
      .from(storeProducts)
      .where(eq(storeProducts.storeId, id))
      .orderBy(asc(storeProducts.sortOrder), asc(storeProducts.name)),
    storeBalanceCents(id),
    db
      .select({ entry: ledgerEntries })
      .from(ledgerEntries)
      .innerJoin(ledgerAccounts, eq(ledgerAccounts.id, ledgerEntries.accountId))
      .where(eq(ledgerAccounts.key, `store_payable:${id}`))
      .orderBy(desc(ledgerEntries.createdAt))
      .limit(LEDGER_ROWS),
  ]);
  const taxOff = process.env.STRIPE_TAX_ENABLED !== "true";

  return (
    <div className="max-w-4xl flex flex-col gap-14">
      <div>
        <PageTitle eyebrow={<Link href="/admin/stores">← Client stores</Link>}>{store.name}</PageTitle>
        <Link href={`/s/${store.slug}` as never} className="text-sm underline underline-offset-4">
          Open /s/{store.slug}
        </Link>
        {store.status === "live" && taxOff ? (
          <p role="alert" className="mt-6 p-4 border border-[color:var(--color-ember-700)] text-sm">
            This store is live but sales tax isn&rsquo;t being collected. Turn on
            Stripe Tax, then set STRIPE_TAX_ENABLED=true.
          </p>
        ) : null}
      </div>

      <section>
        <div className="flex items-baseline justify-between">
          <SectionTitle>Products</SectionTitle>
          <Link
            href={`/admin/stores/${id}/products/new` as never}
            className="text-sm underline underline-offset-4"
          >
            Add product
          </Link>
        </div>
        {listings.length === 0 ? (
          <p className="text-sm text-[color:var(--color-ink-600)]">No products yet.</p>
        ) : (
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b border-[color:var(--color-paper-300)] text-left text-[color:var(--color-ink-600)]">
                <th className="py-2 font-normal">Name</th>
                <th className="py-2 font-normal">Status</th>
                <th className="py-2 font-normal">Sold</th>
                <th className="py-2 font-normal text-right">Retail</th>
                <th className="py-2 font-normal text-right">Base cost</th>
                <th className="py-2 font-normal text-right">Client keeps</th>
              </tr>
            </thead>
            <tbody className="nums-tabular">
              {listings.map((p) => (
                <tr key={p.id} className="border-b border-[color:var(--color-paper-200)]">
                  <td className="py-3">
                    <Link
                      href={`/admin/stores/${id}/products/${p.id}` as never}
                      className="underline underline-offset-4"
                    >
                      {p.name}
                    </Link>
                  </td>
                  <td className="py-3">{p.status}</td>
                  <td className="py-3">
                    {p.unitsSold}
                    {p.fulfillmentMode === "limited_edition" ? ` of ${p.editionSize}` : ""}
                    {p.fulfillmentMode === "stocked" ? ` (${p.stockOnHand} in stock)` : ""}
                  </td>
                  <td className="py-3 text-right font-mono">{formatPriceCents(p.retailPriceCents)}</td>
                  <td className="py-3 text-right font-mono">
                    {formatPriceCents(p.producerPayoutCents + p.platformFeeCents)}
                  </td>
                  <td className="py-3 text-right font-mono">
                    {formatPriceCents(unitMarginCents(p, store.processingFeeShareBps))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section>
        <SectionTitle>Balance</SectionTitle>
        <p
          className="font-display text-4xl nums-tabular"
          style={{ fontVariationSettings: '"opsz" 48, "wght" 440' }}
        >
          {formatPriceCents(Math.abs(balance))}
        </p>
        <p className="mt-1 text-sm text-[color:var(--color-ink-600)]">
          {balance >= 0 ? `You owe ${store.name}` : `${store.name} owes you`}. Refunds
          aren&rsquo;t deducted automatically yet: record them as an adjustment.
        </p>
        {entries.length > 0 ? (
          <table className="mt-6 w-full border-collapse text-sm nums-tabular">
            <tbody>
              {entries.map(({ entry }) => (
                <tr key={entry.id} className="border-t border-[color:var(--color-paper-200)]">
                  <td className="py-2 font-mono text-xs">{entry.createdAt.toLocaleDateString()}</td>
                  <td className="py-2">{entry.kind}</td>
                  <td className="py-2">
                    {entry.orderId ? (
                      <Link
                        href={`/admin/orders/${entry.orderId}` as never}
                        className="underline underline-offset-4"
                      >
                        {entry.memo}
                      </Link>
                    ) : (
                      entry.memo
                    )}
                  </td>
                  <td className="py-2 text-right font-mono">{formatPriceCents(-entry.amountCents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
        {entries.length === LEDGER_ROWS ? (
          <p className="mt-2 text-sm text-[color:var(--color-ink-600)]">Latest {LEDGER_ROWS} shown.</p>
        ) : null}

        <div className="mt-8 max-w-2xl">
          <ActionForm action={recordLedgerEntryAction} submitLabel="Record">
            <input type="hidden" name="storeId" value={id} />
            <div className="grid grid-cols-3 gap-4">
              <Field label="Type" htmlFor="kind">
                <SelectInput id="kind" name="kind">
                  <option value="payout">Payout you sent</option>
                  <option value="adjustment">Adjustment</option>
                </SelectInput>
              </Field>
              <Field label="Amount (cents)" htmlFor="amountCents" hint="Negative adjustment = client owes more" required>
                <NumberInput id="amountCents" name="amountCents" required />
              </Field>
              <Field label="Note" htmlFor="memo" required>
                <TextInput id="memo" name="memo" required />
              </Field>
            </div>
          </ActionForm>
        </div>
      </section>

      <section className="max-w-2xl">
        <SectionTitle>Settings</SectionTitle>
        <div className="mb-8">
          <StoreImageUpload
            target={{ kind: "store_logo", id }}
            currentUrl={store.logoImageId ? imageUrl(store.logoImageId) : null}
            label="Logo"
          />
        </div>
        <StoreForm store={store} />
      </section>
    </div>
  );
}
