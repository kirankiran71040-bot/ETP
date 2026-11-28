import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { apiHandler, assertPlantExists, assertSamePlant, parseIntParam, validateBody } from '../helpers';
import { writeAuditLog } from '../../db/database';
import { convertMass, convertVolume, roundDecimal } from '../../services/calculations/engineeringCalculations';
import {
  addDaysIso,
  calculateStorageForecast,
  calculateSystemStorageBalance,
  evaluateHandlingRecommendations,
  getPlantCurrentReportingDate,
  StorageForecastResult,
} from '../../services/calculations/operationsIntelligence';

export interface ReconstructedStorageInventory {
  quantity: number | null;
  measurementDate: string | null;
  measurementSource: string | null;
  reason: string | null;
}

function normalizeReconstructionQuantity(quantity: number, fromUnit: string, toUnit: string): number {
  if (fromUnit === toUnit) return quantity;
  const volumeUnits = ['m3', 'L', 'kL'];
  const massUnits = ['kg', 'g', 'tonnes'];
  if (volumeUnits.includes(fromUnit) && volumeUnits.includes(toUnit)) {
    return convertVolume(quantity, fromUnit, toUnit);
  }
  if (massUnits.includes(fromUnit) && massUnits.includes(toUnit)) {
    return convertMass(quantity, fromUnit, toUnit);
  }
  throw new Error(`Incompatible inventory units (${fromUnit} vs ${toUnit}).`);
}

