import Link from "next/link";
import { and, desc, eq } from "drizzle-orm";
import { notFound } from "next/navigation";

import { designDrafts, storeProducts, stores } from "@/drizzle/schema";
import { ActionForm } from "@/components/admin/ActionForm";
import { Field, SelectInput } from "@/components/admin/Field";
import { StoreImageUpload } from "@/components/admin/StoreImageUpload";
import { requireAdmin } from "@/lib/auth";
import { imageUrl } from "@/lib/cloudflare-images/client";
import { db } from "@/lib/db/client";

import { attachDesignAction } from "../../../_actions";
import { listBlanks } from "../../../_blanks";
import { PageTitle, SectionTitle, StoreProductForm } from "../../../_forms";

export const dynamic = "force-dynamic";

export default async function StoreProductAdminPage({
  params,
}: {
  params: Promise<{ id: string; productId: string }>;
}) {
  const session = await requireAdmin();
  const { id, productId } = await params;
  const [row] = await db
    .select({ store: stores, sp: storeProducts })
    .from(storeProducts)
    .innerJoin(stores, eq(stores.id, storeProducts.storeId))
    .where(and(eq(storeProducts.id, productId), eq(stores.id, id)))
    .limit(1);
  if (!row) notFound();
  const { store, sp } = row;

  const blanks = await listBlanks();
  const blank = blanks.find((b) => b.variant.id === sp.productVariantId);
  const drafts = await db
    .select()
    .from(designDrafts)
    .where(
      and(
        eq(designDrafts.productVariantId, sp.productVariantId),
        eq(designDrafts.customerId, session.user.id),
      ),
    )
    .orderBy(desc(designDrafts.updatedAt))
    .limit(20);

  return (
    <div className="max-w-2xl flex flex-col gap-14">
      <div>
        <PageTitle eyebrow={<Link href={`/admin/stores/${id}` as never}>← {store.name}</Link>}>
          {sp.name}
        </PageTitle>
        <StoreProductForm storeId={id} storeProduct={sp} blanks={blanks} />
      </div>

      <section>
        <SectionTitle>Picture</SectionTitle>
        <StoreImageUpload
          target={{ kind: "store_product", id: sp.id }}
          currentUrl={sp.imageId ? imageUrl(sp.imageId) : null}
          label="Shown in the store"
        />
      </section>

      <section>
        <SectionTitle>Print design</SectionTitle>
        <p className="mb-4 text-sm text-[color:var(--color-ink-800)]">
          {sp.designSnapshot
            ? "A design is attached. Print files are generated from it for every order."
            : "No design is attached, so orders arrive without print files."}
        </p>
        {drafts.length === 0 ? (
          <p className="text-sm text-[color:var(--color-ink-600)]">
            {blank ? (
              <>
                Save a design for this blank in the{" "}
                <Link
                  href={`/customize/${blank.product.slug}` as never}
                  className="underline underline-offset-4"
                >
                  customizer
                </Link>
                , then attach it here.
              </>
            ) : (
              "Its blank has been archived in the catalog."
            )}
          </p>
        ) : (
          <ActionForm action={attachDesignAction} submitLabel={sp.designSnapshot ? "Replace design" : "Attach design"}>
            <input type="hidden" name="id" value={sp.id} />
            <Field label="Your saved designs" htmlFor="designDraftId">
              <SelectInput id="designDraftId" name="designDraftId">
                {drafts.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name ?? "Untitled"}, {d.updatedAt.toLocaleString()}
                  </option>
                ))}
              </SelectInput>
            </Field>
          </ActionForm>
        )}
      </section>
    </div>
  );
}
