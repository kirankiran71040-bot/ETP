# Migration and Deployment Notes

## Database

- Migrations 010–011 are added to the existing sequential migrations 001–009. Migration 010 rebuilds `daily_chemical_logs` with a nonnegative quantity constraint while copying every existing column and row; migration 011 downgrades density provenance inferred by migration 002 to `unspecified`/`unverified` for rows created before that migration was applied. Numeric density and all other operational values remain intact.
- Existing database records are not reset, reseeded, or copied into a demonstration database. Initial demonstration records are inserted only when the database contains no plants and carry the `illustrative_demonstration` label.
- Inventory history reconstruction selects the latest applicable confirmed physical snapshot or verified opening balance. Same-date baselines with unknown or conflicting ordering are unavailable unless they represent the same recorded quantity and unit.
- The reference date is inclusive through end-of-day. Movements on the baseline date are applied only when both the baseline and movement have timestamps establishing that the movement occurred strictly afterward. Date-only same-day records have an unknown cutoff and require physical verification. Movements after the reference date are excluded.
- Invalid/unconvertible measurements and negative reconstructed quantities are unavailable and request investigation/physical verification; no current value is substituted for a historical value.
- Sludge density values backfilled as measured by migration 002 lack recoverable provenance; migration 011 retains their values but marks them unverified. Confirm their source before relying on density-derived mass. Direct mass measurements are unaffected.
- Chemical reconciliation matches linked records by plant, exact product ID, reporting-period range, and record-date range. Missing manual logs are not treated as zero; explicit zero logs are supported after migration 010.

## Windows deployment

- Run `setup.bat` from any working directory; it enters the script directory, validates Node.js 22.12+, performs `npm ci`, type-checks, tests, and builds. Any failed step returns failure.
- `start_app.bat` starts production mode and tracks only the process it creates. It requires the health endpoint to pass before reporting readiness.
- `stop_app.bat` verifies executable and startup script identity and asks the running server to shut down through a random per-run token. The server closes HTTP, checkpoints SQLite, and closes the database. The script does not forcibly kill an unresponsive process.
- Local network binding defaults to 127.0.0.1. External binding requires explicit `HOST` and `ETP_ALLOW_EXTERNAL=true` configuration.

## Database backups/restoration

- Create a consistent single-file backup using `npm run db:backup` or the online backup API. The SQLite backup API captures committed WAL contents; live `-wal`/`-shm` sidecars are not distributed as backup files.
- Stop the application before restoration. Run `npm run db:restore -- <filename.db>` where the file is directly under `data/backups/`. The command validates SQLite integrity, stages and validates the restore, creates a pre-restore backup, and preserves the previous database file.
- Keep backups access-controlled and test restoration against a non-production copy before relying on them for disaster recovery.

## Deployment source

The deployment archive should contain active source and documentation only. Exclude `backend - Copy`, `src - Copy`, `.aistudio - Copy`, `.aistudio`, `node_modules`, `dist`, logs, PID/lock files, and `data/` operational records. The workspace copies are not deleted by these changes.
