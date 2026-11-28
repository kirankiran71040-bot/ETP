import {
  CalculationInputItem,
  CalculationProvenance,
  DataQualityStatus,
  EngineeringValidationError,
  calculateTechnologyCosts,
  convertMass,
  convertVolume,
  evaluateAuthorisationValidity,
  resolveWastewaterVolumeM3,
  roundDecimal,
} from './engineeringCalculations';

export const ALLOWED_CHEMICAL_MASS_UNITS = ['mg', 'g', 'kg', 'tonne', 'tonnes', 't', 'MT'] as const;
export const ALLOWED_CHEMICAL_VOLUME_UNITS = ['mL', 'ml', 'L', 'l', 'm3', 'm³', 'kL', 'KL'] as const;

export function isMassUnit(unit: string): boolean {
  return (ALLOWED_CHEMICAL_MASS_UNITS as readonly string[]).includes(unit);
}

export function isVolumeUnit(unit: string): boolean {
  return (ALLOWED_CHEMICAL_VOLUME_UNITS as readonly string[]).includes(unit);
}

export function addDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export function diffDaysIso(fromIso: string, toIso: string): number {
  const [fy, fm, fd] = fromIso.split('-').map(Number);
  const [ty, tm, td] = toIso.split('-').map(Number);
  const t1 = Date.UTC(fy, fm - 1, fd);
  const t2 = Date.UTC(ty, tm - 1, td);
  return Math.round((t2 - t1) / 86_400_000);
}

export function getPlantCurrentReportingDate(timezone?: string | null, now: Date = new Date()): string {
  const tz = (timezone && timezone.trim()) || 'Asia/Kolkata';
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
  } catch {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
  }
}

// ============================================================================
// MODULE 1: DAILY CHEMICAL CONSUMPTION & DOSE CALCULATIONS
// ============================================================================

export interface ChemicalDoseResult {
  consumptionBasis: 'mass_based' | 'volume_based' | 'unavailable';
  doseBasisLabel: string;
  doseStatusMessage: string;
  chemicalMassKg: number | null;
  chemicalVolumeL: number | null;
  activeMassKg: number | null;
  wastewaterVolumeM3: number | null;
  wastewaterVolumeL: number | null;
  productDoseMgL: number | null;
  activeDoseMgL: number | null;
  consumptionKgPerM3: number | null;
  consumptionLPerM3: number | null;
  totalCostInr: number | null;
  costWarning: string | null;
  provenance: CalculationProvenance;
}

export function calculateChemicalDoseAndCost(params: {
  recordId?: number | string;
  chemicalName: string;
  quantityConsumed: number | null | undefined;
  unit: string;
  activeConcentrationPct?: number | null;
  densityKgM3?: number | null;
  densityVerificationStatus?: 'confirmed' | 'unverified' | 'not_applicable' | string | null;
  wastewaterVolume?: number | null;
  wastewaterUnit?: string | null;
  wastewaterMassKg?: number | null;
  wastewaterDensityKgM3?: number | null;
  wastewaterDensityIsAssumed?: boolean;
  unitPriceInr?: number | null;
  priceUnit?: string | null;
}): ChemicalDoseResult {
  const now = new Date().toISOString();
  const unit = String(params.unit || '').trim();
  if (!isMassUnit(unit) && !isVolumeUnit(unit)) {
    throw new EngineeringValidationError(
      `Invalid chemical quantity unit "${params.unit}". Allowed mass units: kg, g, tonnes; volume units: L, mL, m3, kL.`
    );
  }

  if (
    params.activeConcentrationPct !== null &&
    params.activeConcentrationPct !== undefined &&
    (params.activeConcentrationPct <= 0 || params.activeConcentrationPct > 100)
  ) {
    throw new EngineeringValidationError('Active ingredient concentration (%) must be > 0 and <= 100.');
  }

  if (params.densityKgM3 !== null && params.densityKgM3 !== undefined && params.densityKgM3 <= 0) {
    throw new EngineeringValidationError('Chemical density (kg/m³) must be greater than zero.');
  }

  const missingInputs: string[] = [];
  const warnings: string[] = [];
  const assumptions: string[] = [];
  const inputs: CalculationInputItem[] = [];

  let chemicalMassKg: number | null = null;
  let chemicalVolumeL: number | null = null;
  let consumptionBasis: 'mass_based' | 'volume_based' | 'unavailable' = 'unavailable';

  if (params.quantityConsumed === null || params.quantityConsumed === undefined) {
    missingInputs.push('Chemical quantity consumed');
  } else if (!Number.isFinite(params.quantityConsumed) || params.quantityConsumed < 0) {
    throw new EngineeringValidationError('Chemical quantity consumed must be finite and cannot be negative.');
  } else if (isMassUnit(unit)) {
    chemicalMassKg = roundDecimal(convertMass(params.quantityConsumed, unit, 'kg'), 6);
    consumptionBasis = 'mass_based';
    inputs.push({
      name: `${params.chemicalName} mass consumed`,
      value: roundDecimal(chemicalMassKg, 4),
      unit: 'kg',
      recordId: params.recordId,
    });
  } else {
    chemicalVolumeL = roundDecimal(convertVolume(params.quantityConsumed, unit, 'L'), 4);
    consumptionBasis = 'volume_based';
    inputs.push({
      name: `${params.chemicalName} liquid volume consumed`,
      value: roundDecimal(chemicalVolumeL, 3),
      unit: 'L',
      recordId: params.recordId,
    });

    if (
      params.densityKgM3 !== null &&
      params.densityKgM3 !== undefined &&
      params.densityVerificationStatus === 'confirmed'
    ) {
      chemicalMassKg = roundDecimal((chemicalVolumeL / 1000) * params.densityKgM3, 6);
      inputs.push({
        name: 'Verified chemical density',
        value: params.densityKgM3,
        unit: 'kg/m³',
      });
      assumptions.push(
        `Liquid volume converted to mass via verified chemical density (${params.densityKgM3} kg/m³); 1 L = 1 kg is never assumed.`
      );
    } else {
      missingInputs.push(
        'Verified chemical density (kg/m³) required to convert liquid chemical volume (L) to mass-based dose (mg/L)'
      );
      warnings.push(
        'Liquid chemical entered in volumetric units without a verified density; 1 L is NOT assumed equal to 1 kg.'
      );
    }
  }

  const wwResolved = resolveWastewaterVolumeM3({
    wastewaterVolume: params.wastewaterVolume,
    wastewaterUnit: params.wastewaterUnit,
    wastewaterMassKg: params.wastewaterMassKg,
    wastewaterDensityKgM3: params.wastewaterDensityKgM3,
    wastewaterDensityIsAssumed: params.wastewaterDensityIsAssumed,
  });

  if (wwResolved.volumeM3 === null) {
    missingInputs.push(...wwResolved.missingInputs);
  } else {
    inputs.push(...wwResolved.inputs);
    assumptions.push(wwResolved.methodNote);
  }

  const wastewaterVolumeM3 = wwResolved.volumeM3 !== null ? roundDecimal(wwResolved.volumeM3, 4) : null;
  const wastewaterVolumeL = wwResolved.volumeM3 !== null ? roundDecimal(wwResolved.volumeM3 * 1000, 2) : null;

  let productDoseMgL: number | null = null;
  let activeDoseMgL: number | null = null;
  let activeMassKg: number | null = null;
  let consumptionKgPerM3: number | null = null;
  let consumptionLPerM3: number | null = null;

  if (chemicalMassKg !== null && wastewaterVolumeL !== null && wastewaterVolumeL > 0 && wastewaterVolumeM3 !== null) {
    productDoseMgL = roundDecimal((chemicalMassKg * 1_000_000) / wastewaterVolumeL, 3);
    consumptionKgPerM3 = roundDecimal(chemicalMassKg / wastewaterVolumeM3, 4);

    if (params.activeConcentrationPct !== null && params.activeConcentrationPct !== undefined) {
      activeMassKg = roundDecimal(chemicalMassKg * (params.activeConcentrationPct / 100), 6);
      activeDoseMgL = roundDecimal(productDoseMgL * (params.activeConcentrationPct / 100), 3);
      inputs.push({
        name: 'Active ingredient concentration',
        value: params.activeConcentrationPct,
        unit: '%',
      });
    } else {
      warnings.push('Active ingredient % not specified — active chemical dose withheld (only product dose shown).');
    }
  }

  if (chemicalVolumeL !== null && wastewaterVolumeM3 !== null && wastewaterVolumeM3 > 0) {
    consumptionLPerM3 = roundDecimal(chemicalVolumeL / wastewaterVolumeM3, 4);
  }

  // Cost calculation (only when unit price & compatible unit basis exist)
  let totalCostInr: number | null = null;
  let costWarning: string | null = null;
  if (params.unitPriceInr !== null && params.unitPriceInr !== undefined) {
    if (params.unitPriceInr < 0) {
      throw new EngineeringValidationError('Unit price cannot be negative.');
    }
    const priceUnit = params.priceUnit || (isMassUnit(unit) ? 'per_kg' : 'per_L');
    if (priceUnit === 'per_kg') {
      if (chemicalMassKg !== null) {
        totalCostInr = roundDecimal(chemicalMassKg * params.unitPriceInr, 2);
      } else {
        costWarning = 'Cost unavailable — per-kg unit price requires chemical mass or verified density.';
      }
    } else if (priceUnit === 'per_tonne') {
      if (chemicalMassKg !== null) {
        totalCostInr = roundDecimal((chemicalMassKg / 1000) * params.unitPriceInr, 2);
      } else {
        costWarning = 'Cost unavailable — per-tonne unit price requires chemical mass or verified density.';
      }
    } else if (priceUnit === 'per_L') {
      if (chemicalVolumeL !== null) {
        totalCostInr = roundDecimal(chemicalVolumeL * params.unitPriceInr, 2);
      } else if (
        chemicalMassKg !== null &&
        params.densityKgM3 != null &&
        params.densityVerificationStatus === 'confirmed'
      ) {
        const derivedL = (chemicalMassKg / params.densityKgM3) * 1000;
        totalCostInr = roundDecimal(derivedL * params.unitPriceInr, 2);
      } else {
        costWarning = 'Cost unavailable — per-L unit price requires liquid volume or verified density.';
      }
    } else {
      costWarning = `Unsupported price unit "${priceUnit}".`;
    }
  }

  const missingWastewaterOnly =
    wastewaterVolumeL === null &&
    (chemicalMassKg !== null || chemicalVolumeL !== null) &&
    !(consumptionBasis === 'volume_based' && chemicalMassKg === null);

  let doseBasisLabel = missingWastewaterOnly
    ? 'Dose unavailable — matching wastewater flow data is missing.'
    : 'Dose unavailable — insufficient measurement data.';
  let doseStatusMessage = missingWastewaterOnly
    ? 'Dose unavailable — matching wastewater flow data is missing.'
    : 'Dose unavailable — insufficient measurement data.';
  let dataQualityStatus: DataQualityStatus = 'unavailable';

  if (productDoseMgL !== null) {
    doseBasisLabel =
      consumptionBasis === 'mass_based'
        ? activeDoseMgL !== null
          ? 'Mass-based product dose & active chemical dose (mg/L)'
          : 'Mass-based product dose (mg/L; active concentration not specified)'
        : activeDoseMgL !== null
        ? 'Mass-based product & active dose derived from liquid volume × verified density (mg/L)'
        : 'Mass-based product dose derived from liquid volume × verified density (mg/L)';
    doseStatusMessage =
      activeDoseMgL !== null
        ? `Product dose: ${productDoseMgL} mg/L · Active chemical dose: ${activeDoseMgL} mg/L`
        : `Product dose: ${productDoseMgL} mg/L (active dose not computed without concentration %)`;
    dataQualityStatus = wwResolved.isEstimated ? 'estimated' : 'confirmed';
  } else if (consumptionLPerM3 !== null) {
    doseBasisLabel = 'Volume-based consumption only (L/m³) — mass-based dose (mg/L) unavailable';
    doseStatusMessage = 'Dose unavailable — insufficient measurement data.';
    dataQualityStatus = 'unavailable';
  }

  return {
    consumptionBasis,
    doseBasisLabel,
    doseStatusMessage,
    chemicalMassKg: chemicalMassKg !== null ? roundDecimal(chemicalMassKg, 4) : null,
    chemicalVolumeL: chemicalVolumeL !== null ? roundDecimal(chemicalVolumeL, 3) : null,
    activeMassKg: activeMassKg !== null ? roundDecimal(activeMassKg, 4) : null,
    wastewaterVolumeM3,
    wastewaterVolumeL,
    productDoseMgL,
    activeDoseMgL,
    consumptionKgPerM3,
    consumptionLPerM3,
    totalCostInr,
    costWarning,
    provenance: {
      formulaId: 'CHEM_DOSE_MG_L',
      formulaVersion: '1.0.0',
      formulaExpression:
        'Product Dose (mg/L) = Chemical mass (kg) × 1,000,000 / Wastewater volume (L); Active Dose = Product Dose × (Active % / 100)',
      inputs,
      outputValue: productDoseMgL,
      outputUnit: 'mg/L',
      method: doseBasisLabel,
      assumptions: [
        ...assumptions,
        'Product dose, active chemical dose, mass-based dose, and volume-based consumption are strictly distinguished and never equated.',
      ],
      missingInputs,
      warnings: costWarning ? [...warnings, costWarning] : warnings,
      dataQualityStatus,
      calculatedAt: now,
    },
  };
}

