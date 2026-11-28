import type { DatabaseSync } from 'node:sqlite';

const chemicalLogColumns = `id, plant_id, record_date, reporting_period, shift, chemical_id,
  chemical_name, chemical_category, purpose, quantity_consumed, unit, active_concentration_pct,
  density_kg_m3, density_verification_status, density_source_ref, stock_opening_qty,
  stock_closing_qty, stock_unit, wastewater_record_id, wastewater_treated, wastewater_unit,
  stage_id, stage_name, stream_id, operator_name, measurement_source, unit_price_inr,
  price_unit, total_cost_inr, remarks, is_archived, created_at, updated_at`;

export function applyMigration010(db: DatabaseSync): void {
  const schema = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'daily_chemical_logs'")
    .get() as { sql: string } | undefined;
  if (!schema || /quantity_consumed\s*>=\s*0/i.test(schema.sql)) return;

  db.exec('BEGIN TRANSACTION;');
  try {
    db.exec(`
      CREATE TABLE daily_chemical_logs_rebuild (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        plant_id INTEGER NOT NULL REFERENCES plants(id) ON DELETE CASCADE,
        record_date TEXT NOT NULL,
        reporting_period TEXT NOT NULL,
        shift TEXT NOT NULL DEFAULT 'General',
        chemical_id INTEGER REFERENCES chemical_catalog(id) ON DELETE SET NULL,
        chemical_name TEXT NOT NULL,
        chemical_category TEXT NOT NULL,
        purpose TEXT NOT NULL,
        quantity_consumed REAL NOT NULL CHECK (quantity_consumed >= 0),
        unit TEXT NOT NULL,
        active_concentration_pct REAL CHECK (active_concentration_pct IS NULL OR (active_concentration_pct > 0 AND active_concentration_pct <= 100)),
        density_kg_m3 REAL CHECK (density_kg_m3 IS NULL OR density_kg_m3 > 0),
        density_verification_status TEXT NOT NULL DEFAULT 'not_applicable',
        density_source_ref TEXT,
        stock_opening_qty REAL CHECK (stock_opening_qty IS NULL OR stock_opening_qty >= 0),
        stock_closing_qty REAL CHECK (stock_closing_qty IS NULL OR stock_closing_qty >= 0),
        stock_unit TEXT,
        wastewater_record_id INTEGER REFERENCES daily_wastewater_records(id) ON DELETE SET NULL,
        wastewater_treated REAL CHECK (wastewater_treated IS NULL OR wastewater_treated > 0),
        wastewater_unit TEXT,
        stage_id INTEGER REFERENCES treatment_stages(id) ON DELETE SET NULL,
        stage_name TEXT,
        stream_id INTEGER REFERENCES sludge_streams(id) ON DELETE SET NULL,
        operator_name TEXT NOT NULL,
        measurement_source TEXT NOT NULL DEFAULT 'manual_entry',
        unit_price_inr REAL CHECK (unit_price_inr IS NULL OR unit_price_inr >= 0),
        price_unit TEXT,
        total_cost_inr REAL,
        remarks TEXT,
        is_archived INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
    db.exec(
      `INSERT INTO daily_chemical_logs_rebuild (${chemicalLogColumns})
       SELECT ${chemicalLogColumns} FROM daily_chemical_logs;`
    );
    db.exec(`
      DROP TABLE daily_chemical_logs;
      ALTER TABLE daily_chemical_logs_rebuild RENAME TO daily_chemical_logs;
      CREATE INDEX IF NOT EXISTS idx_chem_logs_plant_date
        ON daily_chemical_logs(plant_id, record_date, is_archived);
      CREATE INDEX IF NOT EXISTS idx_chem_logs_chem
        ON daily_chemical_logs(plant_id, chemical_name);
      CREATE INDEX IF NOT EXISTS idx_chem_logs_stage
        ON daily_chemical_logs(plant_id, stage_id);
    `);
    db.exec('COMMIT;');
  } catch (error) {
    db.exec('ROLLBACK;');
    throw error;
  }
}
