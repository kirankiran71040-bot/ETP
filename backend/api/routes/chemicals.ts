import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { apiHandler, assertPlantExists, assertSamePlant, parseIntParam, validateBody } from '../helpers';
import { writeAuditLog } from '../../db/database';
import {
  calculateWetSludgeVolumeIntensity,
  calculateDrySolidsIntensity,
  roundDecimal,
} from '../../services/calculations/engineeringCalculations';
import {
  calculateChemicalDoseAndCost,
  calculateChemicalReconciliation,
  computeChemicalSludgeAssociation,
  isMassUnit,
  isVolumeUnit,
} from '../../services/calculations/operationsIntelligence';

const chemicalCatalogSchema = z.object({
  plantId: z.number().int().positive(),
  chemicalCode: z.string().min(2).max(40),
  chemicalName: z.string().min(2).max(140),
  category: z.enum(['coagulants', 'flocculants', 'ph_adjustment', 'disinfectants', 'other']),
  purpose: z.string().min(2).max(200),
  defaultUnit: z.enum(['kg', 'g', 'tonnes', 'L', 'mL', 'm3', 'kL']).default('kg'),
  physicalForm: z.enum(['solid', 'liquid', 'solution']).default('solid'),
  activeConcentrationPct: z.number().positive().max(100).nullable().optional(),
  densityKgM3: z.number().positive().nullable().optional(),
  densityVerificationStatus: z.enum(['confirmed', 'unverified', 'not_applicable']).default('not_applicable'),
  densitySourceRef: z.string().nullable().optional(),
  defaultStageId: z.number().int().positive().nullable().optional(),
  unitPriceInr: z.number().nonnegative().nullable().optional(),
  priceUnit: z.enum(['per_kg', 'per_L', 'per_tonne']).nullable().optional(),
  isActive: z.boolean().default(true),
  notes: z.string().nullable().optional(),
  operatorName: z.string().default('ETP Shift Engineer'),
});

const chemicalLogSchema = z.object({
  plantId: z.number().int().positive(),
  recordDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  reportingPeriod: z.string().min(4).max(30).optional(),
  shift: z.enum(['General', 'Shift A', 'Shift B', 'Shift C']).default('General'),
  chemicalId: z.number().int().positive().nullable().optional(),
  chemicalName: z.string().min(2).max(140),
  chemicalCategory: z.enum(['coagulants', 'flocculants', 'ph_adjustment', 'disinfectants', 'other']),
  purpose: z.string().min(2).max(200),
  quantityConsumed: z.number().nonnegative(),
  unit: z.enum(['kg', 'g', 'tonnes', 'L', 'mL', 'm3', 'kL']),
  activeConcentrationPct: z.number().positive().max(100).nullable().optional(),
  densityKgM3: z.number().positive().nullable().optional(),
  densityVerificationStatus: z.enum(['confirmed', 'unverified', 'not_applicable']).default('not_applicable'),
  densitySourceRef: z.string().nullable().optional(),
  stockOpeningQty: z.number().nonnegative().nullable().optional(),
  stockClosingQty: z.number().nonnegative().nullable().optional(),
  stockUnit: z.string().nullable().optional(),
  wastewaterRecordId: z.number().int().positive().nullable().optional(),
  wastewaterTreated: z.number().positive().nullable().optional(),
  wastewaterUnit: z.enum(['L', 'm3', 'kL', 'mL']).nullable().optional(),
  stageId: z.number().int().positive().nullable().optional(),
  stageName: z.string().nullable().optional(),
  streamId: z.number().int().positive().nullable().optional(),
  operatorName: z.string().min(2).default('ETP Shift Engineer'),
  measurementSource: z.enum(['manual_entry', 'instrument_reading', 'calculated_from_inventory']).default('manual_entry'),
  unitPriceInr: z.number().nonnegative().nullable().optional(),
  priceUnit: z.enum(['per_kg', 'per_L', 'per_tonne']).nullable().optional(),
  remarks: z.string().nullable().optional(),
});