export interface ChemicalSludgeTrendPoint {
  date: string;
  productDoseMgL: number | null;
  chemicalKgPerM3: number | null;
  wetSludgeIntensityM3M3: number | null;
  drySolidsIntensityKgM3: number | null;
}

export function computeChemicalSludgeAssociation(points: ChemicalSludgeTrendPoint[]): {
  pairedDaysCount: number;
  pearsonCorrelationDoseVsWetIntensity: number | null;
  pearsonCorrelationDoseVsDryIntensity: number | null;
  observationNote: string;
  causationDisclaimer: string;
} {
  const causationDisclaimer =
    'Observed statistical co-movement only — correlation between chemical dose and sludge generation intensity does NOT prove causation.';

  const wetPairs = points.filter(
    (p) => p.productDoseMgL !== null && p.wetSludgeIntensityM3M3 !== null
  ) as Array<{ productDoseMgL: number; wetSludgeIntensityM3M3: number }>;

  const dryPairs = points.filter(
    (p) => p.productDoseMgL !== null && p.drySolidsIntensityKgM3 !== null
  ) as Array<{ productDoseMgL: number; drySolidsIntensityKgM3: number }>;

  const pearson = (xs: number[], ys: number[]): number | null => {
    if (xs.length < 3 || xs.length !== ys.length) return null;
    const meanX = xs.reduce((a, b) => a + b, 0) / xs.length;
    const meanY = ys.reduce((a, b) => a + b, 0) / ys.length;
    let num = 0;
    let denX = 0;
    let denY = 0;
    for (let i = 0; i < xs.length; i++) {
      const dx = xs[i] - meanX;
      const dy = ys[i] - meanY;
      num += dx * dy;
      denX += dx * dx;
      denY += dy * dy;
    }
    if (denX === 0 || denY === 0) return null;
    return roundDecimal(num / Math.sqrt(denX * denY), 3);
  };

  const rWet = pearson(
    wetPairs.map((p) => p.productDoseMgL),
    wetPairs.map((p) => p.wetSludgeIntensityM3M3)
  );
  const rDry = pearson(
    dryPairs.map((p) => p.productDoseMgL),
    dryPairs.map((p) => p.drySolidsIntensityKgM3)
  );

  const pairedDaysCount = Math.max(wetPairs.length, dryPairs.length);
  let observationNote = `Insufficient paired operating days (${pairedDaysCount} found; minimum 3 paired days with calculable dose and sludge intensity required).`;
  if (pairedDaysCount >= 3) {
    if (rWet !== null) {
      const dir =
        rWet > 0.3
          ? 'positive co-movement observed'
          : rWet < -0.3
          ? 'inverse co-movement observed'
          : 'weak or no linear co-movement observed';
      observationNote = `Across ${wetPairs.length} paired days, ${dir} between product dose (mg/L) and wet sludge intensity (r = ${rWet}). ${causationDisclaimer}`;
    } else {
      observationNote = `Across ${pairedDaysCount} paired days, variance was zero in one variable so linear correlation coefficient is undefined. ${causationDisclaimer}`;
    }
  }

  return {
    pairedDaysCount,
    pearsonCorrelationDoseVsWetIntensity: rWet,
    pearsonCorrelationDoseVsDryIntensity: rDry,
    observationNote,
    causationDisclaimer,
  };
}

// ============================================================================
// PART 4: CHEMICAL INVENTORY RECONCILIATION
// ============================================================================

export interface ChemicalReconciliationManualLogInput {
  id?: number | string;
  quantity: number;
  unit: string;
}

export interface ChemicalReconciliationResult {
  openingStockQty: number | null;
  receiptsQty: number | null;
  closingStockQty: number | null;
  stockUnit: string;
  calculatedConsumptionQty: number | null;
  manualConsumptionQty: number | null;
  discrepancyQty: number | null;
  discrepancyPct: number | null;
  reconciliationStatus:
    | 'matched'
    | 'discrepancy_review_required'
    | 'unavailable_missing_stock'
    | 'unavailable_missing_manual'
    | 'unavailable_unit_mismatch';
  statusMessage: string;
  missingInputs: string[];
  warnings: string[];
  provenance: CalculationProvenance;
}

function convertChemicalQtyForReconciliation(params: {
  quantity: number;
  fromUnit: string;
  toUnit: string;
  densityKgM3?: number | null;
  densityVerificationStatus?: string | null;
}): number {
  const { quantity, fromUnit, toUnit } = params;
  if (!Number.isFinite(quantity) || quantity < 0) {
    throw new EngineeringValidationError('Manual chemical consumption must be finite and cannot be negative.');
  }
  if (fromUnit === toUnit) return quantity;
  if (isMassUnit(fromUnit) && isMassUnit(toUnit)) {
    return convertMass(quantity, fromUnit, toUnit);
  }
  if (isVolumeUnit(fromUnit) && isVolumeUnit(toUnit)) {
    return convertVolume(quantity, fromUnit, toUnit);
  }
  if (
    params.densityKgM3 != null &&
    params.densityKgM3 > 0 &&
    params.densityVerificationStatus === 'confirmed'
  ) {
    if (isMassUnit(fromUnit) && isVolumeUnit(toUnit)) {
      const kg = convertMass(quantity, fromUnit, 'kg');
      const m3 = kg / params.densityKgM3;
      return convertVolume(m3, 'm3', toUnit);
    }
    if (isVolumeUnit(fromUnit) && isMassUnit(toUnit)) {
      const m3 = convertVolume(quantity, fromUnit, 'm3');
      const kg = m3 * params.densityKgM3;
      return convertMass(kg, 'kg', toUnit);
    }
  }
  throw new EngineeringValidationError(
    `Cannot reconcile "${fromUnit}" manual logs with "${toUnit}" stock without a verified chemical density (1 L = 1 kg is not assumed).`
  );
}

