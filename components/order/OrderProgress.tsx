import { formatPriceCents } from "@/lib/display/product";
import { progressSteps } from "@/lib/jobs/progress";
import { trackingUrl } from "@/lib/jobs/states";
import type { OrderDetail, OrderLine } from "@/lib/queries/orders";

/*
 * What a buyer sees about their order. Reached by a bare link, so it shows no
 * address, email or internal note.
 */

const TIME_ZONE = "America/Los_Angeles";
const day = (d: Date) =>
  d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: TIME_ZONE });

function Line({ line: { item, job, events } }: { line: OrderLine }) {
  const snap = item.productSnapshot as {
    name?: string;
    variantName?: string;
    serials?: number[];
    editionSize?: number;
  };
  const steps = progressSteps(job.state, events);
  const photo = steps.findLast((s) => s.photoAssetId)?.photoAssetId;
  const link = trackingUrl(job.trackingCarrier, job.trackingNumber);

  return (
    <li className="py-8 border-t border-[color:var(--color-paper-300)] grid gap-6 md:grid-cols-2 md:gap-12">
      <div>
        <h2
          className="font-display text-2xl leading-tight"
          style={{ fontVariationSettings: '"opsz" 28, "wght" 440' }}
        >
          {snap.name ?? "Product"}
        </h2>
        <p className="mt-1 text-[color:var(--color-ink-600)] nums-tabular">
          {[snap.variantName, item.quantity > 1 ? `${item.quantity} pieces` : null]
            .filter(Boolean)
            .join(", ")}
        </p>
        {snap.serials?.length ? (
          <p className="mt-1 nums-tabular">
            No. {snap.serials.join(", ")} of {snap.editionSize}
          </p>
        ) : null}
        {photo ? (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img
            src={`/api/assets/${photo}`}
            alt={`Your finished ${snap.name ?? "piece"}`}
            className="mt-5 w-full max-w-sm"
          />
        ) : null}
      </div>

      {job.state === "cancelled" ? (
        <p>Cancelled. This piece won&rsquo;t be shipped.</p>
      ) : (
        <div>
          <ol className="flex flex-col gap-3">
            {steps.map((step) => (
              <li
                key={step.label}
                className={`flex justify-between gap-4 ${step.done ? "" : "text-[color:var(--color-ink-600)]"}`}
              >
                <span className="flex items-center gap-3">
                  <span
                    aria-hidden
                    className={`size-2.5 rounded-full border border-[color:var(--color-ink-800)] ${step.done ? "bg-[color:var(--color-ink-800)]" : ""}`}
                  />
                  {step.label}
                  <span className="sr-only">{step.done ? "(done)" : "(not yet)"}</span>
                </span>
                <span className="nums-tabular">{step.at ? day(step.at) : ""}</span>
              </li>
            ))}
          </ol>
          {job.trackingNumber ? (
            <p className="mt-5">
              {job.trackingCarrier}{" "}
              {link ? (
                <a href={link} rel="noreferrer" className="font-mono underline underline-offset-4">
                  {job.trackingNumber}
                </a>
              ) : (
                <span className="font-mono">{job.trackingNumber}</span>
              )}
            </p>
          ) : job.dueAt ? (
            <p className="mt-5 text-[color:var(--color-ink-800)]">
              Expected to ship by {day(job.dueAt)}
            </p>
          ) : null}
        </div>
      )}
    </li>
  );
}

export function OrderProgress({ detail }: { detail: OrderDetail }) {
  const { order, lines, refundedCents } = detail;
  const totals: Array<[string, number]> = [["Subtotal", order.subtotalCents]];
  if (order.shippingCents > 0) totals.push(["Shipping", order.shippingCents]);
  if (order.taxCents > 0) totals.push(["Tax", order.taxCents]);
  totals.push(["Total", order.totalCents]);
  if (refundedCents > 0) totals.push(["Refunded", -refundedCents]);

  return (
    <div className="max-w-4xl">
      <h1
        className="font-display text-4xl md:text-5xl leading-[1.05]"
        style={{ fontVariationSettings: '"opsz" 72, "wght" 400' }}
      >
        Order <span className="whitespace-nowrap">{order.orderNumber}</span>
      </h1>
      {order.placedAt ? (
        <p className="mt-3 mb-8 text-[color:var(--color-ink-600)]">Placed {day(order.placedAt)}</p>
      ) : null}
      <ul>
        {lines.map((line) => (
          <Line key={line.item.id} line={line} />
        ))}
      </ul>
      <dl className="pt-6 border-t border-[color:var(--color-ink-800)] flex flex-col gap-2 nums-tabular">
        {totals.map(([label, cents]) => (
          <div key={label} className="flex justify-between">
            <dt>{label}</dt>
            <dd className="font-mono">{formatPriceCents(cents)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
