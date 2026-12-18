import type {
  BarSeriesOption,
  LineSeriesOption,
} from "../types/echarts";
import type { HomeAssistant } from "custom-card-helpers";
import type {
  EnergyCustomGraphColorThreshold,
  EnergyCustomGraphSeriesConfig,
} from "../types";
import type {
  Statistics,
  StatisticsMetaData,
  StatisticValue,
} from "../data/statistics";
import { DEFAULT_ATTRIBUTE_STAT_TYPE, getDataKey } from "../data/attributes";

interface SeriesBuildParams {
  hass: HomeAssistant;
  statistics: Statistics | undefined;
  metadata: Record<string, StatisticsMetaData> | undefined;
  configSeries: EnergyCustomGraphSeriesConfig[];
  colorPalette: string[];
  computedStyle: CSSStyleDeclaration;
  calculatedData?: Map<string, StatisticValue[]>;
  calculatedUnits?: Map<string, string | null | undefined>;
  forecastData?: Map<string, StatisticValue[]>;
  forecastUnits?: Map<string, string | null | undefined>;
  skipForecastSeries?: boolean;
}

export interface BuiltSeriesResult {
  series: (LineSeriesOption | BarSeriesOption)[];
  legend: {
    id: string;
    name: string;
    color?: string;
    indicatorColor?: string;
    fillColor?: string;
    borderColor?: string;
    borderWidth?: number;
    hidden?: boolean;
    legendGroup?: string;
    showInLegend?: boolean;
  }[];
  legendSecondaryIds: Map<string, string[]>;
  unitBySeries: Map<string, string | null | undefined>;
  seriesById: Map<string, EnergyCustomGraphSeriesConfig>;
  indicatorColorBySeries: Map<string, string>;
  resolvedSeriesById: Map<string, ResolvedSeriesData>;
  tooltipOnly: TooltipOnlySeries[];
  colorThresholdsBySeries: Map<string, ResolvedColorThresholds>;
  visualMapPiecesBySeries: Map<string, ColorThresholdPiece[]>;
}

export interface TooltipOnlySeries {
  name: string;
  unit?: string | null;
  color: string;
  compareColor?: string;
  thresholds?: ResolvedColorThresholds;
  values: Map<number, number | null>;
}

export interface ResolvedColorThresholds {
  baseColor: string;
  thresholds: EnergyCustomGraphColorThreshold[];
}

export interface ColorThresholdPiece {
  gte?: number;
  lt?: number;
  color: string;
}

export interface ResolvedSeriesData {
  id: string;
  chartSeriesId: string;
  name: string;
  source: "statistic" | "calculation" | "forecast";
  config: EnergyCustomGraphSeriesConfig;
  data: [number, number | null][];
  unit?: string | null;
}

export const DEFAULT_COLORS = [
  "--energy-grid-consumption-color",
  "--energy-grid-return-color",
  "--energy-solar-color",
  "--energy-battery-in-color",
  "--energy-battery-out-color",
  "--energy-gas-color",
  "--energy-water-color",
  "--energy-non-fossil-color",
];

export const BAR_MAX_WIDTH = 50;
// Keep all series above the grid. Fractional offsets below each position
// leave room for its compare series, fill band, and layout placeholder.
export const SERIES_Z_BASE = 10;
const BAR_FILL_ALPHA = 0.5;
const LINE_AREA_ALPHA = 0.15;
const LINE_GRADIENT_STRONG_ALPHA = 0.75;
const DEFAULT_LINE_OPACITY = 0.85;
const DEFAULT_BAR_BORDER_OPACITY = 1.0;
// ECharts multiplies line areas by this opacity unless areaStyle sets one.
export const ECHARTS_DEFAULT_AREA_OPACITY = 0.7;

const getCalculationKey = (index: number) => `calculation_${index}`;
const getForecastKey = (index: number) => `forecast_${index}`;

