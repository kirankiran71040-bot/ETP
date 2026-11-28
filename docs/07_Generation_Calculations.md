# 07. Sludge Generation Calculations

Implemented in `backend/services/calculations/engineeringCalculations.ts` and `backend/api/routes/generation.ts`:
- **Wastewater Input Basis (`resolveWastewaterVolumeM3`)**: Supports **Option A** (direct volume in `L`/`m³`/`kL`) and **Option B** (`wastewater_mass_kg` ÷ explicit measured or approved assumed `wastewater_density_kg_m3`). Never silently assumes `1 tonne = 1 m³` when density is absent.
- **Metric A (Wet Volume Intensity)**: `Newly generated wet sludge (m³) / Wastewater treated (m³)` reported in `m³/m³` alongside exact `L/m³` equivalent (`m³/m³ × 1,000`).
  - 7 Nov 2026: `7,000 L / 195.1 m³ = 0.0359 m³/m³` (`35.88 L/m³`, Provisional DAF).
  - 8 Nov 2026: `7,100 L / 194.3 m³ = 0.0365 m³/m³` (`36.54 L/m³`, Provisional DAF).
  - 6,000 L MBR pit shifts are classified as `transferred_between_units` and excluded from confirmed generation; `includeMbrScenario=true` scopes transfers strictly to the designated MBR stream (`mbrStreamId`).
- **Metric B (Wet Mass Intensity)**: `Wet sludge mass (kg) / Wastewater treated (m³)`. Uses directly weighed mass or stream-matched measured/approved-assumption sludge density (`sludge_density_assumptions`); records relying on approved density assumptions are tagged `estimated`.
- **Metric C (Dry-Solids Intensity)**: `(Wet sludge mass × Stream-matched TS%/100) / Wastewater treated (m³)`. Strictly matches verified, non-invalidated TS% by `stream_id` and reporting period (or via auditable `generation_ts_overrides`). Never substitutes TS% across unrelated streams.
- **Metric D (TSS Mass Balance)**: `(Influent Flow × Influent TSS - Effluent Flow × Effluent TSS) / 1000` (kg/day & kg/m³). Requires explicit `effluent_flow` unless `assume_equal_flow` is explicitly checked (`provisional`).
