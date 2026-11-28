import React, { useEffect, useState } from 'react';
import { apiFetch } from '../api/client';
import { usePlant } from '../context/PlantContext';
import { AlertBanner, ConfirmDialog, LoadingBlock, PageHeader, StatusLabel } from '../components/ui';
import { ProcessFlowMap } from '../features/process-flow/ProcessFlowMap';

export function ConfigurationPage() {
  const { activePlantId, activePlant, refreshPlants } = usePlant();
  const [loading, setLoading] = useState(true);
  const [configData, setConfigData] = useState<any>(null);
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'critical'; msg: string } | null>(null);
  const [archiveStageId, setArchiveStageId] = useState<number | null>(null);

  const [newPlant, setNewPlant] = useState({
    plantCode: '',
    industryName: '',
    industryCategory: 'Food & Agro Processing',
    industryType: '',
    address: '',
    location: '',
    designCapacityKld: '100',
  });

  const [newStage, setNewStage] = useState({
    stageCode: '',
    stageName: '',
    stageCategory: 'wastewater',
    unitType: 'civil_tank',
    capacityValue: '',
    capacityUnit: 'm3',
    capacityVerificationStatus: 'pending_verification',
    sequenceOrder: '12',
    notes: '',
  });

  const [newConn, setNewConn] = useState({
    fromStageId: '',
    toStageId: '',
    streamKind: 'effluent',
    label: '',
  });

  const [newStream, setNewStream] = useState({
    streamCode: '',
    streamName: '',
    sourceStageId: '',
    sludgeType: '',
    measurementMethod: '',
    defaultUnit: 'L',
  });

  const loadConfig = async () => {
    setLoading(true);
    try {
      const data = await apiFetch(`/configurations?plantId=${activePlantId}`);
      setConfigData(data);
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadConfig();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePlantId]);

  const handleCreatePlant = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiFetch('/plants', {
        method: 'POST',
        body: JSON.stringify({
          ...newPlant,
          designCapacityKld: Number(newPlant.designCapacityKld),
        }),
      });
      setNewPlant({
        plantCode: '',
        industryName: '',
        industryCategory: 'Food & Agro Processing',
        industryType: '',
        address: '',
        location: '',
        designCapacityKld: '100',
      });
      await refreshPlants();
      setFeedback({ tone: 'success', msg: 'New industrial plant created and ready for ETP stage configuration.' });
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    }
  };

  const handleAddStage = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiFetch('/treatment-stages', {
        method: 'POST',
        body: JSON.stringify({
          plantId: activePlantId,
          stageCode: newStage.stageCode,
          stageName: newStage.stageName,
          stageCategory: newStage.stageCategory,
          unitType: newStage.unitType,
          capacityValue: newStage.capacityValue ? Number(newStage.capacityValue) : null,
          capacityUnit: newStage.capacityUnit,
          capacityVerificationStatus: newStage.capacityVerificationStatus,
          sequenceOrder: Number(newStage.sequenceOrder),
          notes: newStage.notes || null,
        }),
      });
      setNewStage({
        stageCode: '',
        stageName: '',
        stageCategory: 'wastewater',
        unitType: 'civil_tank',
        capacityValue: '',
        capacityUnit: 'm3',
        capacityVerificationStatus: 'pending_verification',
        sequenceOrder: String((configData?.stages?.length || 0) + 2),
        notes: '',
      });
      await loadConfig();
      setFeedback({ tone: 'success', msg: 'Treatment stage added to active ETP configuration.' });
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    }
  };

  const handleAddConnection = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiFetch('/treatment-stages/connections', {
        method: 'POST',
        body: JSON.stringify({
          plantId: activePlantId,
          fromStageId: Number(newConn.fromStageId),
          toStageId: Number(newConn.toStageId),
          streamKind: newConn.streamKind,
          label: newConn.label || null,
        }),
      });
      setNewConn({ fromStageId: '', toStageId: '', streamKind: 'effluent', label: '' });
      await loadConfig();
      setFeedback({ tone: 'success', msg: 'Process flow connection saved.' });
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    }
  };

  const handleAddStream = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiFetch('/sludge-streams', {
        method: 'POST',
        body: JSON.stringify({
          plantId: activePlantId,
          streamCode: newStream.streamCode,
          streamName: newStream.streamName,
          sourceStageId: newStream.sourceStageId ? Number(newStream.sourceStageId) : null,
          sludgeType: newStream.sludgeType,
          measurementMethod: newStream.measurementMethod,
          defaultUnit: newStream.defaultUnit,
        }),
      });
      setNewStream({
        streamCode: '',
        streamName: '',
        sourceStageId: '',
        sludgeType: '',
        measurementMethod: '',
        defaultUnit: 'L',
      });
      await loadConfig();
      setFeedback({ tone: 'success', msg: 'Sludge stream registered.' });
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    }
  };

  const confirmArchiveStage = async () => {
    if (!archiveStageId) return;
    try {
      await apiFetch(`/treatment-stages/${archiveStageId}`, { method: 'DELETE' });
      setArchiveStageId(null);
      await loadConfig();
      setFeedback({ tone: 'success', msg: 'Treatment stage deactivated.' });
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    }
  };

  if (loading && !configData) return <LoadingBlock label="Loading ETP process configuration..." />;

  const stages = configData?.stages || [];
  const activeStages = stages.filter((s: any) => s.is_active === 1);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Industry & ETP Process Configuration"
        subtitle="Configure multiple industrial plants, custom treatment stages, process connections, and sludge streams without hard-coded templates."
      />

      {feedback && (
        <AlertBanner
          tone={feedback.tone === 'success' ? 'success' : 'critical'}
          title={feedback.tone === 'success' ? 'Configuration Saved' : 'Configuration Error'}
          message={feedback.msg}
        />
      )}

      {/* Active Plant Summary */}
      {activePlant && (
        <div className="bg-white border border-slate-200 rounded-lg p-4 grid grid-cols-1 md:grid-cols-4 gap-4 text-sm">
          <div>
            <div className="text-slate-500">Industry &amp; Code</div>
            <div className="font-semibold text-slate-900 mt-0.5">{activePlant.industry_name}</div>
            <div className="font-mono-tabular text-slate-500">{activePlant.plant_code}</div>
          </div>
          <div>
            <div className="text-slate-500">Sector &amp; Process</div>
            <div className="font-medium text-slate-800 mt-0.5">{activePlant.industry_category}</div>
            <div className="text-slate-600">{activePlant.industry_type}</div>
          </div>
          <div>
            <div className="text-slate-500">Design / Expansion Capacity</div>
            <div className="font-mono-tabular font-semibold text-slate-900 mt-0.5">
              {activePlant.design_capacity_kld} KLD
              {activePlant.planned_expansion_kld ? ` (Exp: ${activePlant.planned_expansion_kld} KLD)` : ''}
            </div>
          </div>
          <div>
            <div className="text-slate-500">Location</div>
            <div className="text-slate-800 mt-0.5">{activePlant.location}</div>
            <div className="text-slate-500 truncate">{activePlant.address}</div>
          </div>
        </div>
      )}

      {/* Live Process Flow Preview */}
      <ProcessFlowMap
        stages={stages}
        connections={configData?.connections || []}
        streams={configData?.streams || []}
      />

      {/* Configured Stages Table */}
      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <h2 className="text-base font-semibold text-slate-900 mb-3">Configured Treatment &amp; Handling Stages</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-slate-500 border-b border-slate-200 bg-slate-50">
                <th className="text-left p-2.5">Seq</th>
                <th className="text-left p-2.5">Code</th>
                <th className="text-left p-2.5">Stage Name</th>
                <th className="text-left p-2.5">Category / Type</th>
                <th className="text-right p-2.5">Capacity</th>
                <th className="text-left p-2.5">Verification</th>
                <th className="text-right p-2.5">Actions</th>
              </tr>
            </thead>
            <tbody>
              {stages.map((st: any) => (
                <tr key={st.id} className="border-b border-slate-100">
                  <td className="p-2.5 font-mono-tabular">{st.sequence_order}</td>
                  <td className="p-2.5 font-mono-tabular text-slate-600">{st.stage_code}</td>
                  <td className="p-2.5 font-medium text-slate-900">{st.stage_name}</td>
                  <td className="p-2.5 text-slate-600">
                    {st.stage_category} · {st.unit_type.replace('_', ' ')}
                  </td>
                  <td className="p-2.5 text-right font-mono-tabular">
                    {st.capacity_value != null ? `${st.capacity_value} ${st.capacity_unit}` : 'Unconfirmed'}
                  </td>
                  <td className="p-2.5">
                    <StatusLabel
                      status={st.is_active === 0 ? 'unavailable' : st.capacity_verification_status === 'confirmed' ? 'confirmed' : 'pending'}
                      text={st.is_active === 0 ? 'Inactive' : st.capacity_verification_status}
                    />
                  </td>
                  <td className="p-2.5 text-right">
                    {st.is_active === 1 && (
                      <button
                        type="button"
                        onClick={() => setArchiveStageId(st.id)}
                        className="text-red-700 hover:text-red-900 font-medium"
                      >
                        Deactivate
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Forms Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Add Treatment Stage */}
        <form onSubmit={handleAddStage} className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <h2 className="text-base font-semibold text-slate-900">Add Treatment or Handling Stage</h2>
          <div className="grid grid-cols-2 gap-3 text-sm">
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="stg-code">Stage Code</label>
              <input
                id="stg-code"
                required
                placeholder="e.g. STG-THK"
                value={newStage.stageCode}
                onChange={(e) => setNewStage({ ...newStage, stageCode: e.target.value })}
                className="w-full border border-slate-300 rounded px-2.5 py-1.5"
              />
            </div>
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="stg-name">Stage Name</label>
              <input
                id="stg-name"
                required
                placeholder="e.g. Gravity Thickener"
                value={newStage.stageName}
                onChange={(e) => setNewStage({ ...newStage, stageName: e.target.value })}
                className="w-full border border-slate-300 rounded px-2.5 py-1.5"
              />
            </div>
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="stg-cat">Category</label>
              <select
                id="stg-cat"
                value={newStage.stageCategory}
                onChange={(e) => setNewStage({ ...newStage, stageCategory: e.target.value })}
                className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white"
              >
                <option value="wastewater">Wastewater</option>
                <option value="chemical">Chemical / DAF</option>
                <option value="biological">Biological</option>
                <option value="membrane">Membrane / MBR</option>
                <option value="sludge_handling">Sludge Handling</option>
                <option value="storage">Storage</option>
                <option value="disposal">Disposal</option>
              </select>
            </div>
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="stg-unit">Unit Type</label>
              <select
                id="stg-unit"
                value={newStage.unitType}
                onChange={(e) => setNewStage({ ...newStage, unitType: e.target.value })}
                className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white"
              >
                <option value="civil_tank">Civil Tank</option>
                <option value="process_equipment">Process Equipment</option>
                <option value="pit">Pit</option>
                <option value="bed">Drying Bed</option>
                <option value="vessel">Vessel</option>
              </select>
            </div>
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="stg-cap">Capacity (optional)</label>
              <input
                id="stg-cap"
                type="number"
                step="0.01"
                placeholder="Leave blank if unconfirmed"
                value={newStage.capacityValue}
                onChange={(e) => setNewStage({ ...newStage, capacityValue: e.target.value })}
                className="w-full border border-slate-300 rounded px-2.5 py-1.5"
              />
            </div>
            <div>
              <label className="block text-slate-600 mb-1" htmlFor="stg-seq">Sequence Order</label>
              <input
                id="stg-seq"
                type="number"
                required
                value={newStage.sequenceOrder}
                onChange={(e) => setNewStage({ ...newStage, sequenceOrder: e.target.value })}
                className="w-full border border-slate-300 rounded px-2.5 py-1.5"
              />
            </div>
          </div>
          <button type="submit" className="px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded">
            Add Stage
          </button>
        </form>

        {/* Connect Stages & Add Sludge Stream */}
        <div className="space-y-6">
          <form onSubmit={handleAddConnection} className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
            <h2 className="text-base font-semibold text-slate-900">Connect Process Stages</h2>
            <div className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <label className="block text-slate-600 mb-1" htmlFor="conn-from">From Stage</label>
                <select
                  id="conn-from"
                  required
                  value={newConn.fromStageId}
                  onChange={(e) => setNewConn({ ...newConn, fromStageId: e.target.value })}
                  className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white"
                >
                  <option value="">Select source...</option>
                  {activeStages.map((s: any) => (
                    <option key={s.id} value={s.id}>{s.stage_name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-slate-600 mb-1" htmlFor="conn-to">To Stage</label>
                <select
                  id="conn-to"
                  required
                  value={newConn.toStageId}
                  onChange={(e) => setNewConn({ ...newConn, toStageId: e.target.value })}
                  className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white"
                >
                  <option value="">Select destination...</option>
                  {activeStages.map((s: any) => (
                    <option key={s.id} value={s.id}>{s.stage_name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-slate-600 mb-1" htmlFor="conn-kind">Stream Kind</label>
                <select
                  id="conn-kind"
                  value={newConn.streamKind}
                  onChange={(e) => setNewConn({ ...newConn, streamKind: e.target.value })}
                  className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white"
                >
                  <option value="effluent">Effluent</option>
                  <option value="sludge">Sludge</option>
                  <option value="filtrate">Filtrate</option>
                  <option value="centrate">Centrate</option>
                  <option value="return_sludge">Return Sludge</option>
                </select>
              </div>
              <div>
                <label className="block text-slate-600 mb-1" htmlFor="conn-label">Label</label>
                <input
                  id="conn-label"
                  placeholder="e.g. Underflow sludge"
                  value={newConn.label}
                  onChange={(e) => setNewConn({ ...newConn, label: e.target.value })}
                  className="w-full border border-slate-300 rounded px-2.5 py-1.5"
                />
              </div>
            </div>
            <button type="submit" className="px-4 py-2 text-sm font-medium text-white bg-slate-800 hover:bg-slate-900 rounded">
              Add Connection
            </button>
          </form>

          <form onSubmit={handleAddStream} className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
            <h2 className="text-base font-semibold text-slate-900">Register Sludge Source Stream</h2>
            <div className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <label className="block text-slate-600 mb-1" htmlFor="str-code">Stream Code</label>
                <input
                  id="str-code"
                  required
                  placeholder="e.g. STR-SEC-01"
                  value={newStream.streamCode}
                  onChange={(e) => setNewStream({ ...newStream, streamCode: e.target.value })}
                  className="w-full border border-slate-300 rounded px-2.5 py-1.5"
                />
              </div>
              <div>
                <label className="block text-slate-600 mb-1" htmlFor="str-name">Stream Name</label>
                <input
                  id="str-name"
                  required
                  placeholder="e.g. Secondary Clarifier Sludge"
                  value={newStream.streamName}
                  onChange={(e) => setNewStream({ ...newStream, streamName: e.target.value })}
                  className="w-full border border-slate-300 rounded px-2.5 py-1.5"
                />
              </div>
              <div>
                <label className="block text-slate-600 mb-1" htmlFor="str-stage">Source Stage</label>
                <select
                  id="str-stage"
                  value={newStream.sourceStageId}
                  onChange={(e) => setNewStream({ ...newStream, sourceStageId: e.target.value })}
                  className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white"
                >
                  <option value="">Select stage...</option>
                  {activeStages.map((s: any) => (
                    <option key={s.id} value={s.id}>{s.stage_name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-slate-600 mb-1" htmlFor="str-type">Sludge Type</label>
                <input
                  id="str-type"
                  required
                  placeholder="e.g. Biological WAS"
                  value={newStream.sludgeType}
                  onChange={(e) => setNewStream({ ...newStream, sludgeType: e.target.value })}
                  className="w-full border border-slate-300 rounded px-2.5 py-1.5"
                />
              </div>
              <div className="col-span-2">
                <label className="block text-slate-600 mb-1" htmlFor="str-method">Measurement Method</label>
                <input
                  id="str-method"
                  required
                  placeholder="e.g. Electromagnetic flowmeter / Tank dip"
                  value={newStream.measurementMethod}
                  onChange={(e) => setNewStream({ ...newStream, measurementMethod: e.target.value })}
                  className="w-full border border-slate-300 rounded px-2.5 py-1.5"
                />
              </div>
            </div>
            <button type="submit" className="px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded">
              Register Stream
            </button>
          </form>
        </div>
      </div>

      {/* Create Additional Industrial Plant */}
      <form onSubmit={handleCreatePlant} className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
        <h2 className="text-base font-semibold text-slate-900">Create New Industrial ETP Facility</h2>
        <p className="text-sm text-slate-500">New facilities start with a clean configuration — no demonstration stages are copied automatically.</p>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
          <input
            required
            aria-label="New plant code"
            placeholder="Plant Code (e.g. IND-TEXT-01)"
            value={newPlant.plantCode}
            onChange={(e) => setNewPlant({ ...newPlant, plantCode: e.target.value })}
            className="border border-slate-300 rounded px-2.5 py-1.5"
          />
          <input
            required
            aria-label="New industry name"
            placeholder="Industry Name"
            value={newPlant.industryName}
            onChange={(e) => setNewPlant({ ...newPlant, industryName: e.target.value })}
            className="border border-slate-300 rounded px-2.5 py-1.5"
          />
          <input
            required
            aria-label="New industry type"
            placeholder="Industry Type (e.g. Textile Dyeing)"
            value={newPlant.industryType}
            onChange={(e) => setNewPlant({ ...newPlant, industryType: e.target.value })}
            className="border border-slate-300 rounded px-2.5 py-1.5"
          />
          <input
            required
            aria-label="New plant location"
            placeholder="Location (City, State)"
            value={newPlant.location}
            onChange={(e) => setNewPlant({ ...newPlant, location: e.target.value })}
            className="border border-slate-300 rounded px-2.5 py-1.5"
          />
          <input
            required
            aria-label="New plant address"
            placeholder="Full Facility Address"
            value={newPlant.address}
            onChange={(e) => setNewPlant({ ...newPlant, address: e.target.value })}
            className="border border-slate-300 rounded px-2.5 py-1.5"
          />
          <input
            required
            type="number"
            aria-label="Design capacity KLD"
            placeholder="Design Capacity (KLD)"
            value={newPlant.designCapacityKld}
            onChange={(e) => setNewPlant({ ...newPlant, designCapacityKld: e.target.value })}
            className="border border-slate-300 rounded px-2.5 py-1.5"
          />
        </div>
        <button type="submit" className="px-4 py-2 text-sm font-medium text-white bg-slate-800 hover:bg-slate-900 rounded">
          Create Industrial Plant
        </button>
      </form>

      <ConfirmDialog
        open={archiveStageId !== null}
        title="Deactivate Treatment Stage"
        message="This stage will be marked inactive and removed from the active ETP process map while retaining historical records."
        confirmLabel="Deactivate"
        onConfirm={confirmArchiveStage}
        onCancel={() => setArchiveStageId(null)}
      />
    </div>
  );
}
