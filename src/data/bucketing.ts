import type { StatisticsPeriod } from "./statistics";

export interface Bucketing {
  align: (timestamp: number) => number;
  advance: (timestamp: number) => number;
}

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

const zonedFormatters = new Map<string, Intl.DateTimeFormat | null>();

const getZonedFormatter = (timeZone: string): Intl.DateTimeFormat | null => {
  if (!zonedFormatters.has(timeZone)) {
    let formatter: Intl.DateTimeFormat | null = null;
    try {
      formatter = new Intl.DateTimeFormat("en-US", {
        timeZone,
        hourCycle: "h23",
        year: "numeric",
        month: "numeric",
        day: "numeric",
        hour: "numeric",
        minute: "numeric",
        second: "numeric",
      });
    } catch (_error) {
      formatter = null;
    }
    zonedFormatters.set(timeZone, formatter);
  }
  return zonedFormatters.get(timeZone) ?? null;
};

interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const getZonedParts = (formatter: Intl.DateTimeFormat, timestamp: number): ZonedParts => {
  const parts: Record<string, number> = {};
  formatter.formatToParts(new Date(timestamp)).forEach((part) => {
    if (part.type !== "literal") {
      parts[part.type] = Number(part.value);
    }
  });
  return {
    year: parts.year,
    month: parts.month - 1,
    day: parts.day,
    hour: parts.hour % 24,
    minute: parts.minute,
    second: parts.second,
  };
};

