import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { assertBalanced, salePosting } from "../lib/ledger/post";
import { storeProductSchema } from "../lib/parse/stores";
import { unitsAvailable } from "../lib/stores/availability";
import {
  allocateCents,
  lineProcessingFees,
  lineStoreCreditCents,
  processingFeeCents,
  unitMarginCents,
} from "../lib/stores/economics";

const tumbler = { retailPriceCents: 3500, producerPayoutCents: 1500, platformFeeCents: 300 };

describe("processingFeeCents", () => {
  it("is 2.9% + 30c of retail when the store bears all of it", () => {
    assert.equal(processingFeeCents(3500, 10_000), 132);
  });
  it("scales with the store's share", () => {
    assert.equal(processingFeeCents(3500, 5_000), 66);
    assert.equal(processingFeeCents(3500, 0), 0);
  });
});

describe("allocateCents", () => {
  it("always adds back up to the total", () => {
    for (const total of [0, 1, 2, 100, 131, 9999]) {
      const parts = allocateCents(total, [3333, 3333, 3334, 1]);
      assert.equal(parts.reduce((a, b) => a + b, 0), total);
    }
  });
  it("gives leftover cents to the largest remainders", () => {
    assert.deepEqual(allocateCents(10, [1, 1, 1]), [4, 3, 3]);
  });
});

describe("splitting a sale", () => {
  it("balances for mixed carts at every fee share", () => {
    const lines = [
      { ...tumbler, quantity: 3 },
      { retailPriceCents: 1999, producerPayoutCents: 700, platformFeeCents: 101, quantity: 2 },
    ];
    const retail = lines.reduce((a, l) => a + l.retailPriceCents * l.quantity, 0);
    for (const share of [0, 1, 3333, 5000, 10_000]) {
      const fees = lineProcessingFees(lines, share);
      const sum = (f: (l: (typeof lines)[number], i: number) => number) =>
        lines.reduce((a, l, i) => a + f(l, i), 0);
      const posting = salePosting({
        storeId: "s",
        totalCents: retail + 812 + 595,
        taxCents: 812,
        shippingCents: 595,
        producerPayoutCents: sum((l) => l.producerPayoutCents * l.quantity),
        platformFeeCents: sum((l) => l.platformFeeCents * l.quantity),
        processingFeeCents: sum((_, i) => fees[i]!),
        storeCreditCents: sum((l, i) => lineStoreCreditCents(l, fees[i]!)),
      });
      assert.doesNotThrow(() => assertBalanced(posting));
    }
  });
  it("rejects a posting that is a cent out", () => {
    assert.throws(
      () =>
        assertBalanced([
          { account: "stripe_clearing", amountCents: 100 },
          { account: "platform_revenue", amountCents: -99 },
        ]),
      /out of balance by 1/,
    );
  });
});

describe("unitMarginCents", () => {
  it("is what the client keeps on one sale", () => {
    assert.equal(unitMarginCents(tumbler, 10_000), 1568);
  });
  it("goes negative when retail doesn't cover costs", () => {
    assert.ok(unitMarginCents({ ...tumbler, retailPriceCents: 1850 }, 10_000) < 0);
  });
});

describe("unitsAvailable", () => {
  const base = { editionSize: null, unitsSold: 0, stockOnHand: null };
  it("is unlimited for made to order", () => {
    assert.equal(unitsAvailable({ ...base, fulfillmentMode: "made_to_order" }, 50), null);
  });
  it("subtracts sold and held units from an edition", () => {
    const edition = { ...base, fulfillmentMode: "limited_edition" as const, editionSize: 100, unitsSold: 97 };
    assert.equal(unitsAvailable(edition, 2), 1);
    assert.equal(unitsAvailable(edition, 5), 0);
  });
});

describe("storeProductSchema", () => {
  const form = {
    name: "Coldfire",
    slug: "coldfire",
    description: "",
    productVariantId: "v",
    retailPriceCents: "3500",
    producerPayoutCents: "1500",
    platformFeeCents: "300",
    fulfillmentMode: "limited_edition",
    editionSize: "100",
    stockOnHand: "",
    status: "active",
    sortOrder: "0",
  };
  it("reads form strings", () => {
    const p = storeProductSchema.parse(form);
    assert.equal(p.editionSize, 100);
    assert.equal(p.stockOnHand, null);
    assert.equal(p.description, null);
  });
  it("requires an edition size for a limited edition", () => {
    const r = storeProductSchema.safeParse({ ...form, editionSize: "" });
    assert.equal(r.success, false);
  });
  it("doesn't read a blank price as zero", () => {
    assert.equal(storeProductSchema.safeParse({ ...form, producerPayoutCents: "" }).success, false);
  });
});
