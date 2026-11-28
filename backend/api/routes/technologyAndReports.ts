import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs';
import { z } from 'zod';
import { apiHandler, assertPlantExists, assertSamePlant, parseIntParam, validateBody } from '../helpers';
import { writeAuditLog, createSafeDatabaseBackup } from '../../db/database';
import {
  ALLOWED_UPLOAD_EXTENSIONS,
  BACKUPS_DIR,
  MAX_UPLOAD_BYTES,
  UPLOADS_DIR,
  resolveSafePath,
  sanitizeStoredFilename,
} from '../../core/config';
import {
  calculateTechnologyCosts,
  calculateWetSludgeVolumeIntensity,
  evaluateTechnologyComparison,
  convertVolume,
  roundDecimal,
} from '../../services/calculations/engineeringCalculations';
import { buildChemicalLogsAnalytics } from './chemicals';
import { computePlantStorageForecasts, evaluatePlantRecommendations } from './storageForecastAndRecommendations';

const storageEngine = multer.diskStorage({
  destination: (_req, _file, cb) => {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
    cb(null, UPLOADS_DIR);
  },
  filename: (_req, file, cb) => {
    cb(null, sanitizeStoredFilename(file.originalname));
  },
});

const upload = multer({
  storage: storageEngine,
  limits: { fileSize: MAX_UPLOAD_BYTES },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_UPLOAD_EXTENSIONS.has(ext)) {
      cb(new Error(`Unsupported file type (${ext}). Allowed: ${Array.from(ALLOWED_UPLOAD_EXTENSIONS).join(', ')}`));
      return;
    }
    cb(null, true);
  },
});

