import React from 'react';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  ReferenceLine,
  Legend,
} from 'recharts';
import { UnitText } from './ui';
import {
  buildLast30DaysIntensitySeries,
  DailyIntensityPoint,
  DailySummaryInput,
  formatShortDateLabel,
} from '../utils/intensityTrend';

function IntensityTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{ payload: DailyIntensityPoint }>;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const pt = payload[0].payload;

  return (
    <div className="bg-white border border-slate-200 rounded-md shadow-sm p-3 text-sm text-slate-700 min-w-[210px]">
      <div className="font-semibold text-slate-900 font-mono-tabular mb-1.5">{pt.date}</div>
      {pt.intensityM3M3 !== null ? (
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-4">
            <span className="text-slate-600">Intensity</span>
            <span className="font-mono-tabular font-semibold text-teal-800">
              {pt.intensityM3M3} <UnitText text="m³/m³" />
            </span>
          </div>
          {pt.sludgeM3 !== null && (
            <div className="flex items-center justify-between gap-4">
              <span className="text-slate-600">Recorded Sludge</span>
              <span className="font-mono-tabular text-slate-900">
                {pt.sludgeM3} <UnitText text="m³" />
              </span>
            </div>
          )}
          {pt.wastewaterM3 !== null && (
            <div className="flex items-center justify-between gap-4">
              <span className="text-slate-600">Wastewater Treated</span>
              <span className="font-mono-tabular text-slate-900">
                {pt.wastewaterM3} <UnitText text="m³" />
              </span>
            </div>
          )}
          <div className="pt-1 border-t border-slate-100 text-slate-500 capitalize">
            Basis: {pt.status}
          </div>
        </div>
      ) : pt.status === 'unavailable' ? (
        <div className="text-slate-500">Operating day logged — eligible sludge volume missing</div>
      ) : (
        <div className="text-slate-500">No operating record logged</div>
      )}
    </div>
  );
}

export function Intensity30DayChart({
  dailySummaries,
}: {
  dailySummaries: DailySummaryInput[];
}) {
  const trend = buildLast30DaysIntensitySeries(dailySummaries);

  return (
    <section
      aria-label="Daily Sludge Generation Intensity Last 30 Days"
      className="bg-white border border-slate-200 rounded-lg p-5"
    >
      <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-3 mb-4">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-slate-900">
            Daily Sludge Generation Intensity — Last 30 Days (<UnitText text="m³/m³" />)
          </h2>
          <p className="text-sm text-slate-500">
            {formatShortDateLabel(trend.windowStart)} – {formatShortDateLabel(trend.windowEnd)} · Excludes transfers; unrecorded calendar days remain blank.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm shrink-0">
          <div>
            <span className="text-slate-500">Recorded Days: </span>
            <span className="font-mono-tabular font-semibold text-slate-900">
              {trend.recordedDaysCount} / 30
            </span>
          </div>
          <div>
            <span className="text-slate-500">30-Day Avg: </span>
            <span className="font-mono-tabular font-semibold text-teal-800">
              {trend.averageIntensity !== null ? (
                <>
                  {trend.averageIntensity} <UnitText text="m³/m³" />
                </>
              ) : (
                '—'
              )}
            </span>
          </div>
          <div>
            <span className="text-slate-500">Peak: </span>
            <span className="font-mono-tabular font-semibold text-slate-900">
              {trend.peakIntensity ? (
                <>
                  {trend.peakIntensity.value} <UnitText text="m³/m³" /> ({formatShortDateLabel(trend.peakIntensity.date)})
                </>
              ) : (
                '—'
              )}
            </span>
          </div>
        </div>
      </div>

      {trend.recordedDaysCount === 0 ? (
        <div className="h-72 flex items-center justify-center text-sm text-slate-500 border border-dashed border-slate-200 rounded">
          No daily sludge generation intensity records found in the 30-day window ({trend.windowStart} to {trend.windowEnd}).
        </div>
      ) : (
        <div className="h-72" data-testid="intensity-30d-chart">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={trend.points} margin={{ top: 10, right: 20, left: 4, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
              <XAxis
                dataKey="shortDate"
                minTickGap={26}
                tick={{ fontSize: 12, fill: '#475569' }}
              />
              <YAxis
                width={64}
                domain={[0, (max: number) => Number(((max > 0 ? max : 0.05) * 1.25).toFixed(4))]}
                tickFormatter={(val: number) => Number(val).toFixed(4)}
                tick={{ fontSize: 12, fill: '#475569' }}
              />
              <Tooltip content={<IntensityTooltip />} />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              {trend.averageIntensity !== null && trend.recordedDaysCount >= 2 && (
                <ReferenceLine
                  y={trend.averageIntensity}
                  stroke="#64748b"
                  strokeDasharray="4 4"
                  label={{
                    value: `30-Day Avg (${trend.averageIntensity})`,
                    position: 'insideBottomRight',
                    fill: '#475569',
                    fontSize: 12,
                  }}
                />
              )}
              <Line
                type="monotone"
                dataKey="intensityM3M3"
                name="Daily Sludge Generation Intensity (m³/m³)"
                stroke="#0f766e"
                strokeWidth={2.5}
                dot={{ r: 4.5, fill: '#0f766e', stroke: '#ffffff', strokeWidth: 2 }}
                activeDot={{ r: 6.5, fill: '#0f766e', stroke: '#ffffff', strokeWidth: 2 }}
                connectNulls={false}
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </section>
  );
}
