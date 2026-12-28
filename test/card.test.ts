import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  EnergyCustomGraphCardConfig,
  EnergyCustomGraphChartType,
  EnergyCustomGraphSeriesConfig,
  EnergyCustomGraphTimespanConfig,
} from "../src/types";
import type { Statistics, StatisticsPeriod } from "../src/data/statistics";
import type { ECOption, SeriesOption, XAxisOption } from "../src/types/echarts";

// Import the actual card without mounting it or starting Home Assistant requests.
if (typeof customElements === "undefined") {
  Object.defineProperty(globalThis, "customElements", {
    value: { define() {}, get() {} },
    configurable: true,
  });
}

interface CardState {
  _activeFetchCounters: { main: number };
  _scheduleLoad(key?: "main" | "compare"): void;
  _loadStatistics(key: "main" | "compare"): void;
  _config: EnergyCustomGraphCardConfig;
  _statistics: Statistics;
  _metadata: Record<string, never>;
  _periodStart: Date;
  _periodEnd: Date;
  _statisticsRange: { start: number; end: number };
  _statisticsPeriod: string;
  _lastRenderedRange: { start: number; end: number };
  _comparePeriodStart?: Date;
  _comparePeriodEnd?: Date;
  _statisticsCompare?: Statistics;
  _metadataCompare?: Record<string, never>;
  _statisticsRangeCompare?: { start: number; end: number };
  _statisticsPeriodCompare?: string;
  _energyStart?: Date;
  _energyEnd?: Date;
  _chartData: SeriesOption[];
  _chartOptions?: ECOption;
  _getRoundedNow(period: string): Date;
  _resolvePeriod(): { start: Date; end?: Date } | undefined;
  _generateChart(): void;
  _handleChartZoom(event: CustomEvent<{ start: number; end: number }>): void;
  _formatDateTime(date: Date, period?: StatisticsPeriod | "raw" | "disabled"): string;
}

const HOUR = 60 * 60 * 1000;
const START = Date.UTC(2026, 0, 1);
const END = START + 3 * HOUR - 1;

const statistics = (values: Array<number | undefined>, start = START): Statistics => ({
  "sensor.test": values.flatMap((value, index) =>
    value === undefined
      ? []
      : [{ start: start + index * HOUR, end: start + (index + 1) * HOUR, change: value }]
  ),
});

const generate = async (
  values: Array<number | undefined>,
  options: {
    compare?: number[];
    compareData?: Statistics;
    compareRange?: { start: Date; end: Date };
    serverTimeZone?: string;
    series?: EnergyCustomGraphSeriesConfig[];
    axis?: Record<string, unknown>;
    chartType?: EnergyCustomGraphChartType;
    period?: StatisticsPeriod | "raw";
    range?: { start: Date; end: Date };
    data?: Statistics;
    dateNameFormat?: "long" | "short";
    locale?: Record<string, string>;
  } = {}
): Promise<CardState> => {
  const { EnergyCustomGraphCard } = await import("../src/energy-custom-graph-card");
  Object.defineProperty(globalThis, "document", {
    value: { documentElement: {}, body: {}, visibilityState: "visible" },
    configurable: true,
  });
  Object.defineProperty(globalThis, "getComputedStyle", {
    value: () => ({ getPropertyValue: () => "#555555" }),
    configurable: true,
  });

  const card = new EnergyCustomGraphCard();
  card.hass = {
    states: {},
    locale: { language: "en", number_format: "language", ...options.locale },
    config: { time_zone: options.serverTimeZone ?? "UTC" },
  } as never;
  const state = card as unknown as CardState;
  const start = options.range?.start.getTime() ?? START;
  const end = options.range?.end.getTime() ?? END;
  Object.assign(state, {
    _config: {
      type: "custom:energy-custom-graph-card",
      series: options.series ?? [{ id: "main", statistic_id: "sensor.test", chart_type: options.chartType ?? "bar" }],
      y_axes: [{ id: "left", fit_y_data: true, ...options.axis }],
      show_tooltip: false,
      show_x_axis_pointer: false,
      date_name_format: options.dateNameFormat,
    },
    _statistics: options.data ?? statistics(values, start),
    _metadata: {},
    _periodStart: new Date(start),
    _periodEnd: new Date(end),
    _statisticsRange: { start, end },
    _statisticsPeriod: options.period ?? "hour",
    // Skip the initial animation, which temporarily replaces real values with zero.
    _lastRenderedRange: { start, end },
    _chartData: [{ type: "line", data: [] }],
  });
  if (options.compare || options.compareData) {
    const compareStart = options.compareRange?.start.getTime() ?? START - 24 * HOUR;
    const compareEnd = options.compareRange?.end.getTime() ?? END - 24 * HOUR;
    Object.assign(state, {
      _comparePeriodStart: new Date(compareStart),
      _comparePeriodEnd: new Date(compareEnd),
      _statisticsCompare: options.compareData ?? statistics(options.compare!, compareStart),
      _metadataCompare: {},
      _statisticsRangeCompare: { start: compareStart, end: compareEnd },
      _statisticsPeriodCompare: options.period ?? "hour",
    });
  }
  state._generateChart();
  return state;
};

