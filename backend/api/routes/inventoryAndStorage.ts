import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { apiHandler, assertPlantExists, assertSamePlant, parseIntParam, validateBody } from '../helpers';
import { writeAuditLog } from '../../db/database';
import {
  calculateClosingInventory,
  calculateStorageUtilisation,
  roundDecimal,
} from '../../services/calculations/engineeringCalculations';
import { computePlantStorageForecasts } from './storageForecastAndRecommendations';

const storageSchema = z.object({
  plantId: z.number().int().positive(),
  storageCode: z.string().min(2).max(40),
  storageName: z.string().min(2).max(120),
  storageType: z.enum(['tank', 'pit', 'storage_room', 'covered_storage', 'drying_bed', 'other']),
  location: z.string().min(2).max(120),
  capacityValue: z.number().positive().nullable().optional(),
  usableCapacityValue: z.number().positive().nullable().optional(),
  safetyReserveValue: z.number().nonnegative().nullable().optional(),
  capacityUnit: z.enum(['m3', 'L', 'tonnes', 'kg']).default('m3'),
  sludgeType: z.string().min(2).max(120),
  openingStock: z.number().nonnegative().default(0),
  inventoryUnit: z.enum(['m3', 'L', 'tonnes', 'kg']).default('m3'),
  warningThresholdPct: z.number().min(10).max(100).default(80),
  criticalThresholdPct: z.number().min(10).max(100).default(95),
  lastMeasurementDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  inventoryMeasurementSource: z.string().nullable().optional(),
  responsiblePerson: z.string().nullable().optional(),
  verificationStatus: z.enum(['confirmed', 'pending_verification']).default('confirmed'),
  notes: z.string().nullable().optional(),
});

const movementSchema = z.object({
  plantId: z.number().int().positive(),
  storageId: z.number().int().positive(),
  relatedStorageId: z.number().int().positive().nullable().optional(),
  batchId: z.number().int().positive().nullable().optional(),
  movementDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  movementType: z.enum(['addition', 'removal', 'transfer', 'adjustment']),
  quantity: z.number(),
  unit: z.enum(['m3', 'L', 'tonnes', 'kg']).default('m3'),
  operatorName: z.string().min(2),
  reason: z.string().min(3),
});

const inspectionSchema = z.object({
  plantId: z.number().int().positive(),
  storageId: z.number().int().positive(),
  inspectionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  nextDueDate: z.string().nullable().optional(),
  leakageObserved: z.boolean().default(false),
  leachateObserved: z.boolean().default(false),
  odourIssue: z.boolean().default(false),
  overflowRisk: z.boolean().default(false),
  containerDamage: z.boolean().default(false),
  coverCondition: z.string().min(2),
  containmentCondition: z.string().min(2),
  labellingOk: z.boolean().default(true),
  housekeepingOk: z.boolean().default(true),
  correctiveAction: z.string().nullable().optional(),
  resolutionStatus: z.enum(['resolved', 'open', 'overdue']).default('resolved'),
  inspectorName: z.string().min(2),
  notes: z.string().nullable().optional(),
});