const getZonedOffset = (formatter: Intl.DateTimeFormat, timestamp: number): number => {
  const p = getZonedParts(formatter, timestamp);
  const asUtc = Date.UTC(p.year, p.month, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(timestamp / 1000) * 1000;
};

// Converts a wall-clock midnight in the given time zone to a UTC timestamp.
// Resolves like Python's zoneinfo with fold=0, as the recorder does: an
// ambiguous midnight maps to its first occurrence and a nonexistent midnight
// (DST starting at 00:00) uses the offset in effect before the transition.
const zonedMidnightToUtc = (
  formatter: Intl.DateTimeFormat,
  year: number,
  month: number,
  day: number
): number => {
  const wall = Date.UTC(year, month, day);
  // Offsets span UTC-12 to UTC+14, so these probes fall before and after
  // the local midnight, and at most one transition lies between them.
  const offsetBefore = getZonedOffset(formatter, wall - 14 * HOUR_MS);
  const offsetAfter = getZonedOffset(formatter, wall + 14 * HOUR_MS);
  const candidateBefore = wall - offsetBefore;
  if (getZonedOffset(formatter, candidateBefore) === offsetBefore) {
    return candidateBefore;
  }
  const candidateAfter = wall - offsetAfter;
  if (getZonedOffset(formatter, candidateAfter) === offsetAfter) {
    return candidateAfter;
  }
  return candidateBefore;
};

/**
 * Returns bucketing that matches the recorder's long-term statistics periods:
 * 5-minute and hourly buckets are UTC aligned, day and longer buckets follow
 * the given (Home Assistant server) time zone. Returns undefined when the time
 * zone is unknown so callers can fall back to browser-local bucketing.
 */
export const createZonedBucketing = (
  period: StatisticsPeriod,
  timeZone: string | undefined
): Bucketing | undefined => {
  if (period === "5minute" || period === "hour") {
    const size = period === "5minute" ? 5 * MINUTE_MS : HOUR_MS;
    return {
      align: (timestamp) => Math.floor(timestamp / size) * size,
      advance: (timestamp) => timestamp + size,
    };
  }
  const formatter = timeZone ? getZonedFormatter(timeZone) : null;
  if (!formatter) {
    return undefined;
  }
  const align = (timestamp: number): number => {
    const p = getZonedParts(formatter, timestamp);
    switch (period) {
      case "week": {
        // Recorder weeks start on Monday.
        const weekday = new Date(Date.UTC(p.year, p.month, p.day)).getUTCDay();
        return zonedMidnightToUtc(formatter, p.year, p.month, p.day - ((weekday + 6) % 7));
      }
      case "month":
        return zonedMidnightToUtc(formatter, p.year, p.month, 1);
      case "year":
        return zonedMidnightToUtc(formatter, p.year, 0, 1);
      default:
        return zonedMidnightToUtc(formatter, p.year, p.month, p.day);
    }
  };
  const advance = (timestamp: number): number => {
    // Use noon to avoid landing on the previous day around DST changes.
    const p = getZonedParts(formatter, align(timestamp) + 12 * HOUR_MS);
    switch (period) {
      case "week":
        return zonedMidnightToUtc(formatter, p.year, p.month, p.day + 7);
      case "month":
        return zonedMidnightToUtc(formatter, p.year, p.month + 1, 1);
      case "year":
        return zonedMidnightToUtc(formatter, p.year + 1, 0, 1);
      default:
        return zonedMidnightToUtc(formatter, p.year, p.month, p.day + 1);
    }
  };
  return { align, advance };
};

/**
 * Lists the bucket starts from the bucket containing `start` up to `end` in the
 * recorder's time zone. Day buckets step 24 h at a time and only fall back to
 * the exact (slower) calculation around DST changes, so a range of decades
 * stays cheap. Returns undefined when the time zone is unknown.
 */
export const buildZonedBucketSequence = (
  period: StatisticsPeriod,
  timeZone: string | undefined,
  start: number,
  end: number,
  maxBuckets: number
): number[] | undefined => {
  const bucketing = createZonedBucketing(period, timeZone);
  if (!bucketing) {
    return undefined;
  }
  const formatter = period === "day" && timeZone ? getZonedFormatter(timeZone) : null;
  const buckets: number[] = [];
  let cursor = bucketing.align(start);
  while (cursor <= end && buckets.length < maxBuckets) {
    buckets.push(cursor);
    let next: number | undefined;
    if (formatter) {
      const candidate = cursor + 24 * HOUR_MS;
      const p = getZonedParts(formatter, candidate);
      if (p.hour === 0 && p.minute === 0 && p.second === 0) {
        next = candidate;
      }
    }
    next ??= bucketing.advance(cursor);
    if (next <= cursor) {
      break;
    }
    cursor = next;
  }
  return buckets;
};

/**
 * Project recorder rows onto the corresponding calendar dates in another
 * timespan. Work in calendar units so a DST change in just one timespan
 * doesn't move subsequent rows away from the destination buckets.
 */
export const createZonedCompareTransform = (
  period: StatisticsPeriod,
  timeZone: string | undefined,
  from: number,
  to: number
): ((timestamp: number) => number) | undefined => {
  if (!timeZone || period === "5minute" || period === "hour") {
    return undefined;
  }
  const formatter = getZonedFormatter(timeZone);
  const buckets = createZonedBucketing(period, timeZone);
  if (!formatter || !buckets) {
    return undefined;
  }
  const source = getZonedParts(formatter, buckets.align(from));
  const target = getZonedParts(formatter, buckets.align(to));

  // Keep the month/day across leap years. Clamp dates such as February 29
  // to the last day of the destination month, as date-fns addMonths does.
  if (period !== "week" && source.day === 1 && target.day === 1) {
    const months = (target.year - source.year) * 12 + target.month - source.month;
    return (timestamp) => {
      const { year, month, day } = getZonedParts(formatter, timestamp);
      const lastDay = new Date(Date.UTC(year, month + months + 1, 0)).getUTCDate();
      return zonedMidnightToUtc(formatter, year, month + months, Math.min(day, lastDay));
    };
  }

  const days = (Date.UTC(target.year, target.month, target.day) -
    Date.UTC(source.year, source.month, source.day)) / (24 * HOUR_MS);
  return (timestamp) => {
    const { year, month, day } = getZonedParts(formatter, timestamp);
    return zonedMidnightToUtc(formatter, year, month, day + days);
  };
};
