import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { reconstructStorageInventory } from './routes/storageForecastAndRecommendations';

function createDb() {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE storage_inventory_measurements (
      id INTEGER PRIMARY KEY,
      storage_id INTEGER NOT NULL,
      measurement_date TEXT NOT NULL,
      quantity REAL NOT NULL,
      unit TEXT NOT NULL,
      verification_status TEXT NOT NULL,
      source TEXT NOT NULL
    );
  `);
  return db;
}

function addMeasurement(
  db: DatabaseSync,
  values: { id: number; storageId: number; date: string; quantity: number; unit?: string; status?: string }
): void {
  db.prepare(
    `INSERT INTO storage_inventory_measurements
       (id, storage_id, measurement_date, quantity, unit, verification_status, source)
     VALUES (?, ?, ?, ?, ?, ?, 'test physical measurement')`
  ).run(values.id, values.storageId, values.date, values.quantity, values.unit ?? 'm3', values.status ?? 'confirmed');
}

const storage = (id: number, overrides: Record<string, unknown> = {}) => ({
  id,
  inventory_unit: 'm3',
  ...overrides,
});

test('historical opening balance excludes earlier movements and includes timestamped movements after its cutoff', () => {
  const db = createDb();
  try {
    const result = reconstructStorageInventory(
      db,
      storage(1, { opening_stock: 10, opening_stock_measurement_date: '2026-03-02T08:00:00Z' }),
      [
        { storage_id: 1, movement_date: '2026-03-01', movement_type: 'addition', quantity: 90, unit: 'm3' },
        { storage_id: 1, movement_date: '2026-03-02T09:00:00Z', movement_type: 'addition', quantity: 3, unit: 'm3' },
        { storage_id: 1, movement_date: '2026-03-03', movement_type: 'removal', quantity: 2, unit: 'm3' },
      ],
      '2026-03-03',
      true
    );
    assert.equal(result.quantity, 11);
    assert.equal(result.measurementSource, 'Verified historical opening balance');
  } finally {
    db.close();
  }
});

test('uses the latest verified physical measurement rather than an older opening balance', () => {
  const db = createDb();
  try {
    addMeasurement(db, { id: 1, storageId: 2, date: '2026-03-05T10:00:00Z', quantity: 40 });
    addMeasurement(db, { id: 2, storageId: 2, date: '2026-03-04', quantity: 70 });
    addMeasurement(db, { id: 3, storageId: 2, date: '2026-03-06', quantity: 100, status: 'pending_verification' });
    const result = reconstructStorageInventory(
      db,
      storage(2, { opening_stock: 200, opening_stock_measurement_date: '2026-03-01' }),
      [
        { storage_id: 2, movement_date: '2026-03-05T09:00:00Z', movement_type: 'addition', quantity: 9, unit: 'm3' },
        { storage_id: 2, movement_date: '2026-03-05T11:00:00Z', movement_type: 'addition', quantity: 4, unit: 'm3' },
        { storage_id: 2, movement_date: '2026-03-06', movement_type: 'addition', quantity: 2, unit: 'm3' },
        { storage_id: 2, movement_date: '2026-03-07', movement_type: 'addition', quantity: 30, unit: 'm3' },
      ],
      '2026-03-06',
      true
    );
    assert.equal(result.quantity, 46);
    assert.equal(result.measurementDate, '2026-03-05');
  } finally {
    db.close();
  }
});

test('date-only same-day measurement cutoffs require physical verification', () => {
  const db = createDb();
  try {
    addMeasurement(db, { id: 1, storageId: 4, date: '2026-03-02', quantity: 10 });
    const opening = reconstructStorageInventory(
      db,
      storage(3, { opening_stock: 10, opening_stock_measurement_date: '2026-03-02' }),
      [{ storage_id: 3, movement_date: '2026-03-02', movement_type: 'addition', quantity: 5, unit: 'm3' }],
      '2026-03-02',
      true
    );
    const physical = reconstructStorageInventory(
      db,
      storage(4),
      [{ storage_id: 4, movement_date: '2026-03-02', movement_type: 'addition', quantity: 5, unit: 'm3' }],
      '2026-03-02',
      true
    );
    assert.equal(opening.quantity, null);
    assert.equal(physical.quantity, null);
    assert.match(opening.reason || '', /cutoff.*not recorded precisely enough/i);
    assert.match(physical.reason || '', /cutoff.*not recorded precisely enough/i);
  } finally {
    db.close();
  }
});

test('same-day timestamped movements before the baseline are excluded and later ones included', () => {
  const db = createDb();
  try {
    addMeasurement(db, { id: 1, storageId: 8, date: '2026-03-02T12:00:00Z', quantity: 10 });
    const result = reconstructStorageInventory(
      db,
      storage(8),
      [
        { storage_id: 8, movement_date: '2026-03-02T11:59:59Z', movement_type: 'addition', quantity: 5, unit: 'm3' },
        { storage_id: 8, movement_date: '2026-03-02T12:00:01Z', movement_type: 'removal', quantity: 2, unit: 'm3' },
        { storage_id: 8, movement_date: '2026-03-03', movement_type: 'addition', quantity: 1, unit: 'm3' },
      ],
      '2026-03-03',
      true
    );
    assert.equal(result.quantity, 9);
  } finally {
    db.close();
  }
});

test('historical inventory is unavailable without an eligible verified baseline', () => {
  const db = createDb();
  try {
    addMeasurement(db, { id: 1, storageId: 5, date: '2026-03-02', quantity: 10, status: 'pending_verification' });
    const result = reconstructStorageInventory(
      db,
      storage(5, {
        current_inventory: 99,
        verification_status: 'confirmed',
        last_measurement_date: '2026-03-02',
      }),
      [],
      '2026-03-01',
      true
    );
    assert.equal(result.quantity, null);
    assert.match(result.reason || '', /no verified opening balance or confirmed physical inventory measurement/i);
  } finally {
    db.close();
  }
});

test('rejects incompatible measurement units instead of using a different baseline', () => {
  const db = createDb();
  try {
    addMeasurement(db, { id: 1, storageId: 6, date: '2026-03-01', quantity: 10, unit: 'm3' });
    addMeasurement(db, { id: 2, storageId: 6, date: '2026-03-02', quantity: 10, unit: 'kg' });
    const result = reconstructStorageInventory(db, storage(6), [], '2026-03-03', true);
    assert.equal(result.quantity, null);
    assert.equal(result.measurementDate, '2026-03-02');
    assert.match(result.reason || '', /incompatible inventory units/i);
  } finally {
    db.close();
  }
});

test('negative reconstructed inventory is unavailable and identifies the need to investigate', () => {
  const db = createDb();
  try {
    addMeasurement(db, { id: 1, storageId: 7, date: '2026-03-02', quantity: 2 });
    const result = reconstructStorageInventory(
      db,
      storage(7),
      [{ storage_id: 7, movement_date: '2026-03-03', movement_type: 'removal', quantity: 5, unit: 'm3' }],
      '2026-03-03',
      true
    );
    assert.equal(result.quantity, null);
    assert.match(result.reason || '', /negative.*investigate/i);
  } finally {
    db.close();
  }
});