const buildStackedLineZByIndex = (
  configSeries: EnergyCustomGraphSeriesConfig[]
): Map<number, number> => {
  const stackGroups = new Map<string, number[]>();

  configSeries.forEach((seriesConfig, index) => {
    const chartType = seriesConfig.chart_type ?? "bar";
    const stack = seriesConfig.stack?.trim();
    if (seriesConfig.show_in_chart === false || (chartType !== "line" && chartType !== "step") || !stack) {
      return;
    }

    const yAxis = seriesConfig.y_axis === "right" ? "right" : "left";
    const stackKey = `${yAxis}:${stack}`;
    const indexes = stackGroups.get(stackKey) ?? [];
    indexes.push(index);
    stackGroups.set(stackKey, indexes);
  });

  const zByIndex = new Map<number, number>();
  stackGroups.forEach((indexes) => {
    indexes.forEach((seriesIndex, position) => {
      zByIndex.set(seriesIndex, indexes[indexes.length - position - 1]);
    });
  });

  return zByIndex;
};

const clampAlpha = (value: number) =>
  Math.max(0, Math.min(1, Number.isFinite(value) ? value : 1));

const clampValue = (
  value: number,
  min?: number,
  max?: number
): number => {
  let result = value;
  if (min !== undefined) {
    result = Math.max(result, min);
  }
  if (max !== undefined) {
    result = Math.min(result, max);
  }
  return result;
};

const hexToRgb = (
  value: string
): { r: number; g: number; b: number } | null => {
  const hex = value.replace("#", "").trim();
  if (hex.length === 3) {
    const r = parseInt(hex[0] + hex[0], 16);
    const g = parseInt(hex[1] + hex[1], 16);
    const b = parseInt(hex[2] + hex[2], 16);
    return { r, g, b };
  }
  if (hex.length === 4) {
    const r = parseInt(hex[0] + hex[0], 16);
    const g = parseInt(hex[1] + hex[1], 16);
    const b = parseInt(hex[2] + hex[2], 16);
    return { r, g, b };
  }
  if (hex.length === 6) {
    const r = parseInt(hex.substring(0, 2), 16);
    const g = parseInt(hex.substring(2, 4), 16);
    const b = parseInt(hex.substring(4, 6), 16);
    return { r, g, b };
  }
  if (hex.length === 8) {
    const r = parseInt(hex.substring(0, 2), 16);
    const g = parseInt(hex.substring(2, 4), 16);
    const b = parseInt(hex.substring(4, 6), 16);
    return { r, g, b };
  }
  return null;
};

const rgbStringToRgb = (value: string): { r: number; g: number; b: number } | null => {
  const match = value
    .trim()
    .match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*[\d.]+\s*)?\)/i);
  if (!match) {
    return null;
  }
  return {
    r: Number(match[1]),
    g: Number(match[2]),
    b: Number(match[3]),
  };
};

const applyAlpha = (color: string, alpha: number): string => {
  const trimmed = color.trim();
  const normalizedAlpha = clampAlpha(alpha);
  if (trimmed.startsWith("#")) {
    const rgb = hexToRgb(trimmed);
    if (rgb) {
      return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${normalizedAlpha})`;
    }
  } else if (trimmed.startsWith("rgb")) {
    const rgb = rgbStringToRgb(trimmed);
    if (rgb) {
      return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${normalizedAlpha})`;
    }
  }
  return trimmed;
};

const stripAlpha = (color: string): string => {
  const trimmed = color.trim();
  if (trimmed.startsWith("#")) {
    const rgb = hexToRgb(trimmed);
    if (rgb) {
      return `rgb(${rgb.r}, ${rgb.g}, ${rgb.b})`;
    }
  } else if (trimmed.startsWith("rgb")) {
    const rgb = rgbStringToRgb(trimmed);
    if (rgb) {
      return `rgb(${rgb.r}, ${rgb.g}, ${rgb.b})`;
    }
  }
  return trimmed;
};

interface LinearGradientColor {
  type: "linear";
  x: number;
  y: number;
  x2: number;
  y2: number;
  colorStops: Array<{ offset: number; color: string }>;
  global: false;
}

