import assert from "node:assert/strict";
import { test } from "node:test";
import type { EnergyCustomGraphCardConfig, EnergyCustomGraphSeriesConfig } from "../src/types";
import type { ECOption, SeriesOption } from "../src/types/echarts";

if (typeof customElements === "undefined") {
  Object.defineProperty(globalThis, "customElements", {
    value: { define() {}, get() {} }, configurable: true,
  });
}

const HOUR = 3600000;
const start = Date.UTC(2026, 0, 10, 12);
const end = start + 24 * HOUR;
const offset = { unit: "hour", value: -1 } as const;
const shifted: EnergyCustomGraphSeriesConfig = {
  id: "past", statistic_id: "sensor.power", chart_type: "line", time_offset: offset,
};

interface Request {
  type: string;
  start_time: string;
  end_time: string;
  entity_ids: string[];
  statistic_ids: string[];
  no_attributes: boolean;
  significant_changes_only?: boolean;
}

interface TestCard {
  disconnectedCallback(): void;
  _restartRawStream(target: "main" | "compare"): Promise<void>;
  _statistics?: unknown;
  _isLoading: boolean;
  _chartData: SeriesOption[];
  _chartOptions?: ECOption;
  _config: EnergyCustomGraphCardConfig;
  _scheduleAutoRefresh(): void;
  _getRoundedNow(period: string): Date;
  _loadStatistics(): Promise<void>;
  _generateChart(): void;
}

const load = async (
  series: EnergyCustomGraphSeriesConfig[],
  aggregation: EnergyCustomGraphCardConfig["aggregation"],
  respond: (request: Request, card: TestCard) => unknown,
  rangeEnd = end
) => {
  const { EnergyCustomGraphCard } = await import("../src/energy-custom-graph-card");
  Object.assign(globalThis, {
    document: { documentElement: {}, body: {}, visibilityState: "visible" },
    getComputedStyle: () => ({ getPropertyValue: () => "#555555" }),
    window: { setTimeout },
    requestAnimationFrame: (commit: () => void) => queueMicrotask(commit),
  });
  const calls: Request[] = [];
  const card = new EnergyCustomGraphCard() as unknown as TestCard;
  Object.defineProperty(card, "isConnected", { value: true, configurable: true });
  Object.assign(card, {
    hass: {
      config: { time_zone: "UTC" }, states: {}, locale: { language: "en" },
      connection: {
        subscribeMessage: async (_callback: unknown, request: Request) => {
          calls.push(request);
          return () => {};
        },
      },
      callWS: async (request: Request) => {
        calls.push(request);
        return request.type === "recorder/get_statistics_metadata" ? [] : respond(request, card);
      },
    },
    _config: {
      type: "custom:energy-custom-graph-card", series, aggregation,
      timespan: { mode: "fixed", start: new Date(start).toISOString(), end: new Date(rangeEnd).toISOString() },
    },
    _periodStart: new Date(start),
    _periodEnd: new Date(rangeEnd),
    _lastRenderedRange: { start, end: rangeEnd },
    _chartData: [{ type: "line", data: [] }],
  });
  await card._loadStatistics();
  const points = (id: string) => card._chartData.find((item) => item.id === id)?.data;
  return { calls, points, card };
};

test("a shifted series falls back to RAW and keeps off-hour timestamps and gaps (#58)", async () => {
  const { calls, points } = await load([shifted], { fallback: "raw" }, (request) =>
    request.type === "history/history_during_period" ? {
      "sensor.power": [
        { lu: (start - HOUR) / 1000 + 17, s: "23" },
        { lu: (start - HOUR) / 1000 + 73, s: "unavailable" },
        { lu: (start - HOUR) / 1000 + 120, s: "0" },
      ],
    } : {}
  );
  assert.deepEqual(calls.map((request) => request.type), [
    "recorder/get_statistics_metadata", "recorder/statistics_during_period", "history/history_during_period",
  ]);
  const history = calls[2];
  // RAW queries include a 10% buffer on either side of the source timespan.
  const buffer = (end - start) / 10;
  assert.equal(Date.parse(history.start_time), start - HOUR - buffer);
  assert.equal(Date.parse(history.end_time), end - HOUR + buffer);
  assert.deepEqual(points("past"), [[start + 17000, 23], [start + 73000, null], [start + 120000, 0]]);
});

