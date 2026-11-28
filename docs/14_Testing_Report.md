# 14. Testing Report

## Test Suite Architecture
1. **Deterministic Calculation & Rules Unit Tests (`backend/services/calculations/engineeringCalculations.test.ts`, `src/services/operatorLogParser.test.ts`, `src/utils/intensityTrend.test.ts`)**:
   - Uses `node:test` and `node:assert/strict` executed via `tsx --test`.
   - Verifies Provit Foods demonstration dates (`7 Nov 2026`: `195,100 L` WW + `7,000 L` DAF -> `0.0359 m³/m³` / `35.88 L/m³`, `6,000 L` MBR excluded; `8 Nov 2026`: `194,300 L` WW + `7,100 L` DAF -> `0.0365 m³/m³` / `36.54 L/m³`).
   - Verifies Option A/B wastewater resolution (`resolveWastewaterVolumeM3`), approved sludge density assumptions (`estimated` status), explicit `assumeEqualFlow` TSS mass balance gating, Method B gravimetric Moisture/TS, settling `mL/L`, batch stage continuity & separated-liquid TS%, 5-criteria MCDA comparison blocking & ranking, and configurable diagnostic thresholds.
2. **Full-Stack API & SQLite Integration Tests (`backend/api/integration.test.ts`)**:
   - Boots the Express API against an isolated SQLite database (`node:sqlite` with WAL + foreign keys).
   - Verifies plant configuration, Option B wastewater mass+density, stream-scoped TS% isolation + `generation/ts-override` + `density-assumptions`, sample/result invalidation (`PUT /samples/:id/invalidate`), batch continuity error (`400`) + `batch-splits`, 8-state disposal closure (`received` -> `discrepancy_review` -> `discrepancy_resolved` -> `evidence_submitted` -> `closed`) + hazardous transporter gate, 5-criteria technology comparison (`PUT /technologies/:id/scores` + quotes + OPEX), configurable applicability rules, cross-plant FK rejection (`400`), SQLite persistence across reopen, and append-only `audit_logs` triggers.
3. **TypeScript Static Check & Production Build**:
   - `npm run lint` (`tsc --noEmit`)
   - `npm run build` (`vite build`)
4. **End-to-End Browser Verification (`playwright-cli`)**:
   - Headless Chromium verification across desktop (`1440×900`) and mobile (`390×844`) viewports with zero runtime console errors, failed API requests, or mobile horizontal overflow.

## Latest Executed Run Summary
- **Automated Test Suite (`npm test`)**: 20/20 tests passing across calculation, API integration, operator log parser, and 30-day intensity trend modules.
- **TypeScript Static Check (`npm run lint` / `tsc --noEmit`)**: Verified zero type errors across frontend and backend modules.
- **Production Bundle Build (`npm run build` / `vite build`)**: Verified clean Vite compilation.
- **Headless Chromium Browser Verification (`playwright-cli`)**: Verified desktop (`1440×900`) and mobile (`390×844`) views, zero console errors, interactive module routes, and layout alignment after fixes.
