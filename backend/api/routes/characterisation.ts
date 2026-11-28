import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { apiHandler, assertPlantExists, assertSamePlant, parseIntParam, validateBody } from '../helpers';
import { writeAuditLog } from '../../db/database';
import {
  calculateMoistureAndTotalSolids,
  calculateSettledSludgeVolume,
  calculateCakeSolidsAndMoisture,
  isTotalSolidsParameterName,
  validateTotalSolidsMeasurement,
} from '../../services/calculations/engineeringCalculations';

const sampleSchema = z.object({
  plantId: z.number().int().positive(),
  sampleCode: z.string().min(2).max(50).optional(),
  streamId: z.number().int().positive().nullable().optional(),
  stageId: z.number().int().positive().nullable().optional(),
  sampleLocation: z.string().min(2).max(120),
  collectionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  collectionTime: z.string().nullable().optional(),
  sampleType: z.enum(['grab', 'composite', 'filter_cake', 'settling_cylinder']),
  labName: z.string().nullable().optional(),
  labReportNo: z.string().nullable().optional(),
  reportingDate: z.string().nullable().optional(),
  reviewerName: z.string().nullable().optional(),
  dataLabel: z.string().default('actual_expert_record'),
  notes: z.string().nullable().optional(),
});

const directResultSchema = z.object({
  sampleId: z.number().int().positive(),
  parameterCategory: z.enum(['physical', 'chemical']),
  parameterName: z.string().min(1).max(100),
  resultValue: z.number().nullable().optional(),
  resultText: z.string().nullable().optional(),
  unit: z.string().min(1).max(30),
  sampleBasis: z.string().nullable().optional(),
  resultOrigin: z.enum(['measured', 'lab_reported', 'calculated', 'estimated', 'operator_observation']).default('lab_reported'),
  testMethod: z.string().nullable().optional(),
  testMethodRef: z.string().nullable().optional(),
  detectionLimit: z.string().nullable().optional(),
  qualifier: z.string().nullable().optional(),
  verificationStatus: z.enum(['confirmed', 'verified', 'pending_verification', 'provisional']).default('confirmed'),
  notes: z.string().nullable().optional(),
});

const rawTestSchema = z.discriminatedUnion('testType', [
  z.object({
    testType: z.literal('moisture_ts'),
    sampleId: z.number().int().positive(),
    testDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    testMethod: z.string().nullable().optional(),
    emptyContainerMassG: z.number().nonnegative(),
    containerPlusWetMassG: z.number().positive(),
    containerPlusDryMassG: z.number().nonnegative(),
    remarks: z.string().nullable().optional(),
  }),
  z.object({
    testType: z.literal('settling'),
    sampleId: z.number().int().positive(),
    testDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    testMethod: z.string().nullable().optional(),
    initialSampleVolumeMl: z.number().positive(),
    settledSludgeVolumeMl: z.number().nonnegative(),
    durationMinutes: z.number().positive().nullable().optional(),
    remarks: z.string().nullable().optional(),
  }),
  z.object({
    testType: z.literal('dewaterability'),
    sampleId: z.number().int().positive(),
    testDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    testMethod: z.string().nullable().optional(),
    initialSampleVolumeMl: z.number().positive().nullable().optional(),
    equipmentName: z.string().nullable().optional(),
    pressureBar: z.number().nonnegative().nullable().optional(),
    durationMinutes: z.number().positive().nullable().optional(),
    filtrateVolumeMl: z.number().nonnegative().nullable().optional(),
    wetCakeMassG: z.number().positive(),
    dryCakeMassG: z.number().nonnegative(),
    conditioningChemical: z.string().nullable().optional(),
    chemicalDosage: z.string().nullable().optional(),
    remarks: z.string().nullable().optional(),
  }),
]);

