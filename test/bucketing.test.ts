import assert from "node:assert/strict";
import { test } from "node:test";
import { createZonedCompareTransform } from "../src/data/attributes";

test("compare dates round trip across the end of summer time", () => {
  const from = Date.parse("2026-10-19T22:00Z");
  const to = Date.parse("2026-10-23T22:00Z");
  const display = createZonedCompareTransform("day", "Europe/Vienna", from, to)!;
  const original = createZonedCompareTransform("day", "Europe/Vienna", to, from)!;
  const source = Date.parse("2026-10-21T22:00Z");
  const target = Date.parse("2026-10-25T23:00Z");
  assert.equal(display(source), target);
  assert.equal(original(target), source);
});

test("year comparisons retain March 1 and clamp February 29", () => {
  const display = createZonedCompareTransform(
    "day", "Europe/Vienna", Date.parse("2023-12-31T23:00Z"), Date.parse("2024-12-31T23:00Z")
  )!;
  assert.equal(display(Date.parse("2024-02-28T23:00Z")), Date.parse("2025-02-27T23:00Z"));
  assert.equal(display(Date.parse("2024-02-29T23:00Z")), Date.parse("2025-02-28T23:00Z"));
});

test("monthly comparisons use the destination month's UTC offset", () => {
  const display = createZonedCompareTransform(
    "month", "Europe/Vienna", Date.parse("2026-01-31T23:00Z"), Date.parse("2026-02-28T23:00Z")
  )!;
  assert.equal(display(Date.parse("2026-02-28T23:00Z")), Date.parse("2026-03-31T22:00Z"));
});
