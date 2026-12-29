"use client";

import { useState } from "react";

import { finishJobAction } from "@/app/admin/orders/[id]/_actions";
import { uploadImageFile } from "@/lib/uploads/upload-file";

/** Choosing the finished-piece photo is what marks the job finished. */
export function FinishJob({ jobId }: { jobId: string }) {
  const [message, setMessage] = useState<string | null>(null);

  async function finish(file: File) {
    setMessage("Uploading…");
    const upload = await uploadImageFile(file);
    if (!upload.ok) return setMessage(upload.reason);
    const result = await finishJobAction(jobId, upload.assetId);
    setMessage(result && "errors" in result ? result.errors.join(". ") : null);
  }

  return (
    <label className="block text-sm">
      Finished? Add a photo. The buyer will see it.
      <input
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="block mt-2 file:mr-3 file:px-3 file:py-2 file:border file:border-[color:var(--color-paper-300)] file:bg-transparent"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          finish(file).catch(() => setMessage("That didn't work. Try again."));
        }}
      />
      {message ? <span role="status" className="block mt-2">{message}</span> : null}
    </label>
  );
}
