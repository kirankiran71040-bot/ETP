import type { Request, Response, NextFunction } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import type { ZodSchema } from 'zod';
import { EngineeringValidationError } from '../services/calculations/engineeringCalculations';

export function parseIntParam(val: string | string[] | undefined, fallback = 1): number {
  const raw = Array.isArray(val) ? val[0] : val;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export function validateBody<T>(schema: ZodSchema<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => `${i.path.join('.') || 'field'}: ${i.message}`).join('; ');
    throw new EngineeringValidationError(`Validation error: ${details}`);
  }
  return parsed.data;
}

export function assertPlantExists(db: DatabaseSync, plantId: number): void {
  const row = db.prepare('SELECT id FROM plants WHERE id = ?').get(plantId);
  if (!row) {
    throw new EngineeringValidationError(`Plant (${plantId}) does not exist.`);
  }
}

export function assertSamePlant(
  db: DatabaseSync,
  table:
    | 'treatment_stages'
    | 'sludge_streams'
    | 'storage_locations'
    | 'handling_batches'
    | 'transporters'
    | 'disposal_destinations'
    | 'waste_classifications'
    | 'consent_documents'
    | 'consent_conditions'
    | 'attachments'
    | 'laboratory_samples'
    | 'technology_options'
    | 'etp_configurations'
    | 'chemical_catalog'
    | 'daily_chemical_logs'
    | 'daily_wastewater_records'
    | 'storage_forecast_alerts'
    | 'handling_recommendations',
  id: number | null | undefined,
  expectedPlantId: number,
  label: string
): void {
  if (id === null || id === undefined) return;
  const row = db.prepare(`SELECT plant_id FROM ${table} WHERE id = ?`).get(id) as
    | { plant_id: number }
    | undefined;
  if (!row) {
    throw new EngineeringValidationError(`${label} (ID ${id}) does not exist.`);
  }
  if (Number(row.plant_id) !== Number(expectedPlantId)) {
    throw new EngineeringValidationError(
      `Cross-plant reference rejected: ${label} (ID ${id}) belongs to plant ${row.plant_id}, not plant ${expectedPlantId}.`
    );
  }
}

export function apiHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void> | void
) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      await fn(req, res, next);
    } catch (err) {
      if (err instanceof EngineeringValidationError) {
        res.status(400).json({ error: err.message });
        return;
      }
      if (err instanceof Error && err.message.includes('UNIQUE constraint failed')) {
        res.status(409).json({ error: 'Duplicate record identifier detected. Use a unique code or reporting period.' });
        return;
      }
      next(err);
    }
  };
}
