import React, { useEffect, useState } from 'react';
import { apiFetch, downloadCsv, downloadReportPdf } from '../api/client';
import { usePlant } from '../context/PlantContext';
import { LoadingBlock, PageHeader } from '../components/ui';

const REPORT_CATALOG = [
  { id: 'daily_etp_operating', title: '1. Daily ETP Operating Report', dataset: 'dailyWastewater' },
  { id: 'sludge_generation', title: '2. Sludge Generation Report', dataset: 'sludgeEvents' },
  { id: 'sludge_intensity', title: '3. Sludge Generation Intensity Report', dataset: 'dailyWastewater' },
  { id: 'monthly_generation', title: '4. Monthly Sludge Generation Report', dataset: 'sludgeEvents' },
  { id: 'lab_characterisation', title: '5. Laboratory Characterisation Report', dataset: 'labResults' },
  { id: 'settling_analysis', title: '6. Settling Analysis Report', dataset: 'labResults' },
  { id: 'dewaterability', title: '7. Dewaterability Report', dataset: 'labResults' },
  { id: 'thickening_perf', title: '8. Thickening Performance Report', dataset: 'issues' },
  { id: 'dewatering_perf', title: '9. Dewatering Performance Report', dataset: 'issues' },
  { id: 'drying_perf', title: '10. Drying Performance Report', dataset: 'issues' },
  { id: 'volume_reduction', title: '11. Volume Reduction Report', dataset: 'batches' },
  { id: 'storage_inventory', title: '12. Storage Inventory Report', dataset: 'storage' },
  { id: 'inspection_report', title: '13. Storage Inspection Report', dataset: 'inspections' },
  { id: 'compliance_condition', title: '14. Compliance Condition Report', dataset: 'complianceTasks' },
  { id: 'transport_disposal', title: '15. Transportation and Disposal Report', dataset: 'dispatches' },
  { id: 'technology_comparison', title: '16. Technology Comparison Report', dataset: 'techCosts' },
  { id: 'operating_cost', title: '17. Operating Cost Report (₹/t DS)', dataset: 'techCosts' },
  { id: 'problem_corrective', title: '18. Problem and Corrective-Action Report', dataset: 'issues' },
  { id: 'chemical_consumption', title: '19. Daily Chemical Consumption & Dose Report', dataset: 'chemicalLogs' },
  { id: 'chemical_reconciliation', title: '20. Chemical Inventory Reconciliation Report', dataset: 'chemicalReconciliations' },
  { id: 'storage_forecast', title: '21. Storage Capacity & Days-Remaining Forecast', dataset: 'storageForecasts' },
  { id: 'storage_alerts', title: '22. Storage Forecast Alert History', dataset: 'storageAlerts' },
  { id: 'handling_recommendations', title: '23. Safe Handling Recommendation Audit', dataset: 'handlingRecommendations' },
];

export function ReportsPage() {
  const { activePlantId, activePlant } = usePlant();
  const [selectedReport, setSelectedReport] = useState(REPORT_CATALOG[0]);
  const [reportPayload, setReportPayload] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    apiFetch(`/reports?plantId=${activePlantId}&type=${selectedReport.id}`)
      .then((res) => setReportPayload(res))
      .finally(() => setLoading(false));
  }, [activePlantId, selectedReport.id]);

  if (loading && !reportPayload) return <LoadingBlock label="Preparing report datasets..." />;

  const rawRows: Array<Record<string, any>> = reportPayload?.datasets?.[selectedReport.dataset] || [];
  const columns = rawRows.length > 0 ? Object.keys(rawRows[0]).slice(0, 8) : ['status'];
  const matrixRows = rawRows.map((r) => columns.map((col) => r[col]));

  const handleExportCsv = () => {
    downloadCsv(`${selectedReport.id}_${activePlant?.plant_code || 'ETP'}.csv`, columns, matrixRows);
  };

  const handleExportPdf = () => {
    downloadReportPdf({
      filename: `${selectedReport.id}_${activePlant?.plant_code || 'ETP'}.pdf`,
      title: selectedReport.title,
      plantName: activePlant?.industry_name || 'ETP Facility',
      reportingPeriod: 'All recorded periods in SQLite database',
      dataSources: 'SQLite data/sludge_management.db (verified & provisional labels preserved)',
      assumptions: [
        'Provisional records are explicitly labelled and never disguised as confirmed.',
        'Transfers are separated from newly generated sludge totals.',
      ],
      missingInfo: ['Check individual record verification_status and missing-data notes where applicable.'],
      headers: columns,
      rows: matrixRows.length > 0 ? matrixRows : [['No records available in database for this report']],
    });
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Reports & Regulatory Exports"
        subtitle="Generate print-ready PDF and CSV reports across all 23 operational, chemical, storage forecast, laboratory, compliance, disposal, and recommendation domains."
        action={
          <div className="flex items-center gap-2 no-print">
            <button type="button" onClick={handleExportCsv} className="px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50">
              Export CSV
            </button>
            <button type="button" onClick={handleExportPdf} className="px-3.5 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded">
              Download PDF Report
            </button>
            <button type="button" onClick={() => window.print()} className="px-3.5 py-2 text-sm font-medium text-white bg-slate-800 hover:bg-slate-900 rounded">
              Print View
            </button>
          </div>
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
        <div className="bg-white border border-slate-200 rounded-lg p-3 space-y-1 no-print">
          <div className="text-sm font-semibold text-slate-500 px-2 py-1">23 Standard ETP Reports</div>
          {REPORT_CATALOG.map((rep) => (
            <button
              key={rep.id}
              type="button"
              onClick={() => setSelectedReport(rep)}
              className={`w-full text-left px-2.5 py-1.5 rounded text-sm transition-colors ${
                selectedReport.id === rep.id ? 'bg-teal-700 text-white font-medium' : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              {rep.title}
            </button>
          ))}
        </div>

        <div className="lg:col-span-3 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="border-b border-slate-200 pb-3">
            <h2 className="text-base font-semibold text-slate-900">{selectedReport.title}</h2>
            <div className="text-sm text-slate-500 mt-1 space-y-0.5">
              <div>Plant: {activePlant?.industry_name} ({activePlant?.location})</div>
              <div>Generated: {reportPayload?.generatedAt} · Records: {rawRows.length}</div>
              <div>Provenance: Actual measurements, laboratory results, calculated values, estimates, reference assumptions, and sample records remain explicitly tagged.</div>
            </div>
          </div>

          {reportPayload?.provenanceClassificationGuide?.length > 0 && (
            <div className="bg-slate-50 border border-slate-200 rounded p-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">
              {reportPayload.provenanceClassificationGuide.map((item: any) => (
                <div key={item.category}>
                  <span className="font-semibold text-slate-800">{item.category}: </span>
                  <span className="text-slate-600">{item.description}</span>
                </div>
              ))}
            </div>
          )}

          {rawRows.length === 0 ? (
            <p className="text-sm text-slate-500 py-8 text-center">No database records exist yet for this report category.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-slate-50 text-slate-500 border-b border-slate-200">
                    {columns.map((c) => (
                      <th key={c} className="text-left p-2 font-medium">{c}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rawRows.map((row, idx) => (
                    <tr key={idx} className="border-b border-slate-100">
                      {columns.map((c) => (
                        <td key={c} className="p-2 font-mono-tabular text-slate-700 max-w-[200px] truncate">
                          {row[c] !== null && row[c] !== undefined ? String(row[c]) : '—'}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
