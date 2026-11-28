export const INITIAL_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS plants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plant_code TEXT NOT NULL UNIQUE,
  industry_name TEXT NOT NULL,
  industry_category TEXT NOT NULL,
  industry_type TEXT NOT NULL,
  address TEXT NOT NULL,
  location TEXT NOT NULL,
  state_region TEXT NOT NULL DEFAULT 'Karnataka, India',
  design_capacity_kld REAL NOT NULL CHECK (design_capacity_kld > 0),
  planned_expansion_kld REAL,
  actual_operating_capacity_kld REAL,
  default_flow_unit TEXT NOT NULL DEFAULT 'L',
  default_mass_unit TEXT NOT NULL DEFAULT 'kg',
  data_label TEXT NOT NULL DEFAULT 'illustrative_demonstration',
  notes TEXT,
  is_archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS etp_configurations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plant_id INTEGER NOT NULL REFERENCES plants(id) ON DELETE CASCADE,
  config_name TEXT NOT NULL,
  version_label TEXT NOT NULL DEFAULT 'v1.0',
  is_active INTEGER NOT NULL DEFAULT 1,
  source_document_ref TEXT,
  verification_status TEXT NOT NULL DEFAULT 'pending_verification',
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS treatment_stages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plant_id INTEGER NOT NULL REFERENCES plants(id) ON DELETE CASCADE,
  config_id INTEGER REFERENCES etp_configurations(id) ON DELETE SET NULL,
  stage_code TEXT NOT NULL,
  stage_name TEXT NOT NULL,
  stage_category TEXT NOT NULL, -- wastewater | biological | chemical | membrane | sludge_handling | storage | disposal
  unit_type TEXT NOT NULL DEFAULT 'civil_tank', -- civil_tank | process_equipment | pit | bed | vessel
  capacity_value REAL,
  capacity_unit TEXT DEFAULT 'm3',
  capacity_verification_status TEXT NOT NULL DEFAULT 'pending_verification',
  capacity_source_doc TEXT,
  sequence_order INTEGER NOT NULL DEFAULT 1,
  pos_x INTEGER NOT NULL DEFAULT 0,
  pos_y INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(plant_id, stage_code)
);

