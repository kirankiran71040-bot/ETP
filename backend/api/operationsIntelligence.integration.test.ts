import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import type { AddressInfo } from 'node:net';
import { createExpressApp } from '../../server';

function startTestServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'etp-ops-e2e-'));
  const dbPath = path.join(tmpDir, 'test_ops_e2e.db');
  const { app, db } = createExpressApp(dbPath);
  return new Promise<{
    baseUrl: string;
    dbPath: string;
    close: () => Promise<void>;
  }>((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo;
      resolve({
        baseUrl: `http://127.0.0.1:${addr.port}/api/v1`,
        dbPath,
        close: () =>
          new Promise<void>((resClose) => {
            server.close(() => {
              db.close();
              fs.rmSync(tmpDir, { recursive: true, force: true });
              resClose();
            });
          }),
      });
    });
  });
}

async function api(baseUrl: string, method: string, endpoint: string, body?: unknown) {
  const res = await fetch(`${baseUrl}${endpoint}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json();
  return { status: res.status, data: json };
}

test('End-to-end integration: Chemicals -> Generation -> Characterisation -> Storage Forecast & Alert -> Recommendations -> Approval -> Dashboard & Reports', async () => {
  const srv = await startTestServer();
  try {
    // 1. Create a fresh plant with stages & streams
    const pRes = await api(srv.baseUrl, 'POST', '/plants', {
      plantCode: 'OPS-INT-01',
      industryName: 'Karnataka Agro Processing ETP',
      industryCategory: 'Food & Agro Processing',
      industryType: 'Dairy & Beverage',
      address: 'Mysuru Industrial Estate',
      location: 'Mysuru, Karnataka',
      designCapacityKld: 300,
    });
    assert.equal(pRes.status, 201);
    const plantId = pRes.data.plant.id;

    const stgRes = await api(srv.baseUrl, 'POST', '/treatment-stages', {
      plantId,
      stageCode: 'STG-DAF',
      stageName: 'DAF & Flash Mixing',
      stageCategory: 'chemical',
      unitType: 'process_equipment',
      sequenceOrder: 1,
    });
    assert.equal(stgRes.status, 201);
    const stageId = stgRes.data.stage.id;

    const strRes = await api(srv.baseUrl, 'POST', '/sludge-streams', {
      plantId,
      streamCode: 'STR-DAF',
      streamName: 'DAF Chemical Sludge',
      sourceStageId: stageId,
      sludgeType: 'chemical_sludge',
      measurementMethod: 'Flow meter + grab sample',
    });
    assert.equal(strRes.status, 201);
    const streamId = strRes.data.stream.id;

    // 2. Daily wastewater records across 4 days (Nov 7 - Nov 10)
    const wwIds: number[] = [];
    for (const dt of ['2026-11-07', '2026-11-08', '2026-11-09', '2026-11-10']) {
      const r = await api(srv.baseUrl, 'POST', '/daily-operations', {
        plantId,
        recordDate: dt,
        wastewaterTreated: 250,
        wastewaterUnit: 'm3',
        influentFlow: 255,
        influentTssMgL: 450,
        effluentFlow: 250,
        effluentTssMgL: 22,
        operatorName: 'Shift Operator A',
      });
      assert.equal(r.status, 201);
      wwIds.push(r.data.record.id);
    }

    // 3. Configure chemical catalog & log daily chemical consumption (mass + verified liquid + unverified liquid)
    const catRes = await api(srv.baseUrl, 'POST', '/chemicals/catalog', {
      plantId,
      chemicalCode: 'PAC-18',
      chemicalName: 'Liquid PAC 18%',
      category: 'coagulants',
      purpose: 'Primary coagulation',
      defaultUnit: 'L',
      physicalForm: 'liquid',
      activeConcentrationPct: 18,
      densityKgM3: 1200,
      densityVerificationStatus: 'confirmed',
      densitySourceRef: 'COA-PAC-2026',
      defaultStageId: stageId,
      unitPriceInr: 28,
      priceUnit: 'per_L',
    });
    assert.equal(catRes.status, 201);
    const chemId = catRes.data.chemical.id;

    // Log 3 days of verified liquid PAC (50 L * 1.2 kg/L = 60 kg in 250,000 L => product dose 240 mg/L, active dose 43.2 mg/L)
    for (let i = 0; i < 3; i++) {
      const dt = ['2026-11-08', '2026-11-09', '2026-11-10'][i];
      const logRes = await api(srv.baseUrl, 'POST', '/chemicals/logs', {
        plantId,
        recordDate: dt,
        shift: 'Shift A',
        chemicalId: chemId,
        chemicalName: 'Liquid PAC 18%',
        chemicalCategory: 'coagulants',
        purpose: 'Primary coagulation',
        quantityConsumed: 50,
        unit: 'L',
        activeConcentrationPct: 18,
        densityKgM3: 1200,
        densityVerificationStatus: 'confirmed',
        densitySourceRef: 'COA-PAC-2026',
        wastewaterRecordId: wwIds[i + 1],
        stageId,
        streamId,
        operatorName: 'Shift Operator A',
        unitPriceInr: 28,
        priceUnit: 'per_L',
      });
      assert.equal(logRes.status, 201);
      assert.equal(logRes.data.doseCalculation.productDoseMgL, 240);
      assert.equal(logRes.data.doseCalculation.activeDoseMgL, 43.2);
      assert.equal(logRes.data.doseCalculation.totalCostInr, 1400);
    }

    const sameNameCatalog = await api(srv.baseUrl, 'POST', '/chemicals/catalog', {
      plantId,
      chemicalCode: 'PAC-18-ALT',
      chemicalName: 'Liquid PAC 18%',
      category: 'coagulants',
      purpose: 'Primary coagulation',
      defaultUnit: 'L',
      physicalForm: 'liquid',
    });
    assert.equal(sameNameCatalog.status, 201);
    const sameNameLog = await api(srv.baseUrl, 'POST', '/chemicals/logs', {
      plantId,
      recordDate: '2026-11-09',
      chemicalId: sameNameCatalog.data.chemical.id,
      chemicalName: 'Liquid PAC 18%',
      chemicalCategory: 'coagulants',
      purpose: 'Primary coagulation',
      quantityConsumed: 5,
      unit: 'L',
      densityKgM3: 1200,
      densityVerificationStatus: 'confirmed',
      wastewaterRecordId: wwIds[2],
      operatorName: 'Shift Operator A',
    });
    assert.equal(sameNameLog.status, 201);

    const zeroLog = await api(srv.baseUrl, 'POST', '/chemicals/logs', {
      plantId,
      recordDate: '2026-11-09',
      chemicalId: chemId,
      chemicalName: 'Liquid PAC 18%',
      chemicalCategory: 'coagulants',
      purpose: 'Primary coagulation',
      quantityConsumed: 0,
      unit: 'L',
      densityKgM3: 1200,
      densityVerificationStatus: 'confirmed',
      wastewaterRecordId: wwIds[2],
      operatorName: 'Shift Operator A',
    });
    assert.equal(zeroLog.status, 201);
    assert.equal(zeroLog.data.log.quantity_consumed, 0);
    assert.equal(zeroLog.data.doseCalculation.productDoseMgL, 0);

    const outOfPeriodLog = await api(srv.baseUrl, 'POST', '/chemicals/logs', {
      plantId,
      recordDate: '2026-11-09',
      reportingPeriod: '2026-11-07',
      chemicalId: chemId,
      chemicalName: 'Liquid PAC 18%',
      chemicalCategory: 'coagulants',
      purpose: 'Primary coagulation',
      quantityConsumed: 4,
      unit: 'L',
      densityKgM3: 1200,
      densityVerificationStatus: 'confirmed',
      wastewaterTreated: 250,
      wastewaterUnit: 'm3',
      operatorName: 'Shift Operator A',
    });
    assert.equal(outOfPeriodLog.status, 201);

    // Log unverified liquid polymer -> must NOT fabricate 1 L = 1 kg dose
    const unverifiedLog = await api(srv.baseUrl, 'POST', '/chemicals/logs', {
      plantId,
      recordDate: '2026-11-10',
      chemicalName: 'Unknown Polymer',
      chemicalCategory: 'flocculants',
      purpose: 'Flocculation',
      quantityConsumed: 10,
      unit: 'L',
      densityVerificationStatus: 'unverified',
      wastewaterRecordId: wwIds[3],
      operatorName: 'Shift Operator A',
    });
    assert.equal(unverifiedLog.status, 201);
    assert.equal(unverifiedLog.data.doseCalculation.productDoseMgL, null);
    assert.equal(unverifiedLog.data.doseCalculation.doseStatusMessage, 'Dose unavailable — insufficient measurement data.');

    // 4. Sludge generation event (12 m3/day on Nov 10)
    const genEvt = await api(srv.baseUrl, 'POST', '/sludge-events', {
      plantId,
      eventDate: '2026-11-10',
      reportingPeriod: '2026-11-10',
      streamId,
      sourceStageId: stageId,
      eventType: 'newly_generated_sludge',
      quantity: 12,
      unit: 'm3',
      verificationStatus: 'confirmed',
      operatorName: 'Shift Operator A',
    });
    assert.equal(genEvt.status, 201);

    const unverifiedDensityEvent = await api(srv.baseUrl, 'POST', '/sludge-events', {
      plantId,
      eventCode: 'EV-DENSITY-UNVERIFIED',
      eventDate: '2026-11-10',
      reportingPeriod: '2026-11-10',
      streamId,
      sourceStageId: stageId,
      eventType: 'pending_verification',
      quantity: 1,
      unit: 'm3',
      sludgeDensityKgM3: 1000,
      verificationStatus: 'pending_verification',
      operatorName: 'Shift Operator A',
    });
    assert.equal(unverifiedDensityEvent.status, 201);
    assert.equal(unverifiedDensityEvent.data.event.density_source_type, 'unspecified');
    assert.equal(unverifiedDensityEvent.data.event.density_verification_status, 'unverified');

    // 5. Characterisation sample + Moisture & wet-basis TS%
    const sampRes = await api(srv.baseUrl, 'POST', '/samples', {
      plantId,
      sampleCode: 'SMP-OPS-01',
      collectionDate: '2026-11-10',
      sampleLocation: 'DAF Sludge Tank',
      streamId,
      sampleType: 'grab',
      reviewerName: 'Lab Chemist',
    });
    assert.equal(sampRes.status, 201);
    const sampleId = sampRes.data.sample.id;

    const tsRes = await api(srv.baseUrl, 'POST', '/laboratory-results', {
      sampleId,
      parameterCategory: 'physical',
      parameterName: 'Total Solids',
      resultValue: 4.5,
      unit: '%',
      sampleBasis: 'wet_weight',
      testMethod: 'APHA 2540G',
      verificationStatus: 'verified',
    });
    assert.equal(tsRes.status, 201);

    const moistRes = await api(srv.baseUrl, 'POST', '/laboratory-results', {
      sampleId,
      parameterCategory: 'physical',
      parameterName: 'Moisture Content',
      resultValue: 95.5,
      unit: '%',
      sampleBasis: 'wet_weight',
      testMethod: 'Gravimetric 105C',
      verificationStatus: 'verified',
    });
    assert.equal(moistRes.status, 201);

    // 6. Storage locations + movements (including internal transfer) -> Critical forecast alert
    const s1Res = await api(srv.baseUrl, 'POST', '/storage', {
      plantId,
      storageCode: 'ST-A',
      storageName: 'Sludge Tank A',
      storageType: 'tank',
      location: 'ETP Bay 1',
      capacityValue: 55,
      usableCapacityValue: 50,
      capacityUnit: 'm3',
      sludgeType: 'DAF Chemical Sludge',
      openingStock: 26,
      inventoryUnit: 'm3',
      lastMeasurementDate: '2026-11-07',
      inventoryMeasurementSource: 'Ultrasonic Level Sensor',
    });
    assert.equal(s1Res.status, 201);
    const s1Id = s1Res.data.storage.id;

    const s2Res = await api(srv.baseUrl, 'POST', '/storage', {
      plantId,
      storageCode: 'ST-B',
      storageName: 'Holding Pit B',
      storageType: 'pit',
      location: 'ETP Bay 2',
      capacityValue: 40,
      capacityUnit: 'm3',
      sludgeType: 'DAF Chemical Sludge',
      openingStock: 5,
      inventoryUnit: 'm3',
      lastMeasurementDate: '2026-11-09',
      inventoryMeasurementSource: 'Dipstick',
    });
    assert.equal(s2Res.status, 201);
    const s2Id = s2Res.data.storage.id;

    // The verified Nov 7 opening baseline is reconstructed through the three later movement dates.
    for (const dt of ['2026-11-08', '2026-11-09', '2026-11-10']) {
      const m = await api(srv.baseUrl, 'POST', '/inventory', {
        plantId,
        storageId: s1Id,
        movementDate: dt,
        movementType: 'addition',
        quantity: 6,
        unit: 'm3',
        operatorName: 'Shift Operator A',
        reason: 'Daily DAF sludge transfer to tank',
      });
      assert.equal(m.status, 201);
    }

    // Transfer 2 m3 from Tank A to Pit B on Nov 10 -> system net accumulation stays 18 m3 (no double counting!)
    const trRes = await api(srv.baseUrl, 'POST', '/inventory', {
      plantId,
      storageId: s1Id,
      relatedStorageId: s2Id,
      movementDate: '2026-11-10',
      movementType: 'transfer',
      quantity: 2,
      unit: 'm3',
      operatorName: 'Shift Operator A',
      reason: 'Rebalance tank to pit B',
    });
    assert.equal(trRes.status, 201);

    // Check default current reporting date behavior WITHOUT referenceDate: the fixture measurement is stale.
    const defaultDateForecast = await api(srv.baseUrl, 'GET', `/storage-forecast?plantId=${plantId}&windowDays=14`);
    assert.equal(defaultDateForecast.status, 200);
    assert.equal(defaultDateForecast.data.isHistoricalForecast, false);
    assert.equal(defaultDateForecast.data.plantTimezone, 'Asia/Kolkata');
    assert.notEqual(defaultDateForecast.data.referenceDate, '2026-11-10');
    const staleS1 = defaultDateForecast.data.forecasts.find((f: any) => f.storageId === s1Id);
    assert.equal(staleS1.isStale, true);
    assert.equal(staleS1.forecastQualityStatus, 'stale');
    assert.equal(staleS1.expectedExhaustionDate, null);
    assert.equal(staleS1.requiresPhysicalVerification, true);

    // Explicit historical referenceDate=2026-11-10 evaluates the Nov 8-10 window cleanly
    const forecastRes = await api(
      srv.baseUrl,
      'GET',
      `/storage-forecast?plantId=${plantId}&referenceDate=2026-11-10&windowDays=14&persistAlerts=true`
    );
    assert.equal(forecastRes.status, 200);
    assert.equal(forecastRes.data.isHistoricalForecast, true);
    assert.equal(forecastRes.data.systemBalance.transferDoubleCountCheckPassed, true);
    assert.equal(forecastRes.data.systemBalance.externalAdditionsTotal, 18);
    const s1Forecast = forecastRes.data.forecasts.find((f: any) => f.storageId === s1Id);
    assert.equal(s1Forecast.currentInventory, 42);
    assert.equal(s1Forecast.remainingCapacity, 8);
    assert.equal(s1Forecast.alertLevel, 'critical');
    assert.ok(forecastRes.data.alerts.length >= 1);

    // Acknowledge alert
    const alertId = forecastRes.data.alerts[0].id;
    const ackRes = await api(srv.baseUrl, 'PUT', `/storage-forecast/alerts/${alertId}/acknowledge`, {
      acknowledgedBy: 'EHS Officer',
    });
    assert.equal(ackRes.status, 200);
    assert.equal(ackRes.data.alert.acknowledged_by, 'EHS Officer');

    // 7. Compliance gates: Waste Classification + Consent Document
    const wcRes = await api(srv.baseUrl, 'POST', '/compliance/classifications', {
      plantId,
      streamId,
      industrialProcess: 'Dairy & Agro ETP DAF',
      classificationStatus: 'verified_non_hazardous',
      scheduledCategory: 'Non-hazardous organic sludge',
      legalBasis: 'KSPCB Consent Condition 4.2',
      reviewerName: 'EHS Lead',
    });
    assert.equal(wcRes.status, 201);

    const consentRes = await api(srv.baseUrl, 'POST', '/compliance/documents', {
      plantId,
      documentType: 'CTO',
      documentName: 'KSPCB CTO 2026-2029',
      documentNumber: 'CFO-MYS-2026-99',
      issueDate: '2026-04-01',
      validityDate: '2029-03-31',
      verificationStatus: 'verified',
      notes: 'Verified plant consent',
    });
    assert.equal(consentRes.status, 201);

    // 8. Technology Options: one expired cheaper option (screened out), one valid option (recommended)
    const techExpRes = await api(srv.baseUrl, 'POST', '/technologies', {
      plantId,
      techCode: 'TECH-EXP',
      techName: 'Solar Tray Dryer (Expired Permit)',
      category: 'drying',
      isReferenceAssumption: false,
      feasibilityStatus: 'verified_onsite',
      operatingCapacityValue: 20,
      operatingCapacityUnit: 'm3/day',
      dewateringPerformanceVerified: true,
      equipmentAvailability: 'available_onsite',
      requiredAuthorisationStatus: 'verified',
      authorisationRef: 'OLD-PERMIT',
      authorisationExpiryDate: '2026-10-15',
    });
    assert.equal(techExpRes.status, 201);
    const techExpId = techExpRes.data.option.id;

    const techOkRes = await api(srv.baseUrl, 'POST', '/technologies', {
      plantId,
      techCode: 'TECH-FP',
      techName: 'Filter Press Unit',
      category: 'dewatering',
      isReferenceAssumption: false,
      feasibilityStatus: 'verified_onsite',
      operatingCapacityValue: 25,
      operatingCapacityUnit: 'm3/day',
      dewateringPerformanceVerified: true,
      equipmentAvailability: 'available_onsite',
      requiredAuthorisationStatus: 'verified',
      authorisationRef: 'FP-AUTH-2026',
      authorisationExpiryDate: '2028-12-31',
    });
    assert.equal(techOkRes.status, 201);
    const techOkId = techOkRes.data.option.id;

    for (const [tid, costPerOpex] of [
      [techExpId, 100000],
      [techOkId, 300000],
    ] as Array<[number, number]>) {
      const sc = await api(srv.baseUrl, 'PUT', `/technologies/${tid}/scores`, {
        technicalFeasibilityScore: 4.5,
        environmentalComplianceScore: 4.5,
        operationalSuitabilityScore: 4.0,
        technicalAssessmentSource: 'Pilot trial',
        environmentalAssessmentSource: 'Filtrate test',
        operationalAssessmentSource: 'Shift study',
        assessorName: 'Lead Process Engineer',
        assessmentDate: '2026-11-05',
        scoreVerificationStatus: 'verified',
      });
      assert.equal(sc.status, 200);

      const qt = await api(srv.baseUrl, 'POST', '/technologies/quotations', {
        technologyId: tid,
        supplierName: 'HydroMech India',
        quotationNo: `QT-${tid}`,
        quotationDate: '2026-11-02',
        equipmentCostInr: 1000000,
        capexEvidenceSource: 'Signed Quote PDF',
        verificationStatus: 'verified',
        verifiedBy: 'Procurement Lead',
      });
      assert.equal(qt.status, 201);

      const op = await api(srv.baseUrl, 'POST', '/technologies/operating-costs', {
        technologyId: tid,
        scenarioName: 'Standard 250 KLD',
        energyCostInr: costPerOpex,
        chemicalCostInr: 50000,
        labourCostInr: 50000,
        maintenanceCostInr: 20000,
        disposalCostInr: 80000,
        annualDrySolidsTonnes: 100,
        basisNote: '100 t DS/yr trial basis',
        opexEvidenceSource: 'Utility & Trial Log',
        verificationStatus: 'verified',
        verifiedBy: 'Plant Accountant',
      });
      assert.equal(op.status, 201);
    }

    // 9a. Historical evaluation at 2026-11-10 (while lastMeasurementDate is 2026-11-10) -> Filter Press wins; Expired Dryer excluded
    const histRecEvalRes = await api(srv.baseUrl, 'POST', '/recommendations/evaluate', {
      plantId,
      storageId: s1Id,
      referenceDate: '2026-11-10',
      triggeredBy: 'storage_forecast_alert',
      createdBy: 'ETP Process Engineer',
    });
    assert.equal(histRecEvalRes.status, 201);
    assert.equal(histRecEvalRes.data.evaluation.recommendationStatus, 'recommended');
    assert.equal(histRecEvalRes.data.evaluation.recommendedTechName, 'Filter Press Unit');

    // 9b. Stale current-date evaluation must return pending_verification and block approval
    const staleEvalRes = await api(srv.baseUrl, 'POST', '/recommendations/evaluate', {
      plantId,
      storageId: s1Id,
      triggeredBy: 'storage_forecast_alert',
      createdBy: 'ETP Process Engineer',
    });
    assert.equal(staleEvalRes.status, 201);
    assert.equal(staleEvalRes.data.evaluation.recommendationStatus, 'pending_verification');
    assert.equal(staleEvalRes.data.evaluation.staleInventoryBlocked, true);
    const blockedApproveRes = await api(
      srv.baseUrl,
      'PUT',
      `/recommendations/${staleEvalRes.data.recommendation.id}/approval`,
      {
        approvalStatus: 'approved_for_implementation',
        approvedBy: 'Plant Manager',
        approvalNotes: 'Attempting approval on stale inventory',
      }
    );
    assert.equal(blockedApproveRes.status, 400);

    // 9c. Physical inventory verification for both storage units on current reporting date unlocks confirmed forecast & recommendation
    const currentDate = defaultDateForecast.data.currentReportingDate;
    for (const [sid, measuredQty] of [
      [s1Id, 40],
      [s2Id, 7],
    ] as Array<[number, number]>) {
      const verRes = await api(srv.baseUrl, 'POST', `/storage/${sid}/verify-inventory`, {
        measuredInventory: measuredQty,
        measurementDate: currentDate,
        measurementSource: 'Physical Tank Gauge Verification',
        operatorName: 'Shift Lead Ramesh',
        remarks: 'Verified tank level physically before scheduling dewatering',
      });
      assert.equal(verRes.status, 200);
      assert.equal(verRes.data.storage.verification_status, 'confirmed');
    }

    // Also log fresh 3-day movements around currentDate so current-date forecast is non-stale & critical (40 + 6 = 46/50 -> 2 days left)
    for (let d = 2; d >= 0; d--) {
      const dtObj = new Date(`${currentDate}T00:00:00Z`);
      dtObj.setUTCDate(dtObj.getUTCDate() - d);
      const dtIso = dtObj.toISOString().slice(0, 10);
      await api(srv.baseUrl, 'POST', '/inventory', {
        plantId,
        storageId: s1Id,
        movementDate: dtIso,
        movementType: 'addition',
        quantity: 2,
        unit: 'm3',
        operatorName: 'Shift Operator A',
        reason: 'Current-window sludge inflow',
      });
    }

    // Current-date recommendation evaluation after physical verification -> Filter Press wins!
    const recEvalRes = await api(srv.baseUrl, 'POST', '/recommendations/evaluate', {
      plantId,
      storageId: s1Id,
      triggeredBy: 'storage_forecast_alert',
      createdBy: 'ETP Process Engineer',
    });
    assert.equal(recEvalRes.status, 201);
    assert.equal(recEvalRes.data.evaluation.recommendationStatus, 'recommended');
    assert.equal(recEvalRes.data.evaluation.recommendedTechName, 'Filter Press Unit');
    const recId = recEvalRes.data.recommendation.id;

    // 10. Human approval decision
    const appRes = await api(srv.baseUrl, 'PUT', `/recommendations/${recId}/approval`, {
      approvalStatus: 'approved_for_implementation',
      approvedBy: 'Plant Manager',
      approvalNotes: 'Approved Filter Press scheduling to relieve Tank A inventory.',
    });
    assert.equal(appRes.status, 200);
    assert.equal(appRes.data.recommendation.approval_status, 'approved_for_implementation');

    // 10b. Multi-chemical analytics (separate doses, deduplicated wastewater, cross-period rejection, and reconciliation)
    const crossPeriodLog = await api(srv.baseUrl, 'POST', '/chemicals/logs', {
      plantId,
      recordDate: '2026-11-10',
      chemicalName: 'Ferric Chloride',
      chemicalCategory: 'coagulants',
      purpose: 'Coagulation',
      quantityConsumed: 15,
      unit: 'kg',
      wastewaterRecordId: wwIds[0], // 2026-11-07 mismatch!
      operatorName: 'Shift Operator A',
    });
    assert.equal(crossPeriodLog.status, 400);

    const polymerKgLog = await api(srv.baseUrl, 'POST', '/chemicals/logs', {
      plantId,
      recordDate: '2026-11-10',
      chemicalName: 'Anionic Polymer',
      chemicalCategory: 'flocculants',
      purpose: 'Sludge conditioning',
      quantityConsumed: 12.5,
      unit: 'kg',
      wastewaterRecordId: wwIds[3], // 2026-11-10 = 250 m3
      operatorName: 'Shift Operator A',
    });
    assert.equal(polymerKgLog.status, 201);

    const chemLogsRes = await api(srv.baseUrl, 'GET', `/chemicals/logs?plantId=${plantId}`);
    assert.equal(chemLogsRes.status, 200);
    const nov10Doses = chemLogsRes.data.dailyChemicalDoses.filter((d: any) => d.date === '2026-11-10');
    assert.ok(nov10Doses.some((d: any) => d.chemicalName === 'Liquid PAC 18%' && d.productDoseMgL === 240));
    assert.ok(nov10Doses.some((d: any) => d.chemicalName === 'Anionic Polymer' && d.productDoseMgL === 50));
    const nov10Rollup = chemLogsRes.data.dailySummary.find((d: any) => d.date === '2026-11-10');
    assert.equal(nov10Rollup.wastewaterVolumeM3, 250); // Deduplicated strictly once per period!
    assert.equal(nov10Rollup.combinedChemicalMassKg, 72.5); // 60 kg PAC + 12.5 kg Polymer
    assert.equal(nov10Rollup.avgProductDoseMgL, undefined);

    const reconRes = await api(srv.baseUrl, 'POST', '/chemicals/reconciliations', {
      plantId,
      reconciliationDate: '2026-11-10',
      periodStart: '2026-11-08',
      periodEnd: '2026-11-10',
      chemicalId: chemId,
      chemicalName: 'Liquid PAC 18%',
      chemicalCategory: 'coagulants',
      openingStockQty: 500,
      receiptsQty: 100,
      closingStockQty: 420,
      stockUnit: 'L',
      operatorName: 'Storekeeper Rao',
      operatorRemarks: '3-day PAC stock count',
    });
    assert.equal(reconRes.status, 201);
    // Product/period matching includes 3 x 50 L plus the explicit zero, not the alternate product
    // or the Nov 7 reporting-period entry recorded with a Nov 9 record date.
    // Calculated = 500 + 100 - 420 = 180 L; Manual = 150 L -> discrepancy 30 L (20%) -> review required.
    assert.equal(reconRes.data.calculation.calculatedConsumptionQty, 180);
    assert.equal(reconRes.data.calculation.manualConsumptionQty, 150);
    assert.equal(reconRes.data.calculation.discrepancyQty, 30);
    assert.equal(reconRes.data.calculation.reconciliationStatus, 'discrepancy_review_required');

    const reconVerifyRes = await api(
      srv.baseUrl,
      'PUT',
      `/chemicals/reconciliations/${reconRes.data.reconciliation.id}/verify`,
      {
        verificationStatus: 'verified',
        verifiedBy: 'Inventory Auditor',
        operatorRemarks: 'Reviewed cylinder drum loss; manual daily logs retained unchanged.',
      }
    );
    assert.equal(reconVerifyRes.status, 200);
    assert.equal(reconVerifyRes.data.reconciliation.verification_status, 'verified');

    // 10c. Complete E2E loop through Disposal & Dispatch closure
    const trpRes = await api(srv.baseUrl, 'POST', '/transporters', {
      plantId,
      transporterName: 'SafeHaul Logistics',
      registrationNo: 'KA-09-TR-777',
      authorisationStatus: 'verified',
      issueDate: '2026-01-01',
      expiryDate: '2028-12-31',
    });
    assert.equal(trpRes.status, 201);

    const dstRes = await api(srv.baseUrl, 'POST', '/destinations', {
      plantId,
      destinationName: 'Mysuru Co-Processing Cement Kiln',
      facilityType: 'Co-processing',
      authorisationNo: 'KSPCB-COPROC-88',
      authorisationStatus: 'verified',
      issueDate: '2026-01-01',
      expiryDate: '2028-12-31',
    });
    assert.equal(dstRes.status, 201);

    const dspRes = await api(srv.baseUrl, 'POST', '/dispatches', {
      plantId,
      storageId: s1Id,
      wasteClassificationId: wcRes.data.classification.id,
      quantityDispatched: 5000,
      unit: 'kg',
      dispatchDate: '2026-11-10',
      transporterId: trpRes.data.transporter.id,
      vehicleNumber: 'KA-09-AB-1234',
      transportDocRef: 'LR-1110',
      destinationId: dstRes.data.destination.id,
      operatorName: 'Dispatch Officer',
    });
    assert.equal(dspRes.status, 201);
    const dispatchId = dspRes.data.dispatch.id;

    const rcvRes = await api(srv.baseUrl, 'PUT', `/dispatches/${dispatchId}/receive`, {
      receivingDate: '2026-11-10',
      quantityReceived: 4990,
      operatorName: 'Kiln Weighbridge',
    });
    assert.equal(rcvRes.status, 200);
    assert.equal(rcvRes.data.dispatch.closure_status, 'received');

    let lastEvidenceId = 0;
    for (const [evType, cert] of [
      ['receipt_weighment', 'WB-101'],
      ['utilisation_certificate', 'COPROC-CERT-101'],
    ] as Array<[string, string]>) {
      const evRes = await api(srv.baseUrl, 'POST', '/disposal-evidence', {
        dispatchId,
        evidenceType: evType,
        certificateNo: cert,
        issueDate: '2026-11-10',
        verifiedBy: 'EHS Officer',
        documentRef: `DOC-${cert}`,
      });
      assert.equal(evRes.status, 201);
      const verEv = await api(srv.baseUrl, 'PUT', `/disposal-evidence/${evRes.data.evidence.id}/verify`, {
        verifiedBy: 'EHS Lead',
        closureDate: '2026-11-10',
      });
      assert.equal(verEv.status, 200);
      lastEvidenceId = verEv.data.dispatch.id;
    }
    assert.equal(lastEvidenceId, dispatchId);
    const dspListRes = await api(srv.baseUrl, 'GET', `/dispatches?plantId=${plantId}`);
    assert.equal(dspListRes.data.dispatches.find((d: any) => d.id === dispatchId).closure_status, 'closed');

    // 11. Verify Dashboard & Reports integration + Audit Logs
    const dashRes = await api(srv.baseUrl, 'GET', `/dashboard?plantId=${plantId}`);
    assert.equal(dashRes.status, 200);
    assert.equal(dashRes.data.chemicalSummary.totalLogsCount, 8);
    assert.equal(dashRes.data.chemicalSummary.totalPricedCostInr, 4200);
    assert.ok(dashRes.data.chemicalSummary.latestDay.chemicalDoses.length >= 2);
    assert.ok(dashRes.data.storageForecasts.length === 2);
    assert.ok(dashRes.data.storageForecastMeta.currentReportingDate);
    assert.equal(dashRes.data.handlingRecommendation.evaluation.recommendedTechName, 'Filter Press Unit');
    assert.equal(dashRes.data.technologyCostSummary.lowestCostOption.techName, 'Filter Press Unit');

    const forecastApiRes = await api(srv.baseUrl, 'GET', `/storage-forecast?plantId=${plantId}&persistAlerts=false`);
    assert.equal(forecastApiRes.status, 200);
    assert.deepEqual(
      dashRes.data.storageForecasts
        .map((f: any) => [f.storageId, f.currentInventory, f.expectedExhaustionDate, f.alertLevel])
        .sort((a: any, b: any) => a[0] - b[0]),
      forecastApiRes.data.forecasts
        .map((f: any) => [f.storageId, f.currentInventory, f.expectedExhaustionDate, f.alertLevel])
        .sort((a: any, b: any) => a[0] - b[0])
    );
    const chemicalApiRes = await api(srv.baseUrl, 'GET', `/chemicals/logs?plantId=${plantId}`);
    assert.equal(chemicalApiRes.status, 200);
    assert.equal(dashRes.data.chemicalSummary.totalLogsCount, chemicalApiRes.data.logs.length);
    assert.deepEqual(dashRes.data.chemicalSummary.chemicalComparison, chemicalApiRes.data.chemicalComparison);
    assert.deepEqual(
      dashRes.data.chemicalSummary.latestDay,
      chemicalApiRes.data.dailySummary[chemicalApiRes.data.dailySummary.length - 1]
    );

    const repRes = await api(srv.baseUrl, 'GET', `/reports?plantId=${plantId}&type=chemical_consumption`);
    assert.equal(repRes.status, 200);
    assert.equal(repRes.data.datasets.chemicalLogs.length, 8);
    assert.equal(repRes.data.datasets.chemicalReconciliations.length, 1);
    assert.equal(repRes.data.datasets.storageForecasts.length, 2);
    assert.ok(repRes.data.provenanceClassificationGuide.length >= 4);
    assert.equal(repRes.data.datasets.handlingRecommendations.length, 3);

    const auditRes = await api(srv.baseUrl, 'GET', '/audit-logs?limit=100');
    assert.equal(auditRes.status, 200);
    assert.ok(auditRes.data.logs.some((l: any) => l.record_type === 'handling_recommendation' && l.action === 'approval_decision'));
    assert.ok(auditRes.data.logs.some((l: any) => l.record_type === 'daily_chemical_log' && l.action === 'create'));
    assert.ok(auditRes.data.logs.some((l: any) => l.record_type === 'storage_physical_verification' && l.action === 'verify'));
    assert.ok(auditRes.data.logs.some((l: any) => l.record_type === 'chemical_inventory_reconciliation' && l.action === 'verify'));

    // 12. Multi-plant isolation check: Plant 2 cannot reuse Plant 1 chemical catalog / storage / wastewater records
    const p2Res = await api(srv.baseUrl, 'POST', '/plants', {
      plantCode: 'OPS-INT-02',
      industryName: 'Separate Textile ETP',
      industryCategory: 'Textile Dyeing',
      industryType: 'Cotton Dyeing',
      address: 'Tiruppur Road',
      location: 'Bengaluru, Karnataka',
      designCapacityKld: 150,
    });
    assert.equal(p2Res.status, 201);
    const plant2Id = p2Res.data.plant.id;

    const crossChemRes = await api(srv.baseUrl, 'POST', '/chemicals/logs', {
      plantId: plant2Id,
      recordDate: '2026-11-10',
      chemicalId: chemId,
      chemicalName: 'Liquid PAC 18%',
      chemicalCategory: 'coagulants',
      purpose: 'Primary coagulation',
      quantityConsumed: 20,
      unit: 'kg',
      operatorName: 'Plant 2 Operator',
    });
    assert.equal(crossChemRes.status, 400);

    const p2RecRes = await api(srv.baseUrl, 'GET', `/recommendations?plantId=${plant2Id}`);
    assert.equal(p2RecRes.status, 200);
    assert.equal(p2RecRes.data.evaluation.recommendationStatus, 'no_reliable_recommendation');
    assert.equal(p2RecRes.data.forecasts.length, 0);
  } finally {
    await srv.close();
  }
});