export function calculateChemicalReconciliation(params: {
  chemicalName: string;
  openingStockQty: number | null | undefined;
  receiptsQty: number | null | undefined;
  closingStockQty: number | null | undefined;
  stockUnit: string;
  manualLogs?: ChemicalReconciliationManualLogInput[] | null;
  densityKgM3?: number | null;
  densityVerificationStatus?: string | null;
}): ChemicalReconciliationResult {
  const now = new Date().toISOString();
  const unit = String(params.stockUnit || '').trim();
  if (!isMassUnit(unit) && !isVolumeUnit(unit)) {
    throw new EngineeringValidationError(`Invalid chemical stock unit "${params.stockUnit}".`);
  }

  const missingInputs: string[] = [];
  const warnings: string[] = [];

  if (params.openingStockQty === null || params.openingStockQty === undefined) {
    missingInputs.push('Opening stock quantity');
  } else if (!Number.isFinite(params.openingStockQty) || params.openingStockQty < 0) {
    throw new EngineeringValidationError('Opening stock quantity must be finite and cannot be negative.');
  }

  if (params.receiptsQty === null || params.receiptsQty === undefined) {
    missingInputs.push('Chemical receipts quantity (missing receipts are not assumed zero)');
  } else if (!Number.isFinite(params.receiptsQty) || params.receiptsQty < 0) {
    throw new EngineeringValidationError('Chemical receipts quantity must be finite and cannot be negative.');
  }

  if (params.closingStockQty === null || params.closingStockQty === undefined) {
    missingInputs.push('Closing stock quantity');
  } else if (!Number.isFinite(params.closingStockQty) || params.closingStockQty < 0) {
    throw new EngineeringValidationError('Closing stock quantity must be finite and cannot be negative.');
  }

  if (missingInputs.length > 0) {
    return {
      openingStockQty: params.openingStockQty ?? null,
      receiptsQty: params.receiptsQty ?? null,
      closingStockQty: params.closingStockQty ?? null,
      stockUnit: unit,
      calculatedConsumptionQty: null,
      manualConsumptionQty: null,
      discrepancyQty: null,
      discrepancyPct: null,
      reconciliationStatus: 'unavailable_missing_stock',
      statusMessage: `Reconciliation unavailable — missing: ${missingInputs.join('; ')}.`,
      missingInputs,
      warnings,
      provenance: {
        formulaId: 'CHEM_STOCK_RECONCILIATION',
        formulaVersion: '1.0.0',
        formulaExpression: 'Calculated consumption = Opening stock + Receipts − Closing stock',
        inputs: [],
        outputValue: null,
        outputUnit: unit,
        method: 'Unavailable — missing opening stock, receipts, or closing stock',
        assumptions: ['Missing receipts are never automatically assumed to be zero.'],
        missingInputs,
        warnings,
        dataQualityStatus: 'unavailable',
        calculatedAt: now,
      },
    };
  }

  const opening = Number(params.openingStockQty);
  const receipts = Number(params.receiptsQty);
  const closing = Number(params.closingStockQty);
  const stockConsumption = opening + receipts - closing;
  if (!Number.isFinite(stockConsumption)) {
    throw new EngineeringValidationError('Stock-derived chemical consumption must be finite.');
  }
  const calculatedConsumptionQty = roundDecimal(stockConsumption, 4);
  if (calculatedConsumptionQty < 0) {
    warnings.push(
      `Closing stock (${closing} ${unit}) exceeds Opening + Receipts (${roundDecimal(opening + receipts, 4)} ${unit}) — verify stock balance.`
    );
  }

  const manualLogs = params.manualLogs ?? [];
  if (manualLogs.length === 0) {
    const manualMissingInputs = ['Manual chemical consumption records for the reporting period'];
    const statusMessage =
      'Reconciliation incomplete — stock-derived consumption is available, but manual consumption records are missing; zero consumption was not assumed.';
    warnings.push('Manual consumption is missing and was not interpreted as zero.');
    return {
      openingStockQty: opening,
      receiptsQty: receipts,
      closingStockQty: closing,
      stockUnit: unit,
      calculatedConsumptionQty,
      manualConsumptionQty: null,
      discrepancyQty: null,
      discrepancyPct: null,
      reconciliationStatus: 'unavailable_missing_manual',
      statusMessage,
      missingInputs: manualMissingInputs,
      warnings,
      provenance: {
        formulaId: 'CHEM_STOCK_RECONCILIATION',
        formulaVersion: '1.0.0',
        formulaExpression: 'Calculated consumption = Opening stock + Receipts − Closing stock',
        inputs: [
          { name: 'Opening stock', value: opening, unit },
          { name: 'Receipts', value: receipts, unit },
          { name: 'Closing stock', value: closing, unit },
          { name: 'Stock-derived consumption', value: calculatedConsumptionQty, unit },
        ],
        outputValue: calculatedConsumptionQty,
        outputUnit: unit,
        method: 'Stock-derived consumption calculated; manual reconciliation unavailable',
        assumptions: ['Missing manual logs are not treated as zero consumption.'],
        missingInputs: manualMissingInputs,
        warnings,
        dataQualityStatus: 'unavailable',
        calculatedAt: now,
      },
    };
  }

  let manualSum = 0;
  try {
    for (const log of manualLogs) {
      manualSum += convertChemicalQtyForReconciliation({
        quantity: log.quantity,
        fromUnit: log.unit,
        toUnit: unit,
        densityKgM3: params.densityKgM3,
        densityVerificationStatus: params.densityVerificationStatus,
      });
    }
  } catch (err: any) {
    warnings.push(err.message);
    return {
      openingStockQty: opening,
      receiptsQty: receipts,
      closingStockQty: closing,
      stockUnit: unit,
      calculatedConsumptionQty,
      manualConsumptionQty: null,
      discrepancyQty: null,
      discrepancyPct: null,
      reconciliationStatus: 'unavailable_unit_mismatch',
      statusMessage: err.message,
      missingInputs: ['Compatible stock unit or verified chemical density for cross-unit conversion'],
      warnings,
      provenance: {
        formulaId: 'CHEM_STOCK_RECONCILIATION',
        formulaVersion: '1.0.0',
        formulaExpression: 'Calculated consumption = Opening stock + Receipts − Closing stock',
        inputs: [
          { name: 'Opening stock', value: opening, unit },
          { name: 'Receipts', value: receipts, unit },
          { name: 'Closing stock', value: closing, unit },
        ],
        outputValue: calculatedConsumptionQty,
        outputUnit: unit,
        method: 'Unit mismatch prevented unverified kg/L mixing',
        assumptions: ['kg and L are never mixed without an approved density conversion.'],
        missingInputs: ['Verified chemical density (kg/m³) or matching units'],
        warnings,
        dataQualityStatus: 'unavailable',
        calculatedAt: now,
      },
    };
  }

  if (!Number.isFinite(manualSum)) {
    throw new EngineeringValidationError('Manual chemical consumption total must be finite.');
  }
  const manualConsumptionQty = roundDecimal(manualSum, 4);
  const discrepancyQty = roundDecimal(calculatedConsumptionQty - manualConsumptionQty, 4);
  const discrepancyPct =
    manualConsumptionQty > 0
      ? roundDecimal((discrepancyQty / manualConsumptionQty) * 100, 2)
      : calculatedConsumptionQty === 0
      ? 0
      : null;

  const isMatched =
    calculatedConsumptionQty >= 0 &&
    (Math.abs(discrepancyQty) <= 0.01 || (discrepancyPct !== null && Math.abs(discrepancyPct) <= 5));

  const reconciliationStatus: ChemicalReconciliationResult['reconciliationStatus'] = isMatched
    ? 'matched'
    : 'discrepancy_review_required';

  const statusMessage = isMatched
    ? `Reconciled within tolerance: Calculated ${calculatedConsumptionQty} ${unit} vs Manual ${manualConsumptionQty} ${unit} (diff ${discrepancyQty} ${unit}).`
    : `Discrepancy review required: Calculated ${calculatedConsumptionQty} ${unit} vs Manual ${manualConsumptionQty} ${unit} (diff ${discrepancyQty} ${unit}${discrepancyPct !== null ? `, ${discrepancyPct}%` : ''}). Manual logs were not overwritten.`;

  return {
    openingStockQty: opening,
    receiptsQty: receipts,
    closingStockQty: closing,
    stockUnit: unit,
    calculatedConsumptionQty,
    manualConsumptionQty,
    discrepancyQty,
    discrepancyPct,
    reconciliationStatus,
    statusMessage,
    missingInputs: [],
    warnings,
    provenance: {
      formulaId: 'CHEM_STOCK_RECONCILIATION',
      formulaVersion: '1.0.0',
      formulaExpression: 'Calculated = Opening + Receipts − Closing; Discrepancy = Calculated − Manual Consumption',
      inputs: [
        { name: 'Opening stock', value: opening, unit },
        { name: 'Receipts', value: receipts, unit },
        { name: 'Closing stock', value: closing, unit },
        { name: 'Manual logged consumption', value: manualConsumptionQty, unit },
      ],
      outputValue: discrepancyQty,
      outputUnit: unit,
      method: 'Chemical inventory stock reconciliation (preserves manual logs separately)',
      assumptions: ['Manual daily consumption entries remain untouched for audit traceability.'],
      missingInputs: [],
      warnings,
      dataQualityStatus: isMatched ? 'confirmed' : 'provisional',
      calculatedAt: now,
    },
  };
}

// ============================================================================
// MODULE 2: SLUDGE STORAGE FORECASTING & EARLY WARNING
// ============================================================================

export type StorageAlertLevel =
  | 'normal'
  | 'warning'
  | 'critical'
  | 'immediate_attention'
  | 'stale_data'
  | 'insufficient_data';

export type StorageForecastQualityStatus = 'confirmed' | 'provisional' | 'stale' | 'unavailable';

export interface StorageForecastMovementInput {
  id: number | string;
  storageId: number;
  relatedStorageId?: number | null;
  movementDate: string;
  movementType: 'addition' | 'removal' | 'transfer_out' | 'transfer_in' | 'adjustment' | string;
  quantity: number;
  unit: string;
}

export interface StorageForecastResult {
  storageId: number;
  storageCode: string;
  storageName: string;
  storageType: string;
  inventoryUnit: string;
  currentInventory: number | null;
  physicalCapacity: number | null;
  usableCapacity: number | null;
  safetyReserve: number | null;
  remainingCapacity: number | null;
  occupancyPct: number | null;
  windowDays: number;
  windowStartDate: string;
  referenceDate: string;
  isHistoricalForecast: boolean;
  observedMovementDays: number;
  observedSpanDays: number;
  incomingTotal: number;
  outgoingTotal: number;
  adjustmentsTotal: number;
  internalTransferInTotal: number;
  internalTransferOutTotal: number;
  netAccumulationTotal: number;
  avgNetAccumulationPerDay: number | null;
  daysRemaining: number | null;
  expectedExhaustionDate: string | null;
  provisionalDaysRemaining: number | null;
  provisionalExhaustionDate: string | null;
  isExhaustionDateProvisional: boolean;
  requiresPhysicalVerification: boolean;
  alertLevel: StorageAlertLevel;
  forecastStatus: 'valid' | 'no_exhaustion_predicted' | 'capacity_reached' | 'insufficient_data' | 'unit_incompatible' | 'stale_verification_required';
  forecastQualityStatus: StorageForecastQualityStatus;
  confidenceStatus: 'high' | 'moderate' | 'low_outlier_warning' | 'stale_warning' | 'insufficient_data';
  isStale: boolean;
  daysSinceLastMeasurement: number | null;
  lastMeasurementDate: string | null;
  inventoryMeasurementSource: string | null;
  verificationStatus: string | null;
  verificationOperator: string | null;
  verificationRemarks: string | null;
  verifiedAt: string | null;
  recommendedAction: string;
  warnings: string[];
  missingInputs: string[];
  provenance: CalculationProvenance;
}

function normalizeStorageQuantity(value: number, fromUnit: string, toUnit: string): number {
  if (fromUnit === toUnit) return value;
  if (isVolumeUnit(fromUnit) && isVolumeUnit(toUnit)) {
    return convertVolume(value, fromUnit, toUnit);
  }
  if (isMassUnit(fromUnit) && isMassUnit(toUnit)) {
    return convertMass(value, fromUnit, toUnit);
  }
  throw new EngineeringValidationError(
    `Incompatible storage units (${fromUnit} vs ${toUnit}) — cannot convert between mass and volume without verified sludge density.`
  );
}

