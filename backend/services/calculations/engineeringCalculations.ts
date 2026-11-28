export type DataQualityStatus =
  | 'confirmed'
  | 'provisional'
  | 'estimated'
  | 'unavailable'
  | 'pending_verification';

export type RecordProvenanceTag =
  | 'actual_expert_record'
  | 'provisional_classification'
  | 'pending_verification'
  | 'illustrative_demonstration'
  | 'calculated_output';

export interface CalculationInputItem {
  name: string;
  value: number | string | null;
  unit: string;
  recordId?: string | number;
}

export interface CalculationProvenance {
  formulaId: string;
  formulaVersion: string;
  formulaExpression: string;
  inputs: CalculationInputItem[];
  outputValue: number | null;
  outputUnit: string;
  equivalentLPerM3?: number | null;
  method: string;
  assumptions: string[];
  missingInputs: string[];
  warnings: string[];
  dataQualityStatus: DataQualityStatus;
  calculatedAt: string;
}

export class EngineeringValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EngineeringValidationError';
  }
}

const VOLUME_TO_LITRES: Record<string, number> = {
  mL: 0.001,
  ml: 0.001,
  L: 1,
  l: 1,
  m3: 1000,
  'm³': 1000,
  kL: 1000,
  KL: 1000,
  MLD: 1_000_000,
  KLD: 1000,
};

const MASS_TO_KG: Record<string, number> = {
  mg: 0.000001,
  g: 0.001,
  kg: 1,
  tonne: 1000,
  tonnes: 1000,
  t: 1000,
  MT: 1000,
};

const CONCENTRATION_TO_MG_PER_L: Record<string, number> = {
  'mg/L': 1,
  'g/L': 1000,
  'kg/m3': 1000,
  'kg/m³': 1000,
  ppm: 1,
};

const TIME_TO_MINUTES: Record<string, number> = {
  s: 1 / 60,
  sec: 1 / 60,
  min: 1,
  minutes: 1,
  hr: 60,
  hrs: 60,
  hours: 60,
};

