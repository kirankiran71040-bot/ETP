# 10. Inventory & Storage Management

## Storage Inventory Ledger Equation
For every configured containment unit (e.g., Sludge Holding Tank `77.7 m³`, Equalisation Tank, Intermediate Tank `124.8 m³`, Cake Storage Bay):
- `Closing Inventory = Opening Inventory + Confirmed Additions - Confirmed Removals ± Audited Adjustments`
- `Capacity Utilisation (%) = (Closing Inventory / Design Capacity) × 100`

## Double-Count & Unit Integrity Safeguards
1. **Internal Transfer Isolation**: Movement types `internal_transfer` (e.g., MBR to Sludge Holding Tank `6,000 L`) move volume/mass between on-site units without adding to daily `new_sludge_generation`.
2. **Provisional vs Confirmed Separation**: Provisional operational estimates (such as DAF `7,000 L` and `7,100 L` entries) are visibly marked `provisional` and distinguished from weighed/lab-confirmed cake or tank transfers.
3. **Mandatory Audit Reason**: Direct `adjustment` movements require a non-empty reason and create an immutable entry in `audit_logs`.
4. **Containment Inspection Tracking**: Records bund integrity, overflow/alarm status, odour/vector control, and roof/leachate cover condition per storage unit.
