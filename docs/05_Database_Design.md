# 05. Relational Database Design

Database file: `data/sludge_management.db` (SQLite, WAL mode, `PRAGMA foreign_keys = ON`).

## Core Table Groups (`backend/db/migrations/001_initial_schema.ts`)
1. **Plant & Configuration**: `plants`, `etp_configurations`, `treatment_stages`, `stage_connections`, `equipment`, `measurement_points`, `sludge_streams`
2. **Generation**: `daily_wastewater_records`, `sludge_events`, `generation_calculations`
3. **Characterisation**: `laboratory_samples`, `laboratory_results`, `raw_laboratory_tests`
4. **Handling & Volume Reduction**: `operational_issues`, `corrective_actions`, `handling_batches`, `handling_process_stages`
5. **Storage & Inventory**: `storage_locations`, `inventory_movements`, `storage_inspections`
6. **Compliance & Disposal**: `regulatory_references`, `legal_rule_versions`, `consent_documents`, `consent_conditions`, `compliance_tasks`, `waste_classifications`, `transporters`, `disposal_destinations`, `dispatches`, `disposal_evidence`
7. **Technology, Gaps & Governance**: `technology_options`, `technology_quotations`, `technology_operating_costs`, `technology_comparisons`, `gap_analyses`, `attachments`, `operator_profiles`, `audit_logs`, `app_settings`