const numericValues = (series: SeriesOption[]): number[] =>
  series.flatMap((item) =>
    (item.data ?? []).flatMap((point) => {
      const value = Array.isArray(point) ? point[1] : point.value[1];
      return typeof value === "number" ? [value] : [];
    })
  );

test("bar layout placeholders do not force a fitted Y axis to zero", async () => {
  const card = await generate([101, 105, 109]);
  assert.deepEqual(numericValues(card._chartData), [101, 105, 109]);
});

test("missing bar buckets do not introduce zero into positive or negative series", async () => {
  for (const sign of [1, -1]) {
    const card = await generate([101 * sign, undefined, 109 * sign]);
    assert.deepEqual(numericValues(card._chartData), [101 * sign, 109 * sign]);
  }
});

test("real zero values remain in fitted bar series", async () => {
  const card = await generate([101, 0, 109]);
  assert.deepEqual(numericValues(card._chartData), [101, 0, 109]);
});

test("compare timespan bars keep their values and separate stack", async () => {
  const card = await generate([101, 105, 109], { compare: [201, 205, 209] });
  assert.deepEqual(numericValues(card._chartData), [201, 205, 209, 101, 105, 109]);
  const main = card._chartData.find((series) => series.id === "main")!;
  const compare = card._chartData.find((series) => series.id === "main--compare")!;
  assert.notEqual(main.stack, compare.stack);
});

test("daily compare lines keep all values across server DST in a different browser zone", async (t) => {
  const previous = process.env.TZ;
  t.after(() => {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  });
  process.env.TZ = "Europe/London";
  // March 24 to April 1 at Vienna midnight. March 29 lasts only 23 hours.
  const times = [23, 24, 25, 26, 27, 28, 29, 30, 31].map((day) =>
    Date.UTC(2026, 2, day, day < 29 ? 23 : 22)
  );
  const range = (i: number) => ({ start: new Date(times[i]), end: new Date(times[i + 4] - 1) });
  const data = (i: number) => ({
    "sensor.test": times.slice(i, i + 4).map((start, j) => ({
      start, end: times[i + j + 1], change: i + j + 1,
    })),
  });
  const card = await generate([], {
    serverTimeZone: "Europe/Vienna",
    chartType: "line",
    period: "day",
    range: range(4),
    data: data(4),
    compareRange: range(0),
    compareData: data(0),
  });
  assert.deepEqual(numericValues(card._chartData), [1, 2, 3, 4, 5, 6, 7, 8]);
});

const assertDrawOrder = (card: CardState, ids: string[]) => {
  let previousZ = 0;
  for (const id of ids) {
    const series = card._chartData.find((item) => item.id === id);
    assert.ok(series, `missing series ${id}`);
    assert.ok(
      typeof series.z === "number" && series.z > previousZ,
      `${id} must be in front of the preceding series (z=${series.z}, previous=${previousZ})`
    );
    previousZ = series.z;
  }
};

const withCompare = (ids: string[]) => ids.flatMap((id) => [`${id}--compare`, id]);

const chartSeries = (
  id: string,
  chart_type: EnergyCustomGraphChartType,
  options: Partial<EnergyCustomGraphSeriesConfig> = {}
): EnergyCustomGraphSeriesConfig => ({ id, name: id, statistic_id: "sensor.test", chart_type, ...options });

