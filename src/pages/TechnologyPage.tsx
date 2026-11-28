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
} from 'recharts';
import { apiFetch } from '../api/client';
import { usePlant } from '../context/PlantContext';
import { AlertBanner, LoadingBlock, PageHeader, StatusLabel } from '../components/ui';

export function TechnologyPage() {
  const { activePlantId } = usePlant();
  const [loading, setLoading] = useState(true);
  const [options, setOptions] = useState<any[]>([]);
  const [quotations, setQuotations] = useState<any[]>([]);
  const [operatingCosts, setOperatingCosts] = useState<any[]>([]);
  const [comparisons, setComparisons] = useState<any[]>([]);
  const [gaps, setGaps] = useState<any[]>([]);
  const [selectedTechIds, setSelectedTechIds] = useState<number[]>([]);
  const [editingScores, setEditingScores] = useState<{
    id: number;
    techName: string;
    technicalFeasibilityScore: string;
    environmentalComplianceScore: string;
    operationalSuitabilityScore: string;
    technicalAssessmentSource: string;
    environmentalAssessmentSource: string;
    operationalAssessmentSource: string;
    assessorName: string;
    assessmentDate: string;
    scoreVerificationStatus: 'pending_verification' | 'verified';
  } | null>(null);
  const [editingTechOps, setEditingTechOps] = useState<{
    id: number;
    techName: string;
    isReferenceAssumption: boolean;
    operatingCapacityValue: string;
    operatingCapacityUnit: string;
    dewateringPerformanceVerified: boolean;
    equipmentAvailability: string;
    requiredAuthorisationStatus: string;
    authorisationRef: string;
    authorisationExpiryDate: string;
    feasibilityStatus: string;
  } | null>(null);
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'critical'; msg: string } | null>(null);

  const [weights, setWeights] = useState({
    technicalFeasibility: 25,
    capex: 20,
    opex: 25,
    environmentalCompliance: 15,
    operationalSuitability: 15,
  });

  const [quoteForm, setQuoteForm] = useState({
    technologyId: '',
    supplierName: '',
    quotationNo: '',
    quotationDate: '2026-11-10',
    equipmentCostInr: '',
    installationCostInr: '0',
    civilCostInr: '0',
    capexEvidenceSource: '',
  });

  const [opexForm, setOpexForm] = useState({
    technologyId: '',
    scenarioName: 'Baseline 400 KLD Run',
    energyCostInr: '',
    chemicalCostInr: '',
    labourCostInr: '',
    maintenanceCostInr: '',
    disposalCostInr: '',
    annualDrySolidsTonnes: '',
    annualBaselineCostInr: '',
    basisNote: '',
    opexEvidenceSource: '',
  });

  const loadData = async () => {
    setLoading(true);
    try {
      const [tRes, cmpRes, gapRes] = await Promise.all([
        apiFetch(`/technologies?plantId=${activePlantId}`),
        apiFetch(`/technology-comparisons?plantId=${activePlantId}`),
        apiFetch(`/gap-analyses?plantId=${activePlantId}`),
      ]);
      setOptions(tRes.options || []);
      setQuotations(tRes.quotations || []);
      setOperatingCosts(tRes.operatingCosts || []);
      setComparisons(cmpRes.comparisons || []);
      setGaps(gapRes.gaps || []);
      if (tRes.options?.length > 0 && !quoteForm.technologyId) {
        setQuoteForm((f) => ({ ...f, technologyId: String(tRes.options[0].id) }));
        setOpexForm((f) => ({ ...f, technologyId: String(tRes.options[0].id) }));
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

  const handleSaveQuote = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiFetch('/technologies/quotations', {
        method: 'POST',
        body: JSON.stringify({
          technologyId: Number(quoteForm.technologyId),
          supplierName: quoteForm.supplierName,
          quotationNo: quoteForm.quotationNo,
          quotationDate: quoteForm.quotationDate,
          equipmentCostInr: Number(quoteForm.equipmentCostInr),
          installationCostInr: Number(quoteForm.installationCostInr || 0),
          civilCostInr: Number(quoteForm.civilCostInr || 0),
          capexEvidenceSource: quoteForm.capexEvidenceSource || null,
        }),
      });
      setQuoteForm({ ...quoteForm, supplierName: '', quotationNo: '', equipmentCostInr: '', capexEvidenceSource: '' });
      await loadData();
      setFeedback({ tone: 'success', msg: 'Supplier CAPEX quotation recorded (pending verification unless verified).' });
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    }
  };

  const handleSaveOpex = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiFetch('/technologies/operating-costs', {
        method: 'POST',
        body: JSON.stringify({
          technologyId: Number(opexForm.technologyId),
          scenarioName: opexForm.scenarioName,
          energyCostInr: Number(opexForm.energyCostInr),
          chemicalCostInr: Number(opexForm.chemicalCostInr),
          labourCostInr: Number(opexForm.labourCostInr),
          maintenanceCostInr: Number(opexForm.maintenanceCostInr),
          disposalCostInr: Number(opexForm.disposalCostInr),
          annualDrySolidsTonnes: Number(opexForm.annualDrySolidsTonnes),
          annualBaselineCostInr: opexForm.annualBaselineCostInr ? Number(opexForm.annualBaselineCostInr) : null,
          basisNote: opexForm.basisNote,
          opexEvidenceSource: opexForm.opexEvidenceSource || null,
        }),
      });
      setOpexForm({
        ...opexForm,
        energyCostInr: '',
        chemicalCostInr: '',
        labourCostInr: '',
        maintenanceCostInr: '',
        disposalCostInr: '',
        annualDrySolidsTonnes: '',
        annualBaselineCostInr: '',
        basisNote: '',
        opexEvidenceSource: '',
      });
      await loadData();
      setFeedback({ tone: 'success', msg: 'Annual operating cost and ₹/tonne DS calculated.' });
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    }
  };

  const handleSaveScores = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingScores) return;
    setFeedback(null);
    try {
      await apiFetch(`/technologies/${editingScores.id}/scores`, {
        method: 'PUT',
        body: JSON.stringify({
          technicalFeasibilityScore: editingScores.technicalFeasibilityScore ? Number(editingScores.technicalFeasibilityScore) : null,
          environmentalComplianceScore: editingScores.environmentalComplianceScore ? Number(editingScores.environmentalComplianceScore) : null,
          operationalSuitabilityScore: editingScores.operationalSuitabilityScore ? Number(editingScores.operationalSuitabilityScore) : null,
          technicalAssessmentSource: editingScores.technicalAssessmentSource || null,
          environmentalAssessmentSource: editingScores.environmentalAssessmentSource || null,
          operationalAssessmentSource: editingScores.operationalAssessmentSource || null,
          assessorName: editingScores.assessorName || null,
          assessmentDate: editingScores.assessmentDate || null,
          scoreVerificationStatus: editingScores.scoreVerificationStatus,
        }),
      });
      setEditingScores(null);
      await loadData();
      setFeedback({ tone: 'success', msg: 'Technology multi-criteria evaluation scores and evidence saved.' });
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    }
  };

  const handleSaveTechOps = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTechOps) return;
    setFeedback(null);
    try {
      await apiFetch(`/technologies/${editingTechOps.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          isReferenceAssumption: editingTechOps.isReferenceAssumption,
          operatingCapacityValue: editingTechOps.operatingCapacityValue ? Number(editingTechOps.operatingCapacityValue) : null,
          operatingCapacityUnit: editingTechOps.operatingCapacityUnit || null,
          dewateringPerformanceVerified: editingTechOps.dewateringPerformanceVerified,
          equipmentAvailability: editingTechOps.equipmentAvailability,
          requiredAuthorisationStatus: editingTechOps.requiredAuthorisationStatus,
          authorisationRef: editingTechOps.authorisationRef.trim() || null,
          authorisationExpiryDate: editingTechOps.authorisationExpiryDate || null,
          feasibilityStatus: editingTechOps.feasibilityStatus,
        }),
      });
      setEditingTechOps(null);
      await loadData();
      setFeedback({ tone: 'success', msg: 'Technology operational capacity, availability, and authorisation status updated.' });
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    }
  };

  const handleVerifyQuotation = async (quoteId: number) => {
    setFeedback(null);
    try {
      await apiFetch(`/technologies/quotations/${quoteId}/verify`, {
        method: 'PUT',
        body: JSON.stringify({ verifiedBy: 'Lead Process Engineer' }),
      });
      await loadData();
      setFeedback({ tone: 'success', msg: 'Supplier CAPEX quotation verified.' });
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    }
  };

  const handleVerifyOpex = async (opexId: number) => {
    setFeedback(null);
    try {
      await apiFetch(`/technologies/operating-costs/${opexId}/verify`, {
        method: 'PUT',
        body: JSON.stringify({ verifiedBy: 'Lead Process Engineer' }),
      });
      await loadData();
      setFeedback({ tone: 'success', msg: 'OPEX scenario verified.' });
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    }
  };

  const weightSum =
    Number(weights.technicalFeasibility) +
    Number(weights.capex) +
    Number(weights.opex) +
    Number(weights.environmentalCompliance) +
    Number(weights.operationalSuitability);

  const handleRunComparison = async () => {
    setFeedback(null);
    if (selectedTechIds.length < 2) {
      setFeedback({ tone: 'critical', msg: 'Select at least 2 technologies to compare.' });
      return;
    }
    if (Math.abs(weightSum - 100) > 0.01) {
      setFeedback({ tone: 'critical', msg: `MCDA criteria weights must sum to 100% (currently ${weightSum}%).` });
      return;
    }
    try {
      const res = await apiFetch<{ evaluation: any }>('/technology-comparisons', {
        method: 'POST',
        body: JSON.stringify({
          plantId: activePlantId,
          comparisonTitle: `Sludge Handling MCDA Evaluation (${new Date().toISOString().slice(0, 10)})`,
          technologyIds: selectedTechIds,
          weights,
        }),
      });
      await loadData();
      setFeedback({
        tone: 'success',
        msg:
          res.evaluation.comparisonStatus === 'validated_comparison'
            ? 'Validated 5-criteria weighted MCDA comparison generated.'
            : `Comparison saved as "${res.evaluation.comparisonStatus.replace(/_/g, ' ')}" — final recommendation blocked until all evidence sources & verifications are complete.`,
      });
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    }
  };

  if (loading && options.length === 0) return <LoadingBlock label="Loading sludge-handling technologies and cost comparisons..." />;

  const chartData = operatingCosts.map((c) => ({
    techName: c.tech_name,
    costPerTonneDs: c.cost_per_tonne_ds_inr,
  }));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Sludge-Handling Technology & Cost Analysis"
        subtitle="Compare thickening, dewatering, and drying alternatives via 5-criteria weighted MCDA requiring verified CAPEX quotations, annual OPEX/tonne DS, and 1–5 engineering scores."
        action={
          <Link
            to="/recommendations"
            className="px-3.5 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded whitespace-nowrap"
          >
            Handling Recommendations
          </Link>
        }
      />

      {feedback && (
        <AlertBanner
          tone={feedback.tone === 'success' ? 'success' : 'critical'}
          title={feedback.tone === 'success' ? 'Saved' : 'Validation Error'}
          message={feedback.msg}
        />
      )}

      {/* Technology Matrix & Comparison Trigger */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Technology Options &amp; 5-Criteria MCDA Evaluation</h2>
            <p className="text-sm text-slate-500">Select 2+ technologies and configure weights summing to 100%. Ranking is blocked automatically if any CAPEX quote, OPEX/t DS, or 1–5 criterion score is missing.</p>
          </div>
          <button
            type="button"
            onClick={handleRunComparison}
            className="px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded shrink-0"
          >
            Run 5-Criteria Comparison ({selectedTechIds.length} selected)
          </button>
        </div>

        {/* 5-Criteria Weight Controls */}
        <div className="bg-slate-50 border border-slate-200 rounded p-3 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-xs items-end">
          {[
            ['technicalFeasibility', 'Tech Feasibility %'],
            ['capex', 'CAPEX %'],
            ['opex', 'OPEX (₹/t DS) %'],
            ['environmentalCompliance', 'Env. Compliance %'],
            ['operationalSuitability', 'Ops Suitability %'],
          ].map(([key, label]) => (
            <div key={key}>
              <label className="block text-slate-600 mb-1">{label}</label>
              <input
                type="number"
                min={0}
                max={100}
                value={(weights as any)[key]}
                onChange={(e) => setWeights({ ...weights, [key]: Number(e.target.value) })}
                className="w-full border border-slate-300 bg-white rounded px-2 py-1 font-mono-tabular"
              />
            </div>
          ))}
          <div className="font-mono-tabular py-1.5">
            Total: <span className={Math.abs(weightSum - 100) < 0.01 ? 'text-emerald-700 font-semibold' : 'text-red-700 font-semibold'}>{weightSum}%</span>
          </div>
        </div>

        {editingScores && (
          <form onSubmit={handleSaveScores} className="bg-teal-50/60 border border-teal-200 rounded p-3 grid grid-cols-1 md:grid-cols-4 gap-2 text-sm items-end">
            <div className="font-medium text-slate-900 md:col-span-4">
              Edit 1–5 Criteria Scores &amp; Assessment Evidence: {editingScores.techName}
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Technical Feasibility (1–5)</label>
              <input type="number" min={1} max={5} step="0.1" value={editingScores.technicalFeasibilityScore} onChange={(e) => setEditingScores({ ...editingScores, technicalFeasibilityScore: e.target.value })} className="w-full border border-slate-300 bg-white rounded px-2 py-1" />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Env. Compliance (1–5)</label>
              <input type="number" min={1} max={5} step="0.1" value={editingScores.environmentalComplianceScore} onChange={(e) => setEditingScores({ ...editingScores, environmentalComplianceScore: e.target.value })} className="w-full border border-slate-300 bg-white rounded px-2 py-1" />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Ops Suitability (1–5)</label>
              <input type="number" min={1} max={5} step="0.1" value={editingScores.operationalSuitabilityScore} onChange={(e) => setEditingScores({ ...editingScores, operationalSuitabilityScore: e.target.value })} className="w-full border border-slate-300 bg-white rounded px-2 py-1" />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Verification Status</label>
              <select value={editingScores.scoreVerificationStatus} onChange={(e) => setEditingScores({ ...editingScores, scoreVerificationStatus: e.target.value as 'pending_verification' | 'verified' })} className="w-full border border-slate-300 bg-white rounded px-2 py-1">
                <option value="pending_verification">Pending Verification</option>
                <option value="verified">Verified</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Technical Source</label>
              <input placeholder="e.g. Vendor pilot trial report" value={editingScores.technicalAssessmentSource} onChange={(e) => setEditingScores({ ...editingScores, technicalAssessmentSource: e.target.value })} className="w-full border border-slate-300 bg-white rounded px-2 py-1" />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Environmental Source</label>
              <input placeholder="e.g. Filtrate COD/TSS & odour review" value={editingScores.environmentalAssessmentSource} onChange={(e) => setEditingScores({ ...editingScores, environmentalAssessmentSource: e.target.value })} className="w-full border border-slate-300 bg-white rounded px-2 py-1" />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Operational Source</label>
              <input placeholder="e.g. Shift staffing & footprint study" value={editingScores.operationalAssessmentSource} onChange={(e) => setEditingScores({ ...editingScores, operationalAssessmentSource: e.target.value })} className="w-full border border-slate-300 bg-white rounded px-2 py-1" />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Assessor &amp; Date</label>
              <div className="flex gap-1">
                <input placeholder="Assessor" value={editingScores.assessorName} onChange={(e) => setEditingScores({ ...editingScores, assessorName: e.target.value })} className="w-full border border-slate-300 bg-white rounded px-2 py-1" />
                <input type="date" value={editingScores.assessmentDate} onChange={(e) => setEditingScores({ ...editingScores, assessmentDate: e.target.value })} className="border border-slate-300 bg-white rounded px-1.5 py-1" />
              </div>
            </div>
            <div className="flex gap-2 md:col-span-4">
              <button type="submit" className="px-3 py-1 bg-teal-700 text-white rounded font-medium">Save Assessment</button>
              <button type="button" onClick={() => setEditingScores(null)} className="px-3 py-1 bg-white border border-slate-300 rounded">Cancel</button>
            </div>
          </form>
        )}

        {editingTechOps && (
          <form onSubmit={handleSaveTechOps} className="bg-slate-50 border border-slate-300 rounded p-3 grid grid-cols-1 md:grid-cols-4 gap-2 text-sm items-end">
            <div className="font-medium text-slate-900 md:col-span-4">
              Edit Capacity, Equipment Availability &amp; Authorisation: {editingTechOps.techName}
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Rated Capacity</label>
              <div className="flex gap-1">
                <input type="number" step="0.1" placeholder="e.g. 25" value={editingTechOps.operatingCapacityValue} onChange={(e) => setEditingTechOps({ ...editingTechOps, operatingCapacityValue: e.target.value })} className="w-2/3 border border-slate-300 bg-white rounded px-2 py-1" />
                <select value={editingTechOps.operatingCapacityUnit} onChange={(e) => setEditingTechOps({ ...editingTechOps, operatingCapacityUnit: e.target.value })} className="w-1/3 border border-slate-300 bg-white rounded px-1 py-1">
                  <option value="m3/day">m3/day</option>
                  <option value="L/day">L/day</option>
                  <option value="kL/day">kL/day</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Equipment Availability</label>
              <select value={editingTechOps.equipmentAvailability} onChange={(e) => setEditingTechOps({ ...editingTechOps, equipmentAvailability: e.target.value })} className="w-full border border-slate-300 bg-white rounded px-2 py-1">
                <option value="available_onsite">Available on-site</option>
                <option value="trial_unit">Trial unit</option>
                <option value="to_be_procured">To be procured</option>
                <option value="unavailable">Unavailable</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Authorisation Status</label>
              <select value={editingTechOps.requiredAuthorisationStatus} onChange={(e) => setEditingTechOps({ ...editingTechOps, requiredAuthorisationStatus: e.target.value })} className="w-full border border-slate-300 bg-white rounded px-2 py-1">
                <option value="verified">Verified</option>
                <option value="not_required">Not required</option>
                <option value="pending_verification">Pending verification</option>
                <option value="expired">Expired</option>
                <option value="suspended">Suspended</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Authorisation Ref &amp; Expiry</label>
              <div className="flex gap-1">
                <input placeholder="Ref" value={editingTechOps.authorisationRef} onChange={(e) => setEditingTechOps({ ...editingTechOps, authorisationRef: e.target.value })} className="w-1/2 border border-slate-300 bg-white rounded px-2 py-1" />
                <input type="date" value={editingTechOps.authorisationExpiryDate} onChange={(e) => setEditingTechOps({ ...editingTechOps, authorisationExpiryDate: e.target.value })} className="w-1/2 border border-slate-300 bg-white rounded px-1 py-1" />
              </div>
            </div>
            <div className="flex items-center gap-4 md:col-span-2 py-1">
              <label className="inline-flex items-center gap-1.5 text-xs">
                <input type="checkbox" checked={editingTechOps.dewateringPerformanceVerified} onChange={(e) => setEditingTechOps({ ...editingTechOps, dewateringPerformanceVerified: e.target.checked })} />
                <span>Site performance verified</span>
              </label>
              <label className="inline-flex items-center gap-1.5 text-xs">
                <input type="checkbox" checked={editingTechOps.isReferenceAssumption} onChange={(e) => setEditingTechOps({ ...editingTechOps, isReferenceAssumption: e.target.checked })} />
                <span>Reference assumption only</span>
              </label>
            </div>
            <div className="flex gap-2 md:col-span-2 justify-end">
              <button type="submit" className="px-3 py-1 bg-teal-700 text-white rounded font-medium">Save Capacity / Auth</button>
              <button type="button" onClick={() => setEditingTechOps(null)} className="px-3 py-1 bg-white border border-slate-300 rounded">Cancel</button>
            </div>
          </form>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <th className="p-2 text-left">Select</th>
                <th className="p-2 text-left">Technology</th>
                <th className="p-2 text-left">Category</th>
                <th className="p-2 text-left">Achievable TS (Ref.)</th>
                <th className="p-2 text-right">CAPEX</th>
                <th className="p-2 text-right">OPEX (₹/t DS)</th>
                <th className="p-2 text-center">Scores (T/E/O)</th>
                <th className="p-2 text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {options.map((o) => {
                const q = quotations.find((x) => x.technology_id === o.id);
                const c = operatingCosts.find((x) => x.technology_id === o.id);
                const checked = selectedTechIds.includes(o.id);
                return (
                  <tr key={o.id} className="border-b border-slate-100 align-top">
                    <td className="p-2">
                      <input
                        type="checkbox"
                        aria-label={`Select ${o.tech_name}`}
                        checked={checked}
                        onChange={(e) =>
                          setSelectedTechIds((prev) =>
                            e.target.checked ? [...prev, o.id] : prev.filter((id) => id !== o.id)
                          )
                        }
                      />
                    </td>
                    <td className="p-2">
                      <div className="font-medium text-slate-900">{o.tech_name}</div>
                      <div className="text-[12px] text-slate-500">
                        {o.is_reference_assumption ? 'Reference assumption (not guaranteed)' : 'Site-specific'}
                      </div>
                    </td>
                    <td className="p-2 capitalize">{o.category}</td>
                    <td className="p-2 text-slate-700">{o.achievable_ts_range_pct || '—'}</td>
                    <td className="p-2 text-right font-mono-tabular">
                      <div>{q ? `₹${q.total_capex_inr.toLocaleString()}` : 'Missing quote'}</div>
                      {q && (
                        <div className="text-[11px] text-slate-500">
                          {q.verification_status === 'verified' ? 'Verified' : (
                            <button type="button" onClick={() => handleVerifyQuotation(q.id)} className="text-teal-700 hover:underline">
                              Verify Quote
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="p-2 text-right font-mono-tabular font-semibold">
                      <div>{c ? `₹${c.cost_per_tonne_ds_inr.toLocaleString()}` : 'Missing OPEX'}</div>
                      {c && (
                        <div className="text-[11px] font-normal text-slate-500">
                          {c.verification_status === 'verified' ? 'Verified' : (
                            <button type="button" onClick={() => handleVerifyOpex(c.id)} className="text-teal-700 hover:underline">
                              Verify OPEX
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="p-2 text-center font-mono-tabular text-xs">
                      <div>{o.technical_feasibility_score ?? '—'} / {o.environmental_compliance_score ?? '—'} / {o.operational_suitability_score ?? '—'}</div>
                      <div className="text-[11px] text-slate-500">{o.score_verification_status || 'pending_verification'}</div>
                    </td>
                    <td className="p-2 text-right space-y-1">
                      <div>
                        <button
                          type="button"
                          onClick={() =>
                            setEditingScores({
                              id: o.id,
                              techName: o.tech_name,
                              technicalFeasibilityScore: o.technical_feasibility_score != null ? String(o.technical_feasibility_score) : '',
                              environmentalComplianceScore: o.environmental_compliance_score != null ? String(o.environmental_compliance_score) : '',
                              operationalSuitabilityScore: o.operational_suitability_score != null ? String(o.operational_suitability_score) : '',
                              technicalAssessmentSource: o.technical_assessment_source || '',
                              environmentalAssessmentSource: o.environmental_assessment_source || '',
                              operationalAssessmentSource: o.operational_assessment_source || '',
                              assessorName: o.assessor_name || 'ETP Process Engineer',
                              assessmentDate: o.assessment_date || '2026-11-10',
                              scoreVerificationStatus: o.score_verification_status === 'verified' ? 'verified' : 'pending_verification',
                            })
                          }
                          className="text-teal-700 hover:underline font-medium text-xs"
                        >
                          Score / Evidence
                        </button>
                      </div>
                      <div>
                        <button
                          type="button"
                          onClick={() =>
                            setEditingTechOps({
                              id: o.id,
                              techName: o.tech_name,
                              isReferenceAssumption: Boolean(o.is_reference_assumption),
                              operatingCapacityValue: o.operating_capacity_value != null ? String(o.operating_capacity_value) : '',
                              operatingCapacityUnit: o.operating_capacity_unit || 'm3/day',
                              dewateringPerformanceVerified: Boolean(o.dewatering_performance_verified),
                              equipmentAvailability: o.equipment_availability || 'to_be_procured',
                              requiredAuthorisationStatus: o.required_authorisation_status || 'pending_verification',
                              authorisationRef: o.authorisation_ref || '',
                              authorisationExpiryDate: o.authorisation_expiry_date || '',
                              feasibilityStatus: o.feasibility_status || 'requires_site_trial',
                            })
                          }
                          className="text-slate-700 hover:underline font-medium text-xs"
                        >
                          Capacity / Auth
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* CAPEX Quotation & Annual OPEX Forms */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form onSubmit={handleSaveQuote} className="bg-white border border-slate-200 rounded-lg p-5 space-y-3 text-sm">
          <h2 className="text-base font-semibold text-slate-900">Enter Supplier Capital Expenditure (CAPEX) Quotation</h2>
          <div className="grid grid-cols-2 gap-3">
            <select aria-label="CAPEX technology" value={quoteForm.technologyId} onChange={(e) => setQuoteForm({ ...quoteForm, technologyId: e.target.value })} className="border border-slate-300 rounded px-2.5 py-1.5 bg-white">
              {options.map((o) => <option key={o.id} value={o.id}>{o.tech_name}</option>)}
            </select>
            <input required placeholder="Supplier Name" value={quoteForm.supplierName} onChange={(e) => setQuoteForm({ ...quoteForm, supplierName: e.target.value })} className="border border-slate-300 rounded px-2.5 py-1.5" />
            <input required placeholder="Quotation No." value={quoteForm.quotationNo} onChange={(e) => setQuoteForm({ ...quoteForm, quotationNo: e.target.value })} className="border border-slate-300 rounded px-2.5 py-1.5" />
            <input type="date" required value={quoteForm.quotationDate} onChange={(e) => setQuoteForm({ ...quoteForm, quotationDate: e.target.value })} className="border border-slate-300 rounded px-2.5 py-1.5" />
            <input type="number" required placeholder="Equipment Cost (₹)" value={quoteForm.equipmentCostInr} onChange={(e) => setQuoteForm({ ...quoteForm, equipmentCostInr: e.target.value })} className="border border-slate-300 rounded px-2.5 py-1.5" />
            <input type="number" placeholder="Civil + Installation (₹)" value={quoteForm.installationCostInr} onChange={(e) => setQuoteForm({ ...quoteForm, installationCostInr: e.target.value })} className="border border-slate-300 rounded px-2.5 py-1.5" />
            <input required placeholder="CAPEX Evidence Source (e.g. Vendor Quote PDF ref)" value={quoteForm.capexEvidenceSource} onChange={(e) => setQuoteForm({ ...quoteForm, capexEvidenceSource: e.target.value })} className="col-span-2 border border-slate-300 rounded px-2.5 py-1.5" />
          </div>
          <button type="submit" className="px-4 py-2 font-medium text-white bg-slate-800 hover:bg-slate-900 rounded">
            Save CAPEX Quotation
          </button>
        </form>

        <form onSubmit={handleSaveOpex} className="bg-white border border-slate-200 rounded-lg p-5 space-y-3 text-sm">
          <h2 className="text-base font-semibold text-slate-900">Calculate Annual Operating Cost &amp; ₹/Tonne DS</h2>
          <div className="grid grid-cols-2 gap-3">
            <select aria-label="OPEX technology" value={opexForm.technologyId} onChange={(e) => setOpexForm({ ...opexForm, technologyId: e.target.value })} className="border border-slate-300 rounded px-2.5 py-1.5 bg-white">
              {options.map((o) => <option key={o.id} value={o.id}>{o.tech_name}</option>)}
            </select>
            <input type="number" step="0.1" required placeholder="Annual Dry Solids (tonnes DS/yr)" value={opexForm.annualDrySolidsTonnes} onChange={(e) => setOpexForm({ ...opexForm, annualDrySolidsTonnes: e.target.value })} className="border border-slate-300 rounded px-2.5 py-1.5" />
            <input type="number" required placeholder="Annual Energy Cost (₹)" value={opexForm.energyCostInr} onChange={(e) => setOpexForm({ ...opexForm, energyCostInr: e.target.value })} className="border border-slate-300 rounded px-2.5 py-1.5" />
            <input type="number" required placeholder="Annual Chemical Cost (₹)" value={opexForm.chemicalCostInr} onChange={(e) => setOpexForm({ ...opexForm, chemicalCostInr: e.target.value })} className="border border-slate-300 rounded px-2.5 py-1.5" />
            <input type="number" required placeholder="Annual Labour Cost (₹)" value={opexForm.labourCostInr} onChange={(e) => setOpexForm({ ...opexForm, labourCostInr: e.target.value })} className="border border-slate-300 rounded px-2.5 py-1.5" />
            <input type="number" required placeholder="Annual Maintenance Cost (₹)" value={opexForm.maintenanceCostInr} onChange={(e) => setOpexForm({ ...opexForm, maintenanceCostInr: e.target.value })} className="border border-slate-300 rounded px-2.5 py-1.5" />
            <input type="number" required placeholder="Annual Disposal Cost (₹)" value={opexForm.disposalCostInr} onChange={(e) => setOpexForm({ ...opexForm, disposalCostInr: e.target.value })} className="border border-slate-300 rounded px-2.5 py-1.5" />
            <input type="number" placeholder="Baseline Annual Cost (₹, opt. payback)" value={opexForm.annualBaselineCostInr} onChange={(e) => setOpexForm({ ...opexForm, annualBaselineCostInr: e.target.value })} className="border border-slate-300 rounded px-2.5 py-1.5" />
            <input required placeholder="Cost Basis / Trial Note" value={opexForm.basisNote} onChange={(e) => setOpexForm({ ...opexForm, basisNote: e.target.value })} className="border border-slate-300 rounded px-2.5 py-1.5" />
            <input required placeholder="OPEX Evidence Source (e.g. Tariff & Trial Log)" value={opexForm.opexEvidenceSource} onChange={(e) => setOpexForm({ ...opexForm, opexEvidenceSource: e.target.value })} className="border border-slate-300 rounded px-2.5 py-1.5" />
          </div>
          <button type="submit" className="px-4 py-2 font-medium text-white bg-teal-700 hover:bg-teal-800 rounded">
            Compute OPEX &amp; Cost/Tonne DS
          </button>
        </form>
      </div>

      {/* Comparison Results & Chart */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <h2 className="text-base font-semibold text-slate-900 mb-3">Saved Comparison Reports</h2>
          {comparisons.length === 0 ? (
            <p className="text-sm text-slate-500">Select technologies above and click Run 5-Criteria Comparison to generate an explainable decision report.</p>
          ) : (
            <div className="space-y-3 text-sm">
              {comparisons.map((cmp) => {
                const missing = JSON.parse(cmp.missing_inputs_json || '[]');
                const resList = JSON.parse(cmp.results_json || '[]');
                const isValidated = cmp.comparison_status === 'validated_comparison';
                const statusBadgeTone = isValidated ? 'confirmed' : cmp.ranking_allowed ? 'provisional' : 'warning';
                return (
                  <div key={cmp.id} className="border border-slate-200 rounded p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">{cmp.comparison_title}</span>
                      <StatusLabel
                        status={statusBadgeTone}
                        text={(cmp.comparison_status || 'data_incomplete').replace(/_/g, ' ')}
                      />
                    </div>
                    {cmp.scoring_method && (
                      <div className="text-xs text-slate-500 font-mono-tabular">Method: {cmp.scoring_method}</div>
                    )}
                    {!isValidated && (
                      <div className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded p-2">
                        Final technology recommendation blocked until all CAPEX, OPEX, and engineering assessment evidence is supplied and verified.
                      </div>
                    )}
                    {missing.length > 0 && (
                      <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded p-2">
                        {isValidated ? 'Notes: ' : 'Missing inputs / verification gaps: '}
                        {missing.join(' ; ')}
                      </div>
                    )}
                    <div className="space-y-1">
                      {resList.map((r: any, i: number) => (
                        <div key={i} className="flex flex-wrap justify-between gap-2 font-mono-tabular text-xs border-b border-slate-100 pb-1">
                          <span className="font-sans font-medium text-slate-900">
                            {r.rank != null ? `#${r.rank} ` : ''}{r.techName}
                            {r.weightedTotalScore != null ? ` (Score: ${r.weightedTotalScore}/100)` : ''}
                          </span>
                          <span>
                            CAPEX: {r.totalCapexInr != null ? `₹${r.totalCapexInr.toLocaleString()}` : 'Missing'} · OPEX/tDS:{' '}
                            {r.costPerTonneDsInr != null ? `₹${r.costPerTonneDsInr.toLocaleString()}` : 'Missing'}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <h2 className="text-base font-semibold text-slate-900 mb-3">Cost per Tonne Dry Solids (₹/t DS)</h2>
          {chartData.length === 0 ? (
            <div className="h-52 flex items-center justify-center text-sm text-slate-500">Insufficient OPEX &amp; dry-solids entries</div>
          ) : (
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="techName" tick={{ fontSize: 12 }} />
                  <YAxis tick={{ fontSize: 12 }} />
                  <Tooltip />
                  <Bar dataKey="costPerTonneDs" name="₹ / Tonne DS" fill="#0f766e" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Gap Analysis Register */}
      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <h2 className="text-base font-semibold text-slate-900 mb-3">Practice vs Evidence Gap Analysis Register</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <th className="text-left p-2">Area</th>
                <th className="text-left p-2">Current Practice &amp; Evidence</th>
                <th className="text-left p-2">Identified Gap</th>
                <th className="text-left p-2">Recommended Improvement</th>
                <th className="text-left p-2">Status</th>
              </tr>
            </thead>
            <tbody>
              {gaps.map((g) => (
                <tr key={g.id} className="border-b border-slate-100 align-top">
                  <td className="p-2 font-medium text-slate-900">{g.area}</td>
                  <td className="p-2 text-slate-700">{g.current_practice} ({g.evidence})</td>
                  <td className="p-2 text-slate-700">{g.identified_gap}</td>
                  <td className="p-2 text-slate-700">{g.recommended_improvement}</td>
                  <td className="p-2"><StatusLabel status={g.progress_status === 'verified_closed' ? 'confirmed' : 'pending'} text={g.progress_status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
