import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiFetch, downloadCsv, downloadReportPdf } from '../api/client';
import { usePlant } from '../context/PlantContext';
import {
  AlertBanner,
  LoadingBlock,
  MetricCard,
  PageHeader,
  StatusLabel,
  UnitText,
} from '../components/ui';

const ELIGIBILITY_BADGE: Record<string, { status: 'confirmed' | 'provisional' | 'pending' | 'warning' | 'critical' | 'unavailable'; label: string }> = {
  eligible: { status: 'confirmed', label: 'Eligible' },
  conditionally_eligible: { status: 'provisional', label: 'Conditionally Eligible' },
  not_eligible: { status: 'critical', label: 'Not Eligible' },
  pending_technical_review: { status: 'pending', label: 'Pending Technical Review' },
  pending_compliance_verification: { status: 'warning', label: 'Pending Compliance Verification' },
};

export function RecommendationsPage() {
  const { activePlantId, activePlant } = usePlant();
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<any>(null);
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'critical' | 'warning'; msg: string } | null>(null);
  const [approvalNotes, setApprovalNotes] = useState('');
  const [approvedBy, setApprovedBy] = useState('ETP Plant Manager');

  const loadData = async () => {
    setLoading(true);
    try {
      const res = await apiFetch(`/recommendations?plantId=${activePlantId}`);
      setData(res);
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

  const handleEvaluateAndSave = async (triggeredBy: 'manual_evaluation' | 'storage_forecast_alert') => {
    setFeedback(null);
    try {
      const res = await apiFetch<any>('/recommendations/evaluate', {
        method: 'POST',
        body: JSON.stringify({
          plantId: activePlantId,
          triggeredBy,
          createdBy: 'ETP Process Engineer',
        }),
      });
      await loadData();
      setFeedback({
        tone: res.evaluation.recommendationStatus === 'recommended' ? 'success' : 'warning',
        msg: res.evaluation.headlineMessage,
      });
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    }
  };

  const handleApprovalDecision = async (recId: number, approvalStatus: 'approved_for_implementation' | 'rejected' | 'deferred') => {
    setFeedback(null);
    if (!approvalNotes || approvalNotes.trim().length < 3) {
      setFeedback({ tone: 'critical', msg: 'Enter operator approval/rejection justification notes (min 3 chars).' });
      return;
    }
    try {
      await apiFetch(`/recommendations/${recId}/approval`, {
        method: 'PUT',
        body: JSON.stringify({
          approvalStatus,
          approvedBy: approvedBy.trim() || 'ETP Plant Manager',
          approvalNotes: approvalNotes.trim(),
        }),
      });
      setApprovalNotes('');
      await loadData();
      setFeedback({ tone: 'success', msg: `Recommendation status updated to ${approvalStatus.replace(/_/g, ' ')}.` });
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    }
  };

  if (loading && !data) return <LoadingBlock label="Evaluating compliance, technical suitability, and technology costs..." />;

  const evaluation = data?.evaluation;
  const ctx = data?.operationalContext;
  const screened = evaluation?.screenedTechnologies || [];
  const history = data?.history || [];
  const latestSaved = history[0] ?? null;

  const exportRows = screened.map((s: any) => [
    s.techName,
    s.category,
    ELIGIBILITY_BADGE[s.eligibilityStatus]?.label || s.eligibilityStatus,
    s.totalCapexInr != null ? `₹${s.totalCapexInr.toLocaleString()}` : 'Missing',
    s.annualOperatingCostInr != null ? `₹${s.annualOperatingCostInr.toLocaleString()}` : 'Missing',
    s.costPerTonneDsInr != null ? `₹${s.costPerTonneDsInr.toLocaleString()}` : 'Missing',
    s.costRank != null ? `#${s.costRank}` : 'Excluded',
    s.screeningReasons.join(' | '),
  ]);

  const handleExportPdf = () => {
    downloadReportPdf({
      filename: `handling_recommendations_${activePlant?.plant_code || 'ETP'}.pdf`,
      title: 'Safe & Economical Sludge Handling Recommendation Report',
      plantName: activePlant?.industry_name || 'ETP Facility',
      reportingPeriod: evaluation?.evaluationDate || new Date().toISOString().slice(0, 10),
      dataSources: 'Laboratory Characterisation, KSPCB Compliance, Storage Forecasts, Supplier CAPEX Quotes & OPEX/t DS',
      assumptions: [
        'Rule-based operational screening strictly precedes cost comparison.',
        'CAPEX and OPEX/tonne DS are reported separately and never combined without verified basis.',
        'Authorised human operator approval is mandatory before implementation.',
      ],
      missingInfo: evaluation?.missingInformation || [],
      headers: ['Technology', 'Category', 'Eligibility', 'CAPEX', 'Annual OPEX', 'OPEX/t DS', 'Rank', 'Screening Reasons'],
      rows: exportRows.length > 0 ? exportRows : [['No technologies configured']],
    });
  };

  const handleExportCsv = () => {
    downloadCsv(
      `handling_recommendations_${activePlant?.plant_code || 'ETP'}.csv`,
      ['Technology', 'Category', 'Eligibility', 'CAPEX (INR)', 'Annual OPEX (INR)', 'OPEX/t DS (INR)', 'Cost Rank', 'Screening Reasons'],
      exportRows
    );
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Operational Decision Support & Recommendations"
        subtitle="Rule-based screening of compliance, authorisation validity, sludge characterisation, and capacity BEFORE ranking verified CAPEX and OPEX/tonne DS. Human approval is required prior to action."
        action={
          <div className="flex flex-wrap items-center gap-2 no-print">
            <button
              type="button"
              onClick={handleExportCsv}
              className="px-3 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50"
            >
              Export CSV
            </button>
            <button
              type="button"
              onClick={handleExportPdf}
              className="px-3 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50"
            >
              PDF Report
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="px-3 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50"
            >
              Print
            </button>
            <button
              type="button"
              onClick={() => handleEvaluateAndSave('manual_evaluation')}
              className="px-3.5 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded"
            >
              Record Recommendation Snapshot
            </button>
          </div>
        }
      />

      {feedback && (
        <AlertBanner
          tone={feedback.tone}
          title={feedback.tone === 'success' ? 'Evaluation Recorded' : feedback.tone === 'warning' ? 'Missing Evidence' : 'Error'}
          message={feedback.msg}
        />
      )}

      {/* Primary Recommendation Outcome Banner */}
      {evaluation && (
        <AlertBanner
          tone={
            evaluation.recommendationStatus === 'recommended'
              ? 'success'
              : evaluation.actionUrgency === 'critical' || evaluation.actionUrgency === 'immediate_attention'
              ? 'critical'
              : 'warning'
          }
          title={evaluation.headlineMessage}
          message={`${evaluation.recommendedReason} Next step: ${evaluation.recommendedNextAction}`}
        />
      )}

      {/* Triggering Storage & Stream Provenance Strip */}
      {(evaluation?.triggeringStorage || evaluation?.involvedStreams?.length > 0) && (
        <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          {evaluation.triggeringStorage && (
            <div>
              <div className="font-semibold text-slate-800">Triggering Storage Context</div>
              <div className="text-slate-600 mt-1">
                {evaluation.triggeringStorage.storageName} · Alert:{' '}
                <span className="font-medium capitalize">{evaluation.triggeringStorage.alertLevel.replace(/_/g, ' ')}</span> · Forecast Quality:{' '}
                <span className="font-medium capitalize">{evaluation.triggeringStorage.forecastQualityStatus}</span> · Last verified:{' '}
                <span className="font-mono-tabular">{evaluation.triggeringStorage.lastMeasurementDate || 'Unrecorded'}</span>
              </div>
              {evaluation.recommendationStatus === 'pending_verification' && (
                <Link to="/storage-forecast" className="inline-block mt-1 font-semibold text-teal-700 hover:underline">
                  Go to Storage Forecast to Verify Physical Inventory &rarr;
                </Link>
              )}
            </div>
          )}
          {evaluation.involvedStreams?.length > 0 && (
            <div>
              <div className="font-semibold text-slate-800">Involved Active Sludge Streams &amp; Latest Batches</div>
              <div className="text-slate-600 mt-1">
                {evaluation.involvedStreams.map((s: any) => `${s.streamName}${s.latestBatchCode ? ` (${s.latestBatchCode})` : ''}`).join(' · ')}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Operational Context Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <MetricCard
          label="Daily Sludge Load Basis"
          value={ctx?.requiredDailySludgeM3 ?? null}
          unit="m³/day"
          meta="Latest generation record (excluding transfers)"
          status={ctx?.requiredDailySludgeM3 != null ? 'confirmed' : 'unavailable'}
        />
        <MetricCard
          label="Sludge Moisture / Wet TS%"
          value={ctx?.latestMoisturePct != null || ctx?.latestTsPct != null ? `${ctx?.latestMoisturePct ?? '—'}% / ${ctx?.latestTsPct ?? '—'}%` : null}
          meta="Required for technical screening"
          status={ctx?.latestMoisturePct != null && ctx?.latestTsPct != null ? 'confirmed' : 'unavailable'}
        />
        <MetricCard
          label="Storage Urgency"
          value={evaluation?.actionUrgency?.replace(/_/g, ' ') || 'routine'}
          meta={evaluation?.whyActionRequired}
          status={
            evaluation?.actionUrgency === 'critical' || evaluation?.actionUrgency === 'immediate_attention'
              ? 'critical'
              : evaluation?.actionUrgency === 'warning' || evaluation?.actionUrgency === 'verification_required'
              ? 'warning'
              : 'confirmed'
          }
        />
        <MetricCard
          label="Qualified & Cost-Verified Options"
          value={screened.filter((s: any) => s.eligibleForRanking).length}
          meta={`Out of ${screened.length} configured options`}
          status={screened.some((s: any) => s.eligibleForRanking) ? 'confirmed' : 'pending'}
          statusText={screened.some((s: any) => s.eligibleForRanking) ? 'Rankable' : 'Evidence incomplete'}
        />
      </div>

      {/* Missing Evidence Checklist */}
      {evaluation?.missingInformation?.length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-lg p-5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-amber-900">Missing Technical, Compliance, or Cost Verification Items</h2>
            <div className="flex flex-wrap gap-2 text-xs no-print">
              <Link to="/storage-forecast" className="px-2.5 py-1 bg-white border border-amber-300 rounded text-amber-900 hover:bg-amber-100">Verify Physical Inventory</Link>
              <Link to="/characterisation" className="px-2.5 py-1 bg-white border border-amber-300 rounded text-amber-900 hover:bg-amber-100">Update Lab TS/Moisture</Link>
              <Link to="/compliance" className="px-2.5 py-1 bg-white border border-amber-300 rounded text-amber-900 hover:bg-amber-100">Verify Compliance / Consent</Link>
              <Link to="/technology" className="px-2.5 py-1 bg-white border border-amber-300 rounded text-amber-900 hover:bg-amber-100">Update Tech Quotes &amp; Authorisations</Link>
            </div>
          </div>
          <ul className="list-disc pl-5 text-sm text-amber-900 space-y-1">
            {evaluation.missingInformation.map((item: string, idx: number) => (
              <li key={idx}>{item}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Screening & Cost Comparison Matrix */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 pb-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Safety, Compliance &amp; Cost Screening Matrix</h2>
            <p className="text-sm text-slate-500">CAPEX and Annual OPEX (₹/tonne DS) are strictly separated. Unqualified or unverified options are excluded from ranking.</p>
          </div>
          <Link to="/technology" className="text-sm font-medium text-teal-700 hover:underline no-print">
            Configure Technologies &amp; Quotes &rarr;
          </Link>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <th className="text-left p-2.5">Rank</th>
                <th className="text-left p-2.5">Technology</th>
                <th className="text-left p-2.5">Screening Status</th>
                <th className="text-right p-2.5">CAPEX (Separate)</th>
                <th className="text-right p-2.5">Annual OPEX</th>
                <th className="text-right p-2.5">OPEX / Tonne DS</th>
                <th className="text-left p-2.5">Screening Evidence &amp; Reasons</th>
              </tr>
            </thead>
            <tbody>
              {screened.map((s: any) => {
                const badge = ELIGIBILITY_BADGE[s.eligibilityStatus] || { status: 'unavailable', label: s.eligibilityStatus };
                return (
                  <tr key={s.technologyId} className="border-b border-slate-100 align-top">
                    <td className="p-2.5 font-mono-tabular font-semibold">
                      {s.costRank != null ? `#${s.costRank}` : <span className="text-slate-400">—</span>}
                    </td>
                    <td className="p-2.5">
                      <div className="font-medium text-slate-900">{s.techName}</div>
                      <div className="text-xs text-slate-500 capitalize">{s.category} · {s.techCode}</div>
                    </td>
                    <td className="p-2.5">
                      <StatusLabel status={badge.status} text={badge.label} />
                    </td>
                    <td className="p-2.5 text-right font-mono-tabular">
                      {s.totalCapexInr != null ? `₹${s.totalCapexInr.toLocaleString()}` : <span className="text-slate-400">Missing</span>}
                    </td>
                    <td className="p-2.5 text-right font-mono-tabular">
                      {s.annualOperatingCostInr != null ? `₹${s.annualOperatingCostInr.toLocaleString()}` : <span className="text-slate-400">Missing</span>}
                    </td>
                    <td className="p-2.5 text-right font-mono-tabular font-semibold">
                      {s.costPerTonneDsInr != null ? `₹${s.costPerTonneDsInr.toLocaleString()}` : <span className="text-slate-400 font-normal">Missing</span>}
                    </td>
                    <td className="p-2.5 text-xs text-slate-700 space-y-1 max-w-md">
                      <div>{s.screeningReasons.join(' ')}</div>
                      <div className="text-slate-500">{s.costBasisProvenance}</div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Human Approval Workflow & History */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="border-b border-slate-200 pb-2">
            <h2 className="text-base font-semibold text-slate-900">Authorised Operator Approval Gate</h2>
            <p className="text-sm text-slate-500">Decisions never execute machinery or dispatch automatically. Record a formal decision on the latest snapshot.</p>
          </div>
          {!latestSaved ? (
            <div className="space-y-3 text-sm">
              <p className="text-slate-600">No recommendation snapshot has been recorded yet.</p>
              <button
                type="button"
                onClick={() => handleEvaluateAndSave('manual_evaluation')}
                className="px-4 py-2 bg-teal-700 text-white rounded font-medium hover:bg-teal-800"
              >
                Create Auditable Recommendation Snapshot
              </button>
            </div>
          ) : (
            <div className="space-y-3 text-sm">
              <div className="bg-slate-50 border border-slate-200 rounded p-3 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900">
                    Snapshot #{latestSaved.id} · {latestSaved.recommended_tech_name || 'No reliable recommendation'}
                  </span>
                  <StatusLabel
                    status={
                      latestSaved.approval_status === 'approved_for_implementation'
                        ? 'confirmed'
                        : latestSaved.approval_status === 'rejected'
                        ? 'critical'
                        : 'pending'
                    }
                    text={latestSaved.approval_status.replace(/_/g, ' ')}
                  />
                </div>
                <div className="text-xs text-slate-600">Triggered: {latestSaved.triggered_by.replace(/_/g, ' ')} · Created: {latestSaved.created_at.slice(0, 10)}</div>
                {latestSaved.approval_notes && (
                  <div className="text-xs text-slate-700 pt-1">Decision Note ({latestSaved.approved_by}): {latestSaved.approval_notes}</div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 no-print">
                <div>
                  <label className="block text-slate-600 mb-1">Approving Officer</label>
                  <input value={approvedBy} onChange={(e) => setApprovedBy(e.target.value)} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
                </div>
                <div>
                  <label className="block text-slate-600 mb-1">Decision Justification (Mandatory)</label>
                  <input placeholder="e.g. Approved for pilot dewatering run" value={approvalNotes} onChange={(e) => setApprovalNotes(e.target.value)} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
                </div>
              </div>
              <div className="flex flex-wrap gap-2 no-print">
                <button
                  type="button"
                  disabled={latestSaved.recommendation_status !== 'recommended'}
                  onClick={() => handleApprovalDecision(latestSaved.id, 'approved_for_implementation')}
                  className="px-3.5 py-1.5 text-sm font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded disabled:opacity-40"
                >
                  Approve for Implementation
                </button>
                <button
                  type="button"
                  onClick={() => handleApprovalDecision(latestSaved.id, 'deferred')}
                  className="px-3.5 py-1.5 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50"
                >
                  Defer
                </button>
                <button
                  type="button"
                  onClick={() => handleApprovalDecision(latestSaved.id, 'rejected')}
                  className="px-3.5 py-1.5 text-sm font-medium text-white bg-red-700 hover:bg-red-800 rounded"
                >
                  Reject
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <h2 className="text-base font-semibold text-slate-900">Recommendation Audit History</h2>
          {history.length === 0 ? (
            <p className="text-sm text-slate-500">No historical recommendation snapshots recorded yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <th className="text-left p-2">Date</th>
                    <th className="text-left p-2">Trigger</th>
                    <th className="text-left p-2">Recommended Option</th>
                    <th className="text-left p-2">Approval</th>
                  </tr>
                </thead>
                <tbody>
                  {history.map((h: any) => (
                    <tr key={h.id} className="border-b border-slate-100">
                      <td className="p-2 font-mono-tabular text-xs">{h.created_at.slice(0, 10)}</td>
                      <td className="p-2 text-xs text-slate-600">{h.triggered_by.replace(/_/g, ' ')}</td>
                      <td className="p-2 font-medium text-slate-900">{h.recommended_tech_name || 'No reliable recommendation'}</td>
                      <td className="p-2">
                        <StatusLabel
                          status={h.approval_status === 'approved_for_implementation' ? 'confirmed' : h.approval_status === 'rejected' ? 'critical' : 'pending'}
                          text={h.approval_status.replace(/_/g, ' ')}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Evidence Sources Footer */}
      {evaluation?.evidenceSources?.length > 0 && (
        <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 text-xs text-slate-600">
          <span className="font-semibold text-slate-800">Linked Evidence Sources: </span>
          <UnitText text={evaluation.evidenceSources.join(' · ')} />
        </div>
      )}
    </div>
  );
}