// Exercise the actual axis formatter with the data passed to ECharts.
const tooltipText = (card: CardState, index = 0): string => {
  Object.assign(document, {
    createElement: () => ({
      style: {},
      textContent: "",
      appendChild(child: { textContent: string }) {
        this.textContent += child.textContent;
      },
    }),
    createTextNode: (textContent: string) => ({ textContent }),
  });
  const params = card._chartData.filter((series) => !series.silent).map((series) => {
    const data = series.data![index];
    return {
      seriesId: series.id,
      seriesName: series.name,
      data,
      value: Array.isArray(data) ? data : data.value,
    };
  });
  const result = card._chartOptions!.tooltip!.formatter!(params);
  return typeof result === "string" ? result : result?.textContent ?? "";
};

test("tooltip-only values use their own unit without affecting chart, legend or scale", async () => {
  const card = await generate([], {
    axis: { center_zero: true, unit: "°C" },
    series: [
      chartSeries("Temperature", "line"),
      chartSeries("Cost", "line", {
        statistic_id: "sensor.cost", multiply: 2, show_in_chart: false, show_in_tooltip: true,
      }),
      chartSeries("Header", "line", { show_in_chart: false }),
    ],
    data: { ...statistics([20, 22, 21]), "sensor.cost": statistics([60, 0, undefined])["sensor.test"] },
  });
  card._config.show_tooltip = true;
  Object.assign(card._metadata, { "sensor.cost": { statistics_unit_of_measurement: "EUR" } });
  card._generateChart();

  assert.deepEqual(card._chartData.map((item) => item.id), ["Temperature"]);
  assert.deepEqual(card._chartOptions!.legend!.data!.map((item) => item.id), ["Temperature"]);
  const axes = card._chartOptions!.yAxis;
  assert.ok(Array.isArray(axes));
  assert.equal(axes[0].max, 25);
  assert.match(tooltipText(card), /Temperature: 20 °C.*Cost: 120 EUR/);
  assert.doesNotMatch(tooltipText(card), /Header/);
  assert.match(tooltipText(card, 1), /Cost: 0 EUR/);
  assert.doesNotMatch(tooltipText(card, 2), /Cost/);
});

test("tooltip-only series use original timestamps for aligned bars and compare values", async () => {
  const card = await generate([10, 11, 12], {
    compare: [20, 21, 22],
    series: [
      chartSeries("Charge", "bar", { stack: "Battery" }),
      chartSeries("Stored", "bar", {
        show_in_chart: false, show_in_tooltip: true, stack: "Battery", multiply: 0.5,
      }),
    ],
  });
  Object.assign(card._config, { show_tooltip: true, bar_alignment: "right", show_stack_sums: true });
  card._generateChart();

  const text = tooltipText(card, 2);
  assert.match(text, /Charge: 12.*Stored: 6.*Charge \(Compare\): 22.*Stored \(Compare\): 11/);
  assert.doesNotMatch(text, /Total Battery/);
});

test("a plotted series can trigger tooltip-only rows without showing its own value", async () => {
  const card = await generate([3, 5, 6], {
    series: [
      chartSeries("Chart", "line", { show_in_tooltip: false }),
      chartSeries("Extra", "line", { show_in_chart: false, show_in_tooltip: true, y_axis: "right" }),
      chartSeries("Hidden", "line", { show_in_chart: false, show_in_tooltip: false }),
    ],
  });
  card._config.show_tooltip = true;
  card._generateChart();
  const axes = card._chartOptions!.yAxis;
  assert.ok(Array.isArray(axes) && axes.length === 1);
  assert.notEqual((card._chartData[0].tooltip as { show?: boolean })?.show, false);
  assert.match(tooltipText(card), /Extra: 3/);
  assert.doesNotMatch(tooltipText(card), /Chart|Hidden/);
});

