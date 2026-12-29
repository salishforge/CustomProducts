/*
 * Salishforge data model — single source of truth.
 *
 * Conventions:
 *   - Ids are cuid2 text, generated client-side (see lib/db/id.ts).
 *   - Money in cents (integer), paired with a `currency` field where relevant.
 *   - Timestamps are timestamptz, named `*_at`.
 *   - Enums modeled as Postgres enums for grep-ability in psql.
 *   - Order state is SNAPSHOTTED — `orders` and `order_items` carry frozen
 *     product + customization jsonb so deleted products don't break history.
 *
 * Read CLAUDE.md and ~/.claude/plans/salishforge-is-a-small-jiggly-hamming.md
 * before adding tables.
 */

import {
  pgEnum,
  pgTable,
  text,
  integer,
  boolean,
  timestamp,
  jsonb,
  pgSchema,
  uniqueIndex,
  index,
  check,
  customType,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

// -----------------------------------------------------------------------------
// Custom types
// -----------------------------------------------------------------------------

/** Postgres `citext` for case-insensitive email storage. Requires the
 * `citext` extension — created in the first migration. */
const citext = customType<{ data: string; driverData: string }>({
  dataType() {
    return "citext";
  },
});

// -----------------------------------------------------------------------------
// Enums
// -----------------------------------------------------------------------------

export const productCategoryEnum = pgEnum("product_category", [
  "drinkware",
  "leather_patch",
  "dog_tag",
  "bookmark",
  "zippo",
  "coin",
  "tcg_accessory",
  "phone_case",
  "crystal_engraving",
]);

export const decorationMethodEnum = pgEnum("decoration_method", [
  "laser",
  "uv_print",
  "crystal_engrave",
  "dye_sub",
]);

export const productStatusEnum = pgEnum("product_status", [
  "draft",
  "active",
  "archived",
]);

export const decorationZoneKindEnum = pgEnum("decoration_zone_kind", [
  "text_only",
  "image_only",
  "mixed",
  "crystal_volume",
]);

export const mockupFormatEnum = pgEnum("mockup_format", [
  "2d_overlay",
  "3d_r3f",
]);

export const productImageKindEnum = pgEnum("product_image_kind", [
  "hero",
  "gallery",
  "mockup_base",
  "swatch",
  "process",
  "macro",
]);

export const assetKindEnum = pgEnum("asset_kind", ["upload", "ai_generation"]);

export const moderationStatusEnum = pgEnum("moderation_status", [
  "pending",
  "approved",
  "flagged",
  "rejected",
]);

export const aiGenerationStatusEnum = pgEnum("ai_generation_status", [
  "queued",
  "running",
  "succeeded",
  "failed",
  "cancelled",
]);

export const designDraftStatusEnum = pgEnum("design_draft_status", [
  "draft",
  "saved",
  "added_to_cart",
  "converted_to_order",
]);

export const cartStatusEnum = pgEnum("cart_status", [
  "open",
  "converted",
  "abandoned",
]);

export const orderStatusEnum = pgEnum("order_status", [
  "pending_payment",
  "paid",
  "in_production",
  "shipped",
  "delivered",
  "cancelled",
  "refunded",
]);

export const webhookProviderEnum = pgEnum("webhook_provider", [
  "stripe",
  "replicate",
  "inngest",
  "workos",
]);

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

const id = () => text("id").primaryKey();
const fkRequired = (name: string) => text(name).notNull();
const fkOptional = (name: string) => text(name);
const cents = (name: string) => integer(name).notNull();
const createdAt = () =>
  timestamp("created_at", { withTimezone: true })
    .notNull()
    .default(sql`now()`);
const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true })
    .notNull()
    .default(sql`now()`);
const moneyCurrency = () => text("currency").notNull().default("USD");

// -----------------------------------------------------------------------------
// 1. products
// -----------------------------------------------------------------------------

export const products = pgTable(
  "products",
  {
    id: id(),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    category: productCategoryEnum("category").notNull(),
    descriptionMdx: text("description_mdx"),
    basePriceCents: cents("base_price_cents"),
    currency: moneyCurrency(),
    decorationMethod: decorationMethodEnum("decoration_method").notNull(),
    status: productStatusEnum("status").notNull().default("draft"),
    heroImageId: fkOptional("hero_image_id"),
    leadTimeDays: integer("lead_time_days").notNull().default(7),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("products_slug_uniq").on(t.slug),
    index("products_status_idx").on(t.status),
  ],
);

