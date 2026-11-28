# 03. System Architecture

## Local-First Full-Stack Architecture
- **Server Entry**: `server.ts` runs Express on `http://127.0.0.1:3000`, mounting Vite middlewares in development and static `dist/` in production.
- **API Layer**: Modular REST routes under `/api/v1/*` (`backend/api/routes/`).
- **Engineering Services**: Pure calculation engine (`backend/services/calculations/engineeringCalculations.ts`) and rule-based diagnostics (`backend/services/troubleshooting/rulesEngine.ts`).
- **Database**: SQLite via Node.js native `node:sqlite` (`data/sludge_management.db`) with WAL mode, foreign keys, schema migrations, and online backups.
- **Frontend**: React 19 + TypeScript + Vite + Tailwind CSS v4 + Recharts + jsPDF under `src/`.
