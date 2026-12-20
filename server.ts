import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import dotenv from 'dotenv';
import { GoogleGenAI, Type } from '@google/genai';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';
import { db, hashPassword, initDatabase, verifyPassword } from './src/server/db.ts';
import { generateRdkkTemplateBuffer, parseRdkkSpreadsheet } from './src/server/rdkkSpreadsheet.ts';
import type { AuthUser, FertilizerCode, PurchaseMode, UserRole } from './src/types.ts';
import { computeSeasonQuotaSnapshot, getPlantingSeason, getSeasonDateBounds } from './src/utils/season.ts';

dotenv.config();
initDatabase();

const PORT = Number(process.env.PORT) || 3000;
const SESSION_SECRET = process.env.SESSION_SECRET?.trim() || crypto.randomBytes(32).toString('hex');
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000; // 12 jam

interface TokenPayload {
  sub: number;
  username: string;
  fullName: string;
  role: UserRole;
  exp: number;
}

interface AuthedRequest extends Request {
  authUser?: AuthUser;
}

const sseClients = new Set<Response>();

function broadcastStateUpdate(reason: string): void {
  const payload = JSON.stringify({
    type: 'state_updated',
    reason,
    timestamp: new Date().toISOString(),
  });
  for (const client of sseClients) {
    try {
      client.write(`event: state_updated\ndata: ${payload}\n\n`);
    } catch {
      sseClients.delete(client);
    }
  }
}

function signToken(payload: TokenPayload): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyToken(token: string): TokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as TokenPayload;
    if (!parsed || typeof parsed.exp !== 'number' || parsed.exp < Date.now()) {
      return null;
    }
    if (parsed.role !== 'pemilik' && parsed.role !== 'penjaga') {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function safeCompareSecret(input: string, secret: string): boolean {
  const a = crypto.createHash('sha256').update(input).digest();
  const b = crypto.createHash('sha256').update(secret).digest();
  return crypto.timingSafeEqual(a, b);
}

function getSetupStatus() {
  const envPasscodeConfigured = Boolean(process.env.OWNER_PASSCODE && process.env.OWNER_PASSCODE.trim().length > 0);
  const ownerRow = db.prepare("SELECT id FROM users WHERE role = 'pemilik' LIMIT 1").get() as { id: number } | undefined;
  const setupRequired = !ownerRow;
  const storeNameRow = db.prepare("SELECT value FROM app_settings WHERE key = 'store_name'").get() as { value: string } | undefined;
  const storeCodeRow = db.prepare("SELECT value FROM app_settings WHERE key = 'store_code'").get() as { value: string } | undefined;

  return {
    setupRequired,
    envPasscodeConfigured,
    storeName: storeNameRow?.value || 'Kios Tani Makmur Jaya',
    storeCode: storeCodeRow?.value || 'KIOS-RDKK-330214',
  };
}

function requireStaff(req: AuthedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Sesi login diperlukan. Silakan masuk terlebih dahulu.' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  const payload = verifyToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Sesi login tidak valid atau telah berakhir.' });
    return;
  }

  if (payload.sub === 0 && payload.role === 'pemilik') {
    const envPasscode = process.env.OWNER_PASSCODE?.trim();
    if (!envPasscode) {
      res.status(401).json({ error: 'Konfigurasi pemilik berubah. Silakan login ulang.' });
      return;
    }
    req.authUser = {
      id: 0,
      username: payload.username,
      full_name: payload.fullName,
      role: 'pemilik',
      is_active: 1,
    };
    next();
    return;
  }

  const user = db
    .prepare('SELECT id, username, full_name, role, is_active FROM users WHERE id = ?')
    .get(payload.sub) as AuthUser | undefined;

  if (!user || user.is_active !== 1) {
    res.status(401).json({ error: 'Akun petugas tidak ditemukan atau sedang dinonaktifkan.' });
    return;
  }

  req.authUser = user;
  next();
}

function requireOwner(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.authUser || req.authUser.role !== 'pemilik') {
    res.status(403).json({ error: 'Akses ditolak. Fitur ini hanya untuk Pemilik Kios.' });
    return;
  }
  next();
}

function isValidNik(nik: unknown): nik is string {
  return typeof nik === 'string' && /^\d{16}$/.test(nik.trim());
}

function getFertilizerColumns(code: FertilizerCode): { quotaCol: string; usedCol: string } {
  switch (code) {
    case 'UREA':
      return { quotaCol: 'quota_urea_kg', usedCol: 'used_urea_kg' };
    case 'NPK':
      return { quotaCol: 'quota_npk_kg', usedCol: 'used_npk_kg' };
    case 'ORGANIK':
      return { quotaCol: 'quota_organik_kg', usedCol: 'used_organik_kg' };
  }
}

function getAllocationSettings() {
  const rows = db
    .prepare(
      "SELECT key, value FROM app_settings WHERE key IN ('alloc_pct_urea', 'alloc_pct_npk', 'alloc_pct_organik', 'alloc_updated_at')"
    )
    .all() as Array<{ key: string; value: string }>;
  const map = new Map(rows.map((r) => [r.key, r.value]));
  return {
    pct_urea: Number(map.get('alloc_pct_urea') ?? '100') || 0,
    pct_npk: Number(map.get('alloc_pct_npk') ?? '100') || 0,
    pct_organik: Number(map.get('alloc_pct_organik') ?? '100') || 0,
    updated_at: map.get('alloc_updated_at') ?? null,
  };
}

function buildMonthlySalesSummary(
  stocks: Array<{ code: FertilizerCode; name: string; price_per_kg: number }>
) {
  const now = new Date();
  const jakartaParts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(now);
  const yearPart = jakartaParts.find((p) => p.type === 'year')?.value ?? String(now.getUTCFullYear());
  const monthPart = jakartaParts.find((p) => p.type === 'month')?.value ?? String(now.getUTCMonth() + 1).padStart(2, '0');
  const monthKey = `${yearPart}-${monthPart}`;

  const rawLabel = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    month: 'long',
    year: 'numeric',
  }).format(now);
  const monthLabel = rawLabel.charAt(0).toUpperCase() + rawLabel.slice(1);

  const rows = db
    .prepare(
      `
      SELECT
        fertilizer_code,
        COALESCE(SUM(quantity_kg), 0) AS total_kg,
        COUNT(*) AS transaction_count
      FROM transactions
      WHERE strftime('%Y-%m', datetime(created_at, '+7 hours')) = ?
      GROUP BY fertilizer_code
    `
    )
    .all(monthKey) as Array<{
    fertilizer_code: FertilizerCode;
    total_kg: number;
    transaction_count: number;
  }>;

  const byCode = new Map(rows.map((row) => [row.fertilizer_code, row]));
  const byFertilizer = stocks.map((stock) => {
    const match = byCode.get(stock.code);
    return {
      fertilizer_code: stock.code,
      fertilizer_name: stock.name,
      total_kg: Number(match?.total_kg ?? 0),
      transaction_count: Number(match?.transaction_count ?? 0),
      price_per_kg: Number(stock.price_per_kg ?? 0),
    };
  });

  const totalKg = byFertilizer.reduce((sum, item) => sum + item.total_kg, 0);
  const totalTransactions = byFertilizer.reduce((sum, item) => sum + item.transaction_count, 0);

  return {
    month_key: monthKey,
    month_label: monthLabel,
    total_kg: totalKg,
    total_transactions: totalTransactions,
    by_fertilizer: byFertilizer,
  };
}

