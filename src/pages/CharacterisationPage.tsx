import React, { useEffect, useState } from 'react';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  Legend,
} from 'recharts';
import { apiFetch } from '../api/client';
import { usePlant } from '../context/PlantContext';
import { AutomationSubmitResult, useAutomationFormBridge } from '../context/AutomationContext';
import {
  AlertBanner,
  CalculationProvenanceData,
  LoadingBlock,
  PageHeader,
  ProvenanceModal,
  StatusLabel,
} from '../components/ui';

export function CharacterisationPage() {
  const { activePlantId } = usePlant();
  const [loading, setLoading] = useState(true);
  const [samples, setSamples] = useState<any[]>([]);
  const [results, setResults] = useState<any[]>([]);
  const [rawTests, setRawTests] = useState<any[]>([]);
  const [streams, setStreams] = useState<any[]>([]);
  const [showInvalidated, setShowInvalidated] = useState(true);
  const [invalidateTarget, setInvalidateTarget] = useState<{
    kind: 'sample' | 'result';
    id: number;
    label: string;
  } | null>(null);
  const [invalidateReason, setInvalidateReason] = useState('');
  const [supersedingId, setSupersedingId] = useState('');
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'critical'; msg: string } | null>(null);
  const [provenance, setProvenance] = useState<CalculationProvenanceData | null>(null);

  const [sampleForm, setSampleForm] = useState({
    streamId: '',
    sampleLocation: 'DAF Discharge / Sludge Yard',
    collectionDate: '2026-11-10',
    sampleType: 'grab',
    labName: 'In-House ETP Lab',
    labReportNo: '',
    reviewerName: 'Lab Analyst',
  });

  const [directForm, setDirectForm] = useState({
    sampleId: '',
    parameterCategory: 'chemical',
    parameterName: 'pH',
    resultValue: '',
    unit: 'pH units',
    sampleBasis: 'wet_weight',
    resultOrigin: 'lab_reported',
    testMethod: 'APHA / IS 3025',
    verificationStatus: 'confirmed',
  });

  const [rawTab, setRawTab] = useState<'moisture_ts' | 'settling' | 'dewaterability'>('moisture_ts');
  const [rawSampleId, setRawSampleId] = useState('');
  const [rawDate, setRawDate] = useState('2026-11-10');
  const [moistInputs, setMoistInputs] = useState({
    emptyContainerMassG: '',
    containerPlusWetMassG: '',
    containerPlusDryMassG: '',
    testMethod: 'Oven Dry 105°C',
  });
  const [settlingInputs, setSettlingInputs] = useState({
    initialSampleVolumeMl: '',
    settledSludgeVolumeMl: '',
    durationMinutes: '',
    testMethod: '1L Graduated Cylinder Settling',
  });
  const [dewatInputs, setDewatInputs] = useState({
    initialSampleVolumeMl: '',
    equipmentName: 'Bench Filter Press',
    pressureBar: '',
    durationMinutes: '',
    filtrateVolumeMl: '',
    wetCakeMassG: '',
    dryCakeMassG: '',
    conditioningChemical: '',
    chemicalDosage: '',
  });

  const loadData = async () => {
    setLoading(true);
    try {
      const [smp, resData, rawData, cfg] = await Promise.all([
        apiFetch(`/samples?plantId=${activePlantId}&includeInvalidated=true`),
        apiFetch(`/laboratory-results?plantId=${activePlantId}&includeInvalidated=true`),
        apiFetch(`/raw-tests?plantId=${activePlantId}`),
        apiFetch(`/configurations?plantId=${activePlantId}`),
      ]);
      const allSamples = smp.samples || [];
      setSamples(allSamples);
      setResults(resData.results || []);
      setRawTests(rawData.rawTests || []);
      setStreams(cfg.streams || []);
      const validSamples = allSamples.filter((s: any) => !s.is_invalidated);
      if (validSamples.length > 0 && !rawSampleId) {
        setRawSampleId(String(validSamples[0].id));
        setDirectForm((f) => ({ ...f, sampleId: String(validSamples[0].id) }));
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
  }, [activePlantId]);

  const submitSample = async (): Promise<AutomationSubmitResult> => {
    setFeedback(null);
    try {
      const created = await apiFetch<{ sample: any }>('/samples', {
        method: 'POST',
        body: JSON.stringify({
          plantId: activePlantId,
          streamId: sampleForm.streamId ? Number(sampleForm.streamId) : null,
          sampleLocation: sampleForm.sampleLocation,
          collectionDate: sampleForm.collectionDate,
          sampleType: sampleForm.sampleType,
          labName: sampleForm.labName || null,
          labReportNo: sampleForm.labReportNo || null,
          reviewerName: sampleForm.reviewerName || null,
        }),
      });
      const createdId = String(created.sample.id);
      setRawSampleId(createdId);
      setDirectForm((f) => ({ ...f, sampleId: createdId }));
      await loadData();
      const message = `Registered sample ${created.sample.sample_code}.`;
      setFeedback({ tone: 'success', msg: message });
      return { ok: true, message, createdId };
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
      return { ok: false, conflict: err.status === 409, message: err.message };
    }
  };

  const handleRegisterSample = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitSample();
  };

  const submitDirectResult = async (): Promise<AutomationSubmitResult> => {
    setFeedback(null);
    try {
      await apiFetch('/laboratory-results', {
        method: 'POST',
        body: JSON.stringify({
          sampleId: Number(directForm.sampleId),
          parameterCategory: directForm.parameterCategory,
          parameterName: directForm.parameterName,
          resultValue: directForm.resultValue ? Number(directForm.resultValue) : null,
          unit: directForm.unit,
          sampleBasis: directForm.sampleBasis,
          resultOrigin: directForm.resultOrigin,
          testMethod: directForm.testMethod || null,
          verificationStatus: directForm.verificationStatus,
        }),
      });
      setDirectForm((prev) => ({ ...prev, resultValue: '' }));
      await loadData();
      const message = 'Direct laboratory result saved.';
      setFeedback({ tone: 'success', msg: message });
      return { ok: true, message };
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
      return { ok: false, conflict: err.status === 409, message: err.message };
    }
  };

  const handleDirectResult = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitDirectResult();
  };

  const submitRawTest = async (explicitTab?: 'moisture_ts' | 'settling' | 'dewaterability'): Promise<AutomationSubmitResult> => {
    setFeedback(null);
    const activeTab = explicitTab || rawTab;
    try {
      let payload: any = { sampleId: Number(rawSampleId), testDate: rawDate, testType: activeTab };
      if (activeTab === 'moisture_ts') {
        payload = {
          ...payload,
          emptyContainerMassG: Number(moistInputs.emptyContainerMassG),
          containerPlusWetMassG: Number(moistInputs.containerPlusWetMassG),
          containerPlusDryMassG: Number(moistInputs.containerPlusDryMassG),
          testMethod: moistInputs.testMethod,
        };
      } else if (activeTab === 'settling') {
        payload = {
          ...payload,
          initialSampleVolumeMl: Number(settlingInputs.initialSampleVolumeMl),
          settledSludgeVolumeMl: Number(settlingInputs.settledSludgeVolumeMl),
          durationMinutes: settlingInputs.durationMinutes ? Number(settlingInputs.durationMinutes) : null,
          testMethod: settlingInputs.testMethod || null,
        };
      } else {
        payload = {
          ...payload,
          initialSampleVolumeMl: dewatInputs.initialSampleVolumeMl ? Number(dewatInputs.initialSampleVolumeMl) : null,
          equipmentName: dewatInputs.equipmentName || null,
          pressureBar: dewatInputs.pressureBar ? Number(dewatInputs.pressureBar) : null,
          durationMinutes: dewatInputs.durationMinutes ? Number(dewatInputs.durationMinutes) : null,
          filtrateVolumeMl: dewatInputs.filtrateVolumeMl ? Number(dewatInputs.filtrateVolumeMl) : null,
          wetCakeMassG: Number(dewatInputs.wetCakeMassG),
          dryCakeMassG: Number(dewatInputs.dryCakeMassG),
          conditioningChemical: dewatInputs.conditioningChemical || null,
          chemicalDosage: dewatInputs.chemicalDosage || null,
        };
      }
      const res = await apiFetch<{ calculated: any }>('/raw-tests', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      await loadData();
      setProvenance(res.calculated?.provenance || null);
      const message = 'Raw laboratory test saved and derived metrics computed automatically.';
      setFeedback({ tone: 'success', msg: message });
      return { ok: true, message };
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
      return { ok: false, conflict: err.status === 409, message: err.message };
    }
  };

  const handleRawTest = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitRawTest();
  };

  const handleVerifyResult = async (resultId: number) => {
    setFeedback(null);
    try {
      await apiFetch(`/laboratory-results/${resultId}/verify`, {
        method: 'PUT',
        body: JSON.stringify({
          verificationStatus: 'verified',
          operatorName: 'Lab Reviewer',
          reason: 'Verified laboratory result for engineering calculations',
        }),
      });
      await loadData();
      setFeedback({ tone: 'success', msg: 'Laboratory result verified.' });
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    }
  };

  const handleConfirmInvalidate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invalidateTarget) return;
    setFeedback(null);
    try {
      if (invalidateTarget.kind === 'sample') {
        await apiFetch(`/samples/${invalidateTarget.id}/invalidate`, {
          method: 'PUT',
          body: JSON.stringify({
            reason: invalidateReason,
            supersededBySampleId: supersedingId ? Number(supersedingId) : null,
          }),
        });
      } else {
        await apiFetch(`/laboratory-results/${invalidateTarget.id}/invalidate`, {
          method: 'PUT',
          body: JSON.stringify({
            reason: invalidateReason,
            supersededByResultId: supersedingId ? Number(supersedingId) : null,
          }),
        });
      }
      setInvalidateTarget(null);
      setInvalidateReason('');
      setSupersedingId('');
      await loadData();
      setFeedback({ tone: 'success', msg: 'Record invalidated and excluded from calculations & diagnostics.' });
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    }
  };

  useAutomationFormBridge('register_sample', {
    setField: (fieldId, val) => {
      const s = String(val);
      setSampleForm((prev) => {
        if (fieldId === 'smp-stream') return { ...prev, streamId: s };
        if (fieldId === 'smp-loc') return { ...prev, sampleLocation: s };
        if (fieldId === 'smp-date') return { ...prev, collectionDate: s };
        if (fieldId === 'smp-type') return { ...prev, sampleType: s };
        if (fieldId === 'smp-lab') return { ...prev, labName: s };
        return prev;
      });
    },
    submit: submitSample,
  });

  useAutomationFormBridge('direct_result', {
    setField: (fieldId, val) => {
      const s = String(val);
      setDirectForm((prev) => {
        if (fieldId === 'dir-smp') return { ...prev, sampleId: s };
        if (fieldId === 'dir-cat') return { ...prev, parameterCategory: s };
        if (fieldId === 'dir-param') return { ...prev, parameterName: s };
        if (fieldId === 'dir-val') return { ...prev, resultValue: s };
        if (fieldId === 'dir-unit') return { ...prev, unit: s };
        if (fieldId === 'dir-origin') return { ...prev, resultOrigin: s };
        if (fieldId === 'dir-basis') return { ...prev, sampleBasis: s };
        if (fieldId === 'dir-verif') return { ...prev, verificationStatus: s };
        return prev;
      });
    },
    submit: submitDirectResult,
  });

  useAutomationFormBridge('raw_moisture', {
    switchTab: (tab) => setRawTab(tab as any),
    setField: (fieldId, val) => {
      const s = String(val);
      if (fieldId === 'raw-smp') setRawSampleId(s);
      else if (fieldId === 'raw-date') setRawDate(s);
      else if (fieldId === 'raw-empty') setMoistInputs((prev) => ({ ...prev, emptyContainerMassG: s }));
      else if (fieldId === 'raw-wet') setMoistInputs((prev) => ({ ...prev, containerPlusWetMassG: s }));
      else if (fieldId === 'raw-dry') setMoistInputs((prev) => ({ ...prev, containerPlusDryMassG: s }));
    },
    submit: () => submitRawTest('moisture_ts'),
  });

  useAutomationFormBridge('raw_settling', {
    switchTab: (tab) => setRawTab(tab as any),
    setField: (fieldId, val) => {
      const s = String(val);
      if (fieldId === 'raw-smp') setRawSampleId(s);
      else if (fieldId === 'raw-date') setRawDate(s);
      else if (fieldId === 'set-init') setSettlingInputs((prev) => ({ ...prev, initialSampleVolumeMl: s }));
      else if (fieldId === 'set-vol') setSettlingInputs((prev) => ({ ...prev, settledSludgeVolumeMl: s }));
      else if (fieldId === 'set-dur') setSettlingInputs((prev) => ({ ...prev, durationMinutes: s }));
    },
    submit: () => submitRawTest('settling'),
  });

  if (loading && samples.length === 0) return <LoadingBlock label="Loading laboratory characterisation records..." />;

  const validSamples = samples.filter((s) => !s.is_invalidated);
  const validResults = results.filter((r) => !r.is_invalidated && !r.sample_is_invalidated);
  const visibleResults = showInvalidated ? results : validResults;
  const visibleSamples = showInvalidated ? samples : validSamples;

  const trendMap = new Map<string, any>();
  for (const r of validResults) {
    const key = `${r.collection_date} (${r.sample_code})`;
    const row = trendMap.get(key) || { label: key };
    if (r.parameter_name.toLowerCase().includes('moisture') && !r.parameter_name.toLowerCase().includes('cake')) {
      row.moisture = r.result_value;
    }
    if (r.parameter_name.toLowerCase().includes('total solids')) {
      row.ts = r.result_value;
    }
    if (r.parameter_name.toLowerCase().includes('settled')) {
      row.settling = r.result_value;
    }
    trendMap.set(key, row);
  }
  const chartRows = Array.from(trendMap.values());

  return (
    <div className="space-y-6">
      <PageHeader
        title="Physical & Chemical Sludge Characterisation"
        subtitle="Register samples, enter direct laboratory results or raw test measurements (Moisture/TS, Settling, Dewaterability), verify or invalidate erroneous records, and evaluate handling implications without fabricated baselines."
      />

      {feedback && (
        <AlertBanner
          tone={feedback.tone === 'success' ? 'success' : 'critical'}
          title={feedback.tone === 'success' ? 'Characterisation Updated' : 'Validation Error'}
          message={feedback.msg}
        />
      )}

      {/* Invalidation Modal / Inline Banner */}
      {invalidateTarget && (
        <form onSubmit={handleConfirmInvalidate} className="bg-red-50 border border-red-200 rounded-lg p-4 space-y-3 text-sm">
          <div className="font-semibold text-red-900">
            Invalidate {invalidateTarget.kind === 'sample' ? 'Sample & Child Results' : 'Laboratory Result'}: {invalidateTarget.label}
          </div>
          <p className="text-red-800">Invalidated records remain in the audit trail but are strictly excluded from generation intensity, troubleshooting diagnostics, and compliance reports.</p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <input
              required
              minLength={3}
              placeholder="Mandatory invalidation reason (e.g. Lab balance tare error)"
              value={invalidateReason}
              onChange={(e) => setInvalidateReason(e.target.value)}
              className="border border-red-300 bg-white rounded px-2.5 py-1.5"
            />
            <select
              aria-label="Optional superseding record"
              value={supersedingId}
              onChange={(e) => setSupersedingId(e.target.value)}
              className="border border-red-300 bg-white rounded px-2.5 py-1.5"
            >
              <option value="">No superseding replacement (optional)</option>
              {(invalidateTarget.kind === 'sample' ? validSamples : validResults)
                .filter((x) => x.id !== invalidateTarget.id)
                .map((x) => (
                  <option key={x.id} value={x.id}>
                    {invalidateTarget.kind === 'sample'
                      ? `${x.sample_code} (${x.collection_date})`
                      : `${x.sample_code} · ${x.parameter_name} = ${x.result_value} ${x.unit}`}
                  </option>
                ))}
            </select>
          </div>
          <div className="flex items-center gap-2">
            <button type="submit" className="px-3.5 py-1.5 bg-red-700 hover:bg-red-800 text-white rounded font-medium">
              Confirm Invalidation
            </button>
            <button type="button" onClick={() => setInvalidateTarget(null)} className="px-3.5 py-1.5 bg-white border border-slate-300 text-slate-700 rounded">
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* Register Sample + Method A Direct Entry + Method B Raw Calculation */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <form onSubmit={handleRegisterSample} className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <h2 className="text-base font-semibold text-slate-900">1. Register Laboratory Sample</h2>
          <div className="space-y-2.5 text-sm">
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="smp-stream">Sludge Stream</label>
              <select id="smp-stream" value={sampleForm.streamId} onChange={(e) => setSampleForm({ ...sampleForm, streamId: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white">
                <option value="">General / Stage Sample</option>
                {streams.map((s) => (
                  <option key={s.id} value={s.id}>{s.stream_name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="smp-loc">Sample Location</label>
              <input id="smp-loc" required value={sampleForm.sampleLocation} onChange={(e) => setSampleForm({ ...sampleForm, sampleLocation: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-slate-600 mb-1" htmlFor="smp-date">Collection Date</label>
                <input id="smp-date" type="date" required value={sampleForm.collectionDate} onChange={(e) => setSampleForm({ ...sampleForm, collectionDate: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
              </div>
              <div>
                <label className="block text-slate-600 mb-1" htmlFor="smp-type">Sample Type</label>
                <select id="smp-type" value={sampleForm.sampleType} onChange={(e) => setSampleForm({ ...sampleForm, sampleType: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white">
                  <option value="grab">Grab</option>
                  <option value="composite">Composite</option>
                  <option value="filter_cake">Filter Cake</option>
                  <option value="settling_cylinder">Settling Cylinder</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="smp-lab">Laboratory &amp; Report No.</label>
              <input id="smp-lab" value={sampleForm.labName} onChange={(e) => setSampleForm({ ...sampleForm, labName: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
            </div>
          </div>
          <button id="smp-submit-btn" type="submit" className="w-full px-4 py-2 text-sm font-medium text-white bg-slate-800 hover:bg-slate-900 rounded">
            Register Sample
          </button>
        </form>

        {/* Method A: Direct Lab Result */}
        <form onSubmit={handleDirectResult} className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <h2 className="text-base font-semibold text-slate-900">Method A · Direct Laboratory Result</h2>
          <div className="space-y-2.5 text-sm">
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="dir-smp">Sample (valid only)</label>
              <select id="dir-smp" required value={directForm.sampleId} onChange={(e) => setDirectForm({ ...directForm, sampleId: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white">
                <option value="">Select sample...</option>
                {validSamples.map((s) => (
                  <option key={s.id} value={s.id}>{s.sample_code} · {s.collection_date}</option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-slate-600 mb-1" htmlFor="dir-cat">Category</label>
                <select id="dir-cat" value={directForm.parameterCategory} onChange={(e) => setDirectForm({ ...directForm, parameterCategory: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white">
                  <option value="physical">Physical</option>
                  <option value="chemical">Chemical</option>
                </select>
              </div>
              <div>
                <label className="block text-slate-600 mb-1" htmlFor="dir-param">Parameter</label>
                <input id="dir-param" required placeholder="pH, Oil & Grease, Cr" value={directForm.parameterName} onChange={(e) => setDirectForm({ ...directForm, parameterName: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-slate-600 mb-1" htmlFor="dir-val">Reported Value</label>
                <input id="dir-val" type="number" step="0.001" required value={directForm.resultValue} onChange={(e) => setDirectForm({ ...directForm, resultValue: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
              </div>
              <div>
                <label className="block text-slate-600 mb-1" htmlFor="dir-unit">Unit</label>
                <input id="dir-unit" required value={directForm.unit} onChange={(e) => setDirectForm({ ...directForm, unit: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
              </div>
            </div>
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="dir-origin">Origin &amp; Basis</label>
              <div className="grid grid-cols-2 gap-2">
                <select id="dir-origin" value={directForm.resultOrigin} onChange={(e) => setDirectForm({ ...directForm, resultOrigin: e.target.value })} className="border border-slate-300 rounded px-2 py-1.5 bg-white">
                  <option value="lab_reported">Lab Reported</option>
                  <option value="measured">Measured</option>
                  <option value="estimated">Estimated</option>
                  <option value="operator_observation">Operator Obs.</option>
                </select>
                <select id="dir-basis" aria-label="Sample basis" value={directForm.sampleBasis} onChange={(e) => setDirectForm({ ...directForm, sampleBasis: e.target.value })} className="border border-slate-300 rounded px-2 py-1.5 bg-white">
                  <option value="wet_weight">Wet weight</option>
                  <option value="dry_weight">Dry weight</option>
                  <option value="volume">Volume (volumetric)</option>
                  <option value="wastewater">Wastewater</option>
                  <option value="cylinder">Settling cylinder</option>
                </select>
              </div>
              <p className="text-[11px] text-slate-500 mt-1">
                Total Solids (TS) entries must use wet-mass percentage units (e.g. % or % w/w) on a Wet weight basis.
              </p>
            </div>
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="dir-verif">Verification Status</label>
              <select id="dir-verif" value={directForm.verificationStatus} onChange={(e) => setDirectForm({ ...directForm, verificationStatus: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white">
                <option value="confirmed">Confirmed</option>
                <option value="verified">Verified</option>
                <option value="pending_verification">Pending verification (unconfirmed method/duration)</option>
                <option value="provisional">Provisional</option>
              </select>
            </div>
          </div>
          <button id="dir-submit-btn" type="submit" className="w-full px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded">
            Save Direct Result
          </button>
        </form>

        {/* Method B: Raw Laboratory Measurement */}
        <form onSubmit={handleRawTest} className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-slate-900">Method B · Raw Lab Calculation</h2>
          </div>
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded text-sm">
            <button id="raw-tab-moisture" type="button" onClick={() => setRawTab('moisture_ts')} className={`flex-1 py-1 rounded font-medium ${rawTab === 'moisture_ts' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}>
              Moisture/TS
            </button>
            <button id="raw-tab-settling" type="button" onClick={() => setRawTab('settling')} className={`flex-1 py-1 rounded font-medium ${rawTab === 'settling' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}>
              Settling
            </button>
            <button id="raw-tab-cake" type="button" onClick={() => setRawTab('dewaterability')} className={`flex-1 py-1 rounded font-medium ${rawTab === 'dewaterability' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}>
              Cake Test
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2 text-sm">
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="raw-smp">Sample (valid only)</label>
              <select id="raw-smp" required value={rawSampleId} onChange={(e) => setRawSampleId(e.target.value)} className="w-full border border-slate-300 rounded px-2 py-1.5 bg-white">
                <option value="">Select sample...</option>
                {validSamples.map((s) => (
                  <option key={s.id} value={s.id}>{s.sample_code}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="raw-date">Test Date</label>
              <input id="raw-date" type="date" required value={rawDate} onChange={(e) => setRawDate(e.target.value)} className="w-full border border-slate-300 rounded px-2 py-1.5" />
            </div>
          </div>

          {rawTab === 'moisture_ts' && (
            <div className="grid grid-cols-3 gap-2 text-sm">
              <div>
                <label className="block text-slate-600 mb-1" htmlFor="raw-empty">Empty Dish (g)</label>
                <input id="raw-empty" type="number" step="0.01" required placeholder="e.g. 20" value={moistInputs.emptyContainerMassG} onChange={(e) => setMoistInputs({ ...moistInputs, emptyContainerMassG: e.target.value })} className="w-full border border-slate-300 rounded px-2 py-1.5" />
              </div>
              <div>
                <label className="block text-slate-600 mb-1" htmlFor="raw-wet">Dish+Wet (g)</label>
                <input id="raw-wet" type="number" step="0.01" required placeholder="e.g. 120" value={moistInputs.containerPlusWetMassG} onChange={(e) => setMoistInputs({ ...moistInputs, containerPlusWetMassG: e.target.value })} className="w-full border border-slate-300 rounded px-2 py-1.5" />
              </div>
              <div>
                <label className="block text-slate-600 mb-1" htmlFor="raw-dry">Dish+Dry (g)</label>
                <input id="raw-dry" type="number" step="0.01" required placeholder="e.g. 35" value={moistInputs.containerPlusDryMassG} onChange={(e) => setMoistInputs({ ...moistInputs, containerPlusDryMassG: e.target.value })} className="w-full border border-slate-300 rounded px-2 py-1.5" />
              </div>
            </div>
          )}

          {rawTab === 'settling' && (
            <div className="grid grid-cols-3 gap-2 text-sm">
              <div>
                <label className="block text-slate-600 mb-1" htmlFor="set-init">Initial (mL)</label>
                <input id="set-init" type="number" required placeholder="e.g. 1000" value={settlingInputs.initialSampleVolumeMl} onChange={(e) => setSettlingInputs({ ...settlingInputs, initialSampleVolumeMl: e.target.value })} className="w-full border border-slate-300 rounded px-2 py-1.5" />
              </div>
              <div>
                <label className="block text-slate-600 mb-1" htmlFor="set-vol">Settled (mL)</label>
                <input id="set-vol" type="number" required placeholder="e.g. 250" value={settlingInputs.settledSludgeVolumeMl} onChange={(e) => setSettlingInputs({ ...settlingInputs, settledSludgeVolumeMl: e.target.value })} className="w-full border border-slate-300 rounded px-2 py-1.5" />
              </div>
              <div>
                <label className="block text-slate-600 mb-1" htmlFor="set-dur">Duration (min)</label>
                <input id="set-dur" type="number" placeholder="e.g. 30" value={settlingInputs.durationMinutes} onChange={(e) => setSettlingInputs({ ...settlingInputs, durationMinutes: e.target.value })} className="w-full border border-slate-300 rounded px-2 py-1.5" />
              </div>
            </div>
          )}

          {rawTab === 'dewaterability' && (
            <div className="grid grid-cols-2 gap-2 text-sm">
              <div>
                <label className="block text-slate-600 mb-1" htmlFor="dew-wet">Wet Cake (g)</label>
                <input id="dew-wet" type="number" step="0.01" required placeholder="e.g. 120" value={dewatInputs.wetCakeMassG} onChange={(e) => setDewatInputs({ ...dewatInputs, wetCakeMassG: e.target.value })} className="w-full border border-slate-300 rounded px-2 py-1.5" />
              </div>
              <div>
                <label className="block text-slate-600 mb-1" htmlFor="dew-dry">Dry Cake (g)</label>
                <input id="dew-dry" type="number" step="0.01" required placeholder="e.g. 18" value={dewatInputs.dryCakeMassG} onChange={(e) => setDewatInputs({ ...dewatInputs, dryCakeMassG: e.target.value })} className="w-full border border-slate-300 rounded px-2 py-1.5" />
              </div>
              <div>
                <label className="block text-slate-600 mb-1" htmlFor="dew-eq">Equipment</label>
                <input id="dew-eq" value={dewatInputs.equipmentName} onChange={(e) => setDewatInputs({ ...dewatInputs, equipmentName: e.target.value })} className="w-full border border-slate-300 rounded px-2 py-1.5" />
              </div>
              <div>
                <label className="block text-slate-600 mb-1" htmlFor="dew-bar">Pressure (bar)</label>
                <input id="dew-bar" type="number" step="0.1" placeholder="e.g. 2" value={dewatInputs.pressureBar} onChange={(e) => setDewatInputs({ ...dewatInputs, pressureBar: e.target.value })} className="w-full border border-slate-300 rounded px-2 py-1.5" />
              </div>
            </div>
          )}

          <button id="raw-submit-btn" type="submit" className="w-full px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded">
            Calculate &amp; Store Result
          </button>
        </form>
      </div>

      {/* Trends Chart & Results Register */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <h2 className="text-base font-semibold text-slate-900 mb-3">Characterisation &amp; Settling Trends (Valid Records)</h2>
          {chartRows.length === 0 ? (
            <div className="h-60 flex items-center justify-center text-sm text-slate-500">No laboratory trends available yet</div>
          ) : (
            <div className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartRows}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="label" tick={{ fontSize: 12 }} />
                  <YAxis tick={{ fontSize: 12 }} />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Line type="monotone" dataKey="moisture" name="Moisture (%)" stroke="#b45309" />
                  <Line type="monotone" dataKey="ts" name="Total Solids (%)" stroke="#0f766e" />
                  <Line type="monotone" dataKey="settling" name="Settled Vol (mL/L)" stroke="#1d4ed8" />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <h2 className="text-base font-semibold text-slate-900 mb-3">Raw Laboratory Test Provenance</h2>
          <div className="space-y-2 max-h-60 overflow-y-auto">
            {rawTests.map((rt) => {
              const out = JSON.parse(rt.outputs_json || '{}');
              const prov = JSON.parse(rt.provenance_json || '{}');
              return (
                <div key={rt.id} className={`border rounded p-2.5 text-sm flex items-center justify-between gap-2 ${rt.sample_is_invalidated ? 'border-red-200 bg-red-50/40' : 'border-slate-200'}`}>
                  <div>
                    <div className="font-semibold text-slate-900">
                      {rt.sample_code} · {rt.test_type.toUpperCase()} ({rt.test_date})
                      {rt.sample_is_invalidated ? ' [Invalidated]' : ''}
                    </div>
                    <div className="font-mono-tabular text-slate-600 mt-0.5">
                      {Object.entries(out).map(([k, v]) => `${k}: ${v}`).join(' · ')}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setProvenance(prov)}
                    className="text-teal-700 hover:underline font-medium shrink-0"
                  >
                    Formula
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Registered Samples Register */}
      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <h2 className="text-base font-semibold text-slate-900">Registered Laboratory Samples</h2>
          <label className="inline-flex items-center gap-2 text-sm text-slate-600 cursor-pointer">
            <input
              type="checkbox"
              checked={showInvalidated}
              onChange={(e) => setShowInvalidated(e.target.checked)}
            />
            <span>Show invalidated samples &amp; results</span>
          </label>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <th className="text-left p-2">Sample Code</th>
                <th className="text-left p-2">Date</th>
                <th className="text-left p-2">Stream</th>
                <th className="text-left p-2">Location</th>
                <th className="text-left p-2">Type</th>
                <th className="text-left p-2">Status</th>
                <th className="text-right p-2">Action</th>
              </tr>
            </thead>
            <tbody>
              {visibleSamples.map((s) => (
                <tr key={s.id} className={`border-b border-slate-100 ${s.is_invalidated ? 'bg-red-50/40 text-slate-500' : ''}`}>
                  <td className="p-2 font-mono-tabular font-medium text-slate-900">{s.sample_code}</td>
                  <td className="p-2 font-mono-tabular">{s.collection_date}</td>
                  <td className="p-2">{s.stream_name || 'General'}</td>
                  <td className="p-2">{s.sample_location}</td>
                  <td className="p-2">{s.sample_type.replace('_', ' ')}</td>
                  <td className="p-2">
                    {s.is_invalidated ? (
                      <StatusLabel status="critical" text={`Invalidated: ${s.invalidation_reason || ''}`} />
                    ) : (
                      <StatusLabel status="confirmed" text="Valid" />
                    )}
                  </td>
                  <td className="p-2 text-right">
                    {!s.is_invalidated && (
                      <button
                        type="button"
                        onClick={() => {
                          setInvalidateTarget({ kind: 'sample', id: s.id, label: `${s.sample_code} (${s.collection_date})` });
                          setInvalidateReason('');
                          setSupersedingId('');
                        }}
                        className="text-red-700 hover:underline font-medium"
                      >
                        Invalidate
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Results Table */}
      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <h2 className="text-base font-semibold text-slate-900 mb-3">Laboratory Results Register</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <th className="text-left p-2">Date</th>
                <th className="text-left p-2">Sample</th>
                <th className="text-left p-2">Parameter</th>
                <th className="text-right p-2">Result</th>
                <th className="text-left p-2">Origin / Entry</th>
                <th className="text-left p-2">Status</th>
                <th className="text-left p-2">Notes</th>
                <th className="text-right p-2">Actions</th>
              </tr>
            </thead>
            <tbody>
              {visibleResults.map((r) => {
                const isInv = Boolean(r.is_invalidated || r.sample_is_invalidated);
                return (
                  <tr key={r.id} className={`border-b border-slate-100 ${isInv ? 'bg-red-50/40 text-slate-500' : ''}`}>
                    <td className="p-2 font-mono-tabular">{r.collection_date}</td>
                    <td className="p-2 font-mono-tabular text-slate-600">{r.sample_code}</td>
                    <td className="p-2 font-medium text-slate-900">{r.parameter_name}</td>
                    <td className="p-2 text-right font-mono-tabular font-semibold">
                      {r.result_value ?? r.result_text ?? '—'} {r.unit}
                    </td>
                    <td className="p-2 text-slate-600">{r.result_origin} · {r.entry_method}</td>
                    <td className="p-2">
                      {isInv ? (
                        <StatusLabel status="critical" text={`Invalidated${r.invalidation_reason ? `: ${r.invalidation_reason}` : ''}`} />
                      ) : (
                        <StatusLabel
                          status={r.verification_status === 'confirmed' || r.verification_status === 'verified' ? 'confirmed' : 'pending'}
                          text={r.verification_status}
                        />
                      )}
                    </td>
                    <td className="p-2 text-slate-500 max-w-xs truncate">{r.notes || '—'}</td>
                    <td className="p-2 text-right whitespace-nowrap space-x-2">
                      {!isInv && !['confirmed', 'verified'].includes(r.verification_status) && (
                        <button
                          type="button"
                          onClick={() => handleVerifyResult(r.id)}
                          className="text-teal-700 hover:underline font-medium"
                        >
                          Verify
                        </button>
                      )}
                      {!isInv && (
                        <button
                          type="button"
                          onClick={() => {
                            setInvalidateTarget({ kind: 'result', id: r.id, label: `${r.sample_code} · ${r.parameter_name}` });
                            setInvalidateReason('');
                            setSupersedingId('');
                          }}
                          className="text-red-700 hover:underline font-medium"
                        >
                          Invalidate
                        </button>
                      )}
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
