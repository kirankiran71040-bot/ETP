import type { DatabaseSync } from 'node:sqlite';

function addColumnIfMissing(db: DatabaseSync, table: string, column: string, definition: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition};`);
  }
}

export function applyMigration006(db: DatabaseSync): void {
  db.exec('BEGIN TRANSACTION;');
  try {
    // 1. Transporter & Disposal Destination issue_date and expiry_date (keeping validity_date synced)
    addColumnIfMissing(db, 'transporters', 'issue_date', 'TEXT');
    addColumnIfMissing(db, 'transporters', 'expiry_date', 'TEXT');
    db.exec(`
      UPDATE transporters
      SET expiry_date = validity_date
      WHERE expiry_date IS NULL AND validity_date IS NOT NULL;
    `);

    addColumnIfMissing(db, 'disposal_destinations', 'issue_date', 'TEXT');
    addColumnIfMissing(db, 'disposal_destinations', 'expiry_date', 'TEXT');
    db.exec(`
      UPDATE disposal_destinations
      SET expiry_date = validity_date
      WHERE expiry_date IS NULL AND validity_date IS NOT NULL;
    `);

    // 2. Plant-specific regulatory applicability links (waste classification, consent doc, disposal route, legal reference)
    addColumnIfMissing(
      db,
      'regulatory_applicability_rules',
      'waste_classification_id',
      'INTEGER REFERENCES waste_classifications(id) ON DELETE SET NULL'
    );
    addColumnIfMissing(
      db,
      'regulatory_applicability_rules',
      'consent_doc_id',
      'INTEGER REFERENCES consent_documents(id) ON DELETE SET NULL'
    );
    addColumnIfMissing(
      db,
      'regulatory_applicability_rules',
      'disposal_route',
      "TEXT NOT NULL DEFAULT 'any'"
    );
    addColumnIfMissing(
      db,
      'regulatory_applicability_rules',
      'regulatory_reference_id',
      'INTEGER REFERENCES regulatory_references(id) ON DELETE SET NULL'
    );

    // Backfill supporting legal reference link for existing RULE_8_STORAGE_LIMIT rows where G.S.R. 177(E) exists
    const gsr177Ref = db
      .prepare("SELECT id FROM regulatory_references WHERE ref_code = 'IN-HWM-2024-GSR177'")
      .get() as { id: number } | undefined;
    if (gsr177Ref) {
      db.prepare(
        `UPDATE regulatory_applicability_rules
         SET regulatory_reference_id = ?
         WHERE regulatory_reference_id IS NULL AND (source_instrument LIKE '%177(E)%' OR rule_code = 'RULE_8_STORAGE_LIMIT')`
      ).run(gsr177Ref.id);
    }

    // Link existing plant rules without waste_classification_id to that plant's primary waste classification if available
    const rulesMissingClass = db
      .prepare('SELECT id, plant_id FROM regulatory_applicability_rules WHERE waste_classification_id IS NULL')
      .all() as Array<{ id: number; plant_id: number }>;
    for (const r of rulesMissingClass) {
      const wc = db
        .prepare('SELECT id FROM waste_classifications WHERE plant_id = ? ORDER BY id ASC LIMIT 1')
        .get(r.plant_id) as { id: number } | undefined;
      if (wc) {
        db.prepare('UPDATE regulatory_applicability_rules SET waste_classification_id = ? WHERE id = ?').run(wc.id, r.id);
      }
    }

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}