test("mixed bars, lines, and steps follow editor draw order on both Y axes", async () => {
  const series = [
    ...["solar", "grid", "battery"].map((id) => chartSeries(id, "bar", { stack: "energy" })),
    chartSeries("load", "line", { y_axis: "right" }),
    chartSeries("reference", "step"),
    ...Array.from({ length: 8 }, (_, index) => chartSeries(`extra-${index}`, index % 2 ? "line" : "bar")),
  ];
  for (const ordered of [series, [...series].reverse()]) {
    const card = await generate([3, 4, 5], { series: ordered });
    assertDrawOrder(card, ordered.map((item) => item.id!));
  }
});

test("compare stays behind its own series and ahead of earlier editor positions", async () => {
  const series = [
    chartSeries("bar", "bar"),
    chartSeries("line", "line", { y_axis: "right" }),
    chartSeries("step", "step"),
    chartSeries("last-bar", "bar"),
  ];
  const card = await generate([3, 4, 5], { series, compare: [6, 7, 8] });
  assertDrawOrder(card, withCompare(series.map((item) => item.id!)));
});

test("line stacks reverse only their own draw positions without changing stack input order", async () => {
  const series = [
    chartSeries("before", "bar"),
    chartSeries("a1", "line", { stack: "a" }),
    chartSeries("between", "line"),
    chartSeries("a2", "step", { stack: "a" }),
    chartSeries("b1", "line", { stack: "b" }),
    chartSeries("b2", "line", { stack: "b" }),
    chartSeries("right", "line", { stack: "a", y_axis: "right" }),
    chartSeries("after", "bar"),
  ];
  const card = await generate([3, 0, 5], { series, compare: [6, 0, 8] });
  assertDrawOrder(card, withCompare(["before", "a2", "between", "a1", "b2", "b1", "right", "after"]));
  assert.deepEqual(
    card._chartData.filter((item) => series.some((config) => config.id === item.id)).map((item) => item.id),
    series.map((item) => item.id)
  );
});

test("interleaved bar stack members keep individual draw positions including compare", async () => {
  const series = [
    chartSeries("a1", "bar", { stack: "a" }),
    chartSeries("between", "line"),
    chartSeries("a2", "bar", { stack: "a" }),
    chartSeries("after", "step"),
  ];
  const card = await generate([3, 4, 5], { series, compare: [6, 7, 8] });
  assertDrawOrder(card, withCompare(series.map((item) => item.id!)));
});

test("fill bands and their compare variants stay within the source draw position", async () => {
  const source = chartSeries("source", "line", { fill_to_series: "target", statistic_id: "sensor.upper" });
  const target = chartSeries("target", "line");
  const between = chartSeries("between", "bar");
  const data = { ...statistics([2, 3, 4]), "sensor.upper": statistics([5, 6, 7])["sensor.test"] };
  const compareStart = START - 24 * HOUR;
  const compareData = {
    ...statistics([2, 3, 4], compareStart),
    "sensor.upper": statistics([5, 6, 7], compareStart)["sensor.test"],
  };
  for (const series of [[source, between, target], [target, between, source]]) {
    const card = await generate([], { series, data, compareData });
    assertDrawOrder(card, series.flatMap(({ id }) => id === "source"
      ? ["source__fill_base--compare", "source__fill_area--compare", "source--compare", "source__fill_base", "source__fill_area", "source"]
      : [`${id}--compare`, id!]
    ));
  }
});

test("compare-only bars retain their configured position when main data is missing", async () => {
  const missing = chartSeries("missing", "bar", { statistic_id: "sensor.missing" });
  const line = chartSeries("line", "line");
  const compareStart = START - 24 * HOUR;
  const compareData = {
    ...statistics([6, 7, 8], compareStart),
    "sensor.missing": statistics([2, 3, 4], compareStart)["sensor.test"],
  };
  for (const series of [[missing, line], [line, missing]]) {
    const card = await generate([3, 4, 5], { series, compareData });
    assertDrawOrder(card, series.flatMap(({ id }) => id === "missing"
      ? ["missing--compare"]
      : ["line--compare", "line"]
    ));
    assert.ok(!card._chartData.some((item) => item.id === "missing"));
  }
});

const axisLabel = (card: CardState, date: Date): string => {
  const axis = (card._chartOptions!.xAxis as XAxisOption[])[0];
  const formatter = (axis.axisLabel as { formatter?: (value: number) => string } | undefined)?.formatter;
  assert.equal(typeof formatter, "function");
  return (formatter as (value: number) => string)(date.getTime());
};