export function buildChemicalLogsAnalytics(db: DatabaseSync, plantId: number, filters?: {
  startDate?: string;
  endDate?: string;
  chemicalName?: string;
  category?: string;
  stageId?: number;
}) {
  const clauses = ['dcl.plant_id = ?', 'dcl.is_archived = 0'];
  const params: Array<string | number> = [plantId];

  if (filters?.startDate) {
    clauses.push('dcl.record_date >= ?');
    params.push(filters.startDate);
  }
  if (filters?.endDate) {
    clauses.push('dcl.record_date <= ?');
    params.push(filters.endDate);
  }
  if (filters?.chemicalName) {
    clauses.push('LOWER(dcl.chemical_name) LIKE ?');
    params.push(`%${filters.chemicalName.toLowerCase()}%`);
  }
  if (filters?.category) {
    clauses.push('dcl.chemical_category = ?');
    params.push(filters.category);
  }
  if (filters?.stageId) {
    clauses.push('dcl.stage_id = ?');
    params.push(filters.stageId);
  }

  const rawLogs = db
    .prepare(
      `SELECT dcl.*,
              ts.stage_name as linked_stage_name,
              ss.stream_name as linked_stream_name,
              dwr.wastewater_treated as ww_rec_volume,
              dwr.wastewater_unit as ww_rec_unit,
              dwr.wastewater_mass_kg as ww_rec_mass_kg,
              dwr.wastewater_density_kg_m3 as ww_rec_density,
              dwr.assumed_wastewater_density_kg_m3 as ww_rec_assumed_density
       FROM daily_chemical_logs dcl
       LEFT JOIN treatment_stages ts ON ts.id = dcl.stage_id
       LEFT JOIN sludge_streams ss ON ss.id = dcl.stream_id
       LEFT JOIN daily_wastewater_records dwr ON dwr.id = dcl.wastewater_record_id
       WHERE ${clauses.join(' AND ')}
       ORDER BY dcl.record_date DESC, dcl.id DESC`
    )
    .all(...params) as Array<Record<string, any>>;

  // Fallback daily wastewater map by reporting_period when wastewater_record_id isn't linked directly
  const allWw = db
    .prepare('SELECT * FROM daily_wastewater_records WHERE plant_id = ? AND is_archived = 0 ORDER BY record_date DESC')
    .all(plantId) as Array<Record<string, any>>;
  const wwByDate = new Map<string, Record<string, any>>();
  for (const r of allWw) {
    if (!wwByDate.has(r.reporting_period)) wwByDate.set(r.reporting_period, r);
    if (!wwByDate.has(r.record_date)) wwByDate.set(r.record_date, r);
  }

  const enrichedLogs: Array<Record<string, any> & { stage_display_name: string; doseCalculation: ReturnType<typeof calculateChemicalDoseAndCost> }> = rawLogs.map((row) => {
    const wwMatch = row.wastewater_record_id
      ? null
      : wwByDate.get(row.reporting_period) || wwByDate.get(row.record_date) || null;
    const wwVol = row.wastewater_treated ?? row.ww_rec_volume ?? wwMatch?.wastewater_treated ?? null;
    const wwUnit = row.wastewater_unit ?? row.ww_rec_unit ?? wwMatch?.wastewater_unit ?? 'L';
    const wwMass = row.wastewater_treated == null ? (row.ww_rec_mass_kg ?? wwMatch?.wastewater_mass_kg ?? null) : null;
    const wwDensity =
      row.ww_rec_density ??
      row.ww_rec_assumed_density ??
      wwMatch?.wastewater_density_kg_m3 ??
      wwMatch?.assumed_wastewater_density_kg_m3 ??
      null;
    const wwDensityIsAssumed =
      (row.ww_rec_density == null && row.ww_rec_assumed_density != null) ||
      (wwMatch != null && wwMatch.wastewater_density_kg_m3 == null && wwMatch.assumed_wastewater_density_kg_m3 != null);

    const calc = calculateChemicalDoseAndCost({
      recordId: row.id,
      chemicalName: row.chemical_name,
      quantityConsumed: row.quantity_consumed,
      unit: row.unit,
      activeConcentrationPct: row.active_concentration_pct,
      densityKgM3: row.density_kg_m3,
      densityVerificationStatus: row.density_verification_status,
      wastewaterVolume: wwVol,
      wastewaterUnit: wwUnit,
      wastewaterMassKg: wwMass,
      wastewaterDensityKgM3: wwDensity,
      wastewaterDensityIsAssumed: wwDensityIsAssumed,
      unitPriceInr: row.unit_price_inr,
      priceUnit: row.price_unit,
    });

    return {
      ...row,
      stage_display_name: String(row.linked_stage_name || row.stage_name || 'Plant-wide / Unassigned'),
      doseCalculation: calc,
    };
  });

  // Per-chemical daily rollup (strictly keeps each chemical separate; wastewater volume counted once per period)
  const dailyChemMap = new Map<
    string,
    {
      date: string;
      chemicalName: string;
      category: string;
      totalMassKg: number;
      hasMass: boolean;
      totalVolumeL: number;
      hasVolume: boolean;
      totalActiveMassKg: number;
      allHaveActivePct: boolean;
      totalCostInr: number;
      hasCost: boolean;
      logCount: number;
      periodWastewaterMap: Map<string, number>;
      unverifiedVolumeOnlyCount: number;
    }
  >();

  // Daily plant rollup (sums mass/volume/cost across chemicals as "Combined chemical mass consumption", NEVER averaging doses)
  const dailyMap = new Map<
    string,
    {
      date: string;
      combinedChemicalMassKg: number;
      totalMassKg: number;
      massLogCount: number;
      totalVolumeL: number;
      volumeLogCount: number;
      totalCostInr: number;
      pricedLogCount: number;
      periodWastewaterMap: Map<string, number>;
      calculableDoseCount: number;
      chemicalsSeen: Set<string>;
    }
  >();

  const chemicalMap = new Map<
    string,
    {
      chemicalName: string;
      category: string;
      totalMassKg: number;
      totalVolumeL: number;
      totalActiveMassKg: number;
      pairedMassKg: number;
      pairedActiveMassKg: number;
      allPairedHaveActivePct: boolean;
      pairedPeriods: Map<string, number>;
      totalCostInr: number;
      logCount: number;
      unverifiedVolumeCount: number;
      missingFlowCount: number;
    }
  >();

  const monthlyMap = new Map<
    string,
    { month: string; totalMassKg: number; totalVolumeL: number; totalCostInr: number; logCount: number }
  >();

  for (const log of enrichedLogs) {
    const calc = log.doseCalculation;
    const date = String(log.record_date);
    const periodKey = String(log.reporting_period || log.record_date);
    const month = date.slice(0, 7);

    // 1. Per-day overall consumption rollup
    if (!dailyMap.has(date)) {
      dailyMap.set(date, {
        date,
        combinedChemicalMassKg: 0,
        totalMassKg: 0,
        massLogCount: 0,
        totalVolumeL: 0,
        volumeLogCount: 0,
        totalCostInr: 0,
        pricedLogCount: 0,
        periodWastewaterMap: new Map<string, number>(),
        calculableDoseCount: 0,
        chemicalsSeen: new Set<string>(),
      });
    }
    const dEntry = dailyMap.get(date)!;
    dEntry.chemicalsSeen.add(String(log.chemical_name));
    if (calc.chemicalMassKg !== null) {
      dEntry.combinedChemicalMassKg = roundDecimal(dEntry.combinedChemicalMassKg + calc.chemicalMassKg, 4);
      dEntry.totalMassKg = dEntry.combinedChemicalMassKg;
      dEntry.massLogCount += 1;
    }
    if (calc.chemicalVolumeL !== null) {
      dEntry.totalVolumeL = roundDecimal(dEntry.totalVolumeL + calc.chemicalVolumeL, 3);
      dEntry.volumeLogCount += 1;
    }
    if (calc.totalCostInr !== null) {
      dEntry.totalCostInr = roundDecimal(dEntry.totalCostInr + calc.totalCostInr, 2);
      dEntry.pricedLogCount += 1;
    }
    if (calc.wastewaterVolumeM3 !== null && !dEntry.periodWastewaterMap.has(periodKey)) {
      dEntry.periodWastewaterMap.set(periodKey, calc.wastewaterVolumeM3);
    }
    if (calc.productDoseMgL !== null) {
      dEntry.calculableDoseCount += 1;
    }

    // 2. Per-day per-chemical rollup
    const dailyChemKey = `${date}__${log.chemical_name}__${log.chemical_category}`;
    if (!dailyChemMap.has(dailyChemKey)) {
      dailyChemMap.set(dailyChemKey, {
        date,
        chemicalName: String(log.chemical_name),
        category: String(log.chemical_category),
        totalMassKg: 0,
        hasMass: false,
        totalVolumeL: 0,
        hasVolume: false,
        totalActiveMassKg: 0,
        allHaveActivePct: true,
        totalCostInr: 0,
        hasCost: false,
        logCount: 0,
        periodWastewaterMap: new Map<string, number>(),
        unverifiedVolumeOnlyCount: 0,
      });
    }
    const dcEntry = dailyChemMap.get(dailyChemKey)!;
    dcEntry.logCount += 1;
    if (calc.chemicalMassKg !== null) {
      dcEntry.totalMassKg = roundDecimal(dcEntry.totalMassKg + calc.chemicalMassKg, 4);
      dcEntry.hasMass = true;
    } else if (calc.chemicalVolumeL !== null) {
      dcEntry.unverifiedVolumeOnlyCount += 1;
    }
    if (calc.chemicalVolumeL !== null) {
      dcEntry.totalVolumeL = roundDecimal(dcEntry.totalVolumeL + calc.chemicalVolumeL, 3);
      dcEntry.hasVolume = true;
    }
    if (calc.activeMassKg !== null) {
      dcEntry.totalActiveMassKg = roundDecimal(dcEntry.totalActiveMassKg + calc.activeMassKg, 4);
    } else if (calc.chemicalMassKg !== null) {
      dcEntry.allHaveActivePct = false;
    }
    if (calc.totalCostInr !== null) {
      dcEntry.totalCostInr = roundDecimal(dcEntry.totalCostInr + calc.totalCostInr, 2);
      dcEntry.hasCost = true;
    }
    if (calc.wastewaterVolumeM3 !== null && !dcEntry.periodWastewaterMap.has(periodKey)) {
      dcEntry.periodWastewaterMap.set(periodKey, calc.wastewaterVolumeM3);
    }

    // 3. Per-chemical comparison rollup
    const chemKey = `${log.chemical_name}__${log.chemical_category}`;
    if (!chemicalMap.has(chemKey)) {
      chemicalMap.set(chemKey, {
        chemicalName: String(log.chemical_name),
        category: String(log.chemical_category),
        totalMassKg: 0,
        totalVolumeL: 0,
        totalActiveMassKg: 0,
        pairedMassKg: 0,
        pairedActiveMassKg: 0,
        allPairedHaveActivePct: true,
        pairedPeriods: new Map<string, number>(),
        totalCostInr: 0,
        logCount: 0,
        unverifiedVolumeCount: 0,
        missingFlowCount: 0,
      });
    }
    const cEntry = chemicalMap.get(chemKey)!;
    cEntry.logCount += 1;
    if (calc.chemicalMassKg !== null) cEntry.totalMassKg = roundDecimal(cEntry.totalMassKg + calc.chemicalMassKg, 4);
    if (calc.chemicalVolumeL !== null) cEntry.totalVolumeL = roundDecimal(cEntry.totalVolumeL + calc.chemicalVolumeL, 3);
    if (calc.activeMassKg !== null) cEntry.totalActiveMassKg = roundDecimal(cEntry.totalActiveMassKg + calc.activeMassKg, 4);
    if (calc.totalCostInr !== null) cEntry.totalCostInr = roundDecimal(cEntry.totalCostInr + calc.totalCostInr, 2);

    if (calc.chemicalMassKg !== null && calc.wastewaterVolumeM3 !== null && calc.wastewaterVolumeM3 > 0) {
      cEntry.pairedMassKg = roundDecimal(cEntry.pairedMassKg + calc.chemicalMassKg, 4);
      if (!cEntry.pairedPeriods.has(periodKey)) {
        cEntry.pairedPeriods.set(periodKey, calc.wastewaterVolumeM3);
      }
      if (calc.activeMassKg !== null) {
        cEntry.pairedActiveMassKg = roundDecimal(cEntry.pairedActiveMassKg + calc.activeMassKg, 4);
      } else {
        cEntry.allPairedHaveActivePct = false;
      }
    } else if (calc.chemicalMassKg === null) {
      cEntry.unverifiedVolumeCount += 1;
    } else if (calc.wastewaterVolumeM3 === null) {
      cEntry.missingFlowCount += 1;
    }

    // 4. Monthly totals
    if (!monthlyMap.has(month)) {
      monthlyMap.set(month, { month, totalMassKg: 0, totalVolumeL: 0, totalCostInr: 0, logCount: 0 });
    }
    const mEntry = monthlyMap.get(month)!;
    mEntry.logCount += 1;
    if (calc.chemicalMassKg !== null) mEntry.totalMassKg = roundDecimal(mEntry.totalMassKg + calc.chemicalMassKg, 3);
    if (calc.chemicalVolumeL !== null) mEntry.totalVolumeL = roundDecimal(mEntry.totalVolumeL + calc.chemicalVolumeL, 3);
    if (calc.totalCostInr !== null) mEntry.totalCostInr = roundDecimal(mEntry.totalCostInr + calc.totalCostInr, 2);
  }

  const dailyChemicalDoses = Array.from(dailyChemMap.values())
    .map((dc) => {
      const uniqueWwM3 =
        dc.periodWastewaterMap.size > 0
          ? roundDecimal(Array.from(dc.periodWastewaterMap.values()).reduce((a, b) => a + b, 0), 4)
          : null;
      const productDoseMgL =
        dc.hasMass && uniqueWwM3 !== null && uniqueWwM3 > 0
          ? roundDecimal((dc.totalMassKg * 1000) / uniqueWwM3, 3)
          : null;
      const activeDoseMgL =
        productDoseMgL !== null && dc.allHaveActivePct && dc.totalActiveMassKg > 0
          ? roundDecimal((dc.totalActiveMassKg * 1000) / uniqueWwM3!, 3)
          : null;
      const consumptionKgPerM3 =
        dc.hasMass && uniqueWwM3 !== null && uniqueWwM3 > 0
          ? roundDecimal(dc.totalMassKg / uniqueWwM3, 4)
          : null;
      const consumptionLPerM3 =
        dc.hasVolume && uniqueWwM3 !== null && uniqueWwM3 > 0
          ? roundDecimal(dc.totalVolumeL / uniqueWwM3, 4)
          : null;

      let calculationStatus: 'confirmed' | 'unavailable_missing_flow' | 'unavailable_unverified_density' = 'confirmed';
      let statusMessage =
        activeDoseMgL !== null
          ? `Product dose: ${productDoseMgL} mg/L · Active dose: ${activeDoseMgL} mg/L`
          : `Product dose: ${productDoseMgL} mg/L`;
      if (!dc.hasMass && dc.unverifiedVolumeOnlyCount > 0) {
        calculationStatus = 'unavailable_unverified_density';
        statusMessage = 'Mass-based dose unavailable — verified chemical density required for liquid volume.';
      } else if (uniqueWwM3 === null || uniqueWwM3 <= 0) {
        calculationStatus = 'unavailable_missing_flow';
        statusMessage = 'Dose unavailable — matching wastewater flow data is missing.';
      }

      return {
        date: dc.date,
        chemicalName: dc.chemicalName,
        category: dc.category,
        totalMassKg: dc.hasMass ? dc.totalMassKg : null,
        totalVolumeL: dc.hasVolume ? dc.totalVolumeL : null,
        totalActiveMassKg: dc.allHaveActivePct && dc.hasMass && dc.totalActiveMassKg > 0 ? dc.totalActiveMassKg : null,
        wastewaterVolumeM3: uniqueWwM3,
        productDoseMgL,
        activeDoseMgL,
        consumptionKgPerM3,
        consumptionLPerM3,
        totalCostInr: dc.hasCost ? dc.totalCostInr : null,
        logCount: dc.logCount,
        calculationStatus,
        statusMessage,
      };
    })
    .sort((a, b) => a.date.localeCompare(b.date) || a.chemicalName.localeCompare(b.chemicalName));

  const dailySummary = Array.from(dailyMap.values())
    .map((d) => {
      const uniqueWwM3 =
        d.periodWastewaterMap.size > 0
          ? roundDecimal(Array.from(d.periodWastewaterMap.values()).reduce((a, b) => a + b, 0), 4)
          : null;
      const chemicalDoses = dailyChemicalDoses.filter((dc) => dc.date === d.date);
      return {
        date: d.date,
        combinedChemicalMassKg: d.combinedChemicalMassKg,
        combinedMassLabel: 'Combined chemical mass consumption',
        totalMassKg: d.totalMassKg,
        massLogCount: d.massLogCount,
        totalVolumeL: d.totalVolumeL,
        volumeLogCount: d.volumeLogCount,
        totalCostInr: d.totalCostInr,
        pricedLogCount: d.pricedLogCount,
        wastewaterVolumeM3: uniqueWwM3,
        chemicalCount: d.chemicalsSeen.size,
        calculableDoseCount: d.calculableDoseCount,
        chemicalDoses,
      };
    })
    .sort((a, b) => a.date.localeCompare(b.date));

  const chemicalComparison = Array.from(chemicalMap.values()).map((c) => {
    const pairedWastewaterM3 =
      c.pairedPeriods.size > 0
        ? roundDecimal(Array.from(c.pairedPeriods.values()).reduce((a, b) => a + b, 0), 4)
        : null;
    const weightedProductDoseMgL =
      pairedWastewaterM3 !== null && pairedWastewaterM3 > 0 && c.pairedMassKg > 0
        ? roundDecimal((c.pairedMassKg * 1000) / pairedWastewaterM3, 3)
        : null;
    const weightedActiveDoseMgL =
      weightedProductDoseMgL !== null && c.allPairedHaveActivePct && c.pairedActiveMassKg > 0
        ? roundDecimal((c.pairedActiveMassKg * 1000) / pairedWastewaterM3!, 3)
        : null;

    const calculationStatus =
      weightedProductDoseMgL !== null
        ? 'confirmed'
        : c.unverifiedVolumeCount > 0 && c.pairedMassKg === 0
        ? 'unavailable_unverified_density'
        : 'unavailable_missing_flow';

    return {
      chemicalName: c.chemicalName,
      category: c.category,
      totalMassKg: c.totalMassKg,
      totalVolumeL: c.totalVolumeL,
      totalActiveMassKg: c.totalActiveMassKg > 0 ? c.totalActiveMassKg : null,
      totalCostInr: c.totalCostInr,
      logCount: c.logCount,
      pairedWastewaterM3,
      weightedProductDoseMgL,
      weightedActiveDoseMgL,
      avgProductDoseMgL: weightedProductDoseMgL,
      calculationStatus,
    };
  });
  const monthlyTrends = Array.from(monthlyMap.values()).sort((a, b) => a.month.localeCompare(b.month));

  // Weekly trends (ISO week key YYYY-Wxx)
  const weeklyMap = new Map<
    string,
    { week: string; totalMassKg: number; totalVolumeL: number; totalCostInr: number; logCount: number }
  >();
  for (const dEntry of dailySummary) {
    const dt = new Date(`${dEntry.date}T00:00:00Z`);
    const jan1 = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1));
    const dayOfYear = Math.floor((dt.getTime() - jan1.getTime()) / 86_400_000) + 1;
    const wk = String(Math.ceil(dayOfYear / 7)).padStart(2, '0');
    const wkKey = `${dt.getUTCFullYear()}-W${wk}`;
    if (!weeklyMap.has(wkKey)) {
      weeklyMap.set(wkKey, { week: wkKey, totalMassKg: 0, totalVolumeL: 0, totalCostInr: 0, logCount: 0 });
    }
    const wEntry = weeklyMap.get(wkKey)!;
    wEntry.totalMassKg = roundDecimal(wEntry.totalMassKg + dEntry.combinedChemicalMassKg, 3);
    wEntry.totalVolumeL = roundDecimal(wEntry.totalVolumeL + dEntry.totalVolumeL, 3);
    wEntry.totalCostInr = roundDecimal(wEntry.totalCostInr + dEntry.totalCostInr, 2);
    wEntry.logCount += dEntry.massLogCount + dEntry.volumeLogCount;
  }
  const weeklyTrends = Array.from(weeklyMap.values()).sort((a, b) => a.week.localeCompare(b.week));

  // Correlation with sludge generation intensity (explicit non-causation observation; NEVER cross-chemical averages)
  const sludgeEvents = db
    .prepare('SELECT * FROM sludge_events WHERE plant_id = ? AND is_archived = 0')
    .all(plantId) as Array<Record<string, any>>;

  const isSingleChemicalScope = chemicalComparison.length === 1;
  const missingDataNotes: string[] = [];

  const trendComparisonPoints = dailySummary.map((d) => {
    const wwRow = wwByDate.get(d.date);
    let wetIntensity: number | null = null;
    const dryIntensity: number | null = null;
    if (wwRow) {
      const effDensity = wwRow.wastewater_density_kg_m3 ?? wwRow.assumed_wastewater_density_kg_m3 ?? null;
      const wetCalc = calculateWetSludgeVolumeIntensity({
        sludgeEvents: sludgeEvents.map((e) => ({
          id: e.id,
          quantity: e.quantity,
          unit: e.unit,
          eventType: e.event_type,
          verificationStatus: e.verification_status,
          reportingPeriod: e.reporting_period,
        })),
        wastewaterVolume: wwRow.wastewater_treated ?? null,
        wastewaterUnit: wwRow.wastewater_unit,
        wastewaterMassKg: wwRow.wastewater_mass_kg ?? null,
        wastewaterDensityKgM3: effDensity,
        wastewaterDensityIsAssumed: wwRow.wastewater_density_kg_m3 == null && wwRow.assumed_wastewater_density_kg_m3 != null,
        reportingPeriod: wwRow.reporting_period,
        includeProvisional: true,
      });
      wetIntensity = wetCalc.outputValue;
    }

    if (d.wastewaterVolumeM3 === null) {
      missingDataNotes.push(`${d.date}: Matching wastewater flow data is missing — chemical dose withheld.`);
    } else if (wetIntensity === null) {
      missingDataNotes.push(`${d.date}: Wet sludge generation intensity unavailable for comparison.`);
    }

    const singleChemDose = isSingleChemicalScope ? d.chemicalDoses[0]?.productDoseMgL ?? null : null;
    const singleChemKgPerM3 = isSingleChemicalScope ? d.chemicalDoses[0]?.consumptionKgPerM3 ?? null : null;

    return {
      date: d.date,
      combinedChemicalMassKg: d.combinedChemicalMassKg,
      perChemicalDoses: d.chemicalDoses.map((cd) => ({
        chemicalName: cd.chemicalName,
        productDoseMgL: cd.productDoseMgL,
        activeDoseMgL: cd.activeDoseMgL,
      })),
      productDoseMgL: singleChemDose,
      chemicalKgPerM3: singleChemKgPerM3,
      wetSludgeIntensityM3M3: wetIntensity,
      drySolidsIntensityKgM3: dryIntensity,
    };
  });

  const correlation = computeChemicalSludgeAssociation(trendComparisonPoints);

  return {
    logs: enrichedLogs,
    dailyChemicalDoses,
    dailySummary,
    weeklyTrends,
    monthlyTrends,
    chemicalComparison,
    trendComparisonPoints,
    missingDataNotes,
    isSingleChemicalScope,
    correlation,
  };
}