export function calculateStorageForecast(params: {
  storageId: number;
  storageCode: string;
  storageName: string;
  storageType: string;
  currentInventory: number | null | undefined;
  inventoryUnit: string;
  physicalCapacity: number | null | undefined;
  usableCapacity?: number | null;
  safetyReserveValue?: number | null;
  capacityUnit: string;
  lastMeasurementDate?: string | null;
  inventoryMeasurementSource?: string | null;
  verificationStatus?: string | null;
  verificationOperator?: string | null;
  verificationRemarks?: string | null;
  verifiedAt?: string | null;
  movements: StorageForecastMovementInput[];
  windowDays: number;
  referenceDate: string;
  isHistoricalForecast?: boolean;
  minObservedDays?: number;
  staleMeasurementDays?: number;
  warningDaysRemaining?: number;
  criticalDaysRemaining?: number;
  historicalInventoryUnavailableReason?: string | null;
}): StorageForecastResult {
  const now = new Date().toISOString();
  const minObservedDays = params.minObservedDays ?? 3;
  const staleMeasurementDays = params.staleMeasurementDays ?? 3;
  const warningDaysRemaining = params.warningDaysRemaining ?? 7;
  const criticalDaysRemaining = params.criticalDaysRemaining ?? 3;
  const isHistoricalForecast = Boolean(params.isHistoricalForecast);
  const windowStartDate = addDaysIso(params.referenceDate, -(params.windowDays - 1));

  const warnings: string[] = [];
  const missingInputs: string[] = [];
  const assumptions: string[] = [
    `Observed window: ${windowStartDate} to ${params.referenceDate} (${params.windowDays} days configured; ${isHistoricalForecast ? 'historical forecast mode' : 'current plant reporting date'}).`,
    'Net accumulation = Incoming sludge − Outgoing sludge ± Audited adjustments for this specific storage location.',
    'Warning/critical thresholds are configurable application early-warning settings, not statutory limits.',
  ];

  if (params.historicalInventoryUnavailableReason) {
    missingInputs.push(params.historicalInventoryUnavailableReason);
  }

  // Stale inventory check relative to selected forecast referenceDate
  let isStale = false;
  let daysSinceLastMeasurement: number | null = null;
  if (!params.lastMeasurementDate) {
    isStale = true;
    warnings.push('Last verified inventory measurement date is unrecorded — physical inventory verification required.');
  } else {
    daysSinceLastMeasurement = diffDaysIso(params.lastMeasurementDate, params.referenceDate);
    if (daysSinceLastMeasurement < 0) {
      isStale = true;
      warnings.push(
        `Latest recorded measurement (${params.lastMeasurementDate}) is after the selected historical forecast date (${params.referenceDate}) — inventory state for ${params.referenceDate} is unverified.`
      );
    } else if (daysSinceLastMeasurement > staleMeasurementDays) {
      isStale = true;
      warnings.push(
        `Inventory measurement is stale (${daysSinceLastMeasurement} days old since ${params.lastMeasurementDate}; threshold ${staleMeasurementDays} days). Physical verification required before relying on forecast.`
      );
    }
  }

  // Missing inventory or capacity checks
  if (params.currentInventory === null || params.currentInventory === undefined) {
    missingInputs.push('Current sludge inventory');
  }

  let normalizedPhysicalCap: number | null = null;
  let normalizedUsableCap: number | null = null;
  let normalizedReserve: number | null = null;

  try {
    if (params.physicalCapacity !== null && params.physicalCapacity !== undefined && params.physicalCapacity > 0) {
      normalizedPhysicalCap = roundDecimal(
        normalizeStorageQuantity(params.physicalCapacity, params.capacityUnit, params.inventoryUnit),
        3
      );
    }
    if (params.usableCapacity !== null && params.usableCapacity !== undefined && params.usableCapacity > 0) {
      normalizedUsableCap = roundDecimal(
        normalizeStorageQuantity(params.usableCapacity, params.capacityUnit, params.inventoryUnit),
        3
      );
    } else if (normalizedPhysicalCap !== null) {
      if (params.safetyReserveValue !== null && params.safetyReserveValue !== undefined && params.safetyReserveValue > 0) {
        normalizedReserve = roundDecimal(
          normalizeStorageQuantity(params.safetyReserveValue, params.capacityUnit, params.inventoryUnit),
          3
        );
        normalizedUsableCap = roundDecimal(Math.max(0, normalizedPhysicalCap - normalizedReserve), 3);
      } else {
        normalizedUsableCap = normalizedPhysicalCap;
      }
    }
  } catch (err: any) {
    missingInputs.push(err.message);
    return {
      storageId: params.storageId,
      storageCode: params.storageCode,
      storageName: params.storageName,
      storageType: params.storageType,
      inventoryUnit: params.inventoryUnit,
      currentInventory: params.currentInventory ?? null,
      physicalCapacity: null,
      usableCapacity: null,
      safetyReserve: null,
      remainingCapacity: null,
      occupancyPct: null,
      windowDays: params.windowDays,
      windowStartDate,
      referenceDate: params.referenceDate,
      isHistoricalForecast,
      observedMovementDays: 0,
      observedSpanDays: 0,
      incomingTotal: 0,
      outgoingTotal: 0,
      adjustmentsTotal: 0,
      internalTransferInTotal: 0,
      internalTransferOutTotal: 0,
      netAccumulationTotal: 0,
      avgNetAccumulationPerDay: null,
      daysRemaining: null,
      expectedExhaustionDate: null,
      provisionalDaysRemaining: null,
      provisionalExhaustionDate: null,
      isExhaustionDateProvisional: false,
      requiresPhysicalVerification: isStale,
      alertLevel: 'insufficient_data',
      forecastStatus: 'unit_incompatible',
      forecastQualityStatus: 'unavailable',
      confidenceStatus: 'insufficient_data',
      isStale,
      daysSinceLastMeasurement,
      lastMeasurementDate: params.lastMeasurementDate ?? null,
      inventoryMeasurementSource: params.inventoryMeasurementSource ?? null,
      verificationStatus: params.verificationStatus ?? null,
      verificationOperator: params.verificationOperator ?? null,
      verificationRemarks: params.verificationRemarks ?? null,
      verifiedAt: params.verifiedAt ?? null,
      recommendedAction: 'Resolve storage capacity vs inventory unit mismatch before forecasting.',
      warnings: [...warnings, err.message],
      missingInputs,
      provenance: {
        formulaId: 'STORAGE_EXHAUSTION_FORECAST',
        formulaVersion: '1.0.0',
        formulaExpression: 'Days remaining = (Usable capacity − Current inventory) / Average net accumulation per day',
        inputs: [],
        outputValue: null,
        outputUnit: 'days',
        method: 'Unit mismatch — forecast unavailable',
        assumptions,
        missingInputs,
        warnings: [...warnings, err.message],
        dataQualityStatus: 'unavailable',
        calculatedAt: now,
      },
    };
  }

  if (normalizedUsableCap === null || normalizedUsableCap <= 0) {
    missingInputs.push('Usable storage capacity (physical capacity or usable operating limit)');
  }

  if (missingInputs.length > 0 || params.currentInventory === null || params.currentInventory === undefined || normalizedUsableCap === null) {
    return {
      storageId: params.storageId,
      storageCode: params.storageCode,
      storageName: params.storageName,
      storageType: params.storageType,
      inventoryUnit: params.inventoryUnit,
      currentInventory: params.currentInventory ?? null,
      physicalCapacity: normalizedPhysicalCap,
      usableCapacity: normalizedUsableCap,
      safetyReserve: normalizedReserve,
      remainingCapacity: null,
      occupancyPct: null,
      windowDays: params.windowDays,
      windowStartDate,
      referenceDate: params.referenceDate,
      isHistoricalForecast,
      observedMovementDays: 0,
      observedSpanDays: 0,
      incomingTotal: 0,
      outgoingTotal: 0,
      adjustmentsTotal: 0,
      internalTransferInTotal: 0,
      internalTransferOutTotal: 0,
      netAccumulationTotal: 0,
      avgNetAccumulationPerDay: null,
      daysRemaining: null,
      expectedExhaustionDate: null,
      provisionalDaysRemaining: null,
      provisionalExhaustionDate: null,
      isExhaustionDateProvisional: false,
      requiresPhysicalVerification:
        params.currentInventory === null || params.currentInventory === undefined || isStale,
      alertLevel: 'insufficient_data',
      forecastStatus: 'insufficient_data',
      forecastQualityStatus: 'unavailable',
      confidenceStatus: 'insufficient_data',
      isStale,
      daysSinceLastMeasurement,
      lastMeasurementDate: params.lastMeasurementDate ?? null,
      inventoryMeasurementSource: params.inventoryMeasurementSource ?? null,
      verificationStatus: params.verificationStatus ?? null,
      verificationOperator: params.verificationOperator ?? null,
      verificationRemarks: params.verificationRemarks ?? null,
      verifiedAt: params.verifiedAt ?? null,
      recommendedAction: `Verify missing data before forecasting: ${missingInputs.join('; ')}.`,
      warnings,
      missingInputs,
      provenance: {
        formulaId: 'STORAGE_EXHAUSTION_FORECAST',
        formulaVersion: '1.0.0',
        formulaExpression: 'Days remaining = (Usable capacity − Current inventory) / Average net accumulation per day',
        inputs: [],
        outputValue: null,
        outputUnit: 'days',
        method: 'Unavailable — missing current inventory or usable storage capacity',
        assumptions,
        missingInputs,
        warnings,
        dataQualityStatus: 'unavailable',
        calculatedAt: now,
      },
    };
  }

  const currentInventory = roundDecimal(params.currentInventory, 3);
  const remainingCapacity = roundDecimal(normalizedUsableCap - currentInventory, 3);
  const occupancyPct = roundDecimal((currentInventory / normalizedUsableCap) * 100, 2);

  // Filter movements belonging strictly to this storage unit within the historical window
  const inWindow = params.movements.filter(
    (m) =>
      Number(m.storageId) === Number(params.storageId) &&
      m.movementDate >= windowStartDate &&
      m.movementDate <= params.referenceDate
  );

  let incomingTotal = 0;
  let outgoingTotal = 0;
  let adjustmentsTotal = 0;
  let internalTransferInTotal = 0;
  let internalTransferOutTotal = 0;
  const dailyNetMap = new Map<string, number>();

  for (const m of inWindow) {
    const qty = normalizeStorageQuantity(m.quantity, m.unit, params.inventoryUnit);
    let netDelta = 0;
    if (m.movementType === 'addition') {
      incomingTotal += qty;
      netDelta = qty;
    } else if (m.movementType === 'transfer_in') {
      incomingTotal += qty;
      internalTransferInTotal += qty;
      netDelta = qty;
    } else if (m.movementType === 'removal') {
      outgoingTotal += qty;
      netDelta = -qty;
    } else if (m.movementType === 'transfer_out') {
      outgoingTotal += qty;
      internalTransferOutTotal += qty;
      netDelta = -qty;
    } else if (m.movementType === 'adjustment') {
      adjustmentsTotal += qty;
      netDelta = qty;
    }
    dailyNetMap.set(m.movementDate, (dailyNetMap.get(m.movementDate) ?? 0) + netDelta);
  }

  incomingTotal = roundDecimal(incomingTotal, 3);
  outgoingTotal = roundDecimal(outgoingTotal, 3);
  adjustmentsTotal = roundDecimal(adjustmentsTotal, 3);
  internalTransferInTotal = roundDecimal(internalTransferInTotal, 3);
  internalTransferOutTotal = roundDecimal(internalTransferOutTotal, 3);
  const netAccumulationTotal = roundDecimal(incomingTotal - outgoingTotal + adjustmentsTotal, 3);

  const observedDates = Array.from(dailyNetMap.keys()).sort();
  const observedMovementDays = observedDates.length;
  const earliestInWindow = observedDates[0];
  const observedSpanDays =
    observedMovementDays > 0
      ? Math.min(
          params.windowDays,
          Math.max(observedMovementDays, diffDaysIso(earliestInWindow, params.referenceDate) + 1)
        )
      : 0;

  // Immediate capacity check takes precedence even if history is short or measurement is stale
  if (remainingCapacity <= 0) {
    warnings.push(
      `Current recorded inventory (${currentInventory} ${params.inventoryUnit}) has reached or exceeded usable capacity (${normalizedUsableCap} ${params.inventoryUnit}).`
    );
    return {
      storageId: params.storageId,
      storageCode: params.storageCode,
      storageName: params.storageName,
      storageType: params.storageType,
      inventoryUnit: params.inventoryUnit,
      currentInventory,
      physicalCapacity: normalizedPhysicalCap,
      usableCapacity: normalizedUsableCap,
      safetyReserve: normalizedReserve,
      remainingCapacity,
      occupancyPct,
      windowDays: params.windowDays,
      windowStartDate,
      referenceDate: params.referenceDate,
      isHistoricalForecast,
      observedMovementDays,
      observedSpanDays,
      incomingTotal,
      outgoingTotal,
      adjustmentsTotal,
      internalTransferInTotal,
      internalTransferOutTotal,
      netAccumulationTotal,
      avgNetAccumulationPerDay:
        observedSpanDays > 0 ? roundDecimal(netAccumulationTotal / observedSpanDays, 4) : null,
      daysRemaining: 0,
      expectedExhaustionDate: isStale ? null : params.referenceDate,
      provisionalDaysRemaining: 0,
      provisionalExhaustionDate: params.referenceDate,
      isExhaustionDateProvisional: isStale,
      requiresPhysicalVerification: isStale,
      alertLevel: 'immediate_attention',
      forecastStatus: 'capacity_reached',
      forecastQualityStatus: isStale ? 'stale' : 'confirmed',
      confidenceStatus: isStale ? 'stale_warning' : 'high',
      isStale,
      daysSinceLastMeasurement,
      lastMeasurementDate: params.lastMeasurementDate ?? null,
      inventoryMeasurementSource: params.inventoryMeasurementSource ?? null,
      verificationStatus: params.verificationStatus ?? null,
      verificationOperator: params.verificationOperator ?? null,
      verificationRemarks: params.verificationRemarks ?? null,
      verifiedAt: params.verifiedAt ?? null,
      recommendedAction: isStale
        ? 'Immediate attention: recorded inventory exceeds usable capacity (measurement is stale — verify physical level immediately and review safe handling/dispatch with operator approval).'
        : 'Immediate attention: usable storage capacity reached/exceeded. Review authorised handling/dewatering or dispatch options with operator approval.',
      warnings,
      missingInputs: isStale ? ['Physical inventory verification (stale level record)'] : [],
      provenance: {
        formulaId: 'STORAGE_EXHAUSTION_FORECAST',
        formulaVersion: '1.0.0',
        formulaExpression: 'Remaining capacity = Usable capacity − Current inventory <= 0 → Immediate capacity limit reached',
        inputs: [
          { name: 'Current inventory', value: currentInventory, unit: params.inventoryUnit },
          { name: 'Usable capacity', value: normalizedUsableCap, unit: params.inventoryUnit },
        ],
        outputValue: 0,
        outputUnit: 'days',
        method: isStale ? 'Immediate capacity reached check (stale measurement notice)' : 'Immediate capacity reached check',
        assumptions,
        missingInputs: isStale ? ['Physical inventory verification'] : [],
        warnings,
        dataQualityStatus: isStale ? 'provisional' : 'confirmed',
        calculatedAt: now,
      },
    };
  }

  // Insufficient history check
  if (observedMovementDays < minObservedDays || observedSpanDays <= 0) {
    const insMsg = `Insufficient historical movement days (${observedMovementDays} observed within ${params.windowDays}-day window; minimum ${minObservedDays} required).`;
    missingInputs.push(insMsg);
    return {
      storageId: params.storageId,
      storageCode: params.storageCode,
      storageName: params.storageName,
      storageType: params.storageType,
      inventoryUnit: params.inventoryUnit,
      currentInventory,
      physicalCapacity: normalizedPhysicalCap,
      usableCapacity: normalizedUsableCap,
      safetyReserve: normalizedReserve,
      remainingCapacity,
      occupancyPct,
      windowDays: params.windowDays,
      windowStartDate,
      referenceDate: params.referenceDate,
      isHistoricalForecast,
      observedMovementDays,
      observedSpanDays,
      incomingTotal,
      outgoingTotal,
      adjustmentsTotal,
      internalTransferInTotal,
      internalTransferOutTotal,
      netAccumulationTotal,
      avgNetAccumulationPerDay: null,
      daysRemaining: null,
      expectedExhaustionDate: null,
      provisionalDaysRemaining: null,
      provisionalExhaustionDate: null,
      isExhaustionDateProvisional: false,
      requiresPhysicalVerification: isStale,
      alertLevel: 'insufficient_data',
      forecastStatus: 'insufficient_data',
      forecastQualityStatus: isStale ? 'stale' : 'unavailable',
      confidenceStatus: isStale ? 'stale_warning' : 'insufficient_data',
      isStale,
      daysSinceLastMeasurement,
      lastMeasurementDate: params.lastMeasurementDate ?? null,
      inventoryMeasurementSource: params.inventoryMeasurementSource ?? null,
      verificationStatus: params.verificationStatus ?? null,
      verificationOperator: params.verificationOperator ?? null,
      verificationRemarks: params.verificationRemarks ?? null,
      verifiedAt: params.verifiedAt ?? null,
      recommendedAction: isStale
        ? `Verify physical inventory and record at least ${minObservedDays} daily movement observations in the ${params.windowDays}-day window.`
        : `Record at least ${minObservedDays} daily inventory movement observations in the ${params.windowDays}-day window to generate a reliable forecast.`,
      warnings,
      missingInputs,
      provenance: {
        formulaId: 'STORAGE_EXHAUSTION_FORECAST',
        formulaVersion: '1.0.0',
        formulaExpression: 'Days remaining = Remaining capacity / Average net accumulation per day',
        inputs: [
          { name: 'Current inventory', value: currentInventory, unit: params.inventoryUnit },
          { name: 'Usable capacity', value: normalizedUsableCap, unit: params.inventoryUnit },
          { name: 'Observed movement days', value: observedMovementDays, unit: 'days' },
        ],
        outputValue: null,
        outputUnit: 'days',
        method: 'Unavailable — insufficient historical movement data',
        assumptions,
        missingInputs,
        warnings,
        dataQualityStatus: 'unavailable',
        calculatedAt: now,
      },
    };
  }

  const avgNetAccumulationPerDay = roundDecimal(netAccumulationTotal / observedSpanDays, 4);

  // Zero or negative accumulation check
  if (avgNetAccumulationPerDay <= 0) {
    return {
      storageId: params.storageId,
      storageCode: params.storageCode,
      storageName: params.storageName,
      storageType: params.storageType,
      inventoryUnit: params.inventoryUnit,
      currentInventory,
      physicalCapacity: normalizedPhysicalCap,
      usableCapacity: normalizedUsableCap,
      safetyReserve: normalizedReserve,
      remainingCapacity,
      occupancyPct,
      windowDays: params.windowDays,
      windowStartDate,
      referenceDate: params.referenceDate,
      isHistoricalForecast,
      observedMovementDays,
      observedSpanDays,
      incomingTotal,
      outgoingTotal,
      adjustmentsTotal,
      internalTransferInTotal,
      internalTransferOutTotal,
      netAccumulationTotal,
      avgNetAccumulationPerDay,
      daysRemaining: null,
      expectedExhaustionDate: null,
      provisionalDaysRemaining: null,
      provisionalExhaustionDate: null,
      isExhaustionDateProvisional: false,
      requiresPhysicalVerification: isStale,
      alertLevel: isStale ? 'stale_data' : 'normal',
      forecastStatus: 'no_exhaustion_predicted',
      forecastQualityStatus: isStale ? 'stale' : observedMovementDays >= 7 ? 'confirmed' : 'provisional',
      confidenceStatus: isStale ? 'stale_warning' : observedMovementDays >= 7 ? 'high' : 'moderate',
      isStale,
      daysSinceLastMeasurement,
      lastMeasurementDate: params.lastMeasurementDate ?? null,
      inventoryMeasurementSource: params.inventoryMeasurementSource ?? null,
      verificationStatus: params.verificationStatus ?? null,
      verificationOperator: params.verificationOperator ?? null,
      verificationRemarks: params.verificationRemarks ?? null,
      verifiedAt: params.verifiedAt ?? null,
      recommendedAction: isStale
        ? 'No predicted exhaustion in observed window, but physical inventory verification is required because measurement is stale.'
        : 'No predicted capacity exhaustion under the current observed rate (net accumulation <= 0). Continue routine monitoring.',
      warnings,
      missingInputs: isStale ? ['Physical inventory verification (stale level record)'] : [],
      provenance: {
        formulaId: 'STORAGE_EXHAUSTION_FORECAST',
        formulaVersion: '1.0.0',
        formulaExpression: 'Average net accumulation <= 0 → No capacity exhaustion predicted',
        inputs: [
          { name: 'Remaining capacity', value: remainingCapacity, unit: params.inventoryUnit },
          { name: 'Net accumulation over period', value: netAccumulationTotal, unit: params.inventoryUnit },
          { name: 'Observed span', value: observedSpanDays, unit: 'days' },
          { name: 'Average net accumulation/day', value: avgNetAccumulationPerDay, unit: `${params.inventoryUnit}/day` },
        ],
        outputValue: null,
        outputUnit: 'days',
        method: 'Zero or negative net accumulation — non-depleting trend',
        assumptions,
        missingInputs: isStale ? ['Physical inventory verification'] : [],
        warnings,
        dataQualityStatus: isStale ? 'provisional' : 'confirmed',
        calculatedAt: now,
      },
    };
  }

  // Outlier / single-event dominance check
  const maxPositiveDayNet = Math.max(...Array.from(dailyNetMap.values()));
  let outlierDominated = false;
  if (netAccumulationTotal > 0 && maxPositiveDayNet / netAccumulationTotal > 0.7) {
    outlierDominated = true;
    warnings.push(
      `Single unusual event accounts for ${roundDecimal((maxPositiveDayNet / netAccumulationTotal) * 100, 1)}% of net accumulation in this window — avoid blind extrapolation without verifying steady-state generation.`
    );
  }

  const rawDaysRemaining = roundDecimal(remainingCapacity / avgNetAccumulationPerDay, 1);
  const rawExpectedExhaustionDate = addDaysIso(params.referenceDate, Math.ceil(rawDaysRemaining));

  // Part 2 Safeguard: Stale inventory must NOT produce a confidently presented exhaustion date or confident urgent alert
  const daysRemaining = isStale ? null : rawDaysRemaining;
  const expectedExhaustionDate = isStale ? null : rawExpectedExhaustionDate;
  const provisionalDaysRemaining = rawDaysRemaining;
  const provisionalExhaustionDate = rawExpectedExhaustionDate;
  const isExhaustionDateProvisional = isStale || outlierDominated || observedMovementDays < 7;

  let alertLevel: StorageAlertLevel = 'normal';
  let recommendedAction = 'Normal storage runway. Continue scheduled inventory checks.';
  if (isStale) {
    alertLevel = 'stale_data';
    recommendedAction = `Inventory measurement is stale (${daysSinceLastMeasurement ?? 'unknown'} days old). Verify physical level first before relying on the provisional reference estimate (${provisionalDaysRemaining} days, est. ${provisionalExhaustionDate}).`;
  } else if (rawDaysRemaining <= criticalDaysRemaining) {
    alertLevel = 'critical';
    recommendedAction = `Critical storage alert (${rawDaysRemaining} days remaining <= ${criticalDaysRemaining}-day threshold). Evaluate safe, compliant sludge handling or authorised dispatch options immediately.`;
  } else if (rawDaysRemaining <= warningDaysRemaining) {
    alertLevel = 'warning';
    recommendedAction = `Warning (${rawDaysRemaining} days remaining <= ${warningDaysRemaining}-day threshold). Schedule dewatering/thickening run or prepare authorised dispatch.`;
  }

  const confidenceStatus: StorageForecastResult['confidenceStatus'] = isStale
    ? 'stale_warning'
    : outlierDominated
    ? 'low_outlier_warning'
    : observedMovementDays >= 7
    ? 'high'
    : 'moderate';

  const forecastQualityStatus: StorageForecastQualityStatus = isStale
    ? 'stale'
    : outlierDominated || observedMovementDays < 7
    ? 'provisional'
    : 'confirmed';

  return {
    storageId: params.storageId,
    storageCode: params.storageCode,
    storageName: params.storageName,
    storageType: params.storageType,
    inventoryUnit: params.inventoryUnit,
    currentInventory,
    physicalCapacity: normalizedPhysicalCap,
    usableCapacity: normalizedUsableCap,
    safetyReserve: normalizedReserve,
    remainingCapacity,
    occupancyPct,
    windowDays: params.windowDays,
    windowStartDate,
    referenceDate: params.referenceDate,
    isHistoricalForecast,
    observedMovementDays,
    observedSpanDays,
    incomingTotal,
    outgoingTotal,
    adjustmentsTotal,
    internalTransferInTotal,
    internalTransferOutTotal,
    netAccumulationTotal,
    avgNetAccumulationPerDay,
    daysRemaining,
    expectedExhaustionDate,
    provisionalDaysRemaining,
    provisionalExhaustionDate,
    isExhaustionDateProvisional,
    requiresPhysicalVerification: isStale,
    alertLevel,
    forecastStatus: isStale ? 'stale_verification_required' : 'valid',
    forecastQualityStatus,
    confidenceStatus,
    isStale,
    daysSinceLastMeasurement,
    lastMeasurementDate: params.lastMeasurementDate ?? null,
    inventoryMeasurementSource: params.inventoryMeasurementSource ?? null,
    verificationStatus: params.verificationStatus ?? null,
    verificationOperator: params.verificationOperator ?? null,
    verificationRemarks: params.verificationRemarks ?? null,
    verifiedAt: params.verifiedAt ?? null,
    recommendedAction,
    warnings,
    missingInputs: isStale ? ['Physical inventory verification (stale measurement)'] : [],
    provenance: {
      formulaId: 'STORAGE_EXHAUSTION_FORECAST',
      formulaVersion: '1.0.0',
      formulaExpression:
        'Days remaining = (Usable capacity − Current inventory) / (Net accumulation / Observed span days)',
      inputs: [
        { name: 'Current inventory', value: currentInventory, unit: params.inventoryUnit },
        { name: 'Usable capacity', value: normalizedUsableCap, unit: params.inventoryUnit },
        { name: 'Remaining capacity', value: remainingCapacity, unit: params.inventoryUnit },
        { name: 'Incoming total', value: incomingTotal, unit: params.inventoryUnit },
        { name: 'Outgoing total', value: outgoingTotal, unit: params.inventoryUnit },
        { name: 'Net accumulation', value: netAccumulationTotal, unit: params.inventoryUnit },
        { name: 'Observed span', value: observedSpanDays, unit: 'days' },
        { name: 'Average net accumulation/day', value: avgNetAccumulationPerDay, unit: `${params.inventoryUnit}/day` },
      ],
      outputValue: daysRemaining,
      outputUnit: 'days',
      method: isStale
        ? `Stale inventory safeguard active (${params.windowDays}-day window; verify physically)`
        : `Historical moving-window net accumulation (${params.windowDays}-day window)`,
      assumptions,
      missingInputs: isStale ? ['Physical inventory verification'] : [],
      warnings,
      dataQualityStatus: isStale || outlierDominated ? 'provisional' : 'confirmed',
      calculatedAt: now,
    },
  };
}

