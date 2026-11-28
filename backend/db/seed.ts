import type { DatabaseSync } from 'node:sqlite';
import { writeAuditLog } from './database';
import { seedDefaultDisposalEvidenceRequirementsForPlant } from './migrations/005_third_audit_corrections';
import { seedDefaultStorageForecastSettingsForPlant } from './migrations/007_chemicals_forecast_recommendations';

export function seedDemonstrationDataIfEmpty(db: DatabaseSync): void {
  const plantCount = db.prepare('SELECT COUNT(*) as cnt FROM plants').get() as { cnt: number };
  if (plantCount.cnt > 0) {
    return; // Never overwrite existing database records on restart
  }

  const now = new Date().toISOString();

  db.exec('BEGIN TRANSACTION;');
  try {
    // 1. Default Application Settings
    const settingsInsert = db.prepare(
      'INSERT OR IGNORE INTO app_settings (key, value, description, updated_at) VALUES (?, ?, ?, ?)'
    );
    settingsInsert.run('active_plant_id', '1', 'Currently selected industrial ETP facility', now);
    settingsInsert.run('currency_symbol', '₹', 'Default reporting currency', now);
    settingsInsert.run('default_wastewater_unit', 'L', 'Default daily wastewater entry unit', now);
    settingsInsert.run('show_provisional_ratios', 'true', 'Show provisional generation ratios clearly labelled', now);
    settingsInsert.run(
      'ts_sample_validity_days',
      '7',
      'Maximum allowed age in days for a laboratory Total Solids (TS%) sample before requiring a fresh lab test or approved older-sample exception',
      now
    );
    settingsInsert.run(
      'ts_expired_sample_mode',
      'provisional',
      'How expired TS samples without an approved exception are treated: provisional or unavailable',
      now
    );

    // 2. Operator profiles
    db.prepare(
      'INSERT INTO operator_profiles (operator_code, full_name, role, department, is_active, created_at) VALUES (?, ?, ?, ?, 1, ?)'
    ).run('OP-01', 'ETP Shift Engineer', 'Lead Operator', 'Utility & ETP Operations', now);
    db.prepare(
      'INSERT INTO operator_profiles (operator_code, full_name, role, department, is_active, created_at) VALUES (?, ?, ?, ?, 1, ?)'
    ).run('ENV-01', 'Environmental Compliance Officer', 'EHS Manager', 'Environment & Compliance', now);

    // 3. Demonstration Plant: Provit Foods Pvt. Ltd.
    const plantRes = db
      .prepare(
        `INSERT INTO plants (
          plant_code, industry_name, industry_category, industry_type,
          address, location, state_region, design_capacity_kld,
          planned_expansion_kld, actual_operating_capacity_kld,
          default_flow_unit, default_mass_unit, data_label, notes, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        'PF-YED-01',
        'Provit Foods Pvt. Ltd. (Demonstration Plant)',
        'Food & Agro Processing',
        'Chicken processing / food processing',
        'Yedapadavu Industrial Area, Mangaluru Taluk, Dakshina Kannada',
        'Yedapadavu, Karnataka, India',
        'Karnataka, India',
        400,
        600,
        195.1,
        'L',
        'kg',
        'illustrative_demonstration',
        'Demonstration ETP configuration based on supplied civil tank-capacity schedule (400 KLD design; 600 KLD planned reference) and two-day expert operating log (7-8 Nov 2026).',
        now,
        now
      );
    const plantId = Number(plantRes.lastInsertRowid);

    // 4. ETP Configuration
    const cfgRes = db
      .prepare(
        `INSERT INTO etp_configurations (plant_id, config_name, version_label, is_active, source_document_ref, verification_status, notes, created_at, updated_at)
         VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?)`
      )
      .run(
        plantId,
        'Provit Foods Primary-DAF-MBR-Sludge Train',
        'v1.0-demo',
        'Supplied Civil Tank-Capacity Schedule + Daily Expert Log (Nov 2026)',
        'pending_verification',
        'Equalisation Tank capacity, DAF unit volume, and MBR sludge transfer pit capacity are unconfirmed in the civil tank schedule and explicitly marked pending verification.',
        now,
        now
      );
    const configId = Number(cfgRes.lastInsertRowid);

    // 5. Treatment Stages (strictly faithful to civil tank schedule & daily log)
    const stageStmt = db.prepare(
      `INSERT INTO treatment_stages (
        plant_id, config_id, stage_code, stage_name, stage_category,
        unit_type, capacity_value, capacity_unit, capacity_verification_status,
        capacity_source_doc, sequence_order, pos_x, pos_y, is_active, notes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
    );

    const sCollection = Number(
      stageStmt.run(
        plantId, configId, 'STG-COLL', 'Collection Tank', 'wastewater', 'civil_tank',
        407, 'm3', 'confirmed', 'Supplied Civil Tank Capacity Schedule', 1, 60, 120,
        'Receives raw chicken-processing wastewater.', now, now
      ).lastInsertRowid
    );
    const sEq = Number(
      stageStmt.run(
        plantId, configId, 'STG-EQ', 'Equalisation Tank', 'wastewater', 'civil_tank',
        null, 'm3', 'pending_verification', 'Mentioned in daily expert log; absent from civil tank schedule', 2, 230, 120,
        'Daily log records approx. 30,000 L remaining effluent level. Physical capacity not invented.', now, now
      ).lastInsertRowid
    );
    const sDaf = Number(
      stageStmt.run(
        plantId, configId, 'STG-DAF', 'DAF Unit (Dissolved Air Flotation)', 'chemical', 'process_equipment',
        null, 'm3', 'pending_verification', 'Daily expert log (not in civil tank schedule)', 3, 410, 120,
        'Process equipment unit separating fats, oil, grease and suspended solids. Daily log reports 7,000-7,100 L total sludge volume.', now, now
      ).lastInsertRowid
    );
    const sAnoxic = Number(
      stageStmt.run(
        plantId, configId, 'STG-ANOX', 'Anoxic Tank', 'biological', 'civil_tank',
        81.4, 'm3', 'confirmed', 'Supplied Civil Tank Capacity Schedule', 4, 590, 120,
        'Biological denitrification zone.', now, now
      ).lastInsertRowid
    );
    const sAer1 = Number(
      stageStmt.run(
        plantId, configId, 'STG-AER1', 'Aeration Tank 1', 'biological', 'civil_tank',
        273.8, 'm3', 'confirmed', 'Supplied Civil Tank Capacity Schedule', 5, 760, 70,
        'Aerobic biological treatment unit 1.', now, now
      ).lastInsertRowid
    );
    const sAer2 = Number(
      stageStmt.run(
        plantId, configId, 'STG-AER2', 'Aeration Tank 2', 'biological', 'civil_tank',
        155.4, 'm3', 'confirmed', 'Supplied Civil Tank Capacity Schedule', 6, 760, 190,
        'Aerobic biological treatment unit 2. Settling observations (940-950 mL/L) recorded from aeration.', now, now
      ).lastInsertRowid
    );
    const sMbr = Number(
      stageStmt.run(
        plantId, configId, 'STG-MBR', 'MBR Tank', 'membrane', 'civil_tank',
        59.94, 'm3', 'confirmed', 'Supplied Civil Tank Capacity Schedule', 7, 940, 120,
        'Membrane bioreactor separation. Daily log records 6,000 L MBR sludge shifted to pit.', now, now
      ).lastInsertRowid
    );
    const sInter = Number(
      stageStmt.run(
        plantId, configId, 'STG-INT', 'Intermediate Tank', 'wastewater', 'civil_tank',
        124.8, 'm3', 'confirmed', 'Supplied Civil Tank Capacity Schedule', 8, 1110, 70,
        'Intermediate effluent buffer.', now, now
      ).lastInsertRowid
    );
    const sTreated = Number(
      stageStmt.run(
        plantId, configId, 'STG-TRT', 'Treated Water Tank', 'wastewater', 'civil_tank',
        277.5, 'm3', 'confirmed', 'Supplied Civil Tank Capacity Schedule', 9, 1270, 70,
        'Final treated effluent holding.', now, now
      ).lastInsertRowid
    );
    const sPit = Number(
      stageStmt.run(
        plantId, configId, 'STG-PIT', 'MBR Sludge Transfer Pit', 'sludge_handling', 'pit',
        null, 'm3', 'pending_verification', 'Daily expert log ("shifted to the pit")', 10, 940, 290,
        'Destination referenced in daily log for 6,000 L MBR sludge shift. Not assumed identical to Sludge Holding Tank.', now, now
      ).lastInsertRowid
    );
    const sSht = Number(
      stageStmt.run(
        plantId, configId, 'STG-SHT', 'Sludge Holding Tank', 'storage', 'civil_tank',
        77.7, 'm3', 'confirmed', 'Supplied Civil Tank Capacity Schedule', 11, 410, 290,
        'Civil tank listed at 77.7 m³. Physical capacity != current inventory.', now, now
      ).lastInsertRowid
    );

    // 6. Stage Connections
    const connStmt = db.prepare(
      'INSERT INTO stage_connections (plant_id, from_stage_id, to_stage_id, stream_kind, label, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    );
    connStmt.run(plantId, sCollection, sEq, 'effluent', 'Raw effluent', now);
    connStmt.run(plantId, sEq, sDaf, 'effluent', 'Equalised flow', now);
    connStmt.run(plantId, sDaf, sAnoxic, 'effluent', 'DAF clarified effluent', now);
    connStmt.run(plantId, sAnoxic, sAer1, 'effluent', 'Anoxic effluent', now);
    connStmt.run(plantId, sAnoxic, sAer2, 'effluent', 'Split aeration feed', now);
    connStmt.run(plantId, sAer1, sMbr, 'effluent', 'Mixed liquor', now);
    connStmt.run(plantId, sAer2, sMbr, 'effluent', 'Mixed liquor', now);
    connStmt.run(plantId, sMbr, sInter, 'effluent', 'MBR permeate', now);
    connStmt.run(plantId, sInter, sTreated, 'effluent', 'Treated effluent', now);
    connStmt.run(plantId, sDaf, sSht, 'sludge', 'DAF float/sludge (provisional routing)', now);
    connStmt.run(plantId, sMbr, sPit, 'sludge', 'MBR sludge shifted to pit (6,000 L/d transfer)', now);

    // 7. Equipment & Measurement Points
    const eqStmt = db.prepare(
      'INSERT INTO equipment (plant_id, stage_id, equipment_code, equipment_name, equipment_type, rated_capacity, status, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    eqStmt.run(plantId, sDaf, 'EQ-DAF-01', 'Dissolved Air Flotation Skimmer & Saturation System', 'DAF Separator', 'Pending equipment datasheet', 'operational', 'Not listed in civil tank schedule; process unit.', now);
    eqStmt.run(plantId, sMbr, 'EQ-MBR-01', 'MBR Hollow-Fiber Membrane Modules & Sludge Transfer Pump', 'MBR System', '59.94 m³ tank', 'operational', 'Transfers excess sludge to pit.', now);

    const mpStmt = db.prepare(
      'INSERT INTO measurement_points (plant_id, stage_id, point_code, point_name, parameter_measured, measurement_method, unit, instrument_ref, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)'
    );
    mpStmt.run(plantId, sTreated, 'MP-FLOW-01', 'Daily Treated Wastewater Totaliser', 'Wastewater treated volume', 'Flow totaliser / daily log', 'L', 'ETP Daily Log Sheet', now);
    mpStmt.run(plantId, sDaf, 'MP-DAF-01', 'DAF Total Sludge Volume Log', 'DAF sludge volume', 'Tank/skimmer volume log (basis pending verification)', 'L', 'DAF Log', now);
    mpStmt.run(plantId, sAer2, 'MP-AER-SV', 'Aeration Settled Sludge Observation', 'Settled sludge volume', 'Graduated cylinder (duration & method pending confirmation)', 'mL/L', 'Aeration Jar', now);

    // 8. Sludge Streams
    const streamStmt = db.prepare(
      `INSERT INTO sludge_streams (plant_id, stream_code, stream_name, source_stage_id, sludge_type, measurement_method, default_unit, is_active, verification_status, notes, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`
    );
    const strDafId = Number(
      streamStmt.run(
        plantId, 'STR-DAF-01', 'DAF Float & Chemical-Physical Sludge', sDaf,
        'Lipid / protein / suspended-solids float sludge',
        'Recorded daily total volume (exact measurement basis pending verification)',
        'L', 'pending_verification',
        'Daily records report 7,000 L (7 Nov) and 7,100 L (8 Nov). Classified provisionally pending confirmation that record represents newly generated sludge.',
        now, now
      ).lastInsertRowid
    );
    const strMbrId = Number(
      streamStmt.run(
        plantId, 'STR-MBR-01', 'MBR Excess Biological Sludge (Shifted to Pit)', sMbr,
        'Waste activated / membrane bioreactor biological sludge',
        'Transfer volume log to pit',
        'L', 'confirmed',
        'Recorded as 6,000 L shifted to pit. Classified as a unit transfer so it is not double-counted as confirmed new generation.',
        now, now
      ).lastInsertRowid
    );

    // 9. Daily Wastewater Records (7 Nov 2026 & 8 Nov 2026)
    const wwStmt = db.prepare(
      `INSERT INTO daily_wastewater_records (
        plant_id, record_date, reporting_period, wastewater_treated, wastewater_unit,
        eq_tank_remaining_value, eq_tank_remaining_unit, instrument_ref, operator_name,
        data_label, verification_status, remarks, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    wwStmt.run(
      plantId, '2026-11-07', '2026-11-07', 195100, 'L', 30000, 'L',
      'Expert Daily Log (07 Nov 2026)', 'ETP Shift Engineer', 'actual_expert_record', 'confirmed',
      'Equalisation Tank remaining (~30,000 L) logged strictly as inventory/level observation, NOT subtracted from wastewater treated (195.1 m³).',
      now, now
    );
    wwStmt.run(
      plantId, '2026-11-08', '2026-11-08', 194300, 'L', 30000, 'L',
      'Expert Daily Log (08 Nov 2026)', 'ETP Shift Engineer', 'actual_expert_record', 'confirmed',
      'Equalisation Tank remaining (~30,000 L) logged strictly as inventory/level observation, NOT subtracted from wastewater treated (194.3 m³).',
      now, now
    );

    // 10. Sludge Events (7 Nov 2026 & 8 Nov 2026)
    const evStmt = db.prepare(
      `INSERT INTO sludge_events (
        plant_id, event_code, event_date, reporting_period, stream_id,
        source_stage_id, destination_stage_id, event_type, quantity, unit,
        measurement_method, instrument_ref, operator_name, data_label,
        verification_status, remarks, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    evStmt.run(
      plantId, 'EV-20261107-DAF', '2026-11-07', '2026-11-07', strDafId,
      sDaf, sSht, 'provisional_generation', 7000, 'L',
      'DAF total sludge volume log', 'Expert Daily Log (07 Nov 2026)', 'ETP Shift Engineer',
      'actual_expert_record', 'pending_verification',
      'Provisional DAF total sludge volume (7,000 L). Confirm whether figure is net newly generated sludge or cumulative tank reading.',
      now, now
    );
    evStmt.run(
      plantId, 'EV-20261107-MBR', '2026-11-07', '2026-11-07', strMbrId,
      sMbr, sPit, 'transferred_between_units', 6000, 'L',
      'Transfer volume to pit', 'Expert Daily Log (07 Nov 2026)', 'ETP Shift Engineer',
      'actual_expert_record', 'confirmed',
      'MBR sludge (6,000 L) shifted to the pit. Classified as transfer; excluded from confirmed new generation totals.',
      now, now
    );
    evStmt.run(
      plantId, 'EV-20261108-DAF', '2026-11-08', '2026-11-08', strDafId,
      sDaf, sSht, 'provisional_generation', 7100, 'L',
      'DAF total sludge volume log', 'Expert Daily Log (08 Nov 2026)', 'ETP Shift Engineer',
      'actual_expert_record', 'pending_verification',
      'Provisional DAF total sludge volume (7,100 L). Confirm whether figure is net newly generated sludge or cumulative tank reading.',
      now, now
    );
    evStmt.run(
      plantId, 'EV-20261108-MBR', '2026-11-08', '2026-11-08', strMbrId,
      sMbr, sPit, 'transferred_between_units', 6000, 'L',
      'Transfer volume to pit', 'Expert Daily Log (08 Nov 2026)', 'ETP Shift Engineer',
      'actual_expert_record', 'confirmed',
      'MBR sludge (6,000 L) shifted to the pit. Classified as transfer; excluded from confirmed new generation totals.',
      now, now
    );

    // 11. Laboratory Samples & Settling Observations (940 & 950 mL/L — unconfirmed duration/method)
    const sampleStmt = db.prepare(
      `INSERT INTO laboratory_samples (
        plant_id, sample_code, stream_id, stage_id, sample_location,
        collection_date, sample_type, lab_name, reviewer_name, data_label, notes, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const smp7 = Number(
      sampleStmt.run(
        plantId, 'SMP-20261107-AER', null, sAer2, 'Aeration Tank',
        '2026-11-07', 'settling_cylinder', 'On-site ETP Observation', 'ETP Shift Engineer',
        'actual_expert_record', 'Settled sludge volume observation 940 mL/L. Test duration and method unconfirmed — not labelled SV30 or MLSS.',
        now
      ).lastInsertRowid
    );
    const smp8 = Number(
      sampleStmt.run(
        plantId, 'SMP-20261108-AER', null, sAer2, 'Aeration Tank',
        '2026-11-08', 'settling_cylinder', 'On-site ETP Observation', 'ETP Shift Engineer',
        'actual_expert_record', 'Settled sludge volume observation 950 mL/L. Test duration and method unconfirmed — not labelled SV30 or MLSS.',
        now
      ).lastInsertRowid
    );

    const labResStmt = db.prepare(
      `INSERT INTO laboratory_results (
        sample_id, parameter_category, parameter_name, result_value, unit,
        sample_basis, entry_method, result_origin, test_method, verification_status, notes, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    labResStmt.run(
      smp7, 'physical', 'Settled Sludge Volume Observation', 940, 'mL/L',
      'cylinder', 'direct_lab_result', 'operator_observation', 'Unconfirmed cylinder settling duration',
      'pending_verification', 'Do not treat as SV30 or convert to MLSS/TSS until test duration & method are confirmed.', now
    );
    labResStmt.run(
      smp8, 'physical', 'Settled Sludge Volume Observation', 950, 'mL/L',
      'cylinder', 'direct_lab_result', 'operator_observation', 'Unconfirmed cylinder settling duration',
      'pending_verification', 'Do not treat as SV30 or convert to MLSS/TSS until test duration & method are confirmed.', now
    );

    db.prepare(
      `INSERT INTO raw_laboratory_tests (
        sample_id, test_type, inputs_json, outputs_json, provenance_json,
        test_date, test_method, duration_minutes, verification_status, remarks, created_at
      ) VALUES (?, 'settling', ?, ?, ?, ?, ?, NULL, 'pending_verification', ?, ?)`
    ).run(
      smp7,
      JSON.stringify({ initialSampleVolumeMl: 1000, settledSludgeVolumeMl: 940 }),
      JSON.stringify({ settledVolumeMlPerL: 940 }),
      JSON.stringify({ formulaId: 'LAB_SETTLED_VOLUME', dataQualityStatus: 'pending_verification' }),
      '2026-11-07',
      null,
      'Actual expert log observation (duration/method unconfirmed).',
      now
    );
    db.prepare(
      `INSERT INTO raw_laboratory_tests (
        sample_id, test_type, inputs_json, outputs_json, provenance_json,
        test_date, test_method, duration_minutes, verification_status, remarks, created_at
      ) VALUES (?, 'settling', ?, ?, ?, ?, ?, NULL, 'pending_verification', ?, ?)`
    ).run(
      smp8,
      JSON.stringify({ initialSampleVolumeMl: 1000, settledSludgeVolumeMl: 950 }),
      JSON.stringify({ settledVolumeMlPerL: 950 }),
      JSON.stringify({ formulaId: 'LAB_SETTLED_VOLUME', dataQualityStatus: 'pending_verification' }),
      '2026-11-08',
      null,
      'Actual expert log observation (duration/method unconfirmed).',
      now
    );

    // 12. Storage Locations (explicitly separating civil capacity from inventory)
    const storStmt = db.prepare(
      `INSERT INTO storage_locations (
        plant_id, storage_code, storage_name, storage_type, location,
        capacity_value, capacity_unit, sludge_type, opening_stock, current_inventory,
        inventory_unit, warning_threshold_pct, critical_threshold_pct,
        last_measurement_date, responsible_person, verification_status, notes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 80, 95, ?, ?, ?, ?, ?, ?)`
    );
    storStmt.run(
      plantId, 'STOR-SHT-01', 'Sludge Holding Tank', 'tank', 'ETP Sludge Yard',
      77.7, 'm3', 'DAF / ETP Sludge (routing pending confirmation)', 0, 0, 'm3',
      null, 'ETP Shift Engineer', 'pending_verification',
      'Civil schedule confirms 77.7 m³ physical capacity. Actual opening sludge stock not yet measured — not assumed from tank capacity.',
      now, now
    );
    storStmt.run(
      plantId, 'STOR-PIT-01', 'MBR Sludge Transfer Pit', 'pit', 'Near MBR Unit',
      null, 'm3', 'MBR Excess Biological Sludge', 0, 12, 'm3',
      '2026-11-08', 'ETP Shift Engineer', 'pending_verification',
      'Receives 6,000 L/day MBR transfers (7-8 Nov = 12 m³ cumulative transferred). Physical pit capacity unconfirmed in civil schedule.',
      now, now
    );

    // 13. Regulatory Reference Library (Verified Indian & Karnataka Legal References)
    const refStmt = db.prepare(
      `INSERT INTO regulatory_references (
        ref_code, title, authority, jurisdiction, notification_number,
        issue_date, publication_date, effective_date, official_gazette_details,
        clause_summary, applicability_note, source_url, verification_state, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const r1 = Number(
      refStmt.run(
        'IN-EPA-1986', 'Environment (Protection) Act, 1986 & Rules, 1986',
        'MoEFCC', 'India', 'Act No. 29 of 1986', '1986-05-23', '1986-05-23', '1986-11-19',
        'Act of Parliament No. 29 of 1986 (Gazette of India)',
        'Umbrella legislation empowering Central Government to set effluent, emission, and hazardous waste management standards.',
        'Applies generally to industrial ETPs across India.',
        'https://www.moef.gov.in/rules-regulations-3', 'verified_reference', now
      ).lastInsertRowid
    );
    refStmt.run(
      'IN-WATER-1974', 'Water (Prevention and Control of Pollution) Act, 1974',
      'CPCB / KSPCB', 'Karnataka', 'Act No. 6 of 1974 (Sec. 25/26)', '1974-03-23', '1974-03-23', '1974-03-23',
      'Act of Parliament No. 6 of 1974 (Sections 25 & 26)',
      'Requires prior Consent to Establish (CTE) and Consent to Operate (CTO) from State Pollution Control Board (KSPCB) for trade effluent discharge.',
      'Directly governs ETP operation and consent conditions in Karnataka.',
      'https://kspcb.karnataka.gov.in/', 'verified_reference', now
    );
    const rHwm = Number(
      refStmt.run(
        'IN-HWM-2016', 'Hazardous and Other Wastes (Management and Transboundary Movement) Rules, 2016',
        'MoEFCC', 'India', 'G.S.R. 395(E)', '2016-04-04', '2016-04-04', '2016-04-04',
        'Gazette of India Extraordinary, Part II, Section 3, Sub-section (i), G.S.R. 395(E)',
        'Rule 4 responsibilities of occupier, Rule 6 authorisation, Rule 8 storage limits, Rule 18/19 Form 10 manifest, Form 3 daily records, Form 4 annual return (by 30 June). Schedule I & II define hazardous waste classification criteria.',
        'Applies ONLY if ETP sludge falls under Schedule I/II or exhibits Schedule II hazard characteristics; food-processing ETP sludge classification requires verified process & lab evidence.',
        'https://www.moef.gov.in/rules-regulations-3', 'verified_reference', now
      ).lastInsertRowid
    );
    const r177Id = Number(
      refStmt.run(
        'IN-HWM-2024-GSR177', 'Hazardous and Other Wastes (Management and Transboundary Movement) Amendment Rules, 2024',
        'MoEFCC / Gazette of India', 'India', 'G.S.R. 177(E)', '2024-03-12', '2024-03-12', '2024-03-12',
        'Gazette of India Extraordinary, Part II, Section 3, Sub-section (i), G.S.R. 177(E), published 12 March 2024 (CPCB EPR floor/ceiling price powers effective 1 April 2024)',
        'Defines and regulates domestic hazardous-waste deposition centers (SPCB authorisation, Form 3 & Form 4), extends Rule 8(1) small-generator storage periods (180 days for 5-10 TPA; 365 days for <5 TPA), clarifies Form 2 sporadic vs. routine waste entries, and amends Schedule III (Part B) & Schedule VI import rules for polysiloxanes / post-industrial polyethylene.',
        'Applies to Rule 8(1) storage limits where small-generator thresholds and SPCB consent conditions are met; does NOT represent the complete used-oil EPR framework (used-oil EPR was introduced via G.S.R. 677(E), 2023).',
        'https://egazette.gov.in/', 'verified_reference', now
      ).lastInsertRowid
    );
    refStmt.run(
      'IN-HWM-2025-GSR438', 'Hazardous and Other Wastes (Management and Transboundary Movement) Second Amendment Rules, 2025',
      'MoEFCC / Gazette of India', 'India', 'G.S.R. 438(E)', '2025-07-01', '2025-07-01', '2026-04-01',
      'Gazette of India Extraordinary, Part II, Section 3, Sub-section (i), G.S.R. 438(E), published 1 July 2025, effective 1 April 2026',
      'Inserts Chapter VIII (Extended Producer Responsibility for Scrap of Non-Ferrous Metals) and Schedules X-XIII establishing CPCB-portal EPR registration, collection/recycling targets, and certificate trading for aluminium, copper, zinc, and their alloys across 18 product categories.',
      'Applies only to producers, recyclers, refurbishers, collection agents, and bulk consumers of non-ferrous metal scrap; NOT contaminated-sites remediation rules and NOT applicable to organic/biological food-processing ETP sludge.',
      'https://egazette.gov.in/', 'verified_reference', now
    );
    refStmt.run(
      'IN-HWM-2026-GSR636', 'Hazardous and Other Wastes (Management and Transboundary Movement) Amendment Rules, 2026',
      'MoEFCC / Gazette of India', 'India', 'G.S.R. 636(E)', '2026-07-16', '2026-07-16', '2026-07-16',
      'Gazette of India Extraordinary, Part II, Section 3, Sub-section (i), G.S.R. 636(E), published & effective 16 July 2026',
      'Amends Schedule I of the HWM Rules, 2016 under Serial No. 16 (Production of caustic soda and chlorine) by omitting entry "16.3 Brine sludge" from column (3).',
      'Strictly narrow chlor-alkali Schedule I entry 16.3 omission (brine sludge); MUST NOT be interpreted as a general industrial sludge exemption or applied to chicken/food-processing ETP sludge (Provit Foods).',
      'https://egazette.gov.in/', 'verified_reference', now
    );
    refStmt.run(
      'KA-KSPCB-GUIDANCE', 'KSPCB Combined Consent & Authorisation (CFO/CCA) & XGN Manifest Protocol',
      'KSPCB', 'Karnataka', 'KSPCB XGN Portal / Form 3, 4, 10', '2016-04-04', '2016-04-04', '2016-04-04',
      'KSPCB XGN Manifest & Statutory Return Protocol',
      'Mandates plant-specific CTE/CTO/CCA compliance, impermeable covered sludge storage, display boards, Form 10 manifest for hazardous waste transport to authorised TSDF/co-processing, and annual Form V / Form 4 filing.',
      'Exact storage duration (configurable per consent & G.S.R. 177(E) tonnage band), disposal route, and monitoring thresholds depend on the signed plant-specific KSPCB Consent Order.',
      'https://kspcb.karnataka.gov.in/', 'verified_reference', now
    );

    db.prepare(
      'INSERT INTO legal_rule_versions (reference_id, version_tag, amendment_date, change_summary, created_at) VALUES (?, ?, ?, ?, ?)'
    ).run(r1, '1986-Base', '1986-11-19', 'Original enactment', now);
    db.prepare(
      'INSERT INTO legal_rule_versions (reference_id, version_tag, amendment_date, change_summary, created_at) VALUES (?, ?, ?, ?, ?)'
    ).run(rHwm, '2024-2026 Amendments', '2026-07-16', 'Updated through G.S.R. 177(E), G.S.R. 438(E), and G.S.R. 636(E); verify newer Gazette notifications as of implementation date.', now);

    // 14. Waste Classification (Pending Lab & Legal Evidence — NOT assumed hazardous!)
    const wcId = Number(
      db.prepare(
        `INSERT INTO waste_classifications (
          plant_id, stream_id, industrial_process, scheduled_category,
          classification_status, legal_basis, lab_evidence_summary, notes, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'pending_laboratory_evidence', ?, ?, ?, ?, ?)`
      ).run(
        plantId, strDafId, 'Chicken processing / food processing ETP (DAF & MBR)',
        'To be verified against HWM Rules 2016 Schedule I (Cat 35.3 ETP sludge) & Schedule II / TCLP + KSPCB Consent Order',
        'HWM Rules, 2016 & Plant-Specific KSPCB CFO/CCA (pending upload)',
        'No moisture, TS, heavy metals, oil & grease, or TCLP lab reports supplied yet.',
        'Do not assume ETP sludge is automatically hazardous or non-hazardous without lab characterisation and KSPCB consent verification.',
        now, now
      ).lastInsertRowid
    );

    // 15. Compliance Tasks (Flagging missing KSPCB consent order explicitly)
    const taskStmt = db.prepare(
      `INSERT INTO compliance_tasks (
        plant_id, task_category, requirement, source_clause, applicability,
        frequency, next_due_date, responsible_person, supporting_evidence, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    taskStmt.run(
      plantId, 'document_verification',
      'Plant-specific requirement pending verification — upload the current signed KSPCB Consent for Operation (CFO/CCA) and extract exact sludge conditions.',
      'Water Act Sec. 25/26 & KSPCB CCA', 'Mandatory for Provit Foods Pvt. Ltd.',
      'One-time baseline & upon renewal', '2026-12-01', 'Environmental Compliance Officer',
      'Pending signed KSPCB document upload', 'pending_evidence', now, now
    );
    taskStmt.run(
      plantId, 'laboratory_testing',
      'Conduct baseline physical & chemical sludge characterisation (Moisture %, TS %, Density kg/m³, pH, Oil & Grease, TCLP/metals if required by KSPCB).',
      'HWM Rules 2016 Classification & Engineering Baseline', 'DAF & MBR sludge streams',
      'Quarterly / Consent-specified', '2026-12-05', 'ETP Shift Engineer',
      'Pending NABL laboratory report', 'pending_evidence', now, now
    );
    taskStmt.run(
      plantId, 'record_maintenance',
      'Confirm whether 7,000-7,100 L DAF sludge log represents daily newly generated sludge or cumulative holding volume, and confirm aeration settling test duration.',
      'Internal Data Integrity & Form 3 Register', 'Daily operating logs',
      'Daily', '2026-11-30', 'ETP Shift Engineer',
      'Expert log verification pending', 'pending_review', now, now
    );

    // 16. Reference Technology Options (marked strictly as reference assumptions, NO fabricated quotes!)
    const techStmt = db.prepare(
      `INSERT INTO technology_options (
        plant_id, tech_code, tech_name, category, is_reference_assumption,
        achievable_ts_range_pct, space_requirement_note, energy_profile_note,
        filtrate_handling_note, environmental_risk_note, feasibility_status, notes, created_at
      ) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    techStmt.run(
      plantId, 'TECH-GRAV', 'Gravity Sludge Thickener', 'thickening',
      'Reference assumption: ~2-5% TS (biological/DAF sludge dependent)',
      'Moderate footprint; circular or hopper-bottom civil tank',
      'Very low power (slow picket rake drive)',
      'Supernatant overflow returned to Equalisation/Collection tank',
      'Potential septic odour / float scum if retention time excessive in food-processing waste',
      'requires_site_trial', 'Reference assumption only — requires settling/flux curve test.', now
    );
    techStmt.run(
      plantId, 'TECH-FP', 'Recessed Plate Filter Press', 'dewatering',
      'Reference assumption: ~20-35% cake TS (depends on conditioning & lipid content)',
      'Compact batch press + feed pump + cake drop bay',
      'Moderate intermittent power (high-pressure feed pump + hydraulic closure)',
      'High-clarity filtrate returned to ETP head; cloth washing required for high O&G sludge',
      'Manual cake discharge labour; odour containment recommended indoors',
      'requires_site_trial', 'Reference assumption only — requires jar test & bench Buchner/filter-press trial.', now
    );
    techStmt.run(
      plantId, 'TECH-BFP', 'Belt Filter Press', 'dewatering',
      'Reference assumption: ~15-25% cake TS',
      'Moderate indoor bay + continuous washwater supply',
      'Low-to-moderate continuous power + high washwater demand',
      'Continuous filtrate + belt washwater returned to ETP',
      'Exposed sludge belts can release odour/aerosols; lipids may blind belt weave',
      'requires_site_trial', 'Reference assumption only — requires polymer conditioning trial.', now
    );
    techStmt.run(
      plantId, 'TECH-CENT', 'Decanter Centrifuge', 'dewatering',
      'Reference assumption: ~18-28% cake TS',
      'Small enclosed footprint',
      'High continuous electrical power + high polymer sensitivity',
      'Centrate may carry elevated fine suspended solids back to ETP',
      'Enclosed unit reduces odour; higher mechanical maintenance expertise needed',
      'requires_site_trial', 'Reference assumption only — requires spin test & vendor quotation.', now
    );
    techStmt.run(
      plantId, 'TECH-SDB', 'Covered Solar Sludge Drying Beds', 'drying',
      'Reference assumption: ~35-65% TS depending on climate & bed loading',
      'Large land footprint required',
      'Minimal electrical energy (solar/ambient evaporation)',
      'Underdrainage leachate routed back to Equalisation Tank',
      'Monsoon humidity in coastal Karnataka (Mangaluru/Yedapadavu) limits open drying; covered/greenhouse beds required',
      'requires_site_trial', 'Reference assumption only — climate/monsoon suitability check needed.', now
    );
    techStmt.run(
      plantId, 'TECH-THERM', 'Mechanical / Low-Temperature Thermal Dryer', 'drying',
      'Reference assumption: ~75-90% TS post-dewatering',
      'Compact industrial skid',
      'High thermal/electrical energy consumption',
      'Condensate returned to ETP; exhaust air scrubbing required',
      'Odour & VOC control scrubber mandatory for proteinaceous/lipid food sludge',
      'requires_site_trial', 'Reference assumption only — only viable after mechanical dewatering.', now
    );

    // 17. Initial Gap Analysis Register (Evaluation items, not asserted plant defects)
    const gapStmt = db.prepare(
      `INSERT INTO gap_analyses (
        plant_id, area, current_practice, evidence, identified_gap,
        operational_impact, recommended_improvement, responsible_person, progress_status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    gapStmt.run(
      plantId, 'Generation & Event Classification',
      'Daily log records 7,000-7,100 L DAF sludge and 6,000 L MBR sludge shifted to pit without TS% or density.',
      'Expert Daily Log (7-8 Nov 2026)',
      'Missing sludge density, moisture/TS%, and confirmation of whether DAF reading is net daily generation.',
      'Dry-solids intensity (kg DS/m³) and mass-based generation cannot be calculated yet.',
      'Measure DAF sludge TS% & density, and log pit/holding-tank transfers distinctly from net generation.',
      'ETP Shift Engineer', 'identified', now, now
    );
    gapStmt.run(
      plantId, 'Civil & Process Asset Schedule',
      'Civil schedule lists 8 tanks, while daily logs reference Equalisation Tank, DAF unit, and MBR Pit.',
      'Supplied Civil Tank Capacity Schedule vs. Daily Log',
      'Equalisation Tank, DAF unit, and MBR sludge pit capacities/drawings are missing from civil schedule.',
      'Storage utilisation (%) and hydraulic retention verification remain incomplete for unscheduled units.',
      'Verify as-built volumes for Equalisation Tank, DAF unit, and MBR pit and attach drawings.',
      'ETP Shift Engineer', 'identified', now, now
    );
    gapStmt.run(
      plantId, 'Consent & Disposal Traceability',
      'No signed KSPCB Consent Order or waste classification lab report uploaded in workspace yet.',
      'Compliance Module Check',
      'Plant-specific KSPCB sludge storage duration, disposal destination, and Form 10 requirements unverified.',
      'Compliance status cannot be marked compliant until signed KSPCB order and lab reports are verified.',
      'Upload current KSPCB CFO/CCA document and complete baseline sludge characterisation.',
      'Environmental Compliance Officer', 'identified', now, now
    );

    // 18. Default configurable troubleshooting thresholds & regulatory storage rule
    const thIns = db.prepare(
      `INSERT INTO troubleshooting_thresholds (
        plant_id, stream_id, stage, parameter_code, parameter_name, unit,
        lower_limit, upper_limit, severity, source_justification, effective_date, configured_by, is_active, created_at, updated_at
      ) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
    );
    thIns.run(
      plantId, 'thickening', 'settling_increase_delta', 'Comparable-duration settled volume increase', 'mL/L',
      null, 100, 'warning', 'Baseline engineering alert threshold (configurable per plant/stream)', '2026-11-01', 'ETP Engineering Baseline', now, now
    );
    thIns.run(
      plantId, 'dewatering', 'cake_moisture_high_pct', 'Filter-cake moisture upper limit', '%',
      null, 80, 'warning', 'Baseline dewatering performance threshold (configurable per equipment/stream)', '2026-11-01', 'ETP Engineering Baseline', now, now
    );
    thIns.run(
      plantId, 'drying', 'drying_min_drop_pct', 'Minimum expected drying moisture drop per stage', '%',
      2, null, 'warning', 'Baseline drying bed/dryer progress threshold (configurable per plant climate/bed)', '2026-11-01', 'ETP Engineering Baseline', now, now
    );

    db.prepare(
      `INSERT INTO regulatory_applicability_rules (
        plant_id, rule_code, rule_title, annual_generation_band, storage_limit_days,
        requires_form_10, applicability_status, source_instrument, basis_note,
        waste_classification_id, consent_doc_id, disposal_route, regulatory_reference_id,
        configured_by, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'any', ?, ?, ?)`
    ).run(
      plantId,
      'RULE_8_STORAGE_LIMIT',
      'Hazardous Waste Storage Period Limit (Rule 8(1) / HWM 2016 as amended by G.S.R. 177(E))',
      'Pending verified annual hazardous waste tonnage & KSPCB CCA check',
      90,
      0,
      'pending_verification',
      'HWM Rules 2016 Rule 8(1) & G.S.R. 177(E) (2024)',
      'Standard 90-day limit (or extended 180 days for 5-10 TPA / 365 days for <5 TPA under G.S.R. 177(E), subject to SPCB/PCC consent). Verify classification & consent before applying.',
      wcId,
      r177Id,
      'Environmental Compliance Officer',
      now
    );

    seedDefaultDisposalEvidenceRequirementsForPlant(db, plantId, 'Environmental Compliance Officer');
    seedDefaultStorageForecastSettingsForPlant(db, plantId, 'ETP Engineering Baseline');

    // 19. Configurable Chemical Catalog (no fabricated prices or unverified densities)
    const chemStmt = db.prepare(
      `INSERT INTO chemical_catalog (
        plant_id, chemical_code, chemical_name, category, purpose, default_unit, physical_form,
        active_concentration_pct, density_kg_m3, density_verification_status, density_source_ref,
        default_stage_id, unit_price_inr, price_unit, is_active, notes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, 1, ?, ?, ?)`
    );
    chemStmt.run(
      plantId, 'CHM-PAC-01', 'Polyaluminium Chloride (PAC)', 'coagulants',
      'Coagulation / emulsion breaking ahead of DAF', 'kg', 'solid',
      null, null, 'not_applicable', null, sDaf,
      'Configure site-specific grade/concentration and vendor price if used at plant.', now, now
    );
    chemStmt.run(
      plantId, 'CHM-POLY-01', 'Anionic / Cationic Polyelectrolyte', 'flocculants',
      'Flocculation for DAF / sludge dewatering conditioning', 'kg', 'solid',
      null, null, 'not_applicable', null, sDaf,
      'Configure exact polymer grade and solution concentration prior to active-dose calculation.', now, now
    );
    chemStmt.run(
      plantId, 'CHM-PH-01', 'Caustic Soda / Hydrated Lime (pH Control)', 'ph_adjustment',
      'pH adjustment prior to coagulation / biological zone', 'kg', 'solid',
      null, null, 'not_applicable', null, sEq,
      'Configure site reagent strength and density (if liquid solution) before calculating active dose.', now, now
    );

    writeAuditLog(db, {
      recordType: 'system',
      recordId: plantId,
      action: 'create',
      newValue: { plantCode: 'PF-YED-01', mode: 'demonstration_seed' },
      operatorName: 'System Initializer',
      reason: 'Seeded initial Provit Foods demonstration configuration from supplied civil schedule and 7-8 Nov 2026 expert logs.',
    });

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}
