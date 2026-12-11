require('dotenv').config();
const { S3Client, PutObjectCommand, DeleteObjectCommand, GetObjectCommand, ListObjectsV2Command } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const csvParser = require('csv-parser');
const { Pool } = require('pg');
const { OAuth2Client } = require('google-auth-library');
const jwt = require('jsonwebtoken');
const { createMasterDataModule } = require('./server/routes/masterData.cjs');
const { createContractsModule } = require('./server/routes/contracts.cjs');


const app = express();
const PORT = process.env.PORT || 3001;
const CSV_PATH = path.join(__dirname, 'data', 'processes.csv');

const googleClient = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);
const JWT_SECRET = (() => {
  const envSecret = typeof process.env.JWT_SECRET === 'string' ? process.env.JWT_SECRET.trim() : '';
  if (envSecret) return envSecret;
  if (process.env.VERCEL || process.env.NODE_ENV === 'production') {
    throw new Error('FATAL: JWT_SECRET environment variable is required in production.');
  }
  console.warn('[SECURITY] JWT_SECRET not set — generating ephemeral local dev secret (tokens reset on restart).');
  return crypto.randomBytes(32).toString('hex');
})();

const PASSWORD_HASH_PREFIX = 'scrypt$';
let legacyPasswordMigrationPromise = null;

function hashPassword(plainPassword) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(plainPassword), salt, 64).toString('hex');
  return `${PASSWORD_HASH_PREFIX}${salt}$${derived}`;
}

function verifyPassword(plainPassword, storedPassword) {
  if (typeof plainPassword !== 'string' || !plainPassword || typeof storedPassword !== 'string' || !storedPassword) {
    return { valid: false, needsUpgrade: false };
  }
  if (storedPassword.startsWith(PASSWORD_HASH_PREFIX)) {
    const parts = storedPassword.slice(PASSWORD_HASH_PREFIX.length).split('$');
    if (parts.length !== 2 || !parts[0] || !parts[1]) {
      return { valid: false, needsUpgrade: false };
    }
    try {
      const expected = Buffer.from(parts[1], 'hex');
      const actual = crypto.scryptSync(plainPassword, parts[0], 64);
      if (expected.length !== actual.length) return { valid: false, needsUpgrade: false };
      return { valid: crypto.timingSafeEqual(expected, actual), needsUpgrade: false };
    } catch {
      return { valid: false, needsUpgrade: false };
    }
  }
  // Legacy plaintext row — compare in constant time and signal transparent scrypt upgrade
  const a = Buffer.from(plainPassword, 'utf8');
  const b = Buffer.from(storedPassword, 'utf8');
  if (a.length !== b.length) return { valid: false, needsUpgrade: false };
  const matched = crypto.timingSafeEqual(a, b);
  return { valid: matched, needsUpgrade: matched };
}

async function migrateLegacyPlaintextPasswords(queryable) {
  const target = queryable || dbPool;
  if (!target) return;
  try {
    const res = await target.query(
      `SELECT id, password FROM users WHERE password IS NOT NULL AND password <> '' AND password NOT LIKE $1`,
      [`${PASSWORD_HASH_PREFIX}%`]
    );
    for (const row of res.rows) {
      await target.query('UPDATE users SET password = $1 WHERE id = $2', [hashPassword(row.password), row.id]);
    }
    if (res.rows.length > 0) {
      console.log(`[Security] Migrated ${res.rows.length} legacy user password(s) to scrypt hashes.`);
    }
  } catch (err) {
    console.warn('[Security] Legacy password migration warning:', err.message);
  }
}

function ensureLegacyPasswordsMigrated() {
  if (!dbPool) return Promise.resolve();
  if (!legacyPasswordMigrationPromise) {
    legacyPasswordMigrationPromise = migrateLegacyPlaintextPasswords(dbPool).catch(() => {
      legacyPasswordMigrationPromise = null;
    });
  }
  return legacyPasswordMigrationPromise;
}

app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

// Gzip compression for all responses (reduces JSON payload transfer by 60-80%)
const compression = require('compression');
app.use(compression());

const DEMO_MODULE_SCOPES = {
  contracts: {
    label: 'Contracts',
    roles: ['supervisor', 'operator'],
    permissions: ['design_contracts', 'create_contract', 'issue_contract', 'view_contracts'],
    apiPrefixes: ['/api/contracts', '/api/master-data'],
    homePath: '/contracts'
  }
};
const DEMO_SETTINGS_FILE = path.join(__dirname, 'data', 'demo_settings.json');
let demoSettingsSchemaPromise = null;

function generateDemoLinkToken() {
  return crypto.randomBytes(18).toString('base64url');
}

function buildSeededDemoRows() {
  const rows = [];
  for (const [moduleKey, scope] of Object.entries(DEMO_MODULE_SCOPES)) {
    for (const roleId of scope.roles) {
      rows.push({
        module_key: moduleKey,
        role_id: roleId,
        enabled: false,
        token: generateDemoLinkToken(),
        epoch: 1,
        updated_at: new Date().toISOString()
      });
    }
  }
  return rows;
}

function mapDemoSettingRow(row) {
  return {
    moduleKey: row.module_key,
    roleId: row.role_id,
    enabled: Boolean(row.enabled),
    token: String(row.token || ''),
    epoch: Number(row.epoch) || 1,
    updatedAt: row.updated_at || null
  };
}

function readOfflineDemoSettings() {
  const dir = path.dirname(DEMO_SETTINGS_FILE);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  let existing = [];
  if (fs.existsSync(DEMO_SETTINGS_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(DEMO_SETTINGS_FILE, 'utf8') || '[]');
      if (Array.isArray(parsed)) existing = parsed;
    } catch {
      existing = [];
    }
  }
  let changed = false;
  for (const seed of buildSeededDemoRows()) {
    if (!existing.some(r => r.module_key === seed.module_key && r.role_id === seed.role_id)) {
      existing.push(seed);
      changed = true;
    }
  }
  if (changed || !fs.existsSync(DEMO_SETTINGS_FILE)) {
    fs.writeFileSync(DEMO_SETTINGS_FILE, JSON.stringify(existing, null, 2), 'utf8');
  }
  return existing;
}

function writeOfflineDemoSettings(rows) {
  const dir = path.dirname(DEMO_SETTINGS_FILE);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(DEMO_SETTINGS_FILE, JSON.stringify(rows, null, 2), 'utf8');
}

async function ensureDemoSettingsSchema() {
  if (!dbPool) {
    readOfflineDemoSettings();
    return;
  }
  if (!demoSettingsSchemaPromise) {
    demoSettingsSchemaPromise = (async () => {
      await dbPool.query(`
        CREATE TABLE IF NOT EXISTS demo_access_settings (
          module_key TEXT NOT NULL,
          role_id TEXT NOT NULL,
          enabled BOOLEAN NOT NULL DEFAULT FALSE,
          token TEXT NOT NULL,
          epoch INTEGER NOT NULL DEFAULT 1,
          updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY (module_key, role_id)
        );
        ALTER TABLE demo_access_settings ENABLE ROW LEVEL SECURITY;
      `);
      for (const seed of buildSeededDemoRows()) {
        await dbPool.query(
          `INSERT INTO demo_access_settings (module_key, role_id, enabled, token, epoch)
           VALUES ($1, $2, FALSE, $3, 1)
           ON CONFLICT (module_key, role_id) DO NOTHING`,
          [seed.module_key, seed.role_id, seed.token]
        );
      }
    })().catch((err) => {
      demoSettingsSchemaPromise = null;
      console.error('ensureDemoSettingsSchema warning:', err.message);
    });
  }
  await demoSettingsSchemaPromise;
}

async function getAllDemoSettings() {
  await ensureDemoSettingsSchema();
  if (dbPool) {
    const res = await dbPool.query(
      'SELECT module_key, role_id, enabled, token, epoch, updated_at FROM demo_access_settings ORDER BY module_key ASC, role_id ASC'
    );
    return res.rows.map(mapDemoSettingRow);
  }
  return readOfflineDemoSettings().map(mapDemoSettingRow);
}

async function getDemoSettingRow(moduleKey, roleId) {
  await ensureDemoSettingsSchema();
  if (dbPool) {
    const res = await dbPool.query(
      'SELECT module_key, role_id, enabled, token, epoch, updated_at FROM demo_access_settings WHERE module_key = $1 AND role_id = $2',
      [moduleKey, roleId]
    );
    return res.rows[0] ? mapDemoSettingRow(res.rows[0]) : null;
  }
  const found = readOfflineDemoSettings().find(r => r.module_key === moduleKey && r.role_id === roleId);
  return found ? mapDemoSettingRow(found) : null;
}

async function getDemoSettingByToken(token) {
  await ensureDemoSettingsSchema();
  if (dbPool) {
    const res = await dbPool.query(
      'SELECT module_key, role_id, enabled, token, epoch, updated_at FROM demo_access_settings WHERE token = $1 LIMIT 1',
      [token]
    );
    return res.rows[0] ? mapDemoSettingRow(res.rows[0]) : null;
  }
  const found = readOfflineDemoSettings().find(r => r.token === token);
  return found ? mapDemoSettingRow(found) : null;
}

async function updateDemoSetting(moduleKey, roleId, enabled) {
  await ensureDemoSettingsSchema();
  const nextEnabled = Boolean(enabled);
  if (dbPool) {
    const res = await dbPool.query(
      `UPDATE demo_access_settings
         SET enabled = $3,
             epoch = CASE WHEN $3 THEN epoch ELSE epoch + 1 END,
             updated_at = CURRENT_TIMESTAMP
       WHERE module_key = $1 AND role_id = $2
       RETURNING module_key, role_id, enabled, token, epoch, updated_at`,
      [moduleKey, roleId, nextEnabled]
    );
    return res.rows[0] ? mapDemoSettingRow(res.rows[0]) : null;
  }
  const rows = readOfflineDemoSettings();
  const target = rows.find(r => r.module_key === moduleKey && r.role_id === roleId);
  if (!target) return null;
  target.enabled = nextEnabled;
  if (!nextEnabled) target.epoch = (Number(target.epoch) || 1) + 1;
  target.updated_at = new Date().toISOString();
  writeOfflineDemoSettings(rows);
  return mapDemoSettingRow(target);
}

async function rotateDemoSetting(moduleKey, roleId) {
  await ensureDemoSettingsSchema();
  const nextToken = generateDemoLinkToken();
  if (dbPool) {
    const res = await dbPool.query(
      `UPDATE demo_access_settings
         SET token = $3,
             epoch = epoch + 1,
             updated_at = CURRENT_TIMESTAMP
       WHERE module_key = $1 AND role_id = $2
       RETURNING module_key, role_id, enabled, token, epoch, updated_at`,
      [moduleKey, roleId, nextToken]
    );
    return res.rows[0] ? mapDemoSettingRow(res.rows[0]) : null;
  }
  const rows = readOfflineDemoSettings();
  const target = rows.find(r => r.module_key === moduleKey && r.role_id === roleId);
  if (!target) return null;
  target.token = nextToken;
  target.epoch = (Number(target.epoch) || 1) + 1;
  target.updated_at = new Date().toISOString();
  writeOfflineDemoSettings(rows);
  return mapDemoSettingRow(target);
}

async function enforceDemoAccessFirewall(req, res, next) {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) return next();
    const rawToken = authHeader.split(' ')[1];
    if (!rawToken) return next();
    const rawDecoded = jwt.decode(rawToken);
    if (!rawDecoded || typeof rawDecoded !== 'object' || !rawDecoded.is_demo) return next();

    const apiPath = `${req.baseUrl || ''}${req.path || ''}`.replace(/\/+$/, '') || '/';
    if (req.method === 'POST' && apiPath === '/api/auth/demo-session') {
      return next();
    }

    if (process.env.DISABLE_ALL_DEMO === 'true') {
      return res.status(401).json({ error: 'Demo session expired or disabled' });
    }

    let verified;
    try {
      verified = jwt.verify(rawToken, JWT_SECRET);
    } catch {
      return res.status(401).json({ error: 'Demo session expired or disabled' });
    }

    const scope = DEMO_MODULE_SCOPES[verified.demo_module];
    if (!scope || !scope.roles.includes(verified.role_id)) {
      return res.status(401).json({ error: 'Invalid demo scope' });
    }

    const setting = await getDemoSettingRow(verified.demo_module, verified.role_id);
    if (!setting || !setting.enabled || Number(setting.epoch) !== Number(verified.demo_epoch)) {
      return res.status(401).json({ error: 'Demo link has been disabled or rotated' });
    }

    const isAllowed =
      (req.method === 'GET' && apiPath === '/api/role-permissions') ||
      scope.apiPrefixes.some(prefix => apiPath === prefix || apiPath.startsWith(`${prefix}/`));

    if (!isAllowed) {
      return res.status(403).json({ error: 'Demo access is restricted to this module' });
    }

    return next();
  } catch (err) {
    console.error('Demo firewall error:', err);
    return res.status(500).json({ error: 'Demo authorization error' });
  }
}

app.use('/api', enforceDemoAccessFirewall);


const DATABASE_URL = process.env.DATABASE_URL;
let dbPool = null;

if (DATABASE_URL) {
  console.log('Connecting to database...');
  // Normalize Supabase Pooler port: port 5432 (Session mode) has pool_size: 15 limit,
  // causing EMAXCONNSESSION crashes on multi-client / serverless.
  // Port 6543 (Transaction mode) supports thousands of concurrent connections.
  let effectiveDatabaseUrl = DATABASE_URL;
  try {
    const parsedUrl = new URL(DATABASE_URL);
    if (parsedUrl.hostname.includes('pooler.supabase.com') && (parsedUrl.port === '5432' || !parsedUrl.port)) {
      parsedUrl.port = '6543';
      effectiveDatabaseUrl = parsedUrl.toString();
    }
  } catch (e) {}

  dbPool = new Pool({
    connectionString: effectiveDatabaseUrl,
    ssl: {
      rejectUnauthorized: false
    },
    max: 10,
    idleTimeoutMillis: 5000,
    connectionTimeoutMillis: 10000
  });
  dbPool.on('error', (err) => {
    console.error('Unexpected error on idle database client:', err.message || err);
  });
} else {
  console.log('No DATABASE_URL found. Operating in local CSV file-based mode.');
}

const DEFAULT_ROLE_PERMISSIONS_MAP = {
  admin: [
    'view_document', 'design_document', 'version_document',
    'fill_form', 'view_records', 'verify_records',
    'view_contracts', 'create_contract', 'issue_contract', 'design_contracts',
    'manage_users', 'delete_users'
  ],
  supervisor: [
    'view_document', 'design_document', 'version_document',
    'fill_form', 'view_records', 'verify_records',
    'view_contracts', 'create_contract', 'issue_contract', 'design_contracts',
    'manage_users'
  ],
  operator: [
    'view_document',
    'fill_form', 'view_records',
    'view_contracts', 'create_contract', 'issue_contract'
  ]
};

const VALID_ROLE_IDS = ['admin', 'supervisor', 'operator'];
const ROLE_PERMISSIONS_FILE = path.join(__dirname, 'data', 'role_permissions.json');
let rolePermissionsSchemaPromise = null;
let rolePermissionsCache = null;

async function ensureRolePermissionsSchema() {
  if (!dbPool) {
    const dir = path.dirname(ROLE_PERMISSIONS_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    if (!fs.existsSync(ROLE_PERMISSIONS_FILE)) {
      fs.writeFileSync(ROLE_PERMISSIONS_FILE, JSON.stringify(DEFAULT_ROLE_PERMISSIONS_MAP, null, 2), 'utf8');
    }
    return;
  }
  if (!rolePermissionsSchemaPromise) {
    rolePermissionsSchemaPromise = (async () => {
      await dbPool.query(`
        CREATE TABLE IF NOT EXISTS role_permissions (
          role_id TEXT PRIMARY KEY,
          permissions JSONB NOT NULL DEFAULT '[]'::jsonb,
          updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );
        ALTER TABLE role_permissions ENABLE ROW LEVEL SECURITY;
      `);
      const existing = await dbPool.query('SELECT role_id FROM role_permissions');
      const existingSet = new Set(existing.rows.map(r => r.role_id));
      for (const roleId of VALID_ROLE_IDS) {
        if (!existingSet.has(roleId)) {
          await dbPool.query(
            `INSERT INTO role_permissions (role_id, permissions)
             VALUES ($1, $2::jsonb)
             ON CONFLICT (role_id) DO NOTHING`,
            [roleId, JSON.stringify(DEFAULT_ROLE_PERMISSIONS_MAP[roleId])]
          );
        }
      }
    })().catch((err) => {
      rolePermissionsSchemaPromise = null;
      console.error('ensureRolePermissionsSchema warning:', err.message);
    });
  }
  await rolePermissionsSchemaPromise;
}

async function getRolePermissionsMap() {
  if (rolePermissionsCache) return rolePermissionsCache;
  await ensureRolePermissionsSchema();
  const result = {
    admin: [...DEFAULT_ROLE_PERMISSIONS_MAP.admin],
    supervisor: [...DEFAULT_ROLE_PERMISSIONS_MAP.supervisor],
    operator: [...DEFAULT_ROLE_PERMISSIONS_MAP.operator]
  };
  if (dbPool) {
    const res = await dbPool.query('SELECT role_id, permissions FROM role_permissions');
    for (const row of res.rows) {
      if (VALID_ROLE_IDS.includes(row.role_id) && Array.isArray(row.permissions)) {
        result[row.role_id] = row.permissions.map(String);
      }
    }
  } else {
    try {
      const parsed = JSON.parse(fs.readFileSync(ROLE_PERMISSIONS_FILE, 'utf8') || '{}');
      for (const roleId of VALID_ROLE_IDS) {
        if (Array.isArray(parsed[roleId])) {
          result[roleId] = parsed[roleId].map(String);
        }
      }
    } catch {
      // Keep defaults
    }
  }
  result.admin = [...DEFAULT_ROLE_PERMISSIONS_MAP.admin];
  rolePermissionsCache = result;
  return result;
}

const VALID_DATE_FORMATS = ['dd/mm/yyyy', 'mm/dd/yyyy', 'yyyy-mm-dd', 'dd-mm-yyyy'];
const DEFAULT_WORKSPACE_SETTINGS = { dateFormat: 'dd/mm/yyyy', standardizeContractFooter: true };
const WORKSPACE_SETTINGS_FILE = path.join(__dirname, 'data', 'workspace_settings.json');
let workspaceSettingsSchemaPromise = null;
let workspaceSettingsCache = null;

async function ensureWorkspaceSettingsSchema() {
  if (!dbPool) {
    const dir = path.dirname(WORKSPACE_SETTINGS_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    if (!fs.existsSync(WORKSPACE_SETTINGS_FILE)) {
      fs.writeFileSync(WORKSPACE_SETTINGS_FILE, JSON.stringify(DEFAULT_WORKSPACE_SETTINGS, null, 2), 'utf8');
    }
    return;
  }
  if (!workspaceSettingsSchemaPromise) {
    workspaceSettingsSchemaPromise = (async () => {
      await dbPool.query(`
        CREATE TABLE IF NOT EXISTS workspace_settings (
          key TEXT PRIMARY KEY,
          value JSONB NOT NULL,
          updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );
        ALTER TABLE workspace_settings ENABLE ROW LEVEL SECURITY;
      `);
    })().catch((err) => {
      workspaceSettingsSchemaPromise = null;
      console.error('ensureWorkspaceSettingsSchema warning:', err.message);
    });
  }
  await workspaceSettingsSchemaPromise;
}

async function getWorkspaceSettings() {
  if (workspaceSettingsCache) return workspaceSettingsCache;
  await ensureWorkspaceSettingsSchema();
  const result = { ...DEFAULT_WORKSPACE_SETTINGS };
  if (dbPool) {
    const res = await dbPool.query("SELECT value FROM workspace_settings WHERE key = 'general' LIMIT 1");
    const rowVal = res.rows[0]?.value;
    const fmt = String(rowVal?.dateFormat || '').trim().toLowerCase();
    if (VALID_DATE_FORMATS.includes(fmt)) result.dateFormat = fmt;
    if (typeof rowVal?.standardizeContractFooter === 'boolean') {
      result.standardizeContractFooter = rowVal.standardizeContractFooter;
    }
  } else {
    try {
      const parsed = JSON.parse(fs.readFileSync(WORKSPACE_SETTINGS_FILE, 'utf8') || '{}');
      const fmt = String(parsed.dateFormat || '').trim().toLowerCase();
      if (VALID_DATE_FORMATS.includes(fmt)) result.dateFormat = fmt;
      if (typeof parsed.standardizeContractFooter === 'boolean') {
        result.standardizeContractFooter = parsed.standardizeContractFooter;
      }
    } catch {
      // Keep defaults
    }
  }
  workspaceSettingsCache = result;
  return result;
}

function verifyAuthToken(req) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return { decoded: null, errorCode: 'MISSING_TOKEN' };
  }
  const jwtToken = authHeader.split(' ')[1];
  if (!jwtToken) {
    return { decoded: null, errorCode: 'MISSING_TOKEN' };
  }
  try {
    const decoded = jwt.verify(jwtToken, JWT_SECRET);
    return { decoded, errorCode: null };
  } catch (err) {
    if (err && err.name === 'TokenExpiredError') {
      return { decoded: null, errorCode: 'TOKEN_EXPIRED' };
    }
    return { decoded: null, errorCode: 'INVALID_TOKEN' };
  }
}

function decodeAuthToken(req) {
  return verifyAuthToken(req).decoded;
}

function requireAuth(req, res, next) {
  const { decoded, errorCode } = verifyAuthToken(req);
  if (!decoded || !decoded.id) {
    return res.status(401).json({
      error: 'Authentication required',
      code: errorCode || 'INVALID_TOKEN'
    });
  }
  req.authUser = decoded;
  return next();
}

async function verifyLiveAdmin(decoded) {
  if (!decoded || !decoded.id || decoded.is_demo || decoded.role_id !== 'admin') {
    return { ok: false, status: 403, error: 'Admin privileges required' };
  }
  if (!dbPool) {
    return { ok: true };
  }
  const userRes = await dbPool.query('SELECT role_id, status FROM users WHERE id = $1 LIMIT 1', [decoded.id]);
  if (userRes.rows.length === 0) {
    return { ok: false, status: 401, code: 'INVALID_TOKEN', error: 'User account no longer exists' };
  }
  const row = userRes.rows[0];
  if (row.status !== 'active') {
    return { ok: false, status: 401, code: 'ACCOUNT_INACTIVE', error: 'User account is inactive' };
  }
  if (row.role_id !== 'admin') {
    return { ok: false, status: 403, error: 'Admin privileges required' };
  }
  return { ok: true };
}

async function requireAdmin(req, res, next) {
  try {
    const { decoded, errorCode } = verifyAuthToken(req);
    if (!decoded || !decoded.id) {
      return res.status(401).json({
        error: 'Authentication required',
        code: errorCode || 'INVALID_TOKEN'
      });
    }
    const check = await verifyLiveAdmin(decoded);
    if (!check.ok) {
      return res.status(check.status).json({
        error: check.error,
        ...(check.code ? { code: check.code } : {})
      });
    }
    req.authUser = decoded;
    return next();
  } catch (err) {
    console.error('Admin verification failed:', err);
    return res.status(500).json({ error: 'Authorization check failed' });
  }
}

function isValidStorageKey(key) {
  return (
    typeof key === 'string' &&
    key.startsWith('uploads/') &&
    !key.includes('..') &&
    !key.includes('\\') &&
    key.length <= 512
  );
}

async function isFormPublic(formIdOrName, requireFill = false) {
  if (!formIdOrName || typeof formIdOrName !== 'string') return false;
  if (dbPool) {
    await ensureTrashColumns();
    const res = await dbPool.query(
      `SELECT is_public, public_permission FROM forms
       WHERE (form_id = $1 OR form_name = $1 OR LOWER(form_id) = LOWER($1) OR LOWER(form_name) = LOWER($1))
         AND deleted_at IS NULL
       ORDER BY updated_at DESC LIMIT 1`,
      [formIdOrName]
    );
    if (res.rows.length === 0) return false;
    const row = res.rows[0];
    if (row.is_public !== true || row.public_permission === 'internal') return false;
    if (requireFill && row.public_permission && row.public_permission !== 'fill') return false;
    return true;
  }
  const forms = readFormsOffline().filter(f => !f.deleted_at);
  const lower = formIdOrName.toLowerCase();
  const match = forms.find(f =>
    (f.form_id && f.form_id.toLowerCase() === lower) ||
    (f.form_name && f.form_name.toLowerCase() === lower)
  );
  if (!match || match.is_public !== true || match.public_permission === 'internal') return false;
  if (requireFill && match.public_permission && match.public_permission !== 'fill') return false;
  return true;
}

function requirePermission(allowedKeys) {
  const required = Array.isArray(allowedKeys) ? allowedKeys : [allowedKeys];
  return async (req, res, next) => {
    try {
      const { decoded, errorCode } = verifyAuthToken(req);
      if (!decoded || !decoded.id) {
        return res.status(401).json({
          error: 'Authentication required',
          code: errorCode || 'INVALID_TOKEN'
        });
      }
      const roleId = VALID_ROLE_IDS.includes(decoded.role_id) ? decoded.role_id : 'operator';
      const matrix = await getRolePermissionsMap();
      let permSet = new Set(matrix[roleId] || []);
      if (decoded.is_demo) {
        const scope = DEMO_MODULE_SCOPES[decoded.demo_module];
        if (!scope || !scope.roles.includes(roleId)) {
          return res.status(403).json({ error: 'Insufficient permissions for this action' });
        }
        const allowedForModule = new Set(scope.permissions);
        permSet = new Set([...permSet].filter(k => allowedForModule.has(k)));
      }
      req.authUser = decoded;
      req.userPermissions = permSet;
      req.userHasPermission = (k) => permSet.has(k);

      if (!required.some(k => permSet.has(k))) {
        return res.status(403).json({ error: 'Insufficient permissions for this action' });
      }
      return next();
    } catch (err) {
      console.error('Permission check failed:', err);
      return res.status(500).json({ error: 'Permission check failed' });
    }
  };
}

const masterDataModule = createMasterDataModule({
  dbPool,
  dataDir: path.join(__dirname, 'data'),
  requirePermission
});

// Lazy idempotent migration for soft-delete columns (essential on Vercel where initDatabase is skipped)
let trashColumnsPromise = null;
async function ensureTrashColumns() {
  if (!dbPool) return;
  if (!trashColumnsPromise) {
    trashColumnsPromise = dbPool.query(`
      ALTER TABLE processes ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP WITH TIME ZONE DEFAULT NULL;
      ALTER TABLE processes ADD COLUMN IF NOT EXISTS deleted_by TEXT DEFAULT NULL;
      ALTER TABLE forms ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP WITH TIME ZONE DEFAULT NULL;
      ALTER TABLE forms ADD COLUMN IF NOT EXISTS deleted_by TEXT DEFAULT NULL;
      ALTER TABLE submissions ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP WITH TIME ZONE DEFAULT NULL;
      ALTER TABLE submissions ADD COLUMN IF NOT EXISTS deleted_by TEXT DEFAULT NULL;
      ALTER TABLE report_templates ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP WITH TIME ZONE DEFAULT NULL;
      ALTER TABLE report_templates ADD COLUMN IF NOT EXISTS deleted_by TEXT DEFAULT NULL;
    `).catch((err) => {
      trashColumnsPromise = null;
      console.error('ensureTrashColumns warning:', err.message);
    });
  }
  await trashColumnsPromise;
}

// Cloudflare R2 Client configuration
const R2_ACCESS_KEY_ID = process.env.R2_ACCESS_KEY_ID;
const R2_SECRET_ACCESS_KEY = process.env.R2_SECRET_ACCESS_KEY;
const R2_ENDPOINT = process.env.R2_ENDPOINT;
const R2_BUCKET_NAME = process.env.R2_BUCKET_NAME;

