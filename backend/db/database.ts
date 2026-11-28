import { DatabaseSync, backup } from 'node:sqlite';
import path from 'node:path';
import { DB_PATH, BACKUPS_DIR, ensureAppDirectories } from '../core/config';
import { INITIAL_SCHEMA_SQL } from './migrations/001_initial_schema';
import { applyMigration002 } from './migrations/002_engineering_corrections';
import { applyMigration005 } from './migrations/005_third_audit_corrections';
import { applyMigration006 } from './migrations/006_final_targeted_corrections';
import { applyMigration007 } from './migrations/007_chemicals_forecast_recommendations';
import { applyMigration008 } from './migrations/008_final_integration_corrections';
import { applyMigration009 } from './migrations/009_historical_inventory_measurements';
import { applyMigration010 } from './migrations/010_chemical_zero_consumption';
import { applyMigration011 } from './migrations/011_unverified_legacy_sludge_density';

let dbInstance: DatabaseSync | null = null;

export function getDatabase(customPath?: string): DatabaseSync {
  if (dbInstance && !customPath) return dbInstance;
  ensureAppDirectories();
  const targetPath = customPath || DB_PATH;
  const db = new DatabaseSync(targetPath);
  db.exec('PRAGMA foreign_keys = ON;');
  if (targetPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }
  runMigrations(db);
  if (!customPath) {
    dbInstance = db;
  }
  return db;
}

