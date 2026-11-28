import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateChemicalDoseAndCost,
  calculateChemicalReconciliation,
  computeChemicalSludgeAssociation,
  calculateStorageForecast,
  calculateSystemStorageBalance,
  evaluateHandlingRecommendations,
  getPlantCurrentReportingDate,
  RecommendationTechnologyInput,
} from './operationsIntelligence';
import { EngineeringValidationError } from './engineeringCalculations';

// ============================================================================
// CHEMICAL DOSE & COST TESTS
// ============================================================================

test('Chemical dose: mass-based chemical with known wastewater volume', () => {
  // 20 kg PAC in 200 m3 (200,000 L) => 20 * 1,000,000 / 200,000 = 100 mg/L
  const res = calculateChemicalDoseAndCost({
    chemicalName: 'PAC Powder',
    quantityConsumed: 20,
    unit: 'kg',
    wastewaterVolume: 200,
    wastewaterUnit: 'm3',
    unitPriceInr: 45,
    priceUnit: 'per_kg',
  });
  assert.equal(res.consumptionBasis, 'mass_based');
  assert.equal(res.chemicalMassKg, 20);
  assert.equal(res.wastewaterVolumeL, 200000);
  assert.equal(res.productDoseMgL, 100);
  assert.equal(res.activeDoseMgL, null);
  assert.equal(res.consumptionKgPerM3, 0.1);
  assert.equal(res.totalCostInr, 900);
});

test('Chemical dose: liquid chemical with verified density converts L -> kg -> mg/L accurately', () => {
  // 100 L liquid PAC with density 1250 kg/m3 => 125 kg in 250 m3 (250,000 L) => 500 mg/L
  const res = calculateChemicalDoseAndCost({
    chemicalName: 'Liquid PAC 18%',
    quantityConsumed: 100,
    unit: 'L',
    densityKgM3: 1250,
    densityVerificationStatus: 'confirmed',
    wastewaterVolume: 250,
    wastewaterUnit: 'm3',
  });
  assert.equal(res.consumptionBasis, 'volume_based');
  assert.equal(res.chemicalVolumeL, 100);
  assert.equal(res.chemicalMassKg, 125);
  assert.equal(res.productDoseMgL, 500);
  assert.equal(res.consumptionLPerM3, 0.4);
});

test('Chemical dose: liquid chemical without verified density refuses 1 L = 1 kg assumption', () => {
  const res = calculateChemicalDoseAndCost({
    chemicalName: 'Liquid Polymer',
    quantityConsumed: 50,
    unit: 'L',
    densityKgM3: 1050,
    densityVerificationStatus: 'unverified',
    wastewaterVolume: 200,
    wastewaterUnit: 'm3',
  });
  assert.equal(res.chemicalMassKg, null);
  assert.equal(res.productDoseMgL, null);
  assert.equal(res.consumptionLPerM3, 0.25);
  assert.equal(res.doseStatusMessage, 'Dose unavailable — insufficient measurement data.');
  assert.match(res.provenance.warnings.join(' '), /1 L is NOT assumed equal to 1 kg/);
});

test('Chemical dose: active concentration % distinguishes product dose vs active chemical dose', () => {
  // 50 kg of 10% active NaOCl in 250,000 L => product dose 200 mg/L, active dose 20 mg/L
  const res = calculateChemicalDoseAndCost({
    chemicalName: 'Sodium Hypochlorite',
    quantityConsumed: 50,
    unit: 'kg',
    activeConcentrationPct: 10,
    wastewaterVolume: 250,
    wastewaterUnit: 'm3',
  });
  assert.equal(res.productDoseMgL, 200);
  assert.equal(res.activeDoseMgL, 20);
  assert.equal(res.activeMassKg, 5);
});

test('Chemical dose: missing chemical quantity returns unavailable', () => {
  const res = calculateChemicalDoseAndCost({
    chemicalName: 'Alum',
    quantityConsumed: null,
    unit: 'kg',
    wastewaterVolume: 100,
    wastewaterUnit: 'm3',
  });
  assert.equal(res.productDoseMgL, null);
  assert.equal(res.doseStatusMessage, 'Dose unavailable — insufficient measurement data.');
});

test('Chemical dose: missing wastewater volume returns explicit matching-flow missing message', () => {
  const res = calculateChemicalDoseAndCost({
    chemicalName: 'Alum',
    quantityConsumed: 25,
    unit: 'kg',
    wastewaterVolume: null,
    wastewaterUnit: 'm3',
  });
  assert.equal(res.productDoseMgL, null);
  assert.equal(res.doseStatusMessage, 'Dose unavailable — matching wastewater flow data is missing.');
});

test('Chemical dose: invalid unit throws EngineeringValidationError', () => {
  assert.throws(
    () =>
      calculateChemicalDoseAndCost({
        chemicalName: 'Alum',
        quantityConsumed: 25,
        unit: 'gallons',
        wastewaterVolume: 100,
        wastewaterUnit: 'm3',
      }),
    EngineeringValidationError
  );
});

