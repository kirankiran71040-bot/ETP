export interface DailySummaryInput {
  recordDate: string;
  wastewaterTreatedM3?: number | null;
  confirmedGeneratedM3?: number | null;
  provisionalGeneratedM3?: number | null;
  confirmedGeneratedL?: number | null;
  provisionalGeneratedL?: number | null;
  wetVolumeIntensity?: {
    outputValue: number | null;
    dataQualityStatus?: string | null;
  } | null;
}

export interface DailyIntensityPoint {
  date: string;
  shortDate: string;
  intensityM3M3: number | null;
  sludgeM3: number | null;
  wastewaterM3: number | null;
  status: 'confirmed' | 'provisional' | 'unavailable' | 'unrecorded';
}

export interface IntensityTrendSummary {
  points: DailyIntensityPoint[];
  windowStart: string;
  windowEnd: string;
  recordedDaysCount: number;
  averageIntensity: number | null;
  peakIntensity: { date: string; value: number } | null;
  latestIntensity: { date: string; value: number; status: string } | null;
}

const MONTH_ABBR = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function parseIsoDateUtc(isoDate: string): number {
  const [y, m, d] = isoDate.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

function formatUtcIsoDate(utcMs: number): string {
  const dt = new Date(utcMs);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatShortDateLabel(isoDate: string): string {
  const [, m, d] = isoDate.split('-').map(Number);
  const monthLabel = MONTH_ABBR[(m || 1) - 1] || '';
  return `${monthLabel} ${String(d || 0).padStart(2, '0')}`;
}

export function getTodayLocalIsoDate(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Builds a continuous 30-day calendar series of daily sludge generation intensity (m³/m³).
 * - Unrecorded calendar days keep `intensityM3M3: null` (never fabricated as 0).
 * - Anchors the 30-day window at `referenceDate` when recent data exists within the past 29 days,
 *   or falls back to the latest recorded operating date when records are older/future-dated.
 */
export function buildLast30DaysIntensitySeries(
  dailySummaries: DailySummaryInput[],
  referenceDateIso?: string
): IntensityTrendSummary {
  const refIso = referenceDateIso || getTodayLocalIsoDate();
  const refMs = parseIsoDateUtc(refIso);
  const dayMs = 24 * 60 * 60 * 1000;

  const byDate = new Map<string, DailySummaryInput>();
  const validDates: string[] = [];

  for (const row of dailySummaries) {
    if (!row?.recordDate || !/^\d{4}-\d{2}-\d{2}$/.test(row.recordDate)) continue;
    byDate.set(row.recordDate, row);
    validDates.push(row.recordDate);
  }

  validDates.sort();
  const latestRecordIso = validDates.length > 0 ? validDates[validDates.length - 1] : null;

  let windowEndMs = refMs;
  if (latestRecordIso) {
    const latestMs = parseIsoDateUtc(latestRecordIso);
    const daysBehindRef = Math.round((refMs - latestMs) / dayMs);
    if (latestMs > refMs || daysBehindRef > 29) {
      windowEndMs = latestMs;
    }
  }

  const windowStartMs = windowEndMs - 29 * dayMs;
  const windowStart = formatUtcIsoDate(windowStartMs);
  const windowEnd = formatUtcIsoDate(windowEndMs);

  const points: DailyIntensityPoint[] = [];
  let sumIntensity = 0;
  let recordedDaysCount = 0;
  let peakIntensity: { date: string; value: number } | null = null;
  let latestIntensity: { date: string; value: number; status: string } | null = null;

  for (let i = 0; i < 30; i += 1) {
    const currentIso = formatUtcIsoDate(windowStartMs + i * dayMs);
    const match = byDate.get(currentIso);

    if (!match) {
      points.push({
        date: currentIso,
        shortDate: formatShortDateLabel(currentIso),
        intensityM3M3: null,
        sludgeM3: null,
        wastewaterM3: null,
        status: 'unrecorded',
      });
      continue;
    }

    const rawIntensity = match.wetVolumeIntensity?.outputValue ?? null;
    const intensityM3M3 = typeof rawIntensity === 'number' && Number.isFinite(rawIntensity) ? rawIntensity : null;

    const confirmedM3 =
      match.confirmedGeneratedM3 ??
      (match.confirmedGeneratedL != null ? Number((match.confirmedGeneratedL / 1000).toFixed(3)) : 0);
    const provisionalM3 =
      match.provisionalGeneratedM3 ??
      (match.provisionalGeneratedL != null ? Number((match.provisionalGeneratedL / 1000).toFixed(3)) : 0);
    const sludgeM3 = Number((confirmedM3 + provisionalM3).toFixed(3));

    const quality = match.wetVolumeIntensity?.dataQualityStatus;
    const status: DailyIntensityPoint['status'] =
      intensityM3M3 === null
        ? 'unavailable'
        : quality === 'confirmed'
        ? 'confirmed'
        : 'provisional';

    points.push({
      date: currentIso,
      shortDate: formatShortDateLabel(currentIso),
      intensityM3M3,
      sludgeM3,
      wastewaterM3: match.wastewaterTreatedM3 ?? null,
      status,
    });

    if (intensityM3M3 !== null) {
      sumIntensity += intensityM3M3;
      recordedDaysCount += 1;
      if (!peakIntensity || intensityM3M3 > peakIntensity.value) {
        peakIntensity = { date: currentIso, value: intensityM3M3 };
      }
      latestIntensity = { date: currentIso, value: intensityM3M3, status };
    }
  }

  const averageIntensity =
    recordedDaysCount > 0 ? Number((sumIntensity / recordedDaysCount).toFixed(4)) : null;

  return {
    points,
    windowStart,
    windowEnd,
    recordedDaysCount,
    averageIntensity,
    peakIntensity,
    latestIntensity,
  };
}
