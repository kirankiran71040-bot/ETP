import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { apiHandler, assertPlantExists, assertSamePlant, parseIntParam, validateBody } from '../helpers';
import { writeAuditLog } from '../../db/database';
import { evaluateAuthorisationValidity, roundDecimal } from '../../services/calculations/engineeringCalculations';

const optionalDateSchema = z.preprocess(
  (v) => (v === '' || v === undefined ? null : v),
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must use YYYY-MM-DD format')
    .nullable()
);

const consentDocSchema = z.object({
  plantId: z.number().int().positive(),
  documentType: z.enum(['CTE', 'CTO', 'CCA', 'HW_Authorization', 'Renewal', 'Amendment', 'KSPCB_Direction', 'Inspection_Report']),
  documentName: z.string().min(2).max(160),
  documentNumber: z.string().nullable().optional(),
  issueDate: z.string().nullable().optional(),
  validityDate: z.string().nullable().optional(),
  documentVersion: z.string().nullable().optional(),
  verificationStatus: z.enum(['verified', 'pending_verification', 'expired']).default('pending_verification'),
  attachmentId: z.number().int().positive().nullable().optional(),
  notes: z.string().nullable().optional(),
});

const conditionSchema = z.object({
  plantId: z.number().int().positive(),
  consentDocId: z.number().int().positive().nullable().optional(),
  documentName: z.string().min(2),
  documentNumber: z.string().nullable().optional(),
  issueDate: z.string().nullable().optional(),
  validityDate: z.string().nullable().optional(),
  documentVersion: z.string().nullable().optional(),
  pageNumber: z.string().nullable().optional(),
  exactText: z.string().min(5),
  legalSource: z.string().min(2),
  requiredAction: z.string().min(3),
  thresholdLimit: z.string().nullable().optional(),
  unit: z.string().nullable().optional(),
  monitoringFrequency: z.string().nullable().optional(),
  evidenceRequired: z.string().nullable().optional(),
  dueDate: z.string().nullable().optional(),
  verificationStatus: z.enum(['verified', 'pending_verification']).default('pending_verification'),
  reviewerName: z.string().nullable().optional(),
});

const taskSchema = z.object({
  plantId: z.number().int().positive(),
  conditionId: z.number().int().positive().nullable().optional(),
  taskCategory: z.string().min(2),
  requirement: z.string().min(3),
  sourceClause: z.string().min(2),
  applicability: z.string().min(2),
  frequency: z.string().min(2),
  nextDueDate: z.string().nullable().optional(),
  responsiblePerson: z.string().nullable().optional(),
  supportingEvidence: z.string().nullable().optional(),
  status: z.enum([
    'verified',
    'pending_evidence',
    'pending_review',
    'upcoming',
    'due',
    'overdue',
    'action_required',
    'not_applicable',
    'unknown',
  ]).default('pending_evidence'),
});

const dispatchSchema = z.object({
  plantId: z.number().int().positive(),
  dispatchCode: z.string().min(2).max(50).optional(),
  batchId: z.number().int().positive().nullable().optional(),
  storageId: z.number().int().positive().nullable().optional(),
  wasteClassificationId: z.number().int().positive().nullable().optional(),
  quantityDispatched: z.number().positive(),
  unit: z.enum(['kg', 'tonnes', 'm3', 'L']).default('kg'),
  dispatchDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  transporterId: z.number().int().positive().nullable().optional(),
  vehicleNumber: z.string().min(3).max(40),
  transportDocRef: z.string().min(2).max(80),
  manifestRef: z.string().nullable().optional(),
  destinationId: z.number().int().positive().nullable().optional(),
  discrepancyTolerancePct: z.number().min(0).max(20).optional(),
  notes: z.string().nullable().optional(),
  operatorName: z.string().default('ETP Dispatch Officer'),
});

