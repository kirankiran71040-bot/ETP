import type { DatabaseSync } from 'node:sqlite';

function hasColumn(db: DatabaseSync, table: string, column: string): boolean {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return rows.some((r) => r.name === column);
}

function addColumnIfMissing(db: DatabaseSync, table: string, column: string, definition: string): void {
  if (!hasColumn(db, table, column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition};`);
  }
}

export function seedDefaultDisposalEvidenceRequirementsForPlant(
  db: DatabaseSync,
  plantId: number,
  configuredBy = 'Environmental Compliance Officer'
): void {
  const now = new Date().toISOString();
  const stmt = db.prepare(
    `INSERT OR IGNORE INTO disposal_evidence_requirements (
      plant_id, rule_code, rule_name, waste_classification_status, disposal_route,
      legal_requirement_ref, plant_authorisation_ref, destination_requirement_note,
      required_evidence_types_json, require_verified_transporter, require_verified_destination,
      require_attachment_or_doc_ref, is_active, configured_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?, ?)`
  );

  stmt.run(
    plantId,
    'EVD-HAZ-TSDF',
    'Hazardous Waste Dispatch to Authorised TSDF',
    'verified_hazardous',
    'TSDF',
    'HWM Rules 2016 Rule 18/19 (Form 10 Manifest) & Rule 4',
    'Plant KSPCB CCA / Hazardous Waste Authorisation',
    'Authorised TSDF weighment slip, Form 10 manifest, and verified disposal certificate required.',
    JSON.stringify(['receipt_weighment', 'form_10_manifest', 'disposal_certificate']),
    1,
    1,
    configuredBy,
    now,
    now
  );

  stmt.run(
    plantId,
    'EVD-HAZ-COPROC',
    'Hazardous Waste Dispatch for Authorised Co-Processing',
    'verified_hazardous',
    'Co-processing',
    'HWM Rules 2016 Rule 9 & Rule 18/19 (Form 10 Manifest)',
    'Plant KSPCB CCA / Co-processing Authorisation',
    'Authorised cement kiln / co-processor weighment, Form 10 manifest, and utilisation certificate required.',
    JSON.stringify(['receipt_weighment', 'form_10_manifest', 'utilisation_certificate']),
    1,
    1,
    configuredBy,
    now,
    now
  );

  stmt.run(
    plantId,
    'EVD-ANY-TSDF',
    'Sludge Dispatch to Authorised TSDF (Classification Unconfirmed / Non-Hazardous)',
    'any',
    'TSDF',
    'KSPCB CTO / Consent Conditions & HWM Verification Trail',
    'Plant KSPCB CTO / CCA Condition',
    'Verified TSDF weighbridge receipt and verified final disposal certificate required prior to closure.',
    JSON.stringify(['receipt_weighment', 'disposal_certificate']),
    0,
    1,
    configuredBy,
    now,
    now
  );

  stmt.run(
    plantId,
    'EVD-ANY-COPROC',
    'Sludge Dispatch for Co-Processing',
    'any',
    'Co-processing',
    'CPCB Co-processing Guidelines / Plant Consent',
    'Plant KSPCB CTO / Co-processing Permission',
    'Verified receiver weighment receipt and verified co-processing utilisation certificate required.',
    JSON.stringify(['receipt_weighment', 'utilisation_certificate']),
    0,
    1,
    configuredBy,
    now,
    now
  );

  stmt.run(
    plantId,
    'EVD-ANY-COMPOST',
    'Organic Sludge Dispatch for Authorised Composting',
    'any',
    'Composting',
    'Solid Waste / Organic Manure Quality & KSPCB Consent',
    'Plant KSPCB CTO / Bio-Composting Approval',
    'Verified compost facility weighment receipt and verified composting utilisation certificate required.',
    JSON.stringify(['receipt_weighment', 'utilisation_certificate']),
    0,
    1,
    configuredBy,
    now,
    now
  );

  stmt.run(
    plantId,
    'EVD-ANY-RECYCLER',
    'Sludge Dispatch to Authorised Recycler',
    'any',
    'Authorised_Recycler',
    'HWM Rules 2016 / KSPCB Recycler Passbook & Authorisation',
    'Plant Consent & Receiver Authorisation Verification',
    'Verified recycler weighment receipt and verified recycling utilisation certificate required.',
    JSON.stringify(['receipt_weighment', 'utilisation_certificate']),
    0,
    1,
    configuredBy,
    now,
    now
  );

  stmt.run(
    plantId,
    'EVD-ANY-OTHER',
    'Other Authorised Sludge Disposal / Utilisation Route',
    'any',
    'Other',
    'Plant-Specific KSPCB CTO / Legal Authorisation',
    'Plant KSPCB CTO Condition',
    'Verified destination weighment receipt and verified disposal/utilisation certificate required.',
    JSON.stringify(['receipt_weighment', 'disposal_certificate']),
    0,
    1,
    configuredBy,
    now,
    now
  );
}

export function applyMigration005(db: DatabaseSync): void {
  const now = new Date().toISOString();

  db.exec('BEGIN TRANSACTION;');
  try {
    // 1. Explicit equal-flow justification & source on daily wastewater records
    addColumnIfMissing(db, 'daily_wastewater_records', 'equal_flow_reason', 'TEXT');
    addColumnIfMissing(db, 'daily_wastewater_records', 'equal_flow_source', 'TEXT');

    // 2. Complete TS override scope, exception & approval tracking
    addColumnIfMissing(db, 'generation_ts_overrides', 'override_scope', "TEXT NOT NULL DEFAULT 'stream'");
    addColumnIfMissing(db, 'generation_ts_overrides', 'approved_by', 'TEXT');
    addColumnIfMissing(db, 'generation_ts_overrides', 'is_exception', 'INTEGER NOT NULL DEFAULT 0');
    addColumnIfMissing(db, 'generation_ts_overrides', 'exception_type', 'TEXT');
    addColumnIfMissing(db, 'generation_ts_overrides', 'explicit_applicability_note', 'TEXT');
    addColumnIfMissing(db, 'generation_ts_overrides', 'applicable_stream_ids_json', 'TEXT');

    // 3. Separated-liquid mass & explicit density fields (removing implicit 1 kg/L)
    addColumnIfMissing(db, 'handling_process_stages', 'separated_liquid_mass_kg', 'REAL');
    addColumnIfMissing(db, 'handling_process_stages', 'separated_liquid_density_kg_m3', 'REAL');
    addColumnIfMissing(db, 'handling_process_stages', 'separated_liquid_density_source_type', 'TEXT');
    addColumnIfMissing(db, 'handling_process_stages', 'separated_liquid_density_source_ref', 'TEXT');

    // 4. Documented batch adjustment date column + backfill
    addColumnIfMissing(db, 'batch_volume_adjustments', 'adjustment_date', 'TEXT');
    db.exec(`
      UPDATE batch_volume_adjustments
      SET adjustment_date = substr(created_at, 1, 10)
      WHERE adjustment_date IS NULL;
    `);

    // 5. Regulatory Gazette separate metadata fields & corrected G.S.R. 177(E), 438(E), 636(E)
    addColumnIfMissing(db, 'regulatory_references', 'publication_date', 'TEXT');
    addColumnIfMissing(db, 'regulatory_references', 'official_gazette_details', 'TEXT');
    db.exec(`
      UPDATE regulatory_references
      SET publication_date = issue_date
      WHERE publication_date IS NULL;
    `);

    const updReg = db.prepare(
      `UPDATE regulatory_references
       SET title = ?,
           authority = ?,
           notification_number = ?,
           issue_date = ?,
           publication_date = ?,
           effective_date = ?,
           official_gazette_details = ?,
           clause_summary = ?,
           applicability_note = ?,
           source_url = ?
       WHERE ref_code = ?`
    );

    updReg.run(
      'Hazardous and Other Wastes (Management and Transboundary Movement) Amendment Rules, 2024',
      'MoEFCC / Gazette of India',
      'G.S.R. 177(E)',
      '2024-03-12',
      '2024-03-12',
      '2024-03-12',
      'Gazette of India Extraordinary, Part II, Section 3, Sub-section (i), G.S.R. 177(E), published 12 March 2024 (CPCB EPR floor/ceiling price powers effective 1 April 2024)',
      'Defines and regulates domestic hazardous-waste deposition centers (SPCB authorisation, Form 3 & Form 4), extends Rule 8(1) small-generator storage periods (180 days for 5-10 TPA; 365 days for <5 TPA), clarifies Form 2 sporadic vs. routine waste entries, and amends Schedule III (Part B) & Schedule VI import rules for polysiloxanes / post-industrial polyethylene.',
      'Applies to Rule 8(1) storage limits where small-generator thresholds and SPCB consent conditions are met; does NOT represent the complete used-oil EPR framework (used-oil EPR was introduced via G.S.R. 677(E), 2023).',
      'https://egazette.gov.in/',
      'IN-HWM-2024-GSR177'
    );

    updReg.run(
      'Hazardous and Other Wastes (Management and Transboundary Movement) Second Amendment Rules, 2025',
      'MoEFCC / Gazette of India',
      'G.S.R. 438(E)',
      '2025-07-01',
      '2025-07-01',
      '2026-04-01',
      'Gazette of India Extraordinary, Part II, Section 3, Sub-section (i), G.S.R. 438(E), published 1 July 2025, effective 1 April 2026',
      'Inserts Chapter VIII (Extended Producer Responsibility for Scrap of Non-Ferrous Metals) and Schedules X-XIII establishing CPCB-portal EPR registration, collection/recycling targets, and certificate trading for aluminium, copper, zinc, and their alloys across 18 product categories.',
      'Applies only to producers, recyclers, refurbishers, collection agents, and bulk consumers of non-ferrous metal scrap; NOT contaminated-sites remediation rules and NOT applicable to organic/biological food-processing ETP sludge.',
      'https://egazette.gov.in/',
      'IN-HWM-2025-GSR438'
    );

    updReg.run(
      'Hazardous and Other Wastes (Management and Transboundary Movement) Amendment Rules, 2026',
      'MoEFCC / Gazette of India',
      'G.S.R. 636(E)',
      '2026-07-16',
      '2026-07-16',
      '2026-07-16',
      'Gazette of India Extraordinary, Part II, Section 3, Sub-section (i), G.S.R. 636(E), published & effective 16 July 2026',
      'Amends Schedule I of the HWM Rules, 2016 under Serial No. 16 (Production of caustic soda and chlorine) by omitting entry "16.3 Brine sludge" from column (3).',
      'Strictly narrow chlor-alkali Schedule I entry 16.3 omission (brine sludge); MUST NOT be interpreted as a general industrial sludge exemption or applied to chicken/food-processing ETP sludge (Provit Foods).',
      'https://egazette.gov.in/',
      'IN-HWM-2026-GSR636'
    );

    // 6. Configurable disposal evidence requirements & document references
    addColumnIfMissing(db, 'disposal_evidence', 'document_ref', 'TEXT');

    db.exec(`
      CREATE TABLE IF NOT EXISTS disposal_evidence_requirements (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        plant_id INTEGER NOT NULL REFERENCES plants(id) ON DELETE CASCADE,
        rule_code TEXT NOT NULL,
        rule_name TEXT NOT NULL,
        waste_classification_status TEXT NOT NULL DEFAULT 'any',
        disposal_route TEXT NOT NULL DEFAULT 'any',
        legal_requirement_ref TEXT NOT NULL,
        plant_authorisation_ref TEXT,
        destination_requirement_note TEXT,
        required_evidence_types_json TEXT NOT NULL,
        require_verified_transporter INTEGER NOT NULL DEFAULT 0,
        require_verified_destination INTEGER NOT NULL DEFAULT 1,
        require_attachment_or_doc_ref INTEGER NOT NULL DEFAULT 1,
        is_active INTEGER NOT NULL DEFAULT 1,
        configured_by TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(plant_id, rule_code)
      );
      CREATE INDEX IF NOT EXISTS idx_disposal_ev_req_plant
        ON disposal_evidence_requirements(plant_id, disposal_route, waste_classification_status, is_active);
    `);

    const plants = db.prepare('SELECT id FROM plants').all() as Array<{ id: number }>;
    for (const p of plants) {
      seedDefaultDisposalEvidenceRequirementsForPlant(db, p.id, 'Environmental Compliance Officer');
    }

    // 7. Technology comparison evidence provenance & verification tracking
    addColumnIfMissing(db, 'technology_options', 'technical_assessment_source', 'TEXT');
    addColumnIfMissing(db, 'technology_options', 'environmental_assessment_source', 'TEXT');
    addColumnIfMissing(db, 'technology_options', 'operational_assessment_source', 'TEXT');
    addColumnIfMissing(db, 'technology_options', 'assessor_name', 'TEXT');
    addColumnIfMissing(db, 'technology_options', 'assessment_date', 'TEXT');
    addColumnIfMissing(db, 'technology_options', 'score_verification_status', "TEXT NOT NULL DEFAULT 'pending_verification'");
    addColumnIfMissing(db, 'technology_options', 'verified_by', 'TEXT');
    addColumnIfMissing(db, 'technology_options', 'verified_at', 'TEXT');

    addColumnIfMissing(db, 'technology_quotations', 'capex_evidence_source', 'TEXT');
    addColumnIfMissing(db, 'technology_quotations', 'verification_status', "TEXT NOT NULL DEFAULT 'pending_verification'");
    addColumnIfMissing(db, 'technology_quotations', 'verified_by', 'TEXT');
    addColumnIfMissing(db, 'technology_quotations', 'verified_at', 'TEXT');

    addColumnIfMissing(db, 'technology_operating_costs', 'opex_evidence_source', 'TEXT');
    addColumnIfMissing(db, 'technology_operating_costs', 'verification_status', "TEXT NOT NULL DEFAULT 'pending_verification'");
    addColumnIfMissing(db, 'technology_operating_costs', 'verified_by', 'TEXT');
    addColumnIfMissing(db, 'technology_operating_costs', 'verified_at', 'TEXT');

    // 8. Configurable TS sample validity rules
    const settingsStmt = db.prepare(
      'INSERT OR IGNORE INTO app_settings (key, value, description, updated_at) VALUES (?, ?, ?, ?)'
    );
    settingsStmt.run(
      'ts_sample_validity_days',
      '7',
      'Maximum allowed age in days for a laboratory Total Solids (TS%) sample before requiring a fresh lab test or approved older-sample exception',
      now
    );
    settingsStmt.run(
      'ts_expired_sample_mode',
      'provisional',
      'How expired TS samples without an approved exception are treated: provisional or unavailable',
      now
    );

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}
