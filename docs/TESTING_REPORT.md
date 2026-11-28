# Final Engineering Correction — Test and Smoke Report

## Results

Validation ran on Windows with Node.js v24.22.0 and npm 11.19.1.

| Command/check | Result |
|---|---|
| `npm test` | Passed: 73 tests, 73 passed, 0 failed, 0 skipped. |
| `npm run lint` | Passed (`tsc --noEmit`). |
| `npm run build` | Passed; Vite 8.4.0 generated the production frontend. |
| Production startup smoke test | Passed on `127.0.0.1` with an isolated temporary SQLite database. `/api/v1/health` returned `200` with SQLite status `ok`; the frontend returned `200` and served the application shell. |
| Graceful shutdown | Passed through the authenticated local shutdown endpoint; the health endpoint stopped responding afterward. Temporary database and log files were removed. |
| Migration regression tests | Passed: existing chemical logs survive the zero-consumption schema migration; legacy inferred sludge-density values retain their numeric values while being marked unverified. |

`npm ci` was not rerun for this correction because dependency versions did not change. The test script changed only to include the new migration regression file.

## Regression coverage

- Measured and explicitly approved density are distinguished; unspecified/unverified density does not produce mass, while direct measured mass remains valid.
- Assumption-based wet- and dry-solids results are labelled `estimated`.
- Financial cost inputs reject negative, NaN, and infinite values; throughput must be positive; payback is withheld unless annual savings are positive.
- Inventory tests cover earlier movements, multiple verified measurements, timestamped same-day cutoffs, unknown date-only cutoffs, future movements, missing baselines, incompatible units, and negative reconstruction.
- Unavailable inventory forecasts suppress exhaustion predictions and require physical verification.
- Chemical reconciliation tests cover missing receipts/manual logs, explicit zero consumption, incompatible units, unverified density, and discrepancies.
- API integration confirms exact chemical-product and reporting-period matching, including same-name products, and checks dashboard values against storage and chemical APIs.

## Build warnings

The production build succeeds with two non-blocking Vite warnings:

- `vite.config.ts` uses `__dirname`, which is not supported by Vite's planned native config loader.
- The largest JavaScript bundle is 1,593.77 kB, above Vite's 500 kB advisory threshold.

## Remaining limitations

- Storage and movement entry APIs currently accept date-only values. Same-day transaction ordering therefore cannot be inferred; reconstruction returns unavailable and requires physical verification when a date-only movement shares a date with its baseline. If reliable timestamps are recorded in the database, only movements strictly after the baseline timestamp are applied.
- Migration 011 conservatively marks legacy density provenance inferred by migration 002 as unverified. Operators must confirm those values before relying on density-derived mass; directly measured mass is unaffected.
- Reconciliation uses ISO reporting-period dates and record dates within the requested range. Free-text reporting-period labels do not match date ranges and are treated as missing manual records.
- Core calculations and database operation do not require Gemini connectivity. AI-generated content is not verified engineering, laboratory, or regulatory evidence.
- No plant measurements, laboratory results, or regulatory approvals were generated or inferred.
