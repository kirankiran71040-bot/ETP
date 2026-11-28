import React, { useEffect, useState } from 'react';
import { apiFetch } from '../api/client';
import { AlertBanner, LoadingBlock, PageHeader } from '../components/ui';

export function SettingsPage() {
  const [settings, setSettings] = useState<any[]>([]);
  const [backups, setBackups] = useState<any[]>([]);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'critical'; msg: string } | null>(null);

  const loadAll = async () => {
    setLoading(true);
    try {
      const [sRes, bRes, aRes] = await Promise.all([
        apiFetch('/settings'),
        apiFetch('/backups'),
        apiFetch('/audit-logs?limit=100'),
      ]);
      setSettings(sRes.settings || []);
      setBackups(bRes.backups || []);
      setAuditLogs(aRes.logs || []);
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const handleCreateBackup = async () => {
    setFeedback(null);
    try {
      const res = await apiFetch<{ backup: any }>('/backups', { method: 'POST' });
      await loadAll();
      setFeedback({ tone: 'success', msg: `Online SQLite database backup created: ${res.backup.filename}` });
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    }
  };

  const handleUpdateSetting = async (key: string, value: string) => {
    setFeedback(null);
    try {
      await apiFetch('/settings', {
        method: 'PUT',
        body: JSON.stringify({ key, value }),
      });
      await loadAll();
      setFeedback({ tone: 'success', msg: `Setting "${key}" updated.` });
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    }
  };

  if (loading && settings.length === 0) return <LoadingBlock label="Loading application settings and audit trail..." />;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Application Settings, Backups & Audit Trail"
        subtitle="Manage local SQLite online backups, batch continuity & dispatch weight tolerances, and inspect the append-only change audit log."
        action={
          <button
            type="button"
            onClick={handleCreateBackup}
            className="px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded"
          >
            Create Online SQLite Backup
          </button>
        }
      />

      {feedback && (
        <AlertBanner
          tone={feedback.tone === 'success' ? 'success' : 'critical'}
          title={feedback.tone === 'success' ? 'Done' : 'Error'}
          message={feedback.msg}
        />
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <h2 className="text-base font-semibold text-slate-900">Application Defaults &amp; Tolerance Thresholds</h2>
          <div className="space-y-2.5 text-sm">
            {settings.map((s) => (
              <div key={s.key} className="flex items-center justify-between gap-4 border-b border-slate-100 pb-2">
                <div>
                  <div className="font-mono-tabular font-medium text-slate-900">{s.key}</div>
                  <div className="text-slate-500">{s.description || 'Setting'}</div>
                </div>
                <input
                  aria-label={`Setting ${s.key}`}
                  defaultValue={s.value}
                  onBlur={(e) => {
                    if (e.target.value !== s.value) handleUpdateSetting(s.key, e.target.value);
                  }}
                  className="border border-slate-300 rounded px-2.5 py-1 w-32 font-mono-tabular text-right"
                />
              </div>
            ))}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <h2 className="text-base font-semibold text-slate-900">SQLite Database Backups</h2>
          <p className="text-sm text-slate-500">Backups use SQLite online backup API safely alongside active WAL connections.</p>
          {backups.length === 0 ? (
            <p className="text-sm text-slate-500 py-4">No manual backups created yet. Click Create Online SQLite Backup above.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-slate-50 text-slate-500 border-b border-slate-200">
                    <th className="text-left p-2">Backup Filename</th>
                    <th className="text-right p-2">Size</th>
                    <th className="text-left p-2">Created</th>
                  </tr>
                </thead>
                <tbody>
                  {backups.map((b) => (
                    <tr key={b.filename} className="border-b border-slate-100">
                      <td className="p-2 font-mono-tabular text-slate-900">{b.filename}</td>
                      <td className="p-2 text-right font-mono-tabular">{(b.sizeBytes / 1024).toFixed(1)} KB</td>
                      <td className="p-2 font-mono-tabular text-slate-500">{b.createdAt.slice(0, 19).replace('T', ' ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Audit Trail */}
      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <h2 className="text-base font-semibold text-slate-900 mb-3">Append-Only System Audit Trail (Latest 100 Entries)</h2>
        <div className="overflow-x-auto max-h-96 overflow-y-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <th className="text-left p-2">Timestamp</th>
                <th className="text-left p-2">Record</th>
                <th className="text-left p-2">Linked Entity</th>
                <th className="text-left p-2">Action</th>
                <th className="text-left p-2">Operator</th>
                <th className="text-left p-2">Reason</th>
              </tr>
            </thead>
            <tbody>
              {auditLogs.map((log) => (
                <tr key={log.id} className="border-b border-slate-100">
                  <td className="p-2 font-mono-tabular text-slate-500 whitespace-nowrap">{log.created_at.slice(0, 19).replace('T', ' ')}</td>
                  <td className="p-2 font-mono-tabular">{log.record_type} #{log.record_id}</td>
                  <td className="p-2 font-mono-tabular text-xs text-slate-500">
                    {log.related_batch_id ? `Batch #${log.related_batch_id}` : ''}
                    {log.related_dispatch_id ? `Dispatch #${log.related_dispatch_id}` : ''}
                    {!log.related_batch_id && !log.related_dispatch_id ? '—' : ''}
                  </td>
                  <td className="p-2 font-medium">{log.action}</td>
                  <td className="p-2">{log.operator_name}</td>
                  <td className="p-2 text-slate-600">{log.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
