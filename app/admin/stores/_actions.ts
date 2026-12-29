"use server";

/*
 * Operator actions for client stores. They return their problems to ActionForm
 * instead of throwing, so the operator sees which field to fix.
 */

import { and, eq, ne, sql } from "drizzle-orm";
import { revalidatePath, revalidateTag } from "next/cache";
import { redirect } from "next/navigation";
import type { ZodError } from "zod";

import type { FormResult } from "@/components/admin/ActionForm";
import {
  designDrafts,
  organizations,
  productVariants,
  storeProducts,
  stores,
} from "@/drizzle/schema";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db/client";
import { newId } from "@/lib/db/id";
import { formatPriceCents } from "@/lib/display/product";
import { postLedgerTransaction, storeBalanceCents } from "@/lib/ledger/post";
import { designStateSchema } from "@/lib/parse";
import { ledgerEntrySchema, storeProductSchema, storeSchema } from "@/lib/parse/stores";
import { unitMarginCents } from "@/lib/stores/economics";

function problems(error: ZodError): FormResult {
  return {
    errors: error.issues.map((i) => {
      const field = String(i.path[0] ?? "Form")
        .replace(/(Cents|Bps)$/, "")
        .replace(/([A-Z])/g, " $1")
        .toLowerCase();
      return `${field.charAt(0).toUpperCase()}${field.slice(1)}: ${i.message}`;
    }),
  };
}

function field(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
}

/** Active products whose margin would go negative at a given fee share. */
async function underwaterProducts(storeId: string, feeShareBps: number): Promise<string[]> {
  const rows = await db
    .select()
    .from(storeProducts)
    .where(and(eq(storeProducts.storeId, storeId), eq(storeProducts.status, "active")));
  return rows.filter((p) => unitMarginCents(p, feeShareBps) < 0).map((p) => p.name);
}

/** Creates the store when there's no id, otherwise updates it. */
export async function saveStoreAction(_: FormResult, formData: FormData): Promise<FormResult> {
  await requireAdmin();
  const id = field(formData, "id");
  const parsed = storeSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return problems(parsed.error);
  const values = parsed.data;

  const [taken] = await db
    .select({ id: stores.id })
    .from(stores)
    .where(and(eq(stores.slug, values.slug), ne(stores.id, id)))
    .limit(1);
  if (taken) return { errors: [`Slug: another store already uses "${values.slug}"`] };

  if (id) {
    const underwater = await underwaterProducts(id, values.processingFeeShareBps);
    if (underwater.length > 0) {
      return {
        errors: [`At that fee share these would sell at a loss: ${underwater.join(", ")}`],
      };
    }
    await db.update(stores).set({ ...values, updatedAt: new Date() }).where(eq(stores.id, id));
    revalidateTag("stores");
    revalidatePath("/admin/stores", "layout");
    return { saved: true };
  }

  const storeId = newId();
  await db.transaction(async (tx) => {
    const organizationId = newId();
    await tx.insert(organizations).values({ id: organizationId, kind: "store", name: values.name });
    await tx.insert(stores).values({ id: storeId, organizationId, ...values });
  });
  revalidateTag("stores");
  redirect(`/admin/stores/${storeId}`);
}

