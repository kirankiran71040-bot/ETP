# 13. Data Quality & Audit Rules

## Data Quality Classifications
Every engineering record carries explicit quality metadata:
- **`confirmed`**: Verified by weighbridge ticket, accredited lab report, or verified closure evidence.
- **`provisional`**: Operational estimate pending confirmation (e.g., Provit Foods DAF `7,000 L` and `7,100 L`, equal-flow TSS assumptions, or TS sample overrides).
- **`estimated`**: Derived from an explicit, documented, plant-approved sludge or wastewater density assumption (`sludge_density_assumptions` / `assumed_wastewater_density_kg_m3`).
- **`pending_verification`**: Parameter recorded without full test protocol metadata (e.g., `940 mL/L` and `950 mL/L` aeration settling without confirmed SV30/MLSS duration).
- **`unavailable`**: Missing laboratory, density, or flow measurement; displayed transparently without cross-stream substitution or hidden defaults.

## Lifecycle, Closure & Audit Immutability Safeguards
- **Lab Sample & Result Invalidation**: Samples and results can be invalidated (`is_invalidated = 1`) with mandatory reason and optional superseding link (`superseded_by_*`); invalidated records are excluded from generation calculations, diagnostics, trends, and exports.
- **Controlled 8-State Disposal Closure**: Dispatches progress through `in_transit` → `received` / `discrepancy_review` → `discrepancy_resolved` → `evidence_submitted` → `evidence_verified` → `closed` with `dispatch_status_history`, discrepancy tolerance gating, separate evidence verification, and hazardous-waste transporter/destination authorisation gates.
- **Append-Only Application Audit Ledger**: SQLite triggers (`trg_audit_logs_no_update`, `trg_audit_logs_no_delete`) block updates and deletions on `audit_logs` within application storage, with `related_batch_id` and `related_dispatch_id` entity links.
