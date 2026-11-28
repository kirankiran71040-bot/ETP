import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { apiHandler, assertPlantExists, assertSamePlant, parseIntParam, validateBody } from '../helpers';
import { writeAuditLog } from '../../db/database';
import {
  calculateWetSludgeVolumeIntensity,
  calculateWetSludgeMassIntensity,
  calculateDrySolidsIntensity,
  calculateTssMassBalance,
  resolveWastewaterVolumeM3,
  convertVolume,
  roundDecimal,
  checkTotalSolidsMeasurement,
} from '../../services/calculations/engineeringCalculations';

const dailyWwSchema = z
  .object({
    plantId: z.number().int().positive(),
    recordDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    reportingPeriod: z.string().min(4).max(30).optional(),
    wastewaterTreated: z.number().positive().nullable().optional(),
    wastewaterUnit: z.enum(['L', 'm3', 'kL']).default('L'),
    wastewaterMassKg: z.number().positive().nullable().optional(),
    influentFlow: z.number().nonnegative().nullable().optional(),
    effluentFlow: z.number().nonnegative().nullable().optional(),
    assumeEqualFlow: z.boolean().default(false),
    equalFlowReason: z.string().nullable().optional(),
    equalFlowSource: z.string().nullable().optional(),
    influentTssMgL: z.number().nonnegative().nullable().optional(),
    effluentTssMgL: z.number().nonnegative().nullable().optional(),
    wastewaterDensityKgM3: z.number().positive().nullable().optional(),
    assumedWastewaterDensityKgM3: z.number().positive().nullable().optional(),
    eqTankRemainingValue: z.number().nonnegative().nullable().optional(),
    eqTankRemainingUnit: z.string().default('L'),
    instrumentRef: z.string().nullable().optional(),
    operatorName: z.string().min(1).default('ETP Shift Engineer'),
    dataLabel: z.string().default('actual_expert_record'),
    verificationStatus: z.enum(['confirmed', 'provisional', 'pending_verification']).default('confirmed'),
    remarks: z.string().nullable().optional(),
  })
  .superRefine((d, ctx) => {
    const hasVol = d.wastewaterTreated !== null && d.wastewaterTreated !== undefined && d.wastewaterTreated > 0;
    const hasMass = d.wastewaterMassKg !== null && d.wastewaterMassKg !== undefined && d.wastewaterMassKg > 0;
    if (!hasVol && !hasMass) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Provide either wastewater treated volume (Option A) or wastewater mass in kg (Option B).',
      });
    }
    if (d.assumeEqualFlow) {
      if (!d.equalFlowReason || d.equalFlowReason.trim().length < 3) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['equalFlowReason'],
          message: 'Explicit equal-flow assumption requires a documented engineering reason (min 3 characters).',
        });
      }
      if (!d.equalFlowSource || d.equalFlowSource.trim().length < 2) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['equalFlowSource'],
          message: 'Explicit equal-flow assumption requires a documented flow source/reference.',
        });
      }
    }
  });

const sludgeEventSchema = z.object({
  plantId: z.number().int().positive(),
  eventCode: z.string().min(3).max(60).optional(),
  eventDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  reportingPeriod: z.string().min(4).max(30).optional(),
  streamId: z.number().int().positive().nullable().optional(),
  sourceStageId: z.number().int().positive().nullable().optional(),
  destinationStageId: z.number().int().positive().nullable().optional(),
  eventType: z.enum([
    'newly_generated_sludge',
    'provisional_generation',
    'withdrawn_from_tank',
    'transferred_between_units',
    'transferred_to_storage',
    'added_to_storage',
    'removed_from_storage',
    'dispatched_for_transport',
    'received_at_destination',
    'inventory_measurement',
    'pending_verification',
  ]),
  quantity: z.number().nonnegative(),
  unit: z.enum(['L', 'm3', 'kg', 'tonnes']).default('L'),
  massKg: z.number().nonnegative().nullable().optional(),
  sludgeDensityKgM3: z.number().positive().nullable().optional(),
  densityUnit: z.enum(['kg/m3', 'kg/m³', 'kg/L', 'g/mL']).default('kg/m3'),
  densitySourceType: z.enum(['measured', 'approved_assumption', 'unspecified', 'unverified']).optional(),
  densityVerificationStatus: z.enum(['confirmed', 'approved_assumption', 'unverified']).optional(),
  densityAssumptionSource: z.string().nullable().optional(),
  measurementMethod: z.string().nullable().optional(),
  instrumentRef: z.string().nullable().optional(),
  operatorName: z.string().min(1).default('ETP Shift Engineer'),
  dataLabel: z.string().default('actual_expert_record'),
  verificationStatus: z.enum(['confirmed', 'provisional', 'pending_verification']).default('pending_verification'),
  remarks: z.string().nullable().optional(),
});

function normalizeDensityKgM3(value: number | null | undefined, unit: string): number | null {
  if (value === null || value === undefined) return null;
  if (value <= 0) throw new Error('Sludge density must be greater than zero.');
  if (unit === 'kg/m3' || unit === 'kg/m³') return value;
  if (unit === 'kg/L' || unit === 'g/mL') return roundDecimal(value * 1000, 3);
  throw new Error(`Unsupported sludge density unit: ${unit}`);
}