test('Chemical dose: incompatible cost unit basis (per_kg for unverified liquid) suppresses fabricated cost', () => {
  const res = calculateChemicalDoseAndCost({
    chemicalName: 'Liquid Ferric',
    quantityConsumed: 40,
    unit: 'L',
    densityVerificationStatus: 'unverified',
    wastewaterVolume: 100,
    wastewaterUnit: 'm3',
    unitPriceInr: 30,
    priceUnit: 'per_kg',
  });
  assert.equal(res.totalCostInr, null);
  assert.match(res.costWarning || '', /requires chemical mass or verified density/);
});

test('Chemical-sludge association includes explicit non-causation disclaimer', () => {
  const assoc = computeChemicalSludgeAssociation([
    { date: '2026-11-01', productDoseMgL: 40, chemicalKgPerM3: 0.04, wetSludgeIntensityM3M3: 0.03, drySolidsIntensityKgM3: null },
    { date: '2026-11-02', productDoseMgL: 60, chemicalKgPerM3: 0.06, wetSludgeIntensityM3M3: 0.04, drySolidsIntensityKgM3: null },
    { date: '2026-11-03', productDoseMgL: 80, chemicalKgPerM3: 0.08, wetSludgeIntensityM3M3: 0.05, drySolidsIntensityKgM3: null },
  ]);
  assert.equal(assoc.pairedDaysCount, 3);
  assert.equal(assoc.pearsonCorrelationDoseVsWetIntensity, 1);
  assert.match(assoc.causationDisclaimer, /does NOT prove causation/);
  assert.match(assoc.observationNote, /does NOT prove causation/);
});

// ============================================================================
// PART 8B: CHEMICAL INVENTORY RECONCILIATION TESTS
// ============================================================================

test('Chemical reconciliation: Opening + Receipts - Closing matches manual consumption within tolerance', () => {
  const manualLogs = [
    { id: 1, quantity: 35, unit: 'kg' },
    { id: 2, quantity: 40, unit: 'kg' },
  ];
  const res = calculateChemicalReconciliation({
    chemicalName: 'PAC Powder',
    openingStockQty: 200,
    receiptsQty: 100,
    closingStockQty: 225,
    stockUnit: 'kg',
    manualLogs,
  });
  assert.equal(res.calculatedConsumptionQty, 75);
  assert.equal(res.manualConsumptionQty, 75);
  assert.equal(res.discrepancyQty, 0);
  assert.equal(res.discrepancyPct, 0);
  assert.equal(res.reconciliationStatus, 'matched');
});

test('Chemical reconciliation: discrepancy flags review without modifying manual log records', () => {
  const manualLogs = [
    { id: 10, quantity: 30, unit: 'kg' },
    { id: 11, quantity: 30, unit: 'kg' },
  ];
  const snapshotBefore = JSON.stringify(manualLogs);
  const res = calculateChemicalReconciliation({
    chemicalName: 'Alum',
    openingStockQty: 150,
    receiptsQty: 50,
    closingStockQty: 110,
    stockUnit: 'kg',
    manualLogs,
  });
  assert.equal(res.calculatedConsumptionQty, 90);
  assert.equal(res.manualConsumptionQty, 60);
  assert.equal(res.discrepancyQty, 30);
  assert.equal(res.discrepancyPct, 50);
  assert.equal(res.reconciliationStatus, 'discrepancy_review_required');
  assert.match(res.statusMessage, /Manual logs were not overwritten/);
  assert.equal(JSON.stringify(manualLogs), snapshotBefore);
});

test('Chemical reconciliation: missing receipts are NOT assumed zero', () => {
  const res = calculateChemicalReconciliation({
    chemicalName: 'Lime',
    openingStockQty: 100,
    receiptsQty: null,
    closingStockQty: 60,
    stockUnit: 'kg',
    manualLogs: [{ id: 1, quantity: 40, unit: 'kg' }],
  });
  assert.equal(res.reconciliationStatus, 'unavailable_missing_stock');
  assert.equal(res.calculatedConsumptionQty, null);
  assert.match(res.missingInputs.join(' '), /missing receipts are not assumed zero/i);
});

test('Chemical reconciliation: missing manual logs remain unavailable while stock consumption is retained', () => {
  const res = calculateChemicalReconciliation({
    chemicalName: 'PAC',
    openingStockQty: 100,
    receiptsQty: 20,
    closingStockQty: 80,
    stockUnit: 'kg',
    manualLogs: [],
  });
  assert.equal(res.calculatedConsumptionQty, 40);
  assert.equal(res.manualConsumptionQty, null);
  assert.equal(res.discrepancyQty, null);
  assert.equal(res.reconciliationStatus, 'unavailable_missing_manual');
  assert.match(res.statusMessage, /zero consumption was not assumed/i);
});

test('Chemical reconciliation: an explicitly recorded zero manual consumption is valid', () => {
  const res = calculateChemicalReconciliation({
    chemicalName: 'PAC',
    openingStockQty: 100,
    receiptsQty: 0,
    closingStockQty: 100,
    stockUnit: 'kg',
    manualLogs: [{ id: 1, quantity: 0, unit: 'kg' }],
  });
  assert.equal(res.manualConsumptionQty, 0);
  assert.equal(res.calculatedConsumptionQty, 0);
  assert.equal(res.discrepancyQty, 0);
  assert.equal(res.reconciliationStatus, 'matched');
});

