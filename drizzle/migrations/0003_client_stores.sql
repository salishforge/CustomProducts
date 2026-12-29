CREATE TYPE "public"."fulfillment_mode" AS ENUM('made_to_order', 'limited_edition', 'stocked');--> statement-breakpoint
CREATE TYPE "public"."ledger_account_kind" AS ENUM('stripe_clearing', 'store_payable', 'producer_payable', 'platform_revenue', 'shipping_revenue', 'sales_tax_payable', 'processing_fee_recovery');--> statement-breakpoint
CREATE TYPE "public"."ledger_entry_kind" AS ENUM('sale', 'payout', 'adjustment');--> statement-breakpoint
CREATE TYPE "public"."organization_kind" AS ENUM('platform', 'store', 'producer');--> statement-breakpoint
CREATE TYPE "public"."store_checkout_status" AS ENUM('open', 'completed', 'expired');--> statement-breakpoint
CREATE TYPE "public"."store_status" AS ENUM('draft', 'live', 'paused', 'closed');--> statement-breakpoint
CREATE TABLE "edition_serials" (
	"id" text PRIMARY KEY NOT NULL,
	"store_product_id" text NOT NULL,
	"serial" integer NOT NULL,
	"order_item_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ledger_accounts" (
	"id" text PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"kind" "ledger_account_kind" NOT NULL,
	"store_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ledger_entries" (
	"id" text PRIMARY KEY NOT NULL,
	"transaction_id" text NOT NULL,
	"account_id" text NOT NULL,
	"kind" "ledger_entry_kind" NOT NULL,
	"order_id" text,
	"amount_cents" integer NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	"memo" text,
	"actor" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "organizations" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" "organization_kind" NOT NULL,
	"name" text NOT NULL,
	"workos_organization_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "store_checkout_lines" (
	"id" text PRIMARY KEY NOT NULL,
	"checkout_id" text NOT NULL,
	"store_product_id" text NOT NULL,
	"quantity" integer NOT NULL,
	"retail_price_cents" integer NOT NULL,
	"producer_payout_cents" integer NOT NULL,
	"platform_fee_cents" integer NOT NULL,
	"processing_fee_cents" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "store_checkouts" (
	"id" text PRIMARY KEY NOT NULL,
	"store_id" text NOT NULL,
	"cart_id" text NOT NULL,
	"stripe_checkout_session_id" text,
	"status" "store_checkout_status" DEFAULT 'open' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "store_products" (
	"id" text PRIMARY KEY NOT NULL,
	"store_id" text NOT NULL,
	"product_variant_id" text NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"image_id" text,
	"design_snapshot" jsonb,
	"retail_price_cents" integer NOT NULL,
	"producer_payout_cents" integer NOT NULL,
	"platform_fee_cents" integer NOT NULL,
	"fulfillment_mode" "fulfillment_mode" DEFAULT 'made_to_order' NOT NULL,
	"edition_size" integer,
	"units_sold" integer DEFAULT 0 NOT NULL,
	"stock_on_hand" integer,
	"status" "product_status" DEFAULT 'draft' NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "store_products_prices" CHECK ("store_products"."retail_price_cents" > 0 and "store_products"."producer_payout_cents" >= 0 and "store_products"."platform_fee_cents" >= 0),
	CONSTRAINT "store_products_mode_fields" CHECK (("store_products"."fulfillment_mode" <> 'limited_edition' or coalesce("store_products"."edition_size", 0) > 0) and ("store_products"."fulfillment_mode" <> 'stocked' or coalesce("store_products"."stock_on_hand", -1) >= 0))
);
--> statement-breakpoint
CREATE TABLE "stores" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"blurb" text,
	"status" "store_status" DEFAULT 'draft' NOT NULL,
	"listed" boolean DEFAULT false NOT NULL,
	"logo_image_id" text,
	"accent_color" text,
	"contact_email" "citext" NOT NULL,
	"flat_shipping_cents" integer NOT NULL,
	"processing_fee_share_bps" integer DEFAULT 10000 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stores_fee_share_range" CHECK ("stores"."processing_fee_share_bps" between 0 and 10000),
	CONSTRAINT "stores_shipping_nonneg" CHECK ("stores"."flat_shipping_cents" >= 0)
);
--> statement-breakpoint
ALTER TABLE "cart_items" ADD COLUMN "store_product_id" text;--> statement-breakpoint
ALTER TABLE "carts" ADD COLUMN "store_id" text;--> statement-breakpoint
ALTER TABLE "order_items" ADD COLUMN "store_product_id" text;--> statement-breakpoint
ALTER TABLE "order_items" ADD COLUMN "producer_payout_cents" integer;--> statement-breakpoint
ALTER TABLE "order_items" ADD COLUMN "platform_fee_cents" integer;--> statement-breakpoint
ALTER TABLE "order_items" ADD COLUMN "processing_fee_cents" integer;--> statement-breakpoint
ALTER TABLE "order_items" ADD COLUMN "store_credit_cents" integer;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "store_id" text;--> statement-breakpoint
CREATE UNIQUE INDEX "edition_serials_uniq" ON "edition_serials" USING btree ("store_product_id","serial");--> statement-breakpoint
CREATE INDEX "edition_serials_item_idx" ON "edition_serials" USING btree ("order_item_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_accounts_key_uniq" ON "ledger_accounts" USING btree ("key");--> statement-breakpoint
CREATE INDEX "ledger_entries_account_idx" ON "ledger_entries" USING btree ("account_id","created_at");--> statement-breakpoint
CREATE INDEX "ledger_entries_transaction_idx" ON "ledger_entries" USING btree ("transaction_id");--> statement-breakpoint
CREATE INDEX "ledger_entries_order_idx" ON "ledger_entries" USING btree ("order_id");--> statement-breakpoint
CREATE UNIQUE INDEX "organizations_workos_uniq" ON "organizations" USING btree ("workos_organization_id");--> statement-breakpoint
CREATE INDEX "store_checkout_lines_checkout_idx" ON "store_checkout_lines" USING btree ("checkout_id");--> statement-breakpoint
CREATE INDEX "store_checkout_lines_product_idx" ON "store_checkout_lines" USING btree ("store_product_id");--> statement-breakpoint
CREATE UNIQUE INDEX "store_checkouts_stripe_uniq" ON "store_checkouts" USING btree ("stripe_checkout_session_id");--> statement-breakpoint
CREATE INDEX "store_checkouts_cart_idx" ON "store_checkouts" USING btree ("cart_id");--> statement-breakpoint
CREATE INDEX "store_checkouts_open_idx" ON "store_checkouts" USING btree ("status","expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "store_products_slug_uniq" ON "store_products" USING btree ("store_id","slug");--> statement-breakpoint
CREATE INDEX "store_products_variant_idx" ON "store_products" USING btree ("product_variant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "stores_slug_uniq" ON "stores" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "stores_status_idx" ON "stores" USING btree ("status");--> statement-breakpoint
CREATE INDEX "carts_store_idx" ON "carts" USING btree ("store_id");--> statement-breakpoint
CREATE INDEX "orders_store_idx" ON "orders" USING btree ("store_id");