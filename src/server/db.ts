import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const DATA_DIR = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'kiostani.db');
export const db = new DatabaseSync(DB_PATH);

db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

export function initDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('pemilik', 'penjaga')),
      nik TEXT,
      password_hash TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS fertilizer_stocks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE CHECK (code IN ('UREA', 'NPK', 'ORGANIK')),
      name TEXT NOT NULL,
      unit TEXT NOT NULL DEFAULT 'kg',
      stock_kg REAL NOT NULL DEFAULT 0,
      price_per_kg INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS recipients (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      nik TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      poktan TEXT NOT NULL,
      village TEXT NOT NULL,
      commodity TEXT NOT NULL,
      land_area_ha REAL NOT NULL DEFAULT 0,
      phone TEXT NOT NULL DEFAULT '',
      plan_urea_kg REAL NOT NULL DEFAULT 0,
      plan_urea_mt1_kg REAL NOT NULL DEFAULT 0,
      plan_urea_mt2_kg REAL NOT NULL DEFAULT 0,
      plan_urea_mt3_kg REAL NOT NULL DEFAULT 0,
      quota_urea_kg REAL NOT NULL DEFAULT 0,
      used_urea_kg REAL NOT NULL DEFAULT 0,
      plan_npk_kg REAL NOT NULL DEFAULT 0,
      plan_npk_mt1_kg REAL NOT NULL DEFAULT 0,
      plan_npk_mt2_kg REAL NOT NULL DEFAULT 0,
      plan_npk_mt3_kg REAL NOT NULL DEFAULT 0,
      quota_npk_kg REAL NOT NULL DEFAULT 0,
      used_npk_kg REAL NOT NULL DEFAULT 0,
      plan_organik_kg REAL NOT NULL DEFAULT 0,
      plan_organik_mt1_kg REAL NOT NULL DEFAULT 0,
      plan_organik_mt2_kg REAL NOT NULL DEFAULT 0,
      plan_organik_mt3_kg REAL NOT NULL DEFAULT 0,
      quota_organik_kg REAL NOT NULL DEFAULT 0,
      used_organik_kg REAL NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS allocation_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pct_urea REAL NOT NULL,
      pct_npk REAL NOT NULL,
      pct_organik REAL NOT NULL,
      note TEXT NOT NULL,
      operator_name TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      receipt_no TEXT NOT NULL UNIQUE,
      recipient_id INTEGER NOT NULL REFERENCES recipients(id),
      recipient_nik TEXT NOT NULL,
      recipient_name TEXT NOT NULL,
      recipient_poktan TEXT NOT NULL,
      fertilizer_code TEXT NOT NULL CHECK (fertilizer_code IN ('UREA', 'NPK', 'ORGANIK')),
      fertilizer_name TEXT NOT NULL,
      quantity_kg REAL NOT NULL CHECK (quantity_kg > 0),
      purchase_mode TEXT NOT NULL CHECK (purchase_mode IN ('langsung', 'diwakilkan')),
      proxy_name TEXT,
      proxy_nik TEXT,
      proxy_relation TEXT,
      has_original_ktp INTEGER NOT NULL DEFAULT 0,
      has_power_of_attorney INTEGER NOT NULL DEFAULT 0,
      power_of_attorney_number TEXT,
      special_notes TEXT,
      operator_id INTEGER NOT NULL,
      operator_name TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS stock_movements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      fertilizer_code TEXT NOT NULL CHECK (fertilizer_code IN ('UREA', 'NPK', 'ORGANIK')),
      delta_kg REAL NOT NULL,
      reason TEXT NOT NULL,
      nota_number TEXT,
      operator_name TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS distributor_restocks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      nota_number TEXT NOT NULL,
      nota_date TEXT NOT NULL,
      distributor_name TEXT NOT NULL DEFAULT '',
      urea_kg REAL NOT NULL DEFAULT 0,
      npk_kg REAL NOT NULL DEFAULT 0,
      organik_kg REAL NOT NULL DEFAULT 0,
      total_kg REAL NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      operator_id INTEGER NOT NULL,
      operator_name TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  // Safe migration for existing databases adding RDKK plan columns & stock_movements.nota_number
  const recipientCols = db.prepare('PRAGMA table_info(recipients)').all() as Array<{ name: string }>;
  const colNames = new Set(recipientCols.map((c) => c.name));
  if (!colNames.has('plan_urea_kg')) {
    db.exec('ALTER TABLE recipients ADD COLUMN plan_urea_kg REAL NOT NULL DEFAULT 0;');
  }
  if (!colNames.has('plan_npk_kg')) {
    db.exec('ALTER TABLE recipients ADD COLUMN plan_npk_kg REAL NOT NULL DEFAULT 0;');
  }
  if (!colNames.has('plan_organik_kg')) {
    db.exec('ALTER TABLE recipients ADD COLUMN plan_organik_kg REAL NOT NULL DEFAULT 0;');
  }
  const mtColumns = [
    'plan_urea_mt1_kg',
    'plan_urea_mt2_kg',
    'plan_urea_mt3_kg',
    'plan_npk_mt1_kg',
    'plan_npk_mt2_kg',
    'plan_npk_mt3_kg',
    'plan_organik_mt1_kg',
    'plan_organik_mt2_kg',
    'plan_organik_mt3_kg',
  ];
  for (const col of mtColumns) {
    if (!colNames.has(col)) {
      db.exec(`ALTER TABLE recipients ADD COLUMN ${col} REAL NOT NULL DEFAULT 0;`);
    }
  }

  const movementCols = db.prepare('PRAGMA table_info(stock_movements)').all() as Array<{ name: string }>;
  const movementColNames = new Set(movementCols.map((c) => c.name));
  if (!movementColNames.has('nota_number')) {
    db.exec('ALTER TABLE stock_movements ADD COLUMN nota_number TEXT;');
  }

  const migratedRow = db.prepare("SELECT value FROM app_settings WHERE key = 'rdkk_plan_migrated'").get() as
    | { value: string }
    | undefined;
  if (!migratedRow) {
    db.exec(`
      UPDATE recipients
      SET plan_urea_kg = quota_urea_kg,
          plan_npk_kg = quota_npk_kg,
          plan_organik_kg = quota_organik_kg
      WHERE plan_urea_kg = 0 AND plan_npk_kg = 0 AND plan_organik_kg = 0
        AND (quota_urea_kg > 0 OR quota_npk_kg > 0 OR quota_organik_kg > 0);
    `);
    db.prepare("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('rdkk_plan_migrated', '1')").run();
  }

  // Ensure default allocation percentages exist
  const upsertDefaultSetting = db.prepare('INSERT OR IGNORE INTO app_settings (key, value) VALUES (?, ?)');
  upsertDefaultSetting.run('store_name', 'Kios Tani Makmur Jaya');
  upsertDefaultSetting.run('store_code', 'KIOS-RDKK-330214');
  upsertDefaultSetting.run('alloc_pct_urea', '100');
  upsertDefaultSetting.run('alloc_pct_npk', '100');
  upsertDefaultSetting.run('alloc_pct_organik', '100');

  const stockCount = db.prepare('SELECT COUNT(*) AS count FROM fertilizer_stocks').get() as { count: number };
  if (stockCount.count === 0) {
    const insertStock = db.prepare(
      'INSERT INTO fertilizer_stocks (code, name, unit, stock_kg, price_per_kg) VALUES (?, ?, ?, ?, ?)'
    );
    insertStock.run('UREA', 'Pupuk Urea Bersubsidi', 'kg', 2500, 2250);
    insertStock.run('NPK', 'NPK Phonska Bersubsidi', 'kg', 1850, 2300);
    insertStock.run('ORGANIK', 'Petroganik Bersubsidi', 'kg', 1200, 800);
  }

  const recipientCount = db.prepare('SELECT COUNT(*) AS count FROM recipients').get() as { count: number };
  if (recipientCount.count === 0) {
    const insertRecipient = db.prepare(`
      INSERT INTO recipients (
        nik, full_name, poktan, village, commodity, land_area_ha, phone,
        plan_urea_kg, quota_urea_kg, used_urea_kg,
        plan_npk_kg, quota_npk_kg, used_npk_kg,
        plan_organik_kg, quota_organik_kg, used_organik_kg
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const seedFarmers = [
      ['3302141205780001', 'Slamet Riyadi', 'Poktan Sri Rejeki', 'Desa Karangsari', 'Padi Sawah', 1.25, '081234567801', 300, 300, 100, 250, 250, 50, 200, 200, 0],
      ['3302144809820004', 'Siti Aminah', 'Poktan Tani Mulyo', 'Desa Karangsari', 'Padi Sawah', 0.85, '081234567802', 200, 200, 50, 175, 175, 0, 150, 150, 50],
      ['3302140311690002', 'Hadi Prasetyo', 'Poktan Makmur Abadi', 'Desa Sukamaju', 'Jagung', 1.5, '081234567803', 350, 350, 150, 300, 300, 100, 200, 200, 0],
      ['3302142107750003', 'Mulyono', 'Poktan Sri Rejeki', 'Desa Karangsari', 'Padi Sawah', 0.6, '081234567804', 150, 150, 150, 125, 125, 100, 100, 100, 0],
      ['3302145503880005', 'Endang Lestari', 'Poktan Harapan Tani', 'Desa Sidomulyo', 'Kedelai', 1.0, '081234567805', 225, 225, 0, 200, 200, 50, 150, 150, 0],
      ['3302141708710006', 'Bambang Sutrisno', 'Poktan Tani Mulyo', 'Desa Karangsari', 'Padi Sawah', 1.75, '081234567806', 400, 400, 100, 350, 350, 150, 250, 250, 50],
      ['3302142904840007', 'Agus Kurniawan', 'Poktan Makmur Abadi', 'Desa Sukamaju', 'Cabai & Hortikultura', 0.5, '081234567807', 125, 125, 25, 150, 150, 50, 125, 125, 25],
      ['3302146212790008', 'Waginah', 'Poktan Harapan Tani', 'Desa Sidomulyo', 'Padi Sawah', 0.9, '081234567808', 225, 225, 75, 180, 180, 0, 140, 140, 0]
    ];

    for (const f of seedFarmers) {
      insertRecipient.run(...f);
    }

    const firstFarmer = db.prepare('SELECT id, nik, full_name, poktan FROM recipients WHERE nik = ?').get('3302141205780001') as {
      id: number;
      nik: string;
      full_name: string;
      poktan: string;
    };
    const thirdFarmer = db.prepare('SELECT id, nik, full_name, poktan FROM recipients WHERE nik = ?').get('3302140311690002') as {
      id: number;
      nik: string;
      full_name: string;
      poktan: string;
    };

    const insertTx = db.prepare(`
      INSERT INTO transactions (
        receipt_no, recipient_id, recipient_nik, recipient_name, recipient_poktan,
        fertilizer_code, fertilizer_name, quantity_kg, purchase_mode,
        proxy_name, proxy_nik, proxy_relation, has_original_ktp, has_power_of_attorney,
        power_of_attorney_number, special_notes, operator_id, operator_name, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    if (firstFarmer) {
      insertTx.run(
        'TRX-20261128-001',
        firstFarmer.id,
        firstFarmer.nik,
        firstFarmer.full_name,
        firstFarmer.poktan,
        'UREA',
        'Pupuk Urea Bersubsidi',
        100,
        'langsung',
        null,
        null,
        null,
        1,
        0,
        null,
        'Pengambilan langsung oleh petani penerima.',
        0,
        'Pemilik Kios (Riwayat Awal)',
        '2026-11-28 08:45:00'
      );
    }

    if (thirdFarmer) {
      insertTx.run(
        'TRX-20261128-002',
        thirdFarmer.id,
        thirdFarmer.nik,
        thirdFarmer.full_name,
        thirdFarmer.poktan,
        'NPK',
        'NPK Phonska Bersubsidi',
        100,
        'diwakilkan',
        'Rudi Hartono',
        '3302141902950011',
        'Anak Kandung',
        1,
        1,
        null,
        'Diwakilkan anak kandung.',
        0,
        'Penjaga Shift Pagi (Riwayat Awal)',
        '2026-11-28 14:20:00'
      );
    }
  }
}