test('Chemical reconciliation: rejects mixing kg stock and L logs without verified density, allows with confirmed density', () => {
  const unverified = calculateChemicalReconciliation({
    chemicalName: 'Liquid PAC',
    openingStockQty: 500,
    receiptsQty: 0,
    closingStockQty: 380,
    stockUnit: 'kg',
    manualLogs: [{ id: 1, quantity: 100, unit: 'L' }],
    densityKgM3: 1200,
    densityVerificationStatus: 'unverified',
  });
  assert.equal(unverified.reconciliationStatus, 'unavailable_unit_mismatch');
  assert.equal(unverified.discrepancyQty, null);

  const verified = calculateChemicalReconciliation({
    chemicalName: 'Liquid PAC',
    openingStockQty: 500,
    receiptsQty: 0,
    closingStockQty: 380,
    stockUnit: 'kg',
    manualLogs: [{ id: 1, quantity: 100, unit: 'L' }],
    densityKgM3: 1200,
    densityVerificationStatus: 'confirmed',
  });
  assert.equal(verified.reconciliationStatus, 'matched');
  assert.equal(verified.manualConsumptionQty, 120);
  assert.equal(verified.discrepancyQty, 0);
});

test('Chemical reconciliation: negative calculated consumption is marked for investigation', () => {
  const res = calculateChemicalReconciliation({
    chemicalName: 'Alum',
    openingStockQty: 100,
    receiptsQty: 20,
    closingStockQty: 150,
    stockUnit: 'kg',
    manualLogs: [{ id: 1, quantity: 20, unit: 'kg' }],
  });
  assert.equal(res.calculatedConsumptionQty, -30);
  assert.equal(res.reconciliationStatus, 'discrepancy_review_required');
  assert.match(res.warnings.join(' '), /Closing stock.*exceeds/i);
});

// ============================================================================
// STORAGE FORECASTING TESTS
// ============================================================================

test('Storage forecast: normal positive net accumulation estimates days remaining & exhaustion date', () => {
  // Usable cap 100 m3, current 60 m3 => remaining 40 m3. 4 days with +2 m3/day => 20 days remaining.
  const res = calculateStorageForecast({
    storageId: 1,
    storageCode: 'ST-01',
    storageName: 'Sludge Holding Tank',
    storageType: 'tank',
    currentInventory: 60,
    inventoryUnit: 'm3',
    physicalCapacity: 110,
    safetyReserveValue: 10,
    capacityUnit: 'm3',
    lastMeasurementDate: '2026-11-10',
    movements: [
      { id: 1, storageId: 1, movementDate: '2026-11-07', movementType: 'addition', quantity: 2, unit: 'm3' },
      { id: 2, storageId: 1, movementDate: '2026-11-08', movementType: 'addition', quantity: 2, unit: 'm3' },
      { id: 3, storageId: 1, movementDate: '2026-11-09', movementType: 'addition', quantity: 2, unit: 'm3' },
      { id: 4, storageId: 1, movementDate: '2026-11-10', movementType: 'addition', quantity: 2, unit: 'm3' },
    ],
    windowDays: 14,
    referenceDate: '2026-11-10',
  });
  assert.equal(res.usableCapacity, 100);
  assert.equal(res.remainingCapacity, 40);
  assert.equal(res.avgNetAccumulationPerDay, 2);
  assert.equal(res.daysRemaining, 20);
  assert.equal(res.expectedExhaustionDate, '2026-11-30');
  assert.equal(res.alertLevel, 'normal');
});

test('Storage forecast: mixed incoming and outgoing movements net properly', () => {
  // Span 4 days (Nov 7..10): +16 m3 incoming, -8 m3 outgoing => net +8 m3 => +2 m3/day
  // Remaining 10 m3 => 5 days remaining => warning (<= 7 days)
  const res = calculateStorageForecast({
    storageId: 1,
    storageCode: 'ST-01',
    storageName: 'Cake Yard',
    storageType: 'covered_storage',
    currentInventory: 90,
    inventoryUnit: 'm3',
    physicalCapacity: 100,
    capacityUnit: 'm3',
    lastMeasurementDate: '2026-11-10',
    movements: [
      { id: 1, storageId: 1, movementDate: '2026-11-07', movementType: 'addition', quantity: 4, unit: 'm3' },
      { id: 2, storageId: 1, movementDate: '2026-11-08', movementType: 'addition', quantity: 6, unit: 'm3' },
      { id: 3, storageId: 1, movementDate: '2026-11-08', movementType: 'removal', quantity: 4, unit: 'm3' },
      { id: 4, storageId: 1, movementDate: '2026-11-09', movementType: 'addition', quantity: 6, unit: 'm3' },
      { id: 5, storageId: 1, movementDate: '2026-11-10', movementType: 'removal', quantity: 4, unit: 'm3' },
    ],
    windowDays: 14,
    referenceDate: '2026-11-10',
  });
  assert.equal(res.incomingTotal, 16);
  assert.equal(res.outgoingTotal, 8);
  assert.equal(res.netAccumulationTotal, 8);
  assert.equal(res.avgNetAccumulationPerDay, 2);
  assert.equal(res.daysRemaining, 5);
  assert.equal(res.alertLevel, 'warning');
});

