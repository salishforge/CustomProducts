/*
 * Input schemas for client stores: the operator's forms and the buyer's cart.
 */

import { z } from "zod";

import { slugSchema } from "@/lib/parse/admin";

/** Empty form fields arrive as "". */
const blankToNull = (v: unknown) => (v === "" || v === undefined ? null : v);
const formInt = z.preprocess(
  (v) => (typeof v === "string" && v.trim() !== "" ? Number(v) : undefined),
  z.number({ required_error: "Enter a number" }).int("Whole numbers only"),
);
const priceCents = formInt.pipe(z.number().min(0).max(10_000_00));
const optionalText = (max: number) =>
  z.preprocess(blankToNull, z.string().trim().max(max).nullable());

export const storeSchema = z.object({
  name: z.string().trim().min(1).max(80),
  slug: slugSchema,
  blurb: optionalText(400),
  status: z.enum(["draft", "live", "paused", "closed"]).default("draft"),
  listed: z.preprocess((v) => v === "on" || v === "true", z.boolean()),
  accentColor: z.preprocess(
    blankToNull,
    z
      .string()
      .regex(/^#[0-9a-f]{6}$/i, "Use a hex color like #1f6feb")
      .nullable(),
  ),
  contactEmail: z.string().trim().email(),
  flatShippingCents: priceCents,
  processingFeeShareBps: formInt.pipe(z.number().min(0).max(10_000)),
});

export const storeProductSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    slug: slugSchema,
    description: optionalText(4000),
    productVariantId: z.string().min(1),
    retailPriceCents: priceCents.pipe(z.number().min(50, "Stripe's minimum charge is 50 cents")),
    producerPayoutCents: priceCents,
    platformFeeCents: priceCents,
    fulfillmentMode: z.enum(["made_to_order", "limited_edition", "stocked"]),
    editionSize: z.preprocess(blankToNull, formInt.pipe(z.number().min(1).max(100_000)).nullable()),
    stockOnHand: z.preprocess(blankToNull, formInt.pipe(z.number().min(0).max(100_000)).nullable()),
    status: z.enum(["draft", "active", "archived"]).default("draft"),
    sortOrder: formInt.pipe(z.number().min(0)),
  })
  .superRefine((p, ctx) => {
    if (p.fulfillmentMode === "limited_edition" && p.editionSize === null) {
      ctx.addIssue({ code: "custom", path: ["editionSize"], message: "Set the edition size" });
    }
    if (p.fulfillmentMode === "stocked" && p.stockOnHand === null) {
      ctx.addIssue({ code: "custom", path: ["stockOnHand"], message: "Set the stock on hand" });
    }
  });

export const ledgerEntrySchema = z
  .object({
    storeId: z.string().min(1),
    kind: z.enum(["payout", "adjustment"]),
    amountCents: formInt.pipe(z.number().min(-10_000_000).max(10_000_000)),
    memo: z.string().trim().min(1, "Say what this is for").max(200),
  })
  .refine((e) => e.amountCents !== 0, { path: ["amountCents"], message: "Can't be zero" })
  .refine((e) => e.kind !== "payout" || e.amountCents > 0, {
    path: ["amountCents"],
    message: "A payout must be positive",
  });

const quantity = formInt.pipe(z.number().min(1).max(99));

export const addStoreProductSchema = z.object({
  storeProductId: z.string().min(1),
  quantity,
});

export const storeCartLineSchema = z.object({
  storeId: z.string().min(1),
  cartItemId: z.string().min(1),
});
export const storeCartQuantitySchema = storeCartLineSchema.extend({ quantity });
export const storeCheckoutSchema = z.object({ storeId: z.string().min(1) });