let r2Client = null;
if (R2_ACCESS_KEY_ID && R2_SECRET_ACCESS_KEY && R2_ENDPOINT && R2_BUCKET_NAME) {
  console.log('Initializing Cloudflare R2 client...');
  r2Client = new S3Client({
    region: 'auto',
    endpoint: R2_ENDPOINT,
    forcePathStyle: true,
    credentials: {
      accessKeyId: R2_ACCESS_KEY_ID,
      secretAccessKey: R2_SECRET_ACCESS_KEY,
    },
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
} else {
  console.log('Cloudflare R2 credentials missing. File upload endpoints will be disabled.');
}

const contractsModule = createContractsModule({
  dbPool,
  dataDir: path.join(__dirname, 'data'),
  r2Client,
  r2BucketName: R2_BUCKET_NAME,
  getSignedUrl,
  PutObjectCommand,
  GetObjectCommand,
  requirePermission,
  onContractTemplatesRenamed: async (renames) => {
    await renameProcessStepContractTemplates(renames);
  },
  onContractTemplatesDeleted: async (goneIds) => {
    if (dbPool) {
      await cleanupDeletedProcessStepDocuments(dbPool, { contractTemplateIds: goneIds });
    } else {
      await cleanupDeletedProcessStepDocumentsOffline({ contractTemplateIds: goneIds });
    }
  }
});


const INITIALIZE_SCHEMA_QUERY = `
  CREATE TABLE IF NOT EXISTS processes (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT,
    version TEXT,
    "lastUpdated" TEXT,
    roles JSONB,
    steps JSONB,
    "formFields" JSONB,
    "sopSignoffs" JSONB,
    "workflowFormsData" JSONB,
    "parentProcessId" TEXT,
    status TEXT
  );

  CREATE TABLE IF NOT EXISTS forms (
    form_id TEXT NOT NULL,
    form_name TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'DRAFT',
    version TEXT NOT NULL DEFAULT 'v0.1',
    effective_date DATE,
    form_title TEXT,
    layout_blocks JSONB NOT NULL DEFAULT '[]',
    revision_history JSONB NOT NULL DEFAULT '[]',
    pdf_name TEXT,
    pdf_key TEXT,
    pdf_size INTEGER DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (form_id, version)
  );

  CREATE TABLE IF NOT EXISTS process_forms (
    id SERIAL PRIMARY KEY,
    process_id TEXT NOT NULL REFERENCES processes(id) ON UPDATE CASCADE ON DELETE CASCADE,
    form_name TEXT NOT NULL,
    form_id TEXT,
    form_version TEXT NOT NULL DEFAULT 'v0.1',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT unique_process_form UNIQUE (process_id, form_name)
  );

  CREATE INDEX IF NOT EXISTS idx_process_forms_name ON process_forms(form_name);
  CREATE INDEX IF NOT EXISTS idx_process_forms_form_id ON process_forms(form_id);

  CREATE TABLE IF NOT EXISTS submissions (
    id TEXT PRIMARY KEY,
    process_id TEXT NOT NULL REFERENCES processes(id) ON UPDATE CASCADE ON DELETE CASCADE,
    form_id TEXT NOT NULL,
    form_version TEXT NOT NULL,
    operator_id TEXT NOT NULL,
    submitted_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    status TEXT NOT NULL,
    form_data JSONB NOT NULL,
    media_urls JSONB DEFAULT '[]'::jsonb,
    supervisor_signoff JSONB DEFAULT NULL,
    access_token TEXT DEFAULT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_submissions_process_id ON submissions(process_id);
  CREATE INDEX IF NOT EXISTS idx_submissions_form_id ON submissions(form_id);

  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE NOT NULL,
    username TEXT UNIQUE,
    password TEXT,
    full_name TEXT NOT NULL,
    title TEXT,
    role_id TEXT NOT NULL DEFAULT 'operator',
    status TEXT NOT NULL DEFAULT 'active',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS report_templates (
    report_id TEXT NOT NULL,
    report_title TEXT NOT NULL,
    linked_form_id TEXT NOT NULL,
    report_type TEXT NOT NULL DEFAULT 'RECORD',
    status TEXT NOT NULL DEFAULT 'DRAFT',
    version TEXT NOT NULL DEFAULT 'v1.0',
    effective_date DATE,
    layout_blocks JSONB NOT NULL DEFAULT '[]',
    revision_history JSONB NOT NULL DEFAULT '[]',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (report_id, version)
  );

  CREATE INDEX IF NOT EXISTS idx_report_templates_linked_form ON report_templates(linked_form_id);

  ALTER TABLE processes ENABLE ROW LEVEL SECURITY;
  ALTER TABLE forms ENABLE ROW LEVEL SECURITY;
  ALTER TABLE process_forms ENABLE ROW LEVEL SECURITY;
  ALTER TABLE submissions ENABLE ROW LEVEL SECURITY;
  ALTER TABLE users ENABLE ROW LEVEL SECURITY;
  ALTER TABLE report_templates ENABLE ROW LEVEL SECURITY;

  ALTER TABLE forms ADD COLUMN IF NOT EXISTS page_size TEXT DEFAULT 'A4';
  ALTER TABLE forms ADD COLUMN IF NOT EXISTS is_public BOOLEAN DEFAULT false;
  ALTER TABLE forms ADD COLUMN IF NOT EXISTS public_permission TEXT DEFAULT 'fill';
  ALTER TABLE forms ADD COLUMN IF NOT EXISTS default_focus_mode BOOLEAN DEFAULT false;
  ALTER TABLE forms ADD COLUMN IF NOT EXISTS default_guidance_expanded BOOLEAN DEFAULT false;
  ALTER TABLE submissions ADD COLUMN IF NOT EXISTS access_token TEXT DEFAULT NULL;
  ALTER TABLE processes ADD COLUMN IF NOT EXISTS is_public BOOLEAN DEFAULT false;
  ALTER TABLE processes ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP WITH TIME ZONE DEFAULT NULL;
  ALTER TABLE processes ADD COLUMN IF NOT EXISTS deleted_by TEXT DEFAULT NULL;
  ALTER TABLE forms ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP WITH TIME ZONE DEFAULT NULL;
  ALTER TABLE forms ADD COLUMN IF NOT EXISTS deleted_by TEXT DEFAULT NULL;
  ALTER TABLE submissions ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP WITH TIME ZONE DEFAULT NULL;
  ALTER TABLE submissions ADD COLUMN IF NOT EXISTS deleted_by TEXT DEFAULT NULL;
  ALTER TABLE report_templates ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP WITH TIME ZONE DEFAULT NULL;
  ALTER TABLE report_templates ADD COLUMN IF NOT EXISTS deleted_by TEXT DEFAULT NULL;
`;

// ─── Sample Data for Fresh Seed ──────────────────────────────────────────────
const F01_BLOCKS = [
  { id: 'b_title', type: 'TITLE', title: 'PHIẾU KIỂM TRA CONTAINER RỖNG', columns: 1,
    fields: [{ id: 'f_title_desc', type: 'text', checkItem: '(kiểm tra trước khi thực hiện)', locationCode: 'TITLE-DESC', frequency: 'Once/Shift', reactionProtocol: '' }] },
  { id: 'b_info', type: 'INFO_GRID', title: 'Thông tin chung', columns: 2,
    fields: [
      { id: 'f_info_date', type: 'date', checkItem: 'Ngày', locationCode: 'INFO-DATE', frequency: 'Once/Shift', reactionProtocol: '' },
      { id: 'f_info_cont', type: 'text', checkItem: 'Số Container', locationCode: 'INFO-CONT', frequency: 'Once/Shift', reactionProtocol: '' }
    ]},
  { id: 'b_checklist', type: 'CHECKLIST_TABLE', title: 'Chi tiết kiểm tra chất lượng', columns: 1, fields: [],
    columnLabels: { stt: 'STT', item: 'Chi tiết kiểm tra', target: 'Đạt / Không', reaction: 'Mô tả cụ thể nếu Không đạt' } },
  { id: 'b_sign', type: 'SIGN', title: 'Ký xác nhận', columns: 2,
    fields: [
      { id: 'f_sign_op', type: 'signature', checkItem: 'Người kiểm tra (ký và ghi rõ họ tên)', locationCode: 'SIGN-OP', frequency: 'Once/Shift', reactionProtocol: '' },
      { id: 'f_sign_sup', type: 'signature', checkItem: 'Người thẩm tra (ký và ghi rõ họ tên)', locationCode: 'SIGN-SUP', frequency: 'Once/Shift', reactionProtocol: '' }
    ]}
];

const F02_BLOCKS = [
  { id: 'b_title', type: 'TITLE', title: 'PHIẾU KIỂM ĐẾM', columns: 1,
    fields: [{ id: 'f_title_desc', type: 'text', checkItem: '(kiểm tra trước khi thực hiện)', locationCode: 'TITLE-DESC', frequency: 'Once/Shift', reactionProtocol: '' }] },
  { id: 'b_info', type: 'INFO_GRID', title: 'Thông tin chung', columns: 2,
    fields: [
      { id: 'f_info_date', type: 'date', checkItem: 'Ngày', locationCode: 'INFO-DATE', frequency: 'Once/Shift', reactionProtocol: '' },
      { id: 'f_info_cont', type: 'text', checkItem: 'Số Container', locationCode: 'INFO-CONT', frequency: 'Once/Shift', reactionProtocol: '' }
    ]},
  { id: 'b_checklist', type: 'CHECKLIST_TABLE', title: 'Chi tiết kiểm tra chất lượng', columns: 1, fields: [],
    columnLabels: { stt: 'STT', item: 'Chi tiết kiểm tra', target: 'Đạt / Không Đạt', reaction: 'Mô tả cụ thể nếu Không đạt' } },
  { id: 'b_sign', type: 'SIGN', title: 'Ký xác nhận', columns: 2,
    fields: [
      { id: 'f_sign_op', type: 'signature', checkItem: 'Người kiểm tra (ký và ghi rõ họ tên)', locationCode: 'SIGN-OP', frequency: 'Once/Shift', reactionProtocol: '' },
      { id: 'f_sign_sup', type: 'signature', checkItem: 'Người thẩm tra (ký và ghi rõ họ tên)', locationCode: 'SIGN-SUP', frequency: 'Once/Shift', reactionProtocol: '' }
    ]}
];

const SAMPLE_FORMS = [
  {
    form_id: 'FM-QC-F01',
    form_name: 'Phiếu kiểm tra container rỗng',
    form_title: 'PHIẾU KIỂM TRA CONTAINER RỖNG',
    status: 'ACTIVE',
    version: 'v0.2',
    layout_blocks: JSON.stringify(F01_BLOCKS),
    revision_history: JSON.stringify([
      { version: 'v0.2', date: '2026-07-06', author: 'QA Administrator', change: 'Cập nhật tiêu đề cột kiểm tra', layoutBlocks: F01_BLOCKS },
      { version: 'v0.1', date: '2026-06-01', author: 'QA Administrator', change: 'Phiên bản đầu tiên', layoutBlocks: F01_BLOCKS }
    ])
  },
  {
    form_id: 'FM-QC-F02',
    form_name: 'Phiếu kiểm đếm',
    form_title: 'PHIẾU KIỂM ĐẾM',
    status: 'ACTIVE',
    version: 'v0.1',
    layout_blocks: JSON.stringify(F02_BLOCKS),
    revision_history: JSON.stringify([
      { version: 'v0.1', date: '2026-07-06', author: 'QA Administrator', change: 'Phiên bản đầu tiên', layoutBlocks: F02_BLOCKS }
    ])
  }
];

const SAMPLE_PROCESSES = [
  {
    id: 'container_inspection',
    title: 'Quy trình đóng hàng',
    description: 'Quy trình chuẩn hóa hoạt động đóng hàng.',
    version: 'v0.1',
    lastUpdated: new Date().toISOString(),
    parentProcessId: 'container_inspection',
    status: 'Active',
    roles: JSON.stringify(['QC', 'Supervisor']),
    steps: JSON.stringify([
      { id: 'step_start', role: 'QC', action: 'Nhận yêu cầu kiểm tra vỏ Container từ bộ phận Logistics', bpmnShape: 'start-event', nextStepId: 'step_inspect' },
      { id: 'step_inspect', role: 'QC', action: 'Thực hiện kiểm tra chất lượng vỏ container rỗng tại bãi', formName: 'Phiếu kiểm tra container rỗng', bpmnShape: 'task', nextStepId: 'step_tally', producesForm: true },
      { id: 'step_tally', role: 'QC', action: 'Thực hiện kiểm đếm hàng hóa xếp lên container xuất khẩu', formName: 'Phiếu kiểm đếm', bpmnShape: 'task', nextStepId: 'step_signoff', producesForm: true },
      { id: 'step_signoff', role: 'Supervisor', action: 'Giám sát chất lượng thẩm tra và ký xác nhận biên bản đóng gói', bpmnShape: 'task', nextStepId: 'step_end' },
      { id: 'step_end', role: 'QC', action: 'Hoàn tất bàn giao container đủ tiêu chuẩn cho đóng hàng', bpmnShape: 'end-event' }
    ]),
    formFields: JSON.stringify([]),
    sopSignoffs: JSON.stringify({
      author: { name: 'Nguyễn Văn A', title: 'QC Manager' },
      reviewers: [{ name: 'Trần Văn B', title: 'QA Leader' }],
      authorisers: [{ name: 'Lê Văn C', title: 'Factory Director' }],
      effectiveDate: '2026-07-03'
    }),
    workflowFormsData: JSON.stringify({
      'Phiếu kiểm tra container rỗng': { formId: 'FM-QC-F01' },
      'Phiếu kiểm đếm': { formId: 'FM-QC-F02' }
    })
  }
];

async function seedFreshData(client) {
  console.log('Seeding fresh sample data...');
  // Clear existing process & form data (keep users)
  await client.query('DELETE FROM submissions');
  await client.query('DELETE FROM process_forms');
  await client.query('DELETE FROM processes');
  await client.query('DELETE FROM forms');

  // Insert sample forms
  for (const form of SAMPLE_FORMS) {
    await client.query(`
      INSERT INTO forms (form_id, form_name, form_title, status, version, layout_blocks, revision_history)
      VALUES ($1, $2, $3, $4, $5, $6, $7)
      ON CONFLICT (form_id) DO UPDATE SET
        form_name = EXCLUDED.form_name,
        form_title = EXCLUDED.form_title,
        status = EXCLUDED.status,
        version = EXCLUDED.version,
        layout_blocks = EXCLUDED.layout_blocks,
        revision_history = EXCLUDED.revision_history,
        updated_at = NOW()
    `, [form.form_id, form.form_name, form.form_title, form.status, form.version, form.layout_blocks, form.revision_history]);
  }

  // Insert sample processes
  for (const proc of SAMPLE_PROCESSES) {
    await client.query(`
      INSERT INTO processes (id, title, description, version, "lastUpdated", roles, steps, "formFields", "sopSignoffs", "workflowFormsData", "parentProcessId", status)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
    `, [proc.id, proc.title, proc.description, proc.version, proc.lastUpdated,
        proc.roles, proc.steps, proc.formFields, proc.sopSignoffs, proc.workflowFormsData,
        proc.parentProcessId, proc.status]);

    // Insert process_forms links
    const wfd = JSON.parse(proc.workflowFormsData);
    for (const [formName, ref] of Object.entries(wfd)) {
      if (ref.formId) {
        await client.query(`
          INSERT INTO process_forms (process_id, form_name, form_id)
          VALUES ($1, $2, $3)
          ON CONFLICT (process_id, form_name) DO UPDATE SET form_id = EXCLUDED.form_id, updated_at = NOW()
        `, [proc.id, formName, ref.formId]);
      }
    }
  }

  console.log('Fresh sample data seeded successfully.');
}

async function initDatabase() {
  if (!dbPool) return;
  let client;
  try {
    client = await dbPool.connect();
    console.log('Connected to Supabase database successfully!');
    await client.query(INITIALIZE_SCHEMA_QUERY);

    // Migrate process_forms: add form_id column if it doesn't exist yet (legacy)
    await client.query(`
      ALTER TABLE process_forms ADD COLUMN IF NOT EXISTS form_id TEXT;
    `).catch(() => {});

    // Migrate process_forms: add form_version column for multi-version support
    await client.query(`
      ALTER TABLE process_forms ADD COLUMN IF NOT EXISTS form_version TEXT NOT NULL DEFAULT 'v0.1';
    `).catch(() => {});

    // Migrate forms table: drop old single-column PK and add composite PK (form_id, version)
    // This runs safely — if composite PK already exists, the catch suppresses the error
    await client.query(`
      ALTER TABLE forms DROP CONSTRAINT IF EXISTS forms_pkey;
    `).catch(() => {});
    await client.query(`
      ALTER TABLE forms ADD PRIMARY KEY (form_id, version);
    `).catch(() => {});

    // Drop old FK constraint on form_id in process_forms (no longer valid with composite PK)
    await client.query(`
      ALTER TABLE process_forms DROP CONSTRAINT IF EXISTS process_forms_form_id_fkey;
    `).catch(() => {});

    // Remove old PDF columns from process_forms if they exist (no longer needed there)
    await client.query(`
      ALTER TABLE process_forms DROP COLUMN IF EXISTS pdf_key;
      ALTER TABLE process_forms DROP COLUMN IF EXISTS pdf_size;
      ALTER TABLE process_forms DROP COLUMN IF EXISTS pdf_name;
      ALTER TABLE process_forms DROP COLUMN IF EXISTS online_url;
    `).catch(() => {});
    
    console.log('Database schema verified/created.');

    // MIGRATION: Add effective_date, public_permission and is_public columns
    await client.query(`
      ALTER TABLE forms ADD COLUMN IF NOT EXISTS effective_date DATE;
      ALTER TABLE forms ADD COLUMN IF NOT EXISTS public_permission TEXT DEFAULT 'fill';
      ALTER TABLE processes ADD COLUMN IF NOT EXISTS is_public BOOLEAN DEFAULT false;
    `).catch(() => {});

    // MIGRATION: Backfill effective_date from embedded date in version string
    // Handles rows like: "v0.1 (2026-07-04)" -> version="v0.1", effective_date="2026-07-04"
    await client.query(`
      UPDATE forms
      SET
        effective_date = (regexp_match(version, '\\((\\d{4}-\\d{2}-\\d{2})'))[1]::DATE,
        version = regexp_replace(version, '\\s*\\([^)]*\\)', '', 'g')
      WHERE version ~ '\\(';
    `).catch((err) => { console.error('Version migration warning:', err.message); });

    // Ensure system default process for unlinked forms exists in Supabase DB
    await client.query(`
      INSERT INTO processes (id, title, description, version, status)
      VALUES ('unlinked', 'Biểu mẫu tự do', 'Quy trình chứa các biểu mẫu chưa liên kết', '1', 'Active')
      ON CONFLICT (id) DO NOTHING
    `);

    // Seed default users if missing
    const usersCountRes = await client.query('SELECT COUNT(*) FROM users');
    const usersCount = parseInt(usersCountRes.rows[0].count, 10);
    if (usersCount === 0) {
      console.log('Seeding default users...');
      await client.query(
        `INSERT INTO users (id, email, username, password, full_name, title, role_id, status)
         VALUES 
           ('u1', 'admin@wolver.vn', 'admin', $1, 'Tran Duc Duy', 'Admin CNTT', 'admin', 'active'),
           ('u2', 'supervisor@wolver.vn', 'supervisor01', $2, 'Nguyen Van Binh', 'Truong ca san xuat', 'supervisor', 'active'),
           ('u3', 'operator@wolver.vn', 'operator01', $3, 'Le Thi Cam', 'Cong nhan van hanh', 'operator', 'active'),
           ('google_admin_seed', 'tranducduy@gmail.com', 'tranducduy', $4, 'Tran Duc Duy', 'Admin Google', 'admin', 'active')`,
        [
          hashPassword('admin123'),
          hashPassword('sup123'),
          hashPassword('op123'),
          hashPassword('dev123')
        ]
      );
      console.log('Seeding default users completed.');
    } else {
      await client.query("UPDATE users SET full_name = 'Tran Duc Duy' WHERE full_name = 'Tran Duy Anh'");
      await migrateLegacyPlaintextPasswords(client);
    }

    // Reset and reseed if RESET_DB=true OR if processes table is empty
    const procCountRes = await client.query('SELECT COUNT(*) FROM processes');
    const procCount = parseInt(procCountRes.rows[0].count, 10);
    const shouldReset = process.env.RESET_DB === 'true' || procCount === 0;

    if (shouldReset) {
      await seedFreshData(client);
    } else {
      // Check if forms table is empty but processes exist (existing DB before this change)
      const formsCountRes = await client.query('SELECT COUNT(*) FROM forms');
      const formsCount = parseInt(formsCountRes.rows[0].count, 10);
      if (formsCount === 0) {
        console.log('forms table is empty with existing processes — seeding forms only...');
        for (const form of SAMPLE_FORMS) {
          await client.query(`
            INSERT INTO forms (form_id, form_name, form_title, status, version, layout_blocks, revision_history)
            VALUES ($1, $2, $3, $4, $5, $6, $7)
            ON CONFLICT (form_id) DO NOTHING
          `, [form.form_id, form.form_name, form.form_title, form.status, form.version, form.layout_blocks, form.revision_history]);
        }
        console.log('Forms seeded.');
      }
    }

    await masterDataModule.ensureMasterDataSchema();
    await contractsModule.ensureContractsSchema();

    // Database Keep-Alive: Ping every 1 hour (Skip in Vercel Serverless)
    if (!process.env.VERCEL) {
      setInterval(async () => {
        try {
          if (dbPool) {
            await dbPool.query('SELECT 1');
            console.log('Database keep-alive ping sent.');
          }
        } catch (err) {
          console.error('Database keep-alive ping failed:', err);
        }
      }, 1000 * 60 * 60);
    }

  } catch (err) {
    console.error('Failed to initialize Supabase database:', err);
  } finally {
    if (client) {
      client.release();
    }
  }
}

// Helper: bump a version string — e.g. 'v0.3' → 'v0.4', 'v1' → 'v1.1'
function bumpVersion(versionStr) {
  if (!versionStr) return 'v0.2';
  const clean = versionStr.replace(/^v/i, '').split('(')[0].trim(); // strip prefix and any suffix like "(draft)"
  const parts = clean.split('.');
  if (parts.length === 1) {
    return `v${clean}.1`;
  }
  const major = parts.slice(0, -1).join('.');
  const minor = parseInt(parts[parts.length - 1], 10);
  return `v${major}.${isNaN(minor) ? 1 : minor + 1}`;
}

// Sync process forms to the relational table (mapping process_id + form_name to form_id + form_version)
async function syncProcessForms(clientOrPool, processId, workflowFormsData) {
  const activeFormNames = Object.keys(workflowFormsData || {});
  
  if (activeFormNames.length > 0) {
    await clientOrPool.query(
      'DELETE FROM process_forms WHERE process_id = $1 AND form_name NOT IN (SELECT unnest($2::text[]))',
      [processId, activeFormNames]
    );
  } else {
    await clientOrPool.query(
      'DELETE FROM process_forms WHERE process_id = $1',
      [processId]
    );
  }
  
  for (const [formName, formData] of Object.entries(workflowFormsData || {})) {
    if (formData && formData.formId) {
      const formVersion = formData.formVersion || formData.version || 'v0.1';
      await clientOrPool.query(`
        INSERT INTO process_forms (process_id, form_name, form_id, form_version, updated_at)
        VALUES ($1, $2, $3, $4, NOW())
        ON CONFLICT (process_id, form_name) DO UPDATE SET
          form_id = EXCLUDED.form_id,
          form_version = EXCLUDED.form_version,
          updated_at = EXCLUDED.updated_at
      `, [
        processId,
        formName,
        formData.formId,
        formVersion
      ]);
    }
  }
}

async function cleanupDeletedFormReferences(pool, formIds) {
  const uniqueIds = [...new Set((formIds || []).map(id => (id || '').trim()).filter(Boolean))];
  if (uniqueIds.length === 0) return;

  await pool.query(
    'DELETE FROM process_forms WHERE form_id = ANY($1::text[]) OR form_name = ANY($1::text[])',
    [uniqueIds]
  );

  for (const fid of uniqueIds) {
    const affectedProcs = await pool.query(
      'SELECT id, steps, "workflowFormsData" FROM processes WHERE steps::text ILIKE $1 OR "workflowFormsData"::text ILIKE $1',
      [`%${fid}%`]
    );
    for (const proc of affectedProcs.rows) {
      let modified = false;
      let procSteps = proc.steps || [];
      if (Array.isArray(procSteps)) {
        procSteps = procSteps.map(s => {
          const hasFormNames = Array.isArray(s.formNames) && s.formNames.some(n => n && n.trim() === fid);
          const hasFormName = typeof s.formName === 'string' && s.formName.trim() === fid;
          const hasFormLayout = Boolean(s.formLayouts && s.formLayouts[fid]);
          if (!hasFormNames && !hasFormName && !hasFormLayout) return s;

          const currentNames = Array.isArray(s.formNames) && s.formNames.length > 0
            ? s.formNames
            : (s.formName ? [s.formName] : []);
          const filteredNames = currentNames.filter(n => n && n.trim() !== fid);
          const nextStep = {
            ...s,
            formName: filteredNames[0] || '',
            formNames: filteredNames,
            producesForm: filteredNames.length > 0
          };
          if (s.formLayouts && s.formLayouts[fid]) {
            const nextLayouts = { ...s.formLayouts };
            delete nextLayouts[fid];
            nextStep.formLayouts = nextLayouts;
          }
          modified = true;
          return nextStep;
        });
      }

      const wfd = proc.workflowFormsData && typeof proc.workflowFormsData === 'object'
        ? { ...proc.workflowFormsData }
        : {};
      if (Object.prototype.hasOwnProperty.call(wfd, fid)) {
        delete wfd[fid];
        modified = true;
      }

      if (modified) {
        await pool.query(
          'UPDATE processes SET steps = $1, "workflowFormsData" = $2 WHERE id = $3',
          [JSON.stringify(procSteps), JSON.stringify(wfd), proc.id]
        );
      }
    }
  }
}

async function cleanupOrphanedFormIdsIfGone(pool, candidateFormIds) {
  const ids = [...new Set((candidateFormIds || []).map(id => (id || '').trim()).filter(Boolean))];
  if (ids.length === 0) return;
  const remaining = await pool.query(
    'SELECT DISTINCT form_id FROM forms WHERE form_id = ANY($1::text[])',
    [ids]
  );
  const remainingSet = new Set(remaining.rows.map(r => r.form_id));
  const goneIds = ids.filter(id => !remainingSet.has(id));
  if (goneIds.length > 0) {
    await cleanupDeletedFormReferences(pool, goneIds);
  }
}

async function cleanupOrphanedFormIdsOffline(candidateFormIds) {
  const ids = [...new Set((candidateFormIds || []).map(id => (id || '').trim()).filter(Boolean))];
  if (ids.length === 0) return;
  const remainingSet = new Set(readFormsOffline().map(f => f.form_id));
  const goneIds = ids.filter(id => !remainingSet.has(id));
  if (goneIds.length === 0) return;

  const goneSet = new Set(goneIds);
  const procs = await readProcessesFromCSV();
  let changed = false;
  for (const proc of procs) {
    if (Array.isArray(proc.steps)) {
      proc.steps = proc.steps.map(s => {
        const currentNames = Array.isArray(s.formNames) && s.formNames.length > 0
          ? s.formNames
          : (s.formName ? [s.formName] : []);
        const filteredNames = currentNames.filter(n => n && !goneSet.has(n.trim()));
        if (filteredNames.length === currentNames.length) return s;
        changed = true;
        return {
          ...s,
          formName: filteredNames[0] || '',
          formNames: filteredNames,
          producesForm: filteredNames.length > 0
        };
      });
    }
    if (proc.workflowFormsData && typeof proc.workflowFormsData === 'object') {
      for (const fid of goneSet) {
        if (Object.prototype.hasOwnProperty.call(proc.workflowFormsData, fid)) {
          delete proc.workflowFormsData[fid];
          changed = true;
        }
      }
    }
  }
  if (changed) {
    await writeProcessesToCSV(procs);
  }
}

function stripProcessStepDocIds(steps, goneReportSet, goneContractSet) {
  if (!Array.isArray(steps)) return { steps, modified: false };
  let modified = false;
  const nextSteps = steps.map(s => {
    let next = s;
    let stepChanged = false;
    if (goneReportSet.size > 0 && Array.isArray(s.reportIds)) {
      const nextReports = s.reportIds.filter(rid => rid && !goneReportSet.has(String(rid).trim()));
      if (nextReports.length !== s.reportIds.length) {
        next = { ...next, reportIds: nextReports.length > 0 ? nextReports : undefined };
        stepChanged = true;
      }
    }
    if (goneContractSet.size > 0 && Array.isArray(s.contractTemplateIds)) {
      const nextContracts = s.contractTemplateIds.filter(cid => cid && !goneContractSet.has(String(cid).trim()));
      if (nextContracts.length !== s.contractTemplateIds.length) {
        next = { ...next, contractTemplateIds: nextContracts.length > 0 ? nextContracts : undefined };
        stepChanged = true;
      }
    }
    if (next.formLayouts && typeof next.formLayouts === 'object') {
      let layoutsCopy = null;
      for (const rid of goneReportSet) {
        const key = `report:${rid}`;
        if (next.formLayouts[key]) {
          layoutsCopy = layoutsCopy || { ...next.formLayouts };
          delete layoutsCopy[key];
        }
      }
      for (const cid of goneContractSet) {
        const key = `contract:${cid}`;
        if (next.formLayouts[key]) {
          layoutsCopy = layoutsCopy || { ...next.formLayouts };
          delete layoutsCopy[key];
        }
      }
      if (layoutsCopy) {
        next = { ...next, formLayouts: layoutsCopy };
        stepChanged = true;
      }
    }
    if (stepChanged) modified = true;
    return next;
  });
  return { steps: nextSteps, modified };
}

async function cleanupDeletedProcessStepDocuments(pool, { reportIds = [], contractTemplateIds = [] } = {}) {
  const cleanReps = [...new Set(reportIds.map(id => String(id || '').trim()).filter(Boolean))];
  const cleanCons = [...new Set(contractTemplateIds.map(id => String(id || '').trim()).filter(Boolean))];
  if (cleanReps.length === 0 && cleanCons.length === 0) return;

  const goneRepSet = new Set(cleanReps);
  const goneConSet = new Set(cleanCons);
  const allSearch = [...cleanReps, ...cleanCons];
  const likePatterns = allSearch.map(id => `%${id}%`);
  const res = await pool.query('SELECT id, steps FROM processes WHERE steps::text ILIKE ANY($1::text[])', [likePatterns]);
  for (const proc of res.rows) {
    const { steps: nextSteps, modified } = stripProcessStepDocIds(proc.steps, goneRepSet, goneConSet);
    if (modified) {
      await pool.query('UPDATE processes SET steps = $1 WHERE id = $2', [JSON.stringify(nextSteps), proc.id]);
    }
  }
}

async function cleanupDeletedProcessStepDocumentsOffline({ reportIds = [], contractTemplateIds = [] } = {}) {
  const goneRepSet = new Set(reportIds.map(id => String(id || '').trim()).filter(Boolean));
  const goneConSet = new Set(contractTemplateIds.map(id => String(id || '').trim()).filter(Boolean));
  if (goneRepSet.size === 0 && goneConSet.size === 0) return;

  const procs = await readProcessesFromCSV();
  let changed = false;
  for (const proc of procs) {
    const { steps: nextSteps, modified } = stripProcessStepDocIds(proc.steps, goneRepSet, goneConSet);
    if (modified) {
      proc.steps = nextSteps;
      changed = true;
    }
  }
  if (changed) await writeProcessesToCSV(procs);
}

function renameContractIdsInSteps(steps, renameMap) {
  if (!Array.isArray(steps) || renameMap.size === 0) return { steps, modified: false };
  let modified = false;
  const nextSteps = steps.map(s => {
    let next = s;
    let stepChanged = false;
    if (Array.isArray(s.contractTemplateIds)) {
      let arrChanged = false;
      const mapped = s.contractTemplateIds.map(cid => {
        const rep = renameMap.get(cid);
        if (rep) { arrChanged = true; return rep; }
        return cid;
      });
      if (arrChanged) {
        next = { ...next, contractTemplateIds: mapped };
        stepChanged = true;
      }
    }
    if (next.formLayouts && typeof next.formLayouts === 'object') {
      let layoutsCopy = null;
      for (const [oldId, newId] of renameMap.entries()) {
        const oldKey = `contract:${oldId}`;
        if (next.formLayouts[oldKey]) {
          layoutsCopy = layoutsCopy || { ...next.formLayouts };
          layoutsCopy[`contract:${newId}`] = layoutsCopy[oldKey];
          delete layoutsCopy[oldKey];
        }
      }
      if (layoutsCopy) {
        next = { ...next, formLayouts: layoutsCopy };
        stepChanged = true;
      }
    }
    if (stepChanged) modified = true;
    return next;
  });
  return { steps: nextSteps, modified };
}

async function renameProcessStepContractTemplates(renames) {
  const pairs = (renames || []).filter(r => r && r.oldId && r.newId && r.oldId !== r.newId);
  if (pairs.length === 0) return;
  const renameMap = new Map(pairs.map(r => [r.oldId, r.newId]));

  if (dbPool) {
    const patterns = pairs.map(r => `%${r.oldId}%`);
    const res = await dbPool.query('SELECT id, steps FROM processes WHERE steps::text ILIKE ANY($1::text[])', [patterns]);
    for (const proc of res.rows) {
      const { steps: nextSteps, modified } = renameContractIdsInSteps(proc.steps, renameMap);
      if (modified) {
        await dbPool.query('UPDATE processes SET steps = $1 WHERE id = $2', [JSON.stringify(nextSteps), proc.id]);
      }
    }
    return;
  }

  const procs = await readProcessesFromCSV();
  let changed = false;
  for (const proc of procs) {
    const { steps: nextSteps, modified } = renameContractIdsInSteps(proc.steps, renameMap);
    if (modified) {
      proc.steps = nextSteps;
      changed = true;
    }
  }
  if (changed) await writeProcessesToCSV(procs);
}


// Helper function to escape CSV fields
function escapeCSVField(val) {
  if (val === undefined || val === null) return '';
  let str = String(val);
  // If value contains double quotes, commas, or newlines, we must escape it
  if (str.includes('"') || str.includes(',') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

// Read processes from CSV
function readProcessesFromCSV() {
  return new Promise((resolve, reject) => {
    const results = [];
    if (!fs.existsSync(CSV_PATH)) {
      return resolve([]);
    }
    fs.createReadStream(CSV_PATH)
      .pipe(csvParser())
      .on('data', (data) => {
        try {
          // Deserialize JSON strings back into arrays/objects
          if (data.roles) {
            data.roles = JSON.parse(data.roles);
          } else {
            data.roles = [];
          }
          if (data.steps) {
            data.steps = JSON.parse(data.steps);
          } else {
            data.steps = [];
          }
          if (data.formFields) {
            data.formFields = JSON.parse(data.formFields);
          } else {
            data.formFields = [];
          }
          if (data.workflowFormsData) {
            data.workflowFormsData = JSON.parse(data.workflowFormsData);
          } else {
            data.workflowFormsData = {};
          }
          if (data.sopSignoffs) {
            const parsed = JSON.parse(data.sopSignoffs);
            data.sopSignoffs = {
              author: parsed.author || { name: '', title: '' },
              reviewers: parsed.reviewers || (parsed.reviewer ? [parsed.reviewer] : [{ name: '', title: '' }]),
              authorisers: parsed.authorisers || (parsed.authoriser ? [parsed.authoriser] : [{ name: '', title: '' }]),
              effectiveDate: parsed.effectiveDate || ''
            };
          } else {
            // Migrates old columns gracefully
            data.sopSignoffs = {
              author: { name: data.authorName || '', title: data.authorTitle || '' },
              reviewers: [{ name: data.reviewerName || '', title: data.reviewerTitle || '' }],
              authorisers: [{ name: data.authoriserName || '', title: data.authoriserTitle || '' }],
              effectiveDate: data.effectiveDate || ''
            };
          }
          
          // Backward compatibility defaults
          data.parentProcessId = data.parentProcessId || data.id;
          data.status = data.status || 'Active';
          data.version = data.version || '1';
          data.deleted_at = data.deleted_at || null;
          data.deleted_by = data.deleted_by || null;

          results.push(data);
        } catch (err) {
          console.error('Error parsing row:', err, data);
        }
      })
      .on('end', () => {
        resolve(results);
      })
      .on('error', (err) => {
        reject(err);
      });
  });
}

// Write processes to CSV
function writeProcessesToCSV(processes) {
  return new Promise((resolve, reject) => {
    const headers = ['id', 'title', 'description', 'version', 'lastUpdated', 'roles', 'steps', 'formFields', 'sopSignoffs', 'workflowFormsData', 'parentProcessId', 'status', 'deleted_at', 'deleted_by'];
    const rows = [headers.join(',')];

    processes.forEach(proc => {
      const row = [
        escapeCSVField(proc.id),
        escapeCSVField(proc.title),
        escapeCSVField(proc.description),
        escapeCSVField(proc.version),
        escapeCSVField(proc.lastUpdated),
        escapeCSVField(JSON.stringify(proc.roles || [])),
        escapeCSVField(JSON.stringify(proc.steps || [])),
        escapeCSVField(JSON.stringify(proc.formFields || [])),
        escapeCSVField(JSON.stringify(proc.sopSignoffs || {})),
        escapeCSVField(JSON.stringify(proc.workflowFormsData || {})),
        escapeCSVField(proc.parentProcessId || proc.id),
        escapeCSVField(proc.status || 'Active'),
        escapeCSVField(proc.deleted_at || ''),
        escapeCSVField(proc.deleted_by || '')
      ];
      rows.push(row.join(','));
    });

    fs.writeFile(CSV_PATH, rows.join('\n'), 'utf8', (err) => {
      if (err) return reject(err);
      resolve();
    });
  });
}

// Helper path for offline form JSON
const FORMS_JSON_PATH = path.join(__dirname, 'data', 'forms.json');

function readFormsOffline() {
  if (!fs.existsSync(FORMS_JSON_PATH)) return [];
  try {
    return JSON.parse(fs.readFileSync(FORMS_JSON_PATH, 'utf8'));
  } catch (err) {
    console.error('Error reading offline forms:', err);
    return [];
  }
}

function writeFormsOffline(forms) {
  try {
    fs.writeFileSync(FORMS_JSON_PATH, JSON.stringify(forms, null, 2), 'utf8');
  } catch (err) {
    console.error('Error writing offline forms:', err);
  }
}

// ─── API FORMS (INDEPENDENT LIFE CYCLE) ──────────────────────────────────────

// GET /api/forms - List all form versions (each row is a distinct (form_id, version) snapshot)
app.get('/api/forms', requireAuth, async (req, res) => {
  try {
    const isList = req.query.fields === 'list';
    const trashedOnly = req.query.trashed === 'only';
    if (trashedOnly) {
      res.set('Cache-Control', 'no-store');
    } else if (isList) {
      res.set('Cache-Control', 'public, max-age=5, stale-while-revalidate=30');
    }
    if (dbPool) {
      await ensureTrashColumns();
      const whereClause = trashedOnly ? 'WHERE deleted_at IS NOT NULL' : 'WHERE deleted_at IS NULL';
      const orderClause = trashedOnly ? 'ORDER BY deleted_at DESC' : 'ORDER BY form_id ASC, version ASC';
      const sql = isList
        ? `SELECT form_id, form_name, form_title, status, version, effective_date, page_size, is_public, public_permission, default_focus_mode, default_guidance_expanded, created_at, updated_at, deleted_at, deleted_by
           FROM forms ${whereClause} ${orderClause}`
        : `SELECT * FROM forms ${whereClause} ${orderClause}`;
      const result = await dbPool.query(sql);
      res.json(result.rows);
    } else {
      const forms = readFormsOffline().filter(f => trashedOnly ? Boolean(f.deleted_at) : !f.deleted_at);
      if (isList) {
        return res.json(forms.map(({ layout_blocks, revision_history, ...rest }) => rest));
      }
      res.json(forms);
    }
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch forms' });
  }
});

// GET /api/forms/:formId/history - Get the merged, de-duplicated revision timeline of a specific form_id
// NOTE: This route MUST be defined BEFORE the wildcard GET /api/forms/*formId route
app.get('/api/forms/*formId/history', requireAuth, async (req, res) => {
  try {
    const formId = Array.isArray(req.params.formId) ? req.params.formId[0] : req.params.formId;
    let allFormRows = [];

    if (dbPool) {
      await ensureTrashColumns();
      const result = await dbPool.query(
        'SELECT * FROM forms WHERE form_id = $1 AND deleted_at IS NULL ORDER BY updated_at DESC',
        [formId]
      );
      allFormRows = result.rows;
    } else {
      const forms = readFormsOffline();
      allFormRows = forms.filter(f => f.form_id === formId && !f.deleted_at).sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at));
    }

    const mergedHistoryMap = new Map();

    // 1. First, parse explicit revision_history from all rows (highest fidelity authored entries)
    allFormRows.forEach(row => {
      if (row.revision_history) {
        let historyArray = [];
        try {
          historyArray = typeof row.revision_history === 'string' ? JSON.parse(row.revision_history) : row.revision_history;
        } catch (e) { console.error('Error parsing revision_history column:', e); }
        if (Array.isArray(historyArray)) {
          historyArray.forEach(entry => {
            if (entry && entry.version) {
              if (entry.status === 'DRAFT') return; // Skip un-published draft entries in revision_history
              const cleanVer = entry.version.replace(/\s*\([^)]*\)/g, '').trim();
              const existing = mergedHistoryMap.get(cleanVer);
              const hasLayout = entry.layoutBlocks && entry.layoutBlocks.length > 0;
              const isBetterAuthor = existing && existing.author === 'System Generated' && entry.author && entry.author !== 'System Generated';

              if (!existing || (!existing.layoutBlocks?.length && hasLayout) || isBetterAuthor) {
                mergedHistoryMap.set(cleanVer, {
                  version: cleanVer,
                  date: entry.date || (row.updated_at ? new Date(row.updated_at).toISOString().split('T')[0] : new Date().toISOString().split('T')[0]),
                  author: entry.author || 'Admin',
                  change: entry.change || 'Published version',
                  layoutBlocks: entry.layoutBlocks || [],
                  status: entry.status || (row.status === 'ACTIVE' && cleanVer === (row.version || '').replace(/\s*\([^)]*\)/g, '').trim() ? 'ACTIVE' : 'RETIRED'),
                  rawVersion: entry.version
                });
              }
            }
          });
        }
      }
    });

    // 2. Fallback: For legacy rows in forms table that don't have explicit revision_history entries,
    // only include published rows (ACTIVE, RETIRED, ARCHIVED). NEVER synthesize history from DRAFT rows!
    allFormRows.forEach(row => {
      if (row.status === 'DRAFT') return; // Strictly skip un-published drafts
      const cleanVer = row.version ? row.version.replace(/\s*\([^)]*\)/g, '').trim() : 'v0.1';
      if (!mergedHistoryMap.has(cleanVer)) {
        mergedHistoryMap.set(cleanVer, {
          version: cleanVer,
          date: row.updated_at ? new Date(row.updated_at).toISOString().split('T')[0] : new Date().toISOString().split('T')[0],
          author: 'System Generated',
          change: row.status === 'ACTIVE' ? 'Published version' : '',
          layoutBlocks: typeof row.layout_blocks === 'string' ? JSON.parse(row.layout_blocks) : (row.layout_blocks || []),
          status: row.status,
          rawVersion: row.version
        });
      }
    });
    const sortedHistory = Array.from(mergedHistoryMap.values()).sort((a, b) => {
      const parseVer = (v) => {
        const match = v.match(/v(\d+)\.(\d+)/);
        if (match) return { major: parseInt(match[1], 10), minor: parseInt(match[2], 10) };
        return { major: 0, minor: 0 };
      };
      const va = parseVer(a.version);
      const vb = parseVer(b.version);
      if (va.major !== vb.major) return vb.major - va.major;
      return vb.minor - va.minor;
    });
    if (req.query.fields === 'meta') {
      return res.json(sortedHistory.map(({ layoutBlocks, ...meta }) => ({
        ...meta,
        hasLayoutBlocks: Boolean(Array.isArray(layoutBlocks) && layoutBlocks.length > 0)
      })));
    }
    res.json(sortedHistory);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch unified form history' });
  }
});

