import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { apiHandler, assertPlantExists, assertSamePlant, parseIntParam, validateBody } from '../helpers';
import { writeAuditLog } from '../../db/database';
import { calculateVolumeReduction, convertVolume, roundDecimal } from '../../services/calculations/engineeringCalculations';
import { evaluateOperationalDiagnostics, type DiagnosticThresholdConfig } from '../../services/troubleshooting/rulesEngine';

const issueSchema = z.object({
  plantId: z.number().int().positive(),
  issueCode: z.string().min(2).max(40).optional(),
  reportedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  streamId: z.number().int().positive().nullable().optional(),
  handlingStage: z.enum(['thickening', 'dewatering', 'drying', 'conditioning', 'storage']),
  equipmentName: z.string().nullable().optional(),
  issueCategory: z.string().min(2).max(100),
  operatorObservation: z.string().min(3),
  measurementEvidence: z.string().nullable().optional(),
  severity: z.enum(['low', 'medium', 'high', 'critical']).default('medium'),
  suspectedCause: z.string().nullable().optional(),
  investigationRecommendation: z.string().nullable().optional(),
});

const correctiveActionSchema = z.object({
  issueId: z.number().int().positive(),
  actionDescription: z.string().min(3),
  responsiblePerson: z.string().min(2),
  actionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  beforeMeasurement: z.string().nullable().optional(),
  postActionMeasurement: z.string().nullable().optional(),
  outcomeResult: z.string().nullable().optional(),
  effectivenessStatus: z.enum(['pending_evaluation', 'improved', 'no_change', 'worsened']).default('pending_evaluation'),
});

const batchSchema = z.object({
  plantId: z.number().int().positive(),
  batchCode: z.string().min(2).max(40).optional(),
  sourceStageId: z.number().int().positive().nullable().optional(),
  streamId: z.number().int().positive().nullable().optional(),
  generationDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  initialVolumeL: z.number().positive(),
  initialMassKg: z.number().positive().nullable().optional(),
  initialMoisturePct: z.number().min(0).max(100).nullable().optional(),
  initialTsPct: z.number().min(0).max(100).nullable().optional(),
  currentLocation: z.string().min(2).max(120),
  notes: z.string().nullable().optional(),
});

const batchStageSchema = z.object({
  batchId: z.number().int().positive(),
  stageType: z.enum(['thickening', 'conditioning', 'dewatering', 'solar_drying', 'mechanical_drying', 'thermal_drying', 'other']),
  processDatetime: z.string().min(8),
  beforeVolumeL: z.number().positive(),
  afterVolumeL: z.number().nonnegative(),
  beforeMassKg: z.number().positive().nullable().optional(),
  afterMassKg: z.number().nonnegative().nullable().optional(),
  beforeMoisturePct: z.number().min(0).max(100).nullable().optional(),
  afterMoisturePct: z.number().min(0).max(100).nullable().optional(),
  beforeTsPct: z.number().min(0).max(100).nullable().optional(),
  afterTsPct: z.number().min(0).max(100).nullable().optional(),
  separatedLiquidMassKg: z.number().nonnegative().nullable().optional(),
  separatedLiquidL: z.number().nonnegative().nullable().optional(),
  separatedLiquidDensityKgM3: z.number().positive().nullable().optional(),
  separatedLiquidDensitySourceType: z.enum(['measured', 'approved_assumption']).nullable().optional(),
  separatedLiquidDensitySourceRef: z.string().nullable().optional(),
  separatedLiquidTsPct: z.number().min(0).max(100).nullable().optional(),
  separatedLiquidType: z.string().nullable().optional(),
  equipmentName: z.string().nullable().optional(),
  conditioningChemical: z.string().nullable().optional(),
  chemicalDosage: z.string().nullable().optional(),
  durationHours: z.number().nonnegative().nullable().optional(),
  remarks: z.string().nullable().optional(),
  operatorName: z.string().default('ETP Engineer'),
});

