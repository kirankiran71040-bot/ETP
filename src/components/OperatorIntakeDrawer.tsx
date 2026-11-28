import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  Loader2,
  Play,
  Square,
  X,
} from 'lucide-react';
import { useAutomation } from '../context/AutomationContext';

const SAMPLE_07_11_2026 = `400 kld etp

Date:07/11/2026

1)Total Effluent treated:- 195100 liters.
(Around 30000 liters effluent left in Equalization tank)

2)Total Sludge volume from DAF - 7000 liters

Sludge from mbr tank - 6000 ltr
(Shifted to the pit)

3) Settled sludge volume in aeration tank :- 940 ml/l.`;

const SAMPLE_MULTI_MODULE = `400 KLD ETP Shift Intake
Date: 2026-11-14
Total Effluent treated: 215000 liters (Equalization tank remaining: 24000 liters)
Influent TSS: 460 mg/L
Effluent TSS: 18 mg/L
Sludge volume from DAF - 7400 liters (Confirmed newly generated)
Sludge from MBR tank - 5500 ltr shifted to pit
Settled sludge volume in aeration tank: 860 ml/l (30 min SV30)
Empty dish 20g, dish+wet 120g, dish+dry 36g, pH 7.3
Handling issue: Slight filter-cloth blinding noticed on filter press
Volume reduction batch before 1000 L after 580 L separated liquid 420 L`;