export function reconstructStorageInventory(
  db: DatabaseSync,
  storage: Record<string, any>,
  movements: Array<Record<string, any>>,
  referenceDate: string,
  isHistoricalForecast: boolean
): ReconstructedStorageInventory {
  const storageId = Number(storage.id);
  const unit = String(storage.inventory_unit);
  const measurements = db
    .prepare(
      `SELECT * FROM storage_inventory_measurements
       WHERE storage_id = ? AND substr(measurement_date, 1, 10) <= ?
         AND verification_status = 'confirmed'
       ORDER BY substr(measurement_date, 1, 10) DESC, id DESC`
    )
    .all(storageId, referenceDate) as Array<Record<string, any>>;

  type Baseline = {
    quantity: number;
    date: string;
    cutoff: string;
    cutoffTimestamp: number | null;
    source: string;
    unit: string;
  };
  const candidates: Baseline[] = [];

  for (const physical of measurements) {
    const cutoff = String(physical.measurement_date);
    candidates.push({
      quantity: Number(physical.quantity),
      date: cutoff.slice(0, 10),
      cutoff,
      cutoffTimestamp: cutoff.length > 10 ? Date.parse(cutoff) : null,
      source: String(physical.source || 'Confirmed physical inventory measurement'),
      unit: String(physical.unit),
    });
  }
  if (measurements.length === 0 &&
    !isHistoricalForecast &&
    storage.verification_status === 'confirmed' &&
    storage.last_measurement_date &&
    String(storage.last_measurement_date).slice(0, 10) <= referenceDate
  ) {
    const cutoff = String(storage.last_measurement_date);
    candidates.push({
      quantity: Number(storage.current_inventory),
      date: cutoff.slice(0, 10),
      cutoff,
      cutoffTimestamp: cutoff.length > 10 ? Date.parse(cutoff) : null,
      source: String(storage.inventory_measurement_source || 'Physical inventory verification'),
      unit,
    });
  }

  if (
    storage.opening_stock_measurement_date &&
    String(storage.opening_stock_measurement_date).slice(0, 10) <= referenceDate
  ) {
    const cutoff = String(storage.opening_stock_measurement_date);
    candidates.push({
      quantity: Number(storage.opening_stock),
      date: cutoff.slice(0, 10),
      cutoff,
      cutoffTimestamp: cutoff.length > 10 ? Date.parse(cutoff) : null,
      source: 'Verified historical opening balance',
      unit,
    });
  }

  candidates.sort((a, b) => {
    const dateOrder = b.date.localeCompare(a.date);
    if (dateOrder !== 0) return dateOrder;
    if (Number.isFinite(a.cutoffTimestamp) && Number.isFinite(b.cutoffTimestamp)) {
      return (b.cutoffTimestamp as number) - (a.cutoffTimestamp as number);
    }
    return 0;
  });
  const latestDateCandidates = candidates.filter((candidate) => candidate.date === candidates[0]?.date);
  const allSameDateValues = latestDateCandidates.every(
    (candidate) =>
      candidate.quantity === latestDateCandidates[0]?.quantity &&
      candidate.unit === latestDateCandidates[0]?.unit
  );
  const cutoffTimes = latestDateCandidates.map((candidate) => candidate.cutoffTimestamp);
  const allCutoffsUnknown = cutoffTimes.every((timestamp) => timestamp === null);
  const allCutoffsKnown = cutoffTimes.every((timestamp) => Number.isFinite(timestamp));
  const sameKnownCutoff =
    allCutoffsKnown && cutoffTimes.every((timestamp) => timestamp === cutoffTimes[0]);
  if (
    latestDateCandidates.length > 1 &&
    ((!allCutoffsKnown && !allCutoffsUnknown) ||
      (allCutoffsUnknown && !allSameDateValues) ||
      (sameKnownCutoff && !allSameDateValues))
  ) {
    return {
      quantity: null,
      measurementDate: latestDateCandidates[0].date,
      measurementSource: null,
      reason: `Inventory baselines on ${latestDateCandidates[0].date} have no reliable time ordering or agreement; verify the physical inventory before forecasting.`,
    };
  }
  const baseline = candidates[0];

  if (!baseline) {
    return {
      quantity: null,
      measurementDate: null,
      measurementSource: null,
      reason: isHistoricalForecast
        ? `Historical inventory unavailable on ${referenceDate}. Forecast unavailable because no verified opening balance or confirmed physical inventory measurement exists on or before that date.`
        : 'Current inventory unavailable. Missing a verified physical inventory measurement applicable to the reporting date.',
    };
  }

  if (!Number.isFinite(baseline.quantity) || baseline.quantity < 0) {
    return {
      quantity: null,
      measurementDate: baseline.date,
      measurementSource: baseline.source,
      reason: `Inventory baseline on ${baseline.date} is invalid; investigate the recorded quantity before forecasting.`,
    };
  }

  let reconstructed: number;
  try {
    reconstructed = normalizeReconstructionQuantity(baseline.quantity, baseline.unit, unit);
  } catch (err) {
    return {
      quantity: null,
      measurementDate: baseline.date,
      measurementSource: baseline.source,
      reason: err instanceof Error ? err.message : 'Inventory measurement units are incompatible.',
    };
  }

  // Reference dates include the full day; same-day movements require a timestamp strictly after the baseline cutoff.
  for (const movement of movements) {
    if (Number(movement.storage_id) !== storageId) continue;
    const movementCutoff = String(movement.movement_date || '');
    const movementDate = movementCutoff.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(movementDate)) {
      return {
        quantity: null,
        measurementDate: baseline.date,
        measurementSource: baseline.source,
        reason: 'An inventory movement has an invalid date; verify the movement record before forecasting.',
      };
    }
    if (movementDate > referenceDate) continue;
    let isAfterBaseline = movementDate > baseline.date;
    if (movementDate === baseline.date) {
      const movementTimestamp = movementCutoff.length > 10 ? Date.parse(movementCutoff) : null;
      if (
        baseline.cutoffTimestamp === null ||
        !Number.isFinite(baseline.cutoffTimestamp) ||
        movementTimestamp === null ||
        !Number.isFinite(movementTimestamp)
      ) {
        return {
          quantity: null,
          measurementDate: baseline.date,
          measurementSource: baseline.source,
          reason: `Inventory measurement cutoff and movement timing on ${baseline.date} are not recorded precisely enough to determine whether the movement is already included; verify the physical inventory before forecasting.`,
        };
      }
      isAfterBaseline = movementTimestamp > baseline.cutoffTimestamp;
    }
    if (!isAfterBaseline) continue;

    try {
      const quantity = normalizeReconstructionQuantity(Number(movement.quantity), String(movement.unit), unit);
      if (!Number.isFinite(quantity)) {
        return {
          quantity: null,
          measurementDate: baseline.date,
          measurementSource: baseline.source,
          reason: `Inventory movement on ${movementDate} has an invalid quantity; investigate before forecasting.`,
        };
      }
      if (movement.movement_type === 'addition' || movement.movement_type === 'transfer_in') reconstructed += quantity;
      if (movement.movement_type === 'removal' || movement.movement_type === 'transfer_out') reconstructed -= quantity;
      if (movement.movement_type === 'adjustment') reconstructed += quantity;
    } catch (err) {
      return {
        quantity: null,
        measurementDate: baseline.date,
        measurementSource: baseline.source,
        reason: err instanceof Error ? err.message : 'Inventory movement units are incompatible.',
      };
    }
  }

  if (!Number.isFinite(reconstructed)) {
    return {
      quantity: null,
      measurementDate: baseline.date,
      measurementSource: baseline.source,
      reason: `Reconstructed inventory is invalid as of ${referenceDate}; investigate the baseline and movements.`,
    };
  }

  if (reconstructed < 0) {
    return {
      quantity: null,
      measurementDate: baseline.date,
      measurementSource: baseline.source,
      reason: `Reconstructed inventory is negative (${roundDecimal(reconstructed, 4)} ${unit}) as of ${referenceDate}; investigate missing, duplicate, or misclassified movements and verify the physical level.`,
    };
  }

  return {
    quantity: roundDecimal(reconstructed, 4),
    measurementDate: baseline.date,
    measurementSource: baseline.source,
    reason: null,
  };
}

