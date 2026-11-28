import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { apiHandler, assertPlantExists, assertSamePlant, parseIntParam, validateBody } from '../helpers';
import { writeAuditLog } from '../../db/database';
import { seedDefaultDisposalEvidenceRequirementsForPlant } from '../../db/migrations/005_third_audit_corrections';
import { seedDefaultStorageForecastSettingsForPlant } from '../../db/migrations/007_chemicals_forecast_recommendations';

const plantSchema = z.object({
  plantCode: z.string().min(2).max(40),
  industryName: z.string().min(2).max(160),
  industryCategory: z.string().min(2).max(100),
  industryType: z.string().min(2).max(120),
  address: z.string().min(2).max(250),
  location: z.string().min(2).max(160),
  stateRegion: z.string().min(2).max(100).default('Karnataka, India'),
  designCapacityKld: z.number().positive(),
  plannedExpansionKld: z.number().positive().nullable().optional(),
  actualOperatingCapacityKld: z.number().nonnegative().nullable().optional(),
  defaultFlowUnit: z.string().default('L'),
  defaultMassUnit: z.string().default('kg'),
  timezone: z.string().min(2).max(80).default('Asia/Kolkata'),
  dataLabel: z.string().default('actual_expert_record'),
  notes: z.string().nullable().optional(),
  operatorName: z.string().default('ETP Administrator'),
});

const stageSchema = z.object({
  plantId: z.number().int().positive(),
  configId: z.number().int().positive().nullable().optional(),
  stageCode: z.string().min(2).max(40),
  stageName: z.string().min(2).max(120),
  stageCategory: z.enum(['wastewater', 'biological', 'chemical', 'membrane', 'sludge_handling', 'storage', 'disposal']),
  unitType: z.enum(['civil_tank', 'process_equipment', 'pit', 'bed', 'vessel']).default('civil_tank'),
  capacityValue: z.number().positive().nullable().optional(),
  capacityUnit: z.string().default('m3'),
  capacityVerificationStatus: z.enum(['confirmed', 'pending_verification', 'estimated']).default('pending_verification'),
  capacitySourceDoc: z.string().nullable().optional(),
  sequenceOrder: z.number().int().min(1).default(1),
  posX: z.number().int().default(100),
  posY: z.number().int().default(120),
  isActive: z.boolean().default(true),
  notes: z.string().nullable().optional(),
  operatorName: z.string().default('ETP Administrator'),
});

const connectionSchema = z.object({
  plantId: z.number().int().positive(),
  fromStageId: z.number().int().positive(),
  toStageId: z.number().int().positive(),
  streamKind: z.enum(['effluent', 'sludge', 'filtrate', 'centrate', 'return_sludge']).default('effluent'),
  label: z.string().nullable().optional(),
});

const streamSchema = z.object({
  plantId: z.number().int().positive(),
  streamCode: z.string().min(2).max(40),
  streamName: z.string().min(2).max(140),
  sourceStageId: z.number().int().positive().nullable().optional(),
  sludgeType: z.string().min(2).max(160),
  measurementMethod: z.string().min(2).max(160),
  defaultUnit: z.string().default('L'),
  isActive: z.boolean().default(true),
  verificationStatus: z.enum(['confirmed', 'pending_verification', 'provisional']).default('pending_verification'),
  notes: z.string().nullable().optional(),
  operatorName: z.string().default('ETP Administrator'),
});