export function roundDecimal(value: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

export function convertVolume(value: number, fromUnit: string, toUnit: string): number {
  if (!Number.isFinite(value)) throw new EngineeringValidationError('Volume must be a finite number.');
  const fromFactor = VOLUME_TO_LITRES[fromUnit];
  const toFactor = VOLUME_TO_LITRES[toUnit];
  if (!fromFactor || !toFactor) {
    throw new EngineeringValidationError(`Incompatible or unsupported volume units: ${fromUnit} -> ${toUnit}`);
  }
  return (value * fromFactor) / toFactor;
}

export function convertMass(value: number, fromUnit: string, toUnit: string): number {
  if (!Number.isFinite(value)) throw new EngineeringValidationError('Mass must be a finite number.');
  const fromFactor = MASS_TO_KG[fromUnit];
  const toFactor = MASS_TO_KG[toUnit];
  if (!fromFactor || !toFactor) {
    throw new EngineeringValidationError(`Incompatible or unsupported mass units: ${fromUnit} -> ${toUnit}`);
  }
  return (value * fromFactor) / toFactor;
}

export function convertConcentration(value: number, fromUnit: string, toUnit: string): number {
  if (!Number.isFinite(value)) throw new EngineeringValidationError('Concentration must be a finite number.');
  const fromFactor = CONCENTRATION_TO_MG_PER_L[fromUnit];
  const toFactor = CONCENTRATION_TO_MG_PER_L[toUnit];
  if (!fromFactor || !toFactor) {
    throw new EngineeringValidationError(`Incompatible concentration units: ${fromUnit} -> ${toUnit}`);
  }
  return (value * fromFactor) / toFactor;
}

export function convertDurationMinutes(value: number, fromUnit: string): number {
  if (!Number.isFinite(value)) throw new EngineeringValidationError('Duration must be finite.');
  const factor = TIME_TO_MINUTES[fromUnit];
  if (!factor) throw new EngineeringValidationError(`Unsupported duration unit: ${fromUnit}`);
  return value * factor;
}

/**
 * Resolve effective wastewater volume in m³ strictly via:
 * Option A: direct wastewaterVolume + wastewaterUnit
 * Option B: wastewaterMassKg + explicit wastewaterDensityKgM3
 * Never silently equates 1 tonne = 1 m³ without explicit wastewater density.
 */
export function resolveWastewaterVolumeM3(params: {
  wastewaterVolume?: number | null;
  wastewaterUnit?: string | null;
  wastewaterMassKg?: number | null;
  wastewaterDensityKgM3?: number | null;
  wastewaterDensityIsAssumed?: boolean;
}): {
  volumeM3: number | null;
  methodNote: string;
  isEstimated: boolean;
  missingInputs: string[];
  inputs: CalculationInputItem[];
} {
  if (params.wastewaterVolume !== null && params.wastewaterVolume !== undefined) {
    if (params.wastewaterVolume <= 0) {
      throw new EngineeringValidationError('Wastewater treated volume must be greater than zero.');
    }
    const unit = params.wastewaterUnit || 'L';
    const volumeM3 = convertVolume(params.wastewaterVolume, unit, 'm3');
    return {
      volumeM3,
      methodNote: 'Option A: Measured wastewater treated volume',
      isEstimated: false,
      missingInputs: [],
      inputs: [{ name: 'Wastewater treated (Option A)', value: roundDecimal(volumeM3, 3), unit: 'm³' }],
    };
  }

  if (
    params.wastewaterMassKg !== null &&
    params.wastewaterMassKg !== undefined &&
    params.wastewaterDensityKgM3 !== null &&
    params.wastewaterDensityKgM3 !== undefined
  ) {
    if (params.wastewaterMassKg <= 0 || params.wastewaterDensityKgM3 <= 0) {
      throw new EngineeringValidationError('Wastewater mass and density must both be greater than zero.');
    }
    if (!Number.isFinite(params.wastewaterMassKg) || !Number.isFinite(params.wastewaterDensityKgM3)) {
      throw new EngineeringValidationError('Wastewater mass and density must both be finite.');
    }
    const volumeM3 = params.wastewaterMassKg / params.wastewaterDensityKgM3;
    if (!Number.isFinite(volumeM3) || volumeM3 <= 0) {
      throw new EngineeringValidationError('Derived wastewater volume must be finite and greater than zero.');
    }
    return {
      volumeM3,
      methodNote: params.wastewaterDensityIsAssumed
        ? `Option B: Wastewater mass / approved assumed density (${params.wastewaterDensityKgM3} kg/m³)`
        : `Option B: Wastewater mass / measured density (${params.wastewaterDensityKgM3} kg/m³)`,
      isEstimated: Boolean(params.wastewaterDensityIsAssumed),
      missingInputs: [],
      inputs: [
        { name: 'Wastewater mass (Option B)', value: roundDecimal(params.wastewaterMassKg, 2), unit: 'kg' },
        { name: 'Wastewater density (Option B)', value: params.wastewaterDensityKgM3, unit: 'kg/m³' },
        { name: 'Derived wastewater volume', value: roundDecimal(volumeM3, 3), unit: 'm³' },
      ],
    };
  }

  const missing: string[] = [];
  if (params.wastewaterMassKg != null) {
    missing.push('Wastewater density (kg/m³) required to convert wastewater mass to volume (m³)');
  } else {
    missing.push('Wastewater treated volume (m³) or wastewater mass (kg) with explicit density (kg/m³)');
  }
  return {
    volumeM3: null,
    methodNote: 'Unavailable',
    isEstimated: false,
    missingInputs: missing,
    inputs: [],
  };
}

/**
 * 6.3 Generation Metric A — Wet-sludge-volume intensity (m³/m³, with L/m³ equivalent)
 * Transfers, withdrawals, and inventory readings MUST NOT be counted as generation.
 */
export function calculateWetSludgeVolumeIntensity(params: {
  sludgeEvents: Array<{
    id: string | number;
    quantity: number;
    unit: string;
    eventType: string;
    verificationStatus?: string;
    reportingPeriod: string;
    isScenarioOverride?: boolean;
  }>;
  wastewaterVolume: number | null;
  wastewaterUnit: string;
  wastewaterMassKg?: number | null;
  wastewaterDensityKgM3?: number | null;
  wastewaterDensityIsAssumed?: boolean;
  reportingPeriod: string;
  includeProvisional?: boolean;
}): CalculationProvenance {
  const now = new Date().toISOString();
  const missingInputs: string[] = [];
  const warnings: string[] = [];
  const assumptions: string[] = [
    'Only events classified as newly_generated_sludge (or provisional_generation when explicitly requested) for the matching reporting period are summed.',
    'Transfers, withdrawals, dispatches, and inventory readings are excluded to prevent double-counting.',
    'Computed outputs are reported in m³/m³ (with exact L/m³ equivalence: 1 m³/m³ = 1,000 L/m³).',
  ];

  const wwResolved = resolveWastewaterVolumeM3({
    wastewaterVolume: params.wastewaterVolume,
    wastewaterUnit: params.wastewaterUnit,
    wastewaterMassKg: params.wastewaterMassKg,
    wastewaterDensityKgM3: params.wastewaterDensityKgM3,
    wastewaterDensityIsAssumed: params.wastewaterDensityIsAssumed,
  });
  missingInputs.push(...wwResolved.missingInputs);
  if (wwResolved.methodNote !== 'Unavailable') {
    assumptions.push(wwResolved.methodNote);
  }

  const eligibleEvents = params.sludgeEvents.filter((ev) => {
    if (ev.reportingPeriod !== params.reportingPeriod) return false;
    if (ev.quantity < 0) {
      throw new EngineeringValidationError(`Negative sludge quantity in event ${ev.id}.`);
    }
    if (ev.eventType === 'newly_generated_sludge') return true;
    if (params.includeProvisional && ev.eventType === 'provisional_generation') return true;
    return false;
  });

  if (eligibleEvents.length === 0) {
    missingInputs.push('Confirmed newly generated sludge volume for reporting period');
  }

  if (wwResolved.volumeM3 === null || eligibleEvents.length === 0) {
    return {
      formulaId: 'GEN_WET_VOL_INTENSITY',
      formulaVersion: '1.2.0',
      formulaExpression:
        'Wet sludge volume intensity (m³/m³) = Newly generated wet sludge volume (m³) / Wastewater treated volume (m³); equivalent L/m³ = m³/m³ × 1,000',
      inputs: [
        ...wwResolved.inputs,
        { name: 'Eligible generation events', value: eligibleEvents.length, unit: 'events' },
      ],
      outputValue: null,
      outputUnit: 'm³/m³',
      equivalentLPerM3: null,
      method: 'Direct volumetric ratio',
      assumptions,
      missingInputs,
      warnings,
      dataQualityStatus: 'unavailable',
      calculatedAt: now,
    };
  }

  let totalSludgeM3 = 0;
  let hasProvisional = false;
  let hasScenarioOverride = false;
  const inputs: CalculationInputItem[] = [...wwResolved.inputs];

  for (const ev of eligibleEvents) {
    const volM3 = convertVolume(ev.quantity, ev.unit, 'm3');
    totalSludgeM3 += volM3;
    if (ev.eventType === 'provisional_generation' || ev.verificationStatus === 'pending_verification') {
      hasProvisional = true;
    }
    if (ev.isScenarioOverride) {
      hasScenarioOverride = true;
    }
    inputs.push({
      name: `Sludge event (${ev.eventType}${ev.isScenarioOverride ? ' · scenario' : ''})`,
      value: roundDecimal(volM3, 4),
      unit: 'm³',
      recordId: ev.id,
    });
  }

  if (hasProvisional) {
    warnings.push('Includes provisional sludge record(s) pending confirmation of generation classification.');
  }
  if (hasScenarioOverride) {
    warnings.push('Analytical scenario active: designated stream transfer included as provisional generation for scenario testing only.');
  }

  const intensity = roundDecimal(totalSludgeM3 / wwResolved.volumeM3, 4);
  const equivalentLPerM3 = roundDecimal((totalSludgeM3 * 1000) / wwResolved.volumeM3, 2);
  const status: DataQualityStatus =
    hasProvisional || hasScenarioOverride ? 'provisional' : wwResolved.isEstimated ? 'estimated' : 'confirmed';

  return {
    formulaId: 'GEN_WET_VOL_INTENSITY',
    formulaVersion: '1.2.0',
    formulaExpression:
      'Wet sludge volume intensity (m³/m³) = Newly generated wet sludge volume (m³) / Wastewater treated volume (m³); equivalent L/m³ = m³/m³ × 1,000',
    inputs,
    outputValue: intensity,
    outputUnit: 'm³/m³',
    equivalentLPerM3,
    method: hasProvisional || hasScenarioOverride ? 'Provisional volumetric ratio' : 'Confirmed volumetric ratio',
    assumptions,
    missingInputs: [],
    warnings,
    dataQualityStatus: status,
    calculatedAt: now,
  };
}

/**
 * 6.4 Generation Metric B — Wet sludge mass per m³ of wastewater treated (kg/m³)
 * Distinguishes measured density from explicit approved density assumptions.
 */
export function calculateWetSludgeMassIntensity(params: {
  wetSludgeMassKg?: number | null;
  wetSludgeVolumeL?: number | null;
  sludgeDensityKgM3?: number | null;
  densitySourceType?: 'measured' | 'approved_assumption' | 'unspecified' | 'unverified';
  densityVerificationStatus?: 'confirmed' | 'approved_assumption' | 'unverified' | 'pending_verification';
  densityAssumptionSource?: string | null;
  wastewaterVolumeM3: number | null;
  wastewaterMassKg?: number | null;
  wastewaterDensityKgM3?: number | null;
  wastewaterDensityIsAssumed?: boolean;
}): CalculationProvenance {
  const now = new Date().toISOString();
  const missingInputs: string[] = [];
  const warnings: string[] = [];
  const assumptions: string[] = [
    'Sludge generation mass intensity is expressed per cubic metre (m³) of wastewater treated.',
  ];

  const wwResolved = resolveWastewaterVolumeM3({
    wastewaterVolume: params.wastewaterVolumeM3,
    wastewaterUnit: 'm3',
    wastewaterMassKg: params.wastewaterMassKg,
    wastewaterDensityKgM3: params.wastewaterDensityKgM3,
    wastewaterDensityIsAssumed: params.wastewaterDensityIsAssumed,
  });
  missingInputs.push(...wwResolved.missingInputs);

  let effectiveSludgeMassKg: number | null = null;
  let sludgeMassMethod = '';
  let usesAssumption = wwResolved.isEstimated;

  if (params.wetSludgeMassKg !== null && params.wetSludgeMassKg !== undefined) {
    if (!Number.isFinite(params.wetSludgeMassKg) || params.wetSludgeMassKg < 0) {
      throw new EngineeringValidationError('Wet sludge mass must be finite and cannot be negative.');
    }
    effectiveSludgeMassKg = params.wetSludgeMassKg;
    sludgeMassMethod = 'Directly measured wet sludge mass per m³ wastewater treated';
  } else if (params.wetSludgeVolumeL !== null && params.wetSludgeVolumeL !== undefined) {
    if (!Number.isFinite(params.wetSludgeVolumeL) || params.wetSludgeVolumeL < 0) {
      throw new EngineeringValidationError('Wet sludge volume must be finite and cannot be negative.');
    }
    if (params.sludgeDensityKgM3 !== null && params.sludgeDensityKgM3 !== undefined) {
      if (!Number.isFinite(params.sludgeDensityKgM3) || params.sludgeDensityKgM3 <= 0) {
        throw new EngineeringValidationError('Sludge density must be finite and greater than zero.');
      }
    }
    const measuredDensityVerified =
      params.densitySourceType === 'measured' && params.densityVerificationStatus === 'confirmed';
    const approvedDensityVerified =
      params.densitySourceType === 'approved_assumption' &&
      params.densityVerificationStatus === 'approved_assumption' &&
      Boolean(params.densityAssumptionSource?.trim());
    if (params.sludgeDensityKgM3 == null || (!measuredDensityVerified && !approvedDensityVerified)) {
      missingInputs.push(
        'Confirmed measured sludge density or explicitly approved density assumption with source'
      );
    } else {
      effectiveSludgeMassKg = (params.wetSludgeVolumeL / 1000) * params.sludgeDensityKgM3;
    }
    if (effectiveSludgeMassKg !== null && approvedDensityVerified) {
      usesAssumption = true;
      sludgeMassMethod = 'Derived from wet sludge volume and explicit approved sludge density assumption';
      const src = params.densityAssumptionSource!.trim();
      assumptions.push(`Estimated mass using approved density (${params.sludgeDensityKgM3} kg/m³; source: ${src}).`);
      warnings.push('Mass intensity is estimated using an approved density assumption rather than direct gravimetric weighing.');
    } else if (effectiveSludgeMassKg !== null && measuredDensityVerified) {
      sludgeMassMethod = 'Derived from wet sludge volume and measured stream sludge density per m³ wastewater';
    }
    if (effectiveSludgeMassKg !== null && !Number.isFinite(effectiveSludgeMassKg)) {
      throw new EngineeringValidationError('Derived wet sludge mass must be finite.');
    }
  } else {
    missingInputs.push('Directly measured wet sludge mass (kg), or wet sludge volume with validated density');
  }

  if (missingInputs.length > 0 || effectiveSludgeMassKg === null || wwResolved.volumeM3 === null) {
    return {
      formulaId: 'GEN_WET_MASS_INTENSITY',
      formulaVersion: '1.2.0',
      formulaExpression: 'Wet sludge mass intensity (kg/m³) = Wet sludge mass (kg) / Wastewater treated volume (m³)',
      inputs: [
        ...wwResolved.inputs,
        { name: 'Wet sludge mass', value: effectiveSludgeMassKg, unit: 'kg' },
      ],
      outputValue: null,
      outputUnit: 'kg/m³',
      method: 'Unavailable — missing required mass or volume inputs',
      assumptions,
      missingInputs,
      warnings: [
        'Wet sludge mass intensity cannot be calculated without measured wet sludge mass (or stream-validated sludge density) and wastewater volume (m³). Wet volume remains reported independently.',
      ],
      dataQualityStatus: 'unavailable',
      calculatedAt: now,
    };
  }

  const result = roundDecimal(effectiveSludgeMassKg / wwResolved.volumeM3, 3);
  if (!Number.isFinite(result)) {
    throw new EngineeringValidationError('Wet sludge mass intensity must be finite.');
  }

  return {
    formulaId: 'GEN_WET_MASS_INTENSITY',
    formulaVersion: '1.2.0',
    formulaExpression: 'Wet sludge mass intensity (kg/m³) = Wet sludge mass (kg) / Wastewater treated volume (m³)',
    inputs: [
      { name: 'Wet sludge mass', value: roundDecimal(effectiveSludgeMassKg, 2), unit: 'kg' },
      ...wwResolved.inputs,
    ],
    outputValue: result,
    outputUnit: 'kg/m³',
    method: sludgeMassMethod,
    assumptions,
    missingInputs: [],
    warnings,
    dataQualityStatus: usesAssumption ? 'estimated' : 'confirmed',
    calculatedAt: now,
  };
}

/**
 * 6.5 Generation Metric C — Dry-solids intensity (kg DS/m³ wastewater treated)
 * Strictly requires verified TS% matching stream/period (or explicit override) and explicit Option A/Option B wastewater volume.
 * Never equates 1 tonne wastewater = 1 m³ without explicit wastewater density.
 */
export function calculateDrySolidsIntensity(params: {
  wetSludgeMassKg?: number | null;
  wetSludgeVolumeL?: number | null;
  sludgeDensityKgM3?: number | null;
  densitySourceType?: 'measured' | 'approved_assumption' | 'unspecified' | 'unverified';
  densityVerificationStatus?: 'confirmed' | 'approved_assumption' | 'unverified' | 'pending_verification';
  densityAssumptionSource?: string | null;
  totalSolidsPercent: number | null;
  tsSampleMeta?: string | null;
  tsOverrideReason?: string | null;
  wastewaterVolumeM3?: number | null;
  wastewaterMassKg?: number | null;
  wastewaterDensityKgM3?: number | null;
  wastewaterDensityIsAssumed?: boolean;
}): CalculationProvenance {
  const now = new Date().toISOString();
  const missingInputs: string[] = [];
  const warnings: string[] = [];
  const assumptions: string[] = ['Sludge dry-solids generation is expressed per m³ of wastewater treated.'];
  let usesEstimation = false;

  let wetMassKg: number | null = null;
  if (params.wetSludgeMassKg !== null && params.wetSludgeMassKg !== undefined) {
    if (!Number.isFinite(params.wetSludgeMassKg) || params.wetSludgeMassKg < 0) {
      throw new EngineeringValidationError('Wet sludge mass must be finite and cannot be negative.');
    }
    wetMassKg = params.wetSludgeMassKg;
  } else if (params.wetSludgeVolumeL !== null && params.wetSludgeVolumeL !== undefined) {
    if (!Number.isFinite(params.wetSludgeVolumeL) || params.wetSludgeVolumeL < 0) {
      throw new EngineeringValidationError('Wet sludge volume must be finite and cannot be negative.');
    }
    if (params.sludgeDensityKgM3 !== null && params.sludgeDensityKgM3 !== undefined) {
      if (!Number.isFinite(params.sludgeDensityKgM3) || params.sludgeDensityKgM3 <= 0) {
        throw new EngineeringValidationError('Sludge density must be finite and greater than zero.');
      }
    }
    const measuredDensityVerified =
      params.densitySourceType === 'measured' && params.densityVerificationStatus === 'confirmed';
    const approvedDensityVerified =
      params.densitySourceType === 'approved_assumption' &&
      params.densityVerificationStatus === 'approved_assumption' &&
      Boolean(params.densityAssumptionSource?.trim());
    if (params.sludgeDensityKgM3 == null || (!measuredDensityVerified && !approvedDensityVerified)) {
      missingInputs.push(
        'Confirmed measured sludge density or explicitly approved density assumption with source'
      );
    } else {
      wetMassKg = (params.wetSludgeVolumeL / 1000) * params.sludgeDensityKgM3;
    }
    if (wetMassKg !== null && approvedDensityVerified) {
      usesEstimation = true;
      assumptions.push(
        `Sludge density used approved assumption (${params.sludgeDensityKgM3} kg/m³; ${params.densityAssumptionSource!.trim()}).`
      );
    }
    if (wetMassKg !== null && !Number.isFinite(wetMassKg)) {
      throw new EngineeringValidationError('Derived wet sludge mass must be finite.');
    }
  } else {
    missingInputs.push('Wet sludge mass (or volume with stream-matched validated sludge density)');
  }

  if (params.totalSolidsPercent === null || params.totalSolidsPercent === undefined) {
    missingInputs.push('Verified Total Solids (TS %) for this sludge stream and reporting period');
  } else if (!Number.isFinite(params.totalSolidsPercent) || params.totalSolidsPercent < 0 || params.totalSolidsPercent > 100) {
    throw new EngineeringValidationError('Total solids percentage must be between 0 and 100.');
  }

  const wwResolved = resolveWastewaterVolumeM3({
    wastewaterVolume: params.wastewaterVolumeM3,
    wastewaterUnit: 'm3',
    wastewaterMassKg: params.wastewaterMassKg,
    wastewaterDensityKgM3: params.wastewaterDensityKgM3,
    wastewaterDensityIsAssumed: params.wastewaterDensityIsAssumed,
  });
  missingInputs.push(...wwResolved.missingInputs);
  if (wwResolved.isEstimated) usesEstimation = true;
  if (wwResolved.methodNote !== 'Unavailable') assumptions.push(wwResolved.methodNote);

  if (params.tsOverrideReason) {
    warnings.push(`Explicit TS sample override active: ${params.tsOverrideReason}`);
    assumptions.push(`TS sample override applied (${params.tsSampleMeta || 'auditable link'}): ${params.tsOverrideReason}`);
  } else if (params.tsSampleMeta) {
    assumptions.push(`TS sample matched: ${params.tsSampleMeta}`);
  }

  if (missingInputs.length > 0 || wetMassKg === null || params.totalSolidsPercent === null || wwResolved.volumeM3 === null) {
    return {
      formulaId: 'GEN_DRY_SOLIDS_INTENSITY',
      formulaVersion: '1.2.0',
      formulaExpression:
        'Dry solids intensity (kg DS/m³) = (Wet sludge mass (kg) × TS% / 100) / Wastewater treated volume (m³)',
      inputs: [
        { name: 'Wet sludge mass', value: wetMassKg !== null ? roundDecimal(wetMassKg, 2) : null, unit: 'kg' },
        { name: 'Total solids', value: params.totalSolidsPercent, unit: '%' },
        ...wwResolved.inputs,
      ],
      outputValue: null,
      outputUnit: 'kg DS/m³',
      method: 'Unavailable',
      assumptions,
      missingInputs,
      warnings: [
        'Dry-solids generation unavailable. A verified TS result for this sludge stream and reporting period (and valid sludge mass/density & Option A/B wastewater volume) is required.',
      ],
      dataQualityStatus: 'unavailable',
      calculatedAt: now,
    };
  }

  const drySolidsMassKg = wetMassKg * (params.totalSolidsPercent / 100);
  const intensity = roundDecimal(drySolidsMassKg / wwResolved.volumeM3, 3);
  if (!Number.isFinite(drySolidsMassKg) || !Number.isFinite(intensity)) {
    throw new EngineeringValidationError('Derived dry-solids intensity must be finite.');
  }

  return {
    formulaId: 'GEN_DRY_SOLIDS_INTENSITY',
    formulaVersion: '1.2.0',
    formulaExpression:
      'Dry solids intensity (kg DS/m³) = (Wet sludge mass (kg) × TS% / 100) / Wastewater treated volume (m³)',
    inputs: [
      { name: 'Wet sludge mass', value: roundDecimal(wetMassKg, 2), unit: 'kg' },
      { name: 'Total solids', value: params.totalSolidsPercent, unit: '%', recordId: params.tsSampleMeta ?? undefined },
      { name: 'Dry solids mass', value: roundDecimal(drySolidsMassKg, 2), unit: 'kg DS' },
      ...wwResolved.inputs,
    ],
    outputValue: intensity,
    outputUnit: 'kg DS/m³',
    method: params.tsOverrideReason
      ? 'Mass × overridden verified TS% per m³ wastewater treated'
      : 'Mass × stream-verified TS% per m³ wastewater treated',
    assumptions,
    missingInputs: [],
    warnings,
    dataQualityStatus: usesEstimation ? 'estimated' : params.tsOverrideReason ? 'provisional' : 'confirmed',
    calculatedAt: now,
  };
}

/**
 * 6.6 Generation Metric D — TSS mass balance (analytical route, distinct from total sludge generation)
 * Never silently substitutes influentFlow when effluentFlow is missing unless assumeEqualFlow === true.
 */
export function calculateTssMassBalance(params: {
  influentFlowM3Day: number | null;
  effluentFlowM3Day?: number | null;
  influentTssMgL: number | null;
  effluentTssMgL: number | null;
  assumeEqualFlow?: boolean;
  equalFlowReason?: string | null;
  equalFlowSource?: string | null;
}): {
  influentLoadKgDay: number | null;
  effluentLoadKgDay: number | null;
  netTssRemovalKgDay: number | null;
  netTssRemovalKgM3: number | null;
  provenance: CalculationProvenance;
} {
  const now = new Date().toISOString();
  const missingInputs: string[] = [];
  const warnings: string[] = [];
  const assumptions: string[] = [
    'Net TSS removal is a wastewater-solids-removal metric and is not automatically equal to total sludge generation (chemical precipitates and biological growth also contribute).',
  ];

  if (params.influentFlowM3Day === null || params.influentFlowM3Day === undefined) {
    missingInputs.push('Influent flow (m³/day)');
  }
  const usingEqualFlowScenario =
    (params.effluentFlowM3Day === null || params.effluentFlowM3Day === undefined) && Boolean(params.assumeEqualFlow);

  if (usingEqualFlowScenario) {
    if (!params.equalFlowReason || params.equalFlowReason.trim().length < 3) {
      throw new EngineeringValidationError(
        'Explicit equal-flow assumption requires a documented engineering reason.'
      );
    }
    if (!params.equalFlowSource || params.equalFlowSource.trim().length < 2) {
      throw new EngineeringValidationError(
        'Explicit equal-flow assumption requires a documented flow source/reference.'
      );
    }
  }

  const effFlow =
    params.effluentFlowM3Day !== null && params.effluentFlowM3Day !== undefined
      ? params.effluentFlowM3Day
      : params.assumeEqualFlow
      ? params.influentFlowM3Day ?? null
      : null;

  if (effFlow === null || effFlow === undefined) {
    missingInputs.push('Effluent flow (m³/day)');
  }
  if (params.influentTssMgL === null || params.influentTssMgL === undefined) {
    missingInputs.push('Influent TSS (mg/L)');
  }
  if (params.effluentTssMgL === null || params.effluentTssMgL === undefined) {
    missingInputs.push('Treated effluent TSS (mg/L)');
  }

  if (
    missingInputs.length > 0 ||
    params.influentFlowM3Day === null ||
    params.influentFlowM3Day === undefined ||
    effFlow === null ||
    effFlow === undefined ||
    params.influentTssMgL === null ||
    params.influentTssMgL === undefined ||
    params.effluentTssMgL === null ||
    params.effluentTssMgL === undefined
  ) {
    return {
      influentLoadKgDay: null,
      effluentLoadKgDay: null,
      netTssRemovalKgDay: null,
      netTssRemovalKgM3: null,
      provenance: {
        formulaId: 'GEN_TSS_MASS_BALANCE',
        formulaVersion: '1.3.0',
        formulaExpression:
          'Net TSS removal (kg/day) = (Influent Flow × Influent TSS / 1000) - (Effluent Flow × Effluent TSS / 1000); per m³ = Net TSS removal / Influent Flow',
        inputs: [
          { name: 'Influent flow', value: params.influentFlowM3Day ?? null, unit: 'm³/day' },
          { name: 'Effluent flow', value: params.effluentFlowM3Day ?? null, unit: 'm³/day' },
          { name: 'Influent TSS', value: params.influentTssMgL ?? null, unit: 'mg/L' },
          { name: 'Effluent TSS', value: params.effluentTssMgL ?? null, unit: 'mg/L' },
        ],
        outputValue: null,
        outputUnit: 'kg/m³',
        method: 'Unavailable — missing required flow or TSS measurements',
        assumptions,
        missingInputs,
        warnings: [
          `TSS mass balance unavailable — missing: ${missingInputs.join(', ')}. Treated wastewater volume is never silently substituted for influent flow.`,
        ],
        dataQualityStatus: 'unavailable',
        calculatedAt: now,
      },
    };
  }

  if (params.influentFlowM3Day < 0 || effFlow < 0 || params.influentTssMgL < 0 || params.effluentTssMgL < 0) {
    throw new EngineeringValidationError('Flow and TSS measurements cannot be negative.');
  }

  if (usingEqualFlowScenario) {
    assumptions.push(
      `Explicit equal-flow assumption enabled (Effluent flow set equal to Influent flow ${roundDecimal(
        effFlow,
        3
      )} m³/day). Reason: ${params.equalFlowReason}. Source: ${params.equalFlowSource}.`
    );
    warnings.push(
      `Provisional TSS balance using explicit equal-flow assumption (${params.equalFlowReason} | Source: ${params.equalFlowSource}).`
    );
  }

  const infLoad = roundDecimal((params.influentFlowM3Day * params.influentTssMgL) / 1000, 3);
  const effLoad = roundDecimal((effFlow * params.effluentTssMgL) / 1000, 3);
  const netRemoval = roundDecimal(infLoad - effLoad, 3);
  const netRemovalKgM3 = params.influentFlowM3Day > 0 ? roundDecimal(netRemoval / params.influentFlowM3Day, 4) : null;
  if (params.influentFlowM3Day === 0) {
    warnings.push('Influent flow is zero; per-m³ TSS removal intensity cannot be computed.');
  }

  return {
    influentLoadKgDay: infLoad,
    effluentLoadKgDay: effLoad,
    netTssRemovalKgDay: netRemoval,
    netTssRemovalKgM3: netRemovalKgM3,
    provenance: {
      formulaId: 'GEN_TSS_MASS_BALANCE',
      formulaVersion: '1.3.0',
      formulaExpression:
        'Net TSS removal per m³ (kg/m³) = (Influent TSS load - Treated-effluent TSS load) / Influent flow (m³)',
      inputs: [
        { name: 'Influent flow', value: roundDecimal(params.influentFlowM3Day, 3), unit: 'm³/day' },
        {
          name: usingEqualFlowScenario ? 'Effluent flow (Assumed equal)' : 'Effluent flow',
          value: roundDecimal(effFlow, 3),
          unit: 'm³/day',
        },
        { name: 'Influent TSS load', value: infLoad, unit: 'kg/day' },
        { name: 'Treated effluent TSS load', value: effLoad, unit: 'kg/day' },
      ],
      outputValue: netRemovalKgM3,
      outputUnit: 'kg/m³',
      method: usingEqualFlowScenario
        ? 'Wastewater TSS mass balance (Explicitly assumed equal influent and effluent flow)'
        : 'Wastewater TSS mass balance per m³ measured influent flow',
      assumptions,
      missingInputs: [],
      warnings,
      dataQualityStatus: netRemovalKgM3 === null ? 'unavailable' : usingEqualFlowScenario ? 'provisional' : 'confirmed',
      calculatedAt: now,
    },
  };
}

/**
 * 7.4 Moisture and Total Solids from raw laboratory measurements
 */
export function calculateMoistureAndTotalSolids(params: {
  emptyContainerMassG: number;
  containerPlusWetMassG: number;
  containerPlusDryMassG: number;
}): {
  wetSampleMassG: number;
  drySampleMassG: number;
  moisturePercent: number;
  totalSolidsPercent: number;
  provenance: CalculationProvenance;
} {
  const { emptyContainerMassG, containerPlusWetMassG, containerPlusDryMassG } = params;
  if (emptyContainerMassG < 0 || containerPlusWetMassG < 0 || containerPlusDryMassG < 0) {
    throw new EngineeringValidationError('Container and sample masses cannot be negative.');
  }
  const wetSampleMassG = roundDecimal(containerPlusWetMassG - emptyContainerMassG, 4);
  const drySampleMassG = roundDecimal(containerPlusDryMassG - emptyContainerMassG, 4);

  if (wetSampleMassG <= 0) {
    throw new EngineeringValidationError(
      'Wet sample mass must be positive (Container + wet mass must exceed empty container mass).'
    );
  }
  if (drySampleMassG < 0) {
    throw new EngineeringValidationError('Dry sample mass cannot be negative.');
  }
  if (drySampleMassG > wetSampleMassG) {
    throw new EngineeringValidationError('Dry sample mass cannot exceed wet sample mass.');
  }

  const moisturePercent = roundDecimal(((wetSampleMassG - drySampleMassG) / wetSampleMassG) * 100, 2);
  const totalSolidsPercent = roundDecimal((drySampleMassG / wetSampleMassG) * 100, 2);

  return {
    wetSampleMassG,
    drySampleMassG,
    moisturePercent,
    totalSolidsPercent,
    provenance: {
      formulaId: 'LAB_MOISTURE_TS',
      formulaVersion: '1.0.0',
      formulaExpression: 'Moisture (%) = (Wet - Dry) / Wet × 100; TS (%) = Dry / Wet × 100',
      inputs: [
        { name: 'Empty container mass', value: emptyContainerMassG, unit: 'g' },
        { name: 'Container + wet sludge', value: containerPlusWetMassG, unit: 'g' },
        { name: 'Container + dry sludge', value: containerPlusDryMassG, unit: 'g' },
        { name: 'Wet sample mass', value: wetSampleMassG, unit: 'g' },
        { name: 'Dry sample mass', value: drySampleMassG, unit: 'g' },
      ],
      outputValue: moisturePercent,
      outputUnit: '%',
      method: 'Gravimetric oven-dry calculation',
      assumptions: ['All three masses measured on the same analytical container and sample in grams.'],
      missingInputs: [],
      warnings: [],
      dataQualityStatus: 'confirmed',
      calculatedAt: new Date().toISOString(),
    },
  };
}

/**
 * 7.5 Settling test calculation (mL/L)
 */
export function calculateSettledSludgeVolume(params: {
  initialSampleVolumeMl: number;
  settledSludgeVolumeMl: number;
  durationMinutes: number | null;
  testMethod: string | null;
}): {
  settledVolumeMlPerL: number;
  provenance: CalculationProvenance;
} {
  if (params.initialSampleVolumeMl <= 0) {
    throw new EngineeringValidationError('Initial sample volume must be greater than zero.');
  }
  if (params.settledSludgeVolumeMl < 0 || params.settledSludgeVolumeMl > params.initialSampleVolumeMl) {
    throw new EngineeringValidationError('Settled volume must be between 0 and initial sample volume.');
  }

  const initialLitres = params.initialSampleVolumeMl / 1000;
  const settledVolumeMlPerL = roundDecimal(params.settledSludgeVolumeMl / initialLitres, 2);
  const warnings: string[] = [];
  let status: DataQualityStatus = 'confirmed';

  if (!params.durationMinutes || !params.testMethod) {
    status = 'pending_verification';
    warnings.push(
      'Settling duration and/or test method unconfirmed — do not treat automatically as SV30 or MLSS.'
    );
  }

  return {
    settledVolumeMlPerL,
    provenance: {
      formulaId: 'LAB_SETTLED_VOLUME',
      formulaVersion: '1.0.0',
      formulaExpression: 'Settled sludge volume (mL/L) = Settled volume (mL) / Initial sample volume (L)',
      inputs: [
        { name: 'Initial sample volume', value: params.initialSampleVolumeMl, unit: 'mL' },
        { name: 'Settled sludge volume', value: params.settledSludgeVolumeMl, unit: 'mL' },
        { name: 'Duration', value: params.durationMinutes, unit: 'minutes' },
      ],
      outputValue: settledVolumeMlPerL,
      outputUnit: 'mL/L',
      method: params.testMethod || 'Unconfirmed settling observation',
      assumptions: ['Normalized to 1 L initial volume basis.'],
      missingInputs: !params.durationMinutes || !params.testMethod ? ['Confirmed settling duration / test method'] : [],
      warnings,
      dataQualityStatus: status,
      calculatedAt: new Date().toISOString(),
    },
  };
}

/**
 * 7.6 Dewaterability filter cake calculation
 */
export function calculateCakeSolidsAndMoisture(params: {
  wetCakeMassG: number;
  dryCakeMassG: number;
}): {
  cakeTsPercent: number;
  cakeMoisturePercent: number;
  provenance: CalculationProvenance;
} {
  if (params.wetCakeMassG <= 0) {
    throw new EngineeringValidationError('Wet filter-cake mass must be greater than zero.');
  }
  if (params.dryCakeMassG < 0 || params.dryCakeMassG > params.wetCakeMassG) {
    throw new EngineeringValidationError('Dry filter-cake mass must be between 0 and wet filter-cake mass.');
  }
  const cakeTsPercent = roundDecimal((params.dryCakeMassG / params.wetCakeMassG) * 100, 2);
  const cakeMoisturePercent = roundDecimal(((params.wetCakeMassG - params.dryCakeMassG) / params.wetCakeMassG) * 100, 2);

  return {
    cakeTsPercent,
    cakeMoisturePercent,
    provenance: {
      formulaId: 'LAB_CAKE_SOLIDS',
      formulaVersion: '1.0.0',
      formulaExpression: 'Cake TS (%) = Dry cake mass / Wet cake mass × 100; Cake Moisture (%) = 100 - Cake TS (%)',
      inputs: [
        { name: 'Wet filter-cake mass', value: params.wetCakeMassG, unit: 'g' },
        { name: 'Dry filter-cake mass', value: params.dryCakeMassG, unit: 'g' },
      ],
      outputValue: cakeTsPercent,
      outputUnit: '%',
      method: 'Gravimetric filter-cake analysis',
      assumptions: ['Compare dewaterability only across comparable filtration pressure, duration, and conditioning conditions.'],
      missingInputs: [],
      warnings: [],
      dataQualityStatus: 'confirmed',
      calculatedAt: new Date().toISOString(),
    },
  };
}

/**
 * 9.3 Batch Volume Reduction (stage-wise and overall) with strict inter-stage continuity
 *     and density-verified separated-liquid dry-solids balance (no hidden 1 kg/L fallback).
 */
export interface BatchAdjustmentRecordInput {
  deltaVolumeL: number;
  reason: string;
  operatorName: string;
  adjustmentDate: string;
  relatedBatchId?: number;
}

export function calculateVolumeReduction(params: {
  originalVolumeL: number;
  tolerancePercent?: number;
  stages: Array<{
    stageName: string;
    beforeVolumeL: number;
    afterVolumeL: number;
    adjustmentRecord?: BatchAdjustmentRecordInput | null;
    beforeTsPercent?: number | null;
    afterTsPercent?: number | null;
    beforeMassKg?: number | null;
    afterMassKg?: number | null;
    separatedLiquidMassKg?: number | null;
    separatedLiquidL?: number | null;
    separatedLiquidDensityKgM3?: number | null;
    separatedLiquidDensitySource?: string | null;
    separatedLiquidTsPercent?: number | null;
  }>;
}): {
  stageResults: Array<{
    stageName: string;
    stageReductionPercent: number;
    cumulativeReductionPercent: number;
    drySolidsBalanceNote: string;
    separatedLiquidDrySolidsKg: number | null;
    separatedLiquidStatus: 'confirmed' | 'unavailable' | 'not_measured';
    continuityStatus: 'validated' | 'adjusted_with_reason';
  }>;
  overallReductionPercent: number;
  finalVolumeL: number;
  finalVolumeM3: number;
  provenance: CalculationProvenance;
} {
  if (params.originalVolumeL <= 0) {
    throw new EngineeringValidationError('Original batch volume must be greater than zero.');
  }
  if (params.stages.length === 0) {
    throw new EngineeringValidationError('At least one handling stage is required.');
  }

  const tolerancePct = params.tolerancePercent ?? 1.0;
  let expectedBeforeL = params.originalVolumeL;
  const warnings: string[] = [];

  const stageResults = params.stages.map((st, idx) => {
    if (st.beforeVolumeL <= 0 || st.afterVolumeL < 0) {
      throw new EngineeringValidationError(`Invalid volumes in stage ${st.stageName}.`);
    }
    if (st.afterVolumeL > st.beforeVolumeL) {
      throw new EngineeringValidationError(
        `After volume cannot exceed before volume in stage ${st.stageName} for volume reduction.`
      );
    }

    const adjRec = st.adjustmentRecord ?? null;
    if (adjRec && adjRec.deltaVolumeL !== 0) {
      if (
        !adjRec.reason ||
        adjRec.reason.trim().length < 3 ||
        !adjRec.operatorName ||
        adjRec.operatorName.trim().length < 2 ||
        !adjRec.adjustmentDate ||
        adjRec.adjustmentDate.trim().length < 4
      ) {
        throw new EngineeringValidationError(
          `Documented adjustment record for stage ${idx + 1} (${st.stageName}) must include non-zero quantity, reason, operator, and date.`
        );
      }
    }

    const adjustmentDeltaL = adjRec ? adjRec.deltaVolumeL : 0;
    const adjustedExpectedL = expectedBeforeL + adjustmentDeltaL;
    const deltaL = Math.abs(st.beforeVolumeL - adjustedExpectedL);
    const allowedDeltaL = Math.max(0.01, (Math.abs(adjustedExpectedL) * tolerancePct) / 100);
    let continuityStatus: 'validated' | 'adjusted_with_reason' = 'validated';

    if (deltaL > allowedDeltaL) {
      throw new EngineeringValidationError(
        `Volume continuity error in stage ${idx + 1} (${st.stageName}): expected beforeVolumeL near ${roundDecimal(
          adjustedExpectedL,
          2
        )} L (±${tolerancePct}%), got ${st.beforeVolumeL} L. Record a documented batch adjustment (with quantity, reason, operator, and date) or batch split first.`
      );
    }

    // Differences within tolerance without a documented adjustment record remain normal validated continuity.
    if (adjRec && adjRec.deltaVolumeL !== 0) {
      continuityStatus = 'adjusted_with_reason';
      warnings.push(
        `Stage ${idx + 1} (${st.stageName}) documented adjustment (${adjRec.deltaVolumeL > 0 ? '+' : ''}${roundDecimal(
          adjRec.deltaVolumeL,
          2
        )} L on ${adjRec.adjustmentDate} by ${adjRec.operatorName}): ${adjRec.reason}`
      );
    }

    const stageReductionPercent = roundDecimal(((st.beforeVolumeL - st.afterVolumeL) / st.beforeVolumeL) * 100, 2);
    const cumulativeReductionPercent = roundDecimal(
      ((params.originalVolumeL - st.afterVolumeL) / params.originalVolumeL) * 100,
      2
    );
    expectedBeforeL = st.afterVolumeL;

    // Separated liquid mass / density check (strictly no implicit 1 kg/L assumption)
    let separatedLiquidDrySolidsKg: number | null = null;
    let separatedLiquidStatus: 'confirmed' | 'unavailable' | 'not_measured' = 'not_measured';
    let liquidBasisDesc = '';

    if (st.separatedLiquidMassKg != null) {
      if (st.separatedLiquidMassKg < 0) {
        throw new EngineeringValidationError(`Separated-liquid mass cannot be negative in stage ${st.stageName}.`);
      }
      if (st.separatedLiquidTsPercent != null) {
        if (st.separatedLiquidTsPercent < 0 || st.separatedLiquidTsPercent > 100) {
          throw new EngineeringValidationError(`Separated-liquid TS% must be 0-100 in stage ${st.stageName}.`);
        }
        separatedLiquidDrySolidsKg = roundDecimal(
          st.separatedLiquidMassKg * (st.separatedLiquidTsPercent / 100),
          3
        );
        separatedLiquidStatus = 'confirmed';
        liquidBasisDesc = `measured mass ${roundDecimal(st.separatedLiquidMassKg, 2)} kg`;
      } else {
        separatedLiquidStatus = 'unavailable';
        liquidBasisDesc = 'separated-liquid TS% missing';
      }
    } else if (st.separatedLiquidL != null) {
      if (st.separatedLiquidL < 0) {
        throw new EngineeringValidationError(`Separated-liquid volume cannot be negative in stage ${st.stageName}.`);
      }
      if (st.separatedLiquidTsPercent != null) {
        if (st.separatedLiquidTsPercent < 0 || st.separatedLiquidTsPercent > 100) {
          throw new EngineeringValidationError(`Separated-liquid TS% must be 0-100 in stage ${st.stageName}.`);
        }
        if (st.separatedLiquidDensityKgM3 != null && st.separatedLiquidDensityKgM3 > 0) {
          const derivedLiquidMassKg = (st.separatedLiquidL / 1000) * st.separatedLiquidDensityKgM3;
          separatedLiquidDrySolidsKg = roundDecimal(
            derivedLiquidMassKg * (st.separatedLiquidTsPercent / 100),
            3
          );
          separatedLiquidStatus = 'confirmed';
          liquidBasisDesc = `${roundDecimal(st.separatedLiquidL, 2)} L × ${roundDecimal(
            st.separatedLiquidDensityKgM3,
            1
          )} kg/m³ (${st.separatedLiquidDensitySource || 'measured/approved density'}) = ${roundDecimal(
            derivedLiquidMassKg,
            2
          )} kg`;
        } else {
          separatedLiquidStatus = 'unavailable';
          liquidBasisDesc =
            'Separated-liquid dry solids unavailable — measured separated-liquid mass (kg) or measured/approved density (kg/m³) required (no implicit 1 kg/L assumption)';
          warnings.push(
            `Stage ${idx + 1} (${st.stageName}): separated-liquid dry solids marked unavailable because neither measured mass (kg) nor liquid density (kg/m³) was supplied.`
          );
        }
      } else {
        separatedLiquidStatus = 'unavailable';
        liquidBasisDesc = 'separated-liquid TS% missing';
      }
    }

    let drySolidsBalanceNote = 'Dry-solids balance unavailable — mass and TS% required before and after stage.';
    if (
      st.beforeMassKg != null &&
      st.afterMassKg != null &&
      st.beforeTsPercent != null &&
      st.afterTsPercent != null
    ) {
      const dsBefore = roundDecimal(st.beforeMassKg * (st.beforeTsPercent / 100), 2);
      const dsAfter = roundDecimal(st.afterMassKg * (st.afterTsPercent / 100), 2);
      if (separatedLiquidDrySolidsKg !== null) {
        const unaccountedDs = roundDecimal(dsBefore - dsAfter - separatedLiquidDrySolidsKg, 2);
        drySolidsBalanceNote = `Before DS: ${dsBefore} kg; Cake/After DS: ${dsAfter} kg; Measured separated-liquid DS: ${separatedLiquidDrySolidsKg} kg (${liquidBasisDesc}); Unaccounted dry-solids difference: ${unaccountedDs} kg`;
      } else if (separatedLiquidStatus === 'unavailable') {
        const dsDiff = roundDecimal(dsBefore - dsAfter, 2);
        drySolidsBalanceNote = `Before DS: ${dsBefore} kg; Cake/After DS: ${dsAfter} kg; Separated-liquid DS: unavailable (${liquidBasisDesc}); Gross DS difference: ${dsDiff} kg`;
      } else {
        const dsDiff = roundDecimal(dsBefore - dsAfter, 2);
        drySolidsBalanceNote = `Before DS: ${dsBefore} kg; Cake/After DS: ${dsAfter} kg; Unaccounted dry-solids difference: ${dsDiff} kg — separated-liquid solids not measured.`;
      }
    } else if (separatedLiquidStatus === 'confirmed' && separatedLiquidDrySolidsKg !== null) {
      drySolidsBalanceNote = `Separated-liquid DS: ${separatedLiquidDrySolidsKg} kg (${liquidBasisDesc}); stage before/after mass or TS% missing for full balance.`;
    } else if (separatedLiquidStatus === 'unavailable') {
      drySolidsBalanceNote = liquidBasisDesc;
    }

    return {
      stageName: st.stageName,
      stageReductionPercent,
      cumulativeReductionPercent,
      drySolidsBalanceNote,
      separatedLiquidDrySolidsKg,
      separatedLiquidStatus,
      continuityStatus,
    };
  });

  const latestVolumeL = expectedBeforeL;
  const overallReductionPercent = roundDecimal(
    ((params.originalVolumeL - latestVolumeL) / params.originalVolumeL) * 100,
    2
  );
  const originalVolumeM3 = roundDecimal(convertVolume(params.originalVolumeL, 'L', 'm3'), 4);
  const finalVolumeM3 = roundDecimal(convertVolume(latestVolumeL, 'L', 'm3'), 4);

  return {
    stageResults,
    overallReductionPercent,
    finalVolumeL: latestVolumeL,
    finalVolumeM3,
    provenance: {
      formulaId: 'VOL_REDUCTION_BATCH',
      formulaVersion: '1.3.0',
      formulaExpression:
        'Stage (%) = (Before - After)/Before × 100; Separated-liquid DS (kg) = Mass (kg) × TS% / 100',
      inputs: [
        { name: 'Original volume', value: originalVolumeM3, unit: 'm³' },
        { name: 'Final volume', value: finalVolumeM3, unit: 'm³' },
        { name: 'Continuity tolerance', value: tolerancePct, unit: '%' },
      ],
      outputValue: overallReductionPercent,
      outputUnit: '%',
      method: 'Batch sequential volume reduction with documented adjustment & mass-based separated-liquid solids',
      assumptions: [
        'Each stage input volume must match the prior stage output volume within configured tolerance; differences inside tolerance remain normal validated continuity.',
        'Non-zero batch volume adjustments require a persisted documented adjustment record (quantity, reason, operator, date, batch).',
        'Separated-liquid dry solids require measured liquid mass (kg) or measured/approved liquid density (kg/m³) — never an implicit 1 kg/L assumption.',
      ],
      missingInputs: [],
      warnings,
      dataQualityStatus: 'confirmed',
      calculatedAt: new Date().toISOString(),
    },
  };
}

/**
 * 10.1 & 10.2 Storage Utilisation & Inventory Ledger
 */
export function calculateStorageUtilisation(params: {
  currentInventory: number;
  inventoryUnit: string;
  capacity: number;
  capacityUnit: string;
}): CalculationProvenance {
  if (params.capacity <= 0) {
    throw new EngineeringValidationError('Storage capacity must be greater than zero.');
  }
  if (params.currentInventory < 0) {
    throw new EngineeringValidationError('Current inventory cannot be negative.');
  }

  let normInventory = params.currentInventory;
  if (params.inventoryUnit !== params.capacityUnit) {
    normInventory = convertVolume(params.currentInventory, params.inventoryUnit, params.capacityUnit);
  }

  const pct = roundDecimal((normInventory / params.capacity) * 100, 2);
  return {
    formulaId: 'STOR_UTILISATION',
    formulaVersion: '1.0.0',
    formulaExpression: 'Storage utilisation (%) = Current inventory / Storage capacity × 100',
    inputs: [
      { name: 'Current inventory', value: roundDecimal(normInventory, 2), unit: params.capacityUnit },
      { name: 'Storage capacity', value: params.capacity, unit: params.capacityUnit },
    ],
    outputValue: pct,
    outputUnit: '%',
    method: 'Normalized capacity ratio',
    assumptions: [],
    missingInputs: [],
    warnings: pct > 100 ? ['Inventory exceeds physical storage capacity!'] : [],
    dataQualityStatus: 'confirmed',
    calculatedAt: new Date().toISOString(),
  };
}

export function calculateClosingInventory(params: {
  openingStock: number;
  additions: number;
  removals: number;
  adjustments: number;
}): number {
  if (params.openingStock < 0 || params.additions < 0 || params.removals < 0) {
    throw new EngineeringValidationError('Opening stock, additions, and removals cannot be negative.');
  }
  const closing = roundDecimal(params.openingStock + params.additions - params.removals + params.adjustments, 3);
  if (closing < 0) {
    throw new EngineeringValidationError('Closing inventory cannot become negative.');
  }
  return closing;
}

/**
 * 12.3 & 12.4 Technology Operating Cost & Cost per Tonne Dry Solids
 */
export function calculateTechnologyCosts(params: {
  energyCostInr: number | null;
  chemicalCostInr: number | null;
  labourCostInr: number | null;
  maintenanceCostInr: number | null;
  disposalCostInr: number | null;
  otherOperatingCostInr?: number | null;
  annualDrySolidsTonnes: number | null;
  capitalCostInr?: number | null;
  annualBaselineCostInr?: number | null;
}): {
  annualOperatingCostInr: number | null;
  costPerTonneDsInr: number | null;
  paybackPeriodYears: number | null;
  provenance: CalculationProvenance;
} {
  const missingInputs: string[] = [];
  const parts: Array<[string, number | null | undefined]> = [
    ['Energy cost', params.energyCostInr],
    ['Chemical cost', params.chemicalCostInr],
    ['Labour cost', params.labourCostInr],
    ['Maintenance cost', params.maintenanceCostInr],
    ['Disposal cost', params.disposalCostInr],
  ];
  for (const [label, val] of parts) {
    if (val === null || val === undefined) missingInputs.push(label);
    else if (!Number.isFinite(val) || val < 0) {
      throw new EngineeringValidationError(`${label} must be finite and cannot be negative.`);
    }
  }
  if (params.otherOperatingCostInr != null && (!Number.isFinite(params.otherOperatingCostInr) || params.otherOperatingCostInr < 0)) {
    throw new EngineeringValidationError('Additional operating cost must be finite and cannot be negative.');
  }
  if (params.capitalCostInr != null && (!Number.isFinite(params.capitalCostInr) || params.capitalCostInr < 0)) {
    throw new EngineeringValidationError('Capital cost must be finite and cannot be negative.');
  }
  if (params.annualBaselineCostInr != null && (!Number.isFinite(params.annualBaselineCostInr) || params.annualBaselineCostInr < 0)) {
    throw new EngineeringValidationError('Baseline annual cost must be finite and cannot be negative.');
  }
  if (params.annualDrySolidsTonnes === null || params.annualDrySolidsTonnes === undefined) {
    missingInputs.push('Annual dry solids processed (tonnes DS/year)');
  } else if (!Number.isFinite(params.annualDrySolidsTonnes) || params.annualDrySolidsTonnes <= 0) {
    throw new EngineeringValidationError('Annual dry solids processed must be finite and greater than zero.');
  }

  if (missingInputs.length > 0) {
    return {
      annualOperatingCostInr: null,
      costPerTonneDsInr: null,
      paybackPeriodYears: null,
      provenance: {
        formulaId: 'TECH_COST_PER_TONNE_DS',
        formulaVersion: '1.1.0',
        formulaExpression: 'Cost per tonne DS (₹/t DS) = Annual operating cost (₹) / Annual dry solids processed (tonnes)',
        inputs: [],
        outputValue: null,
        outputUnit: '₹/tonne DS',
        method: 'Unavailable — missing cost or dry-solids throughput data',
        assumptions: ['Capital expenditure and operating expenditure are kept strictly separate.'],
        missingInputs,
        warnings: [
          'Cannot compute or rank cost per tonne DS until all required operating cost components and dry-solids throughput are supplied.',
        ],
        dataQualityStatus: 'unavailable',
        calculatedAt: new Date().toISOString(),
      },
    };
  }

  const annualOpex = roundDecimal(
    (params.energyCostInr ?? 0) +
      (params.chemicalCostInr ?? 0) +
      (params.labourCostInr ?? 0) +
      (params.maintenanceCostInr ?? 0) +
      (params.disposalCostInr ?? 0) +
      (params.otherOperatingCostInr ?? 0),
    2
  );
  if (!Number.isFinite(annualOpex)) {
    throw new EngineeringValidationError('Annual operating cost total must be finite.');
  }
  const costPerTonneDs = roundDecimal(annualOpex / (params.annualDrySolidsTonnes as number), 2);
  if (!Number.isFinite(costPerTonneDs)) {
    throw new EngineeringValidationError('Cost per tonne of dry solids must be finite.');
  }

  let paybackPeriodYears: number | null = null;
  const paybackNotes: string[] = [];
  if (params.capitalCostInr != null && params.annualBaselineCostInr != null) {
    const netSavings = params.annualBaselineCostInr - annualOpex;
    if (netSavings > 0) {
      paybackPeriodYears = roundDecimal(params.capitalCostInr / netSavings, 2);
      if (!Number.isFinite(paybackPeriodYears)) {
        throw new EngineeringValidationError('Payback period must be finite.');
      }
      paybackNotes.push(`Payback period computed strictly as CAPEX / net positive annual savings (${paybackPeriodYears} yrs).`);
    } else {
      paybackNotes.push('Payback period not applicable — verified net annual savings over baseline are not positive.');
    }
  } else {
    paybackNotes.push('Payback period withheld until verified CAPEX and verified baseline annual cost savings exist.');
  }

  return {
    annualOperatingCostInr: annualOpex,
    costPerTonneDsInr: costPerTonneDs,
    paybackPeriodYears,
    provenance: {
      formulaId: 'TECH_COST_PER_TONNE_DS',
      formulaVersion: '1.1.0',
      formulaExpression: 'Cost per tonne DS (₹/t DS) = Annual operating cost (₹) / Annual dry solids processed (tonnes)',
      inputs: [
        { name: 'Annual Operating Cost', value: annualOpex, unit: '₹/year' },
        { name: 'Annual Dry Solids Processed', value: params.annualDrySolidsTonnes, unit: 'tonnes DS/year' },
        ...(params.capitalCostInr != null
          ? [{ name: 'Capital Expenditure (kept separate)', value: params.capitalCostInr, unit: '₹' }]
          : []),
      ],
      outputValue: costPerTonneDs,
      outputUnit: '₹/tonne DS',
      method: 'Annualised OPEX per tonne DS',
      assumptions: [
        'CAPEX is excluded from OPEX/tonne DS comparison to avoid distorting operating cost metrics.',
        ...paybackNotes,
      ],
      missingInputs: [],
      warnings: [],
      dataQualityStatus: 'confirmed',
      calculatedAt: new Date().toISOString(),
    },
  };
}

export interface TechnologyComparisonWeights {
  technicalFeasibility: number;
  capex: number;
  opex: number;
  environmentalCompliance: number;
  operationalSuitability: number;
}

export interface TechnologyComparisonCandidate {
  technologyId: number;
  techName: string;
  category: string;
  isReferenceAssumption: boolean;
  totalCapexInr: number | null;
  annualOperatingCostInr: number | null;
  costPerTonneDsInr: number | null;
  technicalFeasibilityScore: number | null; // 1-5
  environmentalComplianceScore: number | null; // 1-5
  operationalSuitabilityScore: number | null; // 1-5
  paybackPeriodYears?: number | null;
  // Evidence & verification metadata (Req 7)
  capexEvidenceSource?: string | null;
  quotationNo?: string | null;
  quotationDate?: string | null;
  capexVerificationStatus?: string | null;
  opexEvidenceSource?: string | null;
  opexVerificationStatus?: string | null;
  technicalAssessmentSource?: string | null;
  environmentalAssessmentSource?: string | null;
  operationalAssessmentSource?: string | null;
  assessorName?: string | null;
  assessmentDate?: string | null;
  scoreVerificationStatus?: string | null;
}

export type TechnologyComparisonStatus =
  | 'data_incomplete'
  | 'preliminary_comparison'
  | 'engineering_review_pending'
  | 'validated_comparison';

export function evaluateTechnologyComparison(params: {
  candidates: TechnologyComparisonCandidate[];
  weights: TechnologyComparisonWeights;
}): {
  comparisonStatus: TechnologyComparisonStatus;
  rankingAllowed: boolean;
  finalRecommendationAllowed: boolean;
  verificationSummary: string;
  scoringMethod: string;
  missingInputs: string[];
  evidenceGaps: string[];
  results: Array<
    TechnologyComparisonCandidate & {
      dataComplete: boolean;
      evidenceComplete: boolean;
      verifiedForRecommendation: boolean;
      normalizedScores: {
        technicalFeasibility: number | null;
        capex: number | null;
        opex: number | null;
        environmentalCompliance: number | null;
        operationalSuitability: number | null;
      };
      weightedTotalScore: number | null;
      rank: number | null;
    }
  >;
} {
  const { weights, candidates } = params;
  const weightSum = roundDecimal(
    weights.technicalFeasibility +
      weights.capex +
      weights.opex +
      weights.environmentalCompliance +
      weights.operationalSuitability,
    4
  );
  if (Math.abs(weightSum - 100) > 0.01) {
    throw new EngineeringValidationError(`Technology criteria weights must sum to 100% (currently ${weightSum}%).`);
  }

  for (const c of candidates) {
    for (const [label, sc] of [
      ['Technical feasibility score', c.technicalFeasibilityScore],
      ['Environmental compliance score', c.environmentalComplianceScore],
      ['Operational suitability score', c.operationalSuitabilityScore],
    ] as const) {
      if (sc !== null && sc !== undefined && (sc < 1 || sc > 5)) {
        throw new EngineeringValidationError(`${c.techName}: ${label} must be between 1 and 5.`);
      }
    }
  }

  const missingInputs: string[] = [];
  const evidenceGaps: string[] = [];
  const hasText = (v?: string | null) => Boolean(v && v.trim().length >= 2);

  const candidateEvidenceStatus = candidates.map((c) => {
    const missingSources: string[] = [];
    const pendingReviews: string[] = [];

    if (c.totalCapexInr === null || c.totalCapexInr === undefined) {
      missingInputs.push(`${c.techName}: Missing CAPEX figure`);
    }
    if (c.costPerTonneDsInr === null || c.costPerTonneDsInr === undefined) {
      missingInputs.push(`${c.techName}: Missing OPEX & dry-solids throughput cost basis`);
    }
    if (c.technicalFeasibilityScore === null || c.technicalFeasibilityScore === undefined) {
      missingInputs.push(`${c.techName}: Missing Technical Feasibility score (1-5)`);
    }
    if (c.environmentalComplianceScore === null || c.environmentalComplianceScore === undefined) {
      missingInputs.push(`${c.techName}: Missing Environmental Compliance score (1-5)`);
    }
    if (c.operationalSuitabilityScore === null || c.operationalSuitabilityScore === undefined) {
      missingInputs.push(`${c.techName}: Missing Operational Suitability score (1-5)`);
    }

    if (c.isReferenceAssumption) {
      missingSources.push('Candidate marked as reference assumption only');
    }
    if (!hasText(c.capexEvidenceSource)) {
      missingSources.push('Missing CAPEX evidence source');
    }
    if (!hasText(c.quotationNo) || !hasText(c.quotationDate)) {
      missingSources.push('Missing supplier quotation reference & quotation date');
    }
    if (!hasText(c.opexEvidenceSource)) {
      missingSources.push('Missing OPEX evidence source');
    }
    if (!hasText(c.technicalAssessmentSource)) {
      missingSources.push('Missing technical assessment source');
    }
    if (!hasText(c.environmentalAssessmentSource)) {
      missingSources.push('Missing environmental assessment source');
    }
    if (!hasText(c.operationalAssessmentSource)) {
      missingSources.push('Missing operational suitability assessment source');
    }
    if (!hasText(c.assessorName) || !hasText(c.assessmentDate)) {
      missingSources.push('Missing engineering assessor name & assessment date');
    }

    if (c.capexVerificationStatus !== 'verified') {
      pendingReviews.push('CAPEX quotation verification pending');
    }
    if (c.opexVerificationStatus !== 'verified') {
      pendingReviews.push('OPEX basis verification pending');
    }
    if (c.scoreVerificationStatus !== 'verified') {
      pendingReviews.push('Engineering assessment score verification pending');
    }

    for (const msg of [...missingSources, ...pendingReviews]) {
      evidenceGaps.push(`${c.techName}: ${msg}`);
    }

    const evidenceComplete = missingSources.length === 0;
    const verifiedForRecommendation = evidenceComplete && pendingReviews.length === 0;
    return {
      technologyId: c.technologyId,
      evidenceComplete,
      verifiedForRecommendation,
      hasMissingSources: missingSources.length > 0,
      hasPendingReviews: pendingReviews.length > 0,
    };
  });

  const scoringMethod =
    'Weighted Multi-Criteria Decision Analysis (lower-is-better min-max for CAPEX & OPEX/t DS; 1-5 normalized benefit scale for technical, environmental, operational criteria; weights sum to 100%)';

  if (missingInputs.length > 0) {
    return {
      comparisonStatus: 'data_incomplete',
      rankingAllowed: false,
      finalRecommendationAllowed: false,
      verificationSummary: 'Numerical CAPEX, OPEX, or technical/environmental/operational scores are incomplete.',
      scoringMethod,
      missingInputs,
      evidenceGaps,
      results: candidates.map((c, idx) => ({
        ...c,
        dataComplete:
          c.totalCapexInr != null &&
          c.costPerTonneDsInr != null &&
          c.technicalFeasibilityScore != null &&
          c.environmentalComplianceScore != null &&
          c.operationalSuitabilityScore != null,
        evidenceComplete: candidateEvidenceStatus[idx].evidenceComplete,
        verifiedForRecommendation: false,
        normalizedScores: {
          technicalFeasibility: null,
          capex: null,
          opex: null,
          environmentalCompliance: null,
          operationalSuitability: null,
        },
        weightedTotalScore: null,
        rank: null,
      })),
    };
  }

  const capexVals = candidates.map((c) => c.totalCapexInr as number);
  const opexVals = candidates.map((c) => c.costPerTonneDsInr as number);
  const minCapex = Math.min(...capexVals);
  const maxCapex = Math.max(...capexVals);
  const minOpex = Math.min(...opexVals);
  const maxOpex = Math.max(...opexVals);

  const normCost = (val: number, min: number, max: number) =>
    max === min ? 100 : roundDecimal(((max - val) / (max - min)) * 100, 2);
  const normBenefit = (val: number) => roundDecimal(((val - 1) / 4) * 100, 2);

  const scored = candidates.map((c, idx) => {
    const nTech = normBenefit(c.technicalFeasibilityScore as number);
    const nCapex = normCost(c.totalCapexInr as number, minCapex, maxCapex);
    const nOpex = normCost(c.costPerTonneDsInr as number, minOpex, maxOpex);
    const nEnv = normBenefit(c.environmentalComplianceScore as number);
    const nOps = normBenefit(c.operationalSuitabilityScore as number);

    const weightedTotalScore = roundDecimal(
      (nTech * weights.technicalFeasibility +
        nCapex * weights.capex +
        nOpex * weights.opex +
        nEnv * weights.environmentalCompliance +
        nOps * weights.operationalSuitability) /
        100,
      2
    );

    return {
      ...c,
      dataComplete: true,
      evidenceComplete: candidateEvidenceStatus[idx].evidenceComplete,
      verifiedForRecommendation: candidateEvidenceStatus[idx].verifiedForRecommendation,
      normalizedScores: {
        technicalFeasibility: nTech,
        capex: nCapex,
        opex: nOpex,
        environmentalCompliance: nEnv,
        operationalSuitability: nOps,
      },
      weightedTotalScore,
      rank: null as number | null,
    };
  });

  const sortedIds = [...scored]
    .sort((a, b) => (b.weightedTotalScore ?? 0) - (a.weightedTotalScore ?? 0))
    .map((s) => s.technologyId);

  const ranked = scored.map((s) => ({
    ...s,
    rank: sortedIds.indexOf(s.technologyId) + 1,
  }));

  const anyMissingSources = candidateEvidenceStatus.some((s) => s.hasMissingSources);
  const anyPendingReviews = candidateEvidenceStatus.some((s) => s.hasPendingReviews);

  let comparisonStatus: TechnologyComparisonStatus = 'validated_comparison';
  let finalRecommendationAllowed = true;
  let verificationSummary =
    'All CAPEX quotations, OPEX bases, and engineering assessments are evidence-backed, reviewed, and verified.';

  if (anyMissingSources) {
    comparisonStatus = 'preliminary_comparison';
    finalRecommendationAllowed = false;
    verificationSummary =
      'Preliminary comparison only — required quotation/evidence sources, assessor details, or site-specific inputs are incomplete. Final recommendation cannot be issued.';
  } else if (anyPendingReviews) {
    comparisonStatus = 'engineering_review_pending';
    finalRecommendationAllowed = false;
    verificationSummary =
      'Evidence sources are recorded, but engineering verification/approval is pending on one or more CAPEX, OPEX, or criteria assessments. Final recommendation blocked until verified.';
  }

  return {
    comparisonStatus,
    rankingAllowed: true,
    finalRecommendationAllowed,
    verificationSummary,
    scoringMethod,
    missingInputs: [],
    evidenceGaps,
    results: ranked,
  };
}

export const ALLOWED_TS_WET_BASIS_UNITS = [
  '%',
  '% w/w',
  'percent',
  'pct',
  '% wet weight',
  '% wet basis',
  'wt%',
] as const;

export const ALLOWED_TS_WET_BASES = [
  'wet_weight',
  'sludge_wet_mass',
  'wet_basis',
  'as_received_wet',
] as const;

export function isTotalSolidsParameterName(parameterName: string | null | undefined): boolean {
  const paramLower = String(parameterName || '').trim().toLowerCase();
  return (
    (paramLower.includes('total solids') || paramLower === 'ts' || paramLower.startsWith('ts ') || paramLower.startsWith('ts(')) &&
    !paramLower.includes('tss') &&
    !paramLower.includes('suspended solids') &&
    !paramLower.includes('dissolved solids') &&
    !paramLower.includes('tds') &&
    !paramLower.includes('volatile') &&
    !paramLower.includes('settled') &&
    !paramLower.includes('cake')
  );
}

export function checkTotalSolidsMeasurement(params: {
  parameterName: string | null | undefined;
  unit: string | null | undefined;
  sampleBasis: string | null | undefined;
  resultValue?: number | null;
}): { valid: boolean; reason: string | null } {
  if (!isTotalSolidsParameterName(params.parameterName)) {
    return {
      valid: false,
      reason: `Invalid laboratory parameter "${params.parameterName}". Total Solids calculation requires a sludge Total Solids (TS) parameter.`,
    };
  }
  const unitNorm = String(params.unit || '').trim().toLowerCase();
  if (!unitNorm || !(ALLOWED_TS_WET_BASIS_UNITS as readonly string[]).includes(unitNorm)) {
    return {
      valid: false,
      reason: `Incompatible Total Solids unit "${params.unit || 'unspecified'}". Sludge TS calculations strictly require wet-basis percentage units (${ALLOWED_TS_WET_BASIS_UNITS.join(', ')}), not volumetric or concentration units.`,
    };
  }
  const basisNorm = String(params.sampleBasis || '').trim().toLowerCase();
  if (!basisNorm || !(ALLOWED_TS_WET_BASES as readonly string[]).includes(basisNorm)) {
    return {
      valid: false,
      reason: `Incompatible measurement basis "${params.sampleBasis || 'unspecified'}". Sludge TS calculations strictly require a wet-mass basis (${ALLOWED_TS_WET_BASES.join(', ')}); dry-weight, volume, wastewater, and cylinder bases cannot be used as wet-basis TS%.`,
    };
  }
  if (params.resultValue != null) {
    const num = Number(params.resultValue);
    if (!Number.isFinite(num) || num < 0 || num > 100) {
      return {
        valid: false,
        reason: `Total Solids percentage (${params.resultValue}) must be between 0% and 100% on a wet-mass basis.`,
      };
    }
  }
  return { valid: true, reason: null };
}

export function validateTotalSolidsMeasurement(params: {
  parameterName: string | null | undefined;
  unit: string | null | undefined;
  sampleBasis: string | null | undefined;
  resultValue?: number | null;
}): { normalizedUnit: '%'; normalizedBasis: 'wet_weight' } {
  const check = checkTotalSolidsMeasurement(params);
  if (!check.valid) {
    throw new EngineeringValidationError(check.reason || 'Invalid Total Solids measurement unit or basis.');
  }
  return { normalizedUnit: '%', normalizedBasis: 'wet_weight' };
}

export function evaluateAuthorisationValidity(params: {
  entityLabel: string;
  authorisationStatus: string | null | undefined;
  issueDate?: string | null;
  expiryDate?: string | null;
  validityDate?: string | null;
  dispatchDate?: string | null;
  closureDate?: string | null;
}): { valid: boolean; reasons: string[]; effectiveExpiry: string | null } {
  const reasons: string[] = [];
  const status = String(params.authorisationStatus || 'missing').trim().toLowerCase();
  const effectiveExpiry = params.expiryDate || params.validityDate || null;

  if (status !== 'verified') {
    reasons.push(
      `${params.entityLabel} authorisation status is "${status}" (must be "verified" and non-expired)`
    );
  }
  if (params.issueDate && effectiveExpiry && effectiveExpiry < params.issueDate) {
    reasons.push(
      `${params.entityLabel} authorisation expiry date (${effectiveExpiry}) precedes issue date (${params.issueDate})`
    );
  }
  if (params.issueDate) {
    if (params.dispatchDate && params.dispatchDate < params.issueDate) {
      reasons.push(
        `${params.entityLabel} authorisation was issued on ${params.issueDate}, after dispatch date ${params.dispatchDate}`
      );
    }
    if (params.closureDate && params.closureDate < params.issueDate) {
      reasons.push(
        `${params.entityLabel} authorisation was issued on ${params.issueDate}, after closure date ${params.closureDate}`
      );
    }
  }
  if (effectiveExpiry) {
    if (params.dispatchDate && params.dispatchDate > effectiveExpiry) {
      reasons.push(
        `${params.entityLabel} authorisation expired on ${effectiveExpiry}, prior to dispatch date ${params.dispatchDate}`
      );
    }
    if (params.closureDate && params.closureDate > effectiveExpiry) {
      reasons.push(
        `${params.entityLabel} authorisation expired on ${effectiveExpiry}, prior to closure date ${params.closureDate}`
      );
    }
  }

  return {
    valid: reasons.length === 0,
    reasons,
    effectiveExpiry,
  };
}

