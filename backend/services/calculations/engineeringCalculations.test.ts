import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateWetSludgeVolumeIntensity,
  calculateWetSludgeMassIntensity,
  calculateDrySolidsIntensity,
  calculateTssMassBalance,
  calculateMoistureAndTotalSolids,
  calculateSettledSludgeVolume,
  calculateCakeSolidsAndMoisture,
  calculateVolumeReduction,
  calculateStorageUtilisation,
  calculateClosingInventory,
  calculateTechnologyCosts,
  resolveWastewaterVolumeM3,
  evaluateTechnologyComparison,
  convertVolume,
  convertMass,
  isTotalSolidsParameterName,
  checkTotalSolidsMeasurement,
  validateTotalSolidsMeasurement,
  evaluateAuthorisationValidity,
  EngineeringValidationError,
} from './engineeringCalculations';
import { evaluateOperationalDiagnostics } from '../troubleshooting/rulesEngine';

test('Test 1 — Moisture and Total Solids from raw container measurements', () => {
  const res = calculateMoistureAndTotalSolids({
    emptyContainerMassG: 20,
    containerPlusWetMassG: 120,
    containerPlusDryMassG: 35,
  });
  assert.equal(res.wetSampleMassG, 100);
  assert.equal(res.drySampleMassG, 15);
  assert.equal(res.moisturePercent, 85);
  assert.equal(res.totalSolidsPercent, 15);
});

test('Test 2 — Settling test calculation (250 mL in 1000 mL over 30 min = 250 mL/L)', () => {
  const res = calculateSettledSludgeVolume({
    initialSampleVolumeMl: 1000,
    settledSludgeVolumeMl: 250,
    durationMinutes: 30,
    testMethod: 'Graduated Cylinder Settling Test',
  });
  assert.equal(res.settledVolumeMlPerL, 250);
  assert.equal(res.provenance.dataQualityStatus, 'confirmed');
});

test('Test 2b — Unconfirmed settling duration marks pending_verification', () => {
  const res = calculateSettledSludgeVolume({
    initialSampleVolumeMl: 1000,
    settledSludgeVolumeMl: 940,
    durationMinutes: null,
    testMethod: null,
  });
  assert.equal(res.settledVolumeMlPerL, 940);
  assert.equal(res.provenance.dataQualityStatus, 'pending_verification');
});

