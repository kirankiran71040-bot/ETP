import React, { useEffect, useState } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import { apiFetch } from '../api/client';
import { usePlant } from '../context/PlantContext';
import { AutomationSubmitResult, useAutomationFormBridge } from '../context/AutomationContext';
import { AlertBanner, EmptyState, LoadingBlock, PageHeader, StatusLabel, UnitText } from '../components/ui';

export function VolumeReductionPage() {
  const { activePlantId } = usePlant();
  const [loading, setLoading] = useState(true);
  const [batches, setBatches] = useState<any[]>([]);
  const [stages, setStages] = useState<any[]>([]);
  const [adjustments, setAdjustments] = useState<any[]>([]);
  const [splits, setSplits] = useState<any[]>([]);
  const [streams, setStreams] = useState<any[]>([]);
  const [selectedBatchId, setSelectedBatchId] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'critical'; msg: string } | null>(null);

  const [batchForm, setBatchForm] = useState({
    generationDate: '2026-11-10',
    streamId: '',
    initialVolumeL: '1000',
    initialMassKg: '',
    initialMoisturePct: '',
    initialTsPct: '',
    currentLocation: 'Thickening Tank',
  });

  const [stageForm, setStageForm] = useState({
    stageType: 'thickening',
    processDatetime: '2026-11-10T10:00',
    beforeVolumeL: '1000',
    afterVolumeL: '600',
    beforeMassKg: '',
    afterMassKg: '',
    beforeMoisturePct: '',
    afterMoisturePct: '',
    beforeTsPct: '',
    afterTsPct: '',
    separatedLiquidMassKg: '',
    separatedLiquidL: '400',
    separatedLiquidDensityKgM3: '',
    separatedLiquidDensitySourceType: 'measured' as 'measured' | 'approved_assumption',
    separatedLiquidDensitySourceRef: '',
    separatedLiquidTsPct: '',
    separatedLiquidType: 'Supernatant',
    conditioningChemical: '',
    chemicalDosage: '',
  });

  const [adjForm, setAdjForm] = useState({
    adjustmentType: 'adjustment',
    deltaVolumeL: '',
    operatorName: 'ETP Shift Engineer',
    adjustmentDate: '2026-11-10',
    reason: '',
  });

  const [splitForm, setSplitForm] = useState({
    splitVolumeL: '',
    splitDate: '2026-11-10',
    newLocation: 'Solar Drying Bed 2',
    reason: '',
  });

  const loadData = async () => {
    setLoading(true);
    try {
      const [bData, cfg] = await Promise.all([
        apiFetch(`/batches?plantId=${activePlantId}`),
        apiFetch(`/configurations?plantId=${activePlantId}`),
      ]);
      setBatches(bData.batches || []);
      setStages(bData.stages || []);
      setAdjustments(bData.adjustments || []);
      setSplits(bData.splits || []);
      setStreams(cfg.streams || []);
      if (bData.batches?.length > 0 && !selectedBatchId) {
        setSelectedBatchId(bData.batches[0].id);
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

  const submitCreateBatch = async (): Promise<AutomationSubmitResult> => {
    setFeedback(null);
    try {
      const created = await apiFetch<{ batch: any }>('/batches', {
        method: 'POST',
        body: JSON.stringify({
          plantId: activePlantId,
          streamId: batchForm.streamId ? Number(batchForm.streamId) : null,
          generationDate: batchForm.generationDate,
          initialVolumeL: Number(batchForm.initialVolumeL),
          initialMassKg: batchForm.initialMassKg ? Number(batchForm.initialMassKg) : null,
          initialMoisturePct: batchForm.initialMoisturePct ? Number(batchForm.initialMoisturePct) : null,
          initialTsPct: batchForm.initialTsPct ? Number(batchForm.initialTsPct) : null,
          currentLocation: batchForm.currentLocation,
        }),
      });
      setSelectedBatchId(created.batch.id);
      await loadData();
      const message = `Batch ${created.batch.batch_code} created.`;
      setFeedback({ tone: 'success', msg: message });
      return { ok: true, message, createdId: created.batch.id };
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
      return { ok: false, conflict: err.status === 409, message: err.message };
    }
  };

  const handleCreateBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitCreateBatch();
  };

  useAutomationFormBridge('volume_batch', {
    setField: (fieldId, val) => {
      const s = String(val);
      setBatchForm((prev) => {
        if (fieldId === 'bch-date') return { ...prev, generationDate: s };
        if (fieldId === 'bch-vol') return { ...prev, initialVolumeL: s };
        if (fieldId === 'bch-loc') return { ...prev, currentLocation: s };
        return prev;
      });
    },
    submit: submitCreateBatch,
  });

  const submitStage = async (): Promise<AutomationSubmitResult> => {
    const targetBatchId = selectedBatchId ?? batches[0]?.id;
    if (!targetBatchId) {
      return { ok: false, message: 'No active sludge batch selected — create a batch first.' };
    }
    setFeedback(null);
    try {
      await apiFetch('/handling-stages', {
        method: 'POST',
        body: JSON.stringify({
          batchId: targetBatchId,
          stageType: stageForm.stageType,
          processDatetime: stageForm.processDatetime,
          beforeVolumeL: Number(stageForm.beforeVolumeL),
          afterVolumeL: Number(stageForm.afterVolumeL),
          beforeMassKg: stageForm.beforeMassKg ? Number(stageForm.beforeMassKg) : null,
          afterMassKg: stageForm.afterMassKg ? Number(stageForm.afterMassKg) : null,
          beforeMoisturePct: stageForm.beforeMoisturePct ? Number(stageForm.beforeMoisturePct) : null,
          afterMoisturePct: stageForm.afterMoisturePct ? Number(stageForm.afterMoisturePct) : null,
          beforeTsPct: stageForm.beforeTsPct ? Number(stageForm.beforeTsPct) : null,
          afterTsPct: stageForm.afterTsPct ? Number(stageForm.afterTsPct) : null,
          separatedLiquidMassKg: stageForm.separatedLiquidMassKg ? Number(stageForm.separatedLiquidMassKg) : null,
          separatedLiquidL: stageForm.separatedLiquidL ? Number(stageForm.separatedLiquidL) : null,
          separatedLiquidDensityKgM3: stageForm.separatedLiquidDensityKgM3 ? Number(stageForm.separatedLiquidDensityKgM3) : null,
          separatedLiquidDensitySourceType: stageForm.separatedLiquidDensityKgM3 ? stageForm.separatedLiquidDensitySourceType : null,
          separatedLiquidDensitySourceRef: stageForm.separatedLiquidDensityKgM3 ? stageForm.separatedLiquidDensitySourceRef || null : null,
          separatedLiquidTsPct: stageForm.separatedLiquidTsPct ? Number(stageForm.separatedLiquidTsPct) : null,
          separatedLiquidType: stageForm.separatedLiquidType || null,
          conditioningChemical: stageForm.conditioningChemical || null,
          chemicalDosage: stageForm.chemicalDosage || null,
        }),
      });
      await loadData();
      const message = 'Handling stage logged and stage-wise & overall volume reduction updated.';
      setFeedback({ tone: 'success', msg: message });
      return { ok: true, message };
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
      return { ok: false, conflict: err.status === 409, message: err.message };
    }
  };

  const handleAddStage = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitStage();
  };

  const handleAddAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetBatchId = selectedBatchId ?? batches[0]?.id;
    if (!targetBatchId) return;
    setFeedback(null);
    try {
      await apiFetch('/batch-adjustments', {
        method: 'POST',
        body: JSON.stringify({
          batchId: targetBatchId,
          adjustmentType: adjForm.adjustmentType,
          deltaVolumeL: Number(adjForm.deltaVolumeL),
          operatorName: adjForm.operatorName,
          adjustmentDate: adjForm.adjustmentDate,
          reason: adjForm.reason,
        }),
      });
      setAdjForm((prev) => ({ ...prev, deltaVolumeL: '', reason: '' }));
      await loadData();
      setFeedback({ tone: 'success', msg: 'Audited batch volume adjustment logged.' });
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    }
  };

  const handleSplitBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetBatchId = selectedBatchId ?? batches[0]?.id;
    if (!targetBatchId) return;
    setFeedback(null);
    try {
      const res = await apiFetch<{ childBatch: any }>('/batch-splits', {
        method: 'POST',
        body: JSON.stringify({
          parentBatchId: targetBatchId,
          splitVolumeL: Number(splitForm.splitVolumeL),
          splitDate: splitForm.splitDate,
          newLocation: splitForm.newLocation,
          reason: splitForm.reason,
        }),
      });
      setSplitForm({ splitVolumeL: '', splitDate: '2026-11-10', newLocation: 'Solar Drying Bed 2', reason: '' });
      await loadData();
      setFeedback({ tone: 'success', msg: `Batch split created child batch ${res.childBatch.batch_code}.` });
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    }
  };

  useAutomationFormBridge('volume_stage', {
    setField: (fieldId, val) => {
      const s = String(val);
      if (fieldId === 'st-bch') {
        setSelectedBatchId(Number(s));
        return;
      }
      setStageForm((prev) => {
        if (fieldId === 'st-type') return { ...prev, stageType: s };
        if (fieldId === 'st-bef') return { ...prev, beforeVolumeL: s };
        if (fieldId === 'st-aft') return { ...prev, afterVolumeL: s };
        if (fieldId === 'st-liq') return { ...prev, separatedLiquidL: s };
        if (fieldId === 'st-chem') return { ...prev, conditioningChemical: s };
        return prev;
      });
    },
    submit: submitStage,
  });

  if (loading && batches.length === 0) return <LoadingBlock label="Loading batch volume reduction records..." />;

  const activeBatch = batches.find((b) => b.id === selectedBatchId) || batches[0] || null;
  const batchStages = activeBatch ? stages.filter((s) => s.batch_id === activeBatch.id) : [];
  const batchAdjustments = activeBatch ? adjustments.filter((a) => a.batch_id === activeBatch.id) : [];
  const batchSplits = activeBatch
    ? splits.filter((s) => s.parent_batch_id === activeBatch.id || s.child_batch_id === activeBatch.id)
    : [];

  const volumeChartData = activeBatch
    ? [
        {
          step: 'Initial',
          volumeM3: activeBatch.initial_volume_m3 ?? Number((activeBatch.initial_volume_l / 1000).toFixed(4)),
        },
        ...batchStages.map((s) => ({
          step: s.stage_type.replace('_', ' '),
          volumeM3: s.after_volume_m3 ?? Number((s.after_volume_l / 1000).toFixed(4)),
        })),
      ]
    : [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Sludge Volume & Moisture Reduction"
        subtitle="Batch-based workflow tracking thickening, conditioning, dewatering, and drying with stage-wise continuity enforcement, audited batch adjustments/splits, separated liquid TS%, and solids-conservation safeguards."
      />

      {feedback && (
        <AlertBanner
          tone={feedback.tone === 'success' ? 'success' : 'critical'}
          title={feedback.tone === 'success' ? 'Batch Updated' : 'Validation Error'}
          message={feedback.msg}
        />
      )}

      <AlertBanner
        tone="info"
        title="Solids & Contaminant Conservation Safeguard"
        message="Volume reduction reflects water removal only. Dry solids and contaminants remain conserved across filter cake, filtrate, centrate, and separated liquid streams. Inter-stage volumes must match within configured tolerance unless an audited adjustment or batch split is recorded."
      />

      {/* Create Batch + Add Handling Stage */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form onSubmit={handleCreateBatch} className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <h2 className="text-base font-semibold text-slate-900">Create Handling Batch</h2>
          <div className="grid grid-cols-2 gap-3 text-sm">
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="bch-date">Generation Date</label>
              <input id="bch-date" type="date" required value={batchForm.generationDate} onChange={(e) => setBatchForm({ ...batchForm, generationDate: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
            </div>
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="bch-stream">Sludge Stream</label>
              <select id="bch-stream" value={batchForm.streamId} onChange={(e) => setBatchForm({ ...batchForm, streamId: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white">
                <option value="">Select stream...</option>
                {streams.map((s) => (
                  <option key={s.id} value={s.id}>{s.stream_name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="bch-vol">Initial Volume (L)</label>
              <input id="bch-vol" type="number" step="0.1" required value={batchForm.initialVolumeL} onChange={(e) => setBatchForm({ ...batchForm, initialVolumeL: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
            </div>
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="bch-loc">Current Location</label>
              <input id="bch-loc" required value={batchForm.currentLocation} onChange={(e) => setBatchForm({ ...batchForm, currentLocation: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
            </div>
          </div>
          <button id="bch-submit-btn" type="submit" className="px-4 py-2 text-sm font-medium text-white bg-slate-800 hover:bg-slate-900 rounded">
            Create Batch
          </button>
        </form>

        <form onSubmit={handleAddStage} className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <h2 className="text-base font-semibold text-slate-900">Record Handling Stage on Selected Batch</h2>
          {!activeBatch ? (
            <p className="text-sm text-slate-500">Create a batch first to log thickening, dewatering, or drying stages.</p>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 text-sm">
                <div>
                  <label className="block text-slate-600 mb-1" htmlFor="st-bch">Batch</label>
                  <select id="st-bch" value={activeBatch.id} onChange={(e) => setSelectedBatchId(Number(e.target.value))} className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white">
                    {batches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.batch_code} (Cur: {b.current_volume_m3 ?? Number((b.current_volume_l / 1000).toFixed(4))} m³)
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-slate-600 mb-1" htmlFor="st-type">Stage Type</label>
                  <select id="st-type" value={stageForm.stageType} onChange={(e) => setStageForm({ ...stageForm, stageType: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white">
                    <option value="thickening">Thickening</option>
                    <option value="conditioning">Conditioning</option>
                    <option value="dewatering">Dewatering</option>
                    <option value="solar_drying">Solar Drying</option>
                    <option value="mechanical_drying">Mechanical Drying</option>
                    <option value="thermal_drying">Thermal Drying</option>
                  </select>
                </div>
                <div>
                  <label className="block text-slate-600 mb-1" htmlFor="st-bef">Before Volume (L)</label>
                  <input id="st-bef" type="number" step="0.1" required value={stageForm.beforeVolumeL} onChange={(e) => setStageForm({ ...stageForm, beforeVolumeL: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
                </div>
                <div>
                  <label className="block text-slate-600 mb-1" htmlFor="st-aft">After Volume (L)</label>
                  <input id="st-aft" type="number" step="0.1" required value={stageForm.afterVolumeL} onChange={(e) => setStageForm({ ...stageForm, afterVolumeL: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
                </div>
                <div>
                  <label className="block text-slate-600 mb-1" htmlFor="st-liq-mass">Separated Liquid Mass (kg, Opt. A)</label>
                  <input id="st-liq-mass" type="number" step="0.1" placeholder="Measured kg" value={stageForm.separatedLiquidMassKg} onChange={(e) => setStageForm({ ...stageForm, separatedLiquidMassKg: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
                </div>
                <div>
                  <label className="block text-slate-600 mb-1" htmlFor="st-liq">Separated Liquid Vol (L, Opt. B)</label>
                  <input id="st-liq" type="number" step="0.1" value={stageForm.separatedLiquidL} onChange={(e) => setStageForm({ ...stageForm, separatedLiquidL: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
                </div>
                <div>
                  <label className="block text-slate-600 mb-1" htmlFor="st-liq-dens">Liquid Density (kg/m³, Opt. B)</label>
                  <input id="st-liq-dens" type="number" step="0.1" placeholder="Required if using L" value={stageForm.separatedLiquidDensityKgM3} onChange={(e) => setStageForm({ ...stageForm, separatedLiquidDensityKgM3: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
                </div>
                <div>
                  <label className="block text-slate-600 mb-1" htmlFor="st-liq-ts">Separated Liquid TS% (opt.)</label>
                  <input id="st-liq-ts" type="number" step="0.01" placeholder="e.g. 0.15" value={stageForm.separatedLiquidTsPct} onChange={(e) => setStageForm({ ...stageForm, separatedLiquidTsPct: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
                </div>
                {stageForm.separatedLiquidDensityKgM3 && (
                  <>
                    <div>
                      <label className="block text-slate-600 mb-1" htmlFor="st-liq-dsrc">Liquid Density Basis</label>
                      <select id="st-liq-dsrc" value={stageForm.separatedLiquidDensitySourceType} onChange={(e) => setStageForm({ ...stageForm, separatedLiquidDensitySourceType: e.target.value as 'measured' | 'approved_assumption' })} className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white">
                        <option value="measured">Lab / Hydrometer Measured</option>
                        <option value="approved_assumption">Approved Density Assumption</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-slate-600 mb-1" htmlFor="st-liq-dref">Density Source Ref.</label>
                      <input id="st-liq-dref" required placeholder="e.g. Lab Slip L-2026-11" value={stageForm.separatedLiquidDensitySourceRef} onChange={(e) => setStageForm({ ...stageForm, separatedLiquidDensitySourceRef: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
                    </div>
                  </>
                )}
                <div className="col-span-2">
                  <label className="block text-slate-600 mb-1" htmlFor="st-chem">Conditioning Chemical (optional)</label>
                  <input id="st-chem" placeholder="e.g. Cationic Polymer (trial)" value={stageForm.conditioningChemical} onChange={(e) => setStageForm({ ...stageForm, conditioningChemical: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
                </div>
              </div>
              <button id="st-submit-btn" type="submit" className="px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded">
                Record Stage &amp; Compute Reduction
              </button>
            </>
          )}
        </form>
      </div>

      {/* Audited Batch Volume Adjustment & Batch Split Forms */}
      {activeBatch && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <form onSubmit={handleAddAdjustment} className="bg-white border border-slate-200 rounded-lg p-5 space-y-3 text-sm">
            <h2 className="text-base font-semibold text-slate-900">Audited Batch Volume Adjustment ({activeBatch.batch_code})</h2>
            <div className="grid grid-cols-2 gap-3">
              <select aria-label="Adjustment type" value={adjForm.adjustmentType} onChange={(e) => setAdjForm({ ...adjForm, adjustmentType: e.target.value })} className="border border-slate-300 rounded px-2.5 py-1.5 bg-white">
                <option value="adjustment">Audit Adjustment (+/-)</option>
                <option value="addition">Sludge Addition (+)</option>
                <option value="mixing">Batch Mixing (+/-)</option>
                <option value="measurement_correction">Measurement Correction</option>
              </select>
              <input type="number" step="0.1" required placeholder="Delta Volume (+/- L)" value={adjForm.deltaVolumeL} onChange={(e) => setAdjForm({ ...adjForm, deltaVolumeL: e.target.value })} className="border border-slate-300 rounded px-2.5 py-1.5" />
              <input required placeholder="Operator Name" value={adjForm.operatorName} onChange={(e) => setAdjForm({ ...adjForm, operatorName: e.target.value })} className="border border-slate-300 rounded px-2.5 py-1.5" />
              <input type="date" required aria-label="Adjustment date" value={adjForm.adjustmentDate} onChange={(e) => setAdjForm({ ...adjForm, adjustmentDate: e.target.value })} className="border border-slate-300 rounded px-2.5 py-1.5" />
              <input required placeholder="Mandatory audit reason (min 3 chars)" value={adjForm.reason} onChange={(e) => setAdjForm({ ...adjForm, reason: e.target.value })} className="col-span-2 border border-slate-300 rounded px-2.5 py-1.5" />
            </div>
            <button type="submit" className="px-4 py-1.5 font-medium text-white bg-slate-800 hover:bg-slate-900 rounded">
              Post Batch Adjustment
            </button>
          </form>

          <form onSubmit={handleSplitBatch} className="bg-white border border-slate-200 rounded-lg p-5 space-y-3 text-sm">
            <h2 className="text-base font-semibold text-slate-900">Split Batch to Child Batch ({activeBatch.batch_code})</h2>
            <div className="grid grid-cols-2 gap-3">
              <input type="number" step="0.1" required placeholder="Split Volume (L)" value={splitForm.splitVolumeL} onChange={(e) => setSplitForm({ ...splitForm, splitVolumeL: e.target.value })} className="border border-slate-300 rounded px-2.5 py-1.5" />
              <input type="date" required value={splitForm.splitDate} onChange={(e) => setSplitForm({ ...splitForm, splitDate: e.target.value })} className="border border-slate-300 rounded px-2.5 py-1.5" />
              <input required placeholder="Child Batch Location" value={splitForm.newLocation} onChange={(e) => setSplitForm({ ...splitForm, newLocation: e.target.value })} className="border border-slate-300 rounded px-2.5 py-1.5" />
              <input required placeholder="Split reason" value={splitForm.reason} onChange={(e) => setSplitForm({ ...splitForm, reason: e.target.value })} className="border border-slate-300 rounded px-2.5 py-1.5" />
            </div>
            <button type="submit" className="px-4 py-1.5 font-medium text-white bg-slate-800 hover:bg-slate-900 rounded">
              Split into Child Batch
            </button>
          </form>
        </div>
      )}

      {/* Batch Detail & Volume Cascade Chart */}
      {batches.length === 0 ? (
        <EmptyState
          title="No Sludge Handling Batches Recorded"
          description="Create a sludge batch above to track stage-wise thickening, dewatering, and drying volume reduction."
        />
      ) : (
        activeBatch && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <h2 className="text-base font-semibold text-slate-900 mb-2">
                <UnitText text={`Batch ${activeBatch.batch_code} Volume Cascade (m³)`} />
              </h2>
              <div className="text-sm text-slate-600 mb-3">
                Initial: <span className="font-mono-tabular font-semibold"><UnitText text={`${activeBatch.initial_volume_m3 ?? Number((activeBatch.initial_volume_l / 1000).toFixed(4))} m³`} /></span> · Current:{' '}
                <span className="font-mono-tabular font-semibold"><UnitText text={`${activeBatch.current_volume_m3 ?? Number((activeBatch.current_volume_l / 1000).toFixed(4))} m³`} /></span> · Overall Reduction:{' '}
                <span className="font-mono-tabular font-semibold text-teal-800">{activeBatch.overall_reduction_pct ?? 0}%</span>
              </div>
              <div className="h-52">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={volumeChartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="step" tick={{ fontSize: 12 }} />
                    <YAxis tick={{ fontSize: 12 }} />
                    <Tooltip />
                    <Bar dataKey="volumeM3" name="Volume (m³)" fill="#0f766e" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="lg:col-span-2 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
              <h2 className="text-base font-semibold text-slate-900">Stage-wise Reduction, Continuity &amp; Solids Balance</h2>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-slate-50 text-slate-500 border-b border-slate-200">
                      <th className="text-left p-2">#</th>
                      <th className="text-left p-2">Stage</th>
                      <th className="text-right p-2"><UnitText text="Before (m³)" /></th>
                      <th className="text-right p-2"><UnitText text="After (m³)" /></th>
                      <th className="text-right p-2">Stage Red.</th>
                      <th className="text-right p-2">Overall Red.</th>
                      <th className="text-left p-2">Continuity</th>
                      <th className="text-left p-2">Solids Balance Basis</th>
                    </tr>
                  </thead>
                  <tbody>
                    {batchStages.map((s) => (
                      <tr key={s.id} className="border-b border-slate-100">
                        <td className="p-2 font-mono-tabular">{s.stage_order}</td>
                        <td className="p-2 font-medium capitalize">{s.stage_type.replace('_', ' ')}</td>
                        <td className="p-2 text-right font-mono-tabular">{s.before_volume_m3 ?? Number((s.before_volume_l / 1000).toFixed(4))}</td>
                        <td className="p-2 text-right font-mono-tabular">{s.after_volume_m3 ?? Number((s.after_volume_l / 1000).toFixed(4))}</td>
                        <td className="p-2 text-right font-mono-tabular font-semibold text-teal-800">{s.stage_reduction_pct}%</td>
                        <td className="p-2 text-right font-mono-tabular font-semibold">{s.cumulative_reduction_pct}%</td>
                        <td className="p-2">
                          <StatusLabel
                            status={s.continuity_status === 'adjusted_with_reason' ? 'warning' : 'confirmed'}
                            text={(s.continuity_status || 'validated').replace(/_/g, ' ')}
                          />
                        </td>
                        <td className="p-2 text-slate-600">{s.solids_balance_note}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {(batchAdjustments.length > 0 || batchSplits.length > 0) && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-slate-200 text-xs">
                  {batchAdjustments.length > 0 && (
                    <div>
                      <div className="font-semibold text-slate-800 mb-1">Batch Volume Adjustments</div>
                      {batchAdjustments.map((a) => (
                        <div key={a.id} className="text-slate-600">
                          {a.adjustment_type}: {a.delta_volume_l > 0 ? `+${a.delta_volume_l}` : a.delta_volume_l} L — {a.reason}
                        </div>
                      ))}
                    </div>
                  )}
                  {batchSplits.length > 0 && (
                    <div>
                      <div className="font-semibold text-slate-800 mb-1">Batch Splits</div>
                      {batchSplits.map((sp) => (
                        <div key={sp.id} className="text-slate-600">
                          {sp.parent_batch_code} → {sp.child_batch_code} ({sp.split_volume_l} L on {sp.split_date}) — {sp.reason}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )
      )}
    </div>
  );
}