test("date name format localizes monthly labels while keeping tooltip dates complete", async () => {
  const month = new Date("2026-11-01T12:00:00Z");
  const january = new Date("2027-01-01T12:00:00Z");
  for (const language of ["en", "de", "fr"]) {
    for (const dateNameFormat of [undefined, "long", "short"] as const) {
      const card = await generate([3], {
        period: "month", dateNameFormat,
        locale: { language, time_zone: "server" },
      });
      const format = (date: Date, options: Intl.DateTimeFormatOptions) =>
        new Intl.DateTimeFormat(language, { ...options, timeZone: "UTC" }).format(date);
      assert.equal(axisLabel(card, month), format(month, { month: dateNameFormat ?? "long" }));
      assert.equal(axisLabel(card, january), `{bold|${format(january, { month: dateNameFormat ?? "long", year: "numeric" })}}`);
      assert.equal(card._formatDateTime(month, "month"), format(month, { month: "long", year: "numeric" }));
    }
  }
});

test("date name format covers automatic month, weekday, and day/month labels", async () => {
  const start = new Date("2026-01-01T00:00:00Z");
  const date = new Date("2026-02-02T12:00:00Z");
  for (const language of ["en", "de"]) {
    for (const dateNameFormat of ["long", "short"] as const) {
      for (const [days, options] of [
        [100, { month: dateNameFormat }],
        [30, { month: dateNameFormat, day: "numeric" }],
        [7, { weekday: dateNameFormat }],
      ] as const) {
        const card = await generate([3], {
          dateNameFormat, locale: { language, time_zone: "server" },
          range: { start, end: new Date(start.getTime() + days * 24 * HOUR) },
        });
        assert.equal(axisLabel(card, date), new Intl.DateTimeFormat(language, { ...options, timeZone: "UTC" }).format(date));
      }
    }
  }
});

test("date labels respect the selected HA time zone at month and year boundaries", async () => {
  const date = new Date("2026-01-01T00:00:00Z");
  const timeZone = "America/Los_Angeles";
  const card = await generate([3], {
    period: "month", dateNameFormat: "short", locale: { language: "en", time_zone: timeZone },
  });
  assert.equal(axisLabel(card, date), new Intl.DateTimeFormat("en", { month: "short", timeZone }).format(date));
});

test("date labels keep adapting to zoom and reset when the timespan changes", async () => {
  const start = new Date("2026-01-01T00:00:00Z");
  const end = new Date(start.getTime() + 100 * 24 * HOUR);
  const date = new Date("2026-02-02T12:00:00Z");
  const card = await generate([3], { range: { start, end }, dateNameFormat: "short", locale: { time_zone: "server" } });
  const options = card._chartOptions;
  card._handleChartZoom({ detail: { start: 0, end: 6 } } as CustomEvent<{ start: number; end: number }>);
  assert.notEqual(card._chartOptions, options, "zoom must refresh the formatter passed to HA");
  assert.equal(axisLabel(card, date), new Intl.DateTimeFormat("en", { weekday: "short", timeZone: "UTC" }).format(date));
  card._handleChartZoom({ detail: { start: 0, end: 100 } } as CustomEvent<{ start: number; end: number }>);
  assert.equal(axisLabel(card, date), new Intl.DateTimeFormat("en", { month: "short", timeZone: "UTC" }).format(date));
  card._handleChartZoom({ detail: { start: 0, end: 6 } } as CustomEvent<{ start: number; end: number }>);
  card._periodStart = new Date(start.getTime() + 24 * HOUR);
  card._periodEnd = new Date(end.getTime() + 24 * HOUR);
  card._lastRenderedRange = { start: card._periodStart.getTime(), end: card._periodEnd.getTime() };
  card._statisticsRange = { ...card._lastRenderedRange };
  card._statistics = statistics([3], card._periodStart.getTime());
  card._generateChart();
  assert.equal(axisLabel(card, date), new Intl.DateTimeFormat("en", { month: "short", timeZone: "UTC" }).format(date));
});

