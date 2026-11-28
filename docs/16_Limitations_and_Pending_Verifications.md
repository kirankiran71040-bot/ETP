# 16. Limitations & Pending Verifications

## Provit Foods Pvt. Ltd. Demonstration Gaps (Explicitly Preserved)
The following plant data were **not** included in the engineering brief and are intentionally left as `unavailable` / `pending_verification` rather than fabricated:
1. **Missing Tank Capacities**: Civil capacities are absent for the **Equalisation Tank**, **DAF Unit**, and **MBR Pit**. The MBR Pit must not be assumed identical to the Sludge Holding Tank (`77.7 m³`).
2. **Missing Sludge Physical Properties**: No verified laboratory **Moisture (%)**, **Total Solids (%)**, or **Bulk/Wet Density (`kg/L`)** exist for the `7 Nov 2026` (`7,000 L` DAF) or `8 Nov 2026` (`7,100 L` DAF) provisional records. Consequently, `Wet Mass Intensity (kg/tonne)` and `Dry-Solids Intensity (kg DS/tonne)` cannot be computed until sampling is completed.
3. **Unconfirmed Aeration Settling Method**: `940 mL/L` (7 Nov) and `950 mL/L` (8 Nov) settling readings lack documented cylinder duration (`30 min` SV30 vs other) and concurrent MLSS concentration (`mg/L`), preventing SVI calculation.
4. **Missing TSS Influent/Effluent Balance**: Daily influent/effluent TSS (`mg/L`) and daily chicken processing tonnage (`tonne/day`) are not yet populated for mass-balance cross-checking.
5. **Missing Signed KSPCB Consent & Lab Classification**: Signed Consent to Operate / CCA order, hazardous waste categorisation test (Schedule I/II), and authorised transporter/TSDF contracts are pending upload and verification.

## System Operational Boundaries
- Local SQLite persistence is optimised for single-plant or regional engineering workstation deployments rather than high-concurrency multi-tenant cloud clusters.
- Rule-based handling diagnostics (`rulesEngine.ts`) are transparent deterministic engineering aids and do not replace accredited laboratory jar testing or statutory environmental audits.