const buildZeroAwareGradientFill = (
  color: string,
  strongAlpha: number,
  dataPoints: [number, number | null][]
): LinearGradientColor => {
  let min = 0;
  let max = 0;

  dataPoints.forEach(([, value]) => {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      return;
    }
    min = Math.min(min, value);
    max = Math.max(max, value);
  });

  const strongColor = applyAlpha(color, strongAlpha);
  const weakColor = applyAlpha(color, strongAlpha / 3);
  let colorStops: LinearGradientColor["colorStops"];

  if (max === 0 && min === 0) {
    colorStops = [
      { offset: 0, color: weakColor },
      { offset: 1, color: weakColor },
    ];
  } else if (min >= 0) {
    colorStops = [
      { offset: 0, color: strongColor },
      { offset: 1, color: weakColor },
    ];
  } else if (max <= 0) {
    colorStops = [
      { offset: 0, color: weakColor },
      { offset: 1, color: strongColor },
    ];
  } else {
    const zeroOffset = clampAlpha(max / (max - min));
    colorStops = [
      { offset: 0, color: strongColor },
      { offset: zeroOffset, color: weakColor },
      { offset: 1, color: strongColor },
    ];
  }

  return {
    type: "linear",
    x: 0,
    y: 0,
    x2: 0,
    y2: 1,
    colorStops,
    global: false,
  };
};

const resolveColorToken = (
  colorToken: string,
  computedStyle: CSSStyleDeclaration
): string => {
  let colorValue = colorToken;
  if (colorToken.startsWith("#") || colorToken.startsWith("rgb")) {
    colorValue = colorToken;
  } else if (colorToken.startsWith("var(")) {
    const extracted = colorToken.slice(4, -1).trim();
    const resolved = computedStyle.getPropertyValue(extracted)?.trim();
    if (resolved) {
      colorValue = resolved;
    }
  } else {
    const resolved = computedStyle.getPropertyValue(colorToken)?.trim();
    if (resolved) {
      colorValue = resolved;
    }
  }
  return colorValue.trim();
};

const resolveColorThresholds = (
  thresholds: EnergyCustomGraphSeriesConfig["color_thresholds"],
  baseColor: string,
  computedStyle: CSSStyleDeclaration
): ResolvedColorThresholds | undefined => {
  if (!Array.isArray(thresholds)) {
    return undefined;
  }
  const byValue = new Map<number, string>();
  thresholds.forEach((threshold) => {
    const value =
      typeof threshold?.value === "string"
        ? Number(threshold.value)
        : threshold?.value;
    const color =
      typeof threshold?.color === "string" ? threshold.color.trim() : "";
    if (typeof value !== "number" || !Number.isFinite(value) || !color) {
      return;
    }
    byValue.set(value, resolveColorToken(color, computedStyle));
  });
  if (!byValue.size) {
    return undefined;
  }
  return {
    baseColor,
    thresholds: Array.from(byValue.entries())
      .sort(([a], [b]) => a - b)
      .map(([value, color]) => ({ value, color })),
  };
};

/** Returns the color for a value: the last threshold at or below it, else the base color. */
export const resolveThresholdColor = (
  resolved: ResolvedColorThresholds,
  value: number
): string => {
  let color = resolved.baseColor;
  for (const threshold of resolved.thresholds) {
    if (value < threshold.value) {
      break;
    }
    color = threshold.color;
  }
  return color;
};

const buildThresholdPieces = (
  resolved: ResolvedColorThresholds
): ColorThresholdPiece[] => {
  const { thresholds } = resolved;
  const pieces: ColorThresholdPiece[] = [
    { lt: thresholds[0].value, color: stripAlpha(resolved.baseColor) },
  ];
  thresholds.forEach((threshold, index) => {
    const next = thresholds[index + 1];
    pieces.push(
      next
        ? { gte: threshold.value, lt: next.value, color: stripAlpha(threshold.color) }
        : { gte: threshold.value, color: stripAlpha(threshold.color) }
    );
  });
  // ECharts line gradients need at least one closed piece; with only
  // open-ended pieces the line renderer throws. Split the last piece.
  if (thresholds.length === 1) {
    const last = pieces.pop() as ColorThresholdPiece;
    const split = last.gte! + Math.max(Math.abs(last.gte!), 1);
    pieces.push(
      { gte: last.gte, lt: split, color: last.color },
      { gte: split, color: last.color }
    );
  }
  return pieces;
};