test("date name format preserves clock preferences, seconds, and yearly labels", async () => {
  const start = new Date("2026-01-01T12:00:00Z");
  for (const [minutes, time_format, options] of [
    [120, "24", { hour: "numeric", minute: "2-digit", hourCycle: "h23" }],
    [120, "12", { hour: "numeric", minute: "2-digit", hourCycle: "h12" }],
    [4, "24", { hour: "numeric", minute: "2-digit", second: "2-digit", hourCycle: "h23" }],
  ] as const) {
    const card = await generate([3], {
      dateNameFormat: "short", period: "raw", locale: { time_format, time_zone: "server" },
      range: { start, end: new Date(start.getTime() + minutes * 60000) },
    });
    assert.equal(axisLabel(card, start), new Intl.DateTimeFormat("en", { ...options, timeZone: "UTC" }).format(start));
  }
  const card = await generate([3], { period: "year", dateNameFormat: "short", locale: { time_zone: "server" } });
  assert.equal(axisLabel(card, start), "2026");
});

test("fit to data preserves explicit Y axis bounds", async () => {
  const card = await generate([0, 0.21, 12.57], { axis: { min: 0, max: 10 } });
  const [axis] = card._chartOptions!.yAxis as Array<Record<string, unknown>>;
  assert.equal(axis.min, 0);
  assert.equal(axis.max, 10);
  assert.equal(axis.scale, true);
});

test("only the initial main load skips the debounce for fixed and relative timespans", async (t) => {
  const { EnergyCustomGraphCard } = await import("../src/energy-custom-graph-card");
  t.mock.timers.enable({ apis: ["setTimeout"] });
  Object.assign(globalThis, { window: { setTimeout } });
  t.after(() => { Reflect.deleteProperty(globalThis, "window"); });

  for (const timespan of [
    { mode: "fixed" },
    { mode: "relative", period: "last_24_hours" },
    { mode: "energy" },
  ] as const) {
    const card = new EnergyCustomGraphCard() as unknown as CardState;
    Object.defineProperty(card, "isConnected", { value: true });
    card._config = { type: "custom:energy-custom-graph-card", series: [], timespan };
    const loads: string[] = [];
    card._loadStatistics = (key) => { loads.push(key); };

    card._scheduleLoad();
    card._scheduleLoad();
    card._scheduleLoad("compare");
    assert.deepEqual(loads, []);
    t.mock.timers.tick(1);
    assert.deepEqual(loads, timespan.mode === "energy" ? [] : ["main"]);
    t.mock.timers.tick(499);
    assert.deepEqual(loads, ["main", "compare"]);

    // Simulate the first request having started before changing the timespan.
    card._activeFetchCounters.main = 1;
    card._scheduleLoad();
    t.mock.timers.tick(100);
    card._scheduleLoad();
    t.mock.timers.tick(499);
    assert.equal(loads.length, 2);
    t.mock.timers.tick(1);
    assert.deepEqual(loads, ["main", "compare", "main"]);
  }
});

const resolveTimespan = async (
  timespan: EnergyCustomGraphTimespanConfig,
  now: Date,
  energyRange?: { start: Date; end: Date }
) => {
  const { EnergyCustomGraphCard } = await import("../src/energy-custom-graph-card");
  const card = new EnergyCustomGraphCard() as unknown as CardState;
  card._config = { type: "custom:energy-custom-graph-card", series: [], timespan };
  card._getRoundedNow = () => new Date(now);
  card._energyStart = energyRange?.start;
  card._energyEnd = energyRange?.end;
  const range = card._resolvePeriod();
  assert.ok(range?.end);
  return { start: range.start, end: range.end };
};

const renderTimespan = async (
  range: { start: Date; end: Date },
  period: StatisticsPeriod | "raw",
  chartType: EnergyCustomGraphChartType,
  lastPoint: Date
) => {
  const card = await generate([], {
    range,
    period,
    chartType,
    // These fixtures use browser-local calendar boundaries for recorder rows.
    serverTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    data: {
      "sensor.test": [range.start.getTime(), lastPoint.getTime()].map((start) => ({
        start,
        end: start + HOUR,
        change: 3.14,
      })),
    },
  });
  const axis = (card._chartOptions!.xAxis as XAxisOption[])[0];
  const max = Number(axis.max);
  const series = card._chartData.find((item) => item.id === "main")!;
  const points = series.data!.map((point) => Array.isArray(point) ? point : point.value);
  assert.ok(points.some(([timestamp, value]) => timestamp === lastPoint.getTime() && value === 3.14));
  assert.ok(max >= lastPoint.getTime(), "the last loaded value must be inside the X axis");
  return max;
};

