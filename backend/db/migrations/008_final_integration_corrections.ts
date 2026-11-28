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

export function applyMigration008(db: DatabaseSync): void {
  db.exec('BEGIN TRANSACTION;');
  try {
    // Part 1: Plant configured timezone for reporting date accuracy
    addColumnIfMissing(db, 'plants', 'timezone', "TEXT NOT NULL DEFAULT 'Asia/Kolkata'");

    // Part 2: Auditable physical inventory verification fields on storage_locations
    addColumnIfMissing(db, 'storage_locations', 'verification_operator', 'TEXT');
    addColumnIfMissing(db, 'storage_locations', 'verification_remarks', 'TEXT');
    addColumnIfMissing(db, 'storage_locations', 'verified_at', 'TEXT');

    // Part 6: Linked stream/batch & triggering storage provenance on handling_recommendations
    addColumnIfMissing(db, 'handling_recommendations', 'involved_streams_json', 'TEXT');
    addColumnIfMissing(db, 'handling_recommendations', 'triggering_storage_json', 'TEXT');

    // Part 4: Dedicated Chemical Inventory Reconciliation ledger
    db.exec(`
      CREATE TABLE IF NOT EXISTS chemical_inventory_reconciliations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        plant_id INTEGER NOT NULL REFERENCES plants(id) ON DELETE CASCADE,
        reconciliation_date TEXT NOT NULL,
        period_start TEXT NOT NULL,
        period_end TEXT NOT NULL,
        chemical_id INTEGER REFERENCES chemical_catalog(id) ON DELETE SET NULL,
        chemical_name TEXT NOT NULL,
        chemical_category TEXT NOT NULL,
        opening_stock_qty REAL CHECK (opening_stock_qty IS NULL OR opening_stock_qty >= 0),
        receipts_qty REAL CHECK (receipts_qty IS NULL OR receipts_qty >= 0),
        closing_stock_qty REAL CHECK (closing_stock_qty IS NULL OR closing_stock_qty >= 0),
        stock_unit TEXT NOT NULL,
        density_kg_m3 REAL CHECK (density_kg_m3 IS NULL OR density_kg_m3 > 0),
        density_verification_status TEXT NOT NULL DEFAULT 'not_applicable',
        density_source_ref TEXT,
        calculated_consumption_qty REAL,
        manual_consumption_qty REAL,
        consumption_unit TEXT,
        discrepancy_qty REAL,
        discrepancy_pct REAL,
        reconciliation_status TEXT NOT NULL, -- matched | discrepancy_review_required | unavailable_missing_stock | unavailable_unit_mismatch
        verification_status TEXT NOT NULL DEFAULT 'pending_review', -- pending_review | verified | adjusted
        operator_name TEXT NOT NULL,
        operator_remarks TEXT,
        verified_by TEXT,
        verified_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_chem_recon_plant_date
        ON chemical_inventory_reconciliations(plant_id, reconciliation_date, chemical_name);
    `);

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}