/** Creates the product when there's no id, otherwise updates it. */
export async function saveStoreProductAction(
  _: FormResult,
  formData: FormData,
): Promise<FormResult> {
  await requireAdmin();
  const id = field(formData, "id");
  const storeId = field(formData, "storeId");
  const parsed = storeProductSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return problems(parsed.error);
  const { stockOnHand, ...values } = parsed.data;

  const [store] = await db.select().from(stores).where(eq(stores.id, storeId)).limit(1);
  if (!store) return { errors: ["That store no longer exists"] };
  const [variant] = await db
    .select({ id: productVariants.id })
    .from(productVariants)
    .where(eq(productVariants.id, values.productVariantId))
    .limit(1);
  if (!variant) return { errors: ["Made on: choose a product"] };

  const margin = unitMarginCents(values, store.processingFeeShareBps);
  if (margin < 0) {
    return {
      errors: [
        `Retail price: too low by ${formatPriceCents(-margin)}. It has to cover the producer payout, the platform fee and the store's card-fee share.`,
      ],
    };
  }

  const [taken] = await db
    .select({ id: storeProducts.id })
    .from(storeProducts)
    .where(
      and(
        eq(storeProducts.storeId, storeId),
        eq(storeProducts.slug, values.slug),
        ne(storeProducts.id, id),
      ),
    )
    .limit(1);
  if (taken) return { errors: [`Slug: this store already has a product at "${values.slug}"`] };

  if (!id) {
    const newProductId = newId();
    await db.insert(storeProducts).values({ id: newProductId, storeId, stockOnHand, ...values });
    redirect(`/admin/stores/${storeId}/products/${newProductId}`);
  }

  return db.transaction(async (tx): Promise<FormResult> => {
    const [current] = await tx
      .select()
      .from(storeProducts)
      .where(and(eq(storeProducts.id, id), eq(storeProducts.storeId, storeId)))
      .for("update");
    if (!current) return { errors: ["That product no longer exists"] };
    // Units already sold say "No. 3 of 100"; that can't be made untrue later.
    if (
      current.unitsSold > 0 &&
      current.fulfillmentMode === "limited_edition" &&
      (values.fulfillmentMode !== "limited_edition" || values.editionSize !== current.editionSize)
    ) {
      return {
        errors: [
          `Edition size: ${current.unitsSold} of ${current.editionSize} are already sold, so the edition can't change`,
        ],
      };
    }
    // Applied as a change from what the form showed, so stock sold while the
    // form was open isn't added back.
    const shown = Number(field(formData, "stockShown") || 0);
    const nextStock =
      stockOnHand === null
        ? null
        : sql<number>`greatest(0, coalesce(${storeProducts.stockOnHand}, 0) + ${stockOnHand - shown}::int)`;
    await tx
      .update(storeProducts)
      .set({ ...values, stockOnHand: nextStock, updatedAt: new Date() })
      .where(eq(storeProducts.id, id));
    revalidatePath(`/admin/stores/${storeId}`, "layout");
    return { saved: true };
  });
}

/** Copies one of the operator's own customizer drafts onto the product. */
export async function attachDesignAction(_: FormResult, formData: FormData): Promise<FormResult> {
  const session = await requireAdmin();
  const id = field(formData, "id");
  const [row] = await db
    .select({ state: designDrafts.designState })
    .from(designDrafts)
    .innerJoin(storeProducts, eq(storeProducts.productVariantId, designDrafts.productVariantId))
    .where(
      and(
        eq(storeProducts.id, id),
        eq(designDrafts.id, field(formData, "designDraftId")),
        eq(designDrafts.customerId, session.user.id),
      ),
    )
    .limit(1);
  if (!row) return { errors: ["Choose one of your designs for this product"] };
  await db
    .update(storeProducts)
    .set({ designSnapshot: designStateSchema.parse(row.state), updatedAt: new Date() })
    .where(eq(storeProducts.id, id));
  revalidatePath("/admin/stores", "layout");
  return { saved: true };
}

export async function recordLedgerEntryAction(
  _: FormResult,
  formData: FormData,
): Promise<FormResult> {
  const session = await requireAdmin();
  const parsed = ledgerEntrySchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return problems(parsed.error);
  const { storeId, kind, amountCents, memo } = parsed.data;

  const result = await db.transaction(async (tx): Promise<FormResult> => {
    // Held so two payouts can't both pass the balance check.
    const [store] = await tx
      .select({ id: stores.id })
      .from(stores)
      .where(eq(stores.id, storeId))
      .for("update");
    if (!store) return { errors: ["That store no longer exists"] };
    if (kind === "payout") {
      const balance = await storeBalanceCents(storeId, tx);
      if (amountCents > balance) {
        return { errors: [`Amount: only ${formatPriceCents(balance)} is owed`] };
      }
    }
    await postLedgerTransaction(tx, {
      kind,
      memo,
      actor: session.user.email,
      lines:
        kind === "payout"
          ? [
              { account: "store_payable", storeId, amountCents },
              { account: "stripe_clearing", amountCents: -amountCents },
            ]
          : [
              { account: "platform_revenue", amountCents },
              { account: "store_payable", storeId, amountCents: -amountCents },
            ],
    });
    return { saved: true };
  });
  revalidatePath(`/admin/stores/${storeId}`);
  return result;
}
