import React, { useEffect, useState } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  Legend,
} from 'recharts';
import { apiFetch, downloadCsv, downloadReportPdf } from '../api/client';
import { usePlant } from '../context/PlantContext';
import {
  AlertBanner,
  CalculationProvenanceData,
  ConfirmDialog,
  EmptyState,
  LoadingBlock,
  MetricCard,
  PageHeader,
  ProvenanceModal,
  StatusLabel,
  UnitText,
} from '../components/ui';

const CATEGORY_LABELS: Record<string, string> = {
  coagulants: 'Coagulants',
  flocculants: 'Flocculants',
  ph_adjustment: 'pH Adjustment',
  disinfectants: 'Disinfectants',
  other: 'Other',
};

export function ChemicalConsumptionPage() {
  const { activePlantId, activePlant } = usePlant();
  const [loading, setLoading] = useState(true);
  const [catalog, setCatalog] = useState<any[]>([]);
  const [stages, setStages] = useState<any[]>([]);
  const [streams, setStreams] = useState<any[]>([]);
  const [wastewaterRecords, setWastewaterRecords] = useState<any[]>([]);
  const [analytics, setAnalytics] = useState<any>(null);
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'critical' | 'warning'; msg: string } | null>(null);
  const [provenance, setProvenance] = useState<CalculationProvenanceData | null>(null);
  const [archiveTargetId, setArchiveTargetId] = useState<number | null>(null);
  const [editingLogId, setEditingLogId] = useState<number | null>(null);
  const [trendMode, setTrendMode] = useState<'daily' | 'weekly' | 'monthly'>('daily');
  const [activeTab, setActiveTab] = useState<'logs' | 'analytics' | 'reconciliation'>('logs');
  const [showCatalogForm, setShowCatalogForm] = useState(false);
  const [reconciliations, setReconciliations] = useState<any[]>([]);

  const [reconForm, setReconForm] = useState({
    reconciliationDate: new Date().toISOString().slice(0, 10),
    periodStart: new Date().toISOString().slice(0, 10),
    periodEnd: new Date().toISOString().slice(0, 10),
    chemicalId: '',
    chemicalName: '',
    chemicalCategory: 'coagulants',
    openingStockQty: '',
    receiptsQty: '',
    closingStockQty: '',
    stockUnit: 'kg',
    densityKgM3: '',
    densityVerificationStatus: 'not_applicable',
    densitySourceRef: '',
    operatorName: 'ETP Storekeeper',
    operatorRemarks: '',
  });
  const [verifyingReconId, setVerifyingReconId] = useState<number | null>(null);
  const [verifyReconForm, setVerifyReconForm] = useState({
    verificationStatus: 'verified' as 'verified' | 'adjusted',
    verifiedBy: 'ETP Shift Engineer',
    operatorRemarks: '',
  });

  const [filters, setFilters] = useState({
    startDate: '',
    endDate: '',
    chemicalName: '',
    category: '',
    stageId: '',
  });

  const [logForm, setLogForm] = useState({
    recordDate: new Date().toISOString().slice(0, 10),
    shift: 'General',
    chemicalId: '',
    chemicalName: '',
    chemicalCategory: 'coagulants',
    purpose: '',
    quantityConsumed: '',
    unit: 'kg',
    activeConcentrationPct: '',
    densityKgM3: '',
    densityVerificationStatus: 'not_applicable',
    densitySourceRef: '',
    stockOpeningQty: '',
    stockClosingQty: '',
    stockUnit: 'kg',
    wastewaterRecordId: '',
    wastewaterTreated: '',
    wastewaterUnit: 'm3',
    stageId: '',
    streamId: '',
    operatorName: 'ETP Shift Engineer',
    measurementSource: 'manual_entry',
    unitPriceInr: '',
    priceUnit: 'per_kg',
    remarks: '',
  });

  const [catForm, setCatForm] = useState({
    chemicalCode: '',
    chemicalName: '',
    category: 'coagulants',
    purpose: '',
    defaultUnit: 'kg',
    physicalForm: 'solid',
    activeConcentrationPct: '',
    densityKgM3: '',
    densityVerificationStatus: 'not_applicable',
    densitySourceRef: '',
    defaultStageId: '',
    unitPriceInr: '',
    priceUnit: 'per_kg',
  });

  const loadData = async (customFilters = filters) => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ plantId: String(activePlantId) });
      if (customFilters.startDate) params.set('startDate', customFilters.startDate);
      if (customFilters.endDate) params.set('endDate', customFilters.endDate);
      if (customFilters.chemicalName) params.set('chemicalName', customFilters.chemicalName);
      if (customFilters.category) params.set('category', customFilters.category);
      if (customFilters.stageId) params.set('stageId', customFilters.stageId);

      const [catRes, logRes, cfgRes, genRes, reconRes] = await Promise.all([
        apiFetch(`/chemicals/catalog?plantId=${activePlantId}`),
        apiFetch(`/chemicals/logs?${params.toString()}`),
        apiFetch(`/configurations?plantId=${activePlantId}`),
        apiFetch(`/daily-operations?plantId=${activePlantId}`),
        apiFetch(`/chemicals/reconciliations?plantId=${activePlantId}`),
      ]);
      const chemList = catRes.chemicals || [];
      setCatalog(chemList);
      setAnalytics(logRes);
      setStages(cfgRes.stages || []);
      setStreams(cfgRes.streams || []);
      setWastewaterRecords(genRes.records || []);
      setReconciliations(reconRes.reconciliations || []);

      if (chemList.length > 0 && !logForm.chemicalName && !editingLogId) {
        const first = chemList[0];
        setLogForm((prev) => ({
          ...prev,
          chemicalId: String(first.id),
          chemicalName: first.chemical_name,
          chemicalCategory: first.category,
          purpose: first.purpose,
          unit: first.default_unit,
          activeConcentrationPct: first.active_concentration_pct != null ? String(first.active_concentration_pct) : '',
          densityKgM3: first.density_kg_m3 != null ? String(first.density_kg_m3) : '',
          densityVerificationStatus: first.density_verification_status || 'not_applicable',
          densitySourceRef: first.density_source_ref || '',
          stageId: first.default_stage_id != null ? String(first.default_stage_id) : '',
          unitPriceInr: first.unit_price_inr != null ? String(first.unit_price_inr) : '',
          priceUnit: first.price_unit || (['L', 'mL', 'm3', 'kL'].includes(first.default_unit) ? 'per_L' : 'per_kg'),
        }));
      }
      if (chemList.length > 0 && !reconForm.chemicalName) {
        const first = chemList[0];
        setReconForm((prev) => ({
          ...prev,
          chemicalId: String(first.id),
          chemicalName: first.chemical_name,
          chemicalCategory: first.category,
          stockUnit: first.default_unit,
          densityKgM3: first.density_kg_m3 != null ? String(first.density_kg_m3) : '',
          densityVerificationStatus: first.density_verification_status || 'not_applicable',
          densitySourceRef: first.density_source_ref || '',
        }));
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

  const handleCatalogPick = (chemIdStr: string) => {
    const item = catalog.find((c) => String(c.id) === chemIdStr);
    if (!item) {
      setLogForm((prev) => ({ ...prev, chemicalId: '' }));
      return;
    }
    setLogForm((prev) => ({
      ...prev,
      chemicalId: String(item.id),
      chemicalName: item.chemical_name,
      chemicalCategory: item.category,
      purpose: item.purpose,
      unit: item.default_unit,
      activeConcentrationPct: item.active_concentration_pct != null ? String(item.active_concentration_pct) : '',
      densityKgM3: item.density_kg_m3 != null ? String(item.density_kg_m3) : '',
      densityVerificationStatus: item.density_verification_status || 'not_applicable',
      densitySourceRef: item.density_source_ref || '',
      stageId: item.default_stage_id != null ? String(item.default_stage_id) : prev.stageId,
      unitPriceInr: item.unit_price_inr != null ? String(item.unit_price_inr) : '',
      priceUnit: item.price_unit || (['L', 'mL', 'm3', 'kL'].includes(item.default_unit) ? 'per_L' : 'per_kg'),
    }));
  };

  const resetLogForm = () => {
    setEditingLogId(null);
    setLogForm((prev) => ({
      ...prev,
      quantityConsumed: '',
      stockOpeningQty: '',
      stockClosingQty: '',
      wastewaterTreated: '',
      remarks: '',
    }));
  };

  const handleSaveLog = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const payload = {
      plantId: activePlantId,
      recordDate: logForm.recordDate,
      reportingPeriod: logForm.recordDate,
      shift: logForm.shift,
      chemicalId: logForm.chemicalId ? Number(logForm.chemicalId) : null,
      chemicalName: logForm.chemicalName.trim(),
      chemicalCategory: logForm.chemicalCategory,
      purpose: logForm.purpose.trim(),
      quantityConsumed: Number(logForm.quantityConsumed),
      unit: logForm.unit,
      activeConcentrationPct: logForm.activeConcentrationPct ? Number(logForm.activeConcentrationPct) : null,
      densityKgM3: logForm.densityKgM3 ? Number(logForm.densityKgM3) : null,
      densityVerificationStatus: logForm.densityVerificationStatus,
      densitySourceRef: logForm.densitySourceRef.trim() || null,
      stockOpeningQty: logForm.stockOpeningQty ? Number(logForm.stockOpeningQty) : null,
      stockClosingQty: logForm.stockClosingQty ? Number(logForm.stockClosingQty) : null,
      stockUnit: logForm.stockOpeningQty || logForm.stockClosingQty ? logForm.stockUnit : null,
      wastewaterRecordId: logForm.wastewaterRecordId ? Number(logForm.wastewaterRecordId) : null,
      wastewaterTreated: logForm.wastewaterTreated ? Number(logForm.wastewaterTreated) : null,
      wastewaterUnit: logForm.wastewaterTreated ? logForm.wastewaterUnit : null,
      stageId: logForm.stageId ? Number(logForm.stageId) : null,
      streamId: logForm.streamId ? Number(logForm.streamId) : null,
      operatorName: logForm.operatorName.trim(),
      measurementSource: logForm.measurementSource,
      unitPriceInr: logForm.unitPriceInr !== '' ? Number(logForm.unitPriceInr) : null,
      priceUnit: logForm.unitPriceInr !== '' ? logForm.priceUnit : null,
      remarks: logForm.remarks.trim() || null,
    };

    try {
      const res = editingLogId
        ? await apiFetch<any>(`/chemicals/logs/${editingLogId}`, { method: 'PUT', body: JSON.stringify(payload) })
        : await apiFetch<any>('/chemicals/logs', { method: 'POST', body: JSON.stringify(payload) });

      resetLogForm();
      await loadData();
      const doseMsg = res.doseCalculation?.doseStatusMessage || 'Saved.';
      setFeedback({
        tone: res.doseCalculation?.productDoseMgL != null ? 'success' : 'warning',
        msg: `${editingLogId ? 'Updated' : 'Recorded'} chemical log. ${doseMsg}`,
      });
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    }
  };

  const handleEditLog = (log: any) => {
    setEditingLogId(log.id);
    setLogForm({
      recordDate: log.record_date,
      shift: log.shift || 'General',
      chemicalId: log.chemical_id != null ? String(log.chemical_id) : '',
      chemicalName: log.chemical_name,
      chemicalCategory: log.chemical_category,
      purpose: log.purpose,
      quantityConsumed: String(log.quantity_consumed),
      unit: log.unit,
      activeConcentrationPct: log.active_concentration_pct != null ? String(log.active_concentration_pct) : '',
      densityKgM3: log.density_kg_m3 != null ? String(log.density_kg_m3) : '',
      densityVerificationStatus: log.density_verification_status || 'not_applicable',
      densitySourceRef: log.density_source_ref || '',
      stockOpeningQty: log.stock_opening_qty != null ? String(log.stock_opening_qty) : '',
      stockClosingQty: log.stock_closing_qty != null ? String(log.stock_closing_qty) : '',
      stockUnit: log.stock_unit || log.unit,
      wastewaterRecordId: log.wastewater_record_id != null ? String(log.wastewater_record_id) : '',
      wastewaterTreated: log.wastewater_treated != null ? String(log.wastewater_treated) : '',
      wastewaterUnit: log.wastewater_unit || 'm3',
      stageId: log.stage_id != null ? String(log.stage_id) : '',
      streamId: log.stream_id != null ? String(log.stream_id) : '',
      operatorName: log.operator_name || 'ETP Shift Engineer',
      measurementSource: log.measurement_source || 'manual_entry',
      unitPriceInr: log.unit_price_inr != null ? String(log.unit_price_inr) : '',
      priceUnit: log.price_unit || 'per_kg',
      remarks: log.remarks || '',
    });
    setActiveTab('logs');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleConfirmArchive = async () => {
    if (!archiveTargetId) return;
    try {
      await apiFetch(`/chemicals/logs/${archiveTargetId}`, { method: 'DELETE' });
      setArchiveTargetId(null);
      await loadData();
      setFeedback({ tone: 'success', msg: 'Chemical consumption log archived with audit trail entry.' });
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    }
  };

  const handleAddCatalog = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiFetch('/chemicals/catalog', {
        method: 'POST',
        body: JSON.stringify({
          plantId: activePlantId,
          chemicalCode: catForm.chemicalCode.trim(),
          chemicalName: catForm.chemicalName.trim(),
          category: catForm.category,
          purpose: catForm.purpose.trim(),
          defaultUnit: catForm.defaultUnit,
          physicalForm: catForm.physicalForm,
          activeConcentrationPct: catForm.activeConcentrationPct ? Number(catForm.activeConcentrationPct) : null,
          densityKgM3: catForm.densityKgM3 ? Number(catForm.densityKgM3) : null,
          densityVerificationStatus: catForm.densityVerificationStatus,
          densitySourceRef: catForm.densitySourceRef.trim() || null,
          defaultStageId: catForm.defaultStageId ? Number(catForm.defaultStageId) : null,
          unitPriceInr: catForm.unitPriceInr !== '' ? Number(catForm.unitPriceInr) : null,
          priceUnit: catForm.unitPriceInr !== '' ? catForm.priceUnit : null,
        }),
      });
      setCatForm({
        chemicalCode: '',
        chemicalName: '',
        category: 'coagulants',
        purpose: '',
        defaultUnit: 'kg',
        physicalForm: 'solid',
        activeConcentrationPct: '',
        densityKgM3: '',
        densityVerificationStatus: 'not_applicable',
        densitySourceRef: '',
        defaultStageId: '',
        unitPriceInr: '',
        priceUnit: 'per_kg',
      });
      setShowCatalogForm(false);
      await loadData();
      setFeedback({ tone: 'success', msg: 'Configured chemical added to plant catalog.' });
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    }
  };

  const handleSaveReconciliation = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      const res = await apiFetch<any>('/chemicals/reconciliations', {
        method: 'POST',
        body: JSON.stringify({
          plantId: activePlantId,
          reconciliationDate: reconForm.reconciliationDate,
          periodStart: reconForm.periodStart,
          periodEnd: reconForm.periodEnd,
          chemicalId: reconForm.chemicalId ? Number(reconForm.chemicalId) : null,
          chemicalName: reconForm.chemicalName.trim(),
          chemicalCategory: reconForm.chemicalCategory,
          openingStockQty: reconForm.openingStockQty !== '' ? Number(reconForm.openingStockQty) : null,
          receiptsQty: reconForm.receiptsQty !== '' ? Number(reconForm.receiptsQty) : null,
          closingStockQty: reconForm.closingStockQty !== '' ? Number(reconForm.closingStockQty) : null,
          stockUnit: reconForm.stockUnit,
          densityKgM3: reconForm.densityKgM3 ? Number(reconForm.densityKgM3) : null,
          densityVerificationStatus: reconForm.densityVerificationStatus,
          densitySourceRef: reconForm.densitySourceRef.trim() || null,
          operatorName: reconForm.operatorName.trim(),
          operatorRemarks: reconForm.operatorRemarks.trim() || null,
        }),
      });
      await loadData();
      const statusMsg = res.calculation?.statusMessage || 'Stock reconciliation logged.';
      setFeedback({
        tone: res.calculation?.reconciliationStatus === 'matched' ? 'success' : 'warning',
        msg: statusMsg,
      });
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    }
  };

  const handleVerifyReconciliation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!verifyingReconId) return;
    setFeedback(null);
    try {
      await apiFetch(`/chemicals/reconciliations/${verifyingReconId}/verify`, {
        method: 'PUT',
        body: JSON.stringify(verifyReconForm),
      });
      setVerifyingReconId(null);
      setVerifyReconForm({ verificationStatus: 'verified', verifiedBy: 'ETP Shift Engineer', operatorRemarks: '' });
      await loadData();
      setFeedback({ tone: 'success', msg: 'Stock reconciliation verified and recorded in audit trail.' });
    } catch (err: any) {
      setFeedback({ tone: 'critical', msg: err.message });
    }
  };

  const logs = analytics?.logs || [];
  const dailyChemicalDoses = analytics?.dailyChemicalDoses || [];
  const dailySummary = analytics?.dailySummary || [];
  const weeklyTrends = analytics?.weeklyTrends || [];
  const monthlyTrends = analytics?.monthlyTrends || [];
  const chemicalComparison = analytics?.chemicalComparison || [];
  const trendComparisonPoints = analytics?.trendComparisonPoints || [];
  const missingDataNotes = analytics?.missingDataNotes || [];
  const isSingleChemicalScope = Boolean(analytics?.isSingleChemicalScope);
  const correlation = analytics?.correlation;

  const latestDay = dailySummary.length > 0 ? dailySummary[dailySummary.length - 1] : null;
  const totalPricedCost = logs.reduce(
    (sum: number, l: any) => (l.doseCalculation?.totalCostInr != null ? sum + l.doseCalculation.totalCostInr : sum),
    0
  );
  const hasAnyPriced = logs.some((l: any) => l.doseCalculation?.totalCostInr != null);

  const exportRows = logs.map((l: any) => [
    l.record_date,
    l.shift,
    l.chemical_name,
    CATEGORY_LABELS[l.chemical_category] || l.chemical_category,
    `${l.quantity_consumed} ${l.unit}`,
    l.doseCalculation?.productDoseMgL ?? 'Unavailable',
    l.doseCalculation?.activeDoseMgL ?? '—',
    l.doseCalculation?.totalCostInr != null ? `₹${l.doseCalculation.totalCostInr}` : 'Not priced',
    l.stage_display_name,
    l.operator_name,
  ]);

  const handleExportCsv = () => {
    downloadCsv(
      `chemical_consumption_${activePlant?.plant_code || 'ETP'}.csv`,
      ['Date', 'Shift', 'Chemical', 'Category', 'Quantity', 'Product Dose (mg/L)', 'Active Dose (mg/L)', 'Cost (INR)', 'Stage', 'Operator'],
      exportRows
    );
  };

  const handleExportPdf = () => {
    downloadReportPdf({
      filename: `chemical_consumption_${activePlant?.plant_code || 'ETP'}.pdf`,
      title: 'Daily Chemical Consumption & Dose Report',
      plantName: activePlant?.industry_name || 'ETP Plant',
      reportingPeriod: filters.startDate || filters.endDate ? `${filters.startDate || 'Start'} to ${filters.endDate || 'Latest'}` : 'All recorded logs',
      dataSources: 'SQLite daily_chemical_logs, chemical_catalog, daily_wastewater_records',
      assumptions: [
        'Dose (mg/L) = Chemical mass (kg) * 1,000,000 / Wastewater volume (L).',
        'Liquid chemicals are never assumed to have density 1 L = 1 kg; verified density is strictly required.',
        'Product dose and active chemical dose are reported separately.',
      ],
      missingInfo: [correlation?.observationNote || 'Verify density and active % for all liquid reagents.'],
      headers: ['Date', 'Shift', 'Chemical', 'Category', 'Quantity', 'Product mg/L', 'Active mg/L', 'Cost INR', 'Stage', 'Operator'],
      rows: exportRows.length > 0 ? exportRows : [['No chemical logs recorded']],
    });
  };

  if (loading && !analytics) return <LoadingBlock label="Loading daily chemical consumption and dose analytics..." />;

  const activeTrendData =
    trendMode === 'daily'
      ? dailySummary.map((d: any) => ({ period: d.date, totalMassKg: d.totalMassKg, totalVolumeL: d.totalVolumeL, totalCostInr: d.totalCostInr }))
      : trendMode === 'weekly'
      ? weeklyTrends.map((w: any) => ({ period: w.week, totalMassKg: w.totalMassKg, totalVolumeL: w.totalVolumeL, totalCostInr: w.totalCostInr }))
      : monthlyTrends.map((m: any) => ({ period: m.month, totalMassKg: m.totalMassKg, totalVolumeL: m.totalVolumeL, totalCostInr: m.totalCostInr }));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Daily Chemical Consumption & Dose Tracking"
        subtitle="Record daily coagulants, flocculants, pH reagents, and disinfectants linked to wastewater treated and treatment stages. Liquid chemicals require verified density—never assuming 1 L = 1 kg."
        action={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowCatalogForm((s) => !s)}
              className="px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50"
            >
              {showCatalogForm ? 'Hide Chemical Catalog Setup' : 'Configure Plant Chemical'}
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              className="px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50"
            >
              Export CSV
            </button>
            <button
              type="button"
              onClick={handleExportPdf}
              className="px-3.5 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded"
            >
              Download PDF
            </button>
          </div>
        }
      />

      {feedback && (
        <AlertBanner
          tone={feedback.tone}
          title={feedback.tone === 'success' ? 'Chemical Log Saved' : feedback.tone === 'warning' ? 'Measurement Notice' : 'Validation Error'}
          message={feedback.msg}
        />
      )}

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <MetricCard
          label={`Combined Chemical Mass (${latestDay?.date || '—'})`}
          value={latestDay ? latestDay.combinedChemicalMassKg ?? latestDay.totalMassKg : null}
          unit="kg"
          meta={
            latestDay?.totalVolumeL > 0
              ? `Combined chemical mass consumption (+ ${latestDay.totalVolumeL} L liquid)`
              : 'Combined chemical mass consumption (sum across logs)'
          }
          status={latestDay ? 'confirmed' : 'unavailable'}
        />
        <MetricCard
          label={`Chemical-wise Latest Doses (${latestDay?.chemicalCount || 0})`}
          value={
            latestDay?.chemicalDoses?.length === 1
              ? latestDay.chemicalDoses[0].productDoseMgL
              : latestDay?.chemicalDoses?.length > 1
              ? `${latestDay.chemicalDoses.length} products`
              : null
          }
          unit={latestDay?.chemicalDoses?.length === 1 ? 'mg/L' : undefined}
          meta={
            latestDay?.chemicalDoses?.length
              ? latestDay.chemicalDoses
                  .slice(0, 3)
                  .map((cd: any) => `${cd.chemicalName}: ${cd.productDoseMgL != null ? `${cd.productDoseMgL} mg/L` : 'Unavail.'}`)
                  .join(' · ')
              : 'Dose unavailable — matching wastewater flow data is missing.'
          }
          status={latestDay?.calculableDoseCount > 0 ? 'confirmed' : 'unavailable'}
        />
        <MetricCard
          label="Recorded Chemical Spend"
          value={hasAnyPriced ? `₹${totalPricedCost.toLocaleString()}` : null}
          meta={hasAnyPriced ? 'Calculated strictly from verified unit prices' : 'No unit prices entered (optional)'}
          status={hasAnyPriced ? 'confirmed' : 'pending'}
          statusText={hasAnyPriced ? 'Priced logs' : 'Price optional'}
        />
        <MetricCard
          label="Stock Reconciliations"
          value={reconciliations.length}
          meta={
            reconciliations.some((r: any) => r.reconciliation_status === 'discrepancy_review_required')
              ? 'Discrepancy review required (manual logs preserved)'
              : 'Opening + Receipts − Closing checks'
          }
          status={
            reconciliations.some((r: any) => r.reconciliation_status === 'discrepancy_review_required')
              ? 'warning'
              : 'confirmed'
          }
        />
      </div>

      {/* Sub-page Navigation Tabs */}
      <div className="flex flex-wrap border-b border-slate-200 gap-2">
        {[
          { id: 'logs', label: `Daily Logs & Entry (${logs.length})` },
          { id: 'analytics', label: `Chemical Dose Analytics (${dailyChemicalDoses.length})` },
          { id: 'reconciliation', label: `Stock Reconciliation (${reconciliations.length})` },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setActiveTab(t.id as any)}
            className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${
              activeTab === t.id
                ? 'border-teal-700 text-teal-800 bg-teal-50/40'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Optional Plant Catalog Configuration Panel */}
      {showCatalogForm && (
        <form onSubmit={handleAddCatalog} className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="border-b border-slate-200 pb-2">
            <h2 className="text-base font-semibold text-slate-900">Add Configurable Plant Chemical to Catalog</h2>
            <p className="text-sm text-slate-600">Define reagents, active concentration %, verified density (for liquids), and optional unit prices.</p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-sm">
            <div>
              <label className="block text-slate-600 mb-1">Chemical Code</label>
              <input required placeholder="e.g. CHM-LIME-01" value={catForm.chemicalCode} onChange={(e) => setCatForm({ ...catForm, chemicalCode: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
            </div>
            <div>
              <label className="block text-slate-600 mb-1">Chemical Name</label>
              <input required placeholder="e.g. Hydrated Lime" value={catForm.chemicalName} onChange={(e) => setCatForm({ ...catForm, chemicalName: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
            </div>
            <div>
              <label className="block text-slate-600 mb-1">Category</label>
              <select value={catForm.category} onChange={(e) => setCatForm({ ...catForm, category: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white">
                {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-slate-600 mb-1">Purpose</label>
              <input required placeholder="e.g. pH neutralisation" value={catForm.purpose} onChange={(e) => setCatForm({ ...catForm, purpose: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
            </div>
            <div>
              <label className="block text-slate-600 mb-1">Physical Form &amp; Default Unit</label>
              <div className="flex gap-2">
                <select value={catForm.physicalForm} onChange={(e) => setCatForm({ ...catForm, physicalForm: e.target.value })} className="w-1/2 border border-slate-300 rounded px-2 py-1.5 bg-white">
                  <option value="solid">Solid</option>
                  <option value="liquid">Liquid</option>
                  <option value="solution">Solution</option>
                </select>
                <select value={catForm.defaultUnit} onChange={(e) => setCatForm({ ...catForm, defaultUnit: e.target.value })} className="w-1/2 border border-slate-300 rounded px-2 py-1.5 bg-white">
                  {['kg', 'g', 'tonnes', 'L', 'mL', 'm3', 'kL'].map((u) => <option key={u} value={u}>{u}</option>)}
                </select>
              </div>
            </div>
            <div>
              <label className="block text-slate-600 mb-1">Active % (optional)</label>
              <input type="number" step="0.1" max={100} placeholder="e.g. 18" value={catForm.activeConcentrationPct} onChange={(e) => setCatForm({ ...catForm, activeConcentrationPct: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
            </div>
            <div>
              <label className="block text-slate-600 mb-1">Verified Density (kg/m³)</label>
              <input type="number" step="0.1" placeholder="Required if liquid L -> mg/L" value={catForm.densityKgM3} onChange={(e) => setCatForm({ ...catForm, densityKgM3: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
            </div>
            <div>
              <label className="block text-slate-600 mb-1">Density Status &amp; COA Ref</label>
              <div className="flex gap-2">
                <select value={catForm.densityVerificationStatus} onChange={(e) => setCatForm({ ...catForm, densityVerificationStatus: e.target.value })} className="w-1/2 border border-slate-300 rounded px-2 py-1.5 bg-white">
                  <option value="not_applicable">N/A</option>
                  <option value="unverified">Unverified</option>
                  <option value="confirmed">Confirmed</option>
                </select>
                <input placeholder="COA Ref" value={catForm.densitySourceRef} onChange={(e) => setCatForm({ ...catForm, densitySourceRef: e.target.value })} className="w-1/2 border border-slate-300 rounded px-2 py-1.5" />
              </div>
            </div>
            <div>
              <label className="block text-slate-600 mb-1">Unit Price ₹ (optional)</label>
              <div className="flex gap-2">
                <input type="number" step="0.01" placeholder="Price" value={catForm.unitPriceInr} onChange={(e) => setCatForm({ ...catForm, unitPriceInr: e.target.value })} className="w-1/2 border border-slate-300 rounded px-2 py-1.5" />
                <select value={catForm.priceUnit} onChange={(e) => setCatForm({ ...catForm, priceUnit: e.target.value })} className="w-1/2 border border-slate-300 rounded px-2 py-1.5 bg-white">
                  <option value="per_kg">per kg</option>
                  <option value="per_L">per L</option>
                  <option value="per_tonne">per tonne</option>
                </select>
              </div>
            </div>
          </div>
          <div className="flex gap-2">
            <button type="submit" className="px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded">
              Save Chemical to Catalog
            </button>
            <button type="button" onClick={() => setShowCatalogForm(false)} className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded">
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* Daily Chemical Consumption Entry Form (shown in Daily Logs tab) */}
      {activeTab === 'logs' && (
      <form onSubmit={handleSaveLog} className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex items-center justify-between border-b border-slate-200 pb-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              {editingLogId ? `Edit Chemical Consumption Log #${editingLogId}` : 'Log Daily Chemical Consumption'}
            </h2>
            <p className="text-sm text-slate-600">
              Links directly to Daily Wastewater Treated for dose (mg/L) computation without fabricated defaults.
            </p>
          </div>
          {editingLogId && (
            <button type="button" onClick={resetLogForm} className="text-sm text-slate-600 hover:text-slate-900 underline">
              Cancel Edit
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-sm">
          <div>
            <label className="block text-slate-600 mb-1" htmlFor="chem-date">Date</label>
            <input id="chem-date" type="date" required value={logForm.recordDate} onChange={(e) => setLogForm({ ...logForm, recordDate: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
          </div>
          <div>
            <label className="block text-slate-600 mb-1" htmlFor="chem-shift">Shift</label>
            <select id="chem-shift" value={logForm.shift} onChange={(e) => setLogForm({ ...logForm, shift: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white">
              {['General', 'Shift A', 'Shift B', 'Shift C'].map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-slate-600 mb-1" htmlFor="chem-catalog">Catalog Chemical</label>
            <select id="chem-catalog" value={logForm.chemicalId} onChange={(e) => handleCatalogPick(e.target.value)} className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white">
              <option value="">Custom / Manual Chemical</option>
              {catalog.map((c) => (
                <option key={c.id} value={c.id}>{c.chemical_name} ({CATEGORY_LABELS[c.category] || c.category})</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-slate-600 mb-1" htmlFor="chem-name">Chemical Name</label>
            <input id="chem-name" required value={logForm.chemicalName} onChange={(e) => setLogForm({ ...logForm, chemicalName: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
          </div>

          <div>
            <label className="block text-slate-600 mb-1" htmlFor="chem-cat">Category</label>
            <select id="chem-cat" value={logForm.chemicalCategory} onChange={(e) => setLogForm({ ...logForm, chemicalCategory: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white">
              {Object.entries(CATEGORY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-slate-600 mb-1" htmlFor="chem-purpose">Purpose</label>
            <input id="chem-purpose" required placeholder="e.g. Coagulation / Dewatering conditioning" value={logForm.purpose} onChange={(e) => setLogForm({ ...logForm, purpose: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
          </div>
          <div>
            <label className="block text-slate-600 mb-1" htmlFor="chem-qty">Quantity Consumed</label>
            <div className="flex gap-2">
              <input id="chem-qty" type="number" step="0.001" min="0.001" required value={logForm.quantityConsumed} onChange={(e) => setLogForm({ ...logForm, quantityConsumed: e.target.value })} className="w-2/3 border border-slate-300 rounded px-2.5 py-1.5 font-mono-tabular" />
              <select aria-label="Chemical unit" value={logForm.unit} onChange={(e) => setLogForm({ ...logForm, unit: e.target.value })} className="w-1/3 border border-slate-300 rounded px-2 py-1.5 bg-white">
                {['kg', 'g', 'tonnes', 'L', 'mL', 'm3', 'kL'].map((u) => <option key={u} value={u}>{u}</option>)}
              </select>
            </div>
          </div>
          <div>
            <label className="block text-slate-600 mb-1" htmlFor="chem-active">Active % (optional)</label>
            <input id="chem-active" type="number" step="0.1" min="0.1" max="100" placeholder="Leaves active dose separate" value={logForm.activeConcentrationPct} onChange={(e) => setLogForm({ ...logForm, activeConcentrationPct: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5 font-mono-tabular" />
          </div>

          <div>
            <label className="block text-slate-600 mb-1" htmlFor="chem-ww-rec">Linked Wastewater Record</label>
            <select id="chem-ww-rec" value={logForm.wastewaterRecordId} onChange={(e) => setLogForm({ ...logForm, wastewaterRecordId: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white">
              <option value="">Auto-match by date / manual override</option>
              {wastewaterRecords.map((w) => (
                <option key={w.id} value={w.id}>{w.record_date} · {w.wastewater_treated ?? w.wastewater_mass_kg ?? '—'} {w.wastewater_unit}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-slate-600 mb-1" htmlFor="chem-ww-override">Or Wastewater Volume Override</label>
            <div className="flex gap-2">
              <input id="chem-ww-override" type="number" step="0.01" placeholder="Optional override" value={logForm.wastewaterTreated} onChange={(e) => setLogForm({ ...logForm, wastewaterTreated: e.target.value })} className="w-2/3 border border-slate-300 rounded px-2.5 py-1.5 font-mono-tabular" />
              <select aria-label="Wastewater unit" value={logForm.wastewaterUnit} onChange={(e) => setLogForm({ ...logForm, wastewaterUnit: e.target.value })} className="w-1/3 border border-slate-300 rounded px-2 py-1.5 bg-white">
                {['m3', 'L', 'kL', 'mL'].map((u) => <option key={u} value={u}>{u}</option>)}
              </select>
            </div>
          </div>
          <div>
            <label className="block text-slate-600 mb-1" htmlFor="chem-stage">Treatment Stage</label>
            <select id="chem-stage" value={logForm.stageId} onChange={(e) => setLogForm({ ...logForm, stageId: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white">
              <option value="">Plant-wide / Unassigned</option>
              {stages.map((s) => <option key={s.id} value={s.id}>{s.stage_name}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-slate-600 mb-1" htmlFor="chem-stream">Sludge Stream (optional)</label>
            <select id="chem-stream" value={logForm.streamId} onChange={(e) => setLogForm({ ...logForm, streamId: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white">
              <option value="">Not stream-specific</option>
              {streams.map((st) => <option key={st.id} value={st.id}>{st.stream_name}</option>)}
            </select>
          </div>

          <div>
            <label className="block text-slate-600 mb-1">Liquid Density kg/m³ (if volumetric)</label>
            <div className="flex gap-2">
              <input type="number" step="0.1" placeholder="kg/m³" value={logForm.densityKgM3} onChange={(e) => setLogForm({ ...logForm, densityKgM3: e.target.value })} className="w-1/2 border border-slate-300 rounded px-2 py-1.5 font-mono-tabular" />
              <select aria-label="Density verification" value={logForm.densityVerificationStatus} onChange={(e) => setLogForm({ ...logForm, densityVerificationStatus: e.target.value })} className="w-1/2 border border-slate-300 rounded px-2 py-1.5 bg-white">
                <option value="not_applicable">N/A</option>
                <option value="unverified">Unverified</option>
                <option value="confirmed">Confirmed</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-slate-600 mb-1">Unit Price ₹ (optional)</label>
            <div className="flex gap-2">
              <input type="number" step="0.01" min="0" placeholder="Optional" value={logForm.unitPriceInr} onChange={(e) => setLogForm({ ...logForm, unitPriceInr: e.target.value })} className="w-1/2 border border-slate-300 rounded px-2 py-1.5 font-mono-tabular" />
              <select aria-label="Price unit" value={logForm.priceUnit} onChange={(e) => setLogForm({ ...logForm, priceUnit: e.target.value })} className="w-1/2 border border-slate-300 rounded px-2 py-1.5 bg-white">
                <option value="per_kg">per kg</option>
                <option value="per_L">per L</option>
                <option value="per_tonne">per tonne</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-slate-600 mb-1">Measurement Source &amp; Operator</label>
            <div className="flex gap-2">
              <select value={logForm.measurementSource} onChange={(e) => setLogForm({ ...logForm, measurementSource: e.target.value })} className="w-1/2 border border-slate-300 rounded px-2 py-1.5 bg-white">
                <option value="manual_entry">Manual entry</option>
                <option value="instrument_reading">Dosing pump / meter</option>
                <option value="calculated_from_inventory">Stock reconciliation</option>
              </select>
              <input required value={logForm.operatorName} onChange={(e) => setLogForm({ ...logForm, operatorName: e.target.value })} className="w-1/2 border border-slate-300 rounded px-2 py-1.5" />
            </div>
          </div>
          <div>
            <label className="block text-slate-600 mb-1">Remarks</label>
            <input placeholder="Jar test / batch note" value={logForm.remarks} onChange={(e) => setLogForm({ ...logForm, remarks: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
          </div>
        </div>

        <button type="submit" className="px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded">
          {editingLogId ? 'Save Updated Chemical Log' : 'Record Chemical Consumption'}
        </button>
      </form>
      )}

      {/* Analytics Charts & Per-Chemical Breakdown (shown in Analytics tab) */}
      {activeTab === 'analytics' && (
      <div className="space-y-6">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <div className="flex items-center justify-between gap-2 mb-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">Combined Chemical Mass &amp; Liquid Consumption</h2>
                <p className="text-sm text-slate-500">Multi-chemical mass totals are labeled combined mass consumption; volumetric logs plotted separately.</p>
              </div>
              <div className="flex border border-slate-300 rounded overflow-hidden text-xs font-medium">
                {(['daily', 'weekly', 'monthly'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setTrendMode(m)}
                    className={`px-2.5 py-1 capitalize ${trendMode === m ? 'bg-teal-700 text-white' : 'bg-white text-slate-700'}`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>
            {activeTrendData.length === 0 ? (
              <div className="h-64 flex items-center justify-center text-sm text-slate-500">No chemical consumption logs in selected range.</div>
            ) : (
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={activeTrendData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="period" tick={{ fontSize: 12, fill: '#475569' }} />
                    <YAxis tick={{ fontSize: 12, fill: '#475569' }} />
                    <Tooltip />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Bar dataKey="totalMassKg" name="Combined chemical mass (kg)" fill="#0f766e" radius={[3, 3, 0, 0]} />
                    <Bar dataKey="totalVolumeL" name="Liquid Volume (L)" fill="#475569" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <div className="mb-4">
              <h2 className="text-base font-semibold text-slate-900">
                <UnitText text="Single-Chemical Dose (mg/L) vs Wet Sludge Intensity (m³/m³)" />
              </h2>
              <p className="text-sm text-slate-500">
                {isSingleChemicalScope
                  ? correlation?.observationNote
                  : 'Different chemicals are never averaged into one dose. Filter by a single chemical name below to inspect dose vs wet sludge intensity correlation.'}
              </p>
            </div>
            {!isSingleChemicalScope || trendComparisonPoints.filter((p: any) => p.productDoseMgL != null).length === 0 ? (
              <div className="h-64 flex flex-col items-center justify-center text-sm text-slate-500 text-center px-4">
                <div>
                  {isSingleChemicalScope
                    ? 'Insufficient paired dose & sludge intensity records.'
                    : 'Multiple chemicals present in current view. Select/filter a single chemical below to plot individual dose vs sludge intensity.'}
                </div>
                {missingDataNotes.length > 0 && (
                  <div className="text-xs text-amber-800 mt-2">{missingDataNotes.slice(0, 3).join(' · ')}</div>
                )}
              </div>
            ) : (
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={trendComparisonPoints}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="date" tick={{ fontSize: 12, fill: '#475569' }} />
                    <YAxis yAxisId="left" tick={{ fontSize: 12, fill: '#0f766e' }} />
                    <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 12, fill: '#d97706' }} />
                    <Tooltip />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Line yAxisId="left" type="monotone" dataKey="productDoseMgL" name="Product Dose (mg/L)" stroke="#0f766e" strokeWidth={2} />
                    <Line yAxisId="right" type="monotone" dataKey="wetSludgeIntensityM3M3" name="Wet Sludge Intensity (m³/m³)" stroke="#d97706" strokeWidth={2} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        </div>

        {/* Daily Per-Chemical Dose Table */}
        {dailyChemicalDoses.length > 0 && (
          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <h2 className="text-base font-semibold text-slate-900 mb-3">Daily Chemical-wise Product &amp; Active Dose Breakdown</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <th className="text-left p-2.5">Date</th>
                    <th className="text-left p-2.5">Chemical</th>
                    <th className="text-right p-2.5">Total Mass (kg)</th>
                    <th className="text-right p-2.5">Wastewater (m³)</th>
                    <th className="text-right p-2.5">Product Dose (mg/L)</th>
                    <th className="text-right p-2.5">Active Dose (mg/L)</th>
                    <th className="text-left p-2.5">Calculation Basis</th>
                  </tr>
                </thead>
                <tbody>
                  {dailyChemicalDoses.map((dc: any) => (
                    <tr key={`${dc.date}-${dc.chemicalName}-${dc.category}`} className="border-b border-slate-100">
                      <td className="p-2.5 font-mono-tabular">{dc.date}</td>
                      <td className="p-2.5 font-medium text-slate-900">{dc.chemicalName}</td>
                      <td className="p-2.5 text-right font-mono-tabular">{dc.totalMassKg ?? '—'}</td>
                      <td className="p-2.5 text-right font-mono-tabular">{dc.wastewaterVolumeM3 ?? 'Missing'}</td>
                      <td className="p-2.5 text-right font-mono-tabular font-semibold">{dc.productDoseMgL ?? 'Unavailable'}</td>
                      <td className="p-2.5 text-right font-mono-tabular">{dc.activeDoseMgL ?? '—'}</td>
                      <td className="p-2.5 text-xs text-slate-600">{dc.statusMessage}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Chemical Comparison Summary */}
        {chemicalComparison.length > 0 && (
          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <h2 className="text-base font-semibold text-slate-900 mb-3">Chemical-wise Cumulative Consumption &amp; Flow-Weighted Dose</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <th className="text-left p-2.5">Chemical</th>
                    <th className="text-left p-2.5">Category</th>
                    <th className="text-right p-2.5">Logs</th>
                    <th className="text-right p-2.5">Total Mass (kg)</th>
                    <th className="text-right p-2.5">Paired Flow (m³)</th>
                    <th className="text-right p-2.5">Weighted Product Dose (mg/L)</th>
                    <th className="text-right p-2.5">Weighted Active Dose (mg/L)</th>
                    <th className="text-right p-2.5">Priced Cost (₹)</th>
                  </tr>
                </thead>
                <tbody>
                  {chemicalComparison.map((c: any) => (
                    <tr key={`${c.chemicalName}-${c.category}`} className="border-b border-slate-100">
                      <td className="p-2.5 font-medium text-slate-900">{c.chemicalName}</td>
                      <td className="p-2.5 text-slate-600">{CATEGORY_LABELS[c.category] || c.category}</td>
                      <td className="p-2.5 text-right font-mono-tabular">{c.logCount}</td>
                      <td className="p-2.5 text-right font-mono-tabular">{c.totalMassKg}</td>
                      <td className="p-2.5 text-right font-mono-tabular">{c.pairedWastewaterM3 ?? 'Missing'}</td>
                      <td className="p-2.5 text-right font-mono-tabular font-semibold">{c.weightedProductDoseMgL ?? 'Unavailable'}</td>
                      <td className="p-2.5 text-right font-mono-tabular">{c.weightedActiveDoseMgL ?? '—'}</td>
                      <td className="p-2.5 text-right font-mono-tabular">{c.totalCostInr > 0 ? `₹${c.totalCostInr.toLocaleString()}` : 'Not priced'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
      )}

      {/* Stock Reconciliation Tab */}
      {activeTab === 'reconciliation' && (
        <div className="space-y-6">
          <form onSubmit={handleSaveReconciliation} className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="border-b border-slate-200 pb-2">
              <h2 className="text-base font-semibold text-slate-900">Chemical Inventory Stock Reconciliation</h2>
              <p className="text-sm text-slate-600">
                Calculates Opening Stock + Receipts − Closing Stock and compares against manual consumption logs without overwriting manual records. Missing receipts are never assumed zero; kg and L are never mixed without verified density.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-sm">
              <div>
                <label className="block text-slate-600 mb-1">Reconciliation Date</label>
                <input type="date" required value={reconForm.reconciliationDate} onChange={(e) => setReconForm({ ...reconForm, reconciliationDate: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5 font-mono-tabular" />
              </div>
              <div>
                <label className="block text-slate-600 mb-1">Period Start</label>
                <input type="date" required value={reconForm.periodStart} onChange={(e) => setReconForm({ ...reconForm, periodStart: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5 font-mono-tabular" />
              </div>
              <div>
                <label className="block text-slate-600 mb-1">Period End</label>
                <input type="date" required value={reconForm.periodEnd} onChange={(e) => setReconForm({ ...reconForm, periodEnd: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5 font-mono-tabular" />
              </div>
              <div>
                <label className="block text-slate-600 mb-1">Chemical</label>
                <input required value={reconForm.chemicalName} onChange={(e) => setReconForm({ ...reconForm, chemicalName: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
              </div>
              <div>
                <label className="block text-slate-600 mb-1">Opening Stock</label>
                <input type="number" step="0.01" min="0" placeholder="Leave blank if missing" value={reconForm.openingStockQty} onChange={(e) => setReconForm({ ...reconForm, openingStockQty: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5 font-mono-tabular" />
              </div>
              <div>
                <label className="block text-slate-600 mb-1">Receipts in Period</label>
                <input type="number" step="0.01" min="0" placeholder="Required (0 if none)" value={reconForm.receiptsQty} onChange={(e) => setReconForm({ ...reconForm, receiptsQty: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5 font-mono-tabular" />
              </div>
              <div>
                <label className="block text-slate-600 mb-1">Closing Stock</label>
                <input type="number" step="0.01" min="0" placeholder="Physical count" value={reconForm.closingStockQty} onChange={(e) => setReconForm({ ...reconForm, closingStockQty: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5 font-mono-tabular" />
              </div>
              <div>
                <label className="block text-slate-600 mb-1">Stock Unit</label>
                <select value={reconForm.stockUnit} onChange={(e) => setReconForm({ ...reconForm, stockUnit: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white">
                  {['kg', 'g', 'tonnes', 'L', 'mL', 'm3', 'kL'].map((u) => <option key={u} value={u}>{u}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-slate-600 mb-1">Operator</label>
                <input required value={reconForm.operatorName} onChange={(e) => setReconForm({ ...reconForm, operatorName: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
              </div>
              <div className="sm:col-span-3">
                <label className="block text-slate-600 mb-1">Storekeeper Remarks</label>
                <input placeholder="Physical dip / weighment reference" value={reconForm.operatorRemarks} onChange={(e) => setReconForm({ ...reconForm, operatorRemarks: e.target.value })} className="w-full border border-slate-300 rounded px-2.5 py-1.5" />
              </div>
            </div>
            <button type="submit" className="px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded">
              Run Stock Reconciliation
            </button>
          </form>

          {verifyingReconId && (
            <form onSubmit={handleVerifyReconciliation} className="bg-amber-50 border border-amber-200 rounded-lg p-4 space-y-3 text-sm">
              <div className="font-semibold text-slate-900">Operator Verification for Reconciliation #{verifyingReconId}</div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <select value={verifyReconForm.verificationStatus} onChange={(e) => setVerifyReconForm({ ...verifyReconForm, verificationStatus: e.target.value as any })} className="border border-slate-300 bg-white rounded px-2.5 py-1.5">
                  <option value="verified">Mark Verified</option>
                  <option value="adjusted">Mark Adjusted (with note)</option>
                </select>
                <input required placeholder="Verified By" value={verifyReconForm.verifiedBy} onChange={(e) => setVerifyReconForm({ ...verifyReconForm, verifiedBy: e.target.value })} className="border border-slate-300 bg-white rounded px-2.5 py-1.5" />
                <input required placeholder="Investigation / verification remarks" value={verifyReconForm.operatorRemarks} onChange={(e) => setVerifyReconForm({ ...verifyReconForm, operatorRemarks: e.target.value })} className="border border-slate-300 bg-white rounded px-2.5 py-1.5" />
              </div>
              <div className="flex gap-2">
                <button type="submit" className="px-3.5 py-1.5 bg-teal-700 text-white rounded font-medium">Save Verification</button>
                <button type="button" onClick={() => setVerifyingReconId(null)} className="px-3.5 py-1.5 bg-white border border-slate-300 rounded">Cancel</button>
              </div>
            </form>
          )}

          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <h2 className="text-base font-semibold text-slate-900 mb-3">Chemical Stock Reconciliation History ({reconciliations.length})</h2>
            {reconciliations.length === 0 ? (
              <p className="text-sm text-slate-500">No chemical stock reconciliations recorded yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-slate-50 text-slate-600 border-b border-slate-200">
                      <th className="text-left p-2.5">Period</th>
                      <th className="text-left p-2.5">Chemical</th>
                      <th className="text-right p-2.5">Open + Rcpt − Close</th>
                      <th className="text-right p-2.5">Calculated</th>
                      <th className="text-right p-2.5">Manual Logs</th>
                      <th className="text-right p-2.5">Discrepancy</th>
                      <th className="text-left p-2.5">Status</th>
                      <th className="text-right p-2.5">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {reconciliations.map((r: any) => (
                      <tr key={r.id} className="border-b border-slate-100">
                        <td className="p-2.5 font-mono-tabular text-xs">{r.period_start} to {r.period_end}</td>
                        <td className="p-2.5 font-medium text-slate-900">{r.chemical_name}</td>
                        <td className="p-2.5 text-right font-mono-tabular text-xs">
                          {r.opening_stock_qty ?? '—'} + {r.receipts_qty ?? '—'} − {r.closing_stock_qty ?? '—'} {r.stock_unit}
                        </td>
                        <td className="p-2.5 text-right font-mono-tabular font-semibold">{r.calculated_consumption_qty ?? 'Unavailable'}</td>
                        <td className="p-2.5 text-right font-mono-tabular">{r.manual_consumption_qty ?? 'Unavailable'}</td>
                        <td className="p-2.5 text-right font-mono-tabular">
                          {r.discrepancy_qty != null ? `${r.discrepancy_qty} ${r.stock_unit}${r.discrepancy_pct != null ? ` (${r.discrepancy_pct}%)` : ''}` : '—'}
                        </td>
                        <td className="p-2.5">
                          <StatusLabel
                            status={
                              r.reconciliation_status === 'matched'
                                ? 'confirmed'
                                : r.reconciliation_status === 'discrepancy_review_required'
                                ? 'warning'
                                : 'unavailable'
                            }
                            text={r.reconciliation_status.replace(/_/g, ' ')}
                          />
                          <div className="text-xs text-slate-500 mt-0.5 capitalize">
                            {r.verification_status.replace(/_/g, ' ')}{r.verified_by ? ` (${r.verified_by})` : ''}
                          </div>
                        </td>
                        <td className="p-2.5 text-right">
                          {r.verification_status === 'pending_review' && (
                            <button type="button" onClick={() => setVerifyingReconId(r.id)} className="text-xs font-medium text-teal-700 hover:underline">
                              Verify
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Filters & History Table */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3 border-b border-slate-200 pb-4">
          <h2 className="text-base font-semibold text-slate-900">Chemical Consumption Ledger ({logs.length})</h2>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
            <input type="date" aria-label="Filter start date" value={filters.startDate} onChange={(e) => setFilters({ ...filters, startDate: e.target.value })} className="border border-slate-300 rounded px-2 py-1.5" />
            <input type="date" aria-label="Filter end date" value={filters.endDate} onChange={(e) => setFilters({ ...filters, endDate: e.target.value })} className="border border-slate-300 rounded px-2 py-1.5" />
            <input placeholder="Chemical name..." value={filters.chemicalName} onChange={(e) => setFilters({ ...filters, chemicalName: e.target.value })} className="border border-slate-300 rounded px-2 py-1.5" />
            <select value={filters.category} onChange={(e) => setFilters({ ...filters, category: e.target.value })} className="border border-slate-300 rounded px-2 py-1.5 bg-white">
              <option value="">All Categories</option>
              {Object.entries(CATEGORY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            <button
              type="button"
              onClick={() => loadData(filters)}
              className="px-3 py-1.5 bg-slate-800 text-white rounded font-medium hover:bg-slate-900"
            >
              Apply Filter
            </button>
          </div>
        </div>

        {logs.length === 0 ? (
          <EmptyState
            title="No Chemical Consumption Records"
            description="Log daily coagulant, flocculant, pH neutralisation, or disinfectant consumption above to compute chemical doses and trends."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <th className="text-left p-2.5">Date / Shift</th>
                  <th className="text-left p-2.5">Chemical</th>
                  <th className="text-left p-2.5">Stage</th>
                  <th className="text-right p-2.5">Consumed</th>
                  <th className="text-right p-2.5">Product Dose</th>
                  <th className="text-right p-2.5">Active Dose</th>
                  <th className="text-right p-2.5">Cost</th>
                  <th className="text-left p-2.5">Dose Basis</th>
                  <th className="text-right p-2.5">Actions</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((l: any) => {
                  const dc = l.doseCalculation;
                  return (
                    <tr key={l.id} className="border-b border-slate-100 align-top">
                      <td className="p-2.5 font-mono-tabular whitespace-nowrap">
                        <div className="font-medium text-slate-900">{l.record_date}</div>
                        <div className="text-xs text-slate-500">{l.shift}</div>
                      </td>
                      <td className="p-2.5">
                        <div className="font-medium text-slate-900">{l.chemical_name}</div>
                        <div className="text-xs text-slate-500">{CATEGORY_LABELS[l.chemical_category] || l.chemical_category} · {l.purpose}</div>
                      </td>
                      <td className="p-2.5 text-slate-700">{l.stage_display_name}</td>
                      <td className="p-2.5 text-right font-mono-tabular">
                        <div>{l.quantity_consumed} <UnitText text={l.unit} /></div>
                        {dc.consumptionLPerM3 != null && dc.productDoseMgL == null && (
                          <div className="text-xs text-slate-500">{dc.consumptionLPerM3} L/m³</div>
                        )}
                      </td>
                      <td className="p-2.5 text-right font-mono-tabular">
                        {dc.productDoseMgL != null ? `${dc.productDoseMgL} mg/L` : <span className="text-slate-500 text-xs">Unavailable</span>}
                      </td>
                      <td className="p-2.5 text-right font-mono-tabular">
                        {dc.activeDoseMgL != null ? `${dc.activeDoseMgL} mg/L` : <span className="text-slate-400 text-xs">—</span>}
                      </td>
                      <td className="p-2.5 text-right font-mono-tabular">
                        {dc.totalCostInr != null ? `₹${dc.totalCostInr.toLocaleString()}` : <span className="text-slate-400 text-xs">—</span>}
                      </td>
                      <td className="p-2.5">
                        <StatusLabel
                          status={dc.productDoseMgL != null ? 'confirmed' : 'unavailable'}
                          text={dc.productDoseMgL != null ? (dc.consumptionBasis === 'mass_based' ? 'Mass dose' : 'Density-verified') : 'Insufficient data'}
                        />
                        <div className="text-xs text-slate-500 mt-1 max-w-[220px]">{dc.doseBasisLabel}</div>
                      </td>
                      <td className="p-2.5 text-right whitespace-nowrap space-x-2">
                        <button type="button" onClick={() => setProvenance(dc.provenance)} className="text-teal-700 hover:underline text-xs font-medium">
                          Formula
                        </button>
                        <button type="button" onClick={() => handleEditLog(l)} className="text-slate-700 hover:underline text-xs font-medium">
                          Edit
                        </button>
                        <button type="button" onClick={() => setArchiveTargetId(l.id)} className="text-red-700 hover:underline text-xs font-medium">
                          Archive
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ProvenanceModal provenance={provenance} onClose={() => setProvenance(null)} />
      <ConfirmDialog
        open={archiveTargetId !== null}
        title="Archive Chemical Consumption Log"
        message="This record will be archived (never hard-deleted) and logged in the audit trail. Continue?"
        confirmLabel="Archive Record"
        onConfirm={handleConfirmArchive}
        onCancel={() => setArchiveTargetId(null)}
      />
    </div>
  );
}
