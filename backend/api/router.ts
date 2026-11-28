import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { createPlantsConfigRouter } from './routes/plantsConfig';
import { createGenerationRouter } from './routes/generation';
import { createCharacterisationRouter } from './routes/characterisation';
import { createHandlingAndBatchesRouter } from './routes/handlingAndBatches';
import { createInventoryAndStorageRouter } from './routes/inventoryAndStorage';
import { createComplianceAndDisposalRouter } from './routes/complianceAndDisposal';
import { createTechnologyAndReportsRouter } from './routes/technologyAndReports';
import { createChemicalsRouter } from './routes/chemicals';
import { createStorageForecastAndRecommendationsRouter } from './routes/storageForecastAndRecommendations';

export function createApiV1Router(db: DatabaseSync): Router {
  const router = Router();

  router.get('/health', (_req, res) => {
    res.json({ status: 'ok', database: 'sqlite', timestamp: new Date().toISOString() });
  });

  router.use(createPlantsConfigRouter(db));
  router.use(createGenerationRouter(db));
  router.use(createCharacterisationRouter(db));
  router.use(createHandlingAndBatchesRouter(db));
  router.use(createInventoryAndStorageRouter(db));
  router.use(createComplianceAndDisposalRouter(db));
  router.use(createTechnologyAndReportsRouter(db));
  router.use(createChemicalsRouter(db));
  router.use(createStorageForecastAndRecommendationsRouter(db));

  return router;
}