test('Storage forecast: internal transfer between two storage units nets to zero system-wide', () => {
  const movements = [
    { id: 1, storageId: 1, movementDate: '2026-11-08', movementType: 'addition', quantity: 6, unit: 'm3' },
    { id: 2, storageId: 1, movementDate: '2026-11-09', movementType: 'addition', quantity: 6, unit: 'm3' },
    { id: 3, storageId: 1, movementDate: '2026-11-10', movementType: 'transfer_out', relatedStorageId: 2, quantity: 4, unit: 'm3' },
    { id: 4, storageId: 2, movementDate: '2026-11-10', movementType: 'transfer_in', relatedStorageId: 1, quantity: 4, unit: 'm3' },
    { id: 5, storageId: 2, movementDate: '2026-11-08', movementType: 'addition', quantity: 1, unit: 'm3' },
    { id: 6, storageId: 2, movementDate: '2026-11-09', movementType: 'addition', quantity: 1, unit: 'm3' },
  ];
  const f1 = calculateStorageForecast({
    storageId: 1,
    storageCode: 'S1',
    storageName: 'Primary Pit',
    storageType: 'pit',
    currentInventory: 20,
    inventoryUnit: 'm3',
    physicalCapacity: 50,
    capacityUnit: 'm3',
    lastMeasurementDate: '2026-11-10',
    movements,
    windowDays: 14,
    referenceDate: '2026-11-10',
  });
  const f2 = calculateStorageForecast({
    storageId: 2,
    storageCode: 'S2',
    storageName: 'Holding Tank',
    storageType: 'tank',
    currentInventory: 10,
    inventoryUnit: 'm3',
    physicalCapacity: 50,
    capacityUnit: 'm3',
    lastMeasurementDate: '2026-11-10',
    movements,
    windowDays: 14,
    referenceDate: '2026-11-10',
  });
  const bal = calculateSystemStorageBalance([f1, f2]);
  assert.equal(bal.externalAdditionsTotal, 14);
  assert.equal(bal.internalTransfersInTotal, 4);
  assert.equal(bal.internalTransfersOutTotal, 4);
  assert.equal(bal.netSystemAccumulationExcludingTransfers, 14);
  assert.equal(bal.transferDoubleCountCheckPassed, true);
});

test('Storage forecast: zero and negative accumulation report no predicted exhaustion', () => {
  const zeroRes = calculateStorageForecast({
    storageId: 1,
    storageCode: 'S1',
    storageName: 'Tank A',
    storageType: 'tank',
    currentInventory: 20,
    inventoryUnit: 'm3',
    physicalCapacity: 100,
    capacityUnit: 'm3',
    lastMeasurementDate: '2026-11-10',
    movements: [
      { id: 1, storageId: 1, movementDate: '2026-11-08', movementType: 'addition', quantity: 5, unit: 'm3' },
      { id: 2, storageId: 1, movementDate: '2026-11-09', movementType: 'removal', quantity: 5, unit: 'm3' },
      { id: 3, storageId: 1, movementDate: '2026-11-10', movementType: 'adjustment', quantity: 0, unit: 'm3' },
    ],
    windowDays: 14,
    referenceDate: '2026-11-10',
  });
  assert.equal(zeroRes.forecastStatus, 'no_exhaustion_predicted');
  assert.equal(zeroRes.daysRemaining, null);
  assert.equal(zeroRes.expectedExhaustionDate, null);

  const negRes = calculateStorageForecast({
    storageId: 1,
    storageCode: 'S1',
    storageName: 'Tank A',
    storageType: 'tank',
    currentInventory: 20,
    inventoryUnit: 'm3',
    physicalCapacity: 100,
    capacityUnit: 'm3',
    lastMeasurementDate: '2026-11-10',
    movements: [
      { id: 1, storageId: 1, movementDate: '2026-11-08', movementType: 'addition', quantity: 2, unit: 'm3' },
      { id: 2, storageId: 1, movementDate: '2026-11-09', movementType: 'removal', quantity: 6, unit: 'm3' },
      { id: 3, storageId: 1, movementDate: '2026-11-10', movementType: 'removal', quantity: 2, unit: 'm3' },
    ],
    windowDays: 14,
    referenceDate: '2026-11-10',
  });
  assert.equal(negRes.forecastStatus, 'no_exhaustion_predicted');
  assert.equal(negRes.avgNetAccumulationPerDay, -2);
  assert.equal(negRes.alertLevel, 'normal');
});

test('Storage forecast: full / exceeded storage triggers immediate_attention', () => {
  const res = calculateStorageForecast({
    storageId: 1,
    storageCode: 'S1',
    storageName: 'Sump',
    storageType: 'pit',
    currentInventory: 52,
    inventoryUnit: 'm3',
    physicalCapacity: 50,
    capacityUnit: 'm3',
    lastMeasurementDate: '2026-11-10',
    movements: [],
    windowDays: 14,
    referenceDate: '2026-11-10',
  });
  assert.equal(res.alertLevel, 'immediate_attention');
  assert.equal(res.forecastStatus, 'capacity_reached');
  assert.equal(res.daysRemaining, 0);
});