export function runMigrations(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);
  const existing001 = db
    .prepare('SELECT version FROM schema_migrations WHERE version = ?')
    .get('001_initial_schema');
  if (!existing001) {
    db.exec(INITIAL_SCHEMA_SQL);
    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
      '001_initial_schema',
      new Date().toISOString()
    );
  }
  const existing002 = db
    .prepare('SELECT version FROM schema_migrations WHERE version = ?')
    .get('002_engineering_corrections');
  if (!existing002) {
    applyMigration002(db);
    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
      '002_engineering_corrections',
      new Date().toISOString()
    );
  }
  const existing003 = db
    .prepare('SELECT version FROM schema_migrations WHERE version = ?')
    .get('003_tech_payback_column');
  if (!existing003) {
    const cols = db.prepare('PRAGMA table_info(technology_operating_costs)').all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === 'payback_period_years')) {
      db.exec('ALTER TABLE technology_operating_costs ADD COLUMN payback_period_years REAL;');
    }
    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
      '003_tech_payback_column',
      new Date().toISOString()
    );
  }
  const existing004 = db
    .prepare('SELECT version FROM schema_migrations WHERE version = ?')
    .get('004_daily_ww_nullable_treated');
  if (!existing004) {
    const wwCols = db.prepare('PRAGMA table_info(daily_wastewater_records)').all() as Array<{
      name: string;
      notnull: number;
    }>;
    const treatedCol = wwCols.find((c) => c.name === 'wastewater_treated');
    if (treatedCol && treatedCol.notnull === 1) {
      db.exec('PRAGMA foreign_keys = OFF;');
      db.exec('BEGIN TRANSACTION;');
      try {
        db.exec(`
          CREATE TABLE daily_wastewater_records_new (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            plant_id INTEGER NOT NULL REFERENCES plants(id) ON DELETE CASCADE,
            record_date TEXT NOT NULL,
            reporting_period TEXT NOT NULL,
            wastewater_treated REAL CHECK (wastewater_treated IS NULL OR wastewater_treated > 0),
            wastewater_unit TEXT NOT NULL DEFAULT 'L',
            wastewater_mass_kg REAL,
            influent_flow REAL,
            effluent_flow REAL,
            assume_equal_flow INTEGER NOT NULL DEFAULT 0,
            influent_tss_mg_l REAL,
            effluent_tss_mg_l REAL,
            wastewater_density_kg_m3 REAL,
            assumed_wastewater_density_kg_m3 REAL,
            eq_tank_remaining_value REAL,
            eq_tank_remaining_unit TEXT DEFAULT 'L',
            instrument_ref TEXT,
            operator_name TEXT,
            data_label TEXT NOT NULL DEFAULT 'actual_expert_record',
            verification_status TEXT NOT NULL DEFAULT 'confirmed',
            remarks TEXT,
            attachment_id INTEGER,
            is_archived INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
          INSERT INTO daily_wastewater_records_new (
            id, plant_id, record_date, reporting_period, wastewater_treated, wastewater_unit, wastewater_mass_kg,
            influent_flow, effluent_flow, assume_equal_flow, influent_tss_mg_l, effluent_tss_mg_l,
            wastewater_density_kg_m3, assumed_wastewater_density_kg_m3, eq_tank_remaining_value, eq_tank_remaining_unit,
            instrument_ref, operator_name, data_label, verification_status, remarks, attachment_id, is_archived, created_at, updated_at
          )
          SELECT
            id, plant_id, record_date, reporting_period, wastewater_treated, wastewater_unit, wastewater_mass_kg,
            influent_flow, effluent_flow, assume_equal_flow, influent_tss_mg_l, effluent_tss_mg_l,
            wastewater_density_kg_m3, assumed_wastewater_density_kg_m3, eq_tank_remaining_value, eq_tank_remaining_unit,
            instrument_ref, operator_name, data_label, verification_status, remarks, attachment_id, is_archived, created_at, updated_at
          FROM daily_wastewater_records;
          DROP TABLE daily_wastewater_records;
          ALTER TABLE daily_wastewater_records_new RENAME TO daily_wastewater_records;
          CREATE INDEX IF NOT EXISTS idx_daily_ww_plant_date ON daily_wastewater_records(plant_id, record_date);
        `);
        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      } finally {
        db.exec('PRAGMA foreign_keys = ON;');
      }
    }
    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
      '004_daily_ww_nullable_treated',
      new Date().toISOString()
    );
  }
  const existing005 = db
    .prepare('SELECT version FROM schema_migrations WHERE version = ?')
    .get('005_third_audit_corrections');
  if (!existing005) {
    applyMigration005(db);
    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
      '005_third_audit_corrections',
      new Date().toISOString()
    );
  }
  const existing006 = db
    .prepare('SELECT version FROM schema_migrations WHERE version = ?')
    .get('006_final_targeted_corrections');
  if (!existing006) {
    applyMigration006(db);
    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
      '006_final_targeted_corrections',
      new Date().toISOString()
    );
  }
  const existing007 = db
    .prepare('SELECT version FROM schema_migrations WHERE version = ?')
    .get('007_chemicals_forecast_recommendations');
  if (!existing007) {
    applyMigration007(db);
    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
      '007_chemicals_forecast_recommendations',
      new Date().toISOString()
    );
  }
  const existing008 = db
    .prepare('SELECT version FROM schema_migrations WHERE version = ?')
    .get('008_final_integration_corrections');
  if (!existing008) {
    applyMigration008(db);
    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
      '008_final_integration_corrections',
      new Date().toISOString()
    );
  }
  const existing009 = db
    .prepare('SELECT version FROM schema_migrations WHERE version = ?')
    .get('009_historical_inventory_measurements');
  if (!existing009) {
    applyMigration009(db);
    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
      '009_historical_inventory_measurements',
      new Date().toISOString()
    );
  }
  const existing010 = db
    .prepare('SELECT version FROM schema_migrations WHERE version = ?')
    .get('010_chemical_zero_consumption');
  if (!existing010) {
    applyMigration010(db);
    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
      '010_chemical_zero_consumption',
      new Date().toISOString()
    );
  }
  const existing011 = db
    .prepare('SELECT version FROM schema_migrations WHERE version = ?')
    .get('011_unverified_legacy_sludge_density');
  if (!existing011) {
    applyMigration011(db);
    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
      '011_unverified_legacy_sludge_density',
      new Date().toISOString()
    );
  }
}

export function writeAuditLog(
  db: DatabaseSync,
  entry: {
    recordType: string;
    recordId: string | number;
    action: string;
    previousValue?: unknown;
    newValue?: unknown;
    operatorName: string;
    reason: string;
    relatedBatchId?: number | null;
    relatedDispatchId?: number | null;
  }
): void {
  db.prepare(
    `INSERT INTO audit_logs (
      record_type, record_id, action, previous_value, new_value,
      operator_name, reason, related_batch_id, related_dispatch_id, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    entry.recordType,
    String(entry.recordId),
    entry.action,
    entry.previousValue !== undefined ? JSON.stringify(entry.previousValue) : null,
    entry.newValue !== undefined ? JSON.stringify(entry.newValue) : null,
    entry.operatorName || 'ETP Operator',
    entry.reason || 'Operational record update',
    entry.relatedBatchId ?? null,
    entry.relatedDispatchId ?? null,
    new Date().toISOString()
  );
}

export async function createSafeDatabaseBackup(db: DatabaseSync): Promise<{
  filename: string;
  fullPath: string;
  createdAt: string;
}> {
  ensureAppDirectories();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const filename = `sludge_management_backup_${stamp}.db`;
  const fullPath = path.resolve(BACKUPS_DIR, filename);
  await backup(db, fullPath);
  return { filename, fullPath, createdAt: new Date().toISOString() };
}