test("aggregated and RAW lines can share one offset while the main chart stays hourly", async () => {
  const { calls, points } = await load([
    { id: "current", statistic_id: "sensor.hourly", chart_type: "line" },
    { ...shifted, id: "hourly", name: "Previous", statistic_id: "sensor.hourly" },
    shifted,
  ], { fallback: "raw" }, (request) => {
    const source = Date.parse(request.start_time);
    return request.type === "history/history_during_period"
      ? { "sensor.power": [{ lu: (start - HOUR) / 1000 + 30, s: "5" }] }
      : { "sensor.hourly": [{ start: source, end: source + HOUR, change: source === start ? 7 : 4 }] };
  });
  assert.deepEqual(points("current")?.slice(0, 2), [[start, 7], [start + HOUR, null]]);
  assert.deepEqual(points("hourly")?.slice(0, 2), [[start, 4], [start + HOUR, null]]);
  assert.deepEqual(points("past"), [[start + 30000, 5]]);
  const history = calls.filter((request) => request.type === "history/history_during_period");
  assert.deepEqual(history.map((request) => request.entity_ids), [["sensor.power"]]);
});

test("explicit RAW shares history across offset attributes and calculations at each change", async () => {
  const temperature = { statistic_id: "climate.room", attribute: "current_temperature" };
  const time = (start - HOUR) / 1000;
  const { calls, points } = await load([
    { ...shifted, ...temperature, id: "room" },
    {
      id: "sum", source: "calculation", chart_type: "line", time_offset: offset,
      calculation: { terms: [{ statistic_id: "sensor.power" }, temperature] },
    },
  ], { manual: "raw", raw_options: { significant_changes_only: true } }, (request) =>
    request.no_attributes
      ? { "sensor.power": [{ lu: time, s: "4" }, { lu: time + 60, s: "7" }] }
      : { "climate.room": [
          { lu: time, s: "heat", a: { current_temperature: 19 } },
          { lu: time + 41, s: "heat", a: { current_temperature: 20 } },
        ] }
  );
  const history = calls.filter((request) => request.type === "history/history_during_period");
  assert.deepEqual(history.map((request) => [request.entity_ids, request.significant_changes_only]), [
    [["sensor.power"], true], [["climate.room"], false],
  ]);
  assert.deepEqual(points("room"), [[start, 19], [start + 41000, 20]]);
  assert.deepEqual(points("sum"), [[start, 23], [start + 41000, 24], [start + 60000, 27]]);
});

const live: EnergyCustomGraphSeriesConfig = {
  id: "current", statistic_id: "sensor.live", chart_type: "line",
};

const disconnect = (card: TestCard) => {
  Object.defineProperty(card, "isConnected", { value: false });
  card.disconnectedCallback();
};

test("a raw history response after disconnect cannot reopen the stream", async () => {
  const { card, calls } = await load([live], { manual: "raw" }, (_request, pending) => {
    disconnect(pending);
    return { "sensor.live": [{ lu: start / 1000, s: "1" }] };
  });

  assert.ok(calls.some((request) => request.type === "history/history_during_period"));
  assert.ok(!calls.some((request) => request.type === "history/stream"));
  assert.equal(card._statistics, undefined);
  assert.equal(card._isLoading, false);
});

