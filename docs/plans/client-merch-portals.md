# Maker Marketplace Platform — Plan v0.2

*Supersedes v0.1 ("Client Merch Portals"). Updated 2026-12-20. Target codebase: `salishforge/CustomProducts`, evolved in place. Salish Forge's own shop becomes the platform's first store and first producer.*

## Concept

A three-sided marketplace for custom-made goods:

- **Store owners** design products with the platform's generators (cup wraps, coin depth maps, images) and run their own branded merch store.
- **Buyers** order from those stores.
- **Producers** are vetted small shops. They pick up jobs, report progress, bid on larger projects, and earn reputation for quality and reliability.

Salish Forge runs the platform and is also one of its producers.

**Prior art.** The producer side follows Xometry's partner network: capability-matched, pre-quoted jobs on a job board, with access that ramps up as a shop's timeliness and quality scores improve. The consumer side resembles Printify, Fourthwall and Gelato Store Link, but those platforms have fixed catalogs and no open producer network. No existing platform combines design generators, hosted stores and a network of specialty makers (UV printing, laser, crystal engraving, leather).

## Decisions so far

| Decision | Choice |
|---|---|
| Codebase | Evolve CustomProducts |
| Store URL | `salishforge.com/s/<store-slug>`. Custom domains later |
| Store visibility | Per store: listed (directory, indexable) or unlisted (link only, `noindex`) |
| Pricing to store owner | Store owner sets retail. Base cost = producer payout + platform fee. Store owner keeps retail − base cost − their share of the processing fee |
| Fulfillment modes | Per product: made-to-order, limited serialized edition, or pre-made stock held by a producer |
| Job assignment | Combination: **open claim** of pre-quoted small orders; **direct request**, where the store owner browses the producer directory and requests a specific producer; **RFQ/bids** for larger projects |
| Producer onboarding | Vetted application plus a test-piece certification for each process before that process's jobs are visible |
| Producer payout | Paid when the job ships with tracking, minus a holdback released after the dispute window |
| Checkout | Guest checkout; each cart belongs to one store |

## Money, tax and payouts

- **Stripe Connect from the first multi-tenant release**, using separate charges and transfers. The buyer pays the platform. Store-owner margin and producer payout are transferred to their connected accounts on their own schedules: producers when the job ships, store owners on a periodic payout. Connect handles identity checks and 1099-K forms.
- **Sales tax:** the platform is a marketplace facilitator. It collects and remits sales tax on facilitated sales (Stripe Tax) and sends each store owner a monthly gross-sales report. Confirm the details with the CPA, including producer-side B&O and multi-state nexus.
- **Ledger:** one double-entry ledger with accounts for platform, each store, and each producer. Entry kinds: sale credit, producer payable, platform fee, holdback, holdback release, refund clawback, remake charge, payout, adjustment.
- **Holdback:** a percentage of each producer payout, released after the dispute window. It funds remakes when output is defective.
- **Guardrail:** retail can't be set below base cost plus the estimated processing fee.

## Job package: the core abstraction

Generators produce an immutable, versioned **job package** that any qualified producer can execute:

- Process (UV print, fiber laser, CO2 or diode laser, subsurface crystal, DTF, leather) and material or blank
- Dimensions and geometry (for example, tumbler diameter, with the overlap correction applied)
- Layers stored in R2 (color, white, gloss, and the glow-open mask), DPI and physical-size metadata, depth maps for coins, plus the serial overlay zone
- A proof image and a validation report
- Required capability tags

**Producer capability profiles** list each shop's machines, processes, maximum sizes, materials and certified processes. They decide which jobs a producer is eligible for. Machine-specific rules become automated validation against those profiles: white-mask polarity, EufyStudio's per-image white toggle, embedded DPI. The LaserFace settings database supplies per-machine parameters.

## Job lifecycle (also the buyer's tracking)

`pending_assignment → offered / claimable / rfq_open → claimed → in_production → qc_submitted (photo required) → shipped (platform-bought label and tracking) → delivered → completed`

Side states: `declined`, `claim_expired → back to board`, `disputed`, `remake`, `cancelled`.

- Every transition writes an append-only `job_events` row (with optional photos). The buyer's order page and notification emails read from it.
- **Open claim:** payout is pre-quoted from a per-template formula (material + machine time + handling). The claim expires if production hasn't started by the deadline.
- **Direct request:** offered to one producer, who can accept, decline or counter-quote. On timeout it falls back to the open board, if the store owner allows that.
- **RFQ:** a project spec with quantity and deadline, either open to certified producers or invite-only. Producers bid price, lead time and notes, and the store owner awards the job.
- **Labels:** bought through EasyPost or Shippo, from the producer's ship-from address. Packing slips carry the store's branding.

## Reputation

