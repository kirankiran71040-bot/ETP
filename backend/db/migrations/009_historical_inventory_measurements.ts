import type { DatabaseSync } from 'node:sqlite';

function addColumnIfMissing(db: DatabaseSync, table: string, column: string, definition: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition};`);
  }
}

export function applyMigration009(db: DatabaseSync): void {
  db.exec('BEGIN TRANSACTION;');
  try {
    addColumnIfMissing(db, 'storage_locations', 'opening_stock_measurement_date', 'TEXT');

    db.exec(`
      CREATE TABLE IF NOT EXISTS storage_inventory_measurements (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        plant_id INTEGER NOT NULL REFERENCES plants(id) ON DELETE CASCADE,
        storage_id INTEGER NOT NULL REFERENCES storage_locations(id) ON DELETE CASCADE,
        measurement_date TEXT NOT NULL,
        quantity REAL NOT NULL,
        unit TEXT NOT NULL,
        verification_status TEXT NOT NULL DEFAULT 'confirmed',
        source TEXT NOT NULL,
        measured_by TEXT,
        remarks TEXT,
        created_at TEXT NOT NULL,
        audit_record_id INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_storage_inventory_measurements
        ON storage_inventory_measurements(storage_id, measurement_date);
    `);

    db.exec(`
      INSERT INTO storage_inventory_measurements (
        plant_id, storage_id, measurement_date, quantity, unit,
        verification_status, source, measured_by, remarks, created_at
      )
      SELECT plant_id, id, last_measurement_date, current_inventory, inventory_unit,
             'confirmed', COALESCE(inventory_measurement_source, 'Physical inventory verification'),
             verification_operator, verification_remarks, COALESCE(verified_at, updated_at)
      FROM storage_locations
      WHERE verification_status = 'confirmed'
        AND last_measurement_date IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM storage_inventory_measurements m
          WHERE m.storage_id = storage_locations.id
            AND m.measurement_date = storage_locations.last_measurement_date
        );
    `);
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}
