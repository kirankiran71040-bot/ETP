import type { DatabaseSync } from 'node:sqlite';

export function applyMigration011(db: DatabaseSync): void {
  const migration = db
    .prepare("SELECT applied_at FROM schema_migrations WHERE version = '002_engineering_corrections'")
    .get() as { applied_at: string } | undefined;
  if (!migration) return;

  db.exec('BEGIN TRANSACTION;');
  try {
    db.prepare(
      `UPDATE sludge_events
       SET density_verification_status = 'unverified',
           density_source_type = 'unspecified'
       WHERE sludge_density_kg_m3 IS NOT NULL
         AND density_source_type = 'measured'
         AND density_verification_status = 'confirmed'
         AND created_at <= ?`
    ).run(migration.applied_at);
    db.exec('COMMIT;');
  } catch (error) {
    db.exec('ROLLBACK;');
    throw error;
  }
}