test("rolling last 12 months with daily aggregation includes the final days", async () => {
  for (const day of [1, 2, 3]) {
    const now = new Date(2026, 10, day);
    const range = await resolveTimespan({ mode: "relative", period: "last_12_months" }, now);
    assert.equal(range.start.getTime(), new Date(2025, 10, day).getTime());
    assert.equal(range.end.getTime(), now.getTime());
    const lastPoint = new Date(2026, 10, day - 1);
    const max = await renderTimespan(range, "day", "line", lastPoint);
    assert.equal(max, range.end.getTime());
  }
});

test("energy date picker includes the final hours of a multi-day timespan", async () => {
  const selected = { start: new Date(2026, 9, 10), end: new Date(2026, 9, 13, 23, 59, 59, 999) };
  const range = await resolveTimespan({ mode: "energy" }, selected.end, selected);
  // Hourly recorder rows start on the UTC hour even in half-hour zones.
  const lastHour = new Date(Math.floor(range.end.getTime() / HOUR) * HOUR);
  for (const chartType of ["line", "step", "bar"] as const) {
    const max = await renderTimespan(range, "hour", chartType, lastHour);
    assert.equal(max, selected.end.getTime());
  }
});

test("daily aggregation over multiple months includes the final selected day", async () => {
  const selected = { start: new Date(2026, 8, 1), end: new Date(2026, 9, 31, 23, 59, 59, 999) };
  const range = await resolveTimespan({ mode: "energy" }, selected.end, selected);
  for (const chartType of ["line", "step", "bar"] as const) {
    const max = await renderTimespan(range, "day", chartType, new Date(2026, 9, 31));
    assert.equal(max, selected.end.getTime());
  }
});

test("fixed timespans preserve the exact end for raw history and 5-minute statistics", async () => {
  const start = new Date(2026, 9, 10);
  const end = new Date(2026, 9, 13, 23, 58, 37);
  const range = await resolveTimespan({ mode: "fixed", start: start.toISOString(), end: end.toISOString() }, end);
  for (const period of ["raw", "5minute"] as const) {
    const lastPoint = period === "raw" ? new Date(2026, 9, 13, 23, 58) : new Date(2026, 9, 13, 23, 55);
    const max = await renderTimespan(range, period, "line", lastPoint);
    assert.equal(max, end.getTime());
  }
});

test("monthly and yearly aggregation keep the final calendar bucket visible", async () => {
  for (const period of ["month", "year"] as const) {
    const range = { start: new Date(2023, 0, 1), end: new Date(2026, 9, 31, 23, 59, 59, 999) };
    const lastPoint = period === "month" ? new Date(2026, 9, 1) : new Date(2026, 0, 1);
    const max = await renderTimespan(range, period, "bar", lastPoint);
    assert.equal(max, lastPoint.getTime());
  }
});


test("tooltip headers use the bucket precision in the configured time zone", async () => {
  const card = await generate([1]);
  Object.assign(card, {
    hass: { locale: { language: "en-US", time_zone: "server" }, config: { time_zone: "America/New_York" }, states: {} },
  });
  const at = new Date("2026-01-01T00:30:00Z");
  const format = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("en-US", { ...options, timeZone: "America/New_York" }).format(at);
  const date = { year: "numeric", month: "short", day: "numeric" } as const;
  for (const period of ["raw", "5minute", "hour"] as const) {
    assert.equal(card._formatDateTime(at, period), format({ ...date, hour: "numeric", minute: "2-digit" }));
  }
  for (const period of ["day", "week"] as const) {
    assert.equal(card._formatDateTime(at, period), format(date));
  }
  assert.equal(card._formatDateTime(at, "month"), format({ month: "long", year: "numeric" }));
  assert.equal(card._formatDateTime(at, "year"), format({ year: "numeric" }));
});
