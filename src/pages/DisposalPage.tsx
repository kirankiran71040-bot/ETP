import React, { useEffect, useState } from 'react';
import { apiFetch } from '../api/client';
import { usePlant } from '../context/PlantContext';
import { AutomationSubmitResult, useAutomationFormBridge } from '../context/AutomationContext';
import { AlertBanner, LoadingBlock, PageHeader, StatusLabel } from '../components/ui';

export function DisposalPage() {
  const { activePlantId } = usePlant();
  const [loading, setLoading] = useState(true);
  const [transporters, setTransporters] = useState<any[]>([]);
  const [destinations, setDestinations] = useState<any[]>([]);
  const [classifications, setClassifications] = useState<any[]>([]);
  const [dispatches, setDispatches] = useState<any[]>([]);
  const [evidence, setEvidence] = useState<any[]>([]);
  const [statusHistory, setStatusHistory] = useState<any[]>([]);
  const [evidenceRequirements, setEvidenceRequirements] = useState<any[]>([]);
  const [resolvingDispatchId, setResolvingDispatchId] = useState<number | null>(null);
  const [resolutionReason, setResolutionReason] = useState('');
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'critical'; msg: string } | null>(null);

  const [trForm, setTrForm] = useState({
    transporterName: '',
    registrationNo: '',
    authorisationStatus: 'verified',
    issueDate: '',
    expiryDate: '',
  });
  const [dstForm, setDstForm] = useState({
    destinationName: '',
    facilityType: 'TSDF',
    authorisationNo: '',
    authorisationStatus: 'verified',
    issueDate: '',
    expiryDate: '',
  });
  const [dspForm, setDspForm] = useState({
    dispatchDate: '2026-11-10',
    quantityDispatched: '',
    unit: 'kg',
    wasteClassificationId: '',
    transporterId: '',
    vehicleNumber: '',
    transportDocRef: '',
    destinationId: '',
  });
  const [rcvForm, setRcvForm] = useState({ dispatchId: '', receivingDate: '2026-11-11', quantityReceived: '' });
  const [evForm, setEvForm] = useState({
    dispatchId: '',
    evidenceType: 'disposal_certificate',
    certificateNo: '',
    documentRef: '',
    issueDate: '2026-11-12',
    verifiedBy: 'ETP Dispatch Officer',
  });

  const loadData = async () => {
    setLoading(true);
    try {
      const [tr, dst, dsp, taskRes] = await Promise.all([
        apiFetch(`/transporters?plantId=${activePlantId}`),
        apiFetch(`/destinations?plantId=${activePlantId}`),
        apiFetch(`/dispatches?plantId=${activePlantId}`),
        apiFetch(`/compliance/tasks?plantId=${activePlantId}`),
      ]);
      setTransporters(tr.transporters || []);
      setDestinations(dst.destinations || []);
      setDispatches(dsp.dispatches || []);
      setEvidence(dsp.evidence || []);
      setStatusHistory(dsp.statusHistory || []);
      setEvidenceRequirements(dsp.evidenceRequirements || []);
      setClassifications(taskRes.classifications || []);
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

  const handleAddTransporter = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/transporters', {
        method: 'POST',
        body: JSON.stringify({
          plantId: activePlantId,
          ...trForm,
          issueDate: trForm.issueDate || null,
          expiryDate: trForm.expiryDate || null,
        }),
      });
      setTrForm({ transporterName: '', registrationNo: '', authorisationStatus: 'verified', issueDate: '', expiryDate: '' });
      await loadData();
      setFeedback({ tone: 'success', msg: 'Transporter registered.' });
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    }
  };

  const handleAddDestination = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/destinations', {
        method: 'POST',
        body: JSON.stringify({
          plantId: activePlantId,
          ...dstForm,
          issueDate: dstForm.issueDate || null,
          expiryDate: dstForm.expiryDate || null,
        }),
      });
      setDstForm({ destinationName: '', facilityType: 'TSDF', authorisationNo: '', authorisationStatus: 'verified', issueDate: '', expiryDate: '' });
      await loadData();
      setFeedback({ tone: 'success', msg: 'Authorised disposal destination registered.' });
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    }
  };

  const submitDispatch = async (): Promise<AutomationSubmitResult> => {
    setFeedback(null);
    try {
      await apiFetch('/dispatches', {
        method: 'POST',
        body: JSON.stringify({
          plantId: activePlantId,
          dispatchDate: dspForm.dispatchDate,
          quantityDispatched: Number(dspForm.quantityDispatched),
          unit: dspForm.unit,
          wasteClassificationId: dspForm.wasteClassificationId ? Number(dspForm.wasteClassificationId) : null,
          transporterId: dspForm.transporterId ? Number(dspForm.transporterId) : null,
          vehicleNumber: dspForm.vehicleNumber,
          transportDocRef: dspForm.transportDocRef,
          destinationId: dspForm.destinationId ? Number(dspForm.destinationId) : null,
        }),
      });
      setDspForm((prev) => ({ ...prev, quantityDispatched: '', vehicleNumber: '', transportDocRef: '' }));
      await loadData();
      const message = 'Dispatch logged (status: in_transit until destination receipt, evidence submission & verification).';
      setFeedback({ tone: 'success', msg: message });
      return { ok: true, message };
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
      return { ok: false, conflict: err.status === 409, message: err.message };
    }
  };

  const handleCreateDispatch = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitDispatch();
  };

  useAutomationFormBridge('disposal_dispatch', {
    setField: (fieldId, val) => {
      const s = String(val);
      setDspForm((prev) => {
        if (fieldId === 'dsp-date') return { ...prev, dispatchDate: s };
        if (fieldId === 'dsp-qty') return { ...prev, quantityDispatched: s };
        if (fieldId === 'dsp-unit') return { ...prev, unit: s };
        if (fieldId === 'dsp-veh') return { ...prev, vehicleNumber: s };
        if (fieldId === 'dsp-ref') return { ...prev, transportDocRef: s };
        return prev;
      });
    },
    submit: submitDispatch,
  });

  const handleReceive = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      const res = await apiFetch<{ dispatch: any }>(`/dispatches/${rcvForm.dispatchId}/receive`, {
        method: 'PUT',
        body: JSON.stringify({
          receivingDate: rcvForm.receivingDate,
          quantityReceived: Number(rcvForm.quantityReceived),
        }),
      });
      await loadData();
      setFeedback({
        tone: 'success',
        msg:
          res.dispatch.closure_status === 'discrepancy_review'
            ? 'Destination receipt logged — discrepancy exceeds tolerance and requires formal resolution before closure.'
            : 'Destination receiving weight reconciled within tolerance (status: received).',
      });
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    }
  };

  const handleResolveDiscrepancy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resolvingDispatchId) return;
    setFeedback(null);
    try {
      await apiFetch(`/dispatches/${resolvingDispatchId}/resolve-discrepancy`, {
        method: 'PUT',
        body: JSON.stringify({
          resolutionReason,
          resolvedBy: 'Environmental Compliance Officer',
        }),
      });
      setResolvingDispatchId(null);
      setResolutionReason('');
      await loadData();
      setFeedback({ tone: 'success', msg: 'Quantity discrepancy formally resolved. Evidence may now be submitted.' });
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    }
  };

  const handleAttachEvidence = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiFetch('/disposal-evidence', {
        method: 'POST',
        body: JSON.stringify({
          dispatchId: Number(evForm.dispatchId),
          evidenceType: evForm.evidenceType,
          certificateNo: evForm.certificateNo,
          documentRef: evForm.documentRef || evForm.certificateNo,
          issueDate: evForm.issueDate,
          verifiedBy: evForm.verifiedBy,
        }),
      });
      setEvForm((prev) => ({ ...prev, certificateNo: '', documentRef: '' }));
      await loadData();
      setFeedback({ tone: 'success', msg: 'Disposal evidence submitted (status: evidence_submitted). Verify all mandatory items to close dispatch.' });
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    }
  };

  const handleVerifyEvidence = async (evidenceId: number) => {
    setFeedback(null);
    try {
      const res = await apiFetch<{ closed: boolean; completeness?: { missingItems: string[] } }>(
        `/disposal-evidence/${evidenceId}/verify`,
        {
          method: 'PUT',
          body: JSON.stringify({
            verifiedBy: 'Environmental Compliance Officer',
            verificationNotes: 'Verified against destination receipt and transporter/facility authorisation.',
          }),
        }
      );
      await loadData();
      setFeedback({
        tone: 'success',
        msg: res.closed
          ? 'All mandatory disposal evidence verified and dispatch closed.'
          : `Evidence verified — dispatch remains OPEN pending: ${(res.completeness?.missingItems || []).join('; ')}`,
      });
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    }
  };

  const handleCloseDispatch = async (dispatchId: number) => {
    setFeedback(null);
    try {
      await apiFetch(`/dispatches/${dispatchId}/close`, {
        method: 'POST',
        body: JSON.stringify({ closedBy: 'Environmental Compliance Officer' }),
      });
      await loadData();
      setFeedback({ tone: 'success', msg: `Dispatch #${dispatchId} closed after full evidence completeness check.` });
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    }
  };

  if (loading && dispatches.length === 0 && transporters.length === 0) {
    return <LoadingBlock label="Loading transport and disposal chain of custody..." />;
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Transportation & Final Disposal Traceability"
        subtitle="Controlled 8-state chain of custody: in_transit → received / discrepancy_review → discrepancy_resolved → evidence_submitted → evidence_verified → closed."
      />

      {feedback && (
        <AlertBanner
          tone={feedback.tone === 'success' ? 'success' : 'critical'}
          title={feedback.tone === 'success' ? 'Chain of Custody Updated' : 'Validation Error'}
          message={feedback.msg}
        />
      )}

      {resolvingDispatchId !== null && (
        <form onSubmit={handleResolveDiscrepancy} className="bg-amber-50 border border-amber-200 rounded-lg p-4 space-y-3 text-sm">
          <div className="font-semibold text-amber-900">Resolve Quantity Discrepancy on Dispatch #{resolvingDispatchId}</div>
          <p className="text-amber-800">Dispatches with weight discrepancies exceeding configured tolerance cannot receive closing evidence until formally resolved.</p>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              required
              minLength={5}
              placeholder="Documented discrepancy resolution reason (e.g. Weighbridge calibration slip verified)"
              value={resolutionReason}
              onChange={(e) => setResolutionReason(e.target.value)}
              className="flex-1 border border-amber-300 bg-white rounded px-2.5 py-1.5"
            />
            <button type="submit" className="px-4 py-1.5 bg-amber-700 hover:bg-amber-800 text-white rounded font-medium">
              Resolve Discrepancy
            </button>
            <button type="button" onClick={() => setResolvingDispatchId(null)} className="px-3 py-1.5 bg-white border border-slate-300 rounded">
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* Transporter & Destination Registries */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form onSubmit={handleAddTransporter} className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <h2 className="text-base font-semibold text-slate-900">Register Waste Transporter</h2>
          <div className="grid grid-cols-3 gap-2 text-sm">
            <input required placeholder="Transporter Name" value={trForm.transporterName} onChange={(e) => setTrForm({ ...trForm, transporterName: e.target.value })} className="border border-slate-300 rounded px-2.5 py-1.5" />
            <input placeholder="KSPCB / Reg No." value={trForm.registrationNo} onChange={(e) => setTrForm({ ...trForm, registrationNo: e.target.value })} className="border border-slate-300 rounded px-2.5 py-1.5" />
            <select aria-label="Transporter authorisation status" value={trForm.authorisationStatus} onChange={(e) => setTrForm({ ...trForm, authorisationStatus: e.target.value })} className="border border-slate-300 rounded px-2 py-1.5 bg-white">
              <option value="verified">Verified</option>
              <option value="pending_verification">Pending</option>
              <option value="expired">Expired</option>
              <option value="suspended">Suspended</option>
              <option value="invalid">Invalid</option>
            </select>
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs text-slate-600">
            <label className="block">
              Authorisation Issue Date
              <input type="date" value={trForm.issueDate} onChange={(e) => setTrForm({ ...trForm, issueDate: e.target.value })} className="mt-1 w-full border border-slate-300 rounded px-2.5 py-1 text-sm text-slate-900" />
            </label>
            <label className="block">
              Authorisation Expiry Date
              <input type="date" value={trForm.expiryDate} onChange={(e) => setTrForm({ ...trForm, expiryDate: e.target.value })} className="mt-1 w-full border border-slate-300 rounded px-2.5 py-1 text-sm text-slate-900" />
            </label>
          </div>
          <button type="submit" className="px-4 py-1.5 text-sm font-medium text-white bg-slate-800 hover:bg-slate-900 rounded">
            Add Transporter
          </button>
        </form>

        <form onSubmit={handleAddDestination} className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <h2 className="text-base font-semibold text-slate-900">Register Disposal / Utilisation Destination</h2>
          <div className="grid grid-cols-4 gap-2 text-sm">
            <input required placeholder="Facility Name" value={dstForm.destinationName} onChange={(e) => setDstForm({ ...dstForm, destinationName: e.target.value })} className="border border-slate-300 rounded px-2.5 py-1.5" />
            <select aria-label="Facility type" value={dstForm.facilityType} onChange={(e) => setDstForm({ ...dstForm, facilityType: e.target.value })} className="border border-slate-300 rounded px-2.5 py-1.5 bg-white">
              <option value="TSDF">Authorised TSDF</option>
              <option value="Co-processing">Cement Co-processing</option>
              <option value="Composting">Approved Composting</option>
              <option value="Authorised_Recycler">Authorised Recycler</option>
            </select>
            <input placeholder="Authorisation No." value={dstForm.authorisationNo} onChange={(e) => setDstForm({ ...dstForm, authorisationNo: e.target.value })} className="border border-slate-300 rounded px-2.5 py-1.5" />
            <select aria-label="Destination authorisation status" value={dstForm.authorisationStatus} onChange={(e) => setDstForm({ ...dstForm, authorisationStatus: e.target.value })} className="border border-slate-300 rounded px-2 py-1.5 bg-white">
              <option value="verified">Verified</option>
              <option value="pending_verification">Pending</option>
              <option value="expired">Expired</option>
              <option value="suspended">Suspended</option>
              <option value="invalid">Invalid</option>
            </select>
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs text-slate-600">
            <label className="block">
              Authorisation Issue Date
              <input type="date" value={dstForm.issueDate} onChange={(e) => setDstForm({ ...dstForm, issueDate: e.target.value })} className="mt-1 w-full border border-slate-300 rounded px-2.5 py-1 text-sm text-slate-900" />
            </label>
            <label className="block">
              Authorisation Expiry Date
              <input type="date" value={dstForm.expiryDate} onChange={(e) => setDstForm({ ...dstForm, expiryDate: e.target.value })} className="mt-1 w-full border border-slate-300 rounded px-2.5 py-1 text-sm text-slate-900" />
            </label>
          </div>
          <button type="submit" className="px-4 py-1.5 text-sm font-medium text-white bg-slate-800 hover:bg-slate-900 rounded">
            Add Destination
          </button>
        </form>
      </div>

      {/* Dispatch, Receive, and Closure Evidence */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <form onSubmit={handleCreateDispatch} className="bg-white border border-slate-200 rounded-lg p-5 space-y-2.5 text-sm">
          <h2 className="text-base font-semibold text-slate-900">1. Create Waste Dispatch</h2>
          <input id="dsp-date" type="date" required value={dspForm.dispatchDate} onChange={(e) => setDspForm({ ...dspForm, dispatchDate: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
          <div className="flex gap-2">
            <input id="dsp-qty" type="number" step="0.1" required placeholder="Quantity Dispatched" value={dspForm.quantityDispatched} onChange={(e) => setDspForm({ ...dspForm, quantityDispatched: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
            <select id="dsp-unit" aria-label="Dispatch unit" value={dspForm.unit} onChange={(e) => setDspForm({ ...dspForm, unit: e.target.value })} className="border border-slate-300 rounded px-2 py-1.5 bg-white">
              <option value="kg">kg</option>
              <option value="tonnes">tonnes</option>
              <option value="m3">m³</option>
            </select>
          </div>
          <select aria-label="Waste classification" value={dspForm.wasteClassificationId} onChange={(e) => setDspForm({ ...dspForm, wasteClassificationId: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white">
            <option value="">Select waste classification (optional)...</option>
            {classifications.map((c) => <option key={c.id} value={c.id}>{c.stream_name || c.industrial_process} ({c.classification_status})</option>)}
          </select>
          <select aria-label="Select transporter" value={dspForm.transporterId} onChange={(e) => setDspForm({ ...dspForm, transporterId: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white">
            <option value="">Select transporter...</option>
            {transporters.map((t) => (
              <option key={t.id} value={t.id}>
                {t.transporter_name} ({t.authorisation_status}
                {t.expiry_date || t.validity_date ? ` · exp ${t.expiry_date || t.validity_date}` : ''})
              </option>
            ))}
          </select>
          <select aria-label="Select destination" value={dspForm.destinationId} onChange={(e) => setDspForm({ ...dspForm, destinationId: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white">
            <option value="">Select destination...</option>
            {destinations.map((d) => (
              <option key={d.id} value={d.id}>
                {d.destination_name} ({d.authorisation_status}
                {d.expiry_date || d.validity_date ? ` · exp ${d.expiry_date || d.validity_date}` : ''})
              </option>
            ))}
          </select>
          <input id="dsp-veh" required placeholder="Vehicle Number (e.g. KA-19-XX-0001)" value={dspForm.vehicleNumber} onChange={(e) => setDspForm({ ...dspForm, vehicleNumber: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
          <input id="dsp-ref" required placeholder="Manifest / Form 10 / Waybill Ref" value={dspForm.transportDocRef} onChange={(e) => setDspForm({ ...dspForm, transportDocRef: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
          <button id="dsp-submit-btn" type="submit" className="w-full px-4 py-2 font-medium text-white bg-teal-700 hover:bg-teal-800 rounded">
            Dispatch Sludge
          </button>
        </form>

        <form onSubmit={handleReceive} className="bg-white border border-slate-200 rounded-lg p-5 space-y-2.5 text-sm">
          <h2 className="text-base font-semibold text-slate-900">2. Reconcile Destination Receipt</h2>
          <select required aria-label="Select dispatch to receive" value={rcvForm.dispatchId} onChange={(e) => setRcvForm({ ...rcvForm, dispatchId: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white">
            <option value="">Select dispatch...</option>
            {dispatches.map((d) => <option key={d.id} value={d.id}>{d.dispatch_code} ({d.quantity_dispatched} {d.unit})</option>)}
          </select>
          <input type="date" required value={rcvForm.receivingDate} onChange={(e) => setRcvForm({ ...rcvForm, receivingDate: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
          <input type="number" step="0.1" required placeholder="Quantity Received at Destination" value={rcvForm.quantityReceived} onChange={(e) => setRcvForm({ ...rcvForm, quantityReceived: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
          <button type="submit" className="w-full px-4 py-2 font-medium text-white bg-slate-800 hover:bg-slate-900 rounded">
            Record Receipt Weight
          </button>
        </form>

        <form onSubmit={handleAttachEvidence} className="bg-white border border-slate-200 rounded-lg p-5 space-y-2.5 text-sm">
          <h2 className="text-base font-semibold text-slate-900">3. Submit Disposal / Utilisation Evidence</h2>
          <select required aria-label="Select dispatch for evidence" value={evForm.dispatchId} onChange={(e) => setEvForm({ ...evForm, dispatchId: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white">
            <option value="">Select received dispatch...</option>
            {dispatches.map((d) => <option key={d.id} value={d.id}>{d.dispatch_code} · {d.closure_status}</option>)}
          </select>
          <select aria-label="Evidence type" value={evForm.evidenceType} onChange={(e) => setEvForm({ ...evForm, evidenceType: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white">
            <option value="disposal_certificate">Final Disposal Certificate</option>
            <option value="utilisation_certificate">Utilisation / Co-processing Certificate</option>
            <option value="form_10_manifest">Signed Form 10 Manifest</option>
            <option value="receipt_weighment">Destination Weighbridge Slip</option>
          </select>
          <input required placeholder="Certificate / Manifest No." value={evForm.certificateNo} onChange={(e) => setEvForm({ ...evForm, certificateNo: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
          <input placeholder="Attachment / Document Reference URL or File ID" value={evForm.documentRef} onChange={(e) => setEvForm({ ...evForm, documentRef: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
          <input type="date" required value={evForm.issueDate} onChange={(e) => setEvForm({ ...evForm, issueDate: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
          <button type="submit" className="w-full px-4 py-2 font-medium text-white bg-teal-700 hover:bg-teal-800 rounded">
            Submit Disposal Evidence
          </button>
        </form>
      </div>

      {/* Dispatches Table */}
      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <h2 className="text-base font-semibold text-slate-900 mb-3">Dispatch &amp; Disposal Closure Register</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <th className="text-left p-2">Code</th>
                <th className="text-left p-2">Date</th>
                <th className="text-left p-2">Transporter / Vehicle</th>
                <th className="text-left p-2">Destination</th>
                <th className="text-right p-2">Sent</th>
                <th className="text-right p-2">Received</th>
                <th className="text-right p-2">Diff</th>
                <th className="text-left p-2">Closure Status</th>
                <th className="text-right p-2">Action</th>
              </tr>
            </thead>
            <tbody>
              {dispatches.length === 0 ? (
                <tr><td colSpan={9} className="p-4 text-center text-slate-500">No sludge dispatches recorded yet.</td></tr>
              ) : (
                dispatches.map((d) => (
                  <tr key={d.id} className="border-b border-slate-100">
                    <td className="p-2 font-mono-tabular font-medium">{d.dispatch_code}</td>
                    <td className="p-2 font-mono-tabular">{d.dispatch_date}</td>
                    <td className="p-2">{d.transporter_name || 'Unverified'} · {d.vehicle_number}</td>
                    <td className="p-2">{d.destination_name || 'Unverified'}</td>
                    <td className="p-2 text-right font-mono-tabular">{d.quantity_dispatched} {d.unit}</td>
                    <td className="p-2 text-right font-mono-tabular">{d.quantity_received ?? 'Pending'}</td>
                    <td className="p-2 text-right font-mono-tabular">{d.quantity_difference ?? '—'}</td>
                    <td className="p-2">
                      <StatusLabel
                        status={d.closure_status === 'closed' ? 'confirmed' : d.closure_status === 'discrepancy_review' ? 'critical' : 'pending'}
                        text={d.closure_status.replace(/_/g, ' ')}
                      />
                      {d.evidenceCompleteness && (
                        <div className="text-[11px] text-slate-600 mt-1 space-y-0.5">
                          <div>
                            Required: {(d.evidenceCompleteness.requiredEvidenceTypes || []).join(', ')}
                          </div>
                          {d.evidenceCompleteness.missingItems?.length > 0 && d.closure_status !== 'closed' && (
                            <div className="text-amber-700">
                              Open gaps: {d.evidenceCompleteness.missingItems.join(' ; ')}
                            </div>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="p-2 text-right space-x-2">
                      {d.closure_status === 'discrepancy_review' && (
                        <button
                          type="button"
                          onClick={() => {
                            setResolvingDispatchId(d.id);
                            setResolutionReason('');
                          }}
                          className="text-amber-700 hover:underline font-medium"
                        >
                          Resolve Discrepancy
                        </button>
                      )}
                      {d.closure_status !== 'closed' && d.evidenceCompleteness?.readyToClose && (
                        <button
                          type="button"
                          onClick={() => handleCloseDispatch(d.id)}
                          className="text-teal-700 hover:underline font-medium"
                        >
                          Close Dispatch
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Configurable Evidence Rules */}
      {evidenceRequirements.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <h2 className="text-base font-semibold text-slate-900 mb-2">Configured Route &amp; Classification Evidence Requirements</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <th className="text-left p-2">Classification</th>
                  <th className="text-left p-2">Route</th>
                  <th className="text-left p-2">Mandatory Documents</th>
                  <th className="text-left p-2">Auth Checks</th>
                  <th className="text-left p-2">Legal Basis</th>
                </tr>
              </thead>
              <tbody>
                {evidenceRequirements.map((reqRow: any) => (
                  <tr key={reqRow.id} className="border-b border-slate-100">
                    <td className="p-2 font-mono-tabular">{reqRow.waste_classification_status}</td>
                    <td className="p-2 font-medium">{reqRow.disposal_route}</td>
                    <td className="p-2 font-mono-tabular">{JSON.parse(reqRow.required_evidence_types_json || '[]').join(', ')}</td>
                    <td className="p-2">
                      {reqRow.require_verified_transporter ? 'Transporter Auth ' : ''}
                      {reqRow.require_verified_destination ? '· Destination Auth' : ''}
                    </td>
                    <td className="p-2 text-slate-600">{reqRow.legal_requirement_ref}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Evidence Verification & Status History */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <h2 className="text-base font-semibold text-slate-900 mb-3">Submitted Evidence &amp; Compliance Verification ({evidence.length})</h2>
          {evidence.length === 0 ? (
            <p className="text-sm text-slate-500">No disposal evidence certificates submitted yet.</p>
          ) : (
            <div className="space-y-2 text-sm">
              {evidence.map((ev) => (
                <div key={ev.id} className="border border-slate-200 rounded p-3 flex items-center justify-between gap-3">
                  <div>
                    <div className="font-semibold text-slate-900">
                      {ev.evidence_type.replace(/_/g, ' ')} · {ev.certificate_no}
                    </div>
                    <div className="text-slate-600 text-xs mt-0.5">
                      Issued {ev.issue_date} · Doc Ref: {ev.document_ref || ev.original_filename || ev.certificate_no} · Status: {ev.verification_status}
                      {ev.verified_at ? ` · Verified by ${ev.verified_by} on ${ev.verified_at.slice(0, 10)}` : ''}
                    </div>
                  </div>
                  {ev.verification_status !== 'verified' ? (
                    <button
                      type="button"
                      onClick={() => handleVerifyEvidence(ev.id)}
                      className="px-3 py-1 bg-teal-700 hover:bg-teal-800 text-white rounded font-medium shrink-0"
                    >
                      Verify Evidence
                    </button>
                  ) : (
                    <StatusLabel status="confirmed" text="Verified" />
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <h2 className="text-base font-semibold text-slate-900 mb-3">Chain-of-Custody Status Timeline</h2>
          {statusHistory.length === 0 ? (
            <p className="text-sm text-slate-500">No dispatch status transitions recorded yet.</p>
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto text-xs">
              {statusHistory.map((h) => (
                <div key={h.id} className="border border-slate-200 rounded p-2.5 flex items-start justify-between gap-2">
                  <div>
                    <div className="font-semibold text-slate-900">
                      {h.dispatch_code}: {h.from_status ? `${h.from_status} → ` : ''}{h.to_status}
                    </div>
                    <div className="text-slate-600 mt-0.5">{h.reason}</div>
                  </div>
                  <span className="font-mono-tabular text-slate-500 shrink-0">{h.created_at.slice(0, 10)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
