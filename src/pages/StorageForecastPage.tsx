import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  Legend,
} from 'recharts';
import { apiFetch } from '../api/client';
import { usePlant } from '../context/PlantContext';
import {
  AlertBanner,
  CalculationProvenanceData,
  EmptyState,
  LoadingBlock,
  MetricCard,
  PageHeader,
  ProvenanceModal,
  StatusLabel,
  UnitText,
} from '../components/ui';

export function StorageForecastPage() {
  const { activePlantId } = usePlant();
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [windowDays, setWindowDays] = useState<number>(14);
  const [referenceDate, setReferenceDate] = useState<string>('');
  const [data, setData] = useState<any>(null);
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'critical' | 'warning'; msg: string } | null>(null);
  const [provenance, setProvenance] = useState<CalculationProvenanceData | null>(null);

  const [settingsForm, setSettingsForm] = useState({
    defaultWindowDays: '14',
    minObservedDays: '3',
    staleMeasurementDays: '3',
    warningDaysRemaining: '7',
    criticalDaysRemaining: '3',
    configuredBy: 'Plant Administrator',
  });

  const [editingStorage, setEditingStorage] = useState<{
    id: number;
    name: string;
    capacityValue: string;
    usableCapacityValue: string;
    safetyReserveValue: string;
    lastMeasurementDate: string;
    inventoryMeasurementSource: string;
  } | null>(null);

  const [verifyingStorage, setVerifyingStorage] = useState<{
    id: number;
    name: string;
    unit: string;
    measuredInventory: string;
    measurementDate: string;
    measurementSource: string;
    operatorName: string;
    remarks: string;
  } | null>(null);

  const loadForecast = async (win = windowDays, refDate = referenceDate) => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        plantId: String(activePlantId),
        windowDays: String(win),
        persistAlerts: 'true',
      });
      if (refDate) qs.set('referenceDate', refDate);
      const res = await apiFetch<any>(`/storage-forecast?${qs.toString()}`);
      setData(res);
      if (res.settings) {
        setSettingsForm({
          defaultWindowDays: String(res.settings.default_window_days ?? 14),
          minObservedDays: String(res.settings.min_observed_days ?? 3),
          staleMeasurementDays: String(res.settings.stale_measurement_days ?? 3),
          warningDaysRemaining: String(res.settings.warning_days_remaining ?? 7),
          criticalDaysRemaining: String(res.settings.critical_days_remaining ?? 3),
          configuredBy: res.settings.configured_by || 'Plant Administrator',
        });
      }
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadForecast(windowDays, referenceDate);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePlantId, windowDays, referenceDate]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiFetch('/storage-forecast/settings', {
        method: 'PUT',
        body: JSON.stringify({
          plantId: activePlantId,
          defaultWindowDays: Number(settingsForm.defaultWindowDays),
          minObservedDays: Number(settingsForm.minObservedDays),
          staleMeasurementDays: Number(settingsForm.staleMeasurementDays),
          warningDaysRemaining: Number(settingsForm.warningDaysRemaining),
          criticalDaysRemaining: Number(settingsForm.criticalDaysRemaining),
          configuredBy: settingsForm.configuredBy.trim() || 'Plant Administrator',
        }),
      });
      setWindowDays(Number(settingsForm.defaultWindowDays));
      await loadForecast(Number(settingsForm.defaultWindowDays));
      setFeedback({ tone: 'success', msg: 'Forecast window & early-warning thresholds updated.' });
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    }
  };

  const handleUpdateStorageCapacity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingStorage) return;
    setFeedback(null);
    try {
      await apiFetch(`/storage/${editingStorage.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          capacityValue: editingStorage.capacityValue ? Number(editingStorage.capacityValue) : null,
          usableCapacityValue: editingStorage.usableCapacityValue ? Number(editingStorage.usableCapacityValue) : null,
          safetyReserveValue: editingStorage.safetyReserveValue ? Number(editingStorage.safetyReserveValue) : null,
          lastMeasurementDate: editingStorage.lastMeasurementDate || null,
          inventoryMeasurementSource: editingStorage.inventoryMeasurementSource.trim() || null,
          reason: 'Updated usable storage capacity and inventory verification details',
        }),
      });
      setEditingStorage(null);
      await loadForecast(windowDays, referenceDate);
      setFeedback({ tone: 'success', msg: 'Storage unit usable capacity & measurement metadata updated.' });
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    }
  };

  const handleVerifyPhysicalInventory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!verifyingStorage) return;
    setFeedback(null);
    try {
      await apiFetch(`/storage/${verifyingStorage.id}/verify-inventory`, {
        method: 'POST',
        body: JSON.stringify({
          measuredInventory: Number(verifyingStorage.measuredInventory),
          measurementDate: verifyingStorage.measurementDate,
          measurementSource: verifyingStorage.measurementSource.trim(),
          operatorName: verifyingStorage.operatorName.trim(),
          remarks: verifyingStorage.remarks.trim(),
        }),
      });
      setVerifyingStorage(null);
      await loadForecast(windowDays, referenceDate);
      setFeedback({
        tone: 'success',
        msg: 'Physical inventory verification logged with audit trail and storage forecast recalculated.',
      });
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    }
  };

  const handleAcknowledgeAlert = async (alertId: number) => {
    setFeedback(null);
    try {
      await apiFetch(`/storage-forecast/alerts/${alertId}/acknowledge`, {
        method: 'PUT',
        body: JSON.stringify({ acknowledgedBy: 'ETP Shift Engineer' }),
      });
      await loadForecast(windowDays, referenceDate);
      setFeedback({ tone: 'success', msg: 'Storage capacity alert acknowledged with timestamp.' });
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    }
  };

  const handleTriggerRecommendation = async (storageId: number) => {
    try {
      await apiFetch('/recommendations/evaluate', {
        method: 'POST',
        body: JSON.stringify({
          plantId: activePlantId,
          storageId,
          triggeredBy: 'storage_forecast_alert',
          windowDays,
          ...(referenceDate ? { referenceDate } : {}),
        }),
      });
      navigate('/recommendations');
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    }
  };

  if (loading && !data) return <LoadingBlock label="Calculating sludge storage exhaustion forecasts..." />;

  const forecasts = data?.forecasts || [];
  const systemBalance = data?.systemBalance;
  const alerts = data?.alerts || [];
  const movements = data?.movementHistory || [];

  const urgentCount = forecasts.filter(
    (f: any) => f.alertLevel === 'critical' || f.alertLevel === 'immediate_attention'
  ).length;
  const warningCount = forecasts.filter((f: any) => f.alertLevel === 'warning').length;

  const chartData = forecasts.map((f: any) => ({
    name: f.storageName,
    currentInventory: f.currentInventory ?? 0,
    remainingCapacity: f.remainingCapacity != null && f.remainingCapacity > 0 ? f.remainingCapacity : 0,
    avgNetPerDay: f.avgNetAccumulationPerDay ?? 0,
  }));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Sludge Storage Forecasting & Early Warning"
        subtitle="Estimate usable storage days remaining from traced additions, removals, and audited adjustments. Transfers between storage units never double-count as system generation."
        action={
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 bg-white border border-slate-300 rounded px-2.5 py-1 text-xs">
              <label htmlFor="forecast-ref-date" className="text-slate-600 font-medium">Reference Date:</label>
              <input
                id="forecast-ref-date"
                type="date"
                value={referenceDate || data?.referenceDate || ''}
                onChange={(e) => setReferenceDate(e.target.value)}
                className="font-mono-tabular text-slate-900 focus:outline-none"
              />
              {referenceDate && (
                <button
                  type="button"
                  onClick={() => setReferenceDate('')}
                  className="text-teal-700 hover:underline font-medium ml-1"
                >
                  Today
                </button>
              )}
            </div>
            <div className="flex border border-slate-300 rounded overflow-hidden text-sm bg-white">
              {[7, 14, 30].map((w) => (
                <button
                  key={w}
                  type="button"
                  onClick={() => setWindowDays(w)}
                  className={`px-3 py-1.5 font-medium ${windowDays === w ? 'bg-teal-700 text-white' : 'text-slate-700 hover:bg-slate-50'}`}
                >
                  {w}d window
                </button>
              ))}
            </div>
            <Link
              to="/inventory"
              className="px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50"
            >
              Post Ledger Movement
            </Link>
            <Link
              to="/recommendations"
              className="px-3.5 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded"
            >
              Handling Recommendations
            </Link>
          </div>
        }
      />

      {feedback && (
        <AlertBanner
          tone={feedback.tone}
          title={feedback.tone === 'success' ? 'Forecast Updated' : 'Notice'}
          message={feedback.msg}
        />
      )}

      {data?.isHistoricalForecast && (
        <AlertBanner
          tone="info"
          title={`Historical Forecast Mode (${data.referenceDate})`}
          message={`Evaluating storage trajectory for historical date ${data.referenceDate} (window ${data.windowStartDate} to ${data.windowEndDate}). Plant current reporting date is ${data.currentReportingDate} (${data.plantTimezone}).`}
        />
      )}

      {/* System Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <MetricCard
          label="Critical / Full Storage Units"
          value={urgentCount}
          meta={`${warningCount} warning · ${forecasts.filter((f: any) => f.isStale).length} stale verification needed`}
          status={urgentCount > 0 ? 'critical' : warningCount > 0 ? 'warning' : 'confirmed'}
          statusText={urgentCount > 0 ? 'Action needed' : warningCount > 0 ? 'Warning' : 'Normal'}
        />
        <MetricCard
          label={`System Net Accumulation (${windowDays}d)`}
          value={systemBalance ? systemBalance.netSystemAccumulationExcludingTransfers : null}
          unit="m³ / unit"
          meta={`Additions ${systemBalance?.externalAdditionsTotal ?? 0} − Removals ${systemBalance?.externalRemovalsTotal ?? 0}`}
          status="confirmed"
        />
        <MetricCard
          label="Internal Transfers (Net Zero Check)"
          value={systemBalance ? `${systemBalance.internalTransfersInTotal} / ${systemBalance.internalTransfersOutTotal}` : null}
          meta={systemBalance?.transferDoubleCountCheckPassed ? 'Transfers balanced (excluded from generation)' : 'Unbalanced transfer leg'}
          status={systemBalance?.transferDoubleCountCheckPassed ? 'confirmed' : 'warning'}
          statusText={systemBalance?.transferDoubleCountCheckPassed ? 'No double count' : 'Check transfer'}
        />
        <MetricCard
          label={data?.isHistoricalForecast ? 'Historical Reference Date' : 'Plant Reporting Date'}
          value={data?.referenceDate || '—'}
          meta={`Window ${data?.windowStartDate || '—'} to ${data?.windowEndDate || '—'} (${data?.plantTimezone || 'Asia/Kolkata'})`}
          status={data?.isHistoricalForecast ? 'provisional' : 'confirmed'}
          statusText={data?.isHistoricalForecast ? 'Historical mode' : 'Live date'}
        />
      </div>

      {/* Physical Inventory Verification Modal/Panel */}
      {verifyingStorage && (
        <form onSubmit={handleVerifyPhysicalInventory} className="bg-amber-50/70 border border-amber-300 rounded-lg p-5 space-y-3 text-sm">
          <div className="flex items-center justify-between">
            <div className="font-semibold text-slate-900">
              Verify Physical Storage Inventory — {verifyingStorage.name}
            </div>
            <span className="text-xs text-amber-900">Creates audited adjustment if level differs from ledger</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div>
              <label className="block text-slate-700 mb-1">Measured Level ({verifyingStorage.unit})</label>
              <input
                type="number"
                step="0.01"
                min="0"
                required
                value={verifyingStorage.measuredInventory}
                onChange={(e) => setVerifyingStorage({ ...verifyingStorage, measuredInventory: e.target.value })}
                className="w-full border border-slate-300 bg-white rounded px-2.5 py-1.5 font-mono-tabular"
              />
            </div>
            <div>
              <label className="block text-slate-700 mb-1">Verification Date</label>
              <input
                type="date"
                required
                value={verifyingStorage.measurementDate}
                onChange={(e) => setVerifyingStorage({ ...verifyingStorage, measurementDate: e.target.value })}
                className="w-full border border-slate-300 bg-white rounded px-2.5 py-1.5 font-mono-tabular"
              />
            </div>
            <div>
              <label className="block text-slate-700 mb-1">Measurement Method</label>
              <input
                required
                placeholder="Dipstick / Radar / Weighbridge"
                value={verifyingStorage.measurementSource}
                onChange={(e) => setVerifyingStorage({ ...verifyingStorage, measurementSource: e.target.value })}
                className="w-full border border-slate-300 bg-white rounded px-2.5 py-1.5"
              />
            </div>
            <div>
              <label className="block text-slate-700 mb-1">Verifying Operator</label>
              <input
                required
                value={verifyingStorage.operatorName}
                onChange={(e) => setVerifyingStorage({ ...verifyingStorage, operatorName: e.target.value })}
                className="w-full border border-slate-300 bg-white rounded px-2.5 py-1.5"
              />
            </div>
            <div>
              <label className="block text-slate-700 mb-1">Verification Remarks</label>
              <input
                required
                placeholder="Physical gauge check note"
                value={verifyingStorage.remarks}
                onChange={(e) => setVerifyingStorage({ ...verifyingStorage, remarks: e.target.value })}
                className="w-full border border-slate-300 bg-white rounded px-2.5 py-1.5"
              />
            </div>
          </div>
          <div className="flex gap-2">
            <button type="submit" className="px-4 py-1.5 bg-teal-700 text-white rounded font-medium">
              Confirm &amp; Recalculate Forecast
            </button>
            <button type="button" onClick={() => setVerifyingStorage(null)} className="px-4 py-1.5 bg-white border border-slate-300 rounded">
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* Inline Capacity / Source Editor */}
      {editingStorage && (
        <form onSubmit={handleUpdateStorageCapacity} className="bg-teal-50/50 border border-teal-200 rounded-lg p-5 space-y-3 text-sm">
          <div className="font-semibold text-slate-900">Configure Usable Capacity &amp; Measurement Verification — {editingStorage.name}</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div>
              <label className="block text-slate-600 mb-1">Physical Capacity</label>
              <input type="number" step="0.01" value={editingStorage.capacityValue} onChange={(e) => setEditingStorage({ ...editingStorage, capacityValue: e.target.value })} className="w-full border border-slate-300 bg-white rounded px-2.5 py-1.5" />
            </div>
            <div>
              <label className="block text-slate-600 mb-1">Usable Capacity Override</label>
              <input type="number" step="0.01" placeholder="Optional freeboard limit" value={editingStorage.usableCapacityValue} onChange={(e) => setEditingStorage({ ...editingStorage, usableCapacityValue: e.target.value })} className="w-full border border-slate-300 bg-white rounded px-2.5 py-1.5" />
            </div>
            <div>
              <label className="block text-slate-600 mb-1">Safety Reserve</label>
              <input type="number" step="0.01" placeholder="Deducted from physical" value={editingStorage.safetyReserveValue} onChange={(e) => setEditingStorage({ ...editingStorage, safetyReserveValue: e.target.value })} className="w-full border border-slate-300 bg-white rounded px-2.5 py-1.5" />
            </div>
            <div>
              <label className="block text-slate-600 mb-1">Last Verified Date</label>
              <input type="date" value={editingStorage.lastMeasurementDate} onChange={(e) => setEditingStorage({ ...editingStorage, lastMeasurementDate: e.target.value })} className="w-full border border-slate-300 bg-white rounded px-2.5 py-1.5" />
            </div>
            <div>
              <label className="block text-slate-600 mb-1">Measurement Source</label>
              <input placeholder="e.g. Radar level / Dipstick" value={editingStorage.inventoryMeasurementSource} onChange={(e) => setEditingStorage({ ...editingStorage, inventoryMeasurementSource: e.target.value })} className="w-full border border-slate-300 bg-white rounded px-2.5 py-1.5" />
            </div>
          </div>
          <div className="flex gap-2">
            <button type="submit" className="px-4 py-1.5 bg-teal-700 text-white rounded font-medium">Save Capacity Settings</button>
            <button type="button" onClick={() => setEditingStorage(null)} className="px-4 py-1.5 bg-white border border-slate-300 rounded">Cancel</button>
          </div>
        </form>
      )}

      {/* Storage Location Forecast Cards */}
      {forecasts.length === 0 ? (
        <EmptyState title="No Storage Units Configured" description="Configure storage locations in Inventory Ledger first." />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {forecasts.map((f: any) => {
            const badgeStatus =
              f.alertLevel === 'immediate_attention' || f.alertLevel === 'critical'
                ? 'critical'
                : f.alertLevel === 'warning' || f.alertLevel === 'stale_data'
                ? 'warning'
                : f.alertLevel === 'insufficient_data'
                ? 'unavailable'
                : 'confirmed';
            const badgeText =
              f.alertLevel === 'immediate_attention'
                ? 'Immediate attention'
                : f.alertLevel === 'stale_data'
                ? `Stale (${f.daysSinceLastMeasurement ?? '?'}d old)`
                : f.alertLevel === 'critical'
                ? `Critical (${f.daysRemaining}d left)`
                : f.alertLevel === 'warning'
                ? `Warning (${f.daysRemaining}d left)`
                : f.alertLevel === 'insufficient_data'
                ? 'Insufficient history'
                : f.forecastStatus === 'no_exhaustion_predicted'
                ? 'No exhaustion predicted'
                : `Normal (${f.daysRemaining}d left)`;

            const pctBar = f.occupancyPct != null ? Math.min(100, Math.max(0, f.occupancyPct)) : 0;
            const barColor =
              f.alertLevel === 'immediate_attention' || f.alertLevel === 'critical'
                ? 'bg-red-600'
                : f.alertLevel === 'warning' || f.alertLevel === 'stale_data'
                ? 'bg-amber-500'
                : 'bg-teal-600';

            return (
              <div key={f.storageId} className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-base font-semibold text-slate-900">{f.storageName}</h3>
                    <div className="text-xs text-slate-500">
                      {f.storageCode} · {f.storageType.replace(/_/g, ' ')} · Verified: {f.lastMeasurementDate || 'Unrecorded'}
                      {f.daysSinceLastMeasurement != null ? ` (${f.daysSinceLastMeasurement}d ago)` : ''} · Quality: <span className="capitalize font-medium text-slate-700">{f.forecastQualityStatus}</span>
                    </div>
                  </div>
                  <StatusLabel status={badgeStatus} text={badgeText} />
                </div>

                {/* Occupancy Bar */}
                <div>
                  <div className="flex justify-between text-xs text-slate-600 mb-1 font-mono-tabular">
                    <span>
                      Stock: {f.currentInventory ?? 'Missing'} / Usable Cap: {f.usableCapacity ?? 'Missing'} <UnitText text={f.inventoryUnit} />
                    </span>
                    <span>{f.occupancyPct != null ? `${f.occupancyPct}%` : '—'}</span>
                  </div>
                  <div className="w-full h-2.5 bg-slate-100 rounded overflow-hidden border border-slate-200">
                    <div className={`h-full ${barColor}`} style={{ width: `${pctBar}%` }} />
                  </div>
                </div>

                {f.isStale && f.remainingCapacity != null && f.remainingCapacity <= 0 && (
                  <AlertBanner
                    tone="critical"
                    title="Immediate physical verification required"
                    message={`Recorded inventory exceeds usable capacity, but the inventory measurement from ${f.lastMeasurementDate || 'an unknown date'} is stale. Do not treat this figure as a confirmed present physical condition or execute dispatch/handling without verification and human approval.`}
                  />
                )}

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 text-xs border-t border-slate-100">
                  <div>
                    <div className="text-slate-500">Available Cap.</div>
                    <div className="font-mono-tabular font-semibold text-slate-900">
                      {f.remainingCapacity != null ? <>{f.remainingCapacity} <UnitText text={f.inventoryUnit} /></> : '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Net Rate ({f.observedMovementDays}d obs)</div>
                    <div className="font-mono-tabular font-semibold text-slate-900">
                      {f.avgNetAccumulationPerDay != null ? `${f.avgNetAccumulationPerDay} /d` : 'Insufficient'}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Est. Days Left</div>
                    <div className="font-mono-tabular font-semibold text-slate-900">
                      {f.isStale
                        ? 'Verification req.'
                        : f.daysRemaining != null
                        ? `${f.daysRemaining} days`
                        : f.forecastStatus === 'no_exhaustion_predicted'
                        ? 'No exhaustion'
                        : 'Unavailable'}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Exhaustion Date</div>
                    <div className="font-mono-tabular font-semibold text-slate-900">
                      {f.isStale
                        ? 'Withheld (stale)'
                        : f.expectedExhaustionDate || 'Not predicted'}
                    </div>
                  </div>
                </div>

                {f.isStale && f.provisionalDaysRemaining != null && (
                  <div className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded p-2">
                    Provisional unverified trajectory only: {f.provisionalDaysRemaining} days ({f.provisionalExhaustionDate}) — physical verification required before relying on this date.
                  </div>
                )}

                {f.warnings?.length > 0 && (
                  <div className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded p-2">
                    {f.warnings.join(' ')}
                  </div>
                )}

                {f.missingInputs?.length > 0 && (
                  <div className="text-xs text-red-900 bg-red-50 border border-red-200 rounded p-2">
                    <span className="font-semibold">Missing information:</span> {f.missingInputs.join(' ')}
                  </div>
                )}

                <p className="text-xs text-slate-700">{f.recommendedAction}</p>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs">
                  <div className="flex items-center gap-3">
                    <button type="button" onClick={() => setProvenance(f.provenance)} className="text-teal-700 hover:underline font-medium">
                      Inspect Formula
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setVerifyingStorage({
                          id: f.storageId,
                          name: f.storageName,
                          unit: f.inventoryUnit,
                          measuredInventory: f.currentInventory != null ? String(f.currentInventory) : '',
                          measurementDate: data?.currentReportingDate || new Date().toISOString().slice(0, 10),
                          measurementSource: f.inventoryMeasurementSource || 'Physical level gauge / dipstick',
                          operatorName: 'ETP Shift Engineer',
                          remarks: '',
                        })
                      }
                      className="text-amber-800 hover:underline font-semibold"
                    >
                      Verify Physical Inventory
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setEditingStorage({
                          id: f.storageId,
                          name: f.storageName,
                          capacityValue: f.physicalCapacity != null ? String(f.physicalCapacity) : '',
                          usableCapacityValue: f.usableCapacity != null ? String(f.usableCapacity) : '',
                          safetyReserveValue: f.safetyReserve != null ? String(f.safetyReserve) : '',
                          lastMeasurementDate: f.lastMeasurementDate || '',
                          inventoryMeasurementSource: f.inventoryMeasurementSource || '',
                        })
                      }
                      className="text-slate-700 hover:underline font-medium"
                    >
                      Edit Capacity
                    </button>
                  </div>
                  {(f.alertLevel === 'warning' || f.alertLevel === 'critical' || f.alertLevel === 'immediate_attention' || f.alertLevel === 'stale_data') && (
                    <button
                      type="button"
                      onClick={() => handleTriggerRecommendation(f.storageId)}
                      className="px-2.5 py-1 bg-slate-900 text-white rounded font-medium hover:bg-slate-800"
                    >
                      Evaluate Handling Options
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Charts + Configurable Alert Settings */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <h2 className="text-base font-semibold text-slate-900 mb-3">Current Stock vs Remaining Usable Capacity</h2>
          {chartData.length === 0 ? (
            <div className="h-60 flex items-center justify-center text-sm text-slate-500">No storage units configured.</div>
          ) : (
            <div className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                  <YAxis tick={{ fontSize: 12 }} />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="currentInventory" name="Current Inventory" stackId="cap" fill="#0f766e" />
                  <Bar dataKey="remainingCapacity" name="Remaining Usable Capacity" stackId="cap" fill="#cbd5e1" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <form onSubmit={handleSaveSettings} className="bg-white border border-slate-200 rounded-lg p-5 space-y-3 text-sm">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Configurable Early-Warning &amp; Forecast Thresholds</h2>
            <p className="text-xs text-slate-500">Operational planning settings—configurable per plant without altering statutory consent rules.</p>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-slate-600 mb-1">Default Window (days)</label>
              <input type="number" min={1} max={365} required value={settingsForm.defaultWindowDays} onChange={(e) => setSettingsForm({ ...settingsForm, defaultWindowDays: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5 font-mono-tabular" />
            </div>
            <div>
              <label className="block text-slate-600 mb-1">Min Observed Days</label>
              <input type="number" min={1} max={90} required value={settingsForm.minObservedDays} onChange={(e) => setSettingsForm({ ...settingsForm, minObservedDays: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5 font-mono-tabular" />
            </div>
            <div>
              <label className="block text-slate-600 mb-1">Stale Inventory (days)</label>
              <input type="number" min={1} max={90} required value={settingsForm.staleMeasurementDays} onChange={(e) => setSettingsForm({ ...settingsForm, staleMeasurementDays: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5 font-mono-tabular" />
            </div>
            <div>
              <label className="block text-slate-600 mb-1">Warning Threshold (&le; days)</label>
              <input type="number" step="0.5" min={1} required value={settingsForm.warningDaysRemaining} onChange={(e) => setSettingsForm({ ...settingsForm, warningDaysRemaining: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5 font-mono-tabular" />
            </div>
            <div>
              <label className="block text-slate-600 mb-1">Critical Threshold (&le; days)</label>
              <input type="number" step="0.5" min={0.5} required value={settingsForm.criticalDaysRemaining} onChange={(e) => setSettingsForm({ ...settingsForm, criticalDaysRemaining: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5 font-mono-tabular" />
            </div>
            <div>
              <label className="block text-slate-600 mb-1">Configured By</label>
              <input required value={settingsForm.configuredBy} onChange={(e) => setSettingsForm({ ...settingsForm, configuredBy: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
            </div>
          </div>
          <button type="submit" className="px-4 py-2 text-sm font-medium text-white bg-slate-800 hover:bg-slate-900 rounded">
            Save Threshold Settings
          </button>
        </form>
      </div>

      {/* Alert History + Recent Movement History */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <h2 className="text-base font-semibold text-slate-900 mb-3">Storage Alert History &amp; Acknowledgement</h2>
          {alerts.length === 0 ? (
            <p className="text-sm text-slate-500">No warning or critical storage alerts generated yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <th className="text-left p-2">Date</th>
                    <th className="text-left p-2">Storage</th>
                    <th className="text-left p-2">Alert</th>
                    <th className="text-right p-2">Days Left</th>
                    <th className="text-right p-2">Ack</th>
                  </tr>
                </thead>
                <tbody>
                  {alerts.map((a: any) => (
                    <tr key={a.id} className="border-b border-slate-100">
                      <td className="p-2 font-mono-tabular">{a.alert_date}</td>
                      <td className="p-2 font-medium">{a.storage_name}</td>
                      <td className="p-2">
                        <StatusLabel
                          status={a.alert_level === 'warning' ? 'warning' : 'critical'}
                          text={a.alert_level.replace(/_/g, ' ')}
                        />
                      </td>
                      <td className="p-2 text-right font-mono-tabular">{a.days_remaining ?? '—'}</td>
                      <td className="p-2 text-right text-xs">
                        {a.acknowledged_by ? (
                          <span className="text-emerald-700 font-medium">{a.acknowledged_by}</span>
                        ) : (
                          <button type="button" onClick={() => handleAcknowledgeAlert(a.id)} className="text-teal-700 hover:underline font-medium">
                            Acknowledge
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <h2 className="text-base font-semibold text-slate-900 mb-3">Recent Storage Movements Used in Forecast</h2>
          {movements.length === 0 ? (
            <p className="text-sm text-slate-500">No movement events recorded.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <th className="text-left p-2">Date</th>
                    <th className="text-left p-2">Storage</th>
                    <th className="text-left p-2">Type</th>
                    <th className="text-right p-2">Qty</th>
                  </tr>
                </thead>
                <tbody>
                  {movements.slice(0, 15).map((m: any) => (
                    <tr key={m.id} className="border-b border-slate-100">
                      <td className="p-2 font-mono-tabular">{m.movement_date}</td>
                      <td className="p-2 font-medium">{m.storage_name}</td>
                      <td className="p-2 text-slate-600">{m.movement_type.replace(/_/g, ' ')}</td>
                      <td className="p-2 text-right font-mono-tabular">{m.quantity} <UnitText text={m.unit} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      <ProvenanceModal provenance={provenance} onClose={() => setProvenance(null)} />
    </div>
  );
}