export function createCharacterisationRouter(db: DatabaseSync): Router {
  const router = Router();

  router.get(
    '/samples',
    apiHandler((req, res) => {
      const plantId = parseIntParam(req.query.plantId as string | undefined, 1);
      const includeInvalidated = req.query.includeInvalidated !== 'false';
      const samples = db
        .prepare(
          `SELECT ls.*, ss.stream_name, st.stage_name
           FROM laboratory_samples ls
           LEFT JOIN sludge_streams ss ON ss.id = ls.stream_id
           LEFT JOIN treatment_stages st ON st.id = ls.stage_id
           WHERE ls.plant_id = ? ${includeInvalidated ? '' : 'AND ls.is_invalidated = 0'}
           ORDER BY ls.collection_date DESC, ls.id DESC`
        )
        .all(plantId);
      res.json({ samples });
    })
  );

  router.post(
    '/samples',
    apiHandler((req, res) => {
      const body = validateBody(sampleSchema, req.body);
      assertPlantExists(db, body.plantId);
      assertSamePlant(db, 'sludge_streams', body.streamId, body.plantId, 'Sludge stream');
      assertSamePlant(db, 'treatment_stages', body.stageId, body.plantId, 'Treatment stage');

      const code =
        body.sampleCode ||
        `SMP-${body.collectionDate.replace(/-/g, '')}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
      const now = new Date().toISOString();
      const result = db
        .prepare(
          `INSERT INTO laboratory_samples (
            plant_id, sample_code, stream_id, stage_id, sample_location,
            collection_date, collection_time, sample_type, lab_name, lab_report_no,
            reporting_date, reviewer_name, data_label, notes, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          body.plantId,
          code,
          body.streamId ?? null,
          body.stageId ?? null,
          body.sampleLocation,
          body.collectionDate,
          body.collectionTime ?? null,
          body.sampleType,
          body.labName ?? null,
          body.labReportNo ?? null,
          body.reportingDate ?? null,
          body.reviewerName ?? null,
          body.dataLabel,
          body.notes ?? null,
          now
        );
      const id = Number(result.lastInsertRowid);
      const sample = db.prepare('SELECT * FROM laboratory_samples WHERE id = ?').get(id);
      writeAuditLog(db, {
        recordType: 'laboratory_sample',
        recordId: id,
        action: 'create',
        newValue: sample,
        operatorName: body.reviewerName || 'Lab Analyst',
        reason: 'Registered sludge characterisation sample',
      });
      res.status(201).json({ sample });
    })
  );

  router.put(
    '/samples/:id/invalidate',
    apiHandler((req, res) => {
      const id = parseIntParam(req.params.id, 0);
      const existing = db.prepare('SELECT * FROM laboratory_samples WHERE id = ?').get(id) as
        | Record<string, any>
        | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Sample not found' });
        return;
      }
      const body = validateBody(
        z.object({
          reason: z.string().min(3),
          supersededBySampleId: z.number().int().positive().nullable().optional(),
          operatorName: z.string().min(2).default('Lab Reviewer'),
        }),
        req.body
      );
      if (body.supersededBySampleId === id) {
        res.status(400).json({ error: 'A sample cannot supersede itself.' });
        return;
      }
      assertSamePlant(db, 'laboratory_samples', body.supersededBySampleId, existing.plant_id, 'Superseding sample');

      db.exec('BEGIN TRANSACTION;');
      try {
        db.prepare(
          `UPDATE laboratory_samples
           SET is_invalidated = 1, superseded_by_sample_id = ?, invalidation_reason = ?
           WHERE id = ?`
        ).run(body.supersededBySampleId ?? null, body.reason, id);

        db.prepare(
          `UPDATE laboratory_results
           SET is_invalidated = 1, invalidation_reason = ?
           WHERE sample_id = ? AND is_invalidated = 0`
        ).run(`Parent sample invalidated: ${body.reason}`, id);

        const updated = db.prepare('SELECT * FROM laboratory_samples WHERE id = ?').get(id);
        writeAuditLog(db, {
          recordType: 'laboratory_sample',
          recordId: id,
          action: 'invalidate',
          previousValue: existing,
          newValue: updated,
          operatorName: body.operatorName,
          reason: body.reason,
        });
        db.exec('COMMIT;');
        res.json({ sample: updated });
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }
    })
  );

  router.get(
    '/laboratory-results',
    apiHandler((req, res) => {
      const plantId = parseIntParam(req.query.plantId as string | undefined, 1);
      const includeInvalidated = req.query.includeInvalidated !== 'false';
      const results = db
        .prepare(
          `SELECT lr.*, ls.sample_code, ls.collection_date, ls.sample_location, ls.stream_id, ls.sample_type,
                  ls.is_invalidated as sample_is_invalidated, ss.stream_name
           FROM laboratory_results lr
           JOIN laboratory_samples ls ON ls.id = lr.sample_id
           LEFT JOIN sludge_streams ss ON ss.id = ls.stream_id
           WHERE ls.plant_id = ? ${includeInvalidated ? '' : 'AND lr.is_invalidated = 0 AND ls.is_invalidated = 0'}
           ORDER BY ls.collection_date DESC, lr.id DESC`
        )
        .all(plantId);
      res.json({ results });
    })
  );

  router.post(
    '/laboratory-results',
    apiHandler((req, res) => {
      const body = validateBody(directResultSchema, req.body);
      const sample = db.prepare('SELECT * FROM laboratory_samples WHERE id = ?').get(body.sampleId) as
        | Record<string, any>
        | undefined;
      if (!sample) {
        res.status(404).json({ error: 'Sample not found' });
        return;
      }
      if (sample.is_invalidated) {
        res.status(400).json({ error: 'Cannot add results to an invalidated sample.' });
        return;
      }
      if (isTotalSolidsParameterName(body.parameterName)) {
        validateTotalSolidsMeasurement({
          parameterName: body.parameterName,
          unit: body.unit,
          sampleBasis: body.sampleBasis,
          resultValue: body.resultValue,
        });
      }
      const now = new Date().toISOString();
      const result = db
        .prepare(
          `INSERT INTO laboratory_results (
            sample_id, parameter_category, parameter_name, result_value, result_text,
            unit, sample_basis, entry_method, result_origin, test_method, test_method_ref,
            detection_limit, qualifier, verification_status, notes, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'direct_lab_result', ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          body.sampleId,
          body.parameterCategory,
          body.parameterName,
          body.resultValue ?? null,
          body.resultText ?? null,
          body.unit,
          body.sampleBasis ?? null,
          body.resultOrigin,
          body.testMethod ?? null,
          body.testMethodRef ?? null,
          body.detectionLimit ?? null,
          body.qualifier ?? null,
          body.verificationStatus,
          body.notes ?? null,
          now
        );
      const id = Number(result.lastInsertRowid);
      const row = db.prepare('SELECT * FROM laboratory_results WHERE id = ?').get(id);
      writeAuditLog(db, {
        recordType: 'laboratory_result',
        recordId: id,
        action: 'create',
        newValue: row,
        operatorName: 'Lab Analyst',
        reason: `Entered direct laboratory result (${body.parameterName})`,
      });
      res.status(201).json({ result: row });
    })
  );

  router.put(
    '/laboratory-results/:id/verify',
    apiHandler((req, res) => {
      const id = parseIntParam(req.params.id, 0);
      const existing = db.prepare('SELECT * FROM laboratory_results WHERE id = ?').get(id) as
        | Record<string, any>
        | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Laboratory result not found' });
        return;
      }
      const body = validateBody(
        z.object({
          verificationStatus: z.enum(['confirmed', 'verified', 'pending_verification', 'provisional']),
          operatorName: z.string().min(2).default('Lab Reviewer'),
          reason: z.string().min(3).default('Updated laboratory result verification status'),
        }),
        req.body
      );
      db.prepare('UPDATE laboratory_results SET verification_status = ? WHERE id = ?').run(
        body.verificationStatus,
        id
      );
      const updated = db.prepare('SELECT * FROM laboratory_results WHERE id = ?').get(id);
      writeAuditLog(db, {
        recordType: 'laboratory_result',
        recordId: id,
        action: 'verify',
        previousValue: existing,
        newValue: updated,
        operatorName: body.operatorName,
        reason: body.reason,
      });
      res.json({ result: updated });
    })
  );

  router.put(
    '/laboratory-results/:id/invalidate',
    apiHandler((req, res) => {
      const id = parseIntParam(req.params.id, 0);
      const existing = db.prepare('SELECT * FROM laboratory_results WHERE id = ?').get(id) as
        | Record<string, any>
        | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Laboratory result not found' });
        return;
      }
      const body = validateBody(
        z.object({
          reason: z.string().min(3),
          supersededByResultId: z.number().int().positive().nullable().optional(),
          operatorName: z.string().min(2).default('Lab Reviewer'),
        }),
        req.body
      );
      if (body.supersededByResultId === id) {
        res.status(400).json({ error: 'A result cannot supersede itself.' });
        return;
      }
      if (body.supersededByResultId != null) {
        const supRow = db.prepare('SELECT id FROM laboratory_results WHERE id = ?').get(body.supersededByResultId);
        if (!supRow) {
          res.status(400).json({ error: 'Superseding laboratory result does not exist.' });
          return;
        }
      }
      db.prepare(
        `UPDATE laboratory_results
         SET is_invalidated = 1, superseded_by_result_id = ?, invalidation_reason = ?
         WHERE id = ?`
      ).run(body.supersededByResultId ?? null, body.reason, id);

      const updated = db.prepare('SELECT * FROM laboratory_results WHERE id = ?').get(id);
      writeAuditLog(db, {
        recordType: 'laboratory_result',
        recordId: id,
        action: 'invalidate',
        previousValue: existing,
        newValue: updated,
        operatorName: body.operatorName,
        reason: body.reason,
      });
      res.json({ result: updated });
    })
  );

  router.get(
    '/raw-tests',
    apiHandler((req, res) => {
      const plantId = parseIntParam(req.query.plantId as string | undefined, 1);
      const rows = db
        .prepare(
          `SELECT rt.*, ls.sample_code, ls.sample_location, ls.is_invalidated as sample_is_invalidated, ss.stream_name
           FROM raw_laboratory_tests rt
           JOIN laboratory_samples ls ON ls.id = rt.sample_id
           LEFT JOIN sludge_streams ss ON ss.id = ls.stream_id
           WHERE ls.plant_id = ?
           ORDER BY rt.test_date DESC, rt.id DESC`
        )
        .all(plantId);
      res.json({ rawTests: rows });
    })
  );

  router.post(
    '/raw-tests',
    apiHandler((req, res) => {
      const body = validateBody(rawTestSchema, req.body);
      const sample = db.prepare('SELECT * FROM laboratory_samples WHERE id = ?').get(body.sampleId) as
        | Record<string, any>
        | undefined;
      if (!sample) {
        res.status(404).json({ error: 'Sample not found' });
        return;
      }
      if (sample.is_invalidated) {
        res.status(400).json({ error: 'Cannot record raw laboratory tests against an invalidated sample.' });
        return;
      }
      const now = new Date().toISOString();

      db.exec('BEGIN TRANSACTION;');
      try {
        if (body.testType === 'moisture_ts') {
          const calc = calculateMoistureAndTotalSolids({
            emptyContainerMassG: body.emptyContainerMassG,
            containerPlusWetMassG: body.containerPlusWetMassG,
            containerPlusDryMassG: body.containerPlusDryMassG,
          });
          const rawIns = db
            .prepare(
              `INSERT INTO raw_laboratory_tests (
                sample_id, test_type, inputs_json, outputs_json, provenance_json,
                test_date, test_method, verification_status, remarks, created_at
              ) VALUES (?, 'moisture_ts', ?, ?, ?, ?, ?, 'confirmed', ?, ?)`
            )
            .run(
              body.sampleId,
              JSON.stringify(body),
              JSON.stringify({
                wetSampleMassG: calc.wetSampleMassG,
                drySampleMassG: calc.drySampleMassG,
                moisturePercent: calc.moisturePercent,
                totalSolidsPercent: calc.totalSolidsPercent,
              }),
              JSON.stringify(calc.provenance),
              body.testDate,
              body.testMethod ?? 'Gravimetric oven drying',
              body.remarks ?? null,
              now
            );

          const lrStmt = db.prepare(
            `INSERT INTO laboratory_results (
              sample_id, parameter_category, parameter_name, result_value, unit,
              sample_basis, entry_method, result_origin, test_method, verification_status, notes, created_at
            ) VALUES (?, 'physical', ?, ?, '%', 'wet_weight', 'calculated_from_raw', 'calculated', ?, 'confirmed', ?, ?)`
          );
          lrStmt.run(
            body.sampleId,
            'Moisture Content',
            calc.moisturePercent,
            body.testMethod ?? 'Gravimetric oven drying',
            `Calculated from raw weights (Wet=${calc.wetSampleMassG}g, Dry=${calc.drySampleMassG}g)`,
            now
          );
          lrStmt.run(
            body.sampleId,
            'Total Solids (TS)',
            calc.totalSolidsPercent,
            body.testMethod ?? 'Gravimetric oven drying',
            `Calculated from raw weights (Wet=${calc.wetSampleMassG}g, Dry=${calc.drySampleMassG}g)`,
            now
          );
          db.exec('COMMIT;');
          res.status(201).json({
            rawTest: db.prepare('SELECT * FROM raw_laboratory_tests WHERE id = ?').get(Number(rawIns.lastInsertRowid)),
            calculated: calc,
          });
          return;
        }

        if (body.testType === 'settling') {
          const calc = calculateSettledSludgeVolume({
            initialSampleVolumeMl: body.initialSampleVolumeMl,
            settledSludgeVolumeMl: body.settledSludgeVolumeMl,
            durationMinutes: body.durationMinutes ?? null,
            testMethod: body.testMethod ?? null,
          });
          const status = calc.provenance.dataQualityStatus === 'confirmed' ? 'confirmed' : 'pending_verification';
          const rawIns = db
            .prepare(
              `INSERT INTO raw_laboratory_tests (
                sample_id, test_type, inputs_json, outputs_json, provenance_json,
                test_date, test_method, duration_minutes, verification_status, remarks, created_at
              ) VALUES (?, 'settling', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              body.sampleId,
              JSON.stringify(body),
              JSON.stringify({ settledVolumeMlPerL: calc.settledVolumeMlPerL }),
              JSON.stringify(calc.provenance),
              body.testDate,
              body.testMethod ?? null,
              body.durationMinutes ?? null,
              status,
              body.remarks ?? null,
              now
            );
          db.prepare(
            `INSERT INTO laboratory_results (
              sample_id, parameter_category, parameter_name, result_value, unit,
              sample_basis, entry_method, result_origin, test_method, verification_status, notes, created_at
            ) VALUES (?, 'physical', 'Settled Sludge Volume', ?, 'mL/L', 'cylinder', 'calculated_from_raw', 'calculated', ?, ?, ?, ?)`
          ).run(
            body.sampleId,
            calc.settledVolumeMlPerL,
            body.testMethod ?? 'Settling cylinder (duration/method unconfirmed)',
            status,
            body.durationMinutes ? `Duration: ${body.durationMinutes} min` : 'Duration unconfirmed — do not treat as SV30',
            now
          );
          db.exec('COMMIT;');
          res.status(201).json({
            rawTest: db.prepare('SELECT * FROM raw_laboratory_tests WHERE id = ?').get(Number(rawIns.lastInsertRowid)),
            calculated: calc,
          });
          return;
        }

        // Dewaterability test
        const calc = calculateCakeSolidsAndMoisture({
          wetCakeMassG: body.wetCakeMassG,
          dryCakeMassG: body.dryCakeMassG,
        });
        const rawIns = db
          .prepare(
            `INSERT INTO raw_laboratory_tests (
              sample_id, test_type, inputs_json, outputs_json, provenance_json,
              test_date, test_method, duration_minutes, equipment_name, pressure_bar,
              conditioning_chemical, chemical_dosage, verification_status, remarks, created_at
            ) VALUES (?, 'dewaterability', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'confirmed', ?, ?)`
          )
          .run(
            body.sampleId,
            JSON.stringify(body),
            JSON.stringify({ cakeTsPercent: calc.cakeTsPercent, cakeMoisturePercent: calc.cakeMoisturePercent }),
            JSON.stringify(calc.provenance),
            body.testDate,
            body.testMethod ?? 'Filtration / Cake Dewaterability Test',
            body.durationMinutes ?? null,
            body.equipmentName ?? null,
            body.pressureBar ?? null,
            body.conditioningChemical ?? null,
            body.chemicalDosage ?? null,
            body.remarks ?? null,
            now
          );
        const lrStmt = db.prepare(
          `INSERT INTO laboratory_results (
            sample_id, parameter_category, parameter_name, result_value, unit,
            sample_basis, entry_method, result_origin, test_method, verification_status, notes, created_at
          ) VALUES (?, 'physical', ?, ?, '%', 'wet_weight', 'calculated_from_raw', 'calculated', ?, 'confirmed', ?, ?)`
        );
        lrStmt.run(
          body.sampleId,
          'Filter Cake TS',
          calc.cakeTsPercent,
          body.testMethod ?? 'Dewaterability test',
          `Equipment: ${body.equipmentName || 'unspecified'}, Pressure: ${body.pressureBar ?? '?'} bar`,
          now
        );
        lrStmt.run(
          body.sampleId,
          'Filter Cake Moisture',
          calc.cakeMoisturePercent,
          body.testMethod ?? 'Dewaterability test',
          `Equipment: ${body.equipmentName || 'unspecified'}, Pressure: ${body.pressureBar ?? '?'} bar`,
          now
        );
        db.exec('COMMIT;');
        res.status(201).json({
          rawTest: db.prepare('SELECT * FROM raw_laboratory_tests WHERE id = ?').get(Number(rawIns.lastInsertRowid)),
          calculated: calc,
        });
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }
    })
  );

  return router;
}