test('Storage forecast: insufficient movement history prevents guessing', () => {
  const res = calculateStorageForecast({
    storageId: 1,
    storageCode: 'S1',
    storageName: 'Sump',
    storageType: 'pit',
    currentInventory: 10,
    inventoryUnit: 'm3',
    physicalCapacity: 50,
    capacityUnit: 'm3',
    lastMeasurementDate: '2026-11-10',
    movements: [{ id: 1, storageId: 1, movementDate: '2026-11-10', movementType: 'addition', quantity: 5, unit: 'm3' }],
    windowDays: 14,
    referenceDate: '2026-11-10',
    minObservedDays: 3,
  });
  assert.equal(res.alertLevel, 'insufficient_data');
  assert.equal(res.forecastStatus, 'insufficient_data');
  assert.equal(res.daysRemaining, null);
});

test('Storage forecast: stale inventory measurement suppresses confident exhaustion date and flags stale_data', () => {
  const res = calculateStorageForecast({
    storageId: 1,
    storageCode: 'S1',
    storageName: 'Tank',
    storageType: 'tank',
    currentInventory: 20,
    inventoryUnit: 'm3',
    physicalCapacity: 50,
    capacityUnit: 'm3',
    lastMeasurementDate: '2026-11-01',
    movements: [
      { id: 1, storageId: 1, movementDate: '2026-11-08', movementType: 'addition', quantity: 1, unit: 'm3' },
      { id: 2, storageId: 1, movementDate: '2026-11-09', movementType: 'addition', quantity: 1, unit: 'm3' },
      { id: 3, storageId: 1, movementDate: '2026-11-10', movementType: 'addition', quantity: 1, unit: 'm3' },
    ],
    windowDays: 14,
    referenceDate: '2026-11-10',
    staleMeasurementDays: 3,
  });
  assert.equal(res.isStale, true);
  assert.equal(res.forecastQualityStatus, 'stale');
  assert.equal(res.requiresPhysicalVerification, true);
  assert.equal(res.alertLevel, 'stale_data');
  assert.equal(res.daysRemaining, null);
  assert.equal(res.expectedExhaustionDate, null);
  assert.equal(res.provisionalDaysRemaining, 30);
  assert.equal(res.provisionalExhaustionDate, '2026-12-10');
  assert.equal(res.isExhaustionDateProvisional, true);
  assert.equal(res.confidenceStatus, 'stale_warning');
});

test('Storage forecast: plant reporting date resolves in Asia/Kolkata timezone and supports historical reference mode', () => {
  const utcLateNight = new Date('2026-11-26T20:00:00Z'); // 2026-11-27 01:30 IST
  assert.equal(getPlantCurrentReportingDate('Asia/Kolkata', utcLateNight), '2026-11-27');

  const hist = calculateStorageForecast({
    storageId: 1,
    storageCode: 'S1',
    storageName: 'Tank',
    storageType: 'tank',
    currentInventory: 30,
    inventoryUnit: 'm3',
    physicalCapacity: 100,
    capacityUnit: 'm3',
    lastMeasurementDate: '2026-11-20', // after historical referenceDate
    movements: [
      { id: 1, storageId: 1, movementDate: '2026-11-08', movementType: 'addition', quantity: 2, unit: 'm3' },
      { id: 2, storageId: 1, movementDate: '2026-11-09', movementType: 'addition', quantity: 2, unit: 'm3' },
      { id: 3, storageId: 1, movementDate: '2026-11-10', movementType: 'addition', quantity: 2, unit: 'm3' },
    ],
    windowDays: 14,
    referenceDate: '2026-11-10',
    isHistoricalForecast: true,
  });
  assert.equal(hist.isHistoricalForecast, true);
  assert.equal(hist.isStale, true);
  assert.ok((hist.daysSinceLastMeasurement ?? 0) < 0);
  assert.equal(hist.expectedExhaustionDate, null);
});

test('Storage forecast: historical mode does not substitute current inventory when reconstruction is unavailable', () => {
  const res = calculateStorageForecast({
    storageId: 1,
    storageCode: 'S1',
    storageName: 'Tank',
    storageType: 'tank',
    currentInventory: null,
    inventoryUnit: 'm3',
    physicalCapacity: 100,
    capacityUnit: 'm3',
    lastMeasurementDate: null,
    movements: [],
    windowDays: 14,
    referenceDate: '2026-10-01',
    isHistoricalForecast: true,
    historicalInventoryUnavailableReason:
      'Historical inventory unavailable. Forecast unavailable. Missing verified historical opening balance or physical measurement.',
  });
  assert.equal(res.forecastStatus, 'insufficient_data');
  assert.equal(res.forecastQualityStatus, 'unavailable');
  assert.equal(res.currentInventory, null);
  assert.match(res.missingInputs.join(' '), /Historical inventory unavailable/i);
  assert.match(res.recommendedAction, /Historical inventory unavailable/i);
});