export function createInventoryAndStorageRouter(db: DatabaseSync): Router {
  const router = Router();

  router.get(
    '/storage',
    apiHandler((req, res) => {
      const plantId = parseIntParam(req.query.plantId as string | undefined, 1);
      const rows = db.prepare('SELECT * FROM storage_locations WHERE plant_id = ? ORDER BY id ASC').all(plantId) as Array<
        Record<string, any>
      >;
      const enriched = rows.map((st) => {
        const effectiveCap =
          st.usable_capacity_value != null && st.usable_capacity_value > 0
            ? Number(st.usable_capacity_value)
            : st.capacity_value != null && st.capacity_value > 0
            ? Math.max(0, Number(st.capacity_value) - Number(st.safety_reserve_value || 0))
            : null;
        let utilisation: ReturnType<typeof calculateStorageUtilisation> | null = null;
        if (effectiveCap != null && effectiveCap > 0) {
          try {
            utilisation = calculateStorageUtilisation({
              currentInventory: Number(st.current_inventory),
              inventoryUnit: st.inventory_unit,
              capacity: effectiveCap,
              capacityUnit: st.capacity_unit,
            });
          } catch {
            utilisation = null;
          }
        }
        return {
          ...st,
          effectiveUsableCapacity: effectiveCap,
          utilisationPercent: utilisation?.outputValue ?? null,
          utilisationStatus:
            utilisation?.outputValue == null
              ? 'capacity_unconfirmed'
              : utilisation.outputValue >= st.critical_threshold_pct
              ? 'critical'
              : utilisation.outputValue >= st.warning_threshold_pct
              ? 'warning'
              : 'normal',
        };
      });
      res.json({ storageLocations: enriched });
    })
  );

  router.post(
    '/storage',
    apiHandler((req, res) => {
      const body = validateBody(storageSchema, req.body);
      assertPlantExists(db, body.plantId);
      const now = new Date().toISOString();
      const result = db
        .prepare(
          `INSERT INTO storage_locations (
            plant_id, storage_code, storage_name, storage_type, location,
            capacity_value, usable_capacity_value, safety_reserve_value, capacity_unit,
            sludge_type, opening_stock, current_inventory, inventory_unit,
            warning_threshold_pct, critical_threshold_pct, last_measurement_date,
            inventory_measurement_source, responsible_person, verification_status,
            notes, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          body.plantId,
          body.storageCode,
          body.storageName,
          body.storageType,
          body.location,
          body.capacityValue ?? null,
          body.usableCapacityValue ?? null,
          body.safetyReserveValue ?? null,
          body.capacityUnit,
          body.sludgeType,
          body.openingStock,
          body.openingStock,
          body.inventoryUnit,
          body.warningThresholdPct,
          body.criticalThresholdPct,
          body.lastMeasurementDate ?? null,
          body.inventoryMeasurementSource ?? null,
          body.responsiblePerson ?? null,
          body.verificationStatus,
          body.notes ?? null,
          now,
          now
        );
      const id = Number(result.lastInsertRowid);
      if (body.lastMeasurementDate && body.verificationStatus === 'confirmed') {
        db.prepare(
          'UPDATE storage_locations SET opening_stock_measurement_date = ? WHERE id = ?'
        ).run(body.lastMeasurementDate, id);
      }
      if (body.lastMeasurementDate && body.verificationStatus === 'confirmed') {
        db.prepare(
          `INSERT INTO storage_inventory_measurements (
            plant_id, storage_id, measurement_date, quantity, unit,
            verification_status, source, measured_by, remarks, created_at
          ) VALUES (?, ?, ?, ?, ?, 'confirmed', ?, ?, ?, ?)`
        ).run(
          body.plantId,
          id,
          body.lastMeasurementDate,
          body.openingStock,
          body.inventoryUnit,
          body.inventoryMeasurementSource || 'Physical inventory verification',
          body.responsiblePerson || 'ETP Operator',
          body.notes || null,
          now
        );
      }
      const storage = db.prepare('SELECT * FROM storage_locations WHERE id = ?').get(id);
      writeAuditLog(db, {
        recordType: 'storage_location',
        recordId: id,
        action: 'create',
        newValue: storage,
        operatorName: body.responsiblePerson || 'ETP Operator',
        reason: 'Configured storage location',
      });
      res.status(201).json({ storage });
    })
  );

  router.put(
    '/storage/:id',
    apiHandler((req, res) => {
      const id = parseIntParam(req.params.id, 0);
      const existing = db.prepare('SELECT * FROM storage_locations WHERE id = ?').get(id) as
        | Record<string, any>
        | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Storage location not found' });
        return;
      }
      const updateSchema = z.object({
        capacityValue: z.number().positive().nullable().optional(),
        usableCapacityValue: z.number().positive().nullable().optional(),
        safetyReserveValue: z.number().nonnegative().nullable().optional(),
        capacityUnit: z.enum(['m3', 'L', 'tonnes', 'kg']).optional(),
        warningThresholdPct: z.number().min(10).max(100).optional(),
        criticalThresholdPct: z.number().min(10).max(100).optional(),
        lastMeasurementDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
        inventoryMeasurementSource: z.string().nullable().optional(),
        verificationStatus: z.enum(['confirmed', 'pending_verification']).optional(),
        verificationRemarks: z.string().nullable().optional(),
        notes: z.string().nullable().optional(),
        operatorName: z.string().min(2).default('ETP Shift Engineer'),
        reason: z.string().min(2).default('Updated storage capacity and measurement verification'),
      });
      const body = validateBody(updateSchema, req.body);
      const now = new Date().toISOString();
      db.prepare(
        `UPDATE storage_locations SET
          capacity_value = ?,
          usable_capacity_value = ?,
          safety_reserve_value = ?,
          capacity_unit = COALESCE(?, capacity_unit),
          warning_threshold_pct = COALESCE(?, warning_threshold_pct),
          critical_threshold_pct = COALESCE(?, critical_threshold_pct),
          last_measurement_date = ?,
          inventory_measurement_source = ?,
          verification_status = COALESCE(?, verification_status),
          verification_operator = COALESCE(?, verification_operator),
          verification_remarks = COALESCE(?, verification_remarks),
          verified_at = COALESCE(?, verified_at),
          notes = ?,
          updated_at = ?
         WHERE id = ?`
      ).run(
        body.capacityValue !== undefined ? body.capacityValue : existing.capacity_value,
        body.usableCapacityValue !== undefined ? body.usableCapacityValue : existing.usable_capacity_value,
        body.safetyReserveValue !== undefined ? body.safetyReserveValue : existing.safety_reserve_value,
        body.capacityUnit ?? null,
        body.warningThresholdPct ?? null,
        body.criticalThresholdPct ?? null,
        body.lastMeasurementDate !== undefined ? body.lastMeasurementDate : existing.last_measurement_date,
        body.inventoryMeasurementSource !== undefined
          ? body.inventoryMeasurementSource
          : existing.inventory_measurement_source,
        body.verificationStatus ?? null,
        body.verificationStatus === 'confirmed' ? body.operatorName : null,
        body.verificationRemarks ?? null,
        body.verificationStatus === 'confirmed' ? now : null,
        body.notes !== undefined ? body.notes : existing.notes,
        now,
        id
      );
      const updated = db.prepare('SELECT * FROM storage_locations WHERE id = ?').get(id);
      writeAuditLog(db, {
        recordType: 'storage_location',
        recordId: id,
        action: 'update',
        previousValue: existing,
        newValue: updated,
        operatorName: body.operatorName,
        reason: body.reason,
      });
      res.json({ storage: updated });
    })
  );

  router.post(
    '/storage/:id/verify-inventory',
    apiHandler((req, res) => {
      const id = parseIntParam(req.params.id, 0);
      const existing = db.prepare('SELECT * FROM storage_locations WHERE id = ?').get(id) as
        | Record<string, any>
        | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Storage location not found' });
        return;
      }

      const verifySchema = z.object({
        measuredInventory: z.number().nonnegative(),
        measurementDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        measurementSource: z.string().min(2),
        operatorName: z.string().min(2),
        remarks: z.string().min(2),
      });
      const body = validateBody(verifySchema, req.body);
      const now = new Date().toISOString();
      const previousQty = Number(existing.current_inventory ?? 0);
      const delta = roundDecimal(body.measuredInventory - previousQty, 4);

      db.exec('BEGIN TRANSACTION;');
      try {
        if (Math.abs(delta) > 0.0001) {
          db.prepare(
            `INSERT INTO inventory_movements (
              plant_id, storage_id, related_storage_id, batch_id, movement_date,
              movement_type, quantity, unit, opening_before, closing_after,
              operator_name, reason, created_at
            ) VALUES (?, ?, NULL, NULL, ?, 'adjustment', ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            Number(existing.plant_id),
            id,
            body.measurementDate,
            delta,
            String(existing.inventory_unit),
            previousQty,
            body.measuredInventory,
            body.operatorName,
            `Physical inventory verification (${body.measurementSource}): ${body.remarks}`,
            now
          );
        }

        db.prepare(
          `INSERT INTO storage_inventory_measurements (
            plant_id, storage_id, measurement_date, quantity, unit,
            verification_status, source, measured_by, remarks, created_at
          ) VALUES (?, ?, ?, ?, ?, 'confirmed', ?, ?, ?, ?)`
        ).run(
          Number(existing.plant_id),
          id,
          body.measurementDate,
          body.measuredInventory,
          String(existing.inventory_unit),
          body.measurementSource,
          body.operatorName,
          body.remarks,
          now
        );

        db.prepare(
          `UPDATE storage_locations SET
            current_inventory = ?,
            last_measurement_date = ?,
            inventory_measurement_source = ?,
            verification_status = 'confirmed',
            verification_operator = ?,
            verification_remarks = ?,
            verified_at = ?,
            updated_at = ?
           WHERE id = ?`
        ).run(
          body.measuredInventory,
          body.measurementDate,
          body.measurementSource,
          body.operatorName,
          body.remarks,
          now,
          now,
          id
        );

        const updated = db.prepare('SELECT * FROM storage_locations WHERE id = ?').get(id);
        writeAuditLog(db, {
          recordType: 'storage_physical_verification',
          recordId: id,
          action: 'verify',
          previousValue: {
            currentInventory: existing.current_inventory,
            lastMeasurementDate: existing.last_measurement_date,
            verificationStatus: existing.verification_status,
          },
          newValue: {
            currentInventory: body.measuredInventory,
            lastMeasurementDate: body.measurementDate,
            measurementSource: body.measurementSource,
            verificationStatus: 'confirmed',
            deltaAdjusted: delta,
          },
          operatorName: body.operatorName,
          reason: body.remarks,
        });

        db.exec('COMMIT;');
        const forecastData = computePlantStorageForecasts(db, Number(existing.plant_id), {
          persistAlerts: false,
        });
        res.json({ storage: updated, forecastData });
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }
    })
  );

  router.get(
    '/inventory',
    apiHandler((req, res) => {
      const plantId = parseIntParam(req.query.plantId as string | undefined, 1);
      const movements = db
        .prepare(
          `SELECT im.*, sl.storage_name, rsl.storage_name as related_storage_name, hb.batch_code
           FROM inventory_movements im
           JOIN storage_locations sl ON sl.id = im.storage_id
           LEFT JOIN storage_locations rsl ON rsl.id = im.related_storage_id
           LEFT JOIN handling_batches hb ON hb.id = im.batch_id
           WHERE im.plant_id = ?
           ORDER BY im.movement_date DESC, im.id DESC`
        )
        .all(plantId);
      res.json({ movements });
    })
  );

  router.post(
    '/inventory',
    apiHandler((req, res) => {
      const body = validateBody(movementSchema, req.body);
      assertPlantExists(db, body.plantId);
      assertSamePlant(db, 'storage_locations', body.storageId, body.plantId, 'Source storage location');
      assertSamePlant(db, 'storage_locations', body.relatedStorageId, body.plantId, 'Related storage location');
      assertSamePlant(db, 'handling_batches', body.batchId, body.plantId, 'Handling batch');

      const source = db.prepare('SELECT * FROM storage_locations WHERE id = ?').get(body.storageId) as
        | Record<string, any>
        | undefined;
      if (!source) {
        res.status(404).json({ error: 'Storage location not found' });
        return;
      }
      if (body.movementType !== 'adjustment' && body.quantity <= 0) {
        res.status(400).json({ error: 'Quantity for additions, removals, and transfers must be positive.' });
        return;
      }
      if (body.unit !== source.inventory_unit) {
        res.status(400).json({
          error: `Unit mismatch: storage unit is ${source.inventory_unit} while movement used ${body.unit}.`,
        });
        return;
      }

      const now = new Date().toISOString();
      db.exec('BEGIN TRANSACTION;');
      try {
        if (body.movementType === 'transfer') {
          if (!body.relatedStorageId || body.relatedStorageId === body.storageId) {
            throw new Error('Transfer requires a distinct destination storage unit.');
          }
          const dest = db.prepare('SELECT * FROM storage_locations WHERE id = ?').get(body.relatedStorageId) as
            | Record<string, any>
            | undefined;
          if (!dest) {
            throw new Error('Destination storage location not found.');
          }
          if (dest.inventory_unit !== body.unit) {
            throw new Error(`Destination unit mismatch (${dest.inventory_unit} vs ${body.unit}).`);
          }

          const srcOpen = Number(source.current_inventory);
          const srcClose = calculateClosingInventory({
            openingStock: srcOpen,
            additions: 0,
            removals: body.quantity,
            adjustments: 0,
          });
          const dstOpen = Number(dest.current_inventory);
          const dstClose = calculateClosingInventory({
            openingStock: dstOpen,
            additions: body.quantity,
            removals: 0,
            adjustments: 0,
          });

          const mOut = db
            .prepare(
              `INSERT INTO inventory_movements (
                plant_id, storage_id, related_storage_id, batch_id, movement_date,
                movement_type, quantity, unit, opening_before, closing_after,
                operator_name, reason, created_at
              ) VALUES (?, ?, ?, ?, ?, 'transfer_out', ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              body.plantId,
              body.storageId,
              body.relatedStorageId,
              body.batchId ?? null,
              body.movementDate,
              body.quantity,
              body.unit,
              srcOpen,
              srcClose,
              body.operatorName,
              body.reason,
              now
            );

          db.prepare(
            `INSERT INTO inventory_movements (
              plant_id, storage_id, related_storage_id, batch_id, movement_date,
              movement_type, quantity, unit, opening_before, closing_after,
              operator_name, reason, created_at
            ) VALUES (?, ?, ?, ?, ?, 'transfer_in', ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            body.plantId,
            body.relatedStorageId,
            body.storageId,
            body.batchId ?? null,
            body.movementDate,
            body.quantity,
            body.unit,
            dstOpen,
            dstClose,
            body.operatorName,
            body.reason,
            now
          );

          db.prepare('UPDATE storage_locations SET current_inventory = ?, updated_at = ? WHERE id = ?').run(
            srcClose,
            now,
            body.storageId
          );
          db.prepare('UPDATE storage_locations SET current_inventory = ?, updated_at = ? WHERE id = ?').run(
            dstClose,
            now,
            body.relatedStorageId
          );

          writeAuditLog(db, {
            recordType: 'inventory_transfer',
            recordId: Number(mOut.lastInsertRowid),
            action: 'update',
            previousValue: { source: srcOpen, destination: dstOpen },
            newValue: { source: srcClose, destination: dstClose, quantity: body.quantity },
            operatorName: body.operatorName,
            reason: body.reason,
            relatedBatchId: body.batchId ?? null,
          });

          db.exec('COMMIT;');
          res.status(201).json({
            movement: db.prepare('SELECT * FROM inventory_movements WHERE id = ?').get(Number(mOut.lastInsertRowid)),
          });
          return;
        }

        const open = Number(source.current_inventory);
        const closing = calculateClosingInventory({
          openingStock: open,
          additions: body.movementType === 'addition' ? body.quantity : 0,
          removals: body.movementType === 'removal' ? body.quantity : 0,
          adjustments: body.movementType === 'adjustment' ? body.quantity : 0,
        });

        const ins = db
          .prepare(
            `INSERT INTO inventory_movements (
              plant_id, storage_id, related_storage_id, batch_id, movement_date,
              movement_type, quantity, unit, opening_before, closing_after,
              operator_name, reason, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            body.plantId,
            body.storageId,
            body.relatedStorageId ?? null,
            body.batchId ?? null,
            body.movementDate,
            body.movementType,
            body.quantity,
            body.unit,
            open,
            closing,
            body.operatorName,
            body.reason,
            now
          );

        db.prepare('UPDATE storage_locations SET current_inventory = ?, updated_at = ? WHERE id = ?').run(
          closing,
          now,
          body.storageId
        );

        writeAuditLog(db, {
          recordType: 'inventory_movement',
          recordId: Number(ins.lastInsertRowid),
          action: body.movementType === 'adjustment' ? 'adjustment' : 'create',
          previousValue: { inventory: open },
          newValue: { inventory: closing, movementType: body.movementType, quantity: body.quantity },
          operatorName: body.operatorName,
          reason: body.reason,
          relatedBatchId: body.batchId ?? null,
        });

        db.exec('COMMIT;');
        res.status(201).json({
          movement: db.prepare('SELECT * FROM inventory_movements WHERE id = ?').get(Number(ins.lastInsertRowid)),
        });
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }
    })
  );

  router.get(
    '/inspections',
    apiHandler((req, res) => {
      const plantId = parseIntParam(req.query.plantId as string | undefined, 1);
      const inspections = db
        .prepare(
          `SELECT si.*, sl.storage_name
           FROM storage_inspections si
           JOIN storage_locations sl ON sl.id = si.storage_id
           WHERE si.plant_id = ?
           ORDER BY si.inspection_date DESC, si.id DESC`
        )
        .all(plantId);
      res.json({ inspections });
    })
  );

  router.post(
    '/inspections',
    apiHandler((req, res) => {
      const body = validateBody(inspectionSchema, req.body);
      assertPlantExists(db, body.plantId);
      assertSamePlant(db, 'storage_locations', body.storageId, body.plantId, 'Storage location');
      const now = new Date().toISOString();
      const ins = db
        .prepare(
          `INSERT INTO storage_inspections (
            plant_id, storage_id, inspection_date, next_due_date,
            leakage_observed, leachate_observed, odour_issue, overflow_risk, container_damage,
            cover_condition, containment_condition, labelling_ok, housekeeping_ok,
            corrective_action, resolution_status, inspector_name, notes, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          body.plantId,
          body.storageId,
          body.inspectionDate,
          body.nextDueDate ?? null,
          body.leakageObserved ? 1 : 0,
          body.leachateObserved ? 1 : 0,
          body.odourIssue ? 1 : 0,
          body.overflowRisk ? 1 : 0,
          body.containerDamage ? 1 : 0,
          body.coverCondition,
          body.containmentCondition,
          body.labellingOk ? 1 : 0,
          body.housekeepingOk ? 1 : 0,
          body.correctiveAction ?? null,
          body.resolutionStatus,
          body.inspectorName,
          body.notes ?? null,
          now
        );
      res.status(201).json({
        inspection: db.prepare('SELECT * FROM storage_inspections WHERE id = ?').get(Number(ins.lastInsertRowid)),
      });
    })
  );

  return router;
}