test('Test 3 — Volume reduction (1000 -> 600 -> 200 L), separated-liquid Option A/B/missing density & documented adjustments', () => {
  // Option A: Measured separated-liquid mass (kg) * TS% / 100
  const resOptA = calculateVolumeReduction({
    originalVolumeL: 1000,
    tolerancePercent: 1.0,
    stages: [
      { stageName: 'Thickening', beforeVolumeL: 1000, afterVolumeL: 600 },
      {
        stageName: 'Dewatering',
        beforeVolumeL: 600,
        afterVolumeL: 200,
        beforeMassKg: 612,
        afterMassKg: 210,
        beforeTsPercent: 4,
        afterTsPercent: 11,
        separatedLiquidMassKg: 400,
        separatedLiquidTsPercent: 0.2,
      },
    ],
  });
  assert.equal(resOptA.stageResults[0].stageReductionPercent, 40);
  assert.equal(resOptA.stageResults[1].stageReductionPercent, 66.67);
  assert.equal(resOptA.overallReductionPercent, 80);
  assert.equal(resOptA.finalVolumeL, 200);
  assert.equal(resOptA.finalVolumeM3, 0.2);
  assert.equal(resOptA.provenance.inputs[0].unit, 'm³');
  assert.equal(resOptA.stageResults[1].separatedLiquidDrySolidsKg, 0.8);
  assert.equal(resOptA.stageResults[1].separatedLiquidStatus, 'confirmed');
  assert.match(resOptA.stageResults[1].drySolidsBalanceNote, /Measured separated-liquid DS: 0\.8 kg \(measured mass 400 kg\)/);

  // Option B: Measured volume (L) + explicit density (kg/m3)
  const resOptB = calculateVolumeReduction({
    originalVolumeL: 1000,
    tolerancePercent: 1.0,
    stages: [
      { stageName: 'Thickening', beforeVolumeL: 1000, afterVolumeL: 600 },
      {
        stageName: 'Dewatering',
        beforeVolumeL: 600,
        afterVolumeL: 200,
        separatedLiquidL: 400,
        separatedLiquidDensityKgM3: 1005,
        separatedLiquidDensitySource: 'Lab Hydrometer Memo #11',
        separatedLiquidTsPercent: 0.2,
      },
    ],
  });
  assert.equal(resOptB.stageResults[1].separatedLiquidDrySolidsKg, 0.804);
  assert.equal(resOptB.stageResults[1].separatedLiquidStatus, 'confirmed');

  // Missing density + volume only -> MUST be unavailable (never silent 1 kg/L)
  const resMissingDens = calculateVolumeReduction({
    originalVolumeL: 1000,
    tolerancePercent: 1.0,
    stages: [
      { stageName: 'Thickening', beforeVolumeL: 1000, afterVolumeL: 600 },
      {
        stageName: 'Dewatering',
        beforeVolumeL: 600,
        afterVolumeL: 200,
        separatedLiquidL: 400,
        separatedLiquidTsPercent: 0.2,
      },
    ],
  });
  assert.equal(resMissingDens.stageResults[1].separatedLiquidDrySolidsKg, null);
  assert.equal(resMissingDens.stageResults[1].separatedLiquidStatus, 'unavailable');
  assert.match(resMissingDens.stageResults[1].drySolidsBalanceNote, /unavailable/);

  // Difference within tolerance (597 vs 600 = 0.5% <= 1.0%) stays 'validated', NOT an adjustment
  const withinTol = calculateVolumeReduction({
    originalVolumeL: 1000,
    tolerancePercent: 1.0,
    stages: [
      { stageName: 'Thickening', beforeVolumeL: 1000, afterVolumeL: 600 },
      { stageName: 'Dewatering', beforeVolumeL: 597, afterVolumeL: 200 },
    ],
  });
  assert.equal(withinTol.stageResults[1].continuityStatus, 'validated');

  // Inter-stage continuity gap (> 1% tolerance without documented adjustment record) throws
  assert.throws(
    () =>
      calculateVolumeReduction({
        originalVolumeL: 1000,
        tolerancePercent: 1.0,
        stages: [
          { stageName: 'Thickening', beforeVolumeL: 1000, afterVolumeL: 600 },
          { stageName: 'Dewatering', beforeVolumeL: 750, afterVolumeL: 250 },
        ],
      }),
    EngineeringValidationError
  );

  // Adjustment record missing reason / operator / date throws
  assert.throws(
    () =>
      calculateVolumeReduction({
        originalVolumeL: 1000,
        tolerancePercent: 1.0,
        stages: [
          { stageName: 'Thickening', beforeVolumeL: 1000, afterVolumeL: 600 },
          {
            stageName: 'Dewatering',
            beforeVolumeL: 750,
            afterVolumeL: 250,
            adjustmentRecord: {
              deltaVolumeL: 150,
              reason: '',
              operatorName: 'Op',
              adjustmentDate: '2026-11-10',
            },
          },
        ],
      }),
    EngineeringValidationError
  );

  // Valid documented adjustment record passes as adjusted_with_reason
  const adjusted = calculateVolumeReduction({
    originalVolumeL: 1000,
    tolerancePercent: 1.0,
    stages: [
      { stageName: 'Thickening', beforeVolumeL: 1000, afterVolumeL: 600 },
      {
        stageName: 'Dewatering',
        beforeVolumeL: 750,
        afterVolumeL: 250,
        adjustmentRecord: {
          deltaVolumeL: 150,
          reason: 'Added 150 L feed equalization batch',
          operatorName: 'ETP Shift Engineer',
          adjustmentDate: '2026-11-10',
          relatedBatchId: 1,
        },
      },
    ],
  });
  assert.equal(adjusted.stageResults[1].continuityStatus, 'adjusted_with_reason');
});

test('Test 4 — Wastewater flow unit conversions & Option B density requirement', () => {
  assert.equal(convertVolume(195100, 'L', 'm3'), 195.1);
  assert.equal(convertVolume(194300, 'L', 'm3'), 194.3);
  assert.equal(convertMass(2.5, 'tonnes', 'kg'), 2500);

  // Mass without density refuses silent 1 t = 1 m³
  const noDensity = resolveWastewaterVolumeM3({ wastewaterMassKg: 200000, wastewaterDensityKgM3: null });
  assert.equal(noDensity.volumeM3, null);
  assert.ok(noDensity.missingInputs.length === 1);

  // Mass with measured density converts cleanly
  const withDensity = resolveWastewaterVolumeM3({
    wastewaterMassKg: 204000,
    wastewaterDensityKgM3: 1020,
    wastewaterDensityIsAssumed: false,
  });
  assert.equal(withDensity.volumeM3, 200);
  assert.equal(withDensity.isEstimated, false);
});