const toSlug = (text) => {
  if (!text) return '';
  return text.toString().toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
};

// GET /api/forms/resolve/*identifier - Resolve a form by slug, form_id, or form_name across standalone forms and processes
app.get('/api/forms/resolve/*identifier', async (req, res) => {
  try {
    const rawParam = Array.isArray(req.params.identifier) ? req.params.identifier[0] : req.params.identifier;
    const identifier = decodeURIComponent(rawParam).trim();
    if (!identifier) {
      return res.status(400).json({ error: 'Missing identifier' });
    }
    const targetSlug = toSlug(identifier);

    if (dbPool) {
      await ensureTrashColumns();
      // 1. Check process_forms table first to get real processId if linked (active processes only)
      const pfRes = await dbPool.query(`
        SELECT pf.process_id, pf.form_name, pf.form_id, pf.form_version, p.title as process_title
        FROM process_forms pf
        JOIN processes p ON pf.process_id = p.id
        WHERE p.deleted_at IS NULL
        ORDER BY pf.updated_at DESC
      `);

      const matchedPf = pfRes.rows.find(pf => 
        (pf.form_name && (pf.form_name.toLowerCase() === identifier.toLowerCase() || toSlug(pf.form_name) === targetSlug)) ||
        (pf.form_id && (pf.form_id.toLowerCase() === identifier.toLowerCase() || toSlug(pf.form_id) === targetSlug))
      );

      if (matchedPf) {
        let formRecord = null;
        let onlyTrashed = false;
        try {
          const pfKey = matchedPf.form_id || matchedPf.form_name;
          const fRes = await dbPool.query(
            'SELECT * FROM forms WHERE (form_id = $1 OR form_name = $1 OR LOWER(form_id) = LOWER($1) OR LOWER(form_name) = LOWER($1)) AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 1',
            [pfKey]
          );
          if (fRes.rows.length > 0) {
            formRecord = fRes.rows[0];
          } else {
            const trashCheck = await dbPool.query(
              'SELECT 1 FROM forms WHERE (form_id = $1 OR form_name = $1 OR LOWER(form_id) = LOWER($1) OR LOWER(form_name) = LOWER($1)) AND deleted_at IS NOT NULL LIMIT 1',
              [pfKey]
            );
            if (trashCheck.rows.length > 0) onlyTrashed = true;
          }
        } catch (_) {}

        if (onlyTrashed) {
          return res.status(404).json({ exists: false, error: 'Form is in trash' });
        }

        const formIsPublic = formRecord ? (formRecord.is_public !== false && formRecord.public_permission !== 'internal') : true;
        const formPerm = formRecord?.public_permission || (formIsPublic ? 'fill' : 'internal');
        return res.json({
          exists: true,
          processId: matchedPf.process_id,
          formName: matchedPf.form_name || matchedPf.form_id,
          formTitle: matchedPf.form_name,
          version: matchedPf.form_version || 'v0.1',
          status: 'ACTIVE',
          isPublic: formIsPublic,
          publicPermission: formPerm,
          formTemplate: formRecord
        });
      }

      // 2. Check processes table workflowFormsData
      const procRes = await dbPool.query('SELECT id, title, "workflowFormsData" FROM processes WHERE deleted_at IS NULL');
      for (const row of procRes.rows) {
        const wfForms = typeof row.workflowFormsData === 'string'
          ? JSON.parse(row.workflowFormsData || '{}')
          : (row.workflowFormsData || {});
        for (const [fKey, fData] of Object.entries(wfForms)) {
          if (
            fKey.toLowerCase() === identifier.toLowerCase() ||
            toSlug(fKey) === targetSlug ||
            (fData.formId && (fData.formId.toLowerCase() === identifier.toLowerCase() || toSlug(fData.formId) === targetSlug)) ||
            (fData.formTitle && (fData.formTitle.toLowerCase() === identifier.toLowerCase() || toSlug(fData.formTitle) === targetSlug))
          ) {
            const formIsPublic = fData.is_public !== false && fData.isPublic !== false && fData.public_permission !== 'internal' && fData.publicPermission !== 'internal';
            const formPerm = fData.public_permission || fData.publicPermission || (formIsPublic ? 'fill' : 'internal');
            return res.json({
              exists: true,
              processId: row.id,
              formName: fKey,
              formTitle: fData.formTitle || fKey,
              version: fData.version || 'v0.1',
              status: fData.status || 'DRAFT',
              isPublic: formIsPublic,
              publicPermission: formPerm,
              formTemplate: fData
            });
          }
        }
      }

      // 3. Check standalone forms table
      const formRes = await dbPool.query('SELECT * FROM forms WHERE deleted_at IS NULL ORDER BY updated_at DESC');
      const matchedForm = formRes.rows.find(formRecord =>
        (formRecord.form_id && (formRecord.form_id.toLowerCase() === identifier.toLowerCase() || toSlug(formRecord.form_id) === targetSlug)) ||
        (formRecord.form_name && (formRecord.form_name.toLowerCase() === identifier.toLowerCase() || toSlug(formRecord.form_name) === targetSlug)) ||
        (formRecord.form_title && (formRecord.form_title.toLowerCase() === identifier.toLowerCase() || toSlug(formRecord.form_title) === targetSlug))
      );

      if (matchedForm) {
        const formIsPublic = matchedForm.is_public !== false && matchedForm.public_permission !== 'internal';
        const formPerm = matchedForm.public_permission || (formIsPublic ? 'fill' : 'internal');
        return res.json({
          exists: true,
          processId: 'unlinked',
          formName: matchedForm.form_name || matchedForm.form_id,
          formTitle: matchedForm.form_title || matchedForm.form_name || matchedForm.form_id,
          version: matchedForm.version || 'v0.1',
          status: matchedForm.status || 'DRAFT',
          isPublic: formIsPublic,
          publicPermission: formPerm,
          formTemplate: matchedForm
        });
      }

      return res.status(404).json({ exists: false, error: 'Form not found' });
    } else {
      // Offline fallback
      const forms = readFormsOffline().filter(f => !f.deleted_at);
      const form = forms.find(f => 
        (f.form_id && (f.form_id.toLowerCase() === identifier.toLowerCase() || toSlug(f.form_id) === targetSlug)) ||
        (f.form_name && (f.form_name.toLowerCase() === identifier.toLowerCase() || toSlug(f.form_name) === targetSlug)) ||
        (f.form_title && (f.form_title.toLowerCase() === identifier.toLowerCase() || toSlug(f.form_title) === targetSlug))
      );
      if (form) {
        const formIsPublic = form.is_public !== false && form.public_permission !== 'internal';
        const formPerm = form.public_permission || (formIsPublic ? 'fill' : 'internal');
        return res.json({
          exists: true,
          processId: 'unlinked',
          formName: form.form_name || form.form_id,
          formTitle: form.form_title || form.form_name || form.form_id,
          version: form.version || 'v0.1',
          status: form.status || 'DRAFT',
          isPublic: formIsPublic,
          publicPermission: formPerm,
          formTemplate: form
        });
      }
      return res.status(404).json({ exists: false, error: 'Form not found' });
    }
  } catch (err) {
    console.error('Error resolving form:', err);
    res.status(500).json({ error: 'Failed to resolve form identifier' });
  }
});

// GET /api/forms/:formId - Get a specific form version (pass ?version=v0.3 or omit for latest)
app.get('/api/forms/*formId', async (req, res) => {
  try {
    const formId = Array.isArray(req.params.formId) ? req.params.formId[0] : req.params.formId;
    const { version, excludeHistory } = req.query;
    const omitHistory = excludeHistory === '1' || excludeHistory === 'true';
    const selectCols = omitHistory
      ? 'form_id, form_name, form_title, status, version, effective_date, layout_blocks, pdf_name, pdf_key, pdf_size, page_size, is_public, public_permission, default_focus_mode, default_guidance_expanded, created_at, updated_at, deleted_at, deleted_by'
      : '*';
    const normalizeVerStr = (v) => String(v || '').replace(/\s*\([^)]*\)/g, '').trim();

    if (dbPool) {
      await ensureTrashColumns();
      let result;
      if (version) {
        const cleanReqVer = normalizeVerStr(version);
        // Fast path: composite PK (form_id, version)
        result = await dbPool.query(
          `SELECT ${selectCols} FROM forms WHERE form_id = $1 AND (version = $2 OR version = $3) AND deleted_at IS NULL LIMIT 1`,
          [formId, version, cleanReqVer]
        );
        if (result.rows.length === 0) {
          result = await dbPool.query(
            `SELECT ${selectCols} FROM forms WHERE (form_id = $1 OR form_name = $1 OR LOWER(form_id) = LOWER($1) OR LOWER(form_name) = LOWER($1)) AND version = $2 AND deleted_at IS NULL LIMIT 1`,
            [formId, version]
          );
        }
        // On-demand fallback: legacy published snapshot stored inside revision_history
        if (result.rows.length === 0) {
          const histLookup = await dbPool.query(
            'SELECT form_id, form_name, form_title, page_size, revision_history FROM forms WHERE (form_id = $1 OR LOWER(form_id) = LOWER($1)) AND deleted_at IS NULL ORDER BY updated_at DESC',
            [formId]
          );
          for (const row of histLookup.rows) {
            let histArr = [];
            try {
              histArr = typeof row.revision_history === 'string' ? JSON.parse(row.revision_history) : (row.revision_history || []);
            } catch (_) { histArr = []; }
            if (Array.isArray(histArr)) {
              const matched = histArr.find(h => h && normalizeVerStr(h.version) === cleanReqVer && Array.isArray(h.layoutBlocks) && h.layoutBlocks.length > 0);
              if (matched) {
                return res.json({
                  form_id: row.form_id,
                  form_name: row.form_name,
                  form_title: row.form_title,
                  version: matched.version,
                  status: matched.status || 'RETIRED',
                  page_size: row.page_size || 'A4',
                  layout_blocks: matched.layoutBlocks
                });
              }
            }
          }
        }
      } else {
        // Fast path: exact form_id index lookup first before multi-column OR LOWER(...) scan
        result = await dbPool.query(
          `SELECT ${selectCols} FROM forms WHERE form_id = $1 AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 1`,
          [formId]
        );
        if (result.rows.length === 0) {
          result = await dbPool.query(
            `SELECT ${selectCols} FROM forms WHERE (form_id = $1 OR form_name = $1 OR form_title = $1 OR LOWER(form_id) = LOWER($1) OR LOWER(form_name) = LOWER($1) OR LOWER(form_title) = LOWER($1)) AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 1`,
            [formId]
          );
        }
      }
      if (result.rows.length === 0) {
        return res.status(404).json({ error: 'Form not found' });
      }
      const formRow = result.rows[0];
      const { decoded, errorCode } = verifyAuthToken(req);
      if (!decoded && (formRow.is_public !== true || formRow.public_permission === 'internal')) {
        return res.status(401).json({ error: 'Authentication required', code: errorCode || 'INVALID_TOKEN' });
      }
      res.json(formRow);
    } else {
      const forms = readFormsOffline().filter(f => !f.deleted_at);
      const cleanReqVer = normalizeVerStr(version);
      let form = version
        ? forms.find(f => (f.form_id === formId || f.form_name === formId || f.form_title === formId || (f.form_id && f.form_id.toLowerCase() === formId.toLowerCase()) || (f.form_name && f.form_name.toLowerCase() === formId.toLowerCase())) && (f.version === version || normalizeVerStr(f.version) === cleanReqVer))
        : forms.filter(f => f.form_id === formId || f.form_name === formId || f.form_title === formId || (f.form_id && f.form_id.toLowerCase() === formId.toLowerCase()) || (f.form_name && f.form_name.toLowerCase() === formId.toLowerCase())).sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at))[0];
      if (!form && version) {
        for (const candidate of forms.filter(f => f.form_id === formId || (f.form_id && f.form_id.toLowerCase() === formId.toLowerCase()))) {
          const histArr = Array.isArray(candidate.revision_history) ? candidate.revision_history : [];
          const matched = histArr.find(h => h && normalizeVerStr(h.version) === cleanReqVer && Array.isArray(h.layoutBlocks) && h.layoutBlocks.length > 0);
          if (matched) {
            form = { form_id: candidate.form_id, form_name: candidate.form_name, form_title: candidate.form_title, version: matched.version, status: matched.status || 'RETIRED', page_size: candidate.page_size || 'A4', layout_blocks: matched.layoutBlocks };
            break;
          }
        }
      }
      if (!form) return res.status(404).json({ error: 'Form not found' });
      const { decoded, errorCode } = verifyAuthToken(req);
      if (!decoded && (form.is_public !== true || form.public_permission === 'internal')) {
        return res.status(401).json({ error: 'Authentication required', code: errorCode || 'INVALID_TOKEN' });
      }
      if (omitHistory) {
        const { revision_history, ...rest } = form;
        return res.json(rest);
      }
      res.json(form);
    }
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch form details' });
  }
});


// DELETE /api/forms/*formId - Soft-delete form (or specific ?version=), or hard-delete with ?permanent=true
app.delete('/api/forms/*formId', requirePermission(['version_document']), async (req, res) => {
  try {
    const formId = Array.isArray(req.params.formId) ? req.params.formId[0] : req.params.formId;
    const { version, permanent, deletedBy } = req.query;
    const isPermanent = permanent === 'true';
    const actor = deletedBy || (req.body && req.body.deletedBy) || null;
    let affectedCount = 0;

    if (dbPool) {
      await ensureTrashColumns();
      if (version) {
        const cleanVer = (version || '').replace(/\s*\([^)]*\)/g, '').trim();
        const result = isPermanent
          ? await dbPool.query(
              'DELETE FROM forms WHERE form_id = $1 AND (version = $2 OR REPLACE(REPLACE(version, \' (RETIRED)\', \'\'), \' (ACTIVE)\', \'\') = $3)',
              [formId, version, cleanVer]
            )
          : await dbPool.query(
              'UPDATE forms SET deleted_at = NOW(), deleted_by = $4 WHERE form_id = $1 AND (version = $2 OR REPLACE(REPLACE(version, \' (RETIRED)\', \'\'), \' (ACTIVE)\', \'\') = $3) AND deleted_at IS NULL',
              [formId, version, cleanVer, actor]
            );
        if (result.rowCount === 0) {
          if (!isPermanent) {
            const trashedCheck = await dbPool.query(
              'SELECT form_id FROM forms WHERE form_id = $1 AND (version = $2 OR REPLACE(REPLACE(version, \' (RETIRED)\', \'\'), \' (ACTIVE)\', \'\') = $3) AND deleted_at IS NOT NULL LIMIT 1',
              [formId, version, cleanVer]
            );
            if (trashedCheck.rows.length > 0) {
              return res.json({
                success: true,
                softDeleted: true,
                alreadyTrashed: true,
                formId,
                version,
                affectedCount: 0,
                message: `"${formId}" is already in Trash.`
              });
            }
          }
          return res.status(404).json({
            code: 'NOT_FOUND',
            error: `Form "${formId}" (${version}) not found.`
          });
        }
        affectedCount = result.rowCount;
      } else {
        const result = isPermanent
          ? await dbPool.query('DELETE FROM forms WHERE form_id = $1', [formId])
          : await dbPool.query(
              'UPDATE forms SET deleted_at = NOW(), deleted_by = $2 WHERE form_id = $1 AND deleted_at IS NULL',
              [formId, actor]
            );
        if (result.rowCount === 0) {
          if (!isPermanent) {
            const trashedCheck = await dbPool.query(
              'SELECT form_id FROM forms WHERE form_id = $1 AND deleted_at IS NOT NULL LIMIT 1',
              [formId]
            );
            if (trashedCheck.rows.length > 0) {
              return res.json({
                success: true,
                softDeleted: true,
                alreadyTrashed: true,
                formId,
                version: null,
                affectedCount: 0,
                message: `"${formId}" is already in Trash.`
              });
            }
          }
          return res.status(404).json({ code: 'NOT_FOUND', error: `Form "${formId}" not found.` });
        }
        affectedCount = result.rowCount;
      }
      if (isPermanent && affectedCount > 0) {
        await cleanupOrphanedFormIdsIfGone(dbPool, [formId]);
      }
    } else {
      const forms = readFormsOffline();
      const nowIso = new Date().toISOString();
      const matchesTarget = (f) => {
        if (f.form_id !== formId) return false;
        if (!version) return true;
        const cleanTarget = (version || '').replace(/\s*\([^)]*\)/g, '').trim();
        const cleanRow = (f.version || '').replace(/\s*\([^)]*\)/g, '').trim();
        return f.version === version || cleanRow === cleanTarget;
      };
      if (isPermanent) {
        const filtered = forms.filter(f => !matchesTarget(f));
        affectedCount = forms.length - filtered.length;
        if (affectedCount === 0) return res.status(404).json({ code: 'NOT_FOUND', error: `Form "${formId}" not found.` });
        writeFormsOffline(filtered);
        await cleanupOrphanedFormIdsOffline([formId]);
      } else {
        let alreadyInTrash = false;
        forms.forEach(f => {
          if (matchesTarget(f)) {
            if (!f.deleted_at) {
              f.deleted_at = nowIso;
              f.deleted_by = actor;
              affectedCount++;
            } else {
              alreadyInTrash = true;
            }
          }
        });
        if (affectedCount === 0) {
          if (alreadyInTrash) {
            return res.json({
              success: true,
              softDeleted: true,
              alreadyTrashed: true,
              formId,
              version: version || null,
              affectedCount: 0,
              message: `"${formId}" is already in Trash.`
            });
          }
          return res.status(404).json({ code: 'NOT_FOUND', error: `Form "${formId}" not found.` });
        }
        writeFormsOffline(forms);
      }
    }

    res.json({
      success: true,
      softDeleted: !isPermanent,
      formId,
      version: version || null,
      affectedCount,
      message: isPermanent
        ? `Permanently deleted ${formId}${version ? ' ' + version : ''}.`
        : `Moved ${formId}${version ? ' ' + version : ''} to Trash.`
    });
  } catch (err) {
    console.error('Error deleting form:', err);
    res.status(500).json({ error: 'Failed to delete form.' });
  }
});



