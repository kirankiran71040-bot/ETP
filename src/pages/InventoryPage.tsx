import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiFetch } from '../api/client';
import { usePlant } from '../context/PlantContext';
import { AutomationSubmitResult, useAutomationFormBridge } from '../context/AutomationContext';
import { AlertBanner, LoadingBlock, PageHeader, StatusLabel, UnitText } from '../components/ui';

export function InventoryPage() {
  const { activePlantId } = usePlant();
  const [loading, setLoading] = useState(true);
  const [storages, setStorages] = useState<any[]>([]);
  const [movements, setMovements] = useState<any[]>([]);
  const [inspections, setInspections] = useState<any[]>([]);
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'critical'; msg: string } | null>(null);

  const [movForm, setMovForm] = useState({
    storageId: '',
    relatedStorageId: '',
    movementDate: '2026-11-10',
    movementType: 'addition',
    quantity: '',
    unit: 'm3',
    operatorName: 'ETP Shift Engineer',
    reason: '',
  });

  const [inspForm, setInspForm] = useState({
    storageId: '',
    inspectionDate: '2026-11-10',
    nextDueDate: '2026-11-17',
    leakageObserved: false,
    leachateObserved: false,
    odourIssue: false,
    overflowRisk: false,
    containerDamage: false,
    coverCondition: 'Intact covered roof',
    containmentCondition: 'Impermeable floor intact',
    correctiveAction: '',
    resolutionStatus: 'resolved',
    inspectorName: 'EHS Inspector',
  });

  const loadData = async () => {
    setLoading(true);
    try {
      const [sRes, mRes, iRes] = await Promise.all([
        apiFetch(`/storage?plantId=${activePlantId}`),
        apiFetch(`/inventory?plantId=${activePlantId}`),
        apiFetch(`/inspections?plantId=${activePlantId}`),
      ]);
      setStorages(sRes.storageLocations || []);
      setMovements(mRes.movements || []);
      setInspections(iRes.inspections || []);
      if (sRes.storageLocations?.length > 0 && !movForm.storageId) {
        setMovForm((f) => ({ ...f, storageId: String(sRes.storageLocations[0].id) }));
        setInspForm((f) => ({ ...f, storageId: String(sRes.storageLocations[0].id) }));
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

  const submitMovement = async (): Promise<AutomationSubmitResult> => {
    setFeedback(null);
    try {
      await apiFetch('/inventory', {
        method: 'POST',
        body: JSON.stringify({
          plantId: activePlantId,
          storageId: Number(movForm.storageId),
          relatedStorageId: movForm.movementType === 'transfer' && movForm.relatedStorageId ? Number(movForm.relatedStorageId) : null,
          movementDate: movForm.movementDate,
          movementType: movForm.movementType,
          quantity: Number(movForm.quantity),
          unit: movForm.unit,
          operatorName: movForm.operatorName,
          reason: movForm.reason,
        }),
      });
      setMovForm((prev) => ({ ...prev, quantity: '', reason: '' }));
      await loadData();
      const message = 'Inventory movement recorded in traceable ledger.';
      setFeedback({ tone: 'success', msg: message });
      return { ok: true, message };
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
      return { ok: false, conflict: err.status === 409, message: err.message };
    }
  };

  const handleMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitMovement();
  };

  useAutomationFormBridge('inventory_movement', {
    setField: (fieldId, val) => {
      const s = String(val);
      setMovForm((prev) => {
        if (fieldId === 'mov-stor') return { ...prev, storageId: s };
        if (fieldId === 'mov-type') return { ...prev, movementType: s };
        if (fieldId === 'mov-qty') return { ...prev, quantity: s };
        if (fieldId === 'mov-date') return { ...prev, movementDate: s };
        if (fieldId === 'mov-reason') return { ...prev, reason: s };
        return prev;
      });
    },
    submit: submitMovement,
  });

  const handleInspection = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiFetch('/inspections', {
        method: 'POST',
        body: JSON.stringify({
          plantId: activePlantId,
          storageId: Number(inspForm.storageId),
          inspectionDate: inspForm.inspectionDate,
          nextDueDate: inspForm.nextDueDate || null,
          leakageObserved: inspForm.leakageObserved,
          leachateObserved: inspForm.leachateObserved,
          odourIssue: inspForm.odourIssue,
          overflowRisk: inspForm.overflowRisk,
          containerDamage: inspForm.containerDamage,
          coverCondition: inspForm.coverCondition,
          containmentCondition: inspForm.containmentCondition,
          correctiveAction: inspForm.correctiveAction || null,
          resolutionStatus: inspForm.resolutionStatus,
          inspectorName: inspForm.inspectorName,
        }),
      });
      await loadData();
      setFeedback({ tone: 'success', msg: 'Storage inspection logged.' });
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    }
  };

  if (loading && storages.length === 0) return <LoadingBlock label="Loading storage units and inventory ledger..." />;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Sludge Storage, Inventory Ledger & Inspections"
        subtitle="Maintain opening + additions - removals ± audited adjustments, prevent double-counting transfers, and track containment & leachate inspections."
        action={
          <Link
            to="/storage-forecast"
            className="px-3.5 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded whitespace-nowrap"
          >
            Storage Forecasting &amp; Alerts
          </Link>
        }
      />

      {feedback && (
        <AlertBanner
          tone={feedback.tone === 'success' ? 'success' : 'critical'}
          title={feedback.tone === 'success' ? 'Ledger Updated' : 'Ledger Validation Error'}
          message={feedback.msg}
        />
      )}

      {/* Storage Location Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {storages.map((st) => (
          <div key={st.id} className="bg-white border border-slate-200 rounded-lg p-4 space-y-2 text-sm">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="font-semibold text-base text-slate-900">{st.storage_name}</div>
                <div className="text-slate-500">{st.storage_code} · {st.storage_type.replace('_', ' ')} · {st.location}</div>
              </div>
              <StatusLabel
                status={
                  st.utilisationStatus === 'critical'
                    ? 'critical'
                    : st.utilisationStatus === 'warning'
                    ? 'warning'
                    : st.utilisationStatus === 'capacity_unconfirmed'
                    ? 'pending'
                    : 'confirmed'
                }
                text={st.utilisationPercent != null ? `${st.utilisationPercent}% full` : 'Capacity unconfirmed'}
              />
            </div>
            <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-100">
              <div>
                <div className="text-slate-500">Current Inventory</div>
                <div className="text-base font-semibold font-mono-tabular text-slate-900">
                  {st.current_inventory} <UnitText text={st.inventory_unit} />
                </div>
              </div>
              <div>
                <div className="text-slate-500">Usable / Physical Cap.</div>
                <div className="text-base font-semibold font-mono-tabular text-slate-700">
                  {st.effectiveUsableCapacity != null ? (
                    <>
                      {st.effectiveUsableCapacity} <UnitText text={st.capacity_unit} />
                      {st.usable_capacity_value != null && st.capacity_value != null && st.usable_capacity_value !== st.capacity_value && (
                        <span className="text-xs font-normal text-slate-500"> (Phys {st.capacity_value})</span>
                      )}
                    </>
                  ) : (
                    'Unconfirmed'
                  )}
                </div>
              </div>
            </div>
            {(st.last_measurement_date || st.inventory_measurement_source) && (
              <div className="text-xs text-slate-500">
                Verified: {st.last_measurement_date || '—'} · Source: {st.inventory_measurement_source || 'Ledger'}
              </div>
            )}
            {st.notes && <p className="text-slate-500 pt-1">{st.notes}</p>}
          </div>
        ))}
      </div>

      {/* Movement & Inspection Forms */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form onSubmit={handleMovement} className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <h2 className="text-base font-semibold text-slate-900">Record Inventory Movement (Audited Ledger)</h2>
          <div className="grid grid-cols-2 gap-3 text-sm">
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="mov-stor">Storage Unit</label>
              <select id="mov-stor" required value={movForm.storageId} onChange={(e) => setMovForm({ ...movForm, storageId: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white">
                {storages.map((s) => (
                  <option key={s.id} value={s.id}>{s.storage_name} ({s.inventory_unit})</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="mov-type">Movement Type</label>
              <select id="mov-type" value={movForm.movementType} onChange={(e) => setMovForm({ ...movForm, movementType: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white">
                <option value="addition">Addition (+)</option>
                <option value="removal">Removal (-)</option>
                <option value="transfer">Transfer to Another Unit</option>
                <option value="adjustment">Manual Adjustment (+/- audited)</option>
              </select>
            </div>
            {movForm.movementType === 'transfer' && (
              <div className="col-span-2">
                <label className="block text-slate-600 mb-1" htmlFor="mov-dst">Destination Storage Unit</label>
                <select id="mov-dst" required value={movForm.relatedStorageId} onChange={(e) => setMovForm({ ...movForm, relatedStorageId: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white">
                  <option value="">Select destination...</option>
                  {storages.filter((s) => String(s.id) !== movForm.storageId).map((s) => (
                    <option key={s.id} value={s.id}>{s.storage_name}</option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="mov-qty">Quantity</label>
              <input id="mov-qty" type="number" step="0.01" required value={movForm.quantity} onChange={(e) => setMovForm({ ...movForm, quantity: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
            </div>
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="mov-date">Date</label>
              <input id="mov-date" type="date" required value={movForm.movementDate} onChange={(e) => setMovForm({ ...movForm, movementDate: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
            </div>
            <div className="col-span-2">
              <label className="block text-slate-600 mb-1" htmlFor="mov-reason">Audit Reason (Mandatory)</label>
              <input id="mov-reason" required placeholder="e.g. Dewatered cake added from batch BCH-01 / Dipstick reconciliation" value={movForm.reason} onChange={(e) => setMovForm({ ...movForm, reason: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
            </div>
          </div>
          <button id="mov-submit-btn" type="submit" className="px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded">
            Post Ledger Movement
          </button>
        </form>

        <form onSubmit={handleInspection} className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <h2 className="text-base font-semibold text-slate-900">Log Storage &amp; Containment Inspection</h2>
          <div className="grid grid-cols-2 gap-3 text-sm">
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="insp-stor">Storage Unit</label>
              <select id="insp-stor" required value={inspForm.storageId} onChange={(e) => setInspForm({ ...inspForm, storageId: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white">
                {storages.map((s) => (
                  <option key={s.id} value={s.id}>{s.storage_name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="insp-date">Inspection Date</label>
              <input id="insp-date" type="date" required value={inspForm.inspectionDate} onChange={(e) => setInspForm({ ...inspForm, inspectionDate: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
            </div>
            <div className="col-span-2 flex flex-wrap gap-4 py-1">
              {[
                ['leakageObserved', 'Leakage'],
                ['leachateObserved', 'Leachate'],
                ['odourIssue', 'Odour'],
                ['overflowRisk', 'Overflow risk'],
                ['containerDamage', 'Container damage'],
              ].map(([key, label]) => (
                <label key={key} className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={(inspForm as any)[key]}
                    onChange={(e) => setInspForm({ ...inspForm, [key]: e.target.checked })}
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="insp-cov">Cover Condition</label>
              <input id="insp-cov" required value={inspForm.coverCondition} onChange={(e) => setInspForm({ ...inspForm, coverCondition: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
            </div>
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="insp-res">Resolution Status</label>
              <select id="insp-res" value={inspForm.resolutionStatus} onChange={(e) => setInspForm({ ...inspForm, resolutionStatus: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white">
                <option value="resolved">Resolved / Compliant</option>
                <option value="open">Open Observation</option>
                <option value="overdue">Overdue</option>
              </select>
            </div>
          </div>
          <button type="submit" className="px-4 py-2 text-sm font-medium text-white bg-slate-800 hover:bg-slate-900 rounded">
            Save Inspection Record
          </button>
        </form>
      </div>

      {/* Movement Ledger & Inspection History */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <h2 className="text-base font-semibold text-slate-900 mb-3">Inventory Movement Ledger</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <th className="text-left p-2">Date</th>
                  <th className="text-left p-2">Storage</th>
                  <th className="text-left p-2">Type</th>
                  <th className="text-right p-2">Qty</th>
                  <th className="text-right p-2">Closing</th>
                  <th className="text-left p-2">Reason</th>
                </tr>
              </thead>
              <tbody>
                {movements.length === 0 ? (
                  <tr><td colSpan={6} className="p-4 text-center text-slate-500">No inventory movements posted yet.</td></tr>
                ) : (
                  movements.map((m) => (
                    <tr key={m.id} className="border-b border-slate-100">
                      <td className="p-2 font-mono-tabular">{m.movement_date}</td>
                      <td className="p-2 font-medium">{m.storage_name}</td>
                      <td className="p-2">{m.movement_type.replace('_', ' ')}</td>
                      <td className="p-2 text-right font-mono-tabular">{m.quantity} <UnitText text={m.unit} /></td>
                      <td className="p-2 text-right font-mono-tabular font-semibold">{m.closing_after} <UnitText text={m.unit} /></td>
                      <td className="p-2 text-slate-600">{m.reason}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <h2 className="text-base font-semibold text-slate-900 mb-3">Storage Inspection History</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <th className="text-left p-2">Date</th>
                  <th className="text-left p-2">Storage</th>
                  <th className="text-left p-2">Findings</th>
                  <th className="text-left p-2">Status</th>
                </tr>
              </thead>
              <tbody>
                {inspections.length === 0 ? (
                  <tr><td colSpan={4} className="p-4 text-center text-slate-500">No storage inspections recorded yet.</td></tr>
                ) : (
                  inspections.map((i) => (
                    <tr key={i.id} className="border-b border-slate-100">
                      <td className="p-2 font-mono-tabular">{i.inspection_date}</td>
                      <td className="p-2 font-medium">{i.storage_name}</td>
                      <td className="p-2 text-slate-600">
                        {[
                          i.leakage_observed && 'Leakage',
                          i.leachate_observed && 'Leachate',
                          i.odour_issue && 'Odour',
                          i.overflow_risk && 'Overflow',
                          i.container_damage && 'Damage',
                        ]
                          .filter(Boolean)
                          .join(', ') || 'No defects noted'}
                      </td>
                      <td className="p-2">
                        <StatusLabel
                          status={i.resolution_status === 'resolved' ? 'confirmed' : i.resolution_status === 'overdue' ? 'critical' : 'warning'}
                          text={i.resolution_status}
                        />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
