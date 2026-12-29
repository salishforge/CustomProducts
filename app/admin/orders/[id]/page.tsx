import Link from "next/link";
import { eq } from "drizzle-orm";
import { notFound } from "next/navigation";

import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db/client";
import { customers } from "@/drizzle/schema";
import { JOB_STATE_LABELS, CARRIERS } from "@/lib/jobs/states";
import type { shippingAddressFrom } from "@/lib/orders/shared";
import { getOrderDetail } from "@/lib/queries/orders";
import { formatPriceCents } from "@/lib/display/product";
import { ActionForm } from "@/components/admin/ActionForm";
import {
  Field,
  NumberInput,
  SecondaryButton,
  SelectInput,
  TextInput,
} from "@/components/admin/Field";
import { FinishJob } from "@/components/admin/FinishJob";

import {
  markDeliveredAction,
  refundOrderAction,
  shipOrderAction,
  stepJobAction,
} from "./_actions";

export const dynamic = "force-dynamic";

const REFUND_CAUSES = {
  request: "Buyer's request",
  defect: "Our defect",
  unspecified: "Refunded in Stripe",
};

type ShippingAddress = NonNullable<ReturnType<typeof shippingAddressFrom>>;

function addressLines(a: ShippingAddress): string {
  return [
    a.name,
    a.line1,
    a.line2,
    `${a.city ?? ""}, ${a.region ?? ""} ${a.postalCode ?? ""}`,
    a.country,
  ]
    .filter(Boolean)
    .join("\n");
}

function StepButton({
  jobId,
  to,
  children,
}: {
  jobId: string;
  to: "claimed" | "in_production";
  children: React.ReactNode;
}) {
  return (
    <form action={stepJobAction}>
      <input type="hidden" name="jobId" value={jobId} />
      <input type="hidden" name="to" value={to} />
      <SecondaryButton type="submit" className="!py-1.5 !text-[0.6rem]">
        {children}
      </SecondaryButton>
    </form>
  );
}