test('Storage forecast: ambiguous inventory reconstruction blocks exhaustion predictions and requires verification', () => {
  const reason = 'Inventory measurement cutoff and movement timing on 2026-11-10 are not recorded precisely enough.';
  const res = calculateStorageForecast({
    storageId: 1,
    storageCode: 'S1',
    storageName: 'Tank',
    storageType: 'tank',
    currentInventory: null,
    inventoryUnit: 'm3',
    physicalCapacity: 100,
    capacityUnit: 'm3',
    lastMeasurementDate: '2026-11-10',
    movements: [],
    windowDays: 14,
    referenceDate: '2026-11-10',
    historicalInventoryUnavailableReason: reason,
  });
  assert.equal(res.expectedExhaustionDate, null);
  assert.equal(res.daysRemaining, null);
  assert.equal(res.forecastQualityStatus, 'unavailable');
  assert.equal(res.requiresPhysicalVerification, true);
  assert.ok(res.missingInputs.includes(reason));
});

test('Storage forecast: stale measurement with capacity already exceeded still triggers immediate_attention and requires verification', () => {
  const res = calculateStorageForecast({
    storageId: 1,
    storageCode: 'S1',
    storageName: 'Overflow Sump',
    storageType: 'pit',
    currentInventory: 55,
    inventoryUnit: 'm3',
    physicalCapacity: 50,
    capacityUnit: 'm3',
    lastMeasurementDate: '2026-11-01',
    movements: [],
    windowDays: 14,
    referenceDate: '2026-11-10',
    staleMeasurementDays: 3,
  });
  assert.equal(res.isStale, true);
  assert.equal(res.alertLevel, 'immediate_attention');
  assert.equal(res.requiresPhysicalVerification, true);
  assert.equal(res.expectedExhaustionDate, null);
});

test('Storage forecast: outlier single event >70% marks forecast provisional with warning', () => {
  const res = calculateStorageForecast({
    storageId: 1,
    storageCode: 'S1',
    storageName: 'Tank Outlier',
    storageType: 'tank',
    currentInventory: 40,
    inventoryUnit: 'm3',
    physicalCapacity: 100,
    capacityUnit: 'm3',
    lastMeasurementDate: '2026-11-10',
    movements: [
      { id: 1, storageId: 1, movementDate: '2026-11-08', movementType: 'addition', quantity: 1, unit: 'm3' },
      { id: 2, storageId: 1, movementDate: '2026-11-09', movementType: 'addition', quantity: 1, unit: 'm3' },
      { id: 3, storageId: 1, movementDate: '2026-11-10', movementType: 'addition', quantity: 18, unit: 'm3' },
    ],
    windowDays: 14,
    referenceDate: '2026-11-10',
  });
  assert.equal(res.confidenceStatus, 'low_outlier_warning');
  assert.equal(res.forecastQualityStatus, 'provisional');
  assert.equal(res.isExhaustionDateProvisional, true);
});

test('Storage forecast: incompatible capacity vs inventory units returns unit_incompatible', () => {
  const res = calculateStorageForecast({
    storageId: 1,
    storageCode: 'S1',
    storageName: 'Mixed Unit Bay',
    storageType: 'covered_storage',
    currentInventory: 20,
    inventoryUnit: 'kg',
    physicalCapacity: 50,
    capacityUnit: 'm3',
    lastMeasurementDate: '2026-11-10',
    movements: [],
    windowDays: 14,
    referenceDate: '2026-11-10',
  });
  assert.equal(res.forecastStatus, 'unit_incompatible');
  assert.equal(res.forecastQualityStatus, 'unavailable');
  assert.equal(res.daysRemaining, null);
});

test('Storage forecast: unit normalization handles L vs m3 and kg vs tonnes cleanly', () => {
  // Capacity 100 m3, inventory 40,000 L, movements 2,000 L/day => 40,000 L inv, 60,000 L remaining => 30 days
  const res = calculateStorageForecast({
    storageId: 1,
    storageCode: 'S1',
    storageName: 'Tank L',
    storageType: 'tank',
    currentInventory: 40000,
    inventoryUnit: 'L',
    physicalCapacity: 100,
    capacityUnit: 'm3',
    lastMeasurementDate: '2026-11-10',
    movements: [
      { id: 1, storageId: 1, movementDate: '2026-11-08', movementType: 'addition', quantity: 2, unit: 'm3' },
      { id: 2, storageId: 1, movementDate: '2026-11-09', movementType: 'addition', quantity: 2000, unit: 'L' },
      { id: 3, storageId: 1, movementDate: '2026-11-10', movementType: 'addition', quantity: 2, unit: 'm3' },
    ],
    windowDays: 14,
    referenceDate: '2026-11-10',
  });
  assert.equal(res.usableCapacity, 100000);
  assert.equal(res.remainingCapacity, 60000);
  assert.equal(res.daysRemaining, 30);

  // Mass units: 10 tonnes capacity vs 4,000 kg inventory
  const resMass = calculateStorageForecast({
    storageId: 2,
    storageCode: 'S2',
    storageName: 'Cake Bay',
    storageType: 'covered_storage',
    currentInventory: 4000,
    inventoryUnit: 'kg',
    physicalCapacity: 10,
    capacityUnit: 'tonnes',
    lastMeasurementDate: '2026-11-10',
    movements: [
      { id: 1, storageId: 2, movementDate: '2026-11-08', movementType: 'addition', quantity: 1, unit: 'tonnes' },
      { id: 2, storageId: 2, movementDate: '2026-11-09', movementType: 'addition', quantity: 1000, unit: 'kg' },
      { id: 3, storageId: 2, movementDate: '2026-11-10', movementType: 'addition', quantity: 1, unit: 'tonnes' },
    ],
    windowDays: 14,
    referenceDate: '2026-11-10',
  });
  assert.equal(resMass.usableCapacity, 10000);
  assert.equal(resMass.remainingCapacity, 6000);
  assert.equal(resMass.daysRemaining, 6);
});

