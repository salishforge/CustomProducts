# Client Merch Portals — Plan v0.1

*Drafted 2026-12-20. Target codebase: `salishforge/CustomProducts` (Next.js 15, Neon/Drizzle, Stripe, WorkOS, Inngest). Not `salishforge-site`, which is the stopgap Worker that gets retired when CustomProducts takes the domain.*

## Concept

Selected clients get a public storefront on salishforge.com that sells their products under their branding. Their customers buy there. Salish Forge takes payment, produces, and ships directly to the buyer. The client sets retail prices, and Salish Forge charges the client a wholesale price per unit. The client keeps the difference.

## Decisions so far

| Decision | Choice |
|---|---|
| Money model | Client sets retail; Salish Forge charges wholesale; client keeps the margin |
| URL | `salishforge.com/s/<client-slug>`. Subdomains and custom domains are later phases |
| Visibility | Per-store: **listed** (appears in a partner-shops directory, indexable) or **unlisted** (public link only, `noindex`, not linked from the main catalog) |
| Product types | Client chooses per product: made-to-order, limited serialized edition, or pre-made stock |
| Checkout | Guest checkout; carts are scoped to one storefront |

## Money flow and tax

Because buyers pay on Salish Forge's checkout for products the client lists and prices, Salish Forge very likely counts as a **marketplace facilitator** under Washington law. Under WA DOR rules, a facilitator collects and remits sales tax on facilitated sales, gives each seller a monthly report of their gross WA sales, and pays B&O tax on its facilitation income. **Have the CPA confirm this before launch.** The same analysis applies to other states as economic-nexus thresholds are crossed. Stripe Tax monitors those thresholds.

Per order, Salish Forge's Stripe account collects:

- **Retail subtotal**, priced by the client
- **Shipping**, which goes to Salish Forge because it ships the order
- **Sales tax**, collected by Stripe Tax and remitted by Salish Forge

The client ledger is credited with retail minus wholesale minus the client's share of the processing fee. That share is pro-rated on the retail portion, or set as a flat percentage stated in the client agreement.

**Payouts:** at first, a monthly manual payout plus the required monthly gross-sales report. Phase 2 automates transfers with Stripe Connect.

**Pricing guardrail:** the admin UI refuses a retail price below wholesale plus the estimated processing fee.

**Refunds and defects:**

- On a refund, the client's credit for that order is clawed back.
- Production defects are Salish Forge's cost and don't touch the client's margin.
- Made-to-order and personalized goods are final sale except for defects.

## Data model (additions to `drizzle/schema.ts`)

- **`storefronts`**: `id`, `slug` (unique), `client_name`, `status` (draft / live / paused / closed), `listed` (bool), branding (logo asset, accent color, hero image, blurb), contact email, `fee_share_bps`, `payout_method`, timestamps.
- **`storefront_products`**: `storefront_id`, `product_variant_id` (base blank), client artwork asset refs (print-ready layers), `retail_price_cents`, `wholesale_price_cents`, `fulfillment_mode` enum (`made_to_order` | `limited_edition` | `stocked`), `edition_size`, `edition_sold`, `stock_on_hand`, `sort`, `status`.
- **Edition serials**: a `storefront_edition_serials` row is assigned to each unit when the order is paid, using an atomic increment under a row lock so the edition can't oversell. The serial and maker's mark go onto the print file as an overlay. This matches the existing per-unit serial band on the tumbler wraps.
- **Stocked items**: `stock_on_hand` is decremented atomically when the order is paid. A limited hold during checkout prevents overselling.
- **`carts` / `orders`**: add a nullable `storefront_id`. Each `order_item` snapshots retail, wholesale, and the client credit, following the existing snapshot convention.
- **`client_ledger_entries`**: `storefront_id`, `order_id` (nullable), `kind` (sale_credit / refund_clawback / payout / adjustment), `amount_cents`, `currency`. The balance is the sum of the entries.
- **`client_payouts`**: period, amount, method, reference, and the generated monthly sales report (stored in R2).

## Routes

- `app/s/[storeSlug]/`: store home, product pages, cart, and checkout, all themed from the storefront's branding tokens.
- `app/admin/storefronts/`: create and edit stores, manage products and pricing, view the ledger, run monthly payouts and reports.
- Production queue and order detail get a storefront badge. Packing slips carry the client's branding, with Salish Forge's PO Box as the return address.
- Stripe Checkout metadata carries `storefront_id`. The existing idempotent webhook writes the ledger credits in the same transaction that marks the order paid.

## Phases

0. **Prerequisite:** CustomProducts deployed on salishforge.com.
1. **Admin-managed stores.** John creates every store and product. Path URLs, listed/unlisted, all three fulfillment modes, ledger, manual monthly payout plus report. Pilot with one client.
2. **Client portal.** WorkOS organization per client, read-only sales and ledger dashboard, product requests, Stripe Connect payouts.
3. **Growth.** Subdomains or custom domains through the Vercel domains API, client artwork upload through Wrap Studio, optional buyer personalization on client products.

## Client agreement (needed before the first store goes live)

- Wholesale price sheet, and how changes are announced
- The client warrants it owns or has licensed all artwork and marks, and indemnifies Salish Forge
- Payout schedule, the fee share, and the refund clawback
- Final-sale and defect policy shown to buyers
- Lead times per fulfillment mode
- Right to pause a store

## Open questions

- Is the client's margin paid out net of the processing fee share, or does Salish Forge absorb processing fees in the wholesale price?
- Does the edition cap span all channels (website plus wholesale and live sales), or only the storefront?
- Pilot client and pilot SKUs?
- The CustomProducts `CLAUDE.md` points to an implementation plan at `~/.claude/plans/salishforge-is-a-small-jiggly-hamming.md`. It isn't in the repo, so this feature needs to be added to that plan on the dev machine.
