"use client";

import { useState } from "react";

import {
  requestStoreImageUploadAction,
  setStoreImageAction,
  type StoreImageTarget,
} from "@/app/admin/stores/_images";

/** One image, uploaded straight to Cloudflare Images, then recorded. */
export function StoreImageUpload({
  target,
  currentUrl,
  label,
}: {
  target: StoreImageTarget;
  currentUrl: string | null;
  label: string;
}) {
  const [message, setMessage] = useState<string | null>(null);

  async function upload(file: File) {
    setMessage("Uploading…");
    const request = await requestStoreImageUploadAction(target);
    if (!request.ok) return setMessage(request.message);
    const body = new FormData();
    body.append("file", file);
    const res = await fetch(request.uploadURL, { method: "POST", body });
    if (!res.ok) return setMessage(`Cloudflare rejected the upload (${res.status}).`);
    await setStoreImageAction(target, request.imageId);
    setMessage("Saved");
  }

  return (
    <div className="flex items-center gap-5">
      {currentUrl ? (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img src={currentUrl} alt="" className="h-20 w-auto border border-[color:var(--color-paper-300)]" />
      ) : null}
      <label className="text-sm">
        <span className="block mb-2 font-mono text-[0.65rem] uppercase tracking-[0.22em] text-[color:var(--color-ink-600)]">
          {label}
        </span>
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp,image/avif"
          className="file:mr-3 file:px-3 file:py-2 file:border file:border-[color:var(--color-paper-300)] file:bg-transparent"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) {
              upload(file).catch((err: unknown) =>
                setMessage(err instanceof Error ? err.message : "Upload failed."),
              );
            }
          }}
        />
        {message ? <span role="status" className="block mt-2">{message}</span> : null}
      </label>
    </div>
  );
}
