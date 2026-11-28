export interface DiagnosticThresholdConfig {
  parameterCode: string;
  parameterName: string;
  unit: string;
  lowerLimit: number | null;
  upperLimit: number | null;
  severity: 'info' | 'warning' | 'critical';
  sourceJustification: string;
  streamId?: number | null;
}

export interface DiagnosticFinding {
  ruleId: string;
  stage: 'thickening' | 'dewatering' | 'drying' | 'characterisation' | 'storage';
  severity: 'info' | 'warning' | 'critical';
  title: string;
  observed: string;
  supportingEvidence: string[];
  additionalMeasurementsSuggested: string[];
  possibleCausesToInvestigate: string[];
  correctiveActionStatus: string;
  beforeAfterComparison: string;
  thresholdApplied: string;
  disclaimer: string;
}

export interface DiagnosticInputData {
  thresholds?: DiagnosticThresholdConfig[];
  settlingReadings: Array<{
    sampleDate: string;
    settledVolumeMlPerL: number;
    durationMinutes: number | null;
    testMethod: string | null;
    streamId?: number | null;
    streamName: string;
  }>;
  cakeMoistureReadings: Array<{
    sampleDate: string;
    cakeMoisturePercent: number;
    equipment: string | null;
    pressureBar: number | null;
    streamId?: number | null;
    streamName: string;
  }>;
  dryingSeries: Array<{
    batchCode: string;
    initialMoisturePercent: number | null;
    finalMoisturePercent: number | null;
    durationHours: number | null;
    streamId?: number | null;
  }>;
  latestLabResults: Array<{
    parameterName: string;
    value: number;
    unit: string;
    sampleBasis: string | null;
    sampleDate: string;
  }>;
  storageAlerts: Array<{
    storageName: string;
    issueType: string;
    inspectionDate: string;
  }>;
  correctiveActions?: Array<{
    handlingStage: string;
    actionDescription: string;
    beforeMeasurement: string | null;
    postActionMeasurement: string | null;
    effectivenessStatus: string;
  }>;
}

const DISCLAIMER =
  'Rule-based operational investigation guidance only — not a guaranteed diagnosis, chemical dose prescription, or machine operating setting. Verify with controlled trials and plant engineering review.';

function pickThreshold(
  thresholds: DiagnosticThresholdConfig[],
  parameterCode: string,
  streamId?: number | null
): DiagnosticThresholdConfig | null {
  if (streamId != null) {
    const streamMatch = thresholds.find((t) => t.parameterCode === parameterCode && t.streamId === streamId);
    if (streamMatch) return streamMatch;
  }
  return thresholds.find((t) => t.parameterCode === parameterCode && t.streamId == null) ?? null;
}

function summarizeActions(
  actions: DiagnosticInputData['correctiveActions'],
  stage: string
): { status: string; comparison: string } {
  const matched = (actions || []).filter((a) => a.handlingStage === stage);
  if (matched.length === 0) {
    return {
      status: 'No corrective action logged yet for this stage',
      comparison: 'Before/after comparison pending corrective action and follow-up test',
    };
  }
  const latest = matched[0];
  return {
    status: `${matched.length} action(s) recorded (latest: ${latest.effectivenessStatus})`,
    comparison:
      latest.beforeMeasurement || latest.postActionMeasurement
        ? `${latest.beforeMeasurement || 'Unmeasured'} -> ${latest.postActionMeasurement || 'Pending post-check'}`
        : 'Before/after measurements not yet linked',
  };
}

