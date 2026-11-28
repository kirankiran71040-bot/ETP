import React from 'react';
import { AlertTriangle, CheckCircle2, Info, X, Calculator } from 'lucide-react';

export interface CalculationProvenanceData {
  formulaId: string;
  formulaVersion: string;
  formulaExpression: string;
  inputs: Array<{ name: string; value: number | string | null; unit: string; recordId?: string | number }>;
  outputValue: number | null;
  outputUnit: string;
  method: string;
  assumptions: string[];
  missingInputs: string[];
  warnings: string[];
  dataQualityStatus: string;
  calculatedAt: string;
}

export function UnitText({ text }: { text: string }) {
  const parts = text.split(/(m³|\bm3\b)/g);
  return (
    <>
      {parts.map((part, idx) =>
        part === 'm³' || part === 'm3' ? (
          <span key={idx} className="inline-flex items-baseline">
            m<sup className="text-[0.75em] font-semibold leading-none ml-[0.5px]">3</sup>
          </span>
        ) : (
          <React.Fragment key={idx}>{part}</React.Fragment>
        )
      )}
    </>
  );
}

export function PageHeader({
  title,
  subtitle,
  action,
}: {
  title: string;
  subtitle: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between border-b border-slate-200 pb-4 mb-6">
      <div>
        <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900">{title}</h1>
        <p className="mt-1.5 text-base text-slate-600 max-w-4xl">{subtitle}</p>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export function StatusLabel({
  status,
  text,
}: {
  status: 'confirmed' | 'provisional' | 'pending' | 'warning' | 'critical' | 'unavailable';
  text?: string;
}) {
  const styles: Record<string, string> = {
    confirmed: 'text-emerald-800 bg-emerald-50 border-emerald-200',
    provisional: 'text-amber-800 bg-amber-50 border-amber-200',
    pending: 'text-amber-800 bg-amber-50 border-amber-200',
    warning: 'text-amber-800 bg-amber-50 border-amber-200',
    critical: 'text-red-800 bg-red-50 border-red-200',
    unavailable: 'text-slate-600 bg-slate-100 border-slate-200',
  };
  const labels: Record<string, string> = {
    confirmed: 'Confirmed',
    provisional: 'Provisional',
    pending: 'Pending verification',
    warning: 'Attention required',
    critical: 'Critical / Overdue',
    unavailable: 'Insufficient data',
  };
  return (
    <span
      className={`inline-flex items-center px-2.5 py-0.5 text-[13px] font-medium border rounded whitespace-nowrap shrink-0 ${styles[status] || styles.unavailable}`}
    >
      {text || labels[status] || status}
    </span>
  );
}

export function MetricCard({
  label,
  value,
  unit,
  meta,
  status,
  statusText,
  onInspectProvenance,
}: {
  label: string;
  value: string | number | null | undefined;
  unit?: string;
  meta?: string;
  status?: 'confirmed' | 'provisional' | 'pending' | 'warning' | 'critical' | 'unavailable';
  statusText?: string;
  onInspectProvenance?: () => void;
}) {
  const isMissing = value === null || value === undefined || value === '';
  return (
    <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between gap-2.5 min-w-0 overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <span className="text-sm font-medium text-slate-700 leading-snug min-w-0">{label}</span>
        {status && <StatusLabel status={status} text={statusText} />}
      </div>
      <div className="flex flex-wrap items-baseline gap-1.5">
        {isMissing ? (
          <span className="text-lg font-medium text-slate-500">Insufficient data</span>
        ) : (
          <>
            <span className="text-2xl sm:text-3xl font-semibold text-slate-900 font-mono-tabular">{value}</span>
            {unit && (
              <span className="text-base font-medium text-slate-600">
                <UnitText text={unit} />
              </span>
            )}
          </>
        )}
      </div>
      <div className="flex items-start justify-between gap-2 pt-2 border-t border-slate-100">
        <span className="text-sm text-slate-600 leading-snug">
          {meta ? <UnitText text={meta} /> : 'Database-verified metric'}
        </span>
        {onInspectProvenance && (
          <button
            type="button"
            onClick={onInspectProvenance}
            className="inline-flex items-center gap-1 text-sm font-medium text-teal-700 hover:text-teal-900 shrink-0 whitespace-nowrap"
          >
            <Calculator className="w-4 h-4" />
            Formula
          </button>
        )}
      </div>
    </div>
  );
}

export function AlertBanner({
  tone,
  title,
  message,
}: {
  tone: 'info' | 'warning' | 'critical' | 'success';
  title: string;
  message: string;
}) {
  const styles = {
    info: 'bg-slate-50 border-slate-200 text-slate-800',
    warning: 'bg-amber-50 border-amber-200 text-amber-900',
    critical: 'bg-red-50 border-red-200 text-red-900',
    success: 'bg-emerald-50 border-emerald-200 text-emerald-900',
  };
  const Icon = tone === 'critical' || tone === 'warning' ? AlertTriangle : tone === 'success' ? CheckCircle2 : Info;
  return (
    <div className={`border rounded-lg p-4 flex items-start gap-3 ${styles[tone]}`}>
      <Icon className="w-5 h-5 mt-0.5 shrink-0" />
      <div className="text-sm">
        <div className="text-base font-semibold">{title}</div>
        <div className="mt-1 text-sm opacity-90 leading-relaxed">{message}</div>
      </div>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="bg-white border border-slate-200 rounded-lg p-8 text-center">
      <h3 className="text-base font-semibold text-slate-900">{title}</h3>
      <p className="mt-1.5 text-sm text-slate-600 max-w-md mx-auto">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function LoadingBlock({ label = 'Loading operational records...' }: { label?: string }) {
  return (
    <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-3" aria-busy="true">
      <div className="text-sm font-medium text-slate-600">{label}</div>
      <div className="h-4 bg-slate-100 rounded w-1/3" />
      <div className="h-4 bg-slate-100 rounded w-2/3" />
      <div className="h-4 bg-slate-100 rounded w-1/2" />
    </div>
  );
}

export function ProvenanceModal({
  provenance,
  onClose,
}: {
  provenance: CalculationProvenanceData | null;
  onClose: () => void;
}) {
  if (!provenance) return null;
  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Calculation Provenance">
      <div className="bg-white border border-slate-200 rounded-lg max-w-2xl w-full p-6 max-h-[90vh] overflow-y-auto space-y-4">
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-3">
          <div>
            <h2 className="text-xl font-semibold text-slate-900">Calculation Provenance &amp; Audit</h2>
            <p className="text-sm text-slate-600 font-mono-tabular mt-0.5">
              {provenance.formulaId} · v{provenance.formulaVersion} · {provenance.method}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close provenance dialog"
            className="p-1.5 text-slate-500 hover:text-slate-900 rounded hover:bg-slate-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="bg-slate-50 border border-slate-200 rounded p-3.5">
          <div className="text-sm font-medium text-slate-600 mb-1">Formula</div>
          <div className="text-sm font-mono-tabular text-slate-900">
            <UnitText text={provenance.formulaExpression} />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 text-sm">
          <div className="border border-slate-200 rounded p-3.5">
            <div className="text-sm text-slate-600">Computed Output</div>
            <div className="text-xl font-semibold font-mono-tabular text-slate-900 mt-0.5">
              {provenance.outputValue !== null ? (
                <>
                  {provenance.outputValue} <UnitText text={provenance.outputUnit} />
                </>
              ) : (
                'Unavailable'
              )}
            </div>
          </div>
          <div className="border border-slate-200 rounded p-3.5">
            <div className="text-sm text-slate-600">Data Quality Status</div>
            <div className="mt-1.5">
              <StatusLabel
                status={
                  provenance.dataQualityStatus === 'confirmed'
                    ? 'confirmed'
                    : provenance.dataQualityStatus === 'provisional'
                    ? 'provisional'
                    : provenance.dataQualityStatus === 'unavailable'
                    ? 'unavailable'
                    : 'pending'
                }
                text={provenance.dataQualityStatus}
              />
            </div>
          </div>
        </div>

        <div>
          <h3 className="text-sm font-semibold text-slate-800 mb-2">Input Records</h3>
          <table className="w-full text-sm border border-slate-200">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="text-left p-2.5 border-b border-slate-200">Parameter</th>
                <th className="text-right p-2.5 border-b border-slate-200">Value</th>
                <th className="text-left p-2.5 border-b border-slate-200">Unit</th>
                <th className="text-left p-2.5 border-b border-slate-200">Source ID</th>
              </tr>
            </thead>
            <tbody>
              {provenance.inputs.map((inp, idx) => (
                <tr key={idx} className="border-b border-slate-100">
                  <td className="p-2.5 text-slate-800">{inp.name}</td>
                  <td className="p-2.5 text-right font-mono-tabular text-slate-900">
                    {inp.value !== null && inp.value !== undefined ? inp.value : 'Missing'}
                  </td>
                  <td className="p-2.5 text-slate-600">
                    <UnitText text={inp.unit} />
                  </td>
                  <td className="p-2.5 font-mono-tabular text-slate-500">{inp.recordId ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {provenance.missingInputs.length > 0 && (
          <AlertBanner
            tone="warning"
            title="Missing Required Inputs"
            message={provenance.missingInputs.join(', ')}
          />
        )}

        {provenance.warnings.length > 0 && (
          <AlertBanner tone="warning" title="Engineering Warnings" message={provenance.warnings.join(' ')} />
        )}

        {provenance.assumptions.length > 0 && (
          <div className="text-sm text-slate-600 space-y-1">
            <div className="font-semibold text-slate-800">Assumptions &amp; Safeguards</div>
            <ul className="list-disc pl-5 space-y-1">
              {provenance.assumptions.map((a, idx) => (
                <li key={idx}>{a}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label={title}>
      <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-5 space-y-4">
        <h2 className="text-lg font-semibold text-slate-900">{title}</h2>
        <p className="text-sm text-slate-600">{message}</p>
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="px-4 py-2 text-sm font-medium text-white bg-red-700 rounded hover:bg-red-800"
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
