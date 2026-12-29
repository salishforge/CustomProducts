/*
 * The only writer to ledger_entries.
 *
 * Every posting is a balanced set of signed entries: debits positive, credits
 * negative, summing to zero. Entries are never edited or deleted; a mistake is
 * corrected by posting another transaction.
 */

import { eq, sql } from "drizzle-orm";

import { db, type DbOrTx, type Tx } from "@/lib/db/client";
import { newId } from "@/lib/db/id";
import {
  ledgerAccounts,
  ledgerEntries,
  type LedgerAccountKind,
  type LedgerEntry,
} from "@/drizzle/schema";

type PostingLine = {
  account: LedgerAccountKind;
  /** Required for store_payable, which is one account per store. */
  storeId?: string;
  amountCents: number;
};

export type SaleSplit = {
  storeId: string;
  taxCents: number;
  shippingCents: number;
  producerPayoutCents: number;
  platformFeeCents: number;
  processingFeeCents: number;
  storeCreditCents: number;
  /** What the buyer actually paid. */
  totalCents: number;
};

/** A paid store order: cash in, and who each part of it belongs to. */
export function salePosting(s: SaleSplit): PostingLine[] {
  return [
    { account: "stripe_clearing", amountCents: s.totalCents },
    { account: "sales_tax_payable", amountCents: -s.taxCents },
    { account: "shipping_revenue", amountCents: -s.shippingCents },
    { account: "producer_payable", amountCents: -s.producerPayoutCents },
    { account: "platform_revenue", amountCents: -s.platformFeeCents },
    { account: "processing_fee_recovery", amountCents: -s.processingFeeCents },
    { account: "store_payable", storeId: s.storeId, amountCents: -s.storeCreditCents },
  ];
}

export function assertBalanced(lines: PostingLine[]): void {
  const sum = lines.reduce((a, l) => a + l.amountCents, 0);
  if (sum !== 0) {
    throw new Error(`Ledger transaction is out of balance by ${sum} cents`);
  }
}

async function accountId(tx: Tx, line: PostingLine): Promise<string> {
  if ((line.account === "store_payable") !== Boolean(line.storeId)) {
    throw new Error(`Ledger account ${line.account} has the wrong owner`);
  }
  const key = line.storeId ? `${line.account}:${line.storeId}` : line.account;
  await tx
    .insert(ledgerAccounts)
    .values({ id: newId(), key, kind: line.account, storeId: line.storeId ?? null })
    .onConflictDoNothing({ target: ledgerAccounts.key });
  const [row] = await tx
    .select({ id: ledgerAccounts.id })
    .from(ledgerAccounts)
    .where(eq(ledgerAccounts.key, key))
    .limit(1);
  if (!row) throw new Error(`Ledger account ${key} missing after insert`);
  return row.id;
}

export async function postLedgerTransaction(
  tx: Tx,
  input: {
    kind: LedgerEntry["kind"];
    lines: PostingLine[];
    actor: string;
    orderId?: string;
    memo?: string;
  },
): Promise<string> {
  assertBalanced(input.lines);
  const transactionId = newId();
  // One transaction timestamp, so entries sort together.
  const createdAt = new Date();
  for (const line of input.lines) {
    if (line.amountCents === 0) continue;
    await tx.insert(ledgerEntries).values({
      id: newId(),
      transactionId,
      accountId: await accountId(tx, line),
      kind: input.kind,
      orderId: input.orderId ?? null,
      amountCents: line.amountCents,
      memo: input.memo ?? null,
      actor: input.actor,
      createdAt,
    });
  }
  return transactionId;
}

/** Cents Salishforge owes the store owner. Negative means they owe us. */
export async function storeBalanceCents(
  storeId: string,
  exec: DbOrTx = db,
): Promise<number> {
  const [row] = await exec
    .select({ sum: sql<number>`coalesce(sum(${ledgerEntries.amountCents}), 0)::int` })
    .from(ledgerEntries)
    .innerJoin(ledgerAccounts, eq(ledgerAccounts.id, ledgerEntries.accountId))
    .where(eq(ledgerAccounts.key, `store_payable:${storeId}`));
  // `0 -` rather than unary minus, which would turn an empty balance into -0.
  return 0 - (row?.sum ?? 0);
}