export function createHandlingAndBatchesRouter(db: DatabaseSync): Router {
  const router = Router();

  router.get(
    '/handling-issues',
    apiHandler((req, res) => {
      const plantId = parseIntParam(req.query.plantId as string | undefined, 1);
      const issues = db
        .prepare(
          `SELECT oi.*, ss.stream_name
           FROM operational_issues oi
           LEFT JOIN sludge_streams ss ON ss.id = oi.stream_id
           WHERE oi.plant_id = ?
           ORDER BY oi.reported_date DESC, oi.id DESC`
        )
        .all(plantId);
      const actions = db
        .prepare(
          `SELECT ca.*
           FROM corrective_actions ca
           JOIN operational_issues oi ON oi.id = ca.issue_id
           WHERE oi.plant_id = ?
           ORDER BY ca.action_date DESC, ca.id DESC`
        )
        .all(plantId);
      res.json({ issues, actions });
    })
  );

  router.post(
    '/handling-issues',
    apiHandler((req, res) => {
      const body = validateBody(issueSchema, req.body);
      assertPlantExists(db, body.plantId);
      assertSamePlant(db, 'sludge_streams', body.streamId, body.plantId, 'Sludge stream');
      const code = body.issueCode || `ISS-${Date.now().toString().slice(-6)}`;
      const now = new Date().toISOString();
      const result = db
        .prepare(
          `INSERT INTO operational_issues (
            plant_id, issue_code, reported_date, stream_id, handling_stage,
            equipment_name, issue_category, operator_observation, measurement_evidence,
            severity, suspected_cause, investigation_recommendation, closure_status, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)`
        )
        .run(
          body.plantId,
          code,
          body.reportedDate,
          body.streamId ?? null,
          body.handlingStage,
          body.equipmentName ?? null,
          body.issueCategory,
          body.operatorObservation,
          body.measurementEvidence ?? null,
          body.severity,
          body.suspectedCause ?? null,
          body.investigationRecommendation ?? null,
          now,
          now
        );
      const id = Number(result.lastInsertRowid);
      const issue = db.prepare('SELECT * FROM operational_issues WHERE id = ?').get(id);
      writeAuditLog(db, {
        recordType: 'operational_issue',
        recordId: id,
        action: 'create',
        newValue: issue,
        operatorName: 'ETP Operator',
        reason: `Logged ${body.handlingStage} handling issue`,
      });
      res.status(201).json({ issue });
    })
  );

  router.put(
    '/handling-issues/:id',
    apiHandler((req, res) => {
      const id = parseIntParam(req.params.id, 0);
      const existing = db.prepare('SELECT * FROM operational_issues WHERE id = ?').get(id);
      if (!existing) {
        res.status(404).json({ error: 'Issue not found' });
        return;
      }
      const patchSchema = z.object({
        closureStatus: z.enum(['open', 'investigating', 'action_in_progress', 'closed']).optional(),
        severity: z.enum(['low', 'medium', 'high', 'critical']).optional(),
        suspectedCause: z.string().nullable().optional(),
        investigationRecommendation: z.string().nullable().optional(),
      });
      const body = validateBody(patchSchema, req.body);
      const now = new Date().toISOString();
      db.prepare(
        `UPDATE operational_issues SET
          closure_status = COALESCE(?, closure_status),
          severity = COALESCE(?, severity),
          suspected_cause = COALESCE(?, suspected_cause),
          investigation_recommendation = COALESCE(?, investigation_recommendation),
          updated_at = ?
         WHERE id = ?`
      ).run(
        body.closureStatus ?? null,
        body.severity ?? null,
        body.suspectedCause ?? null,
        body.investigationRecommendation ?? null,
        now,
        id
      );
      const updated = db.prepare('SELECT * FROM operational_issues WHERE id = ?').get(id);
      writeAuditLog(db, {
        recordType: 'operational_issue',
        recordId: id,
        action: 'update',
        previousValue: existing,
        newValue: updated,
        operatorName: 'ETP Engineer',
        reason: 'Updated operational issue status',
      });
      res.json({ issue: updated });
    })
  );

  router.post(
    '/corrective-actions',
    apiHandler((req, res) => {
      const body = validateBody(correctiveActionSchema, req.body);
      const issue = db.prepare('SELECT * FROM operational_issues WHERE id = ?').get(body.issueId) as
        | Record<string, any>
        | undefined;
      if (!issue) {
        res.status(404).json({ error: 'Operational issue not found' });
        return;
      }
      const now = new Date().toISOString();
      const result = db
        .prepare(
          `INSERT INTO corrective_actions (
            issue_id, action_description, responsible_person, action_date,
            before_measurement, post_action_measurement, outcome_result, effectiveness_status, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          body.issueId,
          body.actionDescription,
          body.responsiblePerson,
          body.actionDate,
          body.beforeMeasurement ?? null,
          body.postActionMeasurement ?? null,
          body.outcomeResult ?? null,
          body.effectivenessStatus,
          now
        );
      db.prepare('UPDATE operational_issues SET closure_status = ?, updated_at = ? WHERE id = ?').run(
        body.effectivenessStatus === 'improved' ? 'closed' : 'action_in_progress',
        now,
        body.issueId
      );
      const created = db.prepare('SELECT * FROM corrective_actions WHERE id = ?').get(Number(result.lastInsertRowid));
      writeAuditLog(db, {
        recordType: 'corrective_action',
        recordId: Number(result.lastInsertRowid),
        action: 'create',
        newValue: created,
        operatorName: body.responsiblePerson,
        reason: `Logged corrective action (${body.effectivenessStatus})`,
      });
      res.status(201).json({ action: created });
    })
  );

  router.get(
    '/troubleshooting-thresholds',
    apiHandler((req, res) => {
      const plantId = parseIntParam(req.query.plantId as string | undefined, 1);
      const thresholds = db
        .prepare(
          `SELECT tt.*, ss.stream_name
           FROM troubleshooting_thresholds tt
           LEFT JOIN sludge_streams ss ON ss.id = tt.stream_id
           WHERE tt.plant_id = ? AND tt.is_active = 1
           ORDER BY tt.stage ASC, tt.id ASC`
        )
        .all(plantId);
      res.json({ thresholds });
    })
  );

  router.post(
    '/troubleshooting-thresholds',
    apiHandler((req, res) => {
      const schema = z.object({
        plantId: z.number().int().positive(),
        streamId: z.number().int().positive().nullable().optional(),
        stage: z.enum(['thickening', 'dewatering', 'drying', 'characterisation', 'storage']),
        parameterCode: z.string().min(2).max(60),
        parameterName: z.string().min(2).max(120),
        unit: z.string().min(1).max(30),
        lowerLimit: z.number().nullable().optional(),
        upperLimit: z.number().nullable().optional(),
        severity: z.enum(['info', 'warning', 'critical']).default('warning'),
        sourceJustification: z.string().min(3),
        effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        configuredBy: z.string().min(2),
      });
      const body = validateBody(schema, req.body);
      assertPlantExists(db, body.plantId);
      assertSamePlant(db, 'sludge_streams', body.streamId, body.plantId, 'Sludge stream');
      const now = new Date().toISOString();
      const ins = db
        .prepare(
          `INSERT INTO troubleshooting_thresholds (
            plant_id, stream_id, stage, parameter_code, parameter_name, unit,
            lower_limit, upper_limit, severity, source_justification, effective_date, configured_by, is_active, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
        )
        .run(
          body.plantId,
          body.streamId ?? null,
          body.stage,
          body.parameterCode,
          body.parameterName,
          body.unit,
          body.lowerLimit ?? null,
          body.upperLimit ?? null,
          body.severity,
          body.sourceJustification,
          body.effectiveDate,
          body.configuredBy,
          now,
          now
        );
      const created = db
        .prepare('SELECT * FROM troubleshooting_thresholds WHERE id = ?')
        .get(Number(ins.lastInsertRowid));
      writeAuditLog(db, {
        recordType: 'troubleshooting_threshold',
        recordId: Number(ins.lastInsertRowid),
        action: 'create',
        newValue: created,
        operatorName: body.configuredBy,
        reason: `Configured diagnostic threshold ${body.parameterCode}`,
      });
      res.status(201).json({ threshold: created });
    })
  );

  router.put(
    '/troubleshooting-thresholds/:id',
    apiHandler((req, res) => {
      const id = parseIntParam(req.params.id, 0);
      const existing = db.prepare('SELECT * FROM troubleshooting_thresholds WHERE id = ?').get(id);
      if (!existing) {
        res.status(404).json({ error: 'Diagnostic threshold not found' });
        return;
      }
      const schema = z.object({
        lowerLimit: z.number().nullable().optional(),
        upperLimit: z.number().nullable().optional(),
        severity: z.enum(['info', 'warning', 'critical']).optional(),
        sourceJustification: z.string().min(3).optional(),
        configuredBy: z.string().min(2).default('ETP Engineer'),
      });
      const body = validateBody(schema, req.body);
      const now = new Date().toISOString();
      db.prepare(
        `UPDATE troubleshooting_thresholds SET
          lower_limit = COALESCE(?, lower_limit),
          upper_limit = COALESCE(?, upper_limit),
          severity = COALESCE(?, severity),
          source_justification = COALESCE(?, source_justification),
          configured_by = ?,
          updated_at = ?
         WHERE id = ?`
      ).run(
        body.lowerLimit !== undefined ? body.lowerLimit : null,
        body.upperLimit !== undefined ? body.upperLimit : null,
        body.severity ?? null,
        body.sourceJustification ?? null,
        body.configuredBy,
        now,
        id
      );
      const updated = db.prepare('SELECT * FROM troubleshooting_thresholds WHERE id = ?').get(id);
      writeAuditLog(db, {
        recordType: 'troubleshooting_threshold',
        recordId: id,
        action: 'update',
        previousValue: existing,
        newValue: updated,
        operatorName: body.configuredBy,
        reason: 'Updated diagnostic threshold limit/justification',
      });
      res.json({ threshold: updated });
    })
  );

  router.get(
    '/handling-diagnostics',
    apiHandler((req, res) => {
      const plantId = parseIntParam(req.query.plantId as string | undefined, 1);

      const thresholdsRaw = db
        .prepare('SELECT * FROM troubleshooting_thresholds WHERE plant_id = ? AND is_active = 1 ORDER BY id ASC')
        .all(plantId) as Array<Record<string, any>>;
      const thresholds: DiagnosticThresholdConfig[] = thresholdsRaw.map((t) => ({
        parameterCode: t.parameter_code,
        parameterName: t.parameter_name,
        unit: t.unit,
        lowerLimit: t.lower_limit,
        upperLimit: t.upper_limit,
        severity: t.severity,
        sourceJustification: t.source_justification,
        streamId: t.stream_id ?? null,
      }));

      const settlingRaw = db
        .prepare(
          `SELECT rt.test_date, rt.outputs_json, rt.duration_minutes, rt.test_method,
                  ls.stream_id, COALESCE(ss.stream_name, ls.sample_location) as stream_name
           FROM raw_laboratory_tests rt
           JOIN laboratory_samples ls ON ls.id = rt.sample_id
           LEFT JOIN sludge_streams ss ON ss.id = ls.stream_id
           WHERE ls.plant_id = ? AND ls.is_invalidated = 0 AND rt.test_type = 'settling'
           ORDER BY rt.test_date ASC`
        )
        .all(plantId) as Array<Record<string, any>>;

      const settlingReadings = settlingRaw.map((r) => {
        const out = JSON.parse(r.outputs_json || '{}');
        return {
          sampleDate: r.test_date,
          settledVolumeMlPerL: Number(out.settledVolumeMlPerL ?? 0),
          durationMinutes: r.duration_minutes ?? null,
          testMethod: r.test_method ?? null,
          streamId: r.stream_id ?? null,
          streamName: r.stream_name,
        };
      });

      const dewatRaw = db
        .prepare(
          `SELECT rt.test_date, rt.outputs_json, rt.equipment_name, rt.pressure_bar,
                  ls.stream_id, COALESCE(ss.stream_name, ls.sample_location) as stream_name
           FROM raw_laboratory_tests rt
           JOIN laboratory_samples ls ON ls.id = rt.sample_id
           LEFT JOIN sludge_streams ss ON ss.id = ls.stream_id
           WHERE ls.plant_id = ? AND ls.is_invalidated = 0 AND rt.test_type = 'dewaterability'
           ORDER BY rt.test_date ASC`
        )
        .all(plantId) as Array<Record<string, any>>;

      const cakeMoistureReadings = dewatRaw.map((r) => {
        const out = JSON.parse(r.outputs_json || '{}');
        return {
          sampleDate: r.test_date,
          cakeMoisturePercent: Number(out.cakeMoisturePercent ?? 0),
          equipment: r.equipment_name ?? null,
          pressureBar: r.pressure_bar ?? null,
          streamId: r.stream_id ?? null,
          streamName: r.stream_name,
        };
      });

      const dryingStages = db
        .prepare(
          `SELECT hb.batch_code, hb.stream_id, hps.before_moisture_pct, hps.after_moisture_pct, hps.duration_hours
           FROM handling_process_stages hps
           JOIN handling_batches hb ON hb.id = hps.batch_id
           WHERE hb.plant_id = ? AND hps.stage_type IN ('solar_drying', 'mechanical_drying', 'thermal_drying')`
        )
        .all(plantId) as Array<Record<string, any>>;

      const dryingSeries = dryingStages.map((d) => ({
        batchCode: d.batch_code,
        initialMoisturePercent: d.before_moisture_pct ?? null,
        finalMoisturePercent: d.after_moisture_pct ?? null,
        durationHours: d.duration_hours ?? null,
        streamId: d.stream_id ?? null,
      }));

      const latestLabResults = db
        .prepare(
          `SELECT lr.parameter_name, lr.result_value, lr.unit, lr.sample_basis, ls.collection_date
           FROM laboratory_results lr
           JOIN laboratory_samples ls ON ls.id = lr.sample_id
           WHERE ls.plant_id = ? AND lr.is_invalidated = 0 AND ls.is_invalidated = 0 AND lr.result_value IS NOT NULL
           ORDER BY ls.collection_date DESC LIMIT 30`
        )
        .all(plantId) as Array<Record<string, any>>;

      const openInspections = db
        .prepare(
          `SELECT si.inspection_date, sl.storage_name, si.leakage_observed, si.leachate_observed, si.odour_issue, si.overflow_risk, si.container_damage
           FROM storage_inspections si
           JOIN storage_locations sl ON sl.id = si.storage_id
           WHERE si.plant_id = ? AND si.resolution_status != 'resolved'`
        )
        .all(plantId) as Array<Record<string, any>>;

      const storageAlerts = openInspections.map((i) => {
        const flags: string[] = [];
        if (i.leakage_observed) flags.push('Leakage');
        if (i.leachate_observed) flags.push('Leachate');
        if (i.odour_issue) flags.push('Odour');
        if (i.overflow_risk) flags.push('Overflow risk');
        if (i.container_damage) flags.push('Container damage');
        return {
          storageName: i.storage_name,
          issueType: flags.join(', ') || 'Open inspection finding',
          inspectionDate: i.inspection_date,
        };
      });

      const correctiveActions = db
        .prepare(
          `SELECT oi.handling_stage, ca.action_description, ca.before_measurement, ca.post_action_measurement, ca.effectiveness_status
           FROM corrective_actions ca
           JOIN operational_issues oi ON oi.id = ca.issue_id
           WHERE oi.plant_id = ?
           ORDER BY ca.action_date DESC, ca.id DESC`
        )
        .all(plantId) as Array<Record<string, any>>;

      const findings = evaluateOperationalDiagnostics({
        thresholds,
        settlingReadings,
        cakeMoistureReadings,
        dryingSeries,
        latestLabResults: latestLabResults.map((l) => ({
          parameterName: l.parameter_name,
          value: Number(l.result_value),
          unit: l.unit,
          sampleBasis: l.sample_basis,
          sampleDate: l.collection_date,
        })),
        storageAlerts,
        correctiveActions: correctiveActions.map((a) => ({
          handlingStage: a.handling_stage,
          actionDescription: a.action_description,
          beforeMeasurement: a.before_measurement ?? null,
          postActionMeasurement: a.post_action_measurement ?? null,
          effectivenessStatus: a.effectiveness_status,
        })),
      });

      res.json({ findings, thresholds: thresholdsRaw });
    })
  );

  router.get(
    '/batches',
    apiHandler((req, res) => {
      const plantId = parseIntParam(req.query.plantId as string | undefined, 1);
      const batchesRaw = db
        .prepare(
          `SELECT hb.*, ss.stream_name, st.stage_name as source_stage_name
           FROM handling_batches hb
           LEFT JOIN sludge_streams ss ON ss.id = hb.stream_id
           LEFT JOIN treatment_stages st ON st.id = hb.source_stage_id
           WHERE hb.plant_id = ?
           ORDER BY hb.generation_date DESC, hb.id DESC`
        )
        .all(plantId) as Array<Record<string, any>>;
      const stagesRaw = db
        .prepare(
          `SELECT hps.*
           FROM handling_process_stages hps
           JOIN handling_batches hb ON hb.id = hps.batch_id
           WHERE hb.plant_id = ?
           ORDER BY hps.batch_id ASC, hps.stage_order ASC, hps.id ASC`
        )
        .all(plantId) as Array<Record<string, any>>;
      const adjustments = db
        .prepare(
          `SELECT bva.*
           FROM batch_volume_adjustments bva
           JOIN handling_batches hb ON hb.id = bva.batch_id
           WHERE hb.plant_id = ?
           ORDER BY bva.id DESC`
        )
        .all(plantId);
      const splits = db
        .prepare(
          `SELECT bs.*, p.batch_code as parent_batch_code, c.batch_code as child_batch_code
           FROM batch_splits bs
           JOIN handling_batches p ON p.id = bs.parent_batch_id
           JOIN handling_batches c ON c.id = bs.child_batch_id
           WHERE p.plant_id = ?
           ORDER BY bs.id DESC`
        )
        .all(plantId);

      const batches = batchesRaw.map((b) => ({
        ...b,
        initial_volume_m3: roundDecimal(convertVolume(Number(b.initial_volume_l), 'L', 'm3'), 4),
        current_volume_m3: roundDecimal(convertVolume(Number(b.current_volume_l), 'L', 'm3'), 4),
      }));
      const stages = stagesRaw.map((s) => ({
        ...s,
        before_volume_m3: roundDecimal(convertVolume(Number(s.before_volume_l), 'L', 'm3'), 4),
        after_volume_m3: roundDecimal(convertVolume(Number(s.after_volume_l), 'L', 'm3'), 4),
        separated_liquid_m3:
          s.separated_liquid_l != null ? roundDecimal(convertVolume(Number(s.separated_liquid_l), 'L', 'm3'), 4) : null,
      }));
      res.json({ batches, stages, adjustments, splits });
    })
  );

  router.post(
    '/batches',
    apiHandler((req, res) => {
      const body = validateBody(batchSchema, req.body);
      assertPlantExists(db, body.plantId);
      assertSamePlant(db, 'treatment_stages', body.sourceStageId, body.plantId, 'Source stage');
      assertSamePlant(db, 'sludge_streams', body.streamId, body.plantId, 'Sludge stream');
      const code = body.batchCode || `BCH-${body.generationDate.replace(/-/g, '')}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
      const now = new Date().toISOString();
      const result = db
        .prepare(
          `INSERT INTO handling_batches (
            plant_id, batch_code, source_stage_id, stream_id, generation_date,
            initial_volume_l, initial_mass_kg, initial_moisture_pct, initial_ts_pct,
            current_location, current_volume_l, overall_reduction_pct, status, notes, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'in_process', ?, ?, ?)`
        )
        .run(
          body.plantId,
          code,
          body.sourceStageId ?? null,
          body.streamId ?? null,
          body.generationDate,
          body.initialVolumeL,
          body.initialMassKg ?? null,
          body.initialMoisturePct ?? null,
          body.initialTsPct ?? null,
          body.currentLocation,
          body.initialVolumeL,
          body.notes ?? null,
          now,
          now
        );
      const id = Number(result.lastInsertRowid);
      const batch = db.prepare('SELECT * FROM handling_batches WHERE id = ?').get(id);
      writeAuditLog(db, {
        recordType: 'handling_batch',
        recordId: id,
        action: 'create',
        newValue: batch,
        operatorName: 'ETP Engineer',
        reason: 'Created sludge handling batch',
        relatedBatchId: id,
      });
      res.status(201).json({ batch });
    })
  );

  router.post(
    '/batch-adjustments',
    apiHandler((req, res) => {
      const schema = z.object({
        batchId: z.number().int().positive(),
        adjustmentType: z.enum(['adjustment', 'addition', 'mixing', 'measurement_correction']),
        deltaVolumeL: z.number().refine((v) => v !== 0, 'Adjustment quantity must be non-zero.'),
        reason: z.string().min(3, 'Documented adjustment reason is required.'),
        operatorName: z.string().min(2, 'Operator name is required.'),
        adjustmentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Adjustment date must be YYYY-MM-DD.'),
      });
      const body = validateBody(schema, req.body);
      const batch = db.prepare('SELECT * FROM handling_batches WHERE id = ?').get(body.batchId) as
        | Record<string, any>
        | undefined;
      if (!batch) {
        res.status(404).json({ error: 'Batch not found' });
        return;
      }
      const nextVol = roundDecimal(Number(batch.current_volume_l) + body.deltaVolumeL, 3);
      if (nextVol < 0) {
        res.status(400).json({ error: 'Batch volume adjustment cannot make current batch volume negative.' });
        return;
      }
      const maxOrderRow = db
        .prepare('SELECT COALESCE(MAX(stage_order), 0) as maxOrder FROM handling_process_stages WHERE batch_id = ?')
        .get(body.batchId) as { maxOrder: number };
      const now = new Date().toISOString();

      db.exec('BEGIN TRANSACTION;');
      try {
        const ins = db
          .prepare(
            `INSERT INTO batch_volume_adjustments (
              batch_id, after_stage_order, adjustment_type, delta_volume_l, reason, operator_name, adjustment_date, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            body.batchId,
            maxOrderRow.maxOrder,
            body.adjustmentType,
            body.deltaVolumeL,
            body.reason,
            body.operatorName,
            body.adjustmentDate,
            now
          );

        db.prepare('UPDATE handling_batches SET current_volume_l = ?, updated_at = ? WHERE id = ?').run(
          nextVol,
          now,
          body.batchId
        );
        const created = db.prepare('SELECT * FROM batch_volume_adjustments WHERE id = ?').get(Number(ins.lastInsertRowid));
        writeAuditLog(db, {
          recordType: 'batch_volume_adjustment',
          recordId: Number(ins.lastInsertRowid),
          action: body.adjustmentType,
          previousValue: { current_volume_l: batch.current_volume_l },
          newValue: {
            current_volume_l: nextVol,
            deltaVolumeL: body.deltaVolumeL,
            adjustmentDate: body.adjustmentDate,
          },
          operatorName: body.operatorName,
          reason: body.reason,
          relatedBatchId: body.batchId,
        });
        db.exec('COMMIT;');
        res.status(201).json({ adjustment: created, currentVolumeL: nextVol });
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }
    })
  );

  router.post(
    '/batch-splits',
    apiHandler((req, res) => {
      const schema = z.object({
        parentBatchId: z.number().int().positive(),
        splitVolumeL: z.number().positive(),
        splitDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        newLocation: z.string().min(2),
        childBatchCode: z.string().min(2).max(40).optional(),
        reason: z.string().min(3),
        operatorName: z.string().min(2).default('ETP Engineer'),
      });
      const body = validateBody(schema, req.body);
      const parent = db.prepare('SELECT * FROM handling_batches WHERE id = ?').get(body.parentBatchId) as
        | Record<string, any>
        | undefined;
      if (!parent) {
        res.status(404).json({ error: 'Parent batch not found' });
        return;
      }
      if (body.splitVolumeL >= Number(parent.current_volume_l)) {
        res.status(400).json({ error: 'Split volume must be strictly less than parent batch current volume.' });
        return;
      }

      const remainingParentL = roundDecimal(Number(parent.current_volume_l) - body.splitVolumeL, 3);
      const maxOrderRow = db
        .prepare('SELECT COALESCE(MAX(stage_order), 0) as maxOrder FROM handling_process_stages WHERE batch_id = ?')
        .get(body.parentBatchId) as { maxOrder: number };
      const childCode =
        body.childBatchCode || `${parent.batch_code}-S${Math.random().toString(36).slice(2, 4).toUpperCase()}`;
      const now = new Date().toISOString();

      db.exec('BEGIN TRANSACTION;');
      try {
        const childIns = db
          .prepare(
            `INSERT INTO handling_batches (
              plant_id, batch_code, source_stage_id, stream_id, generation_date,
              initial_volume_l, initial_moisture_pct, initial_ts_pct,
              current_location, current_volume_l, overall_reduction_pct, status, notes, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'in_process', ?, ?, ?)`
          )
          .run(
            parent.plant_id,
            childCode,
            parent.source_stage_id ?? null,
            parent.stream_id ?? null,
            body.splitDate,
            body.splitVolumeL,
            parent.initial_moisture_pct ?? null,
            parent.initial_ts_pct ?? null,
            body.newLocation,
            body.splitVolumeL,
            `Split from ${parent.batch_code}: ${body.reason}`,
            now,
            now
          );
        const childBatchId = Number(childIns.lastInsertRowid);

        const splitIns = db
          .prepare(
            `INSERT INTO batch_splits (
              parent_batch_id, child_batch_id, split_volume_l, split_date, reason, operator_name, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?)`
          )
          .run(body.parentBatchId, childBatchId, body.splitVolumeL, body.splitDate, body.reason, body.operatorName, now);

        db.prepare(
          `INSERT INTO batch_volume_adjustments (
            batch_id, after_stage_order, adjustment_type, delta_volume_l, reason, operator_name, adjustment_date, created_at
          ) VALUES (?, ?, 'split', ?, ?, ?, ?, ?)`
        ).run(
          body.parentBatchId,
          maxOrderRow.maxOrder,
          -body.splitVolumeL,
          `Split ${body.splitVolumeL} L into child batch ${childCode}: ${body.reason}`,
          body.operatorName,
          body.splitDate,
          now
        );

        db.prepare('UPDATE handling_batches SET current_volume_l = ?, updated_at = ? WHERE id = ?').run(
          remainingParentL,
          now,
          body.parentBatchId
        );

        writeAuditLog(db, {
          recordType: 'batch_split',
          recordId: Number(splitIns.lastInsertRowid),
          action: 'split',
          previousValue: { parentVolumeL: parent.current_volume_l },
          newValue: { remainingParentL, childBatchId, childCode, splitVolumeL: body.splitVolumeL },
          operatorName: body.operatorName,
          reason: body.reason,
          relatedBatchId: body.parentBatchId,
        });
        db.exec('COMMIT;');
        res.status(201).json({
          split: db.prepare('SELECT * FROM batch_splits WHERE id = ?').get(Number(splitIns.lastInsertRowid)),
          childBatch: db.prepare('SELECT * FROM handling_batches WHERE id = ?').get(childBatchId),
          parentRemainingVolumeL: remainingParentL,
        });
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }
    })
  );

  router.post(
    '/handling-stages',
    apiHandler((req, res) => {
      const body = validateBody(batchStageSchema, req.body);
      const batch = db.prepare('SELECT * FROM handling_batches WHERE id = ?').get(body.batchId) as
        | Record<string, any>
        | undefined;
      if (!batch) {
        res.status(404).json({ error: 'Batch not found' });
        return;
      }

      if (
        body.separatedLiquidDensityKgM3 != null &&
        (!body.separatedLiquidDensitySourceType || !body.separatedLiquidDensitySourceRef || body.separatedLiquidDensitySourceRef.trim().length < 2)
      ) {
        res.status(400).json({
          error: 'When specifying separated-liquid density (kg/m³), density source type and source reference are required.',
        });
        return;
      }

      const tolSetting = db
        .prepare("SELECT value FROM app_settings WHERE key = 'batch_continuity_tolerance_pct'")
        .get() as { value: string } | undefined;
      const tolerancePercent = tolSetting ? Number(tolSetting.value) || 1.0 : 1.0;

      const existingStages = db
        .prepare('SELECT * FROM handling_process_stages WHERE batch_id = ? ORDER BY stage_order ASC')
        .all(body.batchId) as Array<Record<string, any>>;

      const adjustments = db
        .prepare('SELECT * FROM batch_volume_adjustments WHERE batch_id = ? ORDER BY id ASC')
        .all(body.batchId) as Array<Record<string, any>>;

      const adjByOrder = new Map<
        number,
        { delta: number; reasons: string[]; operatorName: string; adjustmentDate: string }
      >();
      for (const adj of adjustments) {
        const orderKey = Number(adj.after_stage_order || 0);
        const cur = adjByOrder.get(orderKey) || {
          delta: 0,
          reasons: [] as string[],
          operatorName: String(adj.operator_name || ''),
          adjustmentDate: String(adj.adjustment_date || String(adj.created_at).slice(0, 10)),
        };
        cur.delta += Number(adj.delta_volume_l);
        cur.reasons.push(`${adj.adjustment_type}: ${adj.reason}`);
        cur.operatorName = adj.operator_name;
        cur.adjustmentDate = adj.adjustment_date || cur.adjustmentDate;
        adjByOrder.set(orderKey, cur);
      }

      const buildAdjRecord = (orderIdx: number) => {
        const adj = adjByOrder.get(orderIdx);
        if (!adj || adj.delta === 0) return null;
        return {
          deltaVolumeL: adj.delta,
          reason: adj.reasons.join('; '),
          operatorName: adj.operatorName,
          adjustmentDate: adj.adjustmentDate,
          relatedBatchId: body.batchId,
        };
      };

      const stageSequence = [
        ...existingStages.map((s, idx) => ({
          stageName: s.stage_type,
          beforeVolumeL: Number(s.before_volume_l),
          afterVolumeL: Number(s.after_volume_l),
          adjustmentRecord: buildAdjRecord(idx),
          beforeTsPercent: s.before_ts_pct ?? null,
          afterTsPercent: s.after_ts_pct ?? null,
          beforeMassKg: s.before_mass_kg ?? null,
          afterMassKg: s.after_mass_kg ?? null,
          separatedLiquidMassKg: s.separated_liquid_mass_kg ?? null,
          separatedLiquidL: s.separated_liquid_l ?? null,
          separatedLiquidDensityKgM3: s.separated_liquid_density_kg_m3 ?? null,
          separatedLiquidDensitySource: s.separated_liquid_density_source_ref ?? s.separated_liquid_density_source_type ?? null,
          separatedLiquidTsPercent: s.separated_liquid_ts_pct ?? null,
        })),
        {
          stageName: body.stageType,
          beforeVolumeL: body.beforeVolumeL,
          afterVolumeL: body.afterVolumeL,
          adjustmentRecord: buildAdjRecord(existingStages.length),
          beforeTsPercent: body.beforeTsPct ?? null,
          afterTsPercent: body.afterTsPct ?? null,
          beforeMassKg: body.beforeMassKg ?? null,
          afterMassKg: body.afterMassKg ?? null,
          separatedLiquidMassKg: body.separatedLiquidMassKg ?? null,
          separatedLiquidL: body.separatedLiquidL ?? null,
          separatedLiquidDensityKgM3: body.separatedLiquidDensityKgM3 ?? null,
          separatedLiquidDensitySource: body.separatedLiquidDensitySourceRef ?? body.separatedLiquidDensitySourceType ?? null,
          separatedLiquidTsPercent: body.separatedLiquidTsPct ?? null,
        },
      ];

      const calc = calculateVolumeReduction({
        originalVolumeL: Number(batch.initial_volume_l),
        tolerancePercent,
        stages: stageSequence,
      });
      const lastStageCalc = calc.stageResults[calc.stageResults.length - 1];
      const currentAdj = adjByOrder.get(existingStages.length);
      const now = new Date().toISOString();

      db.exec('BEGIN TRANSACTION;');
      try {
        const ins = db
          .prepare(
            `INSERT INTO handling_process_stages (
              batch_id, stage_type, stage_order, process_datetime,
              before_volume_l, after_volume_l, before_mass_kg, after_mass_kg,
              before_moisture_pct, after_moisture_pct, before_ts_pct, after_ts_pct,
              separated_liquid_mass_kg, separated_liquid_l, separated_liquid_density_kg_m3,
              separated_liquid_density_source_type, separated_liquid_density_source_ref,
              separated_liquid_ts_pct, separated_liquid_type,
              continuity_status, continuity_override_reason, equipment_name,
              conditioning_chemical, chemical_dosage, duration_hours,
              stage_reduction_pct, cumulative_reduction_pct, solids_balance_note, remarks, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            body.batchId,
            body.stageType,
            existingStages.length + 1,
            body.processDatetime,
            body.beforeVolumeL,
            body.afterVolumeL,
            body.beforeMassKg ?? null,
            body.afterMassKg ?? null,
            body.beforeMoisturePct ?? null,
            body.afterMoisturePct ?? null,
            body.beforeTsPct ?? null,
            body.afterTsPct ?? null,
            body.separatedLiquidMassKg ?? null,
            body.separatedLiquidL ?? null,
            body.separatedLiquidDensityKgM3 ?? null,
            body.separatedLiquidDensitySourceType ?? null,
            body.separatedLiquidDensitySourceRef ?? null,
            body.separatedLiquidTsPct ?? null,
            body.separatedLiquidType ?? null,
            lastStageCalc.continuityStatus,
            currentAdj ? currentAdj.reasons.join('; ') : null,
            body.equipmentName ?? null,
            body.conditioningChemical ?? null,
            body.chemicalDosage ?? null,
            body.durationHours ?? null,
            lastStageCalc.stageReductionPercent,
            lastStageCalc.cumulativeReductionPercent,
            lastStageCalc.drySolidsBalanceNote,
            body.remarks ?? null,
            now
          );

        db.prepare(
          'UPDATE handling_batches SET current_volume_l = ?, overall_reduction_pct = ?, updated_at = ? WHERE id = ?'
        ).run(calc.finalVolumeL, calc.overallReductionPercent, now, body.batchId);

        const stageRow = db.prepare('SELECT * FROM handling_process_stages WHERE id = ?').get(Number(ins.lastInsertRowid));
        writeAuditLog(db, {
          recordType: 'handling_process_stage',
          recordId: Number(ins.lastInsertRowid),
          action: 'create',
          newValue: stageRow,
          operatorName: body.operatorName,
          reason: `Logged handling stage (${body.stageType})`,
          relatedBatchId: body.batchId,
        });

        db.exec('COMMIT;');
        res.status(201).json({
          stage: stageRow,
          summary: calc,
        });
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }
    })
  );

  return router;
}
