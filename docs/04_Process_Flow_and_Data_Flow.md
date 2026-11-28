# 04. Process Flow and Data Flow

## Dynamic Process Graph
The UI component `ProcessFlowMap` renders treatment stages (`treatment_stages`), effluent/sludge connections (`stage_connections`), and sludge output streams (`sludge_streams`) directly from SQLite.

## Provit Foods Demonstration Flow
- Effluent Train: `Collection Tank (407 m³)` → `Equalisation Tank (capacity unconfirmed; ~30,000 L level obs.)` → `DAF Unit (process unit)` → `Anoxic Tank (81.4 m³)` → `Aeration Tanks 1 & 2 (273.8 & 155.4 m³)` → `MBR Tank (59.94 m³)` → `Intermediate Tank (124.8 m³)` → `Treated Water Tank (277.5 m³)`.
- Sludge Streams:
  - `STR-DAF-01`: DAF sludge (`7,000 L` on 7 Nov, `7,100 L` on 8 Nov) — provisional generation pending classification verification.
  - `STR-MBR-01`: MBR sludge (`6,000 L/d`) shifted to `MBR Sludge Transfer Pit` — classified as unit transfer, excluded from confirmed generation.
