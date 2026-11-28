import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  LineChart,
  Line,
  Legend,
} from 'recharts';
import { apiFetch } from '../api/client';
import { usePlant } from '../context/PlantContext';
import { useAutomation } from '../context/AutomationContext';
import {
  AlertBanner,
  CalculationProvenanceData,
  LoadingBlock,
  MetricCard,
  PageHeader,
  ProvenanceModal,
  StatusLabel,
  UnitText,
} from '../components/ui';
import { ProcessFlowMap } from '../features/process-flow/ProcessFlowMap';
import { Intensity30DayChart } from '../components/Intensity30DayChart';

export function CommandCentrePage() {
  const { activePlantId, activePlant } = usePlant();
  const { isIntakeOpen } = useAutomation();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dashboard, setDashboard] = useState<any>(null);
  const [generation, setGeneration] = useState<any>(null);
  const [config, setConfig] = useState<any>(null);
  const [diagnostics, setDiagnostics] = useState<any[]>([]);
  const [provenance, setProvenance] = useState<CalculationProvenanceData | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    Promise.all([
      apiFetch(`/dashboard?plantId=${activePlantId}`),
      apiFetch(`/generation?plantId=${activePlantId}&includeProvisional=true`),
      apiFetch(`/configurations?plantId=${activePlantId}`),
      apiFetch(`/handling-diagnostics?plantId=${activePlantId}`),
    ])
      .then(([dash, gen, cfg, diag]) => {
        if (!active) return;
        setDashboard(dash);
        setGeneration(gen);
        setConfig(cfg);
        setDiagnostics(diag.findings || []);
      })
      .catch((err) => {
        if (active) setError(err.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [activePlantId]);

  if (loading) return <LoadingBlock label="Loading ETP Command Centre from SQLite database..." />;
  if (error) return <AlertBanner tone="critical" title="Failed to load dashboard" message={error} />;

  const latestOp = dashboard?.latestOperatingDay;
  const dailySummaries = generation?.dailySummaries || [];
  const latestGenDay = dailySummaries[dailySummaries.length - 1];
  const latestMoisture = dashboard?.latestLab?.find((l: any) => l.parameter_name.toLowerCase().includes('moisture'));
  const latestTs = dashboard?.latestLab?.find((l: any) => l.parameter_name.toLowerCase().includes('total solids'));
  const latestPh = dashboard?.latestLab?.find((l: any) => l.parameter_name.toLowerCase() === 'ph');
  const latestSettling = dashboard?.latestLab?.find((l: any) => l.parameter_name.toLowerCase().includes('settled'));

  const compliancePendingCount =
    dashboard?.complianceCounts?.reduce(
      (acc: number, c: any) => (c.status !== 'verified' && c.status !== 'not_applicable' ? acc + c.count : acc),
      0
    ) || 0;

  const totalOpenHandling =
    dashboard?.openIssuesByStage?.reduce((acc: number, i: any) => acc + i.count, 0) || 0;

  const chartData = dailySummaries.map((d: any) => ({
    date: d.recordDate,
    wastewaterM3: d.wastewaterTreatedM3,
    confirmedSludgeM3: d.confirmedGeneratedM3 ?? Number((d.confirmedGeneratedL / 1000).toFixed(3)),
    provisionalDafM3: d.provisionalGeneratedM3 ?? Number((d.provisionalGeneratedL / 1000).toFixed(3)),
    mbrTransferM3: d.transferredM3 ?? Number((d.transferredL / 1000).toFixed(3)),
    intensityM3M3: d.wetVolumeIntensity?.outputValue ?? null,
  }));

  return (
    <div className="space-y-6">
      <PageHeader
        title="ETP Command Centre"
        subtitle={`${activePlant?.industry_name || 'Plant'} · ${activePlant?.location || ''} · Design ${activePlant?.design_capacity_kld || '—'} KLD${
          activePlant?.planned_expansion_kld ? ` (${activePlant.planned_expansion_kld} KLD expansion ref.)` : ''
        }`}
        action={
          <div className="flex items-center gap-2">
            <Link
              to="/reports"
              className="px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50 whitespace-nowrap"
            >
              Export Reports
            </Link>
            <Link
              to="/generation"
              className="px-3.5 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded whitespace-nowrap"
            >
              Sludge Generation
            </Link>
          </div>
        }
      />

      {/* Critical Verification & Compliance Notices */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {dashboard?.verifiedConsentDocsCount === 0 && (
          <AlertBanner
            tone="warning"
            title="Plant-specific Consent Verification Pending"
            message="Plant-specific requirement pending verification — upload the current signed KSPCB document in Compliance Management. Generic statutes are not substituted as plant consent conditions."
          />
        )}
        {(latestOp?.pendingEventsCount > 0 || !latestTs) && (
          <AlertBanner
            tone="info"
            title="Provisional & Missing Baseline Measurements"
            message={`${latestOp?.pendingEventsCount || 0} sludge event(s) await classification verification. ${
              !latestTs ? 'Sludge moisture, TS%, and density are missing — dry-solids intensity is marked Insufficient data.' : ''
            }`}
          />
        )}
      </div>

      {/* Primary KPI Grid — Generation, Characterisation, Storage, Compliance */}
      <section aria-label="Operational Indicators">
        <div
          className={`grid grid-cols-1 sm:grid-cols-2 ${
            isIntakeOpen ? '2xl:grid-cols-4' : 'lg:grid-cols-4'
          } gap-4`}
        >
          <MetricCard
            label={`Wastewater Treated (${latestOp?.date || 'Latest'})`}
            value={latestOp ? latestOp.wastewaterTreatedM3 : null}
            unit="m³"
            meta={
              latestOp?.eqTankRemainingM3 != null
                ? `Eq. Tank inventory obs: ${latestOp.eqTankRemainingM3.toLocaleString()} m³ (separate)`
                : 'Measured flow total'
            }
            status={latestOp ? 'confirmed' : 'unavailable'}
          />
          <MetricCard
            label={`Recorded Sludge (${latestOp?.date || 'Latest'})`}
            value={
              latestGenDay
                ? Number(
                    (
                      (latestGenDay.confirmedGeneratedM3 ?? latestGenDay.confirmedGeneratedL / 1000) +
                      (latestGenDay.provisionalGeneratedM3 ?? latestGenDay.provisionalGeneratedL / 1000)
                    ).toFixed(3)
                  ).toLocaleString()
                : null
            }
            unit="m³"
            meta={
              (latestGenDay?.transferredM3 ?? latestGenDay?.transferredL / 1000) > 0
                ? `Excludes ${(latestGenDay.transferredM3 ?? Number((latestGenDay.transferredL / 1000).toFixed(3))).toLocaleString()} m³ MBR pit transfer`
                : 'Generation events only'
            }
            status={latestGenDay?.provisionalGeneratedL > 0 && latestGenDay?.confirmedGeneratedL === 0 ? 'provisional' : 'confirmed'}
            statusText={latestGenDay?.provisionalGeneratedL > 0 && latestGenDay?.confirmedGeneratedL === 0 ? 'Provisional DAF' : undefined}
          />
          <MetricCard
            label="Wet Sludge Volume Intensity"
            value={latestOp?.wetVolumeIntensity?.outputValue ?? null}
            unit="m³/m³"
            meta={`${latestOp?.wetVolumeIntensity?.method || 'Sludge generated'} · per m³ wastewater treated`}
            status={
              latestOp?.wetVolumeIntensity?.dataQualityStatus === 'confirmed'
                ? 'confirmed'
                : latestOp?.wetVolumeIntensity?.dataQualityStatus === 'provisional' ||
                  latestOp?.wetVolumeIntensity?.dataQualityStatus === 'estimated'
                ? 'provisional'
                : 'unavailable'
            }
            statusText={
              latestOp?.wetVolumeIntensity?.dataQualityStatus === 'estimated' ? 'Estimated' : undefined
            }
            onInspectProvenance={
              latestOp?.wetVolumeIntensity
                ? () => setProvenance(latestOp.wetVolumeIntensity)
                : undefined
            }
          />
          <MetricCard
            label="Dry-Solids Intensity"
            value={latestGenDay?.drySolidsIntensity?.outputValue ?? null}
            unit="kg DS/m³"
            meta={
              latestGenDay?.drySolidsIntensity?.missingInputs?.length
                ? `Missing: ${latestGenDay.drySolidsIntensity.missingInputs.join(', ')}`
                : 'Dry solids per m³ wastewater treated'
            }
            status={
              latestGenDay?.drySolidsIntensity?.dataQualityStatus === 'confirmed'
                ? 'confirmed'
                : latestGenDay?.drySolidsIntensity?.outputValue != null
                ? 'provisional'
                : 'unavailable'
            }
            statusText={
              latestGenDay?.drySolidsIntensity?.dataQualityStatus === 'estimated'
                ? 'Estimated'
                : latestGenDay?.drySolidsIntensity?.dataQualityStatus === 'provisional'
                ? 'Provisional'
                : undefined
            }
            onInspectProvenance={
              latestGenDay?.drySolidsIntensity
                ? () => setProvenance(latestGenDay.drySolidsIntensity)
                : undefined
            }
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mt-4">
          <MetricCard
            label="Latest Moisture / TS"
            value={latestMoisture ? `${latestMoisture.result_value}% / ${latestTs?.result_value ?? '—'}%` : null}
            meta={latestMoisture ? `Sampled ${latestMoisture.collection_date}` : 'No gravimetric moisture/TS lab report'}
            status={latestMoisture ? 'confirmed' : 'unavailable'}
          />
          <MetricCard
            label="Latest Settling Observation"
            value={latestSettling ? latestSettling.result_value : null}
            unit={latestSettling?.unit || 'mL/L'}
            meta={
              latestSettling?.verification_status === 'pending_verification'
                ? 'Duration & method unconfirmed (not SV30)'
                : `Sampled ${latestSettling?.collection_date}`
            }
            status={
              !latestSettling
                ? 'unavailable'
                : latestSettling.verification_status === 'pending_verification'
                ? 'pending'
                : 'confirmed'
            }
          />
          <MetricCard
            label="Latest pH & Open Handling Issues"
            value={latestPh ? `${latestPh.result_value} pH` : `${totalOpenHandling} open`}
            meta={`Open handling issues: ${totalOpenHandling} · Open storage defects: ${dashboard?.openStorageIssues || 0}`}
            status={totalOpenHandling > 0 || dashboard?.openStorageIssues > 0 ? 'warning' : 'confirmed'}
            statusText={totalOpenHandling > 0 ? 'Attention' : 'Normal'}
          />
          <MetricCard
            label="Compliance & Pending Dispatches"
            value={`${compliancePendingCount} tasks`}
            meta={`Pending dispatches: ${dashboard?.pendingDispatchesCount || 0} · Consent docs verified: ${dashboard?.verifiedConsentDocsCount || 0}`}
            status={compliancePendingCount > 0 || dashboard?.verifiedConsentDocsCount === 0 ? 'pending' : 'confirmed'}
            statusText="Pending evidence"
          />
        </div>
      </section>

      {/* Dynamic Process Flow Visualisation */}
      <ProcessFlowMap
        stages={config?.stages || []}
        connections={config?.connections || []}
        streams={config?.streams || []}
      />

      {/* 30-Day Daily Sludge Generation Intensity Line Graph */}
      <Intensity30DayChart dailySummaries={dailySummaries} />

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                <UnitText text="Daily Sludge Recorded vs Transfers (m³)" />
              </h2>
              <p className="text-sm text-slate-500">Transfers (MBR to pit) are plotted separately and never added to confirmed generation.</p>
            </div>
          </div>
          {chartData.length === 0 ? (
            <div className="h-64 flex items-center justify-center text-sm text-slate-500">Insufficient operating records</div>
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="date" tick={{ fontSize: 12, fill: '#475569' }} />
                  <YAxis tick={{ fontSize: 12, fill: '#475569' }} />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="confirmedSludgeM3" name="Confirmed Gen (m³)" fill="#0f766e" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="provisionalDafM3" name="Provisional DAF (m³)" fill="#d97706" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="mbrTransferM3" name="MBR Transfer to Pit (m³)" fill="#64748b" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                <UnitText text="Wastewater Volume (m³) & Intensity (m³/m³)" />
              </h2>
              <p className="text-sm text-slate-500">Derived from daily wastewater records and eligible generation events.</p>
            </div>
          </div>
          {chartData.length === 0 ? (
            <div className="h-64 flex items-center justify-center text-sm text-slate-500">Insufficient operating records</div>
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="date" tick={{ fontSize: 12, fill: '#475569' }} />
                  <YAxis yAxisId="left" domain={[0, (max: number) => Math.ceil((max || 200) * 1.18)]} tick={{ fontSize: 12, fill: '#475569' }} />
                  <YAxis yAxisId="right" orientation="right" domain={[0, (max: number) => Number(((max || 0.05) * 1.25).toFixed(4))]} tick={{ fontSize: 12, fill: '#0f766e' }} />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Line yAxisId="left" type="monotone" dataKey="wastewaterM3" name="Wastewater (m³)" stroke="#1e293b" strokeWidth={2} />
                  <Line yAxisId="right" type="monotone" dataKey="intensityM3M3" name="Wet Volume Intensity (m³/m³)" stroke="#0f766e" strokeWidth={2} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Storage Overview & Rule-Based Diagnostics */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3 mb-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Storage Occupancy &amp; Days Remaining Forecast</h2>
              {dashboard?.storageForecastMeta && (
                <div className="text-xs text-slate-500 mt-0.5">
                  Reporting date: <span className="font-mono-tabular font-medium text-slate-700">{dashboard.storageForecastMeta.referenceDate}</span> ({dashboard.storageForecastMeta.plantTimezone}) · Window: {dashboard.storageForecastMeta.windowStartDate} to {dashboard.storageForecastMeta.windowEndDate}
                  <span className="ml-1 font-medium">
                    {dashboard.storageForecastMeta.isHistoricalForecast ? '· Historical reconstruction mode' : '· Current forecast mode'}
                  </span>
                </div>
              )}
            </div>
            <div className="flex items-center gap-3 text-sm">
              <Link to="/storage-forecast" className="font-medium text-teal-700 hover:text-teal-900">
                Forecast &amp; Verify
              </Link>
              <Link to="/inventory" className="font-medium text-slate-600 hover:text-slate-900">
                Inventory Ledger
              </Link>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-slate-500 border-b border-slate-200 text-xs">
                  <th className="text-left py-2 font-medium">Unit &amp; Last Verified</th>
                  <th className="text-right py-2 font-medium">Stock / Usable (Avail.)</th>
                  <th className="text-right py-2 font-medium">Days Left</th>
                  <th className="text-left py-2 pl-3 font-medium">Quality &amp; Alert</th>
                </tr>
              </thead>
              <tbody>
                {(dashboard?.storageForecasts || []).map((st: any) => (
                  <tr key={st.storageId} className="border-b border-slate-100">
                    <td className="py-2.5">
                      <div className="font-medium text-slate-900">{st.storageName}</div>
                      <div className="text-xs text-slate-500 font-mono-tabular">
                        Verified: {st.lastMeasurementDate || 'Unrecorded'}
                        {st.daysSinceLastMeasurement != null ? ` (${st.daysSinceLastMeasurement}d ago)` : ''}
                      </div>
                    </td>
                    <td className="py-2.5 text-right font-mono-tabular text-slate-700">
                      <div>
                        {st.currentInventory ?? '—'} / {st.usableCapacity ?? 'Unconfirmed'}{' '}
                        <UnitText text={st.inventoryUnit} />
                        {st.occupancyPct != null && <span className="text-xs text-slate-500"> ({st.occupancyPct}%)</span>}
                      </div>
                      {st.remainingCapacity != null && (
                        <div className="text-xs text-slate-500">
                          Avail: {st.remainingCapacity} <UnitText text={st.inventoryUnit} />
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 text-right font-mono-tabular text-slate-900">
                      {st.isStale ? (
                        <span className="text-xs text-amber-800 font-sans">Verify level</span>
                      ) : st.daysRemaining != null ? (
                        <>
                          <div>{st.daysRemaining} d</div>
                          {st.expectedExhaustionDate && (
                            <div className="text-[11px] text-slate-500">{st.expectedExhaustionDate}</div>
                          )}
                        </>
                      ) : st.forecastStatus === 'no_exhaustion_predicted' ? (
                        'No exhaustion'
                      ) : (
                        'Insufficient'
                      )}
                    </td>
                    <td className="py-2.5 pl-3 space-y-1">
                      <StatusLabel
                        status={
                          st.alertLevel === 'critical' || st.alertLevel === 'immediate_attention'
                            ? 'critical'
                            : st.alertLevel === 'warning' || st.alertLevel === 'stale_data'
                            ? 'warning'
                            : st.alertLevel === 'insufficient_data'
                            ? 'unavailable'
                            : 'confirmed'
                        }
                        text={st.alertLevel.replace(/_/g, ' ')}
                      />
                      <div className="text-[11px] text-slate-500 capitalize">
                        Quality: {st.forecastQualityStatus || 'unavailable'}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between border-b border-slate-200 pb-3 mb-3">
            <h2 className="text-base font-semibold text-slate-900">Operational Investigation Findings</h2>
            <Link to="/handling" className="text-sm font-medium text-teal-700 hover:text-teal-900">
              Open Handling Module
            </Link>
          </div>
          {diagnostics.length === 0 ? (
            <p className="text-sm text-slate-500 py-4">No rule-based anomalies triggered on available data.</p>
          ) : (
            <div className="space-y-3">
              {diagnostics.slice(0, 3).map((d) => (
                <div key={d.ruleId} className="border border-slate-200 rounded p-3 bg-slate-50/70">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-900">{d.title}</span>
                    <StatusLabel status={d.severity === 'critical' ? 'critical' : 'warning'} text={d.stage} />
                  </div>
                  <p className="text-sm text-slate-600 mt-1">{d.observed}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Module 4 Integration: Chemical Summary, Handling Recommendation & Technology Cost Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <div className="flex items-center justify-between border-b border-slate-200 pb-2">
            <h2 className="text-base font-semibold text-slate-900">Daily Chemical Summary</h2>
            <Link to="/chemicals" className="text-sm font-medium text-teal-700 hover:text-teal-900">
              Open Chemicals
            </Link>
          </div>
          {dashboard?.chemicalSummary?.latestDay ? (
            <div className="space-y-2.5 text-sm">
              <div className="flex justify-between">
                <span className="text-slate-600">Latest Operating Date</span>
                <span className="font-mono-tabular font-semibold">{dashboard.chemicalSummary.latestDay.date}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Combined Chemical Mass</span>
                <span className="font-mono-tabular font-semibold">
                  {dashboard.chemicalSummary.latestDay.combinedChemicalMassKg ?? dashboard.chemicalSummary.latestDay.totalMassKg} kg
                  {dashboard.chemicalSummary.latestDay.totalVolumeL > 0
                    ? ` + ${dashboard.chemicalSummary.latestDay.totalVolumeL} L`
                    : ''}
                </span>
              </div>
              <div className="border-t border-slate-100 pt-2 space-y-1">
                <div className="text-xs font-medium text-slate-500">Chemical-wise Doses (Never Averaged Across Products)</div>
                {(dashboard.chemicalSummary.latestDay.chemicalDoses || []).map((cd: any) => (
                  <div key={`${cd.chemicalName}-${cd.category}`} className="flex items-center justify-between text-xs">
                    <span className="text-slate-800 font-medium">{cd.chemicalName}</span>
                    <span className="font-mono-tabular text-slate-700">
                      {cd.productDoseMgL != null
                        ? `${cd.productDoseMgL} mg/L${cd.activeDoseMgL != null ? ` (${cd.activeDoseMgL} active)` : ''}`
                        : cd.statusMessage || 'Dose unavailable'}
                    </span>
                  </div>
                ))}
              </div>
              <div className="flex justify-between border-t border-slate-100 pt-2">
                <span className="text-slate-600">Recorded Chemical Spend</span>
                <span className="font-mono-tabular">
                  {dashboard.chemicalSummary.totalPricedCostInr != null
                    ? `₹${dashboard.chemicalSummary.totalPricedCostInr.toLocaleString()}`
                    : 'No unit prices entered'}
                </span>
              </div>
              {dashboard.chemicalSummary.pendingReconciliationsCount > 0 && (
                <div className="text-xs text-amber-800">
                  {dashboard.chemicalSummary.pendingReconciliationsCount} stock reconciliation(s) pending review.
                </div>
              )}
              {(dashboard.chemicalSummary.reconciliations || []).filter((r: any) =>
                r.reconciliation_status === 'discrepancy_review_required' ||
                r.reconciliation_status === 'unavailable_missing_stock' ||
                r.reconciliation_status === 'unavailable_unit_mismatch'
              ).slice(0, 3).map((r: any) => (
                <div key={`${r.reconciliation_date}-${r.chemical_name}`} className="text-xs border-t border-slate-100 pt-2 text-slate-700">
                  <div className="font-medium">{r.chemical_name}: {r.reconciliation_status.replace(/_/g, ' ')}</div>
                  {r.calculated_consumption_qty != null && r.manual_consumption_qty != null && (
                    <div>
                      Calculated {r.calculated_consumption_qty} {r.stock_unit} · Manual {r.manual_consumption_qty} {r.stock_unit}
                      {r.discrepancy_qty != null ? ` · Difference ${r.discrepancy_qty} ${r.stock_unit}` : ''}
                    </div>
                  )}
                  <div>Period {r.period_start} to {r.period_end}</div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-slate-500">
              No daily chemical consumption logs recorded yet. Log coagulant, flocculant, or pH reagents to track mg/L dose.
            </p>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <div className="flex items-center justify-between border-b border-slate-200 pb-2">
            <h2 className="text-base font-semibold text-slate-900">Recommended Handling Action</h2>
            <Link to="/recommendations" className="text-sm font-medium text-teal-700 hover:text-teal-900">
              View Evaluation
            </Link>
          </div>
          {dashboard?.handlingRecommendation?.evaluation ? (
            <div className="space-y-2 text-sm">
              <div className="flex items-center justify-between gap-2">
                <StatusLabel
                  status={
                    dashboard.handlingRecommendation.evaluation.recommendationStatus === 'recommended'
                      ? 'confirmed'
                      : dashboard.handlingRecommendation.evaluation.recommendationStatus === 'pending_verification'
                      ? 'warning'
                      : 'unavailable'
                  }
                  text={
                    dashboard.handlingRecommendation.evaluation.recommendationStatus === 'recommended'
                      ? 'Verified Option'
                      : dashboard.handlingRecommendation.evaluation.recommendationStatus === 'pending_verification'
                      ? 'Pending Verification'
                      : 'Evidence Required'
                  }
                />
                <span className="text-xs text-slate-500 capitalize">
                  Urgency: {dashboard.handlingRecommendation.evaluation.actionUrgency.replace(/_/g, ' ')}
                </span>
              </div>
              <div className="font-semibold text-slate-900">
                {dashboard.handlingRecommendation.evaluation.headlineMessage}
              </div>
              {dashboard.handlingRecommendation.latestSaved && (
                <div className="text-xs text-slate-600">
                  Operator Gate: <span className="font-medium capitalize">{dashboard.handlingRecommendation.latestSaved.approval_status.replace(/_/g, ' ')}</span>
                </div>
              )}
              <p className="text-xs text-slate-600">
                {dashboard.handlingRecommendation.evaluation.recommendedReason}
              </p>
              {dashboard.handlingRecommendation.evaluation.recommendationStatus === 'pending_verification' && (
                <Link to="/storage-forecast" className="inline-block text-xs font-medium text-teal-700 hover:underline">
                  Verify Physical Inventory Now &rarr;
                </Link>
              )}
            </div>
          ) : (
            <p className="text-sm text-slate-500">Run technology &amp; compliance evaluation to inspect eligible options.</p>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <div className="flex items-center justify-between border-b border-slate-200 pb-2">
            <h2 className="text-base font-semibold text-slate-900">Technology Cost Comparison</h2>
            <Link to="/technology" className="text-sm font-medium text-teal-700 hover:text-teal-900">
              Tech &amp; Cost Matrix
            </Link>
          </div>
          <div className="space-y-2 text-sm">
            <div className="flex justify-between">
              <span className="text-slate-600">Evaluated / Qualified</span>
              <span className="font-mono-tabular font-semibold">
                {dashboard?.technologyCostSummary?.evaluatedCount ?? 0} /{' '}
                {dashboard?.technologyCostSummary?.qualifiedCount ?? 0}
              </span>
            </div>
            {dashboard?.technologyCostSummary?.lowestCostOption ? (
              <>
                <div className="flex justify-between">
                  <span className="text-slate-600">Lowest Verified Cost/t DS</span>
                  <span className="font-mono-tabular font-semibold text-emerald-700">
                    ₹{dashboard.technologyCostSummary.lowestCostOption.costPerTonneDsInr?.toLocaleString()}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600">Option / Separate CAPEX</span>
                  <span className="font-mono-tabular">
                    {dashboard.technologyCostSummary.lowestCostOption.techName} (₹
                    {dashboard.technologyCostSummary.lowestCostOption.totalCapexInr?.toLocaleString()})
                  </span>
                </div>
              </>
            ) : (
              <p className="text-xs text-slate-500">
                Verified CAPEX, annual OPEX/tonne DS, and compliance checks are required before ranking the lowest-cost option.
              </p>
            )}
          </div>
        </div>
      </div>

      <ProvenanceModal provenance={provenance} onClose={() => setProvenance(null)} />
    </div>
  );
}