export function createGenerationRouter(db: DatabaseSync): Router {
  const router = Router();

  router.get(
    '/daily-operations',
    apiHandler((req, res) => {
      const plantId = parseIntParam(req.query.plantId as string | undefined, 1);
      const records = db
        .prepare(
          'SELECT * FROM daily_wastewater_records WHERE plant_id = ? AND is_archived = 0 ORDER BY record_date DESC, id DESC'
        )
        .all(plantId);
      res.json({ records });
    })
  );

  router.post(
    '/daily-operations',
    apiHandler((req, res) => {
      const body = validateBody(dailyWwSchema, req.body);
      assertPlantExists(db, body.plantId);
      const now = new Date().toISOString();
      const reportingPeriod = body.reportingPeriod || body.recordDate;
      const resInsert = db
        .prepare(
          `INSERT INTO daily_wastewater_records (
            plant_id, record_date, reporting_period, wastewater_treated, wastewater_unit, wastewater_mass_kg,
            influent_flow, effluent_flow, assume_equal_flow, equal_flow_reason, equal_flow_source,
            influent_tss_mg_l, effluent_tss_mg_l, wastewater_density_kg_m3, assumed_wastewater_density_kg_m3,
            eq_tank_remaining_value, eq_tank_remaining_unit, instrument_ref, operator_name,
            data_label, verification_status, remarks, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          body.plantId,
          body.recordDate,
          reportingPeriod,
          body.wastewaterTreated ?? null,
          body.wastewaterUnit,
          body.wastewaterMassKg ?? null,
          body.influentFlow ?? null,
          body.effluentFlow ?? null,
          body.assumeEqualFlow ? 1 : 0,
          body.assumeEqualFlow ? body.equalFlowReason ?? null : null,
          body.assumeEqualFlow ? body.equalFlowSource ?? null : null,
          body.influentTssMgL ?? null,
          body.effluentTssMgL ?? null,
          body.wastewaterDensityKgM3 ?? null,
          body.assumedWastewaterDensityKgM3 ?? null,
          body.eqTankRemainingValue ?? null,
          body.eqTankRemainingUnit,
          body.instrumentRef ?? null,
          body.operatorName,
          body.dataLabel,
          body.verificationStatus,
          body.remarks ?? null,
          now,
          now
        );
      const id = Number(resInsert.lastInsertRowid);
      const record = db.prepare('SELECT * FROM daily_wastewater_records WHERE id = ?').get(id);
      writeAuditLog(db, {
        recordType: 'daily_wastewater_record',
        recordId: id,
        action: 'create',
        newValue: record,
        operatorName: body.operatorName,
        reason: 'Logged daily wastewater treatment record',
      });
      res.status(201).json({ record });
    })
  );

  router.put(
    '/daily-operations/:id',
    apiHandler((req, res) => {
      const id = parseIntParam(req.params.id, 0);
      const existing = db.prepare('SELECT * FROM daily_wastewater_records WHERE id = ?').get(id) as Record<string, any> | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Daily wastewater record not found' });
        return;
      }
      const patchSchema = z.object({
        wastewaterTreated: z.number().positive().nullable().optional(),
        wastewaterUnit: z.enum(['L', 'm3', 'kL']).optional(),
        wastewaterMassKg: z.number().positive().nullable().optional(),
        influentFlow: z.number().nonnegative().nullable().optional(),
        effluentFlow: z.number().nonnegative().nullable().optional(),
        assumeEqualFlow: z.boolean().optional(),
        equalFlowReason: z.string().nullable().optional(),
        equalFlowSource: z.string().nullable().optional(),
        influentTssMgL: z.number().nonnegative().nullable().optional(),
        effluentTssMgL: z.number().nonnegative().nullable().optional(),
        wastewaterDensityKgM3: z.number().positive().nullable().optional(),
        assumedWastewaterDensityKgM3: z.number().positive().nullable().optional(),
        eqTankRemainingValue: z.number().nonnegative().nullable().optional(),
        verificationStatus: z.enum(['confirmed', 'provisional', 'pending_verification']).optional(),
        remarks: z.string().nullable().optional(),
        operatorName: z.string().optional(),
      });
      const body = validateBody(patchSchema, req.body);
      const resultingAssumeEqual =
        body.assumeEqualFlow !== undefined ? body.assumeEqualFlow : Boolean(existing.assume_equal_flow);
      const resultingReason = body.equalFlowReason !== undefined ? body.equalFlowReason : existing.equal_flow_reason;
      const resultingSource = body.equalFlowSource !== undefined ? body.equalFlowSource : existing.equal_flow_source;
      if (resultingAssumeEqual) {
        if (!resultingReason || String(resultingReason).trim().length < 3 || !resultingSource || String(resultingSource).trim().length < 2) {
          res.status(400).json({
            error: 'Explicit equal-flow assumption requires both equalFlowReason and equalFlowSource.',
          });
          return;
        }
      }

      const now = new Date().toISOString();
      db.prepare(
        `UPDATE daily_wastewater_records SET
          wastewater_treated = COALESCE(?, wastewater_treated),
          wastewater_unit = COALESCE(?, wastewater_unit),
          wastewater_mass_kg = COALESCE(?, wastewater_mass_kg),
          influent_flow = COALESCE(?, influent_flow),
          effluent_flow = COALESCE(?, effluent_flow),
          assume_equal_flow = COALESCE(?, assume_equal_flow),
          equal_flow_reason = COALESCE(?, equal_flow_reason),
          equal_flow_source = COALESCE(?, equal_flow_source),
          influent_tss_mg_l = COALESCE(?, influent_tss_mg_l),
          effluent_tss_mg_l = COALESCE(?, effluent_tss_mg_l),
          wastewater_density_kg_m3 = COALESCE(?, wastewater_density_kg_m3),
          assumed_wastewater_density_kg_m3 = COALESCE(?, assumed_wastewater_density_kg_m3),
          eq_tank_remaining_value = COALESCE(?, eq_tank_remaining_value),
          verification_status = COALESCE(?, verification_status),
          remarks = COALESCE(?, remarks),
          updated_at = ?
         WHERE id = ?`
      ).run(
        body.wastewaterTreated ?? null,
        body.wastewaterUnit ?? null,
        body.wastewaterMassKg ?? null,
        body.influentFlow ?? null,
        body.effluentFlow ?? null,
        body.assumeEqualFlow !== undefined ? (body.assumeEqualFlow ? 1 : 0) : null,
        body.equalFlowReason ?? null,
        body.equalFlowSource ?? null,
        body.influentTssMgL ?? null,
        body.effluentTssMgL ?? null,
        body.wastewaterDensityKgM3 ?? null,
        body.assumedWastewaterDensityKgM3 ?? null,
        body.eqTankRemainingValue ?? null,
        body.verificationStatus ?? null,
        body.remarks ?? null,
        now,
        id
      );
      const updated = db.prepare('SELECT * FROM daily_wastewater_records WHERE id = ?').get(id);
      writeAuditLog(db, {
        recordType: 'daily_wastewater_record',
        recordId: id,
        action: 'update',
        previousValue: existing,
        newValue: updated,
        operatorName: body.operatorName || 'ETP Shift Engineer',
        reason: 'Updated daily wastewater record',
      });
      res.json({ record: updated });
    })
  );

  router.get(
    '/sludge-events',
    apiHandler((req, res) => {
      const plantId = parseIntParam(req.query.plantId as string | undefined, 1);
      const eventType = req.query.eventType as string | undefined;
      const rows = db
        .prepare(
          `SELECT se.*, ss.stream_name, ss.stream_code,
                  src.stage_name as source_stage_name, dst.stage_name as destination_stage_name
           FROM sludge_events se
           LEFT JOIN sludge_streams ss ON ss.id = se.stream_id
           LEFT JOIN treatment_stages src ON src.id = se.source_stage_id
           LEFT JOIN treatment_stages dst ON dst.id = se.destination_stage_id
           WHERE se.plant_id = ? AND se.is_archived = 0
           ${eventType ? 'AND se.event_type = ?' : ''}
           ORDER BY se.event_date DESC, se.id DESC`
        )
        .all(...(eventType ? [plantId, eventType] : [plantId]));
      res.json({ events: rows });
    })
  );

  router.post(
    '/sludge-events',
    apiHandler((req, res) => {
      const body = validateBody(sludgeEventSchema, req.body);
      assertPlantExists(db, body.plantId);
      assertSamePlant(db, 'sludge_streams', body.streamId, body.plantId, 'Sludge stream');
      assertSamePlant(db, 'treatment_stages', body.sourceStageId, body.plantId, 'Source stage');
      assertSamePlant(db, 'treatment_stages', body.destinationStageId, body.plantId, 'Destination stage');

      if (
        (body.eventType === 'transferred_between_units' || body.eventType === 'transferred_to_storage') &&
        (!body.sourceStageId || !body.destinationStageId)
      ) {
        res.status(400).json({ error: 'A transfer event must specify both source stage and destination stage/unit.' });
        return;
      }

      const normalizedDensity = normalizeDensityKgM3(body.sludgeDensityKgM3, body.densityUnit);
      let densitySourceType = body.densitySourceType || 'unspecified';
      let densityVerificationStatus = body.densityVerificationStatus || 'unverified';
      if (normalizedDensity != null) {
        if (densitySourceType === 'approved_assumption') {
          if (!body.densityAssumptionSource || body.densityAssumptionSource.trim().length < 3) {
            res.status(400).json({
              error: 'Approved sludge density assumptions require a documented source reference.',
            });
            return;
          }
          densityVerificationStatus = 'approved_assumption';
        } else if (densitySourceType === 'measured' && densityVerificationStatus === 'confirmed') {
          densitySourceType = 'measured';
        } else {
          densitySourceType = 'unspecified';
          densityVerificationStatus = 'unverified';
        }
      }

      const reportingPeriod = body.reportingPeriod || body.eventDate;
      const eventCode =
        body.eventCode ||
        `EV-${body.eventDate.replace(/-/g, '')}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
      const now = new Date().toISOString();

      const dup = db
        .prepare(
          `SELECT id FROM sludge_events
           WHERE plant_id = ? AND reporting_period = ? AND COALESCE(stream_id, 0) = ? AND event_type = ? AND quantity = ? AND unit = ? AND is_archived = 0`
        )
        .get(body.plantId, reportingPeriod, body.streamId ?? 0, body.eventType, body.quantity, body.unit);
      if (dup) {
        res.status(409).json({
          error: 'Duplicate sludge event detected for the same stream, reporting period, classification, and quantity.',
        });
        return;
      }

      const resInsert = db
        .prepare(
          `INSERT INTO sludge_events (
            plant_id, event_code, event_date, reporting_period, stream_id,
            source_stage_id, destination_stage_id, event_type, quantity, unit,
            mass_kg, sludge_density_kg_m3, density_verification_status, density_source_type,
            density_unit, density_assumption_source, measurement_method, instrument_ref,
            operator_name, data_label, verification_status, remarks, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'kg/m3', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          body.plantId,
          eventCode,
          body.eventDate,
          reportingPeriod,
          body.streamId ?? null,
          body.sourceStageId ?? null,
          body.destinationStageId ?? null,
          body.eventType,
          body.quantity,
          body.unit,
          body.massKg ?? null,
          normalizedDensity,
          densityVerificationStatus,
          densitySourceType,
          body.densityAssumptionSource ?? null,
          body.measurementMethod ?? null,
          body.instrumentRef ?? null,
          body.operatorName,
          body.dataLabel,
          body.verificationStatus,
          body.remarks ?? null,
          now,
          now
        );
      const id = Number(resInsert.lastInsertRowid);
      const event = db.prepare('SELECT * FROM sludge_events WHERE id = ?').get(id);
      writeAuditLog(db, {
        recordType: 'sludge_event',
        recordId: id,
        action: 'create',
        newValue: event,
        operatorName: body.operatorName,
        reason: `Logged sludge event (${body.eventType})`,
      });
      res.status(201).json({ event });
    })
  );

  router.put(
    '/sludge-events/:id',
    apiHandler((req, res) => {
      const id = parseIntParam(req.params.id, 0);
      const existing = db.prepare('SELECT * FROM sludge_events WHERE id = ?').get(id) as Record<string, any> | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Sludge event not found' });
        return;
      }
      const patchSchema = z.object({
        eventType: sludgeEventSchema.shape.eventType.optional(),
        verificationStatus: z.enum(['confirmed', 'provisional', 'pending_verification']).optional(),
        quantity: z.number().nonnegative().optional(),
        massKg: z.number().nonnegative().nullable().optional(),
        sludgeDensityKgM3: z.number().positive().nullable().optional(),
        densityUnit: z.enum(['kg/m3', 'kg/m³', 'kg/L', 'g/mL']).default('kg/m3'),
        densitySourceType: z.enum(['measured', 'approved_assumption', 'unspecified', 'unverified']).optional(),
        densityVerificationStatus: z.enum(['confirmed', 'approved_assumption', 'unverified']).optional(),
        densityAssumptionSource: z.string().nullable().optional(),
        remarks: z.string().nullable().optional(),
        operatorName: z.string().default('ETP Engineer'),
        reason: z.string().min(3).default('Event classification / measurement update'),
      });
      const body = validateBody(patchSchema, req.body);
      const normalizedDensity =
        body.sludgeDensityKgM3 !== undefined
          ? normalizeDensityKgM3(body.sludgeDensityKgM3, body.densityUnit)
          : undefined;
      let densitySourceType =
        body.densitySourceType ?? (normalizedDensity != null ? 'unspecified' : undefined);
      let densityVerificationStatus =
        body.densityVerificationStatus ?? (normalizedDensity != null ? 'unverified' : undefined);
      if (normalizedDensity != null && densitySourceType === 'approved_assumption') {
        if (!body.densityAssumptionSource || body.densityAssumptionSource.trim().length < 3) {
          res.status(400).json({
            error: 'Approved sludge density assumptions require a documented source reference.',
          });
          return;
        }
        densityVerificationStatus = 'approved_assumption';
      } else if (
        (body.densitySourceType !== undefined || body.densityVerificationStatus !== undefined) &&
        !(densitySourceType === 'measured' && densityVerificationStatus === 'confirmed')
      ) {
        densitySourceType = 'unspecified';
        densityVerificationStatus = 'unverified';
      }
      const now = new Date().toISOString();
      db.prepare(
        `UPDATE sludge_events SET
          event_type = COALESCE(?, event_type),
          verification_status = COALESCE(?, verification_status),
          quantity = COALESCE(?, quantity),
          mass_kg = COALESCE(?, mass_kg),
          sludge_density_kg_m3 = COALESCE(?, sludge_density_kg_m3),
          density_source_type = COALESCE(?, density_source_type),
          density_verification_status = COALESCE(?, density_verification_status),
          density_assumption_source = COALESCE(?, density_assumption_source),
          remarks = COALESCE(?, remarks),
          updated_at = ?
         WHERE id = ?`
      ).run(
        body.eventType ?? null,
        body.verificationStatus ?? null,
        body.quantity ?? null,
        body.massKg ?? null,
        normalizedDensity ?? null,
        densitySourceType ?? null,
        densityVerificationStatus ?? null,
        body.densityAssumptionSource ?? null,
        body.remarks ?? null,
        now,
        id
      );
      const updated = db.prepare('SELECT * FROM sludge_events WHERE id = ?').get(id);
      writeAuditLog(db, {
        recordType: 'sludge_event',
        recordId: id,
        action: 'verify',
        previousValue: existing,
        newValue: updated,
        operatorName: body.operatorName,
        reason: body.reason,
      });
      res.json({ event: updated });
    })
  );

  router.delete(
    '/sludge-events/:id',
    apiHandler((req, res) => {
      const id = parseIntParam(req.params.id, 0);
      const existing = db.prepare('SELECT * FROM sludge_events WHERE id = ?').get(id);
      if (!existing) {
        res.status(404).json({ error: 'Sludge event not found' });
        return;
      }
      db.prepare('UPDATE sludge_events SET is_archived = 1, updated_at = ? WHERE id = ?').run(
        new Date().toISOString(),
        id
      );
      writeAuditLog(db, {
        recordType: 'sludge_event',
        recordId: id,
        action: 'archive',
        previousValue: existing,
        operatorName: 'ETP Engineer',
        reason: 'Archived sludge event record',
      });
      res.json({ ok: true });
    })
  );

  router.get(
    '/generation/ts-overrides',
    apiHandler((req, res) => {
      const plantId = parseIntParam(req.query.plantId as string | undefined, 1);
      const overrides = db
        .prepare(
          `SELECT gto.*, ss.stream_name, ls.sample_code, ls.collection_date, lr.result_value, lr.unit
           FROM generation_ts_overrides gto
           LEFT JOIN sludge_streams ss ON ss.id = gto.stream_id
           JOIN laboratory_samples ls ON ls.id = gto.sample_id
           JOIN laboratory_results lr ON lr.id = gto.lab_result_id
           WHERE gto.plant_id = ? AND gto.is_active = 1
           ORDER BY gto.id DESC`
        )
        .all(plantId);
      res.json({ overrides });
    })
  );

  router.post(
    '/generation/ts-override',
    apiHandler((req, res) => {
      const schema = z.object({
        plantId: z.number().int().positive(),
        reportingPeriod: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Reporting period must be YYYY-MM-DD.'),
        streamId: z.number().int().positive().nullable().optional(),
        labResultId: z.number().int().positive(),
        reason: z.string().min(5),
        overriddenBy: z.string().min(2).default('ETP Engineer'),
        overrideScope: z.enum(['stream', 'plant_wide']).default('stream'),
        approvedException: z.boolean().default(false),
        approvedBy: z.string().nullable().optional(),
        exceptionType: z.enum(['cross_stream', 'older_sample', 'plant_wide']).nullable().optional(),
        exceptionJustification: z.string().nullable().optional(),
        explicitPlantWideApplicability: z.boolean().default(false),
        explicitApplicabilityNote: z.string().nullable().optional(),
        applicableStreamIds: z.array(z.number().int().positive()).nullable().optional(),
      });
      const body = validateBody(schema, req.body);
      assertPlantExists(db, body.plantId);
      assertSamePlant(db, 'sludge_streams', body.streamId, body.plantId, 'Sludge stream');

      const lr = db
        .prepare(
          `SELECT lr.*, ls.plant_id, ls.id as sample_id, ls.stream_id as sample_stream_id,
                  ls.sample_code, ls.collection_date, ls.reporting_date,
                  ls.is_invalidated as sample_invalidated, ls.sample_type
           FROM laboratory_results lr
           JOIN laboratory_samples ls ON ls.id = lr.sample_id
           WHERE lr.id = ?`
        )
        .get(body.labResultId) as Record<string, any> | undefined;
      if (!lr || Number(lr.plant_id) !== body.plantId) {
        res.status(404).json({ error: 'Laboratory result not found for this plant.' });
        return;
      }
      if (lr.is_invalidated || lr.sample_invalidated) {
        res.status(400).json({ error: 'Cannot link an invalidated sample or laboratory result in TS override.' });
        return;
      }
      if (!['confirmed', 'verified'].includes(String(lr.verification_status))) {
        res.status(400).json({ error: 'TS override requires a confirmed/verified laboratory result.' });
        return;
      }

      // Parameter, unit, and wet-basis measurement basis check: strictly Total Solids (%) on wet-mass basis
      const tsCheck = checkTotalSolidsMeasurement({
        parameterName: lr.parameter_name,
        unit: lr.unit,
        sampleBasis: lr.sample_basis,
        resultValue: lr.result_value,
      });
      if (!tsCheck.valid) {
        res.status(400).json({
          error: tsCheck.reason || `Invalid Total Solids measurement for "${lr.parameter_name}".`,
        });
        return;
      }

      // Sample type check: must be sludge sample type (grab, composite, filter_cake)
      const sampleTypeLower = String(lr.sample_type || '').trim().toLowerCase();
      if (!['grab', 'composite', 'filter_cake'].includes(sampleTypeLower)) {
        res.status(400).json({
          error: `Invalid sample type "${lr.sample_type}". TS override requires a sludge sample (grab, composite, or filter_cake).`,
        });
        return;
      }

      // Sample date relevance & configurable validity period check
      if (!lr.collection_date || String(lr.collection_date) > body.reportingPeriod) {
        res.status(400).json({
          error: `Irrelevant sample date: sample collection date (${lr.collection_date}) is after reporting period (${body.reportingPeriod}).`,
        });
        return;
      }

      const validitySetting = db
        .prepare("SELECT value FROM app_settings WHERE key = 'ts_sample_validity_days'")
        .get() as { value: string } | undefined;
      const validityDays = Math.max(1, Number(validitySetting?.value || 7));
      const ageMs = Date.parse(`${body.reportingPeriod}T00:00:00Z`) - Date.parse(`${lr.collection_date}T00:00:00Z`);
      const sampleAgeDays = Math.round(ageMs / 86400000);
      const isOlderSample = sampleAgeDays > validityDays;

      let isException = false;
      let resolvedExceptionType: string | null = body.exceptionType ?? null;

      if (isOlderSample) {
        if (
          !body.approvedException ||
          !body.approvedBy ||
          body.approvedBy.trim().length < 2 ||
          !body.exceptionJustification ||
          body.exceptionJustification.trim().length < 5
        ) {
          res.status(400).json({
            error: `Sample ${lr.sample_code} is ${sampleAgeDays} days old (exceeds configured ${validityDays}-day validity period). A fresh laboratory TS test is required unless an explicit approved older-sample exception (approvedBy + exceptionJustification) is supplied.`,
          });
          return;
        }
        isException = true;
        resolvedExceptionType = resolvedExceptionType || 'older_sample';
      }

      // Stream & plant-wide applicability checks
      const isPlantWide = body.streamId == null || body.overrideScope === 'plant_wide';
      let applicableIds: number[] | null = null;

      if (isPlantWide) {
        if (
          body.overrideScope !== 'plant_wide' ||
          !body.explicitPlantWideApplicability ||
          !body.approvedBy ||
          body.approvedBy.trim().length < 2 ||
          !body.explicitApplicabilityNote ||
          body.explicitApplicabilityNote.trim().length < 5 ||
          !body.applicableStreamIds ||
          body.applicableStreamIds.length === 0
        ) {
          res.status(400).json({
            error:
              'Plant-wide TS overrides require overrideScope="plant_wide", explicitPlantWideApplicability=true, approvedBy, explicitApplicabilityNote, and explicit applicableStreamIds.',
          });
          return;
        }
        for (const sId of body.applicableStreamIds) {
          assertSamePlant(db, 'sludge_streams', sId, body.plantId, 'Applicable sludge stream');
        }
        applicableIds = body.applicableStreamIds;
        isException = true;
        resolvedExceptionType = resolvedExceptionType || 'plant_wide';
      } else {
        const sampleStreamId = lr.sample_stream_id != null ? Number(lr.sample_stream_id) : null;
        if (sampleStreamId !== Number(body.streamId)) {
          if (
            !body.approvedException ||
            !body.approvedBy ||
            body.approvedBy.trim().length < 2 ||
            !body.exceptionJustification ||
            body.exceptionJustification.trim().length < 5
          ) {
            res.status(400).json({
              error: `Cross-stream TS assignment blocked: laboratory sample ${lr.sample_code} is linked to stream #${
                sampleStreamId ?? 'unassigned'
              }, not target stream #${body.streamId}. Assigning another stream's sample requires an explicit approved exception with approver and documented justification.`,
            });
            return;
          }
          isException = true;
          resolvedExceptionType = 'cross_stream';
        }
      }

      const combinedReason = body.exceptionJustification
        ? `${body.reason} | Exception justification: ${body.exceptionJustification}`
        : body.reason;

      const now = new Date().toISOString();
      db.exec('BEGIN TRANSACTION;');
      try {
        if (!isPlantWide && body.streamId != null) {
          db.prepare(
            `UPDATE generation_ts_overrides SET is_active = 0
             WHERE plant_id = ? AND reporting_period = ? AND stream_id = ? AND is_active = 1`
          ).run(body.plantId, body.reportingPeriod, body.streamId);
        } else {
          db.prepare(
            `UPDATE generation_ts_overrides SET is_active = 0
             WHERE plant_id = ? AND reporting_period = ? AND override_scope = 'plant_wide' AND is_active = 1`
          ).run(body.plantId, body.reportingPeriod);
        }
        const ins = db
          .prepare(
            `INSERT INTO generation_ts_overrides (
              plant_id, reporting_period, stream_id, lab_result_id, sample_id, reason, overridden_by,
              override_scope, approved_by, is_exception, exception_type,
              explicit_applicability_note, applicable_stream_ids_json,
              is_active, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
          )
          .run(
            body.plantId,
            body.reportingPeriod,
            isPlantWide ? null : body.streamId ?? null,
            body.labResultId,
            lr.sample_id,
            combinedReason,
            body.overriddenBy,
            isPlantWide ? 'plant_wide' : 'stream',
            body.approvedBy ?? null,
            isException ? 1 : 0,
            resolvedExceptionType,
            body.explicitApplicabilityNote ?? null,
            applicableIds ? JSON.stringify(applicableIds) : null,
            now
          );
        const created = db.prepare('SELECT * FROM generation_ts_overrides WHERE id = ?').get(Number(ins.lastInsertRowid));
        writeAuditLog(db, {
          recordType: 'generation_ts_override',
          recordId: Number(ins.lastInsertRowid),
          action: isException ? 'create_approved_exception' : 'create',
          newValue: created,
          operatorName: body.approvedBy || body.overriddenBy,
          reason: combinedReason,
        });
        db.exec('COMMIT;');
        res.status(201).json({ override: created });
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }
    })
  );

  router.delete(
    '/generation/ts-override/:id',
    apiHandler((req, res) => {
      const id = parseIntParam(req.params.id, 0);
      const existing = db.prepare('SELECT * FROM generation_ts_overrides WHERE id = ?').get(id);
      if (!existing) {
        res.status(404).json({ error: 'TS override not found' });
        return;
      }
      db.prepare('UPDATE generation_ts_overrides SET is_active = 0 WHERE id = ?').run(id);
      writeAuditLog(db, {
        recordType: 'generation_ts_override',
        recordId: id,
        action: 'deactivate',
        previousValue: existing,
        operatorName: 'ETP Engineer',
        reason: 'Deactivated manual TS sample override',
      });
      res.json({ ok: true });
    })
  );

  router.get(
    '/density-assumptions',
    apiHandler((req, res) => {
      const plantId = parseIntParam(req.query.plantId as string | undefined, 1);
      const assumptions = db
        .prepare(
          `SELECT da.*, ss.stream_name
           FROM sludge_density_assumptions da
           JOIN sludge_streams ss ON ss.id = da.stream_id
           WHERE da.plant_id = ? AND da.is_active = 1
           ORDER BY da.id DESC`
        )
        .all(plantId);
      res.json({ assumptions });
    })
  );

  router.post(
    '/density-assumptions',
    apiHandler((req, res) => {
      const schema = z.object({
        plantId: z.number().int().positive(),
        streamId: z.number().int().positive(),
        densityKgM3: z.number().positive(),
        sourceReference: z.string().min(3),
        approvedBy: z.string().min(2),
        effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      });
      const body = validateBody(schema, req.body);
      assertPlantExists(db, body.plantId);
      assertSamePlant(db, 'sludge_streams', body.streamId, body.plantId, 'Sludge stream');
      const now = new Date().toISOString();
      db.prepare('UPDATE sludge_density_assumptions SET is_active = 0 WHERE plant_id = ? AND stream_id = ?').run(
        body.plantId,
        body.streamId
      );
      const ins = db
        .prepare(
          `INSERT INTO sludge_density_assumptions (
            plant_id, stream_id, density_kg_m3, density_unit, source_type, source_reference, approved_by, effective_from, is_active, created_at
          ) VALUES (?, ?, ?, 'kg/m3', 'approved_assumption', ?, ?, ?, 1, ?)`
        )
        .run(body.plantId, body.streamId, body.densityKgM3, body.sourceReference, body.approvedBy, body.effectiveFrom, now);
      const created = db.prepare('SELECT * FROM sludge_density_assumptions WHERE id = ?').get(Number(ins.lastInsertRowid));
      writeAuditLog(db, {
        recordType: 'sludge_density_assumption',
        recordId: Number(ins.lastInsertRowid),
        action: 'create',
        newValue: created,
        operatorName: body.approvedBy,
        reason: `Configured approved stream sludge density assumption (${body.densityKgM3} kg/m3)`,
      });
      res.status(201).json({ assumption: created });
    })
  );

  /**
   * Central Generation Calculation & Analytics Endpoint
   */
  router.get(
    '/generation',
    apiHandler((req, res) => {
      const plantId = parseIntParam(req.query.plantId as string | undefined, 1);
      const includeProvisional = req.query.includeProvisional !== 'false';
      const includeMbrScenario = req.query.includeMbrScenario === 'true';
      const requestedMbrStreamId = req.query.mbrStreamId
        ? parseIntParam(req.query.mbrStreamId as string | undefined, 0)
        : null;

      const wwRecords = db
        .prepare(
          'SELECT * FROM daily_wastewater_records WHERE plant_id = ? AND is_archived = 0 ORDER BY record_date ASC'
        )
        .all(plantId) as Array<Record<string, any>>;

      const streams = db
        .prepare('SELECT * FROM sludge_streams WHERE plant_id = ? ORDER BY id ASC')
        .all(plantId) as Array<Record<string, any>>;

      let mbrStreamId: number | null = requestedMbrStreamId;
      if (mbrStreamId != null) {
        assertSamePlant(db, 'sludge_streams', mbrStreamId, plantId, 'Scenario MBR stream');
      } else {
        const mbrStream = streams.find(
          (s) =>
            String(s.stream_code || '').toUpperCase().includes('MBR') ||
            String(s.stream_name || '').toLowerCase().includes('mbr')
        );
        mbrStreamId = mbrStream ? Number(mbrStream.id) : null;
      }

      const sludgeEvents = db
        .prepare(
          `SELECT se.*, ss.stream_name, ss.stream_code, st.stage_name as source_stage_name
           FROM sludge_events se
           LEFT JOIN sludge_streams ss ON ss.id = se.stream_id
           LEFT JOIN treatment_stages st ON st.id = se.source_stage_id
           WHERE se.plant_id = ? AND se.is_archived = 0
           ORDER BY se.event_date ASC, se.id ASC`
        )
        .all(plantId) as Array<Record<string, any>>;

      // Configurable TS sample validity settings
      const validityRow = db
        .prepare("SELECT value FROM app_settings WHERE key = 'ts_sample_validity_days'")
        .get() as { value: string } | undefined;
      const expiredModeRow = db
        .prepare("SELECT value FROM app_settings WHERE key = 'ts_expired_sample_mode'")
        .get() as { value: string } | undefined;
      const tsValidityDays = Math.max(1, Number(validityRow?.value || 7));
      const tsExpiredMode: 'provisional' | 'unavailable' =
        expiredModeRow?.value === 'unavailable' ? 'unavailable' : 'provisional';

      // Verified, non-invalidated wet-basis sludge Total Solids (%) lab results scoped by stream & collection date
      const rawTsCandidates = db
        .prepare(
          `SELECT lr.id as result_id, lr.parameter_name, lr.result_value, lr.unit, lr.sample_basis, lr.verification_status,
                  ls.id as sample_id, ls.sample_code, ls.stream_id, ls.collection_date, ls.reporting_date, ls.sample_type
           FROM laboratory_results lr
           JOIN laboratory_samples ls ON ls.id = lr.sample_id
           WHERE ls.plant_id = ?
             AND lr.is_invalidated = 0
             AND ls.is_invalidated = 0
             AND lr.verification_status IN ('confirmed', 'verified')
             AND COALESCE(LOWER(ls.sample_type), '') IN ('grab', 'composite', 'filter_cake')
             AND lr.result_value IS NOT NULL
           ORDER BY ls.collection_date DESC, lr.id DESC`
        )
        .all(plantId) as Array<Record<string, any>>;

      const validTsResults = rawTsCandidates.filter(
        (r) =>
          checkTotalSolidsMeasurement({
            parameterName: r.parameter_name,
            unit: r.unit,
            sampleBasis: r.sample_basis,
            resultValue: r.result_value,
          }).valid
      );

      const rawTsOverrides = db
        .prepare(
          `SELECT gto.*, lr.parameter_name, lr.result_value, lr.unit, lr.sample_basis, lr.verification_status,
                  lr.is_invalidated as lr_invalidated,
                  ls.sample_code, ls.collection_date, ls.reporting_date, ls.is_invalidated as ls_invalidated
           FROM generation_ts_overrides gto
           JOIN laboratory_results lr ON lr.id = gto.lab_result_id
           JOIN laboratory_samples ls ON ls.id = gto.sample_id
           WHERE gto.plant_id = ? AND gto.is_active = 1 AND lr.is_invalidated = 0 AND ls.is_invalidated = 0
           ORDER BY gto.id DESC`
        )
        .all(plantId) as Array<Record<string, any>>;

      const tsOverrides = rawTsOverrides.filter(
        (o) =>
          checkTotalSolidsMeasurement({
            parameterName: o.parameter_name,
            unit: o.unit,
            sampleBasis: o.sample_basis,
            resultValue: o.result_value,
          }).valid
      );

      const densityAssumptions = db
        .prepare(
          `SELECT * FROM sludge_density_assumptions
           WHERE plant_id = ? AND is_active = 1
           ORDER BY effective_from DESC, id DESC`
        )
        .all(plantId) as Array<Record<string, any>>;

      const calcAgeDays = (sampleDate: string, recordDate: string): number => {
        const s = Date.parse(`${sampleDate}T00:00:00Z`);
        const r = Date.parse(`${recordDate}T00:00:00Z`);
        if (Number.isNaN(s) || Number.isNaN(r)) return 0;
        return Math.round((r - s) / 86400000);
      };

      const dailySummaries = wwRecords.map((ww) => {
        const effectiveWwDensity = ww.wastewater_density_kg_m3 ?? ww.assumed_wastewater_density_kg_m3 ?? null;
        const wwDensityIsAssumed = ww.wastewater_density_kg_m3 == null && ww.assumed_wastewater_density_kg_m3 != null;
        const wwResolved = resolveWastewaterVolumeM3({
          wastewaterVolume: ww.wastewater_treated ?? null,
          wastewaterUnit: ww.wastewater_unit,
          wastewaterMassKg: ww.wastewater_mass_kg ?? null,
          wastewaterDensityKgM3: effectiveWwDensity,
          wastewaterDensityIsAssumed: wwDensityIsAssumed,
        });
        const wwM3 = wwResolved.volumeM3 !== null ? roundDecimal(wwResolved.volumeM3, 3) : null;
        const dayEvents = sludgeEvents.filter((e) => e.reporting_period === ww.reporting_period);

        const confirmedGenEvents = dayEvents.filter((e) => e.event_type === 'newly_generated_sludge');
        const provisionalGenEvents = dayEvents.filter((e) => e.event_type === 'provisional_generation');
        const transferEvents = dayEvents.filter(
          (e) => e.event_type === 'transferred_between_units' || e.event_type === 'transferred_to_storage'
        );

        const isScenarioEligibleTransfer = (ev: Record<string, any>) =>
          includeMbrScenario &&
          ev.event_type === 'transferred_between_units' &&
          mbrStreamId !== null &&
          Number(ev.stream_id) === mbrStreamId;

        const mappedEvents = dayEvents.map((e) => {
          const scenarioFlag = isScenarioEligibleTransfer(e);
          return {
            id: e.id,
            quantity: e.quantity,
            unit: e.unit,
            eventType: scenarioFlag ? 'provisional_generation' : e.event_type,
            verificationStatus: e.verification_status,
            reportingPeriod: e.reporting_period,
            isScenarioOverride: scenarioFlag,
          };
        });

        const volIntensity = calculateWetSludgeVolumeIntensity({
          sludgeEvents: mappedEvents,
          wastewaterVolume: ww.wastewater_treated ?? null,
          wastewaterUnit: ww.wastewater_unit,
          wastewaterMassKg: ww.wastewater_mass_kg ?? null,
          wastewaterDensityKgM3: effectiveWwDensity,
          wastewaterDensityIsAssumed: wwDensityIsAssumed,
          reportingPeriod: ww.reporting_period,
          includeProvisional,
        });

        const confirmedVolL = confirmedGenEvents.reduce(
          (acc, e) => acc + (['L', 'm3', 'kL', 'mL'].includes(e.unit) ? convertVolume(e.quantity, e.unit, 'L') : 0),
          0
        );
        const provisionalVolL = provisionalGenEvents.reduce(
          (acc, e) => acc + (['L', 'm3', 'kL', 'mL'].includes(e.unit) ? convertVolume(e.quantity, e.unit, 'L') : 0),
          0
        );
        const transferVolL = transferEvents.reduce(
          (acc, e) => acc + (['L', 'm3', 'kL', 'mL'].includes(e.unit) ? convertVolume(e.quantity, e.unit, 'L') : 0),
          0
        );

        const activeGenEvents = dayEvents.filter(
          (e) =>
            e.event_type === 'newly_generated_sludge' ||
            (includeProvisional && e.event_type === 'provisional_generation') ||
            isScenarioEligibleTransfer(e)
        );
        const activeGenVolL = activeGenEvents.reduce(
          (acc, e) => acc + (['L', 'm3', 'kL', 'mL'].includes(e.unit) ? convertVolume(e.quantity, e.unit, 'L') : 0),
          0
        );

        let totalWetMassKg = 0;
        let allMassResolved = activeGenEvents.length > 0;
        let anyDensityAssumed = false;
        const densitySources: string[] = [];

        let totalDrySolidsKg = 0;
        let allTsResolved = activeGenEvents.length > 0;
        const tsMetaList: string[] = [];
        const tsOverrideReasons: string[] = [];
        const tsSampleValidityDetails: Array<{
          sampleCode: string;
          sampleDate: string;
          reportingDate: string;
          sampleAgeDays: number;
          validityPeriodDays: number;
          sampleStatus: 'valid' | 'expired' | 'approved_exception';
          requiresFreshLabTest: boolean;
          message: string;
        }> = [];
        let anyExpiredTsBlocked = false;
        let anyExpiredTsProvisional = false;
        let anyApprovedOlderException = false;

        for (const ev of activeGenEvents) {
          const evVolL = ['L', 'm3', 'kL', 'mL'].includes(ev.unit) ? convertVolume(ev.quantity, ev.unit, 'L') : null;
          let evMassKg: number | null = ev.mass_kg != null ? Number(ev.mass_kg) : null;

          if (evMassKg == null && evVolL != null) {
            if (
              ev.sludge_density_kg_m3 != null &&
              ev.density_source_type === 'measured' &&
              ev.density_verification_status === 'confirmed'
            ) {
              evMassKg = (evVolL / 1000) * Number(ev.sludge_density_kg_m3);
              densitySources.push(`measured (${ev.sludge_density_kg_m3} kg/m³)`);
            } else if (
              ev.sludge_density_kg_m3 != null &&
              ev.density_source_type === 'approved_assumption' &&
              ev.density_verification_status === 'approved_assumption'
            ) {
              evMassKg = (evVolL / 1000) * Number(ev.sludge_density_kg_m3);
              anyDensityAssumed = true;
              densitySources.push(`${ev.density_assumption_source || 'event approved assumption'} (${ev.sludge_density_kg_m3} kg/m³)`);
            } else if (ev.stream_id != null) {
              const assumption = densityAssumptions.find(
                (a) => Number(a.stream_id) === Number(ev.stream_id) && a.effective_from <= ww.record_date
              );
              if (assumption) {
                evMassKg = (evVolL / 1000) * Number(assumption.density_kg_m3);
                anyDensityAssumed = true;
                densitySources.push(`${assumption.source_reference} (${assumption.density_kg_m3} kg/m³)`);
              }
            }
          }

          if (evMassKg == null) {
            allMassResolved = false;
          } else {
            totalWetMassKg += evMassKg;
          }

          // Stream-scoped override first; plant-wide override ONLY when explicitly approved & stream ID listed
          const streamOverride = tsOverrides.find(
            (o) =>
              o.reporting_period === ww.reporting_period &&
              o.stream_id != null &&
              ev.stream_id != null &&
              Number(o.stream_id) === Number(ev.stream_id)
          );
          const plantWideOverride = !streamOverride
            ? tsOverrides.find((o) => {
                if (
                  o.reporting_period !== ww.reporting_period ||
                  o.override_scope !== 'plant_wide' ||
                  !o.approved_by ||
                  !o.explicit_applicability_note ||
                  ev.stream_id == null
                ) {
                  return false;
                }
                try {
                  const ids = JSON.parse(o.applicable_stream_ids_json || '[]') as number[];
                  return Array.isArray(ids) && ids.includes(Number(ev.stream_id));
                } catch {
                  return false;
                }
              })
            : undefined;
          const override = streamOverride || plantWideOverride;

          let matchedTsPercent: number | null = null;
          if (override) {
            const ageDays = calcAgeDays(override.collection_date, ww.record_date);
            const isExpired = ageDays > tsValidityDays;
            const approvedOlder = Boolean(override.is_exception) && Boolean(override.approved_by);
            const status: 'valid' | 'expired' | 'approved_exception' = isExpired
              ? approvedOlder
                ? 'approved_exception'
                : 'expired'
              : 'valid';
            if (status === 'approved_exception') anyApprovedOlderException = true;
            if (status === 'expired') {
              if (tsExpiredMode === 'unavailable') anyExpiredTsBlocked = true;
              else anyExpiredTsProvisional = true;
            }
            tsSampleValidityDetails.push({
              sampleCode: override.sample_code,
              sampleDate: override.collection_date,
              reportingDate: override.reporting_date || ww.reporting_period,
              sampleAgeDays: ageDays,
              validityPeriodDays: tsValidityDays,
              sampleStatus: status,
              requiresFreshLabTest: isExpired,
              message:
                status === 'approved_exception'
                  ? `Older sample (${ageDays}d > ${tsValidityDays}d limit) used under approved exception (${override.approved_by}). Fresh lab test recommended.`
                  : status === 'expired'
                  ? `Sample age (${ageDays}d) exceeds ${tsValidityDays}d limit — fresh laboratory test required.`
                  : `Valid override sample (${ageDays}d / ${tsValidityDays}d limit).`,
            });
            if (!(status === 'expired' && tsExpiredMode === 'unavailable')) {
              matchedTsPercent = Number(override.result_value);
              tsMetaList.push(`${override.sample_code} (${override.collection_date})`);
              tsOverrideReasons.push(override.reason);
            }
          } else if (ev.stream_id != null) {
            const sameStreamPrior = validTsResults.find(
              (r) => Number(r.stream_id) === Number(ev.stream_id) && r.collection_date <= ww.record_date
            );
            if (sameStreamPrior) {
              const ageDays = calcAgeDays(sameStreamPrior.collection_date, ww.record_date);
              const isExpired = ageDays > tsValidityDays;
              const status: 'valid' | 'expired' = isExpired ? 'expired' : 'valid';
              if (isExpired) {
                if (tsExpiredMode === 'unavailable') anyExpiredTsBlocked = true;
                else anyExpiredTsProvisional = true;
              }
              tsSampleValidityDetails.push({
                sampleCode: sameStreamPrior.sample_code,
                sampleDate: sameStreamPrior.collection_date,
                reportingDate: sameStreamPrior.reporting_date || ww.reporting_period,
                sampleAgeDays: ageDays,
                validityPeriodDays: tsValidityDays,
                sampleStatus: status,
                requiresFreshLabTest: isExpired,
                message: isExpired
                  ? `TS sample ${sameStreamPrior.sample_code} is ${ageDays} days old (configured limit: ${tsValidityDays} days). A fresh laboratory TS test is required (or link via approved older-sample exception).`
                  : `Same-stream TS sample ${sameStreamPrior.sample_code} within ${tsValidityDays}-day validity window (${ageDays}d old).`,
              });

              if (!(isExpired && tsExpiredMode === 'unavailable')) {
                matchedTsPercent = Number(sameStreamPrior.result_value);
                tsMetaList.push(
                  `${sameStreamPrior.sample_code} (${sameStreamPrior.collection_date}, age ${ageDays}d/${tsValidityDays}d)`
                );
              }
            }
          }

          if (matchedTsPercent == null || evMassKg == null) {
            allTsResolved = false;
          } else {
            totalDrySolidsKg += evMassKg * (matchedTsPercent / 100);
          }
        }

        const effectiveWetMassKg = allMassResolved && activeGenEvents.length > 0 ? totalWetMassKg : null;
        const effectiveTsPercent =
          allTsResolved && !anyExpiredTsBlocked && effectiveWetMassKg != null && effectiveWetMassKg > 0
            ? roundDecimal((totalDrySolidsKg / effectiveWetMassKg) * 100, 4)
            : null;

        const wetMassIntensity = calculateWetSludgeMassIntensity({
          wetSludgeMassKg: effectiveWetMassKg,
          wetSludgeVolumeL: activeGenVolL > 0 ? activeGenVolL : null,
          sludgeDensityKgM3: null,
          densitySourceType: anyDensityAssumed ? 'approved_assumption' : effectiveWetMassKg != null ? 'measured' : 'unspecified',
          densityAssumptionSource: densitySources.length > 0 ? densitySources.join('; ') : null,
          wastewaterVolumeM3: wwM3,
          wastewaterMassKg: ww.wastewater_mass_kg ?? null,
          wastewaterDensityKgM3: effectiveWwDensity,
          wastewaterDensityIsAssumed: wwDensityIsAssumed,
        });
        if (anyDensityAssumed && wetMassIntensity.outputValue != null) {
          wetMassIntensity.dataQualityStatus = 'estimated';
          if (densitySources.length > 0) {
            wetMassIntensity.assumptions.push(`Approved sludge density assumption applied: ${densitySources.join('; ')}`);
            wetMassIntensity.warnings.push('Mass intensity uses approved density assumption rather than direct weighing.');
          }
        }

        const drySolidsIntensity = calculateDrySolidsIntensity({
          wetSludgeMassKg: effectiveWetMassKg,
          wetSludgeVolumeL: activeGenVolL > 0 ? activeGenVolL : null,
          sludgeDensityKgM3: null,
          densitySourceType: anyDensityAssumed ? 'approved_assumption' : effectiveWetMassKg != null ? 'measured' : 'unspecified',
          densityAssumptionSource: densitySources.length > 0 ? densitySources.join('; ') : null,
          totalSolidsPercent: effectiveTsPercent,
          tsSampleMeta: tsMetaList.length > 0 ? tsMetaList.join(', ') : null,
          tsOverrideReason: tsOverrideReasons.length > 0 ? tsOverrideReasons.join('; ') : null,
          wastewaterVolumeM3: wwM3,
          wastewaterMassKg: ww.wastewater_mass_kg ?? null,
          wastewaterDensityKgM3: effectiveWwDensity,
          wastewaterDensityIsAssumed: wwDensityIsAssumed,
        });

        if (anyExpiredTsBlocked) {
          drySolidsIntensity.dataQualityStatus = 'unavailable';
          drySolidsIntensity.outputValue = null;
          drySolidsIntensity.warnings.push(
            `TS sample expired (exceeds configured ${tsValidityDays}-day validity window, mode=unavailable). A fresh laboratory test is required.`
          );
        } else if ((anyExpiredTsProvisional || anyApprovedOlderException) && drySolidsIntensity.outputValue != null) {
          drySolidsIntensity.dataQualityStatus = 'provisional';
          drySolidsIntensity.warnings.push(
            anyApprovedOlderException
              ? `Uses approved older-sample exception (> ${tsValidityDays}-day validity period). Schedule a fresh laboratory TS test.`
              : `TS sample exceeds configured ${tsValidityDays}-day validity period — marked provisional; a fresh laboratory TS test is required.`
          );
        }

        const hasEqualFlowMetadata =
          Boolean(ww.equal_flow_reason && String(ww.equal_flow_reason).trim().length >= 3) &&
          Boolean(ww.equal_flow_source && String(ww.equal_flow_source).trim().length >= 2);
        const tssBalance = calculateTssMassBalance({
          influentFlowM3Day:
            ww.influent_flow != null ? convertVolume(ww.influent_flow, ww.wastewater_unit, 'm3') : null,
          effluentFlowM3Day:
            ww.effluent_flow != null ? convertVolume(ww.effluent_flow, ww.wastewater_unit, 'm3') : null,
          influentTssMgL: ww.influent_tss_mg_l ?? null,
          effluentTssMgL: ww.effluent_tss_mg_l ?? null,
          assumeEqualFlow: Boolean(ww.assume_equal_flow) && hasEqualFlowMetadata,
          equalFlowReason: ww.equal_flow_reason ?? null,
          equalFlowSource: ww.equal_flow_source ?? null,
        });
        if (Boolean(ww.assume_equal_flow) && !hasEqualFlowMetadata) {
          tssBalance.provenance.warnings.push(
            'Equal-flow assumption was flagged without documented reason and source; excluded until reason and source are supplied.'
          );
        }

        const eqRemainingM3 =
          ww.eq_tank_remaining_value != null
            ? roundDecimal(convertVolume(ww.eq_tank_remaining_value, ww.eq_tank_remaining_unit || 'L', 'm3'), 3)
            : null;

        return {
          recordId: ww.id,
          recordDate: ww.record_date,
          reportingPeriod: ww.reporting_period,
          wastewaterTreatedL: wwM3 !== null ? roundDecimal(wwM3 * 1000, 2) : null,
          wastewaterTreatedM3: wwM3,
          wastewaterMassKg: ww.wastewater_mass_kg ?? null,
          influentFlow: ww.influent_flow ?? null,
          effluentFlow: ww.effluent_flow ?? null,
          assumeEqualFlow: Boolean(ww.assume_equal_flow),
          equalFlowReason: ww.equal_flow_reason ?? null,
          equalFlowSource: ww.equal_flow_source ?? null,
          eqTankRemainingL: ww.eq_tank_remaining_value ?? null,
          eqTankRemainingM3: eqRemainingM3,
          confirmedGeneratedL: roundDecimal(confirmedVolL, 2),
          provisionalGeneratedL: roundDecimal(provisionalVolL, 2),
          transferredL: roundDecimal(transferVolL, 2),
          scenarioCombinedL: roundDecimal(
            confirmedVolL +
              provisionalVolL +
              transferEvents
                .filter((e) => e.event_type === 'transferred_between_units' && mbrStreamId != null && Number(e.stream_id) === mbrStreamId)
                .reduce((a, e) => a + (['L', 'm3', 'kL', 'mL'].includes(e.unit) ? convertVolume(e.quantity, e.unit, 'L') : 0), 0),
            2
          ),
          confirmedGeneratedM3: roundDecimal(convertVolume(confirmedVolL, 'L', 'm3'), 3),
          provisionalGeneratedM3: roundDecimal(convertVolume(provisionalVolL, 'L', 'm3'), 3),
          transferredM3: roundDecimal(convertVolume(transferVolL, 'L', 'm3'), 3),
          scenarioCombinedM3: roundDecimal(
            convertVolume(
              confirmedVolL +
                provisionalVolL +
                transferEvents
                  .filter((e) => e.event_type === 'transferred_between_units' && mbrStreamId != null && Number(e.stream_id) === mbrStreamId)
                  .reduce((a, e) => a + (['L', 'm3', 'kL', 'mL'].includes(e.unit) ? convertVolume(e.quantity, e.unit, 'L') : 0), 0),
              'L',
              'm3'
            ),
            3
          ),
          wetVolumeIntensity: volIntensity,
          wetMassIntensity,
          drySolidsIntensity,
          tsSampleValidity: tsSampleValidityDetails,
          tssBalance,
          dataLabel: ww.data_label,
        };
      });

      const streamTotalsMap = new Map<
        string,
        {
          streamId: number | null;
          streamName: string;
          stageName: string;
          generatedL: number;
          provisionalL: number;
          transferredL: number;
          generatedM3: number;
          provisionalM3: number;
          transferredM3: number;
        }
      >();
      for (const ev of sludgeEvents) {
        const key = String(ev.stream_id || ev.source_stage_id || 'unassigned');
        const current = streamTotalsMap.get(key) || {
          streamId: ev.stream_id ?? null,
          streamName: ev.stream_name || 'Unassigned stream',
          stageName: ev.source_stage_name || 'Unspecified stage',
          generatedL: 0,
          provisionalL: 0,
          transferredL: 0,
          generatedM3: 0,
          provisionalM3: 0,
          transferredM3: 0,
        };
        const volL = ['L', 'm3', 'kL', 'mL'].includes(ev.unit) ? convertVolume(ev.quantity, ev.unit, 'L') : 0;
        if (ev.event_type === 'newly_generated_sludge') current.generatedL += volL;
        else if (ev.event_type === 'provisional_generation') current.provisionalL += volL;
        else if (ev.event_type === 'transferred_between_units' || ev.event_type === 'transferred_to_storage') {
          current.transferredL += volL;
        }
        current.generatedM3 = roundDecimal(convertVolume(current.generatedL, 'L', 'm3'), 3);
        current.provisionalM3 = roundDecimal(convertVolume(current.provisionalL, 'L', 'm3'), 3);
        current.transferredM3 = roundDecimal(convertVolume(current.transferredL, 'L', 'm3'), 3);
        streamTotalsMap.set(key, current);
      }

      const pendingVerifications = sludgeEvents.filter(
        (e) => e.verification_status === 'pending_verification' || e.event_type === 'pending_verification'
      );

      res.json({
        dailySummaries,
        streamBreakdown: Array.from(streamTotalsMap.values()),
        pendingVerifications,
        validTotalSolidsResults: validTsResults,
        tsOverrides,
        densityAssumptions,
        tsSampleValidityConfig: {
          validityPeriodDays: tsValidityDays,
          expiredSampleMode: tsExpiredMode,
        },
        mbrScenarioStreamId: mbrStreamId,
        includeProvisional,
        includeMbrScenario,
      });
    })
  );

  router.get(
    '/calculations',
    apiHandler((req, res) => {
      const plantId = parseIntParam(req.query.plantId as string | undefined, 1);
      const stored = db
        .prepare('SELECT * FROM generation_calculations WHERE plant_id = ? ORDER BY id DESC LIMIT 50')
        .all(plantId);
      res.json({ calculations: stored });
    })
  );

  return router;
}