test("disconnect during a raw stream restart prevents a second subscription", async () => {
  const { card, calls } = await load([live], { manual: "raw" }, () => ({
    "sensor.live": [{ lu: start / 1000, s: "1" }],
  }));
  const subscriptions = () => calls.filter((request) => request.type === "history/stream").length;
  assert.equal(subscriptions(), 1);
  const restarting = card._restartRawStream("main");
  disconnect(card);
  await restarting;
  assert.equal(subscriptions(), 1);
});

test("rolling RAW offsets refresh every minute even with an active unshifted stream", async () => {
  const { card, calls, points } = await load([
    live,
    shifted,
  ], { manual: "raw" }, (request) => ({
    [request.entity_ids[0]]: [{ lu: (Date.parse(request.start_time) + (end - start) / 10) / 1000, s: "1" }],
  }));
  assert.deepEqual(calls.filter((r) => r.type === "history/stream").map((r) => r.entity_ids), [
    ["sensor.live"],
  ]);
  const timers = new Map<number, () => void>();
  Object.assign(window, {
    setTimeout: (callback: () => void, delay: number) => timers.set(delay, callback),
  });
  card._config.timespan = { mode: "relative", period: "last_24_hours" };
  card._getRoundedNow = () => new Date(end + 60000);
  card._scheduleAutoRefresh();
  const [delay, tick] = [...timers][0];
  assert.ok(delay > 59000 && delay <= 60000);
  tick();
  await new Promise((resolve) => setImmediate(resolve));
  const history = calls.filter((r) => r.type === "history/history_during_period" && r.entity_ids[0] === "sensor.power");
  assert.equal(history.length, 2);
  assert.deepEqual(points("past"), [[start + 60000, 1]]);
  assert.equal(Date.parse(history[1].start_time) - Date.parse(history[0].start_time), 60000);
  assert.equal(calls.filter((r) => r.type === "history/stream").length, 1);
});

test("a RAW step ends at now projected from its source timespan", async (t) => {
  t.mock.method(Date, "now", () => start + 2 * HOUR);
  const { points } = await load([{ ...shifted, chart_type: "step" }], { manual: "raw" }, () => ({
    "sensor.power": [{ lu: start / 1000, s: "on" }],
  }));
  assert.deepEqual(points("past"), [[start + HOUR, 1], [start + 3 * HOUR, 1]]);
});

test("right alignment moves hourly bars but keeps shifted RAW bars at their event time", async () => {
  const { card, points } = await load([
    { id: "current", statistic_id: "sensor.hourly", chart_type: "bar" },
    { ...shifted, chart_type: "bar" },
  ], { fallback: "raw" }, (request) => request.type === "history/history_during_period"
    ? { "sensor.power": [{ lu: (start - HOUR) / 1000 + 30, s: "5" }] }
    : { "sensor.hourly": [{ start, end: start + HOUR, change: 8 }] }
  );
  card._config.bar_alignment = "right";
  card._generateChart();
  const bar = (id: string) => points(id)?.find((item) => item.value[1] !== null)?.value;
  assert.deepEqual(bar("current"), [start + HOUR / 2, 8]);
  assert.deepEqual(bar("past"), [start + 30000, 5]);
});

test("a shifted RAW fallback keeps the end of a chart with monthly statistics visible", async () => {
  const end = Date.UTC(2026, 2, 15, 12);
  const { card, points } = await load([
    { id: "monthly", statistic_id: "sensor.monthly", chart_type: "line" },
    { ...shifted, time_offset: { value: 1, unit: "day" } },
  ], { manual: "month", fallback: "raw" }, (request) => {
    if (request.type === "history/history_during_period") {
      return { "sensor.power": [{ lu: (end + 24 * HOUR) / 1000 - 20, s: "55" }] };
    }
    return request.statistic_ids.includes("sensor.monthly")
      ? { "sensor.monthly": [{ start, end, change: 2 }] }
      : {};
  }, end);
  assert.deepEqual(points("past"), [[end - 20000, 55]]);
  const axes = card._chartOptions?.xAxis;
  assert.ok(Array.isArray(axes));
  assert.equal(axes[0].max, end);
});