// POST /api/forms - Save or Update form template (upsert by form_id + version composite key)
app.post('/api/forms', requirePermission(['design_document', 'version_document']), async (req, res) => {
  try {
    const { formId, formName, formTitle, status, version, effectiveDate, layoutBlocks, revisionHistory, pdfName, pdfKey, pdfSize, pageSize, oldFormId, oldVersion } = req.body;
    
    if (!formId || !formName) {
      return res.status(400).json({ error: 'formId and formName are required' });
    }

    const blocks = Array.isArray(layoutBlocks) ? JSON.stringify(layoutBlocks) : (layoutBlocks || '[]');
    const parseHistoryArray = (raw) => {
      if (Array.isArray(raw)) return raw;
      if (typeof raw === 'string') {
        try { const parsed = JSON.parse(raw); return Array.isArray(parsed) ? parsed : []; } catch (_) { return []; }
      }
      return [];
    };
    const mergeMetaHistoryWithExistingBlocks = (incomingArr, existingRows) => {
      const normVer = (v) => String(v || '').replace(/\s*\([^)]*\)/g, '').trim();
      const blocksMap = new Map();
      (existingRows || []).forEach(r => {
        if (r.deleted_at) return;
        parseHistoryArray(r.revision_history).forEach(entry => {
          if (entry && entry.version && Array.isArray(entry.layoutBlocks) && entry.layoutBlocks.length > 0) {
            const key = normVer(entry.version);
            if (!blocksMap.has(key)) blocksMap.set(key, entry.layoutBlocks);
          }
        });
      });
      return incomingArr.map(entry => {
        if (!entry || !entry.version) return entry;
        if (Array.isArray(entry.layoutBlocks) && entry.layoutBlocks.length > 0) return entry;
        const preserved = blocksMap.get(normVer(entry.version));
        return preserved ? { ...entry, layoutBlocks: preserved } : entry;
      });
    };
    const rawHistoryArr = parseHistoryArray(revisionHistory);
    let history = JSON.stringify(rawHistoryArr);
    const ver = version || 'v0.1';
    const pSize = pageSize || 'A4';
    const isPublic = req.body.isPublic ?? req.body.is_public ?? false;
    const publicPermission = req.body.publicPermission || req.body.public_permission || 'fill';
    const defaultFocusMode = req.body.defaultFocusMode ?? req.body.default_focus_mode ?? false;
    const defaultGuidanceExpanded = req.body.defaultGuidanceExpanded ?? req.body.default_guidance_expanded ?? false;

    if (dbPool) {
      await ensureTrashColumns();
      const trashCheck = await dbPool.query(
        'SELECT version, deleted_at, revision_history FROM forms WHERE form_id = $1',
        [formId]
      );
      if (rawHistoryArr.length > 0) {
        history = JSON.stringify(mergeMetaHistoryWithExistingBlocks(rawHistoryArr, trashCheck.rows));
      }
      const sameVerInTrash = trashCheck.rows.some(r => r.version === ver && r.deleted_at !== null);
      const allRowsInTrash = trashCheck.rows.some(r => r.deleted_at !== null) && !trashCheck.rows.some(r => r.deleted_at === null);
      if (sameVerInTrash || allRowsInTrash) {
        return res.status(409).json({
          code: 'IN_TRASH',
          error: `ID "${formId}" is in Trash. Choose another ID or restore it.`
        });
      }
      // If Form ID changed and it was a draft, delete the old draft record and cascade rename
      if (oldFormId && oldFormId !== formId) {
        await dbPool.query(
          "DELETE FROM forms WHERE form_id = $1 AND version = $2 AND status = 'DRAFT'",
          [oldFormId, ver]
        );

        // 1. Cascade update process_forms
        await dbPool.query(
          "UPDATE process_forms SET form_id = $1, form_name = $1, updated_at = NOW() WHERE form_id = $2 OR form_name = $2",
          [formId, oldFormId]
        );

        // 2. Cascade update report_templates
        await dbPool.query(
          "UPDATE report_templates SET linked_form_id = $1, updated_at = NOW() WHERE linked_form_id = $2",
          [formId, oldFormId]
        );

        // 3. Cascade update submissions
        await dbPool.query(
          "UPDATE submissions SET form_id = $1 WHERE form_id = $2",
          [formId, oldFormId]
        );

        // 4. Cascade update processes (steps & workflowFormsData)
        const affectedProcs = await dbPool.query(
          'SELECT id, steps, "workflowFormsData" FROM processes WHERE steps::text ILIKE $1 OR "workflowFormsData"::text ILIKE $1',
          [`%${oldFormId}%`]
        );
        for (const proc of affectedProcs.rows) {
          let modified = false;
          let procSteps = proc.steps || [];
          if (Array.isArray(procSteps)) {
            procSteps = procSteps.map(s => {
              let sMod = false;
              let sName = s.formName;
              let sNames = s.formNames;
              if (sName === oldFormId) { sName = formId; sMod = true; }
              if (Array.isArray(sNames) && sNames.includes(oldFormId)) {
                sNames = sNames.map(n => n === oldFormId ? formId : n);
                sMod = true;
              }
              if (sMod) {
                modified = true;
                return { ...s, formName: sName, formNames: sNames };
              }
              return s;
            });
          }
          let wfd = proc.workflowFormsData || {};
          if (wfd[oldFormId]) {
            wfd = { ...wfd };
            const oldEntry = wfd[oldFormId];
            delete wfd[oldFormId];
            wfd[formId] = { ...oldEntry, formId: formId, formTitle: formTitle || oldEntry.formTitle || formId };
            modified = true;
          }
          if (modified) {
            await dbPool.query(
              'UPDATE processes SET steps = $1, "workflowFormsData" = $2, "lastUpdated" = $3 WHERE id = $4',
              [JSON.stringify(procSteps), JSON.stringify(wfd), new Date().toISOString(), proc.id]
            );
          }
        }
      }
      // If Version changed for a draft form, delete the old version draft record
      if (oldVersion && oldVersion !== ver) {
        const cleanOldVer = oldVersion.replace(/\s*\([^)]*\)/g, '').trim();
        await dbPool.query(
          "DELETE FROM forms WHERE form_id = $1 AND (version = $2 OR REPLACE(REPLACE(version, ' (RETIRED)', ''), ' (ACTIVE)', '') = $3) AND status = 'DRAFT'",
          [formId, oldVersion, cleanOldVer]
        );
      }

      // Check safety: Ensure we are not overwriting an existing ACTIVE version in database unless allowActiveUpdate is set
      const safetyCheck = await dbPool.query(
        'SELECT status FROM forms WHERE form_id = $1 AND version = $2',
        [formId, ver]
      );
      if (safetyCheck.rows.length > 0 && safetyCheck.rows[0].status === 'ACTIVE' && !req.body.allowActiveUpdate) {
        return res.status(400).json({ error: `Version ${ver} is already ACTIVE and locked. You must increment the version number to save your changes.` });
      }

      // Upsert using composite PK (form_id, version) — each version is an independent snapshot
      const query = `
        INSERT INTO forms (
          form_id, form_name, form_title, status, version, effective_date, layout_blocks, revision_history, pdf_name, pdf_key, pdf_size, page_size, is_public, public_permission, default_focus_mode, default_guidance_expanded, updated_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, NOW())
        ON CONFLICT (form_id, version) DO UPDATE SET
          form_name = EXCLUDED.form_name,
          form_title = EXCLUDED.form_title,
          status = EXCLUDED.status,
          effective_date = EXCLUDED.effective_date,
          layout_blocks = EXCLUDED.layout_blocks,
          revision_history = EXCLUDED.revision_history,
          pdf_name = EXCLUDED.pdf_name,
          pdf_key = EXCLUDED.pdf_key,
          pdf_size = EXCLUDED.pdf_size,
          page_size = EXCLUDED.page_size,
          is_public = EXCLUDED.is_public,
          public_permission = EXCLUDED.public_permission,
          default_focus_mode = EXCLUDED.default_focus_mode,
          default_guidance_expanded = EXCLUDED.default_guidance_expanded,
          deleted_at = NULL,
          deleted_by = NULL,
          updated_at = NOW()
        RETURNING form_id, form_name, form_title, status, version, effective_date, page_size, is_public, public_permission, default_focus_mode, default_guidance_expanded, pdf_name, pdf_key, pdf_size, created_at, updated_at
      `;
      const values = [formId, formName, formTitle || formName, status || 'DRAFT', ver, effectiveDate || null, blocks, history, pdfName || null, pdfKey || null, pdfSize || 0, pSize, isPublic, publicPermission, defaultFocusMode, defaultGuidanceExpanded];
      const result = await dbPool.query(query, values);

      // Fanout updated revision_history to ALL other rows of the same form_id
      // so no stale row retains deleted version entries (only when history has content)
      if (revisionHistory && Array.isArray(revisionHistory) && revisionHistory.length > 0) {
        await dbPool.query(
          'UPDATE forms SET revision_history = $1 WHERE form_id = $2 AND version != $3',
          [history, formId, ver]
        );
      }

      res.status(200).json(result.rows[0]);
    } else {
      let forms = readFormsOffline();
      const matchingOffline = forms.filter(f => f.form_id === formId);
      const sameVerInTrashOff = matchingOffline.some(f => f.version === ver && Boolean(f.deleted_at));
      const allInTrashOff = matchingOffline.some(f => Boolean(f.deleted_at)) && !matchingOffline.some(f => !f.deleted_at);
      if (sameVerInTrashOff || allInTrashOff) {
        return res.status(409).json({
          code: 'IN_TRASH',
          error: `ID "${formId}" is in Trash. Choose another ID or restore it.`
        });
      }
      if (oldFormId && oldFormId !== formId) {
        forms = forms.filter(f => !(f.form_id === oldFormId && f.version === ver && f.status === 'DRAFT'));
      }
      if (oldVersion && oldVersion !== ver) {
        const cleanOld = oldVersion.replace(/\s*\([^)]*\)/g, '').trim();
        forms = forms.filter(f => !(f.form_id === formId && (f.version === oldVersion || (f.version || '').replace(/\s*\([^)]*\)/g, '').trim() === cleanOld) && f.status === 'DRAFT'));
      }
      const existingIdx = forms.findIndex(f => f.form_id === formId && f.version === ver);
      const mergedHistoryOffline = rawHistoryArr.length > 0
        ? mergeMetaHistoryWithExistingBlocks(rawHistoryArr, matchingOffline)
        : rawHistoryArr;
      const newForm = {
        form_id: formId,
        form_name: formName,
        form_title: formTitle || formName,
        status: status || 'DRAFT',
        version: ver,
        layout_blocks: Array.isArray(layoutBlocks) ? layoutBlocks : JSON.parse(layoutBlocks || '[]'),
        revision_history: mergedHistoryOffline,
        pdf_name: pdfName || null,
        pdf_key: pdfKey || null,
        pdf_size: pdfSize || 0,
        page_size: pSize,
        is_public: isPublic,
        default_focus_mode: defaultFocusMode,
        default_guidance_expanded: defaultGuidanceExpanded,
        defaultGuidanceExpanded: defaultGuidanceExpanded,
        updated_at: new Date().toISOString()
      };
      if (existingIdx >= 0) {
        forms[existingIdx] = newForm;
      } else {
        forms.push(newForm);
      }

      // Fanout updated revision_history offline
      if ((req.body.allowActiveUpdate || revisionHistory) && mergedHistoryOffline.length > 0) {
        forms.forEach(f => {
          if (f.form_id === formId) {
            f.revision_history = mergedHistoryOffline;
          }
        });
      }

      writeFormsOffline(forms);
      res.status(200).json(newForm);
    }
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to save form template' });
  }
});

// POST /api/forms/:formId/activate - Transition a specific form version to ACTIVE status
app.post('/api/forms/:formId/activate', requirePermission(['version_document']), async (req, res) => {
  try {
    const { formId } = req.params;
    const { version, revisionHistory } = req.body;
    
    const history = Array.isArray(revisionHistory) ? JSON.stringify(revisionHistory) : (revisionHistory || '[]');

    if (dbPool) {
      // Update the specific (form_id, version) row
      const result = await dbPool.query(
        `UPDATE forms 
         SET status = 'ACTIVE', revision_history = $1, updated_at = NOW() 
         WHERE form_id = $2 AND version = $3 RETURNING *`,
        [history, formId, version]
      );
      if (result.rows.length === 0) return res.status(404).json({ error: 'Form not found' });
      res.json(result.rows[0]);
    } else {
      const forms = readFormsOffline();
      const form = forms.find(f => f.form_id === formId && f.version === version);
      if (!form) return res.status(404).json({ error: 'Form not found' });
      form.status = 'ACTIVE';
      form.revision_history = Array.isArray(revisionHistory) ? revisionHistory : JSON.parse(revisionHistory || '[]');
      form.updated_at = new Date().toISOString();
      writeFormsOffline(forms);
      res.json(form);
    }
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to activate form' });
  }
});

// POST /api/forms/:formId/archive - Archive a specific form version
app.post('/api/forms/:formId/archive', requirePermission(['version_document']), async (req, res) => {
  try {
    const { formId } = req.params;
    const { version } = req.body;
    if (dbPool) {
      let result;
      if (version) {
        result = await dbPool.query(
          `UPDATE forms SET status = 'ARCHIVED', updated_at = NOW() WHERE form_id = $1 AND version = $2 RETURNING *`,
          [formId, version]
        );
      } else {
        // Fallback: archive all versions of this form_id
        result = await dbPool.query(
          `UPDATE forms SET status = 'ARCHIVED', updated_at = NOW() WHERE form_id = $1 RETURNING *`,
          [formId]
        );
      }
      if (result.rows.length === 0) return res.status(404).json({ error: 'Form not found' });
      res.json(result.rows);
    } else {
      const forms = readFormsOffline();
      const targets = version
        ? forms.filter(f => f.form_id === formId && f.version === version)
        : forms.filter(f => f.form_id === formId);
      if (!targets.length) return res.status(404).json({ error: 'Form not found' });
      targets.forEach(f => { f.status = 'ARCHIVED'; f.updated_at = new Date().toISOString(); });
      writeFormsOffline(forms);
      res.json(targets);
    }
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to archive form' });
  }
});

// ─── API REPORT TEMPLATES (REPORT BUILDER MODULE) ───────────────────────────

const REPORTS_JSON_PATH = path.join(__dirname, 'data', 'report_templates.json');

function readReportsOffline() {
  if (!fs.existsSync(REPORTS_JSON_PATH)) return [];
  try {
    return JSON.parse(fs.readFileSync(REPORTS_JSON_PATH, 'utf8'));
  } catch (err) {
    console.error('Error reading offline report templates:', err);
    return [];
  }
}

function writeReportsOffline(reports) {
  try {
    fs.writeFileSync(REPORTS_JSON_PATH, JSON.stringify(reports, null, 2), 'utf8');
  } catch (err) {
    console.error('Error writing offline report templates:', err);
  }
}

function formatReportRow(r, isList = false) {
  if (!r) return null;
  const base = {
    reportId: r.report_id || r.reportId,
    reportTitle: r.report_title || r.reportTitle,
    linkedFormId: r.linked_form_id || r.linkedFormId,
    reportType: r.report_type || r.reportType || 'RECORD',
    status: r.status || 'DRAFT',
    version: r.version || 'v1.0',
    effectiveDate: r.effective_date || r.effectiveDate || null,
    createdAt: r.created_at || r.createdAt,
    updatedAt: r.updated_at || r.updatedAt
  };
  if (isList) return base;
  return {
    ...base,
    layoutBlocks: typeof r.layout_blocks === 'string' ? JSON.parse(r.layout_blocks) : (r.layout_blocks || r.layoutBlocks || []),
    revisionHistory: typeof r.revision_history === 'string' ? JSON.parse(r.revision_history) : (r.revision_history || r.revisionHistory || [])
  };
}

// GET /api/reports - List all report templates
app.get('/api/reports', requireAuth, async (req, res) => {
  try {
    const isList = req.query.fields === 'list';
    if (isList) {
      res.set('Cache-Control', 'public, max-age=5, stale-while-revalidate=30');
    }
    if (dbPool) {
      await ensureTrashColumns();
      const sql = isList
        ? 'SELECT report_id, report_title, linked_form_id, report_type, status, version, effective_date, created_at, updated_at FROM report_templates WHERE deleted_at IS NULL ORDER BY updated_at DESC'
        : 'SELECT * FROM report_templates WHERE deleted_at IS NULL ORDER BY updated_at DESC';
      const result = await dbPool.query(sql);
      res.json(result.rows.map(r => formatReportRow(r, isList)));
    } else {
      res.json(readReportsOffline().filter(r => !r.deleted_at).map(r => formatReportRow(r, isList)));
    }
  } catch (err) {
    console.error('Error fetching report templates:', err);
    res.status(500).json({ error: 'Failed to fetch report templates' });
  }
});

// GET /api/reports/by-form/:formId - Get active report template for a form (fallback to latest draft)
app.get('/api/reports/by-form/:formId', async (req, res) => {
  try {
    const { formId } = req.params;
    const { decoded, errorCode } = verifyAuthToken(req);
    if (!decoded) {
      const pub = await isFormPublic(formId, false);
      if (!pub) {
        return res.status(401).json({ error: 'Authentication required', code: errorCode || 'INVALID_TOKEN' });
      }
    }
    if (dbPool) {
      await ensureTrashColumns();
      const result = await dbPool.query(
        `SELECT * FROM report_templates 
         WHERE linked_form_id = $1 AND deleted_at IS NULL 
         ORDER BY (CASE WHEN status = 'ACTIVE' THEN 1 WHEN status = 'DRAFT' THEN 2 ELSE 3 END), updated_at DESC 
         LIMIT 1`,
        [formId]
      );
      if (result.rows.length === 0) {
        return res.status(404).json({ error: `No report template found for form ${formId}` });
      }
      res.json(formatReportRow(result.rows[0]));
    } else {
      const reports = readReportsOffline().filter(r => !r.deleted_at).map(formatReportRow);
      const matches = reports.filter(r => r.linkedFormId === formId);
      if (matches.length === 0) {
        return res.status(404).json({ error: `No report template found for form ${formId}` });
      }
      matches.sort((a, b) => {
        if (a.status === 'ACTIVE' && b.status !== 'ACTIVE') return -1;
        if (b.status === 'ACTIVE' && a.status !== 'ACTIVE') return 1;
        return new Date(b.updatedAt || 0).getTime() - new Date(a.updatedAt || 0).getTime();
      });
      res.json(matches[0]);
    }
  } catch (err) {
    console.error('Error fetching report template by form:', err);
    res.status(500).json({ error: 'Failed to fetch report template by form' });
  }
});

// GET /api/reports/:reportId - Get a specific report template by ID (optional ?version=...)
app.get('/api/reports/:reportId', requireAuth, async (req, res) => {
  try {
    const { reportId } = req.params;
    const { version } = req.query;

    if (dbPool) {
      await ensureTrashColumns();
      let queryStr = 'SELECT * FROM report_templates WHERE report_id = $1 AND deleted_at IS NULL';
      const params = [reportId];
      if (version) {
        queryStr += ' AND version = $2';
        params.push(version);
      } else {
        queryStr += ` ORDER BY (CASE WHEN status = 'ACTIVE' THEN 1 WHEN status = 'DRAFT' THEN 2 ELSE 3 END), updated_at DESC LIMIT 1`;
      }
      const result = await dbPool.query(queryStr, params);
      if (result.rows.length === 0) {
        return res.status(404).json({ error: `Report template ${reportId} not found` });
      }
      res.json(formatReportRow(result.rows[0]));
    } else {
      const reports = readReportsOffline().filter(r => !r.deleted_at).map(formatReportRow);
      let matches = reports.filter(r => r.reportId === reportId);
      if (matches.length === 0) {
        return res.status(404).json({ error: `Report template ${reportId} not found` });
      }
      if (version) {
        const exact = matches.find(r => r.version === version);
        if (!exact) return res.status(404).json({ error: `Version ${version} of report ${reportId} not found` });
        return res.json(exact);
      }
      matches.sort((a, b) => {
        if (a.status === 'ACTIVE' && b.status !== 'ACTIVE') return -1;
        if (b.status === 'ACTIVE' && a.status !== 'ACTIVE') return 1;
        return new Date(b.updatedAt || 0).getTime() - new Date(a.updatedAt || 0).getTime();
      });
      res.json(matches[0]);
    }
  } catch (err) {
    console.error('Error fetching report template:', err);
    res.status(500).json({ error: 'Failed to fetch report template' });
  }
});

// POST /api/reports - Save or Update report template (upsert composite key (report_id, version))
app.post('/api/reports', requirePermission(['design_document', 'version_document']), async (req, res) => {
  try {
    const {
      reportId,
      reportTitle,
      linkedFormId,
      reportType,
      status,
      version,
      effectiveDate,
      layoutBlocks,
      revisionHistory,
      oldReportId,
      oldVersion,
      allowActiveUpdate
    } = req.body;

    if (!reportId || !reportTitle || !linkedFormId) {
      return res.status(400).json({ error: 'reportId, reportTitle, and linkedFormId are required' });
    }

    const blocks = Array.isArray(layoutBlocks) ? JSON.stringify(layoutBlocks) : (layoutBlocks || '[]');
    const history = Array.isArray(revisionHistory) ? JSON.stringify(revisionHistory) : (revisionHistory || '[]');
    const ver = version || 'v1.0';
    const rType = reportType || 'RECORD';
    const st = status || 'DRAFT';
    const effDate = effectiveDate || null;

    if (dbPool) {
      await ensureTrashColumns();
      const repTrashCheck = await dbPool.query(
        'SELECT version, deleted_at FROM report_templates WHERE report_id = $1',
        [reportId]
      );
      const sameRepVerInTrash = repTrashCheck.rows.some(r => r.version === ver && r.deleted_at !== null);
      const allRepInTrash = repTrashCheck.rows.some(r => r.deleted_at !== null) && !repTrashCheck.rows.some(r => r.deleted_at === null);
      if (sameRepVerInTrash || allRepInTrash) {
        return res.status(409).json({
          code: 'IN_TRASH',
          error: `ID "${reportId}" is in Trash. Choose another ID or restore it.`
        });
      }
      // If reportId changed in draft mode, delete old draft
      if (oldReportId && oldReportId !== reportId) {
        await dbPool.query("DELETE FROM report_templates WHERE report_id = $1 AND status = 'DRAFT'", [oldReportId]);
      }
      // If version changed in draft mode, delete old draft version
      if (oldVersion && oldVersion !== ver) {
        await dbPool.query("DELETE FROM report_templates WHERE report_id = $1 AND version = $2 AND status = 'DRAFT'", [reportId, oldVersion]);
      }

      // Safety check: Don't overwrite existing ACTIVE version unless explicitly permitted
      const safety = await dbPool.query(
        'SELECT status FROM report_templates WHERE report_id = $1 AND version = $2',
        [reportId, ver]
      );
      if (safety.rows.length > 0 && safety.rows[0].status === 'ACTIVE' && !allowActiveUpdate) {
        return res.status(400).json({ error: `Version ${ver} is already ACTIVE and locked. Please increment version to publish.` });
      }

      // Upsert report template
      const query = `
        INSERT INTO report_templates (
          report_id, report_title, linked_form_id, report_type, status, version, effective_date, layout_blocks, revision_history, updated_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, NOW())
        ON CONFLICT (report_id, version) DO UPDATE SET
          report_title = EXCLUDED.report_title,
          linked_form_id = EXCLUDED.linked_form_id,
          report_type = EXCLUDED.report_type,
          status = EXCLUDED.status,
          effective_date = EXCLUDED.effective_date,
          layout_blocks = EXCLUDED.layout_blocks,
          revision_history = EXCLUDED.revision_history,
          deleted_at = NULL,
          deleted_by = NULL,
          updated_at = NOW()
        RETURNING *;
      `;

      const result = await dbPool.query(query, [reportId, reportTitle, linkedFormId, rType, st, ver, effDate, blocks, history]);
      res.json(formatReportRow(result.rows[0]));
    } else {
      let reports = readReportsOffline();
      const matchingRepsOff = reports.filter(r => (r.report_id === reportId || r.reportId === reportId));
      const sameRepVerInTrashOff = matchingRepsOff.some(r => r.version === ver && Boolean(r.deleted_at));
      const allRepInTrashOff = matchingRepsOff.some(r => Boolean(r.deleted_at)) && !matchingRepsOff.some(r => !r.deleted_at);
      if (sameRepVerInTrashOff || allRepInTrashOff) {
        return res.status(409).json({
          code: 'IN_TRASH',
          error: `ID "${reportId}" is in Trash. Choose another ID or restore it.`
        });
      }
      // Remove old draft if renamed
      if (oldReportId && oldReportId !== reportId) {
        reports = reports.filter(r => !(r.report_id === oldReportId && r.status === 'DRAFT'));
      }
      if (oldVersion && oldVersion !== ver) {
        reports = reports.filter(r => !(r.report_id === reportId && r.version === oldVersion && r.status === 'DRAFT'));
      }

      const existingIdx = reports.findIndex(r => (r.report_id === reportId || r.reportId === reportId) && r.version === ver);
      const newRecord = {
        report_id: reportId,
        report_title: reportTitle,
        linked_form_id: linkedFormId,
        report_type: rType,
        status: st,
        version: ver,
        effective_date: effDate,
        layout_blocks: typeof blocks === 'string' ? JSON.parse(blocks) : blocks,
        revision_history: typeof history === 'string' ? JSON.parse(history) : history,
        updated_at: new Date().toISOString(),
        created_at: existingIdx >= 0 ? reports[existingIdx].created_at : new Date().toISOString()
      };

      if (existingIdx >= 0) {
        reports[existingIdx] = newRecord;
      } else {
        reports.push(newRecord);
      }
      writeReportsOffline(reports);
      res.json(formatReportRow(newRecord));
    }
  } catch (err) {
    console.error('Error saving report template:', err);
    res.status(500).json({ error: 'Failed to save report template' });
  }
});

// DELETE /api/reports/:reportId - Soft-delete report template (or permanent with ?permanent=true)
app.delete('/api/reports/:reportId', requirePermission(['design_document', 'version_document']), async (req, res) => {
  try {
    const { reportId } = req.params;
    const { version, permanent, deletedBy } = req.query;
    const isPermanent = permanent === 'true';
    const actor = deletedBy || (req.body && req.body.deletedBy) || null;
    let affectedCount = 0;

    if (dbPool) {
      await ensureTrashColumns();
      let result;
      if (isPermanent) {
        result = version
          ? await dbPool.query('DELETE FROM report_templates WHERE report_id = $1 AND version = $2', [reportId, version])
          : await dbPool.query('DELETE FROM report_templates WHERE report_id = $1', [reportId]);
      } else {
        result = version
          ? await dbPool.query('UPDATE report_templates SET deleted_at = NOW(), deleted_by = $3 WHERE report_id = $1 AND version = $2 AND deleted_at IS NULL', [reportId, version, actor])
          : await dbPool.query('UPDATE report_templates SET deleted_at = NOW(), deleted_by = $2 WHERE report_id = $1 AND deleted_at IS NULL', [reportId, actor]);
      }
      affectedCount = result.rowCount || 0;
      if (affectedCount === 0) {
        return res.status(404).json({ error: `Report template ${reportId} not found` });
      }
    } else {
      let reports = readReportsOffline();
      const matches = (r) => (r.report_id === reportId || r.reportId === reportId) && (!version || r.version === version);
      if (isPermanent) {
        const next = reports.filter(r => !matches(r));
        affectedCount = reports.length - next.length;
        if (affectedCount === 0) return res.status(404).json({ error: `Report template ${reportId} not found` });
        writeReportsOffline(next);
      } else {
        const nowIso = new Date().toISOString();
        reports.forEach(r => {
          if (matches(r) && !r.deleted_at) {
            r.deleted_at = nowIso;
            r.deleted_by = actor;
            affectedCount++;
          }
        });
        if (affectedCount === 0) return res.status(404).json({ error: `Report template ${reportId} not found` });
        writeReportsOffline(reports);
      }
    }
    res.json({ success: true, softDeleted: !isPermanent, reportId, version: version || null, affectedCount });
  } catch (err) {
    console.error('Error deleting report template:', err);
    res.status(500).json({ error: 'Failed to delete report template' });
  }
});

