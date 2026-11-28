# ETP Sludge Intelligence — Industrial Sludge Management & Safe-Handling System

A local-first industrial operational monitoring and decision-support application for Effluent Treatment Plants (ETPs), tracking sludge from wastewater treatment and generation through laboratory characterisation, handling diagnostics, volume reduction, storage inventory, regulatory compliance, transportation/disposal traceability, and technology cost analysis.

## Technology Stack

- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS v4, Recharts, Lucide React, React Router, jsPDF + AutoTable
- **Backend**: Node.js (v22.5+ built-in `node:sqlite`), Express, TypeScript (`tsx`), Zod, Multer
- **Database**: Local SQLite stored at `data/sludge_management.db` (WAL mode, foreign keys enforced, idempotent schema migrations, audit log)

> **Environment Note**: While Python/FastAPI was listed as the preferred local stack in the initial brief, this runtime executes as an integrated Node.js/Express + Vite full-stack server on port 3000 with Node's native SQLite engine (`node:sqlite`), preserving 100% of the REST API architecture (`/api/v1/*`), SQLite persistence, calculation provenance, unit tests, and local-first Windows execution scripts.

## Local Setup & Execution (Windows)

1. Install **Node.js v22.12 or newer** and npm. The app requires Node's built-in `node:sqlite`; Vite 8 also requires a current Node runtime.
2. Run `setup.bat`. It resolves its own directory, runs `npm ci` from `package-lock.json`, then stops on type-check, test, or production-build failure.
3. Run `start_app.bat` to launch the production server on `http://127.0.0.1:3000`. Startup is reported only after `/api/v1/health` responds successfully.
4. Run `stop_app.bat` for authenticated graceful shutdown and SQLite WAL checkpointing. It verifies the PID and command line, and will not force-kill a process.

The server binds to loopback (`127.0.0.1`) by default in both development and production. To permit LAN/external access, explicitly configure both `HOST` to a non-loopback IP and `ETP_ALLOW_EXTERNAL=true`; do this only behind suitable network controls. `PORT` defaults to `3000`.

## Manual Commands

- `npm ci` — install the exact versions in `package-lock.json`
- `npm test` — run unit and integration tests (`node:test`)
- `npm run dev` — run development server (Express + Vite middlewares on port 3000)
- `npm run build` — build production frontend bundle into `dist/`
- `npm start` — Windows-compatible production server serving `dist/` and `/api/v1/*`
- `npm run lint` — run TypeScript static typecheck (`tsc --noEmit`)
- `npm run db:backup` — create and integrity-check a consistent SQLite backup in `data/backups/`
- `npm run db:restore -- <backup-file.db>` — restore a verified backup after stopping the application; first creates a pre-restore backup of the current database

Backups are made with SQLite's online backup API and are single `.db` files; do not copy live `-wal` or `-shm` files as backups. Restore requires the app to be stopped. Never replace a live database by copying only its main file while the application is open.

An empty database is initialized with records explicitly labeled `illustrative_demonstration`; these example records are not measurements from an operating industrial plant. Existing non-empty databases are not reseeded. Keep real plant records in their separate database and back them up before deployment or migration. Schema migrations 001–011 preserve existing records; migration 010 allows explicitly recorded zero chemical consumption, and migration 011 marks legacy density values with inferred provenance as unverified without deleting the values.

Sludge volume-to-mass calculations require confirmed measured density or an explicitly approved assumption with a source. Directly recorded mass remains usable without density. Storage reconstruction uses movements strictly after a known measurement cutoff through the end of the requested reference date; if date-only records leave same-day ordering ambiguous, forecasts are unavailable and physical verification is required. Chemical reconciliation keeps stock-derived consumption separate and reports manual reconciliation unavailable when no manual logs exist; a recorded zero is valid. Product-linked reconciliation uses exact chemical IDs and reporting periods.

Core calculations, manual data entry, reporting, and SQLite operations do not require Gemini connectivity. Any future/optional online AI integration is non-core; no Gemini key is required to run the core application. Do not treat AI-generated content as verified engineering, laboratory, or regulatory evidence.

Source and deployment packages omit duplicate `*- Copy` snapshots, `.aistudio` workspaces, build output, installed dependencies, logs, and live operational databases. These original folders and database files are left untouched in the developer workspace.

## Documentation

Complete engineering and software documentation is located in `docs/`:
- `docs/00_Project_Overview.md` through `docs/17_External_Datasets_and_Model_Assessment.md`
- `docs/reference/` for supplied plant documents and regulatory materials.
- `docs/MIGRATION_NOTES.md` for source packaging, migration, backup, and restore procedures.
- `docs/TESTING_REPORT.md` for final command results, smoke checks, warnings, and remaining limitations.