function buildDashboardData(role: UserRole) {
  const storeNameRow = db.prepare("SELECT value FROM app_settings WHERE key = 'store_name'").get() as { value: string } | undefined;
  const storeCodeRow = db.prepare("SELECT value FROM app_settings WHERE key = 'store_code'").get() as { value: string } | undefined;
  const stocks = db.prepare('SELECT * FROM fertilizer_stocks ORDER BY id ASC').all() as Array<{
    id: number;
    code: FertilizerCode;
    name: string;
    unit: string;
    stock_kg: number;
    price_per_kg: number;
    updated_at: string;
  }>;
  const recipients = db.prepare('SELECT * FROM recipients ORDER BY full_name ASC').all();
  const transactions = db.prepare('SELECT * FROM transactions ORDER BY datetime(created_at) DESC, id DESC LIMIT 200').all();
  const stockMovements = db.prepare('SELECT * FROM stock_movements ORDER BY datetime(created_at) DESC, id DESC LIMIT 100').all();
  const distributorRestocks = db
    .prepare('SELECT * FROM distributor_restocks ORDER BY nota_date DESC, id DESC LIMIT 200')
    .all();
  const allocationHistory = db
    .prepare('SELECT * FROM allocation_history ORDER BY datetime(created_at) DESC, id DESC LIMIT 30')
    .all();
  const staff =
    role === 'pemilik'
      ? db.prepare('SELECT id, username, full_name, role, nik, is_active, created_at FROM users ORDER BY id ASC').all()
      : [];

  return {
    storeName: storeNameRow?.value || 'Kios Tani Makmur Jaya',
    storeCode: storeCodeRow?.value || 'KIOS-RDKK-330214',
    stocks,
    recipients,
    transactions,
    stockMovements,
    distributorRestocks,
    staff,
    allocationSettings: getAllocationSettings(),
    allocationHistory,
    monthlySummary: buildMonthlySalesSummary(stocks),
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '256kb' }));

  // Auth status
  app.get('/api/auth/status', (_req, res) => {
    res.json(getSetupStatus());
  });

  // First-run owner account claim
  app.post('/api/auth/bootstrap', (req, res) => {
    const status = getSetupStatus();
    if (!status.setupRequired) {
      res.status(409).json({ error: 'Akun pemilik sudah diaktifkan sebelumnya.' });
      return;
    }

    const { username, full_name, password, store_name, store_code } = req.body ?? {};
    if (typeof username !== 'string' || !/^[a-zA-Z0-9._-]{3,32}$/.test(username.trim())) {
      res.status(400).json({ error: 'Username harus 3–32 karakter (huruf, angka, titik, atau garis bawah).' });
      return;
    }
    if (typeof full_name !== 'string' || full_name.trim().length < 2 || full_name.trim().length > 80) {
      res.status(400).json({ error: 'Nama lengkap pemilik harus 2–80 karakter.' });
      return;
    }
    if (typeof password !== 'string' || password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'Kata sandi minimal 6 karakter.' });
      return;
    }

    const cleanUsername = username.trim().toLowerCase();
    const cleanName = full_name.trim();
    const pwHash = hashPassword(password);

    try {
      db.exec('BEGIN IMMEDIATE');
      const existingOwner = db.prepare("SELECT id FROM users WHERE role = 'pemilik' LIMIT 1").get();
      if (existingOwner) {
        db.exec('ROLLBACK');
        res.status(409).json({ error: 'Akun pemilik sudah diaktifkan.' });
        return;
      }

      if (typeof store_name === 'string' && store_name.trim().length >= 3 && store_name.trim().length <= 80) {
        db.prepare("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('store_name', ?)").run(store_name.trim());
      }
      if (typeof store_code === 'string' && store_code.trim().length >= 3 && store_code.trim().length <= 40) {
        db.prepare("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('store_code', ?)").run(store_code.trim());
      }

      const info = db
        .prepare("INSERT INTO users (username, full_name, role, nik, password_hash, is_active) VALUES (?, ?, 'pemilik', NULL, ?, 1)")
        .run(cleanUsername, cleanName, pwHash);

      db.exec('COMMIT');

      const userId = Number(info.lastInsertRowid);
      const user: AuthUser = {
        id: userId,
        username: cleanUsername,
        full_name: cleanName,
        role: 'pemilik',
        is_active: 1,
      };
      const token = signToken({
        sub: userId,
        username: cleanUsername,
        fullName: cleanName,
        role: 'pemilik',
        exp: Date.now() + TOKEN_TTL_MS,
      });

      res.status(201).json({ token, user });
    } catch {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      res.status(400).json({ error: 'Gagal mengaktifkan akun pemilik. Pastikan username belum terpakai.' });
    }
  });

  // Staff / Owner Login
  app.post('/api/auth/login', (req, res) => {
    const { username, password } = req.body ?? {};
    if (typeof username !== 'string' || typeof password !== 'string' || !username.trim() || !password) {
      res.status(400).json({ error: 'Username dan kata sandi wajib diisi.' });
      return;
    }

    const cleanUsername = username.trim().toLowerCase();
    const envPasscode = process.env.OWNER_PASSCODE?.trim();

    if (envPasscode && (cleanUsername === 'pemilik' || cleanUsername === 'admin') && safeCompareSecret(password, envPasscode)) {
      const dbOwner = db.prepare("SELECT id, username, full_name, role, is_active FROM users WHERE role = 'pemilik' LIMIT 1").get() as
        | AuthUser
        | undefined;
      const user: AuthUser = dbOwner ?? {
        id: 0,
        username: 'pemilik',
        full_name: 'Pemilik Kios',
        role: 'pemilik',
        is_active: 1,
      };
      const token = signToken({
        sub: user.id,
        username: user.username,
        fullName: user.full_name,
        role: 'pemilik',
        exp: Date.now() + TOKEN_TTL_MS,
      });
      res.json({ token, user });
      return;
    }

    const userRow = db
      .prepare('SELECT id, username, full_name, role, password_hash, is_active FROM users WHERE LOWER(username) = ?')
      .get(cleanUsername) as (AuthUser & { password_hash: string }) | undefined;

    if (!userRow || userRow.is_active !== 1) {
      res.status(401).json({ error: 'Username atau kata sandi salah, atau akun tidak aktif.' });
      return;
    }

    const envOwnerOverride =
      envPasscode && userRow.role === 'pemilik' && safeCompareSecret(password, envPasscode);

    if (!envOwnerOverride && !verifyPassword(password, userRow.password_hash)) {
      res.status(401).json({ error: 'Username atau kata sandi salah.' });
      return;
    }

    const user: AuthUser = {
      id: userRow.id,
      username: userRow.username,
      full_name: userRow.full_name,
      role: userRow.role,
      is_active: userRow.is_active,
    };

    const token = signToken({
      sub: user.id,
      username: user.username,
      fullName: user.full_name,
      role: user.role,
      exp: Date.now() + TOKEN_TTL_MS,
    });

    res.json({ token, user });
  });

  app.get('/api/auth/me', requireStaff, (req: AuthedRequest, res) => {
    res.json({ user: req.authUser });
  });

  // Public Farmer Quota Lookup (No login required — lookup by 16-digit NIK)
  function lookupRecipientQuotaByNik(rawNik: unknown) {
    if (!isValidNik(rawNik)) {
      return { status: 400 as const, body: { error: 'NIK penerima harus tepat 16 digit angka.' } };
    }

    const cleanNik = rawNik.trim();
    const recipient = db
      .prepare(
        `SELECT id, nik, full_name, poktan, village, commodity, land_area_ha,
                plan_urea_kg, plan_urea_mt1_kg, plan_urea_mt2_kg, plan_urea_mt3_kg, quota_urea_kg, used_urea_kg,
                plan_npk_kg, plan_npk_mt1_kg, plan_npk_mt2_kg, plan_npk_mt3_kg, quota_npk_kg, used_npk_kg,
                plan_organik_kg, plan_organik_mt1_kg, plan_organik_mt2_kg, plan_organik_mt3_kg, quota_organik_kg, used_organik_kg,
                is_active, created_at, updated_at
         FROM recipients WHERE nik = ?`
      )
      .get(cleanNik) as
      | { id: number; nik: string; full_name: string; is_active: number }
      | undefined;

    if (!recipient) {
      return {
        status: 404 as const,
        body: { error: 'NIK tidak terdaftar sebagai penerima pupuk bersubsidi pada kios ini.' },
      };
    }

    const transactions = db
      .prepare(
        `SELECT id, receipt_no, recipient_id, recipient_nik, recipient_name, recipient_poktan,
                fertilizer_code, fertilizer_name, quantity_kg, purchase_mode,
                proxy_name, proxy_relation, has_original_ktp, has_power_of_attorney,
                special_notes, operator_name, created_at
         FROM transactions
         WHERE recipient_id = ?
         ORDER BY datetime(created_at) DESC, id DESC
         LIMIT 50`
      )
      .all(recipient.id);

    const status = getSetupStatus();
    return {
      status: 200 as const,
      body: {
        recipient: { ...recipient, phone: '' },
        transactions,
        storeName: status.storeName,
        storeCode: status.storeCode,
      },
    };
  }

  app.get('/api/portal/quota', (req, res) => {
    const result = lookupRecipientQuotaByNik(req.query.nik);
    res.status(result.status).json(result.body);
  });

  app.post('/api/portal/verify-recipient', (req, res) => {
    const { nik } = req.body ?? {};
    const result = lookupRecipientQuotaByNik(nik);
    res.status(result.status).json(result.body);
  });

  // Real-time SSE stream for authenticated store owner / staff
  app.get('/api/events', requireStaff, (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    sseClients.add(res);
    res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, timestamp: new Date().toISOString() })}\n\n`);

    const heartbeat = setInterval(() => {
      try {
        res.write(`event: heartbeat\ndata: ${JSON.stringify({ timestamp: new Date().toISOString() })}\n\n`);
      } catch {
        clearInterval(heartbeat);
        sseClients.delete(res);
      }
    }, 25000);

    req.on('close', () => {
      clearInterval(heartbeat);
      sseClients.delete(res);
    });
  });

  // Dashboard snapshot
  app.get('/api/dashboard', requireStaff, (req: AuthedRequest, res) => {
    res.json(buildDashboardData(req.authUser!.role));
  });

  // Lookup registered farmer by NIK before deduction
  app.get('/api/recipients/lookup', requireStaff, (req, res) => {
    const nik = typeof req.query.nik === 'string' ? req.query.nik.trim() : '';
    if (!isValidNik(nik)) {
      res.status(400).json({ error: 'NIK harus tepat 16 digit angka.' });
      return;
    }

    const recipient = db.prepare('SELECT * FROM recipients WHERE nik = ?').get(nik);
    if (!recipient) {
      res.status(404).json({
        error: 'NIK tidak terdaftar dalam database penerima pupuk bersubsidi. Penjualan kepada pihak tidak terdaftar ditolak.',
      });
      return;
    }

    res.json({ recipient });
  });

  // Deduct farmer quota & store stock atomically (supports 1 or more fertilizers at once)
  app.post('/api/transactions', requireStaff, (req: AuthedRequest, res) => {
    const {
      recipient_nik,
      fertilizer_code,
      quantity_kg,
      items,
      purchase_mode,
      proxy_name,
      proxy_nik,
      proxy_relation,
      special_notes,
      has_stamped_statement,
    } = req.body ?? {};
    const hasStampedStatement = Boolean(has_stamped_statement);

    if (!isValidNik(recipient_nik)) {
      res.status(400).json({ error: 'NIK penerima harus tepat 16 digit angka.' });
      return;
    }

    const rawItems: Array<{ fertilizer_code?: unknown; quantity_kg?: unknown }> = Array.isArray(items)
      ? items
      : fertilizer_code !== undefined || quantity_kg !== undefined
        ? [{ fertilizer_code, quantity_kg }]
        : [];

    if (rawItems.length === 0) {
      res.status(400).json({ error: 'Pilih minimal satu jenis pupuk untuk ditebus.' });
      return;
    }

    if (rawItems.length > 3) {
      res.status(400).json({ error: 'Maksimal 3 jenis pupuk dalam satu transaksi penebusan.' });
      return;
    }

    const cleanItems: Array<{ fertilizer_code: FertilizerCode; quantity_kg: number }> = [];
    const seenCodes = new Set<FertilizerCode>();

    for (const item of rawItems) {
      const code = item?.fertilizer_code;
      if (code !== 'UREA' && code !== 'NPK' && code !== 'ORGANIK') {
        res.status(400).json({ error: 'Jenis pupuk tidak valid.' });
        return;
      }
      if (seenCodes.has(code)) {
        res.status(400).json({ error: `Jenis pupuk ${code} tidak boleh duplikat dalam satu penebusan.` });
        return;
      }
      const qty = Number(item?.quantity_kg);
      if (!Number.isFinite(qty) || qty <= 0 || qty > 5000) {
        res.status(400).json({
          error: `Jumlah pengambilan ${code} harus lebih dari 0 kg dan maksimal 5.000 kg.`,
        });
        return;
      }
      if (code === 'ORGANIK' && (!Number.isInteger(qty) || qty % 40 !== 0)) {
        res.status(400).json({
          error: 'Pupuk Organik (Petroganik) hanya bisa ditebus dalam kelipatan 40 kg (1 sak = 40 kg), tidak boleh pecahan.',
        });
        return;
      }
      seenCodes.add(code);
      cleanItems.push({ fertilizer_code: code, quantity_kg: qty });
    }

    const mode: PurchaseMode | null =
      purchase_mode === 'langsung' || purchase_mode === 'diwakilkan' ? purchase_mode : null;
    if (!mode) {
      res.status(400).json({ error: 'Metode pengambilan harus dipilih (Langsung atau Diwakilkan).' });
      return;
    }

    let cleanProxyName: string | null = null;
    let cleanProxyNik: string | null = null;
    let cleanProxyRelation: string | null = null;

    if (mode === 'diwakilkan') {
      if (typeof proxy_name !== 'string' || proxy_name.trim().length < 2 || proxy_name.trim().length > 80) {
        res.status(400).json({ error: 'Nama lengkap wakil wajib diisi (2–80 karakter).' });
        return;
      }
      const trimmedProxyNik = typeof proxy_nik === 'string' ? proxy_nik.trim() : '';
      if (trimmedProxyNik.length > 0) {
        if (!isValidNik(trimmedProxyNik)) {
          res.status(400).json({ error: 'Jika diisi, NIK wakil harus tepat 16 digit angka.' });
          return;
        }
        if (trimmedProxyNik === recipient_nik.trim()) {
          res.status(400).json({ error: 'NIK wakil tidak boleh sama dengan NIK penerima asli.' });
          return;
        }
      }
      if (typeof proxy_relation !== 'string' || proxy_relation.trim().length < 2 || proxy_relation.trim().length > 50) {
        res.status(400).json({
          error: 'Hubungan keluarga dengan penerima asli wajib diisi (mis. Anak, Istri, Suami, Saudara).',
        });
        return;
      }
      cleanProxyName = proxy_name.trim();
      cleanProxyNik = trimmedProxyNik.length > 0 ? trimmedProxyNik : null;
      cleanProxyRelation = proxy_relation.trim();
    }

    const cleanNotes =
      typeof special_notes === 'string' && special_notes.trim().length > 0
        ? special_notes.trim().slice(0, 400)
        : null;

    try {
      db.exec('BEGIN IMMEDIATE');

      const recipient = db.prepare('SELECT * FROM recipients WHERE nik = ?').get(recipient_nik.trim()) as
        | Record<string, any>
        | undefined;

      if (!recipient) {
        db.exec('ROLLBACK');
        res.status(403).json({
          error: 'NIK tidak terdaftar dalam database penerima subsidi. Hanya penerima terdaftar yang dapat menebus pupuk.',
        });
        return;
      }

      if (recipient.is_active !== 1) {
        db.exec('ROLLBACK');
        res.status(403).json({ error: 'Status penerima subsidi ini sedang nonaktif dan tidak dapat melakukan penebusan.' });
        return;
      }

      const currentSeason = getPlantingSeason();
      const seasonBounds = getSeasonDateBounds(currentSeason);
      const seasonUsedStmt = db.prepare(
        `SELECT COALESCE(SUM(quantity_kg), 0) AS total_used
         FROM transactions
         WHERE recipient_id = ?
           AND fertilizer_code = ?
           AND datetime(created_at) >= datetime(?)
           AND datetime(created_at) <= datetime(?)`
      );
      let usedStampedStatement = false;
      const outOfSeasonNotes: string[] = [];

      const validatedItems: Array<{
        fertilizer_code: FertilizerCode;
        quantity_kg: number;
        quotaCol: string;
        usedCol: string;
        stockName: string;
      }> = [];

      for (const item of cleanItems) {
        const { quotaCol, usedCol } = getFertilizerColumns(item.fertilizer_code);
        const quotaTotal = Number(recipient[quotaCol] ?? 0);
        const quotaUsed = Number(recipient[usedCol] ?? 0);
        const quotaRemaining = Math.max(0, quotaTotal - quotaUsed);

        if (item.quantity_kg > quotaRemaining) {
          db.exec('ROLLBACK');
          res.status(409).json({
            code: 'ANNUAL_QUOTA_EXCEEDED',
            error: `Sisa kuota tahunan ${item.fertilizer_code} untuk ${recipient.full_name} hanya ${quotaRemaining} kg. Pengambilan ${item.quantity_kg} kg melebihi kuota.`,
            details: {
              fertilizer_code: item.fertilizer_code,
              requested_kg: item.quantity_kg,
              remaining_kg: quotaRemaining,
              quota_total_kg: quotaTotal,
              quota_used_kg: quotaUsed,
              season_label: currentSeason.label,
            },
          });
          return;
        }

        const usedInSeasonRow = seasonUsedStmt.get(
          recipient.id,
          item.fertilizer_code,
          seasonBounds.start,
          seasonBounds.end
        ) as { total_used: number } | undefined;
        const usedInSeason = Number(usedInSeasonRow?.total_used ?? 0);
        const seasonSnapshot = computeSeasonQuotaSnapshot(recipient, item.fertilizer_code, usedInSeason, currentSeason);

        if (seasonSnapshot.hasSeasonData && item.quantity_kg > seasonSnapshot.mtRemainingKg) {
          if (!hasStampedStatement) {
            db.exec('ROLLBACK');
            res.status(409).json({
              code: 'SEASON_QUOTA_EXCEEDED',
              error: `Kuota ${item.fertilizer_code} pada ${currentSeason.label} tidak cukup (sisa ${seasonSnapshot.mtRemainingKg} kg, diminta ${item.quantity_kg} kg). Tebus lintas musim tanam wajib surat pernyataan bermeterai.`,
              details: {
                fertilizer_code: item.fertilizer_code,
                season_code: currentSeason.code,
                season_label: currentSeason.label,
                requested_kg: item.quantity_kg,
                mt_plan_kg: seasonSnapshot.mtPlanKg,
                mt_approved_kg: seasonSnapshot.mtApprovedKg,
                mt_used_kg: seasonSnapshot.mtUsedKg,
                mt_remaining_kg: seasonSnapshot.mtRemainingKg,
                annual_remaining_kg: seasonSnapshot.annualRemainingKg,
              },
            });
            return;
          }
          usedStampedStatement = true;
          outOfSeasonNotes.push(
            `${item.fertilizer_code} (${item.quantity_kg} kg > sisa ${currentSeason.code} ${seasonSnapshot.mtRemainingKg} kg)`
          );
        }

        const stock = db.prepare('SELECT * FROM fertilizer_stocks WHERE code = ?').get(item.fertilizer_code) as
          | { id: number; name: string; stock_kg: number }
          | undefined;

        if (!stock || stock.stock_kg < item.quantity_kg) {
          db.exec('ROLLBACK');
          res.status(409).json({
            code: 'INSUFFICIENT_STOCK',
            error: `Stok gudang toko untuk ${item.fertilizer_code} tidak mencukupi (tersedia ${stock?.stock_kg ?? 0} kg, diminta ${item.quantity_kg} kg).`,
            details: {
              fertilizer_code: item.fertilizer_code,
              requested_kg: item.quantity_kg,
              available_kg: stock?.stock_kg ?? 0,
              season_label: currentSeason.label,
            },
          });
          return;
        }

        validatedItems.push({
          fertilizer_code: item.fertilizer_code,
          quantity_kg: item.quantity_kg,
          quotaCol,
          usedCol,
          stockName: stock.name,
        });
      }

      const finalNotes = usedStampedStatement
        ? [
            cleanNotes,
            `[Tebus luar ${currentSeason.code} (${currentSeason.shortMonths}) — surat pernyataan bermeterai: ${outOfSeasonNotes.join(', ')}]`,
          ]
            .filter(Boolean)
            .join(' ')
            .slice(0, 400)
        : cleanNotes;

      const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      const randPart = crypto.randomBytes(2).toString('hex').toUpperCase();
      const baseReceipt = `TRX-${datePart}-${randPart}`;
      const operator = req.authUser!;
      const insertedIds: number[] = [];

      const insertStmt = db.prepare(
        `INSERT INTO transactions (
          receipt_no, recipient_id, recipient_nik, recipient_name, recipient_poktan,
          fertilizer_code, fertilizer_name, quantity_kg, purchase_mode,
          proxy_name, proxy_nik, proxy_relation, has_original_ktp, has_power_of_attorney,
          power_of_attorney_number, special_notes, operator_id, operator_name
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );

      for (let i = 0; i < validatedItems.length; i++) {
        const item = validatedItems[i];
        db.prepare(`UPDATE recipients SET ${item.usedCol} = ${item.usedCol} + ?, updated_at = datetime('now') WHERE id = ?`).run(
          item.quantity_kg,
          recipient.id
        );
        db.prepare("UPDATE fertilizer_stocks SET stock_kg = stock_kg - ?, updated_at = datetime('now') WHERE code = ?").run(
          item.quantity_kg,
          item.fertilizer_code
        );

        const receiptNo = validatedItems.length === 1 ? baseReceipt : `${baseReceipt}-${i + 1}`;
        const txInfo = insertStmt.run(
          receiptNo,
          recipient.id,
          recipient.nik,
          recipient.full_name,
          recipient.poktan,
          item.fertilizer_code,
          item.stockName,
          item.quantity_kg,
          mode,
          cleanProxyName,
          cleanProxyNik,
          cleanProxyRelation,
          1,
          mode === 'diwakilkan' ? 1 : 0,
          null,
          finalNotes,
          operator.id,
          operator.full_name
        );
        insertedIds.push(Number(txInfo.lastInsertRowid));
      }

      db.exec('COMMIT');
      broadcastStateUpdate('transaction_created');

      const placeholders = insertedIds.map(() => '?').join(', ');
      const createdTxs = db
        .prepare(`SELECT * FROM transactions WHERE id IN (${placeholders}) ORDER BY id ASC`)
        .all(...insertedIds);

      res.status(201).json({
        transaction: createdTxs[0],
        transactions: createdTxs,
        batch_receipt: baseReceipt,
        season: currentSeason,
        usedStampedStatement,
      });
    } catch {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      res.status(500).json({ error: 'Terjadi kesalahan saat menyimpan transaksi penebusan kuota.' });
    }
  });

  // Owner: Cancel / delete a farmer redemption transaction (reverts warehouse stock & farmer used quota)
  app.delete('/api/transactions/:id', requireStaff, requireOwner, (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'ID transaksi tidak valid.' });
      return;
    }

    try {
      db.exec('BEGIN IMMEDIATE');

      const tx = db
        .prepare(
          'SELECT id, receipt_no, recipient_id, recipient_name, fertilizer_code, quantity_kg FROM transactions WHERE id = ?'
        )
        .get(id) as
        | {
            id: number;
            receipt_no: string;
            recipient_id: number;
            recipient_name: string;
            fertilizer_code: FertilizerCode;
            quantity_kg: number;
          }
        | undefined;

      if (!tx) {
        db.exec('ROLLBACK');
        res.status(404).json({ error: 'Transaksi penebusan tidak ditemukan.' });
        return;
      }

      db.prepare("UPDATE fertilizer_stocks SET stock_kg = stock_kg + ?, updated_at = datetime('now') WHERE code = ?").run(
        tx.quantity_kg,
        tx.fertilizer_code
      );

      const usedCol =
        tx.fertilizer_code === 'UREA'
          ? 'used_urea_kg'
          : tx.fertilizer_code === 'NPK'
            ? 'used_npk_kg'
            : 'used_organik_kg';

      db.prepare(
        `UPDATE recipients
         SET ${usedCol} = MAX(0, ${usedCol} - ?), updated_at = datetime('now')
         WHERE id = ?`
      ).run(tx.quantity_kg, tx.recipient_id);

      db.prepare(
        'INSERT INTO stock_movements (fertilizer_code, delta_kg, reason, operator_name) VALUES (?, ?, ?, ?)'
      ).run(
        tx.fertilizer_code,
        tx.quantity_kg,
        `Pembatalan transaksi salah input (${tx.receipt_no} - ${tx.recipient_name})`,
        req.authUser!.full_name
      );

      db.prepare('DELETE FROM transactions WHERE id = ?').run(tx.id);

      db.exec('COMMIT');
      broadcastStateUpdate('transaction_cancelled');
      res.json({ deletedId: tx.id });
    } catch {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      res.status(500).json({ error: 'Gagal membatalkan transaksi penebusan.' });
    }
  });

  // Owner: Add new farmer to RDKK Petani (planned quota) & derive approved quota from active %
  app.post('/api/recipients', requireStaff, requireOwner, (req, res) => {
    const {
      nik,
      full_name,
      poktan,
      village,
      commodity,
      land_area_ha,
      phone,
      plan_urea_kg,
      plan_npk_kg,
      plan_organik_kg,
      quota_urea_kg,
      quota_npk_kg,
      quota_organik_kg,
    } = req.body ?? {};

    if (!isValidNik(nik)) {
      res.status(400).json({ error: 'NIK petani harus tepat 16 digit angka.' });
      return;
    }
    if (typeof full_name !== 'string' || full_name.trim().length < 2 || full_name.trim().length > 80) {
      res.status(400).json({ error: 'Nama lengkap petani harus 2–80 karakter.' });
      return;
    }
    if (typeof poktan !== 'string' || poktan.trim().length < 2 || poktan.trim().length > 80) {
      res.status(400).json({ error: 'Nama Kelompok Tani (Poktan) wajib diisi.' });
      return;
    }
    if (typeof village !== 'string' || village.trim().length < 2 || village.trim().length > 80) {
      res.status(400).json({ error: 'Nama desa/dusun wajib diisi.' });
      return;
    }
    if (typeof commodity !== 'string' || commodity.trim().length < 2 || commodity.trim().length > 60) {
      res.status(400).json({ error: 'Komoditas tanam wajib diisi.' });
      return;
    }

    const area = Number(land_area_ha);
    const pUrea = Number(plan_urea_kg ?? quota_urea_kg ?? 0);
    const pNpk = Number(plan_npk_kg ?? quota_npk_kg ?? 0);
    const pOrg = Number(plan_organik_kg ?? quota_organik_kg ?? 0);

    if (!Number.isFinite(area) || area <= 0 || area > 100) {
      res.status(400).json({ error: 'Luas lahan harus angka positif yang valid (maksimal 100 Ha).' });
      return;
    }
    if (
      !Number.isFinite(pUrea) || pUrea < 0 || pUrea > 50000 ||
      !Number.isFinite(pNpk) || pNpk < 0 || pNpk > 50000 ||
      !Number.isFinite(pOrg) || pOrg < 0 || pOrg > 50000
    ) {
      res.status(400).json({ error: 'Nilai rencana RDKK pupuk tidak valid.' });
      return;
    }

    const alloc = getAllocationSettings();
    const qUrea = Math.round(pUrea * (alloc.pct_urea / 100));
    const qNpk = Math.round(pNpk * (alloc.pct_npk / 100));
    const qOrg = Math.round(pOrg * (alloc.pct_organik / 100));
    const cleanPhone = typeof phone === 'string' ? phone.trim().slice(0, 20) : '';

    try {
      const info = db
        .prepare(
          `INSERT INTO recipients (
            nik, full_name, poktan, village, commodity, land_area_ha, phone,
            plan_urea_kg, quota_urea_kg, plan_npk_kg, quota_npk_kg, plan_organik_kg, quota_organik_kg
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          nik.trim(),
          full_name.trim(),
          poktan.trim(),
          village.trim(),
          commodity.trim(),
          area,
          cleanPhone,
          pUrea,
          qUrea,
          pNpk,
          qNpk,
          pOrg,
          qOrg
        );

      broadcastStateUpdate('recipient_added');
      const created = db.prepare('SELECT * FROM recipients WHERE id = ?').get(Number(info.lastInsertRowid));
      res.status(201).json({ recipient: created });
    } catch {
      res.status(409).json({ error: 'NIK tersebut sudah terdaftar dalam database RDKK petani.' });
    }
  });

  // Owner: Update recipient identity, RDKK planned quotas, or approved quotas
  app.patch('/api/recipients/:id', requireStaff, requireOwner, (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'ID penerima tidak valid.' });
      return;
    }

    const existing = db.prepare('SELECT * FROM recipients WHERE id = ?').get(id) as Record<string, any> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Data penerima tidak ditemukan.' });
      return;
    }

    const nextNik = req.body?.nik !== undefined ? String(req.body.nik).trim() : String(existing.nik);
    const nextFullName =
      req.body?.full_name !== undefined ? String(req.body.full_name).trim() : String(existing.full_name);
    const nextPoktan = req.body?.poktan !== undefined ? String(req.body.poktan).trim() : String(existing.poktan);
    const nextVillage = req.body?.village !== undefined ? String(req.body.village).trim() : String(existing.village);
    const nextCommodity =
      req.body?.commodity !== undefined ? String(req.body.commodity).trim() : String(existing.commodity);
    const nextPhone = req.body?.phone !== undefined ? String(req.body.phone).trim().slice(0, 20) : String(existing.phone || '');
    const nextArea =
      req.body?.land_area_ha !== undefined ? Number(req.body.land_area_ha) : Number(existing.land_area_ha);

    const pUrea = req.body?.plan_urea_kg !== undefined ? Number(req.body.plan_urea_kg) : Number(existing.plan_urea_kg);
    const pNpk = req.body?.plan_npk_kg !== undefined ? Number(req.body.plan_npk_kg) : Number(existing.plan_npk_kg);
    const pOrg = req.body?.plan_organik_kg !== undefined ? Number(req.body.plan_organik_kg) : Number(existing.plan_organik_kg);

    const alloc = getAllocationSettings();
    const recalcFromPlan =
      Boolean(req.body?.recalculate_from_plan) ||
      (req.body?.plan_urea_kg !== undefined && req.body?.quota_urea_kg === undefined);

    const qUrea =
      req.body?.quota_urea_kg !== undefined
        ? Number(req.body.quota_urea_kg)
        : recalcFromPlan
          ? Math.max(Number(existing.used_urea_kg), Math.round(pUrea * (alloc.pct_urea / 100)))
          : Number(existing.quota_urea_kg);
    const qNpk =
      req.body?.quota_npk_kg !== undefined
        ? Number(req.body.quota_npk_kg)
        : recalcFromPlan
          ? Math.max(Number(existing.used_npk_kg), Math.round(pNpk * (alloc.pct_npk / 100)))
          : Number(existing.quota_npk_kg);
    const qOrg =
      req.body?.quota_organik_kg !== undefined
        ? Number(req.body.quota_organik_kg)
        : recalcFromPlan
          ? Math.max(Number(existing.used_organik_kg), Math.round(pOrg * (alloc.pct_organik / 100)))
          : Number(existing.quota_organik_kg);

    const isActive =
      req.body?.is_active !== undefined ? (req.body.is_active ? 1 : 0) : Number(existing.is_active);

    if (!isValidNik(nextNik)) {
      res.status(400).json({ error: 'NIK petani harus tepat 16 digit angka.' });
      return;
    }
    if (nextFullName.length < 2 || nextFullName.length > 80) {
      res.status(400).json({ error: 'Nama lengkap petani harus 2–80 karakter.' });
      return;
    }
    if (nextPoktan.length < 2 || nextPoktan.length > 80) {
      res.status(400).json({ error: 'Nama Kelompok Tani (Poktan) wajib diisi.' });
      return;
    }
    if (nextVillage.length < 1 || nextVillage.length > 80) {
      res.status(400).json({ error: 'Nama desa/dusun wajib diisi.' });
      return;
    }
    if (nextCommodity.length < 2 || nextCommodity.length > 60) {
      res.status(400).json({ error: 'Komoditas tanam wajib diisi.' });
      return;
    }
    if (!Number.isFinite(nextArea) || nextArea <= 0 || nextArea > 100) {
      res.status(400).json({ error: 'Luas lahan harus angka positif yang valid (maksimal 100 Ha).' });
      return;
    }
    if (
      !Number.isFinite(pUrea) || pUrea < 0 || pUrea > 50000 ||
      !Number.isFinite(pNpk) || pNpk < 0 || pNpk > 50000 ||
      !Number.isFinite(pOrg) || pOrg < 0 || pOrg > 50000
    ) {
      res.status(400).json({ error: 'Nilai rencana RDKK tidak valid.' });
      return;
    }
    if (
      !Number.isFinite(qUrea) || qUrea < Number(existing.used_urea_kg) || qUrea > 50000 ||
      !Number.isFinite(qNpk) || qNpk < Number(existing.used_npk_kg) || qNpk > 50000 ||
      !Number.isFinite(qOrg) || qOrg < Number(existing.used_organik_kg) || qOrg > 50000
    ) {
      res.status(400).json({ error: 'Kuota disetujui tidak valid atau lebih kecil dari jumlah yang sudah ditebus petani.' });
      return;
    }

    try {
      db.prepare(
        `UPDATE recipients
         SET nik = ?, full_name = ?, poktan = ?, village = ?, commodity = ?, land_area_ha = ?, phone = ?,
             plan_urea_kg = ?, quota_urea_kg = ?,
             plan_npk_kg = ?, quota_npk_kg = ?,
             plan_organik_kg = ?, quota_organik_kg = ?,
             is_active = ?, updated_at = datetime('now')
         WHERE id = ?`
      ).run(
        nextNik,
        nextFullName,
        nextPoktan,
        nextVillage,
        nextCommodity,
        nextArea,
        nextPhone,
        pUrea,
        qUrea,
        pNpk,
        qNpk,
        pOrg,
        qOrg,
        isActive,
        id
      );

      broadcastStateUpdate('recipient_updated');
      const updated = db.prepare('SELECT * FROM recipients WHERE id = ?').get(id);
      res.json({ recipient: updated });
    } catch {
      res.status(409).json({ error: 'NIK tersebut sudah digunakan oleh penerima lain.' });
    }
  });

  // Owner: Generate government-approved quotas from RDKK Petani plans using configurable % (supports addendums)
  app.post('/api/allocations/generate', requireStaff, requireOwner, (req: AuthedRequest, res) => {
    const pctUrea = Number(req.body?.pct_urea);
    const pctNpk = Number(req.body?.pct_npk);
    const pctOrganik = Number(req.body?.pct_organik);
    const rawNote = typeof req.body?.note === 'string' ? req.body.note.trim() : '';
    const note = rawNote.slice(0, 200) || `Penetapan / Adendum (Urea ${pctUrea}%, NPK ${pctNpk}%, Organik ${pctOrganik}%)`;

    if (
      !Number.isFinite(pctUrea) || pctUrea < 0 || pctUrea > 200 ||
      !Number.isFinite(pctNpk) || pctNpk < 0 || pctNpk > 200 ||
      !Number.isFinite(pctOrganik) || pctOrganik < 0 || pctOrganik > 200
    ) {
      res.status(400).json({ error: 'Persentase kuota pemerintah harus antara 0% sampai 200%.' });
      return;
    }

    const cleanUrea = Math.round(pctUrea * 100) / 100;
    const cleanNpk = Math.round(pctNpk * 100) / 100;
    const cleanOrg = Math.round(pctOrganik * 100) / 100;

    try {
      db.exec('BEGIN IMMEDIATE');

      const allRecipients = db
        .prepare(
          'SELECT id, plan_urea_kg, used_urea_kg, plan_npk_kg, used_npk_kg, plan_organik_kg, used_organik_kg FROM recipients'
        )
        .all() as Array<{
        id: number;
        plan_urea_kg: number;
        used_urea_kg: number;
        plan_npk_kg: number;
        used_npk_kg: number;
        plan_organik_kg: number;
        used_organik_kg: number;
      }>;

      const updateQuota = db.prepare(`
        UPDATE recipients
        SET quota_urea_kg = ?, quota_npk_kg = ?, quota_organik_kg = ?, updated_at = datetime('now')
        WHERE id = ?
      `);

      let clampedCount = 0;
      for (const r of allRecipients) {
        const calcUrea = Math.round(r.plan_urea_kg * (cleanUrea / 100));
        const calcNpk = Math.round(r.plan_npk_kg * (cleanNpk / 100));
        const calcOrg = Math.round(r.plan_organik_kg * (cleanOrg / 100));

        const finalUrea = Math.max(r.used_urea_kg, calcUrea);
        const finalNpk = Math.max(r.used_npk_kg, calcNpk);
        const finalOrg = Math.max(r.used_organik_kg, calcOrg);

        if (calcUrea < r.used_urea_kg || calcNpk < r.used_npk_kg || calcOrg < r.used_organik_kg) {
          clampedCount++;
        }

        updateQuota.run(finalUrea, finalNpk, finalOrg, r.id);
      }

      const nowIso = new Date().toISOString();
      const upsertSetting = db.prepare('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)');
      upsertSetting.run('alloc_pct_urea', String(cleanUrea));
      upsertSetting.run('alloc_pct_npk', String(cleanNpk));
      upsertSetting.run('alloc_pct_organik', String(cleanOrg));
      upsertSetting.run('alloc_updated_at', nowIso);

      const historyInfo = db
        .prepare(
          'INSERT INTO allocation_history (pct_urea, pct_npk, pct_organik, note, operator_name) VALUES (?, ?, ?, ?, ?)'
        )
        .run(cleanUrea, cleanNpk, cleanOrg, note, req.authUser!.full_name);

      db.exec('COMMIT');
      broadcastStateUpdate('allocations_generated');

      const historyEntry = db
        .prepare('SELECT * FROM allocation_history WHERE id = ?')
        .get(Number(historyInfo.lastInsertRowid));

      res.json({
        updatedCount: allRecipients.length,
        clampedCount,
        allocationSettings: getAllocationSettings(),
        historyEntry,
      });
    } catch {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      res.status(500).json({ error: 'Gagal melakukan generate kuota disetujui dari RDKK.' });
    }
  });

  // Owner: Extract subsidized fertilizer recipients from uploaded PDF via Gemini API
  app.post(
    '/api/recipients/parse-pdf',
    express.json({ limit: '15mb' }),
    requireStaff,
    requireOwner,
    async (req, res) => {
      const apiKey = process.env.GEMINI_API_KEY?.trim();
      if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
        res.status(503).json({
          error:
            'GEMINI_API_KEY belum dikonfigurasi pada panel Settings > Secrets untuk membaca dokumen PDF otomatis.',
        });
        return;
      }

      const { fileName, mimeType, base64Data } = req.body ?? {};
      if (mimeType !== 'application/pdf') {
        res.status(400).json({ error: 'Hanya file berformat PDF (.pdf) yang diperbolehkan.' });
        return;
      }
      if (typeof base64Data !== 'string' || base64Data.length < 20) {
        res.status(400).json({ error: 'Data file PDF kosong atau tidak valid.' });
        return;
      }

      const cleanBase64 = base64Data.replace(/^data:application\/pdf;base64,/, '').trim();
      const approxBytes = Math.floor((cleanBase64.length * 3) / 4);
      if (approxBytes > 10 * 1024 * 1024) {
        res.status(400).json({ error: 'Ukuran file PDF maksimal 10 MB.' });
        return;
      }

      try {
        const ai = new GoogleGenAI({
          apiKey,
          httpOptions: {
            headers: {
              'User-Agent': 'aistudio-build',
            },
          },
        });

        const pdfPart = {
          inlineData: {
            mimeType: 'application/pdf',
            data: cleanBase64,
          },
        };

        const promptText = `Ekstrak seluruh daftar petani penerima pupuk bersubsidi (misalnya format e-RDKK, daftar alokasi kios, atau rekap kelompok tani) dari dokumen PDF "${typeof fileName === 'string' ? fileName.slice(0, 80) : 'dokumen.pdf'}" ke dalam JSON array.
Aturan ekstraksi:
1. Ambil setiap baris penerima yang memiliki nama dan/atau NIK.
2. NIK harus berupa string digit angka saja (hapus spasi/tanda strip), idealnya 16 digit.
3. Jika nama kelompok tani (poktan), desa/dusun, atau komoditas tertulis di header dokumen/grup dan berlaku untuk baris di bawahnya, isi ke setiap baris penerima tersebut.
4. Konversi semua angka kuota pupuk (Urea, NPK/Phonska, Organik/Petroganik) menjadi satuan kilogram (kg) berupa angka. Jika tertulis dalam ton, kalikan 1000; jika sak, kalikan 50 kg untuk Urea/NPK atau 40 kg untuk Organik/Petroganik; jika tidak ada kolom untuk jenis pupuk tertentu, isi 0.
5. Konversi luas lahan ke hektar (Ha) berupa angka desimal (contoh: 0.75). Jika tidak tercantum, isi 0.5.`;

        const response = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: { parts: [pdfPart, { text: promptText }] },
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  nik: { type: Type.STRING, description: 'NIK 16 digit angka penerima pupuk' },
                  full_name: { type: Type.STRING, description: 'Nama lengkap petani penerima' },
                  poktan: { type: Type.STRING, description: 'Nama kelompok tani (Poktan)' },
                  village: { type: Type.STRING, description: 'Nama desa atau dusun' },
                  commodity: { type: Type.STRING, description: 'Komoditas pertanian utama (mis. Padi, Jagung)' },
                  land_area_ha: { type: Type.NUMBER, description: 'Luas lahan dalam hektar (Ha)' },
                  phone: { type: Type.STRING, description: 'Nomor HP jika ada, atau string kosong' },
                  quota_urea_kg: { type: Type.NUMBER, description: 'Total alokasi kuota pupuk Urea dalam kg' },
                  quota_npk_kg: { type: Type.NUMBER, description: 'Total alokasi kuota pupuk NPK Phonska dalam kg' },
                  quota_organik_kg: { type: Type.NUMBER, description: 'Total alokasi kuota pupuk Organik/Petroganik dalam kg' },
                },
                required: [
                  'nik',
                  'full_name',
                  'poktan',
                  'village',
                  'commodity',
                  'land_area_ha',
                  'quota_urea_kg',
                  'quota_npk_kg',
                  'quota_organik_kg',
                ],
              },
            },
          },
        });

        const rawJson = (response.text ?? '[]').trim();
        const parsedList = JSON.parse(rawJson);
        if (!Array.isArray(parsedList)) {
          res.status(422).json({ error: 'Format tabel penerima pada PDF tidak dapat dikenali.' });
          return;
        }

        const existingRows = db.prepare('SELECT nik, full_name FROM recipients').all() as Array<{
          nik: string;
          full_name: string;
        }>;
        const existingNikSet = new Set(existingRows.map((r) => r.nik));

        const rows = parsedList.slice(0, 500).map((item: Record<string, unknown>) => {
          const cleanNik = String(item.nik ?? '').replace(/\D/g, '').slice(0, 16);
          const cleanName = String(item.full_name ?? '').trim().slice(0, 80);
          const cleanPoktan = String(item.poktan ?? '').trim().slice(0, 80) || 'Poktan Umum';
          const cleanVillage = String(item.village ?? '').trim().slice(0, 80) || '-';
          const cleanCommodity = String(item.commodity ?? '').trim().slice(0, 60) || 'Padi';
          const area = Number(item.land_area_ha);
          const qUrea = Number(item.quota_urea_kg);
          const qNpk = Number(item.quota_npk_kg);
          const qOrg = Number(item.quota_organik_kg);
          const cleanPhone = String(item.phone ?? '').replace(/[^\d+]/g, '').slice(0, 20);

          return {
            nik: cleanNik,
            full_name: cleanName,
            poktan: cleanPoktan,
            village: cleanVillage,
            commodity: cleanCommodity,
            land_area_ha: Number.isFinite(area) && area > 0 ? Math.min(100, area) : 0.5,
            phone: cleanPhone,
            quota_urea_kg: Number.isFinite(qUrea) && qUrea >= 0 ? Math.min(50000, qUrea) : 0,
            quota_npk_kg: Number.isFinite(qNpk) && qNpk >= 0 ? Math.min(50000, qNpk) : 0,
            quota_organik_kg: Number.isFinite(qOrg) && qOrg >= 0 ? Math.min(50000, qOrg) : 0,
            existsInDb: existingNikSet.has(cleanNik),
          };
        });

        res.json({ rows });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (message.includes('PERMISSION_DENIED') || message.includes('API_KEY_INVALID')) {
          res.status(502).json({
            error: 'Kunci Gemini API tidak valid atau ditolak. Periksa pengaturan di Settings > Secrets.',
          });
          return;
        }
        if (message.includes('RESOURCE_EXHAUSTED')) {
          res.status(429).json({ error: 'Batas kuota pemrosesan PDF sementara tercapai. Coba lagi nanti.' });
          return;
        }
        res.status(500).json({ error: 'Gagal membaca isi PDF. Pastikan file PDF jelas dan tidak terenkripsi.' });
      }
    }
  );

  // Owner: Download blank/sample Excel template matching official e-RDKK format
  app.get('/api/recipients/template-excel', requireStaff, requireOwner, async (_req, res) => {
    try {
      const buffer = await generateRdkkTemplateBuffer();
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', 'attachment; filename="Template-RDKK-KiosTani.xlsx"');
      res.send(buffer);
    } catch {
      res.status(500).json({ error: 'Gagal membuat file template Excel RDKK.' });
    }
  });

  // Owner: Parse uploaded e-RDKK Excel (.xlsx) or CSV (.csv) file
  app.post(
    '/api/recipients/parse-excel',
    express.json({ limit: '15mb' }),
    requireStaff,
    requireOwner,
    async (req, res) => {
      const { fileName, base64Data } = req.body ?? {};
      if (typeof fileName !== 'string' || !fileName.trim()) {
        res.status(400).json({ error: 'Nama file Excel/CSV tidak valid.' });
        return;
      }
      const lower = fileName.trim().toLowerCase();
      if (!lower.endsWith('.xlsx') && !lower.endsWith('.csv') && !lower.endsWith('.txt')) {
        res.status(400).json({
          error: 'Format file belum didukung. Gunakan file Excel (.xlsx) atau CSV (.csv). Jika memakai .xls lama, simpan ulang sebagai .xlsx terlebih dahulu.',
        });
        return;
      }
      if (typeof base64Data !== 'string' || base64Data.length < 4) {
        res.status(400).json({ error: 'Data file Excel/CSV kosong atau tidak valid.' });
        return;
      }

      const cleanBase64 = base64Data.replace(/^data:[^;]+;base64,/, '').trim();
      const approxBytes = Math.floor((cleanBase64.length * 3) / 4);
      if (approxBytes > 10 * 1024 * 1024) {
        res.status(400).json({ error: 'Ukuran file Excel/CSV maksimal 10 MB.' });
        return;
      }

      try {
        const buffer = Buffer.from(cleanBase64, 'base64');
        const existingRows = db.prepare('SELECT nik FROM recipients').all() as Array<{ nik: string }>;
        const existingNikSet = new Set(existingRows.map((r) => r.nik));

        const parsed = await parseRdkkSpreadsheet(buffer, fileName.trim(), existingNikSet);
        if (parsed.rows.length === 0) {
          res.status(422).json({
            error: 'Tidak ditemukan baris data petani di dalam file tersebut. Pastikan ada minimal kolom NIK dan Nama.',
          });
          return;
        }

        res.json(parsed);
      } catch (err) {
        const message = err instanceof Error ? err.message : '';
        res.status(422).json({
          error:
            message ||
            'Gagal membaca file Excel/CSV. Pastikan file tidak terkunci/terenkripsi dan menggunakan format .xlsx atau .csv.',
        });
      }
    }
  );

  // Owner: Batch import verified RDKK planned recipients from PDF/Excel/CSV into database
  app.post('/api/recipients/import', requireStaff, requireOwner, (req, res) => {
    const { rows, updateExisting } = req.body ?? {};
    if (!Array.isArray(rows) || rows.length === 0) {
      res.status(400).json({ error: 'Tidak ada baris data penerima yang dipilih untuk diimpor.' });
      return;
    }
    if (rows.length > 1000) {
      res.status(400).json({ error: 'Maksimal 1000 penerima per sekali impor.' });
      return;
    }

    const shouldUpdateExisting = Boolean(updateExisting);
    const alloc = getAllocationSettings();
    let inserted = 0;
    let updated = 0;
    let skipped = 0;
    const errors: string[] = [];

    try {
      db.exec('BEGIN IMMEDIATE');

      const findByNik = db.prepare(
        'SELECT id, used_urea_kg, used_npk_kg, used_organik_kg FROM recipients WHERE nik = ?'
      );
      const insertStmt = db.prepare(`
        INSERT INTO recipients (
          nik, full_name, poktan, village, commodity, land_area_ha, phone,
          plan_urea_kg, plan_urea_mt1_kg, plan_urea_mt2_kg, plan_urea_mt3_kg, quota_urea_kg,
          plan_npk_kg, plan_npk_mt1_kg, plan_npk_mt2_kg, plan_npk_mt3_kg, quota_npk_kg,
          plan_organik_kg, plan_organik_mt1_kg, plan_organik_mt2_kg, plan_organik_mt3_kg, quota_organik_kg
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const updateStmt = db.prepare(`
        UPDATE recipients
        SET full_name = ?, poktan = ?, village = ?, commodity = ?, land_area_ha = ?,
            phone = COALESCE(NULLIF(?, ''), phone),
            plan_urea_kg = ?, plan_urea_mt1_kg = ?, plan_urea_mt2_kg = ?, plan_urea_mt3_kg = ?, quota_urea_kg = ?,
            plan_npk_kg = ?, plan_npk_mt1_kg = ?, plan_npk_mt2_kg = ?, plan_npk_mt3_kg = ?, quota_npk_kg = ?,
            plan_organik_kg = ?, plan_organik_mt1_kg = ?, plan_organik_mt2_kg = ?, plan_organik_mt3_kg = ?, quota_organik_kg = ?,
            updated_at = datetime('now')
        WHERE id = ?
      `);

      for (let i = 0; i < rows.length; i++) {
        const row = rows[i] ?? {};
        const nik = typeof row.nik === 'string' ? row.nik.trim() : '';
        const fullName = typeof row.full_name === 'string' ? row.full_name.trim() : '';
        const poktan = typeof row.poktan === 'string' && row.poktan.trim() ? row.poktan.trim().slice(0, 80) : 'Poktan Umum';
        const village = typeof row.village === 'string' && row.village.trim() ? row.village.trim().slice(0, 80) : '-';
        const commodity = typeof row.commodity === 'string' && row.commodity.trim() ? row.commodity.trim().slice(0, 60) : 'Padi';
        const phone = typeof row.phone === 'string' ? row.phone.trim().slice(0, 20) : '';
        const area = Number(row.land_area_ha ?? 0.5);
        const pUrea = Number(row.plan_urea_kg ?? row.quota_urea_kg ?? 0);
        const pNpk = Number(row.plan_npk_kg ?? row.quota_npk_kg ?? 0);
        const pOrg = Number(row.plan_organik_kg ?? row.quota_organik_kg ?? 0);
        const safeMt = (v: unknown) => {
          const n = Number(v ?? 0);
          return Number.isFinite(n) && n >= 0 && n <= 50000 ? Math.round(n) : 0;
        };
        const uMt1 = safeMt(row.plan_urea_mt1_kg);
        const uMt2 = safeMt(row.plan_urea_mt2_kg);
        const uMt3 = safeMt(row.plan_urea_mt3_kg);
        const nMt1 = safeMt(row.plan_npk_mt1_kg);
        const nMt2 = safeMt(row.plan_npk_mt2_kg);
        const nMt3 = safeMt(row.plan_npk_mt3_kg);
        const oMt1 = safeMt(row.plan_organik_mt1_kg);
        const oMt2 = safeMt(row.plan_organik_mt2_kg);
        const oMt3 = safeMt(row.plan_organik_mt3_kg);

        if (!isValidNik(nik) || fullName.length < 2 || fullName.length > 80) {
          skipped++;
          errors.push(`Baris ${i + 1}: NIK harus 16 digit dan nama wajib diisi.`);
          continue;
        }
        if (
          !Number.isFinite(area) || area <= 0 || area > 100 ||
          !Number.isFinite(pUrea) || pUrea < 0 || pUrea > 50000 ||
          !Number.isFinite(pNpk) || pNpk < 0 || pNpk > 50000 ||
          !Number.isFinite(pOrg) || pOrg < 0 || pOrg > 50000
        ) {
          skipped++;
          errors.push(`Baris ${i + 1} (${fullName}): Nilai luas lahan atau rencana RDKK tidak valid.`);
          continue;
        }

        const qUrea = Math.round(pUrea * (alloc.pct_urea / 100));
        const qNpk = Math.round(pNpk * (alloc.pct_npk / 100));
        const qOrg = Math.round(pOrg * (alloc.pct_organik / 100));

        const existing = findByNik.get(nik) as
          | { id: number; used_urea_kg: number; used_npk_kg: number; used_organik_kg: number }
          | undefined;

        if (existing) {
          if (!shouldUpdateExisting) {
            skipped++;
            continue;
          }
          const finalUrea = Math.max(existing.used_urea_kg, qUrea);
          const finalNpk = Math.max(existing.used_npk_kg, qNpk);
          const finalOrg = Math.max(existing.used_organik_kg, qOrg);

          updateStmt.run(
            fullName,
            poktan,
            village,
            commodity,
            area,
            phone,
            pUrea,
            uMt1,
            uMt2,
            uMt3,
            finalUrea,
            pNpk,
            nMt1,
            nMt2,
            nMt3,
            finalNpk,
            pOrg,
            oMt1,
            oMt2,
            oMt3,
            finalOrg,
            existing.id
          );
          updated++;
        } else {
          insertStmt.run(
            nik,
            fullName,
            poktan,
            village,
            commodity,
            area,
            phone,
            pUrea,
            uMt1,
            uMt2,
            uMt3,
            qUrea,
            pNpk,
            nMt1,
            nMt2,
            nMt3,
            qNpk,
            pOrg,
            oMt1,
            oMt2,
            oMt3,
            qOrg
          );
          inserted++;
        }
      }

      db.exec('COMMIT');
      if (inserted > 0 || updated > 0) {
        broadcastStateUpdate('recipients_imported');
      }

      res.json({ inserted, updated, skipped, errors });
    } catch {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      res.status(500).json({ error: 'Gagal menyimpan data impor RDKK ke database.' });
    }
  });

  // Owner: Adjust warehouse fertilizer stock
  app.post('/api/stocks/adjust', requireStaff, requireOwner, (req: AuthedRequest, res) => {
    const { fertilizer_code, delta_kg, reason } = req.body ?? {};
    if (fertilizer_code !== 'UREA' && fertilizer_code !== 'NPK' && fertilizer_code !== 'ORGANIK') {
      res.status(400).json({ error: 'Jenis pupuk tidak valid.' });
      return;
    }
    const delta = Number(delta_kg);
    if (!Number.isFinite(delta) || delta === 0 || Math.abs(delta) > 100000) {
      res.status(400).json({ error: 'Jumlah perubahan stok harus valid dan tidak nol.' });
      return;
    }
    if (typeof reason !== 'string' || reason.trim().length < 3 || reason.trim().length > 160) {
      res.status(400).json({ error: 'Keterangan perubahan stok wajib diisi (3–160 karakter).' });
      return;
    }

    try {
      db.exec('BEGIN IMMEDIATE');
      const stock = db.prepare('SELECT * FROM fertilizer_stocks WHERE code = ?').get(fertilizer_code) as
        | { stock_kg: number }
        | undefined;

      if (!stock || stock.stock_kg + delta < 0) {
        db.exec('ROLLBACK');
        res.status(409).json({ error: 'Stok gudang tidak boleh menjadi negatif.' });
        return;
      }

      db.prepare("UPDATE fertilizer_stocks SET stock_kg = stock_kg + ?, updated_at = datetime('now') WHERE code = ?").run(
        delta,
        fertilizer_code
      );

      db.prepare(
        'INSERT INTO stock_movements (fertilizer_code, delta_kg, reason, operator_name) VALUES (?, ?, ?, ?)'
      ).run(fertilizer_code, delta, reason.trim(), req.authUser!.full_name);

      db.exec('COMMIT');
      broadcastStateUpdate('stock_adjusted');
      const updated = db.prepare('SELECT * FROM fertilizer_stocks WHERE code = ?').get(fertilizer_code);
      res.json({ stock: updated });
    } catch {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      res.status(500).json({ error: 'Gagal memperbarui stok gudang.' });
    }
  });

  // Owner: Record store restock / redemption from distributor warehouse with Nota/DO number
  app.post('/api/stocks/restock', requireStaff, requireOwner, (req: AuthedRequest, res) => {
    const rawNota = typeof req.body?.nota_number === 'string' ? req.body.nota_number.trim() : '';
    const rawDate = typeof req.body?.nota_date === 'string' ? req.body.nota_date.trim() : '';
    const rawNotes = typeof req.body?.notes === 'string' ? req.body.notes.trim() : '';

    if (rawNota.length < 2 || rawNota.length > 80) {
      res.status(400).json({ error: 'Nomor nota / DO distributor wajib diisi (2–80 karakter).' });
      return;
    }

    const todayStr = new Date().toISOString().slice(0, 10);
    const notaDate = rawDate || todayStr;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(notaDate)) {
      res.status(400).json({ error: 'Format tanggal nota harus YYYY-MM-DD.' });
      return;
    }

    const ureaKg = Number(req.body?.urea_kg ?? 0);
    const npkKg = Number(req.body?.npk_kg ?? 0);
    const organikKg = Number(req.body?.organik_kg ?? 0);

    for (const [label, val] of [
      ['Urea', ureaKg],
      ['NPK Phonska', npkKg],
      ['Petroganik', organikKg],
    ] as const) {
      if (!Number.isFinite(val) || val < 0 || val > 500000) {
        res.status(400).json({ error: `Jumlah ${label} tidak valid (harus 0 – 500.000 kg).` });
        return;
      }
    }

    const totalKg = Math.round((ureaKg + npkKg + organikKg) * 100) / 100;
    if (totalKg <= 0) {
      res.status(400).json({ error: 'Masukkan minimal 1 jenis pupuk (> 0 kg) yang ditebus dari distributor.' });
      return;
    }

    const notes = rawNotes.slice(0, 250);

    try {
      db.exec('BEGIN IMMEDIATE');

      const restockItems: Array<{ code: FertilizerCode; qty: number }> = [
        { code: 'UREA', qty: ureaKg },
        { code: 'NPK', qty: npkKg },
        { code: 'ORGANIK', qty: organikKg },
      ];

      const updateStockStmt = db.prepare(
        "UPDATE fertilizer_stocks SET stock_kg = stock_kg + ?, updated_at = datetime('now') WHERE code = ?"
      );
      const insertMovementStmt = db.prepare(
        'INSERT INTO stock_movements (fertilizer_code, delta_kg, reason, nota_number, operator_name) VALUES (?, ?, ?, ?, ?)'
      );

      for (const item of restockItems) {
        if (item.qty > 0) {
          updateStockStmt.run(item.qty, item.code);
          insertMovementStmt.run(
            item.code,
            item.qty,
            `Penebusan ke distributor (Nota: ${rawNota})`,
            rawNota,
            req.authUser!.full_name
          );
        }
      }

      const info = db
        .prepare(
          `INSERT INTO distributor_restocks (
            nota_number, nota_date, distributor_name, urea_kg, npk_kg, organik_kg, total_kg, notes, operator_id, operator_name
          ) VALUES (?, ?, '', ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          rawNota,
          notaDate,
          ureaKg,
          npkKg,
          organikKg,
          totalKg,
          notes,
          req.authUser!.id,
          req.authUser!.full_name
        );

      db.exec('COMMIT');
      broadcastStateUpdate('stock_restocked');

      const restock = db
        .prepare('SELECT * FROM distributor_restocks WHERE id = ?')
        .get(Number(info.lastInsertRowid));
      const stocks = db.prepare('SELECT * FROM fertilizer_stocks ORDER BY id ASC').all();
      res.status(201).json({ restock, stocks });
    } catch {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      res.status(500).json({ error: 'Gagal menyimpan transaksi penebusan stok ke distributor.' });
    }
  });

  // Owner: Cancel / delete a distributor restock nota (reverts warehouse stock if sufficient remaining stock exists)
  app.delete('/api/stocks/restock/:id', requireStaff, requireOwner, (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'ID nota distributor tidak valid.' });
      return;
    }

    try {
      db.exec('BEGIN IMMEDIATE');

      const restock = db
        .prepare('SELECT id, nota_number, urea_kg, npk_kg, organik_kg FROM distributor_restocks WHERE id = ?')
        .get(id) as
        | {
            id: number;
            nota_number: string;
            urea_kg: number;
            npk_kg: number;
            organik_kg: number;
          }
        | undefined;

      if (!restock) {
        db.exec('ROLLBACK');
        res.status(404).json({ error: 'Riwayat nota distributor tidak ditemukan.' });
        return;
      }

      const items: Array<{ code: FertilizerCode; qty: number }> = [
        { code: 'UREA', qty: restock.urea_kg },
        { code: 'NPK', qty: restock.npk_kg },
        { code: 'ORGANIK', qty: restock.organik_kg },
      ];

      for (const item of items) {
        if (item.qty > 0) {
          const stock = db.prepare('SELECT stock_kg, name FROM fertilizer_stocks WHERE code = ?').get(item.code) as
            | { stock_kg: number; name: string }
            | undefined;
          if (!stock || stock.stock_kg < item.qty) {
            db.exec('ROLLBACK');
            res.status(409).json({
              error: `Nota ${restock.nota_number} tidak bisa dihapus karena stok ${stock?.name ?? item.code} saat ini (${stock?.stock_kg ?? 0} kg) lebih kecil dari jumlah masuk di nota (${item.qty} kg).`,
            });
            return;
          }
        }
      }

      const updateStockStmt = db.prepare(
        "UPDATE fertilizer_stocks SET stock_kg = stock_kg - ?, updated_at = datetime('now') WHERE code = ?"
      );
      const insertMovementStmt = db.prepare(
        'INSERT INTO stock_movements (fertilizer_code, delta_kg, reason, nota_number, operator_name) VALUES (?, ?, ?, ?, ?)'
      );

      for (const item of items) {
        if (item.qty > 0) {
          updateStockStmt.run(item.qty, item.code);
          insertMovementStmt.run(
            item.code,
            -item.qty,
            `Pembatalan nota distributor (${restock.nota_number})`,
            restock.nota_number,
            req.authUser!.full_name
          );
        }
      }

      db.prepare('DELETE FROM distributor_restocks WHERE id = ?').run(restock.id);

      db.exec('COMMIT');
      broadcastStateUpdate('stock_restock_cancelled');
      res.json({ deletedId: restock.id });
    } catch {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      res.status(500).json({ error: 'Gagal membatalkan nota penebusan distributor.' });
    }
  });

  // Owner: Update HET (Harga Eceran Tertinggi) per kg for subsidized fertilizers
  app.patch('/api/stocks/prices', requireStaff, requireOwner, (req, res) => {
    const pricesInput = req.body?.prices ?? req.body ?? {};
    const codes: FertilizerCode[] = ['UREA', 'NPK', 'ORGANIK'];
    const parsedPrices: Array<{ code: FertilizerCode; price: number }> = [];

    for (const code of codes) {
      const raw = pricesInput[code];
      const num = Number(raw);
      if (!Number.isFinite(num) || num < 0 || num > 1000000) {
        res.status(400).json({ error: `Harga HET untuk ${code} tidak valid (harus 0 – Rp 1.000.000/kg).` });
        return;
      }
      parsedPrices.push({ code, price: Math.round(num) });
    }

    try {
      db.exec('BEGIN IMMEDIATE');
      const updateStmt = db.prepare(
        "UPDATE fertilizer_stocks SET price_per_kg = ?, updated_at = datetime('now') WHERE code = ?"
      );
      for (const item of parsedPrices) {
        updateStmt.run(item.price, item.code);
      }
      db.exec('COMMIT');

      broadcastStateUpdate('stock_prices_updated');
      const stocks = db.prepare('SELECT * FROM fertilizer_stocks ORDER BY id ASC').all();
      res.json({ stocks });
    } catch {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      res.status(500).json({ error: 'Gagal memperbarui harga HET pupuk.' });
    }
  });

  // Owner: Reset all RDKK recipients & redemption transactions for a new year (e.g. 2027)
  app.post('/api/admin/reset-rdkk', requireStaff, requireOwner, (req: AuthedRequest, res) => {
    const { current_password, confirm_text, include_stock_logs, reset_allocation_pct } = req.body ?? {};
    const phrase = typeof confirm_text === 'string' ? confirm_text.trim().toUpperCase() : '';
    if (phrase !== 'HAPUS RDKK') {
      res.status(400).json({ error: 'Ketik tepat "HAPUS RDKK" untuk mengonfirmasi penghapusan seluruh data RDKK.' });
      return;
    }
    if (typeof current_password !== 'string' || current_password.length === 0) {
      res.status(400).json({ error: 'Masukkan kata sandi pemilik untuk verifikasi keamanan.' });
      return;
    }

    const ownerRow = db
      .prepare("SELECT id, password_hash FROM users WHERE id = ? AND role = 'pemilik'")
      .get(req.authUser!.id) as { id: number; password_hash: string } | undefined;

    if (!ownerRow || !verifyPassword(current_password, ownerRow.password_hash)) {
      res.status(401).json({ error: 'Kata sandi pemilik tidak sesuai.' });
      return;
    }

    const shouldClearStockLogs = Boolean(include_stock_logs);
    const shouldResetAllocPct = reset_allocation_pct !== false;

    try {
      db.exec('BEGIN IMMEDIATE');

      const txCount = (db.prepare('SELECT COUNT(*) AS c FROM transactions').get() as { c: number }).c;
      const recipientCount = (db.prepare('SELECT COUNT(*) AS c FROM recipients').get() as { c: number }).c;
      let restockCount = 0;
      let movementCount = 0;

      // Clear transactions first to satisfy FK constraint on recipients(id)
      db.prepare('DELETE FROM transactions').run();
      db.prepare('DELETE FROM recipients').run();

      if (shouldResetAllocPct) {
        db.prepare('DELETE FROM allocation_history').run();
        const upsertSetting = db.prepare('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)');
        upsertSetting.run('alloc_pct_urea', '100');
        upsertSetting.run('alloc_pct_npk', '100');
        upsertSetting.run('alloc_pct_organik', '100');
      }

      if (shouldClearStockLogs) {
        restockCount = (db.prepare('SELECT COUNT(*) AS c FROM distributor_restocks').get() as { c: number }).c;
        movementCount = (db.prepare('SELECT COUNT(*) AS c FROM stock_movements').get() as { c: number }).c;
        db.prepare('DELETE FROM distributor_restocks').run();
        db.prepare('DELETE FROM stock_movements').run();
      }

      db.exec('COMMIT');
      broadcastStateUpdate('rdkk_reset');

      res.json({
        deletedRecipients: recipientCount,
        deletedTransactions: txCount,
        deletedRestocks: restockCount,
        deletedMovements: movementCount,
        resetAllocationPct: shouldResetAllocPct,
      });
    } catch {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      res.status(500).json({ error: 'Gagal mereset data RDKK.' });
    }
  });

  // Owner: Create store clerk (Penjaga Toko) account
  app.post('/api/staff', requireStaff, requireOwner, (req, res) => {
    const { username, full_name, nik, password } = req.body ?? {};
    if (typeof username !== 'string' || !/^[a-zA-Z0-9._-]{3,32}$/.test(username.trim())) {
      res.status(400).json({ error: 'Username petugas harus 3–32 karakter (huruf, angka, titik, atau garis bawah).' });
      return;
    }
    if (typeof full_name !== 'string' || full_name.trim().length < 2 || full_name.trim().length > 80) {
      res.status(400).json({ error: 'Nama lengkap petugas harus 2–80 karakter.' });
      return;
    }
    if (typeof password !== 'string' || password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'Kata sandi minimal 6 karakter.' });
      return;
    }
    const cleanNik = typeof nik === 'string' && nik.trim().length > 0 ? nik.trim() : null;
    if (cleanNik && !isValidNik(cleanNik)) {
      res.status(400).json({ error: 'Jika diisi, NIK petugas harus 16 digit angka.' });
      return;
    }

    try {
      const pwHash = hashPassword(password);
      const info = db
        .prepare("INSERT INTO users (username, full_name, role, nik, password_hash, is_active) VALUES (?, ?, 'penjaga', ?, ?, 1)")
        .run(username.trim().toLowerCase(), full_name.trim(), cleanNik, pwHash);

      broadcastStateUpdate('staff_added');
      const created = db
        .prepare('SELECT id, username, full_name, role, nik, is_active, created_at FROM users WHERE id = ?')
        .get(Number(info.lastInsertRowid));
      res.status(201).json({ staff: created });
    } catch {
      res.status(409).json({ error: 'Username tersebut sudah digunakan.' });
    }
  });

  // Owner: Update own profile, username, or password (requires current password or OWNER_PASSCODE)
  app.patch('/api/auth/owner-profile', requireStaff, requireOwner, (req: AuthedRequest, res) => {
    const { current_password, full_name, username, new_password } = req.body ?? {};

    if (typeof current_password !== 'string' || current_password.length === 0) {
      res.status(400).json({ error: 'Masukkan kata sandi saat ini untuk verifikasi perubahan akun.' });
      return;
    }
    if (typeof full_name !== 'string' || full_name.trim().length < 2 || full_name.trim().length > 80) {
      res.status(400).json({ error: 'Nama lengkap pemilik harus 2–80 karakter.' });
      return;
    }
    if (typeof username !== 'string' || !/^[a-zA-Z0-9._-]{3,32}$/.test(username.trim())) {
      res.status(400).json({ error: 'Username harus 3–32 karakter (huruf, angka, titik, atau garis bawah).' });
      return;
    }

    const hasNewPassword = typeof new_password === 'string' && new_password.length > 0;
    if (hasNewPassword && (new_password.length < 6 || new_password.length > 128)) {
      res.status(400).json({ error: 'Kata sandi baru minimal 6 karakter dan maksimal 128 karakter.' });
      return;
    }

    const cleanUsername = username.trim().toLowerCase();
    const cleanName = full_name.trim();
    const envPasscode = process.env.OWNER_PASSCODE?.trim();
    const envVerified = Boolean(envPasscode && safeCompareSecret(current_password, envPasscode));

    try {
      db.exec('BEGIN IMMEDIATE');

      const ownerRow =
        req.authUser!.id > 0
          ? (db
              .prepare("SELECT id, username, full_name, role, password_hash, is_active FROM users WHERE id = ? AND role = 'pemilik'")
              .get(req.authUser!.id) as (AuthUser & { password_hash: string }) | undefined)
          : (db
              .prepare("SELECT id, username, full_name, role, password_hash, is_active FROM users WHERE role = 'pemilik' LIMIT 1")
              .get() as (AuthUser & { password_hash: string }) | undefined);

      if (!ownerRow) {
        if (!envVerified) {
          db.exec('ROLLBACK');
          res.status(401).json({ error: 'Kata sandi saat ini tidak sesuai.' });
          return;
        }
        if (!hasNewPassword) {
          db.exec('ROLLBACK');
          res.status(400).json({ error: 'Masukkan kata sandi baru untuk menyimpan akun pemilik ke database.' });
          return;
        }

        const duplicateUser = db.prepare('SELECT id FROM users WHERE LOWER(username) = ?').get(cleanUsername);
        if (duplicateUser) {
          db.exec('ROLLBACK');
          res.status(409).json({ error: 'Username tersebut sudah digunakan oleh akun lain.' });
          return;
        }

        const pwHash = hashPassword(new_password);
        const info = db
          .prepare("INSERT INTO users (username, full_name, role, nik, password_hash, is_active) VALUES (?, ?, 'pemilik', NULL, ?, 1)")
          .run(cleanUsername, cleanName, pwHash);

        db.exec('COMMIT');
        const userId = Number(info.lastInsertRowid);
        const user: AuthUser = {
          id: userId,
          username: cleanUsername,
          full_name: cleanName,
          role: 'pemilik',
          is_active: 1,
        };
        const token = signToken({
          sub: userId,
          username: cleanUsername,
          fullName: cleanName,
          role: 'pemilik',
          exp: Date.now() + TOKEN_TTL_MS,
        });
        broadcastStateUpdate('owner_updated');
        res.json({ token, user });
        return;
      }

      const dbVerified = verifyPassword(current_password, ownerRow.password_hash);
      if (!dbVerified && !envVerified) {
        db.exec('ROLLBACK');
        res.status(401).json({ error: 'Kata sandi saat ini salah.' });
        return;
      }

      const duplicateUser = db
        .prepare('SELECT id FROM users WHERE LOWER(username) = ? AND id != ?')
        .get(cleanUsername, ownerRow.id);
      if (duplicateUser) {
        db.exec('ROLLBACK');
        res.status(409).json({ error: 'Username tersebut sudah digunakan oleh akun lain.' });
        return;
      }

      const nextHash = hasNewPassword ? hashPassword(new_password) : ownerRow.password_hash;
      db.prepare('UPDATE users SET username = ?, full_name = ?, password_hash = ? WHERE id = ?').run(
        cleanUsername,
        cleanName,
        nextHash,
        ownerRow.id
      );

      db.exec('COMMIT');

      const user: AuthUser = {
        id: ownerRow.id,
        username: cleanUsername,
        full_name: cleanName,
        role: 'pemilik',
        is_active: ownerRow.is_active,
      };
      const token = signToken({
        sub: ownerRow.id,
        username: cleanUsername,
        fullName: cleanName,
        role: 'pemilik',
        exp: Date.now() + TOKEN_TTL_MS,
      });

      broadcastStateUpdate('owner_updated');
      res.json({ token, user });
    } catch {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      res.status(500).json({ error: 'Gagal memperbarui akun pemilik.' });
    }
  });

  // Owner: Reset a store clerk's password
  app.patch('/api/staff/:id/password', requireStaff, requireOwner, (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'ID petugas tidak valid.' });
      return;
    }

    const { password } = req.body ?? {};
    if (typeof password !== 'string' || password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'Kata sandi baru minimal 6 karakter.' });
      return;
    }

    const existing = db.prepare('SELECT id, role FROM users WHERE id = ?').get(id) as
      | { id: number; role: string }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Petugas tidak ditemukan.' });
      return;
    }
    if (existing.role === 'pemilik') {
      res.status(403).json({ error: 'Gunakan pengaturan Akun Pemilik untuk mengubah kata sandi pemilik.' });
      return;
    }

    const pwHash = hashPassword(password);
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(pwHash, id);
    broadcastStateUpdate('staff_password_updated');
    res.json({ ok: true });
  });

  // Owner: Toggle clerk active status
  app.patch('/api/staff/:id', requireStaff, requireOwner, (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'ID petugas tidak valid.' });
      return;
    }
    if (req.authUser!.id === id) {
      res.status(400).json({ error: 'Anda tidak dapat menonaktifkan akun Anda sendiri.' });
      return;
    }

    const existing = db.prepare('SELECT id, role FROM users WHERE id = ?').get(id) as { id: number; role: string } | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Petugas tidak ditemukan.' });
      return;
    }
    if (existing.role === 'pemilik') {
      res.status(403).json({ error: 'Akun pemilik utama tidak dapat dinonaktifkan.' });
      return;
    }

    const isActive = req.body?.is_active ? 1 : 0;
    db.prepare('UPDATE users SET is_active = ? WHERE id = ?').run(isActive, id);
    broadcastStateUpdate('staff_updated');

    const updated = db
      .prepare('SELECT id, username, full_name, role, nik, is_active, created_at FROM users WHERE id = ?')
      .get(id);
    res.json({ staff: updated });
  });

  // Owner: Update store identity
  app.patch('/api/settings', requireStaff, requireOwner, (req, res) => {
    const { store_name, store_code } = req.body ?? {};
    if (typeof store_name !== 'string' || store_name.trim().length < 3 || store_name.trim().length > 80) {
      res.status(400).json({ error: 'Nama kios harus 3–80 karakter.' });
      return;
    }
    if (typeof store_code !== 'string' || store_code.trim().length < 3 || store_code.trim().length > 40) {
      res.status(400).json({ error: 'Kode kios harus 3–40 karakter.' });
      return;
    }
    db.prepare("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('store_name', ?)").run(store_name.trim());
    db.prepare("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('store_code', ?)").run(store_code.trim());
    broadcastStateUpdate('settings_updated');
    res.json({ storeName: store_name.trim(), storeCode: store_code.trim() });
  });

  // Owner: Local WiFi LAN network info for store PC server & mobile browser access
  app.get('/api/server-info', requireStaff, requireOwner, (_req, res) => {
    const interfaces = os.networkInterfaces();
    const lanUrls: string[] = [];
    for (const ifaceList of Object.values(interfaces)) {
      if (!ifaceList) continue;
      for (const iface of ifaceList) {
        if (iface.family === 'IPv4' && !iface.internal) {
          lanUrls.push(`http://${iface.address}:${PORT}`);
        }
      }
    }
    res.json({
      port: PORT,
      lanUrls,
    });
  });

  // Vite middleware in development, static dist/ in production
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });
    // Vite 8 client unconditionally attempts a WS connection to :24678 even when hmr/ws are false
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result?.code) {
          next();
          return;
        }
        const patched = result.code.replace(
          'transport.connect(createHMRHandler(handleMessage));',
          '/* Vite HMR WebSocket disabled in middlewareMode */',
        );
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.send(patched);
      } catch {
        next();
      }
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`KiosTani Subsidi server berjalan pada http://0.0.0.0:${PORT}`);
  });
}

startServer();