export function createPlantsConfigRouter(db: DatabaseSync): Router {
  const router = Router();

  router.get(
    '/plants',
    apiHandler((req, res) => {
      const includeArchived = req.query.archived === 'true';
      const rows = db
        .prepare(
          `SELECT * FROM plants ${includeArchived ? '' : 'WHERE is_archived = 0'} ORDER BY id ASC`
        )
        .all();
      res.json({ plants: rows });
    })
  );

  router.post(
    '/plants',
    apiHandler((req, res) => {
      const body = validateBody(plantSchema, req.body);
      const now = new Date().toISOString();
      const result = db
        .prepare(
          `INSERT INTO plants (
            plant_code, industry_name, industry_category, industry_type, address, location, state_region,
            design_capacity_kld, planned_expansion_kld, actual_operating_capacity_kld,
            default_flow_unit, default_mass_unit, timezone, data_label, notes, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          body.plantCode,
          body.industryName,
          body.industryCategory,
          body.industryType,
          body.address,
          body.location,
          body.stateRegion,
          body.designCapacityKld,
          body.plannedExpansionKld ?? null,
          body.actualOperatingCapacityKld ?? null,
          body.defaultFlowUnit,
          body.defaultMassUnit,
          body.timezone,
          body.dataLabel,
          body.notes ?? null,
          now,
          now
        );
      const id = Number(result.lastInsertRowid);
      db.prepare(
        `INSERT INTO etp_configurations (plant_id, config_name, version_label, is_active, verification_status, created_at, updated_at)
         VALUES (?, ?, 'v1.0', 1, 'pending_verification', ?, ?)`
      ).run(id, `${body.industryName} Default ETP Config`, now, now);

      // Seed default configurable troubleshooting thresholds and regulatory rule for new plant
      const thIns = db.prepare(
        `INSERT INTO troubleshooting_thresholds (
          plant_id, stream_id, stage, parameter_code, parameter_name, unit,
          lower_limit, upper_limit, severity, source_justification, effective_date, configured_by, is_active, created_at, updated_at
        ) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
      );
      thIns.run(id, 'thickening', 'settling_increase_delta', 'Comparable-duration settled volume increase', 'mL/L', null, 100, 'warning', 'Baseline engineering alert threshold (configurable)', now.slice(0, 10), body.operatorName, now, now);
      thIns.run(id, 'dewatering', 'cake_moisture_high_pct', 'Filter-cake moisture upper limit', '%', null, 80, 'warning', 'Baseline dewatering performance threshold (configurable)', now.slice(0, 10), body.operatorName, now, now);
      thIns.run(id, 'drying', 'drying_min_drop_pct', 'Minimum expected drying moisture drop per stage', '%', 2, null, 'warning', 'Baseline drying progress threshold (configurable)', now.slice(0, 10), body.operatorName, now, now);

      seedDefaultDisposalEvidenceRequirementsForPlant(db, id, body.operatorName);
      seedDefaultStorageForecastSettingsForPlant(db, id, body.operatorName);

      writeAuditLog(db, {
        recordType: 'plant',
        recordId: id,
        action: 'create',
        newValue: body,
        operatorName: body.operatorName,
        reason: 'Created industrial plant record',
      });
      const created = db.prepare('SELECT * FROM plants WHERE id = ?').get(id);
      res.status(201).json({ plant: created });
    })
  );

  router.put(
    '/plants/:id',
    apiHandler((req, res) => {
      const id = parseIntParam(req.params.id, 0);
      const existing = db.prepare('SELECT * FROM plants WHERE id = ?').get(id);
      if (!existing) {
        res.status(404).json({ error: 'Plant not found' });
        return;
      }
      const body = validateBody(plantSchema.partial(), req.body);
      const now = new Date().toISOString();
      db.prepare(
        `UPDATE plants SET
          industry_name = COALESCE(?, industry_name),
          industry_category = COALESCE(?, industry_category),
          industry_type = COALESCE(?, industry_type),
          address = COALESCE(?, address),
          location = COALESCE(?, location),
          design_capacity_kld = COALESCE(?, design_capacity_kld),
          planned_expansion_kld = COALESCE(?, planned_expansion_kld),
          actual_operating_capacity_kld = COALESCE(?, actual_operating_capacity_kld),
          timezone = COALESCE(?, timezone),
          notes = COALESCE(?, notes),
          updated_at = ?
         WHERE id = ?`
      ).run(
        body.industryName ?? null,
        body.industryCategory ?? null,
        body.industryType ?? null,
        body.address ?? null,
        body.location ?? null,
        body.designCapacityKld ?? null,
        body.plannedExpansionKld ?? null,
        body.actualOperatingCapacityKld ?? null,
        body.timezone ?? null,
        body.notes ?? null,
        now,
        id
      );
      const updated = db.prepare('SELECT * FROM plants WHERE id = ?').get(id);
      writeAuditLog(db, {
        recordType: 'plant',
        recordId: id,
        action: 'update',
        previousValue: existing,
        newValue: updated,
        operatorName: body.operatorName || 'ETP Administrator',
        reason: 'Updated plant configuration',
      });
      res.json({ plant: updated });
    })
  );

  router.get(
    '/configurations',
    apiHandler((req, res) => {
      const plantId = parseIntParam(req.query.plantId as string | undefined, 1);
      const configs = db.prepare('SELECT * FROM etp_configurations WHERE plant_id = ? ORDER BY id DESC').all(plantId);
      const stages = db
        .prepare('SELECT * FROM treatment_stages WHERE plant_id = ? ORDER BY sequence_order ASC, id ASC')
        .all(plantId);
      const connections = db
        .prepare(
          `SELECT sc.*, fs.stage_name as from_stage_name, ts.stage_name as to_stage_name
           FROM stage_connections sc
           JOIN treatment_stages fs ON fs.id = sc.from_stage_id
           JOIN treatment_stages ts ON ts.id = sc.to_stage_id
           WHERE sc.plant_id = ?`
        )
        .all(plantId);
      const streams = db
        .prepare(
          `SELECT ss.*, st.stage_name as source_stage_name
           FROM sludge_streams ss
           LEFT JOIN treatment_stages st ON st.id = ss.source_stage_id
           WHERE ss.plant_id = ? ORDER BY ss.id ASC`
        )
        .all(plantId);
      const equipment = db
        .prepare(
          `SELECT eq.*, st.stage_name
           FROM equipment eq
           LEFT JOIN treatment_stages st ON st.id = eq.stage_id
           WHERE eq.plant_id = ? ORDER BY eq.id ASC`
        )
        .all(plantId);
      const measurementPoints = db
        .prepare(
          `SELECT mp.*, st.stage_name
           FROM measurement_points mp
           LEFT JOIN treatment_stages st ON st.id = mp.stage_id
           WHERE mp.plant_id = ? ORDER BY mp.id ASC`
        )
        .all(plantId);
      res.json({ configurations: configs, stages, connections, streams, equipment, measurementPoints });
    })
  );

  router.get(
    '/treatment-stages',
    apiHandler((req, res) => {
      const plantId = parseIntParam(req.query.plantId as string | undefined, 1);
      const stages = db
        .prepare('SELECT * FROM treatment_stages WHERE plant_id = ? ORDER BY sequence_order ASC, id ASC')
        .all(plantId);
      const connections = db.prepare('SELECT * FROM stage_connections WHERE plant_id = ?').all(plantId);
      res.json({ stages, connections });
    })
  );

  router.post(
    '/treatment-stages',
    apiHandler((req, res) => {
      const body = validateBody(stageSchema, req.body);
      assertPlantExists(db, body.plantId);
      assertSamePlant(db, 'etp_configurations', body.configId, body.plantId, 'ETP configuration');
      const now = new Date().toISOString();
      const result = db
        .prepare(
          `INSERT INTO treatment_stages (
            plant_id, config_id, stage_code, stage_name, stage_category, unit_type,
            capacity_value, capacity_unit, capacity_verification_status, capacity_source_doc,
            sequence_order, pos_x, pos_y, is_active, notes, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          body.plantId,
          body.configId ?? null,
          body.stageCode,
          body.stageName,
          body.stageCategory,
          body.unitType,
          body.capacityValue ?? null,
          body.capacityUnit,
          body.capacityVerificationStatus,
          body.capacitySourceDoc ?? null,
          body.sequenceOrder,
          body.posX,
          body.posY,
          body.isActive ? 1 : 0,
          body.notes ?? null,
          now,
          now
        );
      const id = Number(result.lastInsertRowid);
      writeAuditLog(db, {
        recordType: 'treatment_stage',
        recordId: id,
        action: 'create',
        newValue: body,
        operatorName: body.operatorName,
        reason: 'Added ETP treatment stage',
      });
      res.status(201).json({ stage: db.prepare('SELECT * FROM treatment_stages WHERE id = ?').get(id) });
    })
  );

  router.put(
    '/treatment-stages/:id',
    apiHandler((req, res) => {
      const id = parseIntParam(req.params.id, 0);
      const existing = db.prepare('SELECT * FROM treatment_stages WHERE id = ?').get(id);
      if (!existing) {
        res.status(404).json({ error: 'Stage not found' });
        return;
      }
      const body = validateBody(stageSchema.partial(), req.body);
      const now = new Date().toISOString();
      db.prepare(
        `UPDATE treatment_stages SET
          stage_name = COALESCE(?, stage_name),
          stage_category = COALESCE(?, stage_category),
          unit_type = COALESCE(?, unit_type),
          capacity_value = COALESCE(?, capacity_value),
          capacity_unit = COALESCE(?, capacity_unit),
          capacity_verification_status = COALESCE(?, capacity_verification_status),
          capacity_source_doc = COALESCE(?, capacity_source_doc),
          sequence_order = COALESCE(?, sequence_order),
          is_active = COALESCE(?, is_active),
          notes = COALESCE(?, notes),
          updated_at = ?
         WHERE id = ?`
      ).run(
        body.stageName ?? null,
        body.stageCategory ?? null,
        body.unitType ?? null,
        body.capacityValue !== undefined ? body.capacityValue : null,
        body.capacityUnit ?? null,
        body.capacityVerificationStatus ?? null,
        body.capacitySourceDoc ?? null,
        body.sequenceOrder ?? null,
        body.isActive !== undefined ? (body.isActive ? 1 : 0) : null,
        body.notes ?? null,
        now,
        id
      );
      const updated = db.prepare('SELECT * FROM treatment_stages WHERE id = ?').get(id);
      writeAuditLog(db, {
        recordType: 'treatment_stage',
        recordId: id,
        action: 'update',
        previousValue: existing,
        newValue: updated,
        operatorName: body.operatorName || 'ETP Administrator',
        reason: 'Updated treatment stage configuration',
      });
      res.json({ stage: updated });
    })
  );

  router.delete(
    '/treatment-stages/:id',
    apiHandler((req, res) => {
      const id = parseIntParam(req.params.id, 0);
      const existing = db.prepare('SELECT * FROM treatment_stages WHERE id = ?').get(id);
      if (!existing) {
        res.status(404).json({ error: 'Stage not found' });
        return;
      }
      db.prepare('UPDATE treatment_stages SET is_active = 0, updated_at = ? WHERE id = ?').run(
        new Date().toISOString(),
        id
      );
      writeAuditLog(db, {
        recordType: 'treatment_stage',
        recordId: id,
        action: 'archive',
        previousValue: existing,
        operatorName: 'ETP Administrator',
        reason: 'Deactivated treatment stage',
      });
      res.json({ ok: true });
    })
  );

  router.post(
    '/treatment-stages/connections',
    apiHandler((req, res) => {
      const body = validateBody(connectionSchema, req.body);
      assertPlantExists(db, body.plantId);
      assertSamePlant(db, 'treatment_stages', body.fromStageId, body.plantId, 'Source stage');
      assertSamePlant(db, 'treatment_stages', body.toStageId, body.plantId, 'Destination stage');
      const now = new Date().toISOString();
      const result = db
        .prepare(
          'INSERT INTO stage_connections (plant_id, from_stage_id, to_stage_id, stream_kind, label, created_at) VALUES (?, ?, ?, ?, ?, ?)'
        )
        .run(body.plantId, body.fromStageId, body.toStageId, body.streamKind, body.label ?? null, now);
      res.status(201).json({
        connection: db.prepare('SELECT * FROM stage_connections WHERE id = ?').get(Number(result.lastInsertRowid)),
      });
    })
  );

  router.delete(
    '/treatment-stages/connections/:id',
    apiHandler((req, res) => {
      const id = parseIntParam(req.params.id, 0);
      db.prepare('DELETE FROM stage_connections WHERE id = ?').run(id);
      res.json({ ok: true });
    })
  );

  router.get(
    '/sludge-streams',
    apiHandler((req, res) => {
      const plantId = parseIntParam(req.query.plantId as string | undefined, 1);
      const streams = db
        .prepare(
          `SELECT ss.*, st.stage_name as source_stage_name
           FROM sludge_streams ss
           LEFT JOIN treatment_stages st ON st.id = ss.source_stage_id
           WHERE ss.plant_id = ? ORDER BY ss.id ASC`
        )
        .all(plantId);
      res.json({ streams });
    })
  );

  router.post(
    '/sludge-streams',
    apiHandler((req, res) => {
      const body = validateBody(streamSchema, req.body);
      assertPlantExists(db, body.plantId);
      assertSamePlant(db, 'treatment_stages', body.sourceStageId, body.plantId, 'Source stage');
      const now = new Date().toISOString();
      const result = db
        .prepare(
          `INSERT INTO sludge_streams (
            plant_id, stream_code, stream_name, source_stage_id, sludge_type,
            measurement_method, default_unit, is_active, verification_status, notes, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          body.plantId,
          body.streamCode,
          body.streamName,
          body.sourceStageId ?? null,
          body.sludgeType,
          body.measurementMethod,
          body.defaultUnit,
          body.isActive ? 1 : 0,
          body.verificationStatus,
          body.notes ?? null,
          now,
          now
        );
      const id = Number(result.lastInsertRowid);
      writeAuditLog(db, {
        recordType: 'sludge_stream',
        recordId: id,
        action: 'create',
        newValue: body,
        operatorName: body.operatorName,
        reason: 'Configured new sludge stream',
      });
      res.status(201).json({ stream: db.prepare('SELECT * FROM sludge_streams WHERE id = ?').get(id) });
    })
  );

  router.post(
    '/equipment',
    apiHandler((req, res) => {
      const schema = z.object({
        plantId: z.number().int().positive(),
        stageId: z.number().int().positive().nullable().optional(),
        equipmentCode: z.string().min(2).max(40),
        equipmentName: z.string().min(2).max(120),
        equipmentType: z.string().min(2).max(80),
        ratedCapacity: z.string().nullable().optional(),
        status: z.string().default('operational'),
        notes: z.string().nullable().optional(),
      });
      const body = validateBody(schema, req.body);
      assertPlantExists(db, body.plantId);
      assertSamePlant(db, 'treatment_stages', body.stageId, body.plantId, 'Treatment stage');
      const result = db
        .prepare(
          `INSERT INTO equipment (plant_id, stage_id, equipment_code, equipment_name, equipment_type, rated_capacity, status, notes, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          body.plantId,
          body.stageId ?? null,
          body.equipmentCode,
          body.equipmentName,
          body.equipmentType,
          body.ratedCapacity ?? null,
          body.status,
          body.notes ?? null,
          new Date().toISOString()
        );
      res.status(201).json({ equipment: db.prepare('SELECT * FROM equipment WHERE id = ?').get(Number(result.lastInsertRowid)) });
    })
  );

  router.post(
    '/measurement-points',
    apiHandler((req, res) => {
      const schema = z.object({
        plantId: z.number().int().positive(),
        stageId: z.number().int().positive().nullable().optional(),
        pointCode: z.string().min(2).max(40),
        pointName: z.string().min(2).max(120),
        parameterMeasured: z.string().min(2).max(100),
        measurementMethod: z.string().min(2).max(120),
        unit: z.string().min(1).max(20),
        instrumentRef: z.string().nullable().optional(),
      });
      const body = validateBody(schema, req.body);
      assertPlantExists(db, body.plantId);
      assertSamePlant(db, 'treatment_stages', body.stageId, body.plantId, 'Treatment stage');
      const result = db
        .prepare(
          `INSERT INTO measurement_points (plant_id, stage_id, point_code, point_name, parameter_measured, measurement_method, unit, instrument_ref, is_active, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
        )
        .run(
          body.plantId,
          body.stageId ?? null,
          body.pointCode,
          body.pointName,
          body.parameterMeasured,
          body.measurementMethod,
          body.unit,
          body.instrumentRef ?? null,
          new Date().toISOString()
        );
      res.status(201).json({
        measurementPoint: db
          .prepare('SELECT * FROM measurement_points WHERE id = ?')
          .get(Number(result.lastInsertRowid)),
      });
    })
  );

  return router;
}