export const buildSeries = ({
  hass,
  statistics,
  metadata,
  configSeries,
  colorPalette,
  computedStyle,
  calculatedData,
  calculatedUnits,
  forecastData,
  forecastUnits,
  skipForecastSeries,
}: SeriesBuildParams): BuiltSeriesResult => {
  const palette = colorPalette.length ? colorPalette : DEFAULT_COLORS;

  const legend: BuiltSeriesResult["legend"] = [];
  const unitBySeries = new Map<string, string | null | undefined>();
  const seriesById = new Map<string, EnergyCustomGraphSeriesConfig>();
  const indicatorColorBySeries = new Map<string, string>();
  const resolvedSeriesById = new Map<string, ResolvedSeriesData>();
  const tooltipOnly: TooltipOnlySeries[] = [];
  // Keep the axis trigger on plotted series even if the formatter hides their rows.
  const hasTooltipOnly = configSeries.some(
    (series) => series.show_in_chart === false && series.show_in_tooltip === true
  );
  const legendSecondaryIds = new Map<string, string[]>();
  const colorThresholdsBySeries = new Map<string, ResolvedColorThresholds>();
  const visualMapPiecesBySeries = new Map<string, ColorThresholdPiece[]>();
  const output: (LineSeriesOption | BarSeriesOption)[] = [];

  type LineSeriesMeta = {
    id: string;
    name: string;
    config: EnergyCustomGraphSeriesConfig;
    dataPoints: [number, number | null][];
    lineColor: string;
    fillColor: string;
    fillOpacity: number;
    series: LineSeriesOption;
  };

  const lineSeriesByName = new Map<string, LineSeriesMeta>();
  const fillRequests: Array<{
    sourceName: string;
    targetName: string;
  }> = [];
  const stackedLineZByIndex = buildStackedLineZByIndex(configSeries);
  const warned = new Set<string>();
  const warnOnce = (key: string, message: string) => {
    if (warned.has(key)) {
      return;
    }
    warned.add(key);
    console.warn(`[energy-custom-graph] ${message}`);
  };

  configSeries.forEach((seriesConfig, index) => {
    const source: "statistic" | "calculation" | "forecast" =
      seriesConfig.source ?? (seriesConfig.calculation ? "calculation" : "statistic");
    if (source === "forecast" && skipForecastSeries) {
      return;
    }

    const statisticId =
      source === "statistic"
        ? getDataKey(seriesConfig.statistic_id, seriesConfig.attribute) || undefined
        : undefined;
    const calculationKey = source === "calculation" ? getCalculationKey(index) : undefined;
    const forecastKey = source === "forecast" ? getForecastKey(index) : undefined;
    const statType =
      seriesConfig.stat_type ??
      (statisticId && seriesConfig.attribute?.trim()
        ? DEFAULT_ATTRIBUTE_STAT_TYPE
        : "change");
    const chartType = seriesConfig.chart_type ?? "bar";
    const baseKey = statisticId ?? calculationKey ?? forecastKey ?? `series_${index}`;
    const configuredId =
      typeof seriesConfig.id === "string" && seriesConfig.id.trim().length
        ? seriesConfig.id.trim()
        : undefined;
    const id = configuredId ?? `${baseKey}:${statType}:${chartType}:${index}`;

    let raw: StatisticValue[] | undefined;
    let calcUnit: string | null | undefined;

    // Grouped series without data still register their ids, so they inherit
    // the group's hidden state once data (or compare data) shows up later.
    const registerEmptyGroupMember = () => {
      const groupName = seriesConfig.legend_group?.trim();
      if (!groupName || seriesConfig.show_in_chart === false) {
        return;
      }
      legend.push({
        id,
        name: id,
        hidden: seriesConfig.hidden_by_default === true,
        legendGroup: groupName,
        showInLegend: false,
      });
      if (seriesConfig.fill_to_series?.trim()) {
        legendSecondaryIds.set(id, [
          ...(legendSecondaryIds.get(id) ?? []),
          `${id}__fill_base`,
          `${id}__fill_area`,
        ]);
      }
    };

    if (source === "calculation" && calculationKey) {
      raw = calculatedData?.get(calculationKey);
      calcUnit = calculatedUnits?.get(calculationKey);
      if (!raw?.length) {
        warnOnce(
          `calculation-empty-${index}`,
          `Calculation for series "${seriesConfig.name ?? calculationKey}" produced no data.`
        );
        registerEmptyGroupMember();
        return;
      }
    } else if (source === "forecast" && forecastKey) {
      if (!forecastData?.has(forecastKey)) {
        warnOnce(
          `forecast-missing-${index}`,
          `No forecast data available for series "${seriesConfig.name ?? forecastKey}".`
        );
        registerEmptyGroupMember();
        return;
      }
      raw = forecastData.get(forecastKey);
      calcUnit = forecastUnits?.get(forecastKey);
      if (!raw?.length) {
        warnOnce(
          `forecast-empty-${index}`,
          `Forecast series "${seriesConfig.name ?? forecastKey}" produced no data for the selected range.`
        );
        registerEmptyGroupMember();
        return;
      }
    } else if (source === "statistic" && statisticId) {
      raw = statistics?.[statisticId];
      if (!raw?.length) {
        warnOnce(
          `statistics-empty-${statisticId}`,
          `No statistics available for "${statisticId}".`
        );
        registerEmptyGroupMember();
        return;
      }
    } else {
      warnOnce(
        `series-misconfigured-${index}`,
        `Series at index ${index} is missing a valid data source.`
      );
      return;
    }

    const meta = statisticId
      ? metadata?.[statisticId]
      : undefined;
    const isLine = chartType === "line";
    const isStep = chartType === "step";
    const isLineLike = isLine || isStep;
    const multiplier = seriesConfig.multiply ?? 1;
    const offset = seriesConfig.add ?? 0;
    const rawSmooth =
      typeof seriesConfig.smooth === "number"
        ? Math.max(0, Math.min(1, seriesConfig.smooth))
        : seriesConfig.smooth;
    const smoothValue = isLine ? rawSmooth : undefined;
    const shouldFill = seriesConfig.fill === true;
    const name =
      seriesConfig.name ??
      meta?.name ??
      (statisticId
        ? hass.states[statisticId]?.attributes.friendly_name ?? statisticId
        : seriesConfig.pv_production_entity ??
          (source === "forecast" ? `Forecast ${index + 1}` : `Series ${index + 1}`));

    const colorToken =
      seriesConfig.color ??
      palette[index % palette.length] ??
      DEFAULT_COLORS[index % DEFAULT_COLORS.length];

    const colorValue = resolveColorToken(colorToken, computedStyle);
    const tooltipIndicatorColor = stripAlpha(colorValue);

    const lineOpacityOverride =
      typeof seriesConfig.line_opacity === "number"
        ? clampAlpha(seriesConfig.line_opacity)
        : undefined;
    const resolvedLineOpacity =
      lineOpacityOverride !== undefined
        ? lineOpacityOverride
        : DEFAULT_LINE_OPACITY;
    const lineColor = applyAlpha(colorValue, resolvedLineOpacity);
    const lineHoverAlpha = Math.min(1, resolvedLineOpacity + 0.15);
    let lineHoverColor = applyAlpha(colorValue, lineHoverAlpha);
    if (lineHoverColor === colorValue) {
      lineHoverColor = lineColor;
    }
    const defaultBarFillOpacity = BAR_FILL_ALPHA;
    const defaultLineFillOpacity = LINE_AREA_ALPHA;

    const unit = calcUnit ?? meta?.statistics_unit_of_measurement;

    const dataPoints: [number, number | null][] = raw.map(
      (entry: StatisticValue) => {
        const statKey = statType as keyof StatisticValue;
        const value = entry[statKey];
        const date = entry.start ?? entry.end;
        if (typeof value !== "number" || Number.isNaN(value)) {
          return [date, null];
        }
        const transformed = value * multiplier + offset;
        const clamped = clampValue(
          transformed,
          seriesConfig.clip_min,
          seriesConfig.clip_max
        );
        return [date, clamped];
      }
    );

    const resolvedId = configuredId ?? id;
    if (resolvedSeriesById.has(resolvedId)) {
      warnOnce(
        `duplicate-series-id-${resolvedId}`,
        `Multiple series resolve to id "${resolvedId}". Header metrics referencing this id will be ambiguous.`
      );
    }
    resolvedSeriesById.set(resolvedId, {
      id: resolvedId,
      chartSeriesId: id,
      name,
      source,
      config: seriesConfig,
      data: dataPoints,
      unit,
    });

    const colorThresholds = resolveColorThresholds(
      seriesConfig.color_thresholds,
      colorValue,
      computedStyle
    );
    if (seriesConfig.show_in_chart === false) {
      // Only explicit opt-in should expose a series used by a header metric.
      if (seriesConfig.show_in_tooltip === true) {
        tooltipOnly.push({
          name,
          unit,
          color: tooltipIndicatorColor,
          compareColor: seriesConfig.compare_color?.trim()
            ? resolveColorToken(seriesConfig.compare_color, computedStyle)
            : undefined,
          thresholds: colorThresholds,
          values: new Map(dataPoints),
        });
      }
      return;
    }

    unitBySeries.set(id, unit);
    seriesById.set(id, seriesConfig);
    indicatorColorBySeries.set(id, tooltipIndicatorColor);

    if (colorThresholds) {
      colorThresholdsBySeries.set(id, colorThresholds);
    }

    let legendFill: string | undefined;
    let legendBorder: string | undefined;

    if (isLineLike) {
      const fillOpacity =
        typeof seriesConfig.fill_opacity === "number"
          ? clampAlpha(seriesConfig.fill_opacity)
          : defaultLineFillOpacity;
      const fillColor = applyAlpha(colorValue, fillOpacity);
      const gradientFill =
        seriesConfig.gradient_fill === true
          ? buildZeroAwareGradientFill(
              colorValue,
              typeof seriesConfig.fill_opacity === "number"
                ? fillOpacity
                : LINE_GRADIENT_STRONG_ALPHA,
              dataPoints
            )
          : undefined;

      const lineWidth = seriesConfig.line_width ?? 1.5;
      const lineStyleType = seriesConfig.line_style ?? "solid";

      const lineItemStyle = {
        color: lineColor,
        borderColor: lineColor,
      } as const;
      const lineSeries: LineSeriesOption = {
        id,
        name,
        type: "line",
        smooth: isStep ? false : smoothValue ?? true,
        showSymbol: false,
        areaStyle: shouldFill ? {} : undefined,
        data: dataPoints,
        stack: seriesConfig.stack,
        yAxisIndex: seriesConfig.y_axis === "right" ? 1 : 0,
        z: SERIES_Z_BASE + (stackedLineZByIndex.get(index) ?? index),
        emphasis: {
          focus: "series",
          itemStyle: {
            color: lineHoverColor,
            borderColor: lineHoverColor,
          },
        },
        // null clears values merged in from a previous render with or
        // without color thresholds, as ha-chart-base merges series by id.
        lineStyle: colorThresholds
          ? {
              width: lineWidth,
              color: null,
              type: lineStyleType,
              opacity: resolvedLineOpacity,
            }
          : {
              width: lineWidth,
              color: lineColor,
              type: lineStyleType,
              opacity: null,
            },
        itemStyle: { ...lineItemStyle },
        color: lineColor,
      };
      if (seriesConfig.show_in_tooltip === false && !hasTooltipOnly) {
        lineSeries.tooltip = {
          ...(lineSeries.tooltip ?? {}),
          show: false,
        };
      }
      if (isStep) {
        lineSeries.step = "end";
      }
      if (shouldFill) {
        // Explicit line and area colors take precedence over the visualMap
        // gradient in ECharts, so threshold series use opacity instead.
        lineSeries.areaStyle =
          colorThresholds && !gradientFill
            ? {
                color: null,
                opacity: fillOpacity * ECHARTS_DEFAULT_AREA_OPACITY,
              }
            : {
                color: gradientFill ?? fillColor,
                opacity: null,
              };
      }
      if (colorThresholds) {
        visualMapPiecesBySeries.set(id, buildThresholdPieces(colorThresholds));
      }
      output.push(lineSeries);

      legendFill = shouldFill ? fillColor : lineColor;
      legendBorder = lineColor;

      const nameKey = name;
      if (lineSeriesByName.has(nameKey)) {
        warnOnce(
          `duplicate-name-${nameKey}`,
          `Multiple series share the name "${nameKey}". fill_to_series references will be ambiguous.`
        );
      } else {
        lineSeriesByName.set(nameKey, {
          id,
          name: nameKey,
          config: seriesConfig,
          dataPoints,
          lineColor,
          fillColor,
          fillOpacity,
          series: lineSeries,
        });
      }

      const targetName = seriesConfig.fill_to_series?.trim();
      if (targetName) {
        fillRequests.push({
          sourceName: nameKey,
          targetName,
        });
      }
    } else {
      const fillOpacity =
        typeof seriesConfig.fill_opacity === "number"
          ? clampAlpha(seriesConfig.fill_opacity)
          : defaultBarFillOpacity;
      const fillColor = applyAlpha(colorValue, fillOpacity);
      const hoverColor = applyAlpha(
        colorValue,
        Math.min(1, fillOpacity + 0.2)
      );

      const borderOpacity =
        lineOpacityOverride !== undefined
          ? lineOpacityOverride
          : DEFAULT_BAR_BORDER_OPACITY;
      const borderColor = applyAlpha(colorValue, borderOpacity);

      // Bar items get their colors directly: the card writes a color into
      // every bar item, which ECharts applies after visualMap colors.
      const barData = colorThresholds
        ? dataPoints.map(([date, value]) => {
            if (value === null) {
              return [date, value];
            }
            const color = resolveThresholdColor(colorThresholds, value);
            const itemBorderColor = applyAlpha(color, borderOpacity);
            return {
              value: [date, value],
              itemStyle: {
                color: applyAlpha(color, fillOpacity),
                borderColor: itemBorderColor,
              },
              emphasis: {
                itemStyle: {
                  color: applyAlpha(color, Math.min(1, fillOpacity + 0.2)),
                  borderColor: itemBorderColor,
                },
              },
            };
          })
        : dataPoints;

      const barSeries: BarSeriesOption = {
        id,
        name,
        type: "bar",
        stack: seriesConfig.stack,
        data: barData,
        yAxisIndex: seriesConfig.y_axis === "right" ? 1 : 0,
        z: SERIES_Z_BASE + index,
        emphasis: {
          focus: "series",
          itemStyle: {
            color: hoverColor,
            borderColor,
          },
        },
        itemStyle: {
          color: fillColor,
          borderColor,
        },
        color: fillColor,
        barMaxWidth: BAR_MAX_WIDTH,
      };
      if (seriesConfig.show_in_tooltip === false && !hasTooltipOnly) {
        barSeries.tooltip = {
          ...(barSeries.tooltip ?? {}),
          show: false,
        };
      }
      output.push(barSeries);

      if (seriesConfig.fill_to_series) {
        warnOnce(
          `fill-bar-${name}`,
          `Series "${name}" is configured as bar chart and cannot use fill_to_series.`
        );
      }

      legendFill = fillColor;
      legendBorder = borderColor;
    }

    // show_in_legend: false only hides the entry; the series can still belong to a legend_group
    legend.push({
      id,
      name,
      color: legendFill,
      indicatorColor: legendFill,
      fillColor: legendFill,
      borderColor: legendBorder,
      borderWidth: isLineLike ? 2 : 1,
      hidden: seriesConfig.hidden_by_default === true,
      legendGroup: seriesConfig.legend_group?.trim() || undefined,
      showInLegend: seriesConfig.show_in_legend !== false,
    });
  });

  fillRequests.forEach(({ sourceName, targetName }) => {
    const sourceMeta = lineSeriesByName.get(sourceName);
    if (!sourceMeta) {
      warnOnce(
        `fill-source-missing-${sourceName}`,
        `Series "${sourceName}" could not be found for fill_to_series processing.`
      );
      return;
    }

    // Register ids even without a band, so a band appearing later inherits the hidden state
    const stackId = `__energy_fill_${sourceMeta.id}`;
    const baseId = `${sourceMeta.id}__fill_base`;
    const fillId = `${sourceMeta.id}__fill_area`;
    const secondaryIds = legendSecondaryIds.get(sourceMeta.id) ?? [];
    secondaryIds.push(baseId, fillId);
    legendSecondaryIds.set(sourceMeta.id, secondaryIds);

    if (sourceMeta.config.stack) {
      warnOnce(
        `fill-source-stack-${sourceName}`,
        `Series "${sourceName}" uses stack together with fill_to_series. Stacking is not supported for fill areas.`
      );
      return;
    }

    const targetMeta = lineSeriesByName.get(targetName);
    if (!targetMeta) {
      warnOnce(
        `fill-target-missing-${sourceName}-${targetName}`,
        `fill_to_series for "${sourceName}" references "${targetName}", which does not exist or is not a line series.`
      );
      return;
    }

    if (targetMeta.config.stack) {
      warnOnce(
        `fill-target-stack-${sourceName}-${targetName}`,
        `Series "${targetName}" uses stack and cannot be used as fill target.`
      );
      return;
    }

    if (sourceMeta.name === targetMeta.name) {
      warnOnce(
        `fill-same-series-${sourceName}`,
        `Series "${sourceName}" references itself in fill_to_series.`
      );
      return;
    }

    const sourceMap = new Map<number, number | null>();
    sourceMeta.dataPoints.forEach(([timestamp, value]) => {
      sourceMap.set(
        timestamp,
        typeof value === "number" && !Number.isNaN(value) ? value : null
      );
    });

    const targetMap = new Map<number, number | null>();
    targetMeta.dataPoints.forEach(([timestamp, value]) => {
      targetMap.set(
        timestamp,
        typeof value === "number" && !Number.isNaN(value) ? value : null
      );
    });

    const buckets = new Set<number>();
    sourceMap.forEach((_value, key) => buckets.add(key));
    targetMap.forEach((_value, key) => buckets.add(key));
    const sortedBuckets = Array.from(buckets).sort((a, b) => a - b);

    const baselineData: [number, number | null][] = [];
    const fillData: [number, number | null][] = [];
    let clamped = false;

    sortedBuckets.forEach((bucket) => {
      const upper = sourceMap.get(bucket);
      const lower = targetMap.get(bucket);
      if (
        upper === undefined ||
        lower === undefined ||
        upper === null ||
        lower === null
      ) {
        baselineData.push([bucket, lower ?? null]);
        fillData.push([bucket, null]);
        return;
      }

      const diff = upper - lower;
      if (diff < 0) {
        clamped = true;
        baselineData.push([bucket, lower]);
        fillData.push([bucket, 0]);
        return;
      }

      baselineData.push([bucket, lower]);
      fillData.push([bucket, diff]);
    });

    if (!fillData.some(([, value]) => typeof value === "number" && value > 0)) {
      return;
    }

    if (clamped) {
      warnOnce(
        `fill-clamped-${sourceName}-${targetName}`,
        `fill_to_series for "${sourceName}" encountered values below "${targetName}". Negative differences were clamped to zero.`
      );
    }

    const sourceLineZ =
      typeof sourceMeta.series.z === "number"
        ? sourceMeta.series.z
        : SERIES_Z_BASE;
    const areaZ = sourceLineZ - 0.1;
    const baseZ = areaZ - 0.01;

    const baseSeries: LineSeriesOption = {
      id: baseId,
      name: `${sourceName}__fill_base`,
      type: "line",
      data: baselineData,
      stack: stackId,
      stackStrategy: "all",
      smooth: targetMeta.series.smooth,
      lineStyle: {
        width: 0,
        color: targetMeta.lineColor,
      },
      areaStyle: {
        opacity: 0,
      },
      showSymbol: false,
      silent: true,
      tooltip: {
        show: false,
      },
      emphasis: {
        disabled: true,
      },
      xAxisIndex: targetMeta.series.xAxisIndex,
      yAxisIndex: targetMeta.series.yAxisIndex,
      z: baseZ,
      legendHoverLink: false,
    };

    const areaSeries: LineSeriesOption = {
      id: fillId,
      name: `${sourceName}__fill_area`,
      type: "line",
      data: fillData,
      stack: stackId,
      stackStrategy: "all",
      smooth: sourceMeta.series.smooth,
      lineStyle: {
        width: 0,
        color: sourceMeta.lineColor,
      },
      areaStyle: {
        color: sourceMeta.fillColor,
      },
      itemStyle: {
        color: sourceMeta.fillColor,
      },
      showSymbol: false,
      silent: true,
      tooltip: {
        show: false,
      },
      emphasis: {
        disabled: true,
      },
      xAxisIndex: sourceMeta.series.xAxisIndex,
      yAxisIndex: sourceMeta.series.yAxisIndex,
      z: areaZ,
      legendHoverLink: false,
    };

    output.push(baseSeries, areaSeries);
  });

  return {
    series: output,
    legend,
    legendSecondaryIds,
    unitBySeries,
    seriesById,
    indicatorColorBySeries,
    resolvedSeriesById,
    tooltipOnly,
    colorThresholdsBySeries,
    visualMapPiecesBySeries,
  };
};