// GET /api/processes/check-id - Check process ID uniqueness across active and trashed rows
app.get('/api/processes/check-id', requireAuth, async (req, res) => {
  try {
    const { id, exclude } = req.query;
    if (!id) {
      return res.status(400).json({ error: 'ID parameter is required' });
    }
    if (dbPool) {
      await ensureTrashColumns();
      let queryStr = 'SELECT id, deleted_at FROM processes WHERE (id = $1 OR "parentProcessId" = $1)';
      const params = [id];
      if (exclude) {
        queryStr += ' AND ("parentProcessId" <> $2 AND id <> $2)';
        params.push(exclude);
      }
      const result = await dbPool.query(queryStr, params);
      const hasActive = result.rows.some(r => r.deleted_at === null);
      const hasTrashed = result.rows.some(r => r.deleted_at !== null);
      return res.json({
        available: result.rows.length === 0,
        inTrash: !hasActive && hasTrashed
      });
    }
    const procs = await readProcessesFromCSV();
    const matches = procs.filter(p =>
      (p.id === id || p.parentProcessId === id) &&
      (!exclude || (p.parentProcessId !== exclude && p.id !== exclude))
    );
    const hasActiveOff = matches.some(p => !p.deleted_at);
    const hasTrashedOff = matches.some(p => Boolean(p.deleted_at));
    return res.json({
      available: matches.length === 0,
      inTrash: !hasActiveOff && hasTrashedOff
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Server error check process ID' });
  }
});

// GET /api/processes - List all processes
app.get('/api/processes', requireAuth, async (req, res) => {
  try {
    const isList = req.query.fields === 'list';
    if (isList) {
      res.set('Cache-Control', 'public, max-age=5, stale-while-revalidate=30');
    }
    if (dbPool) {
      await ensureTrashColumns();
      const procQuery = isList
        ? 'SELECT id, title, description, version, "lastUpdated", "parentProcessId", status, roles, "workflowFormsData", steps, "sopSignoffs", "formFields" FROM processes WHERE deleted_at IS NULL'
        : 'SELECT * FROM processes WHERE deleted_at IS NULL';
      const [result, formsRes] = await Promise.all([
        dbPool.query(procQuery),
        dbPool.query('SELECT * FROM process_forms')
      ]);
      
      // Build a map: process_id → { formName → { formId, formVersion } }
      const formsByProcess = {};
      for (const formRow of formsRes.rows) {
        if (!formsByProcess[formRow.process_id]) {
          formsByProcess[formRow.process_id] = {};
        }
        formsByProcess[formRow.process_id][formRow.form_name] = {
          formId: formRow.form_id || undefined,
          formVersion: formRow.form_version || 'v0.1'
        };
      }
      
      const processes = result.rows.map(proc => {
        const dbFormsData = proc.workflowFormsData || {};
        const relFormsData = formsByProcess[proc.id] || {};
        
        // Merge: relational table wins for formId/formVersion (authoritative link)
        const mergedFormsData = { ...dbFormsData };
        for (const [formName, relData] of Object.entries(relFormsData)) {
          mergedFormsData[formName] = {
            ...(mergedFormsData[formName] || {}),
            ...relData
          };
        }
        
        return {
          ...proc,
          workflowFormsData: mergedFormsData
        };
      });
      
      res.json(processes);
    } else {
      const processes = (await readProcessesFromCSV()).filter(p => !p.deleted_at);
      res.json(processes);
    }
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to read processes database' });
  }
});

// GET /api/processes/resolve/*identifier - Public: Resolve process by ID or Slug
app.get('/api/processes/resolve/*identifier', async (req, res) => {
  try {
    const rawParam = Array.isArray(req.params.identifier) ? req.params.identifier[0] : req.params.identifier;
    const identifier = decodeURIComponent(rawParam).trim();
    if (!identifier) {
      return res.status(400).json({ error: 'Missing identifier' });
    }
    const targetSlug = toSlug(identifier);

    if (dbPool) {
      await ensureTrashColumns();
      const procRes = await dbPool.query('SELECT * FROM processes WHERE deleted_at IS NULL');
      const matched = procRes.rows.find(p => 
        (p.id && (p.id.toLowerCase() === identifier.toLowerCase() || toSlug(p.id) === targetSlug)) ||
        (p.title && toSlug(p.title) === targetSlug)
      );

      if (!matched) {
        return res.status(404).json({ error: 'Process not found' });
      }

      const isPublic = matched.is_public === true;
      const isUserLoggedIn = Boolean(verifyAuthToken(req).decoded);
      if (!isPublic && !isUserLoggedIn) {
        return res.status(403).json({ error: 'Quy trình này đang ở chế độ riêng tư nội bộ.', isPrivate: true, processId: matched.id });
      }

      const matchedSteps = Array.isArray(matched.steps) ? matched.steps : [];
      const linkedReportIds = [...new Set(matchedSteps.flatMap(s => Array.isArray(s.reportIds) ? s.reportIds : []).filter(Boolean))];
      const linkedContractIds = [...new Set(matchedSteps.flatMap(s => Array.isArray(s.contractTemplateIds) ? s.contractTemplateIds : []).filter(Boolean))];

      const [formsRelRes, formsTblRes, trashedFormsRes, repsTblRes, trashedRepsRes, publicContracts, trashedContracts] = await Promise.all([
        dbPool.query('SELECT * FROM process_forms WHERE process_id = $1', [matched.id]),
        dbPool.query('SELECT form_id, form_name, form_title, status, version, effective_date, page_size, is_public, public_permission, updated_at FROM forms WHERE deleted_at IS NULL ORDER BY updated_at DESC'),
        dbPool.query('SELECT DISTINCT f.form_id FROM forms f WHERE f.deleted_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM forms a WHERE a.form_id = f.form_id AND a.deleted_at IS NULL)'),
        linkedReportIds.length > 0
          ? dbPool.query(
              `SELECT DISTINCT ON (report_id) report_id, report_title, linked_form_id, report_type, version, status, updated_at
               FROM report_templates WHERE report_id = ANY($1::text[]) AND deleted_at IS NULL
               ORDER BY report_id, (CASE WHEN status = 'ACTIVE' THEN 1 WHEN status = 'DRAFT' THEN 2 ELSE 3 END), updated_at DESC`,
              [linkedReportIds]
            )
          : Promise.resolve({ rows: [] }),
        dbPool.query('SELECT DISTINCT r.report_id FROM report_templates r WHERE r.deleted_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM report_templates a WHERE a.report_id = r.report_id AND a.deleted_at IS NULL)'),
        contractsModule.getPublicTemplatesMetadata(linkedContractIds).catch(() => []),
        contractsModule.getTrashedTemplateIds().catch(() => [])
      ]);

      const dbFormsData = matched.workflowFormsData || {};
      const mergedFormsData = { ...dbFormsData };

      for (const formRow of formsRelRes.rows) {
        mergedFormsData[formRow.form_name] = {
          ...(mergedFormsData[formRow.form_name] || {}),
          formId: formRow.form_id || undefined,
          formVersion: formRow.form_version || 'v0.1'
        };
      }

      return res.json({
        exists: true,
        process: {
          ...matched,
          workflowFormsData: mergedFormsData
        },
        allForms: formsTblRes.rows,
        allReports: repsTblRes.rows.map(r => formatReportRow(r, true)),
        allContractTemplates: publicContracts,
        trashedFormIds: trashedFormsRes.rows.map(r => r.form_id),
        trashedReportIds: trashedRepsRes.rows.map(r => r.report_id),
        trashedContractTemplateIds: trashedContracts
      });
    } else {
      const processes = (await readProcessesFromCSV()).filter(p => !p.deleted_at);
      const matched = processes.find(p => 
        (p.id && (p.id.toLowerCase() === identifier.toLowerCase() || toSlug(p.id) === targetSlug)) ||
        (p.title && toSlug(p.title) === targetSlug)
      );
      if (!matched) return res.status(404).json({ error: 'Process not found' });
      const matchedSteps = Array.isArray(matched.steps) ? matched.steps : [];
      const linkedReportIds = new Set(matchedSteps.flatMap(s => Array.isArray(s.reportIds) ? s.reportIds : []).filter(Boolean));
      const linkedContractIds = [...new Set(matchedSteps.flatMap(s => Array.isArray(s.contractTemplateIds) ? s.contractTemplateIds : []).filter(Boolean))];
      const allReps = readReportsOffline();
      const activeReps = new Set(allReps.filter(r => !r.deleted_at).map(r => r.report_id || r.reportId));
      const trashedReportIds = [...new Set(allReps.filter(r => Boolean(r.deleted_at) && !activeReps.has(r.report_id || r.reportId)).map(r => r.report_id || r.reportId))];
      const matchedReps = allReps.filter(r => !r.deleted_at && linkedReportIds.has(r.report_id || r.reportId)).map(r => formatReportRow(r, true));
      const publicContracts = await contractsModule.getPublicTemplatesMetadata(linkedContractIds).catch(() => []);
      const trashedContractTemplateIds = await contractsModule.getTrashedTemplateIds().catch(() => []);
      return res.json({
        exists: true,
        process: matched,
        allForms: [],
        allReports: matchedReps,
        allContractTemplates: publicContracts,
        trashedFormIds: [],
        trashedReportIds,
        trashedContractTemplateIds
      });
    }
  } catch (err) {
    console.error('Error resolving process:', err);
    res.status(500).json({ error: 'Failed to resolve process' });
  }
});

// PATCH /api/processes/:id/share - Protected: Update share settings for process and bulk update attached forms
app.patch('/api/processes/:id/share', requirePermission(['design_document', 'version_document']), async (req, res) => {
  try {
    const { id } = req.params;
    const { isPublic, formPermissions } = req.body;

    if (dbPool) {
      if (typeof isPublic === 'boolean') {
        await dbPool.query('UPDATE processes SET is_public = $1 WHERE id = $2', [isPublic, id]);
      }

      if (formPermissions) {
        const permList = Array.isArray(formPermissions)
          ? formPermissions
          : Object.entries(formPermissions).map(([k, v]) => ({ formId: k, ...v }));

        const procRes = await dbPool.query('SELECT "workflowFormsData" FROM processes WHERE id = $1', [id]);
        let wfd = {};
        if (procRes.rows.length > 0) {
          const rawWfd = procRes.rows[0].workflowFormsData;
          wfd = typeof rawWfd === 'string' ? JSON.parse(rawWfd || '{}') : (rawWfd || {});
        }

        for (const item of permList) {
          const fId = item.formId;
          if (!fId) continue;
          const isPub = item.isPublic === true;
          const pPerm = item.publicPermission || (isPub ? 'fill' : 'internal');

          await dbPool.query(
            'UPDATE forms SET is_public = $1, public_permission = $2, updated_at = NOW() WHERE form_id = $3 OR form_name = $3 OR form_title = $3',
            [isPub, pPerm, fId]
          );

          try {
            await dbPool.query(
              'UPDATE process_forms SET updated_at = NOW() WHERE (form_id = $1 OR form_name = $1) AND process_id = $2',
              [fId, id]
            );
          } catch (_) {}

          for (const [key, val] of Object.entries(wfd)) {
            if (key === fId || (val && (val.formId === fId || val.formTitle === fId))) {
              val.isPublic = isPub;
              val.publicPermission = pPerm;
            }
          }
          if (wfd[fId]) {
            wfd[fId].isPublic = isPub;
            wfd[fId].publicPermission = pPerm;
          }
        }

        await dbPool.query('UPDATE processes SET "workflowFormsData" = $1 WHERE id = $2', [JSON.stringify(wfd), id]);
      }

      return res.json({ success: true, isPublic });
    } else {
      res.json({ success: true, isPublic });
    }
  } catch (err) {
    console.error('Error updating process share settings:', err);
    res.status(500).json({ error: 'Failed to update share settings' });
  }
});

// GET /api/processes/:id - Fetch a single process by ID with its workflow forms metadata
app.get('/api/processes/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const isFormContext = req.query.fields === 'form-context';
    const { decoded: authDecoded, errorCode: authErrorCode } = verifyAuthToken(req);
    if (dbPool) {
      await ensureTrashColumns();
      if (isFormContext) {
        const ctxRes = await dbPool.query(
          'SELECT id, title, steps, "workflowFormsData", is_public FROM processes WHERE id = $1 AND deleted_at IS NULL',
          [id]
        );
        if (ctxRes.rows.length === 0) {
          return res.status(404).json({ error: `Process ${id} not found` });
        }
        const ctxRow = ctxRes.rows[0];
        if (!authDecoded && ctxRow.is_public !== true) {
          return res.status(401).json({ error: 'Authentication required', code: authErrorCode || 'INVALID_TOKEN' });
        }
        return res.json(ctxRow);
      }
      const [result, formsRes, versionsRes] = await Promise.all([
        dbPool.query('SELECT * FROM processes WHERE id = $1 AND deleted_at IS NULL', [id]),
        dbPool.query('SELECT * FROM process_forms WHERE process_id = $1', [id]),
        dbPool.query(
          `SELECT id, title, version, status, "lastUpdated", "parentProcessId", "sopSignoffs"
           FROM processes
           WHERE deleted_at IS NULL
             AND COALESCE(NULLIF("parentProcessId", ''), id) = (
               SELECT COALESCE(NULLIF("parentProcessId", ''), id)
               FROM processes
               WHERE id = $1 AND deleted_at IS NULL
               LIMIT 1
             )
           ORDER BY "lastUpdated" DESC`,
          [id]
        )
      ]);

      if (result.rows.length === 0) {
        return res.status(404).json({ error: `Process ${id} not found` });
      }

      const proc = result.rows[0];
      if (!authDecoded && proc.is_public !== true) {
        return res.status(401).json({ error: 'Authentication required', code: authErrorCode || 'INVALID_TOKEN' });
      }
      const dbFormsData = proc.workflowFormsData || {};
      const mergedFormsData = { ...dbFormsData };

      for (const formRow of formsRes.rows) {
        mergedFormsData[formRow.form_name] = {
          ...(mergedFormsData[formRow.form_name] || {}),
          formId: formRow.form_id || undefined,
          formVersion: formRow.form_version || 'v0.1'
        };
      }

      res.json({
        ...proc,
        workflowFormsData: mergedFormsData,
        versions: versionsRes.rows
      });
    } else {
      const processes = (await readProcessesFromCSV()).filter(p => !p.deleted_at);
      const proc = processes.find(p => p.id === id);
      if (!proc) {
        return res.status(404).json({ error: `Process ${id} not found` });
      }
      if (!authDecoded && proc.is_public !== true) {
        return res.status(401).json({ error: 'Authentication required', code: authErrorCode || 'INVALID_TOKEN' });
      }
      if (isFormContext) {
        return res.json({
          id: proc.id,
          title: proc.title,
          steps: proc.steps || [],
          workflowFormsData: proc.workflowFormsData || {}
        });
      }
      const pid = proc.parentProcessId || proc.id;
      const versions = processes
        .filter(p => (p.parentProcessId || p.id) === pid)
        .map(p => ({
          id: p.id,
          title: p.title,
          version: p.version,
          status: p.status,
          lastUpdated: p.lastUpdated,
          parentProcessId: p.parentProcessId,
          sopSignoffs: p.sopSignoffs
        }))
        .sort((a, b) => new Date(b.lastUpdated || 0).getTime() - new Date(a.lastUpdated || 0).getTime());
      res.json({
        ...proc,
        versions
      });
    }
  } catch (err) {
    console.error('Error fetching process by id:', err);
    res.status(500).json({ error: 'Failed to fetch process' });
  }
});

// PATCH /api/processes/:id/unlink-form - Remove a form link from process steps, workflowFormsData, and process_forms
app.patch('/api/processes/:id/unlink-form', requirePermission(['design_document', 'version_document']), async (req, res) => {
  try {
    const { id } = req.params;
    const { formId } = req.body || {};
    if (!formId || typeof formId !== 'string') {
      return res.status(400).json({ error: 'formId is required' });
    }
    const now = new Date().toISOString();
    const stripFormFromSteps = (rawSteps) => (Array.isArray(rawSteps) ? rawSteps : []).map(step => {
      if (!step?.producesForm) return step;
      const currentNames = (step.formNames && step.formNames.length > 0)
        ? step.formNames
        : (step.formName ? [step.formName] : []);
      const filtered = currentNames.filter(n => n !== formId);
      return {
        ...step,
        formName: filtered[0] || '',
        formNames: filtered,
        producesForm: filtered.length > 0
      };
    });

    if (dbPool) {
      await ensureTrashColumns();
      const procRes = await dbPool.query(
        'SELECT id, steps, "workflowFormsData" FROM processes WHERE id = $1 AND deleted_at IS NULL',
        [id]
      );
      if (procRes.rows.length === 0) {
        return res.status(404).json({ error: `Process ${id} not found` });
      }
      const proc = procRes.rows[0];
      const nextSteps = stripFormFromSteps(proc.steps);
      const nextFormsData = { ...(proc.workflowFormsData || {}) };
      delete nextFormsData[formId];

      await Promise.all([
        dbPool.query(
          'UPDATE processes SET steps = $1, "workflowFormsData" = $2, "lastUpdated" = $3 WHERE id = $4',
          [JSON.stringify(nextSteps), JSON.stringify(nextFormsData), now, id]
        ),
        dbPool.query(
          'DELETE FROM process_forms WHERE process_id = $1 AND (form_id = $2 OR form_name = $2)',
          [id, formId]
        )
      ]);
      return res.json({ success: true, processId: id, formId });
    } else {
      const processes = await readProcessesFromCSV();
      const idx = processes.findIndex(p => p.id === id && !p.deleted_at);
      if (idx < 0) {
        return res.status(404).json({ error: `Process ${id} not found` });
      }
      const proc = processes[idx];
      const nextSteps = stripFormFromSteps(proc.steps);
      const nextFormsData = { ...(proc.workflowFormsData || {}) };
      delete nextFormsData[formId];
      processes[idx] = { ...proc, steps: nextSteps, workflowFormsData: nextFormsData, lastUpdated: now };
      await writeProcessesToCSV(processes);
      return res.json({ success: true, processId: id, formId });
    }
  } catch (err) {
    console.error('Error unlinking form from process:', err);
    res.status(500).json({ error: 'Failed to unlink form from process' });
  }
});

// POST /api/processes - Save/Update a process
app.post('/api/processes', requirePermission(['design_document', 'version_document']), async (req, res) => {
  try {
    const processData = req.body;
    if (!processData.title) {
      return res.status(400).json({ error: 'Title is required' });
    }

    const now = new Date().toISOString();

    if (dbPool) {
      if (processData.id) {
        // Handle process family ID rename first
        if (processData.oldParentProcessId && processData.newParentProcessId && processData.oldParentProcessId !== processData.newParentProcessId) {
          const client = await dbPool.connect();
          try {
            await client.query('BEGIN');
            
            // Verify if new ID is already in use by another process
            const conflictCheck = await client.query(
              'SELECT id FROM processes WHERE (id = $1 OR "parentProcessId" = $1) AND "parentProcessId" <> $2 AND id <> $2',
              [processData.newParentProcessId, processData.oldParentProcessId]
            );
            if (conflictCheck.rows.length > 0) {
              await client.query('ROLLBACK');
              return res.status(400).json({ error: 'Process ID already in use.' });
            }

            // Fetch all versions belonging to the old family
            const versionsRes = await client.query(
              'SELECT id, "parentProcessId" FROM processes WHERE "parentProcessId" = $1 OR id = $1',
              [processData.oldParentProcessId]
            );

            // Update each version ID and parent ID (this will cascade update process_forms and submissions)
            for (const procRow of versionsRes.rows) {
              let newVersionId;
              if (procRow.id === processData.oldParentProcessId) {
                newVersionId = processData.newParentProcessId;
              } else if (procRow.id.startsWith(processData.oldParentProcessId)) {
                const suffix = procRow.id.substring(processData.oldParentProcessId.length);
                newVersionId = processData.newParentProcessId + suffix;
              } else {
                newVersionId = procRow.id;
              }

              await client.query(
                'UPDATE processes SET id = $1, "parentProcessId" = $2 WHERE id = $3',
                [newVersionId, processData.newParentProcessId, procRow.id]
              );

              // If this is the version we are currently saving/updating, update its ID in memory
              if (procRow.id === processData.id) {
                processData.id = newVersionId;
              }
            }

            // Update parentProcessId of the payload in memory
            processData.parentProcessId = processData.newParentProcessId;
            
            await client.query('COMMIT');
          } catch (err) {
            await client.query('ROLLBACK');
            throw err;
          } finally {
            client.release();
          }
        }

        // Update existing
        const checkRes = await dbPool.query('SELECT * FROM processes WHERE id = $1', [processData.id]);
        if (checkRes.rows.length > 0) {
          const existing = checkRes.rows[0];
          const previousStatus = existing.status || 'Active';
          const currentStatus = processData.status || 'Draft';
          const parentId = processData.parentProcessId || existing.parentProcessId || processData.id;

          const oldLogoKeys = getLogoKeysFromForms(existing.workflowFormsData);
          const newLogoKeys = getLogoKeysFromForms(processData.workflowFormsData);
          const deReferencedKeys = [...oldLogoKeys].filter(k => !newLogoKeys.has(k));

          const updatedProcess = {
            ...existing,
            ...processData,
            parentProcessId: parentId,
            lastUpdated: now
          };

          await dbPool.query(`
            UPDATE processes SET 
              title = $1, 
              description = $2, 
              version = $3, 
              "lastUpdated" = $4, 
              roles = $5, 
              steps = $6, 
              "formFields" = $7, 
              "sopSignoffs" = $8, 
              "workflowFormsData" = $9, 
              "parentProcessId" = $10, 
              status = $11 
            WHERE id = $12
          `, [
            updatedProcess.title,
            updatedProcess.description || '',
            updatedProcess.version || '1',
            updatedProcess.lastUpdated,
            JSON.stringify(updatedProcess.roles || []),
            JSON.stringify(updatedProcess.steps || []),
            JSON.stringify(updatedProcess.formFields || []),
            JSON.stringify(updatedProcess.sopSignoffs || {}),
            JSON.stringify(updatedProcess.workflowFormsData || {}),
            updatedProcess.parentProcessId,
            updatedProcess.status,
            updatedProcess.id
          ]);

          await syncProcessForms(dbPool, updatedProcess.id, updatedProcess.workflowFormsData || {});

          // Automatically trigger clean up for de-referenced logo files
          for (const key of deReferencedKeys) {
            await deleteLogoFromR2IfUnused(key);
          }

          if (currentStatus === 'Active' && previousStatus !== 'Active') {
            await dbPool.query(`
              UPDATE processes SET status = 'Superseded'
              WHERE ("parentProcessId" = $1 OR id = $1) AND id <> $2 AND status = 'Active'
            `, [parentId, updatedProcess.id]);
          }

          return res.json(updatedProcess);
        }
      }

      // Create new
      const newId = processData.id || ('proc_' + Date.now());
      // Check if newId already exists across active or trashed rows
      await ensureTrashColumns();
      const conflictCheck = await dbPool.query('SELECT id, deleted_at FROM processes WHERE id = $1', [newId]);
      if (conflictCheck.rows.length > 0) {
        if (conflictCheck.rows[0].deleted_at !== null) {
          return res.status(409).json({
            code: 'IN_TRASH',
            error: `ID "${newId}" is in Trash. Choose another ID or restore it.`
          });
        }
        return res.status(400).json({ error: 'Process ID already in use.' });
      }
      const newProcess = {
        id: newId,
        parentProcessId: processData.parentProcessId || newId,
        status: processData.status || 'Draft',
        title: processData.title,
        description: processData.description || '',
        version: processData.version || '1',
        lastUpdated: now,
        roles: processData.roles || [],
        steps: processData.steps || [],
        formFields: processData.formFields || [],
        sopSignoffs: processData.sopSignoffs || {},
        workflowFormsData: processData.workflowFormsData || {}
      };

      await dbPool.query(`
        INSERT INTO processes (
          id, title, description, version, "lastUpdated", roles, steps, "formFields", "sopSignoffs", "workflowFormsData", "parentProcessId", status
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
      `, [
        newProcess.id,
        newProcess.title,
        newProcess.description || '',
        newProcess.version || '1',
        newProcess.lastUpdated,
        JSON.stringify(newProcess.roles),
        JSON.stringify(newProcess.steps),
        JSON.stringify(newProcess.formFields),
        JSON.stringify(newProcess.sopSignoffs),
        JSON.stringify(newProcess.workflowFormsData),
        newProcess.parentProcessId,
        newProcess.status
      ]);

      await syncProcessForms(dbPool, newProcess.id, newProcess.workflowFormsData || {});

      if (newProcess.status === 'Active') {
        await dbPool.query(`
          UPDATE processes SET status = 'Superseded'
          WHERE ("parentProcessId" = $1 OR id = $1) AND id <> $2 AND status = 'Active'
        `, [newProcess.parentProcessId, newProcess.id]);
      }

      return res.status(201).json(newProcess);
    } else {
      // Local CSV mode
      const processes = await readProcessesFromCSV();
      if (processData.id) {
        // Update existing
        const index = processes.findIndex(p => p.id === processData.id);
        if (index !== -1) {
          const existing = processes[index];
          const previousStatus = existing.status || 'Active';
          const currentStatus = processData.status || 'Draft';
          const parentId = processData.parentProcessId || existing.parentProcessId || processData.id;

          const oldLogoKeys = getLogoKeysFromForms(existing.workflowFormsData);
          const newLogoKeys = getLogoKeysFromForms(processData.workflowFormsData);
          const deReferencedKeys = [...oldLogoKeys].filter(k => !newLogoKeys.has(k));

          processes[index] = {
            ...existing,
            ...processData,
            parentProcessId: parentId,
            lastUpdated: now
          };

          if (currentStatus === 'Active' && previousStatus !== 'Active') {
            processes.forEach(p => {
              if ((p.parentProcessId === parentId || p.id === parentId) && p.id !== processData.id && p.status === 'Active') {
                p.status = 'Superseded';
              }
            });
          }

          await writeProcessesToCSV(processes);

          // Automatically trigger clean up for de-referenced logo files
          for (const key of deReferencedKeys) {
            await deleteLogoFromR2IfUnused(key);
          }
          return res.json(processes[index]);
        }
      }

      // Create new
      const newId = 'proc_' + Date.now();
      const newProcess = {
        id: newId,
        parentProcessId: processData.parentProcessId || newId,
        status: processData.status || 'Draft',
        title: processData.title,
        description: processData.description || '',
        version: processData.version || '1',
        lastUpdated: now,
        roles: processData.roles || [],
        steps: processData.steps || [],
        formFields: processData.formFields || [],
        sopSignoffs: processData.sopSignoffs || {},
        workflowFormsData: processData.workflowFormsData || {}
      };

      if (newProcess.status === 'Active') {
        const parentId = newProcess.parentProcessId;
        processes.forEach(p => {
          if ((p.parentProcessId === parentId || p.id === parentId) && p.id !== newProcess.id && p.status === 'Active') {
            p.status = 'Superseded';
          }
        });
      }

      processes.push(newProcess);
      await writeProcessesToCSV(processes);
      res.status(201).json(newProcess);
    }
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to save process' });
  }
});

// PUT /api/processes/:id - RESTful alias forwarding to POST /api/processes
app.put('/api/processes/:id', requirePermission(['design_document', 'version_document']), (req, res, next) => {
  req.body = { ...req.body, id: req.params.id };
  req.url = '/api/processes';
  req.method = 'POST';
  app.handle(req, res, next);
});

// POST /api/processes/:id/new-version - Create a new draft version from an existing process version
app.post('/api/processes/:id/new-version', requirePermission(['version_document']), async (req, res) => {
  try {
    const id = req.params.id;

    if (dbPool) {
      const checkRes = await dbPool.query('SELECT * FROM processes WHERE id = $1', [id]);
      if (checkRes.rows.length === 0) {
        return res.status(404).json({ error: 'Source process not found' });
      }
      const source = checkRes.rows[0];
      const parentId = source.parentProcessId || source.id;

      const siblingRes = await dbPool.query(
        'SELECT * FROM processes WHERE "parentProcessId" = $1 OR id = $1',
        [parentId]
      );
      const siblings = siblingRes.rows;

      const existingDraft = siblings.find(p => p.status === 'Draft');
      if (existingDraft) {
        return res.json(existingDraft);
      }

      let maxVer = 0;
      siblings.forEach(p => {
        const verNum = parseInt(p.version, 10);
        if (!isNaN(verNum) && verNum > maxVer) {
          maxVer = verNum;
        }
      });

      const nextVer = maxVer + 1;
      const now = new Date().toISOString();
      const newId = `${parentId}_v${nextVer}`;

      // New process version simply inherits the same form references.
      // Form versioning is independent — each form manages its own lifecycle.
      // The process links to form_id only; ProcessEditor will always show the latest ACTIVE version.
      const cleanWorkflowFormsData = {};
      if (source.workflowFormsData) {
        for (const [formName, formData] of Object.entries(source.workflowFormsData)) {
          if (formData && formData.formId) {
            cleanWorkflowFormsData[formName] = { formId: formData.formId };
          }
        }
      }


      const newProcess = {
        ...source,
        id: newId,
        parentProcessId: parentId,
        version: String(nextVer),
        status: 'Draft',
        lastUpdated: now,
        sopSignoffs: {
          author: source.sopSignoffs?.author || { name: '', title: '' },
          reviewers: (source.sopSignoffs?.reviewers || []).map(r => ({ name: r.name, title: r.title })),
          authorisers: (source.sopSignoffs?.authorisers || []).map(a => ({ name: a.name, title: a.title })),
          effectiveDate: ''
        },
        workflowFormsData: cleanWorkflowFormsData
      };

      await dbPool.query(`
        INSERT INTO processes (
          id, title, description, version, "lastUpdated", roles, steps, "formFields", "sopSignoffs", "workflowFormsData", "parentProcessId", status
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
      `, [
        newProcess.id,
        newProcess.title,
        newProcess.description || '',
        newProcess.version || '1',
        newProcess.lastUpdated,
        JSON.stringify(newProcess.roles || []),
        JSON.stringify(newProcess.steps || []),
        JSON.stringify(newProcess.formFields || []),
        JSON.stringify(newProcess.sopSignoffs || {}),
        JSON.stringify(newProcess.workflowFormsData || {}),
        newProcess.parentProcessId,
        newProcess.status
      ]);

      await syncProcessForms(dbPool, newProcess.id, newProcess.workflowFormsData || {});

      res.status(201).json(newProcess);
    } else {
      // Local CSV mode
      const processes = await readProcessesFromCSV();
      const source = processes.find(p => p.id === id);
      if (!source) {
        return res.status(404).json({ error: 'Source process not found' });
      }

      const parentId = source.parentProcessId || source.id;
      const siblingVersions = processes.filter(p => p.parentProcessId === parentId || p.id === parentId);
      
      const existingDraft = siblingVersions.find(p => p.status === 'Draft');
      if (existingDraft) {
        return res.json(existingDraft);
      }
      
      let maxVer = 0;
      siblingVersions.forEach(p => {
        const verNum = parseInt(p.version, 10);
        if (!isNaN(verNum) && verNum > maxVer) {
          maxVer = verNum;
        }
      });

      const nextVer = maxVer + 1;
      const now = new Date().toISOString();
      const newId = `${parentId}_v${nextVer}`;

      const cleanWorkflowFormsData = {};
      if (source.workflowFormsData) {
        for (const [formName, formData] of Object.entries(source.workflowFormsData)) {
          if (formData && formData.formId) {
            cleanWorkflowFormsData[formName] = { formId: formData.formId };
          }
        }
      }

      const newProcess = {
        ...source,
        id: newId,
        parentProcessId: parentId,
        version: String(nextVer),
        status: 'Draft',
        lastUpdated: now,
        sopSignoffs: {
          author: source.sopSignoffs?.author || { name: '', title: '' },
          reviewers: (source.sopSignoffs?.reviewers || []).map(r => ({ name: r.name, title: r.title })),
          authorisers: (source.sopSignoffs?.authorisers || []).map(a => ({ name: a.name, title: a.title })),
          effectiveDate: ''
        },
        workflowFormsData: cleanWorkflowFormsData
      };

      processes.push(newProcess);
      await writeProcessesToCSV(processes);
      res.status(201).json(newProcess);
    }
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to create new version draft' });
  }
});

// DELETE /api/processes/:id - Soft-delete a process (or permanent with ?permanent=true)
app.delete('/api/processes/:id', requirePermission(['version_document']), async (req, res) => {
  try {
    const id = req.params.id;
    const { permanent, deletedBy } = req.query;
    const isPermanent = permanent === 'true';
    const actor = deletedBy || (req.body && req.body.deletedBy) || null;
    let existingProcess = null;

    if (dbPool) {
      await ensureTrashColumns();
      if (isPermanent) {
        const resSelect = await dbPool.query('SELECT "workflowFormsData" FROM processes WHERE id = $1', [id]);
        if (resSelect.rows.length > 0) existingProcess = resSelect.rows[0];

        const deleteRes = await dbPool.query('DELETE FROM processes WHERE id = $1', [id]);
        if (deleteRes.rowCount === 0) {
          return res.status(404).json({ error: 'Process not found' });
        }

        if (existingProcess) {
          const logoKeys = getLogoKeysFromForms(existingProcess.workflowFormsData);
          for (const key of logoKeys) {
            await deleteLogoFromR2IfUnused(key);
          }
        }
      } else {
        const softRes = await dbPool.query(
          'UPDATE processes SET deleted_at = NOW(), deleted_by = $2 WHERE id = $1 AND deleted_at IS NULL',
          [id, actor]
        );
        if (softRes.rowCount === 0) {
          return res.status(404).json({ error: 'Process not found' });
        }
      }
      res.json({ success: true, softDeleted: !isPermanent, id });
    } else {
      // Local CSV mode
      const processes = await readProcessesFromCSV();
      existingProcess = processes.find(p => p.id === id);
      if (!existingProcess) {
        return res.status(404).json({ error: 'Process not found' });
      }
      if (isPermanent) {
        const filtered = processes.filter(p => p.id !== id);
        await writeProcessesToCSV(filtered);
        const logoKeys = getLogoKeysFromForms(existingProcess.workflowFormsData);
        for (const key of logoKeys) {
          await deleteLogoFromR2IfUnused(key);
        }
      } else {
        existingProcess.deleted_at = new Date().toISOString();
        existingProcess.deleted_by = actor;
        await writeProcessesToCSV(processes);
      }
      res.json({ success: true, softDeleted: !isPermanent, id });
    }
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to delete process' });
  }
});


// Storage Quota Constant: 2 GB (1/5 of Cloudflare R2's 10 GB free tier)
const STORAGE_QUOTA_LIMIT = 2 * 1024 * 1024 * 1024; // 2,147,483,648 bytes

// Helper to get total storage usage
async function getTotalStorageUsage() {
  if (dbPool) {
    const res = await dbPool.query('SELECT COALESCE(SUM(pdf_size), 0) AS total_size FROM forms');
    return parseInt(res.rows[0].total_size, 10) || 0;
  } else {
    const processes = await readProcessesFromCSV();
    let totalSize = 0;
    processes.forEach(proc => {
      const forms = proc.workflowFormsData || {};
      Object.values(forms).forEach(form => {
        if (form && form.pdfSize) {
          totalSize += parseInt(form.pdfSize, 10) || 0;
        }
      });
    });
    return totalSize;
  }
}

// Helper: List all objects under uploads/ from R2 with pagination
async function listAllUploadsInR2() {
  if (!r2Client) return [];
  const allObjects = [];
  let continuationToken = undefined;
  do {
    const command = new ListObjectsV2Command({
      Bucket: R2_BUCKET_NAME,
      Prefix: 'uploads/',
      ContinuationToken: continuationToken
    });
    const s3Res = await r2Client.send(command);
    if (s3Res.Contents) {
      allObjects.push(...s3Res.Contents);
    }
    continuationToken = s3Res.IsTruncated ? s3Res.NextContinuationToken : undefined;
  } while (continuationToken);
  return allObjects;
}