function recordDispatchHistory(
  db: DatabaseSync,
  params: { dispatchId: number; fromStatus: string | null; toStatus: string; changedBy: string; reason: string }
): void {
  db.prepare(
    `INSERT INTO dispatch_status_history (dispatch_id, from_status, to_status, changed_by, reason, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(params.dispatchId, params.fromStatus, params.toStatus, params.changedBy, params.reason, new Date().toISOString());
}

function recordBlockedClosure(
  db: DatabaseSync,
  params: { dispatch: Record<string, any>; actor: string; reasons: string[]; closureDate?: string }
): void {
  const reasonText = `Closure blocked: ${params.reasons.join('; ')}`;
  recordDispatchHistory(db, {
    dispatchId: Number(params.dispatch.id),
    fromStatus: String(params.dispatch.closure_status || 'unknown'),
    toStatus: String(params.dispatch.closure_status || 'unknown'),
    changedBy: params.actor,
    reason: reasonText,
  });
  writeAuditLog(db, {
    recordType: 'dispatch',
    recordId: Number(params.dispatch.id),
    action: 'closure_blocked',
    previousValue: {
      closure_status: params.dispatch.closure_status,
      closureDate: params.closureDate ?? null,
    },
    newValue: {
      closure_status: params.dispatch.closure_status,
      blockedReasons: params.reasons,
    },
    operatorName: params.actor,
    reason: reasonText,
    relatedDispatchId: Number(params.dispatch.id),
  });
}

export function createComplianceAndDisposalRouter(db: DatabaseSync): Router {
  const router = Router();

  router.get(
    '/compliance/references',
    apiHandler((_req, res) => {
      const refs = db.prepare('SELECT * FROM regulatory_references ORDER BY id ASC').all();
      const versions = db.prepare('SELECT * FROM legal_rule_versions ORDER BY id ASC').all();
      res.json({ references: refs, versions });
    })
  );

  router.get(
    '/compliance/applicability-rules',
    apiHandler((req, res) => {
      const plantId = parseIntParam(req.query.plantId as string | undefined, 1);
      const rules = db
        .prepare(
          `SELECT r.*,
                  wc.industrial_process as waste_process,
                  wc.scheduled_category as waste_scheduled_category,
                  wc.classification_status as waste_classification_status,
                  cd.document_name as consent_doc_name,
                  cd.document_number as consent_doc_number,
                  cd.verification_status as consent_verification_status,
                  cd.validity_date as consent_validity_date,
                  rr.ref_code as regulatory_ref_code,
                  rr.title as regulatory_ref_title,
                  rr.notification_number as regulatory_notification_number
           FROM regulatory_applicability_rules r
           LEFT JOIN waste_classifications wc ON wc.id = r.waste_classification_id
           LEFT JOIN consent_documents cd ON cd.id = r.consent_doc_id
           LEFT JOIN regulatory_references rr ON rr.id = r.regulatory_reference_id
           WHERE r.plant_id = ?
           ORDER BY r.id ASC`
        )
        .all(plantId);
      res.json({ rules });
    })
  );

  router.post(
    '/compliance/applicability-rules',
    apiHandler((req, res) => {
      const body = validateBody(
        z.object({
          plantId: z.number().int().positive(),
          ruleCode: z.string().min(2).max(80),
          ruleTitle: z.string().min(3).max(200),
          wasteClassificationId: z.number().int().positive().nullable().optional(),
          consentDocId: z.number().int().positive().nullable().optional(),
          disposalRoute: z.enum(['any', 'TSDF', 'Co-processing', 'Composting', 'Authorised_Recycler', 'Other']).default('any'),
          regulatoryReferenceId: z.number().int().positive().nullable().optional(),
          sourceInstrument: z.string().nullable().optional(),
          annualGenerationBand: z.string().nullable().optional(),
          storageLimitDays: z.number().int().positive().nullable().optional(),
          requiresForm10: z.boolean().default(false),
          applicabilityStatus: z.enum(['applicable', 'not_applicable', 'pending_verification']).default('pending_verification'),
          basisNote: z.string().min(3),
          configuredBy: z.string().min(2).default('Environmental Compliance Officer'),
        }),
        req.body
      );
      assertPlantExists(db, body.plantId);
      assertSamePlant(db, 'waste_classifications', body.wasteClassificationId, body.plantId, 'Waste classification');
      assertSamePlant(db, 'consent_documents', body.consentDocId, body.plantId, 'Plant consent/authorisation document');

      let resolvedSourceInstrument = body.sourceInstrument?.trim() || '';
      if (body.regulatoryReferenceId != null) {
        const refRow = db
          .prepare('SELECT id, ref_code, notification_number, title FROM regulatory_references WHERE id = ?')
          .get(body.regulatoryReferenceId) as Record<string, any> | undefined;
        if (!refRow) {
          res.status(400).json({ error: `Supporting legal reference #${body.regulatoryReferenceId} not found.` });
          return;
        }
        if (!resolvedSourceInstrument) {
          resolvedSourceInstrument = refRow.notification_number
            ? `${refRow.notification_number} — ${refRow.title}`
            : String(refRow.title);
        }
      }

      if (body.consentDocId != null) {
        const docRow = db
          .prepare('SELECT verification_status, document_name FROM consent_documents WHERE id = ?')
          .get(body.consentDocId) as { verification_status: string; document_name: string } | undefined;
        if (docRow && docRow.verification_status === 'expired' && body.applicabilityStatus === 'applicable') {
          res.status(400).json({
            error: `Cannot link expired consent document "${docRow.document_name}" to an applicable regulatory requirement.`,
          });
          return;
        }
      }

      if (body.applicabilityStatus === 'applicable' && !body.regulatoryReferenceId && resolvedSourceInstrument.length < 2) {
        res.status(400).json({
          error: 'An applicable plant-specific regulatory requirement must cite a supporting legal reference.',
        });
        return;
      }

      const duplicate = db
        .prepare('SELECT id FROM regulatory_applicability_rules WHERE plant_id = ? AND rule_code = ?')
        .get(body.plantId, body.ruleCode);
      if (duplicate) {
        res.status(409).json({
          error: `Regulatory requirement code "${body.ruleCode}" already exists for this plant. Edit the existing requirement instead.`,
        });
        return;
      }

      const now = new Date().toISOString();
      const ins = db
        .prepare(
          `INSERT INTO regulatory_applicability_rules (
            plant_id, rule_code, rule_title, annual_generation_band, storage_limit_days,
            requires_form_10, applicability_status, source_instrument, basis_note,
            waste_classification_id, consent_doc_id, disposal_route, regulatory_reference_id,
            configured_by, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          body.plantId,
          body.ruleCode,
          body.ruleTitle,
          body.annualGenerationBand ?? null,
          body.storageLimitDays ?? null,
          body.requiresForm10 ? 1 : 0,
          body.applicabilityStatus,
          resolvedSourceInstrument || 'Plant-specific regulatory verification',
          body.basisNote,
          body.wasteClassificationId ?? null,
          body.consentDocId ?? null,
          body.disposalRoute,
          body.regulatoryReferenceId ?? null,
          body.configuredBy,
          now
        );

      const id = Number(ins.lastInsertRowid);
      const created = db
        .prepare(
          `SELECT r.*,
                  wc.industrial_process as waste_process,
                  wc.scheduled_category as waste_scheduled_category,
                  wc.classification_status as waste_classification_status,
                  cd.document_name as consent_doc_name,
                  cd.document_number as consent_doc_number,
                  cd.verification_status as consent_verification_status,
                  rr.ref_code as regulatory_ref_code,
                  rr.title as regulatory_ref_title,
                  rr.notification_number as regulatory_notification_number
           FROM regulatory_applicability_rules r
           LEFT JOIN waste_classifications wc ON wc.id = r.waste_classification_id
           LEFT JOIN consent_documents cd ON cd.id = r.consent_doc_id
           LEFT JOIN regulatory_references rr ON rr.id = r.regulatory_reference_id
           WHERE r.id = ?`
        )
        .get(id);

      writeAuditLog(db, {
        recordType: 'regulatory_applicability_rule',
        recordId: id,
        action: 'create',
        newValue: created,
        operatorName: body.configuredBy,
        reason: `Created plant-specific regulatory requirement (${body.ruleCode}: ${body.applicabilityStatus})`,
      });
      res.status(201).json({ rule: created });
    })
  );

  router.put(
    '/compliance/applicability-rules/:id',
    apiHandler((req, res) => {
      const id = parseIntParam(req.params.id, 0);
      const existing = db.prepare('SELECT * FROM regulatory_applicability_rules WHERE id = ?').get(id) as
        | Record<string, any>
        | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Regulatory applicability rule not found' });
        return;
      }
      const rawBody = (req.body || {}) as Record<string, unknown>;
      const body = validateBody(
        z.object({
          annualGenerationBand: z.string().nullable().optional(),
          storageLimitDays: z.number().int().positive().nullable().optional(),
          requiresForm10: z.boolean().optional(),
          applicabilityStatus: z.enum(['applicable', 'not_applicable', 'pending_verification']).optional(),
          basisNote: z.string().min(3).optional(),
          wasteClassificationId: z.number().int().positive().nullable().optional(),
          consentDocId: z.number().int().positive().nullable().optional(),
          disposalRoute: z.enum(['any', 'TSDF', 'Co-processing', 'Composting', 'Authorised_Recycler', 'Other']).optional(),
          regulatoryReferenceId: z.number().int().positive().nullable().optional(),
          sourceInstrument: z.string().nullable().optional(),
          configuredBy: z.string().min(2).default('Environmental Compliance Officer'),
        }),
        rawBody
      );

      const nextWasteClassId =
        'wasteClassificationId' in rawBody ? body.wasteClassificationId ?? null : existing.waste_classification_id;
      const nextConsentDocId = 'consentDocId' in rawBody ? body.consentDocId ?? null : existing.consent_doc_id;
      const nextRegRefId =
        'regulatoryReferenceId' in rawBody ? body.regulatoryReferenceId ?? null : existing.regulatory_reference_id;
      const nextStatus = body.applicabilityStatus ?? existing.applicability_status;
      const nextSource = body.sourceInstrument ?? existing.source_instrument;

      assertSamePlant(db, 'waste_classifications', nextWasteClassId, existing.plant_id, 'Waste classification');
      assertSamePlant(db, 'consent_documents', nextConsentDocId, existing.plant_id, 'Plant consent/authorisation document');

      if (nextRegRefId != null) {
        const refExists = db.prepare('SELECT id FROM regulatory_references WHERE id = ?').get(nextRegRefId);
        if (!refExists) {
          res.status(400).json({ error: `Supporting legal reference #${nextRegRefId} not found.` });
          return;
        }
      }

      if (nextStatus === 'applicable' && nextRegRefId == null && (!nextSource || String(nextSource).trim().length < 2)) {
        res.status(400).json({
          error: 'An applicable plant-specific regulatory requirement must link a supporting legal reference.',
        });
        return;
      }

      const now = new Date().toISOString();
      db.prepare(
        `UPDATE regulatory_applicability_rules SET
          annual_generation_band = COALESCE(?, annual_generation_band),
          storage_limit_days = COALESCE(?, storage_limit_days),
          requires_form_10 = COALESCE(?, requires_form_10),
          applicability_status = COALESCE(?, applicability_status),
          basis_note = COALESCE(?, basis_note),
          waste_classification_id = ?,
          consent_doc_id = ?,
          disposal_route = COALESCE(?, disposal_route),
          regulatory_reference_id = ?,
          source_instrument = COALESCE(?, source_instrument),
          configured_by = ?,
          updated_at = ?
         WHERE id = ?`
      ).run(
        body.annualGenerationBand ?? null,
        body.storageLimitDays ?? null,
        body.requiresForm10 !== undefined ? (body.requiresForm10 ? 1 : 0) : null,
        body.applicabilityStatus ?? null,
        body.basisNote ?? null,
        nextWasteClassId,
        nextConsentDocId,
        body.disposalRoute ?? null,
        nextRegRefId,
        body.sourceInstrument ?? null,
        body.configuredBy,
        now,
        id
      );
      const updated = db
        .prepare(
          `SELECT r.*,
                  wc.industrial_process as waste_process,
                  wc.scheduled_category as waste_scheduled_category,
                  wc.classification_status as waste_classification_status,
                  cd.document_name as consent_doc_name,
                  cd.document_number as consent_doc_number,
                  cd.verification_status as consent_verification_status,
                  rr.ref_code as regulatory_ref_code,
                  rr.title as regulatory_ref_title,
                  rr.notification_number as regulatory_notification_number
           FROM regulatory_applicability_rules r
           LEFT JOIN waste_classifications wc ON wc.id = r.waste_classification_id
           LEFT JOIN consent_documents cd ON cd.id = r.consent_doc_id
           LEFT JOIN regulatory_references rr ON rr.id = r.regulatory_reference_id
           WHERE r.id = ?`
        )
        .get(id);
      writeAuditLog(db, {
        recordType: 'regulatory_applicability_rule',
        recordId: id,
        action: 'update',
        previousValue: existing,
        newValue: updated,
        operatorName: body.configuredBy,
        reason: 'Updated plant-specific regulatory applicability rule',
      });
      res.json({ rule: updated });
    })
  );

  router.get(
    '/compliance/documents',
    apiHandler((req, res) => {
      const plantId = parseIntParam(req.query.plantId as string | undefined, 1);
      const documents = db
        .prepare('SELECT * FROM consent_documents WHERE plant_id = ? ORDER BY id DESC')
        .all(plantId);
      res.json({ documents });
    })
  );

  router.post(
    '/compliance/documents',
    apiHandler((req, res) => {
      const body = validateBody(consentDocSchema, req.body);
      assertPlantExists(db, body.plantId);
      assertSamePlant(db, 'attachments', body.attachmentId, body.plantId, 'Attachment');
      const now = new Date().toISOString();
      const ins = db
        .prepare(
          `INSERT INTO consent_documents (
            plant_id, document_type, document_name, document_number,
            issue_date, validity_date, document_version, verification_status, attachment_id, notes, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          body.plantId,
          body.documentType,
          body.documentName,
          body.documentNumber ?? null,
          body.issueDate ?? null,
          body.validityDate ?? null,
          body.documentVersion ?? null,
          body.verificationStatus,
          body.attachmentId ?? null,
          body.notes ?? null,
          now
        );
      const id = Number(ins.lastInsertRowid);
      const doc = db.prepare('SELECT * FROM consent_documents WHERE id = ?').get(id);
      writeAuditLog(db, {
        recordType: 'consent_document',
        recordId: id,
        action: 'create',
        newValue: doc,
        operatorName: 'Environmental Compliance Officer',
        reason: `Registered plant consent/authorisation document (${body.documentType})`,
      });
      res.status(201).json({ document: doc });
    })
  );

  router.get(
    '/compliance/conditions',
    apiHandler((req, res) => {
      const plantId = parseIntParam(req.query.plantId as string | undefined, 1);
      const conditions = db
        .prepare('SELECT * FROM consent_conditions WHERE plant_id = ? ORDER BY id DESC')
        .all(plantId);
      res.json({ conditions });
    })
  );

  router.post(
    '/compliance/conditions',
    apiHandler((req, res) => {
      const body = validateBody(conditionSchema, req.body);
      assertPlantExists(db, body.plantId);
      assertSamePlant(db, 'consent_documents', body.consentDocId, body.plantId, 'Consent document');
      const now = new Date().toISOString();
      const ins = db
        .prepare(
          `INSERT INTO consent_conditions (
            plant_id, consent_doc_id, document_name, document_number,
            issue_date, validity_date, document_version, page_number, exact_text,
            legal_source, required_action, threshold_limit, unit, monitoring_frequency,
            evidence_required, due_date, verification_status, reviewer_name, review_date, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          body.plantId,
          body.consentDocId ?? null,
          body.documentName,
          body.documentNumber ?? null,
          body.issueDate ?? null,
          body.validityDate ?? null,
          body.documentVersion ?? null,
          body.pageNumber ?? null,
          body.exactText,
          body.legalSource,
          body.requiredAction,
          body.thresholdLimit ?? null,
          body.unit ?? null,
          body.monitoringFrequency ?? null,
          body.evidenceRequired ?? null,
          body.dueDate ?? null,
          body.verificationStatus,
          body.reviewerName ?? null,
          body.reviewerName ? now.slice(0, 10) : null,
          now
        );
      res.status(201).json({
        condition: db.prepare('SELECT * FROM consent_conditions WHERE id = ?').get(Number(ins.lastInsertRowid)),
      });
    })
  );

  router.get(
    '/compliance/tasks',
    apiHandler((req, res) => {
      const plantId = parseIntParam(req.query.plantId as string | undefined, 1);
      const tasks = db.prepare('SELECT * FROM compliance_tasks WHERE plant_id = ? ORDER BY id ASC').all(plantId);
      const classifications = db
        .prepare(
          `SELECT wc.*, ss.stream_name
           FROM waste_classifications wc
           LEFT JOIN sludge_streams ss ON ss.id = wc.stream_id
           WHERE wc.plant_id = ? ORDER BY wc.id ASC`
        )
        .all(plantId);
      res.json({ tasks, classifications });
    })
  );

  router.post(
    '/compliance/tasks',
    apiHandler((req, res) => {
      const body = validateBody(taskSchema, req.body);
      assertPlantExists(db, body.plantId);
      assertSamePlant(db, 'consent_conditions', body.conditionId, body.plantId, 'Consent condition');
      const now = new Date().toISOString();
      const ins = db
        .prepare(
          `INSERT INTO compliance_tasks (
            plant_id, condition_id, task_category, requirement, source_clause, applicability,
            frequency, next_due_date, responsible_person, supporting_evidence, status, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          body.plantId,
          body.conditionId ?? null,
          body.taskCategory,
          body.requirement,
          body.sourceClause,
          body.applicability,
          body.frequency,
          body.nextDueDate ?? null,
          body.responsiblePerson ?? null,
          body.supportingEvidence ?? null,
          body.status,
          now,
          now
        );
      res.status(201).json({
        task: db.prepare('SELECT * FROM compliance_tasks WHERE id = ?').get(Number(ins.lastInsertRowid)),
      });
    })
  );

  router.put(
    '/compliance/tasks/:id',
    apiHandler((req, res) => {
      const id = parseIntParam(req.params.id, 0);
      const existing = db.prepare('SELECT * FROM compliance_tasks WHERE id = ?').get(id);
      if (!existing) {
        res.status(404).json({ error: 'Compliance task not found' });
        return;
      }
      const body = validateBody(
        z.object({
          status: taskSchema.shape.status,
          supportingEvidence: z.string().nullable().optional(),
          lastCompletionDate: z.string().nullable().optional(),
        }),
        req.body
      );
      const now = new Date().toISOString();
      db.prepare(
        `UPDATE compliance_tasks SET
          status = ?,
          supporting_evidence = COALESCE(?, supporting_evidence),
          last_completion_date = COALESCE(?, last_completion_date),
          updated_at = ?
         WHERE id = ?`
      ).run(body.status, body.supportingEvidence ?? null, body.lastCompletionDate ?? null, now, id);
      const updated = db.prepare('SELECT * FROM compliance_tasks WHERE id = ?').get(id);
      writeAuditLog(db, {
        recordType: 'compliance_task',
        recordId: id,
        action: 'verify',
        previousValue: existing,
        newValue: updated,
        operatorName: 'Environmental Compliance Officer',
        reason: 'Updated compliance task verification status',
      });
      res.json({ task: updated });
    })
  );

  router.post(
    '/compliance/classifications',
    apiHandler((req, res) => {
      const schema = z.object({
        plantId: z.number().int().positive(),
        streamId: z.number().int().positive().nullable().optional(),
        industrialProcess: z.string().min(2),
        scheduledCategory: z.string().nullable().optional(),
        classificationStatus: z.enum([
          'verified_hazardous',
          'verified_non_hazardous',
          'pending_laboratory_evidence',
          'pending_legal_review',
          'unknown',
          'not_applicable',
        ]),
        legalBasis: z.string().min(2),
        labEvidenceSummary: z.string().nullable().optional(),
        reviewerName: z.string().nullable().optional(),
        notes: z.string().nullable().optional(),
      });
      const body = validateBody(schema, req.body);
      assertPlantExists(db, body.plantId);
      assertSamePlant(db, 'sludge_streams', body.streamId, body.plantId, 'Sludge stream');
      const now = new Date().toISOString();
      const ins = db
        .prepare(
          `INSERT INTO waste_classifications (
            plant_id, stream_id, industrial_process, scheduled_category, classification_status,
            legal_basis, lab_evidence_summary, reviewer_name, review_date, notes, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          body.plantId,
          body.streamId ?? null,
          body.industrialProcess,
          body.scheduledCategory ?? null,
          body.classificationStatus,
          body.legalBasis,
          body.labEvidenceSummary ?? null,
          body.reviewerName ?? null,
          body.reviewerName ? now.slice(0, 10) : null,
          body.notes ?? null,
          now,
          now
        );
      res.status(201).json({
        classification: db.prepare('SELECT * FROM waste_classifications WHERE id = ?').get(Number(ins.lastInsertRowid)),
      });
    })
  );

  router.get(
    '/transporters',
    apiHandler((req, res) => {
      const plantId = parseIntParam(req.query.plantId as string | undefined, 1);
      res.json({ transporters: db.prepare('SELECT * FROM transporters WHERE plant_id = ? ORDER BY id ASC').all(plantId) });
    })
  );

  router.post(
    '/transporters',
    apiHandler((req, res) => {
      const schema = z.object({
        plantId: z.number().int().positive(),
        transporterName: z.string().min(2),
        registrationNo: z.string().nullable().optional(),
        authorisationStatus: z
          .enum(['verified', 'pending_verification', 'expired', 'suspended', 'invalid'])
          .default('pending_verification'),
        issueDate: optionalDateSchema,
        expiryDate: optionalDateSchema,
        validityDate: optionalDateSchema,
        contactInfo: z.string().nullable().optional(),
        operatorName: z.string().default('Environmental Compliance Officer'),
      });
      const body = validateBody(schema, req.body);
      assertPlantExists(db, body.plantId);
      const resolvedExpiry = body.expiryDate ?? body.validityDate ?? null;
      if (body.issueDate && resolvedExpiry && resolvedExpiry < body.issueDate) {
        res.status(400).json({ error: 'Transporter authorisation expiry date cannot precede issue date.' });
        return;
      }
      const ins = db
        .prepare(
          `INSERT INTO transporters (
            plant_id, transporter_name, registration_no, authorisation_status,
            issue_date, expiry_date, validity_date, contact_info, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          body.plantId,
          body.transporterName,
          body.registrationNo ?? null,
          body.authorisationStatus,
          body.issueDate ?? null,
          resolvedExpiry,
          resolvedExpiry,
          body.contactInfo ?? null,
          new Date().toISOString()
        );
      const id = Number(ins.lastInsertRowid);
      const transporter = db.prepare('SELECT * FROM transporters WHERE id = ?').get(id);
      writeAuditLog(db, {
        recordType: 'transporter',
        recordId: id,
        action: 'create',
        newValue: transporter,
        operatorName: body.operatorName,
        reason: `Registered transporter ${body.transporterName} (status: ${body.authorisationStatus})`,
      });
      res.status(201).json({ transporter });
    })
  );

  router.put(
    '/transporters/:id',
    apiHandler((req, res) => {
      const id = parseIntParam(req.params.id, 0);
      const existing = db.prepare('SELECT * FROM transporters WHERE id = ?').get(id) as Record<string, any> | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Transporter not found' });
        return;
      }
      const rawBody = (req.body || {}) as Record<string, unknown>;
      const body = validateBody(
        z.object({
          registrationNo: z.string().nullable().optional(),
          authorisationStatus: z.enum(['verified', 'pending_verification', 'expired', 'suspended', 'invalid']).optional(),
          issueDate: optionalDateSchema,
          expiryDate: optionalDateSchema,
          validityDate: optionalDateSchema,
          contactInfo: z.string().nullable().optional(),
          operatorName: z.string().min(2).default('Environmental Compliance Officer'),
          reason: z.string().min(3).default('Updated transporter authorisation record'),
        }),
        rawBody
      );
      const nextIssue = 'issueDate' in rawBody ? body.issueDate ?? null : existing.issue_date ?? null;
      const nextExpiry =
        'expiryDate' in rawBody || 'validityDate' in rawBody
          ? body.expiryDate ?? body.validityDate ?? null
          : existing.expiry_date ?? existing.validity_date ?? null;
      if (nextIssue && nextExpiry && nextExpiry < nextIssue) {
        res.status(400).json({ error: 'Transporter authorisation expiry date cannot precede issue date.' });
        return;
      }
      db.prepare(
        `UPDATE transporters SET
          registration_no = COALESCE(?, registration_no),
          authorisation_status = COALESCE(?, authorisation_status),
          issue_date = ?,
          expiry_date = ?,
          validity_date = ?,
          contact_info = COALESCE(?, contact_info)
         WHERE id = ?`
      ).run(
        body.registrationNo ?? null,
        body.authorisationStatus ?? null,
        nextIssue,
        nextExpiry,
        nextExpiry,
        body.contactInfo ?? null,
        id
      );
      const updated = db.prepare('SELECT * FROM transporters WHERE id = ?').get(id);
      writeAuditLog(db, {
        recordType: 'transporter',
        recordId: id,
        action: 'update',
        previousValue: existing,
        newValue: updated,
        operatorName: body.operatorName,
        reason: body.reason,
      });
      res.json({ transporter: updated });
    })
  );

  router.get(
    '/destinations',
    apiHandler((req, res) => {
      const plantId = parseIntParam(req.query.plantId as string | undefined, 1);
      res.json({
        destinations: db.prepare('SELECT * FROM disposal_destinations WHERE plant_id = ? ORDER BY id ASC').all(plantId),
      });
    })
  );

  router.post(
    '/destinations',
    apiHandler((req, res) => {
      const schema = z.object({
        plantId: z.number().int().positive(),
        destinationName: z.string().min(2),
        facilityType: z.enum(['TSDF', 'Co-processing', 'Composting', 'Authorised_Recycler', 'Other']),
        authorisationNo: z.string().nullable().optional(),
        authorisationStatus: z
          .enum(['verified', 'pending_verification', 'expired', 'suspended', 'invalid'])
          .default('pending_verification'),
        issueDate: optionalDateSchema,
        expiryDate: optionalDateSchema,
        validityDate: optionalDateSchema,
        address: z.string().nullable().optional(),
        operatorName: z.string().default('Environmental Compliance Officer'),
      });
      const body = validateBody(schema, req.body);
      assertPlantExists(db, body.plantId);
      const resolvedExpiry = body.expiryDate ?? body.validityDate ?? null;
      if (body.issueDate && resolvedExpiry && resolvedExpiry < body.issueDate) {
        res.status(400).json({ error: 'Destination facility authorisation expiry date cannot precede issue date.' });
        return;
      }
      const ins = db
        .prepare(
          `INSERT INTO disposal_destinations (
            plant_id, destination_name, facility_type, authorisation_no, authorisation_status,
            issue_date, expiry_date, validity_date, address, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          body.plantId,
          body.destinationName,
          body.facilityType,
          body.authorisationNo ?? null,
          body.authorisationStatus,
          body.issueDate ?? null,
          resolvedExpiry,
          resolvedExpiry,
          body.address ?? null,
          new Date().toISOString()
        );
      const id = Number(ins.lastInsertRowid);
      const destination = db.prepare('SELECT * FROM disposal_destinations WHERE id = ?').get(id);
      writeAuditLog(db, {
        recordType: 'disposal_destination',
        recordId: id,
        action: 'create',
        newValue: destination,
        operatorName: body.operatorName,
        reason: `Registered disposal destination ${body.destinationName} (status: ${body.authorisationStatus})`,
      });
      res.status(201).json({ destination });
    })
  );

  router.put(
    '/destinations/:id',
    apiHandler((req, res) => {
      const id = parseIntParam(req.params.id, 0);
      const existing = db.prepare('SELECT * FROM disposal_destinations WHERE id = ?').get(id) as
        | Record<string, any>
        | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Disposal destination not found' });
        return;
      }
      const rawBody = (req.body || {}) as Record<string, unknown>;
      const body = validateBody(
        z.object({
          authorisationNo: z.string().nullable().optional(),
          authorisationStatus: z.enum(['verified', 'pending_verification', 'expired', 'suspended', 'invalid']).optional(),
          issueDate: optionalDateSchema,
          expiryDate: optionalDateSchema,
          validityDate: optionalDateSchema,
          address: z.string().nullable().optional(),
          operatorName: z.string().min(2).default('Environmental Compliance Officer'),
          reason: z.string().min(3).default('Updated disposal destination authorisation record'),
        }),
        rawBody
      );
      const nextIssue = 'issueDate' in rawBody ? body.issueDate ?? null : existing.issue_date ?? null;
      const nextExpiry =
        'expiryDate' in rawBody || 'validityDate' in rawBody
          ? body.expiryDate ?? body.validityDate ?? null
          : existing.expiry_date ?? existing.validity_date ?? null;
      if (nextIssue && nextExpiry && nextExpiry < nextIssue) {
        res.status(400).json({ error: 'Destination facility authorisation expiry date cannot precede issue date.' });
        return;
      }
      db.prepare(
        `UPDATE disposal_destinations SET
          authorisation_no = COALESCE(?, authorisation_no),
          authorisation_status = COALESCE(?, authorisation_status),
          issue_date = ?,
          expiry_date = ?,
          validity_date = ?,
          address = COALESCE(?, address)
         WHERE id = ?`
      ).run(
        body.authorisationNo ?? null,
        body.authorisationStatus ?? null,
        nextIssue,
        nextExpiry,
        nextExpiry,
        body.address ?? null,
        id
      );
      const updated = db.prepare('SELECT * FROM disposal_destinations WHERE id = ?').get(id);
      writeAuditLog(db, {
        recordType: 'disposal_destination',
        recordId: id,
        action: 'update',
        previousValue: existing,
        newValue: updated,
        operatorName: body.operatorName,
        reason: body.reason,
      });
      res.json({ destination: updated });
    })
  );

  function evaluateDispatchEvidenceCompleteness(dispatchId: number, closureDateOverride?: string | null) {
    const dispatch = db
      .prepare(
        `SELECT d.*, wc.classification_status, dd.facility_type,
                dd.authorisation_status as destination_auth_status,
                dd.issue_date as destination_issue_date,
                dd.expiry_date as destination_expiry_date,
                dd.validity_date as destination_validity_date,
                t.authorisation_status as transporter_auth_status,
                t.issue_date as transporter_issue_date,
                t.expiry_date as transporter_expiry_date,
                t.validity_date as transporter_validity_date
         FROM dispatches d
         LEFT JOIN waste_classifications wc ON wc.id = d.waste_classification_id
         LEFT JOIN disposal_destinations dd ON dd.id = d.destination_id
         LEFT JOIN transporters t ON t.id = d.transporter_id
         WHERE d.id = ?`
      )
      .get(dispatchId) as Record<string, any> | undefined;
    if (!dispatch) {
      throw new Error(`Dispatch ${dispatchId} not found`);
    }

    const classificationStatus = String(dispatch.classification_status || 'pending_laboratory_evidence');
    const route = String(dispatch.facility_type || 'Other');

    const rules = db
      .prepare(
        `SELECT * FROM disposal_evidence_requirements
         WHERE plant_id = ? AND is_active = 1
         ORDER BY
           CASE WHEN waste_classification_status = ? THEN 0 WHEN waste_classification_status = 'any' THEN 1 ELSE 2 END,
           CASE WHEN disposal_route = ? THEN 0 WHEN disposal_route = 'any' THEN 1 ELSE 2 END,
           id ASC`
      )
      .all(dispatch.plant_id, classificationStatus, route) as Array<Record<string, any>>;

    const matchedRule =
      rules.find(
        (r) =>
          (r.waste_classification_status === classificationStatus || r.waste_classification_status === 'any') &&
          (r.disposal_route === route || r.disposal_route === 'any')
      ) || null;

    let requiredEvidenceTypes: string[] = ['receipt_weighment', 'disposal_certificate'];
    if (matchedRule) {
      try {
        const parsed = JSON.parse(matchedRule.required_evidence_types_json);
        if (Array.isArray(parsed) && parsed.length > 0) requiredEvidenceTypes = parsed;
      } catch {
        requiredEvidenceTypes = ['receipt_weighment', 'disposal_certificate'];
      }
    }

    // Enforce Form 10 only when an APPLICABLE plant-specific regulatory rule matching this waste/route requires it
    const requiresForm10ByPlantRule = (() => {
      try {
        const rows = db
          .prepare(
            `SELECT requires_form_10, waste_classification_id, disposal_route
             FROM regulatory_applicability_rules
             WHERE plant_id = ? AND applicability_status = 'applicable' AND requires_form_10 = 1`
          )
          .all(dispatch.plant_id) as Array<{
            requires_form_10: number;
            waste_classification_id: number | null;
            disposal_route: string | null;
          }>;
        return rows.some((r) => {
          const classMatches =
            r.waste_classification_id == null ||
            (dispatch.waste_classification_id != null &&
              Number(r.waste_classification_id) === Number(dispatch.waste_classification_id));
          const routeMatches = !r.disposal_route || r.disposal_route === 'any' || r.disposal_route === route;
          return classMatches && routeMatches;
        });
      } catch {
        return false;
      }
    })();
    if (requiresForm10ByPlantRule && !requiredEvidenceTypes.includes('form_10_manifest')) {
      requiredEvidenceTypes = [...requiredEvidenceTypes, 'form_10_manifest'];
    }

    const evidenceRows = db
      .prepare(
        `SELECT de.*, a.id as attachment_record_id
         FROM disposal_evidence de
         LEFT JOIN attachments a ON a.id = de.attachment_id
         WHERE de.dispatch_id = ?
         ORDER BY de.id DESC`
      )
      .all(dispatchId) as Array<Record<string, any>>;

    const missingItems: string[] = [];
    const checklist = requiredEvidenceTypes.map((evType) => {
      const matches = evidenceRows.filter((e) => e.evidence_type === evType && Number(e.dispatch_id) === Number(dispatchId));
      const verifiedMatch = matches.find(
        (e) =>
          e.verification_status === 'verified' &&
          Boolean(e.verified_by && String(e.verified_by).trim().length >= 2) &&
          Boolean(e.verified_at && String(e.verified_at).trim().length >= 4) &&
          (e.attachment_record_id != null ||
            Boolean(e.document_ref && String(e.document_ref).trim().length >= 2) ||
            Boolean(e.certificate_no && String(e.certificate_no).trim().length >= 2))
      );
      const anyMatch = verifiedMatch || matches[0] || null;
      const hasDocument = Boolean(
        anyMatch &&
          (anyMatch.attachment_record_id != null ||
            Boolean(anyMatch.document_ref && String(anyMatch.document_ref).trim().length >= 2) ||
            Boolean(anyMatch.certificate_no && String(anyMatch.certificate_no).trim().length >= 2))
      );

      let missingReason: string | null = null;
      if (!anyMatch) {
        missingReason = `Mandatory document "${evType}" not submitted for dispatch #${dispatch.dispatch_code}`;
      } else if (!hasDocument) {
        missingReason = `Mandatory document "${evType}" lacks an uploaded attachment or certificate/document reference`;
      } else if (anyMatch.verification_status !== 'verified') {
        missingReason = `Mandatory document "${evType}" is "${anyMatch.verification_status}" — requires verification`;
      } else if (!anyMatch.verified_by || !anyMatch.verified_at) {
        missingReason = `Mandatory document "${evType}" is missing verifier name or verification date`;
      }

      if (missingReason) {
        missingItems.push(missingReason);
      }

      return {
        evidenceType: evType,
        present: Boolean(anyMatch),
        hasDocument,
        verified: Boolean(verifiedMatch),
        verifiedBy: verifiedMatch?.verified_by ?? anyMatch?.verified_by ?? null,
        verifiedAt: verifiedMatch?.verified_at ?? anyMatch?.verified_at ?? null,
        evidenceId: anyMatch ? Number(anyMatch.id) : null,
        certificateNo: anyMatch?.certificate_no ?? null,
        missingReason,
      };
    });

    const discrepancyResolved =
      dispatch.quantity_received != null && dispatch.closure_status !== 'discrepancy_review';
    if (dispatch.quantity_received == null) {
      missingItems.push('Destination received quantity not yet recorded');
    } else if (dispatch.closure_status === 'discrepancy_review') {
      missingItems.push('Quantity discrepancy is unresolved (status: discrepancy_review)');
    }

    const checkClosureDate =
      closureDateOverride ||
      (dispatch.closure_status === 'closed' && dispatch.updated_at
        ? String(dispatch.updated_at).slice(0, 10)
        : new Date().toISOString().slice(0, 10));

    const requireTransporter =
      Boolean(matchedRule?.require_verified_transporter) || classificationStatus === 'verified_hazardous';
    const transporterEval =
      dispatch.transporter_id != null
        ? evaluateAuthorisationValidity({
            entityLabel: 'Transporter',
            authorisationStatus: dispatch.transporter_auth_status,
            issueDate: dispatch.transporter_issue_date,
            expiryDate: dispatch.transporter_expiry_date,
            validityDate: dispatch.transporter_validity_date,
            dispatchDate: dispatch.dispatch_date,
            closureDate: checkClosureDate,
          })
        : {
            valid: !requireTransporter,
            reasons: requireTransporter
              ? ['Verified transporter authorisation required for this waste classification/route (no transporter assigned)']
              : [],
            effectiveExpiry: null,
          };
    const transporterAuthorisationOk = transporterEval.valid && (!requireTransporter || dispatch.transporter_id != null);
    if (!transporterAuthorisationOk) {
      for (const reason of transporterEval.reasons) {
        missingItems.push(reason);
      }
    }

    const requireDestination =
      matchedRule ? Boolean(matchedRule.require_verified_destination) || classificationStatus === 'verified_hazardous' : true;
    const destinationEval =
      dispatch.destination_id != null
        ? evaluateAuthorisationValidity({
            entityLabel: 'Destination facility',
            authorisationStatus: dispatch.destination_auth_status,
            issueDate: dispatch.destination_issue_date,
            expiryDate: dispatch.destination_expiry_date,
            validityDate: dispatch.destination_validity_date,
            dispatchDate: dispatch.dispatch_date,
            closureDate: checkClosureDate,
          })
        : {
            valid: !requireDestination,
            reasons: requireDestination
              ? ['Verified destination facility authorisation required before closure (no destination assigned)']
              : [],
            effectiveExpiry: null,
          };
    const destinationAuthorisationOk = destinationEval.valid && (!requireDestination || dispatch.destination_id != null);
    if (!destinationAuthorisationOk) {
      for (const reason of destinationEval.reasons) {
        missingItems.push(reason);
      }
    }

    return {
      ruleCode: matchedRule?.rule_code || 'FALLBACK-DEFAULT',
      ruleName: matchedRule?.rule_name || 'Standard Disposal Evidence Checklist',
      legalRequirementRef: matchedRule?.legal_requirement_ref || 'Plant KSPCB Consent & Disposal Traceability',
      plantAuthorisationRef: matchedRule?.plant_authorisation_ref || null,
      destinationRequirementNote: matchedRule?.destination_requirement_note || null,
      requiredEvidenceTypes,
      checklist,
      missingItems,
      discrepancyResolved,
      transporterAuthorisationOk,
      destinationAuthorisationOk,
      transporterAuthorisationReasons: transporterEval.reasons,
      destinationAuthorisationReasons: destinationEval.reasons,
      closureDateChecked: checkClosureDate,
      readyToClose: missingItems.length === 0,
    };
  }

  router.get(
    '/disposal-evidence-requirements',
    apiHandler((req, res) => {
      const plantId = parseIntParam(req.query.plantId as string | undefined, 1);
      const requirements = db
        .prepare('SELECT * FROM disposal_evidence_requirements WHERE plant_id = ? ORDER BY id ASC')
        .all(plantId);
      res.json({ requirements });
    })
  );

  router.put(
    '/disposal-evidence-requirements',
    apiHandler((req, res) => {
      const schema = z.object({
        plantId: z.number().int().positive(),
        ruleCode: z.string().min(2).max(60),
        ruleName: z.string().min(3).max(160),
        wasteClassificationStatus: z
          .enum(['any', 'verified_hazardous', 'verified_non_hazardous', 'pending_laboratory_evidence', 'pending_legal_review'])
          .default('any'),
        disposalRoute: z.enum(['any', 'TSDF', 'Co-processing', 'Composting', 'Authorised_Recycler', 'Other']).default('any'),
        legalRequirementRef: z.string().min(2),
        plantAuthorisationRef: z.string().nullable().optional(),
        destinationRequirementNote: z.string().nullable().optional(),
        requiredEvidenceTypes: z
          .array(z.enum(['receipt_weighment', 'form_10_manifest', 'disposal_certificate', 'utilisation_certificate']))
          .min(1),
        requireVerifiedTransporter: z.boolean().default(false),
        requireVerifiedDestination: z.boolean().default(true),
        configuredBy: z.string().min(2).default('Environmental Compliance Officer'),
      });
      const body = validateBody(schema, req.body);
      assertPlantExists(db, body.plantId);
      const now = new Date().toISOString();
      db.prepare(
        `INSERT INTO disposal_evidence_requirements (
          plant_id, rule_code, rule_name, waste_classification_status, disposal_route,
          legal_requirement_ref, plant_authorisation_ref, destination_requirement_note,
          required_evidence_types_json, require_verified_transporter, require_verified_destination,
          require_attachment_or_doc_ref, is_active, configured_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?, ?)
        ON CONFLICT(plant_id, rule_code) DO UPDATE SET
          rule_name = excluded.rule_name,
          waste_classification_status = excluded.waste_classification_status,
          disposal_route = excluded.disposal_route,
          legal_requirement_ref = excluded.legal_requirement_ref,
          plant_authorisation_ref = excluded.plant_authorisation_ref,
          destination_requirement_note = excluded.destination_requirement_note,
          required_evidence_types_json = excluded.required_evidence_types_json,
          require_verified_transporter = excluded.require_verified_transporter,
          require_verified_destination = excluded.require_verified_destination,
          configured_by = excluded.configured_by,
          updated_at = excluded.updated_at`
      ).run(
        body.plantId,
        body.ruleCode,
        body.ruleName,
        body.wasteClassificationStatus,
        body.disposalRoute,
        body.legalRequirementRef,
        body.plantAuthorisationRef ?? null,
        body.destinationRequirementNote ?? null,
        JSON.stringify(body.requiredEvidenceTypes),
        body.requireVerifiedTransporter ? 1 : 0,
        body.requireVerifiedDestination ? 1 : 0,
        body.configuredBy,
        now,
        now
      );
      const saved = db
        .prepare('SELECT * FROM disposal_evidence_requirements WHERE plant_id = ? AND rule_code = ?')
        .get(body.plantId, body.ruleCode) as Record<string, any>;
      writeAuditLog(db, {
        recordType: 'disposal_evidence_requirement',
        recordId: Number(saved.id),
        action: 'upsert',
        newValue: saved,
        operatorName: body.configuredBy,
        reason: `Configured disposal evidence requirement (${body.ruleCode})`,
      });
      res.json({ requirement: saved });
    })
  );

  router.get(
    '/dispatches',
    apiHandler((req, res) => {
      const plantId = parseIntParam(req.query.plantId as string | undefined, 1);
      const dispatchesRaw = db
        .prepare(
          `SELECT d.*, t.transporter_name, t.authorisation_status as transporter_auth_status,
                  dd.destination_name, dd.facility_type, dd.authorisation_status as destination_auth_status,
                  hb.batch_code, sl.storage_name, wc.classification_status
           FROM dispatches d
           LEFT JOIN transporters t ON t.id = d.transporter_id
           LEFT JOIN disposal_destinations dd ON dd.id = d.destination_id
           LEFT JOIN handling_batches hb ON hb.id = d.batch_id
           LEFT JOIN storage_locations sl ON sl.id = d.storage_id
           LEFT JOIN waste_classifications wc ON wc.id = d.waste_classification_id
           WHERE d.plant_id = ?
           ORDER BY d.dispatch_date DESC, d.id DESC`
        )
        .all(plantId) as Array<Record<string, any>>;
      const dispatches = dispatchesRaw.map((d) => ({
        ...d,
        evidenceCompleteness: evaluateDispatchEvidenceCompleteness(Number(d.id)),
      }));
      const evidence = db
        .prepare(
          `SELECT de.*, a.original_filename
           FROM disposal_evidence de
           JOIN dispatches d ON d.id = de.dispatch_id
           LEFT JOIN attachments a ON a.id = de.attachment_id
           WHERE d.plant_id = ?
           ORDER BY de.issue_date DESC, de.id DESC`
        )
        .all(plantId);
      const statusHistory = db
        .prepare(
          `SELECT dsh.*, d.dispatch_code
           FROM dispatch_status_history dsh
           JOIN dispatches d ON d.id = dsh.dispatch_id
           WHERE d.plant_id = ?
           ORDER BY dsh.id DESC`
        )
        .all(plantId);
      const evidenceRequirements = db
        .prepare('SELECT * FROM disposal_evidence_requirements WHERE plant_id = ? AND is_active = 1 ORDER BY id ASC')
        .all(plantId);
      res.json({ dispatches, evidence, statusHistory, evidenceRequirements });
    })
  );

  router.post(
    '/dispatches',
    apiHandler((req, res) => {
      const body = validateBody(dispatchSchema, req.body);
      assertPlantExists(db, body.plantId);
      assertSamePlant(db, 'handling_batches', body.batchId, body.plantId, 'Handling batch');
      assertSamePlant(db, 'storage_locations', body.storageId, body.plantId, 'Storage location');
      assertSamePlant(db, 'waste_classifications', body.wasteClassificationId, body.plantId, 'Waste classification');
      assertSamePlant(db, 'transporters', body.transporterId, body.plantId, 'Transporter');
      assertSamePlant(db, 'disposal_destinations', body.destinationId, body.plantId, 'Destination facility');

      const tolSetting = db
        .prepare("SELECT value FROM app_settings WHERE key = 'dispatch_weight_tolerance_pct'")
        .get() as { value: string } | undefined;
      const defaultTolPct = tolSetting ? Number(tolSetting.value) || 1.0 : 1.0;

      const code = body.dispatchCode || `DSP-${body.dispatchDate.replace(/-/g, '')}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
      const now = new Date().toISOString();

      db.exec('BEGIN TRANSACTION;');
      try {
        const ins = db
          .prepare(
            `INSERT INTO dispatches (
              plant_id, dispatch_code, batch_id, storage_id, waste_classification_id,
              quantity_dispatched, unit, dispatch_date, transporter_id, vehicle_number,
              transport_doc_ref, manifest_ref, destination_id, discrepancy_tolerance_pct,
              closure_status, notes, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'in_transit', ?, ?, ?)`
          )
          .run(
            body.plantId,
            code,
            body.batchId ?? null,
            body.storageId ?? null,
            body.wasteClassificationId ?? null,
            body.quantityDispatched,
            body.unit,
            body.dispatchDate,
            body.transporterId ?? null,
            body.vehicleNumber,
            body.transportDocRef,
            body.manifestRef ?? null,
            body.destinationId ?? null,
            body.discrepancyTolerancePct ?? defaultTolPct,
            body.notes ?? null,
            now,
            now
          );
        const id = Number(ins.lastInsertRowid);
        recordDispatchHistory(db, {
          dispatchId: id,
          fromStatus: null,
          toStatus: 'in_transit',
          changedBy: body.operatorName,
          reason: 'Created dispatch manifest; awaiting destination receipt',
        });
        const dispatch = db.prepare('SELECT * FROM dispatches WHERE id = ?').get(id);
        writeAuditLog(db, {
          recordType: 'dispatch',
          recordId: id,
          action: 'create',
          newValue: dispatch,
          operatorName: body.operatorName,
          reason: 'Created waste dispatch record (in_transit)',
          relatedDispatchId: id,
          relatedBatchId: body.batchId ?? null,
        });
        db.exec('COMMIT;');
        res.status(201).json({ dispatch });
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }
    })
  );

  router.put(
    '/dispatches/:id/receive',
    apiHandler((req, res) => {
      const id = parseIntParam(req.params.id, 0);
      const existing = db.prepare('SELECT * FROM dispatches WHERE id = ?').get(id) as Record<string, any> | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Dispatch not found' });
        return;
      }
      const body = validateBody(
        z.object({
          receivingDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          quantityReceived: z.number().nonnegative(),
          operatorName: z.string().min(2).default('Destination Receiver'),
        }),
        req.body
      );
      const dispatched = Number(existing.quantity_dispatched);
      const diff = roundDecimal(dispatched - body.quantityReceived, 3);
      const pctDiff = dispatched > 0 ? roundDecimal((Math.abs(diff) / dispatched) * 100, 3) : 0;
      const tolerancePct = Number(existing.discrepancy_tolerance_pct ?? 1.0);
      const nextStatus = pctDiff > tolerancePct ? 'discrepancy_review' : 'received';
      const now = new Date().toISOString();

      db.exec('BEGIN TRANSACTION;');
      try {
        db.prepare(
          `UPDATE dispatches SET
            receiving_date = ?, quantity_received = ?, quantity_difference = ?, closure_status = ?, updated_at = ?
           WHERE id = ?`
        ).run(body.receivingDate, body.quantityReceived, diff, nextStatus, now, id);

        recordDispatchHistory(db, {
          dispatchId: id,
          fromStatus: existing.closure_status,
          toStatus: nextStatus,
          changedBy: body.operatorName,
          reason:
            nextStatus === 'discrepancy_review'
              ? `Weight discrepancy ${pctDiff}% exceeds tolerance ${tolerancePct}% (dispatched ${dispatched}, received ${body.quantityReceived})`
              : `Received within tolerance (${pctDiff}% <= ${tolerancePct}%)`,
        });

        const updated = db.prepare('SELECT * FROM dispatches WHERE id = ?').get(id);
        writeAuditLog(db, {
          recordType: 'dispatch',
          recordId: id,
          action: 'receive',
          previousValue: existing,
          newValue: updated,
          operatorName: body.operatorName,
          reason: `Recorded destination receipt (${nextStatus})`,
          relatedDispatchId: id,
        });
        db.exec('COMMIT;');
        res.json({ dispatch: updated });
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }
    })
  );

  router.put(
    '/dispatches/:id/resolve-discrepancy',
    apiHandler((req, res) => {
      const id = parseIntParam(req.params.id, 0);
      const existing = db.prepare('SELECT * FROM dispatches WHERE id = ?').get(id) as Record<string, any> | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Dispatch not found' });
        return;
      }
      if (existing.closure_status !== 'discrepancy_review') {
        res.status(400).json({ error: 'Only dispatches in discrepancy_review status can undergo discrepancy resolution.' });
        return;
      }
      const body = validateBody(
        z.object({
          resolutionReason: z.string().min(5),
          resolvedBy: z.string().min(2).default('Environmental Compliance Officer'),
        }),
        req.body
      );
      const now = new Date().toISOString();

      db.exec('BEGIN TRANSACTION;');
      try {
        db.prepare(
          `UPDATE dispatches SET
            discrepancy_resolution_reason = ?, discrepancy_resolved_by = ?, discrepancy_resolved_at = ?,
            closure_status = 'discrepancy_resolved', updated_at = ?
           WHERE id = ?`
        ).run(body.resolutionReason, body.resolvedBy, now, now, id);

        recordDispatchHistory(db, {
          dispatchId: id,
          fromStatus: existing.closure_status,
          toStatus: 'discrepancy_resolved',
          changedBy: body.resolvedBy,
          reason: body.resolutionReason,
        });

        const updated = db.prepare('SELECT * FROM dispatches WHERE id = ?').get(id);
        writeAuditLog(db, {
          recordType: 'dispatch',
          recordId: id,
          action: 'resolve_discrepancy',
          previousValue: existing,
          newValue: updated,
          operatorName: body.resolvedBy,
          reason: body.resolutionReason,
          relatedDispatchId: id,
        });
        db.exec('COMMIT;');
        res.json({ dispatch: updated });
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }
    })
  );

  router.post(
    '/disposal-evidence',
    apiHandler((req, res) => {
      const schema = z.object({
        dispatchId: z.number().int().positive(),
        evidenceType: z.enum(['receipt_weighment', 'form_10_manifest', 'disposal_certificate', 'utilisation_certificate']),
        certificateNo: z.string().min(2),
        issueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        verifiedBy: z.string().nullable().optional(),
        attachmentId: z.number().int().positive().nullable().optional(),
        documentRef: z.string().nullable().optional(),
        notes: z.string().nullable().optional(),
      });
      const body = validateBody(schema, req.body);
      const dispatch = db.prepare('SELECT * FROM dispatches WHERE id = ?').get(body.dispatchId) as Record<string, any> | undefined;
      if (!dispatch) {
        res.status(404).json({ error: 'Dispatch not found' });
        return;
      }
      if (dispatch.quantity_received == null) {
        res.status(400).json({ error: 'Cannot submit disposal closure evidence without recording destination received quantity first.' });
        return;
      }
      if (dispatch.closure_status === 'discrepancy_review') {
        res.status(400).json({
          error: 'Dispatch has an unresolved quantity discrepancy (discrepancy_review). Resolve discrepancy before submitting final closure evidence.',
        });
        return;
      }
      if (body.attachmentId != null) {
        assertSamePlant(db, 'attachments', body.attachmentId, dispatch.plant_id, 'Evidence attachment');
      }

      const now = new Date().toISOString();
      db.exec('BEGIN TRANSACTION;');
      try {
        const ins = db
          .prepare(
            `INSERT INTO disposal_evidence (
              dispatch_id, evidence_type, certificate_no, issue_date, verified_by,
              attachment_id, document_ref, verification_status, notes, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 'submitted', ?, ?)`
          )
          .run(
            body.dispatchId,
            body.evidenceType,
            body.certificateNo,
            body.issueDate,
            body.verifiedBy ?? null,
            body.attachmentId ?? null,
            body.documentRef ?? null,
            body.notes ?? null,
            now
          );

        // Transition strictly to evidence_submitted — NEVER directly to closed without verification!
        if (['received', 'discrepancy_resolved'].includes(dispatch.closure_status)) {
          db.prepare('UPDATE dispatches SET closure_status = ?, updated_at = ? WHERE id = ?').run(
            'evidence_submitted',
            now,
            body.dispatchId
          );
          recordDispatchHistory(db, {
            dispatchId: body.dispatchId,
            fromStatus: dispatch.closure_status,
            toStatus: 'evidence_submitted',
            changedBy: body.verifiedBy || 'ETP Dispatch Officer',
            reason: `Submitted ${body.evidenceType} (${body.certificateNo}); awaiting compliance verification`,
          });
        }

        const evidenceRow = db.prepare('SELECT * FROM disposal_evidence WHERE id = ?').get(Number(ins.lastInsertRowid));
        const completeness = evaluateDispatchEvidenceCompleteness(body.dispatchId);
        writeAuditLog(db, {
          recordType: 'disposal_evidence',
          recordId: Number(ins.lastInsertRowid),
          action: 'submit',
          newValue: evidenceRow,
          operatorName: body.verifiedBy || 'ETP Dispatch Officer',
          reason: `Submitted ${body.evidenceType} (${body.certificateNo})`,
          relatedDispatchId: body.dispatchId,
        });
        db.exec('COMMIT;');
        res.status(201).json({
          evidence: evidenceRow,
          dispatch: {
            ...(db.prepare('SELECT * FROM dispatches WHERE id = ?').get(body.dispatchId) as Record<string, any>),
            evidenceCompleteness: completeness,
          },
        });
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }
    })
  );

  router.put(
    '/disposal-evidence/:id/verify',
    apiHandler((req, res) => {
      const id = parseIntParam(req.params.id, 0);
      const evidence = db.prepare('SELECT * FROM disposal_evidence WHERE id = ?').get(id) as Record<string, any> | undefined;
      if (!evidence) {
        res.status(404).json({ error: 'Disposal evidence record not found' });
        return;
      }
      const dispatch = db.prepare('SELECT * FROM dispatches WHERE id = ?').get(evidence.dispatch_id) as Record<string, any>;
      const body = validateBody(
        z.object({
          verifiedBy: z.string().min(2),
          verificationNotes: z.string().nullable().optional(),
          closureDate: optionalDateSchema,
        }),
        req.body
      );

      if (dispatch.closure_status === 'discrepancy_review') {
        const msg = 'Cannot verify closure while dispatch quantity discrepancy is unresolved.';
        db.exec('BEGIN TRANSACTION;');
        try {
          recordBlockedClosure(db, { dispatch, actor: body.verifiedBy, reasons: [msg], closureDate: body.closureDate ?? undefined });
          db.exec('COMMIT;');
        } catch (err) {
          db.exec('ROLLBACK;');
          throw err;
        }
        res.status(400).json({ error: msg });
        return;
      }
      if (dispatch.quantity_received == null) {
        const msg = 'Cannot verify closure before destination receiving quantity is recorded.';
        db.exec('BEGIN TRANSACTION;');
        try {
          recordBlockedClosure(db, { dispatch, actor: body.verifiedBy, reasons: [msg], closureDate: body.closureDate ?? undefined });
          db.exec('COMMIT;');
        } catch (err) {
          db.exec('ROLLBACK;');
          throw err;
        }
        res.status(400).json({ error: msg });
        return;
      }

      const now = new Date().toISOString();
      db.exec('BEGIN TRANSACTION;');
      try {
        db.prepare(
          `UPDATE disposal_evidence SET
            verification_status = 'verified', verified_by = ?, verified_at = ?, verification_notes = COALESCE(?, verification_notes)
           WHERE id = ?`
        ).run(body.verifiedBy, now, body.verificationNotes ?? null, id);

        recordDispatchHistory(db, {
          dispatchId: dispatch.id,
          fromStatus: dispatch.closure_status,
          toStatus:
            dispatch.closure_status === 'received' || dispatch.closure_status === 'discrepancy_resolved'
              ? 'evidence_submitted'
              : dispatch.closure_status,
          changedBy: body.verifiedBy,
          reason: `Verified evidence ${evidence.evidence_type} (${evidence.certificate_no})`,
        });

        const completeness = evaluateDispatchEvidenceCompleteness(Number(dispatch.id), body.closureDate ?? undefined);
        if (completeness.readyToClose) {
          recordDispatchHistory(db, {
            dispatchId: dispatch.id,
            fromStatus: dispatch.closure_status,
            toStatus: 'evidence_verified',
            changedBy: body.verifiedBy,
            reason: `All mandatory disposal evidence items verified (${completeness.requiredEvidenceTypes.join(', ')})`,
          });
          db.prepare('UPDATE dispatches SET closure_status = ?, updated_at = ? WHERE id = ?').run(
            'closed',
            now,
            dispatch.id
          );
          recordDispatchHistory(db, {
            dispatchId: dispatch.id,
            fromStatus: 'evidence_verified',
            toStatus: 'closed',
            changedBy: body.verifiedBy,
            reason: 'All closing preconditions met across complete evidence checklist; dispatch closed.',
          });
        } else {
          if (dispatch.closure_status !== 'evidence_submitted' && dispatch.closure_status !== 'closed') {
            db.prepare('UPDATE dispatches SET closure_status = ?, updated_at = ? WHERE id = ?').run(
              'evidence_submitted',
              now,
              dispatch.id
            );
          }
          if (
            !completeness.transporterAuthorisationOk ||
            !completeness.destinationAuthorisationOk ||
            !completeness.discrepancyResolved ||
            completeness.checklist.every((c) => c.verified)
          ) {
            recordBlockedClosure(db, {
              dispatch: { ...dispatch, closure_status: dispatch.closure_status === 'received' ? 'evidence_submitted' : dispatch.closure_status },
              actor: body.verifiedBy,
              reasons: completeness.missingItems,
              closureDate: body.closureDate ?? undefined,
            });
          }
        }

        const updatedEvidence = db.prepare('SELECT * FROM disposal_evidence WHERE id = ?').get(id);
        const updatedDispatch = db.prepare('SELECT * FROM dispatches WHERE id = ?').get(dispatch.id) as Record<string, any>;
        writeAuditLog(db, {
          recordType: 'disposal_evidence',
          recordId: id,
          action: 'verify',
          previousValue: evidence,
          newValue: { updatedEvidence, completenessReadyToClose: completeness.readyToClose, missingItems: completeness.missingItems },
          operatorName: body.verifiedBy,
          reason: completeness.readyToClose
            ? `Verified disposal evidence (${evidence.evidence_type}) — dispatch closed`
            : `Verified disposal evidence (${evidence.evidence_type}) — dispatch kept open pending: ${completeness.missingItems.join('; ')}`,
          relatedDispatchId: dispatch.id,
        });
        db.exec('COMMIT;');
        res.json({
          evidence: updatedEvidence,
          dispatch: { ...updatedDispatch, evidenceCompleteness: completeness },
          completeness,
          closed: completeness.readyToClose,
        });
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }
    })
  );

  router.post(
    '/dispatches/:id/close',
    apiHandler((req, res) => {
      const id = parseIntParam(req.params.id, 0);
      const dispatch = db.prepare('SELECT * FROM dispatches WHERE id = ?').get(id) as Record<string, any> | undefined;
      if (!dispatch) {
        res.status(404).json({ error: 'Dispatch not found' });
        return;
      }
      const body = validateBody(
        z.object({
          closedBy: z.string().min(2).default('Environmental Compliance Officer'),
          closureDate: optionalDateSchema,
        }),
        req.body || {}
      );
      const completeness = evaluateDispatchEvidenceCompleteness(id, body.closureDate ?? undefined);
      if (!completeness.readyToClose) {
        db.exec('BEGIN TRANSACTION;');
        try {
          recordBlockedClosure(db, {
            dispatch,
            actor: body.closedBy,
            reasons: completeness.missingItems,
            closureDate: body.closureDate ?? undefined,
          });
          db.exec('COMMIT;');
        } catch (err) {
          db.exec('ROLLBACK;');
          throw err;
        }
        res.status(400).json({
          error: `Cannot close dispatch #${dispatch.dispatch_code}: ${completeness.missingItems.join('; ')}`,
          completeness,
        });
        return;
      }
      const now = new Date().toISOString();
      db.exec('BEGIN TRANSACTION;');
      try {
        db.prepare('UPDATE dispatches SET closure_status = ?, updated_at = ? WHERE id = ?').run('closed', now, id);
        recordDispatchHistory(db, {
          dispatchId: id,
          fromStatus: dispatch.closure_status,
          toStatus: 'closed',
          changedBy: body.closedBy,
          reason: 'All mandatory evidence items and authorisations verified; dispatch closed.',
        });
        const updatedDispatch = db.prepare('SELECT * FROM dispatches WHERE id = ?').get(id) as Record<string, any>;
        writeAuditLog(db, {
          recordType: 'dispatch',
          recordId: id,
          action: 'close',
          previousValue: { closure_status: dispatch.closure_status },
          newValue: { closure_status: 'closed', completeness },
          operatorName: body.closedBy,
          reason: 'Closed dispatch after full evidence completeness and authorisation validity check',
          relatedDispatchId: id,
        });
        db.exec('COMMIT;');
        res.json({ dispatch: { ...updatedDispatch, evidenceCompleteness: completeness }, completeness });
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }
    })
  );

  return router;
}