CREATE TABLE IF NOT EXISTS stage_connections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plant_id INTEGER NOT NULL REFERENCES plants(id) ON DELETE CASCADE,
  from_stage_id INTEGER NOT NULL REFERENCES treatment_stages(id) ON DELETE CASCADE,
  to_stage_id INTEGER NOT NULL REFERENCES treatment_stages(id) ON DELETE CASCADE,
  stream_kind TEXT NOT NULL DEFAULT 'effluent', -- effluent | sludge | filtrate | centrate | return_sludge
  label TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS equipment (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plant_id INTEGER NOT NULL REFERENCES plants(id) ON DELETE CASCADE,
  stage_id INTEGER REFERENCES treatment_stages(id) ON DELETE SET NULL,
  equipment_code TEXT NOT NULL,
  equipment_name TEXT NOT NULL,
  equipment_type TEXT NOT NULL,
  rated_capacity TEXT,
  status TEXT NOT NULL DEFAULT 'operational',
  notes TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS measurement_points (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plant_id INTEGER NOT NULL REFERENCES plants(id) ON DELETE CASCADE,
  stage_id INTEGER REFERENCES treatment_stages(id) ON DELETE SET NULL,
  point_code TEXT NOT NULL,
  point_name TEXT NOT NULL,
  parameter_measured TEXT NOT NULL,
  measurement_method TEXT NOT NULL,
  unit TEXT NOT NULL,
  instrument_ref TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sludge_streams (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plant_id INTEGER NOT NULL REFERENCES plants(id) ON DELETE CASCADE,
  stream_code TEXT NOT NULL,
  stream_name TEXT NOT NULL,
  source_stage_id INTEGER REFERENCES treatment_stages(id) ON DELETE SET NULL,
  sludge_type TEXT NOT NULL,
  measurement_method TEXT NOT NULL,
  default_unit TEXT NOT NULL DEFAULT 'L',
  is_active INTEGER NOT NULL DEFAULT 1,
  verification_status TEXT NOT NULL DEFAULT 'pending_verification',
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(plant_id, stream_code)
);

CREATE TABLE IF NOT EXISTS daily_wastewater_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plant_id INTEGER NOT NULL REFERENCES plants(id) ON DELETE CASCADE,
  record_date TEXT NOT NULL,
  reporting_period TEXT NOT NULL,
  wastewater_treated REAL CHECK (wastewater_treated IS NULL OR wastewater_treated > 0),
  wastewater_unit TEXT NOT NULL DEFAULT 'L',
  influent_flow REAL,
  effluent_flow REAL,
  influent_tss_mg_l REAL,
  effluent_tss_mg_l REAL,
  wastewater_density_kg_m3 REAL,
  assumed_wastewater_density_kg_m3 REAL,
  eq_tank_remaining_value REAL,
  eq_tank_remaining_unit TEXT DEFAULT 'L',
  instrument_ref TEXT,
  operator_name TEXT,
  data_label TEXT NOT NULL DEFAULT 'actual_expert_record',
  verification_status TEXT NOT NULL DEFAULT 'confirmed',
  remarks TEXT,
  attachment_id INTEGER,
  is_archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(plant_id, record_date, reporting_period)
);

CREATE TABLE IF NOT EXISTS sludge_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plant_id INTEGER NOT NULL REFERENCES plants(id) ON DELETE CASCADE,
  event_code TEXT NOT NULL UNIQUE,
  event_date TEXT NOT NULL,
  reporting_period TEXT NOT NULL,
  stream_id INTEGER REFERENCES sludge_streams(id) ON DELETE SET NULL,
  source_stage_id INTEGER REFERENCES treatment_stages(id) ON DELETE SET NULL,
  destination_stage_id INTEGER REFERENCES treatment_stages(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL, -- newly_generated_sludge | provisional_generation | withdrawn_from_tank | transferred_between_units | transferred_to_storage | added_to_storage | removed_from_storage | dispatched_for_transport | received_at_destination | inventory_measurement | pending_verification
  quantity REAL NOT NULL CHECK (quantity >= 0),
  unit TEXT NOT NULL DEFAULT 'L',
  mass_kg REAL,
  sludge_density_kg_m3 REAL,
  measurement_method TEXT,
  instrument_ref TEXT,
  operator_name TEXT,
  data_label TEXT NOT NULL DEFAULT 'actual_expert_record',
  verification_status TEXT NOT NULL DEFAULT 'pending_verification',
  remarks TEXT,
  attachment_id INTEGER,
  is_archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS generation_calculations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plant_id INTEGER NOT NULL REFERENCES plants(id) ON DELETE CASCADE,
  reporting_period TEXT NOT NULL,
  formula_id TEXT NOT NULL,
  formula_version TEXT NOT NULL,
  formula_expression TEXT NOT NULL,
  inputs_json TEXT NOT NULL,
  output_value REAL,
  output_unit TEXT NOT NULL,
  method TEXT NOT NULL,
  assumptions_json TEXT NOT NULL,
  missing_inputs_json TEXT NOT NULL,
  warnings_json TEXT NOT NULL,
  data_quality_status TEXT NOT NULL,
  calculated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS laboratory_samples (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plant_id INTEGER NOT NULL REFERENCES plants(id) ON DELETE CASCADE,
  sample_code TEXT NOT NULL UNIQUE,
  stream_id INTEGER REFERENCES sludge_streams(id) ON DELETE SET NULL,
  stage_id INTEGER REFERENCES treatment_stages(id) ON DELETE SET NULL,
  sample_location TEXT NOT NULL,
  collection_date TEXT NOT NULL,
  collection_time TEXT,
  sample_type TEXT NOT NULL, -- grab | composite | filter_cake | settling_cylinder
  lab_name TEXT,
  lab_report_no TEXT,
  reporting_date TEXT,
  reviewer_name TEXT,
  data_label TEXT NOT NULL DEFAULT 'actual_expert_record',
  attachment_id INTEGER,
  notes TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS laboratory_results (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sample_id INTEGER NOT NULL REFERENCES laboratory_samples(id) ON DELETE CASCADE,
  parameter_category TEXT NOT NULL, -- physical | chemical
  parameter_name TEXT NOT NULL,
  result_value REAL,
  result_text TEXT,
  unit TEXT NOT NULL,
  sample_basis TEXT, -- wet_weight | dry_weight | wastewater | cylinder
  entry_method TEXT NOT NULL DEFAULT 'direct_lab_result', -- direct_lab_result | calculated_from_raw | operator_observation
  result_origin TEXT NOT NULL DEFAULT 'lab_reported', -- measured | lab_reported | calculated | estimated | operator_observation
  test_method TEXT,
  test_method_ref TEXT,
  detection_limit TEXT,
  qualifier TEXT,
  verification_status TEXT NOT NULL DEFAULT 'confirmed',
  notes TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS raw_laboratory_tests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sample_id INTEGER NOT NULL REFERENCES laboratory_samples(id) ON DELETE CASCADE,
  test_type TEXT NOT NULL, -- moisture_ts | settling | dewaterability
  inputs_json TEXT NOT NULL,
  outputs_json TEXT NOT NULL,
  provenance_json TEXT NOT NULL,
  test_date TEXT NOT NULL,
  test_method TEXT,
  duration_minutes REAL,
  equipment_name TEXT,
  pressure_bar REAL,
  conditioning_chemical TEXT,
  chemical_dosage TEXT,
  verification_status TEXT NOT NULL DEFAULT 'confirmed',
  remarks TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS operational_issues (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plant_id INTEGER NOT NULL REFERENCES plants(id) ON DELETE CASCADE,
  issue_code TEXT NOT NULL UNIQUE,
  reported_date TEXT NOT NULL,
  stream_id INTEGER REFERENCES sludge_streams(id) ON DELETE SET NULL,
  handling_stage TEXT NOT NULL, -- thickening | dewatering | drying | conditioning | storage
  equipment_name TEXT,
  issue_category TEXT NOT NULL,
  operator_observation TEXT NOT NULL,
  measurement_evidence TEXT,
  severity TEXT NOT NULL DEFAULT 'medium', -- low | medium | high | critical
  suspected_cause TEXT,
  investigation_recommendation TEXT,
  closure_status TEXT NOT NULL DEFAULT 'open', -- open | investigating | action_in_progress | closed
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS corrective_actions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  issue_id INTEGER NOT NULL REFERENCES operational_issues(id) ON DELETE CASCADE,
  action_description TEXT NOT NULL,
  responsible_person TEXT NOT NULL,
  action_date TEXT NOT NULL,
  before_measurement TEXT,
  post_action_measurement TEXT,
  outcome_result TEXT,
  effectiveness_status TEXT NOT NULL DEFAULT 'pending_evaluation', -- pending_evaluation | improved | no_change | worsened
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS handling_batches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plant_id INTEGER NOT NULL REFERENCES plants(id) ON DELETE CASCADE,
  batch_code TEXT NOT NULL UNIQUE,
  source_stage_id INTEGER REFERENCES treatment_stages(id) ON DELETE SET NULL,
  stream_id INTEGER REFERENCES sludge_streams(id) ON DELETE SET NULL,
  generation_date TEXT NOT NULL,
  initial_volume_l REAL NOT NULL CHECK (initial_volume_l > 0),
  initial_mass_kg REAL,
  initial_moisture_pct REAL,
  initial_ts_pct REAL,
  current_location TEXT NOT NULL,
  current_volume_l REAL NOT NULL,
  overall_reduction_pct REAL,
  status TEXT NOT NULL DEFAULT 'in_process',
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS handling_process_stages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_id INTEGER NOT NULL REFERENCES handling_batches(id) ON DELETE CASCADE,
  stage_type TEXT NOT NULL, -- thickening | conditioning | dewatering | solar_drying | mechanical_drying | thermal_drying | other
  stage_order INTEGER NOT NULL,
  process_datetime TEXT NOT NULL,
  before_volume_l REAL NOT NULL CHECK (before_volume_l > 0),
  after_volume_l REAL NOT NULL CHECK (after_volume_l >= 0),
  before_mass_kg REAL,
  after_mass_kg REAL,
  before_moisture_pct REAL,
  after_moisture_pct REAL,
  before_ts_pct REAL,
  after_ts_pct REAL,
  separated_liquid_l REAL,
  separated_liquid_type TEXT,
  equipment_name TEXT,
  conditioning_chemical TEXT,
  chemical_dosage TEXT,
  duration_hours REAL,
  stage_reduction_pct REAL,
  cumulative_reduction_pct REAL,
  solids_balance_note TEXT,
  remarks TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS storage_locations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plant_id INTEGER NOT NULL REFERENCES plants(id) ON DELETE CASCADE,
  storage_code TEXT NOT NULL UNIQUE,
  storage_name TEXT NOT NULL,
  storage_type TEXT NOT NULL, -- tank | pit | storage_room | covered_storage | drying_bed | other
  location TEXT NOT NULL,
  capacity_value REAL,
  capacity_unit TEXT NOT NULL DEFAULT 'm3',
  sludge_type TEXT NOT NULL,
  opening_stock REAL NOT NULL DEFAULT 0,
  current_inventory REAL NOT NULL DEFAULT 0,
  inventory_unit TEXT NOT NULL DEFAULT 'm3',
  warning_threshold_pct REAL NOT NULL DEFAULT 80,
  critical_threshold_pct REAL NOT NULL DEFAULT 95,
  last_measurement_date TEXT,
  responsible_person TEXT,
  verification_status TEXT NOT NULL DEFAULT 'pending_verification',
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS inventory_movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plant_id INTEGER NOT NULL REFERENCES plants(id) ON DELETE CASCADE,
  storage_id INTEGER NOT NULL REFERENCES storage_locations(id) ON DELETE CASCADE,
  related_storage_id INTEGER REFERENCES storage_locations(id) ON DELETE SET NULL,
  batch_id INTEGER REFERENCES handling_batches(id) ON DELETE SET NULL,
  movement_date TEXT NOT NULL,
  movement_type TEXT NOT NULL, -- addition | removal | transfer_out | transfer_in | adjustment
  quantity REAL NOT NULL,
  unit TEXT NOT NULL,
  opening_before REAL NOT NULL,
  closing_after REAL NOT NULL,
  operator_name TEXT NOT NULL,
  reason TEXT NOT NULL,
  reference_event_id INTEGER REFERENCES sludge_events(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS storage_inspections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plant_id INTEGER NOT NULL REFERENCES plants(id) ON DELETE CASCADE,
  storage_id INTEGER NOT NULL REFERENCES storage_locations(id) ON DELETE CASCADE,
  inspection_date TEXT NOT NULL,
  next_due_date TEXT,
  leakage_observed INTEGER NOT NULL DEFAULT 0,
  leachate_observed INTEGER NOT NULL DEFAULT 0,
  odour_issue INTEGER NOT NULL DEFAULT 0,
  overflow_risk INTEGER NOT NULL DEFAULT 0,
  container_damage INTEGER NOT NULL DEFAULT 0,
  cover_condition TEXT NOT NULL,
  containment_condition TEXT NOT NULL,
  labelling_ok INTEGER NOT NULL DEFAULT 1,
  housekeeping_ok INTEGER NOT NULL DEFAULT 1,
  corrective_action TEXT,
  resolution_status TEXT NOT NULL DEFAULT 'resolved', -- resolved | open | overdue
  inspector_name TEXT NOT NULL,
  attachment_id INTEGER,
  notes TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS regulatory_references (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ref_code TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  authority TEXT NOT NULL, -- MoEFCC | CPCB | KSPCB | Gazette of India
  jurisdiction TEXT NOT NULL, -- India | Karnataka
  notification_number TEXT,
  issue_date TEXT,
  effective_date TEXT,
  clause_summary TEXT NOT NULL,
  applicability_note TEXT NOT NULL,
  source_url TEXT,
  verification_state TEXT NOT NULL DEFAULT 'verified_reference',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS legal_rule_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reference_id INTEGER NOT NULL REFERENCES regulatory_references(id) ON DELETE CASCADE,
  version_tag TEXT NOT NULL,
  amendment_date TEXT NOT NULL,
  change_summary TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS consent_documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plant_id INTEGER NOT NULL REFERENCES plants(id) ON DELETE CASCADE,
  document_type TEXT NOT NULL, -- CTE | CTO | CCA | HW_Authorization | Renewal | Amendment | KSPCB_Direction | Inspection_Report
  document_name TEXT NOT NULL,
  document_number TEXT,
  issue_date TEXT,
  validity_date TEXT,
  document_version TEXT,
  verification_status TEXT NOT NULL DEFAULT 'pending_verification',
  attachment_id INTEGER,
  notes TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS consent_conditions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plant_id INTEGER NOT NULL REFERENCES plants(id) ON DELETE CASCADE,
  consent_doc_id INTEGER REFERENCES consent_documents(id) ON DELETE SET NULL,
  document_name TEXT NOT NULL,
  document_number TEXT,
  issue_date TEXT,
  validity_date TEXT,
  document_version TEXT,
  page_number TEXT,
  exact_text TEXT NOT NULL,
  legal_source TEXT NOT NULL,
  required_action TEXT NOT NULL,
  threshold_limit TEXT,
  unit TEXT,
  monitoring_frequency TEXT,
  evidence_required TEXT,
  due_date TEXT,
  verification_status TEXT NOT NULL DEFAULT 'pending_verification',
  reviewer_name TEXT,
  review_date TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS compliance_tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plant_id INTEGER NOT NULL REFERENCES plants(id) ON DELETE CASCADE,
  condition_id INTEGER REFERENCES consent_conditions(id) ON DELETE SET NULL,
  task_category TEXT NOT NULL,
  requirement TEXT NOT NULL,
  source_clause TEXT NOT NULL,
  applicability TEXT NOT NULL,
  frequency TEXT NOT NULL,
  last_completion_date TEXT,
  next_due_date TEXT,
  responsible_person TEXT,
  supporting_evidence TEXT,
  status TEXT NOT NULL DEFAULT 'pending_evidence', -- verified | pending_evidence | pending_review | upcoming | due | overdue | action_required | not_applicable | unknown
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS waste_classifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plant_id INTEGER NOT NULL REFERENCES plants(id) ON DELETE CASCADE,
  stream_id INTEGER REFERENCES sludge_streams(id) ON DELETE SET NULL,
  industrial_process TEXT NOT NULL,
  scheduled_category TEXT,
  classification_status TEXT NOT NULL DEFAULT 'pending_laboratory_evidence', -- verified_hazardous | verified_non_hazardous | pending_laboratory_evidence | pending_legal_review | unknown | not_applicable
  legal_basis TEXT NOT NULL,
  lab_evidence_summary TEXT,
  reviewer_name TEXT,
  review_date TEXT,
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS transporters (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plant_id INTEGER NOT NULL REFERENCES plants(id) ON DELETE CASCADE,
  transporter_name TEXT NOT NULL,
  registration_no TEXT,
  authorisation_status TEXT NOT NULL DEFAULT 'pending_verification',
  validity_date TEXT,
  contact_info TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS disposal_destinations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plant_id INTEGER NOT NULL REFERENCES plants(id) ON DELETE CASCADE,
  destination_name TEXT NOT NULL,
  facility_type TEXT NOT NULL, -- TSDF | Co-processing | Composting | Authorised_Recycler | Other
  authorisation_no TEXT,
  authorisation_status TEXT NOT NULL DEFAULT 'pending_verification',
  validity_date TEXT,
  address TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS dispatches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plant_id INTEGER NOT NULL REFERENCES plants(id) ON DELETE CASCADE,
  dispatch_code TEXT NOT NULL UNIQUE,
  batch_id INTEGER REFERENCES handling_batches(id) ON DELETE SET NULL,
  storage_id INTEGER REFERENCES storage_locations(id) ON DELETE SET NULL,
  waste_classification_id INTEGER REFERENCES waste_classifications(id) ON DELETE SET NULL,
  quantity_dispatched REAL NOT NULL CHECK (quantity_dispatched > 0),
  unit TEXT NOT NULL,
  dispatch_date TEXT NOT NULL,
  transporter_id INTEGER REFERENCES transporters(id) ON DELETE SET NULL,
  vehicle_number TEXT NOT NULL,
  transport_doc_ref TEXT NOT NULL,
  manifest_ref TEXT,
  destination_id INTEGER REFERENCES disposal_destinations(id) ON DELETE SET NULL,
  receiving_date TEXT,
  quantity_received REAL,
  quantity_difference REAL,
  closure_status TEXT NOT NULL DEFAULT 'in_transit', -- in_transit | received_pending_certificate | closed | discrepancy_review
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS disposal_evidence (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  dispatch_id INTEGER NOT NULL REFERENCES dispatches(id) ON DELETE CASCADE,
  evidence_type TEXT NOT NULL, -- receipt_weighment | form_10_manifest | disposal_certificate | utilisation_certificate
  certificate_no TEXT NOT NULL,
  issue_date TEXT NOT NULL,
  verified_by TEXT,
  attachment_id INTEGER,
  notes TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS technology_options (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plant_id INTEGER NOT NULL REFERENCES plants(id) ON DELETE CASCADE,
  tech_code TEXT NOT NULL,
  tech_name TEXT NOT NULL,
  category TEXT NOT NULL, -- thickening | dewatering | drying | conditioning | integrated
  is_reference_assumption INTEGER NOT NULL DEFAULT 1,
  achievable_ts_range_pct TEXT,
  space_requirement_note TEXT,
  energy_profile_note TEXT,
  filtrate_handling_note TEXT,
  environmental_risk_note TEXT,
  feasibility_status TEXT NOT NULL DEFAULT 'requires_site_trial',
  notes TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS technology_quotations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  technology_id INTEGER NOT NULL REFERENCES technology_options(id) ON DELETE CASCADE,
  supplier_name TEXT NOT NULL,
  quotation_no TEXT NOT NULL,
  quotation_date TEXT NOT NULL,
  equipment_cost_inr REAL NOT NULL CHECK (equipment_cost_inr >= 0),
  installation_cost_inr REAL NOT NULL DEFAULT 0,
  civil_cost_inr REAL NOT NULL DEFAULT 0,
  electrical_cost_inr REAL NOT NULL DEFAULT 0,
  commissioning_cost_inr REAL NOT NULL DEFAULT 0,
  auxiliary_cost_inr REAL NOT NULL DEFAULT 0,
  other_capital_cost_inr REAL NOT NULL DEFAULT 0,
  total_capex_inr REAL NOT NULL,
  attachment_id INTEGER,
  notes TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS technology_operating_costs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  technology_id INTEGER NOT NULL REFERENCES technology_options(id) ON DELETE CASCADE,
  scenario_name TEXT NOT NULL,
  energy_kwh_year REAL,
  energy_tariff_inr REAL,
  energy_cost_inr REAL NOT NULL,
  chemical_cost_inr REAL NOT NULL,
  labour_cost_inr REAL NOT NULL,
  maintenance_cost_inr REAL NOT NULL,
  water_cost_inr REAL NOT NULL DEFAULT 0,
  transport_cost_inr REAL NOT NULL DEFAULT 0,
  disposal_cost_inr REAL NOT NULL,
  other_operating_cost_inr REAL NOT NULL DEFAULT 0,
  annual_dry_solids_tonnes REAL NOT NULL CHECK (annual_dry_solids_tonnes > 0),
  annual_operating_cost_inr REAL NOT NULL,
  cost_per_tonne_ds_inr REAL NOT NULL,
  basis_note TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS technology_comparisons (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plant_id INTEGER NOT NULL REFERENCES plants(id) ON DELETE CASCADE,
  comparison_title TEXT NOT NULL,
  criteria_weights_json TEXT NOT NULL,
  results_json TEXT NOT NULL,
  missing_inputs_json TEXT NOT NULL,
  ranking_allowed INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS gap_analyses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plant_id INTEGER NOT NULL REFERENCES plants(id) ON DELETE CASCADE,
  area TEXT NOT NULL,
  current_practice TEXT NOT NULL,
  evidence TEXT NOT NULL,
  identified_gap TEXT NOT NULL,
  operational_impact TEXT NOT NULL,
  recommended_improvement TEXT NOT NULL,
  responsible_person TEXT,
  progress_status TEXT NOT NULL DEFAULT 'identified', -- identified | in_progress | verified_closed
  closure_evidence TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS attachments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plant_id INTEGER REFERENCES plants(id) ON DELETE SET NULL,
  entity_type TEXT NOT NULL,
  entity_id INTEGER,
  original_filename TEXT NOT NULL,
  stored_filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  uploaded_by TEXT NOT NULL DEFAULT 'system',
  uploaded_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS operator_profiles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  operator_code TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL,
  department TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  record_type TEXT NOT NULL,
  record_id TEXT NOT NULL,
  action TEXT NOT NULL, -- create | update | archive | restore | adjustment | verify | export
  previous_value TEXT,
  new_value TEXT,
  operator_name TEXT NOT NULL,
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  description TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_daily_ww_plant_date ON daily_wastewater_records(plant_id, record_date);
CREATE INDEX IF NOT EXISTS idx_sludge_events_plant_date ON sludge_events(plant_id, event_date);
CREATE INDEX IF NOT EXISTS idx_sludge_events_type ON sludge_events(event_type);
CREATE INDEX IF NOT EXISTS idx_samples_plant_date ON laboratory_samples(plant_id, collection_date);
CREATE INDEX IF NOT EXISTS idx_movements_storage ON inventory_movements(storage_id, movement_date);
CREATE INDEX IF NOT EXISTS idx_audit_record ON audit_logs(record_type, record_id);
`;