// Helper: Scan R2 uploads/ and find orphaned files older than 2 hours (Safety Buffer)
async function findOrphanedMedia() {
  if (!r2Client) return { orphanedFiles: [], totalCount: 0, totalSize: 0 };

  // 1. Fetch all objects in uploads/ from R2
  const allObjects = await listAllUploadsInR2();

  // 2. Filter candidates: must be older than 2 hours (Safety Buffer) and not a logo or directory marker
  const twoHoursAgo = Date.now() - 2 * 60 * 60 * 1000;
  const candidates = allObjects.filter(item => {
    if (!item.Key || item.Key.startsWith('uploads/logo_') || item.Key.endsWith('/')) {
      return false;
    }
    const modifiedTime = item.LastModified ? new Date(item.LastModified).getTime() : 0;
    return modifiedTime < twoHoursAgo;
  });

  if (candidates.length === 0) {
    return { orphanedFiles: [], totalCount: 0, totalSize: 0 };
  }

  // 3. Gather all actively referenced keys from Database
  const activeKeys = new Set();

  if (dbPool) {
    // 3a. Submissions (media_urls and form_data)
    const subRes = await dbPool.query(`SELECT media_urls, form_data FROM submissions`);
    for (const row of subRes.rows) {
      const urls = typeof row.media_urls === 'string' ? JSON.parse(row.media_urls || '[]') : (row.media_urls || []);
      if (Array.isArray(urls)) {
        for (const u of urls) if (typeof u === 'string') activeKeys.add(u);
      }
      const fdStr = typeof row.form_data === 'string' ? row.form_data : JSON.stringify(row.form_data || {});
      const matches = fdStr.match(/uploads\/[^\s"',\\]+/g);
      if (matches) {
        for (const m of matches) activeKeys.add(m);
      }
    }

    // 3b. Forms (layout_blocks & pdf_key)
    const formsRes = await dbPool.query(`SELECT layout_blocks, pdf_key FROM forms`);
    for (const row of formsRes.rows) {
      if (row.pdf_key) activeKeys.add(row.pdf_key);
      const lbStr = typeof row.layout_blocks === 'string' ? row.layout_blocks : JSON.stringify(row.layout_blocks || []);
      const matches = lbStr.match(/uploads\/[^\s"',\\]+/g);
      if (matches) {
        for (const m of matches) activeKeys.add(m);
      }
    }

    // 3d. Contract templates (source_docx_key)
    try {
      const ctRes = await dbPool.query(`SELECT source_docx_key FROM contract_templates WHERE source_docx_key IS NOT NULL`);
      for (const row of ctRes.rows) {
        if (row.source_docx_key) activeKeys.add(row.source_docx_key);
      }
    } catch {
      /* contract_templates table may not exist yet */
    }

    // 3e. Contract records (snapshot)
    try {
      const crRes = await dbPool.query(`SELECT snapshot FROM contract_records WHERE snapshot IS NOT NULL`);
      for (const row of crRes.rows) {
        const snapStr = typeof row.snapshot === 'string' ? row.snapshot : JSON.stringify(row.snapshot || {});
        const matches = snapStr.match(/uploads\/[^\s"',\\]+/g);
        if (matches) {
          for (const m of matches) activeKeys.add(m);
        }
      }
    } catch {
      /* contract_records table may not exist yet */
    }
  }

  // 4. Identify orphans: candidates not found in activeKeys
  const orphanedFiles = [];
  let totalSize = 0;

  for (const item of candidates) {
    if (!activeKeys.has(item.Key)) {
      orphanedFiles.push({
        key: item.Key,
        name: item.Key.split('/').pop() || item.Key,
        size: item.Size || 0,
        lastModified: item.LastModified ? item.LastModified.toISOString() : new Date().toISOString()
      });
      totalSize += (item.Size || 0);
    }
  }

  return {
    orphanedFiles,
    totalCount: orphanedFiles.length,
    totalSize
  };
}

let lastGCRunTimestamp = 0;
let isGCRunning = false;

// Opportunistic background GC trigger
function triggerOpportunisticGC(totalSize) {
  const ONE_DAY_MS = 24 * 60 * 60 * 1000;
  const now = Date.now();
  const isTimeForGC = (now - lastGCRunTimestamp) > ONE_DAY_MS;
  const isQuotaHigh = (totalSize / STORAGE_QUOTA_LIMIT) > 0.8;

  if ((isTimeForGC || isQuotaHigh) && !isGCRunning && r2Client) {
    isGCRunning = true;
    lastGCRunTimestamp = now;
    console.log(`[Storage GC] Triggering opportunistic background GC (QuotaHigh: ${isQuotaHigh}, TimeExpired: ${isTimeForGC})...`);
    setImmediate(async () => {
      try {
        const { orphanedFiles } = await findOrphanedMedia();
        if (orphanedFiles.length > 0) {
          let count = 0;
          for (const f of orphanedFiles) {
            try {
              await r2Client.send(new DeleteObjectCommand({
                Bucket: R2_BUCKET_NAME,
                Key: f.key
              }));
              count++;
            } catch (delErr) {
              // ignore individual failure
            }
          }
          console.log(`[Storage GC] Background GC purged ${count} orphaned files.`);
        } else {
          console.log(`[Storage GC] Background GC: 0 orphaned files found.`);
        }
      } catch (gcErr) {
        console.error('[Storage GC] Background GC error:', gcErr.message);
      } finally {
        isGCRunning = false;
      }
    });
  }
}

// GET /api/storage/quota-status - Retrieve current storage usage and limit info
app.get('/api/storage/quota-status', requireAuth, async (req, res) => {
  try {
    const totalSize = await getTotalStorageUsage();
    triggerOpportunisticGC(totalSize);
    res.json({
      totalSize,
      quotaLimit: STORAGE_QUOTA_LIMIT,
      percentage: ((totalSize / STORAGE_QUOTA_LIMIT) * 100).toFixed(2),
      isConfigured: r2Client !== null
    });
  } catch (err) {
    console.error('Error fetching quota status:', err);
    res.status(500).json({ error: 'Failed to fetch storage quota status' });
  }
});

// GET /api/storage/orphaned-media - Scan and list orphaned media files
app.get('/api/storage/orphaned-media', requireAuth, async (req, res) => {
  try {
    const result = await findOrphanedMedia();
    res.json(result);
  } catch (err) {
    console.error('Error scanning orphaned media:', err);
    res.status(500).json({ error: 'Failed to scan orphaned media' });
  }
});

// POST /api/storage/cleanup-orphaned - Purge orphaned media files from R2
app.post('/api/storage/cleanup-orphaned', requireAdmin, async (req, res) => {
  try {
    const { orphanedFiles } = await findOrphanedMedia();
    if (!r2Client || orphanedFiles.length === 0) {
      return res.json({ success: true, deletedCount: 0, freedBytes: 0 });
    }

    let deletedCount = 0;
    let freedBytes = 0;

    for (const file of orphanedFiles) {
      try {
        await r2Client.send(new DeleteObjectCommand({
          Bucket: R2_BUCKET_NAME,
          Key: file.key
        }));
        deletedCount++;
        freedBytes += file.size;
      } catch (err) {
        console.error(`[Storage GC] Failed to purge ${file.key}:`, err.message);
      }
    }

    console.log(`[Storage GC] Successfully purged ${deletedCount} orphaned files (${(freedBytes / 1024 / 1024).toFixed(2)} MB).`);
    res.json({ success: true, deletedCount, freedBytes });
  } catch (err) {
    console.error('Error cleaning up orphaned media:', err);
    res.status(500).json({ error: 'Failed to clean up orphaned media' });
  }
});

// Helper: extract all logo keys from a workflowFormsData object
function getLogoKeysFromForms(workflowFormsData) {
  const keys = new Set();
  if (!workflowFormsData) return keys;
  let formsData = workflowFormsData;
  if (typeof formsData === 'string') {
    try { formsData = JSON.parse(formsData); } catch (e) { formsData = {}; }
  }
  for (const form of Object.values(formsData)) {
    if (form && form.layoutBlocks) {
      for (const block of form.layoutBlocks) {
        if (block.logo && block.logo.startsWith('uploads/logo_')) {
          keys.add(block.logo);
        }
      }
    }
  }
  return keys;
}

// Helper: check if a logo key is still used in any form
async function isLogoKeyUsed(logoKey) {
  // FIX: Logo keys are stored in forms.layout_blocks (the authoritative source),
  // NOT in processes.workflowFormsData. The old implementation always returned false,
  // causing logos to be incorrectly deleted from R2.
  if (dbPool) {
    // Query the forms table directly using LIKE on the JSONB text representation.
    // Logo keys have the fixed prefix 'uploads/logo_' and contain no SQL wildcards,
    // so false positives are virtually impossible.
    const res = await dbPool.query(
      `SELECT COUNT(*) AS cnt FROM forms WHERE layout_blocks::text LIKE '%' || $1 || '%'`,
      [logoKey]
    );
    return parseInt(res.rows[0].cnt, 10) > 0;
  } else {
    // Offline CSV mode: scan the local forms JSON file
    const forms = readFormsOffline();
    for (const form of forms) {
      const blocks = Array.isArray(form.layout_blocks)
        ? form.layout_blocks
        : JSON.parse(form.layout_blocks || '[]');
      for (const block of blocks) {
        if (block.logo === logoKey) return true;
      }
    }
    return false;
  }
}

// Helper: Delete logo from R2 if not used anywhere
async function deleteLogoFromR2IfUnused(logoKey) {
  if (!logoKey || !logoKey.startsWith('uploads/logo_') || !r2Client) return;
  try {
    const isUsed = await isLogoKeyUsed(logoKey);
    if (!isUsed) {
      console.log(`Logo key ${logoKey} is no longer used. Deleting from R2...`);
      const command = new DeleteObjectCommand({
        Bucket: R2_BUCKET_NAME,
        Key: logoKey,
      });
      await r2Client.send(command);
      console.log(`Successfully deleted orphaned logo ${logoKey} from R2.`);
    } else {
      console.log(`Logo key ${logoKey} is still in use. Keeping in R2.`);
    }
  } catch (err) {
    console.error(`Failed to cleanup logo ${logoKey} from R2:`, err);
  }
}

// GET /api/storage/logos - List all logo files in R2 storage with usage metadata
app.get('/api/storage/logos', requireAuth, async (req, res) => {
  try {
    if (!r2Client) {
      return res.json({ logos: [] });
    }
    const command = new ListObjectsV2Command({
      Bucket: R2_BUCKET_NAME,
      Prefix: 'uploads/logo_',
    });
    const s3Res = await r2Client.send(command);
    const keys = (s3Res.Contents || []).map(item => item.Key);
    
    // Check usage of each logo key
    const logos = await Promise.all(keys.map(async (key) => {
      const isUsed = await isLogoKeyUsed(key);
      return { key, isUsed };
    }));
    
    res.json({ logos });
  } catch (err) {
    console.error('Error listing logos:', err);
    res.status(500).json({ error: 'Failed to list logo files' });
  }
});

// GET /api/storage/images - List all image files in R2 storage
app.get('/api/storage/images', requireAuth, async (req, res) => {
  try {
    if (!r2Client) {
      return res.json({ images: [] });
    }
    const command = new ListObjectsV2Command({
      Bucket: R2_BUCKET_NAME,
      Prefix: 'uploads/',
    });
    const s3Res = await r2Client.send(command);
    const validImageExts = ['.png', '.jpg', '.jpeg', '.webp', '.svg', '.gif', '.bmp'];
    const items = (s3Res.Contents || []).filter(item => {
      const lower = (item.Key || '').toLowerCase();
      return validImageExts.some(ext => lower.endsWith(ext));
    });

    const images = items.map(item => ({
      key: item.Key,
      name: item.Key.split('/').pop() || item.Key,
      size: item.Size || 0,
      lastModified: item.LastModified ? item.LastModified.toISOString() : new Date().toISOString()
    }));

    res.json({ images });
  } catch (err) {
    console.error('Error listing image files:', err);
    res.status(500).json({ error: 'Failed to list image files' });
  }
});

// DELETE /api/storage/logos - Delete an unused logo from R2 storage
app.delete('/api/storage/logos', requirePermission(['design_document', 'version_document', 'design_contracts']), async (req, res) => {
  try {
    if (!r2Client) {
      return res.status(503).json({ error: 'Cloudflare R2 is not configured.' });
    }
    const { logoKey } = req.body;
    if (!logoKey) {
      return res.status(400).json({ error: 'Missing logoKey.' });
    }
    const isUsed = await isLogoKeyUsed(logoKey);
    if (isUsed) {
      return res.status(400).json({ error: 'This logo is currently in use by a form and cannot be deleted.' });
    }
    const command = new DeleteObjectCommand({
      Bucket: R2_BUCKET_NAME,
      Key: logoKey,
    });
    await r2Client.send(command);
    console.log(`Successfully deleted unused logo ${logoKey} from R2 via gallery.`);
    res.json({ success: true });
  } catch (err) {
    console.error('Error deleting logo:', err);
    res.status(500).json({ error: 'Failed to delete logo file' });
  }
});

// POST /api/storage/presign-upload - Generate secure R2 upload URL with quota checks
app.post('/api/storage/presign-upload', async (req, res) => {
  try {
    if (!r2Client) {
      return res.status(503).json({ error: 'Cloudflare R2 is not configured on this server.' });
    }

    const { processId, formName, fileName, fileSize, fileType, isLogo, logoName } = req.body;
    const { decoded, errorCode } = verifyAuthToken(req);
    if (!decoded) {
      if (isLogo || fileType === 'application/pdf') {
        return res.status(401).json({ error: 'Authentication required', code: errorCode || 'INVALID_TOKEN' });
      }
      const pubFill = await isFormPublic(formName, true);
      if (!pubFill) {
        return res.status(401).json({ error: 'Authentication required', code: errorCode || 'INVALID_TOKEN' });
      }
    }
    
    if (!isLogo && (!processId || !formName || !fileName || !fileSize)) {
      return res.status(400).json({ error: 'Missing required upload parameters (processId, formName, fileName, fileSize).' });
    }
    if (isLogo && (!fileName || !fileSize || !logoName)) {
      return res.status(400).json({ error: 'Missing required upload parameters (fileName, fileSize, logoName).' });
    }

    // 1. Enforce individual file size limit (50 MB)
    const MAX_FILE_SIZE = 50 * 1024 * 1024;
    if (fileSize > MAX_FILE_SIZE) {
      return res.status(400).json({ error: `File size is too large. Maximum allowed size is 50 MB.` });
    }

    // 2. Check total storage quota (2 GB)
    const totalUsage = await getTotalStorageUsage();
    if (totalUsage + fileSize > STORAGE_QUOTA_LIMIT) {
      return res.status(400).json({
        error: `Storage quota exceeded. Uploading this file will exceed the 2 GB storage limit (1/5 of Cloudflare R2's free tier).`
      });
    }

    // 3. Generate secure path in bucket
    let pdfKey;
    if (isLogo && logoName) {
      const extension = fileName.split('.').pop().toLowerCase();
      pdfKey = `uploads/logo_${logoName.replace(/[^a-zA-Z0-9_-]/g, '_')}.${extension}`;
    } else {
      const safeProcessId = String(processId).replace(/[^a-zA-Z0-9_-]/g, '_');
      const sanitizedFileName = fileName.replace(/[^a-zA-Z0-9.-]/g, '_');
      pdfKey = `uploads/${safeProcessId}/${formName.replace(/[^a-zA-Z0-9-]/g, '_')}_${Date.now()}_${sanitizedFileName}`;
    }

    // 4. Generate presigned URL for PUT request
    const command = new PutObjectCommand({
      Bucket: R2_BUCKET_NAME,
      Key: pdfKey,
      ContentType: fileType || 'application/pdf',
    });

    const uploadUrl = await getSignedUrl(r2Client, command, { expiresIn: 300 }); // 5 minutes expiration

    res.json({ uploadUrl, pdfKey });
  } catch (err) {
    console.error('Error generating presigned upload URL:', err);
    res.status(500).json({ error: 'Failed to generate secure upload URL' });
  }
});

// POST /api/storage/confirm-upload - Confirm file has been uploaded and update DB/CSV
app.post('/api/storage/confirm-upload', requirePermission(['design_document', 'version_document']), async (req, res) => {
  try {
    const { processId, formName, pdfName, pdfKey, pdfSize } = req.body;
    if (!processId || !formName || !pdfName || !pdfKey || !pdfSize) {
      return res.status(400).json({ error: 'Missing required confirmation parameters.' });
    }

    if (dbPool) {
      // 1. Update relational table
      await dbPool.query(`
        INSERT INTO process_forms (process_id, form_name, pdf_name, pdf_key, pdf_size, updated_at)
        VALUES ($1, $2, $3, $4, $5, NOW())
        ON CONFLICT (process_id, form_name) DO UPDATE SET
          pdf_name = EXCLUDED.pdf_name,
          pdf_key = EXCLUDED.pdf_key,
          pdf_size = EXCLUDED.pdf_size,
          updated_at = EXCLUDED.updated_at
      `, [processId, formName, pdfName, pdfKey, pdfSize]);

      // 2. Load processes row to get workflowFormsData JSONB
      const processRes = await dbPool.query('SELECT "workflowFormsData" FROM processes WHERE id = $1', [processId]);
      if (processRes.rows.length > 0) {
        const workflowFormsData = processRes.rows[0].workflowFormsData || {};
        workflowFormsData[formName] = {
          ...workflowFormsData[formName],
          pdfName,
          pdfKey,
          pdfSize
        };
        await dbPool.query(
          'UPDATE processes SET "workflowFormsData" = $1, "lastUpdated" = $2 WHERE id = $3',
          [JSON.stringify(workflowFormsData), new Date().toISOString(), processId]
        );
      }
    } else {
      // Local CSV mode
      const processes = await readProcessesFromCSV();
      const idx = processes.findIndex(p => p.id === processId);
      if (idx !== -1) {
        const workflowFormsData = processes[idx].workflowFormsData || {};
        workflowFormsData[formName] = {
          ...workflowFormsData[formName],
          pdfName,
          pdfKey,
          pdfSize
        };
        processes[idx].workflowFormsData = workflowFormsData;
        processes[idx].lastUpdated = new Date().toISOString();
        await writeProcessesToCSV(processes);
      }
    }

    res.json({ success: true });
  } catch (err) {
    console.error('Error confirming upload:', err);
    res.status(500).json({ error: 'Failed to confirm file upload' });
  }
});

// DELETE /api/storage/delete-file - Remove file from R2 bucket and update DB/CSV
app.delete('/api/storage/delete-file', requirePermission(['design_document', 'version_document', 'design_contracts']), async (req, res) => {
  try {
    const { processId, formName, pdfKey } = req.body;
    if (!processId || !formName) {
      return res.status(400).json({ error: 'Missing processId or formName.' });
    }

    // 1. Delete object from R2 (only if key exists)
    if (r2Client && pdfKey) {
      try {
        await r2Client.send(new DeleteObjectCommand({
          Bucket: R2_BUCKET_NAME,
          Key: pdfKey
        }));
        console.log(`Successfully deleted key ${pdfKey} from R2 bucket.`);
      } catch (s3Err) {
        console.error('Error deleting object from S3 storage:', s3Err);
        // Continue database updates even if R2 delete fails, to keep database consistent
      }
    }

    // 2. Update database
    if (dbPool) {
      // Set columns to NULL in process_forms
      await dbPool.query(`
        UPDATE process_forms 
        SET pdf_name = NULL, pdf_key = NULL, pdf_size = 0, updated_at = NOW()
        WHERE process_id = $1 AND form_name = $2
      `, [processId, formName]);

      // Update processes JSONB column
      const processRes = await dbPool.query('SELECT "workflowFormsData" FROM processes WHERE id = $1', [processId]);
      if (processRes.rows.length > 0) {
        const workflowFormsData = processRes.rows[0].workflowFormsData || {};
        if (workflowFormsData[formName]) {
          delete workflowFormsData[formName].pdfName;
          delete workflowFormsData[formName].pdfKey;
          delete workflowFormsData[formName].pdfSize;
        }
        await dbPool.query(
          'UPDATE processes SET "workflowFormsData" = $1, "lastUpdated" = $2 WHERE id = $3',
          [JSON.stringify(workflowFormsData), new Date().toISOString(), processId]
        );
      }
    } else {
      // Local CSV mode
      const processes = await readProcessesFromCSV();
      const idx = processes.findIndex(p => p.id === processId);
      if (idx !== -1) {
        const workflowFormsData = processes[idx].workflowFormsData || {};
        if (workflowFormsData[formName]) {
          delete workflowFormsData[formName].pdfName;
          delete workflowFormsData[formName].pdfKey;
          delete workflowFormsData[formName].pdfSize;
        }
        processes[idx].workflowFormsData = workflowFormsData;
        processes[idx].lastUpdated = new Date().toISOString();
        await writeProcessesToCSV(processes);
      }
    }

    res.json({ success: true });
  } catch (err) {
    console.error('Error deleting file:', err);
    res.status(500).json({ error: 'Failed to delete file' });
  }
});

// POST /api/storage/delete-media - Remove a single media file from R2 bucket
app.post('/api/storage/delete-media', requireAuth, async (req, res) => {
  try {
    const { key } = req.body;
    if (!key || typeof key !== 'string' || !key.startsWith('uploads/')) {
      return res.status(400).json({ error: 'Invalid or missing media key.' });
    }
    // Prevent deleting logos via this endpoint
    if (key.startsWith('uploads/logo_')) {
      return res.status(400).json({ error: 'Cannot delete logo via delete-media endpoint.' });
    }

    if (r2Client) {
      try {
        await r2Client.send(new DeleteObjectCommand({
          Bucket: R2_BUCKET_NAME,
          Key: key
        }));
        console.log(`[Storage] Deleted media file ${key} from R2.`);
      } catch (s3Err) {
        console.error(`[Storage] Failed to delete media file ${key}:`, s3Err.message);
        return res.status(500).json({ error: 'Failed to delete file from storage.' });
      }
    }

    res.json({ success: true, key });
  } catch (err) {
    console.error('Error deleting media file:', err);
    res.status(500).json({ error: 'Failed to delete media file.' });
  }
});

// GET /api/storage/download-url - Retrieve secure presigned GET URL for reading file
app.get('/api/storage/download-url', async (req, res) => {
  try {
    if (!r2Client) {
      return res.status(503).json({ error: 'Cloudflare R2 is not configured on this server.' });
    }

    const { key, redirect } = req.query;
    if (!isValidStorageKey(key)) {
      return res.status(400).json({ error: 'Invalid or missing storage key.' });
    }
    if (key.startsWith('uploads/contracts/') && !verifyAuthToken(req).decoded) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    // Generate presigned URL for GET request (valid for 15 minutes)
    const command = new GetObjectCommand({
      Bucket: R2_BUCKET_NAME,
      Key: key,
    });

    const downloadUrl = await getSignedUrl(r2Client, command, { expiresIn: 900 });

    // If client requested redirect or if request came from an <img> tag (Accept: image/*)
    const isImageRequest = req.headers.accept && req.headers.accept.includes('image/');
    if (redirect === 'true' || redirect === '1' || isImageRequest) {
      return res.redirect(302, downloadUrl);
    }

    res.json({ downloadUrl });
  } catch (err) {
    console.error('Error generating presigned download URL:', err);
    res.status(500).json({ error: 'Failed to generate download URL' });
  }
});

// GET /api/storage/view - Direct image view endpoint that always redirects to the presigned URL
app.get('/api/storage/view', async (req, res) => {
  try {
    if (!r2Client) {
      return res.status(503).send('Cloudflare R2 is not configured on this server.');
    }
    const { key } = req.query;
    if (!isValidStorageKey(key)) {
      return res.status(400).send('Invalid or missing storage key.');
    }
    if (key.startsWith('uploads/contracts/') && !verifyAuthToken(req).decoded) {
      return res.status(401).send('Authentication required.');
    }
    const command = new GetObjectCommand({
      Bucket: R2_BUCKET_NAME,
      Key: key,
    });
    const downloadUrl = await getSignedUrl(r2Client, command, { expiresIn: 900 });
    return res.redirect(302, downloadUrl);
  } catch (err) {
    console.error('Error viewing file:', err);
    res.status(500).send('Failed to view file');
  }
});

// GET /api/storage/download-inline - Download image from R2 and return as base64 data URL
// Used by print components to embed logo inline, avoiding cross-origin image loading in print context
app.get('/api/storage/download-inline', async (req, res) => {
  try {
    if (!r2Client) {
      return res.status(503).json({ error: 'Cloudflare R2 is not configured on this server.' });
    }

    const { key } = req.query;
    if (!isValidStorageKey(key)) {
      return res.status(400).json({ error: 'Invalid or missing storage key.' });
    }
    if (key.startsWith('uploads/contracts/') && !verifyAuthToken(req).decoded) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const command = new GetObjectCommand({
      Bucket: R2_BUCKET_NAME,
      Key: key,
    });

    const s3Response = await r2Client.send(command);
    const contentType = s3Response.ContentType || 'image/png';

    // Collect stream chunks into a buffer
    const chunks = [];
    for await (const chunk of s3Response.Body) {
      chunks.push(chunk);
    }
    const buffer = Buffer.concat(chunks);
    const base64 = buffer.toString('base64');
    const dataUrl = `data:${contentType};base64,${base64}`;

    res.json({ dataUrl });
  } catch (err) {
    console.error('Error downloading inline image from R2:', err);
    res.status(500).json({ error: 'Failed to download inline image' });
  }
});


// GET /api/submissions - Retrieve all submissions from Supabase with dynamic process link
app.get('/api/submissions', requireAuth, async (req, res) => {
  try {
    if (!dbPool) {
      return res.status(503).json({ error: 'Database connection not available.' });
    }
    await ensureTrashColumns();
    const result = await dbPool.query(`
      SELECT 
        s.id,
        COALESCE(
          pf.process_id,
          wfd.process_id,
          CASE WHEN s.process_id <> 'unlinked' THEN s.process_id ELSE NULL END,
          'unlinked'
        ) AS process_id,
        s.form_id,
        s.form_version,
        s.operator_id,
        s.status,
        s.submitted_at,
        s.supervisor_signoff
      FROM submissions s
      LEFT JOIN LATERAL (
        SELECT process_id FROM process_forms 
        WHERE LOWER(form_name) = LOWER(s.form_id) OR LOWER(form_id) = LOWER(s.form_id)
        LIMIT 1
      ) pf ON TRUE
      LEFT JOIN LATERAL (
        SELECT id AS process_id FROM processes
        WHERE id <> 'unlinked' AND deleted_at IS NULL
          AND (
            "workflowFormsData" @> jsonb_build_object(s.form_id, '{}')
            OR "workflowFormsData"::text ILIKE '%' || s.form_id || '%'
          )
        LIMIT 1
      ) wfd ON pf.process_id IS NULL
      WHERE s.deleted_at IS NULL
      ORDER BY s.submitted_at DESC
    `);
    const mappedRows = result.rows.map(row => ({
      id: row.id,
      processId: row.process_id,
      formId: row.form_id,
      formVersion: row.form_version,
      operatorId: row.operator_id,
      status: row.status,
      submittedAt: row.submitted_at,
      supervisorSignoff: typeof row.supervisor_signoff === 'string' ? JSON.parse(row.supervisor_signoff) : row.supervisor_signoff
    }));
    res.json(mappedRows);
  } catch (err) {
    console.error('Error fetching submissions:', err);
    res.status(500).json({ error: 'Failed to retrieve submission records.' });
  }
});

/**
 * Generates the next sequential Submission ID for the current date in GMT+7 (Asia/Ho_Chi_Minh).
 * Format: YYMMDD-XX (e.g. 260826-01, 260826-02, ..., 260826-100)
 */
async function generateDailySequentialSubmissionId(dbPool) {
  const now = new Date();
  const vnFormatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: '2-digit',
    month: '2-digit',
    day: '2-digit'
  });
  // en-CA formats as "YY-MM-DD" -> removes "-" to get "YYMMDD" (e.g. "260826")
  const datePrefix = vnFormatter.format(now).replace(/-/g, '');

  const result = await dbPool.query(
    `SELECT id FROM submissions WHERE id LIKE $1 ORDER BY id DESC LIMIT 1`,
    [`${datePrefix}-%`]
  );

  let nextSeq = 1;
  if (result.rows.length > 0) {
    const lastId = result.rows[0].id; // e.g. "260826-05"
    const parts = lastId.split('-');
    if (parts.length === 2) {
      const parsed = parseInt(parts[1], 10);
      if (!isNaN(parsed)) {
        nextSeq = parsed + 1;
      }
    }
  }

  const paddedSeq = nextSeq < 10 ? `0${nextSeq}` : `${nextSeq}`;
  return `${datePrefix}-${paddedSeq}`;
}

function generateAccessToken() {
  return crypto.randomBytes(16).toString('hex');
}

// POST /api/submissions/batch-lookup - Get fresh status by submission IDs
app.post('/api/submissions/batch-lookup', requireAuth, async (req, res) => {
  try {
    if (!dbPool) {
      return res.status(503).json({ error: 'Database connection not available.' });
    }
    const { entries } = req.body; // string[] or [{ id, ... }]
    if (!Array.isArray(entries) || entries.length === 0) {
      return res.json([]);
    }

    const validIds = entries
      .map(e => (typeof e === 'string' ? e : e?.id))
      .filter(id => typeof id === 'string' && id.trim());
    if (validIds.length === 0) {
      return res.json([]);
    }

    const result = await dbPool.query(`
      SELECT id, status, submitted_at, (supervisor_signoff IS NOT NULL) AS signed_off
      FROM submissions
      WHERE id = ANY($1) AND deleted_at IS NULL
      ORDER BY submitted_at DESC
    `, [validIds]);

    res.json(result.rows.map(r => ({
      id: r.id,
      status: r.status,
      submittedAt: r.submitted_at,
      signedOff: r.signed_off
    })));
  } catch (err) {
    console.error('batch-lookup error:', err);
    res.status(500).json({ error: 'Lookup failed' });
  }
});

// GET /api/submissions/:id - Retrieve single submission by ID
app.get('/api/submissions/:id', requireAuth, async (req, res) => {
  try {
    if (!dbPool) return res.status(503).json({ error: 'Database not available' });
    const { id } = req.params;
    await ensureTrashColumns();
    const result = await dbPool.query(
      `SELECT id, process_id, form_id, form_version, operator_id,
              status, submitted_at, form_data, media_urls, supervisor_signoff, access_token
       FROM submissions WHERE id = $1 AND deleted_at IS NULL`,
      [id]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Not found' });
    const row = result.rows[0];
    let token = row.access_token;
    if (!token) {
      token = generateAccessToken();
      await dbPool.query(`UPDATE submissions SET access_token = $1 WHERE id = $2`, [token, id]).catch(() => {});
    }
    res.json({
      id: row.id,
      processId: row.process_id,
      formId: row.form_id,
      formVersion: row.form_version,
      operatorId: row.operator_id,
      status: row.status,
      submittedAt: row.submitted_at,
      formData: typeof row.form_data === 'string' ? JSON.parse(row.form_data) : row.form_data,
      mediaUrls: typeof row.media_urls === 'string' ? JSON.parse(row.media_urls) : (row.media_urls || []),
      supervisorSignoff: typeof row.supervisor_signoff === 'string' ? JSON.parse(row.supervisor_signoff) : row.supervisor_signoff,
      accessToken: token
    });
  } catch (err) {
    console.error('get submission error:', err);
    res.status(500).json({ error: 'Failed to fetch submission' });
  }
});

// GET /api/submissions/view/:id - Public: view submission (bundled with form template)
app.get('/api/submissions/view/:id', async (req, res) => {
  try {
    if (!dbPool) {
      return res.status(503).json({ error: 'Database connection not available.' });
    }
    await ensureTrashColumns();
    const { id } = req.params;
    const result = await dbPool.query(
      `SELECT s.id, s.process_id, s.form_id, s.form_version, s.operator_id,
              s.status, s.submitted_at, s.form_data, s.media_urls, s.supervisor_signoff,
              f.form_name, f.form_title, f.layout_blocks, f.page_size, f.is_public,
              f.default_focus_mode, f.default_guidance_expanded, f.version AS form_current_version
       FROM submissions s
       LEFT JOIN forms f ON (f.form_id = s.form_id OR f.form_name = s.form_id)
         AND f.version = s.form_version
       WHERE s.id = $1 AND s.deleted_at IS NULL`,
      [id]
    );

    if (result.rows.length === 0) {
      // Retry without version match (form may have been updated)
      const fallback = await dbPool.query(
        `SELECT s.id, s.process_id, s.form_id, s.form_version, s.operator_id,
                s.status, s.submitted_at, s.form_data, s.media_urls, s.supervisor_signoff,
                f.form_name, f.form_title, f.layout_blocks, f.page_size, f.is_public,
                f.default_focus_mode, f.default_guidance_expanded, f.version AS form_current_version
         FROM submissions s
         LEFT JOIN forms f ON (f.form_id = s.form_id OR f.form_name = s.form_id)
         WHERE s.id = $1 AND s.deleted_at IS NULL
         ORDER BY f.updated_at DESC NULLS LAST
         LIMIT 1`,
        [id]
      );
      if (fallback.rows.length === 0) {
        return res.status(404).json({ error: 'Submission not found.' });
      }
      result.rows = fallback.rows;
    }

    const row = result.rows[0];

    // Cache locked submissions (data won't change after signoff)
    if (row.supervisor_signoff !== null) {
      res.set('Cache-Control', 'public, max-age=3600');
    }

    const response = {
      id: row.id,
      processId: row.process_id,
      formId: row.form_id,
      formVersion: row.form_version,
      operatorId: row.operator_id,
      status: row.status,
      submittedAt: row.submitted_at,
      formData: typeof row.form_data === 'string' ? JSON.parse(row.form_data) : row.form_data,
      mediaUrls: typeof row.media_urls === 'string' ? JSON.parse(row.media_urls) : (row.media_urls || []),
      supervisorSignoff: typeof row.supervisor_signoff === 'string' ? JSON.parse(row.supervisor_signoff) : row.supervisor_signoff,
      canEdit: row.supervisor_signoff === null
    };

    // Bundle form template if available (eliminates client-side fetch waterfall)
    if (row.layout_blocks) {
      response.formTemplate = {
        form_id: row.form_id,
        form_name: row.form_name,
        form_title: row.form_title,
        version: row.form_current_version || row.form_version,
        layout_blocks: typeof row.layout_blocks === 'string' ? JSON.parse(row.layout_blocks) : row.layout_blocks,
        page_size: row.page_size || 'A4',
        is_public: row.is_public ?? false,
        default_focus_mode: row.default_focus_mode ?? false,
        default_guidance_expanded: row.default_guidance_expanded ?? false,
        defaultGuidanceExpanded: row.default_guidance_expanded ?? false
      };
    }

    res.json(response);
  } catch (err) {
    console.error('view submission error:', err);
    res.status(500).json({ error: 'Failed to fetch submission record.' });
  }
});

// GET /api/reports/view/:submissionId - Public: view report data bundle
app.get('/api/reports/view/:submissionId', async (req, res) => {
  try {
    if (!dbPool) return res.status(503).json({ error: 'Database not available' });
    const { submissionId } = req.params;
    await ensureTrashColumns();
    const subRes = await dbPool.query(
      `SELECT * FROM submissions WHERE id = $1 AND deleted_at IS NULL`,
      [submissionId]
    );
    if (subRes.rows.length === 0) return res.status(404).json({ error: 'Submission not found' });
    const subRow = subRes.rows[0];
    const [formRes, repRes] = await Promise.all([
      dbPool.query(
        `SELECT * FROM forms WHERE form_id = $1 OR form_name = $1 ORDER BY updated_at DESC LIMIT 1`,
        [subRow.form_id]
      ),
      dbPool.query(
        `SELECT * FROM report_templates WHERE linked_form_id = $1 ORDER BY (CASE WHEN status = 'ACTIVE' THEN 1 WHEN status = 'DRAFT' THEN 2 ELSE 3 END), updated_at DESC LIMIT 1`,
        [subRow.form_id]
      )
    ]);
    res.json({
      submission: {
        id: subRow.id,
        processId: subRow.process_id,
        formId: subRow.form_id,
        formVersion: subRow.form_version,
        operatorId: subRow.operator_id,
        status: subRow.status,
        submittedAt: subRow.submitted_at,
        formData: typeof subRow.form_data === 'string' ? JSON.parse(subRow.form_data) : subRow.form_data,
        mediaUrls: typeof subRow.media_urls === 'string' ? JSON.parse(subRow.media_urls) : (subRow.media_urls || []),
        supervisorSignoff: typeof subRow.supervisor_signoff === 'string' ? JSON.parse(subRow.supervisor_signoff) : subRow.supervisor_signoff
      },
      formTemplate: formRes.rows.length > 0 ? formRes.rows[0] : null,
      reportTemplate: repRes.rows.length > 0 ? formatReportRow(repRes.rows[0]) : null
    });
  } catch (err) {
    console.error('view report error:', err);
    res.status(500).json({ error: 'Failed to fetch report bundle' });
  }
});

// GET /api/reports/view-auth/:submissionId - Authenticated: view report bundle via JWT (no access_token needed)
// Returns { submission, formTemplate, reportTemplate } in 2 round-trips (submission → parallel form+report)
app.get('/api/reports/view-auth/:submissionId', async (req, res) => {
  try {
    if (!dbPool) return res.status(503).json({ error: 'Database not available' });
    // Verify JWT
    const { decoded, errorCode } = verifyAuthToken(req);
    if (!decoded || !decoded.id) {
      return res.status(401).json({
        error: 'Invalid or expired token',
        code: errorCode || 'INVALID_TOKEN'
      });
    }

    const { submissionId } = req.params;
    // Step A: fetch submission
    await ensureTrashColumns();
    const subResult = await dbPool.query(
      `SELECT id, process_id, form_id, form_version, operator_id,
              status, submitted_at, form_data, media_urls, supervisor_signoff, access_token
       FROM submissions WHERE id = $1 AND deleted_at IS NULL`,
      [submissionId]
    );
    if (subResult.rows.length === 0) return res.status(404).json({ error: 'Submission not found' });
    const subRow = subResult.rows[0];
    const formId = subRow.form_id;

    // Step B: fetch form template + report template in parallel
    const [formResult, repResult] = await Promise.all([
      dbPool.query(
        `SELECT * FROM forms WHERE form_id = $1 OR form_name = $1 ORDER BY updated_at DESC LIMIT 1`,
        [formId]
      ),
      dbPool.query(
        `SELECT * FROM report_templates WHERE linked_form_id = $1
         ORDER BY (CASE WHEN status = 'ACTIVE' THEN 1 WHEN status = 'DRAFT' THEN 2 ELSE 3 END), updated_at DESC LIMIT 1`,
        [formId]
      )
    ]);

    res.json({
      submission: {
        id: subRow.id,
        processId: subRow.process_id,
        formId: subRow.form_id,
        formVersion: subRow.form_version,
        operatorId: subRow.operator_id,
        status: subRow.status,
        submittedAt: subRow.submitted_at,
        formData: typeof subRow.form_data === 'string' ? JSON.parse(subRow.form_data) : subRow.form_data,
        mediaUrls: typeof subRow.media_urls === 'string' ? JSON.parse(subRow.media_urls) : (subRow.media_urls || []),
        supervisorSignoff: typeof subRow.supervisor_signoff === 'string' ? JSON.parse(subRow.supervisor_signoff) : subRow.supervisor_signoff,
        accessToken: subRow.access_token
      },
      formTemplate: formResult.rows.length > 0 ? formResult.rows[0] : null,
      reportTemplate: repResult.rows.length > 0 ? formatReportRow(repResult.rows[0]) : null
    });
  } catch (err) {
    console.error('view-auth report error:', err);
    res.status(500).json({ error: 'Failed to fetch authenticated report bundle' });
  }
});

// POST /api/submissions - Save a completed form submission
app.post('/api/submissions', async (req, res) => {
  try {
    if (!dbPool) {
      return res.status(503).json({ error: 'Database connection not available.' });
    }
    let { id, processId, formId, formVersion, operatorId, status, formData, mediaUrls } = req.body;
    status = status || 'SUBMITTED';
    if (!processId || !formId || !operatorId || !formData) {
      return res.status(400).json({ error: 'Missing required submission fields.' });
    }
    const { decoded, errorCode } = verifyAuthToken(req);
    if (!decoded) {
      const pubFill = await isFormPublic(formId, true);
      if (!pubFill) {
        return res.status(401).json({ error: 'Authentication required', code: errorCode || 'INVALID_TOKEN' });
      }
    }

    // Auto-resolve current process_id from process_forms if unlinked or missing
    if (!processId || processId === 'unlinked') {
      const pfRes = await dbPool.query(
        `SELECT process_id FROM process_forms WHERE LOWER(form_name) = LOWER($1) OR LOWER(form_id) = LOWER($1) LIMIT 1`,
        [formId]
      );
      if (pfRes.rows.length > 0 && pfRes.rows[0].process_id) {
        processId = pfRes.rows[0].process_id;
      }
    }

    // Auto-generate human-friendly sequential ID if not supplied or legacy sub_ format
    if (!id || id.startsWith('sub_')) {
      id = await generateDailySequentialSubmissionId(dbPool);
    }

    const accessToken = generateAccessToken();

    await dbPool.query(`
      INSERT INTO submissions (
        id, process_id, form_id, form_version, operator_id, status, form_data, media_urls, access_token
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
    `, [
      id,
      processId,
      formId,
      formVersion,
      operatorId,
      status,
      JSON.stringify(formData),
      JSON.stringify(mediaUrls || []),
      accessToken
    ]);

    res.json({ success: true, id, accessToken });
  } catch (err) {
    console.error('Error saving submission:', err);
    res.status(500).json({ error: 'Failed to save submission record.' });
  }
});

// PUT /api/submissions/:id - Update/overwrite an existing form submission
app.put('/api/submissions/:id', async (req, res) => {
  try {
    if (!dbPool) {
      return res.status(503).json({ error: 'Database connection not available.' });
    }
    const { id } = req.params;
    let { processId, formId, formVersion, operatorId, status, formData, mediaUrls, accessToken } = req.body;
    status = status || 'SUBMITTED';
    if (!processId || !formId || !operatorId || !formData) {
      return res.status(400).json({ error: 'Missing required submission fields.' });
    }

    // Check if request is authenticated via JWT
    let isAdminRequest = false;
    let isAuthenticatedOperator = false;
    const { decoded: authDecoded } = verifyAuthToken(req);
    if (authDecoded && authDecoded.id) {
      if (authDecoded.role_id === 'admin' || authDecoded.role_id === 'supervisor') {
        isAdminRequest = true;
      } else {
        isAuthenticatedOperator = true;
      }
    }

    // If not authenticated admin/supervisor, verify lock + (for unauthenticated guests) timing-safe accessToken
    if (!isAdminRequest) {
      const check = await dbPool.query(
        `SELECT supervisor_signoff, access_token FROM submissions WHERE id = $1 AND deleted_at IS NULL`,
        [id]
      );
      if (check.rows.length === 0) {
        return res.status(404).json({ error: 'Submission not found.' });
      }
      if (check.rows[0].supervisor_signoff !== null) {
        return res.status(409).json({ error: 'Submission has already been signed off and cannot be edited.' });
      }
      if (!isAuthenticatedOperator) {
        const storedToken = String(check.rows[0].access_token || '');
        const incomingToken = String(accessToken || '');
        const tokA = Buffer.from(storedToken, 'utf8');
        const tokB = Buffer.from(incomingToken, 'utf8');
        if (!storedToken || tokA.length !== tokB.length || !crypto.timingSafeEqual(tokA, tokB)) {
          return res.status(403).json({ error: 'Invalid or missing submission access token.' });
        }
      }
    }

    const result = await dbPool.query(`
      UPDATE submissions
      SET process_id = $1,
          form_id = $2,
          form_version = $3,
          operator_id = $4,
          status = $5,
          form_data = $6,
          media_urls = $7,
          submitted_at = CURRENT_TIMESTAMP
      WHERE id = $8
    `, [
      processId,
      formId,
      formVersion,
      operatorId,
      status,
      JSON.stringify(formData),
      JSON.stringify(mediaUrls || []),
      id
    ]);

    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'Submission record not found.' });
    }

    res.json({ success: true, id });
  } catch (err) {
    console.error('Error updating submission:', err);
    res.status(500).json({ error: 'Failed to update submission record.' });
  }
});

// Shared R2 media purge helper for permanent submission deletion
async function purgeSubmissionMediaFromR2(media_urls, form_data, id) {
  const keysToDelete = new Set();
  const parsedUrls = typeof media_urls === 'string' ? JSON.parse(media_urls || '[]') : (media_urls || []);
  if (Array.isArray(parsedUrls)) {
    for (const u of parsedUrls) {
      if (typeof u === 'string' && u.startsWith('uploads/')) {
        keysToDelete.add(u);
      }
    }
  }
  const fdStr = typeof form_data === 'string' ? form_data : JSON.stringify(form_data || {});
  const matches = fdStr.match(/uploads\/[^\s"',\\]+/g);
  if (matches) {
    for (const m of matches) {
      if (!m.startsWith('uploads/logo_')) {
        keysToDelete.add(m);
      }
    }
  }
  let deletedMediaCount = 0;
  if (r2Client && keysToDelete.size > 0) {
    for (const key of keysToDelete) {
      try {
        await r2Client.send(new DeleteObjectCommand({
          Bucket: R2_BUCKET_NAME,
          Key: key
        }));
        deletedMediaCount++;
        console.log(`[Storage GC] Deleted R2 object ${key} for submission ${id}`);
      } catch (s3Err) {
        console.error(`[Storage GC] Failed to delete R2 object ${key}:`, s3Err.message);
      }
    }
  }
  return deletedMediaCount;
}

// DELETE /api/submissions/:id - Soft-delete submission (preserves R2 media), or hard-delete with ?permanent=true
app.delete('/api/submissions/:id', requireAdmin, async (req, res) => {
  try {
    if (!dbPool) {
      return res.status(503).json({ error: 'Database connection not available.' });
    }
    await ensureTrashColumns();
    const { id } = req.params;
    const { permanent, deletedBy } = req.query;
    const isPermanent = permanent === 'true';
    const actor = deletedBy || (req.body && req.body.deletedBy) || null;

    if (!isPermanent) {
      const softRes = await dbPool.query(
        `UPDATE submissions SET deleted_at = NOW(), deleted_by = $2 WHERE id = $1 AND deleted_at IS NULL`,
        [id, actor]
      );
      if (softRes.rowCount === 0) {
        return res.status(404).json({ error: 'Submission record not found.' });
      }
      return res.json({ success: true, softDeleted: true, id, deletedMediaCount: 0 });
    }

    const subRes = await dbPool.query(
      `SELECT media_urls, form_data FROM submissions WHERE id = $1`,
      [id]
    );
    if (subRes.rows.length === 0) {
      return res.status(404).json({ error: 'Submission record not found.' });
    }
    const { media_urls, form_data } = subRes.rows[0];
    await dbPool.query(`DELETE FROM submissions WHERE id = $1`, [id]);
    const deletedMediaCount = await purgeSubmissionMediaFromR2(media_urls, form_data, id);

    res.json({ success: true, softDeleted: false, id, deletedMediaCount });
  } catch (err) {
    console.error('Error deleting submission:', err);
    res.status(500).json({ error: 'Failed to delete submission record.' });
  }
});

// POST /api/submissions/:id/signoff - Add supervisor sign-off to a submission

app.post('/api/submissions/:id/signoff', requirePermission(['verify_records']), async (req, res) => {
  try {
    if (!dbPool) {
      return res.status(503).json({ error: 'Database connection not available.' });
    }
    const { id } = req.params;
    const { signedBy, notes } = req.body;
    if (!signedBy) {
      return res.status(400).json({ error: 'Missing supervisor signature name.' });
    }

    const signoffData = {
      signedBy,
      signedAt: new Date().toISOString(),
      notes: notes || ''
    };

    await dbPool.query(`
      UPDATE submissions 
      SET supervisor_signoff = $1
      WHERE id = $2
    `, [JSON.stringify(signoffData), id]);

    res.json({ success: true, signoffData });
  } catch (err) {
    console.error('Error signing off submission:', err);
    res.status(500).json({ error: 'Failed to save supervisor sign-off.' });
  }
});


// ─────────────────────────────────────────────────────────────
// AUTHENTICATION & USER MANAGEMENT ENDPOINTS
// ─────────────────────────────────────────────────────────────

// POST /api/auth/google - Authenticate using Google ID Token
app.post('/api/auth/google', async (req, res) => {
  const { idToken } = req.body;
  if (!idToken) {
    return res.status(400).json({ error: 'Missing ID Token' });
  }

  try {
    const ticket = await googleClient.verifyIdToken({
      idToken,
      audience: process.env.GOOGLE_CLIENT_ID
    });
    const payload = ticket.getPayload();
    const { email, name, sub } = payload;

    if (!email) {
      return res.status(400).json({ error: 'Google Account has no email associated' });
    }

    if (!dbPool) {
      return res.status(503).json({ error: 'Database connection not available.' });
    }

    // Check if user exists in database
    let userRes = await dbPool.query('SELECT * FROM users WHERE email = $1', [email]);
    let user = null;

    if (userRes.rows.length === 0) {
      // If user does not exist, insert them with default role 'operator'
      // Unless they are the developer email (tranducduy@gmail.com) who should be admin
      const roleId = (email === 'tranducduy@gmail.com') ? 'admin' : 'operator';
      const insertRes = await dbPool.query(`
        INSERT INTO users (id, email, username, full_name, role_id, status)
        VALUES ($1, $2, $3, $4, $5, 'active')
        RETURNING *
      `, [sub, email, email.split('@')[0], name || 'Google User', roleId]);
      user = insertRes.rows[0];
      console.log(`Created new Google user in DB: ${email} with role ${roleId}`);
    } else {
      user = userRes.rows[0];
      // If the user's ID was the seed ID, update it to their actual Google sub ID
      if (user.id === 'google_admin_seed' || user.id.startsWith('google_')) {
        await dbPool.query('UPDATE users SET id = $1 WHERE email = $2', [sub, email]);
        user.id = sub;
      }
    }

    if (user.status !== 'active') {
      return res.status(403).json({ error: 'Tài khoản của bạn đã bị khóa.' });
    }

    // Sign JWT
    const token = jwt.sign(
      { id: user.id, email: user.email, role_id: user.role_id },
      JWT_SECRET,
      { expiresIn: '90d' }
    );

    res.json({
      token,
      user: {
        id: user.id,
        email: user.email,
        username: user.username,
        full_name: user.full_name,
        title: user.title,
        role_id: user.role_id,
        status: user.status
      }
    });

  } catch (err) {
    console.error('Error verifying Google ID Token:', err);
    res.status(401).json({ error: 'Xác thực tài khoản Google thất bại.' });
  }
});

// POST /api/auth/check-email - Check if email exists in system for progressive disclosure auth
app.post('/api/auth/check-email', async (req, res) => {
  const { email } = req.body;
  if (!email) {
    return res.status(400).json({ error: 'Vui lòng nhập email.' });
  }

  try {
    if (!dbPool) {
      return res.status(503).json({ error: 'Database connection not available.' });
    }

    const cleanEmail = email.trim().toLowerCase();
    const result = await dbPool.query(
      'SELECT id, full_name, email, username FROM users WHERE (email = $1 OR username = $1) AND status = $2',
      [cleanEmail, 'active']
    );

    if (result.rows.length > 0) {
      return res.json({
        exists: true,
        full_name: result.rows[0].full_name,
        email: result.rows[0].email
      });
    }

    res.json({ exists: false, full_name: null });
  } catch (err) {
    console.error('Check email error:', err);
    res.status(500).json({ error: 'Failed to check email.' });
  }
});

// POST /api/auth/register - Self-service registration for new users
app.post('/api/auth/register', async (req, res) => {
  const { email, full_name, password } = req.body;
  if (!email || !full_name || !password) {
    return res.status(400).json({ error: 'Vui lòng nhập đầy đủ thông tin.' });
  }

  try {
    if (!dbPool) {
      return res.status(503).json({ error: 'Database connection not available.' });
    }

    const cleanEmail = email.trim().toLowerCase();

    // Check if user already exists
    const existing = await dbPool.query(
      'SELECT id FROM users WHERE email = $1 OR username = $1',
      [cleanEmail]
    );
    if (existing.rows.length > 0) {
      return res.status(409).json({ error: 'Tài khoản với email này đã tồn tại.' });
    }

    const newId = 'u_' + Date.now();
    const username = cleanEmail.split('@')[0] + '_' + Date.now().toString().slice(-4);

    const hashedPassword = hashPassword(password);
    const result = await dbPool.query(`
      INSERT INTO users (id, email, username, password, full_name, role_id, status)
      VALUES ($1, $2, $3, $4, $5, 'operator', 'active')
      RETURNING id, email, username, full_name, title, role_id, status
    `, [newId, cleanEmail, username, hashedPassword, full_name.trim()]);

    const user = result.rows[0];

    const token = jwt.sign(
      { id: user.id, email: user.email, role_id: user.role_id },
      JWT_SECRET,
      { expiresIn: '90d' }
    );

    res.json({
      token,
      user: {
        id: user.id,
        email: user.email,
        username: user.username,
        full_name: user.full_name,
        title: user.title,
        role_id: user.role_id,
        status: user.status
      }
    });
  } catch (err) {
    console.error('Registration error:', err);
    res.status(500).json({ error: 'Tạo tài khoản thất bại.' });
  }
});

// POST /api/auth/login - Traditional username/email + password fallback login
app.post('/api/auth/login', async (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) {
    return res.status(400).json({ error: 'Missing credentials.' });
  }

  try {
    if (!dbPool) {
      return res.status(503).json({ error: 'Database connection not available.' });
    }

    const cleanInput = username.trim().toLowerCase();
    await ensureLegacyPasswordsMigrated();

    const result = await dbPool.query(
      'SELECT * FROM users WHERE LOWER(email) = $1 OR LOWER(username) = $1 LIMIT 1',
      [cleanInput]
    );

    if (result.rows.length === 0) {
      return res.status(401).json({ error: 'Tên đăng nhập hoặc mật khẩu không đúng.' });
    }

    const user = result.rows[0];
    const pwCheck = verifyPassword(String(password), user.password || '');
    if (!pwCheck.valid) {
      return res.status(401).json({ error: 'Tên đăng nhập hoặc mật khẩu không đúng.' });
    }
    if (pwCheck.needsUpgrade) {
      await dbPool.query('UPDATE users SET password = $1 WHERE id = $2', [hashPassword(String(password)), user.id]);
    }
    if (user.status !== 'active') {
      return res.status(403).json({ error: 'Tài khoản của bạn đã bị khóa.' });
    }

    // Sign JWT
    const token = jwt.sign(
      { id: user.id, email: user.email, role_id: user.role_id },
      JWT_SECRET,
      { expiresIn: '90d' }
    );

    res.json({
      token,
      user: {
        id: user.id,
        email: user.email,
        username: user.username,
        full_name: user.full_name,
        title: user.title,
        role_id: user.role_id,
        status: user.status
      }
    });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Failed to process login.' });
  }
});

// GET /api/users - Get all users (Admin / Manager with manage_users)
app.get('/api/users', requirePermission(['manage_users']), async (req, res) => {
  try {
    if (req.authUser?.is_demo) {
      return res.status(403).json({ error: 'Demo sessions cannot access user management.' });
    }
    if (!dbPool) {
      return res.status(503).json({ error: 'Database connection not available.' });
    }
    const result = await dbPool.query('SELECT id, email, username, full_name, title, role_id, status FROM users ORDER BY created_at DESC');
    res.json(result.rows);
  } catch (err) {
    console.error('Error fetching users:', err);
    res.status(500).json({ error: 'Failed to fetch users.' });
  }
});

// POST /api/users - Create or update user (Admin / Manager with anti-escalation guard)
app.post('/api/users', requirePermission(['manage_users']), async (req, res) => {
  const { id, email, username, password, full_name, title, role_id, status } = req.body;
  try {
    if (req.authUser?.is_demo) {
      return res.status(403).json({ error: 'Demo sessions cannot manage users.' });
    }
    if (!dbPool) {
      return res.status(503).json({ error: 'Database connection not available.' });
    }

    const actorRes = await dbPool.query('SELECT role_id, status FROM users WHERE id = $1 LIMIT 1', [req.authUser.id]);
    if (actorRes.rows.length === 0 || actorRes.rows[0].status !== 'active') {
      return res.status(401).json({ error: 'Invalid or inactive session', code: 'ACCOUNT_INACTIVE' });
    }
    const actorRole = actorRes.rows[0].role_id;
    const requestedRole = VALID_ROLE_IDS.includes(role_id) ? role_id : 'operator';

    if (actorRole !== 'admin' && requestedRole !== 'operator') {
      return res.status(403).json({ error: 'Only Admin can assign Manager or Admin roles.' });
    }

    const hashedPassword = (typeof password === 'string' && password.length > 0) ? hashPassword(password) : null;

    if (id) {
      if (actorRole !== 'admin') {
        const targetRes = await dbPool.query('SELECT role_id FROM users WHERE id = $1 LIMIT 1', [id]);
        if (targetRes.rows.length > 0 && targetRes.rows[0].role_id !== 'operator') {
          return res.status(403).json({ error: 'Only Admin can modify Manager or Admin accounts.' });
        }
      }
      // Update
      const result = await dbPool.query(`
        UPDATE users 
        SET email = $1, username = $2, password = COALESCE($3, password), full_name = $4, title = $5, role_id = $6, status = $7
        WHERE id = $8
        RETURNING id, email, username, full_name, title, role_id, status
      `, [email, username, hashedPassword, full_name, title, requestedRole, status, id]);
      
      if (result.rows.length === 0) {
        return res.status(404).json({ error: 'User not found.' });
      }
      res.json(result.rows[0]);
    } else {
      // Create
      const newId = 'u_' + Date.now();
      const result = await dbPool.query(`
        INSERT INTO users (id, email, username, password, full_name, title, role_id, status)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        RETURNING id, email, username, full_name, title, role_id, status
      `, [newId, email, username, hashedPassword, full_name, title, requestedRole, status || 'active']);
      res.json(result.rows[0]);
    }
  } catch (err) {
    console.error('Error saving user:', err);
    res.status(500).json({ error: 'Failed to save user.' });
  }
});

// DELETE /api/users/:id - Delete user (requires delete_users permission; non-admin can only delete operators, prevents self-deletion)
app.delete('/api/users/:id', requirePermission(['delete_users']), async (req, res) => {
  const { id } = req.params;
  try {
    if (req.authUser?.id === id) {
      return res.status(400).json({ error: 'Cannot delete your own account.' });
    }
    if (!dbPool) {
      return res.status(503).json({ error: 'Database connection not available.' });
    }
    const existingRes = await dbPool.query('SELECT id, role_id FROM users WHERE id = $1', [id]);
    if (existingRes.rows.length === 0) {
      return res.status(404).json({ error: 'User not found.' });
    }
    if (req.authUser?.role_id !== 'admin' && existingRes.rows[0].role_id !== 'operator') {
      return res.status(403).json({ error: 'Only Admin can delete Admin or Manager accounts.' });
    }
    await dbPool.query('DELETE FROM users WHERE id = $1', [id]);
    res.json({ success: true, id });
  } catch (err) {
    console.error('Error deleting user:', err);
    res.status(500).json({ error: 'Failed to delete user.' });
  }
});

// In-memory cache for resolved Google Maps short links (max 1000 entries)
const mapUnshortenCache = new Map();

// GET /api/utils/unshorten-map - Resolves short Google Maps URLs to coordinates & standard maps URL
app.get('/api/utils/unshorten-map', async (req, res) => {
  try {
    const rawUrl = (req.query.url || '').trim();
    if (!rawUrl) {
      return res.status(400).json({ error: 'Missing url parameter' });
    }

    if (mapUnshortenCache.has(rawUrl)) {
      return res.json(mapUnshortenCache.get(rawUrl));
    }

    // Direct lat,lng match: e.g. "12.5929312, 107.2427499"
    const directCoordsMatch = rawUrl.match(/^(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)$/);
    if (directCoordsMatch) {
      const lat = parseFloat(directCoordsMatch[1]);
      const lng = parseFloat(directCoordsMatch[2]);
      const result = {
        success: true,
        originalUrl: rawUrl,
        resolvedUrl: `https://www.google.com/maps?q=${lat},${lng}`,
        lat,
        lng,
        mapsUrl: `https://www.google.com/maps?q=${lat},${lng}`
      };
      mapUnshortenCache.set(rawUrl, result);
      return res.json(result);
    }

    // Strict URL + Google Maps host allowlist to prevent SSRF
    let parsedMapUrl;
    try {
      parsedMapUrl = new URL(rawUrl);
    } catch {
      return res.status(400).json({ error: 'Invalid URL format' });
    }
    if (parsedMapUrl.protocol !== 'http:' && parsedMapUrl.protocol !== 'https:') {
      return res.status(400).json({ error: 'Invalid URL scheme' });
    }
    const allowedMapHosts = new Set(['maps.app.goo.gl', 'goo.gl', 'maps.google.com', 'www.google.com', 'google.com']);
    if (!allowedMapHosts.has(parsedMapUrl.hostname.toLowerCase())) {
      return res.status(400).json({ error: 'Disallowed map host' });
    }

    let finalUrl = parsedMapUrl.toString();
    let lat = null;
    let lng = null;
    try {
      const response = await fetch(parsedMapUrl.toString(), {
        method: 'GET',
        redirect: 'follow',
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
        }
      });
      finalUrl = response.url || finalUrl;
        if (response.ok) {
          const htmlBody = await response.text();
          if (htmlBody) {
            const dBody = htmlBody.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/);
            const atBody = htmlBody.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
            const qBody = htmlBody.match(/[?&]q=(-?\d+\.\d+),(-?\d+\.\d+)/);
            if (dBody) {
              lat = parseFloat(dBody[1]);
              lng = parseFloat(dBody[2]);
            } else if (atBody) {
              lat = parseFloat(atBody[1]);
              lng = parseFloat(atBody[2]);
            } else if (qBody) {
              lat = parseFloat(qBody[1]);
              lng = parseFloat(qBody[2]);
            }
          }
        }
      } catch (fetchErr) {
        console.warn('[unshorten-map] Fetch redirect failed, fallback to rawUrl:', fetchErr.message);
      }

    const atMatch = finalUrl.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
    const dMatch = finalUrl.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/);
    const qMatch = finalUrl.match(/[?&]q=(-?\d+\.\d+),(-?\d+\.\d+)/);

    if (dMatch) {
      lat = parseFloat(dMatch[1]);
      lng = parseFloat(dMatch[2]);
    } else if (atMatch) {
      lat = parseFloat(atMatch[1]);
      lng = parseFloat(atMatch[2]);
    } else if (qMatch) {
      lat = parseFloat(qMatch[1]);
      lng = parseFloat(qMatch[2]);
    }

    const mapsUrl = (lat != null && lng != null)
      ? `https://www.google.com/maps?q=${lat},${lng}`
      : finalUrl;

    const result = {
      success: true,
      originalUrl: rawUrl,
      resolvedUrl: finalUrl,
      lat,
      lng,
      mapsUrl
    };

    if (mapUnshortenCache.size > 1000) {
      mapUnshortenCache.clear();
    }
    mapUnshortenCache.set(rawUrl, result);
    return res.json(result);
  } catch (err) {
    console.error('[unshorten-map] Error:', err);
    return res.status(500).json({ error: 'Failed to resolve location' });
  }
});

