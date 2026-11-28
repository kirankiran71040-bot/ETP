import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { applyMigration010 } from './migrations/010_chemical_zero_consumption';
import { applyMigration011 } from './migrations/011_unverified_legacy_sludge_density';

test('chemical zero-consumption migration preserves existing logs and permits explicit zero', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('PRAGMA foreign_keys = OFF;');
    db.exec(`
      CREATE TABLE daily_chemical_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        plant_id INTEGER NOT NULL,
        record_date TEXT NOT NULL,
        reporting_period TEXT NOT NULL,
        shift TEXT NOT NULL DEFAULT 'General',
        chemical_id INTEGER,
        chemical_name TEXT NOT NULL,
        chemical_category TEXT NOT NULL,
        purpose TEXT NOT NULL,
        quantity_consumed REAL NOT NULL CHECK (quantity_consumed > 0),
        unit TEXT NOT NULL,
        active_concentration_pct REAL,
        density_kg_m3 REAL,
        density_verification_status TEXT NOT NULL DEFAULT 'not_applicable',
        density_source_ref TEXT,
        stock_opening_qty REAL,
        stock_closing_qty REAL,
        stock_unit TEXT,
        wastewater_record_id INTEGER,
        wastewater_treated REAL,
        wastewater_unit TEXT,
        stage_id INTEGER,
        stage_name TEXT,
        stream_id INTEGER,
        operator_name TEXT NOT NULL,
        measurement_source TEXT NOT NULL DEFAULT 'manual_entry',
        unit_price_inr REAL,
        price_unit TEXT,
        total_cost_inr REAL,
        remarks TEXT,
        is_archived INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      INSERT INTO daily_chemical_logs (
        id, plant_id, record_date, reporting_period, chemical_name, chemical_category,
        purpose, quantity_consumed, unit, operator_name, created_at, updated_at
      ) VALUES (7, 1, '2026-11-10', '2026-11-10', 'PAC', 'coagulants',
                'Treatment', 12.5, 'kg', 'Operator', '2026-11-10T00:00:00Z', '2026-11-10T00:00:00Z');
    `);

    applyMigration010(db);

    const preserved = db
      .prepare('SELECT id, quantity_consumed FROM daily_chemical_logs WHERE id = 7')
      .get() as { id: number; quantity_consumed: number };
    assert.equal(preserved.id, 7);
    assert.equal(preserved.quantity_consumed, 12.5);

    db.prepare(
      `INSERT INTO daily_chemical_logs (
        plant_id, record_date, reporting_period, chemical_name, chemical_category,
        purpose, quantity_consumed, unit, operator_name, created_at, updated_at
      ) VALUES (1, '2026-11-11', '2026-11-11', 'PAC', 'coagulants',
                'No consumption recorded', 0, 'kg', 'Operator', '2026-11-11T00:00:00Z', '2026-11-11T00:00:00Z')`
    ).run();
    assert.equal(
      (db.prepare('SELECT quantity_consumed FROM daily_chemical_logs ORDER BY id DESC LIMIT 1').get() as {
        quantity_consumed: number;
      }).quantity_consumed,
      0
    );
  } finally {
    db.close();
  }
});

test('legacy sludge densities inferred by migration 002 are marked unverified without deleting values', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`
      CREATE TABLE schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL);
      CREATE TABLE sludge_events (
        id INTEGER PRIMARY KEY,
        sludge_density_kg_m3 REAL,
        density_verification_status TEXT,
        density_source_type TEXT,
        created_at TEXT NOT NULL
      );
      INSERT INTO schema_migrations VALUES ('002_engineering_corrections', '2026-11-01T00:00:00Z');
      INSERT INTO sludge_events VALUES
        (1, 1030, 'confirmed', 'measured', '2026-10-31T12:00:00Z'),
        (2, 1040, 'confirmed', 'measured', '2026-11-02T12:00:00Z');
    `);

    applyMigration011(db);

    const legacy = db.prepare('SELECT * FROM sludge_events WHERE id = 1').get() as Record<string, unknown>;
    const current = db.prepare('SELECT * FROM sludge_events WHERE id = 2').get() as Record<string, unknown>;
    assert.equal(legacy.sludge_density_kg_m3, 1030);
    assert.equal(legacy.density_source_type, 'unspecified');
    assert.equal(legacy.density_verification_status, 'unverified');
    assert.equal(current.density_source_type, 'measured');
    assert.equal(current.density_verification_status, 'confirmed');
  } finally {
    db.close();
  }
});