test('Storage forecast: capacity change alters days remaining immediately', () => {
  const baseArgs = {
    storageId: 1,
    storageCode: 'S1',
    storageName: 'Tank',
    storageType: 'tank',
    currentInventory: 50,
    inventoryUnit: 'm3',
    capacityUnit: 'm3',
    lastMeasurementDate: '2026-11-10',
    movements: [
      { id: 1, storageId: 1, movementDate: '2026-11-08', movementType: 'addition', quantity: 5, unit: 'm3' },
      { id: 2, storageId: 1, movementDate: '2026-11-09', movementType: 'addition', quantity: 5, unit: 'm3' },
      { id: 3, storageId: 1, movementDate: '2026-11-10', movementType: 'addition', quantity: 5, unit: 'm3' },
    ],
    windowDays: 14,
    referenceDate: '2026-11-10',
  };
  const before = calculateStorageForecast({ ...baseArgs, physicalCapacity: 80 });
  const after = calculateStorageForecast({ ...baseArgs, physicalCapacity: 60 });
  assert.equal(before.daysRemaining, 6);
  assert.equal(after.daysRemaining, 2);
  assert.equal(after.alertLevel, 'critical');
});

// ============================================================================
// SAFE & ECONOMICAL SLUDGE HANDLING RECOMMENDATION TESTS
// ============================================================================

function makeValidTech(overrides: Partial<RecommendationTechnologyInput> = {}): RecommendationTechnologyInput {
  return {
    technologyId: 1,
    techCode: 'TECH-FP',
    techName: 'Plate & Frame Filter Press',
    category: 'dewatering',
    isReferenceAssumption: false,
    feasibilityStatus: 'verified_onsite',
    operatingCapacityValue: 25,
    operatingCapacityUnit: 'm3/day',
    dewateringPerformanceVerified: true,
    equipmentAvailability: 'available_onsite',
    requiredAuthorisationStatus: 'verified',
    authorisationRef: 'KSPCB-DEV-01',
    authorisationExpiryDate: '2028-12-31',
    technicalFeasibilityScore: 4.5,
    environmentalComplianceScore: 4.5,
    operationalSuitabilityScore: 4.0,
    scoreVerificationStatus: 'verified',
    totalCapexInr: 1200000,
    capexVerificationStatus: 'verified',
    quotationNo: 'QT-101',
    annualOperatingCostInr: 450000,
    costPerTonneDsInr: 3200,
    opexVerificationStatus: 'verified',
    opexEvidenceSource: 'Plant Power + Polymer Log',
    ...overrides,
  };
}

const baseContext = {
  evaluationDate: '2026-11-10',
  plantName: 'Provit Foods ETP',
  requiredDailySludgeM3: 15,
  latestMoisturePct: 96.5,
  latestTsPct: 3.5,
  wasteClassifications: [{ id: 1, classificationStatus: 'verified_non_hazardous', scheduledCategory: 'Non-hazardous organic', legalBasis: 'KSPCB' }],
  consentDocuments: [{ id: 1, documentName: 'KSPCB CFO 2026', verificationStatus: 'verified', validityDate: '2028-03-31' }],
  regulatoryRules: [],
  storageForecasts: [],
};

test('Recommendations: missing lab TS/moisture blocks ranking & returns no_reliable_recommendation', () => {
  const res = evaluateHandlingRecommendations({
    ...baseContext,
    latestMoisturePct: null,
    latestTsPct: null,
    technologies: [makeValidTech()],
  });
  assert.equal(res.recommendationStatus, 'no_reliable_recommendation');
  assert.equal(res.headlineMessage, 'No reliable recommendation can be made. Additional technical or compliance information is required.');
  assert.equal(res.screenedTechnologies[0].eligibilityStatus, 'pending_technical_review');
});

test('Recommendations: missing CAPEX or OPEX excludes option from lowest-cost ranking', () => {
  const res = evaluateHandlingRecommendations({
    ...baseContext,
    technologies: [makeValidTech({ totalCapexInr: null, capexVerificationStatus: 'pending_verification' })],
  });
  assert.equal(res.recommendationStatus, 'no_reliable_recommendation');
  assert.equal(res.screenedTechnologies[0].costComplete, false);
  assert.equal(res.screenedTechnologies[0].eligibleForRanking, false);
});