// ─── API SYSTEM TRASH (RECYCLE BIN) ───────────────────────────────────────────

function countSubmissionMedia(mediaUrlsRaw) {
  try {
    const arr = typeof mediaUrlsRaw === 'string' ? JSON.parse(mediaUrlsRaw || '[]') : (mediaUrlsRaw || []);
    return Array.isArray(arr) ? arr.length : 0;
  } catch {
    return 0;
  }
}

async function fetchGroupedTrashData(typeFilter = 'all') {
  const items = [];
  const counts = { total: 0, process: 0, form: 0, submission: 0, report: 0, master_list: 0, master_record: 0, contract_template: 0 };

  if (dbPool) {
    await ensureTrashColumns();
    const [procRes, formRes, activeFormIdsRes, subRes, repRes] = await Promise.all([
      dbPool.query('SELECT id, title, version, status, deleted_at, deleted_by, "parentProcessId" FROM processes WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC'),
      dbPool.query('SELECT form_id, form_name, form_title, status, version, deleted_at, deleted_by FROM forms WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC'),
      dbPool.query('SELECT DISTINCT form_id FROM forms WHERE deleted_at IS NULL'),
      dbPool.query('SELECT id, process_id, form_id, form_version, operator_id, status, media_urls, deleted_at, deleted_by FROM submissions WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC'),
      dbPool.query('SELECT report_id, report_title, linked_form_id, status, version, deleted_at, deleted_by FROM report_templates WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC')
    ]);

    const activeFormIdSet = new Set(activeFormIdsRes.rows.map(r => r.form_id));
    const trashedFormsById = new Map();
    for (const row of formRes.rows) {
      if (!trashedFormsById.has(row.form_id)) trashedFormsById.set(row.form_id, []);
      trashedFormsById.get(row.form_id).push(row);
    }

    const formItems = [];
    for (const [fId, rows] of trashedFormsById.entries()) {
      if (activeFormIdSet.has(fId)) {
        for (const r of rows) {
          formItems.push({
            entityType: 'form',
            id: r.form_id,
            title: r.form_title || r.form_name || r.form_id,
            subtitle: `Phiên bản lẻ: ${r.version} (${r.status || 'DRAFT'})`,
            version: r.version,
            isPartialVersion: true,
            status: r.status,
            deletedAt: r.deleted_at,
            deletedBy: r.deleted_by || null,
            meta: { formId: r.form_id }
          });
        }
      } else {
        const sorted = [...rows].sort((a, b) => new Date(b.deleted_at).getTime() - new Date(a.deleted_at).getTime());
        const latest = sorted[0];
        const versions = sorted.map(r => r.version);
        formItems.push({
          entityType: 'form',
          id: fId,
          title: latest.form_title || latest.form_name || fId,
          subtitle: `Toàn bộ biểu mẫu (${versions.join(', ')})`,
          versions,
          isPartialVersion: false,
          status: latest.status,
          deletedAt: latest.deleted_at,
          deletedBy: latest.deleted_by || null,
          meta: { formId: fId }
        });
      }
    }

    const procItems = procRes.rows.map(p => ({
      entityType: 'process',
      id: p.id,
      title: p.title || p.id,
      subtitle: `Phiên bản V${p.version || '1'} (${p.status || 'Draft'})`,
      version: p.version,
      status: p.status,
      deletedAt: p.deleted_at,
      deletedBy: p.deleted_by || null,
      meta: { processId: p.parentProcessId || p.id }
    }));

    const subItems = subRes.rows.map(s => {
      const mediaCount = countSubmissionMedia(s.media_urls);
      return {
        entityType: 'submission',
        id: s.id,
        title: `${s.form_id}${s.form_version ? ` (${s.form_version})` : ''}`,
        subtitle: `Điền bởi: ${s.operator_id}${mediaCount > 0 ? ` • ${mediaCount} ảnh` : ''}`,
        version: s.form_version,
        status: s.status,
        deletedAt: s.deleted_at,
        deletedBy: s.deleted_by || null,
        meta: { operatorId: s.operator_id, formId: s.form_id, mediaCount, processId: s.process_id }
      };
    });

    const repItems = repRes.rows.map(r => ({
      entityType: 'report',
      id: r.report_id,
      title: r.report_title || r.report_id,
      subtitle: `Nguồn: ${r.linked_form_id} (${r.version})`,
      version: r.version,
      status: r.status,
      deletedAt: r.deleted_at,
      deletedBy: r.deleted_by || null,
      meta: { linkedFormId: r.linked_form_id }
    }));

    counts.process = procItems.length;
    counts.form = formItems.length;
    counts.submission = subItems.length;
    counts.report = repItems.length;
    counts.total = counts.process + counts.form + counts.submission + counts.report;

    if (typeFilter === 'all' || typeFilter === 'process') items.push(...procItems);
    if (typeFilter === 'all' || typeFilter === 'form') items.push(...formItems);
    if (typeFilter === 'all' || typeFilter === 'submission') items.push(...subItems);
    if (typeFilter === 'all' || typeFilter === 'report') items.push(...repItems);
  } else {
    const procs = (await readProcessesFromCSV()).filter(p => Boolean(p.deleted_at));
    const allForms = readFormsOffline();
    const trashedForms = allForms.filter(f => Boolean(f.deleted_at));
    const activeFormIdSet = new Set(allForms.filter(f => !f.deleted_at).map(f => f.form_id));
    const reports = readReportsOffline().filter(r => Boolean(r.deleted_at));

    const trashedFormsById = new Map();
    for (const row of trashedForms) {
      if (!trashedFormsById.has(row.form_id)) trashedFormsById.set(row.form_id, []);
      trashedFormsById.get(row.form_id).push(row);
    }
    const formItems = [];
    for (const [fId, rows] of trashedFormsById.entries()) {
      if (activeFormIdSet.has(fId)) {
        for (const r of rows) {
          formItems.push({
            entityType: 'form',
            id: r.form_id,
            title: r.form_title || r.form_name || r.form_id,
            subtitle: `Phiên bản lẻ: ${r.version} (${r.status || 'DRAFT'})`,
            version: r.version,
            isPartialVersion: true,
            status: r.status,
            deletedAt: r.deleted_at,
            deletedBy: r.deleted_by || null,
            meta: { formId: r.form_id }
          });
        }
      } else {
        const sorted = [...rows].sort((a, b) => new Date(b.deleted_at).getTime() - new Date(a.deleted_at).getTime());
        const latest = sorted[0];
        const versions = sorted.map(r => r.version);
        formItems.push({
          entityType: 'form',
          id: fId,
          title: latest.form_title || latest.form_name || fId,
          subtitle: `Toàn bộ biểu mẫu (${versions.join(', ')})`,
          versions,
          isPartialVersion: false,
          status: latest.status,
          deletedAt: latest.deleted_at,
          deletedBy: latest.deleted_by || null,
          meta: { formId: fId }
        });
      }
    }

    const procItems = procs.map(p => ({
      entityType: 'process',
      id: p.id,
      title: p.title || p.id,
      subtitle: `Phiên bản V${p.version || '1'} (${p.status || 'Draft'})`,
      version: p.version,
      status: p.status,
      deletedAt: p.deleted_at,
      deletedBy: p.deleted_by || null,
      meta: { processId: p.parentProcessId || p.id }
    }));

    const repItems = reports.map(r => ({
      entityType: 'report',
      id: r.report_id || r.reportId,
      title: r.report_title || r.reportTitle || r.report_id,
      subtitle: `Nguồn: ${r.linked_form_id || r.linkedFormId} (${r.version})`,
      version: r.version,
      status: r.status,
      deletedAt: r.deleted_at,
      deletedBy: r.deleted_by || null,
      meta: { linkedFormId: r.linked_form_id || r.linkedFormId }
    }));

    counts.process = procItems.length;
    counts.form = formItems.length;
    counts.submission = 0;
    counts.report = repItems.length;
    counts.total = counts.process + counts.form + counts.report;

    if (typeFilter === 'all' || typeFilter === 'process') items.push(...procItems);
    if (typeFilter === 'all' || typeFilter === 'form') items.push(...formItems);
    if (typeFilter === 'all' || typeFilter === 'report') items.push(...repItems);
  }

  const mdTrash = await masterDataModule.getMasterDataTrashItems();
  counts.master_list = mdTrash.listItems.length;
  counts.master_record = mdTrash.recordItems.length;
  counts.total += counts.master_list + counts.master_record;
  if (typeFilter === 'all' || typeFilter === 'master_list') items.push(...mdTrash.listItems);
  if (typeFilter === 'all' || typeFilter === 'master_record') items.push(...mdTrash.recordItems);

  const ctTrash = await contractsModule.getContractsTrashItems();
  counts.contract_template = ctTrash.templateItems.length;
  counts.contract_record = ctTrash.recordItems.length;
  counts.total += counts.contract_template + counts.contract_record;
  if (typeFilter === 'all' || typeFilter === 'contract_template') items.push(...ctTrash.templateItems);
  if (typeFilter === 'all' || typeFilter === 'contract_record') items.push(...ctTrash.recordItems);

  items.sort((a, b) => new Date(b.deletedAt).getTime() - new Date(a.deletedAt).getTime());
  return { items, counts };
}

