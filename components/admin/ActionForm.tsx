"use client";

import { startTransition, useActionState, type ReactNode } from "react";

import { PrimaryButton } from "@/components/admin/Field";

/** What a form action returns when it stays on the page. */
export type FormResult = { errors: string[] } | { saved: true } | null;

/*
 * A form whose problems show next to its button. Thrown action errors can't do
 * this: Next strips their messages in production. Submitting by hand rather
 * than through `action=` keeps what was typed when the action returns errors,
 * since React resets uncontrolled fields after a form action.
 */
export function ActionForm({
  action,
  submitLabel,
  className,
  children,
}: {
  action: (previous: FormResult, formData: FormData) => Promise<FormResult>;
  submitLabel: string;
  className?: string;
  children: ReactNode;
}) {
  const [result, submit, pending] = useActionState(action, null);
  return (
    <form
      className={className ?? "flex flex-col gap-6"}
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        startTransition(() => submit(data));
      }}
    >
      {children}
      <div className="flex flex-col gap-3 items-start">
        {result && "errors" in result ? (
          <ul role="alert" className="text-sm text-[color:var(--color-ember-700)]">
            {result.errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        ) : null}
        <div className="flex items-center gap-4">
          <PrimaryButton type="submit" disabled={pending}>
            {pending ? "Saving…" : submitLabel}
          </PrimaryButton>
          {result && "saved" in result && !pending ? (
            <span role="status" className="text-sm text-[color:var(--color-ink-600)]">
              Saved
            </span>
          ) : null}
        </div>
      </div>
    </form>
  );
}
