import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';

const API_BASE = '/api/v1';

export async function apiFetch<T = any>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: {
      ...(options?.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...(options?.headers || {}),
    },
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { error: text };
  }
  if (!res.ok) {
    const err = new Error(json?.error || `Request failed (${res.status})`) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  return json as T;
}

export async function uploadAttachment(params: {
  file: File;
  plantId: number;
  entityType: string;
  entityId?: number;
  uploadedBy?: string;
}) {
  const fd = new FormData();
  fd.append('file', params.file);
  fd.append('plantId', String(params.plantId));
  fd.append('entityType', params.entityType);
  if (params.entityId) fd.append('entityId', String(params.entityId));
  if (params.uploadedBy) fd.append('uploadedBy', params.uploadedBy);
  return apiFetch<{ attachment: any }>('/attachments', {
    method: 'POST',
    body: fd,
  });
}

export function downloadCsv(filename: string, headers: string[], rows: Array<Array<string | number | null | undefined>>) {
  const escapeCell = (val: string | number | null | undefined) => {
    if (val === null || val === undefined) return '';
    const str = String(val);
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const csvLines = [headers.map(escapeCell).join(','), ...rows.map((r) => r.map(escapeCell).join(','))];
  const blob = new Blob([csvLines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function downloadReportPdf(params: {
  filename: string;
  title: string;
  plantName: string;
  reportingPeriod: string;
  dataSources: string;
  assumptions: string[];
  missingInfo: string[];
  headers: string[];
  rows: Array<Array<string | number | null | undefined>>;
}) {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  doc.setFontSize(14);
  doc.setTextColor(15, 23, 42);
  doc.text(`ETP Sludge Intelligence — ${params.title}`, 40, 42);

  doc.setFontSize(9);
  doc.setTextColor(71, 85, 105);
  doc.text(`Plant: ${params.plantName}   |   Reporting Period: ${params.reportingPeriod}   |   Generated: ${new Date().toISOString()}`, 40, 60);
  doc.text(`Data Sources: ${params.dataSources}`, 40, 74);

  let startY = 92;
  if (params.assumptions.length > 0) {
    doc.text(`Assumptions: ${params.assumptions.join(' ; ')}`, 40, startY, { maxWidth: 760 });
    startY += 22;
  }
  if (params.missingInfo.length > 0) {
    doc.setTextColor(180, 83, 9);
    doc.text(`Missing / Pending Verification: ${params.missingInfo.join(' ; ')}`, 40, startY, { maxWidth: 760 });
    startY += 22;
  }

  autoTable(doc, {
    startY,
    head: [params.headers],
    body: params.rows.map((r) => r.map((v) => (v === null || v === undefined ? '—' : String(v)))),
    styles: { fontSize: 8, cellPadding: 4 },
    headStyles: { fillColor: [15, 118, 110], textColor: 255 },
  });

  doc.save(params.filename);
}
