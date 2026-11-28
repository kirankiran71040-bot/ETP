# 17. External Datasets & Model Assessment

## Governance Policy for External Datasets & Predictive Models
1. **No External Site Assumptions**: Public wastewater/sludge benchmarks (e.g., European urban WWTP datasets, municipal activated-sludge MLSS benchmarks, or US EPA biosolids averages) are **never** auto-injected into plant KPIs or cost models. Poultry/chicken-processing wastewater contains substantially higher FOG, protein, and biodegradable COD than municipal sewage.
2. **Mandatory Metadata for Imported References**: Any external dataset uploaded under **Reference Documents** must record origin, industry sector, geographic applicability, date, and explicit differences relative to the active plant.
3. **Why Deterministic Rules Take Precedence Over Black-Box ML**:
   - Operational decisions (polymer dosing, filter press scheduling, regulatory classification) require full auditability and small-sample safety.
   - Until a facility accumulates ≥ 90–180 days of paired, lab-confirmed dry solids, FOG, TSS, and polymer-dose logs, statistical/ML forecasting yields high overfitting risk.
   - All current diagnostics in ETP Sludge Intelligence therefore use inspectable deterministic engineering formulas and rule thresholds.