export function calculateSystemStorageBalance(forecasts: StorageForecastResult[]): {
  externalAdditionsTotal: number;
  externalRemovalsTotal: number;
  internalTransfersInTotal: number;
  internalTransfersOutTotal: number;
  netSystemAccumulationExcludingTransfers: number;
  transferDoubleCountCheckPassed: boolean;
} {
  let externalAdditionsTotal = 0;
  let externalRemovalsTotal = 0;
  let internalTransfersInTotal = 0;
  let internalTransfersOutTotal = 0;
  let adjustments = 0;

  for (const f of forecasts) {
    externalAdditionsTotal += f.incomingTotal - f.internalTransferInTotal;
    externalRemovalsTotal += f.outgoingTotal - f.internalTransferOutTotal;
    internalTransfersInTotal += f.internalTransferInTotal;
    internalTransfersOutTotal += f.internalTransferOutTotal;
    adjustments += f.adjustmentsTotal;
  }

  return {
    externalAdditionsTotal: roundDecimal(externalAdditionsTotal, 3),
    externalRemovalsTotal: roundDecimal(externalRemovalsTotal, 3),
    internalTransfersInTotal: roundDecimal(internalTransfersInTotal, 3),
    internalTransfersOutTotal: roundDecimal(internalTransfersOutTotal, 3),
    netSystemAccumulationExcludingTransfers: roundDecimal(
      externalAdditionsTotal - externalRemovalsTotal + adjustments,
      3
    ),
    transferDoubleCountCheckPassed:
      Math.abs(roundDecimal(internalTransfersInTotal - internalTransfersOutTotal, 3)) < 0.01,
  };
}