// GET /api/trash/ids - Trashed entity IDs without any active version (for UI filtering & ID collision checks)
app.get('/api/trash/ids', requireAuth, async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    if (dbPool) {
      await ensureTrashColumns();
      const [formsRes, procsRes, repsRes, trashedContracts] = await Promise.all([
        dbPool.query(
          'SELECT DISTINCT f.form_id FROM forms f WHERE f.deleted_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM forms a WHERE a.form_id = f.form_id AND a.deleted_at IS NULL)'
        ),
        dbPool.query(
          'SELECT DISTINCT p.id FROM processes p WHERE p.deleted_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM processes a WHERE (a.id = p.id OR a."parentProcessId" = p.id) AND a.deleted_at IS NULL)'
        ),
        dbPool.query(
          'SELECT DISTINCT r.report_id FROM report_templates r WHERE r.deleted_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM report_templates a WHERE a.report_id = r.report_id AND a.deleted_at IS NULL)'
        ),
        contractsModule.getTrashedTemplateIds().catch(() => [])
      ]);
      return res.json({
        forms: formsRes.rows.map(r => r.form_id),
        processes: procsRes.rows.map(r => r.id),
        reports: repsRes.rows.map(r => r.report_id),
        contractTemplates: trashedContracts
      });
    }
    const allForms = readFormsOffline();
    const activeForms = new Set(allForms.filter(f => !f.deleted_at).map(f => f.form_id));
    const trashedForms = [...new Set(allForms.filter(f => Boolean(f.deleted_at) && !activeForms.has(f.form_id)).map(f => f.form_id))];

    const allProcs = await readProcessesFromCSV();
    const activeProcs = new Set(allProcs.filter(p => !p.deleted_at).flatMap(p => [p.id, p.parentProcessId].filter(Boolean)));
    const trashedProcs = [...new Set(allProcs.filter(p => Boolean(p.deleted_at) && !activeProcs.has(p.id)).map(p => p.id))];

    const allReps = readReportsOffline();
    const activeReps = new Set(allReps.filter(r => !r.deleted_at).map(r => r.report_id || r.reportId));
    const trashedReps = [...new Set(allReps.filter(r => Boolean(r.deleted_at) && !activeReps.has(r.report_id || r.reportId)).map(r => r.report_id || r.reportId))];

    const trashedContracts = await contractsModule.getTrashedTemplateIds().catch(() => []);

    return res.json({
      forms: trashedForms,
      processes: trashedProcs,
      reports: trashedReps,
      contractTemplates: trashedContracts
    });
  } catch (err) {
    console.error('Error fetching trashed entity IDs:', err);
    res.status(500).json({ error: 'Failed to load trashed IDs' });
  }
});

// GET /api/trash/count - Lightweight counts across all entity types
app.get('/api/trash/count', requireAuth, async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    const { counts } = await fetchGroupedTrashData('all');
    res.json(counts);
  } catch (err) {
    console.error('Error counting trash items:', err);
    res.status(500).json({ error: 'Failed to count trash items' });
  }
});

// GET /api/trash - Unified system trash items sorted newest-deleted first
app.get('/api/trash', requireAuth, async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    const typeFilter = req.query.type || 'all';
    const data = await fetchGroupedTrashData(typeFilter);
    res.json(data);
  } catch (err) {
    console.error('Error listing trash items:', err);
    res.status(500).json({ error: 'Failed to list trash items' });
  }
});

// POST /api/trash/restore - Restore a soft-deleted entity from Trash
app.post('/api/trash/restore', requirePermission(['version_document', 'design_contracts', 'create_contract', 'manage_users']), async (req, res) => {
  try {
    const { entityType, id, version } = req.body || {};
    if (!entityType || !id) {
      return res.status(400).json({ error: 'Missing entityType or id' });
    }

    let restoredCount = 0;
    if (entityType === 'master_list' || entityType === 'master_record') {
      restoredCount = await masterDataModule.restoreMasterDataTrashItem(entityType, id);
    } else if (entityType === 'contract_template' || entityType === 'contract_record') {
      restoredCount = await contractsModule.restoreContractsTrashItem(entityType, id, version);
    } else if (dbPool) {
      await ensureTrashColumns();
      if (entityType === 'process') {
        const r = await dbPool.query('UPDATE processes SET deleted_at = NULL, deleted_by = NULL WHERE id = $1 AND deleted_at IS NOT NULL', [id]);
        restoredCount = r.rowCount || 0;
      } else if (entityType === 'form') {
        const r = version
          ? await dbPool.query('UPDATE forms SET deleted_at = NULL, deleted_by = NULL WHERE form_id = $1 AND version = $2 AND deleted_at IS NOT NULL', [id, version])
          : await dbPool.query('UPDATE forms SET deleted_at = NULL, deleted_by = NULL WHERE form_id = $1 AND deleted_at IS NOT NULL', [id]);
        restoredCount = r.rowCount || 0;
      } else if (entityType === 'submission') {
        const r = await dbPool.query('UPDATE submissions SET deleted_at = NULL, deleted_by = NULL WHERE id = $1 AND deleted_at IS NOT NULL', [id]);
        restoredCount = r.rowCount || 0;
      } else if (entityType === 'report') {
        const r = version
          ? await dbPool.query('UPDATE report_templates SET deleted_at = NULL, deleted_by = NULL WHERE report_id = $1 AND version = $2 AND deleted_at IS NOT NULL', [id, version])
          : await dbPool.query('UPDATE report_templates SET deleted_at = NULL, deleted_by = NULL WHERE report_id = $1 AND deleted_at IS NOT NULL', [id]);
        restoredCount = r.rowCount || 0;
      } else {
        return res.status(400).json({ error: 'Unsupported entityType' });
      }
    } else {
      if (entityType === 'process') {
        const procs = await readProcessesFromCSV();
        procs.forEach(p => {
          if (p.id === id && p.deleted_at) { p.deleted_at = null; p.deleted_by = null; restoredCount++; }
        });
        if (restoredCount > 0) await writeProcessesToCSV(procs);
      } else if (entityType === 'form') {
        const forms = readFormsOffline();
        forms.forEach(f => {
          if (f.form_id === id && (!version || f.version === version) && f.deleted_at) {
            f.deleted_at = null; f.deleted_by = null; restoredCount++;
          }
        });
        if (restoredCount > 0) writeFormsOffline(forms);
      } else if (entityType === 'report') {
        const reps = readReportsOffline();
        reps.forEach(r => {
          if ((r.report_id === id || r.reportId === id) && (!version || r.version === version) && r.deleted_at) {
            r.deleted_at = null; r.deleted_by = null; restoredCount++;
          }
        });
        if (restoredCount > 0) writeReportsOffline(reps);
      }
    }

    if (restoredCount === 0) {
      return res.status(404).json({ error: 'Trashed item not found' });
    }
    res.json({ success: true, entityType, id, version: version || null, restoredCount });
  } catch (err) {
    console.error('Error restoring item from trash:', err);
    res.status(500).json({ error: 'Failed to restore item from trash' });
  }
});

// DELETE /api/trash/permanent - Permanently delete a single trashed item (Admin only)
app.delete('/api/trash/permanent', requireAdmin, async (req, res) => {
  try {
    const entityType = req.body?.entityType || req.query.entityType;
    const id = req.body?.id || req.query.id;
    const version = req.body?.version || req.query.version;
    if (!entityType || !id) {
      return res.status(400).json({ error: 'Missing entityType or id' });
    }

    let deletedCount = 0;
    if (entityType === 'master_list' || entityType === 'master_record') {
      deletedCount = await masterDataModule.permanentDeleteMasterDataTrashItem(entityType, id);
    } else if (entityType === 'contract_template' || entityType === 'contract_record') {
      deletedCount = await contractsModule.permanentDeleteContractsTrashItem(entityType, id, version);
    } else if (dbPool) {
      await ensureTrashColumns();
      if (entityType === 'process') {
        const sel = await dbPool.query('SELECT "workflowFormsData" FROM processes WHERE id = $1 AND deleted_at IS NOT NULL', [id]);
        if (sel.rows.length > 0) {
          const del = await dbPool.query('DELETE FROM processes WHERE id = $1 AND deleted_at IS NOT NULL', [id]);
          deletedCount = del.rowCount || 0;
          const logoKeys = getLogoKeysFromForms(sel.rows[0].workflowFormsData);
          for (const key of logoKeys) await deleteLogoFromR2IfUnused(key);
        }
      } else if (entityType === 'form') {
        const del = version
          ? await dbPool.query('DELETE FROM forms WHERE form_id = $1 AND version = $2 AND deleted_at IS NOT NULL', [id, version])
          : await dbPool.query('DELETE FROM forms WHERE form_id = $1 AND deleted_at IS NOT NULL', [id]);
        deletedCount = del.rowCount || 0;
        if (deletedCount > 0) {
          await cleanupOrphanedFormIdsIfGone(dbPool, [id]);
        }
      } else if (entityType === 'submission') {
        const sel = await dbPool.query('SELECT media_urls, form_data FROM submissions WHERE id = $1 AND deleted_at IS NOT NULL', [id]);
        if (sel.rows.length > 0) {
          const del = await dbPool.query('DELETE FROM submissions WHERE id = $1 AND deleted_at IS NOT NULL', [id]);
          deletedCount = del.rowCount || 0;
          await purgeSubmissionMediaFromR2(sel.rows[0].media_urls, sel.rows[0].form_data, id);
        }
      } else if (entityType === 'report') {
        const del = version
          ? await dbPool.query('DELETE FROM report_templates WHERE report_id = $1 AND version = $2 AND deleted_at IS NOT NULL', [id, version])
          : await dbPool.query('DELETE FROM report_templates WHERE report_id = $1 AND deleted_at IS NOT NULL', [id]);
        deletedCount = del.rowCount || 0;
        if (deletedCount > 0) {
          const rem = await dbPool.query('SELECT 1 FROM report_templates WHERE report_id = $1 LIMIT 1', [id]);
          if (rem.rows.length === 0) await cleanupDeletedProcessStepDocuments(dbPool, { reportIds: [id] });
        }
      } else {
        return res.status(400).json({ error: 'Unsupported entityType' });
      }
    } else {
      if (entityType === 'process') {
        const procs = await readProcessesFromCSV();
        const target = procs.find(p => p.id === id && p.deleted_at);
        if (target) {
          const next = procs.filter(p => !(p.id === id && p.deleted_at));
          deletedCount = procs.length - next.length;
          await writeProcessesToCSV(next);
          const logoKeys = getLogoKeysFromForms(target.workflowFormsData);
          for (const key of logoKeys) await deleteLogoFromR2IfUnused(key);
        }
      } else if (entityType === 'form') {
        const forms = readFormsOffline();
        const next = forms.filter(f => !(f.form_id === id && (!version || f.version === version) && f.deleted_at));
        deletedCount = forms.length - next.length;
        if (deletedCount > 0) {
          writeFormsOffline(next);
          await cleanupOrphanedFormIdsOffline([id]);
        }
      } else if (entityType === 'report') {
        const reps = readReportsOffline();
        const next = reps.filter(r => !((r.report_id === id || r.reportId === id) && (!version || r.version === version) && r.deleted_at));
        deletedCount = reps.length - next.length;
        if (deletedCount > 0) {
          writeReportsOffline(next);
          if (!next.some(r => (r.report_id || r.reportId) === id)) {
            await cleanupDeletedProcessStepDocumentsOffline({ reportIds: [id] });
          }
        }
      }
    }

    if (deletedCount === 0) {
      return res.status(404).json({ error: 'Trashed item not found' });
    }
    res.json({ success: true, entityType, id, version: version || null, deletedCount });
  } catch (err) {
    console.error('Error permanently deleting trash item:', err);
    res.status(500).json({ error: 'Failed to permanently delete trash item' });
  }
});

// DELETE /api/trash/empty - Permanently empty all trashed items (Admin only, optional ?type=...)
app.delete('/api/trash/empty', requireAdmin, async (req, res) => {
  try {
    const typeFilter = req.query.type || 'all';
    let deletedCount = 0;

    if (dbPool) {
      await ensureTrashColumns();
      if (typeFilter === 'all' || typeFilter === 'submission') {
        const trashedSubs = await dbPool.query('SELECT id, media_urls, form_data FROM submissions WHERE deleted_at IS NOT NULL');
        if (trashedSubs.rows.length > 0) {
          await dbPool.query('DELETE FROM submissions WHERE deleted_at IS NOT NULL');
          deletedCount += trashedSubs.rows.length;
          for (const s of trashedSubs.rows) {
            await purgeSubmissionMediaFromR2(s.media_urls, s.form_data, s.id);
          }
        }
      }
      if (typeFilter === 'all' || typeFilter === 'form') {
        const trashedFormIdsRes = await dbPool.query('SELECT DISTINCT form_id FROM forms WHERE deleted_at IS NOT NULL');
        const delForms = await dbPool.query('DELETE FROM forms WHERE deleted_at IS NOT NULL');
        deletedCount += delForms.rowCount || 0;
        if ((delForms.rowCount || 0) > 0) {
          await cleanupOrphanedFormIdsIfGone(dbPool, trashedFormIdsRes.rows.map(r => r.form_id));
        }
      }
      if (typeFilter === 'all' || typeFilter === 'report') {
        const candidateRepsRes = await dbPool.query('SELECT DISTINCT report_id FROM report_templates WHERE deleted_at IS NOT NULL');
        const candidateRepIds = candidateRepsRes.rows.map(r => r.report_id).filter(Boolean);
        const delReps = await dbPool.query('DELETE FROM report_templates WHERE deleted_at IS NOT NULL');
        deletedCount += delReps.rowCount || 0;
        if ((delReps.rowCount || 0) > 0 && candidateRepIds.length > 0) {
          const rem = await dbPool.query('SELECT DISTINCT report_id FROM report_templates WHERE report_id = ANY($1::text[])', [candidateRepIds]);
          const remSet = new Set(rem.rows.map(r => r.report_id));
          const goneRepIds = candidateRepIds.filter(rid => !remSet.has(rid));
          if (goneRepIds.length > 0) await cleanupDeletedProcessStepDocuments(dbPool, { reportIds: goneRepIds });
        }
      }
      if (typeFilter === 'all' || typeFilter === 'process') {
        const trashedProcs = await dbPool.query('SELECT "workflowFormsData" FROM processes WHERE deleted_at IS NOT NULL');
        const delProcs = await dbPool.query('DELETE FROM processes WHERE deleted_at IS NOT NULL');
        deletedCount += delProcs.rowCount || 0;
        for (const p of trashedProcs.rows) {
          const logoKeys = getLogoKeysFromForms(p.workflowFormsData);
          for (const key of logoKeys) await deleteLogoFromR2IfUnused(key);
        }
      }
    } else {
      if (typeFilter === 'all' || typeFilter === 'form') {
        const forms = readFormsOffline();
        const removedIds = forms.filter(f => Boolean(f.deleted_at)).map(f => f.form_id);
        const next = forms.filter(f => !f.deleted_at);
        deletedCount += forms.length - next.length;
        writeFormsOffline(next);
        if (removedIds.length > 0) {
          await cleanupOrphanedFormIdsOffline(removedIds);
        }
      }
      if (typeFilter === 'all' || typeFilter === 'report') {
        const reps = readReportsOffline();
        const candidateIds = [...new Set(reps.filter(r => Boolean(r.deleted_at)).map(r => r.report_id || r.reportId).filter(Boolean))];
        const next = reps.filter(r => !r.deleted_at);
        deletedCount += reps.length - next.length;
        writeReportsOffline(next);
        const remSet = new Set(next.map(r => r.report_id || r.reportId));
        const goneIds = candidateIds.filter(rid => !remSet.has(rid));
        if (goneIds.length > 0) await cleanupDeletedProcessStepDocumentsOffline({ reportIds: goneIds });
      }
      if (typeFilter === 'all' || typeFilter === 'process') {
        const procs = await readProcessesFromCSV();
        const next = procs.filter(p => !p.deleted_at);
        deletedCount += procs.length - next.length;
        await writeProcessesToCSV(next);
      }
    }

    if (typeFilter === 'all' || typeFilter === 'master_list' || typeFilter === 'master_record') {
      deletedCount += await masterDataModule.emptyMasterDataTrash(typeFilter);
    }
    if (typeFilter === 'all' || typeFilter === 'contract_template' || typeFilter === 'contract_record') {
      deletedCount += await contractsModule.emptyContractsTrash(typeFilter);
    }

    res.json({ success: true, type: typeFilter, deletedCount });
  } catch (err) {
    console.error('Error emptying trash:', err);
    res.status(500).json({ error: 'Failed to empty trash' });
  }
});

// GET /api/cron-ping - Database Keep-Alive route triggered by Cron/pinger
app.get('/api/cron-ping', async (req, res) => {
  try {
    if (!dbPool) {
      return res.status(503).json({ error: 'Database connection not available.' });
    }
    await dbPool.query('SELECT 1');
    res.json({ success: true, message: 'Database is active and pinged successfully', timestamp: new Date() });
  } catch (err) {
    console.error('Error pinging database:', err);
    res.status(500).json({ error: 'Failed to ping database.' });
  }
});

// Role Permissions Matrix API
app.get('/api/role-permissions', async (_req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    const matrix = await getRolePermissionsMap();
    res.json(matrix);
  } catch (err) {
    console.error('Error loading role permissions:', err);
    res.status(500).json({ error: 'Failed to load role permissions' });
  }
});

app.put('/api/role-permissions', requireAdmin, async (req, res) => {
  try {
    await ensureRolePermissionsSchema();
    const payload = req.body || {};
    const nextMatrix = {};
    for (const roleId of VALID_ROLE_IDS) {
      if (roleId === 'admin') {
        nextMatrix.admin = [...DEFAULT_ROLE_PERMISSIONS_MAP.admin];
        continue;
      }
      nextMatrix[roleId] = Array.isArray(payload[roleId])
        ? [...new Set(payload[roleId].map(String))]
        : [...DEFAULT_ROLE_PERMISSIONS_MAP[roleId]];
    }
    if (dbPool) {
      for (const roleId of VALID_ROLE_IDS) {
        await dbPool.query(
          `INSERT INTO role_permissions (role_id, permissions, updated_at)
           VALUES ($1, $2::jsonb, CURRENT_TIMESTAMP)
           ON CONFLICT (role_id) DO UPDATE SET
             permissions = EXCLUDED.permissions,
             updated_at = CURRENT_TIMESTAMP`,
          [roleId, JSON.stringify(nextMatrix[roleId])]
        );
      }
    } else {
      fs.writeFileSync(ROLE_PERMISSIONS_FILE, JSON.stringify(nextMatrix, null, 2), 'utf8');
    }
    rolePermissionsCache = nextMatrix;
    res.json(nextMatrix);
  } catch (err) {
    console.error('Error saving role permissions:', err);
    res.status(500).json({ error: 'Failed to save role permissions' });
  }
});

// Workspace Settings API
app.get('/api/settings', async (_req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    const settings = await getWorkspaceSettings();
    res.json(settings);
  } catch (err) {
    console.error('Error loading workspace settings:', err);
    res.status(500).json({ error: 'Failed to load workspace settings' });
  }
});

app.put('/api/settings', requireAdmin, async (req, res) => {
  try {
    const currentSettings = await getWorkspaceSettings();
    const nextSettings = { ...currentSettings };
    let hasUpdate = false;

    if (req.body?.dateFormat !== undefined) {
      const fmt = String(req.body.dateFormat || '').trim().toLowerCase();
      if (!VALID_DATE_FORMATS.includes(fmt)) {
        return res.status(400).json({ error: 'Invalid dateFormat value' });
      }
      nextSettings.dateFormat = fmt;
      hasUpdate = true;
    }

    if (req.body?.standardizeContractFooter !== undefined) {
      if (typeof req.body.standardizeContractFooter !== 'boolean') {
        return res.status(400).json({ error: 'Invalid standardizeContractFooter value' });
      }
      nextSettings.standardizeContractFooter = req.body.standardizeContractFooter;
      hasUpdate = true;
    }

    if (!hasUpdate) {
      return res.status(400).json({ error: 'No recognized settings keys provided' });
    }

    await ensureWorkspaceSettingsSchema();
    if (dbPool) {
      await dbPool.query(
        `INSERT INTO workspace_settings (key, value, updated_at)
         VALUES ('general', $1::jsonb, CURRENT_TIMESTAMP)
         ON CONFLICT (key) DO UPDATE SET
           value = EXCLUDED.value,
           updated_at = CURRENT_TIMESTAMP`,
        [JSON.stringify(nextSettings)]
      );
    } else {
      fs.writeFileSync(WORKSPACE_SETTINGS_FILE, JSON.stringify(nextSettings, null, 2), 'utf8');
    }
    workspaceSettingsCache = nextSettings;
    res.json(nextSettings);
  } catch (err) {
    console.error('Error saving workspace settings:', err);
    res.status(500).json({ error: 'Failed to save workspace settings' });
  }
});

// Public Demo Session Exchange (fails closed unless enabled in DB)
app.post('/api/auth/demo-session', async (req, res) => {
  try {
    if (process.env.DISABLE_ALL_DEMO === 'true') {
      return res.status(404).json({ error: 'Demo access is disabled' });
    }
    const linkToken = String(req.body?.token || '').trim();
    if (!linkToken) {
      return res.status(404).json({ error: 'Demo link not found' });
    }
    const row = await getDemoSettingByToken(linkToken);
    if (!row || !row.enabled) {
      return res.status(404).json({ error: 'Demo link unavailable' });
    }
    const scope = DEMO_MODULE_SCOPES[row.moduleKey];
    if (!scope || !scope.roles.includes(row.roleId)) {
      return res.status(404).json({ error: 'Demo scope not found' });
    }

    const signedToken = jwt.sign(
      {
        id: `demo_${row.moduleKey}_${row.roleId}`,
        role_id: row.roleId,
        is_demo: true,
        demo_module: row.moduleKey,
        demo_epoch: row.epoch
      },
      JWT_SECRET,
      { expiresIn: '2h' }
    );

    const roleLabel = row.roleId === 'supervisor' ? 'Manager' : 'Operator';
    return res.json({
      token: signedToken,
      moduleKey: row.moduleKey,
      homePath: scope.homePath,
      user: {
        id: `demo_${row.moduleKey}_${row.roleId}`,
        username: `demo_${row.roleId}`,
        full_name: `Demo · ${roleLabel}`,
        title: scope.label,
        role_id: row.roleId,
        status: 'active'
      }
    });
  } catch (err) {
    console.error('Error starting demo session:', err);
    return res.status(500).json({ error: 'Failed to start demo session' });
  }
});

// Admin Demo Link Management API
app.get('/api/admin/demo-links', requireAdmin, async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    const rows = await getAllDemoSettings();
    res.json(rows);
  } catch (err) {
    console.error('Error loading demo links:', err);
    res.status(500).json({ error: 'Failed to load demo links' });
  }
});

app.put('/api/admin/demo-links', requireAdmin, async (req, res) => {
  try {
    const { moduleKey, roleId, enabled } = req.body || {};
    const scope = DEMO_MODULE_SCOPES[moduleKey];
    if (!scope || !scope.roles.includes(roleId)) {
      return res.status(400).json({ error: 'Invalid demo module or role' });
    }
    const updated = await updateDemoSetting(moduleKey, roleId, enabled);
    if (!updated) return res.status(404).json({ error: 'Demo setting not found' });
    res.json(updated);
  } catch (err) {
    console.error('Error updating demo link:', err);
    res.status(500).json({ error: 'Failed to update demo link' });
  }
});

app.post('/api/admin/demo-links/rotate', requireAdmin, async (req, res) => {
  try {
    const { moduleKey, roleId } = req.body || {};
    const scope = DEMO_MODULE_SCOPES[moduleKey];
    if (!scope || !scope.roles.includes(roleId)) {
      return res.status(400).json({ error: 'Invalid demo module or role' });
    }
    const rotated = await rotateDemoSetting(moduleKey, roleId);
    if (!rotated) return res.status(404).json({ error: 'Demo setting not found' });
    res.json(rotated);
  } catch (err) {
    console.error('Error rotating demo link:', err);
    res.status(500).json({ error: 'Failed to rotate demo link' });
  }
});

// Master Data & Contracts API routers
app.use('/api/master-data', masterDataModule.router);
app.use('/api/contracts', contractsModule.router);

// Serve static assets from Vite's build directory in production
app.use(express.static(path.join(__dirname, 'dist')));

// Fallback all non-API calls to the React App's index.html (supporting SPA routing)
app.use((req, res, next) => {
  if (req.path.startsWith('/api')) {
    return next();
  }
  res.sendFile(path.join(__dirname, 'dist', 'index.html'));
});

// Start server after initializing database (if configured)
if (require.main === module) {
  initDatabase().then(() => {
    app.listen(PORT, () => {
      console.log(`Backend server running on http://localhost:${PORT}`);
    });
  });
} else {
  // In serverless environments, initialize database but export the app
  if (!process.env.VERCEL) {
    initDatabase();
  }
}

module.exports = app;

// Trigger database re-seed on restart for independent versioning schema.
