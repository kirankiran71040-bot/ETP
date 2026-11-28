# 02. Problem-to-Solution Engineering Mapping

| Original Problem | Engineering Solution | Software Module | Required Data | Calculation / Workflow | Expected Result | Test Case |
|---|---|---|---|---|---|---|
| 1. Unknown generation | Event classification separating new generation vs transfers/inventory; 4 intensity metrics | Sludge Generation | Daily wastewater, sludge events, density, TS%, TSS | `L/m³`, `kg/tonne`, `kg DS/tonne`, TSS mass balance | 35.88 L/m³ (7 Nov) & 36.54 L/m³ (8 Nov) provisional; 6,000 L MBR transfer excluded | `Test 4, 5, 6, 8` |
| 2. Inadequate characterisation | Dual direct lab result & raw gravimetric/settling/cake calculation | Sludge Characterisation | Container weights, cylinder volume & time, cake weights | `(Wet-Dry)/Wet×100`, `Settled/InitialL` | 85% moisture / 15% TS; 250 mL/L settling | `Test 1, 2` |
| 3. Handling difficulties | Transparent rule-based diagnostics + before/after corrective actions | Handling Performance | Settling trend, cake moisture, drying series, inspections | Rule triggers with possible causes & disclaimers | Investigation guidance without invented dosing | `Handling API test` |
| 4. High volume & cost | Sequential batch reduction + separated liquid + solids conservation | Volume Reduction | Before/after volumes, mass, TS% | Stage % & Overall % reduction | 40% thickening, 66.67% dewatering, 80% overall | `Test 3` |
| 5. Environmental & compliance risks | Audited storage ledger, KSPCB consent extraction, Form 10 disposal closure | Inventory, Compliance & Disposal | Signed CTO/CCA, lab reports, movement ledger, certificates | `Open + Add - Rem ± Adj`; block premature closure | Pending consent alert until signed KSPCB uploaded | `Test 7 + API test` |
| 6. Technology selection | Separate CAPEX/OPEX, ₹/tonne DS, missing-data ranking block | Technology & Cost Analysis | Supplier quotes, annual OPEX, tonnes DS/year | `Annual OPEX / Tonnes DS` | Ranking blocked when quotes/OPEX missing | `Tech comparison test` |