test('Test 5 & 6 — Conditional DAF ratios, L/m³ equivalence, and Transfer Protection', () => {
  const nov7Events = [
    {
      id: 'EV-7-DAF',
      quantity: 7000,
      unit: 'L',
      eventType: 'provisional_generation',
      verificationStatus: 'pending_verification',
      reportingPeriod: '2026-11-07',
    },
    {
      id: 'EV-7-MBR',
      quantity: 6000,
      unit: 'L',
      eventType: 'transferred_between_units',
      verificationStatus: 'confirmed',
      reportingPeriod: '2026-11-07',
    },
  ];
  const nov7 = calculateWetSludgeVolumeIntensity({
    sludgeEvents: nov7Events,
    wastewaterVolume: 195100,
    wastewaterUnit: 'L',
    reportingPeriod: '2026-11-07',
    includeProvisional: true,
  });
  assert.equal(nov7.outputValue, 0.0359);
  assert.equal(nov7.equivalentLPerM3, 35.88);
  assert.equal(nov7.outputUnit, 'm³/m³');
  assert.equal(nov7.dataQualityStatus, 'provisional');
  assert.equal(nov7.inputs.length, 2); // wastewater + DAF only, MBR excluded

  const nov8 = calculateWetSludgeVolumeIntensity({
    sludgeEvents: [
      {
        id: 'EV-8-DAF',
        quantity: 7100,
        unit: 'L',
        eventType: 'provisional_generation',
        verificationStatus: 'pending_verification',
        reportingPeriod: '2026-11-08',
      },
      {
        id: 'EV-8-MBR',
        quantity: 6000,
        unit: 'L',
        eventType: 'transferred_between_units',
        verificationStatus: 'confirmed',
        reportingPeriod: '2026-11-08',
      },
    ],
    wastewaterVolume: 194300,
    wastewaterUnit: 'L',
    reportingPeriod: '2026-11-08',
    includeProvisional: true,
  });
  assert.equal(nov8.outputValue, 0.0365);
  assert.equal(nov8.outputUnit, 'm³/m³');
  assert.equal(nov8.dataQualityStatus, 'provisional');

  // Strict confirmed-only mode excludes provisional DAF -> unavailable
  const strictNov7 = calculateWetSludgeVolumeIntensity({
    sludgeEvents: nov7Events,
    wastewaterVolume: 195100,
    wastewaterUnit: 'L',
    reportingPeriod: '2026-11-07',
    includeProvisional: false,
  });
  assert.equal(strictNov7.outputValue, null);
  assert.equal(strictNov7.dataQualityStatus, 'unavailable');
});

test('Test 7 — Inventory closing stock balance', () => {
  const closing = calculateClosingInventory({
    openingStock: 5000,
    additions: 2500,
    removals: 1200,
    adjustments: -150,
  });
  assert.equal(closing, 6150);

  const util = calculateStorageUtilisation({
    currentInventory: 38.85,
    inventoryUnit: 'm3',
    capacity: 77.7,
    capacityUnit: 'm3',
  });
  assert.equal(util.outputValue, 50);
});

test('Test 8 — Missing data guard & approved density assumption status', () => {
  const missingDs = calculateDrySolidsIntensity({
    wetSludgeMassKg: null,
    wetSludgeVolumeL: 7000,
    sludgeDensityKgM3: null,
    totalSolidsPercent: null,
    wastewaterVolumeM3: 195.1,
  });
  assert.equal(missingDs.outputValue, null);
  assert.equal(missingDs.dataQualityStatus, 'unavailable');
  assert.ok(missingDs.missingInputs.length >= 2);

  const missingWetMass = calculateWetSludgeMassIntensity({
    wetSludgeVolumeL: 7000,
    sludgeDensityKgM3: null,
    wastewaterVolumeM3: 195.1,
  });
  assert.equal(missingWetMass.outputValue, null);
  assert.equal(missingWetMass.dataQualityStatus, 'unavailable');

  // Explicit approved assumption -> estimated
  const estMass = calculateWetSludgeMassIntensity({
    wetSludgeVolumeL: 7000,
    sludgeDensityKgM3: 1030,
    densitySourceType: 'approved_assumption',
    densityVerificationStatus: 'approved_assumption',
    densityAssumptionSource: 'Facility Standard DAF Float Density Memo',
    wastewaterVolumeM3: 200,
  });
  assert.equal(estMass.outputValue, 36.05);
  assert.equal(estMass.dataQualityStatus, 'estimated');
});

