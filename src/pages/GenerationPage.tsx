import React, { useEffect, useState } from 'react';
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
import { AutomationSubmitResult, useAutomation, useAutomationFormBridge } from '../context/AutomationContext';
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

const EVENT_TYPE_OPTIONS = [
  { value: 'newly_generated_sludge', label: '1. Newly generated sludge (Confirmed)' },
  { value: 'provisional_generation', label: '1b. Provisional generation (Pending confirmation)' },
  { value: 'withdrawn_from_tank', label: '2. Sludge withdrawn from process tank' },
  { value: 'transferred_between_units', label: '3. Sludge transferred between treatment units' },
  { value: 'transferred_to_storage', label: '4. Sludge transferred to storage pit/tank' },
  { value: 'added_to_storage', label: '5. Sludge added to storage inventory' },
  { value: 'removed_from_storage', label: '6. Sludge removed from storage' },
  { value: 'dispatched_for_transport', label: '7. Sludge dispatched for transport' },
  { value: 'received_at_destination', label: '8. Sludge received at destination' },
  { value: 'inventory_measurement', label: '9. Inventory measurement (Stock reading)' },
  { value: 'pending_verification', label: '10. Event classification pending verification' },
];

export function GenerationPage() {
  const { activePlantId } = usePlant();
  const { isIntakeOpen } = useAutomation();
  const [loading, setLoading] = useState(true);
  const [genData, setGenData] = useState<any>(null);
  const [events, setEvents] = useState<any[]>([]);
  const [streams, setStreams] = useState<any[]>([]);
  const [stages, setStages] = useState<any[]>([]);
  const [includeProvisional, setIncludeProvisional] = useState(true);
  const [includeMbrScenario, setIncludeMbrScenario] = useState(false);
  const [provenance, setProvenance] = useState<CalculationProvenanceData | null>(null);
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'critical'; msg: string } | null>(null);

  const [wwMode, setWwMode] = useState<'volume' | 'mass'>('volume');
  const [wwForm, setWwForm] = useState({
    recordDate: '2026-11-09',
    wastewaterTreated: '',
    wastewaterUnit: 'L',
    wastewaterMassKg: '',
    wastewaterDensityKgM3: '',
    assumedWastewaterDensityKgM3: '',
    influentFlow: '',
    effluentFlow: '',
    assumeEqualFlow: false,
    equalFlowReason: '',
    equalFlowSource: '',
    influentTssMgL: '',
    effluentTssMgL: '',
    eqTankRemainingValue: '',
    instrumentRef: '',
    operatorName: 'ETP Shift Engineer',
    remarks: '',
  });

  const [evForm, setEvForm] = useState({
    eventDate: '2026-11-09',
    streamId: '',
    sourceStageId: '',
    destinationStageId: '',
    eventType: 'newly_generated_sludge',
    quantity: '',
    unit: 'L',
    massKg: '',
    sludgeDensityKgM3: '',
    densityUnit: 'kg/m3',
    densitySourceType: 'measured',
    densityAssumptionSource: '',
    measurementMethod: '',
    operatorName: 'ETP Shift Engineer',
    verificationStatus: 'confirmed',
    remarks: '',
  });

  const [densityForm, setDensityForm] = useState({
    streamId: '',
    densityKgM3: '',
    sourceReference: '',
    approvedBy: 'ETP Process Engineer',
    effectiveFrom: '2026-11-01',
  });

  const [overrideForm, setOverrideForm] = useState({
    reportingPeriod: '2026-11-07',
    overrideScope: 'stream' as 'stream' | 'plant_wide',
    streamId: '',
    labResultId: '',
    reason: '',
    overriddenBy: 'ETP Process Engineer',
    approvedException: false,
    approvedBy: '',
    exceptionJustification: '',
    explicitPlantWideApplicability: false,
    explicitApplicabilityNote: '',
    applicableStreamIds: [] as number[],
  });

  const loadData = async () => {
    setLoading(true);
    try {
      const [gen, ev, cfg] = await Promise.all([
        apiFetch(`/generation?plantId=${activePlantId}&includeProvisional=${includeProvisional}&includeMbrScenario=${includeMbrScenario}`),
        apiFetch(`/sludge-events?plantId=${activePlantId}`),
        apiFetch(`/configurations?plantId=${activePlantId}`),
      ]);
      setGenData(gen);
      setEvents(ev.events || []);
      setStreams(cfg.streams || []);
      setStages((cfg.stages || []).filter((s: any) => s.is_active === 1));
      if (cfg.streams?.length > 0 && !densityForm.streamId) {
        setDensityForm((d) => ({ ...d, streamId: String(cfg.streams[0].id) }));
      }
      if (gen.validTotalSolidsResults?.length > 0 && !overrideForm.labResultId) {
        setOverrideForm((o) => ({ ...o, labResultId: String(gen.validTotalSolidsResults[0].result_id) }));
      }
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePlantId, includeProvisional, includeMbrScenario]);

  const submitWwRecord = async (): Promise<AutomationSubmitResult> => {
    setFeedback(null);
    try {
      const isMassMode = wwMode === 'mass' && !wwForm.wastewaterTreated;
      await apiFetch('/daily-operations', {
        method: 'POST',
        body: JSON.stringify({
          plantId: activePlantId,
          recordDate: wwForm.recordDate,
          wastewaterTreated: !isMassMode && wwForm.wastewaterTreated ? Number(wwForm.wastewaterTreated) : null,
          wastewaterUnit: wwForm.wastewaterUnit,
          wastewaterMassKg: wwForm.wastewaterMassKg ? Number(wwForm.wastewaterMassKg) : null,
          influentFlow: wwForm.influentFlow ? Number(wwForm.influentFlow) : null,
          effluentFlow: wwForm.effluentFlow ? Number(wwForm.effluentFlow) : null,
          assumeEqualFlow: wwForm.assumeEqualFlow,
          equalFlowReason: wwForm.assumeEqualFlow ? wwForm.equalFlowReason || null : null,
          equalFlowSource: wwForm.assumeEqualFlow ? wwForm.equalFlowSource || null : null,
          influentTssMgL: wwForm.influentTssMgL ? Number(wwForm.influentTssMgL) : null,
          effluentTssMgL: wwForm.effluentTssMgL ? Number(wwForm.effluentTssMgL) : null,
          wastewaterDensityKgM3: wwForm.wastewaterDensityKgM3 ? Number(wwForm.wastewaterDensityKgM3) : null,
          assumedWastewaterDensityKgM3: wwForm.assumedWastewaterDensityKgM3 ? Number(wwForm.assumedWastewaterDensityKgM3) : null,
          eqTankRemainingValue: wwForm.eqTankRemainingValue ? Number(wwForm.eqTankRemainingValue) : null,
          instrumentRef: wwForm.instrumentRef || null,
          operatorName: wwForm.operatorName,
          remarks: wwForm.remarks || null,
        }),
      });
      setWwForm((prev) => ({
        ...prev,
        wastewaterTreated: '',
        wastewaterMassKg: '',
        influentFlow: '',
        effluentFlow: '',
        assumeEqualFlow: false,
        equalFlowReason: '',
        equalFlowSource: '',
        remarks: '',
      }));
      await loadData();
      const message = 'Daily wastewater operating record saved and intensity metrics recalculated.';
      setFeedback({ tone: 'success', msg: message });
      return { ok: true, message };
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
      return { ok: false, conflict: err.status === 409, message: err.message };
    }
  };

  const handleSaveWw = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitWwRecord();
  };

  const submitEventRecord = async (): Promise<AutomationSubmitResult> => {
    setFeedback(null);
    try {
      const hasDensity = Boolean(evForm.sludgeDensityKgM3);
      await apiFetch('/sludge-events', {
        method: 'POST',
        body: JSON.stringify({
          plantId: activePlantId,
          eventDate: evForm.eventDate,
          streamId: evForm.streamId ? Number(evForm.streamId) : null,
          sourceStageId: evForm.sourceStageId ? Number(evForm.sourceStageId) : null,
          destinationStageId: evForm.destinationStageId ? Number(evForm.destinationStageId) : null,
          eventType: evForm.eventType,
          quantity: Number(evForm.quantity),
          unit: evForm.unit,
          massKg: evForm.massKg ? Number(evForm.massKg) : null,
          sludgeDensityKgM3: hasDensity ? Number(evForm.sludgeDensityKgM3) : null,
          densityUnit: evForm.densityUnit,
          densitySourceType: hasDensity ? evForm.densitySourceType : 'unspecified',
          densityVerificationStatus: hasDensity
            ? evForm.densitySourceType === 'approved_assumption'
              ? 'approved_assumption'
              : 'confirmed'
            : 'unverified',
          densityAssumptionSource:
            hasDensity && evForm.densitySourceType === 'approved_assumption' ? evForm.densityAssumptionSource || null : null,
          measurementMethod: evForm.measurementMethod || null,
          operatorName: evForm.operatorName,
          verificationStatus: evForm.verificationStatus,
          remarks: evForm.remarks || null,
        }),
      });
      setEvForm((prev) => ({ ...prev, quantity: '', massKg: '', remarks: '' }));
      await loadData();
      const message = 'Sludge event recorded with classification provenance.';
      setFeedback({ tone: 'success', msg: message });
      return { ok: true, message };
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
      return { ok: false, conflict: err.status === 409, message: err.message };
    }
  };

  const handleSaveEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitEventRecord();
  };

  useAutomationFormBridge('wastewater', {
    setField: (fieldId, val) => {
      const s = String(val);
      setWwForm((prev) => {
        if (fieldId === 'ww-date') return { ...prev, recordDate: s };
        if (fieldId === 'ww-vol') return { ...prev, wastewaterTreated: s };
        if (fieldId === 'ww-unit') return { ...prev, wastewaterUnit: s };
        if (fieldId === 'ww-in-tss') return { ...prev, influentTssMgL: s };
        if (fieldId === 'ww-out-tss') return { ...prev, effluentTssMgL: s };
        if (fieldId === 'ww-eq') return { ...prev, eqTankRemainingValue: s };
        if (fieldId === 'ww-dens') return { ...prev, wastewaterDensityKgM3: s };
        return prev;
      });
    },
    submit: submitWwRecord,
  });

  useAutomationFormBridge('sludge_event', {
    setField: (fieldId, val) => {
      const s = String(val);
      setEvForm((prev) => {
        if (fieldId === 'ev-date') return { ...prev, eventDate: s };
        if (fieldId === 'ev-type') {
          return {
            ...prev,
            eventType: s,
            verificationStatus:
              s === 'provisional_generation' || s === 'pending_verification'
                ? 'pending_verification'
                : 'confirmed',
          };
        }
        if (fieldId === 'ev-stream') return { ...prev, streamId: s };
        if (fieldId === 'ev-qty') return { ...prev, quantity: s };
        if (fieldId === 'ev-unit') return { ...prev, unit: s };
        if (fieldId === 'ev-src') return { ...prev, sourceStageId: s };
        if (fieldId === 'ev-dst') return { ...prev, destinationStageId: s };
        if (fieldId === 'ev-mass') return { ...prev, massKg: s };
        if (fieldId === 'ev-dens') return { ...prev, sludgeDensityKgM3: s };
        return prev;
      });
    },
    submit: submitEventRecord,
  });

  const handleConfirmProvisional = async (eventId: number) => {
    setFeedback(null);
    try {
      await apiFetch(`/sludge-events/${eventId}`, {
        method: 'PUT',
        body: JSON.stringify({
          eventType: 'newly_generated_sludge',
          verificationStatus: 'confirmed',
          reason: 'Confirmed by ETP Engineer as newly generated sludge',
        }),
      });
      await loadData();
      setFeedback({ tone: 'success', msg: 'Event verified and promoted to confirmed sludge generation.' });
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    }
  };

  const handleSaveDensityAssumption = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiFetch('/density-assumptions', {
        method: 'POST',
        body: JSON.stringify({
          plantId: activePlantId,
          streamId: Number(densityForm.streamId),
          densityKgM3: Number(densityForm.densityKgM3),
          sourceReference: densityForm.sourceReference,
          approvedBy: densityForm.approvedBy,
          effectiveFrom: densityForm.effectiveFrom,
        }),
      });
      setDensityForm((prev) => ({ ...prev, densityKgM3: '', sourceReference: '' }));
      await loadData();
      setFeedback({ tone: 'success', msg: 'Approved stream sludge density assumption saved and tagged as estimated.' });
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    }
  };

  const handleSaveTsOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiFetch('/generation/ts-override', {
        method: 'POST',
        body: JSON.stringify({
          plantId: activePlantId,
          reportingPeriod: overrideForm.reportingPeriod,
          overrideScope: overrideForm.overrideScope,
          streamId: overrideForm.overrideScope === 'stream' && overrideForm.streamId ? Number(overrideForm.streamId) : null,
          labResultId: Number(overrideForm.labResultId),
          reason: overrideForm.reason,
          overriddenBy: overrideForm.overriddenBy,
          approvedException: overrideForm.approvedException,
          approvedBy: overrideForm.approvedBy || null,
          exceptionJustification: overrideForm.exceptionJustification || null,
          explicitPlantWideApplicability: overrideForm.overrideScope === 'plant_wide' && overrideForm.explicitPlantWideApplicability,
          explicitApplicabilityNote: overrideForm.overrideScope === 'plant_wide' ? overrideForm.explicitApplicabilityNote || null : null,
          applicableStreamIds: overrideForm.overrideScope === 'plant_wide' ? overrideForm.applicableStreamIds : null,
        }),
      });
      setOverrideForm((prev) => ({
        ...prev,
        reason: '',
        exceptionJustification: '',
        explicitApplicabilityNote: '',
      }));
      await loadData();
      setFeedback({ tone: 'success', msg: 'Auditable TS% sample override saved and dry-solids intensity recalculated.' });
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    }
  };

  const handleDeactivateOverride = async (id: number) => {
    setFeedback(null);
    try {
      await apiFetch(`/generation/ts-override/${id}`, { method: 'DELETE' });
      await loadData();
      setFeedback({ tone: 'success', msg: 'TS% sample override deactivated.' });
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    }
  };

  if (loading && !genData) return <LoadingBlock label="Calculating sludge generation intensity metrics..." />;

  const summaries = genData?.dailySummaries || [];
  const latestDay = summaries[summaries.length - 1];
  const streamBreakdown = genData?.streamBreakdown || [];
  const pendingVerifications = genData?.pendingVerifications || [];
  const densityAssumptions = genData?.densityAssumptions || [];
  const tsOverrides = genData?.tsOverrides || [];
  const validTsResults = genData?.validTotalSolidsResults || [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Sludge Generation Monitoring"
        subtitle="Track daily wastewater treated (Option A volume or Option B mass+density), isolate newly generated sludge from transfers, and compute volumetric, mass, dry-solids, and TSS mass-balance indicators."
      />

      {feedback && (
        <AlertBanner
          tone={feedback.tone === 'success' ? 'success' : 'critical'}
          title={feedback.tone === 'success' ? 'Saved' : 'Validation / Save Error'}
          message={feedback.msg}
        />
      )}

      {/* Calculation Scenario Controls */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="text-sm text-slate-700">
          <span className="font-semibold text-slate-900">Generation Calculation Basis: </span>
          <span>Confirmed newly generated events are always included. Transfers and inventory readings are excluded by default.</span>
        </div>
        <div className="flex flex-wrap items-center gap-4 text-sm">
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={includeProvisional}
              onChange={(e) => setIncludeProvisional(e.target.checked)}
              className="rounded border-slate-300 text-teal-700"
            />
            <span>Include provisional DAF records (labelled provisional)</span>
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={includeMbrScenario}
              onChange={(e) => setIncludeMbrScenario(e.target.checked)}
              className="rounded border-slate-300 text-amber-700"
            />
            <span>Scenario: treat MBR stream transfer as same-day generation</span>
          </label>
        </div>
      </div>

      {/* 4 Generation Metrics Row */}
      <div
        className={`grid grid-cols-1 sm:grid-cols-2 ${
          isIntakeOpen ? '2xl:grid-cols-4' : 'lg:grid-cols-4'
        } gap-4`}
      >
        <MetricCard
          label={`Metric A · Wet Volume Intensity (${latestDay?.recordDate || '—'})`}
          value={latestDay?.wetVolumeIntensity?.outputValue ?? null}
          unit="m³/m³"
          meta={
            latestDay?.wetVolumeIntensity?.equivalentLPerM3 != null
              ? `${latestDay.wetVolumeIntensity.equivalentLPerM3} L/m³ · ${latestDay.wetVolumeIntensity.method}`
              : `${latestDay?.wetVolumeIntensity?.method || 'Unavailable'} · per m³ wastewater`
          }
          status={
            latestDay?.wetVolumeIntensity?.dataQualityStatus === 'confirmed'
              ? 'confirmed'
              : latestDay?.wetVolumeIntensity?.dataQualityStatus === 'provisional' ||
                latestDay?.wetVolumeIntensity?.dataQualityStatus === 'estimated'
              ? 'provisional'
              : 'unavailable'
          }
          onInspectProvenance={
            latestDay?.wetVolumeIntensity ? () => setProvenance(latestDay.wetVolumeIntensity) : undefined
          }
        />
        <MetricCard
          label="Metric B · Wet Sludge Mass Intensity"
          value={latestDay?.wetMassIntensity?.outputValue ?? null}
          unit="kg/m³"
          meta={
            latestDay?.wetMassIntensity?.missingInputs?.length
              ? `Missing: ${latestDay.wetMassIntensity.missingInputs[0]}`
              : latestDay?.wetMassIntensity?.dataQualityStatus === 'estimated'
              ? 'Using approved sludge density assumption (estimated)'
              : 'Wet sludge kg per m³ wastewater treated'
          }
          status={
            latestDay?.wetMassIntensity?.dataQualityStatus === 'confirmed'
              ? 'confirmed'
              : latestDay?.wetMassIntensity?.dataQualityStatus === 'estimated'
              ? 'provisional'
              : 'unavailable'
          }
          statusText={latestDay?.wetMassIntensity?.dataQualityStatus === 'estimated' ? 'Estimated' : undefined}
          onInspectProvenance={
            latestDay?.wetMassIntensity ? () => setProvenance(latestDay.wetMassIntensity) : undefined
          }
        />
        <MetricCard
          label="Metric C · Dry-Solids Intensity"
          value={latestDay?.drySolidsIntensity?.outputValue ?? null}
          unit="kg DS/m³"
          meta={
            latestDay?.drySolidsIntensity?.missingInputs?.length
              ? `Missing: ${latestDay.drySolidsIntensity.missingInputs.join(', ')}`
              : latestDay?.drySolidsIntensity?.dataQualityStatus === 'estimated'
              ? 'Uses approved density assumption / TS% match'
              : 'Dry solids per m³ wastewater treated'
          }
          status={
            latestDay?.drySolidsIntensity?.outputValue != null
              ? latestDay.drySolidsIntensity.dataQualityStatus === 'estimated'
                ? 'provisional'
                : 'confirmed'
              : 'unavailable'
          }
          onInspectProvenance={
            latestDay?.drySolidsIntensity ? () => setProvenance(latestDay.drySolidsIntensity) : undefined
          }
        />
        <MetricCard
          label="Metric D · Net TSS Removal (Analytical)"
          value={latestDay?.tssBalance?.netTssRemovalKgM3 ?? null}
          unit="kg/m³"
          meta={
            latestDay?.tssBalance?.netTssRemovalKgDay != null
              ? `${latestDay.tssBalance.netTssRemovalKgDay} kg/day removed${
                  latestDay.tssBalance.provenance?.dataQualityStatus === 'provisional' ? ' (equal-flow assumed)' : ''
                }`
              : latestDay?.tssBalance?.provenance?.missingInputs?.length
              ? `Missing: ${latestDay.tssBalance.provenance.missingInputs.join(', ')}`
              : 'Independent wastewater solids indicator per m³ treated'
          }
          status={
            latestDay?.tssBalance?.netTssRemovalKgM3 == null
              ? 'unavailable'
              : latestDay.tssBalance.provenance?.dataQualityStatus === 'provisional'
              ? 'provisional'
              : 'confirmed'
          }
          onInspectProvenance={
            latestDay?.tssBalance?.provenance ? () => setProvenance(latestDay.tssBalance.provenance) : undefined
          }
        />
      </div>

      {/* TS Sample Age & Validity Status */}
      {latestDay?.tsSampleValidity?.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900">
              TS Sample Validity Status ({latestDay.recordDate})
            </h2>
            <span className="text-slate-500 font-mono-tabular">
              Configured validity window: {genData?.tsSampleValidityConfig?.validityPeriodDays ?? 7} days · Expired mode:{' '}
              {genData?.tsSampleValidityConfig?.expiredSampleMode ?? 'provisional'}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <th className="text-left p-1.5">Sample</th>
                  <th className="text-left p-1.5">Sample Date</th>
                  <th className="text-left p-1.5">Reporting Date</th>
                  <th className="text-right p-1.5">Sample Age</th>
                  <th className="text-right p-1.5">Validity Period</th>
                  <th className="text-left p-1.5">Sample Status</th>
                  <th className="text-left p-1.5">Guidance</th>
                </tr>
              </thead>
              <tbody>
                {latestDay.tsSampleValidity.map((tv: any, idx: number) => (
                  <tr key={idx} className="border-b border-slate-100">
                    <td className="p-1.5 font-mono-tabular font-medium text-slate-900">{tv.sampleCode}</td>
                    <td className="p-1.5 font-mono-tabular">{tv.sampleDate}</td>
                    <td className="p-1.5 font-mono-tabular">{tv.reportingDate}</td>
                    <td className="p-1.5 text-right font-mono-tabular">{tv.sampleAgeDays} days</td>
                    <td className="p-1.5 text-right font-mono-tabular">{tv.validityPeriodDays} days</td>
                    <td className="p-1.5">
                      <StatusLabel
                        status={tv.sampleStatus === 'valid' ? 'confirmed' : tv.sampleStatus === 'expired' ? 'critical' : 'provisional'}
                        text={tv.sampleStatus.replace(/_/g, ' ')}
                      />
                    </td>
                    <td className="p-1.5 text-slate-600">{tv.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Daily Generation Table & Stream Contribution Chart */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <div className="xl:col-span-2 min-w-0 bg-white border border-slate-200 rounded-lg p-5">
          <h2 className="text-base font-semibold text-slate-900 mb-3">Daily Generation Intensity Register</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <th className="text-left p-1.5 whitespace-nowrap">Date</th>
                  <th className="text-right p-1.5 whitespace-nowrap"><UnitText text="WW (m³)" /></th>
                  <th className="text-right p-1.5 whitespace-nowrap"><UnitText text="Conf. (m³)" /></th>
                  <th className="text-right p-1.5 whitespace-nowrap"><UnitText text="Prov. (m³)" /></th>
                  <th className="text-right p-1.5 whitespace-nowrap"><UnitText text="Trf. (m³)" /></th>
                  <th className="text-right p-1.5 whitespace-nowrap"><UnitText text="Intensity (m³/m³)" /></th>
                  <th className="text-right p-1.5 whitespace-nowrap">Dry Solids</th>
                  <th className="text-left p-1.5 whitespace-nowrap">Status</th>
                </tr>
              </thead>
              <tbody>
                {summaries.map((row: any) => (
                  <tr key={row.recordDate} className="border-b border-slate-100">
                    <td className="p-1.5 font-mono-tabular font-medium text-slate-900 whitespace-nowrap">{row.recordDate}</td>
                    <td className="p-1.5 text-right font-mono-tabular">{row.wastewaterTreatedM3 ?? '—'}</td>
                    <td className="p-1.5 text-right font-mono-tabular text-teal-800">{(row.confirmedGeneratedM3 ?? Number((row.confirmedGeneratedL / 1000).toFixed(3))).toLocaleString()}</td>
                    <td className="p-1.5 text-right font-mono-tabular text-amber-800">{(row.provisionalGeneratedM3 ?? Number((row.provisionalGeneratedL / 1000).toFixed(3))).toLocaleString()}</td>
                    <td className="p-1.5 text-right font-mono-tabular text-slate-500">{(row.transferredM3 ?? Number((row.transferredL / 1000).toFixed(3))).toLocaleString()}</td>
                    <td className="p-1.5 text-right font-mono-tabular font-semibold">
                      {row.wetVolumeIntensity?.outputValue != null ? (
                        <button
                          type="button"
                          onClick={() => setProvenance(row.wetVolumeIntensity)}
                          className="text-teal-700 hover:underline text-right leading-tight"
                        >
                          <span className="whitespace-nowrap">{row.wetVolumeIntensity.outputValue} <UnitText text="m³/m³" /></span>
                          {row.wetVolumeIntensity.equivalentLPerM3 != null && (
                            <span className="block text-[11px] text-slate-500 font-normal whitespace-nowrap">({row.wetVolumeIntensity.equivalentLPerM3} L/m³)</span>
                          )}
                        </button>
                      ) : (
                        'Insufficient data'
                      )}
                    </td>
                    <td className="p-1.5 text-right font-mono-tabular">
                      {row.drySolidsIntensity?.outputValue != null ? (
                        <button
                          type="button"
                          onClick={() => setProvenance(row.drySolidsIntensity)}
                          className="text-teal-700 hover:underline whitespace-nowrap"
                        >
                          {row.drySolidsIntensity.outputValue}
                        </button>
                      ) : (
                        <span className="text-slate-400">Unavailable</span>
                      )}
                    </td>
                    <td className="p-1.5 whitespace-nowrap">
                      <StatusLabel
                        status={
                          row.wetVolumeIntensity?.dataQualityStatus === 'confirmed'
                            ? 'confirmed'
                            : row.wetVolumeIntensity?.dataQualityStatus === 'provisional' ||
                              row.wetVolumeIntensity?.dataQualityStatus === 'estimated'
                            ? 'provisional'
                            : 'unavailable'
                        }
                        text={row.wetVolumeIntensity?.dataQualityStatus}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <h2 className="text-base font-semibold text-slate-900 mb-3"><UnitText text="Sludge Volume by Stream (m³)" /></h2>
          {streamBreakdown.length === 0 ? (
            <div className="h-56 flex items-center justify-center text-sm text-slate-500">No stream events logged</div>
          ) : (
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={streamBreakdown}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="streamName" tick={{ fontSize: 12, fill: '#475569' }} />
                  <YAxis tick={{ fontSize: 12, fill: '#475569' }} />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="generatedM3" name="Confirmed Gen (m³)" fill="#0f766e" />
                  <Bar dataKey="provisionalM3" name="Provisional (m³)" fill="#d97706" />
                  <Bar dataKey="transferredM3" name="Transfers (m³)" fill="#64748b" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Pending Verification Queue */}
      {pendingVerifications.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <h2 className="text-base font-semibold text-slate-900 mb-3">Pending Verification Queue</h2>
          <div className="space-y-2">
            {pendingVerifications.map((ev: any) => (
              <div key={ev.id} className="border border-amber-200 bg-amber-50/50 rounded p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-sm">
                <div>
                  <div className="font-semibold text-slate-900">
                    {ev.event_date} · {ev.stream_name || 'Sludge Stream'} · {ev.quantity.toLocaleString()} {ev.unit}
                  </div>
                  <div className="text-slate-600 mt-0.5">{ev.remarks || ev.measurement_method}</div>
                </div>
                <button
                  type="button"
                  onClick={() => handleConfirmProvisional(ev.id)}
                  className="px-3 py-1.5 bg-teal-700 hover:bg-teal-800 text-white rounded font-medium shrink-0"
                >
                  Confirm as Newly Generated
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Data Entry Forms */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form onSubmit={handleSaveWw} className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-slate-900">Log Daily Wastewater Treated</h2>
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded text-xs">
              <button
                type="button"
                onClick={() => setWwMode('volume')}
                className={`px-2.5 py-1 rounded font-medium ${wwMode === 'volume' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}
              >
                Option A · Volume
              </button>
              <button
                type="button"
                onClick={() => setWwMode('mass')}
                className={`px-2.5 py-1 rounded font-medium ${wwMode === 'mass' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}
              >
                Option B · Mass + Density
              </button>
            </div>
          </div>
          <p className="text-sm text-slate-500">Enter only measured values; leave unavailable TSS or density blank. No silent 1 t = 1 m³ or equal-flow assumptions are made unless explicitly flagged.</p>
          <div className="grid grid-cols-2 gap-3 text-sm">
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="ww-date">Date</label>
              <input id="ww-date" type="date" required value={wwForm.recordDate} onChange={(e) => setWwForm({ ...wwForm, recordDate: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
            </div>
            {wwMode === 'volume' ? (
              <div>
                <label className="block text-slate-600 mb-1" htmlFor="ww-vol">Wastewater Treated (Option A)</label>
                <div className="flex gap-1.5">
                  <input id="ww-vol" type="number" step="0.01" required={wwMode === 'volume'} placeholder="e.g. 200000" value={wwForm.wastewaterTreated} onChange={(e) => setWwForm({ ...wwForm, wastewaterTreated: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
                  <select id="ww-unit" aria-label="Wastewater unit" value={wwForm.wastewaterUnit} onChange={(e) => setWwForm({ ...wwForm, wastewaterUnit: e.target.value })} className="border border-slate-300 rounded px-2 py-1.5 bg-white">
                    <option value="L">L</option>
                    <option value="m3">m³</option>
                    <option value="kL">kL</option>
                  </select>
                </div>
              </div>
            ) : (
              <div>
                <label className="block text-slate-600 mb-1" htmlFor="ww-mass">Wastewater Mass (kg, Option B)</label>
                <input id="ww-mass" type="number" step="0.1" required={wwMode === 'mass'} placeholder="e.g. 200000" value={wwForm.wastewaterMassKg} onChange={(e) => setWwForm({ ...wwForm, wastewaterMassKg: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
              </div>
            )}
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="ww-dens">Measured Wastewater Density (kg/m³)</label>
              <input id="ww-dens" type="number" step="0.1" placeholder={wwMode === 'mass' ? 'e.g. 1005' : 'Optional'} value={wwForm.wastewaterDensityKgM3} onChange={(e) => setWwForm({ ...wwForm, wastewaterDensityKgM3: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
            </div>
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="ww-adens">Assumed WW Density (kg/m³, opt.)</label>
              <input id="ww-adens" type="number" step="0.1" placeholder="Marks output estimated" value={wwForm.assumedWastewaterDensityKgM3} onChange={(e) => setWwForm({ ...wwForm, assumedWastewaterDensityKgM3: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
            </div>
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="ww-in-tss">Influent TSS (mg/L, optional)</label>
              <input id="ww-in-tss" type="number" step="0.1" value={wwForm.influentTssMgL} onChange={(e) => setWwForm({ ...wwForm, influentTssMgL: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
            </div>
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="ww-out-tss">Effluent TSS (mg/L, optional)</label>
              <input id="ww-out-tss" type="number" step="0.1" value={wwForm.effluentTssMgL} onChange={(e) => setWwForm({ ...wwForm, effluentTssMgL: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
            </div>
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="ww-in-flow">Influent Flow (for TSS balance, opt.)</label>
              <input id="ww-in-flow" type="number" step="0.1" placeholder="Measured influent flow (same unit)" value={wwForm.influentFlow} onChange={(e) => setWwForm({ ...wwForm, influentFlow: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
            </div>
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="ww-eff-flow">Effluent Flow (for TSS balance, opt.)</label>
              <input id="ww-eff-flow" type="number" step="0.1" placeholder="Same unit as WW" value={wwForm.effluentFlow} onChange={(e) => setWwForm({ ...wwForm, effluentFlow: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
            </div>
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="ww-eq">Eq. Tank Remaining (L, obs.)</label>
              <input id="ww-eq" type="number" step="1" value={wwForm.eqTankRemainingValue} onChange={(e) => setWwForm({ ...wwForm, eqTankRemainingValue: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
            </div>
            <div className="col-span-2 space-y-2">
              <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700">
                <input
                  type="checkbox"
                  checked={wwForm.assumeEqualFlow}
                  onChange={(e) => setWwForm({ ...wwForm, assumeEqualFlow: e.target.checked })}
                />
                <span>Explicitly assume Effluent Flow = Influent Flow for TSS mass balance (tags Metric D as provisional)</span>
              </label>
              {wwForm.assumeEqualFlow && (
                <div className="grid grid-cols-2 gap-2">
                  <input
                    required
                    placeholder="Equal-flow engineering reason (min 3 chars)"
                    value={wwForm.equalFlowReason}
                    onChange={(e) => setWwForm({ ...wwForm, equalFlowReason: e.target.value })}
                    className="border border-slate-300 rounded px-2.5 py-1.5"
                  />
                  <input
                    required
                    placeholder="Flow basis / source reference"
                    value={wwForm.equalFlowSource}
                    onChange={(e) => setWwForm({ ...wwForm, equalFlowSource: e.target.value })}
                    className="border border-slate-300 rounded px-2.5 py-1.5"
                  />
                </div>
              )}
            </div>
          </div>
          <button id="ww-submit-btn" type="submit" className="px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded">
            Save Wastewater Record
          </button>
        </form>

        <form onSubmit={handleSaveEvent} className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <h2 className="text-base font-semibold text-slate-900">Log Sludge Event (Generation / Transfer / Inventory)</h2>
          <div className="grid grid-cols-2 gap-3 text-sm">
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="ev-date">Event Date</label>
              <input id="ev-date" type="date" required value={evForm.eventDate} onChange={(e) => setEvForm({ ...evForm, eventDate: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
            </div>
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="ev-type">Event Classification</label>
              <select
                id="ev-type"
                value={evForm.eventType}
                onChange={(e) => {
                  const nextType = e.target.value;
                  setEvForm({
                    ...evForm,
                    eventType: nextType,
                    verificationStatus:
                      nextType === 'provisional_generation' || nextType === 'pending_verification'
                        ? 'pending_verification'
                        : 'confirmed',
                  });
                }}
                className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white"
              >
                {EVENT_TYPE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="ev-stream">Sludge Stream</label>
              <select id="ev-stream" value={evForm.streamId} onChange={(e) => setEvForm({ ...evForm, streamId: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white">
                <option value="">Select stream...</option>
                {streams.map((st: any) => (
                  <option key={st.id} value={st.id}>{st.stream_name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="ev-qty">Quantity</label>
              <div className="flex gap-1.5">
                <input id="ev-qty" type="number" step="0.01" required placeholder="e.g. 7200" value={evForm.quantity} onChange={(e) => setEvForm({ ...evForm, quantity: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
                <select id="ev-unit" aria-label="Sludge quantity unit" value={evForm.unit} onChange={(e) => setEvForm({ ...evForm, unit: e.target.value })} className="border border-slate-300 rounded px-2 py-1.5 bg-white">
                  <option value="L">L</option>
                  <option value="m3">m³</option>
                  <option value="kg">kg</option>
                  <option value="tonnes">tonnes</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="ev-src">Source Stage</label>
              <select id="ev-src" value={evForm.sourceStageId} onChange={(e) => setEvForm({ ...evForm, sourceStageId: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white">
                <option value="">Select source...</option>
                {stages.map((s: any) => (
                  <option key={s.id} value={s.id}>{s.stage_name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="ev-dst">Destination Stage (required for transfers)</label>
              <select id="ev-dst" value={evForm.destinationStageId} onChange={(e) => setEvForm({ ...evForm, destinationStageId: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white">
                <option value="">Select destination...</option>
                {stages.map((s: any) => (
                  <option key={s.id} value={s.id}>{s.stage_name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="ev-mass">Measured Wet Mass (kg, optional)</label>
              <input id="ev-mass" type="number" step="0.1" value={evForm.massKg} onChange={(e) => setEvForm({ ...evForm, massKg: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
            </div>
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="ev-dens">Sludge Density</label>
              <div className="flex gap-1.5">
                <input id="ev-dens" type="number" step="0.001" placeholder="e.g. 1020" value={evForm.sludgeDensityKgM3} onChange={(e) => setEvForm({ ...evForm, sludgeDensityKgM3: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
                <select aria-label="Density unit" value={evForm.densityUnit} onChange={(e) => setEvForm({ ...evForm, densityUnit: e.target.value })} className="border border-slate-300 rounded px-2 py-1.5 bg-white">
                  <option value="kg/m3">kg/m³</option>
                  <option value="kg/L">kg/L</option>
                  <option value="g/mL">g/mL</option>
                </select>
              </div>
            </div>
            {evForm.sludgeDensityKgM3 && (
              <>
                <div>
                  <label className="block text-slate-600 mb-1" htmlFor="ev-dsrc">Density Source</label>
                  <select id="ev-dsrc" value={evForm.densitySourceType} onChange={(e) => setEvForm({ ...evForm, densitySourceType: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white">
                    <option value="measured">Lab / Field Measured</option>
                    <option value="approved_assumption">Approved Facility Assumption</option>
                  </select>
                </div>
                {evForm.densitySourceType === 'approved_assumption' && (
                  <div>
                    <label className="block text-slate-600 mb-1" htmlFor="ev-dref">Assumption Source Ref.</label>
                    <input id="ev-dref" required placeholder="e.g. ETP Design Basis §4.2" value={evForm.densityAssumptionSource} onChange={(e) => setEvForm({ ...evForm, densityAssumptionSource: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
                  </div>
                )}
              </>
            )}
          </div>
          <button id="ev-submit-btn" type="submit" className="px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded">
            Record Sludge Event
          </button>
        </form>
      </div>

      {/* Stream Density Assumptions & Auditable TS% Overrides */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3 text-sm">
          <h2 className="text-base font-semibold text-slate-900">Approved Stream Sludge Density Assumptions</h2>
          <p className="text-slate-500">Scoped strictly per sludge stream. When applied in place of direct weighing, mass &amp; dry-solids outputs are marked estimated.</p>
          <form onSubmit={handleSaveDensityAssumption} className="grid grid-cols-2 gap-2.5">
            <select aria-label="Density assumption stream" required value={densityForm.streamId} onChange={(e) => setDensityForm({ ...densityForm, streamId: e.target.value })} className="border border-slate-300 rounded px-2.5 py-1.5 bg-white">
              <option value="">Select stream...</option>
              {streams.map((s) => <option key={s.id} value={s.id}>{s.stream_name}</option>)}
            </select>
            <input type="number" step="0.1" required placeholder="Density (kg/m³)" value={densityForm.densityKgM3} onChange={(e) => setDensityForm({ ...densityForm, densityKgM3: e.target.value })} className="border border-slate-300 rounded px-2.5 py-1.5" />
            <input required placeholder="Approval / Engineering Source Ref." value={densityForm.sourceReference} onChange={(e) => setDensityForm({ ...densityForm, sourceReference: e.target.value })} className="border border-slate-300 rounded px-2.5 py-1.5" />
            <input type="date" required value={densityForm.effectiveFrom} onChange={(e) => setDensityForm({ ...densityForm, effectiveFrom: e.target.value })} className="border border-slate-300 rounded px-2.5 py-1.5" />
            <button type="submit" className="col-span-2 px-3 py-1.5 font-medium text-white bg-slate-800 hover:bg-slate-900 rounded">
              Save Stream Density Assumption
            </button>
          </form>
          {densityAssumptions.length > 0 && (
            <div className="space-y-1.5 pt-2 border-t border-slate-100">
              {densityAssumptions.map((a: any) => (
                <div key={a.id} className="flex items-center justify-between text-xs bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5">
                  <span><span className="font-medium text-slate-900">{a.stream_name}</span>: <span className="font-mono-tabular">{a.density_kg_m3} kg/m³</span> · {a.source_reference}</span>
                  <StatusLabel status="provisional" text={`from ${a.effective_from}`} />
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3 text-sm">
          <h2 className="text-base font-semibold text-slate-900">Auditable TS% Sample Overrides</h2>
          <p className="text-slate-500">By default, dry-solids intensity matches verified TS% strictly by stream and collection date. Use an audited override only when explicitly linking another verified TS% sample.</p>
          <form onSubmit={handleSaveTsOverride} className="grid grid-cols-2 gap-2.5">
            <input type="date" required aria-label="Override reporting date" value={overrideForm.reportingPeriod} onChange={(e) => setOverrideForm({ ...overrideForm, reportingPeriod: e.target.value })} className="border border-slate-300 rounded px-2.5 py-1.5" />
            <select
              aria-label="Override scope"
              value={overrideForm.overrideScope}
              onChange={(e) => setOverrideForm({ ...overrideForm, overrideScope: e.target.value as 'stream' | 'plant_wide' })}
              className="border border-slate-300 rounded px-2.5 py-1.5 bg-white"
            >
              <option value="stream">Single Sludge Stream</option>
              <option value="plant_wide">Plant-Wide (Requires Explicit Approval)</option>
            </select>
            {overrideForm.overrideScope === 'stream' && (
              <select aria-label="Override stream" required value={overrideForm.streamId} onChange={(e) => setOverrideForm({ ...overrideForm, streamId: e.target.value })} className="col-span-2 border border-slate-300 rounded px-2.5 py-1.5 bg-white">
                <option value="">Select target sludge stream...</option>
                {streams.map((s) => <option key={s.id} value={s.id}>{s.stream_name}</option>)}
              </select>
            )}
            <select aria-label="Verified TS lab result" required value={overrideForm.labResultId} onChange={(e) => setOverrideForm({ ...overrideForm, labResultId: e.target.value })} className="col-span-2 border border-slate-300 rounded px-2.5 py-1.5 bg-white">
              <option value="">Select verified TS% lab result...</option>
              {validTsResults.map((r: any) => (
                <option key={r.result_id} value={r.result_id}>
                  {r.sample_code} ({r.collection_date}) · TS {r.result_value}% [{r.sample_type}]
                </option>
              ))}
            </select>
            <input required placeholder="Mandatory audit justification (min 5 chars)" value={overrideForm.reason} onChange={(e) => setOverrideForm({ ...overrideForm, reason: e.target.value })} className="col-span-2 border border-slate-300 rounded px-2.5 py-1.5" />
            {overrideForm.overrideScope === 'plant_wide' && (
              <div className="col-span-2 bg-amber-50 border border-amber-200 rounded p-2.5 space-y-2 text-xs">
                <label className="inline-flex items-center gap-2 font-medium text-amber-900">
                  <input
                    type="checkbox"
                    checked={overrideForm.explicitPlantWideApplicability}
                    onChange={(e) => setOverrideForm({ ...overrideForm, explicitPlantWideApplicability: e.target.checked })}
                  />
                  <span>Confirm explicit plant-wide applicability &amp; select target streams</span>
                </label>
                <div className="flex flex-wrap gap-3">
                  {streams.map((s) => (
                    <label key={s.id} className="inline-flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={overrideForm.applicableStreamIds.includes(s.id)}
                        onChange={(e) =>
                          setOverrideForm((prev) => ({
                            ...prev,
                            applicableStreamIds: e.target.checked
                              ? [...prev.applicableStreamIds, s.id]
                              : prev.applicableStreamIds.filter((id) => id !== s.id),
                          }))
                        }
                      />
                      <span>{s.stream_name}</span>
                    </label>
                  ))}
                </div>
                <input
                  required
                  placeholder="Plant-wide applicability note (min 5 chars)"
                  value={overrideForm.explicitApplicabilityNote}
                  onChange={(e) => setOverrideForm({ ...overrideForm, explicitApplicabilityNote: e.target.value })}
                  className="w-full border border-amber-300 bg-white rounded px-2 py-1"
                />
                <input
                  required
                  placeholder="Approver Name"
                  value={overrideForm.approvedBy}
                  onChange={(e) => setOverrideForm({ ...overrideForm, approvedBy: e.target.value })}
                  className="w-full border border-amber-300 bg-white rounded px-2 py-1"
                />
              </div>
            )}
            <div className="col-span-2 space-y-2">
              <label className="inline-flex items-center gap-2 cursor-pointer text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={overrideForm.approvedException}
                  onChange={(e) => setOverrideForm({ ...overrideForm, approvedException: e.target.checked })}
                />
                <span>Approved cross-stream / older-sample exception</span>
              </label>
              {overrideForm.approvedException && (
                <div className="grid grid-cols-2 gap-2">
                  <input
                    required
                    placeholder="Approver name"
                    value={overrideForm.approvedBy}
                    onChange={(e) => setOverrideForm({ ...overrideForm, approvedBy: e.target.value })}
                    className="border border-slate-300 rounded px-2.5 py-1.5"
                  />
                  <input
                    required
                    placeholder="Exception justification (min 5 chars)"
                    value={overrideForm.exceptionJustification}
                    onChange={(e) => setOverrideForm({ ...overrideForm, exceptionJustification: e.target.value })}
                    className="border border-slate-300 rounded px-2.5 py-1.5"
                  />
                </div>
              )}
            </div>
            <button type="submit" disabled={validTsResults.length === 0} className="col-span-2 px-3 py-1.5 font-medium text-white bg-slate-800 hover:bg-slate-900 disabled:bg-slate-300 rounded">
              Apply Audited TS% Override
            </button>
          </form>
          {tsOverrides.length > 0 && (
            <div className="space-y-1.5 pt-2 border-t border-slate-100">
              {tsOverrides.map((o: any) => (
                <div key={o.id} className="flex items-center justify-between gap-2 text-xs bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5">
                  <div>
                    <span className="font-medium text-slate-900">{o.reporting_period}</span> · {o.stream_name || 'All streams'} → {o.sample_code} ({o.result_value}%) · <span className="text-slate-600">{o.reason}</span>
                  </div>
                  <button type="button" onClick={() => handleDeactivateOverride(o.id)} className="text-red-700 hover:underline shrink-0">
                    Deactivate
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Traceable Event History Table */}
      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <h2 className="text-base font-semibold text-slate-900 mb-3">Traceable Sludge Event History</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <th className="text-left p-2">Date</th>
                <th className="text-left p-2">Event Code</th>
                <th className="text-left p-2">Stream</th>
                <th className="text-left p-2">Classification</th>
                <th className="text-right p-2">Raw Input</th>
                <th className="text-right p-2"><UnitText text="Volume (m³)" /></th>
                <th className="text-left p-2">Route</th>
                <th className="text-left p-2">Status</th>
              </tr>
            </thead>
            <tbody>
              {events.map((ev) => {
                const volM3 =
                  ev.unit === 'm3' || ev.unit === 'kL'
                    ? Number(ev.quantity)
                    : ev.unit === 'L'
                    ? Number((ev.quantity / 1000).toFixed(4))
                    : ev.unit === 'mL'
                    ? Number((ev.quantity / 1000000).toFixed(6))
                    : null;
                return (
                  <tr key={ev.id} className="border-b border-slate-100">
                    <td className="p-2 font-mono-tabular">{ev.event_date}</td>
                    <td className="p-2 font-mono-tabular text-slate-600">{ev.event_code}</td>
                    <td className="p-2 font-medium text-slate-900">{ev.stream_name || '—'}</td>
                    <td className="p-2 text-slate-700">{ev.event_type.replace(/_/g, ' ')}</td>
                    <td className="p-2 text-right font-mono-tabular text-slate-600">{ev.quantity.toLocaleString()} {ev.unit}</td>
                    <td className="p-2 text-right font-mono-tabular font-semibold text-teal-800">{volM3 !== null ? <UnitText text={`${volM3} m³`} /> : '—'}</td>
                    <td className="p-2 text-slate-600">
                      {ev.source_stage_name || '—'} {ev.destination_stage_name ? `→ ${ev.destination_stage_name}` : ''}
                    </td>
                    <td className="p-2">
                      <StatusLabel
                        status={ev.verification_status === 'confirmed' ? 'confirmed' : 'pending'}
                        text={ev.verification_status}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <ProvenanceModal provenance={provenance} onClose={() => setProvenance(null)} />
    </div>
  );
}
