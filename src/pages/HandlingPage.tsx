import React, { useEffect, useState } from 'react';
import { apiFetch } from '../api/client';
import { usePlant } from '../context/PlantContext';
import { AutomationSubmitResult, useAutomationFormBridge } from '../context/AutomationContext';
import { AlertBanner, LoadingBlock, PageHeader, StatusLabel } from '../components/ui';

export function HandlingPage() {
  const { activePlantId } = usePlant();
  const [loading, setLoading] = useState(true);
  const [issues, setIssues] = useState<any[]>([]);
  const [actions, setActions] = useState<any[]>([]);
  const [findings, setFindings] = useState<any[]>([]);
  const [thresholds, setThresholds] = useState<any[]>([]);
  const [streams, setStreams] = useState<any[]>([]);
  const [stageFilter, setStageFilter] = useState('all');
  const [editingThreshold, setEditingThreshold] = useState<any | null>(null);
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'critical'; msg: string } | null>(null);

  const [issueForm, setIssueForm] = useState({
    reportedDate: '2026-11-10',
    streamId: '',
    handlingStage: 'dewatering',
    equipmentName: '',
    issueCategory: 'Wet filter cake',
    operatorObservation: '',
    measurementEvidence: '',
    severity: 'medium',
    suspectedCause: '',
  });

  const [actionForm, setActionForm] = useState({
    issueId: '',
    actionDescription: '',
    responsiblePerson: 'ETP Engineer',
    actionDate: '2026-11-10',
    beforeMeasurement: '',
    postActionMeasurement: '',
    effectivenessStatus: 'improved',
  });

  const [newThreshold, setNewThreshold] = useState({
    streamId: '',
    stage: 'thickening',
    parameterCode: 'settling_increase_delta',
    parameterName: 'Settled volume increase threshold',
    unit: 'mL/L',
    upperLimit: '100',
    severity: 'warning',
    sourceJustification: '',
    effectiveDate: '2026-11-10',
  });

  const loadData = async () => {
    setLoading(true);
    try {
      const [issRes, diagRes, cfgRes] = await Promise.all([
        apiFetch(`/handling-issues?plantId=${activePlantId}`),
        apiFetch(`/handling-diagnostics?plantId=${activePlantId}`),
        apiFetch(`/configurations?plantId=${activePlantId}`),
      ]);
      setIssues(issRes.issues || []);
      setActions(issRes.actions || []);
      setFindings(diagRes.findings || []);
      setThresholds(diagRes.thresholds || []);
      setStreams(cfgRes.streams || []);
      if (issRes.issues?.length > 0 && !actionForm.issueId) {
        setActionForm((f) => ({ ...f, issueId: String(issRes.issues[0].id) }));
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

  const submitIssue = async (): Promise<AutomationSubmitResult> => {
    setFeedback(null);
    try {
      const created = await apiFetch<{ issue: any }>('/handling-issues', {
        method: 'POST',
        body: JSON.stringify({
          plantId: activePlantId,
          reportedDate: issueForm.reportedDate,
          streamId: issueForm.streamId ? Number(issueForm.streamId) : null,
          handlingStage: issueForm.handlingStage,
          equipmentName: issueForm.equipmentName || null,
          issueCategory: issueForm.issueCategory,
          operatorObservation: issueForm.operatorObservation,
          measurementEvidence: issueForm.measurementEvidence || null,
          severity: issueForm.severity,
          suspectedCause: issueForm.suspectedCause || null,
        }),
      });
      setIssueForm((prev) => ({ ...prev, operatorObservation: '', measurementEvidence: '', suspectedCause: '' }));
      setActionForm((f) => ({ ...f, issueId: String(created.issue.id) }));
      await loadData();
      const message = 'Operational handling issue registered.';
      setFeedback({ tone: 'success', msg: message });
      return { ok: true, message, createdId: created.issue.id };
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
      return { ok: false, conflict: err.status === 409, message: err.message };
    }
  };

  const handleLogIssue = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitIssue();
  };

  useAutomationFormBridge('handling_issue', {
    setField: (fieldId, val) => {
      const s = String(val);
      setIssueForm((prev) => {
        if (fieldId === 'iss-date') return { ...prev, reportedDate: s };
        if (fieldId === 'iss-stage') return { ...prev, handlingStage: s };
        if (fieldId === 'iss-cat') return { ...prev, issueCategory: s };
        if (fieldId === 'iss-sev') return { ...prev, severity: s };
        if (fieldId === 'iss-obs') return { ...prev, operatorObservation: s };
        if (fieldId === 'iss-ev') return { ...prev, measurementEvidence: s };
        return prev;
      });
    },
    submit: submitIssue,
  });

  const handleLogAction = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiFetch('/corrective-actions', {
        method: 'POST',
        body: JSON.stringify({
          issueId: Number(actionForm.issueId),
          actionDescription: actionForm.actionDescription,
          responsiblePerson: actionForm.responsiblePerson,
          actionDate: actionForm.actionDate,
          beforeMeasurement: actionForm.beforeMeasurement || null,
          postActionMeasurement: actionForm.postActionMeasurement || null,
          effectivenessStatus: actionForm.effectivenessStatus,
        }),
      });
      setActionForm({ ...actionForm, actionDescription: '', beforeMeasurement: '', postActionMeasurement: '' });
      await loadData();
      setFeedback({ tone: 'success', msg: 'Corrective action recorded with before/after comparison.' });
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    }
  };

  const handleSaveThresholdEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingThreshold) return;
    setFeedback(null);
    try {
      await apiFetch(`/troubleshooting-thresholds/${editingThreshold.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          lowerLimit: editingThreshold.lower_limit !== '' && editingThreshold.lower_limit !== null ? Number(editingThreshold.lower_limit) : null,
          upperLimit: editingThreshold.upper_limit !== '' && editingThreshold.upper_limit !== null ? Number(editingThreshold.upper_limit) : null,
          severity: editingThreshold.severity,
          sourceJustification: editingThreshold.source_justification,
          configuredBy: 'ETP Process Engineer',
        }),
      });
      setEditingThreshold(null);
      await loadData();
      setFeedback({ tone: 'success', msg: 'Diagnostic threshold updated and rules re-evaluated.' });
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    }
  };

  const handleAddStreamThreshold = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiFetch('/troubleshooting-thresholds', {
        method: 'POST',
        body: JSON.stringify({
          plantId: activePlantId,
          streamId: newThreshold.streamId ? Number(newThreshold.streamId) : null,
          stage: newThreshold.stage,
          parameterCode: newThreshold.parameterCode,
          parameterName: newThreshold.parameterName,
          unit: newThreshold.unit,
          upperLimit: newThreshold.upperLimit ? Number(newThreshold.upperLimit) : null,
          severity: newThreshold.severity,
          sourceJustification: newThreshold.sourceJustification,
          effectiveDate: newThreshold.effectiveDate,
          configuredBy: 'ETP Process Engineer',
        }),
      });
      setNewThreshold((prev) => ({ ...prev, sourceJustification: '' }));
      await loadData();
      setFeedback({ tone: 'success', msg: 'Plant/stream diagnostic threshold added.' });
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    }
  };

  if (loading && issues.length === 0 && findings.length === 0) {
    return <LoadingBlock label="Evaluating handling performance & rule-based diagnostics..." />;
  }

  const filteredIssues = stageFilter === 'all' ? issues : issues.filter((i) => i.handling_stage === stageFilter);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Thickening, Dewatering & Drying Performance"
        subtitle="Track operational difficulties, review transparent rule-based investigation guidance governed by plant/stream diagnostic thresholds, and record before-and-after corrective actions."
      />

      {feedback && (
        <AlertBanner
          tone={feedback.tone === 'success' ? 'success' : 'critical'}
          title={feedback.tone === 'success' ? 'Recorded' : 'Error'}
          message={feedback.msg}
        />
      )}

      {/* Transparent Rule-Based Intelligence Findings */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex items-center justify-between border-b border-slate-200 pb-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Transparent Rule-Based Operational Investigation Guidance</h2>
            <p className="text-sm text-slate-500">Generated directly from measured lab, settling, drying, and inspection records using configurable plant thresholds. Possible causes only — never automated chemical dosing prescriptions.</p>
          </div>
        </div>
        {findings.length === 0 ? (
          <p className="text-sm text-slate-500">No investigation rules triggered on current records.</p>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {findings.map((f) => (
              <div key={f.ruleId} className="border border-slate-200 rounded-md p-4 bg-slate-50/60 space-y-2 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900">{f.title}</span>
                  <StatusLabel status={f.severity === 'critical' ? 'critical' : f.severity === 'info' ? 'pending' : 'warning'} text={f.stage} />
                </div>
                <p className="text-slate-700"><span className="font-medium">Observed:</span> {f.observed}</p>
                {f.thresholdApplied && (
                  <p className="text-xs font-mono-tabular text-teal-800 bg-teal-50 border border-teal-200 rounded px-2 py-1">
                    Threshold applied: {f.thresholdApplied}
                  </p>
                )}
                <div>
                  <div className="font-medium text-slate-800">Supporting Measurements:</div>
                  <ul className="list-disc pl-4 text-slate-600">
                    {f.supportingEvidence.map((e: string, idx: number) => <li key={idx}>{e}</li>)}
                  </ul>
                </div>
                <div>
                  <div className="font-medium text-slate-800">Suggested Additional Measurements:</div>
                  <ul className="list-disc pl-4 text-slate-600">
                    {f.additionalMeasurementsSuggested.map((m: string, idx: number) => <li key={idx}>{m}</li>)}
                  </ul>
                </div>
                <div>
                  <div className="font-medium text-slate-800">Possible Causes to Investigate:</div>
                  <ul className="list-disc pl-4 text-slate-600">
                    {f.possibleCausesToInvestigate.map((c: string, idx: number) => <li key={idx}>{c}</li>)}
                  </ul>
                </div>
                {f.correctiveActionStatus && (
                  <div className="text-xs text-slate-700 bg-white border border-slate-200 rounded p-2">
                    <span className="font-medium">Corrective Action History:</span> {f.correctiveActionStatus}
                    {Array.isArray(f.beforeAfterComparison) ? (
                      f.beforeAfterComparison.length > 0 && (
                        <ul className="list-disc pl-4 mt-1 text-slate-600">
                          {f.beforeAfterComparison.map((cmp: string, i: number) => (
                            <li key={i}>{cmp}</li>
                          ))}
                        </ul>
                      )
                    ) : (
                      f.beforeAfterComparison && (
                        <div className="mt-1 text-slate-600">{f.beforeAfterComparison}</div>
                      )
                    )}
                  </div>
                )}
                <p className="text-[13px] text-slate-500 pt-1 border-t border-slate-200">{f.disclaimer}</p>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Configurable Diagnostic Thresholds */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Configurable Plant &amp; Stream Diagnostic Thresholds</h2>
          <p className="text-sm text-slate-500">All limits carry a source justification and can be adjusted per facility or stream without modifying code.</p>
        </div>
        {editingThreshold && (
          <form onSubmit={handleSaveThresholdEdit} className="bg-slate-50 border border-slate-200 rounded p-3 grid grid-cols-1 md:grid-cols-5 gap-2 text-sm items-end">
            <div>
              <label className="block text-xs text-slate-600 mb-1">Lower Limit ({editingThreshold.unit})</label>
              <input
                type="number"
                step="0.1"
                value={editingThreshold.lower_limit ?? ''}
                onChange={(e) => setEditingThreshold({ ...editingThreshold, lower_limit: e.target.value })}
                className="w-full border border-slate-300 rounded px-2 py-1 bg-white"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Upper Limit ({editingThreshold.unit})</label>
              <input
                type="number"
                step="0.1"
                value={editingThreshold.upper_limit ?? ''}
                onChange={(e) => setEditingThreshold({ ...editingThreshold, upper_limit: e.target.value })}
                className="w-full border border-slate-300 rounded px-2 py-1 bg-white"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Severity</label>
              <select
                value={editingThreshold.severity}
                onChange={(e) => setEditingThreshold({ ...editingThreshold, severity: e.target.value })}
                className="w-full border border-slate-300 rounded px-2 py-1 bg-white"
              >
                <option value="info">Info</option>
                <option value="warning">Warning</option>
                <option value="critical">Critical</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Justification</label>
              <input
                required
                value={editingThreshold.source_justification}
                onChange={(e) => setEditingThreshold({ ...editingThreshold, source_justification: e.target.value })}
                className="w-full border border-slate-300 rounded px-2 py-1 bg-white"
              />
            </div>
            <div className="flex gap-2">
              <button type="submit" className="px-3 py-1 bg-teal-700 text-white rounded font-medium">Save</button>
              <button type="button" onClick={() => setEditingThreshold(null)} className="px-3 py-1 bg-white border border-slate-300 rounded">Cancel</button>
            </div>
          </form>
        )}
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <th className="text-left p-2">Stage</th>
                <th className="text-left p-2">Parameter</th>
                <th className="text-left p-2">Scope</th>
                <th className="text-right p-2">Limit</th>
                <th className="text-left p-2">Source Justification</th>
                <th className="text-right p-2">Action</th>
              </tr>
            </thead>
            <tbody>
              {thresholds.map((t) => (
                <tr key={t.id} className="border-b border-slate-100">
                  <td className="p-2 capitalize">{t.stage}</td>
                  <td className="p-2 font-medium text-slate-900">{t.parameter_name} <span className="font-mono-tabular text-xs text-slate-500">({t.parameter_code})</span></td>
                  <td className="p-2 text-slate-600">{t.stream_id ? `Stream #${t.stream_id}` : 'Plant-wide'}</td>
                  <td className="p-2 text-right font-mono-tabular">
                    {t.lower_limit != null ? `≥ ${t.lower_limit} ` : ''}
                    {t.upper_limit != null ? `≤ ${t.upper_limit} ` : ''}
                    {t.unit}
                  </td>
                  <td className="p-2 text-slate-600 max-w-sm">{t.source_justification}</td>
                  <td className="p-2 text-right">
                    <button type="button" onClick={() => setEditingThreshold({ ...t })} className="text-teal-700 hover:underline font-medium">
                      Edit
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <form onSubmit={handleAddStreamThreshold} className="grid grid-cols-1 md:grid-cols-6 gap-2 text-sm pt-2 border-t border-slate-100">
          <select aria-label="Threshold stream" value={newThreshold.streamId} onChange={(e) => setNewThreshold({ ...newThreshold, streamId: e.target.value })} className="border border-slate-300 rounded px-2 py-1.5 bg-white">
            <option value="">Plant-wide default</option>
            {streams.map((s) => <option key={s.id} value={s.id}>{s.stream_name}</option>)}
          </select>
          <select aria-label="Threshold parameter" value={newThreshold.parameterCode} onChange={(e) => {
            const code = e.target.value;
            const meta: Record<string, { stage: string; name: string; unit: string }> = {
              settling_increase_delta: { stage: 'thickening', name: 'Settled volume increase threshold', unit: 'mL/L' },
              cake_moisture_high_pct: { stage: 'dewatering', name: 'High dewatered cake moisture threshold', unit: '%' },
              drying_min_drop_pct: { stage: 'drying', name: 'Minimum drying moisture drop', unit: '% points' },
            };
            const m = meta[code];
            setNewThreshold({ ...newThreshold, parameterCode: code, stage: m.stage, parameterName: m.name, unit: m.unit });
          }} className="border border-slate-300 rounded px-2 py-1.5 bg-white">
            <option value="settling_increase_delta">Settling Delta (mL/L)</option>
            <option value="cake_moisture_high_pct">Cake Moisture (%)</option>
            <option value="drying_min_drop_pct">Drying Min Drop (% pts)</option>
          </select>
          <input type="number" step="0.1" required placeholder="Limit" value={newThreshold.upperLimit} onChange={(e) => setNewThreshold({ ...newThreshold, upperLimit: e.target.value })} className="border border-slate-300 rounded px-2 py-1.5" />
          <input required placeholder="Engineering justification" value={newThreshold.sourceJustification} onChange={(e) => setNewThreshold({ ...newThreshold, sourceJustification: e.target.value })} className="md:col-span-2 border border-slate-300 rounded px-2 py-1.5" />
          <button type="submit" className="px-3 py-1.5 bg-slate-800 hover:bg-slate-900 text-white rounded font-medium">
            Add Override
          </button>
        </form>
      </div>

      {/* Issue & Corrective Action Forms */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form onSubmit={handleLogIssue} className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <h2 className="text-base font-semibold text-slate-900">Log Handling Issue</h2>
          <div className="grid grid-cols-2 gap-3 text-sm">
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="iss-date">Date</label>
              <input id="iss-date" type="date" required value={issueForm.reportedDate} onChange={(e) => setIssueForm({ ...issueForm, reportedDate: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
            </div>
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="iss-stage">Handling Stage</label>
              <select id="iss-stage" value={issueForm.handlingStage} onChange={(e) => setIssueForm({ ...issueForm, handlingStage: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white">
                <option value="thickening">Thickening</option>
                <option value="dewatering">Dewatering</option>
                <option value="drying">Drying</option>
                <option value="conditioning">Conditioning</option>
                <option value="storage">Temporary Storage</option>
              </select>
            </div>
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="iss-cat">Issue Category</label>
              <input id="iss-cat" required placeholder="e.g. Poor settling, Filter-cloth blockage" value={issueForm.issueCategory} onChange={(e) => setIssueForm({ ...issueForm, issueCategory: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
            </div>
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="iss-sev">Severity</label>
              <select id="iss-sev" value={issueForm.severity} onChange={(e) => setIssueForm({ ...issueForm, severity: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white">
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="critical">Critical</option>
              </select>
            </div>
            <div className="col-span-2">
              <label className="block text-slate-600 mb-1" htmlFor="iss-obs">Operator Observation</label>
              <textarea id="iss-obs" required rows={2} value={issueForm.operatorObservation} onChange={(e) => setIssueForm({ ...issueForm, operatorObservation: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
            </div>
            <div className="col-span-2">
              <label className="block text-slate-600 mb-1" htmlFor="iss-ev">Measurement Evidence</label>
              <input id="iss-ev" placeholder="e.g. Settled volume 950 mL/L; cake moisture 85%" value={issueForm.measurementEvidence} onChange={(e) => setIssueForm({ ...issueForm, measurementEvidence: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
            </div>
          </div>
          <button id="iss-submit-btn" type="submit" className="px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded">
            Register Handling Issue
          </button>
        </form>

        <form onSubmit={handleLogAction} className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <h2 className="text-base font-semibold text-slate-900">Record Corrective Action &amp; Outcome</h2>
          <div className="grid grid-cols-2 gap-3 text-sm">
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="act-iss">Target Issue</label>
              <select id="act-iss" required value={actionForm.issueId} onChange={(e) => setActionForm({ ...actionForm, issueId: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white">
                <option value="">Select issue...</option>
                {issues.map((i) => (
                  <option key={i.id} value={i.id}>{i.issue_code} · {i.issue_category}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="act-date">Action Date</label>
              <input id="act-date" type="date" required value={actionForm.actionDate} onChange={(e) => setActionForm({ ...actionForm, actionDate: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
            </div>
            <div className="col-span-2">
              <label className="block text-slate-600 mb-1" htmlFor="act-desc">Corrective Action Taken</label>
              <textarea id="act-desc" required rows={2} value={actionForm.actionDescription} onChange={(e) => setActionForm({ ...actionForm, actionDescription: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
            </div>
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="act-bef">Before Measurement</label>
              <input id="act-bef" placeholder="e.g. 85% cake moisture" value={actionForm.beforeMeasurement} onChange={(e) => setActionForm({ ...actionForm, beforeMeasurement: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
            </div>
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="act-aft">Post-Action Measurement</label>
              <input id="act-aft" placeholder="e.g. 72% cake moisture" value={actionForm.postActionMeasurement} onChange={(e) => setActionForm({ ...actionForm, postActionMeasurement: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
            </div>
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="act-resp">Responsible Person</label>
              <input id="act-resp" required value={actionForm.responsiblePerson} onChange={(e) => setActionForm({ ...actionForm, responsiblePerson: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
            </div>
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="act-eff">Effectiveness</label>
              <select id="act-eff" value={actionForm.effectivenessStatus} onChange={(e) => setActionForm({ ...actionForm, effectivenessStatus: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white">
                <option value="pending_evaluation">Pending evaluation</option>
                <option value="improved">Improved (Close issue)</option>
                <option value="no_change">No change</option>
                <option value="worsened">Worsened</option>
              </select>
            </div>
          </div>
          <button type="submit" className="px-4 py-2 text-sm font-medium text-white bg-slate-800 hover:bg-slate-900 rounded">
            Save Corrective Action
          </button>
        </form>
      </div>

      {/* Operational Issues Register */}
      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <h2 className="text-base font-semibold text-slate-900">Operational Issue Register</h2>
          <div className="flex items-center gap-1 bg-slate-100 p-1 rounded text-sm">
            {['all', 'thickening', 'dewatering', 'drying', 'storage'].map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStageFilter(st)}
                className={`px-2.5 py-1 rounded capitalize ${stageFilter === st ? 'bg-white text-slate-900 shadow-sm font-medium' : 'text-slate-600'}`}
              >
                {st}
              </button>
            ))}
          </div>
        </div>
        {filteredIssues.length === 0 ? (
          <p className="text-sm text-slate-500 py-4">No operational handling issues logged in this category.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <th className="text-left p-2">Code</th>
                  <th className="text-left p-2">Date</th>
                  <th className="text-left p-2">Stage</th>
                  <th className="text-left p-2">Category</th>
                  <th className="text-left p-2">Observation &amp; Evidence</th>
                  <th className="text-left p-2">Actions Recorded</th>
                  <th className="text-left p-2">Status</th>
                </tr>
              </thead>
              <tbody>
                {filteredIssues.map((iss) => {
                  const linked = actions.filter((a) => a.issue_id === iss.id);
                  return (
                    <tr key={iss.id} className="border-b border-slate-100">
                      <td className="p-2 font-mono-tabular">{iss.issue_code}</td>
                      <td className="p-2 font-mono-tabular">{iss.reported_date}</td>
                      <td className="p-2 capitalize">{iss.handling_stage}</td>
                      <td className="p-2 font-medium text-slate-900">{iss.issue_category}</td>
                      <td className="p-2 text-slate-700 max-w-xs">
                        <div>{iss.operator_observation}</div>
                        {iss.measurement_evidence && <div className="text-slate-500 mt-0.5">Evidence: {iss.measurement_evidence}</div>}
                      </td>
                      <td className="p-2 text-slate-600">
                        {linked.length === 0 ? 'None yet' : linked.map((a) => `${a.action_description} (${a.before_measurement || '?'} → ${a.post_action_measurement || '?'})`).join('; ')}
                      </td>
                      <td className="p-2">
                        <StatusLabel
                          status={iss.closure_status === 'closed' ? 'confirmed' : iss.severity === 'critical' ? 'critical' : 'warning'}
                          text={iss.closure_status}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