test('Wet and dry sludge intensity require verified density but preserve directly measured mass', () => {
  const unavailableWet = calculateWetSludgeMassIntensity({
    wetSludgeVolumeL: 1000,
    sludgeDensityKgM3: 1000,
    densitySourceType: 'unspecified',
    densityVerificationStatus: 'unverified',
    wastewaterVolumeM3: 200,
  });
  assert.equal(unavailableWet.outputValue, null);
  assert.equal(unavailableWet.dataQualityStatus, 'unavailable');

  const unavailableDry = calculateDrySolidsIntensity({
    wetSludgeVolumeL: 1000,
    sludgeDensityKgM3: 1000,
    densitySourceType: 'measured',
    densityVerificationStatus: 'unverified',
    totalSolidsPercent: 15,
    wastewaterVolumeM3: 200,
  });
  assert.equal(unavailableDry.outputValue, null);
  assert.equal(unavailableDry.dataQualityStatus, 'unavailable');

  const directlyMeasured = calculateWetSludgeMassIntensity({
    wetSludgeMassKg: 1000,
    sludgeDensityKgM3: 1000,
    densitySourceType: 'unspecified',
    densityVerificationStatus: 'unverified',
    wastewaterVolumeM3: 200,
  });
  assert.equal(directlyMeasured.outputValue, 5);
  assert.equal(directlyMeasured.dataQualityStatus, 'confirmed');

  const measuredDensity = calculateWetSludgeMassIntensity({
    wetSludgeVolumeL: 1000,
    sludgeDensityKgM3: 1000,
    densitySourceType: 'measured',
    densityVerificationStatus: 'confirmed',
    wastewaterVolumeM3: 200,
  });
  assert.equal(measuredDensity.outputValue, 5);
  assert.equal(measuredDensity.dataQualityStatus, 'confirmed');

  const estimatedDry = calculateDrySolidsIntensity({
    wetSludgeVolumeL: 1000,
    sludgeDensityKgM3: 1000,
    densitySourceType: 'approved_assumption',
    densityVerificationStatus: 'approved_assumption',
    densityAssumptionSource: 'Approved plant basis',
    totalSolidsPercent: 15,
    wastewaterVolumeM3: 200,
  });
  assert.equal(estimatedDry.outputValue, 0.75);
  assert.equal(estimatedDry.dataQualityStatus, 'estimated');
});

test('Test 9 — TSS mass balance requires influent & effluent flows unless explicit documented equal-flow is selected', () => {
  const missingInfluent = calculateTssMassBalance({
    influentFlowM3Day: null,
    effluentFlowM3Day: 195,
    influentTssMgL: 450,
    effluentTssMgL: 25,
    assumeEqualFlow: false,
  });
  assert.equal(missingInfluent.netTssRemovalKgM3, null);
  assert.equal(missingInfluent.provenance.dataQualityStatus, 'unavailable');

  const unavailableTss = calculateTssMassBalance({
    influentFlowM3Day: 200,
    effluentFlowM3Day: null,
    influentTssMgL: 450,
    effluentTssMgL: 25,
    assumeEqualFlow: false,
  });
  assert.equal(unavailableTss.netTssRemovalKgM3, null);
  assert.equal(unavailableTss.provenance.dataQualityStatus, 'unavailable');

  // Equal-flow without reason and source must be rejected with EngineeringValidationError
  assert.throws(
    () =>
      calculateTssMassBalance({
        influentFlowM3Day: 200,
        effluentFlowM3Day: null,
        influentTssMgL: 450,
        effluentTssMgL: 25,
        assumeEqualFlow: true,
        equalFlowReason: null,
        equalFlowSource: null,
      }),
    EngineeringValidationError
  );

  // Explicit equal-flow with documented reason & source -> provisional
  const provisionalTss = calculateTssMassBalance({
    influentFlowM3Day: 200,
    effluentFlowM3Day: null,
    influentTssMgL: 450,
    effluentTssMgL: 25,
    assumeEqualFlow: true,
    equalFlowReason: 'Effluent flowmeter under calibration; steady-state equalization assumed',
    equalFlowSource: 'Influent electromagnetic flowmeter FE-101',
  });
  assert.equal(provisionalTss.netTssRemovalKgM3, 0.425);
  assert.equal(provisionalTss.provenance.dataQualityStatus, 'provisional');
});

