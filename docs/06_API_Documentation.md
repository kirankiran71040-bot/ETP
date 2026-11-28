# 06. REST API Documentation (`/api/v1`)

- `GET /api/v1/health` — Server and SQLite status
- `GET/POST/PUT /api/v1/plants`, `/configurations`, `/treatment-stages`, `/sludge-streams`, `/equipment`, `/measurement-points` (all cross-plant foreign keys strictly rejected with HTTP 400)
- `GET/POST/PUT /api/v1/daily-operations` (Option A volume or Option B `wastewaterMassKg` + density, explicit `assumeEqualFlow`), `GET/POST/PUT/DELETE /sludge-events`, `GET /generation` (supports `includeProvisional`, `includeMbrScenario`, `mbrStreamId`), `GET/POST/DELETE /generation/ts-overrides` & `/generation/ts-override`, `GET/POST /density-assumptions`
- `GET/POST /api/v1/samples`, `PUT /samples/:id/invalidate`, `GET/POST /laboratory-results`, `PUT /laboratory-results/:id/verify`, `PUT /laboratory-results/:id/invalidate`, `GET/POST /raw-tests`
- `GET/POST/PUT /api/v1/handling-issues`, `POST /corrective-actions`, `GET /handling-diagnostics`, `GET/POST/PUT /troubleshooting-thresholds`, `GET/POST /batches`, `/handling-stages`, `/batch-adjustments`, `/batch-splits`
- `GET/POST /api/v1/storage`, `/inventory`, `/inspections`
- `GET /api/v1/compliance/references`, `GET/PUT /compliance/applicability-rules`, `GET/POST /compliance/documents`, `/compliance/conditions`, `GET/POST/PUT /compliance/tasks`, `POST /compliance/classifications`
- `GET/POST /api/v1/transporters`, `/destinations`, `GET/POST /dispatches`, `PUT /dispatches/:id/receive`, `PUT /dispatches/:id/resolve-discrepancy`, `POST /disposal-evidence`, `PUT /disposal-evidence/:id/verify`
- `GET/POST /api/v1/technologies`, `PUT /technologies/:id/scores`, `POST /technologies/quotations`, `POST /technologies/operating-costs`, `GET/POST /technology-comparisons`
- `GET/POST/PUT /api/v1/gap-analyses`, `/attachments`, `/dashboard`, `/reports`, `/settings`, `/backups`, `/audit-logs`
