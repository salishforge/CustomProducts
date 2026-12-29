import { imageUrl } from "@/lib/cloudflare-images/client";
import { materialFromCategory } from "@/lib/display/product";
import type { StoreListing } from "@/lib/queries/stores";

export function ProductPicture({
  listing: { storeProduct, product },
  className,
}: {
  listing: StoreListing;
  className?: string;
}) {
  const material = materialFromCategory(product.category);
  return (
    <div
      className={`surface-noise hairline aspect-[4/5] overflow-hidden ${className ?? ""}`}
      style={{
        background: storeProduct.imageId
          ? undefined
          : `color-mix(in oklch, var(--color-mat-${material}) 22%, var(--color-paper-100))`,
      }}
    >
      {storeProduct.imageId ? (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img
          src={imageUrl(storeProduct.imageId)}
          alt={storeProduct.name}
          className="w-full h-full object-cover"
        />
      ) : null}
    </div>
  );
}

/** "Edition of 100, 12 left", "3 in stock", "Sold out", or null when there is
 *  nothing a buyer needs to know. */
export function availabilityText({ storeProduct, available }: StoreListing): string | null {
  if (available === 0) return "Sold out";
  if (storeProduct.fulfillmentMode === "limited_edition") {
    return `Edition of ${storeProduct.editionSize}, ${available} left`;
  }
  if (storeProduct.fulfillmentMode === "stocked") return `${available} in stock`;
  return null;
}
