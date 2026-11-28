import React, { useState } from 'react';
import { StatusLabel, UnitText } from '../../components/ui';

export interface ProcessStageNode {
  id: number;
  stage_code: string;
  stage_name: string;
  stage_category: string;
  unit_type: string;
  capacity_value: number | null;
  capacity_unit: string;
  capacity_verification_status: string;
  capacity_source_doc: string | null;
  sequence_order: number;
  is_active: number;
  notes: string | null;
}

export interface ProcessConnectionEdge {
  id: number;
  from_stage_id: number;
  to_stage_id: number;
  stream_kind: string;
  label: string | null;
}

export interface ProcessStreamInfo {
  id: number;
  stream_code: string;
  stream_name: string;
  source_stage_id: number | null;
  sludge_type: string;
  verification_status: string;
}

export function ProcessFlowMap({
  stages,
  connections,
  streams,
}: {
  stages: ProcessStageNode[];
  connections: ProcessConnectionEdge[];
  streams: ProcessStreamInfo[];
}) {
  const activeStages = stages.filter((s) => s.is_active === 1);
  const [selectedStageId, setSelectedStageId] = useState<number | null>(activeStages[0]?.id ?? null);

  if (activeStages.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-6 text-sm text-slate-500">
        No active treatment stages configured for this plant. Add stages in ETP Process Configuration.
      </div>
    );
  }

  const selectedStage = activeStages.find((s) => s.id === selectedStageId) || activeStages[0];
  const outgoingConnections = connections.filter((c) => c.from_stage_id === selectedStage.id);
  const incomingConnections = connections.filter((c) => c.to_stage_id === selectedStage.id);
  const linkedStreams = streams.filter((st) => st.source_stage_id === selectedStage.id);

  // Group stages dynamically by process lane
  const effluentTrain = activeStages.filter((s) =>
    ['wastewater', 'chemical', 'biological', 'membrane'].includes(s.stage_category)
  );
  const sludgeTrain = activeStages.filter((s) =>
    ['sludge_handling', 'storage', 'disposal'].includes(s.stage_category)
  );

  const categoryColor = (cat: string) => {
    if (cat === 'sludge_handling' || cat === 'storage' || cat === 'disposal') return 'border-amber-300 bg-amber-50/40';
    if (cat === 'chemical') return 'border-teal-300 bg-teal-50/40';
    if (cat === 'biological' || cat === 'membrane') return 'border-sky-300 bg-sky-50/40';
    return 'border-slate-300 bg-white';
  };

  return (
    <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-slate-200 pb-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">Dynamic ETP Process &amp; Sludge Flow Map</h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Generated directly from configured plant stages and stream connections. Select any stage to inspect capacities, sludge outputs, and verification state.
          </p>
        </div>
        <div className="flex items-center gap-3 text-sm text-slate-600 shrink-0">
          <span>Effluent train: {effluentTrain.length} units</span>
          <span aria-hidden="true">·</span>
          <span>Sludge / storage units: {sludgeTrain.length} units</span>
        </div>
      </div>

      {/* Main Wastewater / Treatment Train */}
      <div className="space-y-4">
        <div>
          <div className="text-sm font-semibold text-slate-800 mb-2.5">Primary Wastewater &amp; Biological Treatment Train</div>
          <div className="flex flex-wrap items-stretch gap-2.5">
            {effluentTrain.map((stage, idx) => {
              const stageStreams = streams.filter((st) => st.source_stage_id === stage.id);
              const isSelected = stage.id === selectedStage.id;
              return (
                <React.Fragment key={stage.id}>
                  <button
                    type="button"
                    onClick={() => setSelectedStageId(stage.id)}
                    className={`text-left border rounded-md p-3.5 min-w-[190px] max-w-[235px] transition-colors ${categoryColor(
                      stage.stage_category
                    )} ${isSelected ? 'ring-2 ring-teal-700 border-teal-700' : 'hover:border-slate-400'}`}
                  >
                    <div className="flex items-center justify-between gap-1 text-xs text-slate-500 font-mono-tabular">
                      <span>{stage.stage_code}</span>
                      <span>#{stage.sequence_order}</span>
                    </div>
                    <div className="text-sm font-semibold text-slate-900 mt-1 leading-snug">{stage.stage_name}</div>
                    <div className="mt-1.5 text-sm font-mono-tabular text-slate-800">
                      {stage.capacity_value != null
                        ? <UnitText text={`${stage.capacity_value} ${stage.capacity_unit}`} />
                        : 'Capacity unconfirmed'}
                    </div>
                    <div className="mt-1 text-[13px] text-slate-600">
                      {stage.capacity_verification_status === 'confirmed' ? 'Schedule verified' : 'Pending verification'}
                    </div>
                    {stageStreams.length > 0 && (
                      <div className="mt-2 pt-1.5 border-t border-slate-200/80 text-[13px] font-medium text-amber-800">
                        Sludge output: {stageStreams.length} stream(s)
                      </div>
                    )}
                  </button>
                  {idx < effluentTrain.length - 1 && (
                    <div className="flex items-center text-slate-400 font-mono-tabular text-base px-0.5" aria-hidden="true">
                      →
                    </div>
                  )}
                </React.Fragment>
              );
            })}
          </div>
        </div>

        {/* Sludge Handling & Storage Units */}
        {sludgeTrain.length > 0 && (
          <div>
            <div className="text-sm font-semibold text-slate-800 mb-2.5">Sludge Withdrawal, Transfer &amp; Storage Units</div>
            <div className="flex flex-wrap items-stretch gap-3">
              {sludgeTrain.map((stage) => {
                const isSelected = stage.id === selectedStage.id;
                const inbound = connections.filter((c) => c.to_stage_id === stage.id);
                return (
                  <button
                    key={stage.id}
                    type="button"
                    onClick={() => setSelectedStageId(stage.id)}
                    className={`text-left border rounded-md p-3.5 min-w-[225px] max-w-[290px] transition-colors ${categoryColor(
                      stage.stage_category
                    )} ${isSelected ? 'ring-2 ring-teal-700 border-teal-700' : 'hover:border-slate-400'}`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-500 font-mono-tabular">
                      <span>{stage.stage_code}</span>
                      <span>{stage.unit_type.replace('_', ' ')}</span>
                    </div>
                    <div className="text-sm font-semibold text-slate-900 mt-1">{stage.stage_name}</div>
                    <div className="mt-1 text-sm font-mono-tabular text-slate-800">
                      {stage.capacity_value != null
                        ? <UnitText text={`Capacity: ${stage.capacity_value} ${stage.capacity_unit}`} />
                        : 'Capacity unconfirmed'}
                    </div>
                    <div className="mt-1 text-[13px] text-slate-600 leading-snug">
                      {inbound.length > 0
                        ? `Receives from: ${inbound.map((i) => i.label || 'upstream').join(', ')}`
                        : 'No inbound links'}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Selected Stage Inspector */}
      <div className="bg-slate-50 border border-slate-200 rounded-md p-4 grid grid-cols-1 md:grid-cols-3 gap-4">
        <div>
          <div className="text-xs font-medium uppercase tracking-wide text-slate-500">Selected Process Stage</div>
          <div className="text-base font-semibold text-slate-900 mt-1">
            {selectedStage.stage_name} ({selectedStage.stage_code})
          </div>
          <div className="mt-1.5 flex items-center gap-2 text-sm text-slate-600">
            <span>{selectedStage.stage_category.replace('_', ' ')}</span>
            <span aria-hidden="true">·</span>
            <StatusLabel
              status={selectedStage.capacity_verification_status === 'confirmed' ? 'confirmed' : 'pending'}
              text={
                selectedStage.capacity_verification_status === 'confirmed'
                  ? 'Capacity verified'
                  : 'Pending verification'
              }
            />
          </div>
          {selectedStage.notes && <p className="mt-2 text-sm text-slate-600 leading-relaxed">{selectedStage.notes}</p>}
        </div>

        <div>
          <div className="text-xs font-medium uppercase tracking-wide text-slate-500">Capacity &amp; Source Document</div>
          <div className="text-base font-mono-tabular font-semibold text-slate-900 mt-1">
            {selectedStage.capacity_value != null
              ? <UnitText text={`${selectedStage.capacity_value} ${selectedStage.capacity_unit}`} />
              : 'Unconfirmed (not invented)'}
          </div>
          <div className="text-sm text-slate-600 mt-1">
            Source: {selectedStage.capacity_source_doc || 'No schedule document linked'}
          </div>
        </div>

        <div>
          <div className="text-xs font-medium uppercase tracking-wide text-slate-500">Linked Connections &amp; Sludge Streams</div>
          <div className="mt-1.5 space-y-1 text-sm text-slate-700">
            {linkedStreams.map((st) => (
              <div key={st.id} className="font-medium text-amber-900">
                Sludge Stream: {st.stream_name} ({st.stream_code})
              </div>
            ))}
            {incomingConnections.map((c) => (
              <div key={`in-${c.id}`}>Inbound ({c.stream_kind}): {c.label || `Stage #${c.from_stage_id}`}</div>
            ))}
            {outgoingConnections.map((c) => (
              <div key={`out-${c.id}`}>Outbound ({c.stream_kind}): {c.label || `Stage #${c.to_stage_id}`}</div>
            ))}
            {linkedStreams.length === 0 && incomingConnections.length === 0 && outgoingConnections.length === 0 && (
              <div className="text-slate-500">No streams or connections linked yet.</div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
