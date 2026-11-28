export interface ParserStageRef {
  id: number;
  stage_name: string;
  stage_code?: string;
}

export interface ParserStreamRef {
  id: number;
  stream_name: string;
  stream_code?: string;
}

export interface ParserStorageRef {
  id: number;
  storage_name: string;
  storage_code?: string;
}

export interface ParserContext {
  stages: ParserStageRef[];
  streams: ParserStreamRef[];
  storages: ParserStorageRef[];
}

export type AutomationTargetRoute =
  | '/generation'
  | '/characterisation'
  | '/handling'
  | '/volume-reduction'
  | '/inventory'
  | '/compliance'
  | '/disposal';

export interface FieldInstruction {
  fieldId: string;
  label: string;
  value: string | boolean;
  displayValue?: string;
}

export interface ParsedAutomationAction {
  id: string;
  route: AutomationTargetRoute;
  moduleTitle: string;
  actionTitle: string;
  formKind:
    | 'wastewater'
    | 'sludge_event'
    | 'register_sample'
    | 'direct_result'
    | 'raw_moisture'
    | 'raw_settling'
    | 'handling_issue'
    | 'volume_stage'
    | 'inventory_movement'
    | 'consent_condition'
    | 'disposal_dispatch';
  submitButtonId: string;
  fields: FieldInstruction[];
  summary: string;
  dataQualityNote: string;
}

export interface OperatorLogAnalysis {
  detectedDate: string | null;
  actions: ParsedAutomationAction[];
  detectedSummary: string[];
  insufficientData: string[];
}

const MONTH_MAP: Record<string, string> = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
};

function pad2(n: string | number): string {
  return String(n).padStart(2, '0');
}

export function extractDateIso(text: string): string | null {
  // YYYY-MM-DD
  const isoMatch = text.match(/\b(20\d{2})[-/](\d{1,2})[-/](\d{1,2})\b/);
  if (isoMatch) {
    return `${isoMatch[1]}-${pad2(isoMatch[2])}-${pad2(isoMatch[3])}`;
  }
  // DD/MM/YYYY or DD-MM-YYYY
  const dmyMatch = text.match(/\b(\d{1,2})[-/](\d{1,2})[-/](20\d{2})\b/);
  if (dmyMatch) {
    const d = Number(dmyMatch[1]);
    const m = Number(dmyMatch[2]);
    if (d >= 1 && d <= 31 && m >= 1 && m <= 12) {
      return `${dmyMatch[3]}-${pad2(m)}-${pad2(d)}`;
    }
  }
  // 7 Nov 2026 or 07 November 2026
  const namedMatch = text.match(/\b(\d{1,2})\s+([A-Za-z]+)\s+(20\d{2})\b/);
  if (namedMatch) {
    const mon = MONTH_MAP[namedMatch[2].toLowerCase()];
    if (mon) {
      return `${namedMatch[3]}-${mon}-${pad2(namedMatch[1])}`;
    }
  }
  return null;
}

function normalizeUnit(rawUnit: string | undefined): 'L' | 'm3' | 'kL' | 'kg' | 'tonnes' {
  const u = (rawUnit || 'L').toLowerCase().trim();
  if (u === 'm3' || u === 'm³' || u === 'cum') return 'm3';
  if (u === 'kl' || u === 'kld') return 'kL';
  if (u === 'kg' || u === 'kgs') return 'kg';
  if (u === 't' || u === 'tonne' || u === 'tonnes' || u === 'mt') return 'tonnes';
  return 'L';
}

function parseNumeric(raw: string): number {
  return Number(raw.replace(/,/g, '').trim());
}

function findStageId(stages: ParserStageRef[], keywords: string[]): string {
  for (const kw of keywords) {
    const hit = stages.find((s) => s.stage_name.toLowerCase().includes(kw.toLowerCase()));
    if (hit) return String(hit.id);
  }
  return '';
}

function findStreamId(streams: ParserStreamRef[], keywords: string[]): string {
  for (const kw of keywords) {
    const hit = streams.find((s) => s.stream_name.toLowerCase().includes(kw.toLowerCase()));
    if (hit) return String(hit.id);
  }
  return '';
}

function findStorageId(storages: ParserStorageRef[], keywords: string[]): string {
  for (const kw of keywords) {
    const hit = storages.find((s) => s.storage_name.toLowerCase().includes(kw.toLowerCase()));
    if (hit) return String(hit.id);
  }
  return storages[0] ? String(storages[0].id) : '';
}

