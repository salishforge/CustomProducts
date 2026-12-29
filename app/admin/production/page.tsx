import Link from "next/link";
import { asc, desc, eq, inArray } from "drizzle-orm";

import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db/client";
import { JOB_STATE_LABELS } from "@/lib/jobs/states";
import { customers, jobs, orderItems, orders, stores } from "@/drizzle/schema";
import { stepJobAction } from "../orders/[id]/_actions";

export const dynamic = "force-dynamic";

const COLUMNS = ["claimed", "in_production", "qc_submitted", "shipped"] as const;
/** So the last column stays usable. */
const SHIPPED_SHOWN = 25;

export default async function ProductionBoard() {
  await requireAdmin();

  const rows = await db
    .select({
      item: orderItems,
      job: jobs,
      order: orders,
      customerEmail: customers.email,
      storeName: stores.name,
    })
    .from(jobs)
    .innerJoin(orderItems, eq(orderItems.id, jobs.orderItemId))
    .innerJoin(orders, eq(orders.id, orderItems.orderId))
    .innerJoin(customers, eq(customers.id, orders.customerId))
    .leftJoin(stores, eq(stores.id, orders.storeId))
    .where(inArray(jobs.state, [...COLUMNS]))
    .orderBy(asc(jobs.dueAt), desc(orders.placedAt));
  const now = new Date();
  const openCount = rows.filter((r) => r.job.state !== "shipped").length;

  return (
    <div className="max-w-[1600px]">
      <header className="mb-8">
        <p className="font-mono text-[0.65rem] uppercase tracking-[0.22em] text-[color:var(--color-ink-600)]">
          Commerce
        </p>
        <div className="mt-2 flex items-baseline justify-between">
          <h1
            className="font-display text-4xl leading-[1.1]"
            style={{ fontVariationSettings: '"opsz" 56, "wght" 420' }}
          >
            Production.
          </h1>
          <span className="font-mono text-xs uppercase tracking-[0.22em] text-[color:var(--color-ink-600)] nums-tabular">
            {openCount.toString().padStart(2, "0")} to make or ship
          </span>
        </div>
      </header>

      <div className="grid grid-cols-4 gap-3 overflow-x-auto">
        {COLUMNS.map((state) => {
          const inState = rows.filter((r) => r.job.state === state);
          const items =
            state === "shipped"
              ? inState
                  .sort((x, y) => y.job.updatedAt.getTime() - x.job.updatedAt.getTime())
                  .slice(0, SHIPPED_SHOWN)
              : inState;
          return (
            <section
              key={state}
              className="min-w-[180px] bg-[color:var(--color-paper-100)] p-3 flex flex-col gap-2"
            >
              <header className="flex items-baseline justify-between pb-2 border-b border-[color:var(--color-paper-300)]">
                <h2 className="font-mono text-[0.6rem] uppercase tracking-[0.22em] text-[color:var(--color-ink-800)]">
                  {JOB_STATE_LABELS[state]}
                </h2>
                <span className="font-mono text-[0.6rem] text-[color:var(--color-ink-600)] nums-tabular">
                  {items.length}
                </span>
              </header>
              {items.map((r) => {
                const snap = r.item.productSnapshot as { name?: string; variantName?: string };
                const overdue = state !== "shipped" && r.job.dueAt !== null && r.job.dueAt < now;
                const waitingForFiles =
                  state === "claimed" &&
                  r.item.customizationSnapshot !== null &&
                  (r.item.printReadyFiles as unknown[]).length === 0;
                return (
                  <article
                    key={r.item.id}
                    className="bg-[color:var(--color-paper-50)] border border-[color:var(--color-paper-300)] p-3 flex flex-col gap-2"
                  >
                    <Link
                      href={`/admin/orders/${r.order.id}` as never}
                      className="font-mono text-[0.65rem] uppercase tracking-[0.22em] text-[color:var(--color-ember-700)] hover:text-[color:var(--color-ember-900)] transition-colors"
                    >
                      {r.order.orderNumber}
                    </Link>
                    <p
                      className="font-display text-sm leading-tight"
                      style={{ fontVariationSettings: '"opsz" 18, "wght" 440' }}
                    >
                      {snap.name ?? "Item"}
                    </p>
                    {r.storeName ? (
                      <p className="text-xs text-[color:var(--color-ink-600)]">{r.storeName}</p>
                    ) : null}
                    <p className="font-mono text-[0.6rem] text-[color:var(--color-ink-600)]">
                      {snap.variantName ?? ""} · ×{r.item.quantity}
                    </p>
                    <p className="font-mono text-[0.55rem] text-[color:var(--color-ink-400)] truncate">
                      {r.customerEmail}
                    </p>
                    {state !== "shipped" && r.job.dueAt ? (
                      <p
                        className={`text-xs ${overdue ? "text-[color:var(--color-ember-700)]" : "text-[color:var(--color-ink-600)]"}`}
                      >
                        {overdue ? "Overdue, was due" : "Due"} {r.job.dueAt.toLocaleDateString()}
                      </p>
                    ) : null}
                    {waitingForFiles ? <p className="text-xs">Waiting for print files</p> : null}
                    {state === "claimed" ? (
                      <form action={stepJobAction}>
                        <input type="hidden" name="jobId" value={r.job.id} />
                        <input type="hidden" name="to" value="in_production" />
                        <button
                          type="submit"
                          className="w-full text-left font-mono text-[0.55rem] uppercase tracking-[0.18em] text-[color:var(--color-ink-600)] hover:text-[color:var(--color-ink-950)] transition-colors py-1 border-t border-[color:var(--color-paper-300)] mt-1"
                        >
                          Start making
                        </button>
                      </form>
                    ) : null}
                  </article>
                );
              })}
              {items.length === 0 ? (
                <p className="font-mono text-[0.65rem] text-[color:var(--color-ink-400)] italic px-1">
                  —
                </p>
              ) : null}
            </section>
          );
        })}
      </div>
    </div>
  );
}