export function createTechnologyAndReportsRouter(db: DatabaseSync): Router {
  const router = Router();

  router.get(
    '/technologies',
    apiHandler((req, res) => {
      const plantId = parseIntParam(req.query.plantId as string | undefined, 1);
      const options = db.prepare('SELECT * FROM technology_options WHERE plant_id = ? ORDER BY id ASC').all(plantId);
      const quotations = db
        .prepare(
          `SELECT tq.*, topt.tech_name
           FROM technology_quotations tq
           JOIN technology_options topt ON topt.id = tq.technology_id
           WHERE topt.plant_id = ? ORDER BY tq.quotation_date DESC`
        )
        .all(plantId);
      const operatingCosts = db
        .prepare(
          `SELECT toc.*, topt.tech_name
           FROM technology_operating_costs toc
           JOIN technology_options topt ON topt.id = toc.technology_id
           WHERE topt.plant_id = ? ORDER BY toc.id DESC`
        )
        .all(plantId);
      res.json({ options, quotations, operatingCosts });
    })
  );

  router.post(
    '/technologies',
    apiHandler((req, res) => {
      const schema = z.object({
        plantId: z.number().int().positive(),
        techCode: z.string().min(2).max(40),
        techName: z.string().min(2).max(120),
        category: z.enum(['thickening', 'dewatering', 'drying', 'conditioning', 'integrated']),
        isReferenceAssumption: z.boolean().default(false),
        achievableTsRangePct: z.string().nullable().optional(),
        spaceRequirementNote: z.string().nullable().optional(),
        energyProfileNote: z.string().nullable().optional(),
        filtrateHandlingNote: z.string().nullable().optional(),
        environmentalRiskNote: z.string().nullable().optional(),
        feasibilityStatus: z.string().default('requires_site_trial'),
        operatingCapacityValue: z.number().positive().nullable().optional(),
        operatingCapacityUnit: z.string().nullable().optional(),
        expectedOutputQtyNote: z.string().nullable().optional(),
        dewateringPerformanceVerified: z.boolean().default(false),
        equipmentAvailability: z.enum(['available_onsite', 'trial_unit', 'to_be_procured', 'unavailable']).default('to_be_procured'),
        requiredAuthorisationStatus: z.enum(['verified', 'pending_verification', 'expired', 'suspended', 'invalid', 'not_required']).default('pending_verification'),
        authorisationRef: z.string().nullable().optional(),
        authorisationExpiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
        technicalFeasibilityScore: z.number().min(1).max(5).nullable().optional(),
        environmentalComplianceScore: z.number().min(1).max(5).nullable().optional(),
        operationalSuitabilityScore: z.number().min(1).max(5).nullable().optional(),
        notes: z.string().nullable().optional(),
      });
      const body = validateBody(schema, req.body);
      assertPlantExists(db, body.plantId);
      const ins = db
        .prepare(
          `INSERT INTO technology_options (
            plant_id, tech_code, tech_name, category, is_reference_assumption,
            achievable_ts_range_pct, space_requirement_note, energy_profile_note,
            filtrate_handling_note, environmental_risk_note, feasibility_status,
            operating_capacity_value, operating_capacity_unit, expected_output_qty_note,
            dewatering_performance_verified, equipment_availability, required_authorisation_status,
            authorisation_ref, authorisation_expiry_date,
            technical_feasibility_score, environmental_compliance_score, operational_suitability_score,
            notes, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          body.plantId,
          body.techCode,
          body.techName,
          body.category,
          body.isReferenceAssumption ? 1 : 0,
          body.achievableTsRangePct ?? null,
          body.spaceRequirementNote ?? null,
          body.energyProfileNote ?? null,
          body.filtrateHandlingNote ?? null,
          body.environmentalRiskNote ?? null,
          body.feasibilityStatus,
          body.operatingCapacityValue ?? null,
          body.operatingCapacityUnit ?? null,
          body.expectedOutputQtyNote ?? null,
          body.dewateringPerformanceVerified ? 1 : 0,
          body.equipmentAvailability,
          body.requiredAuthorisationStatus,
          body.authorisationRef ?? null,
          body.authorisationExpiryDate ?? null,
          body.technicalFeasibilityScore ?? null,
          body.environmentalComplianceScore ?? null,
          body.operationalSuitabilityScore ?? null,
          body.notes ?? null,
          new Date().toISOString()
        );
      const created = db.prepare('SELECT * FROM technology_options WHERE id = ?').get(Number(ins.lastInsertRowid));
      writeAuditLog(db, {
        recordType: 'technology_option',
        recordId: Number(ins.lastInsertRowid),
        action: 'create',
        newValue: created,
        operatorName: 'ETP Process Engineer',
        reason: `Configured sludge-handling technology ${body.techName}`,
      });
      res.status(201).json({ option: created });
    })
  );

  router.put(
    '/technologies/:id',
    apiHandler((req, res) => {
      const id = parseIntParam(req.params.id, 0);
      const existing = db.prepare('SELECT * FROM technology_options WHERE id = ?').get(id) as
        | Record<string, any>
        | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Technology option not found' });
        return;
      }
      const schema = z.object({
        isReferenceAssumption: z.boolean().optional(),
        achievableTsRangePct: z.string().nullable().optional(),
        feasibilityStatus: z.string().optional(),
        operatingCapacityValue: z.number().positive().nullable().optional(),
        operatingCapacityUnit: z.string().nullable().optional(),
        expectedOutputQtyNote: z.string().nullable().optional(),
        dewateringPerformanceVerified: z.boolean().optional(),
        equipmentAvailability: z.enum(['available_onsite', 'trial_unit', 'to_be_procured', 'unavailable']).optional(),
        requiredAuthorisationStatus: z.enum(['verified', 'pending_verification', 'expired', 'suspended', 'invalid', 'not_required']).optional(),
        authorisationRef: z.string().nullable().optional(),
        authorisationExpiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
        notes: z.string().nullable().optional(),
        operatorName: z.string().min(2).default('ETP Process Engineer'),
      });
      const body = validateBody(schema, req.body);
      db.prepare(
        `UPDATE technology_options SET
          is_reference_assumption = COALESCE(?, is_reference_assumption),
          achievable_ts_range_pct = ?,
          feasibility_status = COALESCE(?, feasibility_status),
          operating_capacity_value = ?,
          operating_capacity_unit = ?,
          expected_output_qty_note = ?,
          dewatering_performance_verified = COALESCE(?, dewatering_performance_verified),
          equipment_availability = COALESCE(?, equipment_availability),
          required_authorisation_status = COALESCE(?, required_authorisation_status),
          authorisation_ref = ?,
          authorisation_expiry_date = ?,
          notes = ?
         WHERE id = ?`
      ).run(
        body.isReferenceAssumption !== undefined ? (body.isReferenceAssumption ? 1 : 0) : null,
        body.achievableTsRangePct !== undefined ? body.achievableTsRangePct : existing.achievable_ts_range_pct,
        body.feasibilityStatus ?? null,
        body.operatingCapacityValue !== undefined ? body.operatingCapacityValue : existing.operating_capacity_value,
        body.operatingCapacityUnit !== undefined ? body.operatingCapacityUnit : existing.operating_capacity_unit,
        body.expectedOutputQtyNote !== undefined ? body.expectedOutputQtyNote : existing.expected_output_qty_note,
        body.dewateringPerformanceVerified !== undefined ? (body.dewateringPerformanceVerified ? 1 : 0) : null,
        body.equipmentAvailability ?? null,
        body.requiredAuthorisationStatus ?? null,
        body.authorisationRef !== undefined ? body.authorisationRef : existing.authorisation_ref,
        body.authorisationExpiryDate !== undefined ? body.authorisationExpiryDate : existing.authorisation_expiry_date,
        body.notes !== undefined ? body.notes : existing.notes,
        id
      );
      const updated = db.prepare('SELECT * FROM technology_options WHERE id = ?').get(id);
      writeAuditLog(db, {
        recordType: 'technology_option',
        recordId: id,
        action: 'update',
        previousValue: existing,
        newValue: updated,
        operatorName: body.operatorName,
        reason: 'Updated technology operational capacity, availability, and authorisation status',
      });
      res.json({ option: updated });
    })
  );

  router.put(
    '/technologies/:id/scores',
    apiHandler((req, res) => {
      const id = parseIntParam(req.params.id, 0);
      const existing = db.prepare('SELECT * FROM technology_options WHERE id = ?').get(id) as Record<string, any> | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Technology option not found' });
        return;
      }
      const schema = z.object({
        technicalFeasibilityScore: z.number().min(1).max(5).nullable().optional(),
        environmentalComplianceScore: z.number().min(1).max(5).nullable().optional(),
        operationalSuitabilityScore: z.number().min(1).max(5).nullable().optional(),
        feasibilityStatus: z.string().optional(),
        technicalAssessmentSource: z.string().nullable().optional(),
        environmentalAssessmentSource: z.string().nullable().optional(),
        operationalAssessmentSource: z.string().nullable().optional(),
        assessorName: z.string().nullable().optional(),
        assessmentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
        scoreVerificationStatus: z.enum(['pending_verification', 'verified']).optional(),
        verifiedBy: z.string().nullable().optional(),
        operatorName: z.string().default('ETP Process Engineer'),
      });
      const body = validateBody(schema, req.body);

      const nextTechSrc = body.technicalAssessmentSource !== undefined ? body.technicalAssessmentSource : existing.technical_assessment_source;
      const nextEnvSrc = body.environmentalAssessmentSource !== undefined ? body.environmentalAssessmentSource : existing.environmental_assessment_source;
      const nextOpsSrc = body.operationalAssessmentSource !== undefined ? body.operationalAssessmentSource : existing.operational_assessment_source;
      const nextAssessor = body.assessorName !== undefined ? body.assessorName : existing.assessor_name;
      const nextDate = body.assessmentDate !== undefined ? body.assessmentDate : existing.assessment_date;

      if (body.scoreVerificationStatus === 'verified') {
        if (!nextTechSrc || !nextEnvSrc || !nextOpsSrc || !nextAssessor || !nextDate) {
          res.status(400).json({
            error: 'Verifying technology scores requires technical, environmental, and operational assessment sources, assessor name, and assessment date.',
          });
          return;
        }
      }

      const now = new Date().toISOString();
      const nextStatus = body.scoreVerificationStatus || 'pending_verification';
      const verifiedBy = nextStatus === 'verified' ? body.verifiedBy || body.operatorName : null;
      const verifiedAt = nextStatus === 'verified' ? now : null;

      db.prepare(
        `UPDATE technology_options SET
          technical_feasibility_score = COALESCE(?, technical_feasibility_score),
          environmental_compliance_score = COALESCE(?, environmental_compliance_score),
          operational_suitability_score = COALESCE(?, operational_suitability_score),
          feasibility_status = COALESCE(?, feasibility_status),
          technical_assessment_source = COALESCE(?, technical_assessment_source),
          environmental_assessment_source = COALESCE(?, environmental_assessment_source),
          operational_assessment_source = COALESCE(?, operational_assessment_source),
          assessor_name = COALESCE(?, assessor_name),
          assessment_date = COALESCE(?, assessment_date),
          score_verification_status = ?,
          verified_by = ?,
          verified_at = ?
         WHERE id = ?`
      ).run(
        body.technicalFeasibilityScore ?? null,
        body.environmentalComplianceScore ?? null,
        body.operationalSuitabilityScore ?? null,
        body.feasibilityStatus ?? null,
        body.technicalAssessmentSource ?? null,
        body.environmentalAssessmentSource ?? null,
        body.operationalAssessmentSource ?? null,
        body.assessorName ?? null,
        body.assessmentDate ?? null,
        nextStatus,
        verifiedBy,
        verifiedAt,
        id
      );
      const updated = db.prepare('SELECT * FROM technology_options WHERE id = ?').get(id);
      writeAuditLog(db, {
        recordType: 'technology_option',
        recordId: id,
        action: nextStatus === 'verified' ? 'score_verify' : 'score_update',
        previousValue: existing,
        newValue: updated,
        operatorName: verifiedBy || body.operatorName,
        reason: nextStatus === 'verified' ? 'Verified technology multi-criteria engineering assessment' : 'Updated technology multi-criteria evaluation scores',
      });
      res.json({ option: updated });
    })
  );

  router.post(
    '/technologies/quotations',
    apiHandler((req, res) => {
      const schema = z.object({
        technologyId: z.number().int().positive(),
        supplierName: z.string().min(2),
        quotationNo: z.string().min(2),
        quotationDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        equipmentCostInr: z.number().nonnegative(),
        installationCostInr: z.number().nonnegative().default(0),
        civilCostInr: z.number().nonnegative().default(0),
        electricalCostInr: z.number().nonnegative().default(0),
        commissioningCostInr: z.number().nonnegative().default(0),
        auxiliaryCostInr: z.number().nonnegative().default(0),
        otherCapitalCostInr: z.number().nonnegative().default(0),
        capexEvidenceSource: z.string().nullable().optional(),
        verificationStatus: z.enum(['pending_verification', 'verified']).default('pending_verification'),
        verifiedBy: z.string().nullable().optional(),
        notes: z.string().nullable().optional(),
      });
      const body = validateBody(schema, req.body);
      const opt = db.prepare('SELECT id FROM technology_options WHERE id = ?').get(body.technologyId);
      if (!opt) {
        res.status(404).json({ error: 'Technology option not found' });
        return;
      }
      if (body.verificationStatus === 'verified') {
        if (!body.capexEvidenceSource || body.capexEvidenceSource.trim().length < 2 || !body.verifiedBy || body.verifiedBy.trim().length < 2) {
          res.status(400).json({ error: 'Verifying CAPEX quotation requires capexEvidenceSource and verifiedBy.' });
          return;
        }
      }
      const totalCapex = roundDecimal(
        body.equipmentCostInr +
          body.installationCostInr +
          body.civilCostInr +
          body.electricalCostInr +
          body.commissioningCostInr +
          body.auxiliaryCostInr +
          body.otherCapitalCostInr,
        2
      );
      const now = new Date().toISOString();
      const ins = db
        .prepare(
          `INSERT INTO technology_quotations (
            technology_id, supplier_name, quotation_no, quotation_date,
            equipment_cost_inr, installation_cost_inr, civil_cost_inr, electrical_cost_inr,
            commissioning_cost_inr, auxiliary_cost_inr, other_capital_cost_inr, total_capex_inr,
            capex_evidence_source, verification_status, verified_by, verified_at, notes, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          body.technologyId,
          body.supplierName,
          body.quotationNo,
          body.quotationDate,
          body.equipmentCostInr,
          body.installationCostInr,
          body.civilCostInr,
          body.electricalCostInr,
          body.commissioningCostInr,
          body.auxiliaryCostInr,
          body.otherCapitalCostInr,
          totalCapex,
          body.capexEvidenceSource ?? null,
          body.verificationStatus,
          body.verificationStatus === 'verified' ? body.verifiedBy ?? null : null,
          body.verificationStatus === 'verified' ? now : null,
          body.notes ?? null,
          now
        );
      res.status(201).json({ quotation: db.prepare('SELECT * FROM technology_quotations WHERE id = ?').get(Number(ins.lastInsertRowid)) });
    })
  );

  router.put(
    '/technologies/quotations/:id/verify',
    apiHandler((req, res) => {
      const id = parseIntParam(req.params.id, 0);
      const existing = db.prepare('SELECT * FROM technology_quotations WHERE id = ?').get(id) as Record<string, any> | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Quotation not found' });
        return;
      }
      const body = validateBody(
        z.object({
          verifiedBy: z.string().min(2),
          capexEvidenceSource: z.string().nullable().optional(),
        }),
        req.body
      );
      const nextSource = body.capexEvidenceSource || existing.capex_evidence_source;
      if (!nextSource || String(nextSource).trim().length < 2) {
        res.status(400).json({ error: 'CAPEX evidence source is required to verify quotation.' });
        return;
      }
      const now = new Date().toISOString();
      db.prepare(
        `UPDATE technology_quotations SET
          capex_evidence_source = ?, verification_status = 'verified', verified_by = ?, verified_at = ?
         WHERE id = ?`
      ).run(nextSource, body.verifiedBy, now, id);
      const updated = db.prepare('SELECT * FROM technology_quotations WHERE id = ?').get(id);
      writeAuditLog(db, {
        recordType: 'technology_quotation',
        recordId: id,
        action: 'verify',
        previousValue: existing,
        newValue: updated,
        operatorName: body.verifiedBy,
        reason: 'Verified supplier CAPEX quotation',
      });
      res.json({ quotation: updated });
    })
  );

  router.post(
    '/technologies/operating-costs',
    apiHandler((req, res) => {
      const schema = z.object({
        technologyId: z.number().int().positive(),
        scenarioName: z.string().min(2),
        energyCostInr: z.number().nonnegative(),
        chemicalCostInr: z.number().nonnegative(),
        labourCostInr: z.number().nonnegative(),
        maintenanceCostInr: z.number().nonnegative(),
        waterCostInr: z.number().nonnegative().default(0),
        transportCostInr: z.number().nonnegative().default(0),
        disposalCostInr: z.number().nonnegative(),
        otherOperatingCostInr: z.number().nonnegative().default(0),
        annualDrySolidsTonnes: z.number().positive(),
        annualBaselineCostInr: z.number().nonnegative().nullable().optional(),
        basisNote: z.string().min(3),
        opexEvidenceSource: z.string().nullable().optional(),
        verificationStatus: z.enum(['pending_verification', 'verified']).default('pending_verification'),
        verifiedBy: z.string().nullable().optional(),
      });
      const body = validateBody(schema, req.body);
      const opt = db.prepare('SELECT id FROM technology_options WHERE id = ?').get(body.technologyId);
      if (!opt) {
        res.status(404).json({ error: 'Technology option not found' });
        return;
      }
      if (body.verificationStatus === 'verified') {
        if (!body.opexEvidenceSource || body.opexEvidenceSource.trim().length < 2 || !body.verifiedBy || body.verifiedBy.trim().length < 2) {
          res.status(400).json({ error: 'Verifying OPEX scenario requires opexEvidenceSource and verifiedBy.' });
          return;
        }
      }
      const quote = db
        .prepare('SELECT total_capex_inr FROM technology_quotations WHERE technology_id = ? ORDER BY quotation_date DESC LIMIT 1')
        .get(body.technologyId) as { total_capex_inr: number } | undefined;

      const calc = calculateTechnologyCosts({
        energyCostInr: body.energyCostInr,
        chemicalCostInr: body.chemicalCostInr,
        labourCostInr: body.labourCostInr,
        maintenanceCostInr: body.maintenanceCostInr,
        disposalCostInr: body.disposalCostInr,
        otherOperatingCostInr: body.waterCostInr + body.transportCostInr + body.otherOperatingCostInr,
        annualDrySolidsTonnes: body.annualDrySolidsTonnes,
        capitalCostInr: quote?.total_capex_inr ?? null,
        annualBaselineCostInr: body.annualBaselineCostInr ?? null,
      });
      const now = new Date().toISOString();
      const ins = db
        .prepare(
          `INSERT INTO technology_operating_costs (
            technology_id, scenario_name, energy_cost_inr, chemical_cost_inr,
            labour_cost_inr, maintenance_cost_inr, water_cost_inr, transport_cost_inr,
            disposal_cost_inr, other_operating_cost_inr, annual_dry_solids_tonnes,
            annual_operating_cost_inr, cost_per_tonne_ds_inr, payback_period_years,
            basis_note, opex_evidence_source, verification_status, verified_by, verified_at, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          body.technologyId,
          body.scenarioName,
          body.energyCostInr,
          body.chemicalCostInr,
          body.labourCostInr,
          body.maintenanceCostInr,
          body.waterCostInr,
          body.transportCostInr,
          body.disposalCostInr,
          body.otherOperatingCostInr,
          body.annualDrySolidsTonnes,
          calc.annualOperatingCostInr,
          calc.costPerTonneDsInr,
          calc.paybackPeriodYears,
          body.basisNote,
          body.opexEvidenceSource ?? null,
          body.verificationStatus,
          body.verificationStatus === 'verified' ? body.verifiedBy ?? null : null,
          body.verificationStatus === 'verified' ? now : null,
          now
        );
      res.status(201).json({
        operatingCost: db.prepare('SELECT * FROM technology_operating_costs WHERE id = ?').get(Number(ins.lastInsertRowid)),
        provenance: calc.provenance,
      });
    })
  );

  router.put(
    '/technologies/operating-costs/:id/verify',
    apiHandler((req, res) => {
      const id = parseIntParam(req.params.id, 0);
      const existing = db.prepare('SELECT * FROM technology_operating_costs WHERE id = ?').get(id) as Record<string, any> | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Operating cost scenario not found' });
        return;
      }
      const body = validateBody(
        z.object({
          verifiedBy: z.string().min(2),
          opexEvidenceSource: z.string().nullable().optional(),
        }),
        req.body
      );
      const nextSource = body.opexEvidenceSource || existing.opex_evidence_source;
      if (!nextSource || String(nextSource).trim().length < 2) {
        res.status(400).json({ error: 'OPEX evidence source is required to verify operating cost basis.' });
        return;
      }
      const now = new Date().toISOString();
      db.prepare(
        `UPDATE technology_operating_costs SET
          opex_evidence_source = ?, verification_status = 'verified', verified_by = ?, verified_at = ?
         WHERE id = ?`
      ).run(nextSource, body.verifiedBy, now, id);
      const updated = db.prepare('SELECT * FROM technology_operating_costs WHERE id = ?').get(id);
      writeAuditLog(db, {
        recordType: 'technology_operating_cost',
        recordId: id,
        action: 'verify',
        previousValue: existing,
        newValue: updated,
        operatorName: body.verifiedBy,
        reason: 'Verified technology OPEX evidence',
      });
      res.json({ operatingCost: updated });
    })
  );

  router.get(
    '/technology-comparisons',
    apiHandler((req, res) => {
      const plantId = parseIntParam(req.query.plantId as string | undefined, 1);
      const comparisons = db
        .prepare('SELECT * FROM technology_comparisons WHERE plant_id = ? ORDER BY id DESC')
        .all(plantId);
      res.json({ comparisons });
    })
  );

  router.post(
    '/technology-comparisons',
    apiHandler((req, res) => {
      const schema = z.object({
        plantId: z.number().int().positive(),
        comparisonTitle: z.string().min(3),
        technologyIds: z.array(z.number().int().positive()).min(2),
        weights: z.object({
          technicalFeasibility: z.number().min(0).max(100),
          capex: z.number().min(0).max(100),
          opex: z.number().min(0).max(100),
          environmentalCompliance: z.number().min(0).max(100),
          operationalSuitability: z.number().min(0).max(100),
        }),
      });
      const body = validateBody(schema, req.body);
      assertPlantExists(db, body.plantId);
      for (const tid of body.technologyIds) {
        assertSamePlant(db, 'technology_options', tid, body.plantId, 'Technology option');
      }

      const candidates = body.technologyIds.map((techId) => {
        const opt = db.prepare('SELECT * FROM technology_options WHERE id = ?').get(techId) as Record<string, any>;
        const quote = db
          .prepare('SELECT * FROM technology_quotations WHERE technology_id = ? ORDER BY quotation_date DESC, id DESC LIMIT 1')
          .get(techId) as Record<string, any> | undefined;
        const opex = db
          .prepare('SELECT * FROM technology_operating_costs WHERE technology_id = ? ORDER BY id DESC LIMIT 1')
          .get(techId) as Record<string, any> | undefined;
        return {
          technologyId: Number(opt.id),
          techName: String(opt.tech_name),
          category: String(opt.category),
          isReferenceAssumption: Boolean(opt.is_reference_assumption),
          totalCapexInr: quote?.total_capex_inr ?? null,
          annualOperatingCostInr: opex?.annual_operating_cost_inr ?? null,
          costPerTonneDsInr: opex?.cost_per_tonne_ds_inr ?? null,
          technicalFeasibilityScore: opt.technical_feasibility_score ?? null,
          environmentalComplianceScore: opt.environmental_compliance_score ?? null,
          operationalSuitabilityScore: opt.operational_suitability_score ?? null,
          paybackPeriodYears: opex?.payback_period_years ?? null,
          capexEvidenceSource: quote?.capex_evidence_source ?? null,
          quotationNo: quote?.quotation_no ?? null,
          quotationDate: quote?.quotation_date ?? null,
          capexVerificationStatus: quote?.verification_status ?? 'pending_verification',
          opexEvidenceSource: opex?.opex_evidence_source ?? null,
          opexVerificationStatus: opex?.verification_status ?? 'pending_verification',
          technicalAssessmentSource: opt.technical_assessment_source ?? null,
          environmentalAssessmentSource: opt.environmental_assessment_source ?? null,
          operationalAssessmentSource: opt.operational_assessment_source ?? null,
          assessorName: opt.assessor_name ?? null,
          assessmentDate: opt.assessment_date ?? null,
          scoreVerificationStatus: opt.score_verification_status ?? 'pending_verification',
        };
      });

      const evaluation = evaluateTechnologyComparison({
        candidates,
        weights: body.weights,
      });

      const combinedMissingAndGaps =
        evaluation.missingInputs.length > 0 ? evaluation.missingInputs : evaluation.evidenceGaps;

      const ins = db
        .prepare(
          `INSERT INTO technology_comparisons (
            plant_id, comparison_title, criteria_weights_json, results_json,
            missing_inputs_json, ranking_allowed, comparison_status, scoring_method, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          body.plantId,
          body.comparisonTitle,
          JSON.stringify(body.weights),
          JSON.stringify(evaluation.results),
          JSON.stringify(combinedMissingAndGaps),
          evaluation.rankingAllowed ? 1 : 0,
          evaluation.comparisonStatus,
          evaluation.scoringMethod,
          new Date().toISOString()
        );
      const compId = Number(ins.lastInsertRowid);
      writeAuditLog(db, {
        recordType: 'technology_comparison',
        recordId: compId,
        action: 'create',
        newValue: {
          comparisonStatus: evaluation.comparisonStatus,
          finalRecommendationAllowed: evaluation.finalRecommendationAllowed,
          evidenceGapsCount: evaluation.evidenceGaps.length,
        },
        operatorName: 'ETP Process Engineer',
        reason: `Ran technology MCDA comparison (${evaluation.comparisonStatus})`,
      });
      res.status(201).json({
        comparison: db.prepare('SELECT * FROM technology_comparisons WHERE id = ?').get(compId),
        evaluation,
      });
    })
  );

  router.get(
    '/gap-analyses',
    apiHandler((req, res) => {
      const plantId = parseIntParam(req.query.plantId as string | undefined, 1);
      res.json({ gaps: db.prepare('SELECT * FROM gap_analyses WHERE plant_id = ? ORDER BY id ASC').all(plantId) });
    })
  );

  router.post(
    '/gap-analyses',
    apiHandler((req, res) => {
      const schema = z.object({
        plantId: z.number().int().positive(),
        area: z.string().min(2),
        currentPractice: z.string().min(3),
        evidence: z.string().min(2),
        identifiedGap: z.string().min(3),
        operationalImpact: z.string().min(3),
        recommendedImprovement: z.string().min(3),
        responsiblePerson: z.string().nullable().optional(),
      });
      const body = validateBody(schema, req.body);
      assertPlantExists(db, body.plantId);
      const now = new Date().toISOString();
      const ins = db
        .prepare(
          `INSERT INTO gap_analyses (
            plant_id, area, current_practice, evidence, identified_gap, operational_impact,
            recommended_improvement, responsible_person, progress_status, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'identified', ?, ?)`
        )
        .run(
          body.plantId,
          body.area,
          body.currentPractice,
          body.evidence,
          body.identifiedGap,
          body.operationalImpact,
          body.recommendedImprovement,
          body.responsiblePerson ?? null,
          now,
          now
        );
      res.status(201).json({ gap: db.prepare('SELECT * FROM gap_analyses WHERE id = ?').get(Number(ins.lastInsertRowid)) });
    })
  );

  router.put(
    '/gap-analyses/:id',
    apiHandler((req, res) => {
      const id = parseIntParam(req.params.id, 0);
      const body = validateBody(
        z.object({
          progressStatus: z.enum(['identified', 'in_progress', 'verified_closed']),
          closureEvidence: z.string().nullable().optional(),
        }),
        req.body
      );
      db.prepare('UPDATE gap_analyses SET progress_status = ?, closure_evidence = COALESCE(?, closure_evidence), updated_at = ? WHERE id = ?').run(
        body.progressStatus,
        body.closureEvidence ?? null,
        new Date().toISOString(),
        id
      );
      res.json({ gap: db.prepare('SELECT * FROM gap_analyses WHERE id = ?').get(id) });
    })
  );

  router.get(
    '/attachments',
    apiHandler((req, res) => {
      const plantId = parseIntParam(req.query.plantId as string | undefined, 1);
      const rows = db
        .prepare('SELECT id, plant_id, entity_type, entity_id, original_filename, mime_type, size_bytes, uploaded_by, uploaded_at FROM attachments WHERE plant_id = ? ORDER BY id DESC')
        .all(plantId);
      res.json({ attachments: rows });
    })
  );

  router.post(
    '/attachments',
    upload.single('file'),
    apiHandler((req, res) => {
      if (!req.file) {
        res.status(400).json({ error: 'No file uploaded' });
        return;
      }
      const plantId = parseIntParam(req.body.plantId, 1);
      assertPlantExists(db, plantId);
      const entityType = String(req.body.entityType || 'general');
      const entityId = req.body.entityId ? Number(req.body.entityId) : null;
      const uploadedBy = String(req.body.uploadedBy || 'ETP Engineer');
      const now = new Date().toISOString();
      const ins = db
        .prepare(
          `INSERT INTO attachments (plant_id, entity_type, entity_id, original_filename, stored_filename, mime_type, size_bytes, uploaded_by, uploaded_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          plantId,
          entityType,
          entityId,
          req.file.originalname,
          req.file.filename,
          req.file.mimetype,
          req.file.size,
          uploadedBy,
          now
        );
      res.status(201).json({
        attachment: db
          .prepare('SELECT id, plant_id, entity_type, entity_id, original_filename, mime_type, size_bytes, uploaded_by, uploaded_at FROM attachments WHERE id = ?')
          .get(Number(ins.lastInsertRowid)),
      });
    })
  );

  router.get(
    '/attachments/:id/download',
    apiHandler((req, res) => {
      const id = parseIntParam(req.params.id, 0);
      const row = db.prepare('SELECT * FROM attachments WHERE id = ?').get(id) as Record<string, any> | undefined;
      if (!row) {
        res.status(404).json({ error: 'Attachment not found' });
        return;
      }
      if (req.query.plantId && Number(req.query.plantId) !== Number(row.plant_id)) {
        res.status(403).json({ error: 'Attachment belongs to another plant.' });
        return;
      }
      const safeFile = resolveSafePath(UPLOADS_DIR, row.stored_filename);
      if (!fs.existsSync(safeFile)) {
        res.status(404).json({ error: 'Stored attachment file missing on disk' });
        return;
      }
      res.download(safeFile, row.original_filename);
    })
  );

  router.get(
    '/dashboard',
    apiHandler((req, res) => {
      const plantId = parseIntParam(req.query.plantId as string | undefined, 1);
      const plant = db.prepare('SELECT * FROM plants WHERE id = ?').get(plantId);
      const wwRecords = db
        .prepare('SELECT * FROM daily_wastewater_records WHERE plant_id = ? AND is_archived = 0 ORDER BY record_date DESC')
        .all(plantId) as Array<Record<string, any>>;
      const sludgeEvents = db
        .prepare('SELECT * FROM sludge_events WHERE plant_id = ? AND is_archived = 0 ORDER BY event_date DESC')
        .all(plantId) as Array<Record<string, any>>;

      const latestWw = wwRecords[0] ?? null;
      let latestVolIntensity: ReturnType<typeof calculateWetSludgeVolumeIntensity> | null = null;
      if (latestWw) {
        const effDensity = latestWw.wastewater_density_kg_m3 ?? latestWw.assumed_wastewater_density_kg_m3 ?? null;
        latestVolIntensity = calculateWetSludgeVolumeIntensity({
          sludgeEvents: sludgeEvents.map((e) => ({
            id: e.id,
            quantity: e.quantity,
            unit: e.unit,
            eventType: e.event_type,
            verificationStatus: e.verification_status,
            reportingPeriod: e.reporting_period,
          })),
          wastewaterVolume: latestWw.wastewater_treated ?? null,
          wastewaterUnit: latestWw.wastewater_unit,
          wastewaterMassKg: latestWw.wastewater_mass_kg ?? null,
          wastewaterDensityKgM3: effDensity,
          wastewaterDensityIsAssumed: latestWw.wastewater_density_kg_m3 == null && latestWw.assumed_wastewater_density_kg_m3 != null,
          reportingPeriod: latestWw.reporting_period,
          includeProvisional: true,
        });
      }

      const openIssues = db
        .prepare(
          `SELECT handling_stage, COUNT(*) as count
           FROM operational_issues WHERE plant_id = ? AND closure_status != 'closed'
           GROUP BY handling_stage`
        )
        .all(plantId) as Array<{ handling_stage: string; count: number }>;

      const storageLocations = db.prepare('SELECT * FROM storage_locations WHERE plant_id = ?').all(plantId) as Array<
        Record<string, any>
      >;
      const openInspections = db
        .prepare("SELECT COUNT(*) as cnt FROM storage_inspections WHERE plant_id = ? AND resolution_status != 'resolved'")
        .get(plantId) as { cnt: number };

      const complianceCounts = db
        .prepare(
          `SELECT status, COUNT(*) as count FROM compliance_tasks WHERE plant_id = ? GROUP BY status`
        )
        .all(plantId) as Array<{ status: string; count: number }>;

      const consentDocs = db
        .prepare("SELECT COUNT(*) as cnt FROM consent_documents WHERE plant_id = ? AND verification_status = 'verified'")
        .get(plantId) as { cnt: number };

      const pendingDispatches = db
        .prepare("SELECT COUNT(*) as cnt FROM dispatches WHERE plant_id = ? AND closure_status != 'closed'")
        .get(plantId) as { cnt: number };

      const latestLab = db
        .prepare(
          `SELECT lr.parameter_name, lr.result_value, lr.unit, lr.verification_status, ls.collection_date
           FROM laboratory_results lr
           JOIN laboratory_samples ls ON ls.id = lr.sample_id
           WHERE ls.plant_id = ? AND lr.is_invalidated = 0 AND ls.is_invalidated = 0
           ORDER BY ls.collection_date DESC, lr.id DESC LIMIT 10`
        )
        .all(plantId);

      const batches = db.prepare('SELECT * FROM handling_batches WHERE plant_id = ? ORDER BY id DESC').all(plantId);
      const pendingEventsCount = sludgeEvents.filter((e) => e.verification_status === 'pending_verification').length;

      // Module 4 integrations: Chemical consumption, Storage Forecast, Handling Recommendations, Cost Summary
      const chemicalAnalytics = buildChemicalLogsAnalytics(db, plantId);
      const latestChemDay =
        chemicalAnalytics.dailySummary.length > 0
          ? chemicalAnalytics.dailySummary[chemicalAnalytics.dailySummary.length - 1]
          : null;
      const totalChemCostInr = chemicalAnalytics.logs.reduce(
        (acc, l) => (l.doseCalculation.totalCostInr != null ? acc + l.doseCalculation.totalCostInr : acc),
        0
      );
      const pricedChemLogsCount = chemicalAnalytics.logs.filter((l) => l.doseCalculation.totalCostInr != null).length;

      const storageForecastBundle = computePlantStorageForecasts(db, plantId, { persistAlerts: false });
      const recommendationBundle = evaluatePlantRecommendations(db, plantId);
      const latestSavedRecommendation = db
        .prepare('SELECT * FROM handling_recommendations WHERE plant_id = ? ORDER BY id DESC LIMIT 1')
        .get(plantId) ?? null;

      const screened = recommendationBundle.evaluation.screenedTechnologies;
      const rankedOptions = screened.filter((s) => s.eligibleForRanking && s.costPerTonneDsInr != null);
      const lowestCostOption = rankedOptions.sort((a, b) => (a.costRank ?? 99) - (b.costRank ?? 99))[0] ?? null;

      const reconStats = db
        .prepare(
          `SELECT COUNT(*) as total,
                  SUM(CASE WHEN reconciliation_status = 'discrepancy_review_required' OR verification_status = 'pending_review' THEN 1 ELSE 0 END) as pending_cnt
           FROM chemical_inventory_reconciliations
           WHERE plant_id = ?`
        )
        .get(plantId) as { total: number; pending_cnt: number | null };
      const recentReconciliations = db
        .prepare(
          `SELECT reconciliation_date, period_start, period_end, chemical_name, stock_unit,
                  calculated_consumption_qty, manual_consumption_qty, discrepancy_qty,
                  discrepancy_pct, reconciliation_status, verification_status
           FROM chemical_inventory_reconciliations
           WHERE plant_id = ?
           ORDER BY reconciliation_date DESC, id DESC
           LIMIT 5`
        )
        .all(plantId);

      res.json({
        plant,
        latestOperatingDay: latestWw
          ? {
              date: latestWw.record_date,
              wastewaterTreatedM3: latestWw.wastewater_treated != null
                ? roundDecimal(convertVolume(latestWw.wastewater_treated, latestWw.wastewater_unit, 'm3'), 2)
                : latestWw.wastewater_mass_kg != null && (latestWw.wastewater_density_kg_m3 ?? latestWw.assumed_wastewater_density_kg_m3)
                ? roundDecimal(latestWw.wastewater_mass_kg / (latestWw.wastewater_density_kg_m3 ?? latestWw.assumed_wastewater_density_kg_m3), 2)
                : null,
              wastewaterTreatedL: latestWw.wastewater_treated,
              eqTankRemainingL: latestWw.eq_tank_remaining_value,
              eqTankRemainingM3:
                latestWw.eq_tank_remaining_value != null
                  ? roundDecimal(convertVolume(latestWw.eq_tank_remaining_value, latestWw.eq_tank_remaining_unit || 'L', 'm3'), 3)
                  : null,
              wetVolumeIntensity: latestVolIntensity,
              pendingEventsCount,
            }
          : null,
        latestLab,
        openIssuesByStage: openIssues,
        storageLocations,
        openStorageIssues: openInspections.cnt,
        complianceCounts,
        verifiedConsentDocsCount: consentDocs.cnt,
        pendingDispatchesCount: pendingDispatches.cnt,
        batches,
        chemicalSummary: {
          totalLogsCount: chemicalAnalytics.logs.length,
          latestDay: latestChemDay,
          chemicalComparison: chemicalAnalytics.chemicalComparison,
          totalPricedCostInr: pricedChemLogsCount > 0 ? roundDecimal(totalChemCostInr, 2) : null,
          pricedLogsCount: pricedChemLogsCount,
          reconciliationsCount: Number(reconStats?.total || 0),
          pendingReconciliationsCount: Number(reconStats?.pending_cnt || 0),
          reconciliations: recentReconciliations,
          correlation: chemicalAnalytics.correlation,
        },
        storageForecasts: storageForecastBundle.forecasts,
        storageForecastMeta: {
          referenceDate: storageForecastBundle.referenceDate,
          currentReportingDate: storageForecastBundle.currentReportingDate,
          isHistoricalForecast: storageForecastBundle.isHistoricalForecast,
          plantTimezone: storageForecastBundle.plantTimezone,
          windowDays: storageForecastBundle.windowDays,
          windowStartDate: storageForecastBundle.windowStartDate,
          windowEndDate: storageForecastBundle.windowEndDate,
        },
        storageSystemBalance: storageForecastBundle.systemBalance,
        storageForecastAlerts: storageForecastBundle.alerts,
        handlingRecommendation: {
          evaluation: recommendationBundle.evaluation,
          latestSaved: latestSavedRecommendation,
        },
        technologyCostSummary: {
          evaluatedCount: screened.length,
          qualifiedCount: rankedOptions.length,
          lowestCostOption,
          options: screened.map((s) => ({
            technologyId: s.technologyId,
            techName: s.techName,
            eligibilityStatus: s.eligibilityStatus,
            totalCapexInr: s.totalCapexInr,
            annualOperatingCostInr: s.annualOperatingCostInr,
            costPerTonneDsInr: s.costPerTonneDsInr,
            costRank: s.costRank,
          })),
        },
      });
    })
  );

  router.get(
    '/reports',
    apiHandler((req, res) => {
      const plantId = parseIntParam(req.query.plantId as string | undefined, 1);
      const reportType = String(req.query.type || 'daily_etp_operating');
      const plant = db.prepare('SELECT * FROM plants WHERE id = ?').get(plantId);

      const wwRaw = db
        .prepare('SELECT * FROM daily_wastewater_records WHERE plant_id = ? AND is_archived = 0 ORDER BY record_date DESC')
        .all(plantId) as Array<Record<string, any>>;
      const eventsRaw = db
        .prepare(
          `SELECT se.*, ss.stream_name FROM sludge_events se
           LEFT JOIN sludge_streams ss ON ss.id = se.stream_id
           WHERE se.plant_id = ? AND se.is_archived = 0 ORDER BY se.event_date DESC`
        )
        .all(plantId) as Array<Record<string, any>>;

      const ww = wwRaw.map((row) => {
        const effDensity = row.wastewater_density_kg_m3 ?? row.assumed_wastewater_density_kg_m3 ?? null;
        const wwM3 = row.wastewater_treated != null
          ? roundDecimal(convertVolume(row.wastewater_treated, row.wastewater_unit, 'm3'), 3)
          : row.wastewater_mass_kg != null && effDensity
          ? roundDecimal(row.wastewater_mass_kg / effDensity, 3)
          : null;
        const eqM3 =
          row.eq_tank_remaining_value != null
            ? roundDecimal(convertVolume(row.eq_tank_remaining_value, row.eq_tank_remaining_unit || 'L', 'm3'), 3)
            : null;
        const dayIntensity = calculateWetSludgeVolumeIntensity({
          sludgeEvents: eventsRaw.map((e) => ({
            id: e.id,
            quantity: e.quantity,
            unit: e.unit,
            eventType: e.event_type,
            verificationStatus: e.verification_status,
            reportingPeriod: e.reporting_period,
          })),
          wastewaterVolume: row.wastewater_treated ?? null,
          wastewaterUnit: row.wastewater_unit,
          wastewaterMassKg: row.wastewater_mass_kg ?? null,
          wastewaterDensityKgM3: effDensity,
          wastewaterDensityIsAssumed: row.wastewater_density_kg_m3 == null && row.assumed_wastewater_density_kg_m3 != null,
          reportingPeriod: row.reporting_period,
          includeProvisional: true,
        });
        return {
          record_date: row.record_date,
          wastewater_treated_m3: wwM3,
          eq_tank_remaining_m3: eqM3,
          wet_sludge_intensity_m3_m3: dayIntensity.outputValue,
          wet_sludge_intensity_l_m3: dayIntensity.equivalentLPerM3 ?? null,
          influent_tss_mg_l: row.influent_tss_mg_l,
          effluent_tss_mg_l: row.effluent_tss_mg_l,
          verification_status: row.verification_status,
          operator_name: row.operator_name,
        };
      });

      const events = eventsRaw.map((ev) => ({
        event_date: ev.event_date,
        event_code: ev.event_code,
        stream_name: ev.stream_name,
        event_type: ev.event_type,
        volume_m3: ['L', 'm3', 'kL', 'mL'].includes(ev.unit) ? roundDecimal(convertVolume(ev.quantity, ev.unit, 'm3'), 4) : null,
        raw_input: `${ev.quantity} ${ev.unit}`,
        mass_kg: ev.mass_kg,
        verification_status: ev.verification_status,
      }));

      const labResults = db
        .prepare(
          `SELECT ls.sample_code, ls.collection_date, ls.sample_location, lr.parameter_name, lr.result_value, lr.unit, lr.result_origin, lr.verification_status
           FROM laboratory_results lr JOIN laboratory_samples ls ON ls.id = lr.sample_id
           WHERE ls.plant_id = ? AND lr.is_invalidated = 0 AND ls.is_invalidated = 0
           ORDER BY ls.collection_date DESC`
        )
        .all(plantId);
      const batchesRaw = db.prepare('SELECT * FROM handling_batches WHERE plant_id = ? ORDER BY id DESC').all(plantId) as Array<
        Record<string, any>
      >;
      const batches = batchesRaw.map((b) => ({
        batch_code: b.batch_code,
        generation_date: b.generation_date,
        initial_volume_m3: roundDecimal(convertVolume(b.initial_volume_l, 'L', 'm3'), 4),
        current_volume_m3: roundDecimal(convertVolume(b.current_volume_l, 'L', 'm3'), 4),
        overall_reduction_pct: b.overall_reduction_pct,
        current_location: b.current_location,
        status: b.status,
      }));
      const storage = db.prepare('SELECT * FROM storage_locations WHERE plant_id = ? ORDER BY id ASC').all(plantId);
      const inspections = db
        .prepare(
          `SELECT si.*, sl.storage_name FROM storage_inspections si
           JOIN storage_locations sl ON sl.id = si.storage_id WHERE si.plant_id = ? ORDER BY si.inspection_date DESC`
        )
        .all(plantId);
      const complianceTasks = db.prepare('SELECT * FROM compliance_tasks WHERE plant_id = ? ORDER BY id ASC').all(plantId);
      const consentConditions = db.prepare('SELECT * FROM consent_conditions WHERE plant_id = ? ORDER BY id ASC').all(plantId);
      const dispatches = db
        .prepare(
          `SELECT d.*, t.transporter_name, dd.destination_name
           FROM dispatches d
           LEFT JOIN transporters t ON t.id = d.transporter_id
           LEFT JOIN disposal_destinations dd ON dd.id = d.destination_id
           WHERE d.plant_id = ? ORDER BY d.dispatch_date DESC`
        )
        .all(plantId);
      const techCosts = db
        .prepare(
          `SELECT topt.tech_name, toc.* FROM technology_operating_costs toc
           JOIN technology_options topt ON topt.id = toc.technology_id
           WHERE topt.plant_id = ?`
        )
        .all(plantId);
      const issues = db.prepare('SELECT * FROM operational_issues WHERE plant_id = ? ORDER BY reported_date DESC').all(plantId);

      const chemicalAnalytics = buildChemicalLogsAnalytics(db, plantId);
      const chemicalLogs = chemicalAnalytics.logs.map((l) => ({
        record_date: l.record_date,
        shift: l.shift,
        chemical_name: l.chemical_name,
        chemical_category: l.chemical_category,
        quantity_consumed: `${l.quantity_consumed} ${l.unit}`,
        product_dose_mg_l: l.doseCalculation.productDoseMgL,
        active_dose_mg_l: l.doseCalculation.activeDoseMgL,
        dose_basis: l.doseCalculation.doseBasisLabel,
        total_cost_inr: l.doseCalculation.totalCostInr,
        stage_name: l.stage_display_name,
        basis_classification:
          l.measurement_source === 'instrument_reading' || l.measurement_source === 'manual_entry'
            ? 'Actual Consumption + Calculated Dose'
            : 'Calculated Value',
      }));

      const chemicalReconciliations = db
        .prepare(
          `SELECT reconciliation_date, period_start, period_end, chemical_name, chemical_category,
                  opening_stock_qty, receipts_qty, closing_stock_qty, stock_unit,
                  calculated_consumption_qty, manual_consumption_qty, discrepancy_qty, discrepancy_pct,
                  reconciliation_status, verification_status, verified_by, operator_remarks
           FROM chemical_inventory_reconciliations
           WHERE plant_id = ?
           ORDER BY reconciliation_date DESC, id DESC`
        )
        .all(plantId)
        .map((r: any) => ({
          ...r,
          basis_classification: 'Calculated Stock Balance vs Actual Manual Logs',
        }));

      const forecastBundle = computePlantStorageForecasts(db, plantId, { persistAlerts: false });
      const storageForecasts = forecastBundle.forecasts.map((f) => ({
        storage_name: f.storageName,
        current_inventory: `${f.currentInventory ?? 'Missing'} ${f.inventoryUnit}`,
        usable_capacity: f.usableCapacity != null ? `${f.usableCapacity} ${f.inventoryUnit}` : 'Missing',
        occupancy_pct: f.occupancyPct,
        avg_net_per_day: f.avgNetAccumulationPerDay,
        days_remaining: f.daysRemaining ?? (f.provisionalDaysRemaining != null ? `${f.provisionalDaysRemaining} (Provisional)` : null),
        expected_exhaustion_date: f.expectedExhaustionDate || f.provisionalExhaustionDate || f.forecastStatus,
        forecast_quality_status: f.forecastQualityStatus,
        last_measurement_date: f.lastMeasurementDate,
        reference_date: f.referenceDate,
        alert_level: f.alertLevel,
        basis_classification:
          f.forecastQualityStatus === 'confirmed'
            ? 'Calculated Value (Confirmed Inventory)'
            : f.forecastQualityStatus === 'provisional'
            ? 'Estimated / Provisional Forecast'
            : 'Stale / Unavailable — Physical Verification Required',
      }));

      const storageAlerts = (forecastBundle.alerts as Array<Record<string, any>>).map((a) => ({
        alert_date: a.alert_date,
        storage_name: a.storage_name,
        alert_level: a.alert_level,
        days_remaining: a.days_remaining,
        expected_exhaustion_date: a.expected_exhaustion_date,
        occupancy_pct: a.occupancy_pct,
        recommended_action: a.recommended_action,
        acknowledged_by: a.acknowledged_by || 'Unacknowledged',
        basis_classification: a.alert_level === 'stale_data' ? 'Stale Data Safeguard Alert' : 'Calculated Storage Forecast Alert',
      }));

      const savedRecs = db
        .prepare('SELECT * FROM handling_recommendations WHERE plant_id = ? ORDER BY id DESC LIMIT 30')
        .all(plantId) as Array<Record<string, any>>;
      const handlingRecommendations =
        savedRecs.length > 0
          ? savedRecs.map((r) => ({
              created_at: r.created_at,
              triggered_by: r.triggered_by,
              forecast_alert_level: r.forecast_alert_level,
              recommendation_status: r.recommendation_status,
              recommended_tech_name: r.recommended_tech_name || 'Withheld / No reliable recommendation',
              approval_status: r.approval_status,
              approved_by: r.approved_by,
              recommended_reason: r.recommended_reason,
              basis_classification: 'Rule-Based Engineering Evaluation + Human Approval Gate',
            }))
          : [
              (() => {
                const liveRec = evaluatePlantRecommendations(db, plantId).evaluation;
                return {
                  created_at: liveRec.evaluationDate,
                  triggered_by: 'live_assessment',
                  forecast_alert_level: liveRec.actionUrgency,
                  recommendation_status: liveRec.recommendationStatus,
                  recommended_tech_name: liveRec.recommendedTechName || 'Withheld / No reliable recommendation',
                  approval_status: 'not_submitted',
                  approved_by: null,
                  recommended_reason: liveRec.recommendedReason,
                  basis_classification: 'Rule-Based Live Engineering Evaluation',
                };
              })(),
            ];

      const isSamplePlant = Number(plant?.id) === 1;
      res.json({
        generatedAt: new Date().toISOString(),
        reportType,
        plant,
        provenanceClassificationGuide: [
          { category: 'Actual Measurement', description: 'Direct meter, weighbridge, physical dipstick/level gauge, or operator shift entry.' },
          { category: 'Laboratory Result', description: 'Tested sample values from laboratory analysis (non-invalidated, wet-weight TS basis verified).' },
          { category: 'Calculated Value', description: 'Deterministic backend derivation from verified actual measurements (dose mg/L, reconciliation, net accumulation).' },
          { category: 'Estimated Value', description: 'Derived using partial observation windows, provisional events, or stated engineering density.' },
          { category: 'Reference Assumption', description: 'Indicative literature/benchmark values flagged as non-site-specific until replaced by verified quotes/trials.' },
          { category: 'Sample / Demo Record', description: isSamplePlant ? 'Seeded baseline plant record for demonstration; edit or add plant records for live operations.' : 'Plant-specific operational record.' },
        ],
        datasets: {
          dailyWastewater: ww,
          sludgeEvents: events,
          labResults,
          batches,
          storage,
          inspections,
          complianceTasks,
          consentConditions,
          dispatches,
          techCosts,
          issues,
          chemicalLogs,
          chemicalReconciliations,
          storageForecasts,
          storageAlerts,
          handlingRecommendations,
        },
      });
    })
  );

  router.get(
    '/settings',
    apiHandler((_req, res) => {
      const settings = db.prepare('SELECT * FROM app_settings ORDER BY key ASC').all();
      res.json({ settings });
    })
  );

  router.put(
    '/settings',
    apiHandler((req, res) => {
      const schema = z.object({
        key: z.string().min(1),
        value: z.string(),
      });
      const body = validateBody(schema, req.body);
      const now = new Date().toISOString();
      db.prepare(
        `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      ).run(body.key, body.value, now);
      res.json({ setting: db.prepare('SELECT * FROM app_settings WHERE key = ?').get(body.key) });
    })
  );

  router.get(
    '/backups',
    apiHandler((_req, res) => {
      fs.mkdirSync(BACKUPS_DIR, { recursive: true });
      const files = fs
        .readdirSync(BACKUPS_DIR)
        .filter((f) => f.endsWith('.db'))
        .map((f) => {
          const stat = fs.statSync(path.join(BACKUPS_DIR, f));
          return { filename: f, sizeBytes: stat.size, createdAt: stat.mtime.toISOString() };
        })
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      res.json({ backups: files });
    })
  );

  router.post(
    '/backups',
    apiHandler(async (_req, res) => {
      const created = await createSafeDatabaseBackup(db);
      writeAuditLog(db, {
        recordType: 'database_backup',
        recordId: created.filename,
        action: 'create',
        operatorName: 'System Administrator',
        reason: 'Created online SQLite database backup',
      });
      res.status(201).json({ backup: { filename: created.filename, createdAt: created.createdAt } });
    })
  );

  router.get(
    '/audit-logs',
    apiHandler((req, res) => {
      const limit = Math.min(parseIntParam(req.query.limit as string | undefined, 100), 500);
      const logs = db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT ?').all(limit);
      res.json({ logs });
    })
  );

  return router;
}
