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
  hass: unknown;
  _buildBucketSequence(start: number, end: number | null, period: string): number[] | undefined;
}

const createCard = async (serverTimeZone: string): Promise<BucketCard> => {
  const { EnergyCustomGraphCard } = await import("../src/energy-custom-graph-card");
  Object.defineProperty(globalThis, "document", {
    value: { documentElement: {}, body: {}, visibilityState: "visible" },
    configurable: true,
  });
  Object.defineProperty(globalThis, "getComputedStyle", {
    value: () => ({ getPropertyValue: () => "#555555" }),
    configurable: true,
  });
  const card = new EnergyCustomGraphCard() as unknown as BucketCard;
  card.hass = { config: { time_zone: serverTimeZone } };
  return card;
};

const iso = (timestamps: number[] | undefined): string[] =>
  (timestamps ?? []).map((timestamp) => new Date(timestamp).toISOString());

// The recorder groups days in the server time zone. A browser in another zone
// (e.g. the UK while Home Assistant runs in Vienna) must build the same buckets,
// otherwise no statistics row matches and long ranges stay empty.
test("daily buckets follow the server time zone, not the browser's", async () => {
  process.env.TZ = "Europe/London";
  assert.equal(new Date(2026, 0, 15, 12).getTimezoneOffset(), 0, "time zone data unavailable");
  const card = await createCard("Europe/Vienna");
  const buckets = card._buildBucketSequence(
    Date.UTC(2026, 0, 14, 23),
    Date.UTC(2026, 0, 17, 12),
    "day"
  );
  assert.deepEqual(iso(buckets), [
    "2026-01-14T23:00:00.000Z", // 15 Jan 00:00 CET
    "2026-01-15T23:00:00.000Z",
    "2026-01-16T23:00:00.000Z",
  ]);
});

test("daily buckets keep the server midnight across its DST start in a foreign browser zone", async () => {
  process.env.TZ = "Europe/London";
  const card = await createCard("Europe/Vienna");
  const buckets = card._buildBucketSequence(
    Date.UTC(1980, 3, 3, 23),
    Date.UTC(1980, 3, 9, 12),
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

test("monthly and yearly buckets follow the server time zone", async () => {
  process.env.TZ = "America/Los_Angeles";
  const card = await createCard("Europe/Vienna");
  assert.deepEqual(
    iso(card._buildBucketSequence(Date.UTC(2025, 10, 30, 23), Date.UTC(2026, 2, 5), "month")),
    ["2025-11-30T23:00:00.000Z", "2025-12-31T23:00:00.000Z", "2026-01-31T23:00:00.000Z", "2026-02-28T23:00:00.000Z"]
  );
  assert.deepEqual(
    iso(card._buildBucketSequence(Date.UTC(2024, 11, 31, 23), Date.UTC(2026, 5, 1), "year")),
    ["2024-12-31T23:00:00.000Z", "2025-12-31T23:00:00.000Z"]
  );
});

test("hourly buckets stay on the UTC hour", async () => {
  process.env.TZ = "Asia/Kolkata";
  const card = await createCard("Europe/Vienna");
  assert.deepEqual(
    iso(card._buildBucketSequence(Date.UTC(2026, 0, 1, 10, 20), Date.UTC(2026, 0, 1, 12, 5), "hour")),
    ["2026-01-01T10:00:00.000Z", "2026-01-01T11:00:00.000Z", "2026-01-01T12:00:00.000Z"]
  );
});

// The day stepping shortcut must give exactly what stepping with the exact calculation gives.
test("fast day bucket stepping matches exact stepping in zones with unusual DST", async () => {
  const { buildZonedBucketSequence, createZonedBucketing } = await import("../src/data/attributes");
  const start = Date.UTC(1969, 11, 31, 12);
  const end = Date.UTC(2027, 0, 1);
  for (const zone of [
    "Europe/Vienna",
    "Europe/London",
    "America/Havana",
    "America/Sao_Paulo",
    "Asia/Kolkata",
    "Australia/Lord_Howe",
    "Pacific/Apia",
    "America/New_York",
  ]) {
    const exact = createZonedBucketing("day", zone)!;
    const expected: number[] = [];
    for (let cursor = exact.align(start); cursor <= end; cursor = exact.advance(cursor)) {
      expected.push(cursor);
    }
    assert.deepEqual(buildZonedBucketSequence("day", zone, start, end, 200000), expected, zone);
  }
});