export function createChemicalsRouter(db: DatabaseSync): Router {
  const router = Router();

  router.get(
    '/chemicals/catalog',
    apiHandler((req, res) => {
      const plantId = parseIntParam(req.query.plantId as string | undefined, 1);
      const chemicals = db
        .prepare(
          `SELECT cc.*, ts.stage_name as default_stage_name
           FROM chemical_catalog cc
           LEFT JOIN treatment_stages ts ON ts.id = cc.default_stage_id
           WHERE cc.plant_id = ?
           ORDER BY cc.is_active DESC, cc.chemical_name ASC`
        )
        .all(plantId);
      res.json({ chemicals });
    })
  );

  router.post(
    '/chemicals/catalog',
    apiHandler((req, res) => {
      const body = validateBody(chemicalCatalogSchema, req.body);
      assertPlantExists(db, body.plantId);
      assertSamePlant(db, 'treatment_stages', body.defaultStageId, body.plantId, 'Default treatment stage');

      if (body.densityKgM3 != null && body.densityVerificationStatus === 'confirmed' && (!body.densitySourceRef || body.densitySourceRef.trim().length < 2)) {
        res.status(400).json({ error: 'Confirmed chemical density requires a density source reference (e.g. COA / MSDS).' });
        return;
      }

      const now = new Date().toISOString();
      const ins = db
        .prepare(
          `INSERT INTO chemical_catalog (
            plant_id, chemical_code, chemical_name, category, purpose, default_unit, physical_form,
            active_concentration_pct, density_kg_m3, density_verification_status, density_source_ref,
            default_stage_id, unit_price_inr, price_unit, is_active, notes, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          body.plantId,
          body.chemicalCode,
          body.chemicalName,
          body.category,
          body.purpose,
          body.defaultUnit,
          body.physicalForm,
          body.activeConcentrationPct ?? null,
          body.densityKgM3 ?? null,
          body.densityVerificationStatus,
          body.densitySourceRef ?? null,
          body.defaultStageId ?? null,
          body.unitPriceInr ?? null,
          body.priceUnit ?? null,
          body.isActive ? 1 : 0,
          body.notes ?? null,
          now,
          now
        );
      const id = Number(ins.lastInsertRowid);
      const chemical = db.prepare('SELECT * FROM chemical_catalog WHERE id = ?').get(id);
      writeAuditLog(db, {
        recordType: 'chemical_catalog',
        recordId: id,
        action: 'create',
        newValue: chemical,
        operatorName: body.operatorName,
        reason: `Configured plant chemical ${body.chemicalName}`,
      });
      res.status(201).json({ chemical });
    })
  );

  router.put(
    '/chemicals/catalog/:id',
    apiHandler((req, res) => {
      const id = parseIntParam(req.params.id, 0);
      const existing = db.prepare('SELECT * FROM chemical_catalog WHERE id = ?').get(id) as Record<string, any> | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Chemical catalog item not found' });
        return;
      }
      const body = validateBody(chemicalCatalogSchema.partial(), req.body);
      if (body.defaultStageId !== undefined) {
        assertSamePlant(db, 'treatment_stages', body.defaultStageId, Number(existing.plant_id), 'Default treatment stage');
      }
      const now = new Date().toISOString();
      db.prepare(
        `UPDATE chemical_catalog SET
          chemical_name = COALESCE(?, chemical_name),
          category = COALESCE(?, category),
          purpose = COALESCE(?, purpose),
          default_unit = COALESCE(?, default_unit),
          physical_form = COALESCE(?, physical_form),
          active_concentration_pct = ?,
          density_kg_m3 = ?,
          density_verification_status = COALESCE(?, density_verification_status),
          density_source_ref = ?,
          default_stage_id = ?,
          unit_price_inr = ?,
          price_unit = ?,
          is_active = COALESCE(?, is_active),
          notes = COALESCE(?, notes),
          updated_at = ?
         WHERE id = ?`
      ).run(
        body.chemicalName ?? null,
        body.category ?? null,
        body.purpose ?? null,
        body.defaultUnit ?? null,
        body.physicalForm ?? null,
        body.activeConcentrationPct !== undefined ? body.activeConcentrationPct : existing.active_concentration_pct,
        body.densityKgM3 !== undefined ? body.densityKgM3 : existing.density_kg_m3,
        body.densityVerificationStatus ?? null,
        body.densitySourceRef !== undefined ? body.densitySourceRef : existing.density_source_ref,
        body.defaultStageId !== undefined ? body.defaultStageId : existing.default_stage_id,
        body.unitPriceInr !== undefined ? body.unitPriceInr : existing.unit_price_inr,
        body.priceUnit !== undefined ? body.priceUnit : existing.price_unit,
        body.isActive !== undefined ? (body.isActive ? 1 : 0) : null,
        body.notes ?? null,
        now,
        id
      );
      const updated = db.prepare('SELECT * FROM chemical_catalog WHERE id = ?').get(id);
      writeAuditLog(db, {
        recordType: 'chemical_catalog',
        recordId: id,
        action: 'update',
        previousValue: existing,
        newValue: updated,
        operatorName: body.operatorName || 'ETP Shift Engineer',
        reason: 'Updated plant chemical configuration',
      });
      res.json({ chemical: updated });
    })
  );

  router.get(
    '/chemicals/logs',
    apiHandler((req, res) => {
      const plantId = parseIntParam(req.query.plantId as string | undefined, 1);
      const stageIdParam = req.query.stageId ? parseIntParam(req.query.stageId as string, 0) : undefined;
      const result = buildChemicalLogsAnalytics(db, plantId, {
        startDate: req.query.startDate ? String(req.query.startDate) : undefined,
        endDate: req.query.endDate ? String(req.query.endDate) : undefined,
        chemicalName: req.query.chemicalName ? String(req.query.chemicalName) : undefined,
        category: req.query.category ? String(req.query.category) : undefined,
        stageId: stageIdParam && stageIdParam > 0 ? stageIdParam : undefined,
      });
      res.json(result);
    })
  );

  router.post(
    '/chemicals/logs',
    apiHandler((req, res) => {
      const body = validateBody(chemicalLogSchema, req.body);
      assertPlantExists(db, body.plantId);
      assertSamePlant(db, 'chemical_catalog', body.chemicalId, body.plantId, 'Chemical catalog item');
      assertSamePlant(db, 'treatment_stages', body.stageId, body.plantId, 'Treatment stage');
      assertSamePlant(db, 'sludge_streams', body.streamId, body.plantId, 'Sludge stream');
      assertSamePlant(db, 'daily_wastewater_records', body.wastewaterRecordId, body.plantId, 'Daily wastewater record');

      const reportingPeriod = body.reportingPeriod || body.recordDate;
      let linkedWw: Record<string, any> | undefined;
      if (body.wastewaterRecordId) {
        linkedWw = db.prepare('SELECT * FROM daily_wastewater_records WHERE id = ?').get(body.wastewaterRecordId) as
          | Record<string, any>
          | undefined;
        if (
          linkedWw &&
          linkedWw.reporting_period !== reportingPeriod &&
          linkedWw.record_date !== body.recordDate
        ) {
          res.status(400).json({
            error: `Cross-period mismatch: linked wastewater record (${linkedWw.reporting_period}) does not match chemical log date/period (${reportingPeriod}).`,
          });
          return;
        }
      } else if (body.wastewaterTreated == null) {
        linkedWw = db
          .prepare(
            'SELECT * FROM daily_wastewater_records WHERE plant_id = ? AND is_archived = 0 AND (reporting_period = ? OR record_date = ?) ORDER BY id DESC LIMIT 1'
          )
          .get(body.plantId, reportingPeriod, body.recordDate) as Record<string, any> | undefined;
      }

      const doseCalc = calculateChemicalDoseAndCost({
        chemicalName: body.chemicalName,
        quantityConsumed: body.quantityConsumed,
        unit: body.unit,
        activeConcentrationPct: body.activeConcentrationPct ?? null,
        densityKgM3: body.densityKgM3 ?? null,
        densityVerificationStatus: body.densityVerificationStatus,
        wastewaterVolume: body.wastewaterTreated ?? linkedWw?.wastewater_treated ?? null,
        wastewaterUnit: body.wastewaterUnit ?? linkedWw?.wastewater_unit ?? 'L',
        wastewaterMassKg: body.wastewaterTreated == null ? linkedWw?.wastewater_mass_kg ?? null : null,
        wastewaterDensityKgM3:
          body.wastewaterTreated == null
            ? linkedWw?.wastewater_density_kg_m3 ?? linkedWw?.assumed_wastewater_density_kg_m3 ?? null
            : null,
        wastewaterDensityIsAssumed:
          body.wastewaterTreated == null &&
          linkedWw != null &&
          linkedWw.wastewater_density_kg_m3 == null &&
          linkedWw.assumed_wastewater_density_kg_m3 != null,
        unitPriceInr: body.unitPriceInr ?? null,
        priceUnit: body.priceUnit ?? null,
      });

      const now = new Date().toISOString();
      const ins = db
        .prepare(
          `INSERT INTO daily_chemical_logs (
            plant_id, record_date, reporting_period, shift, chemical_id, chemical_name, chemical_category, purpose,
            quantity_consumed, unit, active_concentration_pct, density_kg_m3, density_verification_status, density_source_ref,
            stock_opening_qty, stock_closing_qty, stock_unit, wastewater_record_id, wastewater_treated, wastewater_unit,
            stage_id, stage_name, stream_id, operator_name, measurement_source, unit_price_inr, price_unit, total_cost_inr,
            remarks, is_archived, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
        )
        .run(
          body.plantId,
          body.recordDate,
          reportingPeriod,
          body.shift,
          body.chemicalId ?? null,
          body.chemicalName,
          body.chemicalCategory,
          body.purpose,
          body.quantityConsumed,
          body.unit,
          body.activeConcentrationPct ?? null,
          body.densityKgM3 ?? null,
          body.densityVerificationStatus,
          body.densitySourceRef ?? null,
          body.stockOpeningQty ?? null,
          body.stockClosingQty ?? null,
          body.stockUnit ?? null,
          body.wastewaterRecordId ?? linkedWw?.id ?? null,
          body.wastewaterTreated ?? null,
          body.wastewaterUnit ?? null,
          body.stageId ?? null,
          body.stageName ?? null,
          body.streamId ?? null,
          body.operatorName,
          body.measurementSource,
          body.unitPriceInr ?? null,
          body.priceUnit ?? null,
          doseCalc.totalCostInr,
          body.remarks ?? null,
          now,
          now
        );
      const id = Number(ins.lastInsertRowid);
      const created = db.prepare('SELECT * FROM daily_chemical_logs WHERE id = ?').get(id);
      writeAuditLog(db, {
        recordType: 'daily_chemical_log',
        recordId: id,
        action: 'create',
        newValue: created,
        operatorName: body.operatorName,
        reason: `Logged daily chemical consumption (${body.chemicalName}: ${body.quantityConsumed} ${body.unit})`,
      });
      res.status(201).json({ log: created, doseCalculation: doseCalc });
    })
  );

  router.put(
    '/chemicals/logs/:id',
    apiHandler((req, res) => {
      const id = parseIntParam(req.params.id, 0);
      const existing = db.prepare('SELECT * FROM daily_chemical_logs WHERE id = ?').get(id) as Record<string, any> | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Chemical consumption log not found' });
        return;
      }
      const body = validateBody(chemicalLogSchema.partial(), req.body);
      const plantId = Number(existing.plant_id);
      if (body.stageId !== undefined) assertSamePlant(db, 'treatment_stages', body.stageId, plantId, 'Treatment stage');
      if (body.streamId !== undefined) assertSamePlant(db, 'sludge_streams', body.streamId, plantId, 'Sludge stream');
      if (body.chemicalId !== undefined) assertSamePlant(db, 'chemical_catalog', body.chemicalId, plantId, 'Chemical catalog');
      if (body.wastewaterRecordId !== undefined) {
        assertSamePlant(db, 'daily_wastewater_records', body.wastewaterRecordId, plantId, 'Daily wastewater record');
      }

      const nextRecordDate = body.recordDate ?? existing.record_date;
      const nextPeriod = body.reportingPeriod ?? existing.reporting_period;
      const nextChemName = body.chemicalName ?? existing.chemical_name;
      const nextQty = body.quantityConsumed ?? existing.quantity_consumed;
      const nextUnit = body.unit ?? existing.unit;
      const nextActivePct =
        body.activeConcentrationPct !== undefined ? body.activeConcentrationPct : existing.active_concentration_pct;
      const nextDensity = body.densityKgM3 !== undefined ? body.densityKgM3 : existing.density_kg_m3;
      const nextDensityStatus = body.densityVerificationStatus ?? existing.density_verification_status;
      const nextWwTreated = body.wastewaterTreated !== undefined ? body.wastewaterTreated : existing.wastewater_treated;
      const nextWwUnit = body.wastewaterUnit !== undefined ? body.wastewaterUnit : existing.wastewater_unit;
      const nextWwRecId = body.wastewaterRecordId !== undefined ? body.wastewaterRecordId : existing.wastewater_record_id;
      const nextUnitPrice = body.unitPriceInr !== undefined ? body.unitPriceInr : existing.unit_price_inr;
      const nextPriceUnit = body.priceUnit !== undefined ? body.priceUnit : existing.price_unit;

      const linkedWw = nextWwRecId
        ? (db.prepare('SELECT * FROM daily_wastewater_records WHERE id = ?').get(nextWwRecId) as Record<string, any> | undefined)
        : undefined;

      if (
        linkedWw &&
        linkedWw.reporting_period !== nextPeriod &&
        linkedWw.record_date !== nextRecordDate
      ) {
        res.status(400).json({
          error: `Cross-period mismatch: linked wastewater record (${linkedWw.reporting_period}) does not match chemical log date/period (${nextPeriod}).`,
        });
        return;
      }

      const doseCalc = calculateChemicalDoseAndCost({
        recordId: id,
        chemicalName: nextChemName,
        quantityConsumed: nextQty,
        unit: nextUnit,
        activeConcentrationPct: nextActivePct,
        densityKgM3: nextDensity,
        densityVerificationStatus: nextDensityStatus,
        wastewaterVolume: nextWwTreated ?? linkedWw?.wastewater_treated ?? null,
        wastewaterUnit: nextWwUnit ?? linkedWw?.wastewater_unit ?? 'L',
        wastewaterMassKg: nextWwTreated == null ? linkedWw?.wastewater_mass_kg ?? null : null,
        wastewaterDensityKgM3:
          nextWwTreated == null ? linkedWw?.wastewater_density_kg_m3 ?? linkedWw?.assumed_wastewater_density_kg_m3 ?? null : null,
        wastewaterDensityIsAssumed:
          nextWwTreated == null &&
          linkedWw != null &&
          linkedWw.wastewater_density_kg_m3 == null &&
          linkedWw.assumed_wastewater_density_kg_m3 != null,
        unitPriceInr: nextUnitPrice,
        priceUnit: nextPriceUnit,
      });

      const now = new Date().toISOString();
      db.prepare(
        `UPDATE daily_chemical_logs SET
          record_date = ?, reporting_period = ?, shift = COALESCE(?, shift),
          chemical_id = ?, chemical_name = ?, chemical_category = COALESCE(?, chemical_category),
          purpose = COALESCE(?, purpose), quantity_consumed = ?, unit = ?,
          active_concentration_pct = ?, density_kg_m3 = ?, density_verification_status = ?,
          density_source_ref = ?, stock_opening_qty = ?, stock_closing_qty = ?, stock_unit = ?,
          wastewater_record_id = ?, wastewater_treated = ?, wastewater_unit = ?,
          stage_id = ?, stage_name = ?, stream_id = ?,
          operator_name = COALESCE(?, operator_name), measurement_source = COALESCE(?, measurement_source),
          unit_price_inr = ?, price_unit = ?, total_cost_inr = ?, remarks = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        nextRecordDate,
        nextPeriod,
        body.shift ?? null,
        body.chemicalId !== undefined ? body.chemicalId : existing.chemical_id,
        nextChemName,
        body.chemicalCategory ?? null,
        body.purpose ?? null,
        nextQty,
        nextUnit,
        nextActivePct,
        nextDensity,
        nextDensityStatus,
        body.densitySourceRef !== undefined ? body.densitySourceRef : existing.density_source_ref,
        body.stockOpeningQty !== undefined ? body.stockOpeningQty : existing.stock_opening_qty,
        body.stockClosingQty !== undefined ? body.stockClosingQty : existing.stock_closing_qty,
        body.stockUnit !== undefined ? body.stockUnit : existing.stock_unit,
        nextWwRecId,
        nextWwTreated,
        nextWwUnit,
        body.stageId !== undefined ? body.stageId : existing.stage_id,
        body.stageName !== undefined ? body.stageName : existing.stage_name,
        body.streamId !== undefined ? body.streamId : existing.stream_id,
        body.operatorName ?? null,
        body.measurementSource ?? null,
        nextUnitPrice,
        nextPriceUnit,
        doseCalc.totalCostInr,
        body.remarks !== undefined ? body.remarks : existing.remarks,
        now,
        id
      );

      const updated = db.prepare('SELECT * FROM daily_chemical_logs WHERE id = ?').get(id);
      writeAuditLog(db, {
        recordType: 'daily_chemical_log',
        recordId: id,
        action: 'update',
        previousValue: existing,
        newValue: updated,
        operatorName: body.operatorName || existing.operator_name || 'ETP Shift Engineer',
        reason: 'Updated daily chemical consumption log',
      });
      res.json({ log: updated, doseCalculation: doseCalc });
    })
  );

  router.delete(
    '/chemicals/logs/:id',
    apiHandler((req, res) => {
      const id = parseIntParam(req.params.id, 0);
      const existing = db.prepare('SELECT * FROM daily_chemical_logs WHERE id = ?').get(id) as Record<string, any> | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Chemical consumption log not found' });
        return;
      }
      db.prepare('UPDATE daily_chemical_logs SET is_archived = 1, updated_at = ? WHERE id = ?').run(
        new Date().toISOString(),
        id
      );
      writeAuditLog(db, {
        recordType: 'daily_chemical_log',
        recordId: id,
        action: 'archive',
        previousValue: existing,
        operatorName: 'ETP Shift Engineer',
        reason: 'Archived daily chemical consumption log',
      });
      res.json({ ok: true });
    })
  );

  router.get(
    '/chemicals/reconciliations',
    apiHandler((req, res) => {
      const plantId = parseIntParam(req.query.plantId as string | undefined, 1);
      assertPlantExists(db, plantId);
      const reconciliations = db
        .prepare(
          `SELECT * FROM chemical_inventory_reconciliations
           WHERE plant_id = ?
           ORDER BY reconciliation_date DESC, id DESC`
        )
        .all(plantId);
      res.json({ reconciliations });
    })
  );

  router.post(
    '/chemicals/reconciliations',
    apiHandler((req, res) => {
      const reconSchema = z.object({
        plantId: z.number().int().positive(),
        reconciliationDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        periodStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        periodEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        chemicalId: z.number().int().positive().nullable().optional(),
        chemicalName: z.string().min(2).max(140),
        chemicalCategory: z.enum(['coagulants', 'flocculants', 'ph_adjustment', 'disinfectants', 'other']),
        openingStockQty: z.number().nonnegative().nullable().optional(),
        receiptsQty: z.number().nonnegative().nullable().optional(),
        closingStockQty: z.number().nonnegative().nullable().optional(),
        stockUnit: z.enum(['kg', 'g', 'tonnes', 'L', 'mL', 'm3', 'kL']),
        densityKgM3: z.number().positive().nullable().optional(),
        densityVerificationStatus: z.enum(['confirmed', 'unverified', 'not_applicable']).default('not_applicable'),
        densitySourceRef: z.string().nullable().optional(),
        operatorName: z.string().min(2).default('ETP Storekeeper'),
        operatorRemarks: z.string().nullable().optional(),
      });
      const body = validateBody(reconSchema, req.body);
      assertPlantExists(db, body.plantId);
      assertSamePlant(db, 'chemical_catalog', body.chemicalId, body.plantId, 'Chemical catalog item');
      if (body.periodStart > body.periodEnd) {
        res.status(400).json({ error: 'periodStart cannot be after periodEnd.' });
        return;
      }

      if (!isMassUnit(body.stockUnit) && !isVolumeUnit(body.stockUnit)) {
        res.status(400).json({ error: `Unsupported stock unit ${body.stockUnit}` });
        return;
      }

      const matchingLogs = (
        body.chemicalId
          ? db
              .prepare(
                `SELECT id, quantity_consumed, unit FROM daily_chemical_logs
                 WHERE plant_id = ? AND is_archived = 0
                   AND reporting_period >= ? AND reporting_period <= ?
                   AND record_date >= ? AND record_date <= ?
                   AND chemical_id = ?`
              )
              .all(
                body.plantId,
                body.periodStart,
                body.periodEnd,
                body.periodStart,
                body.periodEnd,
                body.chemicalId
              )
          : db
              .prepare(
                `SELECT id, quantity_consumed, unit FROM daily_chemical_logs
                 WHERE plant_id = ? AND is_archived = 0
                   AND reporting_period >= ? AND reporting_period <= ?
                   AND record_date >= ? AND record_date <= ?
                   AND chemical_id IS NULL
                   AND LOWER(chemical_name) = LOWER(?)
                   AND LOWER(chemical_category) = LOWER(?)`
              )
              .all(
                body.plantId,
                body.periodStart,
                body.periodEnd,
                body.periodStart,
                body.periodEnd,
                body.chemicalName,
                body.chemicalCategory
              )
      ) as Array<{ id: number; quantity_consumed: number; unit: string }>;

      const calc = calculateChemicalReconciliation({
        chemicalName: body.chemicalName,
        openingStockQty: body.openingStockQty ?? null,
        receiptsQty: body.receiptsQty ?? null,
        closingStockQty: body.closingStockQty ?? null,
        stockUnit: body.stockUnit,
        manualLogs: matchingLogs.map((l) => ({
          id: l.id,
          quantity: Number(l.quantity_consumed),
          unit: String(l.unit),
        })),
        densityKgM3: body.densityKgM3 ?? null,
        densityVerificationStatus: body.densityVerificationStatus,
      });

      const now = new Date().toISOString();
      const ins = db
        .prepare(
          `INSERT INTO chemical_inventory_reconciliations (
            plant_id, reconciliation_date, period_start, period_end, chemical_id, chemical_name, chemical_category,
            opening_stock_qty, receipts_qty, closing_stock_qty, stock_unit,
            density_kg_m3, density_verification_status, density_source_ref,
            calculated_consumption_qty, manual_consumption_qty, consumption_unit,
            discrepancy_qty, discrepancy_pct, reconciliation_status, verification_status,
            operator_name, operator_remarks, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_review', ?, ?, ?, ?)`
        )
        .run(
          body.plantId,
          body.reconciliationDate,
          body.periodStart,
          body.periodEnd,
          body.chemicalId ?? null,
          body.chemicalName,
          body.chemicalCategory,
          body.openingStockQty ?? null,
          body.receiptsQty ?? null,
          body.closingStockQty ?? null,
          body.stockUnit,
          body.densityKgM3 ?? null,
          body.densityVerificationStatus,
          body.densitySourceRef ?? null,
          calc.calculatedConsumptionQty,
          calc.manualConsumptionQty,
          body.stockUnit,
          calc.discrepancyQty,
          calc.discrepancyPct,
          calc.reconciliationStatus,
          body.operatorName,
          body.operatorRemarks ?? null,
          now,
          now
        );

      const id = Number(ins.lastInsertRowid);
      const reconciliation = db
        .prepare('SELECT * FROM chemical_inventory_reconciliations WHERE id = ?')
        .get(id);
      writeAuditLog(db, {
        recordType: 'chemical_inventory_reconciliation',
        recordId: id,
        action: 'create',
        newValue: { reconciliation, statusMessage: calc.statusMessage },
        operatorName: body.operatorName,
        reason: `Reconciled ${body.chemicalName} inventory (${body.periodStart} to ${body.periodEnd}): ${calc.reconciliationStatus}`,
      });
      res.status(201).json({ reconciliation, calculation: calc });
    })
  );

  router.put(
    '/chemicals/reconciliations/:id/verify',
    apiHandler((req, res) => {
      const id = parseIntParam(req.params.id, 0);
      const existing = db
        .prepare('SELECT * FROM chemical_inventory_reconciliations WHERE id = ?')
        .get(id) as Record<string, any> | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Chemical inventory reconciliation record not found' });
        return;
      }
      const verifySchema = z.object({
        verificationStatus: z.enum(['verified', 'adjusted']),
        verifiedBy: z.string().min(2),
        operatorRemarks: z.string().min(3),
      });
      const body = validateBody(verifySchema, req.body);
      const now = new Date().toISOString();
      db.prepare(
        `UPDATE chemical_inventory_reconciliations SET
          verification_status = ?,
          verified_by = ?,
          verified_at = ?,
          operator_remarks = ?,
          updated_at = ?
         WHERE id = ?`
      ).run(body.verificationStatus, body.verifiedBy, now, body.operatorRemarks, now, id);
      const updated = db
        .prepare('SELECT * FROM chemical_inventory_reconciliations WHERE id = ?')
        .get(id);
      writeAuditLog(db, {
        recordType: 'chemical_inventory_reconciliation',
        recordId: id,
        action: 'verify',
        previousValue: existing,
        newValue: updated,
        operatorName: body.verifiedBy,
        reason: body.operatorRemarks,
      });
      res.json({ reconciliation: updated });
    })
  );

  return router;
}
