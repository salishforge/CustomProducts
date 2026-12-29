import { describe, it } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";

import { renderOrderShippedHtml } from "../lib/email/order-shipped";
import { cleanPhoto } from "../lib/jobs/photo";
import { progressSteps } from "../lib/jobs/progress";
import { canStep, orderStatusFrom, trackingUrl } from "../lib/jobs/states";
import { shipOrderSchema } from "../lib/parse/orders";
import { refundTotals } from "../lib/refunds/split";

const order = { subtotalCents: 7000, taxCents: 300, shippingCents: 595 };
const sum = (o: object) => Object.values(o).reduce((a: number, b) => a + (b as number), 0);

describe("refundTotals", () => {
  const base = { order, storeCreditCents: 3167, cancelledPayoutCents: 0 };

  it("takes back all the store's credit on a full refund", () => {
    const t = refundTotals({ ...base, refunds: [{ amountCents: 7895, cause: "request" }] });
    assert.equal(t.store_payable, 3167);
    assert.equal(t.sales_tax_payable, 300);
    assert.equal(t.shipping_revenue, 595);
    assert.equal(sum(t), 0);
  });

  it("leaves the store's credit alone when it's our defect", () => {
    const t = refundTotals({ ...base, refunds: [{ amountCents: 7895, cause: "defect" }] });
    assert.equal(t.store_payable, 0);
    assert.equal(t.platform_revenue, 7000);
    assert.equal(sum(t), 0);
  });

  it("treats a dashboard refund, which gives no cause, as a request", () => {
    const t = refundTotals({ ...base, refunds: [{ amountCents: 7895, cause: "unspecified" }] });
    assert.equal(t.store_payable, 3167);
  });

  it("no longer owes the payout on cancelled work", () => {
    const t = refundTotals({
      ...base,
      cancelledPayoutCents: 3000,
      refunds: [{ amountCents: 7895, cause: "request" }],
    });
    // What's left with us: 7000 - 3167 credit - 3000 payout = fee + card fee.
    assert.equal(t.platform_revenue, 833);
    assert.equal(sum(t), 0);
  });

  it("reaches the same split however the refunds are cut up", () => {
    const whole = refundTotals({ ...base, refunds: [{ amountCents: 7895, cause: "request" }] });
    const pieces = [1, 333, 2500, 5061].map((amountCents) => ({ amountCents, cause: "request" as const }));
    assert.deepEqual(refundTotals({ ...base, refunds: pieces }), whole);
  });

  it("always balances", () => {
    for (let amountCents = 0; amountCents <= 7895; amountCents += 97) {
      const t = refundTotals({ ...base, refunds: [{ amountCents, cause: "request" }] });
      assert.equal(sum(t), 0);
    }
  });
});

describe("job rules", () => {
  it("steps forward one at a time and back only before shipping", () => {
    assert.ok(canStep("claimed", "in_production"));
    assert.ok(canStep("qc_submitted", "in_production"));
    assert.ok(!canStep("claimed", "qc_submitted"));
    assert.ok(!canStep("shipped", "qc_submitted"));
    assert.ok(!canStep("cancelled", "claimed"));
  });
  it("makes an order as far along as its slowest job", () => {
    assert.equal(orderStatusFrom(["claimed", "claimed"]), "paid");
    assert.equal(orderStatusFrom(["claimed", "shipped"]), "in_production");
    assert.equal(orderStatusFrom(["shipped", "delivered"]), "shipped");
    assert.equal(orderStatusFrom(["cancelled", "delivered"]), "delivered");
    assert.equal(orderStatusFrom(["cancelled"]), null);
  });
  it("cleans up a pasted tracking number and rejects anything else", () => {
    const base = { orderId: "o", carrier: "USPS" };
    const ok = shipOrderSchema.parse({ ...base, trackingNumber: " 9400 1000 0000 0000 0000 00 " });
    assert.equal(ok.trackingNumber, "9400100000000000000000");
    assert.ok(!shipOrderSchema.safeParse({ ...base, trackingNumber: "<b>12345678</b>" }).success);
  });
  it("links only carriers it knows", () => {
    assert.match(trackingUrl("UPS", "1Z999") ?? "", /ups\.com.*1Z999/);
    assert.equal(trackingUrl("Pony Express", "1"), null);
  });
});

describe("progressSteps", () => {
  const at = (n: number) => new Date(2026, 0, n);
  it("doesn't show a step that was undone", () => {
    const steps = progressSteps("in_production", [
      { state: "claimed", createdAt: at(1), photoAssetId: null },
      { state: "in_production", createdAt: at(2), photoAssetId: null },
      { state: "qc_submitted", createdAt: at(3), photoAssetId: "old" },
      { state: "in_production", createdAt: at(4), photoAssetId: null },
    ]);
    assert.deepEqual(steps.map((s) => s.done), [true, false, false, false]);
    assert.deepEqual(steps[0]?.at, at(4));
    assert.equal(steps[1]?.photoAssetId, null);
  });
});

describe("cleanPhoto", () => {
  it("drops location data, turns the photo upright and shrinks it", async () => {
    const original = await sharp({
      create: { width: 3000, height: 2000, channels: 3, background: "#888" },
    })
      .withExif({ IFD3: { GPSLatitudeRef: "N", GPSLatitude: "47/1 23/1 0/1" } })
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();
    assert.ok((await sharp(original).metadata()).exif, "fixture should carry EXIF");
    const { bytes, width, height } = await cleanPhoto(original);
    const meta = await sharp(bytes).metadata();
    assert.equal(meta.exif, undefined);
    assert.equal(meta.format, "jpeg");
    assert.deepEqual([width, height], [1067, 1600]);
  });
});

describe("shipped email", () => {
  it("escapes what the store and products are called", () => {
    const html = renderOrderShippedHtml({
      order: { orderNumber: "SF-1", trackingToken: "tok" },
      itemNames: ["<script>x</script>"],
      moreToCome: false,
      carrier: "USPS",
      trackingNumber: "9400100000000000000000",
      storeName: "A & B",
      appUrl: "https://example.com",
    });
    assert.ok(!html.includes("<script>"));
    assert.ok(html.includes("A &amp; B"));
    assert.ok(html.includes("https://example.com/order/tok"));
  });
});
