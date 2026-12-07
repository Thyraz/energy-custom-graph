import assert from "node:assert/strict";
import { test } from "node:test";

// Import the actual card without mounting it or starting Home Assistant requests.
if (typeof customElements === "undefined") {
  Object.defineProperty(globalThis, "customElements", {
    value: { define() {}, get() {} },
    configurable: true,
  });
}

interface BucketCard {
  _buildBucketSequence(start: number, end: number | null, period: string): number[] | undefined;
}

const createCard = async (): Promise<BucketCard> => {
  const { EnergyCustomGraphCard } = await import("../src/energy-custom-graph-card");
  Object.defineProperty(globalThis, "document", {
    value: { documentElement: {}, body: {}, visibilityState: "visible" },
    configurable: true,
  });
  Object.defineProperty(globalThis, "getComputedStyle", {
    value: () => ({ getPropertyValue: () => "#555555" }),
    configurable: true,
  });
  return new EnergyCustomGraphCard() as unknown as BucketCard;
};

const iso = (timestamps: number[] | undefined): string[] =>
  (timestamps ?? []).map((timestamp) => new Date(timestamp).toISOString());

// The recorder starts a day at local midnight; if DST starts at 00:00 that midnight does
// not exist and the day starts at the offset in effect before the change (01:00 local).
test("daily buckets realign to local midnight after a DST change at midnight (Europe/Vienna 1980)", async () => {
  process.env.TZ = "Europe/Vienna";
  assert.equal(new Date(1980, 3, 7, 12).getTimezoneOffset(), -120, "time zone data unavailable");
  const card = await createCard();
  const buckets = card._buildBucketSequence(
    new Date(1980, 3, 4).getTime(),
    new Date(1980, 3, 9, 12).getTime(),
    "day"
  );
  assert.deepEqual(iso(buckets), [
    "1980-04-03T23:00:00.000Z", // 4 Apr 00:00 CET
    "1980-04-04T23:00:00.000Z", // 5 Apr 00:00 CET
    "1980-04-05T23:00:00.000Z", // 6 Apr, 00:00 does not exist (DST starts)
    "1980-04-06T22:00:00.000Z", // 7 Apr 00:00 CEST
    "1980-04-07T22:00:00.000Z", // 8 Apr 00:00 CEST
    "1980-04-08T22:00:00.000Z", // 9 Apr 00:00 CEST
  ]);
});

test("daily buckets realign to local midnight after a DST change at midnight (America/Sao_Paulo 2018)", async () => {
  process.env.TZ = "America/Sao_Paulo";
  assert.equal(new Date(2018, 10, 6, 12).getTimezoneOffset(), 120, "time zone data unavailable");
  const card = await createCard();
  const buckets = card._buildBucketSequence(
    new Date(2018, 10, 2).getTime(),
    new Date(2018, 10, 7, 12).getTime(),
    "day"
  );
  assert.deepEqual(iso(buckets), [
    "2018-11-02T03:00:00.000Z", // 2 Nov 00:00 -03
    "2018-11-03T03:00:00.000Z", // 3 Nov 00:00 -03
    "2018-11-04T03:00:00.000Z", // 4 Nov, 00:00 does not exist (DST starts)
    "2018-11-05T02:00:00.000Z", // 5 Nov 00:00 -02
    "2018-11-06T02:00:00.000Z", // 6 Nov 00:00 -02
    "2018-11-07T02:00:00.000Z", // 7 Nov 00:00 -02
  ]);
});

test("daily buckets are unchanged across ordinary DST changes", async () => {
  process.env.TZ = "Europe/Vienna";
  const card = await createCard();
  const buckets = card._buildBucketSequence(
    new Date(2026, 2, 28).getTime(),
    new Date(2026, 3, 1, 12).getTime(),
    "day"
  );
  assert.deepEqual(iso(buckets), [
    "2026-03-27T23:00:00.000Z",
    "2026-03-28T23:00:00.000Z",
    "2026-03-29T22:00:00.000Z", // clocks change at 02:00, midnight is unaffected
    "2026-03-30T22:00:00.000Z",
    "2026-03-31T22:00:00.000Z",
  ]);
});