test('Recommendations: expired technology authorisation marks option not_eligible even if cheapest', () => {
  const cheapExpired = makeValidTech({
    technologyId: 1,
    techName: 'Cheapest Expired Dryer',
    costPerTonneDsInr: 1500,
    requiredAuthorisationStatus: 'verified',
    authorisationExpiryDate: '2026-10-01',
  });
  const validPricier = makeValidTech({
    technologyId: 2,
    techName: 'Compliant Filter Press',
    costPerTonneDsInr: 3400,
  });
  const res = evaluateHandlingRecommendations({
    ...baseContext,
    technologies: [cheapExpired, validPricier],
  });
  assert.equal(res.recommendationStatus, 'recommended');
  assert.equal(res.recommendedTechName, 'Compliant Filter Press');
  assert.equal(res.screenedTechnologies[0].eligibilityStatus, 'not_eligible');
  assert.equal(res.screenedTechnologies[0].costRank, null);
  assert.equal(res.screenedTechnologies[1].costRank, 1);
});

test('Recommendations: inadequate capacity marks option not_eligible', () => {
  const undersized = makeValidTech({
    technologyId: 1,
    techName: 'Small Filter Press',
    operatingCapacityValue: 5,
    operatingCapacityUnit: 'm3/day',
  });
  const res = evaluateHandlingRecommendations({
    ...baseContext,
    requiredDailySludgeM3: 15,
    technologies: [undersized],
  });
  assert.equal(res.recommendationStatus, 'no_reliable_recommendation');
  assert.equal(res.screenedTechnologies[0].eligibilityStatus, 'not_eligible');
});

test('Recommendations: selects lowest-cost verified eligible option when multiple eligible options exist', () => {
  const optA = makeValidTech({ technologyId: 1, techName: 'Centrifuge', costPerTonneDsInr: 4100, totalCapexInr: 1800000 });
  const optB = makeValidTech({ technologyId: 2, techName: 'Filter Press', costPerTonneDsInr: 2800, totalCapexInr: 1400000 });
  const res = evaluateHandlingRecommendations({
    ...baseContext,
    technologies: [optA, optB],
  });
  assert.equal(res.recommendationStatus, 'recommended');
  assert.equal(res.recommendedTechName, 'Filter Press');
  assert.equal(res.screenedTechnologies.find((t) => t.technologyId === 2)?.costRank, 1);
  assert.equal(res.screenedTechnologies.find((t) => t.technologyId === 1)?.costRank, 2);
});

test('Recommendations: stale storage forecast blocks confident recommendation with pending_verification & propagates triggeringStorage and streams', () => {
  const staleForecast = calculateStorageForecast({
    storageId: 7,
    storageCode: 'ST-07',
    storageName: 'DAF Holding Tank',
    storageType: 'tank',
    currentInventory: 42,
    inventoryUnit: 'm3',
    physicalCapacity: 50,
    capacityUnit: 'm3',
    lastMeasurementDate: '2026-11-01',
    movements: [
      { id: 1, storageId: 7, movementDate: '2026-11-08', movementType: 'addition', quantity: 4, unit: 'm3' },
      { id: 2, storageId: 7, movementDate: '2026-11-09', movementType: 'addition', quantity: 4, unit: 'm3' },
      { id: 3, storageId: 7, movementDate: '2026-11-10', movementType: 'addition', quantity: 4, unit: 'm3' },
    ],
    windowDays: 14,
    referenceDate: '2026-11-10',
    staleMeasurementDays: 3,
  });

  const res = evaluateHandlingRecommendations({
    ...baseContext,
    storageForecasts: [staleForecast],
    involvedStreams: [{ id: 3, streamName: 'DAF Chemical Sludge', sludgeType: 'chemical_sludge', latestBatchCode: 'B-101' }],
    technologies: [makeValidTech()],
  });
  assert.equal(res.recommendationStatus, 'pending_verification');
  assert.equal(res.staleInventoryBlocked, true);
  assert.equal(res.actionUrgency, 'verification_required');
  assert.equal(res.recommendedTechnologyId, null);
  assert.equal(res.triggeringStorage?.storageId, 7);
  assert.equal(res.triggeringStorage?.isStale, true);
  assert.equal(res.involvedStreams.length, 1);
  assert.equal(res.involvedStreams[0].latestBatchCode, 'B-101');
});

test('Recommendations: reference assumption, expired consent, and missing classification all block recommendation', () => {
  const res = evaluateHandlingRecommendations({
    ...baseContext,
    wasteClassifications: [],
    consentDocuments: [{ id: 1, documentName: 'Expired CFO', verificationStatus: 'verified', validityDate: '2026-10-01' }],
    technologies: [makeValidTech({ isReferenceAssumption: true })],
  });
  assert.equal(res.recommendationStatus, 'no_reliable_recommendation');
  assert.equal(res.recommendedTechnologyId, null);
  assert.equal(res.screenedTechnologies[0].eligibleForRanking, false);
});
