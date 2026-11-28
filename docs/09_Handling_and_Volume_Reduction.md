# 09. Handling Performance & Volume Reduction

## Handling Performance & Configurable Diagnostics
- **Supported Stages**: Thickening, Dewatering, Drying / Stabilisation, Conditioning, Storage.
- **Deterministic Rules Engine (`backend/services/troubleshooting/rulesEngine.ts`)**:
  - **Configurable Plant/Stream Thresholds (`troubleshooting_thresholds`)**: Limits (`settling_increase_delta`, `cake_moisture_high_pct`, `drying_min_drop_pct`) are stored per plant/stream with engineering justification and editable via UI/API rather than hardcoded.
  - **Unverified Settling Protocol**: Separates settling observations lacking confirmed duration/method (`pending_verification`, e.g., Provit Foods 940 and 950 mL/L records) from SV30/MLSS diagnosis.
  - **Settling Worsening Trend & Cake Moisture**: Compares comparable-duration settling deltas and repeated filter-cake moisture measurements against the active configured thresholds, and links corrective action status and before/after comparisons directly to each finding.
  - **Drying Stagnation, Oil & Grease Basis, and Storage Defects**: Flags drying moisture drops below configured minimums, Oil & Grease sample basis verification, and open storage containment defects.

## Volume Reduction Batch Engine
Sequential stage transitions enforce inter-stage continuity and solids conservation (`backend/services/calculations/engineeringCalculations.ts`):
- **Stage Wet Volume Continuity**: Each stage's `before_volume_l` must match the prior stage's `after_volume_l` within `batch_continuity_tolerance_pct` (default `1.0%`), unless an explicit `batch_volume_adjustments` entry (`POST /batch-adjustments`), `batch_splits` entry (`POST /batch-splits`), or `continuity_override_reason` is logged.
- **Stage & Overall Reduction (%)**: `((V_before - V_after) / V_before) × 100` and `((V_initial - V_final) / V_initial) × 100`.
- **Dry Solids Conservation & Separated Liquid TS%**: Tracks `DS_in = M_in × (TS_in / 100)` vs `DS_out = M_out × (TS_out / 100)` plus measured `separated_liquid_l × separated_liquid_ts_pct / 100` when filtrate/centrate solids are measured.
