import type { DatabaseSync } from 'node:sqlite';

function hasColumn(db: DatabaseSync, table: string, column: string): boolean {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return cols.some((c) => c.name === column);
}

function addColumnIfMissing(db: DatabaseSync, table: string, column: string, definition: string): void {
  if (!hasColumn(db, table, column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition};`);
  }
}

export function seedDefaultStorageForecastSettingsForPlant(
  db: DatabaseSync,
  plantId: number,
  configuredBy = 'ETP Engineering Baseline'
): void {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT OR IGNORE INTO storage_forecast_settings (
      plant_id, default_window_days, min_observed_days, stale_measurement_days,
      warning_days_remaining, critical_days_remaining, configured_by, updated_at
    ) VALUES (?, 14, 3, 3, 7, 3, ?, ?)`
  ).run(plantId, configuredBy, now);
}

export function applyMigration007(db: DatabaseSync): void {
  const now = new Date().toISOString();

  db.exec('BEGIN TRANSACTION;');
  try {
    // 1. Module 1: Plant-configurable Chemical Catalog & Daily Chemical Consumption Logs
    db.exec(`
      CREATE TABLE IF NOT EXISTS chemical_catalog (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        plant_id INTEGER NOT NULL REFERENCES plants(id) ON DELETE CASCADE,
        chemical_code TEXT NOT NULL,
        chemical_name TEXT NOT NULL,
        category TEXT NOT NULL, -- coagulants | flocculants | ph_adjustment | disinfectants | other
        purpose TEXT NOT NULL,
        default_unit TEXT NOT NULL DEFAULT 'kg',
        physical_form TEXT NOT NULL DEFAULT 'solid', -- solid | liquid | solution
        active_concentration_pct REAL CHECK (active_concentration_pct IS NULL OR (active_concentration_pct > 0 AND active_concentration_pct <= 100)),
        density_kg_m3 REAL CHECK (density_kg_m3 IS NULL OR density_kg_m3 > 0),
        density_verification_status TEXT NOT NULL DEFAULT 'unverified', -- confirmed | unverified | not_applicable
        density_source_ref TEXT,
        default_stage_id INTEGER REFERENCES treatment_stages(id) ON DELETE SET NULL,
        unit_price_inr REAL CHECK (unit_price_inr IS NULL OR unit_price_inr >= 0),
        price_unit TEXT, -- per_kg | per_L | per_tonne
        is_active INTEGER NOT NULL DEFAULT 1,
        notes TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(plant_id, chemical_code)
      );

      CREATE INDEX IF NOT EXISTS idx_chem_catalog_plant ON chemical_catalog(plant_id, is_active);

      CREATE TABLE IF NOT EXISTS daily_chemical_logs (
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
        density_verification_status TEXT NOT NULL DEFAULT 'not_applicable', -- confirmed | unverified | not_applicable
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
        measurement_source TEXT NOT NULL DEFAULT 'manual_entry', -- manual_entry | instrument_reading | calculated_from_inventory
        unit_price_inr REAL CHECK (unit_price_inr IS NULL OR unit_price_inr >= 0),
        price_unit TEXT, -- per_kg | per_L | per_tonne
        total_cost_inr REAL,
        remarks TEXT,
        is_archived INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_chem_logs_plant_date ON daily_chemical_logs(plant_id, record_date, is_archived);
      CREATE INDEX IF NOT EXISTS idx_chem_logs_chem ON daily_chemical_logs(plant_id, chemical_name);
      CREATE INDEX IF NOT EXISTS idx_chem_logs_stage ON daily_chemical_logs(plant_id, stage_id);
    `);

    // 2. Module 2: Storage usable capacity, measurement source, forecast settings, and alert history
    addColumnIfMissing(db, 'storage_locations', 'usable_capacity_value', 'REAL');
    addColumnIfMissing(db, 'storage_locations', 'safety_reserve_value', 'REAL');
    addColumnIfMissing(db, 'storage_locations', 'inventory_measurement_source', 'TEXT');

    db.exec(`
      CREATE TABLE IF NOT EXISTS storage_forecast_settings (
        plant_id INTEGER PRIMARY KEY REFERENCES plants(id) ON DELETE CASCADE,
        default_window_days INTEGER NOT NULL DEFAULT 14 CHECK (default_window_days >= 1 AND default_window_days <= 365),
        min_observed_days INTEGER NOT NULL DEFAULT 3 CHECK (min_observed_days >= 1 AND min_observed_days <= 90),
        stale_measurement_days INTEGER NOT NULL DEFAULT 3 CHECK (stale_measurement_days >= 1 AND stale_measurement_days <= 90),
        warning_days_remaining REAL NOT NULL DEFAULT 7 CHECK (warning_days_remaining > 0),
        critical_days_remaining REAL NOT NULL DEFAULT 3 CHECK (critical_days_remaining > 0),
        configured_by TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS storage_forecast_alerts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        plant_id INTEGER NOT NULL REFERENCES plants(id) ON DELETE CASCADE,
        storage_id INTEGER NOT NULL REFERENCES storage_locations(id) ON DELETE CASCADE,
        alert_date TEXT NOT NULL,
        alert_level TEXT NOT NULL, -- normal | warning | critical | immediate_attention | insufficient_data | stale_data
        days_remaining REAL,
        expected_exhaustion_date TEXT,
        current_inventory REAL,
        usable_capacity REAL,
        occupancy_pct REAL,
        avg_net_accumulation_per_day REAL,
        window_days INTEGER NOT NULL,
        recommended_action TEXT NOT NULL,
        acknowledged_by TEXT,
        acknowledged_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_storage_alerts_plant_date ON storage_forecast_alerts(plant_id, storage_id, alert_date);
    `);

    // 3. Module 3: Technology operational capacity, authorisation & equipment availability + Recommendations history
    addColumnIfMissing(db, 'technology_options', 'operating_capacity_value', 'REAL');
    addColumnIfMissing(db, 'technology_options', 'operating_capacity_unit', 'TEXT');
    addColumnIfMissing(db, 'technology_options', 'expected_output_qty_note', 'TEXT');
    addColumnIfMissing(db, 'technology_options', 'dewatering_performance_verified', 'INTEGER NOT NULL DEFAULT 0');
    addColumnIfMissing(db, 'technology_options', 'equipment_availability', "TEXT NOT NULL DEFAULT 'to_be_procured'");
    addColumnIfMissing(db, 'technology_options', 'required_authorisation_status', "TEXT NOT NULL DEFAULT 'pending_verification'");
    addColumnIfMissing(db, 'technology_options', 'authorisation_ref', 'TEXT');
    addColumnIfMissing(db, 'technology_options', 'authorisation_expiry_date', 'TEXT');

    db.exec(`
      CREATE TABLE IF NOT EXISTS handling_recommendations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        plant_id INTEGER NOT NULL REFERENCES plants(id) ON DELETE CASCADE,
        storage_id INTEGER REFERENCES storage_locations(id) ON DELETE SET NULL,
        triggered_by TEXT NOT NULL DEFAULT 'manual_evaluation', -- manual_evaluation | storage_forecast_alert
        forecast_alert_level TEXT,
        estimated_days_remaining REAL,
        situation_summary TEXT NOT NULL,
        recommendation_status TEXT NOT NULL, -- recommended | no_reliable_recommendation | action_not_urgent
        recommended_technology_id INTEGER REFERENCES technology_options(id) ON DELETE SET NULL,
        recommended_tech_name TEXT,
        recommended_reason TEXT NOT NULL,
        screening_results_json TEXT NOT NULL,
        cost_comparison_json TEXT NOT NULL,
        missing_information_json TEXT NOT NULL,
        evidence_sources_json TEXT NOT NULL,
        operator_approval_required INTEGER NOT NULL DEFAULT 1,
        approval_status TEXT NOT NULL DEFAULT 'pending_operator_approval', -- pending_operator_approval | approved_for_implementation | rejected | deferred
        approved_by TEXT,
        approval_date TEXT,
        approval_notes TEXT,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_recommendations_plant ON handling_recommendations(plant_id, created_at);
    `);

    // Backfill default storage forecast settings for all existing plants
    const plants = db.prepare('SELECT id FROM plants').all() as Array<{ id: number }>;
    for (const p of plants) {
      seedDefaultStorageForecastSettingsForPlant(db, p.id, 'Migration 007 Default Baseline');
    }

    // Backfill storage_locations inventory_measurement_source if null
    db.exec(`
      UPDATE storage_locations
      SET inventory_measurement_source = COALESCE(inventory_measurement_source, 'Ledger opening / movement log')
      WHERE inventory_measurement_source IS NULL;
    `);

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}