export function OperatorIntakeDrawer() {
  const {
    isIntakeOpen,
    setIsIntakeOpen,
    draftLog,
    setDraftLog,
    analysis,
    runState,
    autoSubmitMode,
    setAutoSubmitMode,
    executionLogs,
    analyzeDraft,
    runLiveAutomation,
    stopAutomation,
    clearResults,
  } = useAutomation();

  if (!isIntakeOpen) return null;

  const isRunning = runState === 'running' || runState === 'analyzing';

  return (
    <aside
      aria-label="Operator Log Intake Side Box"
      className="fixed inset-y-0 right-0 z-40 w-full sm:w-[410px] lg:sticky lg:top-0 lg:h-screen lg:w-[410px] lg:shrink-0 bg-white border-l border-slate-200 shadow-xl lg:shadow-none flex flex-col no-print"
    >
      {/* Header */}
      <div className="px-4 py-3.5 border-b border-slate-200 bg-slate-900 text-white flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <ClipboardList className="w-5 h-5 text-teal-400 shrink-0" />
          <div className="min-w-0">
            <h2 className="text-base font-bold leading-tight truncate">Operator Log Intake</h2>
            <p className="text-xs text-slate-300 truncate">
              One-way shift entry → automatic live dashboard fill
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setIsIntakeOpen(false)}
          aria-label="Close Operator Log Intake"
          className="p-1.5 rounded text-slate-300 hover:text-white hover:bg-slate-800 shrink-0"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4 text-sm">
        {/* Quick Samples */}
        <div className="space-y-1.5">
          <div className="font-medium text-slate-700">Quick-Load Plant Log Formats:</div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={isRunning}
              onClick={() => {
                setDraftLog(SAMPLE_07_11_2026);
                clearResults();
              }}
              className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded font-medium text-sm disabled:opacity-50"
            >
              Load 07/11/2026 Shift Log
            </button>
            <button
              type="button"
              disabled={isRunning}
              onClick={() => {
                setDraftLog(SAMPLE_MULTI_MODULE);
                clearResults();
              }}
              className="px-2.5 py-1.5 bg-teal-50 hover:bg-teal-100 text-teal-900 border border-teal-200 rounded font-medium text-sm disabled:opacity-50"
            >
              Load Multi-Module Demo
            </button>
          </div>
        </div>

        {/* One-way Operator Input Area */}
        <div className="space-y-2">
          <label htmlFor="operator-intake-textarea" className="block font-semibold text-slate-800">
            Paste or Type Daily Plant Data
          </label>
          <textarea
            id="operator-intake-textarea"
            rows={7}
            disabled={isRunning}
            value={draftLog}
            onChange={(e) => setDraftLog(e.target.value)}
            placeholder="Example:
Date: 14/11/2026
Total Effluent treated: 215000 liters
Equalization tank remaining: 24000 liters
Total sludge from DAF - 7400 liters
Sludge from MBR tank - 5500 ltr (shifted to pit)
Settled sludge volume in aeration tank: 860 ml/l"
            className="w-full border border-slate-300 rounded-md p-3 text-sm text-slate-900 font-sans focus:outline-none focus:ring-2 focus:ring-teal-600 disabled:bg-slate-100"
          />
          <label className="flex items-center gap-2 text-slate-700 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={autoSubmitMode === 'auto_submit'}
              disabled={isRunning}
              onChange={(e) => setAutoSubmitMode(e.target.checked ? 'auto_submit' : 'fill_only')}
              className="rounded border-slate-300 text-teal-700"
            />
            <span>Auto-save each dashboard form after filling fields</span>
          </label>
        </div>

        {/* Action Buttons */}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={isRunning || !draftLog.trim()}
            onClick={() => analyzeDraft()}
            className="px-3.5 py-2 border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-medium rounded disabled:opacity-50"
          >
            Analyze Only
          </button>

          {!isRunning ? (
            <button
              type="button"
              id="intake-run-btn"
              disabled={!draftLog.trim()}
              onClick={() => runLiveAutomation()}
              className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2 bg-teal-700 hover:bg-teal-800 text-white font-semibold rounded disabled:opacity-50"
            >
              <Play className="w-4 h-4" />
              <span>Analyze &amp; Auto-Fill Live</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={stopAutomation}
              className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2 bg-rose-700 hover:bg-rose-800 text-white font-semibold rounded"
            >
              <Square className="w-4 h-4" />
              <span>Stop Automation</span>
            </button>
          )}
        </div>

        {/* Live Execution Progress */}
        {executionLogs.length > 0 && (
          <div className="border border-slate-200 rounded-lg p-3.5 bg-slate-50 space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-slate-900">Live Form Execution</h3>
              <span className="text-xs font-semibold uppercase tracking-wide text-teal-800">
                {runState}
              </span>
            </div>
            <div className="space-y-2">
              {executionLogs.map((log) => (
                <div
                  key={log.id}
                  className="bg-white border border-slate-200 rounded p-2.5 flex items-start gap-2.5"
                >
                  <div className="mt-0.5 shrink-0">
                    {log.status === 'running' && (
                      <Loader2 className="w-4 h-4 text-teal-700 animate-spin" />
                    )}
                    {log.status === 'saved' && (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    )}
                    {log.status === 'filled' && (
                      <CheckCircle2 className="w-4 h-4 text-teal-600" />
                    )}
                    {log.status === 'duplicate' && (
                      <AlertTriangle className="w-4 h-4 text-amber-600" />
                    )}
                    {log.status === 'error' && (
                      <AlertTriangle className="w-4 h-4 text-rose-600" />
                    )}
                    {log.status === 'pending' && (
                      <span className="inline-block w-3.5 h-3.5 rounded-full border-2 border-slate-300" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-slate-900 truncate">
                      {log.moduleTitle} · {log.actionTitle}
                    </div>
                    <div className="text-slate-600 text-sm break-words">{log.detail}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Analysis Breakdown: Detected vs Insufficient Data */}
        {analysis && (
          <div className="space-y-3">
            {/* Matched Data */}
            <div className="border border-teal-200 bg-teal-50/50 rounded-lg p-3.5 space-y-2">
              <div className="font-semibold text-teal-950">
                Extracted Parameters ({analysis.actions.length}{' '}
                {analysis.actions.length === 1 ? 'form' : 'forms'} targeted)
              </div>
              {analysis.detectedDate && (
                <div className="text-teal-900">
                  Detected Date:{' '}
                  <span className="font-mono-tabular font-semibold">{analysis.detectedDate}</span>
                </div>
              )}
              {analysis.detectedSummary.length === 0 ? (
                <p className="text-slate-600">No structured plant entries found in this message.</p>
              ) : (
                <ul className="list-disc pl-5 space-y-1 text-slate-800">
                  {analysis.detectedSummary.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              )}
            </div>

            {/* Insufficient / Missing Data Warnings */}
            <div className="border border-amber-200 bg-amber-50/60 rounded-lg p-3.5 space-y-2">
              <div className="font-semibold text-amber-950 flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                <span>Data Not Sufficient / Not Provided</span>
              </div>
              {analysis.insufficientData.length === 0 ? (
                <p className="text-slate-700">
                  All required fields for detected entries were satisfied.
                </p>
              ) : (
                <ul className="list-disc pl-5 space-y-1.5 text-amber-950">
                  {analysis.insufficientData.map((msg, idx) => (
                    <li key={idx}>{msg}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
