export type TimePeriod = 'all' | 'daily' | 'weekly' | 'monthly';

export const DEFAULT_TZ_OFFSET_MINUTES = 330; // Asia/Colombo (UTC+05:30)

export interface DateBounds {
  start: Date;
  end: Date;
}

export interface AllPeriodBounds {
  daily: DateBounds;
  weekly: DateBounds;
  monthly: DateBounds;
}

export function normalizeTimePeriod(raw?: string | null): TimePeriod {
  if (raw === 'daily' || raw === 'weekly' || raw === 'monthly' || raw === 'all') {
    return raw;
  }
  return 'all';
}

/**
 * Compute exact Daily (today), Weekly (Mon–Sun), and Monthly (1st–last day)
 * boundaries for a given UTC offset in minutes (defaults to Sri Lanka +05:30).
 */
export function getAllPeriodBounds(
  offsetMinutes: number = DEFAULT_TZ_OFFSET_MINUTES,
  now: Date = new Date()
): AllPeriodBounds {
  const safeOffset = Number.isFinite(offsetMinutes) ? offsetMinutes : DEFAULT_TZ_OFFSET_MINUTES;
  const offsetMs = safeOffset * 60_000;
  const shifted = new Date(now.getTime() + offsetMs);

  const y = shifted.getUTCFullYear();
  const m = shifted.getUTCMonth();
  const d = shifted.getUTCDate();
  const dayOfWeek = shifted.getUTCDay(); // 0 = Sun, 1 = Mon, ..., 6 = Sat
  const diffToMonday = (dayOfWeek + 6) % 7;

  return {
    daily: {
      start: new Date(Date.UTC(y, m, d, 0, 0, 0, 0) - offsetMs),
      end: new Date(Date.UTC(y, m, d, 23, 59, 59, 999) - offsetMs),
    },
    weekly: {
      start: new Date(Date.UTC(y, m, d - diffToMonday, 0, 0, 0, 0) - offsetMs),
      end: new Date(Date.UTC(y, m, d - diffToMonday + 6, 23, 59, 59, 999) - offsetMs),
    },
    monthly: {
      start: new Date(Date.UTC(y, m, 1, 0, 0, 0, 0) - offsetMs),
      end: new Date(Date.UTC(y, m + 1, 0, 23, 59, 59, 999) - offsetMs),
    },
  };
}

/**
 * Resolve date bounds for a single period from URLSearchParams.
 * Returns null for 'all' (All Time).
 */
export function resolvePeriodBoundsFromParams(
  searchParams: URLSearchParams,
  now: Date = new Date()
): { period: TimePeriod; bounds: DateBounds | null; allBounds: AllPeriodBounds } {
  const period = normalizeTimePeriod(searchParams.get('period'));
  const rawOffset = searchParams.get('tzOffset');
  const parsedOffset = rawOffset !== null ? Number(rawOffset) : DEFAULT_TZ_OFFSET_MINUTES;
  const offsetMinutes =
    Number.isFinite(parsedOffset) && Math.abs(parsedOffset) <= 840
      ? parsedOffset
      : DEFAULT_TZ_OFFSET_MINUTES;

  const allBounds = getAllPeriodBounds(offsetMinutes, now);

  if (period === 'all') {
    return { period, bounds: null, allBounds };
  }

  const startParam = searchParams.get('startDate');
  const endParam = searchParams.get('endDate');
  if (startParam && endParam) {
    const s = new Date(startParam);
    const e = new Date(endParam);
    if (!Number.isNaN(s.getTime()) && !Number.isNaN(e.getTime())) {
      return { period, bounds: { start: s, end: e }, allBounds };
    }
  }

  const targetMonth = searchParams.get('targetMonth'); // YYYY-MM
  if (period === 'monthly' && targetMonth && /^\d{4}-\d{2}$/.test(targetMonth)) {
    const [y, m] = targetMonth.split('-').map(Number);
    const offsetMs = offsetMinutes * 60_000;
    return {
      period,
      bounds: {
        start: new Date(Date.UTC(y, m - 1, 1, 0, 0, 0, 0) - offsetMs),
        end: new Date(Date.UTC(y, m, 0, 23, 59, 59, 999) - offsetMs),
      },
      allBounds,
    };
  }

  const targetDate = searchParams.get('targetDate'); // YYYY-MM-DD
  if (period === 'daily' && targetDate && /^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
    const [y, m, d] = targetDate.split('-').map(Number);
    const offsetMs = offsetMinutes * 60_000;
    return {
      period,
      bounds: {
        start: new Date(Date.UTC(y, m - 1, d, 0, 0, 0, 0) - offsetMs),
        end: new Date(Date.UTC(y, m - 1, d, 23, 59, 59, 999) - offsetMs),
      },
      allBounds,
    };
  }

  return { period, bounds: allBounds[period], allBounds };
}
