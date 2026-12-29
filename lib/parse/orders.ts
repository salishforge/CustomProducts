/* Operator input on the order and production screens. */

import { z } from "zod";

import { CARRIERS } from "@/lib/jobs/states";

export const jobStepSchema = z.object({
  jobId: z.string().min(1),
  to: z.enum(["claimed", "in_production"]),
});

export const finishJobSchema = z.object({
  jobId: z.string().min(1),
  photoAssetId: z.string().min(1).max(64),
});

export const shipOrderSchema = z.object({
  orderId: z.string().min(1),
  carrier: z.enum(CARRIERS),
  trackingNumber: z
    .string()
    .transform((s) => s.replace(/\s+/g, "").toUpperCase())
    .pipe(z.string().regex(/^[A-Z0-9]{8,40}$/, "Check the tracking number: letters and digits only")),
});

export const refundOrderSchema = z.object({
  orderId: z.string().min(1),
  amountCents: z.coerce.number().int("Whole cents only").positive("Must be more than zero"),
  cause: z.enum(["request", "defect"]),
});