// -----------------------------------------------------------------------------
// 2. product_variants
// -----------------------------------------------------------------------------

export const productVariants = pgTable(
  "product_variants",
  {
    id: id(),
    productId: fkRequired("product_id"),
    sku: text("sku").notNull(),
    name: text("name").notNull(),
    /** Free-form attributes — color, size, material, etc. */
    attributes: jsonb("attributes").notNull().default(sql`'{}'::jsonb`),
    priceDeltaCents: integer("price_delta_cents").notNull().default(0),
    /** Null means made-to-order, unlimited. */
    inventoryCount: integer("inventory_count"),
    weightGrams: integer("weight_grams"),
    /** { w, h, d } in mm. */
    dimensionsMm: jsonb("dimensions_mm"),
    mockupTemplateId: fkOptional("mockup_template_id"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("product_variants_sku_uniq").on(t.sku),
    index("product_variants_product_idx").on(t.productId),
  ],
);

// -----------------------------------------------------------------------------
// 3. decoration_zones
// -----------------------------------------------------------------------------

export const decorationZones = pgTable(
  "decoration_zones",
  {
    id: id(),
    productVariantId: fkRequired("product_variant_id"),
    name: text("name").notNull(),
    kind: decorationZoneKindEnum("kind").notNull(),
    /** 2D: clip path + transform; crystal: bounding box mm. */
    geometry: jsonb("geometry").notNull(),
    /** DPI requirement, color profile, max dimensions mm, vector_required boolean. */
    printSpec: jsonb("print_spec").notNull(),
    ordering: integer("ordering").notNull().default(0),
  },
  (t) => [index("decoration_zones_variant_idx").on(t.productVariantId)],
);

// -----------------------------------------------------------------------------
// 4. mockup_templates
// -----------------------------------------------------------------------------

export const mockupTemplates = pgTable("mockup_templates", {
  id: id(),
  /** Null = shared template (used by multiple variants). */
  variantId: fkOptional("variant_id"),
  baseImageId: fkOptional("base_image_id"),
  /** Per-zone perspective transform + shadow/highlight masks. */
  overlayConfig: jsonb("overlay_config").notNull(),
  format: mockupFormatEnum("format").notNull().default("2d_overlay"),
  /** R2 URL to GLB; only when format='3d_r3f'. */
  r3fModelUrl: text("r3f_model_url"),
  createdAt: createdAt(),
});

// -----------------------------------------------------------------------------
// 5. product_images
// -----------------------------------------------------------------------------

export const productImages = pgTable(
  "product_images",
  {
    id: id(),
    productId: fkOptional("product_id"),
    cloudflareImageId: text("cloudflare_image_id").notNull(),
    altText: text("alt_text"),
    kind: productImageKindEnum("kind").notNull(),
    ordering: integer("ordering").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index("product_images_product_idx").on(t.productId)],
);

// -----------------------------------------------------------------------------
// 6. customers
// -----------------------------------------------------------------------------

export const customers = pgTable(
  "customers",
  {
    id: id(),
    /** Null until guest converts to account. */
    workosUserId: text("workos_user_id"),
    email: citext("email").notNull(),
    displayName: text("display_name"),
    phone: text("phone"),
    defaultShippingAddressId: fkOptional("default_shipping_address_id"),
    marketingOptIn: boolean("marketing_opt_in").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("customers_email_uniq").on(t.email),
    uniqueIndex("customers_workos_uniq").on(t.workosUserId),
  ],
);

// -----------------------------------------------------------------------------
// 7. addresses
// -----------------------------------------------------------------------------

export const addresses = pgTable(
  "addresses",
  {
    id: id(),
    customerId: fkRequired("customer_id"),
    label: text("label"),
    recipientName: text("recipient_name").notNull(),
    street1: text("street1").notNull(),
    street2: text("street2"),
    city: text("city").notNull(),
    region: text("region").notNull(),
    postalCode: text("postal_code").notNull(),
    countryCode: text("country_code").notNull(),
    phone: text("phone"),
    isDefault: boolean("is_default").notNull().default(false),
  },
  (t) => [index("addresses_customer_idx").on(t.customerId)],
);

// -----------------------------------------------------------------------------
// 8. design_drafts
// -----------------------------------------------------------------------------

export const designDrafts = pgTable(
  "design_drafts",
  {
    id: id(),
    /** Null = guest draft (lives only in localStorage until checkout). */
    customerId: fkOptional("customer_id"),
    productVariantId: fkRequired("product_variant_id"),
    name: text("name"),
    /** Canonical configurator state: zone → {text|image_asset_id|generation_id|transform}. */
    designState: jsonb("design_state").notNull(),
    previewImageId: fkOptional("preview_image_id"),
    status: designDraftStatusEnum("status").notNull().default("draft"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("design_drafts_customer_idx").on(t.customerId),
    index("design_drafts_variant_idx").on(t.productVariantId),
  ],
);

// -----------------------------------------------------------------------------
// 9. uploaded_assets
// -----------------------------------------------------------------------------

export const uploadedAssets = pgTable(
  "uploaded_assets",
  {
    id: id(),
    customerId: fkOptional("customer_id"),
    kind: assetKindEnum("kind").notNull(),
    r2Key: text("r2_key").notNull(),
    mimeType: text("mime_type").notNull(),
    widthPx: integer("width_px"),
    heightPx: integer("height_px"),
    byteSize: integer("byte_size").notNull(),
    /** Only for kind='upload'. */
    originalFilename: text("original_filename"),
    /** Only for kind='ai_generation'. */
    generationId: fkOptional("generation_id"),
    /** Content-addressed dedupe key — sha256 of bytes. */
    contentHash: text("content_hash").notNull(),
    moderationStatus: moderationStatusEnum("moderation_status")
      .notNull()
      .default("pending"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("uploaded_assets_r2_uniq").on(t.r2Key),
    index("uploaded_assets_customer_idx").on(t.customerId),
    index("uploaded_assets_content_hash_idx").on(t.contentHash),
  ],
);

// -----------------------------------------------------------------------------
// 10. ai_generations — every Replicate call. Costable, cacheable, re-usable.
// -----------------------------------------------------------------------------

export const aiGenerations = pgTable(
  "ai_generations",
  {
    id: id(),
    customerId: fkOptional("customer_id"),
    /** sha256 of the requesting IP for guest generations; null when authed.
     *  Backs the per-IP daily cap without storing raw addresses. */
    guestIpHash: text("guest_ip_hash"),
    prompt: text("prompt").notNull(),
    promptHash: text("prompt_hash").notNull(),
    model: text("model").notNull(),
    modelVersion: text("model_version"),
    /** Aspect ratio, num inference steps, guidance, seed, etc. */
    params: jsonb("params").notNull().default(sql`'{}'::jsonb`),
    /** Ordered array of asset ids (sha256 of bytes, sorted for cache key). */
    referenceImageAssetIds: jsonb("reference_image_asset_ids")
      .notNull()
      .default(sql`'[]'::jsonb`),
    /** sha256(normalized_prompt + sorted_reference_hashes + model + canonicalized_params).
     *  UNIQUE — atomically dedupes the entire generation. */
    cacheKey: text("cache_key").notNull(),
    replicatePredictionId: text("replicate_prediction_id"),
    status: aiGenerationStatusEnum("status").notNull().default("queued"),
    outputAssetId: fkOptional("output_asset_id"),
    costUsdCents: integer("cost_usd_cents"),
    errorMessage: text("error_message"),
    createdAt: createdAt(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("ai_generations_cache_uniq").on(t.cacheKey),
    uniqueIndex("ai_generations_replicate_uniq").on(t.replicatePredictionId),
    index("ai_generations_customer_idx").on(t.customerId),
    index("ai_generations_guest_ip_idx").on(t.guestIpHash),
    index("ai_generations_status_idx").on(t.status),
    index("ai_generations_cost_window_idx").on(t.createdAt),
  ],
);

// -----------------------------------------------------------------------------
// 11. carts + cart_items
// -----------------------------------------------------------------------------

export const carts = pgTable(
  "carts",
  {
    id: id(),
    customerId: fkOptional("customer_id"),
    sessionToken: text("session_token"),
    /** Null = the main Salishforge catalog. A shopper holds at most one open
     *  cart per store, so lines from different stores never mix. */
    storeId: fkOptional("store_id"),
    currency: moneyCurrency(),
    status: cartStatusEnum("status").notNull().default("open"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("carts_customer_idx").on(t.customerId),
    index("carts_session_idx").on(t.sessionToken),
    index("carts_status_idx").on(t.status),
    index("carts_store_idx").on(t.storeId),
  ],
);

export const cartItems = pgTable(
  "cart_items",
  {
    id: id(),
    cartId: fkRequired("cart_id"),
    productVariantId: fkRequired("product_variant_id"),
    designDraftId: fkOptional("design_draft_id"),
    /** Set only on lines in a store cart. */
    storeProductId: fkOptional("store_product_id"),
    quantity: integer("quantity").notNull().default(1),
    unitPriceCents: cents("unit_price_cents"),
    createdAt: createdAt(),
  },
  (t) => [index("cart_items_cart_idx").on(t.cartId)],
);

// -----------------------------------------------------------------------------
// 12. orders
// -----------------------------------------------------------------------------

export const orders = pgTable(
  "orders",
  {
    id: id(),
    customerId: fkRequired("customer_id"),
    /** Human-readable, e.g., "SF-2026-0001". */
    orderNumber: text("order_number").notNull(),
    /** Null = sold by Salishforge directly. */
    storeId: fkOptional("store_id"),
    status: orderStatusEnum("status").notNull().default("pending_payment"),
    subtotalCents: cents("subtotal_cents"),
    taxCents: integer("tax_cents").notNull().default(0),
    shippingCents: integer("shipping_cents").notNull().default(0),
    totalCents: cents("total_cents"),
    currency: moneyCurrency(),
    stripePaymentIntentId: text("stripe_payment_intent_id"),
    stripeCheckoutSessionId: text("stripe_checkout_session_id"),
    /** Snapshotted — not a FK. */
    shippingAddress: jsonb("shipping_address"),
    billingAddress: jsonb("billing_address"),
    placedAt: timestamp("placed_at", { withTimezone: true }),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    shippedAt: timestamp("shipped_at", { withTimezone: true }),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    /** Unguessable. Whoever holds the link can follow the order at
     *  /order/[token] without signing in. */
    trackingToken: text("tracking_token").notNull(),
    notesForCustomer: text("notes_for_customer"),
    internalNotes: text("internal_notes"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("orders_number_uniq").on(t.orderNumber),
    uniqueIndex("orders_tracking_token_uniq").on(t.trackingToken),
    uniqueIndex("orders_stripe_pi_uniq").on(t.stripePaymentIntentId),
    index("orders_customer_idx").on(t.customerId),
    index("orders_status_idx").on(t.status),
    index("orders_store_idx").on(t.storeId),
  ],
);

// -----------------------------------------------------------------------------
// 13. order_items — the snapshot is the contract.
// -----------------------------------------------------------------------------

export const orderItems = pgTable(
  "order_items",
  {
    id: id(),
    orderId: fkRequired("order_id"),
    /** RESTRICT — keep the link if the product still exists. */
    productVariantId: fkRequired("product_variant_id"),
    quantity: integer("quantity").notNull(),
    unitPriceCents: cents("unit_price_cents"),
    lineTotalCents: cents("line_total_cents"),
    /** Product name, SKU, attributes, dimensions, weight at time of purchase. */
    productSnapshot: jsonb("product_snapshot").notNull(),
    /** Frozen design_drafts.design_state; null for "buy as shown" lines. */
    customizationSnapshot: jsonb("customization_snapshot"),
    mockupImageId: fkOptional("mockup_image_id"),
    /** Store lines only: how this line's retail splits, frozen at checkout.
     *  All are line totals. lineTotalCents = payout + platform fee +
     *  processing fee + store credit. */
    storeProductId: fkOptional("store_product_id"),
    producerPayoutCents: integer("producer_payout_cents"),
    platformFeeCents: integer("platform_fee_cents"),
    processingFeeCents: integer("processing_fee_cents"),
    storeCreditCents: integer("store_credit_cents"),
    /** [{kind:'pdf'|'svg'|'png'|'depth_map', r2_key, generated_at}] */
    printReadyFiles: jsonb("print_ready_files")
      .notNull()
      .default(sql`'[]'::jsonb`),
    createdAt: createdAt(),
  },
  (t) => [
    index("order_items_order_idx").on(t.orderId),
    index("order_items_variant_idx").on(t.productVariantId),
  ],
);

// -----------------------------------------------------------------------------
// 14. jobs + job_events — making and shipping one order item
//
// Every order item gets one job, whoever sold it. The producer is Salishforge
// for now; other producers arrive with the job board. A job's state is what the
// buyer's tracking page shows, and job_events is its append-only history.
// lib/jobs/transitions.ts is the only writer of either.
// -----------------------------------------------------------------------------

export const jobStateEnum = pgEnum("job_state", [
  "claimed",
  "in_production",
  /** Finished and photographed; waiting to ship. */
  "qc_submitted",
  "shipped",
  "delivered",
  "cancelled",
]);

export const jobs = pgTable(
  "jobs",
  {
    id: id(),
    orderItemId: fkRequired("order_item_id"),
    producerOrganizationId: fkRequired("producer_organization_id"),
    state: jobStateEnum("state").notNull().default("claimed"),
    /** What the producer earns, frozen from the order item. Null on direct
     *  sales, which have no split. */
    payoutCents: integer("payout_cents"),
    dueAt: timestamp("due_at", { withTimezone: true }),
    trackingCarrier: text("tracking_carrier"),
    trackingNumber: text("tracking_number"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("jobs_order_item_uniq").on(t.orderItemId),
    index("jobs_producer_state_idx").on(t.producerOrganizationId, t.state),
  ],
);

export const jobEvents = pgTable(
  "job_events",
  {
    id: id(),
    jobId: fkRequired("job_id"),
    state: jobStateEnum("state").notNull(),
    /** Operator email, or 'system'. */
    actor: text("actor").notNull(),
    /** Internal. Never shown to the buyer. */
    note: text("note"),
    /** Finished-piece photo, on qc_submitted. The buyer sees it. */
    photoAssetId: fkOptional("photo_asset_id"),
    createdAt: createdAt(),
  },
  (t) => [index("job_events_job_idx").on(t.jobId, t.createdAt)],
);

// -----------------------------------------------------------------------------
// 15. webhook_events — idempotency for all incoming webhooks
// -----------------------------------------------------------------------------

export const webhookEvents = pgTable(
  "webhook_events",
  {
    id: id(),
    provider: webhookProviderEnum("provider").notNull(),
    eventId: text("event_id").notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    payloadSummary: jsonb("payload_summary"),
  },
  (t) => [
    uniqueIndex("webhook_events_provider_event_uniq").on(t.provider, t.eventId),
  ],
);

// -----------------------------------------------------------------------------
// 16. product_categories — display metadata for the product_category enum
//
// The enum itself stays authoritative (decoration method, file pipeline, AI
// prompt scaffold are all keyed off it). This table carries operator-editable
// presentation: how each category appears in nav, on home, on category pages.
// PK is the enum value, so the row count is bounded and writes are upsert-like.
// -----------------------------------------------------------------------------

export const productCategories = pgTable("product_categories", {
  category: productCategoryEnum("category").primaryKey(),
  displayName: text("display_name").notNull(),
  blurb: text("blurb"),
  heroImageId: fkOptional("hero_image_id"),
  sortOrder: integer("sort_order").notNull().default(0),
  isActive: boolean("is_active").notNull().default(true),
  updatedAt: updatedAt(),
});

// -----------------------------------------------------------------------------
// 17. site_settings — operator-editable KV
//
// Holds copy strings (shipping policy, lead-time disclosure, contact email),
// feature flags (ai_generation_enabled, design_console_enabled), and pointers
// (active_theme_revision_id). value is jsonb so it can carry strings, bools,
// numbers, or small structured objects without schema churn.
// -----------------------------------------------------------------------------

export const siteSettings = pgTable("site_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  /** Coarse scope tag for the admin UI grouping (e.g., 'copy', 'flags', 'theme'). */
  scope: text("scope").notNull().default("misc"),
  updatedAt: updatedAt(),
});

// -----------------------------------------------------------------------------
// 18. featured_products — home-page slot scheduler
// -----------------------------------------------------------------------------

export const featuredProductSlotEnum = pgEnum("featured_product_slot", [
  "home_hero",
  "home_secondary",
  "made_this_week",
]);

export const featuredProducts = pgTable(
  "featured_products",
  {
    id: id(),
    productId: fkRequired("product_id"),
    slot: featuredProductSlotEnum("slot").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    startsAt: timestamp("starts_at", { withTimezone: true }),
    endsAt: timestamp("ends_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index("featured_products_slot_idx").on(t.slot),
    index("featured_products_product_idx").on(t.productId),
  ],
);

// -----------------------------------------------------------------------------
// 19. theme_revisions — immutable snapshots of the active design state
//
// The active revision is referenced by site_settings.value where
// key='active_theme_revision_id'. Switching is a single jsonb-pointer write.
// Phase 4 (Design Console) writes here; Phase 2a creates the table so the
// schema is stable from the start.
// -----------------------------------------------------------------------------

export const themeRevisionStatusEnum = pgEnum("theme_revision_status", [
  "draft",
  "proposed",
  "applied",
  "retired",
]);

export const themeRevisions = pgTable(
  "theme_revisions",
  {
    id: id(),
    parentId: fkOptional("parent_id"),
    /** { palette_id, font_pairing_id, spacing_scale_id, layout_assignments: {section: variantId} } */
    tokens: jsonb("tokens").notNull(),
    proposedByEmail: text("proposed_by_email").notNull(),
    /** Set when the revision was produced by the LLM Console (links chat history in `conversation`). */
    proposedByLlmSessionId: text("proposed_by_llm_session_id"),
    /** Raw chat + tool-call log for the conversation that produced this revision (Console-only). */
    conversation: jsonb("conversation"),
    status: themeRevisionStatusEnum("status").notNull().default("draft"),
    createdAt: createdAt(),
    appliedAt: timestamp("applied_at", { withTimezone: true }),
  },
  (t) => [
    index("theme_revisions_status_idx").on(t.status),
    index("theme_revisions_parent_idx").on(t.parentId),
  ],
);

// -----------------------------------------------------------------------------
// 20. organizations — tenancy root for the marketplace
//
// See docs/plans/client-merch-portals.md. A store belongs to an organization;
// producers will too. workos_organization_id stays null until store owners get
// their own sign-in.
// -----------------------------------------------------------------------------

export const organizationKindEnum = pgEnum("organization_kind", [
  "platform",
  "store",
  "producer",
]);

export const organizations = pgTable(
  "organizations",
  {
    id: id(),
    kind: organizationKindEnum("kind").notNull(),
    name: text("name").notNull(),
    workosOrganizationId: text("workos_organization_id"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("organizations_workos_uniq").on(t.workosOrganizationId)],
);

// -----------------------------------------------------------------------------
// 21. stores + store_products — client-branded storefronts at /s/[slug]
// -----------------------------------------------------------------------------

export const storeStatusEnum = pgEnum("store_status", [
  "draft",
  "live",
  "paused",
  "closed",
]);

export const stores = pgTable(
  "stores",
  {
    id: id(),
    organizationId: fkRequired("organization_id"),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    blurb: text("blurb"),
    status: storeStatusEnum("status").notNull().default("draft"),
    /** Listed stores appear in /shops and the sitemap; unlisted are link-only
     *  and noindex. */
    listed: boolean("listed").notNull().default(false),
    /** Cloudflare Images id. */
    logoImageId: text("logo_image_id"),
    /** #rrggbb. The client's color, not a second Salishforge accent: it is
     *  only ever applied inside that store's own pages. */
    accentColor: text("accent_color"),
    contactEmail: citext("contact_email").notNull(),
    /** Flat rate per order. Shipping is Salishforge's: it ships the order. */
    flatShippingCents: cents("flat_shipping_cents"),
    /** Share of the card-processing fee on retail that the store bears.
     *  10000 = all of it, 0 = Salishforge absorbs it. */
    processingFeeShareBps: integer("processing_fee_share_bps")
      .notNull()
      .default(10000),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("stores_slug_uniq").on(t.slug),
    index("stores_status_idx").on(t.status),
    check(
      "stores_fee_share_range",
      sql`${t.processingFeeShareBps} between 0 and 10000`,
    ),
    check("stores_shipping_nonneg", sql`${t.flatShippingCents} >= 0`),
  ],
);

export const fulfillmentModeEnum = pgEnum("fulfillment_mode", [
  "made_to_order",
  "limited_edition",
  "stocked",
]);

export const storeProducts = pgTable(
  "store_products",
  {
    id: id(),
    storeId: fkRequired("store_id"),
    /** The blank this is made on. */
    productVariantId: fkRequired("product_variant_id"),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    /** Cloudflare Images id. */
    imageId: text("image_id"),
    /** Copied from a design draft when attached. Drafts are overwritten by the
     *  next customizer save, so a live product can't point at one. */
    designSnapshot: jsonb("design_snapshot"),
    /** Set by the store owner. */
    retailPriceCents: cents("retail_price_cents"),
    /** Base cost to the store = producer payout + platform fee. */
    producerPayoutCents: cents("producer_payout_cents"),
    platformFeeCents: cents("platform_fee_cents"),
    fulfillmentMode: fulfillmentModeEnum("fulfillment_mode")
      .notNull()
      .default("made_to_order"),
    /** limited_edition only. Counts units sold through this store. */
    editionSize: integer("edition_size"),
    unitsSold: integer("units_sold").notNull().default(0),
    /** stocked only. */
    stockOnHand: integer("stock_on_hand"),
    status: productStatusEnum("status").notNull().default("draft"),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("store_products_slug_uniq").on(t.storeId, t.slug),
    index("store_products_variant_idx").on(t.productVariantId),
    check(
      "store_products_prices",
      sql`${t.retailPriceCents} > 0 and ${t.producerPayoutCents} >= 0 and ${t.platformFeeCents} >= 0`,
    ),
    check(
      "store_products_mode_fields",
      sql`(${t.fulfillmentMode} <> 'limited_edition' or coalesce(${t.editionSize}, 0) > 0) and (${t.fulfillmentMode} <> 'stocked' or coalesce(${t.stockOnHand}, -1) >= 0)`,
    ),
  ],
);

// -----------------------------------------------------------------------------
// 22. store_checkouts + store_checkout_lines
//
// Frozen when the buyer goes to Stripe. The order is built from these rows, not
// from the cart, so a cart edited (or a price changed) while Stripe's page is
// open can't alter what was paid for. Lines of an open, unexpired checkout also
// act as the stock hold that keeps editions from overselling.
// -----------------------------------------------------------------------------

export const storeCheckoutStatusEnum = pgEnum("store_checkout_status", [
  "open",
  "completed",
  "expired",
]);

export const storeCheckouts = pgTable(
  "store_checkouts",
  {
    id: id(),
    storeId: fkRequired("store_id"),
    cartId: fkRequired("cart_id"),
    stripeCheckoutSessionId: text("stripe_checkout_session_id"),
    status: storeCheckoutStatusEnum("status").notNull().default("open"),
    /** Holds lapse here. Slightly later than the Stripe session's own expiry. */
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("store_checkouts_stripe_uniq").on(t.stripeCheckoutSessionId),
    index("store_checkouts_cart_idx").on(t.cartId),
    index("store_checkouts_open_idx").on(t.status, t.expiresAt),
  ],
);

export const storeCheckoutLines = pgTable(
  "store_checkout_lines",
  {
    id: id(),
    checkoutId: fkRequired("checkout_id"),
    storeProductId: fkRequired("store_product_id"),
    quantity: integer("quantity").notNull(),
    /** Per unit. */
    retailPriceCents: cents("retail_price_cents"),
    producerPayoutCents: cents("producer_payout_cents"),
    platformFeeCents: cents("platform_fee_cents"),
    /** Whole line: the fixed part of the fee doesn't divide per unit. */
    processingFeeCents: cents("processing_fee_cents"),
  },
  (t) => [
    index("store_checkout_lines_checkout_idx").on(t.checkoutId),
    index("store_checkout_lines_product_idx").on(t.storeProductId),
  ],
);

// -----------------------------------------------------------------------------
// 23. edition_serials — one row per numbered unit sold
// -----------------------------------------------------------------------------

export const editionSerials = pgTable(
  "edition_serials",
  {
    id: id(),
    storeProductId: fkRequired("store_product_id"),
    serial: integer("serial").notNull(),
    orderItemId: fkRequired("order_item_id"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("edition_serials_uniq").on(t.storeProductId, t.serial),
    index("edition_serials_item_idx").on(t.orderItemId),
  ],
);

// -----------------------------------------------------------------------------
// 24. ledger — double entry, append-only
//
// amount_cents is signed: debits positive, credits negative. The entries of one
// transaction_id always sum to zero; lib/ledger/post.ts is the only writer and
// enforces it. A store's balance owed is the negated sum of its payable account.
// -----------------------------------------------------------------------------

export const ledgerAccountKindEnum = pgEnum("ledger_account_kind", [
  "stripe_clearing",
  "store_payable",
  "producer_payable",
  "platform_revenue",
  "shipping_revenue",
  "sales_tax_payable",
  "processing_fee_recovery",
]);

export const ledgerEntryKindEnum = pgEnum("ledger_entry_kind", [
  "sale",
  /** The producer earned a job's payout by shipping it. */
  "production",
  "refund",
  "payout",
  "adjustment",
]);

export const ledgerAccounts = pgTable(
  "ledger_accounts",
  {
    id: id(),
    /** "store_payable:<store id>", or the bare kind for platform accounts. */
    key: text("key").notNull(),
    kind: ledgerAccountKindEnum("kind").notNull(),
    storeId: fkOptional("store_id"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("ledger_accounts_key_uniq").on(t.key)],
);

export const ledgerEntries = pgTable(
  "ledger_entries",
  {
    id: id(),
    transactionId: text("transaction_id").notNull(),
    accountId: fkRequired("account_id"),
    kind: ledgerEntryKindEnum("kind").notNull(),
    orderId: fkOptional("order_id"),
    amountCents: cents("amount_cents"),
    currency: moneyCurrency(),
    memo: text("memo"),
    /** Operator email, or 'system'. */
    actor: text("actor").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("ledger_entries_account_idx").on(t.accountId, t.createdAt),
    index("ledger_entries_transaction_idx").on(t.transactionId),
    index("ledger_entries_order_idx").on(t.orderId),
  ],
);

// -----------------------------------------------------------------------------
// 25. refunds — one row per Stripe refund, however it was started
// -----------------------------------------------------------------------------

export const refundCauseEnum = pgEnum("refund_cause", [
  /** The buyer changed their mind, or the store owner agreed to it. */
  "request",
  /** Our production or shipping fault. The store keeps its credit. */
  "defect",
  /** Started in the Stripe dashboard, which doesn't say. Treated as a request. */
  "unspecified",
]);

export const refunds = pgTable(
  "refunds",
  {
    id: id(),
    orderId: fkRequired("order_id"),
    stripeRefundId: text("stripe_refund_id").notNull(),
    amountCents: cents("amount_cents"),
    cause: refundCauseEnum("cause").notNull(),
    /** The bank returned it: the money is back with us, not the buyer. */
    failed: boolean("failed").notNull().default(false),
    actor: text("actor").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("refunds_stripe_uniq").on(t.stripeRefundId),
    index("refunds_order_idx").on(t.orderId),
  ],
);

// -----------------------------------------------------------------------------
// Type exports
// -----------------------------------------------------------------------------

export type Product = typeof products.$inferSelect;
export type NewProduct = typeof products.$inferInsert;
export type ProductVariant = typeof productVariants.$inferSelect;
export type NewProductVariant = typeof productVariants.$inferInsert;
export type DecorationZone = typeof decorationZones.$inferSelect;
export type MockupTemplate = typeof mockupTemplates.$inferSelect;
export type ProductImage = typeof productImages.$inferSelect;
export type Customer = typeof customers.$inferSelect;
export type NewCustomer = typeof customers.$inferInsert;
export type Address = typeof addresses.$inferSelect;
export type DesignDraft = typeof designDrafts.$inferSelect;
export type NewDesignDraft = typeof designDrafts.$inferInsert;
export type UploadedAsset = typeof uploadedAssets.$inferSelect;
export type NewUploadedAsset = typeof uploadedAssets.$inferInsert;
export type AiGeneration = typeof aiGenerations.$inferSelect;
export type NewAiGeneration = typeof aiGenerations.$inferInsert;
export type Cart = typeof carts.$inferSelect;
export type CartItem = typeof cartItems.$inferSelect;
export type Order = typeof orders.$inferSelect;
export type OrderItem = typeof orderItems.$inferSelect;
export type Job = typeof jobs.$inferSelect;
export type JobState = Job["state"];
export type JobEvent = typeof jobEvents.$inferSelect;
export type Refund = typeof refunds.$inferSelect;
export type WebhookEvent = typeof webhookEvents.$inferSelect;
export type ProductCategoryRow = typeof productCategories.$inferSelect;
export type NewProductCategoryRow = typeof productCategories.$inferInsert;
export type SiteSetting = typeof siteSettings.$inferSelect;
export type NewSiteSetting = typeof siteSettings.$inferInsert;
export type FeaturedProduct = typeof featuredProducts.$inferSelect;
export type NewFeaturedProduct = typeof featuredProducts.$inferInsert;
export type ThemeRevision = typeof themeRevisions.$inferSelect;
export type NewThemeRevision = typeof themeRevisions.$inferInsert;
export type Organization = typeof organizations.$inferSelect;
export type Store = typeof stores.$inferSelect;
export type StoreProduct = typeof storeProducts.$inferSelect;
export type StoreCheckout = typeof storeCheckouts.$inferSelect;
export type StoreCheckoutLine = typeof storeCheckoutLines.$inferSelect;
export type LedgerEntry = typeof ledgerEntries.$inferSelect;
export type LedgerAccountKind = (typeof ledgerAccountKindEnum.enumValues)[number];