export function parseOperatorLog(rawText: string, ctx: ParserContext): OperatorLogAnalysis {
  const text = rawText.trim();
  const actions: ParsedAutomationAction[] = [];
  const detectedSummary: string[] = [];
  const insufficientData: string[] = [];

  if (!text) {
    return {
      detectedDate: null,
      actions: [],
      detectedSummary: [],
      insufficientData: ['No operator input text provided. Paste daily log or test readings above.'],
    };
  }

  const detectedDate = extractDateIso(text);
  const effectiveDate = detectedDate || new Date().toISOString().slice(0, 10);
  if (!detectedDate) {
    insufficientData.push(
      `Operating date was not found in message — defaulting to ${effectiveDate} (verify before saving).`
    );
  }

  // ---------------------------------------------------------------------------
  // 1. SLUDGE GENERATION -> DAILY WASTEWATER TREATED & EQ TANK REMAINING
  // ---------------------------------------------------------------------------
  const wwMatch = text.match(
    /(?:total\s+)?(?:effluent|wastewater|ww)\s*(?:treated|flow)?\s*[:=\-–—]*\s*([\d,]+(?:\.\d+)?)\s*(liters|litres|ltrs|ltr|l|m3|m³|kl)\b/i
  );
  const eqMatch = text.match(
    /([\d,]+(?:\.\d+)?)\s*(liters|litres|ltrs|ltr|l|m3|m³|kl)\s*(?:of\s+)?(?:effluent\s+)?(?:left|remaining|in|obs(?:erved)?)\s*(?:in\s+)?(?:the\s+)?(?:equali[sz]ation|eq)\s*tank|(?:equali[sz]ation|eq)\s*tank\s*(?:left|remaining|level|inventory)?\s*[:=\-–—]*\s*([\d,]+(?:\.\d+)?)\s*(liters|litres|ltrs|ltr|l|m3|m³|kl)/i
  );
  const inTssMatch = text.match(/influent\s*tss\s*[:=\-–—]*\s*([\d,]+(?:\.\d+)?)\s*(?:mg\/l|ppm)?/i);
  const outTssMatch = text.match(/effluent\s*tss\s*[:=\-–—]*\s*([\d,]+(?:\.\d+)?)\s*(?:mg\/l|ppm)?/i);
  const wwDensMatch = text.match(/wastewater\s*density\s*[:=\-–—]*\s*([\d,]+(?:\.\d+)?)\s*(?:kg\/m3|kg\/m³)?/i);

  if (wwMatch) {
    const wwQty = parseNumeric(wwMatch[1]);
    const wwUnit = normalizeUnit(wwMatch[2]);
    const eqQtyRaw = eqMatch ? eqMatch[1] || eqMatch[3] : null;
    const eqUnitRaw = eqMatch ? eqMatch[2] || eqMatch[4] : 'L';
    const eqValL =
      eqQtyRaw != null
        ? normalizeUnit(eqUnitRaw) === 'm3' || normalizeUnit(eqUnitRaw) === 'kL'
          ? parseNumeric(eqQtyRaw) * 1000
          : parseNumeric(eqQtyRaw)
        : null;

    const wwFields: FieldInstruction[] = [
      { fieldId: 'ww-date', label: 'Date', value: effectiveDate },
      { fieldId: 'ww-vol', label: 'Wastewater Treated', value: String(wwQty) },
      { fieldId: 'ww-unit', label: 'Wastewater Unit', value: wwUnit },
    ];
    if (inTssMatch) {
      wwFields.push({
        fieldId: 'ww-in-tss',
        label: 'Influent TSS (mg/L)',
        value: String(parseNumeric(inTssMatch[1])),
      });
    }
    if (outTssMatch) {
      wwFields.push({
        fieldId: 'ww-out-tss',
        label: 'Effluent TSS (mg/L)',
        value: String(parseNumeric(outTssMatch[1])),
      });
    }
    if (eqValL != null) {
      wwFields.push({
        fieldId: 'ww-eq',
        label: 'Eq. Tank Remaining (L, obs.)',
        value: String(eqValL),
      });
    }
    if (wwDensMatch) {
      wwFields.push({
        fieldId: 'ww-dens',
        label: 'Wastewater Density (kg/m³)',
        value: String(parseNumeric(wwDensMatch[1])),
      });
    }

    actions.push({
      id: 'act-ww',
      route: '/generation',
      moduleTitle: 'Sludge Generation',
      actionTitle: 'Log Daily Wastewater Treated',
      formKind: 'wastewater',
      submitButtonId: 'ww-submit-btn',
      fields: wwFields,
      summary: `Wastewater Treated: ${wwQty.toLocaleString()} ${wwUnit}${
        eqValL != null ? ` (Eq. Tank remaining obs: ${eqValL.toLocaleString()} L)` : ''
      } on ${effectiveDate}`,
      dataQualityNote: 'Confirmed treated wastewater volume; Eq. Tank level stored separately without subtraction.',
    });
    detectedSummary.push(`Wastewater Treated (${effectiveDate}): ${wwQty.toLocaleString()} ${wwUnit}`);

    if (!inTssMatch || !outTssMatch) {
      insufficientData.push(
        'Influent / Effluent TSS (mg/L) not found in message — TSS mass balance will remain Insufficient data.'
      );
    }
    if (!wwDensMatch) {
      insufficientData.push(
        'Wastewater density (kg/m³) not specified — wet mass intensity will remain Insufficient data unless measured.'
      );
    }
  }

  // ---------------------------------------------------------------------------
  // 2. SLUDGE GENERATION -> SLUDGE EVENTS (DAF / MBR TRANSFER / GENERAL)
  // ---------------------------------------------------------------------------
  const sludgeDensityMatch = text.match(
    /sludge\s*density\s*[:=\-–—]*\s*([\d,]+(?:\.\d+)?)\s*(?:kg\/m3|kg\/m³)?/i
  );
  const sludgeMassMatch = text.match(
    /(?:wet\s+)?sludge\s*mass\s*[:=\-–—]*\s*([\d,]+(?:\.\d+)?)\s*(kg|kgs|t|tonne|tonnes)\b/i
  );

  // 2a. DAF sludge line
  const dafMatch = text.match(
    /(?:total\s+)?sludge\s*(?:volume\s*)?(?:from\s+)?daf[^\d\n]*([\d,]+(?:\.\d+)?)\s*(liters|litres|ltrs|ltr|l|m3|m³|kl|kg|tonnes)\b|daf\s*(?:float|sludge)[^\d\n]*([\d,]+(?:\.\d+)?)\s*(liters|litres|ltrs|ltr|l|m3|m³|kl|kg|tonnes)\b/i
  );
  if (dafMatch) {
    const qty = parseNumeric(dafMatch[1] || dafMatch[3]);
    const unit = normalizeUnit(dafMatch[2] || dafMatch[4]);
    const isConfirmed = /\bdaf\b[^\n]*\bconfirmed\b|\bnewly\s+generated\b/i.test(text);
    const eventType = isConfirmed ? 'newly_generated_sludge' : 'provisional_generation';
    const dafStreamId = findStreamId(ctx.streams, ['daf']);
    const dafStageId = findStageId(ctx.stages, ['daf']);
    const shtStageId = findStageId(ctx.stages, ['sludge holding']);

    const fields: FieldInstruction[] = [
      { fieldId: 'ev-date', label: 'Event Date', value: effectiveDate },
      {
        fieldId: 'ev-type',
        label: 'Event Classification',
        value: eventType,
        displayValue: isConfirmed ? '1. Newly generated sludge (Confirmed)' : '1b. Provisional generation',
      },
      { fieldId: 'ev-qty', label: 'Quantity', value: String(qty) },
      { fieldId: 'ev-unit', label: 'Unit', value: unit },
    ];
    if (dafStreamId) {
      fields.push({ fieldId: 'ev-stream', label: 'Sludge Stream', value: dafStreamId, displayValue: 'DAF Float & Chemical-Physical Sludge' });
    }
    if (dafStageId) {
      fields.push({ fieldId: 'ev-src', label: 'Source Stage', value: dafStageId, displayValue: 'DAF Unit' });
    }
    if (shtStageId) {
      fields.push({ fieldId: 'ev-dst', label: 'Destination Stage', value: shtStageId, displayValue: 'Sludge Holding Tank' });
    }
    if (sludgeMassMatch) {
      const mVal = parseNumeric(sludgeMassMatch[1]);
      const mKg = normalizeUnit(sludgeMassMatch[2]) === 'tonnes' ? mVal * 1000 : mVal;
      fields.push({ fieldId: 'ev-mass', label: 'Measured Wet Mass (kg)', value: String(mKg) });
    }
    if (sludgeDensityMatch) {
      fields.push({ fieldId: 'ev-dens', label: 'Sludge Density (kg/m³)', value: String(parseNumeric(sludgeDensityMatch[1])) });
    }

    actions.push({
      id: 'act-daf-sludge',
      route: '/generation',
      moduleTitle: 'Sludge Generation',
      actionTitle: 'Log DAF Sludge Event',
      formKind: 'sludge_event',
      submitButtonId: 'ev-submit-btn',
      fields,
      summary: `DAF Sludge: ${qty.toLocaleString()} ${unit} (${isConfirmed ? 'Confirmed' : 'Provisional generation'})`,
      dataQualityNote: isConfirmed
        ? 'Confirmed newly generated DAF sludge.'
        : 'Tagged provisional_generation until confirmed as net daily generation.',
    });
    detectedSummary.push(`DAF Sludge Event: ${qty.toLocaleString()} ${unit} (${isConfirmed ? 'Confirmed' : 'Provisional'})`);
  }

  // 2b. MBR sludge shifted / transferred to pit
  const mbrMatch = text.match(
    /sludge\s*from\s*mbr(?:\s*tank)?[^\d\n]*([\d,]+(?:\.\d+)?)\s*(liters|litres|ltrs|ltr|l|m3|m³|kl|kg|tonnes)\b|mbr\s*(?:sludge|excess)?[^\d\n]*([\d,]+(?:\.\d+)?)\s*(liters|litres|ltrs|ltr|l|m3|m³|kl|kg|tonnes)\b/i
  );
  if (mbrMatch) {
    const qty = parseNumeric(mbrMatch[1] || mbrMatch[3]);
    const unit = normalizeUnit(mbrMatch[2] || mbrMatch[4]);
    const isTransfer = /shift|transfer|moved|pump|pit/i.test(text);
    const eventType = isTransfer ? 'transferred_between_units' : 'provisional_generation';
    const mbrStreamId = findStreamId(ctx.streams, ['mbr']);
    const mbrStageId = findStageId(ctx.stages, ['mbr tank', 'mbr']);
    const pitStageId = findStageId(ctx.stages, ['pit', 'sludge holding']);

    const fields: FieldInstruction[] = [
      { fieldId: 'ev-date', label: 'Event Date', value: effectiveDate },
      {
        fieldId: 'ev-type',
        label: 'Event Classification',
        value: eventType,
        displayValue: isTransfer ? '3. Transferred between units (Excluded from new generation)' : '1b. Provisional generation',
      },
      { fieldId: 'ev-qty', label: 'Quantity', value: String(qty) },
      { fieldId: 'ev-unit', label: 'Unit', value: unit },
    ];
    if (mbrStreamId) {
      fields.push({ fieldId: 'ev-stream', label: 'Sludge Stream', value: mbrStreamId, displayValue: 'MBR Excess Biological Sludge' });
    }
    if (mbrStageId) {
      fields.push({ fieldId: 'ev-src', label: 'Source Stage', value: mbrStageId, displayValue: 'MBR Tank' });
    }
    if (pitStageId) {
      fields.push({ fieldId: 'ev-dst', label: 'Destination Stage', value: pitStageId, displayValue: 'MBR Sludge Transfer Pit' });
    }

    actions.push({
      id: 'act-mbr-sludge',
      route: '/generation',
      moduleTitle: 'Sludge Generation',
      actionTitle: 'Log MBR Sludge Transfer Event',
      formKind: 'sludge_event',
      submitButtonId: 'ev-submit-btn',
      fields,
      summary: `MBR Sludge (${isTransfer ? 'Shifted to Pit — Transfer' : 'Provisional'}): ${qty.toLocaleString()} ${unit}`,
      dataQualityNote: isTransfer
        ? 'Classified as unit transfer so it is NOT double-counted in daily newly generated sludge intensity.'
        : 'Tagged provisional pending confirmation.',
    });
    detectedSummary.push(`MBR Sludge Transfer: ${qty.toLocaleString()} ${unit} (excluded from new generation)`);
  }

  // 2c. Generic newly generated sludge if neither DAF nor MBR matched explicitly
  if (!dafMatch && !mbrMatch) {
    const genSludgeMatch = text.match(
      /(?:newly\s+generated|generated\s+sludge|wet\s+sludge|sludge\s+generated)\s*[:=\-–—]*\s*([\d,]+(?:\.\d+)?)\s*(liters|litres|ltrs|ltr|l|m3|m³|kl|kg|tonnes)\b/i
    );
    if (genSludgeMatch) {
      const qty = parseNumeric(genSludgeMatch[1]);
      const unit = normalizeUnit(genSludgeMatch[2]);
      const fields: FieldInstruction[] = [
        { fieldId: 'ev-date', label: 'Event Date', value: effectiveDate },
        { fieldId: 'ev-type', label: 'Event Classification', value: 'newly_generated_sludge' },
        { fieldId: 'ev-qty', label: 'Quantity', value: String(qty) },
        { fieldId: 'ev-unit', label: 'Unit', value: unit },
      ];
      if (ctx.streams[0]) {
        fields.push({ fieldId: 'ev-stream', label: 'Sludge Stream', value: String(ctx.streams[0].id) });
      }
      actions.push({
        id: 'act-gen-sludge',
        route: '/generation',
        moduleTitle: 'Sludge Generation',
        actionTitle: 'Log Newly Generated Sludge',
        formKind: 'sludge_event',
        submitButtonId: 'ev-submit-btn',
        fields,
        summary: `Newly Generated Sludge: ${qty.toLocaleString()} ${unit}`,
        dataQualityNote: 'Logged as newly_generated_sludge.',
      });
      detectedSummary.push(`Generated Sludge: ${qty.toLocaleString()} ${unit}`);
    }
  }

  if ((dafMatch || mbrMatch) && !sludgeMassMatch && !sludgeDensityMatch) {
    insufficientData.push(
      'Sludge wet mass (kg) and sludge density (kg/m³) were not provided — mass intensity cannot be calculated.'
    );
  }

  // ---------------------------------------------------------------------------
  // 3. SLUDGE CHARACTERISATION -> SETTLING / MOISTURE-TS / DIRECT LAB
  // ---------------------------------------------------------------------------
  const settlingMatch = text.match(
    /(?:settled\s*sludge\s*volume(?:\s*in\s*aeration(?:\s*tank)?)?|sv30|settling(?:\s*test)?)\s*[:=\-–—]*\s*([\d,]+(?:\.\d+)?)\s*(ml\/l|ml\s*\/\s*l)\b/i
  );
  const settlingDurMatch = text.match(/(?:sv30|(\d+)\s*(?:min|mins|minutes))/i);

  const emptyDishMatch = text.match(/empty\s*(?:dish|container|crucible)\s*[:=\-–—]*\s*([\d.]+)\s*g/i);
  const wetDishMatch = text.match(/(?:dish\s*\+\s*wet|wet\s*\+\s*dish|wet\s*sample\s*weight)\s*[:=\-–—]*\s*([\d.]+)\s*g/i);
  const dryDishMatch = text.match(/(?:dish\s*\+\s*dry|dry\s*\+\s*dish|dry\s*sample\s*weight)\s*[:=\-–—]*\s*([\d.]+)\s*g/i);

  const phMatch = text.match(/\bph\s*[:=\-–—]*\s*([\d.]+)\b/i);
  const fogMatch = text.match(/(?:oil\s*(?:&|and)\s*grease|fog)\s*[:=\-–—]*\s*([\d,]+(?:\.\d+)?)\s*(mg\/l|mg\/kg|%)?/i);
  const tsDirectMatch = text.match(/\b(?:total\s*solids|ts)\s*[:=\-–—]*\s*([\d.]+)\s*%/i);
  const moistDirectMatch = text.match(/\bmoisture(?:\s*content)?\s*[:=\-–—]*\s*([\d.]+)\s*%/i);

  const hasAnyLab = Boolean(
    settlingMatch || (emptyDishMatch && wetDishMatch && dryDishMatch) || phMatch || fogMatch || tsDirectMatch || moistDirectMatch
  );

  if (hasAnyLab) {
    const sampleLoc = settlingMatch ? 'Aeration Tank' : /mbr/i.test(text) ? 'MBR Tank' : 'DAF / Sludge Yard';
    const sampleType = settlingMatch ? 'settling_cylinder' : 'grab';
    actions.push({
      id: 'act-smp-reg',
      route: '/characterisation',
      moduleTitle: 'Sludge Characterisation',
      actionTitle: 'Register Laboratory Sample',
      formKind: 'register_sample',
      submitButtonId: 'smp-submit-btn',
      fields: [
        { fieldId: 'smp-loc', label: 'Sample Location', value: sampleLoc },
        { fieldId: 'smp-date', label: 'Collection Date', value: effectiveDate },
        { fieldId: 'smp-type', label: 'Sample Type', value: sampleType },
      ],
      summary: `Register sample at ${sampleLoc} (${effectiveDate})`,
      dataQualityNote: 'Creates traceable sample header before logging lab measurements.',
    });

    if (settlingMatch) {
      const mlPerL = parseNumeric(settlingMatch[1]);
      const durationMin = /sv30/i.test(settlingMatch[0])
        ? '30'
        : settlingDurMatch && settlingDurMatch[1]
        ? settlingDurMatch[1]
        : '';
      const fields: FieldInstruction[] = [
        { fieldId: 'raw-date', label: 'Test Date', value: effectiveDate },
        { fieldId: 'set-init', label: 'Initial Volume (mL)', value: '1000' },
        { fieldId: 'set-vol', label: 'Settled Volume (mL)', value: String(mlPerL) },
      ];
      if (durationMin) {
        fields.push({ fieldId: 'set-dur', label: 'Duration (min)', value: durationMin });
      }
      actions.push({
        id: 'act-raw-settling',
        route: '/characterisation',
        moduleTitle: 'Sludge Characterisation',
        actionTitle: 'Log Settling Cylinder Observation',
        formKind: 'raw_settling',
        submitButtonId: 'raw-submit-btn',
        fields,
        summary: `Settling: ${mlPerL} mL/L${durationMin ? ` (${durationMin} min)` : ' (duration unconfirmed — pending verification)'}`,
        dataQualityNote: durationMin
          ? 'Settling duration recorded.'
          : 'Duration & cylinder method unconfirmed — automatically tagged pending_verification (not SV30/MLSS).',
      });
      detectedSummary.push(`Aeration Settled Sludge Volume: ${mlPerL} mL/L`);
      if (!durationMin) {
        insufficientData.push(
          'Settling test duration (e.g. 30 min) and MLSS not specified — tagged pending_verification (not labelled SV30).'
        );
      }
    }

    if (emptyDishMatch && wetDishMatch && dryDishMatch) {
      actions.push({
        id: 'act-raw-moisture',
        route: '/characterisation',
        moduleTitle: 'Sludge Characterisation',
        actionTitle: 'Calculate Gravimetric Moisture & TS%',
        formKind: 'raw_moisture',
        submitButtonId: 'raw-submit-btn',
        fields: [
          { fieldId: 'raw-date', label: 'Test Date', value: effectiveDate },
          { fieldId: 'raw-empty', label: 'Empty Dish (g)', value: emptyDishMatch[1] },
          { fieldId: 'raw-wet', label: 'Dish+Wet (g)', value: wetDishMatch[1] },
          { fieldId: 'raw-dry', label: 'Dish+Dry (g)', value: dryDishMatch[1] },
        ],
        summary: `Gravimetric Dish: Empty ${emptyDishMatch[1]}g, Wet ${wetDishMatch[1]}g, Dry ${dryDishMatch[1]}g`,
        dataQualityNote: 'Computes Moisture % and TS % automatically from raw container weights.',
      });
      detectedSummary.push(`Gravimetric Moisture/TS raw weights (${emptyDishMatch[1]}g / ${wetDishMatch[1]}g / ${dryDishMatch[1]}g)`);
    } else if (!tsDirectMatch && !moistDirectMatch) {
      insufficientData.push(
        'Sludge Moisture (%) and Total Solids (TS %) were not supplied — dry-solids calculations remain Insufficient data.'
      );
    }

    const directTests: Array<{ cat: string; name: string; val: string; unit: string; basis: string }> = [];
    if (phMatch) directTests.push({ cat: 'chemical', name: 'pH', val: phMatch[1], unit: 'pH units', basis: 'wet_weight' });
    if (fogMatch) directTests.push({ cat: 'chemical', name: 'Oil & Grease', val: String(parseNumeric(fogMatch[1])), unit: fogMatch[2] || 'mg/L', basis: 'wet_weight' });
    if (tsDirectMatch) directTests.push({ cat: 'physical', name: 'Total Solids (TS)', val: tsDirectMatch[1], unit: '%', basis: 'wet_weight' });
    if (moistDirectMatch) directTests.push({ cat: 'physical', name: 'Moisture Content', val: moistDirectMatch[1], unit: '%', basis: 'wet_weight' });

    directTests.forEach((dt, idx) => {
      actions.push({
        id: `act-dir-${idx}`,
        route: '/characterisation',
        moduleTitle: 'Sludge Characterisation',
        actionTitle: `Save Direct Result (${dt.name})`,
        formKind: 'direct_result',
        submitButtonId: 'dir-submit-btn',
        fields: [
          { fieldId: 'dir-cat', label: 'Category', value: dt.cat },
          { fieldId: 'dir-param', label: 'Parameter', value: dt.name },
          { fieldId: 'dir-val', label: 'Reported Value', value: dt.val },
          { fieldId: 'dir-unit', label: 'Unit', value: dt.unit },
          { fieldId: 'dir-basis', label: 'Sample Basis', value: dt.basis },
          { fieldId: 'dir-verif', label: 'Verification Status', value: 'confirmed' },
        ],
        summary: `${dt.name}: ${dt.val} ${dt.unit}`,
        dataQualityNote: 'Logged via Method A Direct Laboratory Result.',
      });
      detectedSummary.push(`Lab ${dt.name}: ${dt.val} ${dt.unit}`);
    });
  } else {
    insufficientData.push(
      'Sludge Moisture (%), Total Solids (TS %), and lab chemistry parameters were not provided — Characterisation requires lab entry.'
    );
  }

  // ---------------------------------------------------------------------------
  // 4. HANDLING PERFORMANCE -> OPERATIONAL ISSUE
  // ---------------------------------------------------------------------------
  const issueMatch = text.match(
    /(?:handling\s*issue|issue|problem|blinding|wet\s*cake|foaming|odour|odor|bulking|carryover|clogged|filter\s*press\s*jam)\s*[:=\-–—]*\s*([^\n]+)/i
  );
  if (issueMatch) {
    const obs = issueMatch[0].trim();
    const stage = /thick/i.test(obs)
      ? 'thickening'
      : /dry/i.test(obs)
      ? 'drying'
      : /storage|tank|pit/i.test(obs)
      ? 'storage'
      : /condit|polymer/i.test(obs)
      ? 'conditioning'
      : 'dewatering';
    const category = /blinding|clog/i.test(obs)
      ? 'Filter-cloth blinding'
      : /wet\s*cake/i.test(obs)
      ? 'Wet filter cake'
      : /odour|odor/i.test(obs)
      ? 'Septicity / Odour'
      : /carryover|grease|oil/i.test(obs)
      ? 'Oil & Grease carryover'
      : 'Operational handling issue';
    actions.push({
      id: 'act-handling-issue',
      route: '/handling',
      moduleTitle: 'Handling Performance',
      actionTitle: 'Log Handling Issue',
      formKind: 'handling_issue',
      submitButtonId: 'iss-submit-btn',
      fields: [
        { fieldId: 'iss-date', label: 'Date', value: effectiveDate },
        { fieldId: 'iss-stage', label: 'Handling Stage', value: stage },
        { fieldId: 'iss-cat', label: 'Issue Category', value: category },
        { fieldId: 'iss-sev', label: 'Severity', value: /critical|severe/i.test(obs) ? 'high' : 'medium' },
        { fieldId: 'iss-obs', label: 'Operator Observation', value: obs },
      ],
      summary: `Handling Issue (${stage}): ${category}`,
      dataQualityNote: 'Logged to Operational Issue Register for rule-based diagnostics.',
    });
    detectedSummary.push(`Handling Issue (${stage}): ${category}`);
  }

  // ---------------------------------------------------------------------------
  // 5. VOLUME REDUCTION -> STAGE REDUCTION
  // ---------------------------------------------------------------------------
  const vrMatch = text.match(
    /before\s*(?:volume)?\s*[:=\-–—]*\s*([\d,]+(?:\.\d+)?)\s*(liters|litres|ltrs|ltr|l|m3|m³|kl)\b[^\n]*after\s*(?:volume)?\s*[:=\-–—]*\s*([\d,]+(?:\.\d+)?)\s*(liters|litres|ltrs|ltr|l|m3|m³|kl)\b/i
  );
  if (vrMatch && vrMatch[1] && vrMatch[3]) {
    const befU = normalizeUnit(vrMatch[2]);
    const aftU = normalizeUnit(vrMatch[4]);
    const bef = befU === 'm3' || befU === 'kL' ? parseNumeric(vrMatch[1]) * 1000 : parseNumeric(vrMatch[1]);
    const aft = aftU === 'm3' || aftU === 'kL' ? parseNumeric(vrMatch[3]) * 1000 : parseNumeric(vrMatch[3]);
    const liqMatch = text.match(/(?:filtrate|supernatant|separated\s*liquid)\s*[:=\-–—]*\s*([\d,]+(?:\.\d+)?)\s*(liters|litres|ltrs|ltr|l|m3|m³|kl)\b/i);
    const liqU = liqMatch ? normalizeUnit(liqMatch[2]) : 'L';
    const liq = liqMatch
      ? liqU === 'm3' || liqU === 'kL'
        ? parseNumeric(liqMatch[1]) * 1000
        : parseNumeric(liqMatch[1])
      : Math.max(0, bef - aft);
    const stType = /dewater|press|centrifuge/i.test(text)
      ? 'dewatering'
      : /solar/i.test(text)
      ? 'solar_drying'
      : /thermal/i.test(text)
      ? 'thermal_drying'
      : 'thickening';
    actions.push({
      id: 'act-vr-stage',
      route: '/volume-reduction',
      moduleTitle: 'Volume Reduction',
      actionTitle: 'Record Handling Stage Reduction',
      formKind: 'volume_stage',
      submitButtonId: 'st-submit-btn',
      fields: [
        { fieldId: 'st-type', label: 'Stage Type', value: stType },
        { fieldId: 'st-bef', label: 'Before Volume (L)', value: String(bef) },
        { fieldId: 'st-aft', label: 'After Volume (L)', value: String(aft) },
        { fieldId: 'st-liq', label: 'Separated Liquid (L)', value: String(liq) },
      ],
      summary: `Volume Reduction (${stType}): ${bef} L → ${aft} L`,
      dataQualityNote: 'Tracks stage reduction % while maintaining solids-conservation note.',
    });
    detectedSummary.push(`Volume Reduction (${stType}): ${bef} L -> ${aft} L`);
  }

  // ---------------------------------------------------------------------------
  // 6. STORAGE & INVENTORY -> MOVEMENT LEDGER
  // ---------------------------------------------------------------------------
  const invMatch = text.match(
    /(?:add(?:ed)?|remov(?:ed)?|stock\s*adjustment)\s+([\d,]+(?:\.\d+)?)\s*(m3|m³|liters|litres|ltr|l|kg|tonnes)\s+(?:to|from|in)\s+([^\n.]+)/i
  );
  if (invMatch) {
    const qtyRaw = parseNumeric(invMatch[1]);
    const u = normalizeUnit(invMatch[2]);
    const qtyM3 = u === 'L' ? qtyRaw / 1000 : qtyRaw;
    const isRemoval = /remov/i.test(invMatch[0]);
    const isAdj = /adjust/i.test(invMatch[0]);
    const storId = findStorageId(ctx.storages, [invMatch[3].trim(), 'holding', 'pit']);
    actions.push({
      id: 'act-inv-mov',
      route: '/inventory',
      moduleTitle: 'Storage and Inventory',
      actionTitle: 'Post Inventory Movement',
      formKind: 'inventory_movement',
      submitButtonId: 'mov-submit-btn',
      fields: [
        { fieldId: 'mov-stor', label: 'Storage Unit', value: storId },
        { fieldId: 'mov-type', label: 'Movement Type', value: isRemoval ? 'removal' : isAdj ? 'adjustment' : 'addition' },
        { fieldId: 'mov-qty', label: 'Quantity (m³)', value: String(qtyM3) },
        { fieldId: 'mov-date', label: 'Date', value: effectiveDate },
        { fieldId: 'mov-reason', label: 'Audit Reason', value: `Operator log intake (${effectiveDate}): ${invMatch[0].trim()}` },
      ],
      summary: `Storage ${isRemoval ? 'Removal' : 'Addition'}: ${qtyM3} m³`,
      dataQualityNote: 'Audited movement with mandatory reason.',
    });
    detectedSummary.push(`Storage Movement: ${qtyM3} m³ (${isRemoval ? 'Removal' : 'Addition'})`);
  }

  // ---------------------------------------------------------------------------
  // 7. COMPLIANCE MANAGEMENT -> CONSENT CONDITION
  // ---------------------------------------------------------------------------
  const compMatch = text.match(
    /(?:consent\s*condition|kspcb\s*(?:condition|clause)|cto\s*condition)\s*[:=\-–—]*\s*([^\n]+)/i
  );
  if (compMatch) {
    const clauseTxt = compMatch[1].trim();
    actions.push({
      id: 'act-comp-cond',
      route: '/compliance',
      moduleTitle: 'Compliance Management',
      actionTitle: 'Extract Plant Consent Condition',
      formKind: 'consent_condition',
      submitButtonId: 'cond-submit-btn',
      fields: [
        { fieldId: 'cond-doc', label: 'Source Document', value: 'KSPCB Consent Order (Operator Log Ref)' },
        { fieldId: 'cond-pg', label: 'Page / Clause', value: 'Operator Ref' },
        { fieldId: 'cond-txt', label: 'Exact Text', value: clauseTxt },
        { fieldId: 'cond-act', label: 'Required Plant Action', value: clauseTxt },
      ],
      summary: `Consent Condition: ${clauseTxt.slice(0, 60)}`,
      dataQualityNote: 'Recorded in plant-specific consent condition register.',
    });
    detectedSummary.push(`Consent Condition extracted`);
  }

  // ---------------------------------------------------------------------------
  // 8. TRANSPORTATION & DISPOSAL -> DISPATCH
  // ---------------------------------------------------------------------------
  const dispMatch = text.match(
    /(?:dispatch(?:ed)?|manifest|form\s*10)\s*[:=\-–—]*\s*([\d,]+(?:\.\d+)?)\s*(kg|kgs|tonnes|t|m3|m³)\b[^\n]*/i
  );
  if (dispMatch) {
    const qty = parseNumeric(dispMatch[1]);
    const unit = normalizeUnit(dispMatch[2]);
    const vehMatch = dispMatch[0].match(/([A-Z]{2}[-\s]?\d{2}[-\s]?[A-Z]{1,2}[-\s]?\d{3,4})/i);
    const refMatch = dispMatch[0].match(/(?:manifest|ref|form\s*10|waybill)\s*[:#-]?\s*([A-Za-z0-9/-]+)/i);
    actions.push({
      id: 'act-disp',
      route: '/disposal',
      moduleTitle: 'Transportation and Disposal',
      actionTitle: 'Create Waste Dispatch',
      formKind: 'disposal_dispatch',
      submitButtonId: 'dsp-submit-btn',
      fields: [
        { fieldId: 'dsp-date', label: 'Dispatch Date', value: effectiveDate },
        { fieldId: 'dsp-qty', label: 'Quantity Dispatched', value: String(qty) },
        { fieldId: 'dsp-unit', label: 'Unit', value: unit === 'L' ? 'kg' : unit },
        { fieldId: 'dsp-veh', label: 'Vehicle Number', value: vehMatch ? vehMatch[1].toUpperCase() : 'PENDING-VEHICLE-NO' },
        { fieldId: 'dsp-ref', label: 'Manifest / Form 10 Ref', value: refMatch ? refMatch[1] : `LOG-${effectiveDate}` },
      ],
      summary: `Waste Dispatch: ${qty} ${unit}`,
      dataQualityNote: 'Created in_transit; cannot close until destination receipt & certificate are attached.',
    });
    detectedSummary.push(`Waste Dispatch: ${qty} ${unit}`);
  }

  if (actions.length === 0) {
    insufficientData.push(
      'Could not extract structured ETP parameters from the text. Include measurable quantities with units (e.g., "Total Effluent treated: 195100 liters", "DAF sludge: 7000 L", "Settled sludge volume: 940 ml/l").'
    );
  }

  return {
    detectedDate,
    actions,
    detectedSummary,
    insufficientData,
  };
}