export function evaluateOperationalDiagnostics(data: DiagnosticInputData): DiagnosticFinding[] {
  const findings: DiagnosticFinding[] = [];
  const thresholds = data.thresholds || [];
  const actions = data.correctiveActions || [];

  // 1. Settling observations lacking confirmed duration or method
  const unconfirmedSettling = data.settlingReadings.filter((r) => !r.durationMinutes || !r.testMethod);
  if (unconfirmedSettling.length > 0) {
    const act = summarizeActions(actions, 'thickening');
    findings.push({
      ruleId: 'THICK_SETTLING_UNCONFIRMED_METHOD',
      stage: 'thickening',
      severity: 'warning',
      title: 'Settling observations lack confirmed test duration or method',
      observed: `${unconfirmedSettling.length} settling reading(s) (up to ${Math.max(...unconfirmedSettling.map((u) => u.settledVolumeMlPerL))} mL/L) recorded without confirmed duration/method.`,
      supportingEvidence: unconfirmedSettling.map(
        (u) => `${u.sampleDate} · ${u.streamName}: ${u.settledVolumeMlPerL} mL/L (duration: ${u.durationMinutes ?? 'unconfirmed'})`
      ),
      additionalMeasurementsSuggested: [
        'Confirm graduated-cylinder test duration (e.g., 30-min settled volume)',
        'Measure concurrent aeration/tank MLSS (mg/L) to derive SVI if applicable',
        'Document supernatant clarity and sludge blanket depth',
      ],
      possibleCausesToInvestigate: [
        'Possible cause to investigate: High biomass concentration vs. true filamentous bulking cannot be separated without MLSS and test duration',
        'Possible cause to investigate: Inconsistent sampling depth or settling cylinder geometry',
      ],
      correctiveActionStatus: act.status,
      beforeAfterComparison: act.comparison,
      thresholdApplied: 'Method completeness check (requires confirmed test duration & method)',
      disclaimer: DISCLAIMER,
    });
  }

  // 2. Settling worsening trend against configured plant/stream threshold (no hardcoded limit)
  const confirmedSettling = data.settlingReadings
    .filter((r) => r.durationMinutes && r.testMethod)
    .sort((a, b) => a.sampleDate.localeCompare(b.sampleDate));

  if (confirmedSettling.length >= 2) {
    const first = confirmedSettling[0];
    const last = confirmedSettling[confirmedSettling.length - 1];
    const settlingThreshold = pickThreshold(thresholds, 'settling_increase_delta', last.streamId ?? first.streamId);
    if (
      settlingThreshold &&
      settlingThreshold.upperLimit != null &&
      first.durationMinutes === last.durationMinutes &&
      last.settledVolumeMlPerL - first.settledVolumeMlPerL >= settlingThreshold.upperLimit
    ) {
      const act = summarizeActions(actions, 'thickening');
      findings.push({
        ruleId: 'THICK_SETTLING_WORSENING_TREND',
        stage: 'thickening',
        severity: settlingThreshold.severity,
        title: 'Settled sludge volume increase exceeds configured alert threshold',
        observed: `Settled volume increased from ${first.settledVolumeMlPerL} mL/L (${first.sampleDate}) to ${last.settledVolumeMlPerL} mL/L (${last.sampleDate}) at ${last.durationMinutes} min (delta >= ${settlingThreshold.upperLimit} ${settlingThreshold.unit}).`,
        supportingEvidence: [
          `${first.sampleDate}: ${first.settledVolumeMlPerL} mL/L`,
          `${last.sampleDate}: ${last.settledVolumeMlPerL} mL/L`,
        ],
        additionalMeasurementsSuggested: [
          'MLSS concentration and calculated SVI',
          'Microscopic floc inspection and dissolved oxygen profile',
          'Oil & grease carryover from upstream DAF/equalisation',
        ],
        possibleCausesToInvestigate: [
          'Possible cause to investigate: Rising solids inventory / insufficient sludge wastage',
          'Possible cause to investigate: Pin-floc or filamentous growth in biological stage',
          'Possible cause to investigate: High oil & grease coating flocs and impeding settling',
        ],
        correctiveActionStatus: act.status,
        beforeAfterComparison: act.comparison,
        thresholdApplied: `>= ${settlingThreshold.upperLimit} ${settlingThreshold.unit} (${settlingThreshold.sourceJustification})`,
        disclaimer: DISCLAIMER,
      });
    }
  }

  // 3. Elevated cake moisture against configured dewatering threshold
  const highMoistureCakes = data.cakeMoistureReadings.filter((c) => {
    const th = pickThreshold(thresholds, 'cake_moisture_high_pct', c.streamId);
    return th && th.upperLimit != null && c.cakeMoisturePercent >= th.upperLimit;
  });
  if (highMoistureCakes.length >= 2) {
    const refTh = pickThreshold(thresholds, 'cake_moisture_high_pct', highMoistureCakes[0].streamId)!;
    const act = summarizeActions(actions, 'dewatering');
    findings.push({
      ruleId: 'DEWAT_HIGH_CAKE_MOISTURE',
      stage: 'dewatering',
      severity: refTh.severity,
      title: `Repeatedly elevated filter-cake moisture (>= ${refTh.upperLimit}${refTh.unit})`,
      observed: `${highMoistureCakes.length} dewaterability/cake records equal or exceed configured moisture limit of ${refTh.upperLimit}${refTh.unit}.`,
      supportingEvidence: highMoistureCakes.map(
        (c) =>
          `${c.sampleDate} · ${c.streamName}: ${c.cakeMoisturePercent}% moisture (${c.equipment || 'equipment unspecified'}, ${c.pressureBar ?? '?'} bar)`
      ),
      additionalMeasurementsSuggested: [
        'Filtrate suspended solids (mg/L) to verify solids capture',
        'Sludge oil & grease and bound-water fraction',
        'Controlled jar-test conditioning comparison under documented laboratory procedure',
      ],
      possibleCausesToInvestigate: [
        'Possible cause to investigate: High lipid/oil & grease content blinding filter media',
        'Possible cause to investigate: Sub-optimal conditioning floc strength (verify via laboratory jar trial)',
        'Possible cause to investigate: Filter-cloth fouling, worn belts, or mechanical cycle/drainage issues',
      ],
      correctiveActionStatus: act.status,
      beforeAfterComparison: act.comparison,
      thresholdApplied: `>= ${refTh.upperLimit}${refTh.unit} (${refTh.sourceJustification})`,
      disclaimer: DISCLAIMER,
    });
  }

  // 4. Stagnant drying performance against configured drying threshold
  const stagnantDrying = data.dryingSeries.filter((d) => {
    if (d.initialMoisturePercent === null || d.finalMoisturePercent === null) return false;
    const th = pickThreshold(thresholds, 'drying_min_drop_pct', d.streamId);
    if (!th || th.lowerLimit == null) return false;
    return d.initialMoisturePercent - d.finalMoisturePercent < th.lowerLimit;
  });
  if (stagnantDrying.length > 0) {
    const refTh = pickThreshold(thresholds, 'drying_min_drop_pct', stagnantDrying[0].streamId)!;
    const act = summarizeActions(actions, 'drying');
    findings.push({
      ruleId: 'DRY_MINIMAL_MOISTURE_DROP',
      stage: 'drying',
      severity: refTh.severity,
      title: `Drying moisture reduction below configured minimum (${refTh.lowerLimit}${refTh.unit})`,
      observed: `${stagnantDrying.length} drying batch stage(s) achieved less than configured ${refTh.lowerLimit}${refTh.unit} moisture reduction.`,
      supportingEvidence: stagnantDrying.map(
        (d) => `Batch ${d.batchCode}: ${d.initialMoisturePercent}% -> ${d.finalMoisturePercent}% over ${d.durationHours ?? '?'} hr`
      ),
      additionalMeasurementsSuggested: [
        'Sludge cake layer thickness and turning log',
        'Ambient humidity / rainfall exposure or exhaust air condition',
        'Bed sand/underdrainage media permeability check',
      ],
      possibleCausesToInvestigate: [
        'Possible cause to investigate: Excessive sludge loading depth on drying bed',
        'Possible cause to investigate: Clogged underdrainage media or high ambient humidity',
        'Possible cause to investigate: Surface crusting sealing moisture inside oily/biological cake',
      ],
      correctiveActionStatus: act.status,
      beforeAfterComparison: act.comparison,
      thresholdApplied: `< ${refTh.lowerLimit}${refTh.unit} moisture drop (${refTh.sourceJustification})`,
      disclaimer: DISCLAIMER,
    });
  }

  // 5. Oil & Grease observation
  const ogResults = data.latestLabResults.filter(
    (r) =>
      r.parameterName.toLowerCase().includes('oil') &&
      r.parameterName.toLowerCase().includes('grease')
  );
  if (ogResults.length > 0) {
    const act = summarizeActions(actions, 'conditioning');
    findings.push({
      ruleId: 'CHAR_OIL_GREASE_REVIEW',
      stage: 'characterisation',
      severity: 'info',
      title: 'Oil & grease measurement recorded — investigate sample basis and DAF skimming impact',
      observed: ogResults.map((r) => `${r.parameterName}: ${r.value} ${r.unit} (${r.sampleBasis || 'basis unspecified'})`).join('; '),
      supportingEvidence: ogResults.map((r) => `${r.sampleDate}: ${r.value} ${r.unit}`),
      additionalMeasurementsSuggested: [
        'Confirm wet-weight vs. dry-weight vs. wastewater basis',
        'Compare upstream DAF float oil content vs. biological sludge',
      ],
      possibleCausesToInvestigate: [
        'Possible cause to investigate: Food-processing lipid load increasing DAF float volume or fouling dewatering cloths',
      ],
      correctiveActionStatus: act.status,
      beforeAfterComparison: act.comparison,
      thresholdApplied: 'Presence of measured Oil & Grease laboratory result',
      disclaimer: DISCLAIMER,
    });
  }

  // 6. Storage inspection hazards
  if (data.storageAlerts.length > 0) {
    const act = summarizeActions(actions, 'storage');
    findings.push({
      ruleId: 'STOR_INSPECTION_DEFECTS',
      stage: 'storage',
      severity: 'critical',
      title: 'Unresolved storage containment or housekeeping observations',
      observed: `${data.storageAlerts.length} open storage inspection issue(s) requiring corrective closure.`,
      supportingEvidence: data.storageAlerts.map((a) => `${a.inspectionDate} · ${a.storageName}: ${a.issueType}`),
      additionalMeasurementsSuggested: [
        'Inspect secondary containment bund, leachate sump, and cover integrity',
        'Photograph post-repair condition and attach closure evidence',
      ],
      possibleCausesToInvestigate: [
        'Possible cause to investigate: Cover damage, leachate drain blockage, or container overfilling',
      ],
      correctiveActionStatus: act.status,
      beforeAfterComparison: act.comparison,
      thresholdApplied: 'Open / unresolved storage inspection status',
      disclaimer: DISCLAIMER,
    });
  }

  return findings;
}
