# 15. User Manual

## Starting & Stopping Locally (Windows / Linux)
- **First-time setup (Windows)**: Run `setup.bat` to install Node.js dependencies and initialise `data/sludge_management.db`.
- **Start application**: Run `start_app.bat` (or `npm run dev` on Linux/macOS) and open `http://localhost:3000`.
- **Stop application**: Run `stop_app.bat` or press `Ctrl+C` in the server terminal.

## Operational Workflow Across Modules
1. **Select Active Plant**: Use the top-bar plant selector (pre-loaded with `Provit Foods Pvt. Ltd. — Demonstration Plant`, or create another facility in **ETP Configuration**).
2. **Inspect Process Map (`Command Centre`)**: Review real-time generation intensities, storage utilisation, compliance notices, and click any treatment node to open its capacity/measurement inspector.
3. **Log Daily Wastewater & Sludge (`Sludge Generation`)**: Record daily treated wastewater (`L` or `m³`) and classify every sludge event explicitly (`new_sludge_generation`, `internal_transfer`, `withdrawal`, etc.) so transfers never inflate new-generation KPIs. Inspect calculation provenance inline.
4. **Enter Lab & Gravimetric Tests (`Characterisation`)**: Use **Method A** for certified external lab results or **Method B** to compute Moisture/TS, settling (`mL/L`), or cake solids directly from raw container weights.
5. **Diagnose Handling Issues (`Handling Performance`)**: Log thickening/dewatering/drying issues and review rule-based engineering alerts and corrective action outcomes.
6. **Track Batch Reduction (`Volume Reduction`)**: Enter sequential stage inputs/outputs to verify wet mass/volume reduction `%` and dry-solids mass balance.
7. **Manage Tanks & Inspections (`Storage & Inventory`)**: Record storage additions, removals, audited adjustments, and periodic containment inspections.
8. **Maintain Regulatory Readiness (`Compliance` & `Transportation & Disposal`)**: Upload KSPCB Consent Orders, extract numbered conditions, verify waste classification with lab evidence, and close off-site dispatches only upon receiving destination disposal/utilisation certificates.
9. **Compare Dewatering Technologies (`Technology & Cost`)**: Enter vendor CAPEX/OPEX quotes alongside site trials and resolve identified engineering gaps before committing capital.
10. **Export Reports & Backups (`Reports`, `References`, `Settings`)**: Export any of the 18 standard reports to CSV, Print, or PDF; store reference documents; and create online SQLite database backups.