// ============================================================================
// MODULE 3: SAFE & ECONOMICAL SLUDGE HANDLING RECOMMENDATION ENGINE
// ============================================================================

export type TechnologyEligibilityStatus =
  | 'eligible'
  | 'conditionally_eligible'
  | 'not_eligible'
  | 'pending_technical_review'
  | 'pending_compliance_verification';

export interface RecommendationTechnologyInput {
  technologyId: number;
  techCode: string;
  techName: string;
  category: string;
  isReferenceAssumption: boolean;
  feasibilityStatus: string;
  operatingCapacityValue?: number | null;
  operatingCapacityUnit?: string | null;
  expectedOutputQtyNote?: string | null;
  dewateringPerformanceVerified: boolean;
  equipmentAvailability: string; // available_onsite | trial_unit | to_be_procured | unavailable
  requiredAuthorisationStatus: string; // verified | pending_verification | expired | suspended | invalid | not_required
  authorisationRef?: string | null;
  authorisationExpiryDate?: string | null;
  technicalFeasibilityScore?: number | null;
  environmentalComplianceScore?: number | null;
  operationalSuitabilityScore?: number | null;
  scoreVerificationStatus?: string | null;
  technicalAssessmentSource?: string | null;
  environmentalAssessmentSource?: string | null;
  operationalAssessmentSource?: string | null;
  assessorName?: string | null;
  assessmentDate?: string | null;
  // Latest CAPEX quotation
  totalCapexInr?: number | null;
  capexEvidenceSource?: string | null;
  capexVerificationStatus?: string | null;
  quotationNo?: string | null;
  quotationDate?: string | null;
  // Latest OPEX scenario
  energyCostInr?: number | null;
  chemicalCostInr?: number | null;
  labourCostInr?: number | null;
  maintenanceCostInr?: number | null;
  disposalCostInr?: number | null;
  otherOperatingCostInr?: number | null;
  annualDrySolidsTonnes?: number | null;
  annualOperatingCostInr?: number | null;
  costPerTonneDsInr?: number | null;
  paybackPeriodYears?: number | null;
  opexEvidenceSource?: string | null;
  opexVerificationStatus?: string | null;
  opexBasisNote?: string | null;
}

export interface ScreenedTechnologyOutcome {
  technologyId: number;
  techCode: string;
  techName: string;
  category: string;
  eligibilityStatus: TechnologyEligibilityStatus;
  screeningReasons: string[];
  complianceNotes: string[];
  technicalNotes: string[];
  missingInformation: string[];
  totalCapexInr: number | null;
  annualOperatingCostInr: number | null;
  costPerTonneDsInr: number | null;
  paybackPeriodYears: number | null;
  costBasisProvenance: string;
  costComplete: boolean;
  eligibleForRanking: boolean;
  costRank: number | null;
}

export interface HandlingRecommendationEvaluation {
  evaluationDate: string;
  situationSummary: string;
  actionUrgency: 'immediate_attention' | 'critical' | 'warning' | 'verification_required' | 'routine';
  whyActionRequired: string;
  recommendationStatus: 'recommended' | 'pending_verification' | 'no_reliable_recommendation';
  staleInventoryBlocked: boolean;
  triggeringStorage: {
    storageId: number;
    storageName: string;
    alertLevel: StorageAlertLevel;
    forecastQualityStatus: StorageForecastQualityStatus;
    isStale: boolean;
    daysRemaining: number | null;
    provisionalDaysRemaining: number | null;
    lastMeasurementDate: string | null;
    daysSinceLastMeasurement: number | null;
  } | null;
  involvedStreams: Array<{
    id: number;
    streamName: string;
    sludgeType?: string;
    latestBatchCode?: string | null;
  }>;
  headlineMessage: string;
  recommendedTechnologyId: number | null;
  recommendedTechName: string | null;
  recommendedReason: string;
  recommendedNextAction: string;
  operatorApprovalRequired: true;
  screenedTechnologies: ScreenedTechnologyOutcome[];
  missingInformation: string[];
  evidenceSources: string[];
}

