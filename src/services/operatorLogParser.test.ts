import test from 'node:test';
import assert from 'node:assert/strict';
import { parseOperatorLog, extractDateIso } from './operatorLogParser';

const demoContext = {
  stages: [
    { id: 1, stage_name: 'Collection Tank', stage_code: 'STG-COLL' },
    { id: 2, stage_name: 'Equalisation Tank', stage_code: 'STG-EQ' },
    { id: 3, stage_name: 'DAF Unit (Dissolved Air Flotation)', stage_code: 'STG-DAF' },
    { id: 6, stage_name: 'Aeration Tank 2', stage_code: 'STG-AER2' },
    { id: 7, stage_name: 'MBR Tank', stage_code: 'STG-MBR' },
    { id: 10, stage_name: 'MBR Sludge Transfer Pit', stage_code: 'STG-PIT' },
    { id: 11, stage_name: 'Sludge Holding Tank', stage_code: 'STG-SHT' },
  ],
  streams: [
    { id: 1, stream_name: 'DAF Float & Chemical-Physical Sludge', stream_code: 'STR-DAF-01' },
    { id: 2, stream_name: 'MBR Excess Biological Sludge (Shifted to Pit)', stream_code: 'STR-MBR-01' },
  ],
  storages: [
    { id: 1, storage_name: 'Sludge Holding Tank', storage_code: 'STOR-SHT-01' },
    { id: 2, storage_name: 'MBR Sludge Transfer Pit', storage_code: 'STOR-PIT-01' },
  ],
};

test('extractDateIso handles DD/MM/YYYY, YYYY-MM-DD, and named months', () => {
  assert.equal(extractDateIso('Date:07/11/2026'), '2026-11-07');
  assert.equal(extractDateIso('2026-11-08'), '2026-11-08');
  assert.equal(extractDateIso('7 Nov 2026 log'), '2026-11-07');
});

test('parseOperatorLog extracts exact 07/11/2026 400 KLD ETP shift log and flags missing TSS/Moisture/SV30 duration', () => {
  const input = `400 kld etp
Date:07/11/2026

1)Total Effluent treated:- 195100 liters.
(Around 30000 liters effluent left in Equalization tank)

2)Total Sludge volume from DAF - 7000 liters

Sludge from mbr tank - 6000 ltr
(Shifted to the pit)

3) Settled sludge volume in aeration tank :- 940 ml/l.`;

  const res = parseOperatorLog(input, demoContext);
  assert.equal(res.detectedDate, '2026-11-07');

  const ww = res.actions.find((a) => a.formKind === 'wastewater');
  assert.ok(ww);
  assert.equal(ww.route, '/generation');
  assert.equal(ww.fields.find((f) => f.fieldId === 'ww-date')?.value, '2026-11-07');
  assert.equal(ww.fields.find((f) => f.fieldId === 'ww-vol')?.value, '195100');
  assert.equal(ww.fields.find((f) => f.fieldId === 'ww-unit')?.value, 'L');
  assert.equal(ww.fields.find((f) => f.fieldId === 'ww-eq')?.value, '30000');

  const daf = res.actions.find((a) => a.id === 'act-daf-sludge');
  assert.ok(daf);
  assert.equal(daf.fields.find((f) => f.fieldId === 'ev-type')?.value, 'provisional_generation');
  assert.equal(daf.fields.find((f) => f.fieldId === 'ev-qty')?.value, '7000');

  const mbr = res.actions.find((a) => a.id === 'act-mbr-sludge');
  assert.ok(mbr);
  assert.equal(mbr.fields.find((f) => f.fieldId === 'ev-type')?.value, 'transferred_between_units');
  assert.equal(mbr.fields.find((f) => f.fieldId === 'ev-qty')?.value, '6000');
  assert.equal(mbr.fields.find((f) => f.fieldId === 'ev-src')?.value, '7');
  assert.equal(mbr.fields.find((f) => f.fieldId === 'ev-dst')?.value, '10');

  const settle = res.actions.find((a) => a.formKind === 'raw_settling');
  assert.ok(settle);
  assert.equal(settle.route, '/characterisation');
  assert.equal(settle.fields.find((f) => f.fieldId === 'set-vol')?.value, '940');
  assert.equal(settle.fields.find((f) => f.fieldId === 'set-dur'), undefined);

  assert.ok(res.insufficientData.some((msg) => msg.includes('TSS')));
  assert.ok(res.insufficientData.some((msg) => msg.includes('Moisture')));
  assert.ok(res.insufficientData.some((msg) => msg.includes('duration')));
});

test('parseOperatorLog extracts lab gravimetric weights, handling issue, volume reduction, inventory, compliance, and disposal', () => {
  const input = `Date: 2026-11-12
Empty dish 20g, dish+wet 120g, dish+dry 35g, pH 7.4
Handling issue: Filter-cloth blinding on filter press during dewatering
Volume reduction batch before 1000 L after 600 L separated liquid 400 L
Added 4.5 m3 to Sludge Holding Tank
Consent condition: Monthly sludge TS monitoring required per CCA Cond 8
Dispatched 1200 kg vehicle KA-19-AB-4321 Manifest F10-991`;

  const res = parseOperatorLog(input, demoContext);
  assert.ok(res.actions.some((a) => a.formKind === 'raw_moisture'));
  assert.ok(res.actions.some((a) => a.formKind === 'direct_result'));
  assert.ok(res.actions.some((a) => a.formKind === 'handling_issue' && a.route === '/handling'));
  assert.ok(res.actions.some((a) => a.formKind === 'volume_stage' && a.route === '/volume-reduction'));
  assert.ok(res.actions.some((a) => a.formKind === 'inventory_movement' && a.route === '/inventory'));
  assert.ok(res.actions.some((a) => a.formKind === 'consent_condition' && a.route === '/compliance'));
  assert.ok(res.actions.some((a) => a.formKind === 'disposal_dispatch' && a.route === '/disposal'));
});
