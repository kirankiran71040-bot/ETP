import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import type { AddressInfo } from 'node:net';
import { createExpressApp } from '../../server';
import { getDatabase } from '../db/database';

function startTestServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'etp-test-'));
  const dbPath = path.join(tmpDir, 'test_sludge.db');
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

test('End-to-end backend API & SQLite persistence across reopen', async () => {
  const srv = await startTestServer();
  try {
    // 1. Seeded Provit Foods plant & 7-8 Nov demonstration records
    const plantsRes = await api(srv.baseUrl, 'GET', '/plants');
    assert.equal(plantsRes.status, 200);
    assert.equal(plantsRes.data.plants.length, 1);
    assert.match(plantsRes.data.plants[0].industry_name, /Provit Foods/);

    const genRes = await api(srv.baseUrl, 'GET', '/generation?plantId=1');
    assert.equal(genRes.status, 200);
    assert.equal(genRes.data.dailySummaries.length, 2);
    assert.equal(genRes.data.dailySummaries[0].wetVolumeIntensity.outputValue, 0.0359);
    assert.equal(genRes.data.dailySummaries[0].wetVolumeIntensity.outputUnit, 'm³/m³');
    assert.equal(genRes.data.dailySummaries[0].provisionalGeneratedM3, 7);
    assert.equal(genRes.data.dailySummaries[1].wetVolumeIntensity.outputValue, 0.0365);
    assert.equal(genRes.data.dailySummaries[0].drySolidsIntensity.dataQualityStatus, 'unavailable');

    // 2. Plant creation, stage, and stream creation
    const newPlant = await api(srv.baseUrl, 'POST', '/plants', {
      plantCode: 'TEST-CHEM-01',
      industryName: 'Test Chemical Works',
      industryCategory: 'Chemical Processing',
      industryType: 'Specialty Chemicals',
      address: 'Peenya Industrial Area',
      location: 'Bengaluru, Karnataka',
      designCapacityKld: 250,
    });
    assert.equal(newPlant.status, 201);
    const p2Id = newPlant.data.plant.id;

    const stage = await api(srv.baseUrl, 'POST', '/treatment-stages', {
      plantId: p2Id,
      stageCode: 'STG-FP',
      stageName: 'Filter Press',
      stageCategory: 'sludge_handling',
      unitType: 'process_equipment',
    });
    assert.equal(stage.status, 201);

    const stream = await api(srv.baseUrl, 'POST', '/sludge-streams', {
      plantId: p2Id,
      streamCode: 'STR-CHEM-01',
      streamName: 'Chemical Precipitation Sludge',
      sourceStageId: stage.data.stage.id,
      sludgeType: 'Inorganic hydroxide sludge',
      measurementMethod: 'Weighbridge',
    });
    assert.equal(stream.status, 201);

    // 3. Daily wastewater + sludge event + transfer protection
    const ww = await api(srv.baseUrl, 'POST', '/daily-operations', {
      plantId: p2Id,
      recordDate: '2026-11-10',
      wastewaterTreated: 200,
      wastewaterUnit: 'm3',
      influentTssMgL: 450,
      effluentTssMgL: 25,
      wastewaterDensityKgM3: 1000,
    });
    assert.equal(ww.status, 201);

    const evGen = await api(srv.baseUrl, 'POST', '/sludge-events', {
      plantId: p2Id,
      eventDate: '2026-11-10',
      streamId: stream.data.stream.id,
      sourceStageId: stage.data.stage.id,
      eventType: 'newly_generated_sludge',
      quantity: 4000,
      unit: 'L',
      massKg: 4200,
      verificationStatus: 'confirmed',
    });
    assert.equal(evGen.status, 201);

    // Duplicate event check
    const evDup = await api(srv.baseUrl, 'POST', '/sludge-events', {
      plantId: p2Id,
      eventDate: '2026-11-10',
      streamId: stream.data.stream.id,
      sourceStageId: stage.data.stage.id,
      eventType: 'newly_generated_sludge',
      quantity: 4000,
      unit: 'L',
    });
    assert.equal(evDup.status, 409);

    // 4. Sample + Raw Moisture/TS + Settling + Dewaterability
    const smp = await api(srv.baseUrl, 'POST', '/samples', {
      plantId: p2Id,
      streamId: stream.data.stream.id,
      sampleLocation: 'Filter Press Discharge',
      collectionDate: '2026-11-10',
      sampleType: 'filter_cake',
    });
    assert.equal(smp.status, 201);

    const rawMoist = await api(srv.baseUrl, 'POST', '/raw-tests', {
      testType: 'moisture_ts',
      sampleId: smp.data.sample.id,
      testDate: '2026-11-10',
      emptyContainerMassG: 20,
      containerPlusWetMassG: 120,
      containerPlusDryMassG: 35,
    });
    assert.equal(rawMoist.status, 201);
    assert.equal(rawMoist.data.calculated.moisturePercent, 85);
    assert.equal(rawMoist.data.calculated.totalSolidsPercent, 15);

    const rawSettling = await api(srv.baseUrl, 'POST', '/raw-tests', {
      testType: 'settling',
      sampleId: smp.data.sample.id,
      testDate: '2026-11-10',
      initialSampleVolumeMl: 1000,
      settledSludgeVolumeMl: 250,
      durationMinutes: 30,
      testMethod: '1L Graduated Cylinder',
    });
    assert.equal(rawSettling.status, 201);
    assert.equal(rawSettling.data.calculated.settledVolumeMlPerL, 250);

    // Verify generation intensity now computes dry-solids intensity for p2Id
    const p2Gen = await api(srv.baseUrl, 'GET', `/generation?plantId=${p2Id}`);
    assert.equal(p2Gen.status, 200);
    assert.equal(p2Gen.data.dailySummaries[0].wetVolumeIntensity.outputValue, 0.02);
    assert.equal(p2Gen.data.dailySummaries[0].confirmedGeneratedM3, 4);
    assert.equal(p2Gen.data.dailySummaries[0].wetMassIntensity.outputUnit, 'kg/m³');
    assert.equal(p2Gen.data.dailySummaries[0].drySolidsIntensity.outputValue, 3.15); // 4200 * 0.15 / 200
    assert.equal(p2Gen.data.dailySummaries[0].drySolidsIntensity.outputUnit, 'kg DS/m³');

    // 5. Handling issue + corrective action + Batch volume reduction
    const iss = await api(srv.baseUrl, 'POST', '/handling-issues', {
      plantId: p2Id,
      reportedDate: '2026-11-10',
      handlingStage: 'dewatering',
      issueCategory: 'Wet filter cake',
      operatorObservation: 'Cake moisture 85% after pressing',
      severity: 'high',
    });
    assert.equal(iss.status, 201);

    const act = await api(srv.baseUrl, 'POST', '/corrective-actions', {
      issueId: iss.data.issue.id,
      actionDescription: 'Cleaned filter cloths and inspected feed pressure',
      responsiblePerson: 'Plant Engineer',
      actionDate: '2026-11-10',
      beforeMeasurement: '85% moisture',
      postActionMeasurement: '72% moisture',
      effectivenessStatus: 'improved',
    });
    assert.equal(act.status, 201);

    const batch = await api(srv.baseUrl, 'POST', '/batches', {
      plantId: p2Id,
      generationDate: '2026-11-10',
      initialVolumeL: 1000,
      currentLocation: 'Thickener',
    });
    assert.equal(batch.status, 201);

    const st1 = await api(srv.baseUrl, 'POST', '/handling-stages', {
      batchId: batch.data.batch.id,
      stageType: 'thickening',
      processDatetime: '2026-11-10T10:00',
      beforeVolumeL: 1000,
      afterVolumeL: 600,
    });
    assert.equal(st1.status, 201);

    const st2 = await api(srv.baseUrl, 'POST', '/handling-stages', {
      batchId: batch.data.batch.id,
      stageType: 'dewatering',
      processDatetime: '2026-11-10T14:00',
      beforeVolumeL: 600,
      afterVolumeL: 200,
    });
    assert.equal(st2.status, 201);
    assert.equal(st2.data.summary.overallReductionPercent, 80);

    // 6. Storage + Inventory movement + Transfer + Inspection
    const stor1 = await api(srv.baseUrl, 'POST', '/storage', {
      plantId: p2Id,
      storageCode: 'ST-BAY-1',
      storageName: 'Covered Cake Bay 1',
      storageType: 'covered_storage',
      location: 'Sludge Shed',
      capacityValue: 50,
      capacityUnit: 'm3',
      sludgeType: 'Dewatered cake',
      openingStock: 10,
      inventoryUnit: 'm3',
    });
    assert.equal(stor1.status, 201);

    const stor2 = await api(srv.baseUrl, 'POST', '/storage', {
      plantId: p2Id,
      storageCode: 'ST-BAY-2',
      storageName: 'Dispatch Staging Bay',
      storageType: 'covered_storage',
      location: 'Dispatch Dock',
      capacityValue: 30,
      capacityUnit: 'm3',
      sludgeType: 'Dewatered cake',
      openingStock: 0,
      inventoryUnit: 'm3',
    });
    assert.equal(stor2.status, 201);

    const movAdd = await api(srv.baseUrl, 'POST', '/inventory', {
      plantId: p2Id,
      storageId: stor1.data.storage.id,
      movementDate: '2026-11-10',
      movementType: 'addition',
      quantity: 5,
      unit: 'm3',
      operatorName: 'Storekeeper',
      reason: 'Cake batch stored',
    });
    assert.equal(movAdd.status, 201);
    assert.equal(movAdd.data.movement.closing_after, 15);

    const movTrf = await api(srv.baseUrl, 'POST', '/inventory', {
      plantId: p2Id,
      storageId: stor1.data.storage.id,
      relatedStorageId: stor2.data.storage.id,
      movementDate: '2026-11-10',
      movementType: 'transfer',
      quantity: 4,
      unit: 'm3',
      operatorName: 'Storekeeper',
      reason: 'Staged for dispatch',
    });
    assert.equal(movTrf.status, 201);
    assert.equal(movTrf.data.movement.closing_after, 11);

    // 7. Compliance + Dispatch + Receiving + Evidence
    const tr = await api(srv.baseUrl, 'POST', '/transporters', {
      plantId: p2Id,
      transporterName: 'Authorised Waste Logistics',
      authorisationStatus: 'verified',
    });
    const dest = await api(srv.baseUrl, 'POST', '/destinations', {
      plantId: p2Id,
      destinationName: 'Karnataka TSDF',
      facilityType: 'TSDF',
      authorisationStatus: 'verified',
    });
    const dsp = await api(srv.baseUrl, 'POST', '/dispatches', {
      plantId: p2Id,
      quantityDispatched: 4000,
      unit: 'kg',
      dispatchDate: '2026-11-10',
      transporterId: tr.data.transporter.id,
      vehicleNumber: 'KA-01-AB-1234',
      transportDocRef: 'FORM10-001',
      destinationId: dest.data.destination.id,
    });
    assert.equal(dsp.status, 201);
    assert.equal(dsp.data.dispatch.closure_status, 'in_transit');

    const rcv = await api(srv.baseUrl, 'PUT', `/dispatches/${dsp.data.dispatch.id}/receive`, {
      receivingDate: '2026-11-11',
      quantityReceived: 4000,
    });
    assert.equal(rcv.status, 200);
    assert.equal(rcv.data.dispatch.closure_status, 'received');

    const evCert = await api(srv.baseUrl, 'POST', '/disposal-evidence', {
      dispatchId: dsp.data.dispatch.id,
      evidenceType: 'disposal_certificate',
      certificateNo: 'TSDF-CERT-991',
      documentRef: 'DOC-TSDF-991',
      issueDate: '2026-11-12',
      verifiedBy: 'EHS Lead',
    });
    assert.equal(evCert.status, 201);
    assert.equal(evCert.data.dispatch.closure_status, 'evidence_submitted');

    // Verifying ONLY disposal_certificate MUST leave dispatch open while receipt_weighment is missing
    const evVerifyPartial = await api(srv.baseUrl, 'PUT', `/disposal-evidence/${evCert.data.evidence.id}/verify`, {
      verifiedBy: 'Plant EHS Officer',
      verificationNotes: 'Verified TSDF Disposal Certificate',
    });
    assert.equal(evVerifyPartial.status, 200);
    assert.equal(evVerifyPartial.data.closed, false);
    assert.equal(evVerifyPartial.data.dispatch.closure_status, 'evidence_submitted');

    // Submit & verify remaining mandatory document (receipt_weighment) -> now closes
    const evWeigh = await api(srv.baseUrl, 'POST', '/disposal-evidence', {
      dispatchId: dsp.data.dispatch.id,
      evidenceType: 'receipt_weighment',
      certificateNo: 'WB-991',
      documentRef: 'DOC-WB-991',
      issueDate: '2026-11-11',
      verifiedBy: 'EHS Lead',
    });
    assert.equal(evWeigh.status, 201);

    const evVerifyFull = await api(srv.baseUrl, 'PUT', `/disposal-evidence/${evWeigh.data.evidence.id}/verify`, {
      verifiedBy: 'Plant EHS Officer',
      verificationNotes: 'Verified Weighbridge Slip',
    });
    assert.equal(evVerifyFull.status, 200);
    assert.equal(evVerifyFull.data.closed, true);
    assert.equal(evVerifyFull.data.dispatch.closure_status, 'closed');

    // 7b. Discrepancy blocking + hazardous waste transporter verification gate
    const wcHaz = await api(srv.baseUrl, 'POST', '/compliance/classifications', {
      plantId: p2Id,
      streamId: stream.data.stream.id,
      industrialProcess: 'ETP Chemical Precipitation',
      scheduledCategory: 'Schedule I — 35.3',
      classificationStatus: 'verified_hazardous',
      legalBasis: 'HWM Rules 2016 Schedule I Category 35.3',
      reviewerName: 'Compliance Officer',
    });
    assert.equal(wcHaz.status, 201);

    const trUnverified = await api(srv.baseUrl, 'POST', '/transporters', {
      plantId: p2Id,
      transporterName: 'Unverified Carrier',
      authorisationStatus: 'pending_verification',
    });
    const dspDisc = await api(srv.baseUrl, 'POST', '/dispatches', {
      plantId: p2Id,
      wasteClassificationId: wcHaz.data.classification.id,
      quantityDispatched: 1000,
      unit: 'kg',
      dispatchDate: '2026-11-12',
      transporterId: trUnverified.data.transporter.id,
      vehicleNumber: 'KA-01-XY-9999',
      transportDocRef: 'FORM10-002',
      destinationId: dest.data.destination.id,
    });
    assert.equal(dspDisc.status, 201);

    const rcvShort = await api(srv.baseUrl, 'PUT', `/dispatches/${dspDisc.data.dispatch.id}/receive`, {
      receivingDate: '2026-11-12',
      quantityReceived: 800, // 20% discrepancy > 1% tolerance
    });
    assert.equal(rcvShort.status, 200);
    assert.equal(rcvShort.data.dispatch.closure_status, 'discrepancy_review');

    // Evidence submission blocked while in discrepancy_review
    const blockedEv = await api(srv.baseUrl, 'POST', '/disposal-evidence', {
      dispatchId: dspDisc.data.dispatch.id,
      evidenceType: 'disposal_certificate',
      certificateNo: 'BLOCKED-CERT',
      issueDate: '2026-11-13',
    });
    assert.equal(blockedEv.status, 400);

    // Resolve discrepancy
    const resolvedDisc = await api(
      srv.baseUrl,
      'PUT',
      `/dispatches/${dspDisc.data.dispatch.id}/resolve-discrepancy`,
      {
        resolutionReason: 'Moisture evaporation and weighbridge tare recalibration verified by TSDF',
        resolvedBy: 'Compliance Lead',
      }
    );
    assert.equal(resolvedDisc.status, 200);
    assert.equal(resolvedDisc.data.dispatch.closure_status, 'discrepancy_resolved');

    const submittedAfterResolve = await api(srv.baseUrl, 'POST', '/disposal-evidence', {
      dispatchId: dspDisc.data.dispatch.id,
      evidenceType: 'disposal_certificate',
      certificateNo: 'HAZ-CERT-002',
      issueDate: '2026-11-13',
    });
    assert.equal(submittedAfterResolve.status, 201);

    // Hazardous verification keeps dispatch open because transporter is pending_verification and Form 10 is missing
    const hazGateBlocked = await api(
      srv.baseUrl,
      'PUT',
      `/disposal-evidence/${submittedAfterResolve.data.evidence.id}/verify`,
      { verifiedBy: 'Compliance Lead' }
    );
    assert.equal(hazGateBlocked.status, 200);
    assert.equal(hazGateBlocked.data.closed, false);
    assert.equal(hazGateBlocked.data.completeness.transporterAuthorisationOk, false);
    assert.equal(hazGateBlocked.data.dispatch.closure_status, 'evidence_submitted');
    const hazCloseBlocked = await api(srv.baseUrl, 'POST', `/dispatches/${dspDisc.data.dispatch.id}/close`, {
      closedBy: 'Compliance Lead',
    });
    assert.equal(hazCloseBlocked.status, 400);

    // 8. Technology comparison missing-data block + full 5-criteria ranked comparison
    const t1 = await api(srv.baseUrl, 'POST', '/technologies', {
      plantId: p2Id,
      techCode: 'FP-TEST',
      techName: 'Filter Press Option',
      category: 'dewatering',
    });
    const t2 = await api(srv.baseUrl, 'POST', '/technologies', {
      plantId: p2Id,
      techCode: 'CENT-TEST',
      techName: 'Centrifuge Option',
      category: 'dewatering',
    });
    const cmpBlocked = await api(srv.baseUrl, 'POST', '/technology-comparisons', {
      plantId: p2Id,
      comparisonTitle: 'Dewatering Comparison (Incomplete)',
      technologyIds: [t1.data.option.id, t2.data.option.id],
      weights: {
        technicalFeasibility: 25,
        capex: 20,
        opex: 25,
        environmentalCompliance: 15,
        operationalSuitability: 15,
      },
    });
    assert.equal(cmpBlocked.status, 201);
    assert.equal(cmpBlocked.data.comparison.ranking_allowed, 0);
    assert.equal(cmpBlocked.data.comparison.comparison_status, 'data_incomplete');

    // Supply numerical scores/CAPEX/OPEX without evidence verification -> preliminary_comparison only
    const sc1 = await api(srv.baseUrl, 'PUT', `/technologies/${t1.data.option.id}/scores`, {
      technicalFeasibilityScore: 5,
      environmentalComplianceScore: 4,
      operationalSuitabilityScore: 4,
      technicalAssessmentSource: 'Pilot trial FPT-1',
      environmentalAssessmentSource: 'Filtrate TSS study',
      operationalAssessmentSource: 'Operator staffing review',
      assessorName: 'Lead Process Eng',
      assessmentDate: '2026-11-10',
    });
    assert.equal(sc1.status, 200);
    const sc2 = await api(srv.baseUrl, 'PUT', `/technologies/${t2.data.option.id}/scores`, {
      technicalFeasibilityScore: 4,
      environmentalComplianceScore: 4,
      operationalSuitabilityScore: 5,
      technicalAssessmentSource: 'Centrifuge demo report',
      environmentalAssessmentSource: 'Odour & polymer study',
      operationalAssessmentSource: 'Footprint & maintenance review',
      assessorName: 'Lead Process Eng',
      assessmentDate: '2026-11-10',
    });
    assert.equal(sc2.status, 200);
    const q1 = await api(srv.baseUrl, 'POST', '/technologies/quotations', {
      technologyId: t1.data.option.id,
      supplierName: 'AquaPress Ltd',
      quotationNo: 'Q-FP-1',
      quotationDate: '2026-11-10',
      equipmentCostInr: 1200000,
      capexEvidenceSource: 'Signed vendor quote Q-FP-1',
    });
    assert.equal(q1.status, 201);
    const q2 = await api(srv.baseUrl, 'POST', '/technologies/quotations', {
      technologyId: t2.data.option.id,
      supplierName: 'CentriTech Ltd',
      quotationNo: 'Q-CENT-1',
      quotationDate: '2026-11-10',
      equipmentCostInr: 2200000,
      capexEvidenceSource: 'Signed vendor quote Q-CENT-1',
    });
    assert.equal(q2.status, 201);
    const oc1 = await api(srv.baseUrl, 'POST', '/technologies/operating-costs', {
      technologyId: t1.data.option.id,
      scenarioName: 'Standard 250 KLD',
      energyCostInr: 100000,
      chemicalCostInr: 70000,
      labourCostInr: 150000,
      maintenanceCostInr: 40000,
      disposalCostInr: 140000,
      annualDrySolidsTonnes: 100,
      basisNote: 'Plant trial estimate',
      opexEvidenceSource: 'BESCOM tariff & trial log',
    });
    assert.equal(oc1.status, 201);
    const oc2 = await api(srv.baseUrl, 'POST', '/technologies/operating-costs', {
      technologyId: t2.data.option.id,
      scenarioName: 'Standard 250 KLD',
      energyCostInr: 180000,
      chemicalCostInr: 100000,
      labourCostInr: 120000,
      maintenanceCostInr: 70000,
      disposalCostInr: 150000,
      annualDrySolidsTonnes: 100,
      basisNote: 'Plant trial estimate',
      opexEvidenceSource: 'BESCOM tariff & vendor spec',
    });
    assert.equal(oc2.status, 201);

    // Before verification, status MUST NOT be validated_comparison
    const cmpPending = await api(srv.baseUrl, 'POST', '/technology-comparisons', {
      plantId: p2Id,
      comparisonTitle: 'Dewatering Comparison (Review Pending)',
      technologyIds: [t1.data.option.id, t2.data.option.id],
      weights: {
        technicalFeasibility: 25,
        capex: 20,
        opex: 25,
        environmentalCompliance: 15,
        operationalSuitability: 15,
      },
    });
    assert.equal(cmpPending.status, 201);
    assert.equal(cmpPending.data.comparison.comparison_status, 'engineering_review_pending');
    assert.equal(cmpPending.data.evaluation.finalRecommendationAllowed, false);

    // Verify quotes, OPEX, and engineering scores -> now validated_comparison
    assert.equal((await api(srv.baseUrl, 'PUT', `/technologies/quotations/${q1.data.quotation.id}/verify`, { verifiedBy: 'EHS & Process Lead' })).status, 200);
    assert.equal((await api(srv.baseUrl, 'PUT', `/technologies/quotations/${q2.data.quotation.id}/verify`, { verifiedBy: 'EHS & Process Lead' })).status, 200);
    assert.equal((await api(srv.baseUrl, 'PUT', `/technologies/operating-costs/${oc1.data.operatingCost.id}/verify`, { verifiedBy: 'EHS & Process Lead' })).status, 200);
    assert.equal((await api(srv.baseUrl, 'PUT', `/technologies/operating-costs/${oc2.data.operatingCost.id}/verify`, { verifiedBy: 'EHS & Process Lead' })).status, 200);
    assert.equal((await api(srv.baseUrl, 'PUT', `/technologies/${t1.data.option.id}/scores`, { scoreVerificationStatus: 'verified', verifiedBy: 'Lead Process Eng' })).status, 200);
    assert.equal((await api(srv.baseUrl, 'PUT', `/technologies/${t2.data.option.id}/scores`, { scoreVerificationStatus: 'verified', verifiedBy: 'Lead Process Eng' })).status, 200);

    const cmpRanked = await api(srv.baseUrl, 'POST', '/technology-comparisons', {
      plantId: p2Id,
      comparisonTitle: 'Dewatering Comparison (Validated)',
      technologyIds: [t1.data.option.id, t2.data.option.id],
      weights: {
        technicalFeasibility: 25,
        capex: 20,
        opex: 25,
        environmentalCompliance: 15,
        operationalSuitability: 15,
      },
    });
    assert.equal(cmpRanked.status, 201);
    assert.equal(cmpRanked.data.comparison.ranking_allowed, 1);
    assert.equal(cmpRanked.data.comparison.comparison_status, 'validated_comparison');
    assert.equal(cmpRanked.data.evaluation.finalRecommendationAllowed, true);

    // 9. Stream-scoped TS% isolation, TS override, density assumption, Option B, MBR scenario & invalidation
    const streamB = await api(srv.baseUrl, 'POST', '/sludge-streams', {
      plantId: p2Id,
      streamCode: 'STR-MBR-02',
      streamName: 'MBR Biological Stream',
      sourceStageId: stage.data.stage.id,
      sludgeType: 'Biological sludge',
      measurementMethod: 'Flowmeter',
    });
    assert.equal(streamB.status, 201);

    const wwOptB = await api(srv.baseUrl, 'POST', '/daily-operations', {
      plantId: p2Id,
      recordDate: '2026-11-14',
      wastewaterMassKg: 204000,
      wastewaterDensityKgM3: 1020,
      assumeEqualFlow: false,
      influentTssMgL: 400,
      effluentTssMgL: 20,
    });
    assert.equal(wwOptB.status, 201);
    const evStreamB = await api(srv.baseUrl, 'POST', '/sludge-events', {
      plantId: p2Id,
      eventDate: '2026-11-14',
      streamId: streamB.data.stream.id,
      sourceStageId: stage.data.stage.id,
      eventType: 'newly_generated_sludge',
      quantity: 2000,
      unit: 'L',
      verificationStatus: 'confirmed',
    });
    assert.equal(evStreamB.status, 201);

    // Without density or TS% on streamB, dry-solids intensity must be unavailable (must NOT cross-inherit stream 1 TS%)
    const beforeAssump = await api(srv.baseUrl, 'GET', `/generation?plantId=${p2Id}`);
    const nov14Before = beforeAssump.data.dailySummaries.find((d: any) => d.recordDate === '2026-11-14');
    assert.equal(nov14Before.wastewaterTreatedM3, 200);
    assert.equal(nov14Before.tssBalance.provenance.dataQualityStatus, 'unavailable'); // effluentFlow missing & assumeEqualFlow false
    assert.equal(nov14Before.wetMassIntensity.dataQualityStatus, 'unavailable');
    assert.equal(nov14Before.drySolidsIntensity.dataQualityStatus, 'unavailable');

    // Add approved density assumption for streamB + TS override from existing confirmed result
    const densAssump = await api(srv.baseUrl, 'POST', '/density-assumptions', {
      plantId: p2Id,
      streamId: streamB.data.stream.id,
      densityKgM3: 1020,
      sourceReference: 'Lab Density Memo 2026-11',
      approvedBy: 'Plant Engineer',
      effectiveFrom: '2026-11-01',
    });
    assert.equal(densAssump.status, 201);

    const p2LabResults = await api(srv.baseUrl, 'GET', `/laboratory-results?plantId=${p2Id}`);
    const tsRow = p2LabResults.data.results.find((r: any) => r.parameter_name.includes('Total Solids'));
    // Cross-stream TS override without approved exception MUST be rejected (400)
    const tsOvrBlocked = await api(srv.baseUrl, 'POST', '/generation/ts-override', {
      plantId: p2Id,
      reportingPeriod: '2026-11-14',
      streamId: streamB.data.stream.id,
      labResultId: tsRow.id,
      reason: 'Use verified chemical sludge TS proxy pending MBR lab completion',
      overriddenBy: 'Process Lead',
    });
    assert.equal(tsOvrBlocked.status, 400);

    // Cross-stream TS override WITH approved exception passes (201)
    const tsOvr = await api(srv.baseUrl, 'POST', '/generation/ts-override', {
      plantId: p2Id,
      reportingPeriod: '2026-11-14',
      streamId: streamB.data.stream.id,
      labResultId: tsRow.id,
      reason: 'Use verified chemical sludge TS proxy pending MBR lab completion',
      overriddenBy: 'Process Lead',
      approvedException: true,
      approvedBy: 'Plant EHS Lead',
      exceptionJustification: 'Approved temporary cross-stream proxy while MBR gravimetric TS dries',
    });
    assert.equal(tsOvr.status, 201);

    const afterAssump = await api(srv.baseUrl, 'GET', `/generation?plantId=${p2Id}`);
    const nov14After = afterAssump.data.dailySummaries.find((d: any) => d.recordDate === '2026-11-14');
    assert.equal(nov14After.wetMassIntensity.dataQualityStatus, 'estimated');
    assert.equal(nov14After.drySolidsIntensity.dataQualityStatus, 'provisional');
    assert.ok(nov14After.drySolidsIntensity.outputValue > 0);

    // Invalidate sample -> excluded from generation and diagnostics
    const invSample = await api(srv.baseUrl, 'PUT', `/samples/${smp.data.sample.id}/invalidate`, {
      reason: 'Contaminated oven dish weight',
      operatorName: 'QC Lead',
    });
    assert.equal(invSample.status, 200);
    const afterInvalidation = await api(srv.baseUrl, 'GET', `/generation?plantId=${p2Id}`);
    const nov10AfterInv = afterInvalidation.data.dailySummaries.find((d: any) => d.recordDate === '2026-11-10');
    assert.equal(nov10AfterInv.drySolidsIntensity.dataQualityStatus, 'unavailable');

    // 10. Batch continuity rejection, batch adjustment, batch split
    const gapStageRejected = await api(srv.baseUrl, 'POST', '/handling-stages', {
      batchId: batch.data.batch.id,
      stageType: 'solar_drying',
      processDatetime: '2026-11-10T18:00',
      beforeVolumeL: 350, // prior afterVolumeL was 200 L
      afterVolumeL: 100,
    });
    assert.equal(gapStageRejected.status, 400);

    const splitRes = await api(srv.baseUrl, 'POST', '/batch-splits', {
      parentBatchId: batch.data.batch.id,
      splitVolumeL: 50,
      splitDate: '2026-11-10',
      newLocation: 'Drying Bed 2',
      reason: 'Diverted 50 L to Drying Bed 2',
      operatorName: 'Shift Engineer',
    });
    assert.equal(splitRes.status, 201);
    assert.equal(splitRes.data.parentRemainingVolumeL, 150);

    // 11. Configurable diagnostic thresholds & compliance rules + cross-plant guard
    const thRes = await api(srv.baseUrl, 'GET', `/troubleshooting-thresholds?plantId=1`);
    assert.equal(thRes.status, 200);
    assert.ok(thRes.data.thresholds.length >= 3);

    const rulesRes = await api(srv.baseUrl, 'GET', `/compliance/applicability-rules?plantId=1`);
    assert.equal(rulesRes.status, 200);
    assert.ok(rulesRes.data.rules.length >= 1);
    const updRule = await api(srv.baseUrl, 'PUT', `/compliance/applicability-rules/${rulesRes.data.rules[0].id}`, {
      storageLimitDays: 90,
      basisNote: 'Verified HWM Rule 8(1) 90-day occupier storage limit',
      configuredBy: 'EHS Lead',
    });
    assert.equal(updRule.status, 200);
    assert.equal(updRule.data.rule.storage_limit_days, 90);

    // Cross-plant foreign key rejection (plant 2 event referencing plant 1 stream id=1)
    const crossPlantReject = await api(srv.baseUrl, 'POST', '/sludge-events', {
      plantId: p2Id,
      eventDate: '2026-11-15',
      streamId: 1,
      eventType: 'newly_generated_sludge',
      quantity: 500,
      unit: 'L',
    });
    assert.equal(crossPlantReject.status, 400);

    // 12. Reports endpoint
    const rep = await api(srv.baseUrl, 'GET', `/reports?plantId=${p2Id}&type=daily_etp_operating`);
    assert.equal(rep.status, 200);
    assert.ok(rep.data.datasets.dispatches.some((d: any) => d.closure_status === 'closed'));
  } finally {
    await srv.close();
  }

  // 13. Verify SQLite persistence and append-only audit_logs immutability after reopening DB file
  const reopened = getDatabase(srv.dbPath);
  const persistedPlants = reopened.prepare('SELECT COUNT(*) as cnt FROM plants').get() as { cnt: number };
  assert.equal(persistedPlants.cnt, 2);
  assert.throws(() => {
    reopened.prepare("UPDATE audit_logs SET reason = 'tampered' WHERE id = 1").run();
  });
  assert.throws(() => {
    reopened.prepare('DELETE FROM audit_logs WHERE id = 1').run();
  });
  reopened.close();
});

