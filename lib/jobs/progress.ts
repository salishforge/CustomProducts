/*
 * A job's history as the buyer sees it: four steps, each with the date it was
 * last reached. Working out dates from the latest event means a step the
 * operator undid isn't shown as done.
 */

import type { JobEvent, JobState } from "@/drizzle/schema";

const STEPS = [
  { state: "in_production", label: "Being made" },
  { state: "qc_submitted", label: "Finished and checked" },
  { state: "shipped", label: "Shipped" },
  { state: "delivered", label: "Delivered" },
] as const satisfies ReadonlyArray<{ state: JobState; label: string }>;

export type ProgressStep = {
  label: string;
  done: boolean;
  at: Date | null;
  photoAssetId: string | null;
};

export function progressSteps(
  state: JobState,
  events: Pick<JobEvent, "state" | "createdAt" | "photoAssetId">[],
): ProgressStep[] {
  const reached = STEPS.findIndex((s) => s.state === state);
  return STEPS.map((step, i) => {
    const event = i <= reached ? events.findLast((e) => e.state === step.state) : undefined;
    return {
      label: step.label,
      done: i <= reached,
      at: event?.createdAt ?? null,
      photoAssetId: event?.photoAssetId ?? null,
    };
  });
}
