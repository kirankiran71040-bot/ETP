import React, { useEffect, useState } from 'react';
import { apiFetch, uploadAttachment } from '../api/client';
import { usePlant } from '../context/PlantContext';
import { AlertBanner, LoadingBlock, PageHeader, StatusLabel } from '../components/ui';

const PROBLEM_SOLUTION_MAP = [
  {
    problem: '1. Unknown / poorly monitored sludge generation',
    engineeringSolution: 'Distinguish net generation from transfers/inventory; compute volumetric, wet mass, dry-solids intensity, and TSS mass balance separately.',
    module: 'Sludge Generation Monitoring',
    dataRequired: 'Wastewater treated, sludge event type, quantity, density, TS%, TSS.',
    expectedResult: '0.0359 m³/m³ (7 Nov) & 0.0365 m³/m³ (8 Nov) provisional DAF ratios; 6 m³ MBR transfer excluded; dry-solids flagged unavailable until TS%/density measured.',
  },
  {
    problem: '2. Inadequate sludge characterisation',
    engineeringSolution: 'Support both direct lab results and raw gravimetric/settling/dewaterability calculations with test-condition metadata.',
    module: 'Sludge Characterisation',
    dataRequired: 'Container masses, cylinder volumes & duration, cake weights, chemical tests.',
    expectedResult: 'Automated Moisture/TS (85%/15%), Settled Volume (250 mL/L), unconfirmed settling flagged pending verification.',
  },
  {
    problem: '3. Thickening, dewatering & drying difficulties',
    engineeringSolution: 'Transparent rule-based diagnostics + before-and-after corrective action tracking.',
    module: 'Handling Performance',
    dataRequired: 'Settling trends, cake moisture, drying series, operator observations.',
    expectedResult: 'Explains observations, supporting evidence, suggested tests, and possible causes without inventing dosing settings.',
  },
  {
    problem: '4. High sludge volume & handling cost',
    engineeringSolution: 'Batch sequential volume reduction + separated liquid tracking + dry-solids conservation safeguard.',
    module: 'Volume Reduction & Technology Cost',
    dataRequired: 'Before/after volumes, mass, TS%, CAPEX quotes, annual OPEX & tonnes DS.',
    expectedResult: '40% thickening, 66.67% dewatering, 80% overall reduction; CAPEX kept separate from OPEX/tonne DS.',
  },
  {
    problem: '5. Environmental & regulatory risks',
    engineeringSolution: 'Audited storage ledger, containment inspections, versioned Indian/Karnataka statute library, KSPCB consent extraction, Form 10 disposal closure.',
    module: 'Storage, Compliance & Disposal',
    dataRequired: 'Signed KSPCB CTO/CCA, lab TCLP/metals, movement ledger, disposal certificates.',
    expectedResult: 'Blocks false compliant status when KSPCB consent or disposal receipts are absent.',
  },
  {
    problem: '6. No reliable basis for technology selection',
    engineeringSolution: 'Multi-criteria comparison requiring verified CAPEX quotes and OPEX/tonne DS.',
    module: 'Technology & Cost Analysis',
    dataRequired: 'Supplier quotations, energy/chemical/labour/maintenance/disposal costs, dry solids throughput.',
    expectedResult: 'Prevents ranking when essential financial or trial data are missing.',
  },
];