test('Test 10 — 5-Criteria Technology MCDA evaluation, evidence gating & 4 comparison statuses', () => {
  assert.throws(
    () =>
      evaluateTechnologyComparison({
        candidates: [],
        weights: {
          technicalFeasibility: 20,
          capex: 20,
          opex: 20,
          environmentalCompliance: 20,
          operationalSuitability: 10,
        },
      }),
    EngineeringValidationError
  );

  const incomplete = evaluateTechnologyComparison({
    candidates: [
      {
        technologyId: 1,
        techName: 'Filter Press',
        category: 'dewatering',
        isReferenceAssumption: false,
        totalCapexInr: 1500000,
        annualOperatingCostInr: 600000,
        costPerTonneDsInr: 6000,
        technicalFeasibilityScore: 4,
        environmentalComplianceScore: 4,
        operationalSuitabilityScore: null,
      },
    ],
    weights: {
      technicalFeasibility: 25,
      capex: 20,
      opex: 25,
      environmentalCompliance: 15,
      operationalSuitability: 15,
    },
  });
  assert.equal(incomplete.rankingAllowed, false);
  assert.equal(incomplete.comparisonStatus, 'data_incomplete');
  assert.equal(incomplete.finalRecommendationAllowed, false);

  // Numbers present without evidence sources/verification -> preliminary_comparison, final recommendation blocked
  const preliminary = evaluateTechnologyComparison({
    candidates: [
      {
        technologyId: 1,
        techName: 'Filter Press',
        category: 'dewatering',
        isReferenceAssumption: false,
        totalCapexInr: 1500000,
        annualOperatingCostInr: 600000,
        costPerTonneDsInr: 6000,
        technicalFeasibilityScore: 5,
        environmentalComplianceScore: 4,
        operationalSuitabilityScore: 4,
      },
      {
        technologyId: 2,
        techName: 'Decanter Centrifuge',
        category: 'dewatering',
        isReferenceAssumption: true,
        totalCapexInr: 2500000,
        annualOperatingCostInr: 750000,
        costPerTonneDsInr: 7500,
        technicalFeasibilityScore: 4,
        environmentalComplianceScore: 4,
        operationalSuitabilityScore: 5,
      },
    ],
    weights: {
      technicalFeasibility: 25,
      capex: 20,
      opex: 25,
      environmentalCompliance: 15,
      operationalSuitability: 15,
    },
  });
  assert.equal(preliminary.rankingAllowed, true);
  assert.equal(preliminary.comparisonStatus, 'preliminary_comparison');
  assert.equal(preliminary.finalRecommendationAllowed, false);
  assert.equal(preliminary.results[0].rank, 1);
  assert.equal(preliminary.results[1].rank, 2);

  // Sources supplied but verification pending -> engineering_review_pending
  const reviewPending = evaluateTechnologyComparison({
    candidates: [
      {
        technologyId: 1,
        techName: 'Filter Press',
        category: 'dewatering',
        isReferenceAssumption: false,
        totalCapexInr: 1500000,
        annualOperatingCostInr: 600000,
        costPerTonneDsInr: 6000,
        technicalFeasibilityScore: 5,
        environmentalComplianceScore: 4,
        operationalSuitabilityScore: 4,
        capexEvidenceSource: 'Quote Q-1',
        quotationNo: 'Q-1',
        quotationDate: '2026-11-10',
        capexVerificationStatus: 'verified',
        opexEvidenceSource: 'Power tariff log',
        opexVerificationStatus: 'verified',
        technicalAssessmentSource: 'Pilot test report',
        environmentalAssessmentSource: 'Filtrate lab check',
        operationalAssessmentSource: 'Shift study',
        assessorName: 'Eng A',
        assessmentDate: '2026-11-10',
        scoreVerificationStatus: 'pending_verification',
      },
      {
        technologyId: 2,
        techName: 'Centrifuge',
        category: 'dewatering',
        isReferenceAssumption: false,
        totalCapexInr: 2500000,
        annualOperatingCostInr: 750000,
        costPerTonneDsInr: 7500,
        technicalFeasibilityScore: 4,
        environmentalComplianceScore: 4,
        operationalSuitabilityScore: 5,
        capexEvidenceSource: 'Quote Q-2',
        quotationNo: 'Q-2',
        quotationDate: '2026-11-10',
        capexVerificationStatus: 'verified',
        opexEvidenceSource: 'Power tariff log',
        opexVerificationStatus: 'verified',
        technicalAssessmentSource: 'Pilot test report',
        environmentalAssessmentSource: 'Filtrate lab check',
        operationalAssessmentSource: 'Shift study',
        assessorName: 'Eng A',
        assessmentDate: '2026-11-10',
        scoreVerificationStatus: 'verified',
      },
    ],
    weights: {
      technicalFeasibility: 25,
      capex: 20,
      opex: 25,
      environmentalCompliance: 15,
      operationalSuitability: 15,
    },
  });
  assert.equal(reviewPending.comparisonStatus, 'engineering_review_pending');
  assert.equal(reviewPending.finalRecommendationAllowed, false);

  // All evidence sources + verifications approved -> validated_comparison
  const validated = evaluateTechnologyComparison({
    candidates: [
      { ...reviewPending.results[0], scoreVerificationStatus: 'verified' },
      { ...reviewPending.results[1], scoreVerificationStatus: 'verified' },
    ].map((r, idx) => ({
      technologyId: idx + 1,
      techName: idx === 0 ? 'Filter Press' : 'Centrifuge',
      category: 'dewatering',
      isReferenceAssumption: false,
      totalCapexInr: idx === 0 ? 1500000 : 2500000,
      annualOperatingCostInr: idx === 0 ? 600000 : 750000,
      costPerTonneDsInr: idx === 0 ? 6000 : 7500,
      technicalFeasibilityScore: idx === 0 ? 5 : 4,
      environmentalComplianceScore: 4,
      operationalSuitabilityScore: idx === 0 ? 4 : 5,
      capexEvidenceSource: `Quote Q-${idx + 1}`,
      quotationNo: `Q-${idx + 1}`,
      quotationDate: '2026-11-10',
      capexVerificationStatus: 'verified',
      opexEvidenceSource: 'Power tariff log',
      opexVerificationStatus: 'verified',
      technicalAssessmentSource: 'Pilot test report',
      environmentalAssessmentSource: 'Filtrate lab check',
      operationalAssessmentSource: 'Shift study',
      assessorName: 'Eng A',
      assessmentDate: '2026-11-10',
      scoreVerificationStatus: 'verified',
    })),
    weights: {
      technicalFeasibility: 25,
      capex: 20,
      opex: 25,
      environmentalCompliance: 15,
      operationalSuitability: 15,
    },
  });
  assert.equal(validated.comparisonStatus, 'validated_comparison');
  assert.equal(validated.finalRecommendationAllowed, true);
});

