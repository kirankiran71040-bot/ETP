import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLast30DaysIntensitySeries } from './intensityTrend';

test('returns 30 unrecorded days when dailySummaries is empty', () => {
  const res = buildLast30DaysIntensitySeries([], '2026-11-25');
  assert.equal(res.points.length, 30);
  assert.equal(res.windowStart, '2026-10-27');
  assert.equal(res.windowEnd, '2026-11-25');
  assert.equal(res.recordedDaysCount, 0);
  assert.equal(res.averageIntensity, null);
  assert.equal(res.peakIntensity, null);
  assert.equal(res.latestIntensity, null);
  assert.ok(res.points.every((p) => p.intensityM3M3 === null && p.status === 'unrecorded'));
});

test('maps Provit Foods daily summaries accurately into the last 30 days without inventing missing days', () => {
  const res = buildLast30DaysIntensitySeries(
    [
      {
        recordDate: '2026-11-07',
        wastewaterTreatedM3: 195.1,
        confirmedGeneratedM3: 0,
        provisionalGeneratedM3: 7,
        wetVolumeIntensity: { outputValue: 0.0359, dataQualityStatus: 'provisional' },
      },
      {
        recordDate: '2026-11-08',
        wastewaterTreatedM3: 194.3,
        confirmedGeneratedM3: 0,
        provisionalGeneratedM3: 7.1,
        wetVolumeIntensity: { outputValue: 0.0365, dataQualityStatus: 'provisional' },
      },
    ],
    '2026-11-25'
  );

  assert.equal(res.points.length, 30);
  assert.equal(res.windowStart, '2026-10-27');
  assert.equal(res.windowEnd, '2026-11-25');
  assert.equal(res.recordedDaysCount, 2);
  assert.equal(res.averageIntensity, 0.0362);
  assert.deepEqual(res.peakIntensity, { date: '2026-11-08', value: 0.0365 });
  assert.deepEqual(res.latestIntensity, { date: '2026-11-08', value: 0.0365, status: 'provisional' });

  const nov7 = res.points.find((p) => p.date === '2026-11-07');
  const nov8 = res.points.find((p) => p.date === '2026-11-08');
  const nov9 = res.points.find((p) => p.date === '2026-11-09');
  assert.equal(nov7?.intensityM3M3, 0.0359);
  assert.equal(nov7?.sludgeM3, 7);
  assert.equal(nov8?.intensityM3M3, 0.0365);
  assert.equal(nov9?.intensityM3M3, null);
  assert.equal(nov9?.status, 'unrecorded');
});

test('anchors 30-day window to latest record when records are older than 30 days and excludes earlier out-of-window rows', () => {
  const res = buildLast30DaysIntensitySeries(
    [
      {
        recordDate: '2025-12-01',
        wastewaterTreatedM3: 180,
        confirmedGeneratedM3: 5,
        provisionalGeneratedM3: 0,
        wetVolumeIntensity: { outputValue: 0.0278, dataQualityStatus: 'confirmed' },
      },
      {
        recordDate: '2025-12-15',
        wastewaterTreatedM3: 200,
        confirmedGeneratedM3: 8,
        provisionalGeneratedM3: 0,
        wetVolumeIntensity: { outputValue: 0.04, dataQualityStatus: 'confirmed' },
      },
      {
        recordDate: '2026-01-13',
        wastewaterTreatedM3: 200,
        confirmedGeneratedM3: 6,
        provisionalGeneratedM3: 0,
        wetVolumeIntensity: { outputValue: 0.03, dataQualityStatus: 'confirmed' },
      },
    ],
    '2026-11-25'
  );

  assert.equal(res.points.length, 30);
  assert.equal(res.windowStart, '2025-12-15');
  assert.equal(res.windowEnd, '2026-01-13');
  assert.equal(res.recordedDaysCount, 2);
  assert.equal(res.averageIntensity, 0.035);
  assert.equal(new Set(res.points.map((p) => p.date)).size, 30);
});

test('preserves null intensity when recorded operating day has unavailable intensity', () => {
  const res = buildLast30DaysIntensitySeries(
    [
      {
        recordDate: '2026-11-24',
        wastewaterTreatedM3: 210,
        confirmedGeneratedM3: 0,
        provisionalGeneratedM3: 0,
        wetVolumeIntensity: { outputValue: null, dataQualityStatus: 'unavailable' },
      },
    ],
    '2026-11-25'
  );

  const nov24 = res.points.find((p) => p.date === '2026-11-24');
  assert.equal(nov24?.intensityM3M3, null);
  assert.equal(nov24?.status, 'unavailable');
  assert.equal(res.recordedDaysCount, 0);
  assert.equal(res.averageIntensity, null);
});