export function computePlantStorageForecasts(
  db: DatabaseSync,
  plantId: number,
  options?: { windowDays?: number; referenceDate?: string; persistAlerts?: boolean }
) {
  let settings = db
    .prepare('SELECT * FROM storage_forecast_settings WHERE plant_id = ?')
    .get(plantId) as Record<string, any> | undefined;
  if (!settings) {
    const now = new Date().toISOString();
    db.prepare(
      `INSERT OR IGNORE INTO storage_forecast_settings (
        plant_id, default_window_days, min_observed_days, stale_measurement_days,
        warning_days_remaining, critical_days_remaining, configured_by, updated_at
      ) VALUES (?, 14, 3, 3, 7, 3, 'System Default', ?)`
    ).run(plantId, now);
    settings = db.prepare('SELECT * FROM storage_forecast_settings WHERE plant_id = ?').get(plantId) as Record<
      string,
      any
    >;
  }

  const plant = db
    .prepare('SELECT id, industry_name, timezone FROM plants WHERE id = ?')
    .get(plantId) as Record<string, any> | undefined;
  const plantTimezone = String(plant?.timezone || 'Asia/Kolkata');
  const currentReportingDate = getPlantCurrentReportingDate(plantTimezone);

  const windowDays = options?.windowDays ?? Number(settings.default_window_days || 14);
  const storages = db
    .prepare('SELECT * FROM storage_locations WHERE plant_id = ? ORDER BY id ASC')
    .all(plantId) as Array<Record<string, any>>;
  const movements = db
    .prepare(
      `SELECT im.*, sl.storage_name
       FROM inventory_movements im
       JOIN storage_locations sl ON sl.id = im.storage_id
       WHERE im.plant_id = ?
       ORDER BY im.movement_date ASC, im.id ASC`
    )
    .all(plantId) as Array<Record<string, any>>;

  const latestMovementDate = movements.length > 0 ? String(movements[movements.length - 1].movement_date) : null;
  const referenceDate = options?.referenceDate || currentReportingDate;
  const isHistoricalForecast = Boolean(options?.referenceDate && options.referenceDate !== currentReportingDate);
  const windowStartDate = addDaysIso(referenceDate, -(windowDays - 1));

  const mappedMovements = movements.map((m) => ({
    id: m.id,
    storageId: Number(m.storage_id),
    relatedStorageId: m.related_storage_id != null ? Number(m.related_storage_id) : null,
    movementDate: String(m.movement_date),
    movementType: String(m.movement_type),
    quantity: Number(m.quantity),
    unit: String(m.unit),
  }));

  const forecasts: StorageForecastResult[] = storages.map((st) => {
    const reconstructed = reconstructStorageInventory(
      db,
      st,
      movements,
      referenceDate,
      isHistoricalForecast
    );
    return calculateStorageForecast({
      storageId: Number(st.id),
      storageCode: String(st.storage_code),
      storageName: String(st.storage_name),
      storageType: String(st.storage_type),
      currentInventory: reconstructed.quantity,
      inventoryUnit: String(st.inventory_unit),
      physicalCapacity: st.capacity_value != null ? Number(st.capacity_value) : null,
      usableCapacity: st.usable_capacity_value != null ? Number(st.usable_capacity_value) : null,
      safetyReserveValue: st.safety_reserve_value != null ? Number(st.safety_reserve_value) : null,
      capacityUnit: String(st.capacity_unit),
      lastMeasurementDate: reconstructed.measurementDate,
      inventoryMeasurementSource: reconstructed.measurementSource,
      verificationStatus: st.verification_status ?? null,
      verificationOperator: st.verification_operator ?? null,
      verificationRemarks: st.verification_remarks ?? null,
      verifiedAt: st.verified_at ?? null,
      movements: mappedMovements,
      windowDays,
      referenceDate,
      isHistoricalForecast,
      minObservedDays: Number(settings!.min_observed_days ?? 3),
      staleMeasurementDays: Number(settings!.stale_measurement_days ?? 3),
      warningDaysRemaining: Number(settings!.warning_days_remaining ?? 7),
      criticalDaysRemaining: Number(settings!.critical_days_remaining ?? 3),
      historicalInventoryUnavailableReason: reconstructed.reason,
    });
  });

  const systemBalance = calculateSystemStorageBalance(forecasts);

  if (options?.persistAlerts) {
    const now = new Date().toISOString();
    for (const f of forecasts) {
      if (
        f.alertLevel === 'warning' ||
        f.alertLevel === 'critical' ||
        f.alertLevel === 'immediate_attention' ||
        f.alertLevel === 'stale_data'
      ) {
        const dup = db
          .prepare(
            `SELECT id FROM storage_forecast_alerts
             WHERE plant_id = ? AND storage_id = ? AND alert_date = ? AND alert_level = ?`
          )
          .get(plantId, f.storageId, referenceDate, f.alertLevel);
        if (!dup) {
          db.prepare(
            `INSERT INTO storage_forecast_alerts (
              plant_id, storage_id, alert_date, alert_level, days_remaining, expected_exhaustion_date,
              current_inventory, usable_capacity, occupancy_pct, avg_net_accumulation_per_day,
              window_days, recommended_action, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            plantId,
            f.storageId,
            referenceDate,
            f.alertLevel,
            f.daysRemaining,
            f.expectedExhaustionDate,
            f.currentInventory,
            f.usableCapacity,
            f.occupancyPct,
            f.avgNetAccumulationPerDay,
            f.windowDays,
            f.recommendedAction,
            now
          );
        }
      }
    }
  }

  const alerts = db
    .prepare(
      `SELECT sfa.*, sl.storage_name, sl.storage_code, sl.inventory_unit
       FROM storage_forecast_alerts sfa
       JOIN storage_locations sl ON sl.id = sfa.storage_id
       WHERE sfa.plant_id = ?
       ORDER BY sfa.alert_date DESC, sfa.id DESC
       LIMIT 50`
    )
    .all(plantId);

  return {
    settings,
    referenceDate,
    currentReportingDate,
    isHistoricalForecast,
    latestMovementDate,
    plantTimezone,
    windowDays,
    windowStartDate,
    windowEndDate: referenceDate,
    forecasts,
    systemBalance,
    alerts,
    movementHistory: [...movements].reverse(),
  };
}

export function evaluatePlantRecommendations(
  db: DatabaseSync,
  plantId: number,
  options?: { windowDays?: number; referenceDate?: string }
) {
  const plant = db.prepare('SELECT * FROM plants WHERE id = ?').get(plantId) as Record<string, any>;
  const forecastData = computePlantStorageForecasts(db, plantId, {
    windowDays: options?.windowDays,
    referenceDate: options?.referenceDate,
    persistAlerts: false,
  });

  // Latest daily sludge volume generated (m³/day) from newly_generated_sludge or provisional_generation events
  const latestGenDayRow = db
    .prepare(
      `SELECT reporting_period FROM sludge_events
       WHERE plant_id = ? AND is_archived = 0
         AND event_type IN ('newly_generated_sludge', 'provisional_generation')
       ORDER BY event_date DESC, id DESC LIMIT 1`
    )
    .get(plantId) as { reporting_period: string } | undefined;

  let requiredDailySludgeM3: number | null = null;
  if (latestGenDayRow) {
    const genEvents = db
      .prepare(
        `SELECT quantity, unit FROM sludge_events
         WHERE plant_id = ? AND is_archived = 0 AND reporting_period = ?
           AND event_type IN ('newly_generated_sludge', 'provisional_generation')`
      )
      .all(plantId, latestGenDayRow.reporting_period) as Array<{ quantity: number; unit: string }>;
    let sumM3 = 0;
    let hasVol = false;
    for (const ev of genEvents) {
      if (['L', 'm3', 'kL', 'mL'].includes(ev.unit)) {
        sumM3 += convertVolume(ev.quantity, ev.unit, 'm3');
        hasVol = true;
      }
    }
    if (hasVol) requiredDailySludgeM3 = roundDecimal(sumM3, 3);
  }

  // Latest verified/non-invalidated lab moisture and wet-basis TS%
  const latestMoistureRow = db
    .prepare(
      `SELECT lr.result_value FROM laboratory_results lr
       JOIN laboratory_samples ls ON ls.id = lr.sample_id
       WHERE ls.plant_id = ? AND ls.is_invalidated = 0 AND lr.is_invalidated = 0
         AND LOWER(lr.parameter_name) LIKE '%moisture%'
         AND lr.result_value IS NOT NULL
       ORDER BY ls.collection_date DESC, lr.id DESC LIMIT 1`
    )
    .get(plantId) as { result_value: number } | undefined;

  const latestTsRow = db
    .prepare(
      `SELECT lr.result_value FROM laboratory_results lr
       JOIN laboratory_samples ls ON ls.id = lr.sample_id
       WHERE ls.plant_id = ? AND ls.is_invalidated = 0 AND lr.is_invalidated = 0
         AND (LOWER(lr.parameter_name) LIKE '%total solids%' OR LOWER(lr.parameter_name) = 'ts')
         AND LOWER(lr.parameter_name) NOT LIKE '%tss%'
         AND LOWER(lr.parameter_name) NOT LIKE '%suspended%'
         AND LOWER(COALESCE(lr.sample_basis, '')) IN ('wet_weight', 'sludge_wet_mass', 'wet_basis', 'as_received_wet')
         AND lr.result_value IS NOT NULL
       ORDER BY ls.collection_date DESC, lr.id DESC LIMIT 1`
    )
    .get(plantId) as { result_value: number } | undefined;

  const wasteClassifications = db
    .prepare('SELECT id, classification_status, scheduled_category, legal_basis FROM waste_classifications WHERE plant_id = ?')
    .all(plantId) as Array<Record<string, any>>;

  const consentDocuments = db
    .prepare('SELECT id, document_name, verification_status, validity_date FROM consent_documents WHERE plant_id = ?')
    .all(plantId) as Array<Record<string, any>>;

  const regulatoryRules = db
    .prepare('SELECT id, rule_code, applicability_status, disposal_route, storage_limit_days FROM regulatory_applicability_rules WHERE plant_id = ?')
    .all(plantId) as Array<Record<string, any>>;

  const techRows = db
    .prepare('SELECT * FROM technology_options WHERE plant_id = ? ORDER BY id ASC')
    .all(plantId) as Array<Record<string, any>>;

  const techInputs = techRows.map((opt) => {
    const quote = db
      .prepare('SELECT * FROM technology_quotations WHERE technology_id = ? ORDER BY quotation_date DESC, id DESC LIMIT 1')
      .get(opt.id) as Record<string, any> | undefined;
    const opex = db
      .prepare('SELECT * FROM technology_operating_costs WHERE technology_id = ? ORDER BY id DESC LIMIT 1')
      .get(opt.id) as Record<string, any> | undefined;
    return {
      technologyId: Number(opt.id),
      techCode: String(opt.tech_code),
      techName: String(opt.tech_name),
      category: String(opt.category),
      isReferenceAssumption: Boolean(opt.is_reference_assumption),
      feasibilityStatus: String(opt.feasibility_status),
      operatingCapacityValue: opt.operating_capacity_value != null ? Number(opt.operating_capacity_value) : null,
      operatingCapacityUnit: opt.operating_capacity_unit ?? null,
      expectedOutputQtyNote: opt.expected_output_qty_note ?? null,
      dewateringPerformanceVerified: Boolean(opt.dewatering_performance_verified),
      equipmentAvailability: String(opt.equipment_availability || 'to_be_procured'),
      requiredAuthorisationStatus: String(opt.required_authorisation_status || 'pending_verification'),
      authorisationRef: opt.authorisation_ref ?? null,
      authorisationExpiryDate: opt.authorisation_expiry_date ?? null,
      technicalFeasibilityScore: opt.technical_feasibility_score ?? null,
      environmentalComplianceScore: opt.environmental_compliance_score ?? null,
      operationalSuitabilityScore: opt.operational_suitability_score ?? null,
      scoreVerificationStatus: opt.score_verification_status ?? 'pending_verification',
      technicalAssessmentSource: opt.technical_assessment_source ?? null,
      environmentalAssessmentSource: opt.environmental_assessment_source ?? null,
      operationalAssessmentSource: opt.operational_assessment_source ?? null,
      assessorName: opt.assessor_name ?? null,
      assessmentDate: opt.assessment_date ?? null,
      totalCapexInr: quote?.total_capex_inr ?? null,
      capexEvidenceSource: quote?.capex_evidence_source ?? null,
      capexVerificationStatus: quote?.verification_status ?? null,
      quotationNo: quote?.quotation_no ?? null,
      quotationDate: quote?.quotation_date ?? null,
      energyCostInr: opex?.energy_cost_inr ?? null,
      chemicalCostInr: opex?.chemical_cost_inr ?? null,
      labourCostInr: opex?.labour_cost_inr ?? null,
      maintenanceCostInr: opex?.maintenance_cost_inr ?? null,
      disposalCostInr: opex?.disposal_cost_inr ?? null,
      otherOperatingCostInr: (opex?.water_cost_inr ?? 0) + (opex?.transport_cost_inr ?? 0) + (opex?.other_operating_cost_inr ?? 0),
      annualDrySolidsTonnes: opex?.annual_dry_solids_tonnes ?? null,
      annualOperatingCostInr: opex?.annual_operating_cost_inr ?? null,
      costPerTonneDsInr: opex?.cost_per_tonne_ds_inr ?? null,
      paybackPeriodYears: opex?.payback_period_years ?? null,
      opexEvidenceSource: opex?.opex_evidence_source ?? null,
      opexVerificationStatus: opex?.verification_status ?? null,
      opexBasisNote: opex?.basis_note ?? null,
    };
  });

  const streamRows = db
    .prepare(
      `SELECT ss.id, ss.stream_name, ss.sludge_type,
              (SELECT hb.batch_code FROM handling_batches hb WHERE hb.stream_id = ss.id AND hb.plant_id = ss.plant_id ORDER BY hb.id DESC LIMIT 1) as latest_batch_code
       FROM sludge_streams ss
       WHERE ss.plant_id = ? AND ss.is_active = 1
       ORDER BY ss.id ASC`
    )
    .all(plantId) as Array<Record<string, any>>;

  const evaluation = evaluateHandlingRecommendations({
    evaluationDate: forecastData.referenceDate,
    plantName: String(plant?.industry_name || `Plant ${plantId}`),
    requiredDailySludgeM3,
    latestMoisturePct: latestMoistureRow?.result_value ?? null,
    latestTsPct: latestTsRow?.result_value ?? null,
    wasteClassifications: wasteClassifications.map((w) => ({
      id: Number(w.id),
      classificationStatus: String(w.classification_status),
      scheduledCategory: w.scheduled_category ?? null,
      legalBasis: w.legal_basis ?? null,
    })),
    consentDocuments: consentDocuments.map((c) => ({
      id: Number(c.id),
      documentName: String(c.document_name),
      verificationStatus: String(c.verification_status),
      validityDate: c.validity_date ?? null,
    })),
    regulatoryRules: regulatoryRules.map((r) => ({
      id: Number(r.id),
      ruleCode: String(r.rule_code),
      applicabilityStatus: String(r.applicability_status),
      disposalRoute: r.disposal_route ?? null,
      storageLimitDays: r.storage_limit_days ?? null,
    })),
    storageForecasts: forecastData.forecasts,
    involvedStreams: streamRows.map((s) => ({
      id: Number(s.id),
      streamName: String(s.stream_name),
      sludgeType: s.sludge_type ?? undefined,
      latestBatchCode: s.latest_batch_code ?? null,
    })),
    technologies: techInputs,
  });

  return {
    evaluation,
    forecastData,
    operationalContext: {
      requiredDailySludgeM3,
      latestMoisturePct: latestMoistureRow?.result_value ?? null,
      latestTsPct: latestTsRow?.result_value ?? null,
    },
  };
}

export function createStorageForecastAndRecommendationsRouter(db: DatabaseSync): Router {
  const router = Router();

  router.get(
    '/storage-forecast',
    apiHandler((req, res) => {
      const plantId = parseIntParam(req.query.plantId as string | undefined, 1);
      assertPlantExists(db, plantId);
      const windowDays = req.query.windowDays ? parseIntParam(req.query.windowDays as string, 14) : undefined;
      const referenceDate = req.query.referenceDate ? String(req.query.referenceDate) : undefined;
      const persistAlerts = req.query.persistAlerts !== 'false';
      const result = computePlantStorageForecasts(db, plantId, {
        windowDays,
        referenceDate,
        persistAlerts,
      });
      res.json(result);
    })
  );

  router.get(
    '/storage-forecast/settings',
    apiHandler((req, res) => {
      const plantId = parseIntParam(req.query.plantId as string | undefined, 1);
      assertPlantExists(db, plantId);
      const result = computePlantStorageForecasts(db, plantId, { persistAlerts: false });
      res.json({ settings: result.settings });
    })
  );

  router.put(
    '/storage-forecast/settings',
    apiHandler((req, res) => {
      const schema = z.object({
        plantId: z.number().int().positive(),
        defaultWindowDays: z.number().int().min(1).max(365),
        minObservedDays: z.number().int().min(1).max(90),
        staleMeasurementDays: z.number().int().min(1).max(90),
        warningDaysRemaining: z.number().positive(),
        criticalDaysRemaining: z.number().positive(),
        configuredBy: z.string().min(2).default('Plant Administrator'),
      });
      const body = validateBody(schema, req.body);
      assertPlantExists(db, body.plantId);
      if (body.criticalDaysRemaining > body.warningDaysRemaining) {
        res.status(400).json({
          error: 'Critical days-remaining threshold cannot be greater than warning days-remaining threshold.',
        });
        return;
      }
      const existing = db.prepare('SELECT * FROM storage_forecast_settings WHERE plant_id = ?').get(body.plantId);
      const now = new Date().toISOString();
      db.prepare(
        `INSERT INTO storage_forecast_settings (
          plant_id, default_window_days, min_observed_days, stale_measurement_days,
          warning_days_remaining, critical_days_remaining, configured_by, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(plant_id) DO UPDATE SET
          default_window_days = excluded.default_window_days,
          min_observed_days = excluded.min_observed_days,
          stale_measurement_days = excluded.stale_measurement_days,
          warning_days_remaining = excluded.warning_days_remaining,
          critical_days_remaining = excluded.critical_days_remaining,
          configured_by = excluded.configured_by,
          updated_at = excluded.updated_at`
      ).run(
        body.plantId,
        body.defaultWindowDays,
        body.minObservedDays,
        body.staleMeasurementDays,
        body.warningDaysRemaining,
        body.criticalDaysRemaining,
        body.configuredBy,
        now
      );
      const updated = db.prepare('SELECT * FROM storage_forecast_settings WHERE plant_id = ?').get(body.plantId);
      writeAuditLog(db, {
        recordType: 'storage_forecast_settings',
        recordId: body.plantId,
        action: 'update',
        previousValue: existing ?? null,
        newValue: updated,
        operatorName: body.configuredBy,
        reason: 'Updated storage forecast window and early-warning alert thresholds',
      });
      res.json({ settings: updated });
    })
  );

  router.put(
    '/storage-forecast/alerts/:id/acknowledge',
    apiHandler((req, res) => {
      const id = parseIntParam(req.params.id, 0);
      const existing = db.prepare('SELECT * FROM storage_forecast_alerts WHERE id = ?').get(id) as
        | Record<string, any>
        | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Storage forecast alert not found' });
        return;
      }
      const body = validateBody(z.object({ acknowledgedBy: z.string().min(2) }), req.body);
      const now = new Date().toISOString();
      db.prepare('UPDATE storage_forecast_alerts SET acknowledged_by = ?, acknowledged_at = ? WHERE id = ?').run(
        body.acknowledgedBy,
        now,
        id
      );
      const updated = db.prepare('SELECT * FROM storage_forecast_alerts WHERE id = ?').get(id);
      writeAuditLog(db, {
        recordType: 'storage_forecast_alert',
        recordId: id,
        action: 'acknowledge',
        previousValue: existing,
        newValue: updated,
        operatorName: body.acknowledgedBy,
        reason: 'Acknowledged storage capacity alert',
      });
      res.json({ alert: updated });
    })
  );

  router.get(
    '/recommendations',
    apiHandler((req, res) => {
      const plantId = parseIntParam(req.query.plantId as string | undefined, 1);
      assertPlantExists(db, plantId);
      const windowDays = req.query.windowDays ? parseIntParam(req.query.windowDays as string, 14) : undefined;
      const referenceDate = req.query.referenceDate ? String(req.query.referenceDate) : undefined;
      const live = evaluatePlantRecommendations(db, plantId, { windowDays, referenceDate });
      const history = db
        .prepare(
          `SELECT hr.*, sl.storage_name
           FROM handling_recommendations hr
           LEFT JOIN storage_locations sl ON sl.id = hr.storage_id
           WHERE hr.plant_id = ?
           ORDER BY hr.id DESC
           LIMIT 30`
        )
        .all(plantId);
      res.json({
        evaluation: live.evaluation,
        operationalContext: live.operationalContext,
        forecasts: live.forecastData.forecasts,
        history,
      });
    })
  );

  router.post(
    '/recommendations/evaluate',
    apiHandler((req, res) => {
      const schema = z.object({
        plantId: z.number().int().positive(),
        storageId: z.number().int().positive().nullable().optional(),
        triggeredBy: z.enum(['manual_evaluation', 'storage_forecast_alert']).default('manual_evaluation'),
        windowDays: z.number().int().min(1).max(365).optional(),
        referenceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        createdBy: z.string().min(2).default('ETP Process Engineer'),
      });
      const body = validateBody(schema, req.body);
      assertPlantExists(db, body.plantId);
      assertSamePlant(db, 'storage_locations', body.storageId, body.plantId, 'Storage location');

      const live = evaluatePlantRecommendations(db, body.plantId, {
        windowDays: body.windowDays,
        referenceDate: body.referenceDate,
      });

      const targetStorage = body.storageId
        ? live.forecastData.forecasts.find((f) => f.storageId === body.storageId)
        : live.forecastData.forecasts.find(
            (f) => f.alertLevel === 'immediate_attention' || f.alertLevel === 'critical' || f.alertLevel === 'warning' || f.alertLevel === 'stale_data'
          ) || live.forecastData.forecasts[0];

      const now = new Date().toISOString();
      const ins = db
        .prepare(
          `INSERT INTO handling_recommendations (
            plant_id, storage_id, triggered_by, forecast_alert_level, estimated_days_remaining,
            situation_summary, recommendation_status, recommended_technology_id, recommended_tech_name,
            recommended_reason, screening_results_json, cost_comparison_json, missing_information_json,
            evidence_sources_json, involved_streams_json, triggering_storage_json,
            operator_approval_required, approval_status, created_by, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'pending_operator_approval', ?, ?)`
        )
        .run(
          body.plantId,
          targetStorage?.storageId ?? body.storageId ?? null,
          body.triggeredBy,
          targetStorage?.alertLevel ?? null,
          targetStorage?.daysRemaining ?? null,
          live.evaluation.situationSummary,
          live.evaluation.recommendationStatus,
          live.evaluation.recommendedTechnologyId,
          live.evaluation.recommendedTechName,
          live.evaluation.recommendedReason,
          JSON.stringify(live.evaluation.screenedTechnologies),
          JSON.stringify(
            live.evaluation.screenedTechnologies.map((s) => ({
              technologyId: s.technologyId,
              techName: s.techName,
              eligibilityStatus: s.eligibilityStatus,
              totalCapexInr: s.totalCapexInr,
              annualOperatingCostInr: s.annualOperatingCostInr,
              costPerTonneDsInr: s.costPerTonneDsInr,
              costRank: s.costRank,
            }))
          ),
          JSON.stringify(live.evaluation.missingInformation),
          JSON.stringify(live.evaluation.evidenceSources),
          JSON.stringify(live.evaluation.involvedStreams),
          JSON.stringify(live.evaluation.triggeringStorage),
          body.createdBy,
          now
        );

      const id = Number(ins.lastInsertRowid);
      const recommendation = db.prepare('SELECT * FROM handling_recommendations WHERE id = ?').get(id);
      writeAuditLog(db, {
        recordType: 'handling_recommendation',
        recordId: id,
        action: 'create',
        newValue: {
          recommendationStatus: live.evaluation.recommendationStatus,
          recommendedTechName: live.evaluation.recommendedTechName,
          triggeredBy: body.triggeredBy,
          approvalStatus: 'pending_operator_approval',
        },
        operatorName: body.createdBy,
        reason: `Generated rule-based sludge handling recommendation (${live.evaluation.recommendationStatus})`,
      });
      res.status(201).json({
        recommendation,
        evaluation: live.evaluation,
        forecasts: live.forecastData.forecasts,
      });
    })
  );

  router.put(
    '/recommendations/:id/approval',
    apiHandler((req, res) => {
      const id = parseIntParam(req.params.id, 0);
      const existing = db.prepare('SELECT * FROM handling_recommendations WHERE id = ?').get(id) as
        | Record<string, any>
        | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Recommendation record not found' });
        return;
      }
      const body = validateBody(
        z.object({
          approvalStatus: z.enum(['approved_for_implementation', 'rejected', 'deferred']),
          approvedBy: z.string().min(2),
          approvalNotes: z.string().min(3),
        }),
        req.body
      );
      if (
        body.approvalStatus === 'approved_for_implementation' &&
        existing.recommendation_status !== 'recommended'
      ) {
        res.status(400).json({
          error:
            existing.recommendation_status === 'pending_verification'
              ? 'Cannot approve a recommendation that is "pending_verification" due to stale storage inventory. Verify physical inventory first.'
              : 'Cannot approve a recommendation that returned "no_reliable_recommendation". Complete missing evidence first.',
        });
        return;
      }
      const now = new Date().toISOString();
      db.prepare(
        `UPDATE handling_recommendations
         SET approval_status = ?, approved_by = ?, approval_date = ?, approval_notes = ?
         WHERE id = ?`
      ).run(body.approvalStatus, body.approvedBy, now, body.approvalNotes, id);
      const updated = db.prepare('SELECT * FROM handling_recommendations WHERE id = ?').get(id);
      writeAuditLog(db, {
        recordType: 'handling_recommendation',
        recordId: id,
        action: 'approval_decision',
        previousValue: existing,
        newValue: updated,
        operatorName: body.approvedBy,
        reason: `Authorised operator ${body.approvalStatus}: ${body.approvalNotes}`,
      });
      res.json({ recommendation: updated });
    })
  );

  return router;
}