test('Test 11 — Configurable diagnostic thresholds change rule triggers cleanly', () => {
  const cakeData = [
    { sampleDate: '2026-11-07', cakeMoisturePercent: 78, equipment: 'FP', pressureBar: 6, streamName: 'DAF' },
    { sampleDate: '2026-11-08', cakeMoisturePercent: 79, equipment: 'FP', pressureBar: 6, streamName: 'DAF' },
  ];
  const strictRes = evaluateOperationalDiagnostics({
    thresholds: [
      {
        parameterCode: 'cake_moisture_high_pct',
        parameterName: 'Filter Cake Moisture Upper Limit',
        unit: '%',
        lowerLimit: null,
        upperLimit: 75,
        severity: 'warning',
        sourceJustification: 'Strict plant target',
      },
    ],
    settlingReadings: [],
    cakeMoistureReadings: cakeData,
    dryingSeries: [],
    latestLabResults: [],
    storageAlerts: [],
  });
  assert.ok(strictRes.some((f) => f.ruleId === 'DEWAT_HIGH_CAKE_MOISTURE'));

  const relaxedRes = evaluateOperationalDiagnostics({
    thresholds: [
      {
        parameterCode: 'cake_moisture_high_pct',
        parameterName: 'Filter Cake Moisture Upper Limit',
        unit: '%',
        lowerLimit: null,
        upperLimit: 82,
        severity: 'warning',
        sourceJustification: 'Relaxed oily cake limit',
      },
    ],
    settlingReadings: [],
    cakeMoistureReadings: cakeData,
    dryingSeries: [],
    latestLabResults: [],
    storageAlerts: [],
  });
  assert.equal(relaxedRes.some((f) => f.ruleId === 'DEWAT_HIGH_CAKE_MOISTURE'), false);
});