export function ReferencesPage() {
  const { activePlantId } = usePlant();
  const [attachments, setAttachments] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [file, setFile] = useState<File | null>(null);
  const [entityType, setEntityType] = useState('reference_document');
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'critical'; msg: string } | null>(null);

  const loadAttachments = async () => {
    setLoading(true);
    try {
      const res = await apiFetch(`/attachments?plantId=${activePlantId}`);
      setAttachments(res.attachments || []);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAttachments();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePlantId]);

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) return;
    setFeedback(null);
    try {
      await uploadAttachment({
        file,
        plantId: activePlantId,
        entityType,
        uploadedBy: 'ETP Engineer',
      });
      setFile(null);
      await loadAttachments();
      setFeedback({ tone: 'success', msg: 'Reference document uploaded safely to local storage.' });
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    }
  };

  if (loading && attachments.length === 0) return <LoadingBlock label="Loading reference documents..." />;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Reference Documents, Traceability Matrix & Data Policy"
        subtitle="Manage plant source documents, review problem-to-solution engineering traceability, and inspect pending demonstration-plant verifications and dataset policy."
      />

      {feedback && (
        <AlertBanner
          tone={feedback.tone === 'success' ? 'success' : 'critical'}
          title={feedback.tone === 'success' ? 'Document Uploaded' : 'Upload Failed'}
          message={feedback.msg}
        />
      )}

      {/* Pending Demonstration-Plant Documents & Verifications */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
        <h2 className="text-base font-semibold text-slate-900">Provit Foods Demonstration Plant — Pending Verifications &amp; Source Status</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-sm">
          <div className="border border-slate-200 rounded p-3">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-900">Supplied Civil Tank-Capacity Schedule</span>
              <StatusLabel status="confirmed" text="Retained" />
            </div>
            <p className="text-slate-600 mt-1">Confirms Collection (407 m³), Anoxic (81.4 m³), Aeration 1 (273.8 m³), Aeration 2 (155.4 m³), MBR (59.94 m³), Sludge Holding (77.7 m³), Intermediate (124.8 m³), Treated Water (277.5 m³).</p>
          </div>
          <div className="border border-slate-200 rounded p-3">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-900">Unscheduled Units (EQ Tank, DAF, MBR Pit)</span>
              <StatusLabel status="pending" text="Pending verification" />
            </div>
            <p className="text-slate-600 mt-1">Mentioned in 7-8 Nov daily expert logs; capacities are NOT invented and MBR pit is NOT assumed identical to Sludge Holding Tank.</p>
          </div>
          <div className="border border-slate-200 rounded p-3">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-900">Laboratory Reports (Moisture, TS%, Density, TSS, TCLP)</span>
              <StatusLabel status="unavailable" text="Missing" />
            </div>
            <p className="text-slate-600 mt-1">No confirmed sludge density, moisture/TS%, or influent/effluent TSS supplied for Provit Foods yet. Dry-solids intensity remains marked unavailable.</p>
          </div>
          <div className="border border-slate-200 rounded p-3">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-900">Signed KSPCB Consent Order (CTE/CTO/CCA)</span>
              <StatusLabel status="pending" text="Missing upload" />
            </div>
            <p className="text-slate-600 mt-1">Upload the current signed KSPCB Consent Order below or in Compliance Management to extract binding plant-specific conditions.</p>
          </div>
        </div>
      </div>

      {/* Upload & Stored Attachments */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <form onSubmit={handleUpload} className="bg-white border border-slate-200 rounded-lg p-5 space-y-3 text-sm">
          <h2 className="text-base font-semibold text-slate-900">Upload Source / Reference File</h2>
          <p className="text-slate-500">Allowed: PDF, PNG, JPG, CSV, XLSX, TXT, MD (max 10 MB). Stored safely with sanitised filenames.</p>
          <select aria-label="Document category" value={entityType} onChange={(e) => setEntityType(e.target.value)} className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white">
            <option value="reference_document">Civil Schedule / Engineering Doc</option>
            <option value="daily_log">Daily Operating Log</option>
            <option value="lab_report">Laboratory Report</option>
            <option value="consent_document">KSPCB Consent / Authorisation</option>
            <option value="disposal_certificate">Disposal / Manifest Evidence</option>
          </select>
          <input type="file" required accept=".pdf,.png,.jpg,.jpeg,.csv,.xlsx,.txt,.md" onChange={(e) => setFile(e.target.files?.[0] || null)} className="w-full text-sm text-slate-600" />
          <button type="submit" className="w-full px-4 py-2 font-medium text-white bg-teal-700 hover:bg-teal-800 rounded">
            Upload Attachment
          </button>
        </form>

        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-lg p-5">
          <h2 className="text-base font-semibold text-slate-900 mb-3">Uploaded Plant Attachments</h2>
          {attachments.length === 0 ? (
            <p className="text-sm text-slate-500 py-4">No files uploaded yet. Upload laboratory reports, civil drawings, or KSPCB consent orders.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-slate-50 text-slate-500 border-b border-slate-200">
                    <th className="text-left p-2">Filename</th>
                    <th className="text-left p-2">Category</th>
                    <th className="text-right p-2">Size</th>
                    <th className="text-left p-2">Uploaded</th>
                    <th className="text-right p-2">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {attachments.map((a) => (
                    <tr key={a.id} className="border-b border-slate-100">
                      <td className="p-2 font-medium text-slate-900">{a.original_filename}</td>
                      <td className="p-2 text-slate-600">{a.entity_type}</td>
                      <td className="p-2 text-right font-mono-tabular">{(a.size_bytes / 1024).toFixed(1)} KB</td>
                      <td className="p-2 font-mono-tabular text-slate-500">{a.uploaded_at.slice(0, 10)}</td>
                      <td className="p-2 text-right">
                        <a
                          href={`/api/v1/attachments/${a.id}/download`}
                          className="text-teal-700 hover:underline font-medium"
                        >
                          Download
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Problem-to-Solution Engineering Mapping */}
      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <h2 className="text-base font-semibold text-slate-900 mb-3">Original Problem → Engineering Solution → Software Module Mapping</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <th className="text-left p-2">Original Problem</th>
                <th className="text-left p-2">Engineering Solution</th>
                <th className="text-left p-2">Software Module</th>
                <th className="text-left p-2">Required Data</th>
                <th className="text-left p-2">Expected Behaviour</th>
              </tr>
            </thead>
            <tbody>
              {PROBLEM_SOLUTION_MAP.map((row, idx) => (
                <tr key={idx} className="border-b border-slate-100 align-top">
                  <td className="p-2 font-medium text-slate-900">{row.problem}</td>
                  <td className="p-2 text-slate-700">{row.engineeringSolution}</td>
                  <td className="p-2 font-medium text-teal-800">{row.module}</td>
                  <td className="p-2 text-slate-600">{row.dataRequired}</td>
                  <td className="p-2 text-slate-600">{row.expectedResult}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* External Datasets & ML Policy */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-2 text-sm">
        <h2 className="text-base font-semibold text-slate-900">Real Data &amp; Machine Learning Policy</h2>
        <p className="text-slate-700">
          Consistent with Part K (§14), no unvalidated external machine-learning model is deployed on Provit Foods food-processing ETP data because only two operating days (7–8 Nov 2026) without moisture, TS%, or TSS series are currently confirmed. All operational guidance uses deterministic engineering formulas and transparent rule-based checks. See <span className="font-mono-tabular">docs/17_External_Datasets_and_Model_Assessment.md</span> for external dataset evaluation criteria.
        </p>
      </div>
    </div>
  );
}
