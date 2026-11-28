import React, { useEffect, useState } from 'react';
import { apiFetch, uploadAttachment } from '../api/client';
import { usePlant } from '../context/PlantContext';
import { AutomationSubmitResult, useAutomationFormBridge } from '../context/AutomationContext';
import { AlertBanner, LoadingBlock, PageHeader, StatusLabel } from '../components/ui';

export function CompliancePage() {
  const { activePlantId } = usePlant();
  const [loading, setLoading] = useState(true);
  const [references, setReferences] = useState<any[]>([]);
  const [rules, setRules] = useState<any[]>([]);
  const [editingRule, setEditingRule] = useState<any | null>(null);
  const [showAddRule, setShowAddRule] = useState(false);
  const [newRule, setNewRule] = useState({
    ruleCode: '',
    ruleTitle: '',
    wasteClassificationId: '',
    consentDocId: '',
    disposalRoute: 'any',
    regulatoryReferenceId: '',
    annualGenerationBand: '',
    storageLimitDays: '',
    requiresForm10: false,
    applicabilityStatus: 'pending_verification',
    basisNote: '',
  });
  const [documents, setDocuments] = useState<any[]>([]);
  const [conditions, setConditions] = useState<any[]>([]);
  const [tasks, setTasks] = useState<any[]>([]);
  const [classifications, setClassifications] = useState<any[]>([]);
  const [streams, setStreams] = useState<any[]>([]);
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'critical'; msg: string } | null>(null);

  const [docForm, setDocForm] = useState({
    documentType: 'CCA',
    documentName: '',
    documentNumber: '',
    issueDate: '',
    validityDate: '',
    documentVersion: 'v1',
    verificationStatus: 'pending_verification',
    file: null as File | null,
  });

  const [condForm, setCondForm] = useState({
    documentName: '',
    documentNumber: '',
    pageNumber: '',
    exactText: '',
    legalSource: 'KSPCB Combined Consent Order',
    requiredAction: '',
    thresholdLimit: '',
    unit: '',
    monitoringFrequency: 'Monthly',
    evidenceRequired: '',
    dueDate: '',
  });

  const [classForm, setClassForm] = useState({
    streamId: '',
    industrialProcess: 'Chicken processing / food processing ETP',
    scheduledCategory: '',
    classificationStatus: 'pending_laboratory_evidence',
    legalBasis: 'HWM Rules, 2016 + KSPCB Consent Order',
    labEvidenceSummary: '',
  });

  const loadData = async () => {
    setLoading(true);
    try {
      const [refRes, ruleRes, docRes, condRes, taskRes, cfg] = await Promise.all([
        apiFetch('/compliance/references'),
        apiFetch(`/compliance/applicability-rules?plantId=${activePlantId}`),
        apiFetch(`/compliance/documents?plantId=${activePlantId}`),
        apiFetch(`/compliance/conditions?plantId=${activePlantId}`),
        apiFetch(`/compliance/tasks?plantId=${activePlantId}`),
        apiFetch(`/configurations?plantId=${activePlantId}`),
      ]);
      setReferences(refRes.references || []);
      setRules(ruleRes.rules || []);
      setDocuments(docRes.documents || []);
      setConditions(condRes.conditions || []);
      setTasks(taskRes.tasks || []);
      setClassifications(taskRes.classifications || []);
      setStreams(cfg.streams || []);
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

  const handleUploadDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      let attachmentId: number | null = null;
      if (docForm.file) {
        const up = await uploadAttachment({
          file: docForm.file,
          plantId: activePlantId,
          entityType: 'consent_document',
          uploadedBy: 'Environmental Compliance Officer',
        });
        attachmentId = up.attachment.id;
      }
      await apiFetch('/compliance/documents', {
        method: 'POST',
        body: JSON.stringify({
          plantId: activePlantId,
          documentType: docForm.documentType,
          documentName: docForm.documentName,
          documentNumber: docForm.documentNumber || null,
          issueDate: docForm.issueDate || null,
          validityDate: docForm.validityDate || null,
          documentVersion: docForm.documentVersion || null,
          verificationStatus: docForm.verificationStatus,
          attachmentId,
        }),
      });
      setDocForm({ ...docForm, documentName: '', documentNumber: '', file: null });
      await loadData();
      setFeedback({ tone: 'success', msg: 'Consent/authorisation document registered.' });
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    }
  };

  const submitCondition = async (): Promise<AutomationSubmitResult> => {
    setFeedback(null);
    try {
      await apiFetch('/compliance/conditions', {
        method: 'POST',
        body: JSON.stringify({
          plantId: activePlantId,
          ...condForm,
          verificationStatus: 'verified',
          reviewerName: 'Environmental Compliance Officer',
        }),
      });
      setCondForm((prev) => ({ ...prev, documentName: '', exactText: '', requiredAction: '' }));
      await loadData();
      const message = 'Plant-specific consent condition recorded with page/clause provenance.';
      setFeedback({ tone: 'success', msg: message });
      return { ok: true, message };
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
      return { ok: false, conflict: err.status === 409, message: err.message };
    }
  };

  const handleAddCondition = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitCondition();
  };

  useAutomationFormBridge('consent_condition', {
    setField: (fieldId, val) => {
      const s = String(val);
      setCondForm((prev) => {
        if (fieldId === 'cond-doc') return { ...prev, documentName: s };
        if (fieldId === 'cond-pg') return { ...prev, pageNumber: s };
        if (fieldId === 'cond-txt') return { ...prev, exactText: s };
        if (fieldId === 'cond-act') return { ...prev, requiredAction: s };
        return prev;
      });
    },
    submit: submitCondition,
  });

  const handleUpdateTaskStatus = async (taskId: number, status: string) => {
    setFeedback(null);
    try {
      await apiFetch(`/compliance/tasks/${taskId}`, {
        method: 'PUT',
        body: JSON.stringify({
          status,
          lastCompletionDate: status === 'verified' ? new Date().toISOString().slice(0, 10) : null,
        }),
      });
      await loadData();
      setFeedback({ tone: 'success', msg: 'Compliance task updated.' });
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    }
  };

  const handleAddClassification = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiFetch('/compliance/classifications', {
        method: 'POST',
        body: JSON.stringify({
          plantId: activePlantId,
          streamId: classForm.streamId ? Number(classForm.streamId) : null,
          industrialProcess: classForm.industrialProcess,
          scheduledCategory: classForm.scheduledCategory || null,
          classificationStatus: classForm.classificationStatus,
          legalBasis: classForm.legalBasis,
          labEvidenceSummary: classForm.labEvidenceSummary || null,
        }),
      });
      await loadData();
      setFeedback({ tone: 'success', msg: 'Waste classification evidence record saved.' });
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    }
  };

  const handleAddRule = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiFetch('/compliance/applicability-rules', {
        method: 'POST',
        body: JSON.stringify({
          plantId: activePlantId,
          ruleCode: newRule.ruleCode,
          ruleTitle: newRule.ruleTitle,
          wasteClassificationId: newRule.wasteClassificationId ? Number(newRule.wasteClassificationId) : null,
          consentDocId: newRule.consentDocId ? Number(newRule.consentDocId) : null,
          disposalRoute: newRule.disposalRoute,
          regulatoryReferenceId: newRule.regulatoryReferenceId ? Number(newRule.regulatoryReferenceId) : null,
          annualGenerationBand: newRule.annualGenerationBand || null,
          storageLimitDays: newRule.storageLimitDays ? Number(newRule.storageLimitDays) : null,
          requiresForm10: Boolean(newRule.requiresForm10),
          applicabilityStatus: newRule.applicabilityStatus,
          basisNote: newRule.basisNote,
        }),
      });
      setShowAddRule(false);
      setNewRule({
        ruleCode: '',
        ruleTitle: '',
        wasteClassificationId: '',
        consentDocId: '',
        disposalRoute: 'any',
        regulatoryReferenceId: '',
        annualGenerationBand: '',
        storageLimitDays: '',
        requiresForm10: false,
        applicabilityStatus: 'pending_verification',
        basisNote: '',
      });
      await loadData();
      setFeedback({ tone: 'success', msg: 'Plant-specific regulatory applicability rule added.' });
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    }
  };

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRule) return;
    setFeedback(null);
    try {
      await apiFetch(`/compliance/applicability-rules/${editingRule.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          annualGenerationBand: editingRule.annual_generation_band || null,
          storageLimitDays: editingRule.storage_limit_days ? Number(editingRule.storage_limit_days) : null,
          requiresForm10: Boolean(editingRule.requires_form_10),
          applicabilityStatus: editingRule.applicability_status,
          basisNote: editingRule.basis_note,
          wasteClassificationId: editingRule.waste_classification_id ? Number(editingRule.waste_classification_id) : null,
          consentDocId: editingRule.consent_doc_id ? Number(editingRule.consent_doc_id) : null,
          disposalRoute: editingRule.disposal_route || 'any',
          regulatoryReferenceId: editingRule.regulatory_reference_id ? Number(editingRule.regulatory_reference_id) : null,
        }),
      });
      setEditingRule(null);
      await loadData();
      setFeedback({ tone: 'success', msg: 'Regulatory applicability rule updated.' });
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    }
  };

  if (loading && references.length === 0) return <LoadingBlock label="Loading compliance register and regulatory references..." />;

  const hasVerifiedConsent = documents.some((d) => d.verification_status === 'verified');

  return (
    <div className="space-y-6">
      <PageHeader
        title="Environmental Compliance & Regulatory Management"
        subtitle="Evidence-based tracking for Indian & Karnataka environmental statutes, configurable HWM Rule 8(1) applicability, plant-specific KSPCB consent orders, waste classification, and compliance obligations."
      />

      {feedback && (
        <AlertBanner
          tone={feedback.tone === 'success' ? 'success' : 'critical'}
          title={feedback.tone === 'success' ? 'Saved' : 'Error'}
          message={feedback.msg}
        />
      )}

      {!hasVerifiedConsent && (
        <AlertBanner
          tone="warning"
          title="Plant-specific Consent Document Missing"
          message="Plant-specific requirement pending verification — upload the current signed KSPCB document. Generic legal references below must not be treated as the plant's signed consent conditions."
        />
      )}

      {/* Plant-Specific Regulatory Applicability & Storage Limits */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Plant-Specific Statutory Applicability &amp; Storage Limits</h2>
            <p className="text-sm text-slate-500">
              Requirements are never automatically applied across plants. Link each requirement to a plant waste classification, consent/authorisation document, disposal route, and supporting legal reference.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowAddRule((v) => !v)}
            className="px-3 py-1.5 text-sm font-medium text-white bg-slate-800 hover:bg-slate-900 rounded shrink-0"
          >
            {showAddRule ? 'Close Form' : 'Link Plant Requirement'}
          </button>
        </div>

        {showAddRule && (
          <form onSubmit={handleAddRule} className="bg-slate-50 border border-slate-200 rounded p-3 grid grid-cols-1 md:grid-cols-3 gap-2.5 text-sm">
            <input required placeholder="Rule Code (e.g. PLANT_RULE_8_STORAGE)" value={newRule.ruleCode} onChange={(e) => setNewRule({ ...newRule, ruleCode: e.target.value })} className="border border-slate-300 rounded px-2.5 py-1.5 bg-white" />
            <input required placeholder="Requirement Title" value={newRule.ruleTitle} onChange={(e) => setNewRule({ ...newRule, ruleTitle: e.target.value })} className="border border-slate-300 rounded px-2.5 py-1.5 bg-white md:col-span-2" />
            <select aria-label="Linked waste classification" value={newRule.wasteClassificationId} onChange={(e) => setNewRule({ ...newRule, wasteClassificationId: e.target.value })} className="border border-slate-300 rounded px-2.5 py-1.5 bg-white">
              <option value="">Link Waste Classification...</option>
              {classifications.map((c) => (
                <option key={c.id} value={c.id}>{c.stream_name || c.industrial_process} ({c.classification_status})</option>
              ))}
            </select>
            <select aria-label="Linked plant consent document" value={newRule.consentDocId} onChange={(e) => setNewRule({ ...newRule, consentDocId: e.target.value })} className="border border-slate-300 rounded px-2.5 py-1.5 bg-white">
              <option value="">Link Plant Authorisation / Consent...</option>
              {documents.map((d) => (
                <option key={d.id} value={d.id}>{d.document_type}: {d.document_name} ({d.verification_status})</option>
              ))}
            </select>
            <select aria-label="Disposal route" value={newRule.disposalRoute} onChange={(e) => setNewRule({ ...newRule, disposalRoute: e.target.value })} className="border border-slate-300 rounded px-2.5 py-1.5 bg-white">
              <option value="any">Disposal Route: Any</option>
              <option value="TSDF">TSDF</option>
              <option value="Co-processing">Co-processing</option>
              <option value="Composting">Composting</option>
              <option value="Authorised_Recycler">Authorised Recycler</option>
            </select>
            <select aria-label="Supporting legal reference" value={newRule.regulatoryReferenceId} onChange={(e) => setNewRule({ ...newRule, regulatoryReferenceId: e.target.value })} className="border border-slate-300 rounded px-2.5 py-1.5 bg-white">
              <option value="">Supporting Legal Reference...</option>
              {references.map((ref) => (
                <option key={ref.id} value={ref.id}>{ref.notification_number || ref.ref_code} — {ref.title}</option>
              ))}
            </select>
            <select aria-label="Applicability status" value={newRule.applicabilityStatus} onChange={(e) => setNewRule({ ...newRule, applicabilityStatus: e.target.value })} className="border border-slate-300 rounded px-2.5 py-1.5 bg-white">
              <option value="pending_verification">Pending Verification</option>
              <option value="applicable">Applicable</option>
              <option value="not_applicable">Not Applicable</option>
            </select>
            <input type="number" placeholder="Storage Limit (days, optional)" value={newRule.storageLimitDays} onChange={(e) => setNewRule({ ...newRule, storageLimitDays: e.target.value })} className="border border-slate-300 rounded px-2.5 py-1.5 bg-white" />
            <input required placeholder="Verification & applicability basis note" value={newRule.basisNote} onChange={(e) => setNewRule({ ...newRule, basisNote: e.target.value })} className="border border-slate-300 rounded px-2.5 py-1.5 bg-white md:col-span-2" />
            <label className="inline-flex items-center gap-2 px-1 text-slate-700">
              <input type="checkbox" checked={newRule.requiresForm10} onChange={(e) => setNewRule({ ...newRule, requiresForm10: e.target.checked })} />
              <span>Requires Form 10 Manifest</span>
            </label>
            <div className="md:col-span-3 flex gap-2">
              <button type="submit" className="px-4 py-1.5 bg-teal-700 hover:bg-teal-800 text-white rounded font-medium">
                Save Plant Requirement
              </button>
            </div>
          </form>
        )}

        {editingRule && (
          <form onSubmit={handleSaveRule} className="bg-slate-50 border border-slate-200 rounded p-3 grid grid-cols-1 md:grid-cols-4 gap-2 text-sm items-end">
            <div>
              <label className="block text-xs text-slate-600 mb-1">Waste Classification</label>
              <select
                value={editingRule.waste_classification_id ?? ''}
                onChange={(e) => setEditingRule({ ...editingRule, waste_classification_id: e.target.value })}
                className="w-full border border-slate-300 rounded px-2 py-1 bg-white"
              >
                <option value="">None</option>
                {classifications.map((c) => (
                  <option key={c.id} value={c.id}>{c.stream_name || c.industrial_process}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Plant Consent Doc</label>
              <select
                value={editingRule.consent_doc_id ?? ''}
                onChange={(e) => setEditingRule({ ...editingRule, consent_doc_id: e.target.value })}
                className="w-full border border-slate-300 rounded px-2 py-1 bg-white"
              >
                <option value="">None</option>
                {documents.map((d) => (
                  <option key={d.id} value={d.id}>{d.document_name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Disposal Route</label>
              <select
                value={editingRule.disposal_route || 'any'}
                onChange={(e) => setEditingRule({ ...editingRule, disposal_route: e.target.value })}
                className="w-full border border-slate-300 rounded px-2 py-1 bg-white"
              >
                <option value="any">Any</option>
                <option value="TSDF">TSDF</option>
                <option value="Co-processing">Co-processing</option>
                <option value="Composting">Composting</option>
                <option value="Authorised_Recycler">Authorised Recycler</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Supporting Legal Reference</label>
              <select
                value={editingRule.regulatory_reference_id ?? ''}
                onChange={(e) => setEditingRule({ ...editingRule, regulatory_reference_id: e.target.value })}
                className="w-full border border-slate-300 rounded px-2 py-1 bg-white"
              >
                <option value="">Select reference...</option>
                {references.map((ref) => (
                  <option key={ref.id} value={ref.id}>{ref.notification_number || ref.ref_code}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Storage Limit (days)</label>
              <input
                type="number"
                value={editingRule.storage_limit_days ?? ''}
                onChange={(e) => setEditingRule({ ...editingRule, storage_limit_days: e.target.value })}
                className="w-full border border-slate-300 rounded px-2 py-1 bg-white"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Applicability</label>
              <select
                value={editingRule.applicability_status}
                onChange={(e) => setEditingRule({ ...editingRule, applicability_status: e.target.value })}
                className="w-full border border-slate-300 rounded px-2 py-1 bg-white"
              >
                <option value="applicable">Applicable</option>
                <option value="not_applicable">Not Applicable</option>
                <option value="pending_verification">Pending Verification</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Basis Note</label>
              <input
                required
                value={editingRule.basis_note || ''}
                onChange={(e) => setEditingRule({ ...editingRule, basis_note: e.target.value })}
                className="w-full border border-slate-300 rounded px-2 py-1 bg-white"
              />
            </div>
            <div className="flex items-center gap-2">
              <button type="submit" className="px-3 py-1 bg-teal-700 text-white rounded font-medium">Save</button>
              <button type="button" onClick={() => setEditingRule(null)} className="px-3 py-1 bg-white border border-slate-300 rounded">Cancel</button>
            </div>
          </form>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <th className="text-left p-2">Requirement &amp; Legal Reference</th>
                <th className="text-left p-2">Classification &amp; Authorisation</th>
                <th className="text-left p-2">Route</th>
                <th className="text-right p-2">Storage Limit</th>
                <th className="text-left p-2">Form 10</th>
                <th className="text-left p-2">Status</th>
                <th className="text-left p-2">Basis</th>
                <th className="text-right p-2">Action</th>
              </tr>
            </thead>
            <tbody>
              {rules.length === 0 ? (
                <tr>
                  <td colSpan={8} className="p-4 text-center text-slate-500">
                    No general regulatory rules auto-applied to this plant. Click &ldquo;Link Plant Requirement&rdquo; to establish plant-specific applicability.
                  </td>
                </tr>
              ) : (
                rules.map((r) => (
                  <tr key={r.id} className="border-b border-slate-100">
                    <td className="p-2 font-medium text-slate-900">
                      <div>{r.rule_title || r.rule_code}</div>
                      <div className="text-xs text-slate-500 font-normal">
                        {r.regulatory_notification_number ? `${r.regulatory_notification_number} · ` : ''}
                        {r.source_instrument}
                      </div>
                    </td>
                    <td className="p-2 text-xs text-slate-700">
                      <div>{r.waste_process ? `${r.waste_process} (${r.waste_classification_status})` : 'No classification linked'}</div>
                      <div className="text-slate-500">{r.consent_doc_name ? `${r.consent_doc_name} (${r.consent_verification_status})` : 'No consent doc linked'}</div>
                    </td>
                    <td className="p-2 font-mono-tabular text-xs">{r.disposal_route || 'any'}</td>
                    <td className="p-2 text-right font-mono-tabular">{r.storage_limit_days != null ? `${r.storage_limit_days} days` : '—'}</td>
                    <td className="p-2">{r.requires_form_10 ? 'Required' : 'No'}</td>
                    <td className="p-2">
                      <StatusLabel
                        status={r.applicability_status === 'applicable' ? 'confirmed' : r.applicability_status === 'not_applicable' ? 'unavailable' : 'pending'}
                        text={r.applicability_status.replace(/_/g, ' ')}
                      />
                    </td>
                    <td className="p-2 text-slate-600 max-w-sm">{r.basis_note}</td>
                    <td className="p-2 text-right">
                      <button type="button" onClick={() => setEditingRule({ ...r })} className="text-teal-700 hover:underline font-medium">
                        Configure
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Consent Document Upload & Extracted Condition Entry */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form onSubmit={handleUploadDoc} className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <h2 className="text-base font-semibold text-slate-900">Upload Signed KSPCB Consent / Authorisation Document</h2>
          <div className="grid grid-cols-2 gap-3 text-sm">
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="doc-type">Document Type</label>
              <select id="doc-type" value={docForm.documentType} onChange={(e) => setDocForm({ ...docForm, documentType: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white">
                <option value="CCA">Combined Consent &amp; Authorisation (CCA)</option>
                <option value="CTO">Consent to Operate (CTO/CFO)</option>
                <option value="CTE">Consent to Establish (CTE/CFE)</option>
                <option value="HW_Authorization">Hazardous Waste Authorisation</option>
                <option value="Renewal">Consent Renewal</option>
                <option value="KSPCB_Direction">KSPCB Direction</option>
                <option value="Inspection_Report">KSPCB Inspection Report</option>
              </select>
            </div>
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="doc-name">Document Title</label>
              <input id="doc-name" required placeholder="e.g. KSPCB Combined Consent Order 2025-2030" value={docForm.documentName} onChange={(e) => setDocForm({ ...docForm, documentName: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
            </div>
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="doc-no">Order / Reference No.</label>
              <input id="doc-no" value={docForm.documentNumber} onChange={(e) => setDocForm({ ...docForm, documentNumber: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
            </div>
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="doc-val">Validity Expiry Date</label>
              <input id="doc-val" type="date" value={docForm.validityDate} onChange={(e) => setDocForm({ ...docForm, validityDate: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
            </div>
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="doc-status">Verification Status</label>
              <select id="doc-status" value={docForm.verificationStatus} onChange={(e) => setDocForm({ ...docForm, verificationStatus: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white">
                <option value="verified">Verified Signed Copy</option>
                <option value="pending_verification">Pending Verification</option>
              </select>
            </div>
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="doc-file">Signed PDF / Scan (optional)</label>
              <input id="doc-file" type="file" accept=".pdf,.png,.jpg,.jpeg" onChange={(e) => setDocForm({ ...docForm, file: e.target.files?.[0] || null })} className="w-full text-sm text-slate-600" />
            </div>
          </div>
          <button type="submit" className="px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded">
            Register Consent Document
          </button>
        </form>

        <form onSubmit={handleAddCondition} className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <h2 className="text-base font-semibold text-slate-900">Extract Plant-Specific Consent Condition</h2>
          <div className="grid grid-cols-2 gap-3 text-sm">
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="cond-doc">Source Document Name</label>
              <input id="cond-doc" required placeholder="e.g. KSPCB CFO 2025" value={condForm.documentName} onChange={(e) => setCondForm({ ...condForm, documentName: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
            </div>
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="cond-pg">Page / Clause No.</label>
              <input id="cond-pg" placeholder="e.g. Page 4, Cond. 12" value={condForm.pageNumber} onChange={(e) => setCondForm({ ...condForm, pageNumber: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
            </div>
            <div className="col-span-2">
              <label className="block text-slate-600 mb-1" htmlFor="cond-txt">Exact Consent Condition Text</label>
              <textarea id="cond-txt" required rows={2} value={condForm.exactText} onChange={(e) => setCondForm({ ...condForm, exactText: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
            </div>
            <div className="col-span-2">
              <label className="block text-slate-600 mb-1" htmlFor="cond-act">Required Plant Action &amp; Evidence</label>
              <input id="cond-act" required value={condForm.requiredAction} onChange={(e) => setCondForm({ ...condForm, requiredAction: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
            </div>
          </div>
          <button id="cond-submit-btn" type="submit" className="px-4 py-2 text-sm font-medium text-white bg-slate-800 hover:bg-slate-900 rounded">
            Save Consent Condition
          </button>
        </form>
      </div>

      {/* Registered Consent Documents List */}
      {documents.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <h2 className="text-base font-semibold text-slate-900 mb-3">Registered Plant Consent &amp; Authorisation Documents</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <th className="text-left p-2">Type</th>
                  <th className="text-left p-2">Document Title</th>
                  <th className="text-left p-2">Order No.</th>
                  <th className="text-left p-2">Valid Until</th>
                  <th className="text-left p-2">Status</th>
                  <th className="text-right p-2">Attachment</th>
                </tr>
              </thead>
              <tbody>
                {documents.map((d) => (
                  <tr key={d.id} className="border-b border-slate-100">
                    <td className="p-2 font-mono-tabular">{d.document_type}</td>
                    <td className="p-2 font-medium text-slate-900">{d.document_name}</td>
                    <td className="p-2 font-mono-tabular">{d.document_number || '—'}</td>
                    <td className="p-2 font-mono-tabular">{d.validity_date || '—'}</td>
                    <td className="p-2">
                      <StatusLabel status={d.verification_status === 'verified' ? 'confirmed' : 'pending'} text={d.verification_status} />
                    </td>
                    <td className="p-2 text-right">
                      {d.attachment_id ? (
                        <a href={`/api/v1/attachments/${d.attachment_id}/download?plantId=${activePlantId}`} className="text-teal-700 hover:underline font-medium">
                          Download
                        </a>
                      ) : (
                        '—'
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Compliance Tasks & Waste Classification */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <h2 className="text-base font-semibold text-slate-900 mb-3">Compliance Obligation Tracker</h2>
          <div className="space-y-3">
            {tasks.map((t) => (
              <div key={t.id} className="border border-slate-200 rounded p-3 text-sm space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <span className="font-semibold text-slate-900">{t.requirement}</span>
                  <StatusLabel
                    status={t.status === 'verified' ? 'confirmed' : t.status === 'overdue' ? 'critical' : 'pending'}
                    text={t.status}
                  />
                </div>
                <div className="text-slate-600">
                  Source: {t.source_clause} · Due: {t.next_due_date || '—'} · Owner: {t.responsible_person || '—'}
                </div>
                <div className="flex items-center gap-2">
                  <select
                    aria-label={`Update status for task ${t.id}`}
                    value={t.status}
                    onChange={(e) => handleUpdateTaskStatus(t.id, e.target.value)}
                    className="border border-slate-300 rounded px-2 py-1 text-sm bg-white"
                  >
                    <option value="verified">Verified</option>
                    <option value="pending_evidence">Pending Evidence</option>
                    <option value="pending_review">Pending Review</option>
                    <option value="upcoming">Upcoming</option>
                    <option value="due">Due</option>
                    <option value="overdue">Overdue</option>
                    <option value="action_required">Action Required</option>
                    <option value="not_applicable">Not Applicable</option>
                  </select>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <h2 className="text-base font-semibold text-slate-900">Evidence-Based Waste Classification</h2>
          <div className="space-y-2">
            {classifications.map((c) => (
              <div key={c.id} className="border border-slate-200 rounded p-3 text-sm space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900">{c.stream_name || c.industrial_process}</span>
                  <StatusLabel
                    status={c.classification_status.startsWith('verified') ? 'confirmed' : 'pending'}
                    text={c.classification_status.replace(/_/g, ' ')}
                  />
                </div>
                <div className="text-slate-600">Basis: {c.legal_basis}</div>
                {c.lab_evidence_summary && <div className="text-slate-500">Lab evidence: {c.lab_evidence_summary}</div>}
              </div>
            ))}
          </div>

          <form onSubmit={handleAddClassification} className="pt-3 border-t border-slate-200 space-y-2 text-sm">
            <div className="font-semibold text-slate-800">Update / Add Classification Record</div>
            <div className="grid grid-cols-2 gap-2">
              <select aria-label="Classification stream" value={classForm.streamId} onChange={(e) => setClassForm({ ...classForm, streamId: e.target.value })} className="border border-slate-300 rounded px-2 py-1.5 bg-white">
                <option value="">All plant sludge / stream...</option>
                {streams.map((s) => (
                  <option key={s.id} value={s.id}>{s.stream_name}</option>
                ))}
              </select>
              <select aria-label="Classification status" value={classForm.classificationStatus} onChange={(e) => setClassForm({ ...classForm, classificationStatus: e.target.value })} className="border border-slate-300 rounded px-2 py-1.5 bg-white">
                <option value="pending_laboratory_evidence">Pending Laboratory Evidence</option>
                <option value="pending_legal_review">Pending Legal Review</option>
                <option value="verified_non_hazardous">Verified Non-Hazardous (with evidence)</option>
                <option value="verified_hazardous">Verified Hazardous (Schedule I/II)</option>
              </select>
            </div>
            <input placeholder="Lab report & TCLP evidence summary" value={classForm.labEvidenceSummary} onChange={(e) => setClassForm({ ...classForm, labEvidenceSummary: e.target.value })} className="w-full border border-slate-300 rounded px-2 py-1.5" />
            <button type="submit" className="px-3 py-1.5 bg-slate-800 text-white rounded font-medium">
              Save Classification Evidence
            </button>
          </form>
        </div>
      </div>

      {/* Extracted Plant Conditions */}
      {conditions.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <h2 className="text-base font-semibold text-slate-900 mb-3">Plant-Specific Consent Condition Register</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <th className="text-left p-2">Document</th>
                  <th className="text-left p-2">Page</th>
                  <th className="text-left p-2">Exact Text</th>
                  <th className="text-left p-2">Required Action</th>
                  <th className="text-left p-2">Status</th>
                </tr>
              </thead>
              <tbody>
                {conditions.map((c) => (
                  <tr key={c.id} className="border-b border-slate-100">
                    <td className="p-2 font-medium">{c.document_name}</td>
                    <td className="p-2 font-mono-tabular">{c.page_number || '—'}</td>
                    <td className="p-2 text-slate-700 max-w-md">{c.exact_text}</td>
                    <td className="p-2 text-slate-700">{c.required_action}</td>
                    <td className="p-2"><StatusLabel status={c.verification_status === 'verified' ? 'confirmed' : 'pending'} text={c.verification_status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Verified Indian & Karnataka Regulatory Reference Library */}
      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <h2 className="text-base font-semibold text-slate-900 mb-1">Versioned Indian &amp; Karnataka Regulatory Reference Library</h2>
        <p className="text-sm text-slate-500 mb-3">
          Official Gazette statutory references including MoEFCC notifications G.S.R. 177(E), G.S.R. 438(E), and G.S.R. 636(E). Verify latest notifications and plant-specific KSPCB consent orders before legal decisions.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <th className="text-left p-2">Code</th>
                <th className="text-left p-2">Notification Title</th>
                <th className="text-left p-2">Publication &amp; Effective Dates</th>
                <th className="text-left p-2">Actual Amendment</th>
                <th className="text-left p-2">Applicability &amp; Source URL</th>
              </tr>
            </thead>
            <tbody>
              {references.map((r) => (
                <tr key={r.id} className="border-b border-slate-100 align-top">
                  <td className="p-2 font-mono-tabular text-slate-600 whitespace-nowrap">{r.ref_code}</td>
                  <td className="p-2 max-w-xs">
                    <div className="font-medium text-slate-900">{r.title}</div>
                    {r.official_gazette_details && (
                      <div className="text-xs text-slate-500 mt-0.5">{r.official_gazette_details}</div>
                    )}
                  </td>
                  <td className="p-2 text-slate-600 whitespace-nowrap text-xs">
                    <div>{r.authority} · {r.notification_number || ''}</div>
                    <div>Published: <span className="font-mono-tabular">{r.publication_date || r.issue_date || '—'}</span></div>
                    <div>Effective: <span className="font-mono-tabular">{r.effective_date || '—'}</span></div>
                  </td>
                  <td className="p-2 text-slate-700 max-w-sm">{r.clause_summary}</td>
                  <td className="p-2 text-slate-700 max-w-sm space-y-1">
                    <div>{r.applicability_note}</div>
                    {r.source_url && (
                      <a href={r.source_url} target="_blank" rel="noreferrer" className="text-xs text-teal-700 hover:underline inline-block">
                        Official Source ({r.source_url})
                      </a>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