test('Additional calculations — Wet mass intensity, Dry solids intensity, TSS balance, Cake solids, Tech costs, Validation errors', () => {
  const wetMass = calculateWetSludgeMassIntensity({
    wetSludgeMassKg: 7140,
    wastewaterVolumeM3: 195.1,
  });
  assert.equal(wetMass.dataQualityStatus, 'confirmed');
  assert.equal(wetMass.outputValue, 36.597);
  assert.equal(wetMass.outputUnit, 'kg/m³');

  const ds = calculateDrySolidsIntensity({
    wetSludgeMassKg: 7000,
    totalSolidsPercent: 15,
    wastewaterVolumeM3: 200,
  });
  assert.equal(ds.outputValue, 5.25);
  assert.equal(ds.outputUnit, 'kg DS/m³');

  const tss = calculateTssMassBalance({
    influentFlowM3Day: 200,
    effluentFlowM3Day: 195,
    influentTssMgL: 450,
    effluentTssMgL: 25,
  });
  assert.equal(tss.influentLoadKgDay, 90);
  assert.equal(tss.effluentLoadKgDay, 4.875);
  assert.equal(tss.netTssRemovalKgDay, 85.125);
  assert.equal(tss.netTssRemovalKgM3, 0.4256);

  const cake = calculateCakeSolidsAndMoisture({ wetCakeMassG: 120, dryCakeMassG: 18 });
  assert.equal(cake.cakeTsPercent, 15);
  assert.equal(cake.cakeMoisturePercent, 85);

  const tech = calculateTechnologyCosts({
    energyCostInr: 120000,
    chemicalCostInr: 80000,
    labourCostInr: 180000,
    maintenanceCostInr: 45000,
    disposalCostInr: 175000,
    annualDrySolidsTonnes: 100,
    capitalCostInr: 1200000,
    annualBaselineCostInr: 900000,
  });
  assert.equal(tech.annualOperatingCostInr, 600000);
  assert.equal(tech.costPerTonneDsInr, 6000);
  assert.equal(tech.paybackPeriodYears, 4);

  const baseCosts = {
    energyCostInr: 100,
    chemicalCostInr: 100,
    labourCostInr: 100,
    maintenanceCostInr: 100,
    disposalCostInr: 100,
    otherOperatingCostInr: 0,
    annualDrySolidsTonnes: 10,
    capitalCostInr: 1000,
    annualBaselineCostInr: 1000,
  };
  for (const invalid of [
    { energyCostInr: Number.NaN },
    { chemicalCostInr: Number.POSITIVE_INFINITY },
    { otherOperatingCostInr: -1 },
    { otherOperatingCostInr: Number.NaN },
    { otherOperatingCostInr: Number.POSITIVE_INFINITY },
    { capitalCostInr: Number.NaN },
    { capitalCostInr: -1 },
    { capitalCostInr: Number.POSITIVE_INFINITY },
    { annualBaselineCostInr: Number.NaN },
    { annualBaselineCostInr: Number.POSITIVE_INFINITY },
    { annualBaselineCostInr: -1 },
    { annualDrySolidsTonnes: 0 },
    { annualDrySolidsTonnes: Number.POSITIVE_INFINITY },
  ]) {
    assert.throws(
      () => calculateTechnologyCosts({ ...baseCosts, ...invalid }),
      EngineeringValidationError
    );
  }
  const noSavings = calculateTechnologyCosts({
    ...baseCosts,
    annualBaselineCostInr: 400,
  });
  assert.equal(noSavings.paybackPeriodYears, null);

  assert.throws(
    () =>
      calculateMoistureAndTotalSolids({
        emptyContainerMassG: 20,
        containerPlusWetMassG: 20,
        containerPlusDryMassG: 20,
      }),
    EngineeringValidationError
  );

  assert.throws(
    () =>
      calculateWetSludgeVolumeIntensity({
        sludgeEvents: [],
        wastewaterVolume: 0,
        wastewaterUnit: 'm3',
        reportingPeriod: '2026-11-07',
      }),
    EngineeringValidationError
  );
});

