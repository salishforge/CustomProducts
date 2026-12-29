/*
 * Makes an uploaded finished-piece photo safe to show the buyer.
 *
 * Phone photos carry the GPS position they were taken at, which here is the
 * producer's home workshop. Re-encoding drops all metadata, and it replaces the
 * stored original rather than sitting beside it.
 */

import { createHash } from "node:crypto";

import { and, eq } from "drizzle-orm";
import sharp from "sharp";

import { uploadedAssets } from "@/drizzle/schema";
import { db } from "@/lib/db/client";
import { getObject, putObject } from "@/lib/r2/client";

const MAX_EDGE_PX = 1600;

/** Returns false when the asset isn't one this uploader owns. */
export async function preparePhoto(assetId: string, uploaderId: string): Promise<boolean> {
  const [asset] = await db
    .select()
    .from(uploadedAssets)
    .where(and(eq(uploadedAssets.id, assetId), eq(uploadedAssets.customerId, uploaderId)))
    .limit(1);
  if (!asset) return false;

  const original = await getObject(asset.r2Key);
  const { bytes, width, height } = await cleanPhoto(original.bytes);
  await putObject(asset.r2Key, bytes, asset.mimeType);
  await db
    .update(uploadedAssets)
    .set({
      widthPx: width,
      heightPx: height,
      byteSize: bytes.byteLength,
      contentHash: createHash("sha256").update(bytes).digest("hex"),
    })
    .where(eq(uploadedAssets.id, assetId));
  return true;
}

/** Same format, upright, web-sized, no metadata. */
export async function cleanPhoto(
  input: Uint8Array,
): Promise<{ bytes: Uint8Array; width: number; height: number }> {
  // rotate() with no angle applies the EXIF orientation before it is dropped.
  const { data, info } = await sharp(input)
    .rotate()
    .resize(MAX_EDGE_PX, MAX_EDGE_PX, { fit: "inside", withoutEnlargement: true })
    .toBuffer({ resolveWithObject: true });
  return { bytes: data, width: info.width, height: info.height };
}