test('Third Audit Regression Suite — All 13 required API, calculation, evidence & regulatory invariants', async () => {
  const srv = await startTestServer();
  try {
    // Seed plant-1 check: Official Gazette records accurately described (no old inaccuracies)
    const refsRes = await api(srv.baseUrl, 'GET', '/compliance/references');
    assert.equal(refsRes.status, 200);
    const gsr177 = refsRes.data.references.find((r: any) => r.notification_number === 'G.S.R. 177(E)');
    const gsr438 = refsRes.data.references.find((r: any) => r.notification_number === 'G.S.R. 438(E)');
    const gsr636 = refsRes.data.references.find((r: any) => r.notification_number === 'G.S.R. 636(E)');
    assert.ok(gsr177 && gsr438 && gsr636);
    assert.equal(gsr177.publication_date, '2024-03-12');
    assert.equal(gsr177.effective_date, '2024-03-12');
    assert.match(gsr177.source_url, /^https:\/\/egazette\.gov\.in/);
    assert.doesNotMatch(gsr177.clause_summary, /complete used-oil EPR framework/i);
    assert.equal(gsr438.publication_date, '2025-07-01');
    assert.equal(gsr438.effective_date, '2026-04-01');
    assert.match(gsr438.clause_summary, /Scrap of Non-Ferrous Metals/i);
    assert.doesNotMatch(gsr438.clause_summary, /contaminated/i);
    assert.equal(gsr636.publication_date, '2026-07-16');
    assert.equal(gsr636.effective_date, '2026-07-16');
    assert.match(gsr636.clause_summary, /brine sludge/i);
    assert.doesNotMatch(gsr636.clause_summary, /general industrial sludge exemption/i);

    // Setup fresh plant with two streams (DAF + MBR) & a stage
    const plantRes = await api(srv.baseUrl, 'POST', '/plants', {
      plantCode: 'AUDIT3-01',
      industryName: 'Audit Three Test Plant',
      industryCategory: 'Food Processing',
      industryType: 'Dairy & Beverage',
      address: 'Plot 12, Industrial Estate',
      location: 'Bengaluru, Karnataka',
      designCapacityKld: 300,
    });
    assert.equal(plantRes.status, 201);
    const pId = plantRes.data.plant.id;

    const stg = await api(srv.baseUrl, 'POST', '/treatment-stages', {
      plantId: pId,
      stageCode: 'STG-A3',
      stageName: 'DAF Unit',
      stageCategory: 'sludge_handling',
      unitType: 'civil_tank',
    });
    assert.equal(stg.status, 201);
    const dafStream = await api(srv.baseUrl, 'POST', '/sludge-streams', {
      plantId: pId,
      streamCode: 'STR-DAF',
      streamName: 'DAF Sludge',
      sourceStageId: stg.data.stage.id,
      sludgeType: 'Physico-chemical',
      measurementMethod: 'Flowmeter',
    });
    const mbrStream = await api(srv.baseUrl, 'POST', '/sludge-streams', {
      plantId: pId,
      streamCode: 'STR-MBR',
      streamName: 'MBR Sludge',
      sourceStageId: stg.data.stage.id,
      sludgeType: 'Biological',
      measurementMethod: 'Flowmeter',
    });

    // 1. Influent flow missing: wastewaterTreated present, influentFlow omitted -> TSS balance MUST be unavailable
    const wwNoInfluent = await api(srv.baseUrl, 'POST', '/daily-operations', {
      plantId: pId,
      recordDate: '2026-11-20',
      wastewaterTreated: 250,
      wastewaterUnit: 'm3',
      influentTssMgL: 500,
      effluentTssMgL: 20,
      effluentFlow: 245,
      assumeEqualFlow: false,
    });
    assert.equal(wwNoInfluent.status, 201);

    // Equal-flow without reason & source MUST fail (400)
    const wwBadEqual = await api(srv.baseUrl, 'POST', '/daily-operations', {
      plantId: pId,
      recordDate: '2026-11-21',
      wastewaterTreated: 250,
      wastewaterUnit: 'm3',
      influentTssMgL: 500,
      effluentTssMgL: 20,
      assumeEqualFlow: true,
    });
    assert.equal(wwBadEqual.status, 400);

    // Explicit equal-flow WITH reason & source succeeds and marks provisional
    const wwGoodEqual = await api(srv.baseUrl, 'POST', '/daily-operations', {
      plantId: pId,
      recordDate: '2026-11-21',
      wastewaterTreated: 250,
      wastewaterUnit: 'm3',
      influentFlow: 250,
      influentTssMgL: 500,
      effluentTssMgL: 20,
      assumeEqualFlow: true,
      equalFlowReason: 'Effluent V-notch sensor under maintenance',
      equalFlowSource: 'Influent Mag-Flowmeter FM-01',
    });
    assert.equal(wwGoodEqual.status, 201);

    const genCheck1 = await api(srv.baseUrl, 'GET', `/generation?plantId=${pId}`);
    const nov20 = genCheck1.data.dailySummaries.find((d: any) => d.recordDate === '2026-11-20');
    const nov21 = genCheck1.data.dailySummaries.find((d: any) => d.recordDate === '2026-11-21');
    assert.equal(nov20.influentFlow, null);
    assert.equal(nov20.tssBalance.netTssRemovalKgM3, null);
    assert.equal(nov20.tssBalance.provenance.dataQualityStatus, 'unavailable');
    assert.ok(nov20.tssBalance.provenance.missingInputs.some((m: string) => /Influent flow/i.test(m)));
    assert.equal(nov21.tssBalance.netTssRemovalKgM3, 0.48);
    assert.equal(nov21.tssBalance.provenance.dataQualityStatus, 'provisional');

    // 2, 3, 4. TS Override validations: invalid parameter (Settled/TSS), wrong stream (MBR->DAF), invalidated sample, plant-wide
    const smpMbrOld = await api(srv.baseUrl, 'POST', '/samples', {
      plantId: pId,
      streamId: mbrStream.data.stream.id,
      sampleLocation: 'MBR Tank',
      collectionDate: '2026-11-05', // 15 days before 2026-11-20 (> 7 day validity!)
      reportingDate: '2026-11-06',
      sampleType: 'grab',
    });
    const mbrMoisture = await api(srv.baseUrl, 'POST', '/raw-tests', {
      testType: 'moisture_ts',
      sampleId: smpMbrOld.data.sample.id,
      testDate: '2026-11-05',
      emptyContainerMassG: 10,
      containerPlusWetMassG: 110,
      containerPlusDryMassG: 12,
    });
    const mbrSettling = await api(srv.baseUrl, 'POST', '/raw-tests', {
      testType: 'settling',
      sampleId: smpMbrOld.data.sample.id,
      testDate: '2026-11-05',
      initialSampleVolumeMl: 1000,
      settledSludgeVolumeMl: 300,
      durationMinutes: 30,
      testMethod: '1L Cylinder',
    });
    assert.equal(mbrMoisture.status, 201);
    assert.equal(mbrSettling.status, 201);

    const labResList = await api(srv.baseUrl, 'GET', `/laboratory-results?plantId=${pId}`);
    const settledResult = labResList.data.results.find((r: any) =>
      String(r.parameter_name).toLowerCase().includes('settled')
    );
    const mbrTsResult = labResList.data.results.find(
      (r: any) => r.sample_id === smpMbrOld.data.sample.id && String(r.parameter_name).includes('Total Solids')
    );
    assert.ok(settledResult && mbrTsResult);

    // 2a. Invalid parameter (Settled Sludge Volume) -> 400
    const badParamOvr = await api(srv.baseUrl, 'POST', '/generation/ts-override', {
      plantId: pId,
      reportingPeriod: '2026-11-20',
      streamId: mbrStream.data.stream.id,
      labResultId: settledResult.id,
      reason: 'Trying wrong lab parameter',
      overriddenBy: 'Tester',
    });
    assert.equal(badParamOvr.status, 400);

    // 3. Wrong sludge stream (MBR sample -> DAF stream without approved exception) -> 400
    const wrongStreamOvr = await api(srv.baseUrl, 'POST', '/generation/ts-override', {
      plantId: pId,
      reportingPeriod: '2026-11-20',
      streamId: dafStream.data.stream.id,
      labResultId: mbrTsResult.id,
      reason: 'Assign MBR sample to DAF without exception',
      overriddenBy: 'Tester',
    });
    assert.equal(wrongStreamOvr.status, 400);

    // 4a. Invalidated sample -> 400
    const smpBad = await api(srv.baseUrl, 'POST', '/samples', {
      plantId: pId,
      streamId: dafStream.data.stream.id,
      sampleLocation: 'DAF Tank',
      collectionDate: '2026-11-20',
      sampleType: 'grab',
    });
    await api(srv.baseUrl, 'POST', '/raw-tests', {
      testType: 'moisture_ts',
      sampleId: smpBad.data.sample.id,
      testDate: '2026-11-20',
      emptyContainerMassG: 10,
      containerPlusWetMassG: 110,
      containerPlusDryMassG: 15,
    });
    const dafLabRes = (await api(srv.baseUrl, 'GET', `/laboratory-results?plantId=${pId}`)).data.results.find(
      (r: any) => r.sample_id === smpBad.data.sample.id && String(r.parameter_name).includes('Total Solids')
    );
    await api(srv.baseUrl, 'PUT', `/samples/${smpBad.data.sample.id}/invalidate`, {
      reason: 'Damaged crucible',
      operatorName: 'QC Officer',
    });
    const invalidSampleOvr = await api(srv.baseUrl, 'POST', '/generation/ts-override', {
      plantId: pId,
      reportingPeriod: '2026-11-20',
      streamId: dafStream.data.stream.id,
      labResultId: dafLabRes.id,
      reason: 'Try invalidated sample',
      overriddenBy: 'Tester',
    });
    assert.equal(invalidSampleOvr.status, 400);

    // 4b. Future collection date (> reportingPeriod) -> 400
    const futureSmp = await api(srv.baseUrl, 'POST', '/samples', {
      plantId: pId,
      streamId: dafStream.data.stream.id,
      sampleLocation: 'DAF Tank',
      collectionDate: '2026-11-25',
      sampleType: 'grab',
    });
    await api(srv.baseUrl, 'POST', '/raw-tests', {
      testType: 'moisture_ts',
      sampleId: futureSmp.data.sample.id,
      testDate: '2026-11-25',
      emptyContainerMassG: 10,
      containerPlusWetMassG: 110,
      containerPlusDryMassG: 15,
    });
    const futureRes = (await api(srv.baseUrl, 'GET', `/laboratory-results?plantId=${pId}`)).data.results.find(
      (r: any) => r.sample_id === futureSmp.data.sample.id && String(r.parameter_name).includes('Total Solids')
    );
    const futureDateOvr = await api(srv.baseUrl, 'POST', '/generation/ts-override', {
      plantId: pId,
      reportingPeriod: '2026-11-20',
      streamId: dafStream.data.stream.id,
      labResultId: futureRes.id,
      reason: 'Using sample collected after reporting date',
      overriddenBy: 'Tester',
    });
    assert.equal(futureDateOvr.status, 400);

    // 4c. Plant-wide override without explicit applicability/approval -> 400
    const unapprovedPlantWide = await api(srv.baseUrl, 'POST', '/generation/ts-override', {
      plantId: pId,
      reportingPeriod: '2026-11-20',
      streamId: null,
      labResultId: mbrTsResult.id,
      reason: 'Apply across plant without approval',
      overriddenBy: 'Tester',
    });
    assert.equal(unapprovedPlantWide.status, 400);

    // 12 & 13. Expired TS sample (15d old > 7d default) vs Approved Older-Sample Exception
    const evMbrNov20 = await api(srv.baseUrl, 'POST', '/sludge-events', {
      plantId: pId,
      eventDate: '2026-11-20',
      streamId: mbrStream.data.stream.id,
      sourceStageId: stg.data.stage.id,
      eventType: 'newly_generated_sludge',
      quantity: 3000,
      unit: 'L',
      massKg: 3030,
      verificationStatus: 'confirmed',
    });
    assert.equal(evMbrNov20.status, 201);

    // Default expired mode = provisional -> marks drySolidsIntensity provisional & sampleStatus expired
    const genExpiredProv = await api(srv.baseUrl, 'GET', `/generation?plantId=${pId}`);
    const nov20ExpProv = genExpiredProv.data.dailySummaries.find((d: any) => d.recordDate === '2026-11-20');
    assert.equal(nov20ExpProv.tsSampleValidity[0].sampleStatus, 'expired');
    assert.equal(nov20ExpProv.tsSampleValidity[0].sampleAgeDays, 15);
    assert.equal(nov20ExpProv.tsSampleValidity[0].requiresFreshLabTest, true);
    assert.equal(nov20ExpProv.drySolidsIntensity.dataQualityStatus, 'provisional');

    // Switch ts_expired_sample_mode to 'unavailable' -> expired sample marks calculation unavailable!
    await api(srv.baseUrl, 'PUT', '/settings', { key: 'ts_expired_sample_mode', value: 'unavailable' });
    const genExpiredUnavail = await api(srv.baseUrl, 'GET', `/generation?plantId=${pId}`);
    const nov20ExpUnavail = genExpiredUnavail.data.dailySummaries.find((d: any) => d.recordDate === '2026-11-20');
    assert.equal(nov20ExpUnavail.drySolidsIntensity.dataQualityStatus, 'unavailable');
    assert.equal(nov20ExpUnavail.drySolidsIntensity.outputValue, null);

    // Unapproved older sample override fails (400)
    const olderUnapprovedOvr = await api(srv.baseUrl, 'POST', '/generation/ts-override', {
      plantId: pId,
      reportingPeriod: '2026-11-20',
      streamId: mbrStream.data.stream.id,
      labResultId: mbrTsResult.id,
      reason: 'Use 15-day-old sample without approval',
      overriddenBy: 'Shift Eng',
    });
    assert.equal(olderUnapprovedOvr.status, 400);

    // Approved older-sample exception succeeds and changes status to 'approved_exception'
    const olderApprovedOvr = await api(srv.baseUrl, 'POST', '/generation/ts-override', {
      plantId: pId,
      reportingPeriod: '2026-11-20',
      streamId: mbrStream.data.stream.id,
      labResultId: mbrTsResult.id,
      reason: 'Use Nov 5 MBR TS% under approved lab delay exception',
      overriddenBy: 'Shift Eng',
      approvedException: true,
      approvedBy: 'Plant EHS Head',
      exceptionType: 'older_sample',
      exceptionJustification: 'External NABL TS oven under calibration until Nov 22',
    });
    assert.equal(olderApprovedOvr.status, 201);
    const genApprovedExc = await api(srv.baseUrl, 'GET', `/generation?plantId=${pId}`);
    const nov20ApprovedExc = genApprovedExc.data.dailySummaries.find((d: any) => d.recordDate === '2026-11-20');
    assert.equal(nov20ApprovedExc.tsSampleValidity[0].sampleStatus, 'approved_exception');
    assert.equal(nov20ApprovedExc.drySolidsIntensity.dataQualityStatus, 'provisional');
    assert.ok(nov20ApprovedExc.drySolidsIntensity.outputValue > 0);
    // Reset setting back to default
    await api(srv.baseUrl, 'PUT', '/settings', { key: 'ts_expired_sample_mode', value: 'provisional' });

    // 5, 6, 7, 8. Separated-liquid missing density vs mass calculation; missing adjustment reason vs valid adjustment record
    const bch = await api(srv.baseUrl, 'POST', '/batches', {
      plantId: pId,
      generationDate: '2026-11-20',
      streamId: dafStream.data.stream.id,
      initialVolumeL: 1000,
      currentLocation: 'Thickener',
    });
    assert.equal(bch.status, 201);

    // 5. Missing density on separatedLiquidL -> DS note reports unavailable (never 1 kg/L)
    const stgMissingDens = await api(srv.baseUrl, 'POST', '/handling-stages', {
      batchId: bch.data.batch.id,
      stageType: 'thickening',
      processDatetime: '2026-11-20T09:00',
      beforeVolumeL: 1000,
      afterVolumeL: 600,
      separatedLiquidL: 400,
      separatedLiquidTsPct: 0.2,
    });
    assert.equal(stgMissingDens.status, 201);
    assert.match(stgMissingDens.data.stage.solids_balance_note, /unavailable/);
    assert.equal(stgMissingDens.data.summary.stageResults[0].separatedLiquidDrySolidsKg, null);

    // 6. Valid separated-liquid mass calculation (Option A)
    const stgMassLiq = await api(srv.baseUrl, 'POST', '/handling-stages', {
      batchId: bch.data.batch.id,
      stageType: 'dewatering',
      processDatetime: '2026-11-20T12:00',
      beforeVolumeL: 600,
      afterVolumeL: 200,
      separatedLiquidMassKg: 400,
      separatedLiquidTsPct: 0.2,
    });
    assert.equal(stgMassLiq.status, 201);
    assert.equal(stgMassLiq.data.summary.stageResults[1].separatedLiquidDrySolidsKg, 0.8);

    // 7 & 8. Missing adjustment reason rejected (400); valid adjustment record + stage gap reconciled
    const badAdj = await api(srv.baseUrl, 'POST', '/batch-adjustments', {
      batchId: bch.data.batch.id,
      adjustmentType: 'addition',
      deltaVolumeL: 50,
      reason: '',
      operatorName: 'Op',
      adjustmentDate: '2026-11-20',
    });
    assert.equal(badAdj.status, 400);

    const goodAdj = await api(srv.baseUrl, 'POST', '/batch-adjustments', {
      batchId: bch.data.batch.id,
      adjustmentType: 'addition',
      deltaVolumeL: 50,
      reason: 'Added 50 L DAF skim batch for combined drying',
      operatorName: 'Shift Engineer',
      adjustmentDate: '2026-11-20',
    });
    assert.equal(goodAdj.status, 201);

    const stgAfterAdj = await api(srv.baseUrl, 'POST', '/handling-stages', {
      batchId: bch.data.batch.id,
      stageType: 'solar_drying',
      processDatetime: '2026-11-20T15:00',
      beforeVolumeL: 250,
      afterVolumeL: 100,
    });
    assert.equal(stgAfterAdj.status, 201);
    assert.equal(stgAfterAdj.data.stage.continuity_status, 'adjusted_with_reason');

    // 9 & 10. Missing / Unverified disposal evidence leaves dispatch open & blocks POST /close
    const trA3 = await api(srv.baseUrl, 'POST', '/transporters', {
      plantId: pId,
      transporterName: 'KSPCB Carrier',
      authorisationStatus: 'verified',
    });
    const dstA3 = await api(srv.baseUrl, 'POST', '/destinations', {
      plantId: pId,
      destinationName: 'Authorised Recycler Unit',
      facilityType: 'Authorised_Recycler',
      authorisationStatus: 'verified',
    });
    const dspA3 = await api(srv.baseUrl, 'POST', '/dispatches', {
      plantId: pId,
      quantityDispatched: 500,
      unit: 'kg',
      dispatchDate: '2026-11-20',
      transporterId: trA3.data.transporter.id,
      vehicleNumber: 'KA-01-A3-1001',
      transportDocRef: 'WB-A3-1001',
      destinationId: dstA3.data.destination.id,
    });
    assert.equal(dspA3.status, 201);
    await api(srv.baseUrl, 'PUT', `/dispatches/${dspA3.data.dispatch.id}/receive`, {
      receivingDate: '2026-11-20',
      quantityReceived: 500,
    });
    const evOne = await api(srv.baseUrl, 'POST', '/disposal-evidence', {
      dispatchId: dspA3.data.dispatch.id,
      evidenceType: 'utilisation_certificate',
      certificateNo: 'UTIL-A3-1',
      documentRef: 'DOC-UTIL-A3-1',
      issueDate: '2026-11-21',
    });
    assert.equal(evOne.status, 201);
    // Close before verification MUST fail (400)
    const closeUnverified = await api(srv.baseUrl, 'POST', `/dispatches/${dspA3.data.dispatch.id}/close`, {
      closedBy: 'Compliance Officer',
    });
    assert.equal(closeUnverified.status, 400);

    // Verify ONLY utilisation_certificate while receipt_weighment is missing -> dispatch remains open
    const verUtil = await api(srv.baseUrl, 'PUT', `/disposal-evidence/${evOne.data.evidence.id}/verify`, {
      verifiedBy: 'Compliance Officer',
    });
    assert.equal(verUtil.status, 200);
    assert.equal(verUtil.data.closed, false);
    assert.equal(verUtil.data.dispatch.closure_status, 'evidence_submitted');

    // 11. Incomplete / unverified technology evidence cannot mark comparison validated
    const tech1 = await api(srv.baseUrl, 'POST', '/technologies', {
      plantId: pId,
      techCode: 'TECH-A',
      techName: 'Tech A',
      category: 'dewatering',
      technicalFeasibilityScore: 4,
      environmentalComplianceScore: 4,
      operationalSuitabilityScore: 4,
    });
    const tech2 = await api(srv.baseUrl, 'POST', '/technologies', {
      plantId: pId,
      techCode: 'TECH-B',
      techName: 'Tech B',
      category: 'dewatering',
      technicalFeasibilityScore: 5,
      environmentalComplianceScore: 4,
      operationalSuitabilityScore: 4,
    });
    await api(srv.baseUrl, 'POST', '/technologies/quotations', {
      technologyId: tech1.data.option.id,
      supplierName: 'Sup A',
      quotationNo: 'QA-1',
      quotationDate: '2026-11-20',
      equipmentCostInr: 1000000,
    });
    await api(srv.baseUrl, 'POST', '/technologies/quotations', {
      technologyId: tech2.data.option.id,
      supplierName: 'Sup B',
      quotationNo: 'QB-1',
      quotationDate: '2026-11-20',
      equipmentCostInr: 1200000,
    });
    await api(srv.baseUrl, 'POST', '/technologies/operating-costs', {
      technologyId: tech1.data.option.id,
      scenarioName: 'Base',
      energyCostInr: 50000,
      chemicalCostInr: 50000,
      labourCostInr: 50000,
      maintenanceCostInr: 20000,
      disposalCostInr: 30000,
      annualDrySolidsTonnes: 50,
      basisNote: 'Draft numbers',
    });
    await api(srv.baseUrl, 'POST', '/technologies/operating-costs', {
      technologyId: tech2.data.option.id,
      scenarioName: 'Base',
      energyCostInr: 40000,
      chemicalCostInr: 40000,
      labourCostInr: 50000,
      maintenanceCostInr: 20000,
      disposalCostInr: 30000,
      annualDrySolidsTonnes: 50,
      basisNote: 'Draft numbers',
    });
    const cmpUnverified = await api(srv.baseUrl, 'POST', '/technology-comparisons', {
      plantId: pId,
      comparisonTitle: 'Unverified Numeric Check',
      technologyIds: [tech1.data.option.id, tech2.data.option.id],
      weights: {
        technicalFeasibility: 25,
        capex: 20,
        opex: 25,
        environmentalCompliance: 15,
        operationalSuitability: 15,
      },
    });
    assert.equal(cmpUnverified.status, 201);
    assert.equal(cmpUnverified.data.comparison.comparison_status, 'preliminary_comparison');
    assert.equal(cmpUnverified.data.evaluation.finalRecommendationAllowed, false);
  } finally {
    await srv.close();
  }
});

