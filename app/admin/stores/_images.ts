"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { storeProducts, stores } from "@/drizzle/schema";
import { requireAdmin } from "@/lib/auth";
import { requestDirectUpload } from "@/lib/cloudflare-images/client";
import { db } from "@/lib/db/client";

const targetSchema = z.object({
  kind: z.enum(["store_logo", "store_product"]),
  id: z.string().min(1),
});
export type StoreImageTarget = z.infer<typeof targetSchema>;

export async function requestStoreImageUploadAction(
  target: StoreImageTarget,
): Promise<{ ok: true; uploadURL: string; imageId: string } | { ok: false; message: string }> {
  await requireAdmin();
  const { kind, id } = targetSchema.parse(target);
  try {
    const upload = await requestDirectUpload({ metadata: { kind, targetId: id } });
    return { ok: true, uploadURL: upload.uploadURL, imageId: upload.id };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : "Upload failed." };
  }
}

export async function setStoreImageAction(
  target: StoreImageTarget,
  imageId: string,
): Promise<void> {
  await requireAdmin();
  const { kind, id } = targetSchema.parse(target);
  const image = z.string().min(1).max(100).parse(imageId);
  if (kind === "store_logo") {
    await db.update(stores).set({ logoImageId: image }).where(eq(stores.id, id));
  } else {
    await db.update(storeProducts).set({ imageId: image }).where(eq(storeProducts.id, id));
  }
  revalidatePath("/admin/stores", "layout");
}
