import type { Product, ProductVariant, Store, StoreProduct } from "@/drizzle/schema";
import { ActionForm } from "@/components/admin/ActionForm";
import { Field, NumberInput, SelectInput, TextArea, TextInput } from "@/components/admin/Field";

import { saveStoreAction, saveStoreProductAction } from "./_actions";

export function PageTitle({ eyebrow, children }: { eyebrow: React.ReactNode; children: React.ReactNode }) {
  return (
    <header className="mb-10">
      <p className="font-mono text-[0.65rem] uppercase tracking-[0.22em] text-[color:var(--color-ink-600)]">
        {eyebrow}
      </p>
      <h1
        className="mt-2 font-display text-4xl leading-[1.1]"
        style={{ fontVariationSettings: '"opsz" 56, "wght" 420' }}
      >
        {children}
      </h1>
    </header>
  );
}

export function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="font-mono text-[0.65rem] uppercase tracking-[0.22em] text-[color:var(--color-ink-600)] mb-4">
      {children}
    </h2>
  );
}

const SLUG_PATTERN = "[a-z0-9]+(-[a-z0-9]+)*";

export function StoreForm({ store }: { store?: Store }) {
  return (
    <ActionForm action={saveStoreAction} submitLabel={store ? "Save store" : "Create store"}>
      <input type="hidden" name="id" value={store?.id ?? ""} />
      <div className="grid grid-cols-2 gap-4">
        <Field label="Store name" htmlFor="name" required>
          <TextInput id="name" name="name" required defaultValue={store?.name} />
        </Field>
        <Field label="Slug" htmlFor="slug" hint="The store lives at /s/slug" required>
          <TextInput id="slug" name="slug" required pattern={SLUG_PATTERN} defaultValue={store?.slug} />
        </Field>
      </div>
      <Field label="Blurb" htmlFor="blurb" hint="Shown at the top of the store">
        <TextArea id="blurb" name="blurb" rows={3} defaultValue={store?.blurb ?? ""} />
      </Field>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Status" htmlFor="status">
          <SelectInput id="status" name="status" defaultValue={store?.status ?? "draft"}>
            <option value="draft">Draft: only you can see it</option>
            <option value="live">Live: open for orders</option>
            <option value="paused">Paused: visible, not selling</option>
            <option value="closed">Closed: page not found</option>
          </SelectInput>
        </Field>
        <Field label="Accent color" htmlFor="accentColor" hint="Optional. Hex, like #1f6feb">
          <TextInput id="accentColor" name="accentColor" defaultValue={store?.accentColor ?? ""} />
        </Field>
      </div>
      <label className="flex items-center gap-3 text-sm">
        <input type="checkbox" name="listed" defaultChecked={store?.listed} />
        List in Partner shops and let search engines find it
      </label>
      <Field label="Client email" htmlFor="contactEmail" hint="For you. Buyers don't see it" required>
        <TextInput id="contactEmail" name="contactEmail" type="email" required defaultValue={store?.contactEmail} />
      </Field>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Flat shipping per order (cents)" htmlFor="flatShippingCents" hint="Kept by Salishforge" required>
          <NumberInput id="flatShippingCents" name="flatShippingCents" required min={0} defaultValue={store?.flatShippingCents} />
        </Field>
        <Field
          label="Store's card-fee share (bps)"
          htmlFor="processingFeeShareBps"
          hint="10000 = the store pays all of it, 0 = you do"
          required
        >
          <NumberInput
            id="processingFeeShareBps"
            name="processingFeeShareBps"
            required
            min={0}
            max={10000}
            defaultValue={store?.processingFeeShareBps ?? 10000}
          />
        </Field>
      </div>
    </ActionForm>
  );
}

export function StoreProductForm({
  storeId,
  storeProduct: sp,
  blanks,
}: {
  storeId: string;
  storeProduct?: StoreProduct;
  blanks: Array<{ variant: ProductVariant; product: Product }>;
}) {
  return (
    <ActionForm action={saveStoreProductAction} submitLabel={sp ? "Save product" : "Create product"}>
      <input type="hidden" name="storeId" value={storeId} />
      <input type="hidden" name="id" value={sp?.id ?? ""} />
      {/* Changes with each save, so the next stock edit starts from what's shown. */}
      <input type="hidden" name="stockShown" key={sp?.stockOnHand} value={sp?.stockOnHand ?? 0} readOnly />
      <div className="grid grid-cols-2 gap-4">
        <Field label="Name" htmlFor="name" required>
          <TextInput id="name" name="name" required defaultValue={sp?.name} />
        </Field>
        <Field label="Slug" htmlFor="slug" required>
          <TextInput id="slug" name="slug" required pattern={SLUG_PATTERN} defaultValue={sp?.slug} />
        </Field>
      </div>
      <Field label="Made on" htmlFor="productVariantId" hint="The blank from your catalog" required>
        <SelectInput id="productVariantId" name="productVariantId" required defaultValue={sp?.productVariantId}>
          {blanks.map(({ variant, product }) => (
            <option key={variant.id} value={variant.id}>
              {product.name}, {variant.name} ({variant.sku})
            </option>
          ))}
        </SelectInput>
      </Field>
      <Field label="Description" htmlFor="description">
        <TextArea id="description" name="description" rows={4} defaultValue={sp?.description ?? ""} />
      </Field>
      <div className="grid grid-cols-3 gap-4">
        <Field label="Retail (cents)" htmlFor="retailPriceCents" hint="The client's price" required>
          <NumberInput id="retailPriceCents" name="retailPriceCents" required min={50} defaultValue={sp?.retailPriceCents} />
        </Field>
        <Field label="Producer payout (cents)" htmlFor="producerPayoutCents" hint="For making one" required>
          <NumberInput id="producerPayoutCents" name="producerPayoutCents" required min={0} defaultValue={sp?.producerPayoutCents} />
        </Field>
        <Field label="Platform fee (cents)" htmlFor="platformFeeCents" hint="Per unit" required>
          <NumberInput id="platformFeeCents" name="platformFeeCents" required min={0} defaultValue={sp?.platformFeeCents} />
        </Field>
      </div>
      <div className="grid grid-cols-3 gap-4">
        <Field label="How it's fulfilled" htmlFor="fulfillmentMode" required>
          <SelectInput id="fulfillmentMode" name="fulfillmentMode" defaultValue={sp?.fulfillmentMode ?? "made_to_order"}>
            <option value="made_to_order">Made to order</option>
            <option value="limited_edition">Limited, numbered edition</option>
            <option value="stocked">Pre-made stock</option>
          </SelectInput>
        </Field>
        <Field label="Edition size" htmlFor="editionSize" hint="Limited editions only">
          <NumberInput id="editionSize" name="editionSize" min={1} defaultValue={sp?.editionSize ?? ""} />
        </Field>
        <Field label="Stock on hand" htmlFor="stockOnHand" hint="Pre-made stock only">
          <NumberInput
            id="stockOnHand"
            name="stockOnHand"
            min={0}
            key={sp?.stockOnHand}
            defaultValue={sp?.stockOnHand ?? ""}
          />
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Status" htmlFor="status">
          <SelectInput id="status" name="status" defaultValue={sp?.status ?? "draft"}>
            <option value="draft">Draft: not in the store</option>
            <option value="active">Active: for sale</option>
            <option value="archived">Archived: kept for past orders</option>
          </SelectInput>
        </Field>
        <Field label="Sort order" htmlFor="sortOrder">
          <NumberInput id="sortOrder" name="sortOrder" min={0} defaultValue={sp?.sortOrder ?? 0} />
        </Field>
      </div>
    </ActionForm>
  );
}