test('Final Targeted Corrections — Strict TS validation, authorisation expiry blocking, plant-specific regulatory links & full E2E lifecycle', async () => {
  const srv = await startTestServer();
  try {
    // 1. Create a fresh plant and confirm NO general regulatory rules are auto-applied
    const plantRes = await api(srv.baseUrl, 'POST', '/plants', {
      plantCode: 'E2E-FINAL-01',
      industryName: 'Full Lifecycle Pharma & Food ETP',
      industryCategory: 'Pharmaceuticals & Food',
      industryType: 'Bioprocessing',
      address: 'Plot 88, KIADB',
      location: 'Mysuru, Karnataka',
      designCapacityKld: 150,
    });
    assert.equal(plantRes.status, 201);
    const pId = plantRes.data.plant.id;

    const initialRules = await api(srv.baseUrl, 'GET', `/compliance/applicability-rules?plantId=${pId}`);
    assert.equal(initialRules.status, 200);
    assert.equal(initialRules.data.rules.length, 0);

    // Stage & stream setup
    const stgDaf = await api(srv.baseUrl, 'POST', '/treatment-stages', {
      plantId: pId,
      stageCode: 'STG-E2E-DAF',
      stageName: 'DAF & Filter Press',
      stageCategory: 'sludge_handling',
      unitType: 'process_equipment',
    });
    assert.equal(stgDaf.status, 201);

    const stgPit = await api(srv.baseUrl, 'POST', '/treatment-stages', {
      plantId: pId,
      stageCode: 'STG-E2E-PIT',
      stageName: 'Sludge Holding Pit',
      stageCategory: 'storage',
      unitType: 'civil_tank',
    });
    assert.equal(stgPit.status, 201);

    const stream = await api(srv.baseUrl, 'POST', '/sludge-streams', {
      plantId: pId,
      streamCode: 'STR-E2E-01',
      streamName: 'DAF Chemical Sludge',
      sourceStageId: stgDaf.data.stage.id,
      sludgeType: 'Physico-chemical',
      measurementMethod: 'Flowmeter + Weighbridge',
    });
    assert.equal(stream.status, 201);
    const streamId = stream.data.stream.id;

    // 2. Generation: daily wastewater (in L -> converts to 120 m³) + newly generated + transferred sludge (no duplicate counting)
    const wwRes = await api(srv.baseUrl, 'POST', '/daily-operations', {
      plantId: pId,
      recordDate: '2026-11-05',
      wastewaterTreated: 120000,
      wastewaterUnit: 'L',
      influentFlow: 120,
      effluentFlow: 118,
      influentTssMgL: 520,
      effluentTssMgL: 20,
    });
    assert.equal(wwRes.status, 201);

    // 3,000 L newly generated sludge WITHOUT massKg or density -> wetVolumeIntensity works, wetMass & drySolids unavailable
    const genEv1 = await api(srv.baseUrl, 'POST', '/sludge-events', {
      plantId: pId,
      eventDate: '2026-11-05',
      streamId,
      sourceStageId: stgDaf.data.stage.id,
      eventType: 'newly_generated_sludge',
      quantity: 3000,
      unit: 'L',
      verificationStatus: 'confirmed',
    });
    assert.equal(genEv1.status, 201);

    // Transferred sludge on same day MUST NOT be double-counted as generation
    const transferEv = await api(srv.baseUrl, 'POST', '/sludge-events', {
      plantId: pId,
      eventDate: '2026-11-05',
      streamId,
      sourceStageId: stgDaf.data.stage.id,
      destinationStageId: stgPit.data.stage.id,
      eventType: 'transferred_between_units',
      quantity: 3000,
      unit: 'L',
      verificationStatus: 'confirmed',
    });
    assert.equal(transferEv.status, 201);

    const genBeforeTs = await api(srv.baseUrl, 'GET', `/generation?plantId=${pId}`);
    const nov05Before = genBeforeTs.data.dailySummaries[0];
    assert.equal(nov05Before.wastewaterTreatedM3, 120);
    assert.equal(nov05Before.confirmedGeneratedM3, 3); // strictly 3 m³, transfer excluded
    assert.equal(nov05Before.transferredM3, 3);
    assert.equal(nov05Before.wetVolumeIntensity.outputValue, 0.025);
    assert.equal(nov05Before.wetMassIntensity.dataQualityStatus, 'unavailable'); // no unsupported mass-volume substitution
    assert.equal(nov05Before.drySolidsIntensity.dataQualityStatus, 'unavailable');

    // Add explicit approved stream density assumption (1040 kg/m3 -> 3 m³ = 3120 kg)
    const densRes = await api(srv.baseUrl, 'POST', '/density-assumptions', {
      plantId: pId,
      streamId,
      densityKgM3: 1040,
      sourceReference: 'Pycnometer Lab Memo Nov-2026',
      approvedBy: 'Process Lead',
      effectiveFrom: '2026-11-01',
    });
    assert.equal(densRes.status, 201);

    // 3. Characterisation + Strict TS Measurement Validation
    const smp = await api(srv.baseUrl, 'POST', '/samples', {
      plantId: pId,
      streamId,
      sampleLocation: 'DAF Discharge',
      collectionDate: '2026-11-05',
      sampleType: 'grab',
    });
    assert.equal(smp.status, 201);
    const sampleId = smp.data.sample.id;

    // Negative TS tests: dry_weight basis, volume basis, mg/L unit, % v/v unit, >100%
    const tsDryBasis = await api(srv.baseUrl, 'POST', '/laboratory-results', {
      sampleId,
      parameterCategory: 'physical',
      parameterName: 'Total Solids (TS)',
      resultValue: 18,
      unit: '%',
      sampleBasis: 'dry_weight',
      verificationStatus: 'verified',
    });
    assert.equal(tsDryBasis.status, 400);

    const tsVolBasis = await api(srv.baseUrl, 'POST', '/laboratory-results', {
      sampleId,
      parameterCategory: 'physical',
      parameterName: 'Total Solids (TS)',
      resultValue: 18,
      unit: '%',
      sampleBasis: 'volume',
      verificationStatus: 'verified',
    });
    assert.equal(tsVolBasis.status, 400);

    const tsMgLUnit = await api(srv.baseUrl, 'POST', '/laboratory-results', {
      sampleId,
      parameterCategory: 'physical',
      parameterName: 'Total Solids (TS)',
      resultValue: 18000,
      unit: 'mg/L',
      sampleBasis: 'wet_weight',
      verificationStatus: 'verified',
    });
    assert.equal(tsMgLUnit.status, 400);

    const tsPctVvUnit = await api(srv.baseUrl, 'POST', '/laboratory-results', {
      sampleId,
      parameterCategory: 'physical',
      parameterName: 'Total Solids (TS)',
      resultValue: 18,
      unit: '% v/v',
      sampleBasis: 'wet_weight',
      verificationStatus: 'verified',
    });
    assert.equal(tsPctVvUnit.status, 400);

    const tsOver100 = await api(srv.baseUrl, 'POST', '/laboratory-results', {
      sampleId,
      parameterCategory: 'physical',
      parameterName: 'Total Solids (TS)',
      resultValue: 105,
      unit: '%',
      sampleBasis: 'wet_weight',
      verificationStatus: 'verified',
    });
    assert.equal(tsOver100.status, 400);

    // Valid wet-basis TS% result accepted & feeds Generation dry-solids intensity
    const tsValid = await api(srv.baseUrl, 'POST', '/laboratory-results', {
      sampleId,
      parameterCategory: 'physical',
      parameterName: 'Total Solids (TS)',
      resultValue: 10,
      unit: '% w/w',
      sampleBasis: 'wet_weight',
      verificationStatus: 'verified',
    });
    assert.equal(tsValid.status, 201);

    // Also verify POST /generation/ts-override rejects a legacy dry_weight TS record if present in DB
    const directDb = getDatabase(srv.dbPath);
    const legacyBadTs = directDb
      .prepare(
        `INSERT INTO laboratory_results (
          sample_id, parameter_category, parameter_name, result_value, unit,
          result_origin, sample_basis, entry_method, verification_status, created_at
        ) VALUES (?, 'physical', 'Total Solids (TS)', 55, '%', 'lab_reported', 'dry_weight', 'direct', 'verified', ?)`
      )
      .run(sampleId, new Date().toISOString());
    const legacyBadTsId = Number(legacyBadTs.lastInsertRowid);
    const badTsOverride = await api(srv.baseUrl, 'POST', '/generation/ts-override', {
      plantId: pId,
      reportingPeriod: '2026-11-05',
      streamId,
      labResultId: legacyBadTsId,
      reason: 'Attempting to override using dry_weight TS result',
      overriddenBy: 'Process Eng',
    });
    assert.equal(badTsOverride.status, 400);
    // Clean up synthetic legacy row so nov05After strictly tests tsValid
    directDb.prepare('DELETE FROM laboratory_results WHERE id = ?').run(legacyBadTsId);
    directDb.close();

    // Also run raw settling test on same sample
    const settRes = await api(srv.baseUrl, 'POST', '/raw-tests', {
      testType: 'settling',
      sampleId,
      testDate: '2026-11-05',
      initialSampleVolumeMl: 1000,
      settledSludgeVolumeMl: 280,
      durationMinutes: 30,
      testMethod: '1L Cylinder',
    });
    assert.equal(settRes.status, 201);

    const genAfterTs = await api(srv.baseUrl, 'GET', `/generation?plantId=${pId}`);
    const nov05After = genAfterTs.data.dailySummaries[0];
    // 3 m3 * 1040 kg/m3 = 3120 kg; / 120 m3 = 26 kg/m3; 10% TS -> 312 kg DS / 120 = 2.6 kg DS/m3
    assert.equal(nov05After.wetMassIntensity.outputValue, 26);
    assert.equal(nov05After.drySolidsIntensity.outputValue, 2.6);

    // 4. Handling & Volume Reduction
    const batchRes = await api(srv.baseUrl, 'POST', '/batches', {
      plantId: pId,
      generationDate: '2026-11-05',
      streamId,
      initialVolumeL: 3000,
      currentLocation: 'Sludge Thickener',
    });
    assert.equal(batchRes.status, 201);
    const batchId = batchRes.data.batch.id;

    // Stage 1: Thickening 3000 -> 1500 L (separatedLiquidL without density -> separatedLiquidDrySolidsKg = null)
    const hStage1 = await api(srv.baseUrl, 'POST', '/handling-stages', {
      batchId,
      stageType: 'thickening',
      processDatetime: '2026-11-05T10:00',
      beforeVolumeL: 3000,
      afterVolumeL: 1500,
      separatedLiquidL: 1500,
      separatedLiquidTsPct: 0.15,
    });
    assert.equal(hStage1.status, 201);
    assert.equal(hStage1.data.summary.stageResults[0].separatedLiquidDrySolidsKg, null);

    // Stage 2: Dewatering 1500 -> 600 L with Option A separated-liquid mass
    const hStage2 = await api(srv.baseUrl, 'POST', '/handling-stages', {
      batchId,
      stageType: 'dewatering',
      processDatetime: '2026-11-05T14:00',
      beforeVolumeL: 1500,
      afterVolumeL: 600,
      beforeMassKg: 1545,
      afterMassKg: 660,
      beforeTsPercent: 8,
      afterTsPercent: 18,
      separatedLiquidMassKg: 885,
      separatedLiquidTsPct: 0.2,
    });
    assert.equal(hStage2.status, 201);
    assert.equal(hStage2.data.summary.overallReductionPercent, 80);
    assert.equal(hStage2.data.summary.stageResults[1].separatedLiquidDrySolidsKg, 1.77);

    // 5. Storage
    const storRes = await api(srv.baseUrl, 'POST', '/storage', {
      plantId: pId,
      storageCode: 'BAY-E2E-1',
      storageName: 'Hazardous Cake Storage Bay',
      storageType: 'covered_storage',
      location: 'HW Shed',
      capacityValue: 20,
      capacityUnit: 'm3',
      sludgeType: 'Dewatered cake',
      openingStock: 0,
      inventoryUnit: 'm3',
    });
    assert.equal(storRes.status, 201);
    const storageId = storRes.data.storage.id;

    const badUnitInv = await api(srv.baseUrl, 'POST', '/inventory', {
      plantId: pId,
      storageId,
      batchId,
      movementDate: '2026-11-05',
      movementType: 'addition',
      quantity: 600,
      unit: 'L',
      operatorName: 'Storekeeper',
      reason: 'Unit mismatch test',
    });
    assert.equal(badUnitInv.status, 400);

    const addInv = await api(srv.baseUrl, 'POST', '/inventory', {
      plantId: pId,
      storageId,
      batchId,
      movementDate: '2026-11-05',
      movementType: 'addition',
      quantity: 0.6,
      unit: 'm3',
      operatorName: 'Storekeeper',
      reason: 'Stored dewatered cake batch (600 L = 0.6 m3)',
    });
    assert.equal(addInv.status, 201);
    assert.equal(addInv.data.movement.closing_after, 0.6);

    // 6. Plant-specific regulatory applicability (linked to waste classification, consent doc, disposal route, legal reference)
    const wcRes = await api(srv.baseUrl, 'POST', '/compliance/classifications', {
      plantId: pId,
      streamId,
      industrialProcess: 'Pharma & Food ETP Chemical Sludge',
      scheduledCategory: 'Schedule I — 35.3',
      classificationStatus: 'verified_hazardous',
      legalBasis: 'HWM Rules 2016 Schedule I Category 35.3',
      reviewerName: 'Compliance Officer',
    });
    assert.equal(wcRes.status, 201);
    const wcId = wcRes.data.classification.id;

    const docRes = await api(srv.baseUrl, 'POST', '/compliance/documents', {
      plantId: pId,
      documentType: 'CCA',
      documentName: 'KSPCB Combined Consent E2E-2026',
      documentNumber: 'KSPCB-CCA-2026-88',
      issueDate: '2026-01-01',
      validityDate: '2030-12-31',
      verificationStatus: 'verified',
    });
    assert.equal(docRes.status, 201);
    const consentDocId = docRes.data.document.id;

    const refsRes = await api(srv.baseUrl, 'GET', '/compliance/references');
    const gsr177 = refsRes.data.references.find((r: any) => r.notification_number === 'G.S.R. 177(E)');
    assert.ok(gsr177);

    // Marking applicable without legal reference must be rejected (400)
    const missingRefRule = await api(srv.baseUrl, 'POST', '/compliance/applicability-rules', {
      plantId: pId,
      ruleCode: 'BAD_RULE',
      ruleTitle: 'Unlinked Rule',
      applicabilityStatus: 'applicable',
      basisNote: 'Missing legal citation',
    });
    assert.equal(missingRefRule.status, 400);

    // Create plant-specific applicable rule linked to classification, consent doc, route, and G.S.R. 177(E)
    const plantRule = await api(srv.baseUrl, 'POST', '/compliance/applicability-rules', {
      plantId: pId,
      ruleCode: 'PLANT_E2E_TSDF_RULE',
      ruleTitle: 'Plant-Specific HWM Rule 8(1) & Form 10 for Schedule I 35.3 TSDF Route',
      wasteClassificationId: wcId,
      consentDocId,
      disposalRoute: 'TSDF',
      regulatoryReferenceId: gsr177.id,
      storageLimitDays: 90,
      requiresForm10: true,
      applicabilityStatus: 'applicable',
      basisNote: 'Verified KSPCB CCA Order KSPCB-CCA-2026-88 for Schedule I 35.3 sludge dispatched to TSDF.',
      configuredBy: 'Compliance Officer',
    });
    assert.equal(plantRule.status, 201);
    assert.equal(plantRule.data.rule.waste_classification_id, wcId);
    assert.equal(plantRule.data.rule.consent_doc_id, consentDocId);
    assert.equal(plantRule.data.rule.regulatory_reference_id, gsr177.id);

    // 7. Transporter & Destination Authorisation Validation (dates + status + blocked closure audit trail)
    // Reject expiryDate < issueDate
    const badDateTr = await api(srv.baseUrl, 'POST', '/transporters', {
      plantId: pId,
      transporterName: 'Bad Date Carrier',
      authorisationStatus: 'verified',
      issueDate: '2026-11-10',
      expiryDate: '2026-11-01',
    });
    assert.equal(badDateTr.status, 400);

    // Register transporter valid on dispatch date (2026-11-06) but expired on 2026-11-15 before closure
    const trRes = await api(srv.baseUrl, 'POST', '/transporters', {
      plantId: pId,
      transporterName: 'Expiring Carrier Co',
      registrationNo: 'KSPCB-TR-88',
      authorisationStatus: 'verified',
      issueDate: '2026-01-01',
      expiryDate: '2026-11-10',
    });
    assert.equal(trRes.status, 201);

    // Register destination with suspended status
    const dstRes = await api(srv.baseUrl, 'POST', '/destinations', {
      plantId: pId,
      destinationName: 'Mysuru Common TSDF',
      facilityType: 'TSDF',
      authorisationNo: 'TSDF-MYS-09',
      authorisationStatus: 'suspended',
      issueDate: '2026-01-01',
      expiryDate: '2027-12-31',
    });
    assert.equal(dstRes.status, 201);

    const dspRes = await api(srv.baseUrl, 'POST', '/dispatches', {
      plantId: pId,
      batchId,
      storageId,
      wasteClassificationId: wcId,
      quantityDispatched: 660,
      unit: 'kg',
      dispatchDate: '2026-11-06',
      transporterId: trRes.data.transporter.id,
      vehicleNumber: 'KA-09-HW-2026',
      transportDocRef: 'FORM10-E2E-01',
      destinationId: dstRes.data.destination.id,
    });
    assert.equal(dspRes.status, 201);
    const dispatchId = dspRes.data.dispatch.id;

    // Premature close before receipt MUST fail (400) & record blocked closure reason
    const prematureClose = await api(srv.baseUrl, 'POST', `/dispatches/${dispatchId}/close`, {
      closedBy: 'EHS Lead',
      closureDate: '2026-11-15',
    });
    assert.equal(prematureClose.status, 400);

    // Record receipt
    const rcvRes = await api(srv.baseUrl, 'PUT', `/dispatches/${dispatchId}/receive`, {
      receivingDate: '2026-11-07',
      quantityReceived: 658, // 0.3% within 1% tolerance
    });
    assert.equal(rcvRes.status, 200);
    assert.equal(rcvRes.data.dispatch.closure_status, 'received');

    // Submit all 3 mandatory documents (weighment, Form 10, disposal certificate)
    const ev1 = await api(srv.baseUrl, 'POST', '/disposal-evidence', {
      dispatchId,
      evidenceType: 'receipt_weighment',
      certificateNo: 'WB-E2E-01',
      documentRef: 'DOC-WB-E2E-01',
      issueDate: '2026-11-07',
    });
    const ev2 = await api(srv.baseUrl, 'POST', '/disposal-evidence', {
      dispatchId,
      evidenceType: 'form_10_manifest',
      certificateNo: 'F10-E2E-01',
      documentRef: 'DOC-F10-E2E-01',
      issueDate: '2026-11-07',
    });
    const ev3 = await api(srv.baseUrl, 'POST', '/disposal-evidence', {
      dispatchId,
      evidenceType: 'disposal_certificate',
      certificateNo: 'TSDF-E2E-01',
      documentRef: 'DOC-TSDF-E2E-01',
      issueDate: '2026-11-08',
    });
    assert.equal(ev1.status, 201);
    assert.equal(ev2.status, 201);
    assert.equal(ev3.status, 201);

    // Verify all 3 docs with closureDate 2026-11-15 -> MUST NOT close because transporter expired 2026-11-10 and destination is suspended!
    assert.equal(
      (await api(srv.baseUrl, 'PUT', `/disposal-evidence/${ev1.data.evidence.id}/verify`, {
        verifiedBy: 'EHS Lead',
        closureDate: '2026-11-15',
      })).data.closed,
      false
    );
    assert.equal(
      (await api(srv.baseUrl, 'PUT', `/disposal-evidence/${ev2.data.evidence.id}/verify`, {
        verifiedBy: 'EHS Lead',
        closureDate: '2026-11-15',
      })).data.closed,
      false
    );
    const blockedFinalVerify = await api(srv.baseUrl, 'PUT', `/disposal-evidence/${ev3.data.evidence.id}/verify`, {
      verifiedBy: 'EHS Lead',
      closureDate: '2026-11-15',
    });
    assert.equal(blockedFinalVerify.status, 200);
    assert.equal(blockedFinalVerify.data.closed, false);
    assert.equal(blockedFinalVerify.data.completeness.transporterAuthorisationOk, false);
    assert.equal(blockedFinalVerify.data.completeness.destinationAuthorisationOk, false);
    assert.ok(blockedFinalVerify.data.completeness.missingItems.some((m: string) => /expired on 2026-11-10/i.test(m)));
    assert.ok(blockedFinalVerify.data.completeness.missingItems.some((m: string) => /suspended/i.test(m)));

    // Explicit close attempt also blocked and recorded
    const blockedClose = await api(srv.baseUrl, 'POST', `/dispatches/${dispatchId}/close`, {
      closedBy: 'EHS Lead',
      closureDate: '2026-11-15',
    });
    assert.equal(blockedClose.status, 400);

    // Check blocked closure audit & status history
    const dspListBeforeFix = await api(srv.baseUrl, 'GET', `/dispatches?plantId=${pId}`);
    const blockedHistory = dspListBeforeFix.data.statusHistory.filter(
      (h: any) => h.dispatch_id === dispatchId && /Closure blocked/i.test(h.reason)
    );
    assert.ok(blockedHistory.length >= 2);
    assert.ok(blockedHistory.some((h: any) => /expired on 2026-11-10/i.test(h.reason) && /suspended/i.test(h.reason)));

    const auditBlocked = await api(srv.baseUrl, 'GET', '/audit-logs');
    assert.ok(
      auditBlocked.data.logs.some(
        (l: any) => l.related_dispatch_id === dispatchId && l.action === 'closure_blocked' && /suspended/i.test(l.reason)
      )
    );

    // Renew transporter expiry & verify destination authorisation -> closure now succeeds!
    const updTr = await api(srv.baseUrl, 'PUT', `/transporters/${trRes.data.transporter.id}`, {
      authorisationStatus: 'verified',
      expiryDate: '2027-12-31',
      reason: 'Renewed KSPCB hazardous transporter permit verified',
    });
    assert.equal(updTr.status, 200);

    const updDst = await api(srv.baseUrl, 'PUT', `/destinations/${dstRes.data.destination.id}`, {
      authorisationStatus: 'verified',
      reason: 'KSPCB suspension lifted and verified',
    });
    assert.equal(updDst.status, 200);

    const finalClose = await api(srv.baseUrl, 'POST', `/dispatches/${dispatchId}/close`, {
      closedBy: 'EHS Lead',
      closureDate: '2026-11-15',
    });
    assert.equal(finalClose.status, 200);
    assert.equal(finalClose.data.dispatch.closure_status, 'closed');

    // Verify full audit log history across Generation -> Characterisation -> Handling -> Storage -> Compliance -> Dispatch -> Closure
    const allAudits = await api(srv.baseUrl, 'GET', '/audit-logs');
    const types = new Set(allAudits.data.logs.map((l: any) => l.record_type));
    for (const expectedType of [
      'daily_wastewater_record',
      'sludge_event',
      'laboratory_sample',
      'handling_batch',
      'inventory_movement',
      'regulatory_applicability_rule',
      'transporter',
      'disposal_destination',
      'dispatch',
      'disposal_evidence',
    ]) {
      assert.ok(types.has(expectedType), `Expected audit trail entry for ${expectedType}`);
    }
  } finally {
    await srv.close();
  }
});