- Per producer and per process: on-time ship rate, QC pass rate, defect and remake rate, buyer rating, jobs completed, and response time on requests and RFQs.
- **Tiers** gate job size and RFQ access. New producers start on small claims, as with Xometry's ramp.
- Ratings come only from completed jobs. Store owners rate producers and buyers rate products. Disputed outcomes are weighted by the resolution.

## Trust, safety and legal

- **IP:** register a DMCA agent and build a takedown flow that disables the product and cancels its open jobs. Designs are screened (automated, then manual where flagged) before a job reaches any producer. Store owners warrant they have rights to their artwork. Producers can refuse a job and report it.
- **Product safety:** drinkware and other food-contact items need material and ink guidance (exterior-only print zones, approved blanks list). Product-liability coverage for producer-made goods needs a decision.
- **Agreements:** store-owner terms, producer agreement (quality standards, SLA, holdback, IP refusal rights, insurance), and buyer terms (final sale except defects).

## Data model (additions and changes to `drizzle/schema.ts`)

**Tenancy**

- `organizations`: kind = `store` | `producer` | `platform`, mapped to WorkOS organizations
- `memberships`: role per organization

**Stores**

- `stores`: organization, slug, branding, `listed`, status, Connect account, fee share
- `store_products`: product template, design, job package, `retail_price_cents`, `fulfillment_mode`, edition size and sold count, stock (with the holding producer), default assignment mode, preferred producer

**Catalog and design**

- `product_templates`: generalizes `products`, variants and decoration zones. Each template is a blank plus a process, required capabilities and a payout formula.
- `job_packages`: immutable and versioned; holds spec JSON, R2 layer keys, proof, validation report and capability tags

**Producers**

- `producers`: organization, status (applicant / active / suspended), ship-from address, Connect account, capacity, lead time
- `producer_machines`
- `producer_certifications`: process, test job, reviewer, status, expiry

**Work**

- `jobs`: order item, job package, mode, state, producer, payout snapshot, due date, claim expiry
- `job_events`
- `rfqs`, `bids`
- `job_reviews`
- `disputes`

**Money**

- `ledger_accounts`, `ledger_entries`
- `payouts`
- `holdbacks`: release date

**Reputation**

- `producer_metrics`: a materialized rollup per producer per process

`orders` and `order_items` keep the snapshot convention and gain store and job references.

## Front ends

- `/s/[store]`: the buyer storefront, cart, checkout and order tracking
- `/studio`: for store owners: generators and designs, products, pricing, producer directory and requests, RFQs, sales, payouts
- `/produce`: the producer workcenter: job board (filtered by capability), active jobs, QC photo upload, labels, RFQs and bids, payouts, profile, machines, certifications, metrics
- `/admin`: platform operations: producer vetting, certification review, moderation and takedowns, disputes, fees, templates

## Phases

0. **CustomProducts live** as the Salish Forge store, single producer.
1. **Multi-tenant foundation:**
   - organizations and roles
   - invited store owners with `/s/` stores and `/studio`
   - job packages from the generators
   - jobs with lifecycle and buyer tracking
   - ledger and Stripe Connect payouts to store owners

   Salish Forge is the only producer in this phase.
2. **Invited producers:**
   - applications, machine profiles and test-piece certification
   - the open claim board with pre-quoted payouts
   - QC photos, label purchasing, producer payouts and the holdback
3. **Choice and scale:**
   - producer directory and direct requests
   - RFQ and bidding
   - reputation tiers
   - disputes and remakes
4. **Growth:** self-serve store-owner signup, custom domains, more generators and processes.

## Build status

**Built in Phase 1 so far (2026-12-29):**

- Operator-managed stores at `/s/<slug>`, `/shops`, per-store carts, checkout with stock holds, numbered editions, the double-entry ledger, and manually recorded payouts
- One job per order item, from queue to delivered, with a required finished-piece photo, tracking numbers and a shipping email. Jobs replaced the old production stages
- Buyer order tracking at `/order/<token>`, without an account
- Refunds from the order page or the Stripe dashboard. The store gives back its share unless the refund was for a defect

How to run it: `OPS.md`.

**Still to do in Phase 1:** store-owner sign-in and `/studio`, job packages from the generators, and Stripe Connect payouts.

**Assumptions made while building, easy to change:** one flat shipping rate per order, kept by Salish Forge; US addresses only; the store bears the whole card fee on retail by default (adjustable per store); an edition counts units sold through its store only.

## Open questions


- Payout formula inputs per template, and who maintains them
- Platform fee structure: a percentage of retail, a fixed amount per item, or both
- Do buyers ever see the producer's identity, or only the store's brand?
- Producer geography at launch (US only?) and routing by distance to the buyer
- Does an edition cap span channels outside the platform?
- Pilot store owners and pilot producers
- The implementation plan referenced by CustomProducts `CLAUDE.md` (`~/.claude/plans/salishforge-is-a-small-jiggly-hamming.md`) lives on the dev machine and needs this plan folded into it