test('Test 12 — Strict Total Solids (TS) unit and wet-mass measurement basis validation', () => {
  assert.equal(isTotalSolidsParameterName('Total Solids (TS)'), true);
  assert.equal(isTotalSolidsParameterName('TS'), true);
  assert.equal(isTotalSolidsParameterName('Influent TSS'), false);
  assert.equal(isTotalSolidsParameterName('Settled Sludge Volume'), false);

  // Valid wet-basis TS results pass
  for (const unit of ['%', '% w/w', 'percent', 'wt%', '% wet basis']) {
    for (const basis of ['wet_weight', 'sludge_wet_mass', 'wet_basis', 'as_received_wet']) {
      const ok = validateTotalSolidsMeasurement({
        parameterName: 'Total Solids (TS)',
        unit,
        sampleBasis: basis,
        resultValue: 14.5,
      });
      assert.equal(ok.normalizedUnit, '%');
      assert.equal(ok.normalizedBasis, 'wet_weight');
    }
  }

  // Incompatible units must be rejected
  for (const badUnit of ['mg/L', 'g/L', '% v/v', 'g/kg', 'mL/L', '']) {
    const chk = checkTotalSolidsMeasurement({
      parameterName: 'Total Solids (TS)',
      unit: badUnit,
      sampleBasis: 'wet_weight',
      resultValue: 12,
    });
    assert.equal(chk.valid, false);
    assert.throws(
      () =>
        validateTotalSolidsMeasurement({
          parameterName: 'Total Solids (TS)',
          unit: badUnit,
          sampleBasis: 'wet_weight',
          resultValue: 12,
        }),
      EngineeringValidationError
    );
  }

  // Incompatible bases (dry_weight, volume, wastewater, cylinder) must never pass as wet-basis TS%
  for (const badBasis of ['dry_weight', 'volume', 'wastewater', 'cylinder', 'dry_basis', '']) {
    const chk = checkTotalSolidsMeasurement({
      parameterName: 'Total Solids (TS)',
      unit: '%',
      sampleBasis: badBasis,
      resultValue: 12,
    });
    assert.equal(chk.valid, false);
  }

  // Out-of-range percentage rejected
  assert.equal(
    checkTotalSolidsMeasurement({
      parameterName: 'Total Solids (TS)',
      unit: '%',
      sampleBasis: 'wet_weight',
      resultValue: 105,
    }).valid,
    false
  );
  assert.equal(
    checkTotalSolidsMeasurement({
      parameterName: 'Total Solids (TS)',
      unit: '%',
      sampleBasis: 'wet_weight',
      resultValue: -0.5,
    }).valid,
    false
  );
});

test('Test 13 — Authorisation status and dispatch/closure date expiry validation', () => {
  const validCase = evaluateAuthorisationValidity({
    entityLabel: 'Transporter',
    authorisationStatus: 'verified',
    issueDate: '2026-01-01',
    expiryDate: '2026-12-31',
    dispatchDate: '2026-11-10',
    closureDate: '2026-11-15',
  });
  assert.equal(validCase.valid, true);
  assert.equal(validCase.reasons.length, 0);

  // Expired before closure date (even though valid on dispatch date)
  const expiredAtClosure = evaluateAuthorisationValidity({
    entityLabel: 'Destination facility',
    authorisationStatus: 'verified',
    issueDate: '2026-01-01',
    expiryDate: '2026-11-12',
    dispatchDate: '2026-11-10',
    closureDate: '2026-11-15',
  });
  assert.equal(expiredAtClosure.valid, false);
  assert.match(expiredAtClosure.reasons[0], /expired on 2026-11-12/i);

  // Issued after dispatch date
  const issuedLate = evaluateAuthorisationValidity({
    entityLabel: 'Transporter',
    authorisationStatus: 'verified',
    issueDate: '2026-11-12',
    expiryDate: '2027-01-01',
    dispatchDate: '2026-11-10',
    closureDate: '2026-11-15',
  });
  assert.equal(issuedLate.valid, false);
  assert.match(issuedLate.reasons[0], /after dispatch date/i);

  // Non-verified statuses blocked
  for (const st of ['expired', 'suspended', 'pending_verification', 'invalid']) {
    const res = evaluateAuthorisationValidity({
      entityLabel: 'Transporter',
      authorisationStatus: st,
      issueDate: '2026-01-01',
      expiryDate: '2027-01-01',
      dispatchDate: '2026-11-10',
      closureDate: '2026-11-15',
    });
    assert.equal(res.valid, false);
  }
});
