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

export function applyMigration002(db: DatabaseSync): void {
  const now = new Date().toISOString();

  db.exec('BEGIN TRANSACTION;');
  try {
    // 1. Sample & lab result invalidation / superseding lifecycle
    addColumnIfMissing(db, 'laboratory_samples', 'is_invalidated', 'INTEGER NOT NULL DEFAULT 0');
    addColumnIfMissing(db, 'laboratory_samples', 'superseded_by_sample_id', 'INTEGER REFERENCES laboratory_samples(id) ON DELETE SET NULL');
    addColumnIfMissing(db, 'laboratory_samples', 'invalidation_reason', 'TEXT');

    addColumnIfMissing(db, 'laboratory_results', 'is_invalidated', 'INTEGER NOT NULL DEFAULT 0');
    addColumnIfMissing(db, 'laboratory_results', 'superseded_by_result_id', 'INTEGER REFERENCES laboratory_results(id) ON DELETE SET NULL');
    addColumnIfMissing(db, 'laboratory_results', 'invalidation_reason', 'TEXT');

    // 2. Explicit auditable TS override table for generation dry-solids calculations
    db.exec(`
      CREATE TABLE IF NOT EXISTS generation_ts_overrides (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        plant_id INTEGER NOT NULL REFERENCES plants(id) ON DELETE CASCADE,
        reporting_period TEXT NOT NULL,
        stream_id INTEGER REFERENCES sludge_streams(id) ON DELETE CASCADE,
        lab_result_id INTEGER NOT NULL REFERENCES laboratory_results(id) ON DELETE CASCADE,
        sample_id INTEGER NOT NULL REFERENCES laboratory_samples(id) ON DELETE CASCADE,
        reason TEXT NOT NULL,
        overridden_by TEXT NOT NULL,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_gen_ts_override_lookup
        ON generation_ts_overrides(plant_id, reporting_period, stream_id, is_active);
    `);

    // 3. Wastewater Option B (mass + explicit density) & TSS explicit equal-flow flag
    addColumnIfMissing(db, 'daily_wastewater_records', 'assume_equal_flow', 'INTEGER NOT NULL DEFAULT 0');
    addColumnIfMissing(db, 'daily_wastewater_records', 'wastewater_mass_kg', 'REAL');

    // 4. Sludge density provenance & approved assumption support
    addColumnIfMissing(db, 'sludge_events', 'density_verification_status', "TEXT NOT NULL DEFAULT 'unverified'");
    addColumnIfMissing(db, 'sludge_events', 'density_source_type', "TEXT NOT NULL DEFAULT 'unspecified'");
    addColumnIfMissing(db, 'sludge_events', 'density_unit', "TEXT NOT NULL DEFAULT 'kg/m3'");
    addColumnIfMissing(db, 'sludge_events', 'density_assumption_source', 'TEXT');

    db.exec(`
      CREATE TABLE IF NOT EXISTS sludge_density_assumptions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        plant_id INTEGER NOT NULL REFERENCES plants(id) ON DELETE CASCADE,
        stream_id INTEGER NOT NULL REFERENCES sludge_streams(id) ON DELETE CASCADE,
        density_kg_m3 REAL NOT NULL CHECK (density_kg_m3 > 0),
        density_unit TEXT NOT NULL DEFAULT 'kg/m3',
        source_type TEXT NOT NULL DEFAULT 'approved_assumption',
        source_reference TEXT NOT NULL,
        approved_by TEXT NOT NULL,
        effective_from TEXT NOT NULL,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      );
    `);

    // 5. Batch continuity, separated liquid TS%, adjustments, and batch splits
    addColumnIfMissing(db, 'handling_process_stages', 'separated_liquid_ts_pct', 'REAL');
    addColumnIfMissing(db, 'handling_process_stages', 'continuity_status', "TEXT NOT NULL DEFAULT 'validated'");
    addColumnIfMissing(db, 'handling_process_stages', 'continuity_override_reason', 'TEXT');

    db.exec(`
      CREATE TABLE IF NOT EXISTS batch_volume_adjustments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        batch_id INTEGER NOT NULL REFERENCES handling_batches(id) ON DELETE CASCADE,
        after_stage_order INTEGER NOT NULL DEFAULT 0,
        adjustment_type TEXT NOT NULL, -- adjustment | addition | mixing | measurement_correction
        delta_volume_l REAL NOT NULL,
        reason TEXT NOT NULL,
        operator_name TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS batch_splits (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        parent_batch_id INTEGER NOT NULL REFERENCES handling_batches(id) ON DELETE CASCADE,
        child_batch_id INTEGER NOT NULL REFERENCES handling_batches(id) ON DELETE CASCADE,
        split_volume_l REAL NOT NULL CHECK (split_volume_l > 0),
        split_date TEXT NOT NULL,
        reason TEXT NOT NULL,
        operator_name TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `);

    // 6. Controlled disposal closure & state history
    addColumnIfMissing(db, 'dispatches', 'discrepancy_tolerance_pct', 'REAL NOT NULL DEFAULT 1.0');
    addColumnIfMissing(db, 'dispatches', 'discrepancy_resolution_reason', 'TEXT');
    addColumnIfMissing(db, 'dispatches', 'discrepancy_resolved_by', 'TEXT');
    addColumnIfMissing(db, 'dispatches', 'discrepancy_resolved_at', 'TEXT');

    addColumnIfMissing(db, 'disposal_evidence', 'verification_status', "TEXT NOT NULL DEFAULT 'submitted'");
    addColumnIfMissing(db, 'disposal_evidence', 'verified_at', 'TEXT');
    addColumnIfMissing(db, 'disposal_evidence', 'verification_notes', 'TEXT');

    db.exec(`
      CREATE TABLE IF NOT EXISTS dispatch_status_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        dispatch_id INTEGER NOT NULL REFERENCES dispatches(id) ON DELETE CASCADE,
        from_status TEXT,
        to_status TEXT NOT NULL,
        changed_by TEXT NOT NULL,
        reason TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_dispatch_history ON dispatch_status_history(dispatch_id, id);
    `);

    // 7. Technology multi-criteria comparison metadata
    addColumnIfMissing(db, 'technology_comparisons', 'comparison_status', "TEXT NOT NULL DEFAULT 'data_incomplete'");
    addColumnIfMissing(db, 'technology_comparisons', 'scoring_method', "TEXT NOT NULL DEFAULT 'weighted_min_max_v1'");
    addColumnIfMissing(db, 'technology_options', 'technical_feasibility_score', 'REAL');
    addColumnIfMissing(db, 'technology_options', 'environmental_compliance_score', 'REAL');
    addColumnIfMissing(db, 'technology_options', 'operational_suitability_score', 'REAL');
    addColumnIfMissing(db, 'technology_operating_costs', 'payback_period_years', 'REAL');

    // 8. Configurable troubleshooting thresholds
    db.exec(`
      CREATE TABLE IF NOT EXISTS troubleshooting_thresholds (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        plant_id INTEGER NOT NULL REFERENCES plants(id) ON DELETE CASCADE,
        stream_id INTEGER REFERENCES sludge_streams(id) ON DELETE SET NULL,
        stage TEXT NOT NULL,
        parameter_code TEXT NOT NULL,
        parameter_name TEXT NOT NULL,
        unit TEXT NOT NULL,
        lower_limit REAL,
        upper_limit REAL,
        severity TEXT NOT NULL DEFAULT 'warning',
        source_justification TEXT NOT NULL,
        effective_date TEXT NOT NULL,
        configured_by TEXT NOT NULL,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_thresholds_plant_param
        ON troubleshooting_thresholds(plant_id, parameter_code, is_active);
    `);

    // 9. Configurable plant regulatory applicability & storage rules
    db.exec(`
      CREATE TABLE IF NOT EXISTS regulatory_applicability_rules (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        plant_id INTEGER NOT NULL REFERENCES plants(id) ON DELETE CASCADE,
        rule_code TEXT NOT NULL,
        rule_title TEXT NOT NULL,
        annual_generation_band TEXT,
        storage_limit_days INTEGER,
        requires_form_10 INTEGER NOT NULL DEFAULT 0,
        applicability_status TEXT NOT NULL DEFAULT 'pending_verification',
        source_instrument TEXT NOT NULL,
        basis_note TEXT NOT NULL,
        configured_by TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(plant_id, rule_code)
      );
    `);

    // 10. Audit log entity associations & application-level append-only trigger
    addColumnIfMissing(db, 'audit_logs', 'related_batch_id', 'INTEGER');
    addColumnIfMissing(db, 'audit_logs', 'related_dispatch_id', 'INTEGER');

    db.exec(`
      CREATE TRIGGER IF NOT EXISTS trg_audit_logs_no_update
      BEFORE UPDATE ON audit_logs
      BEGIN
        SELECT RAISE(ABORT, 'Audit logs are append-only in application storage and cannot be updated.');
      END;
      CREATE TRIGGER IF NOT EXISTS trg_audit_logs_no_delete
      BEFORE DELETE ON audit_logs
      BEGIN
        SELECT RAISE(ABORT, 'Audit logs are append-only in application storage and cannot be deleted.');
      END;
    `);

    // 11. Default application settings for volume tolerance & dispatch tolerance
    const settingsStmt = db.prepare(
      'INSERT OR IGNORE INTO app_settings (key, value, description, updated_at) VALUES (?, ?, ?, ?)'
    );
    settingsStmt.run('batch_continuity_tolerance_pct', '1.0', 'Maximum allowed % discrepancy between sequential batch stages without an adjustment record', now);
    settingsStmt.run('dispatch_weight_tolerance_pct', '1.0', 'Maximum allowed % weight discrepancy between dispatched and received sludge before triggering discrepancy review', now);

    // 12. Update existing regulatory_references rows if already seeded with corrected Gazette facts
    const updRef = db.prepare(
      `UPDATE regulatory_references
       SET title = ?, issue_date = ?, effective_date = ?, clause_summary = ?, applicability_note = ?
       WHERE ref_code = ?`
    );
    updRef.run(
      'Hazardous and Other Wastes (Management and Transboundary Movement) Amendment Rules, 2024',
      '2024-03-12',
      '2024-03-12',
      'Defines and regulates domestic hazardous-waste deposition centers (SPCB authorisation, Form 3 & Form 4), extends Rule 8(1) small-generator storage periods (180 days for 5-10 TPA; 365 days for <5 TPA), clarifies Form 2 sporadic vs. routine waste entries, and amends Schedule III (Part B) & Schedule VI import rules for polysiloxanes / post-industrial polyethylene.',
      'Applies to Rule 8(1) storage limits where small-generator thresholds and SPCB consent conditions are met; does NOT represent the complete used-oil EPR framework (used-oil EPR was introduced via G.S.R. 677(E), 2023).',
      'IN-HWM-2024-GSR177'
    );
    updRef.run(
      'Hazardous and Other Wastes (Management and Transboundary Movement) Second Amendment Rules, 2025',
      '2025-07-01',
      '2026-04-01',
      'Inserts Chapter VIII (Extended Producer Responsibility for Scrap of Non-Ferrous Metals) and Schedules X-XIII establishing CPCB-portal EPR registration, collection/recycling targets, and certificate trading for aluminium, copper, zinc, and their alloys across 18 product categories.',
      'Applies only to producers, recyclers, refurbishers, collection agents, and bulk consumers of non-ferrous metal scrap; NOT contaminated-sites remediation rules and NOT applicable to organic/biological food-processing ETP sludge.',
      'IN-HWM-2025-GSR438'
    );
    updRef.run(
      'Hazardous and Other Wastes (Management and Transboundary Movement) Amendment Rules, 2026',
      '2026-07-16',
      '2026-07-16',
      'Amends Schedule I of the HWM Rules, 2016 under Serial No. 16 (Production of caustic soda and chlorine) by omitting entry "16.3 Brine sludge" from column (3).',
      'Strictly narrow chlor-alkali Schedule I entry 16.3 omission (brine sludge); MUST NOT be interpreted as a general industrial sludge exemption or applied to chicken/food-processing ETP sludge (Provit Foods).',
      'IN-HWM-2026-GSR636'
    );

    // 13. Backfill configurable thresholds & regulatory rules for existing plants lacking them
    const plants = db.prepare('SELECT id FROM plants').all() as Array<{ id: number }>;
    for (const p of plants) {
      const thCnt = db
        .prepare('SELECT COUNT(*) as cnt FROM troubleshooting_thresholds WHERE plant_id = ?')
        .get(p.id) as { cnt: number };
      if (thCnt.cnt === 0) {
        const thIns = db.prepare(
          `INSERT INTO troubleshooting_thresholds (
            plant_id, stream_id, stage, parameter_code, parameter_name, unit,
            lower_limit, upper_limit, severity, source_justification, effective_date, configured_by, is_active, created_at, updated_at
          ) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
        );
        thIns.run(
          p.id, 'thickening', 'settling_increase_delta', 'Comparable-duration settled volume increase', 'mL/L',
          null, 100, 'warning', 'Baseline engineering alert threshold (configurable per plant/stream)', '2026-11-01', 'ETP Engineering Baseline', now, now
        );
        thIns.run(
          p.id, 'dewatering', 'cake_moisture_high_pct', 'Filter-cake moisture upper limit', '%',
          null, 80, 'warning', 'Baseline dewatering performance threshold (configurable per equipment/stream)', '2026-11-01', 'ETP Engineering Baseline', now, now
        );
        thIns.run(
          p.id, 'drying', 'drying_min_drop_pct', 'Minimum expected drying moisture drop per stage', '%',
          2, null, 'warning', 'Baseline drying bed/dryer progress threshold (configurable per plant climate/bed)', '2026-11-01', 'ETP Engineering Baseline', now, now
        );
      }

      const regCnt = db
        .prepare('SELECT COUNT(*) as cnt FROM regulatory_applicability_rules WHERE plant_id = ?')
        .get(p.id) as { cnt: number };
      if (regCnt.cnt === 0) {
        const regIns = db.prepare(
          `INSERT INTO regulatory_applicability_rules (
            plant_id, rule_code, rule_title, annual_generation_band, storage_limit_days,
            requires_form_10, applicability_status, source_instrument, basis_note, configured_by, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        regIns.run(
          p.id,
          'RULE_8_STORAGE_LIMIT',
          'Hazardous Waste Storage Period Limit (Rule 8(1) / HWM 2016 as amended by G.S.R. 177(E))',
          'Pending verified annual hazardous waste tonnage & KSPCB CCA check',
          90,
          0,
          'pending_verification',
          'HWM Rules 2016 Rule 8(1) & G.S.R. 177(E) (2024)',
          'Standard 90-day limit (or extended 180 days for 5-10 TPA / 365 days for <5 TPA under G.S.R. 177(E), subject to SPCB/PCC consent). Verify classification & consent before applying.',
          'Environmental Compliance Officer',
          now
        );
      }
    }

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}