export default async function AdminOrderDetail({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireAdmin();
  const { id } = await params;
  const detail = await getOrderDetail(id);
  if (!detail) notFound();
  const { order, store, lines, refunds, refundedCents } = detail;
  const readyToShip = lines.filter((l) => l.job.state === "qc_submitted").length;
  const inTransit = lines.some((l) => l.job.state === "shipped");
  const refundable = order.totalCents - refundedCents;

  const [customer] = await db
    .select()
    .from(customers)
    .where(eq(customers.id, order.customerId))
    .limit(1);

  return (
    <div className="max-w-5xl">
      <header className="mb-8">
        <Link
          href="/admin/orders"
          className="font-mono text-[0.65rem] uppercase tracking-[0.22em] text-[color:var(--color-ink-600)] hover:text-[color:var(--color-ink-950)] transition-colors"
        >
          ← Orders
        </Link>
        <div className="mt-4 flex items-baseline justify-between">
          <h1
            className="font-display text-4xl leading-[1.1]"
            style={{ fontVariationSettings: '"opsz" 56, "wght" 420' }}
          >
            {order.orderNumber}
          </h1>
          <span className="text-lg">{order.status.replace("_", " ")}</span>
        </div>
        <p className="mt-2 font-mono text-xs text-[color:var(--color-ink-600)] nums-tabular">
          {order.placedAt ? new Date(order.placedAt).toLocaleString() : "—"} · {customer?.email}
        </p>
        <p className="mt-2 text-sm">
          <Link href={`/order/${order.trackingToken}` as never} className="underline underline-offset-4">
            What the buyer sees
          </Link>
        </p>
        {store ? (
          <p className="mt-2 text-sm">
            Sold through{" "}
            <Link href={`/admin/stores/${store.id}` as never} className="underline underline-offset-4">
              {store.name}
            </Link>
          </p>
        ) : null}
        {order.internalNotes ? (
          <p className="mt-4 p-4 border border-[color:var(--color-ember-700)] text-sm">
            {order.internalNotes}
          </p>
        ) : null}
      </header>

      <section className="mb-12">
        <h2 className="font-mono text-[0.65rem] uppercase tracking-[0.22em] text-[color:var(--color-ink-600)] mb-4">
          Line items
        </h2>
        <ul>
          {lines.map(({ item: it, job, events }) => {
            const snap = it.productSnapshot as {
              name?: string;
              variantName?: string;
              sku?: string;
              serials?: number[];
              editionSize?: number;
            };
            return (
              <li
                key={it.id}
                className="grid grid-cols-12 gap-4 py-5 border-t border-[color:var(--color-paper-300)]"
              >
                <div className="col-span-5">
                  <p
                    className="font-display text-xl"
                    style={{ fontVariationSettings: '"opsz" 24, "wght" 440' }}
                  >
                    {snap.name ?? "Product"}
                  </p>
                  <p className="mt-1 font-mono text-xs text-[color:var(--color-ink-600)]">
                    {snap.sku ?? ""} · {snap.variantName ?? ""} · ×{it.quantity}
                  </p>
                  {snap.serials?.length ? (
                    <p className="mt-1 text-sm nums-tabular">
                      No. {snap.serials.join(", ")} of {snap.editionSize}
                    </p>
                  ) : null}
                  {it.storeCreditCents !== null ? (
                    <p className="mt-1 text-sm text-[color:var(--color-ink-600)] nums-tabular">
                      Production {formatPriceCents(it.producerPayoutCents ?? 0)}, platform{" "}
                      {formatPriceCents(it.platformFeeCents ?? 0)}, card fee{" "}
                      {formatPriceCents(it.processingFeeCents ?? 0)}, client{" "}
                      {formatPriceCents(it.storeCreditCents)}
                    </p>
                  ) : null}
                  <p className="mt-2 font-mono text-[0.6rem] uppercase tracking-[0.22em] text-[color:var(--color-ember-700)]">
                    {it.customizationSnapshot ? "custom design" : "as shown"}
                  </p>
                </div>
                <div className="col-span-4">
                  <p className="font-mono text-[0.65rem] uppercase tracking-[0.22em] text-[color:var(--color-ink-600)] mb-2">
                    Production
                  </p>
                  <p className="text-sm">{JOB_STATE_LABELS[job.state]}</p>
                  {job.dueAt && ["claimed", "in_production", "qc_submitted"].includes(job.state) ? (
                    <p className="mt-1 text-sm text-[color:var(--color-ink-600)]">
                      Due {job.dueAt.toLocaleDateString()}
                    </p>
                  ) : null}
                  {job.trackingNumber ? (
                    <p className="mt-1 font-mono text-xs">
                      {job.trackingCarrier} {job.trackingNumber}
                    </p>
                  ) : null}
                  <ul className="mt-2 text-xs text-[color:var(--color-ink-600)]">
                    {events.map((e) => (
                      <li key={e.id}>
                        {JOB_STATE_LABELS[e.state]}, {e.createdAt.toLocaleString()}, {e.actor}
                      </li>
                    ))}
                  </ul>
                  {Array.isArray(it.printReadyFiles) && (it.printReadyFiles as unknown[]).length > 0 ? (
                    <div className="mt-3">
                      <p className="font-mono text-[0.6rem] uppercase tracking-[0.22em] text-[color:var(--color-ink-600)] mb-1">
                        Print files
                      </p>
                      <ul className="flex flex-col gap-0.5">
                        {(it.printReadyFiles as Array<{ filename: string; kind: string }>).map((f) => (
                          <li key={f.filename}>
                            <a
                              href={`/api/admin/print-files/${order.id}/${it.id}/${encodeURIComponent(f.filename)}`}
                              className="font-mono text-xs text-[color:var(--color-ink-800)] hover:text-[color:var(--color-ember-700)] transition-colors"
                            >
                              ↓ {f.filename}
                            </a>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </div>
                <div className="col-span-3 text-right">
                  <p className="font-display text-lg nums-tabular"
                    style={{ fontVariationSettings: '"opsz" 22, "wght" 440' }}>
                    {formatPriceCents(it.lineTotalCents)}
                  </p>
                  <div className="mt-3 flex flex-col items-end gap-2">
                    {job.state === "claimed" ? (
                      <StepButton jobId={job.id} to="in_production">
                        Start making
                      </StepButton>
                    ) : null}
                    {job.state === "in_production" ? (
                      <>
                        <FinishJob jobId={job.id} />
                        <StepButton jobId={job.id} to="claimed">
                          Back to queue
                        </StepButton>
                      </>
                    ) : null}
                    {job.state === "qc_submitted" ? (
                      <StepButton jobId={job.id} to="in_production">
                        Back to production
                      </StepButton>
                    ) : null}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      {readyToShip > 0 ? (
        <section className="mb-12 p-6 border border-[color:var(--color-ink-800)]">
          <h2 className="mb-4 font-display text-xl">
            Ship {readyToShip} of {lines.length} {lines.length === 1 ? "item" : "items"}
          </h2>
          <ActionForm action={shipOrderAction} submitLabel="Mark shipped and email buyer">
            <input type="hidden" name="orderId" value={order.id} />
            <div className="grid grid-cols-2 gap-4">
              <Field label="Carrier" htmlFor="carrier">
                <SelectInput id="carrier" name="carrier">
                  {CARRIERS.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </SelectInput>
              </Field>
              <Field label="Tracking number" htmlFor="trackingNumber" required>
                <TextInput id="trackingNumber" name="trackingNumber" required />
              </Field>
            </div>
          </ActionForm>
        </section>
      ) : null}
      {inTransit ? (
        <form action={markDeliveredAction} className="mb-12">
          <input type="hidden" name="orderId" value={order.id} />
          <SecondaryButton type="submit">Mark delivered</SecondaryButton>
        </form>
      ) : null}

      <section className="grid grid-cols-2 gap-10">
        <div>
          <h2 className="font-mono text-[0.65rem] uppercase tracking-[0.22em] text-[color:var(--color-ink-600)] mb-3">
            Customer
          </h2>
          <p className="font-mono text-sm">{customer?.displayName ?? customer?.email}</p>
          <p className="font-mono text-xs text-[color:var(--color-ink-600)] mt-1">{customer?.email}</p>
          {order.shippingAddress ? (
            <address className="mt-3 not-italic text-sm whitespace-pre-line">
              {addressLines(order.shippingAddress as ShippingAddress)}
            </address>
          ) : null}
        </div>
        <div>
          <h2 className="font-mono text-[0.65rem] uppercase tracking-[0.22em] text-[color:var(--color-ink-600)] mb-3">
            Totals
          </h2>
          <dl className="flex flex-col gap-2 font-mono text-sm nums-tabular">
            <div className="flex justify-between"><dt>Subtotal</dt><dd>{formatPriceCents(order.subtotalCents)}</dd></div>
            <div className="flex justify-between text-[color:var(--color-ink-600)]"><dt>Tax</dt><dd>{formatPriceCents(order.taxCents)}</dd></div>
            <div className="flex justify-between text-[color:var(--color-ink-600)]"><dt>Shipping</dt><dd>{formatPriceCents(order.shippingCents)}</dd></div>
            <div className="flex justify-between mt-2 pt-2 border-t border-[color:var(--color-paper-300)] font-display text-xl"
              style={{ fontVariationSettings: '"opsz" 22, "wght" 440' }}>
              <dt>Total</dt><dd>{formatPriceCents(order.totalCents)}</dd>
            </div>
            {refunds.map((r) => (
              <div key={r.id} className="flex justify-between">
                <dt>
                  {r.failed ? "Refund failed" : "Refunded"}, {REFUND_CAUSES[r.cause].toLowerCase()}
                </dt>
                <dd>{formatPriceCents(-r.amountCents)}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      {refundable > 0 && order.stripePaymentIntentId ? (
        <details className="mt-14 max-w-2xl">
          <summary className="cursor-pointer text-sm underline underline-offset-4">Refund this order</summary>
          <div className="mt-6">
            <ActionForm
              key={refunds.length}
              action={refundOrderAction}
              submitLabel="Refund the buyer"
            >
              <input type="hidden" name="orderId" value={order.id} />
              <div className="grid grid-cols-2 gap-4">
                <Field
                  label="Amount (cents)"
                  htmlFor="amountCents"
                  hint={`${formatPriceCents(refundable)} left. Refunding all of it cancels anything not shipped`}
                  required
                >
                  <NumberInput
                    id="amountCents"
                    name="amountCents"
                    required
                    min={1}
                    max={refundable}
                    defaultValue={refundable}
                  />
                </Field>
                <Field
                  label="Why"
                  htmlFor="cause"
                  hint={store ? `${store.name} keeps its share only when it's our defect` : undefined}
                >
                  <SelectInput id="cause" name="cause">
                    <option value="request">{REFUND_CAUSES.request}</option>
                    <option value="defect">{REFUND_CAUSES.defect}</option>
                  </SelectInput>
                </Field>
              </div>
            </ActionForm>
          </div>
        </details>
      ) : null}
    </div>
  );
}
