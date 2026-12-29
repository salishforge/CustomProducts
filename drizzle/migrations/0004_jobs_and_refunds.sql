CREATE TYPE "public"."job_state" AS ENUM('claimed', 'in_production', 'qc_submitted', 'shipped', 'delivered', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."refund_cause" AS ENUM('request', 'defect', 'unspecified');--> statement-breakpoint
ALTER TYPE "public"."ledger_entry_kind" ADD VALUE 'production' BEFORE 'payout';--> statement-breakpoint
ALTER TYPE "public"."ledger_entry_kind" ADD VALUE 'refund' BEFORE 'payout';--> statement-breakpoint
CREATE TABLE "job_events" (
	"id" text PRIMARY KEY NOT NULL,
	"job_id" text NOT NULL,
	"state" "job_state" NOT NULL,
	"actor" text NOT NULL,
	"note" text,
	"photo_asset_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "jobs" (
	"id" text PRIMARY KEY NOT NULL,
	"order_item_id" text NOT NULL,
	"producer_organization_id" text NOT NULL,
	"state" "job_state" DEFAULT 'claimed' NOT NULL,
	"payout_cents" integer,
	"due_at" timestamp with time zone,
	"tracking_carrier" text,
	"tracking_number" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "refunds" (
	"id" text PRIMARY KEY NOT NULL,
	"order_id" text NOT NULL,
	"stripe_refund_id" text NOT NULL,
	"amount_cents" integer NOT NULL,
	"cause" "refund_cause" NOT NULL,
	"failed" boolean DEFAULT false NOT NULL,
	"actor" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
-- Hand-written from here to the next marker: the producer that owns every job
-- for now, and a job for each existing order item, carrying over its production
-- stage, history and tracking before the old columns are dropped.
INSERT INTO "organizations" ("id", "kind", "name") VALUES ('platform', 'platform', 'Salish Forge') ON CONFLICT ("id") DO NOTHING;--> statement-breakpoint
INSERT INTO "jobs" ("id", "order_item_id", "producer_organization_id", "state", "payout_cents", "tracking_carrier", "tracking_number", "created_at")
SELECT i."id", i."id", 'platform',
	(CASE
		WHEN o."status" IN ('cancelled', 'refunded') THEN 'cancelled'
		WHEN o."status" = 'delivered' THEN 'delivered'
		WHEN o."status" = 'shipped' OR i."production_status" = 'shipped' THEN 'shipped'
		WHEN i."production_status" IN ('qc', 'packed') THEN 'qc_submitted'
		WHEN i."production_status" = 'in_production' THEN 'in_production'
		ELSE 'claimed'
	END)::"job_state",
	i."producer_payout_cents", o."tracking_carrier", o."tracking_number", i."created_at"
FROM "order_items" i JOIN "orders" o ON o."id" = i."order_id";--> statement-breakpoint
INSERT INTO "job_events" ("id", "job_id", "state", "actor", "note", "created_at")
SELECT p."id", p."order_item_id",
	(CASE
		WHEN p."stage" IN ('qc', 'packed') THEN 'qc_submitted'
		WHEN p."stage" = 'in_production' THEN 'in_production'
		WHEN p."stage" = 'shipped' THEN 'shipped'
		ELSE 'claimed'
	END)::"job_state",
	p."actor", p."note", p."entered_at"
FROM "production_stages" p JOIN "jobs" j ON j."id" = p."order_item_id";--> statement-breakpoint
-- End of hand-written section.
DROP TABLE "production_stages" CASCADE;--> statement-breakpoint
DROP INDEX "order_items_production_idx";--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "tracking_token" text;--> statement-breakpoint
UPDATE "orders" SET "tracking_token" = replace(gen_random_uuid()::text, '-', '');--> statement-breakpoint
ALTER TABLE "orders" ALTER COLUMN "tracking_token" SET NOT NULL;--> statement-breakpoint
CREATE INDEX "job_events_job_idx" ON "job_events" USING btree ("job_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "jobs_order_item_uniq" ON "jobs" USING btree ("order_item_id");--> statement-breakpoint
CREATE INDEX "jobs_producer_state_idx" ON "jobs" USING btree ("producer_organization_id","state");--> statement-breakpoint
CREATE UNIQUE INDEX "refunds_stripe_uniq" ON "refunds" USING btree ("stripe_refund_id");--> statement-breakpoint
CREATE INDEX "refunds_order_idx" ON "refunds" USING btree ("order_id");--> statement-breakpoint
CREATE UNIQUE INDEX "orders_tracking_token_uniq" ON "orders" USING btree ("tracking_token");--> statement-breakpoint
ALTER TABLE "order_items" DROP COLUMN "production_status";--> statement-breakpoint
ALTER TABLE "orders" DROP COLUMN "tracking_number";--> statement-breakpoint
ALTER TABLE "orders" DROP COLUMN "tracking_carrier";--> statement-breakpoint
DROP TYPE "public"."production_stage";