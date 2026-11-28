# 12. Technology & Cost Comparison

## 5-Criteria Multi-Criteria Decision Analysis (MCDA)
1. **Criteria & Weight Validation**: Comparisons evaluate five explicit criteria whose weights must sum to `100%`:
   - **Technical Feasibility** (1–5 benefit score)
   - **Capital Cost (CAPEX, ₹)** (min-max lower-is-better normalization from supplier quotations)
   - **Operating Cost (OPEX, ₹/t DS)** (min-max lower-is-better normalization from `technology_operating_costs`)
   - **Environmental & Regulatory Compliance** (1–5 benefit score)
   - **Operational Suitability** (1–5 benefit score)
2. **Strict Separation of CAPEX & OPEX**: Capital expenditure quotes (`INR`) are never blended into annual operating cost or unit dry-solids cost (`₹/tonne DS`). Simple payback period is computed only when both CAPEX and `annualBaselineCostInr` are explicitly provided and yield positive net savings.
3. **Site Trial vs Literature Separation & Missing-Data Gate**: Options relying on reference assumptions (`is_reference_assumption = 1`) are labelled `preliminary_comparison` rather than `validated_comparison`. If any candidate lacks a CAPEX quotation, OPEX/t DS basis, or any of the three 1–5 engineering scores, automated ranking is blocked (`ranking_allowed = 0`, `comparison_status = 'data_incomplete'`).

## Gap Analysis Register
Tracks plant-specific readiness gaps across thickening, dewatering, cake handling, lab characterisation, and disposal pathways with owner, target milestone, and verification status.