export function evaluateHandlingRecommendations(params: {
  evaluationDate: string;
  plantName: string;
  requiredDailySludgeM3?: number | null;
  latestMoisturePct?: number | null;
  latestTsPct?: number | null;
  wasteClassifications: Array<{
    id: number;
    classificationStatus: string;
    scheduledCategory?: string | null;
    legalBasis?: string | null;
  }>;
  consentDocuments: Array<{
    id: number;
    documentName: string;
    verificationStatus: string;
    validityDate?: string | null;
  }>;
  regulatoryRules: Array<{
    id: number;
    ruleCode: string;
    applicabilityStatus: string;
    disposalRoute?: string | null;
    storageLimitDays?: number | null;
  }>;
  storageForecasts: StorageForecastResult[];
  involvedStreams?: Array<{
    id: number;
    streamName: string;
    sludgeType?: string;
    latestBatchCode?: string | null;
  }>;
  technologies: RecommendationTechnologyInput[];
}): HandlingRecommendationEvaluation {
  const missingInformation: string[] = [];
  const evidenceSources: string[] = [];
  const involvedStreams = params.involvedStreams ?? [];

  // 1. Storage situation assessment & stale inventory safeguards
  const urgentStorage = params.storageForecasts.filter(
    (s) => s.alertLevel === 'immediate_attention' || s.alertLevel === 'critical' || s.alertLevel === 'warning'
  );
  const confirmedUrgent = urgentStorage.filter((s) => !s.isStale);
  const staleUnits = params.storageForecasts.filter((s) => s.isStale);
  const staleExceededUnits = staleUnits.filter((s) => s.remainingCapacity !== null && s.remainingCapacity <= 0);
  const mostUrgent = [...params.storageForecasts].sort((a, b) => {
    const rank = (lvl: StorageAlertLevel) =>
      lvl === 'immediate_attention'
        ? 0
        : lvl === 'critical'
        ? 1
        : lvl === 'warning'
        ? 2
        : lvl === 'stale_data'
        ? 3
        : 4;
    const d = rank(a.alertLevel) - rank(b.alertLevel);
    if (d !== 0) return d;
    return (a.daysRemaining ?? a.provisionalDaysRemaining ?? 9999) - (b.daysRemaining ?? b.provisionalDaysRemaining ?? 9999);
  })[0];

  const triggeringStorage = mostUrgent
    ? {
        storageId: mostUrgent.storageId,
        storageName: mostUrgent.storageName,
        alertLevel: mostUrgent.alertLevel,
        forecastQualityStatus: mostUrgent.forecastQualityStatus,
        isStale: mostUrgent.isStale,
        daysRemaining: mostUrgent.daysRemaining,
        provisionalDaysRemaining: mostUrgent.provisionalDaysRemaining,
        lastMeasurementDate: mostUrgent.lastMeasurementDate,
        daysSinceLastMeasurement: mostUrgent.daysSinceLastMeasurement,
      }
    : null;

  // Stale safeguard: if storage forecasts exist and the driving storage is stale without a fresh confirmed urgent alert, block confident forecast-driven recommendation
  const staleInventoryBlocked =
    params.storageForecasts.length > 0 &&
    confirmedUrgent.length === 0 &&
    staleUnits.length > 0 &&
    (mostUrgent?.isStale === true || params.storageForecasts.every((s) => s.isStale));

  if (staleUnits.length > 0) {
    missingInformation.push(
      `Physical inventory verification required for stale storage unit(s): ${staleUnits
        .map((s) => `${s.storageName} (last measured ${s.lastMeasurementDate || 'unrecorded'})`)
        .join(', ')}`
    );
  }

  let actionUrgency: HandlingRecommendationEvaluation['actionUrgency'] = 'routine';
  let whyActionRequired = 'Routine operational comparison of sludge handling alternatives.';
  if (staleExceededUnits.length > 0 && confirmedUrgent.length === 0) {
    actionUrgency = 'immediate_attention';
    const su = staleExceededUnits[0];
    whyActionRequired = `Recorded inventory for "${su.storageName}" (${su.currentInventory}/${su.usableCapacity} ${su.inventoryUnit}) exceeds usable capacity, but measurement is stale (${su.lastMeasurementDate || 'unrecorded'}). Verify physical tank/yard level immediately before executing handling action.`;
  } else if (staleInventoryBlocked && mostUrgent) {
    actionUrgency = 'verification_required';
    whyActionRequired = `Storage measurement for "${mostUrgent.storageName}" is stale (${mostUrgent.daysSinceLastMeasurement ?? 'unknown'} days since ${mostUrgent.lastMeasurementDate || 'unrecorded'}). Do not rely on stale forecast alone; update physical inventory measurement first.`;
  } else if (mostUrgent?.alertLevel === 'immediate_attention') {
    actionUrgency = 'immediate_attention';
    whyActionRequired = `Storage unit "${mostUrgent.storageName}" has reached or exceeded usable capacity (${mostUrgent.currentInventory}/${mostUrgent.usableCapacity} ${mostUrgent.inventoryUnit}). Immediate safe handling or authorised off-site dispatch planning is required.`;
  } else if (mostUrgent?.alertLevel === 'critical') {
    actionUrgency = 'critical';
    whyActionRequired = `Critical storage warning: "${mostUrgent.storageName}" is projected to reach usable capacity in ${mostUrgent.daysRemaining} day(s) (expected ${mostUrgent.expectedExhaustionDate}).`;
  } else if (mostUrgent?.alertLevel === 'warning') {
    actionUrgency = 'warning';
    whyActionRequired = `Storage warning: "${mostUrgent.storageName}" has ${mostUrgent.daysRemaining} day(s) of usable capacity remaining (expected ${mostUrgent.expectedExhaustionDate}).`;
  }

  if (involvedStreams.length > 0) {
    evidenceSources.push(
      `Sludge Streams / Batches: ${involvedStreams
        .map((s) => `${s.streamName}${s.latestBatchCode ? ` (${s.latestBatchCode})` : ''}`)
        .join(', ')}`
    );
  }

  // 2. Plant-wide sludge characterisation & compliance gates
  const hasLabSludgeCharacterisation =
    params.latestTsPct !== null &&
    params.latestTsPct !== undefined &&
    params.latestMoisturePct !== null &&
    params.latestMoisturePct !== undefined;
  if (!hasLabSludgeCharacterisation) {
    missingInformation.push('Verified sludge moisture (%) and wet-basis Total Solids (TS%) laboratory results');
  } else {
    evidenceSources.push(`Sludge Lab Characterisation: TS ${params.latestTsPct}%, Moisture ${params.latestMoisturePct}%`);
  }

  const verifiedClassifications = params.wasteClassifications.filter(
    (w) => w.classificationStatus === 'verified_hazardous' || w.classificationStatus === 'verified_non_hazardous'
  );
  const hasVerifiedWasteClassification = verifiedClassifications.length > 0;
  if (!hasVerifiedWasteClassification) {
    missingInformation.push('Verified plant waste classification (hazardous vs non-hazardous)');
  } else {
    evidenceSources.push(
      `Waste Classification: ${verifiedClassifications.map((w) => w.scheduledCategory || w.classificationStatus).join(', ')}`
    );
  }

  const validVerifiedConsentDocs = params.consentDocuments.filter((c) => {
    if (c.verificationStatus !== 'verified') return false;
    if (c.validityDate && c.validityDate < params.evaluationDate) return false;
    return true;
  });
  const expiredVerifiedConsentDocs = params.consentDocuments.filter(
    (c) => c.validityDate && c.validityDate < params.evaluationDate
  );
  const hasValidConsent = validVerifiedConsentDocs.length > 0;
  if (!hasValidConsent) {
    missingInformation.push(
      expiredVerifiedConsentDocs.length > 0
        ? `Valid non-expired plant consent/authorisation document (existing consent expired on ${expiredVerifiedConsentDocs[0].validityDate})`
        : 'Verified plant KSPCB Consent / Authorisation document'
    );
  } else {
    evidenceSources.push(`Plant Consent: ${validVerifiedConsentDocs.map((c) => c.documentName).join(', ')}`);
  }

  // 3. Screen each technology option strictly BEFORE comparing costs
  const screenedTechnologies: ScreenedTechnologyOutcome[] = params.technologies.map((t) => {
    const screeningReasons: string[] = [];
    const complianceNotes: string[] = [];
    const technicalNotes: string[] = [];
    const techMissing: string[] = [];

    let hasHardIneligible = false;
    let hasPendingCompliance = false;
    let hasPendingTechnical = false;
    let hasConditionalFlag = false;

    // A. Authorisation & Compliance checks
    if (t.requiredAuthorisationStatus !== 'not_required') {
      const authStatusNorm = String(t.requiredAuthorisationStatus || 'pending_verification').toLowerCase();
      if (authStatusNorm === 'expired' || authStatusNorm === 'suspended' || authStatusNorm === 'invalid') {
        hasHardIneligible = true;
        const msg = `Technology authorisation is ${authStatusNorm}${t.authorisationExpiryDate ? ` (expiry ${t.authorisationExpiryDate})` : ''}.`;
        screeningReasons.push(msg);
        complianceNotes.push(msg);
      } else {
        const authCheck = evaluateAuthorisationValidity({
          entityLabel: t.techName,
          authorisationStatus: t.requiredAuthorisationStatus,
          expiryDate: t.authorisationExpiryDate,
          closureDate: params.evaluationDate,
        });
        if (!authCheck.valid) {
          if (t.authorisationExpiryDate && params.evaluationDate > t.authorisationExpiryDate) {
            hasHardIneligible = true;
            screeningReasons.push(...authCheck.reasons);
            complianceNotes.push(...authCheck.reasons);
          } else {
            hasPendingCompliance = true;
            const msg = `Technology authorisation pending verification (${t.requiredAuthorisationStatus}).`;
            screeningReasons.push(msg);
            complianceNotes.push(msg);
            techMissing.push('Verified technology/regulatory authorisation');
          }
        } else {
          complianceNotes.push(
            `Authorisation verified${t.authorisationRef ? ` (${t.authorisationRef})` : ''}${t.authorisationExpiryDate ? `, valid until ${t.authorisationExpiryDate}` : ''}.`
          );
        }
      }
    } else {
      complianceNotes.push('No separate equipment authorisation required beyond plant consent.');
    }

    if (!hasVerifiedWasteClassification) {
      hasPendingCompliance = true;
      complianceNotes.push('Plant waste classification is unverified — compliance screening incomplete.');
    }
    if (!hasValidConsent) {
      if (expiredVerifiedConsentDocs.length > 0 && validVerifiedConsentDocs.length === 0) {
        hasHardIneligible = true;
        const msg = `Plant consent/authorisation expired on ${expiredVerifiedConsentDocs[0].validityDate}.`;
        screeningReasons.push(msg);
        complianceNotes.push(msg);
      } else {
        hasPendingCompliance = true;
        complianceNotes.push('Plant KSPCB consent/authorisation document pending verification.');
      }
    }

    // B. Equipment availability & Capacity checks
    if (t.equipmentAvailability === 'unavailable') {
      hasHardIneligible = true;
      const msg = 'Equipment unavailable at plant or via approved vendor.';
      screeningReasons.push(msg);
      technicalNotes.push(msg);
    } else if (t.equipmentAvailability === 'to_be_procured' || t.equipmentAvailability === 'trial_unit') {
      hasConditionalFlag = true;
      technicalNotes.push(`Equipment availability: ${t.equipmentAvailability.replace(/_/g, ' ')}.`);
    } else {
      technicalNotes.push('Equipment available on-site.');
    }

    if (
      params.requiredDailySludgeM3 != null &&
      params.requiredDailySludgeM3 > 0 &&
      t.operatingCapacityValue != null &&
      t.operatingCapacityValue > 0 &&
      t.operatingCapacityUnit &&
      isVolumeUnit(t.operatingCapacityUnit.replace(/\/day$/i, ''))
    ) {
      const baseUnit = t.operatingCapacityUnit.replace(/\/day$/i, '');
      const capM3Day = convertVolume(t.operatingCapacityValue, baseUnit, 'm3');
      if (capM3Day < params.requiredDailySludgeM3) {
        hasHardIneligible = true;
        const msg = `Rated capacity (${roundDecimal(capM3Day, 2)} m³/day) is inadequate for required daily load (${roundDecimal(params.requiredDailySludgeM3, 2)} m³/day).`;
        screeningReasons.push(msg);
        technicalNotes.push(msg);
      } else {
        technicalNotes.push(
          `Capacity adequate (${roundDecimal(capM3Day, 2)} m³/day vs ${roundDecimal(params.requiredDailySludgeM3, 2)} m³/day load).`
        );
      }
    } else if (t.operatingCapacityValue == null) {
      techMissing.push('Verified equipment operating capacity');
    }

    // C. Technical characterisation, performance & assessment checks
    if (!hasLabSludgeCharacterisation) {
      hasPendingTechnical = true;
      const msg = 'Sludge laboratory characterisation (Moisture % and wet-basis TS%) is missing.';
      screeningReasons.push(msg);
      technicalNotes.push(msg);
      techMissing.push('Sludge moisture % and TS % laboratory results');
    }
    if (t.isReferenceAssumption) {
      hasPendingTechnical = true;
      const msg = 'Marked as reference assumption only — site-specific technical confirmation required.';
      screeningReasons.push(msg);
      technicalNotes.push(msg);
      techMissing.push('Site-specific technical confirmation (non-reference assumption)');
    }
    if (
      t.technicalFeasibilityScore == null ||
      t.environmentalComplianceScore == null ||
      t.operationalSuitabilityScore == null ||
      t.scoreVerificationStatus !== 'verified'
    ) {
      hasPendingTechnical = true;
      const msg = 'Verified multi-criteria engineering assessment scores (T/E/O) are incomplete or unverified.';
      screeningReasons.push(msg);
      technicalNotes.push(msg);
      techMissing.push('Verified technical, environmental, and operational scores');
    }
    if (!t.dewateringPerformanceVerified) {
      hasConditionalFlag = true;
      technicalNotes.push('Site dewatering/drying performance trial pending verification.');
    }
    if (t.feasibilityStatus === 'requires_site_trial') {
      hasConditionalFlag = true;
      technicalNotes.push('Requires site jar/bench trial prior to full-scale commitment.');
    }

    // D. Final Eligibility Determination (never treat missing info as eligible)
    let eligibilityStatus: TechnologyEligibilityStatus = 'eligible';
    if (hasHardIneligible) {
      eligibilityStatus = 'not_eligible';
    } else if (hasPendingCompliance) {
      eligibilityStatus = 'pending_compliance_verification';
    } else if (hasPendingTechnical) {
      eligibilityStatus = 'pending_technical_review';
    } else if (hasConditionalFlag) {
      eligibilityStatus = 'conditionally_eligible';
      screeningReasons.push('Technically & compliance cleared with stated operational conditions (trial/procurement).');
    } else {
      screeningReasons.push('Passed technical, capacity, characterisation, and compliance screening.');
    }

    // E. Cost verification (CAPEX strictly separate from OPEX)
    let annualOperatingCostInr = t.annualOperatingCostInr ?? null;
    let costPerTonneDsInr = t.costPerTonneDsInr ?? null;
    let paybackPeriodYears = t.paybackPeriodYears ?? null;
    if (
      annualOperatingCostInr === null &&
      t.energyCostInr != null &&
      t.chemicalCostInr != null &&
      t.labourCostInr != null &&
      t.maintenanceCostInr != null &&
      t.disposalCostInr != null &&
      t.annualDrySolidsTonnes != null &&
      t.annualDrySolidsTonnes > 0
    ) {
      const calc = calculateTechnologyCosts({
        energyCostInr: t.energyCostInr,
        chemicalCostInr: t.chemicalCostInr,
        labourCostInr: t.labourCostInr,
        maintenanceCostInr: t.maintenanceCostInr,
        disposalCostInr: t.disposalCostInr,
        otherOperatingCostInr: t.otherOperatingCostInr ?? 0,
        annualDrySolidsTonnes: t.annualDrySolidsTonnes,
        capitalCostInr: t.totalCapexInr ?? null,
      });
      annualOperatingCostInr = calc.annualOperatingCostInr;
      costPerTonneDsInr = calc.costPerTonneDsInr;
      paybackPeriodYears = calc.paybackPeriodYears;
    }

    const totalCapexInr = t.totalCapexInr ?? null;
    const hasCapex = totalCapexInr !== null && totalCapexInr !== undefined;
    const hasOpex = costPerTonneDsInr !== null && annualOperatingCostInr !== null;
    if (!hasCapex) techMissing.push('CAPEX quotation figure');
    if (!hasOpex) techMissing.push('Annual OPEX & cost per tonne DS');

    const costComplete = hasCapex && hasOpex;
    const capexVerified = t.capexVerificationStatus === 'verified';
    const opexVerified = t.opexVerificationStatus === 'verified';
    const costBasisProvenance = !costComplete
      ? 'Incomplete cost data — cannot claim cheapest option'
      : capexVerified && opexVerified
      ? `Verified supplier quote (${t.quotationNo || 'ref'}) + verified OPEX (${t.opexEvidenceSource || 'log'})`
      : `Preliminary/unverified estimate (${t.capexEvidenceSource || 'CAPEX source'}, ${t.opexEvidenceSource || 'OPEX source'})`;

    if (costComplete && (!capexVerified || !opexVerified)) {
      techMissing.push('Verification of supplier CAPEX quotation and/or OPEX scenario');
    }

    const eligibleForRanking =
      (eligibilityStatus === 'eligible' || eligibilityStatus === 'conditionally_eligible') &&
      costComplete &&
      capexVerified &&
      opexVerified;

    if (costComplete && (!capexVerified || !opexVerified)) {
      screeningReasons.push('Cost data present but awaiting engineering verification before ranking.');
    } else if (!costComplete) {
      screeningReasons.push('Missing CAPEX or OPEX/tonne DS — excluded from lowest-cost ranking.');
    }

    return {
      technologyId: t.technologyId,
      techCode: t.techCode,
      techName: t.techName,
      category: t.category,
      eligibilityStatus,
      screeningReasons,
      complianceNotes,
      technicalNotes,
      missingInformation: Array.from(new Set(techMissing)),
      totalCapexInr,
      annualOperatingCostInr,
      costPerTonneDsInr,
      paybackPeriodYears,
      costBasisProvenance,
      costComplete,
      eligibleForRanking,
      costRank: null as number | null,
    };
  });

  // 4. Rank strictly eligible + cost-complete + verified technologies by lowest cost/tonne DS
  const rankable = screenedTechnologies
    .filter((s) => s.eligibleForRanking && s.costPerTonneDsInr !== null)
    .sort((a, b) => {
      const opexDiff = (a.costPerTonneDsInr ?? Infinity) - (b.costPerTonneDsInr ?? Infinity);
      if (Math.abs(opexDiff) > 0.01) return opexDiff;
      if (a.eligibilityStatus !== b.eligibilityStatus) {
        return a.eligibilityStatus === 'eligible' ? -1 : 1;
      }
      return (a.totalCapexInr ?? Infinity) - (b.totalCapexInr ?? Infinity);
    });

  rankable.forEach((item, idx) => {
    item.costRank = idx + 1;
  });

  const allMissing = Array.from(
    new Set([...missingInformation, ...screenedTechnologies.flatMap((s) => s.missingInformation)])
  );

  if (staleInventoryBlocked) {
    return {
      evaluationDate: params.evaluationDate,
      situationSummary: `${params.plantName}: storage measurement is stale for ${staleUnits.length} unit(s); physical verification required before confident forecast-driven recommendation.`,
      actionUrgency,
      whyActionRequired,
      recommendationStatus: 'pending_verification',
      staleInventoryBlocked: true,
      triggeringStorage,
      involvedStreams,
      headlineMessage:
        staleExceededUnits.length > 0
          ? 'Immediate capacity warning on stale inventory — physical inventory verification required before issuing recommendation.'
          : 'Pending inventory verification — physical storage measurement is stale and must be verified before relying on a forecast-driven recommendation.',
      recommendedTechnologyId: null,
      recommendedTechName: null,
      recommendedReason:
        'Storage inventory data exceeds the configured validity period. Technology screening is shown below for reference, but a confident forecast-driven recommendation is withheld until physical inventory is verified.',
      recommendedNextAction:
        'Measure and verify current physical sludge inventory in Storage Forecasting, then re-run recommendation evaluation.',
      operatorApprovalRequired: true,
      screenedTechnologies,
      missingInformation: allMissing,
      evidenceSources,
    };
  }

  if (rankable.length === 0) {
    return {
      evaluationDate: params.evaluationDate,
      situationSummary: `${params.plantName}: ${urgentStorage.length} storage alert(s) active; ${params.technologies.length} technology option(s) evaluated, 0 qualified with verified technical, compliance, and cost evidence.`,
      actionUrgency,
      whyActionRequired,
      recommendationStatus: 'no_reliable_recommendation',
      staleInventoryBlocked: false,
      triggeringStorage,
      involvedStreams,
      headlineMessage:
        'No reliable recommendation can be made. Additional technical or compliance information is required.',
      recommendedTechnologyId: null,
      recommendedTechName: null,
      recommendedReason:
        'None of the configured handling technologies passed safety, compliance, technical verification, and complete verified CAPEX/OPEX cost checks simultaneously.',
      recommendedNextAction:
        'Complete pending laboratory characterisation, verify KSPCB consent & waste classification, verify technology authorisations, and supply verified CAPEX/OPEX figures before selecting a handling option. All operational decisions remain under authorised human control.',
      operatorApprovalRequired: true,
      screenedTechnologies,
      missingInformation: allMissing,
      evidenceSources,
    };
  }

  const winner = rankable[0];
  evidenceSources.push(`Selected Option Cost Basis: ${winner.costBasisProvenance}`);

  const ineligibleCount = screenedTechnologies.filter((s) => !s.eligibleForRanking).length;
  const provisionalForecastNote =
    mostUrgent?.forecastQualityStatus === 'provisional'
      ? ' Note: triggering storage forecast is provisional (limited observation span or outlier-affected).'
      : '';
  const recommendedReason = `${winner.techName} is the lowest-cost verified ${winner.eligibilityStatus.replace(/_/g, ' ')} handling option at ₹${winner.costPerTonneDsInr?.toLocaleString()}/tonne DS (Annual OPEX ₹${winner.annualOperatingCostInr?.toLocaleString()}; separate CAPEX ₹${winner.totalCapexInr?.toLocaleString()}), having passed compliance and technical screening. ${ineligibleCount} other option(s) were screened out or withheld due to missing/expired evidence.${provisionalForecastNote}`;

  return {
    evaluationDate: params.evaluationDate,
    situationSummary: `${params.plantName}: ${urgentStorage.length} storage warning/critical unit(s); ${rankable.length} qualified option(s) ranked.`,
    actionUrgency,
    whyActionRequired,
    recommendationStatus: 'recommended',
    staleInventoryBlocked: false,
    triggeringStorage,
    involvedStreams,
    headlineMessage: `Recommended Safe & Economical Option: ${winner.techName} (₹${winner.costPerTonneDsInr?.toLocaleString()}/tonne DS)`,
    recommendedTechnologyId: winner.technologyId,
    recommendedTechName: winner.techName,
    recommendedReason,
    recommendedNextAction: `Submit "${winner.techName}" for authorised operator/EHS review and approval prior to scheduling equipment operation or waste handling. No automated equipment actuation or dispatch is performed.`,
    operatorApprovalRequired: true,
    screenedTechnologies,
    missingInformation: allMissing,
    evidenceSources,
  };
}
