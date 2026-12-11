const express = require('express');
const fs = require('fs');
const path = require('path');

const DEFAULT_PAGE_SETUP = {
  marginTopMm: 20,
  marginBottomMm: 20,
  marginLeftMm: 20,
  marginRightMm: 20,
  fontFamily: 'serif',
  fontSizePt: 12
};

const DEFAULT_NUMBERING_RULE = {
  pattern: '{SEQ:3}/{YYYY}/HD',
  resetCycle: 'yearly',
  nextSeq: 1
};

function parseJsonCol(val, fallback) {
  if (val === undefined || val === null) return fallback;
  if (typeof val === 'object') return val;
  try {
    return JSON.parse(val);
  } catch {
    return fallback;
  }
}

function mapTemplateRow(row) {
  return {
    templateId: row.template_id || row.templateId,
    version: row.version || 'v0.1',
    status: row.status || 'DRAFT',
    name: row.name || '',
    description: row.description || '',
    parentTemplateId: row.parent_template_id ?? row.parentTemplateId ?? null,
    sortOrder: Number(row.sort_order ?? row.sortOrder ?? 0) || 0,
    sourceDocxKey: row.source_docx_key ?? row.sourceDocxKey ?? null,
    sourceDocxName: row.source_docx_name ?? row.sourceDocxName ?? null,
    contentJson: parseJsonCol(row.content_json ?? row.contentJson, {}),
    pageSetup: { ...DEFAULT_PAGE_SETUP, ...parseJsonCol(row.page_setup ?? row.pageSetup, {}) },
    numberingRule: { ...DEFAULT_NUMBERING_RULE, ...parseJsonCol(row.numbering_rule ?? row.numberingRule, {}) },
    masterSlots: parseJsonCol(row.master_slots ?? row.masterSlots, []),
    fields: parseJsonCol(row.fields, []),
    autoFields: parseJsonCol(row.auto_fields ?? row.autoFields, []),
    previewData: parseJsonCol(row.preview_data ?? row.previewData, {}),
    revisionHistory: parseJsonCol(row.revision_history ?? row.revisionHistory, []),
    effectiveDate: row.effective_date ?? row.effectiveDate ?? null,
    createdBy: row.created_by ?? row.createdBy ?? null,
    createdAt: row.created_at ?? row.createdAt ?? null,
    updatedAt: row.updated_at ?? row.updatedAt ?? null,
    deletedAt: row.deleted_at ?? row.deletedAt ?? null,
    deletedBy: row.deleted_by ?? row.deletedBy ?? null
  };
}

function mapTemplateListRow(row) {
  return {
    templateId: row.template_id || row.templateId,
    version: row.version || 'v0.1',
    status: row.status || 'DRAFT',
    name: row.name || '',
    description: row.description || '',
    parentTemplateId: row.parent_template_id ?? row.parentTemplateId ?? null,
    sortOrder: Number(row.sort_order ?? row.sortOrder ?? 0) || 0,
    sourceDocxKey: row.source_docx_key ?? row.sourceDocxKey ?? null,
    sourceDocxName: row.source_docx_name ?? row.sourceDocxName ?? null,
    contentJson: {},
    pageSetup: { ...DEFAULT_PAGE_SETUP },
    numberingRule: { ...DEFAULT_NUMBERING_RULE },
    masterSlots: parseJsonCol(row.master_slots ?? row.masterSlots, []),
    fields: [],
    autoFields: [],
    revisionHistory: [],
    effectiveDate: row.effective_date ?? row.effectiveDate ?? null,
    createdBy: row.created_by ?? row.createdBy ?? null,
    createdAt: row.created_at ?? row.createdAt ?? null,
    updatedAt: row.updated_at ?? row.updatedAt ?? null,
    deletedAt: row.deleted_at ?? row.deletedAt ?? null,
    deletedBy: row.deleted_by ?? row.deletedBy ?? null
  };
}

function parsePositiveSeq(val) {
  if (val === null || val === undefined || val === '') return null;
  const n = parseInt(String(val), 10);
  return Number.isFinite(n) && n >= 1 ? n : null;
}

function mapRecordRow(row, includeSnapshot = true) {
  const snapshotRaw = parseJsonCol(row.snapshot, null);
  let snapshot = snapshotRaw;
  if (!includeSnapshot && snapshotRaw && typeof snapshotRaw === 'object') {
    const { contentJson: _omitted, ...lightSnap } = snapshotRaw;
    snapshot = lightSnap;
  }
  const docDateRaw = row.document_date ?? row.documentDate ?? '';
  const documentDate = docDateRaw ? String(docDateRaw).slice(0, 10) : '';
  return {
    id: row.id,
    documentNumber: row.document_number ?? row.documentNumber ?? '',
    title: row.title || '',
    templateId: row.template_id ?? row.templateId ?? '',
    templateVersion: row.template_version ?? row.templateVersion ?? 'v1.0',
    parentRecordId: row.parent_record_id ?? row.parentRecordId ?? null,
    parentDocumentNumber: row.parent_document_number ?? row.parentDocumentNumber ?? '',
    parentDocumentDate: row.parent_document_date ?? row.parentDocumentDate ? String(row.parent_document_date ?? row.parentDocumentDate).slice(0, 10) : '',
    status: row.status || 'DRAFT',
    counterpartyName: row.counterparty_name ?? row.counterpartyName ?? '',
    documentDate,
    slotSelections: parseJsonCol(row.slot_selections ?? row.slotSelections, {}),
    fieldValues: parseJsonCol(row.field_values ?? row.fieldValues, {}),
    manualDocumentNumber: Boolean(row.manual_document_number ?? row.manualDocumentNumber),
    customSeq: parsePositiveSeq(row.custom_seq ?? row.customSeq),
    snapshot: snapshot || null,
    voidReason: row.void_reason ?? row.voidReason ?? null,
    voidedAt: row.voided_at ?? row.voidedAt ?? null,
    voidedBy: row.voided_by ?? row.voidedBy ?? null,
    createdBy: row.created_by ?? row.createdBy ?? null,
    createdAt: row.created_at ?? row.createdAt ?? null,
    updatedAt: row.updated_at ?? row.updatedAt ?? null,
    deletedAt: row.deleted_at ?? row.deletedAt ?? null,
    deletedBy: row.deleted_by ?? row.deletedBy ?? null
  };
}

function sanitizeSeriesKey(raw) {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'D')
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 12);
}

function resolveSequenceScopeKey(tpl, rule) {
  const cycle = rule?.resetCycle || 'yearly';
  if (cycle === 'per_parent' && tpl?.parentTemplateId) {
    const series = sanitizeSeriesKey(rule?.seriesKey);
    return series ? `${tpl.parentTemplateId}:${series}` : tpl.templateId;
  }
  return tpl.templateId;
}

function computePeriodKey(resetCycle, date = new Date(), opts = {}) {
  const yyyy = String(date.getFullYear());
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  if (resetCycle === 'per_parent') {
    const pid = String(opts.parentRecordId || '').trim();
    if (pid && pid !== '__external__') return `parent:${pid}`;
    const extNo = String(opts.parentDocumentNumber || '').trim().toUpperCase();
    if (extNo) return `ext:${extNo}`;
    return yyyy;
  }
  if (resetCycle === 'yearly') return yyyy;
  if (resetCycle === 'monthly') return `${yyyy}-${mm}`;
  return 'all';
}

const BUILTIN_NUMBERING_TOKEN_RE = /^(?:SEQ(?::\d+)?|YYYY|YY|MM|DD|PARENT_NO)$/i;
const DYNAMIC_NUMBERING_TOKEN_RE = /\{([a-zA-Z0-9_]+(?:\.[a-zA-Z0-9_]+)?)\}/g;

function sanitizeNumberingTokenValue(raw) {
  return String(raw || '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim();
}

function extractDynamicNumberingTokens(pattern) {
  const src = String(pattern || '');
  const seen = new Set();
  const tokens = [];
  for (const match of src.matchAll(DYNAMIC_NUMBERING_TOKEN_RE)) {
    const raw = String(match[1] || '').trim();
    if (!raw || BUILTIN_NUMBERING_TOKEN_RE.test(raw)) continue;
    const dedupKey = raw.toLowerCase();
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    const dotIdx = raw.indexOf('.');
    if (dotIdx > 0) {
      tokens.push({
        raw,
        kind: 'master',
        listCode: raw.slice(0, dotIdx).toLowerCase(),
        fieldKey: raw.slice(dotIdx + 1)
      });
    } else {
      tokens.push({
        raw,
        kind: 'field',
        fieldKey: raw
      });
    }
  }
  return tokens;
}

function formatDocNumberFromRule(rule, seq, date = new Date(), opts = {}) {
  const effective = rule && rule.pattern ? rule : DEFAULT_NUMBERING_RULE;
  const effectiveSeq = Number.isFinite(seq) && seq > 0 ? Number(seq) : Math.max(1, Number(effective.nextSeq) || 1);
  const yyyy = String(date.getFullYear());
  const yy = yyyy.slice(-2);
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const parentNo = String(opts.parentDocumentNumber || '').trim() || '___';
  const tokenValues = opts.tokenValues || null;
  return String(effective.pattern)
    .replace(/\{SEQ:(\d+)\}/gi, (_, widthStr) => {
      const width = Math.max(1, Math.min(8, parseInt(widthStr, 10) || 3));
      return String(effectiveSeq).padStart(width, '0');
    })
    .replace(/\{SEQ\}/gi, String(effectiveSeq))
    .replace(/\{YYYY\}/gi, yyyy)
    .replace(/\{YY\}/gi, yy)
    .replace(/\{MM\}/gi, mm)
    .replace(/\{DD\}/gi, dd)
    .replace(/\{PARENT_NO\}/gi, parentNo)
    .replace(DYNAMIC_NUMBERING_TOKEN_RE, (full, rawToken) => {
      if (BUILTIN_NUMBERING_TOKEN_RE.test(rawToken)) return full;
      const candidate = tokenValues ? (tokenValues[rawToken] ?? tokenValues[rawToken.toLowerCase()]) : '';
      const clean = sanitizeNumberingTokenValue(candidate);
      return clean || '___';
    });
}

function applyIssuedNumberToChipMap(contentJson, resolvedMap, issuedDocNumber, parentDocNumber) {
  const nextMap = { ...(resolvedMap && typeof resolvedMap === 'object' ? resolvedMap : {}) };
  if (!contentJson || typeof contentJson !== 'object' || !issuedDocNumber) return nextMap;
  const cleanParentNo = String(parentDocNumber || '').trim();
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'mergeField' && node.attrs) {
      const chipId = String(node.attrs.chipId || '');
      if (chipId && node.attrs.source === 'auto_number') {
        const mode = node.attrs.textTransform || 'normal';
        nextMap[chipId] = mode === 'uppercase' || mode === 'upper' ? issuedDocNumber.toUpperCase() : issuedDocNumber;
      } else if (chipId && cleanParentNo && node.attrs.source === 'field' && node.attrs.fieldKey === 'parent_document_number') {
        const mode = node.attrs.textTransform || 'normal';
        nextMap[chipId] = mode === 'uppercase' || mode === 'upper' ? cleanParentNo.toUpperCase() : cleanParentNo;
      }
      return;
    }
    if (Array.isArray(node.content)) {
      node.content.forEach(walk);
    }
  };
  walk(contentJson);
  return nextMap;
}

function parseTemplateVersion(versionStr) {
  const clean = String(versionStr || '').replace(/^[vV]/, '').trim();
  if (!clean) return { major: 0, minor: 1 };
  const parts = clean.split('.');
  const mRaw = parseInt(parts[0], 10);
  const nRaw = parseInt(parts[1], 10);
  return {
    major: Number.isFinite(mRaw) && mRaw >= 0 ? mRaw : 0,
    minor: Number.isFinite(nRaw) && nRaw >= 0 ? nRaw : 0
  };
}

function compareTemplateVersions(a, b) {
  const pa = parseTemplateVersion(a);
  const pb = parseTemplateVersion(b);
  if (pa.major !== pb.major) return pb.major - pa.major;
  return pb.minor - pa.minor;
}

function computeNextTemplateVersion({ currentVersion, existingVersions, mode, bumpType = 'minor' }) {
  const norm = (v) => {
    const p = parseTemplateVersion(v);
    return `v${p.major}.${p.minor}`;
  };
  const allParsed = [...existingVersions, currentVersion].map(parseTemplateVersion);
  const usedSet = new Set(
    existingVersions
      .filter(v => mode !== 'publish' || norm(v) !== norm(currentVersion))
      .map(norm)
  );

  if (mode === 'publish') {
    const publishedParsed = existingVersions
      .filter(v => norm(v) !== norm(currentVersion))
      .map(parseTemplateVersion)
      .filter(p => p.major >= 1);

    const maxPublished = publishedParsed.reduce(
      (best, cur) => (cur.major > best.major || (cur.major === best.major && cur.minor > best.minor) ? cur : best),
      { major: 0, minor: 0 }
    );

    const curParsed = parseTemplateVersion(currentVersion);
    if (curParsed.major === 0 && maxPublished.major === 0) {
      let minor = 0;
      while (usedSet.has(`v1.${minor}`)) minor += 1;
      return `v1.${minor}`;
    }
    if (bumpType === 'major') {
      let major = Math.max(1, maxPublished.major + 1);
      while (usedSet.has(`v${major}.0`)) major += 1;
      return `v${major}.0`;
    }
    const baseMajor = Math.max(1, maxPublished.major);
    let minor = maxPublished.major >= 1 ? maxPublished.minor + 1 : 0;
    while (usedSet.has(`v${baseMajor}.${minor}`)) minor += 1;
    return `v${baseMajor}.${minor}`;
  }

  const maxAll = allParsed.reduce(
    (best, cur) => (cur.major > best.major || (cur.major === best.major && cur.minor > best.minor) ? cur : best),
    { major: 0, minor: 0 }
  );
  let draftMinor = maxAll.minor + 1;
  while (usedSet.has(`v${maxAll.major}.${draftMinor}`)) draftMinor += 1;
  return `v${maxAll.major}.${draftMinor}`;
}

function sortTemplateRows(rows) {
  const rank = s => (s === 'DRAFT' ? 0 : s === 'ACTIVE' ? 1 : 2);
  return [...rows].sort((a, b) => {
    const rDiff = rank(a.status) - rank(b.status);
    if (rDiff !== 0) return rDiff;
    const vDiff = compareTemplateVersions(a.version, b.version);
    if (vDiff !== 0) return vDiff;
    return new Date(b.updated_at || b.updatedAt || 0).getTime() - new Date(a.updated_at || a.updatedAt || 0).getTime();
  });
}

function mapVersionSummary(row) {
  const version = row.version || 'v0.1';
  const history = parseJsonCol(row.revision_history ?? row.revisionHistory, []);
  const revEntry = Array.isArray(history) ? history.find(r => r && r.version === version) : null;
  const effRaw = row.effective_date ?? row.effectiveDate ?? null;
  const effectiveDate = effRaw ? String(effRaw).slice(0, 10) : null;
  return {
    templateId: row.template_id || row.templateId,
    version,
    status: row.status || 'DRAFT',
    name: row.name || '',
    effectiveDate: effectiveDate || (revEntry ? revEntry.date : null) || null,
    change: revEntry ? (revEntry.change || '') : '',
    author: (revEntry ? revEntry.author : null) || row.created_by || row.createdBy || null,
    createdBy: row.created_by ?? row.createdBy ?? null,
    updatedAt: row.updated_at ?? row.updatedAt ?? null
  };
}

function createContractsModule({
  dbPool,
  dataDir,
  r2Client,
  r2BucketName,
  getSignedUrl,
  PutObjectCommand,
  GetObjectCommand,
  requirePermission,
  onContractTemplatesRenamed,
  onContractTemplatesDeleted
}) {
  const guard = typeof requirePermission === 'function' ? requirePermission : () => (_req, _res, next) => next();
  const router = express.Router();
  const offlineFilePath = path.join(dataDir, 'contracts.json');
  let schemaPromise = null;

  function readOfflineStore() {
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    if (!fs.existsSync(offlineFilePath)) {
      const init = { templates: [], records: [], sequences: {} };
      fs.writeFileSync(offlineFilePath, JSON.stringify(init, null, 2), 'utf8');
      return init;
    }
    try {
      const raw = fs.readFileSync(offlineFilePath, 'utf8');
      const parsed = JSON.parse(raw || '{}');
      return {
        templates: Array.isArray(parsed.templates) ? parsed.templates : [],
        records: Array.isArray(parsed.records) ? parsed.records : [],
        sequences: parsed.sequences && typeof parsed.sequences === 'object' ? parsed.sequences : {}
      };
    } catch {
      return { templates: [], records: [], sequences: {} };
    }
  }

  function writeOfflineStore(store) {
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    fs.writeFileSync(offlineFilePath, JSON.stringify(store, null, 2), 'utf8');
  }

  async function ensureContractsSchema() {
    if (!dbPool) {
      readOfflineStore();
      return;
    }
    if (!schemaPromise) {
      schemaPromise = dbPool.query(`
        CREATE TABLE IF NOT EXISTS contract_templates (
          template_id TEXT NOT NULL,
          version TEXT NOT NULL DEFAULT 'v0.1',
          status TEXT NOT NULL DEFAULT 'DRAFT',
          name TEXT NOT NULL,
          description TEXT DEFAULT '',
          parent_template_id TEXT DEFAULT NULL,
          sort_order INTEGER NOT NULL DEFAULT 0,
          source_docx_key TEXT DEFAULT NULL,
          source_docx_name TEXT DEFAULT NULL,
          content_json JSONB NOT NULL DEFAULT '{}'::jsonb,
          page_setup JSONB NOT NULL DEFAULT '{}'::jsonb,
          numbering_rule JSONB NOT NULL DEFAULT '{}'::jsonb,
          master_slots JSONB NOT NULL DEFAULT '[]'::jsonb,
          fields JSONB NOT NULL DEFAULT '[]'::jsonb,
          auto_fields JSONB NOT NULL DEFAULT '[]'::jsonb,
          revision_history JSONB NOT NULL DEFAULT '[]'::jsonb,
          effective_date DATE DEFAULT NULL,
          created_by TEXT DEFAULT NULL,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          deleted_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
          deleted_by TEXT DEFAULT NULL,
          PRIMARY KEY (template_id, version)
        );

        CREATE TABLE IF NOT EXISTS document_sequences (
          scope_key TEXT NOT NULL,
          period_key TEXT NOT NULL,
          last_seq INTEGER NOT NULL DEFAULT 0,
          updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY (scope_key, period_key)
        );

        CREATE TABLE IF NOT EXISTS contract_records (
          id TEXT PRIMARY KEY,
          document_number TEXT NOT NULL DEFAULT '',
          title TEXT NOT NULL,
          template_id TEXT NOT NULL,
          template_version TEXT NOT NULL,
          parent_record_id TEXT DEFAULT NULL,
          parent_document_number TEXT DEFAULT '',
          parent_document_date TEXT DEFAULT '',
          status TEXT NOT NULL DEFAULT 'DRAFT',
          counterparty_name TEXT DEFAULT '',
          document_date TEXT NOT NULL DEFAULT '',
          slot_selections JSONB NOT NULL DEFAULT '{}'::jsonb,
          field_values JSONB NOT NULL DEFAULT '{}'::jsonb,
          manual_document_number BOOLEAN NOT NULL DEFAULT FALSE,
          custom_seq INTEGER DEFAULT NULL,
          snapshot JSONB DEFAULT NULL,
          void_reason TEXT DEFAULT NULL,
          voided_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
          voided_by TEXT DEFAULT NULL,
          created_by TEXT DEFAULT NULL,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          deleted_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
          deleted_by TEXT DEFAULT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_contract_records_active_updated ON contract_records(deleted_at, updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_contract_records_parent ON contract_records(parent_record_id);
        CREATE INDEX IF NOT EXISTS idx_contract_templates_active ON contract_templates(deleted_at, template_id, status);
        CREATE INDEX IF NOT EXISTS idx_contract_records_template ON contract_records(template_id, deleted_at);

        ALTER TABLE contract_templates ADD COLUMN IF NOT EXISTS parent_template_id TEXT DEFAULT NULL;
        ALTER TABLE contract_templates ADD COLUMN IF NOT EXISTS sort_order INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE contract_templates ADD COLUMN IF NOT EXISTS preview_data JSONB NOT NULL DEFAULT '{}'::jsonb;
        ALTER TABLE contract_records ADD COLUMN IF NOT EXISTS custom_seq INTEGER DEFAULT NULL;

        ALTER TABLE contract_templates ENABLE ROW LEVEL SECURITY;
        ALTER TABLE contract_records ENABLE ROW LEVEL SECURITY;
        ALTER TABLE document_sequences ENABLE ROW LEVEL SECURITY;
      `).catch((err) => {
        schemaPromise = null;
        throw err;
      });
    }
    await schemaPromise;
  }

  async function peekNextSequenceSeq(scopeKey, periodKey, minStart = 1) {
    const minSeq = Math.max(1, parseInt(minStart, 10) || 1);
    if (dbPool) {
      const result = await dbPool.query(
        'SELECT last_seq FROM document_sequences WHERE scope_key = $1 AND period_key = $2 LIMIT 1',
        [String(scopeKey), String(periodKey)]
      );
      const lastSeq = Number(result.rows[0]?.last_seq) || 0;
      return Math.max(lastSeq + 1, minSeq);
    }
    const store = readOfflineStore();
    const key = `${scopeKey}::${periodKey}`;
    const cur = Number(store.sequences[key]) || 0;
    return Math.max(cur + 1, minSeq);
  }

  async function allocateSequenceSeq(scopeKey, periodKey, minStart = 1) {
    const startFrom = Math.max(0, (parseInt(minStart, 10) || 1) - 1);
    if (dbPool) {
      const result = await dbPool.query(
        `INSERT INTO document_sequences (scope_key, period_key, last_seq)
         VALUES ($1, $2, $3 + 1)
         ON CONFLICT (scope_key, period_key) DO UPDATE SET
           last_seq = GREATEST(document_sequences.last_seq + 1, $3 + 1),
           updated_at = CURRENT_TIMESTAMP
         RETURNING last_seq`,
        [String(scopeKey), String(periodKey), startFrom]
      );
      return result.rows[0].last_seq;
    }
    const store = readOfflineStore();
    const key = `${scopeKey}::${periodKey}`;
    const cur = Number(store.sequences[key]) || 0;
    const next = Math.max(cur + 1, startFrom + 1);
    store.sequences[key] = next;
    writeOfflineStore(store);
    return next;
  }

  async function bumpSequenceAtLeast(scopeKey, periodKey, targetSeq) {
    const cleanTarget = Math.max(1, parseInt(String(targetSeq), 10) || 1);
    if (dbPool) {
      const result = await dbPool.query(
        `INSERT INTO document_sequences (scope_key, period_key, last_seq)
         VALUES ($1, $2, $3)
         ON CONFLICT (scope_key, period_key) DO UPDATE SET
           last_seq = GREATEST(document_sequences.last_seq, $3),
           updated_at = CURRENT_TIMESTAMP
         RETURNING last_seq`,
        [String(scopeKey), String(periodKey), cleanTarget]
      );
      return result.rows[0].last_seq;
    }
    const store = readOfflineStore();
    const key = `${scopeKey}::${periodKey}`;
    const cur = Number(store.sequences[key]) || 0;
    const next = Math.max(cur, cleanTarget);
    store.sequences[key] = next;
    writeOfflineStore(store);
    return next;
  }

  // GET /api/contracts/templates
  router.get('/templates', async (req, res) => {
    try {
      res.set('Cache-Control', 'no-store');
      await ensureContractsSchema();
      const isListMode = String(req.query.fields || '').toLowerCase() === 'list';
      const statusFilter = req.query.status ? String(req.query.status).trim().toUpperCase() : null;
      const mapper = isListMode ? mapTemplateListRow : mapTemplateRow;

      if (dbPool) {
        const selectCols = isListMode
          ? `template_id, version, status, name, description, parent_template_id, sort_order,
             source_docx_key, source_docx_name, master_slots, effective_date, created_by,
             created_at, updated_at, deleted_at, deleted_by`
          : '*';
        const result = statusFilter
          ? await dbPool.query(
              `SELECT ${selectCols} FROM contract_templates
               WHERE deleted_at IS NULL AND status = $1
               ORDER BY updated_at DESC, created_at DESC`,
              [statusFilter]
            )
          : await dbPool.query(
              `SELECT ${selectCols} FROM contract_templates
               WHERE deleted_at IS NULL
               ORDER BY updated_at DESC, created_at DESC`
            );
        return res.json(result.rows.map(mapper));
      }
      const store = readOfflineStore();
      const rows = store.templates
        .filter(t => !t.deleted_at && (!statusFilter || String(t.status || '').toUpperCase() === statusFilter))
        .sort((a, b) => new Date(b.updated_at || 0).getTime() - new Date(a.updated_at || 0).getTime())
        .map(mapper);
      return res.json(rows);
    } catch (err) {
      console.error('Error listing contract templates:', err);
      res.status(500).json({ error: 'Failed to load contract templates' });
    }
  });

  // GET /api/contracts/templates/docx-file (CORS-free proxy download from local disk or Cloudflare R2)
  router.get('/templates/docx-file', async (req, res) => {
    try {
      const key = String(req.query.key || '').trim();
      if (!/^(uploads\/contracts|local_contracts)\/[a-zA-Z0-9._-]+$/.test(key) || key.includes('..')) {
        return res.status(400).json({ error: 'Invalid .docx file key' });
      }

      if (key.startsWith('local_contracts/')) {
        const fileName = key.slice('local_contracts/'.length);
        const filePath = path.join(dataDir, 'contract-docx', fileName);
        if (!fs.existsSync(filePath)) {
          return res.status(404).json({ error: 'Original .docx file not found' });
        }
        const buf = fs.readFileSync(filePath);
        res.set('Cache-Control', 'no-store');
        res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
        return res.send(buf);
      }

      if (!r2Client || !r2BucketName || !GetObjectCommand) {
        return res.status(503).json({ error: 'Cloudflare R2 is not configured on this server.' });
      }
      const s3Res = await r2Client.send(new GetObjectCommand({ Bucket: r2BucketName, Key: key }));
      if (!s3Res || !s3Res.Body) {
        return res.status(404).json({ error: 'Original .docx file not found in R2' });
      }
      const bytes = await s3Res.Body.transformToByteArray();
      res.set('Cache-Control', 'no-store');
      res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      return res.send(Buffer.from(bytes));
    } catch (err) {
      console.error('Error fetching .docx binary:', err);
      res.status(500).json({ error: 'Failed to read original .docx file' });
    }
  });

  // GET /api/contracts/templates/:templateId/next-number
  router.get('/templates/:templateId/next-number', async (req, res) => {
    try {
      res.set('Cache-Control', 'no-store');
      await ensureContractsSchema();
      const { templateId } = req.params;
      const requestedVersion = req.query.version ? String(req.query.version).trim() : null;
      const dateParam = req.query.date ? String(req.query.date).slice(0, 10) : '';
      const parentRecordId = req.query.parentRecordId ? String(req.query.parentRecordId).trim() : null;
      const parentDocumentNumber = req.query.parentDocumentNumber ? String(req.query.parentDocumentNumber).trim() : '';

      let tplRow = null;
      if (dbPool) {
        if (requestedVersion) {
          const result = await dbPool.query(
            `SELECT template_id, version, status, parent_template_id, numbering_rule, updated_at
             FROM contract_templates
             WHERE template_id = $1 AND version = $2 AND deleted_at IS NULL
             LIMIT 1`,
            [templateId, requestedVersion]
          );
          tplRow = result.rows[0] || null;
        } else {
          const result = await dbPool.query(
            `SELECT template_id, version, status, parent_template_id, numbering_rule, updated_at
             FROM contract_templates
             WHERE template_id = $1 AND deleted_at IS NULL`,
            [templateId]
          );
          tplRow = result.rows.length > 0 ? sortTemplateRows(result.rows)[0] : null;
        }
      } else {
        const store = readOfflineStore();
        const rows = store.templates.filter(t => t.template_id === templateId && !t.deleted_at);
        tplRow = requestedVersion
          ? (rows.find(t => t.version === requestedVersion) || null)
          : (rows.length > 0 ? sortTemplateRows(rows)[0] : null);
      }

      if (!tplRow) return res.status(404).json({ error: 'Contract template not found' });

      const tpl = {
        templateId: tplRow.template_id || tplRow.templateId,
        parentTemplateId: tplRow.parent_template_id ?? tplRow.parentTemplateId ?? null,
        numberingRule: { ...DEFAULT_NUMBERING_RULE, ...parseJsonCol(tplRow.numbering_rule ?? tplRow.numberingRule, {}) }
      };
      const parsedDate = dateParam ? new Date(`${dateParam}T00:00:00`) : new Date();
      const refDate = Number.isNaN(parsedDate.getTime()) ? new Date() : parsedDate;
      const scopeKey = resolveSequenceScopeKey(tpl, tpl.numberingRule);
      const periodKey = computePeriodKey(tpl.numberingRule.resetCycle || 'yearly', refDate, {
        parentRecordId,
        parentDocumentNumber
      });
      const nextSeq = await peekNextSequenceSeq(scopeKey, periodKey, tpl.numberingRule.nextSeq || 1);
      const previewNumber = formatDocNumberFromRule(tpl.numberingRule, nextSeq, refDate, { parentDocumentNumber });
      return res.json({ nextSeq, previewNumber, scopeKey, periodKey });
    } catch (err) {
      console.error('Error computing next contract number:', err);
      res.status(500).json({ error: 'Failed to preview next contract number' });
    }
  });

  // GET /api/contracts/templates/:templateId/versions
  router.get('/templates/:templateId/versions', async (req, res) => {
    try {
      res.set('Cache-Control', 'no-store');
      await ensureContractsSchema();
      const { templateId } = req.params;

      if (dbPool) {
        const result = await dbPool.query(
          `SELECT template_id, version, status, name, effective_date, created_by, updated_at, revision_history
           FROM contract_templates
           WHERE template_id = $1 AND deleted_at IS NULL`,
          [templateId]
        );
        return res.json(sortTemplateRows(result.rows).map(mapVersionSummary));
      }

      const store = readOfflineStore();
      const rows = store.templates.filter(t => t.template_id === templateId && !t.deleted_at);
      return res.json(sortTemplateRows(rows).map(mapVersionSummary));
    } catch (err) {
      console.error('Error listing contract template versions:', err);
      res.status(500).json({ error: 'Failed to load template versions' });
    }
  });

  // GET /api/contracts/templates/:templateId/family
  router.get('/templates/:templateId/family', async (req, res) => {
    try {
      res.set('Cache-Control', 'no-store');
      await ensureContractsSchema();
      const { templateId } = req.params;

      const buildFamilyResponse = (rows, rootId) => {
        const grouped = new Map();
        for (const r of rows) {
          const tid = r.template_id || r.templateId;
          if (!grouped.has(tid)) grouped.set(tid, []);
          grouped.get(tid).push(r);
        }
        const members = [];
        for (const [tid, list] of grouped.entries()) {
          const top = sortTemplateRows(list)[0];
          members.push({
            templateId: tid,
            version: top.version || 'v0.1',
            status: top.status || 'DRAFT',
            name: top.name || tid,
            parentTemplateId: top.parent_template_id ?? top.parentTemplateId ?? null,
            sortOrder: Number(top.sort_order ?? top.sortOrder ?? 0) || 0
          });
        }
        members.sort((a, b) => {
          if (a.templateId === rootId) return -1;
          if (b.templateId === rootId) return 1;
          const oDiff = a.sortOrder - b.sortOrder;
          return oDiff !== 0 ? oDiff : a.templateId.localeCompare(b.templateId);
        });
        return members;
      };

      if (dbPool) {
        const selfRes = await dbPool.query(
          `SELECT template_id, parent_template_id FROM contract_templates
           WHERE template_id = $1 AND deleted_at IS NULL LIMIT 1`,
          [templateId]
        );
        if (selfRes.rows.length === 0) return res.json([]);
        const rootId = selfRes.rows[0].parent_template_id || templateId;
        const famRes = await dbPool.query(
          `SELECT template_id, version, status, name, parent_template_id, sort_order, updated_at
           FROM contract_templates
           WHERE (template_id = $1 OR parent_template_id = $1) AND deleted_at IS NULL`,
          [rootId]
        );
        return res.json(buildFamilyResponse(famRes.rows, rootId));
      }

      const store = readOfflineStore();
      const nonDeleted = store.templates.filter(t => !t.deleted_at);
      const selfRow = nonDeleted.find(t => t.template_id === templateId);
      if (!selfRow) return res.json([]);
      const rootId = selfRow.parent_template_id || templateId;
      const famRows = nonDeleted.filter(t => t.template_id === rootId || t.parent_template_id === rootId);
      return res.json(buildFamilyResponse(famRows, rootId));
    } catch (err) {
      console.error('Error fetching contract family:', err);
      res.status(500).json({ error: 'Failed to load contract kit' });
    }
  });

  function sanitizeRenamePrefix(raw) {
    return String(raw || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/gi, 'D')
      .toUpperCase()
      .replace(/[^A-Z]/g, '')
      .slice(0, 3);
  }

  function allocateNextRootId(allIds, prefix) {
    const regex = new RegExp(`^${prefix}-(\\d+)$`, 'i');
    let maxNum = 0;
    for (const id of allIds) {
      const m = String(id || '').trim().match(regex);
      if (m) {
        const n = parseInt(m[1], 10);
        if (n > maxNum) maxNum = n;
      }
    }
    const used = new Set(allIds.map(id => String(id || '').trim().toLowerCase()));
    let num = maxNum + 1;
    let candidate = `${prefix}-${String(num).padStart(2, '0')}`;
    while (used.has(candidate.toLowerCase())) {
      num += 1;
      candidate = `${prefix}-${String(num).padStart(2, '0')}`;
    }
    return candidate;
  }

  function allocateNextChildId(newParentId, oldChildId, oldParentId, usedSet) {
    const oldPrefix = `${oldParentId}-`;
    if (oldChildId.toLowerCase().startsWith(oldPrefix.toLowerCase())) {
      const candidate = `${newParentId}${oldChildId.slice(oldParentId.length)}`;
      if (!usedSet.has(candidate.toLowerCase())) {
        usedSet.add(candidate.toLowerCase());
        return candidate;
      }
    }
    let seq = 1;
    while (true) {
      const candidate = `${newParentId}-${String(seq).padStart(2, '0')}`;
      if (!usedSet.has(candidate.toLowerCase())) {
        usedSet.add(candidate.toLowerCase());
        return candidate;
      }
      seq += 1;
    }
  }

  // PATCH /api/contracts/templates/:templateId/parent
  router.patch('/templates/:templateId/parent', guard('design_contracts'), async (req, res) => {
    try {
      await ensureContractsSchema();
      const { templateId } = req.params;
      const rawParent = req.body?.parentTemplateId;
      const parentTemplateId = rawParent ? String(rawParent).trim() : null;
      const explicitSortOrder = req.body?.sortOrder;

      if (parentTemplateId === templateId) {
        return res.status(400).json({ error: 'A template cannot attach to itself.' });
      }

      if (dbPool) {
        const curRes = await dbPool.query(
          'SELECT version, status, parent_template_id FROM contract_templates WHERE template_id = $1 AND deleted_at IS NULL',
          [templateId]
        );
        if (curRes.rows.length === 0) return res.status(404).json({ error: 'Template not found' });
        const prevParentId = curRes.rows[0].parent_template_id || null;

        let nextSortOrder = Number.isFinite(Number(explicitSortOrder)) ? Number(explicitSortOrder) : 0;
        if (parentTemplateId) {
          const ownChildrenRes = await dbPool.query(
            'SELECT template_id FROM contract_templates WHERE parent_template_id = $1 AND deleted_at IS NULL LIMIT 1',
            [templateId]
          );
          if (ownChildrenRes.rows.length > 0) {
            return res.status(400).json({ error: 'Templates that already have child documents cannot be attached under another contract.' });
          }
          const parentRes = await dbPool.query(
            'SELECT template_id, parent_template_id FROM contract_templates WHERE template_id = $1 AND deleted_at IS NULL LIMIT 1',
            [parentTemplateId]
          );
          if (parentRes.rows.length === 0) return res.status(404).json({ error: 'Parent contract template not found' });
          if (parentRes.rows[0].parent_template_id) {
            return res.status(400).json({ error: 'Cannot attach to a child document (max 2 levels).' });
          }
          if (explicitSortOrder === undefined || explicitSortOrder === null) {
            const maxRes = await dbPool.query(
              'SELECT COALESCE(MAX(sort_order), 0) AS max_sort FROM contract_templates WHERE parent_template_id = $1 AND deleted_at IS NULL',
              [parentTemplateId]
            );
            nextSortOrder = (Number(maxRes.rows[0]?.max_sort) || 0) + 1;
          }
        }

        const recCheck = await dbPool.query('SELECT 1 FROM contract_records WHERE template_id = $1 LIMIT 1', [templateId]);
        const canReId = curRes.rows.every(r => r.status === 'DRAFT') && recCheck.rows.length === 0;
        let newTemplateId = templateId;
        if (canReId && parentTemplateId && !templateId.toLowerCase().startsWith(`${parentTemplateId.toLowerCase()}-`)) {
          const allRes = await dbPool.query('SELECT DISTINCT template_id FROM contract_templates');
          const usedSet = new Set(allRes.rows.map(r => String(r.template_id || '').trim().toLowerCase()));
          newTemplateId = allocateNextChildId(parentTemplateId, templateId, '__none__', usedSet);
        } else if (canReId && !parentTemplateId && prevParentId && templateId.toLowerCase().startsWith(`${prevParentId.toLowerCase()}-`)) {
          const allRes = await dbPool.query('SELECT DISTINCT template_id FROM contract_templates');
          const allIds = allRes.rows.map(r => r.template_id);
          newTemplateId = allocateNextRootId(allIds, 'HD');
        }

        if (newTemplateId !== templateId) {
          const client = await dbPool.connect();
          try {
            await client.query('BEGIN');
            await client.query(
              'UPDATE contract_templates SET template_id = $2, parent_template_id = $3, sort_order = $4, updated_at = CURRENT_TIMESTAMP WHERE template_id = $1 AND deleted_at IS NULL',
              [templateId, newTemplateId, parentTemplateId, nextSortOrder]
            );
            await client.query('COMMIT');
          } catch (txErr) {
            await client.query('ROLLBACK').catch(() => {});
            throw txErr;
          } finally {
            client.release();
          }
        } else {
          await dbPool.query(
            'UPDATE contract_templates SET parent_template_id = $2, sort_order = $3, updated_at = CURRENT_TIMESTAMP WHERE template_id = $1 AND deleted_at IS NULL',
            [templateId, parentTemplateId, nextSortOrder]
          );
        }

        return res.json({
          success: true,
          oldTemplateId: templateId,
          templateId: newTemplateId,
          newTemplateId,
          parentTemplateId,
          sortOrder: nextSortOrder
        });
      }

      const store = readOfflineStore();
      const nonDeleted = store.templates.filter(t => !t.deleted_at);
      const targetRows = nonDeleted.filter(t => t.template_id === templateId);
      if (targetRows.length === 0) {
        return res.status(404).json({ error: 'Template not found' });
      }
      const prevParentId = targetRows[0].parent_template_id || null;
      let nextSortOrder = Number.isFinite(Number(explicitSortOrder)) ? Number(explicitSortOrder) : 0;
      if (parentTemplateId) {
        if (nonDeleted.some(t => t.parent_template_id === templateId)) {
          return res.status(400).json({ error: 'Templates that already have child documents cannot be attached under another contract.' });
        }
        const parentRow = nonDeleted.find(t => t.template_id === parentTemplateId);
        if (!parentRow) return res.status(404).json({ error: 'Parent contract template not found' });
        if (parentRow.parent_template_id) {
          return res.status(400).json({ error: 'Cannot attach to a child document (max 2 levels).' });
        }
        if (explicitSortOrder === undefined || explicitSortOrder === null) {
          const maxSort = nonDeleted
            .filter(t => t.parent_template_id === parentTemplateId)
            .reduce((m, t) => Math.max(m, Number(t.sort_order) || 0), 0);
          nextSortOrder = maxSort + 1;
        }
      }
      const hasRecords = store.records.some(r => r.template_id === templateId);
      const canReId = targetRows.every(r => r.status === 'DRAFT') && !hasRecords;
      let newTemplateId = templateId;
      if (canReId && parentTemplateId && !templateId.toLowerCase().startsWith(`${parentTemplateId.toLowerCase()}-`)) {
        const usedSet = new Set(store.templates.map(t => String(t.template_id || '').trim().toLowerCase()));
        newTemplateId = allocateNextChildId(parentTemplateId, templateId, '__none__', usedSet);
      } else if (canReId && !parentTemplateId && prevParentId && templateId.toLowerCase().startsWith(`${prevParentId.toLowerCase()}-`)) {
        const allIds = store.templates.map(t => t.template_id);
        newTemplateId = allocateNextRootId(allIds, 'HD');
      }
      const now = new Date().toISOString();
      store.templates.forEach(t => {
        if (t.template_id === templateId && !t.deleted_at) {
          t.template_id = newTemplateId;
          t.parent_template_id = parentTemplateId;
          t.sort_order = nextSortOrder;
          t.updated_at = now;
        }
      });
      writeOfflineStore(store);
      return res.json({
        success: true,
        oldTemplateId: templateId,
        templateId: newTemplateId,
        newTemplateId,
        parentTemplateId,
        sortOrder: nextSortOrder
      });
    } catch (err) {
      console.error('Error updating contract parent:', err);
      res.status(500).json({ error: 'Failed to update parent contract' });
    }
  });

  // PATCH /api/contracts/templates/:templateId/rename
  router.patch('/templates/:templateId/rename', guard('design_contracts'), async (req, res) => {
    try {
      await ensureContractsSchema();
      const { templateId } = req.params;
      const prefix = sanitizeRenamePrefix(req.body?.prefix);
      if (!/^[A-Z]{2,3}$/.test(prefix)) {
        return res.status(400).json({ error: 'Template prefix must be 2–3 uppercase letters (A–Z).' });
      }
      const samePrefixRegex = new RegExp(`^${prefix}-\\d+$`, 'i');

      if (dbPool) {
        const curRes = await dbPool.query(
          `SELECT template_id, parent_template_id FROM contract_templates
           WHERE template_id = $1 AND deleted_at IS NULL LIMIT 1`,
          [templateId]
        );
        if (curRes.rows.length === 0) return res.status(404).json({ error: 'Template not found' });
        if (curRes.rows[0].parent_template_id) {
          return res.status(400).json({ error: 'Child templates inherit their parent template code.' });
        }
        if (samePrefixRegex.test(templateId)) {
          return res.json({ success: true, oldTemplateId: templateId, newTemplateId: templateId, renamedChildren: [] });
        }

        const allRes = await dbPool.query('SELECT DISTINCT template_id FROM contract_templates');
        const allIds = allRes.rows.map(r => r.template_id);
        const usedSet = new Set(allIds.map(id => String(id || '').trim().toLowerCase()));
        const newTemplateId = allocateNextRootId(allIds, prefix);
        usedSet.add(newTemplateId.toLowerCase());

        const childRes = await dbPool.query(
          `SELECT DISTINCT template_id FROM contract_templates
           WHERE parent_template_id = $1 AND deleted_at IS NULL
           ORDER BY template_id`,
          [templateId]
        );
        const oldPrefix = `${templateId.toLowerCase()}-`;
        const renamedChildren = [];
        for (const row of childRes.rows) {
          const oldChildId = row.template_id;
          if (!String(oldChildId || '').toLowerCase().startsWith(oldPrefix)) continue;
          const newChildId = allocateNextChildId(newTemplateId, oldChildId, templateId, usedSet);
          renamedChildren.push({ oldChildId, newChildId });
        }

        const client = await dbPool.connect();
        try {
          await client.query('BEGIN');
          await client.query(
            `UPDATE contract_templates SET template_id = $2, updated_at = CURRENT_TIMESTAMP
             WHERE template_id = $1 AND deleted_at IS NULL`,
            [templateId, newTemplateId]
          );
          await client.query(
            `UPDATE contract_templates SET parent_template_id = $2, updated_at = CURRENT_TIMESTAMP
             WHERE parent_template_id = $1 AND deleted_at IS NULL`,
            [templateId, newTemplateId]
          );
          await client.query(
            'UPDATE contract_records SET template_id = $2 WHERE template_id = $1',
            [templateId, newTemplateId]
          );
          await client.query(
            `UPDATE document_sequences SET scope_key = $2
             WHERE scope_key = $1
               AND NOT EXISTS (
                 SELECT 1 FROM document_sequences d2
                 WHERE d2.scope_key = $2 AND d2.period_key = document_sequences.period_key
               )`,
            [templateId, newTemplateId]
          );
          await client.query(
            `UPDATE document_sequences
             SET scope_key = $2 || SUBSTRING(scope_key FROM LENGTH($1) + 1)
             WHERE scope_key LIKE $3
               AND NOT EXISTS (
                 SELECT 1 FROM document_sequences d2
                 WHERE d2.scope_key = ($2 || SUBSTRING(document_sequences.scope_key FROM LENGTH($1) + 1))
                   AND d2.period_key = document_sequences.period_key
               )`,
            [templateId, newTemplateId, `${templateId}:%`]
          );
          for (const { oldChildId, newChildId } of renamedChildren) {
            await client.query(
              `UPDATE contract_templates SET template_id = $2, updated_at = CURRENT_TIMESTAMP
               WHERE template_id = $1 AND deleted_at IS NULL`,
              [oldChildId, newChildId]
            );
            await client.query(
              'UPDATE contract_records SET template_id = $2 WHERE template_id = $1',
              [oldChildId, newChildId]
            );
            await client.query(
              `UPDATE document_sequences SET scope_key = $2
               WHERE scope_key = $1
                 AND NOT EXISTS (
                   SELECT 1 FROM document_sequences d2
                   WHERE d2.scope_key = $2 AND d2.period_key = document_sequences.period_key
                 )`,
              [oldChildId, newChildId]
            );
          }
          await client.query('COMMIT');
        } catch (txErr) {
          await client.query('ROLLBACK');
          throw txErr;
        } finally {
          client.release();
        }

        if (typeof onContractTemplatesRenamed === 'function') {
          await onContractTemplatesRenamed([
            { oldId: templateId, newId: newTemplateId },
            ...renamedChildren.map(c => ({ oldId: c.oldChildId, newId: c.newChildId }))
          ]);
        }

        return res.json({ success: true, oldTemplateId: templateId, newTemplateId, renamedChildren });
      }

      const store = readOfflineStore();
      const activeRows = store.templates.filter(t => t.template_id === templateId && !t.deleted_at);
      if (activeRows.length === 0) return res.status(404).json({ error: 'Template not found' });
      if (activeRows[0].parent_template_id) {
        return res.status(400).json({ error: 'Child templates inherit their parent template code.' });
      }
      if (samePrefixRegex.test(templateId)) {
        return res.json({ success: true, oldTemplateId: templateId, newTemplateId: templateId, renamedChildren: [] });
      }

      const allIds = Array.from(new Set(store.templates.map(t => t.template_id)));
      const usedSet = new Set(allIds.map(id => String(id || '').trim().toLowerCase()));
      const newTemplateId = allocateNextRootId(allIds, prefix);
      usedSet.add(newTemplateId.toLowerCase());

      const childIds = Array.from(
        new Set(
          store.templates
            .filter(t => t.parent_template_id === templateId && !t.deleted_at)
            .map(t => t.template_id)
        )
      ).sort();
      const oldPrefix = `${templateId.toLowerCase()}-`;
      const renamedChildren = [];
      for (const oldChildId of childIds) {
        if (!String(oldChildId || '').toLowerCase().startsWith(oldPrefix)) continue;
        const newChildId = allocateNextChildId(newTemplateId, oldChildId, templateId, usedSet);
        renamedChildren.push({ oldChildId, newChildId });
      }

      const childRenameMap = new Map(renamedChildren.map(c => [c.oldChildId, c.newChildId]));
      const now = new Date().toISOString();
      store.templates.forEach(t => {
        if (t.deleted_at) return;
        if (t.template_id === templateId) {
          t.template_id = newTemplateId;
          t.updated_at = now;
        } else if (t.parent_template_id === templateId) {
          t.parent_template_id = newTemplateId;
          if (childRenameMap.has(t.template_id)) {
            t.template_id = childRenameMap.get(t.template_id);
          }
          t.updated_at = now;
        }
      });
      store.records.forEach(r => {
        if (r.template_id === templateId) r.template_id = newTemplateId;
        else if (childRenameMap.has(r.template_id)) r.template_id = childRenameMap.get(r.template_id);
      });
      const migrateSeq = (oldScope, newScope) => {
        const exactPrefix = `${oldScope}::`;
        const seriesPrefix = `${oldScope}:`;
        for (const k of Object.keys(store.sequences || {})) {
          if (!k.startsWith(exactPrefix) && !k.startsWith(seriesPrefix)) continue;
          const nextKey = `${newScope}${k.slice(oldScope.length)}`;
          if (store.sequences[nextKey] === undefined) {
            store.sequences[nextKey] = store.sequences[k];
            delete store.sequences[k];
          }
        }
      };
      migrateSeq(templateId, newTemplateId);
      for (const { oldChildId, newChildId } of renamedChildren) {
        migrateSeq(oldChildId, newChildId);
      }

      writeOfflineStore(store);
      if (typeof onContractTemplatesRenamed === 'function') {
        await onContractTemplatesRenamed([
          { oldId: templateId, newId: newTemplateId },
          ...renamedChildren.map(c => ({ oldId: c.oldChildId, newId: c.newChildId }))
        ]);
      }
      return res.json({ success: true, oldTemplateId: templateId, newTemplateId, renamedChildren });
    } catch (err) {
      console.error('Error renaming contract template:', err);
      res.status(500).json({ error: 'Failed to rename template code' });
    }
  });

  // GET /api/contracts/templates/:templateId
  router.get('/templates/:templateId', async (req, res) => {
    try {
      res.set('Cache-Control', 'no-store');
      await ensureContractsSchema();
      const { templateId } = req.params;
      const version = req.query.version ? String(req.query.version) : null;
      const statusFilter = req.query.status ? String(req.query.status).trim().toUpperCase() : null;

      if (dbPool) {
        const result = version
          ? statusFilter
            ? await dbPool.query(
                'SELECT * FROM contract_templates WHERE template_id = $1 AND version = $2 AND status = $3 AND deleted_at IS NULL LIMIT 1',
                [templateId, version, statusFilter]
              )
            : await dbPool.query(
                'SELECT * FROM contract_templates WHERE template_id = $1 AND version = $2 AND deleted_at IS NULL',
                [templateId, version]
              )
          : statusFilter
            ? await dbPool.query(
                `SELECT * FROM contract_templates
                 WHERE template_id = $1 AND status = $2 AND deleted_at IS NULL
                 ORDER BY updated_at DESC
                 LIMIT 1`,
                [templateId, statusFilter]
              )
            : await dbPool.query(
                `SELECT * FROM contract_templates
                 WHERE template_id = $1 AND deleted_at IS NULL
                 ORDER BY CASE WHEN status = 'DRAFT' THEN 0 WHEN status = 'ACTIVE' THEN 1 ELSE 2 END, updated_at DESC
                 LIMIT 1`,
                [templateId]
              );
        if (result.rows.length === 0) return res.status(404).json({ error: 'Template not found' });
        return res.json(mapTemplateRow(result.rows[0]));
      }

      const store = readOfflineStore();
      const candidates = store.templates.filter(t => t.template_id === templateId && !t.deleted_at);
      const match = version
        ? candidates.find(t => t.version === version && (!statusFilter || String(t.status || '').toUpperCase() === statusFilter))
        : statusFilter
          ? candidates
              .filter(t => String(t.status || '').toUpperCase() === statusFilter)
              .sort((a, b) => new Date(b.updated_at || 0).getTime() - new Date(a.updated_at || 0).getTime())[0]
          : candidates.sort((a, b) => {
              const rank = s => (s === 'DRAFT' ? 0 : s === 'ACTIVE' ? 1 : 2);
              const rDiff = rank(a.status) - rank(b.status);
              return rDiff !== 0 ? rDiff : new Date(b.updated_at || 0).getTime() - new Date(a.updated_at || 0).getTime();
            })[0];
      if (!match) return res.status(404).json({ error: 'Template not found' });
      return res.json(mapTemplateRow(match));
    } catch (err) {
      console.error('Error fetching contract template:', err);
      res.status(500).json({ error: 'Failed to load contract template' });
    }
  });

  // POST /api/contracts/templates (Upsert draft/version)
  router.post('/templates', guard('design_contracts'), async (req, res) => {
    try {
      await ensureContractsSchema();
      const body = req.body || {};
      const templateId = String(body.templateId || '').trim();
      const version = String(body.version || 'v0.1').trim();
      const name = String(body.name || '').trim();
      if (!templateId || !name) {
        return res.status(400).json({ error: 'templateId and name are required.' });
      }

      const status = body.status || 'DRAFT';
      const description = String(body.description || '');
      const parentTemplateId = body.parentTemplateId ? String(body.parentTemplateId).trim() : null;
      const sortOrder = Number.isFinite(Number(body.sortOrder)) ? Number(body.sortOrder) : 0;
      const sourceDocxKey = body.sourceDocxKey || null;
      const sourceDocxName = body.sourceDocxName || null;
      const contentJson = body.contentJson || {};
      const pageSetup = { ...DEFAULT_PAGE_SETUP, ...(body.pageSetup || {}) };
      const numberingRule = { ...DEFAULT_NUMBERING_RULE, ...(body.numberingRule || {}) };
      const masterSlots = Array.isArray(body.masterSlots) ? body.masterSlots : [];
      const fields = Array.isArray(body.fields) ? body.fields : [];
      const autoFields = Array.isArray(body.autoFields) ? body.autoFields : [];
      const previewData = body.previewData && typeof body.previewData === 'object' && !Array.isArray(body.previewData) ? body.previewData : {};
      const revisionHistory = Array.isArray(body.revisionHistory) ? body.revisionHistory : [];
      const effectiveDate = body.effectiveDate || null;
      const createdBy = body.createdBy || null;

      if (dbPool) {
        const upserted = await dbPool.query(
          `INSERT INTO contract_templates (
             template_id, version, status, name, description,
             parent_template_id, sort_order,
             source_docx_key, source_docx_name, content_json, page_setup,
             numbering_rule, master_slots, fields, auto_fields, preview_data,
             revision_history, effective_date, created_by, deleted_at, deleted_by
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11::jsonb, $12::jsonb, $13::jsonb, $14::jsonb, $15::jsonb, $16::jsonb, $17::jsonb, $18, $19, NULL, NULL)
           ON CONFLICT (template_id, version) DO UPDATE SET
             status = EXCLUDED.status,
             name = EXCLUDED.name,
             description = EXCLUDED.description,
             parent_template_id = EXCLUDED.parent_template_id,
             sort_order = EXCLUDED.sort_order,
             source_docx_key = EXCLUDED.source_docx_key,
             source_docx_name = EXCLUDED.source_docx_name,
             content_json = EXCLUDED.content_json,
             page_setup = EXCLUDED.page_setup,
             numbering_rule = EXCLUDED.numbering_rule,
             master_slots = EXCLUDED.master_slots,
             fields = EXCLUDED.fields,
             auto_fields = EXCLUDED.auto_fields,
             preview_data = EXCLUDED.preview_data,
             revision_history = EXCLUDED.revision_history,
             effective_date = EXCLUDED.effective_date,
             deleted_at = NULL,
             deleted_by = NULL,
             updated_at = CURRENT_TIMESTAMP
           RETURNING *`,
          [
            templateId, version, status, name, description,
            parentTemplateId, sortOrder,
            sourceDocxKey, sourceDocxName, JSON.stringify(contentJson), JSON.stringify(pageSetup),
            JSON.stringify(numberingRule), JSON.stringify(masterSlots), JSON.stringify(fields), JSON.stringify(autoFields),
            JSON.stringify(previewData), JSON.stringify(revisionHistory), effectiveDate, createdBy
          ]
        );
        return res.json(mapTemplateRow(upserted.rows[0]));
      }

      const store = readOfflineStore();
      const now = new Date().toISOString();
      const idx = store.templates.findIndex(t => t.template_id === templateId && t.version === version);
      const record = {
        template_id: templateId,
        version,
        status,
        name,
        description,
        parent_template_id: parentTemplateId,
        sort_order: sortOrder,
        source_docx_key: sourceDocxKey,
        source_docx_name: sourceDocxName,
        content_json: contentJson,
        page_setup: pageSetup,
        numbering_rule: numberingRule,
        master_slots: masterSlots,
        fields,
        auto_fields: autoFields,
        preview_data: previewData,
        revision_history: revisionHistory,
        effective_date: effectiveDate,
        created_by: createdBy,
        created_at: idx >= 0 ? store.templates[idx].created_at : now,
        updated_at: now,
        deleted_at: null,
        deleted_by: null
      };
      if (idx >= 0) {
        store.templates[idx] = record;
      } else {
        store.templates.push(record);
      }
      writeOfflineStore(store);
      return res.json(mapTemplateRow(record));
    } catch (err) {
      console.error('Error saving contract template:', err);
      res.status(500).json({ error: 'Failed to save contract template' });
    }
  });

  // POST /api/contracts/templates/:templateId/publish
  router.post('/templates/:templateId/publish', guard('design_contracts'), async (req, res) => {
    try {
      await ensureContractsSchema();
      const { templateId } = req.params;
      const {
        version = 'v0.1',
        bumpType = 'minor',
        author = 'Administrator',
        change = 'Published template',
        effectiveDate = null
      } = req.body || {};
      const today = effectiveDate || new Date().toISOString().slice(0, 10);

      if (dbPool) {
        const allRes = await dbPool.query(
          'SELECT * FROM contract_templates WHERE template_id = $1 AND deleted_at IS NULL',
          [templateId]
        );
        const curRaw = allRes.rows.find(r => r.version === version);
        if (!curRaw) return res.status(404).json({ error: 'Draft version not found' });
        const cur = mapTemplateRow(curRaw);

        const nextVersion = computeNextTemplateVersion({
          currentVersion: version,
          existingVersions: allRes.rows.map(r => r.version),
          mode: 'publish',
          bumpType: bumpType === 'major' ? 'major' : 'minor'
        });

        const revEntry = { version: nextVersion, date: today, author, change };
        const cleanPrev = (cur.revisionHistory || [])
          .filter(r => r && r.version !== nextVersion)
          .map(({ contentJson: _drop, ...meta }) => meta);
        const nextHistory = [revEntry, ...cleanPrev];

        await dbPool.query(
          `UPDATE contract_templates SET status = 'ARCHIVED', updated_at = CURRENT_TIMESTAMP
           WHERE template_id = $1 AND status = 'ACTIVE' AND deleted_at IS NULL`,
          [templateId]
        );

        let publishedRow;
        if (nextVersion !== version) {
          await dbPool.query('DELETE FROM contract_templates WHERE template_id = $1 AND version = $2', [templateId, version]);
          await dbPool.query('DELETE FROM contract_templates WHERE template_id = $1 AND version = $2 AND deleted_at IS NOT NULL', [templateId, nextVersion]);
          const ins = await dbPool.query(
            `INSERT INTO contract_templates (
               template_id, version, status, name, description,
               parent_template_id, sort_order,
               source_docx_key, source_docx_name, content_json, page_setup,
               numbering_rule, master_slots, fields, auto_fields, preview_data,
               revision_history, effective_date, created_by
             )
             VALUES ($1, $2, 'ACTIVE', $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb, $11::jsonb, $12::jsonb, $13::jsonb, $14::jsonb, $15::jsonb, $16::jsonb, $17, $18)
             ON CONFLICT (template_id, version) DO UPDATE SET
               status = 'ACTIVE',
               name = EXCLUDED.name,
               description = EXCLUDED.description,
               parent_template_id = EXCLUDED.parent_template_id,
               sort_order = EXCLUDED.sort_order,
               source_docx_key = EXCLUDED.source_docx_key,
               source_docx_name = EXCLUDED.source_docx_name,
               content_json = EXCLUDED.content_json,
               page_setup = EXCLUDED.page_setup,
               numbering_rule = EXCLUDED.numbering_rule,
               master_slots = EXCLUDED.master_slots,
               fields = EXCLUDED.fields,
               auto_fields = EXCLUDED.auto_fields,
               preview_data = EXCLUDED.preview_data,
               revision_history = EXCLUDED.revision_history,
               effective_date = EXCLUDED.effective_date,
               deleted_at = NULL,
               deleted_by = NULL,
               updated_at = CURRENT_TIMESTAMP
             RETURNING *`,
            [
              templateId, nextVersion, cur.name, cur.description,
              cur.parentTemplateId || null, cur.sortOrder || 0,
              cur.sourceDocxKey, cur.sourceDocxName, JSON.stringify(cur.contentJson), JSON.stringify(cur.pageSetup),
              JSON.stringify(cur.numberingRule), JSON.stringify(cur.masterSlots), JSON.stringify(cur.fields),
              JSON.stringify(cur.autoFields), JSON.stringify(cur.previewData || {}), JSON.stringify(nextHistory), today, cur.createdBy
            ]
          );
          publishedRow = ins.rows[0];
        } else {
          const upd = await dbPool.query(
            `UPDATE contract_templates
             SET status = 'ACTIVE', effective_date = $3, revision_history = $4::jsonb, updated_at = CURRENT_TIMESTAMP
             WHERE template_id = $1 AND version = $2
             RETURNING *`,
            [templateId, version, today, JSON.stringify(nextHistory)]
          );
          publishedRow = upd.rows[0];
        }
        return res.json(mapTemplateRow(publishedRow));
      }

      const store = readOfflineStore();
      const nonDeleted = store.templates.filter(t => t.template_id === templateId && !t.deleted_at);
      const targetRow = nonDeleted.find(t => t.version === version);
      if (!targetRow) return res.status(404).json({ error: 'Draft version not found' });

      const nextVersion = computeNextTemplateVersion({
        currentVersion: version,
        existingVersions: nonDeleted.map(t => t.version),
        mode: 'publish',
        bumpType: bumpType === 'major' ? 'major' : 'minor'
      });

      const cur = mapTemplateRow(targetRow);
      const revEntry = { version: nextVersion, date: today, author, change };
      const cleanPrev = (cur.revisionHistory || [])
        .filter(r => r && r.version !== nextVersion)
        .map(({ contentJson: _drop, ...meta }) => meta);
      const nextHistory = [revEntry, ...cleanPrev];

      // Remove any soft-deleted tombstone occupying nextVersion so keys remain unique
      store.templates = store.templates.filter(
        t => !(t.template_id === templateId && t.version === nextVersion && t.deleted_at)
      );
      store.templates.forEach(t => {
        if (t.template_id === templateId && t.status === 'ACTIVE' && !t.deleted_at) t.status = 'ARCHIVED';
      });
      targetRow.version = nextVersion;
      targetRow.status = 'ACTIVE';
      targetRow.effective_date = today;
      targetRow.revision_history = nextHistory;
      targetRow.updated_at = new Date().toISOString();
      writeOfflineStore(store);
      return res.json(mapTemplateRow(targetRow));
    } catch (err) {
      console.error('Error publishing contract template:', err);
      res.status(500).json({ error: 'Failed to publish contract template' });
    }
  });

  // POST /api/contracts/templates/:templateId/new-version
  router.post('/templates/:templateId/new-version', guard('design_contracts'), async (req, res) => {
    try {
      await ensureContractsSchema();
      const { templateId } = req.params;
      const { fromVersion, createdBy = null } = req.body || {};

      if (dbPool) {
        const allRes = await dbPool.query(
          'SELECT * FROM contract_templates WHERE template_id = $1 AND deleted_at IS NULL',
          [templateId]
        );
        if (allRes.rows.length === 0) return res.status(404).json({ error: 'Template not found' });
        const sorted = sortTemplateRows(allRes.rows);
        const existingDraft = sorted.find(r => r.status === 'DRAFT');
        if (existingDraft) return res.json(mapTemplateRow(existingDraft));

        const baseRow = (fromVersion && sorted.find(r => r.version === fromVersion)) || sorted[0];
        const base = mapTemplateRow(baseRow);
        const newVersion = computeNextTemplateVersion({
          currentVersion: base.version,
          existingVersions: sorted.map(r => r.version),
          mode: 'draft'
        });

        await dbPool.query(
          'DELETE FROM contract_templates WHERE template_id = $1 AND version = $2 AND deleted_at IS NOT NULL',
          [templateId, newVersion]
        );
        const ins = await dbPool.query(
          `INSERT INTO contract_templates (
             template_id, version, status, name, description,
             parent_template_id, sort_order,
             source_docx_key, source_docx_name, content_json, page_setup,
             numbering_rule, master_slots, fields, auto_fields, preview_data,
             revision_history, created_by
           )
           VALUES ($1, $2, 'DRAFT', $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb, $11::jsonb, $12::jsonb, $13::jsonb, $14::jsonb, $15::jsonb, $16::jsonb, $17)
           RETURNING *`,
          [
            templateId, newVersion, base.name, base.description,
            base.parentTemplateId || null, base.sortOrder || 0,
            base.sourceDocxKey, base.sourceDocxName, JSON.stringify(base.contentJson), JSON.stringify(base.pageSetup),
            JSON.stringify(base.numberingRule), JSON.stringify(base.masterSlots), JSON.stringify(base.fields),
            JSON.stringify(base.autoFields), JSON.stringify(base.previewData || {}), JSON.stringify(base.revisionHistory || []), createdBy
          ]
        );
        return res.status(201).json(mapTemplateRow(ins.rows[0]));
      }

      const store = readOfflineStore();
      const rows = sortTemplateRows(store.templates.filter(t => t.template_id === templateId && !t.deleted_at));
      if (rows.length === 0) return res.status(404).json({ error: 'Template not found' });
      const existingDraft = rows.find(r => r.status === 'DRAFT');
      if (existingDraft) return res.json(mapTemplateRow(existingDraft));

      const base = (fromVersion && rows.find(t => t.version === fromVersion)) || rows[0];
      const newVersion = computeNextTemplateVersion({
        currentVersion: base.version,
        existingVersions: rows.map(r => r.version),
        mode: 'draft'
      });
      store.templates = store.templates.filter(
        t => !(t.template_id === templateId && t.version === newVersion && t.deleted_at)
      );
      const now = new Date().toISOString();
      const clone = {
        ...JSON.parse(JSON.stringify(base)),
        version: newVersion,
        status: 'DRAFT',
        effective_date: null,
        created_by: createdBy,
        created_at: now,
        updated_at: now,
        deleted_at: null,
        deleted_by: null
      };
      store.templates.push(clone);
      writeOfflineStore(store);
      return res.status(201).json(mapTemplateRow(clone));
    } catch (err) {
      console.error('Error creating new template version:', err);
      res.status(500).json({ error: 'Failed to create new version' });
    }
  });

  // POST /api/contracts/templates/:templateId/restore-version
  router.post('/templates/:templateId/restore-version', guard('design_contracts'), async (req, res) => {
    try {
      await ensureContractsSchema();
      const { templateId } = req.params;
      const { fromVersion, createdBy = null } = req.body || {};
      if (!fromVersion) return res.status(400).json({ error: 'fromVersion is required' });

      if (dbPool) {
        const allRes = await dbPool.query(
          'SELECT * FROM contract_templates WHERE template_id = $1 AND deleted_at IS NULL',
          [templateId]
        );
        const sorted = sortTemplateRows(allRes.rows);
        const srcRow = sorted.find(r => r.version === fromVersion);
        if (!srcRow) return res.status(404).json({ error: 'Source version not found' });
        const src = mapTemplateRow(srcRow);
        const existingDraft = sorted.find(r => r.status === 'DRAFT');

        if (existingDraft) {
          const upd = await dbPool.query(
            `UPDATE contract_templates
             SET name = $3,
                 description = $4,
                 source_docx_key = $5,
                 source_docx_name = $6,
                 content_json = $7::jsonb,
                 page_setup = $8::jsonb,
                 numbering_rule = $9::jsonb,
                 master_slots = $10::jsonb,
                 fields = $11::jsonb,
                 auto_fields = $12::jsonb,
                 preview_data = $13::jsonb,
                 updated_at = CURRENT_TIMESTAMP
             WHERE template_id = $1 AND version = $2
             RETURNING *`,
            [
              templateId, existingDraft.version, src.name, src.description,
              src.sourceDocxKey, src.sourceDocxName, JSON.stringify(src.contentJson), JSON.stringify(src.pageSetup),
              JSON.stringify(src.numberingRule), JSON.stringify(src.masterSlots), JSON.stringify(src.fields),
              JSON.stringify(src.autoFields), JSON.stringify(src.previewData || {})
            ]
          );
          return res.json(mapTemplateRow(upd.rows[0]));
        }

        const newVersion = computeNextTemplateVersion({
          currentVersion: src.version,
          existingVersions: sorted.map(r => r.version),
          mode: 'draft'
        });
        const latestRevHistory = parseJsonCol(sorted[0].revision_history, []);
        const targetParentId = src.parentTemplateId || null;
        const targetSortOrder = src.sortOrder || 0;
        await dbPool.query(
          'DELETE FROM contract_templates WHERE template_id = $1 AND version = $2 AND deleted_at IS NOT NULL',
          [templateId, newVersion]
        );
        const ins = await dbPool.query(
          `INSERT INTO contract_templates (
             template_id, version, status, name, description,
             parent_template_id, sort_order,
             source_docx_key, source_docx_name, content_json, page_setup,
             numbering_rule, master_slots, fields, auto_fields, preview_data,
             revision_history, created_by
           )
           VALUES ($1, $2, 'DRAFT', $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb, $11::jsonb, $12::jsonb, $13::jsonb, $14::jsonb, $15::jsonb, $16::jsonb, $17)
           RETURNING *`,
          [
            templateId, newVersion, src.name, src.description,
            targetParentId, targetSortOrder,
            src.sourceDocxKey, src.sourceDocxName, JSON.stringify(src.contentJson), JSON.stringify(src.pageSetup),
            JSON.stringify(src.numberingRule), JSON.stringify(src.masterSlots), JSON.stringify(src.fields),
            JSON.stringify(src.autoFields), JSON.stringify(src.previewData || {}), JSON.stringify(latestRevHistory), createdBy
          ]
        );
        return res.status(201).json(mapTemplateRow(ins.rows[0]));
      }

      const store = readOfflineStore();
      const rows = sortTemplateRows(store.templates.filter(t => t.template_id === templateId && !t.deleted_at));
      const srcRow = rows.find(r => r.version === fromVersion);
      if (!srcRow) return res.status(404).json({ error: 'Source version not found' });

      const existingDraft = rows.find(r => r.status === 'DRAFT');
      const now = new Date().toISOString();
      if (existingDraft) {
        const snapshot = JSON.parse(JSON.stringify(srcRow));
        existingDraft.name = snapshot.name;
        existingDraft.description = snapshot.description;
        existingDraft.source_docx_key = snapshot.source_docx_key;
        existingDraft.source_docx_name = snapshot.source_docx_name;
        existingDraft.content_json = snapshot.content_json;
        existingDraft.page_setup = snapshot.page_setup;
        existingDraft.numbering_rule = snapshot.numbering_rule;
        existingDraft.master_slots = snapshot.master_slots;
        existingDraft.fields = snapshot.fields;
        existingDraft.auto_fields = snapshot.auto_fields;
        existingDraft.preview_data = snapshot.preview_data || {};
        existingDraft.updated_at = now;
        writeOfflineStore(store);
        return res.json(mapTemplateRow(existingDraft));
      }

      const newVersion = computeNextTemplateVersion({
        currentVersion: srcRow.version,
        existingVersions: rows.map(r => r.version),
        mode: 'draft'
      });
      store.templates = store.templates.filter(
        t => !(t.template_id === templateId && t.version === newVersion && t.deleted_at)
      );
      const clone = {
        ...JSON.parse(JSON.stringify(srcRow)),
        version: newVersion,
        status: 'DRAFT',
        effective_date: null,
        revision_history: JSON.parse(JSON.stringify(rows[0].revision_history || [])),
        created_by: createdBy,
        created_at: now,
        updated_at: now,
        deleted_at: null,
        deleted_by: null
      };
      store.templates.push(clone);
      writeOfflineStore(store);
      return res.status(201).json(mapTemplateRow(clone));
    } catch (err) {
      console.error('Error restoring template version:', err);
      res.status(500).json({ error: 'Failed to restore template version' });
    }
  });

  // PATCH /api/contracts/templates/:templateId/preview-data
  router.patch('/templates/:templateId/preview-data', guard('design_contracts'), async (req, res) => {
    try {
      await ensureContractsSchema();
      const { templateId } = req.params;
      const body = req.body || {};
      const requestedVersion = typeof body.version === 'string' && body.version.trim() ? body.version.trim() : null;
      const previewData =
        body.previewData && typeof body.previewData === 'object' && !Array.isArray(body.previewData)
          ? body.previewData
          : {};

      if (dbPool) {
        let targetVersion = requestedVersion;
        if (!targetVersion) {
          const findRes = await dbPool.query(
            `SELECT version FROM contract_templates
             WHERE template_id = $1 AND deleted_at IS NULL
             ORDER BY CASE WHEN status = 'DRAFT' THEN 0 WHEN status = 'ACTIVE' THEN 1 ELSE 2 END, updated_at DESC
             LIMIT 1`,
            [templateId]
          );
          if (findRes.rows.length === 0) return res.status(404).json({ error: 'Template not found' });
          targetVersion = findRes.rows[0].version;
        }
        const upd = await dbPool.query(
          `UPDATE contract_templates
           SET preview_data = $3::jsonb, updated_at = CURRENT_TIMESTAMP
           WHERE template_id = $1 AND version = $2 AND deleted_at IS NULL
           RETURNING *`,
          [templateId, targetVersion, JSON.stringify(previewData)]
        );
        if (upd.rows.length === 0) return res.status(404).json({ error: 'Template version not found' });
        return res.json(mapTemplateRow(upd.rows[0]));
      }

      const store = readOfflineStore();
      const rows = sortTemplateRows(store.templates.filter(t => t.template_id === templateId && !t.deleted_at));
      const targetRow = requestedVersion ? rows.find(t => t.version === requestedVersion) : rows[0];
      if (!targetRow) return res.status(404).json({ error: 'Template version not found' });
      targetRow.preview_data = previewData;
      targetRow.updated_at = new Date().toISOString();
      writeOfflineStore(store);
      return res.json(mapTemplateRow(targetRow));
    } catch (err) {
      console.error('Error saving template preview data:', err);
      res.status(500).json({ error: 'Failed to save preview data' });
    }
  });

  // POST /api/contracts/templates/:templateId/duplicate
  router.post('/templates/:templateId/duplicate', guard('design_contracts'), async (req, res) => {
    try {
      await ensureContractsSchema();
      const { templateId } = req.params;
      const { newTemplateId, newName, createdBy = null } = req.body || {};

      if (dbPool) {
        const srcRes = await dbPool.query(
          `SELECT * FROM contract_templates WHERE template_id = $1 AND deleted_at IS NULL
           ORDER BY CASE WHEN status = 'ACTIVE' THEN 0 WHEN status = 'DRAFT' THEN 1 ELSE 2 END, updated_at DESC LIMIT 1`,
          [templateId]
        );
        if (srcRes.rows.length === 0) return res.status(404).json({ error: 'Template not found' });
        const src = mapTemplateRow(srcRes.rows[0]);
        const targetId = String(newTemplateId || `${templateId}-COPY-${Date.now().toString().slice(-4)}`).trim();
        const targetName = String(newName || `${src.name} (Copy)`).trim();
        const dupParentId = src.parentTemplateId || null;
        const dupSortOrder = dupParentId ? (src.sortOrder || 0) + 1 : 0;
        const ins = await dbPool.query(
          `INSERT INTO contract_templates (
             template_id, version, status, name, description,
             parent_template_id, sort_order,
             source_docx_key, source_docx_name, content_json, page_setup,
             numbering_rule, master_slots, fields, auto_fields, preview_data,
             revision_history, created_by
           )
           VALUES ($1, 'v0.1', 'DRAFT', $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10::jsonb, $11::jsonb, $12::jsonb, $13::jsonb, $14::jsonb, '[]'::jsonb, $15)
           RETURNING *`,
          [
            targetId, targetName, src.description,
            dupParentId, dupSortOrder,
            src.sourceDocxKey, src.sourceDocxName, JSON.stringify(src.contentJson), JSON.stringify(src.pageSetup),
            JSON.stringify(src.numberingRule), JSON.stringify(src.masterSlots), JSON.stringify(src.fields),
            JSON.stringify(src.autoFields), JSON.stringify(src.previewData || {}), createdBy
          ]
        );
        return res.status(201).json(mapTemplateRow(ins.rows[0]));
      }

      const store = readOfflineStore();
      const srcRow = store.templates.find(t => t.template_id === templateId && !t.deleted_at);
      if (!srcRow) return res.status(404).json({ error: 'Template not found' });
      const targetId = String(newTemplateId || `${templateId}-COPY-${Date.now().toString().slice(-4)}`).trim();
      const targetName = String(newName || `${srcRow.name} (Copy)`).trim();
      const dupParentId = srcRow.parent_template_id || null;
      const dupSortOrder = dupParentId ? (Number(srcRow.sort_order) || 0) + 1 : 0;
      const now = new Date().toISOString();
      const clone = {
        ...JSON.parse(JSON.stringify(srcRow)),
        template_id: targetId,
        version: 'v0.1',
        status: 'DRAFT',
        name: targetName,
        parent_template_id: dupParentId,
        sort_order: dupSortOrder,
        revision_history: [],
        created_by: createdBy,
        created_at: now,
        updated_at: now,
        deleted_at: null,
        deleted_by: null
      };
      store.templates.push(clone);
      writeOfflineStore(store);
      return res.status(201).json(mapTemplateRow(clone));
    } catch (err) {
      console.error('Error duplicating contract template:', err);
      res.status(500).json({ error: 'Failed to duplicate template' });
    }
  });

  // DELETE /api/contracts/templates/:templateId (Soft delete)
  router.delete('/templates/:templateId', guard('design_contracts'), async (req, res) => {
    try {
      await ensureContractsSchema();
      const { templateId } = req.params;
      const version = req.query.version ? String(req.query.version) : (req.body?.version ? String(req.body.version) : null);
      const deletedBy = req.body?.deletedBy || req.query.deletedBy || null;

      if (dbPool) {
        const result = version
          ? await dbPool.query(
              'UPDATE contract_templates SET deleted_at = CURRENT_TIMESTAMP, deleted_by = $3 WHERE template_id = $1 AND version = $2 AND deleted_at IS NULL',
              [templateId, version, deletedBy]
            )
          : await dbPool.query(
              'UPDATE contract_templates SET deleted_at = CURRENT_TIMESTAMP, deleted_by = $2 WHERE template_id = $1 AND deleted_at IS NULL',
              [templateId, deletedBy]
            );
        if ((result.rowCount || 0) === 0) return res.status(404).json({ error: 'Template not found' });
        if (!version) {
          await dbPool.query(
            'UPDATE contract_templates SET parent_template_id = NULL, sort_order = 0 WHERE parent_template_id = $1 AND deleted_at IS NULL',
            [templateId]
          );
        }
        return res.json({ success: true, templateId, version });
      }

      const store = readOfflineStore();
      let count = 0;
      const now = new Date().toISOString();
      store.templates.forEach(t => {
        if (t.template_id === templateId && (!version || t.version === version) && !t.deleted_at) {
          t.deleted_at = now;
          t.deleted_by = deletedBy;
          count++;
        } else if (!version && t.parent_template_id === templateId && !t.deleted_at) {
          t.parent_template_id = null;
          t.sort_order = 0;
        }
      });
      if (count === 0) return res.status(404).json({ error: 'Template not found' });
      writeOfflineStore(store);
      return res.json({ success: true, templateId, version });
    } catch (err) {
      console.error('Error deleting contract template:', err);
      res.status(500).json({ error: 'Failed to delete template' });
    }
  });

  // POST /api/contracts/templates/presign-docx (Optional R2 backup of original .docx)
  router.post('/templates/presign-docx', guard('design_contracts'), async (req, res) => {
    try {
      if (!r2Client || !r2BucketName || !getSignedUrl || !PutObjectCommand) {
        return res.status(503).json({ error: 'Cloudflare R2 is not configured on this server.' });
      }
      const { templateId = 'draft', fileName, fileType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', fileSize = 0 } = req.body || {};
      if (!fileName) return res.status(400).json({ error: 'fileName is required' });
      if (fileSize > 50 * 1024 * 1024) {
        return res.status(400).json({ error: 'File exceeds 50 MB limit' });
      }
      const safeId = String(templateId).replace(/[^a-zA-Z0-9_-]/g, '_');
      const safeName = String(fileName).replace(/[^a-zA-Z0-9._-]/g, '_');
      const objectKey = `uploads/contracts/${safeId}_${Date.now()}_${safeName}`;
      const cmd = new PutObjectCommand({
        Bucket: r2BucketName,
        Key: objectKey,
        ContentType: fileType
      });
      const uploadUrl = await getSignedUrl(r2Client, cmd, { expiresIn: 300 });
      return res.json({ uploadUrl, objectKey });
    } catch (err) {
      console.error('Error presigning docx upload:', err);
      res.status(500).json({ error: 'Failed to prepare upload URL' });
    }
  });

  // POST /api/contracts/templates/upload-docx (Server-side R2 proxy upload; disk fallback only when R2 is unconfigured)
  router.post(
    '/templates/upload-docx',
    guard('design_contracts'),
    express.raw({ type: '*/*', limit: '20mb' }),
    async (req, res) => {
      try {
        if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
          return res.status(400).json({ error: 'Empty .docx binary payload' });
        }
        const safeId = String(req.headers['x-template-id'] || req.query.templateId || 'draft').replace(/[^a-zA-Z0-9_-]/g, '_');
        let decodedName = 'template.docx';
        try {
          decodedName = decodeURIComponent(String(req.headers['x-file-name'] || req.query.fileName || 'template.docx'));
        } catch {
          decodedName = 'template.docx';
        }
        const safeName = decodedName.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '') || 'template.docx';
        if (!safeName.toLowerCase().endsWith('.docx')) {
          return res.status(400).json({ error: 'Only .docx files are allowed' });
        }
        if (r2Client && r2BucketName && PutObjectCommand) {
          const objectKey = `uploads/contracts/${safeId}_${Date.now()}_${safeName}`;
          await r2Client.send(
            new PutObjectCommand({
              Bucket: r2BucketName,
              Key: objectKey,
              Body: req.body,
              ContentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
            })
          );
          return res.json({ key: objectKey });
        }
        if (process.env.VERCEL) {
          return res.status(503).json({ error: 'Cloudflare R2 is not configured on this server.' });
        }
        const docxDir = path.join(dataDir, 'contract-docx');
        if (!fs.existsSync(docxDir)) {
          fs.mkdirSync(docxDir, { recursive: true });
        }
        const storedName = `${safeId}_${Date.now()}_${safeName}`;
        fs.writeFileSync(path.join(docxDir, storedName), req.body);
        return res.json({ key: `local_contracts/${storedName}` });
      } catch (err) {
        console.error('Error saving docx binary:', err);
        res.status(500).json({ error: 'Failed to save .docx file' });
      }
    }
  );

  // POST /api/contracts/sequences/next (Atomic auto-number increment)
  router.post('/sequences/next', guard(['design_contracts', 'create_contract', 'issue_contract']), async (req, res) => {
    try {
      await ensureContractsSchema();
      const { scopeKey = 'default', periodKey = 'all', minStart = 1 } = req.body || {};
      const seq = await allocateSequenceSeq(scopeKey, periodKey, minStart);
      return res.json({ seq });
    } catch (err) {
      console.error('Error incrementing document sequence:', err);
      res.status(500).json({ error: 'Failed to generate sequence number' });
    }
  });

  // ── Contract Records Endpoints (Sprint 3) ────────────────────────────────────

  // GET /api/contracts/records (Lean list omitting heavy snapshot.contentJson)
  router.get('/records', async (req, res) => {
    try {
      res.set('Cache-Control', 'no-store');
      await ensureContractsSchema();
      const filterTemplateId = req.query.templateId ? String(req.query.templateId).trim() : null;
      const filterStatus = req.query.status ? String(req.query.status).trim().toUpperCase() : null;

      if (dbPool) {
        const clauses = ['deleted_at IS NULL'];
        const params = [];
        if (filterTemplateId) {
          params.push(filterTemplateId);
          clauses.push(`template_id = $${params.length}`);
        }
        if (filterStatus) {
          params.push(filterStatus);
          clauses.push(`status = $${params.length}`);
        }
        const result = await dbPool.query(
          `SELECT id, document_number, title, template_id, template_version, parent_record_id,
                  parent_document_number, parent_document_date, status, counterparty_name, document_date,
                  slot_selections, field_values, manual_document_number, void_reason, voided_at, voided_by,
                  created_by, created_at, updated_at, deleted_at, deleted_by,
                  CASE WHEN snapshot IS NOT NULL THEN jsonb_build_object(
                    'templateName', snapshot->>'templateName',
                    'templateVersion', snapshot->>'templateVersion',
                    'sourceDocxKey', snapshot->'sourceDocxKey',
                    'sourceDocxName', snapshot->'sourceDocxName',
                    'issuedAt', snapshot->>'issuedAt'
                  ) ELSE NULL END AS snapshot
           FROM contract_records
           WHERE ${clauses.join(' AND ')}
           ORDER BY updated_at DESC, created_at DESC`,
          params
        );
        return res.json(result.rows.map(r => mapRecordRow(r, false)));
      }

      const store = readOfflineStore();
      const rows = store.records
        .filter(r => !r.deleted_at)
        .filter(r => (!filterTemplateId || r.template_id === filterTemplateId) && (!filterStatus || r.status === filterStatus))
        .sort((a, b) => new Date(b.updated_at || b.created_at || 0).getTime() - new Date(a.updated_at || a.created_at || 0).getTime())
        .map(r => mapRecordRow(r, false));
      return res.json(rows);
    } catch (err) {
      console.error('Error listing contract records:', err);
      res.status(500).json({ error: 'Failed to load contract records' });
    }
  });

  // GET /api/contracts/records/:recordId/family
  router.get('/records/:recordId/family', async (req, res) => {
    try {
      res.set('Cache-Control', 'no-store');
      await ensureContractsSchema();
      const { recordId } = req.params;

      if (dbPool) {
        const curRes = await dbPool.query(
          'SELECT id, parent_record_id FROM contract_records WHERE id = $1 AND deleted_at IS NULL',
          [recordId]
        );
        if (curRes.rows.length === 0) return res.json([]);
        const rootId = curRes.rows[0].parent_record_id || curRes.rows[0].id;
        const famRes = await dbPool.query(
          `SELECT id, document_number, title, template_id, status, parent_record_id, document_date, created_at
           FROM contract_records
           WHERE deleted_at IS NULL AND (id = $1 OR parent_record_id = $1)
           ORDER BY CASE WHEN id = $1 THEN 0 ELSE 1 END, created_at ASC`,
          [rootId]
        );
        return res.json(famRes.rows.map(r => ({
          id: r.id,
          documentNumber: r.document_number || '',
          title: r.title || '',
          templateId: r.template_id || '',
          status: r.status || 'DRAFT',
          parentRecordId: r.parent_record_id || null,
          documentDate: r.document_date || ''
        })));
      }

      const store = readOfflineStore();
      const cur = store.records.find(r => r.id === recordId && !r.deleted_at);
      if (!cur) return res.json([]);
      const rootId = cur.parent_record_id || cur.id;
      const members = store.records
        .filter(r => !r.deleted_at && (r.id === rootId || r.parent_record_id === rootId))
        .sort((a, b) => {
          if (a.id === rootId) return -1;
          if (b.id === rootId) return 1;
          return new Date(a.created_at || 0).getTime() - new Date(b.created_at || 0).getTime();
        })
        .map(r => ({
          id: r.id,
          documentNumber: r.document_number || '',
          title: r.title || '',
          templateId: r.template_id || '',
          status: r.status || 'DRAFT',
          parentRecordId: r.parent_record_id || null,
          documentDate: r.document_date || ''
        }));
      return res.json(members);
    } catch (err) {
      console.error('Error loading contract record family:', err);
      res.status(500).json({ error: 'Failed to load contract kit' });
    }
  });

  // GET /api/contracts/records/:recordId
  router.get('/records/:recordId', async (req, res) => {
    try {
      res.set('Cache-Control', 'no-store');
      await ensureContractsSchema();
      const { recordId } = req.params;

      if (dbPool) {
        const result = await dbPool.query(
          'SELECT * FROM contract_records WHERE id = $1 AND deleted_at IS NULL',
          [recordId]
        );
        if (result.rows.length === 0) return res.status(404).json({ error: 'Contract record not found' });
        return res.json(mapRecordRow(result.rows[0], true));
      }

      const store = readOfflineStore();
      const found = store.records.find(r => r.id === recordId && !r.deleted_at);
      if (!found) return res.status(404).json({ error: 'Contract record not found' });
      return res.json(mapRecordRow(found, true));
    } catch (err) {
      console.error('Error loading contract record:', err);
      res.status(500).json({ error: 'Failed to load contract record' });
    }
  });

  // POST /api/contracts/records (Create DRAFT contract from ACTIVE template)
  router.post('/records', guard('create_contract'), async (req, res) => {
    try {
      await ensureContractsSchema();
      const body = req.body || {};
      const templateId = String(body.templateId || '').trim();
      const requestedVersion = body.templateVersion ? String(body.templateVersion).trim() : null;
      const parentRecordId = body.parentRecordId ? String(body.parentRecordId).trim() : null;
      if (!templateId) return res.status(400).json({ error: 'templateId is required.' });

      let tplRow = null;
      if (dbPool) {
        const tplRes = requestedVersion
          ? await dbPool.query(
              'SELECT * FROM contract_templates WHERE template_id = $1 AND version = $2 AND deleted_at IS NULL LIMIT 1',
              [templateId, requestedVersion]
            )
          : await dbPool.query(
              `SELECT * FROM contract_templates WHERE template_id = $1 AND status = 'ACTIVE' AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 1`,
              [templateId]
            );
        tplRow = tplRes.rows[0] || null;
      } else {
        const store = readOfflineStore();
        tplRow = requestedVersion
          ? store.templates.find(t => t.template_id === templateId && t.version === requestedVersion && !t.deleted_at)
          : store.templates.find(t => t.template_id === templateId && t.status === 'ACTIVE' && !t.deleted_at);
      }

      if (!tplRow || tplRow.status !== 'ACTIVE') {
        return res.status(400).json({ error: 'Active published template is required to create a contract.' });
      }

      const id = `cr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const title = String(body.title || tplRow.name || 'Untitled Contract').trim();
      const documentDate = body.documentDate ? String(body.documentDate).slice(0, 10) : new Date().toISOString().slice(0, 10);
      const manualDocumentNumber = Boolean(body.manualDocumentNumber);
      const customSeq = manualDocumentNumber ? null : parsePositiveSeq(body.customSeq);
      const documentNumber = manualDocumentNumber ? String(body.documentNumber || '').trim() : String(body.documentNumber || '').trim();
      const slotSelections = body.slotSelections && typeof body.slotSelections === 'object' ? body.slotSelections : {};
      const fieldValues = body.fieldValues && typeof body.fieldValues === 'object' ? body.fieldValues : {};
      const counterpartyName = String(body.counterpartyName || '').trim();
      let parentDocumentNumber = String(body.parentDocumentNumber || '').trim();
      let parentDocumentDate = body.parentDocumentDate ? String(body.parentDocumentDate).slice(0, 10) : '';
      const createdBy = body.createdBy || req.authUser?.email || null;

      if (dbPool) {
        if (parentRecordId) {
          const parentRes = await dbPool.query(
            'SELECT id, parent_record_id, document_number, document_date FROM contract_records WHERE id = $1 AND deleted_at IS NULL',
            [parentRecordId]
          );
          if (parentRes.rows.length === 0) return res.status(404).json({ error: 'Parent contract record not found' });
          if (parentRes.rows[0].parent_record_id) {
            return res.status(400).json({ error: 'Cannot attach to a child contract (max 2 levels).' });
          }
          if (!parentDocumentNumber) parentDocumentNumber = parentRes.rows[0].document_number || '';
          if (!parentDocumentDate) parentDocumentDate = parentRes.rows[0].document_date || '';
        }

        const inserted = await dbPool.query(
          `INSERT INTO contract_records (
             id, document_number, title, template_id, template_version, parent_record_id,
             parent_document_number, parent_document_date, status, counterparty_name, document_date,
             slot_selections, field_values, manual_document_number, custom_seq, created_by
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'DRAFT', $9, $10, $11::jsonb, $12::jsonb, $13, $14, $15)
           RETURNING *`,
          [
            id,
            documentNumber,
            title,
            tplRow.template_id,
            tplRow.version,
            parentRecordId,
            parentDocumentNumber,
            parentDocumentDate,
            counterpartyName,
            documentDate,
            JSON.stringify(slotSelections),
            JSON.stringify(fieldValues),
            manualDocumentNumber,
            customSeq,
            createdBy
          ]
        );
        return res.status(201).json(mapRecordRow(inserted.rows[0], true));
      }

      const store = readOfflineStore();
      if (parentRecordId) {
        const parentRec = store.records.find(r => r.id === parentRecordId && !r.deleted_at);
        if (!parentRec) return res.status(404).json({ error: 'Parent contract record not found' });
        if (parentRec.parent_record_id) {
          return res.status(400).json({ error: 'Cannot attach to a child contract (max 2 levels).' });
        }
        if (!parentDocumentNumber) parentDocumentNumber = parentRec.document_number || '';
        if (!parentDocumentDate) parentDocumentDate = parentRec.document_date || '';
      }
      const now = new Date().toISOString();
      const row = {
        id,
        document_number: documentNumber,
        title,
        template_id: tplRow.template_id,
        template_version: tplRow.version,
        parent_record_id: parentRecordId,
        parent_document_number: parentDocumentNumber,
        parent_document_date: parentDocumentDate,
        status: 'DRAFT',
        counterparty_name: counterpartyName,
        document_date: documentDate,
        slot_selections: slotSelections,
        field_values: fieldValues,
        manual_document_number: manualDocumentNumber,
        custom_seq: customSeq,
        snapshot: null,
        void_reason: null,
        voided_at: null,
        voided_by: null,
        created_by: createdBy,
        created_at: now,
        updated_at: now,
        deleted_at: null,
        deleted_by: null
      };
      store.records.push(row);
      writeOfflineStore(store);
      return res.status(201).json(mapRecordRow(row, true));
    } catch (err) {
      console.error('Error creating contract record:', err);
      res.status(500).json({ error: 'Failed to create contract record' });
    }
  });

  // PUT /api/contracts/records/:recordId (Update DRAFT only; HTTP 409 if ISSUED/VOID)
  router.put('/records/:recordId', guard('create_contract'), async (req, res) => {
    try {
      await ensureContractsSchema();
      const { recordId } = req.params;
      const body = req.body || {};

      if (dbPool) {
        const existingRes = await dbPool.query(
          'SELECT * FROM contract_records WHERE id = $1 AND deleted_at IS NULL',
          [recordId]
        );
        if (existingRes.rows.length === 0) return res.status(404).json({ error: 'Contract record not found' });
        const cur = existingRes.rows[0];
        if (cur.status !== 'DRAFT') {
          return res.status(409).json({ error: 'Issued or voided contracts are immutable and cannot be edited.' });
        }

        const nextParentId = body.parentRecordId !== undefined ? (body.parentRecordId ? String(body.parentRecordId).trim() : null) : cur.parent_record_id;
        if (nextParentId === recordId) {
          return res.status(400).json({ error: 'A contract cannot attach to itself.' });
        }
        if (nextParentId) {
          const parentRes = await dbPool.query(
            'SELECT id, parent_record_id FROM contract_records WHERE id = $1 AND deleted_at IS NULL',
            [nextParentId]
          );
          if (parentRes.rows.length === 0) return res.status(404).json({ error: 'Parent contract record not found' });
          if (parentRes.rows[0].parent_record_id) {
            return res.status(400).json({ error: 'Cannot attach to a child contract (max 2 levels).' });
          }
        }

        const nextManual = body.manualDocumentNumber !== undefined ? Boolean(body.manualDocumentNumber) : cur.manual_document_number;
        const nextCustomSeq = nextManual
          ? null
          : (body.customSeq !== undefined ? parsePositiveSeq(body.customSeq) : parsePositiveSeq(cur.custom_seq));

        const updated = await dbPool.query(
          `UPDATE contract_records SET
             title = $2,
             document_number = $3,
             manual_document_number = $4,
             document_date = $5,
             parent_record_id = $6,
             parent_document_number = $7,
             parent_document_date = $8,
             counterparty_name = $9,
             slot_selections = $10::jsonb,
             field_values = $11::jsonb,
             custom_seq = $12,
             updated_at = CURRENT_TIMESTAMP
           WHERE id = $1
           RETURNING *`,
          [
            recordId,
            body.title !== undefined ? String(body.title).trim() || cur.title : cur.title,
            body.documentNumber !== undefined ? String(body.documentNumber).trim() : cur.document_number,
            nextManual,
            body.documentDate !== undefined ? String(body.documentDate).slice(0, 10) : cur.document_date,
            nextParentId,
            body.parentDocumentNumber !== undefined ? String(body.parentDocumentNumber).trim() : cur.parent_document_number,
            body.parentDocumentDate !== undefined ? String(body.parentDocumentDate).slice(0, 10) : cur.parent_document_date,
            body.counterpartyName !== undefined ? String(body.counterpartyName).trim() : cur.counterparty_name,
            JSON.stringify(body.slotSelections !== undefined ? body.slotSelections : parseJsonCol(cur.slot_selections, {})),
            JSON.stringify(body.fieldValues !== undefined ? body.fieldValues : parseJsonCol(cur.field_values, {})),
            nextCustomSeq
          ]
        );
        return res.json(mapRecordRow(updated.rows[0], true));
      }

      const store = readOfflineStore();
      const cur = store.records.find(r => r.id === recordId && !r.deleted_at);
      if (!cur) return res.status(404).json({ error: 'Contract record not found' });
      if (cur.status !== 'DRAFT') {
        return res.status(409).json({ error: 'Issued or voided contracts are immutable and cannot be edited.' });
      }
      const nextParentId = body.parentRecordId !== undefined ? (body.parentRecordId ? String(body.parentRecordId).trim() : null) : cur.parent_record_id;
      if (nextParentId === recordId) {
        return res.status(400).json({ error: 'A contract cannot attach to itself.' });
      }
      if (body.title !== undefined) cur.title = String(body.title).trim() || cur.title;
      if (body.documentNumber !== undefined) cur.document_number = String(body.documentNumber).trim();
      if (body.manualDocumentNumber !== undefined) cur.manual_document_number = Boolean(body.manualDocumentNumber);
      cur.custom_seq = cur.manual_document_number
        ? null
        : (body.customSeq !== undefined ? parsePositiveSeq(body.customSeq) : parsePositiveSeq(cur.custom_seq));
      if (body.documentDate !== undefined) cur.document_date = String(body.documentDate).slice(0, 10);
      cur.parent_record_id = nextParentId;
      if (body.parentDocumentNumber !== undefined) cur.parent_document_number = String(body.parentDocumentNumber).trim();
      if (body.parentDocumentDate !== undefined) cur.parent_document_date = String(body.parentDocumentDate).slice(0, 10);
      if (body.counterpartyName !== undefined) cur.counterparty_name = String(body.counterpartyName).trim();
      if (body.slotSelections !== undefined) cur.slot_selections = body.slotSelections;
      if (body.fieldValues !== undefined) cur.field_values = body.fieldValues;
      cur.updated_at = new Date().toISOString();
      writeOfflineStore(store);
      return res.json(mapRecordRow(cur, true));
    } catch (err) {
      console.error('Error updating contract record:', err);
      res.status(500).json({ error: 'Failed to update contract record' });
    }
  });

  // POST /api/contracts/records/:recordId/issue (Atomic number allocation + immutable snapshot freeze)
  router.post('/records/:recordId/issue', guard('issue_contract'), async (req, res) => {
    try {
      await ensureContractsSchema();
      const { recordId } = req.params;
      const body = req.body || {};
      const issuedBy = body.issuedBy || req.authUser?.email || null;
      const issuedAt = new Date().toISOString();

      let curRecord = null;
      let tplRow = null;

      if (dbPool) {
        const recRes = await dbPool.query(
          'SELECT * FROM contract_records WHERE id = $1 AND deleted_at IS NULL',
          [recordId]
        );
        if (recRes.rows.length === 0) return res.status(404).json({ error: 'Contract record not found' });
        curRecord = recRes.rows[0];
        if (curRecord.status !== 'DRAFT') {
          return res.status(409).json({ error: `Contract is already ${curRecord.status}.` });
        }
        const tplRes = await dbPool.query(
          `SELECT * FROM contract_templates
           WHERE template_id = $1 AND version = $2 AND deleted_at IS NULL
           LIMIT 1`,
          [curRecord.template_id, curRecord.template_version]
        );
        tplRow = tplRes.rows[0] || null;
      } else {
        const store = readOfflineStore();
        curRecord = store.records.find(r => r.id === recordId && !r.deleted_at) || null;
        if (!curRecord) return res.status(404).json({ error: 'Contract record not found' });
        if (curRecord.status !== 'DRAFT') {
          return res.status(409).json({ error: `Contract is already ${curRecord.status}.` });
        }
        tplRow = store.templates.find(
          t => t.template_id === curRecord.template_id && t.version === curRecord.template_version && !t.deleted_at
        ) || null;
      }

      if (!tplRow) {
        return res.status(404).json({ error: 'Source contract template version not found' });
      }
      if (String(tplRow.status || '').toUpperCase() === 'DRAFT') {
        return res.status(400).json({ error: 'Cannot issue a contract from a draft template.' });
      }

      const tpl = mapTemplateRow(tplRow);
      const useManual = body.manualDocumentNumber !== undefined
        ? Boolean(body.manualDocumentNumber)
        : Boolean(curRecord.manual_document_number);
      const candidateManualNo = body.documentNumber !== undefined
        ? String(body.documentNumber).trim()
        : String(curRecord.document_number || '').trim();

      const docDateStr = body.documentDate !== undefined
        ? String(body.documentDate).slice(0, 10)
        : (curRecord.document_date || issuedAt.slice(0, 10));
      const parsedDate = docDateStr ? new Date(`${docDateStr}T00:00:00`) : new Date();
      const refDate = Number.isNaN(parsedDate.getTime()) ? new Date() : parsedDate;

      const effectiveParentRecordId = body.parentRecordId !== undefined
        ? (body.parentRecordId || null)
        : (curRecord.parent_record_id || null);
      let finalParentNo = body.parentDocumentNumber !== undefined
        ? String(body.parentDocumentNumber).trim()
        : (curRecord.parent_document_number || '');
      let finalParentDate = body.parentDocumentDate !== undefined
        ? String(body.parentDocumentDate).slice(0, 10)
        : (curRecord.parent_document_date || '');

      const rule = tpl.numberingRule || DEFAULT_NUMBERING_RULE;
      const contentStr = JSON.stringify(tpl.contentJson || {});
      const needsParentNumber =
        /\{PARENT_NO\}/i.test(rule.pattern || '') ||
        contentStr.includes('parent_document_number');

      if (effectiveParentRecordId && effectiveParentRecordId !== '__external__') {
        let parentRow = null;
        if (dbPool) {
          const pRes = await dbPool.query(
            'SELECT status, document_number, document_date FROM contract_records WHERE id = $1 AND deleted_at IS NULL LIMIT 1',
            [effectiveParentRecordId]
          );
          parentRow = pRes.rows[0] || null;
        } else {
          const store = readOfflineStore();
          parentRow = store.records.find(r => r.id === effectiveParentRecordId && !r.deleted_at) || null;
        }
        if (parentRow && parentRow.status === 'DRAFT' && needsParentNumber) {
          return res.status(400).json({ error: 'Issue parent contract first.' });
        }
        if (parentRow && parentRow.status === 'ISSUED') {
          if (!finalParentNo && parentRow.document_number) {
            finalParentNo = String(parentRow.document_number).trim();
          }
          if (!finalParentDate && parentRow.document_date) {
            finalParentDate = String(parentRow.document_date).slice(0, 10);
          }
        }
      }

      const finalFieldValues = body.fieldValues !== undefined
        ? body.fieldValues
        : parseJsonCol(curRecord.field_values, {});
      const finalSlotSelections = body.slotSelections !== undefined
        ? body.slotSelections
        : parseJsonCol(curRecord.slot_selections, {});
      const masterSlotRecords =
        body.masterSlotRecords && typeof body.masterSlotRecords === 'object'
          ? body.masterSlotRecords
          : {};

      const requestedCustomSeq = (useManual && candidateManualNo)
        ? null
        : (body.customSeq !== undefined ? parsePositiveSeq(body.customSeq) : parsePositiveSeq(curRecord.custom_seq));

      let finalDocNumber = '';
      if (useManual && candidateManualNo) {
        finalDocNumber = candidateManualNo;
      } else {
        const dynamicTokens = extractDynamicNumberingTokens(rule.pattern);
        const tokenValues = {};
        const missingTokens = [];
        const slotRecs = Object.values(masterSlotRecords);

        for (const tok of dynamicTokens) {
          let rawVal = '';
          if (tok.kind === 'master' && tok.listCode) {
            const matched = slotRecs.find(
              sr => sr && String(sr.listCode || '').toLowerCase() === tok.listCode
            );
            rawVal = matched?.data?.[tok.fieldKey] || '';
          } else {
            const explicit = finalFieldValues?.[tok.fieldKey];
            const def = (tpl.fields || []).find(f => f.key === tok.fieldKey);
            rawVal = explicit !== undefined ? String(explicit) : (def?.defaultValue || '');
          }
          const clean = sanitizeNumberingTokenValue(rawVal);
          if (clean) {
            tokenValues[tok.raw] = clean;
            tokenValues[tok.raw.toLowerCase()] = clean;
          } else {
            missingTokens.push(tok.raw);
          }
        }

        if (missingTokens.length > 0) {
          return res.status(400).json({
            error: `Missing required numbering value: ${missingTokens.join(', ')}.`
          });
        }

        const scopeKey = resolveSequenceScopeKey(tpl, rule);
        const periodKey = computePeriodKey(rule.resetCycle || 'yearly', refDate, {
          parentRecordId: effectiveParentRecordId,
          parentDocumentNumber: finalParentNo
        });
        let seq;
        if (requestedCustomSeq !== null) {
          await bumpSequenceAtLeast(scopeKey, periodKey, requestedCustomSeq);
          seq = requestedCustomSeq;
        } else {
          seq = await allocateSequenceSeq(scopeKey, periodKey, rule.nextSeq || 1);
        }
        finalDocNumber = formatDocNumberFromRule(rule, seq, refDate, {
          parentDocumentNumber: finalParentNo,
          tokenValues
        });
      }

      const finalTitle = body.title !== undefined
        ? (String(body.title).trim() || curRecord.title)
        : curRecord.title;
      const finalCounterparty = body.counterpartyName !== undefined
        ? String(body.counterpartyName).trim()
        : (curRecord.counterparty_name || '');

      const finalResolvedChips = applyIssuedNumberToChipMap(
        tpl.contentJson,
        body.resolvedChipValues,
        finalDocNumber,
        finalParentNo
      );

      const snapshot = {
        templateName: tpl.name,
        templateVersion: tpl.version,
        sourceDocxKey: tpl.sourceDocxKey || null,
        sourceDocxName: tpl.sourceDocxName || null,
        contentJson: tpl.contentJson,
        pageSetup: tpl.pageSetup,
        masterSlotRecords: body.masterSlotRecords && typeof body.masterSlotRecords === 'object' ? body.masterSlotRecords : {},
        fieldValues: finalFieldValues,
        resolvedChipValues: finalResolvedChips,
        ...(finalParentNo ? { parentDocumentNumber: finalParentNo } : {}),
        ...(finalParentDate ? { parentDocumentDate: finalParentDate } : {}),
        issuedAt,
        issuedBy
      };

      if (dbPool) {
        const updated = await dbPool.query(
          `UPDATE contract_records SET
             status = 'ISSUED',
             document_number = $2,
             manual_document_number = $3,
             title = $4,
             document_date = $5,
             counterparty_name = $6,
             parent_document_number = $7,
             parent_document_date = $8,
             slot_selections = $9::jsonb,
             field_values = $10::jsonb,
             snapshot = $11::jsonb,
             custom_seq = $12,
             updated_at = CURRENT_TIMESTAMP
           WHERE id = $1
           RETURNING *`,
          [
            recordId,
            finalDocNumber,
            useManual && Boolean(candidateManualNo),
            finalTitle,
            docDateStr,
            finalCounterparty,
            finalParentNo,
            finalParentDate,
            JSON.stringify(finalSlotSelections),
            JSON.stringify(finalFieldValues),
            JSON.stringify(snapshot),
            requestedCustomSeq
          ]
        );
        await dbPool.query(
          `UPDATE contract_records
             SET parent_document_number = $2,
                 parent_document_date = $3,
                 updated_at = CURRENT_TIMESTAMP
           WHERE parent_record_id = $1 AND status = 'DRAFT' AND deleted_at IS NULL`,
          [recordId, finalDocNumber, docDateStr]
        );
        return res.json(mapRecordRow(updated.rows[0], true));
      }

      const store = readOfflineStore();
      const target = store.records.find(r => r.id === recordId && !r.deleted_at);
      target.status = 'ISSUED';
      target.document_number = finalDocNumber;
      target.manual_document_number = useManual && Boolean(candidateManualNo);
      target.custom_seq = requestedCustomSeq;
      target.title = finalTitle;
      target.document_date = docDateStr;
      target.counterparty_name = finalCounterparty;
      target.parent_document_number = finalParentNo;
      target.parent_document_date = finalParentDate;
      target.slot_selections = finalSlotSelections;
      target.field_values = finalFieldValues;
      target.snapshot = snapshot;
      target.updated_at = issuedAt;
      for (const child of store.records) {
        if (!child.deleted_at && child.parent_record_id === recordId && child.status === 'DRAFT') {
          child.parent_document_number = finalDocNumber;
          child.parent_document_date = docDateStr;
          child.updated_at = issuedAt;
        }
      }
      writeOfflineStore(store);
      return res.json(mapRecordRow(target, true));
    } catch (err) {
      console.error('Error issuing contract record:', err);
      res.status(500).json({ error: 'Failed to issue contract' });
    }
  });

  // POST /api/contracts/records/:recordId/void (ISSUED -> VOID preserving snapshot)
  router.post('/records/:recordId/void', guard('issue_contract'), async (req, res) => {
    try {
      await ensureContractsSchema();
      const { recordId } = req.params;
      const reason = String(req.body?.reason || '').trim();
      const voidedBy = req.body?.voidedBy || req.authUser?.email || null;
      const voidedAt = new Date().toISOString();

      if (dbPool) {
        const curRes = await dbPool.query(
          'SELECT status FROM contract_records WHERE id = $1 AND deleted_at IS NULL',
          [recordId]
        );
        if (curRes.rows.length === 0) return res.status(404).json({ error: 'Contract record not found' });
        if (curRes.rows[0].status !== 'ISSUED') {
          return res.status(409).json({ error: 'Only issued contracts can be voided.' });
        }
        const updated = await dbPool.query(
          `UPDATE contract_records SET
             status = 'VOID',
             void_reason = $2,
             voided_at = CURRENT_TIMESTAMP,
             voided_by = $3,
             updated_at = CURRENT_TIMESTAMP
           WHERE id = $1
           RETURNING *`,
          [recordId, reason || null, voidedBy]
        );
        return res.json(mapRecordRow(updated.rows[0], true));
      }

      const store = readOfflineStore();
      const target = store.records.find(r => r.id === recordId && !r.deleted_at);
      if (!target) return res.status(404).json({ error: 'Contract record not found' });
      if (target.status !== 'ISSUED') {
        return res.status(409).json({ error: 'Only issued contracts can be voided.' });
      }
      target.status = 'VOID';
      target.void_reason = reason || null;
      target.voided_at = voidedAt;
      target.voided_by = voidedBy;
      target.updated_at = voidedAt;
      writeOfflineStore(store);
      return res.json(mapRecordRow(target, true));
    } catch (err) {
      console.error('Error voiding contract record:', err);
      res.status(500).json({ error: 'Failed to void contract' });
    }
  });

  // DELETE /api/contracts/records/:recordId (Soft delete + detach child records)
  router.delete('/records/:recordId', guard(['create_contract', 'issue_contract']), async (req, res) => {
    try {
      await ensureContractsSchema();
      const { recordId } = req.params;
      const deletedBy = req.body?.deletedBy || req.query.deletedBy || req.authUser?.email || null;

      if (dbPool) {
        const curRes = await dbPool.query(
          'SELECT status FROM contract_records WHERE id = $1 AND deleted_at IS NULL',
          [recordId]
        );
        if (curRes.rows.length === 0) return res.status(404).json({ error: 'Contract record not found' });
        if (curRes.rows[0].status !== 'DRAFT' && typeof req.userHasPermission === 'function' && !req.userHasPermission('issue_contract')) {
          return res.status(403).json({ error: 'Only users with Issue permission can delete issued/voided contracts.' });
        }
        await dbPool.query(
          'UPDATE contract_records SET deleted_at = CURRENT_TIMESTAMP, deleted_by = $2 WHERE id = $1 AND deleted_at IS NULL',
          [recordId, deletedBy]
        );
        await dbPool.query(
          'UPDATE contract_records SET parent_record_id = NULL WHERE parent_record_id = $1 AND deleted_at IS NULL',
          [recordId]
        );
        return res.json({ success: true, id: recordId });
      }

      const store = readOfflineStore();
      const target = store.records.find(r => r.id === recordId && !r.deleted_at);
      if (!target) return res.status(404).json({ error: 'Contract record not found' });
      if (target.status !== 'DRAFT' && typeof req.userHasPermission === 'function' && !req.userHasPermission('issue_contract')) {
        return res.status(403).json({ error: 'Only users with Issue permission can delete issued/voided contracts.' });
      }
      const now = new Date().toISOString();
      target.deleted_at = now;
      target.deleted_by = deletedBy;
      store.records.forEach(r => {
        if (r.parent_record_id === recordId && !r.deleted_at) {
          r.parent_record_id = null;
        }
      });
      writeOfflineStore(store);
      return res.json({ success: true, id: recordId });
    } catch (err) {
      console.error('Error deleting contract record:', err);
      res.status(500).json({ error: 'Failed to delete contract record' });
    }
  });

  // ── Trash Integration Helpers ────────────────────────────────────────────────
  async function getContractsTrashItems() {
    await ensureContractsSchema();
    let trashedRows = [];
    let activeIdSet = new Set();
    let trashedRecords = [];

    if (dbPool) {
      const [trashedRes, activeRes, trashedRecRes] = await Promise.all([
        dbPool.query('SELECT template_id, name, status, version, deleted_at, deleted_by FROM contract_templates WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC'),
        dbPool.query('SELECT DISTINCT template_id FROM contract_templates WHERE deleted_at IS NULL'),
        dbPool.query('SELECT id, document_number, title, counterparty_name, status, deleted_at, deleted_by FROM contract_records WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC')
      ]);
      trashedRows = trashedRes.rows;
      activeIdSet = new Set(activeRes.rows.map(r => r.template_id));
      trashedRecords = trashedRecRes.rows;
    } else {
      const store = readOfflineStore();
      trashedRows = store.templates.filter(t => Boolean(t.deleted_at));
      activeIdSet = new Set(store.templates.filter(t => !t.deleted_at).map(t => t.template_id));
      trashedRecords = store.records.filter(r => Boolean(r.deleted_at));
    }

    const byId = new Map();
    for (const r of trashedRows) {
      const tid = r.template_id;
      if (!byId.has(tid)) byId.set(tid, []);
      byId.get(tid).push(r);
    }

    const templateItems = [];
    for (const [tid, rows] of byId.entries()) {
      if (activeIdSet.has(tid)) {
        for (const r of rows) {
          templateItems.push({
            entityType: 'contract_template',
            id: tid,
            title: r.name || tid,
            subtitle: `Version: ${r.version} (${r.status || 'DRAFT'})`,
            version: r.version,
            isPartialVersion: true,
            status: r.status,
            deletedAt: r.deleted_at,
            deletedBy: r.deleted_by || null
          });
        }
      } else {
        const sorted = [...rows].sort((a, b) => new Date(b.deleted_at).getTime() - new Date(a.deleted_at).getTime());
        const latest = sorted[0];
        const versions = sorted.map(r => r.version);
        templateItems.push({
          entityType: 'contract_template',
          id: tid,
          title: latest.name || tid,
          subtitle: `Template (${versions.join(', ')})`,
          versions,
          isPartialVersion: false,
          status: latest.status,
          deletedAt: latest.deleted_at,
          deletedBy: latest.deleted_by || null
        });
      }
    }

    const recordItems = trashedRecords.map(r => ({
      entityType: 'contract_record',
      id: r.id,
      title: r.title || r.document_number || 'Contract',
      subtitle: [r.document_number || 'Draft', r.counterparty_name].filter(Boolean).join(' · '),
      status: r.status,
      deletedAt: r.deleted_at,
      deletedBy: r.deleted_by || null
    }));

    return { templateItems, recordItems };
  }

  async function restoreContractsTrashItem(entityType, id, version) {
    await ensureContractsSchema();
    if (entityType === 'contract_record') {
      if (dbPool) {
        const r = await dbPool.query(
          'UPDATE contract_records SET deleted_at = NULL, deleted_by = NULL WHERE id = $1 AND deleted_at IS NOT NULL',
          [id]
        );
        return r.rowCount || 0;
      }
      const store = readOfflineStore();
      let count = 0;
      store.records.forEach(r => {
        if (r.id === id && r.deleted_at) {
          r.deleted_at = null;
          r.deleted_by = null;
          count++;
        }
      });
      if (count > 0) writeOfflineStore(store);
      return count;
    }
    if (entityType !== 'contract_template') return 0;
    if (dbPool) {
      const r = version
        ? await dbPool.query('UPDATE contract_templates SET deleted_at = NULL, deleted_by = NULL WHERE template_id = $1 AND version = $2 AND deleted_at IS NOT NULL', [id, version])
        : await dbPool.query('UPDATE contract_templates SET deleted_at = NULL, deleted_by = NULL WHERE template_id = $1 AND deleted_at IS NOT NULL', [id]);
      return r.rowCount || 0;
    }
    const store = readOfflineStore();
    let count = 0;
    store.templates.forEach(t => {
      if (t.template_id === id && (!version || t.version === version) && t.deleted_at) {
        t.deleted_at = null;
        t.deleted_by = null;
        count++;
      }
    });
    if (count > 0) writeOfflineStore(store);
    return count;
  }

  async function permanentDeleteContractsTrashItem(entityType, id, version) {
    await ensureContractsSchema();
    if (entityType === 'contract_record') {
      if (dbPool) {
        const r = await dbPool.query('DELETE FROM contract_records WHERE id = $1 AND deleted_at IS NOT NULL', [id]);
        return r.rowCount || 0;
      }
      const store = readOfflineStore();
      const prev = store.records.length;
      store.records = store.records.filter(r => !(r.id === id && r.deleted_at));
      const count = prev - store.records.length;
      if (count > 0) writeOfflineStore(store);
      return count;
    }
    if (entityType !== 'contract_template') return 0;
    if (dbPool) {
      const r = version
        ? await dbPool.query('DELETE FROM contract_templates WHERE template_id = $1 AND version = $2 AND deleted_at IS NOT NULL', [id, version])
        : await dbPool.query('DELETE FROM contract_templates WHERE template_id = $1 AND deleted_at IS NOT NULL', [id]);
      const count = r.rowCount || 0;
      if (count > 0 && typeof onContractTemplatesDeleted === 'function') {
        const rem = await dbPool.query('SELECT 1 FROM contract_templates WHERE template_id = $1 LIMIT 1', [id]);
        if (rem.rows.length === 0) await onContractTemplatesDeleted([id]);
      }
      return count;
    }
    const store = readOfflineStore();
    const prev = store.templates.length;
    store.templates = store.templates.filter(t => !(t.template_id === id && (!version || t.version === version) && t.deleted_at));
    const count = prev - store.templates.length;
    if (count > 0) {
      writeOfflineStore(store);
      if (typeof onContractTemplatesDeleted === 'function' && !store.templates.some(t => t.template_id === id)) {
        await onContractTemplatesDeleted([id]);
      }
    }
    return count;
  }

  async function emptyContractsTrash(typeFilter = 'all') {
    await ensureContractsSchema();
    let total = 0;
    if (dbPool) {
      if (typeFilter === 'all' || typeFilter === 'contract_template') {
        const trashedRes = await dbPool.query('SELECT DISTINCT template_id FROM contract_templates WHERE deleted_at IS NOT NULL');
        const candidateIds = trashedRes.rows.map(r => r.template_id).filter(Boolean);
        const r = await dbPool.query('DELETE FROM contract_templates WHERE deleted_at IS NOT NULL');
        total += r.rowCount || 0;
        if ((r.rowCount || 0) > 0 && candidateIds.length > 0 && typeof onContractTemplatesDeleted === 'function') {
          const rem = await dbPool.query('SELECT DISTINCT template_id FROM contract_templates WHERE template_id = ANY($1::text[])', [candidateIds]);
          const remSet = new Set(rem.rows.map(row => row.template_id));
          const goneIds = candidateIds.filter(tid => !remSet.has(tid));
          if (goneIds.length > 0) await onContractTemplatesDeleted(goneIds);
        }
      }
      if (typeFilter === 'all' || typeFilter === 'contract_record') {
        const r = await dbPool.query('DELETE FROM contract_records WHERE deleted_at IS NOT NULL');
        total += r.rowCount || 0;
      }
      return total;
    }
    const store = readOfflineStore();
    let offlineGoneIds = [];
    if (typeFilter === 'all' || typeFilter === 'contract_template') {
      const prev = store.templates.length;
      const candidateIds = [...new Set(store.templates.filter(t => Boolean(t.deleted_at)).map(t => t.template_id))];
      store.templates = store.templates.filter(t => !t.deleted_at);
      total += prev - store.templates.length;
      const remSet = new Set(store.templates.map(t => t.template_id));
      offlineGoneIds = candidateIds.filter(tid => !remSet.has(tid));
    }
    if (typeFilter === 'all' || typeFilter === 'contract_record') {
      const prev = store.records.length;
      store.records = store.records.filter(r => !r.deleted_at);
      total += prev - store.records.length;
    }
    if (total > 0) {
      writeOfflineStore(store);
      if (offlineGoneIds.length > 0 && typeof onContractTemplatesDeleted === 'function') {
        await onContractTemplatesDeleted(offlineGoneIds);
      }
    }
    return total;
  }

  async function getTrashedTemplateIds() {
    await ensureContractsSchema();
    if (dbPool) {
      const res = await dbPool.query(
        'SELECT DISTINCT t.template_id FROM contract_templates t WHERE t.deleted_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM contract_templates a WHERE a.template_id = t.template_id AND a.deleted_at IS NULL)'
      );
      return res.rows.map(r => r.template_id);
    }
    const store = readOfflineStore();
    const activeSet = new Set(store.templates.filter(t => !t.deleted_at).map(t => t.template_id));
    return [...new Set(store.templates.filter(t => Boolean(t.deleted_at) && !activeSet.has(t.template_id)).map(t => t.template_id))];
  }

  async function getPublicTemplatesMetadata(templateIds) {
    const cleanIds = [...new Set((templateIds || []).map(id => String(id || '').trim()).filter(Boolean))];
    if (cleanIds.length === 0) return [];
    await ensureContractsSchema();
    if (dbPool) {
      const res = await dbPool.query(
        `SELECT DISTINCT ON (template_id) template_id, name, version, status, updated_at
         FROM contract_templates
         WHERE template_id = ANY($1::text[]) AND deleted_at IS NULL
         ORDER BY template_id, (CASE WHEN status = 'ACTIVE' THEN 1 WHEN status = 'DRAFT' THEN 2 ELSE 3 END), updated_at DESC`,
        [cleanIds]
      );
      return res.rows.map(r => ({
        templateId: r.template_id,
        name: r.name || r.template_id,
        version: r.version || 'v1.0',
        status: r.status || 'DRAFT',
        updatedAt: r.updated_at || null
      }));
    }
    const store = readOfflineStore();
    const idSet = new Set(cleanIds);
    const byId = new Map();
    for (const t of store.templates) {
      if (t.deleted_at || !idSet.has(t.template_id)) continue;
      const prev = byId.get(t.template_id);
      const rank = s => (s === 'ACTIVE' ? 1 : s === 'DRAFT' ? 2 : 3);
      if (!prev || rank(t.status) < rank(prev.status)) {
        byId.set(t.template_id, t);
      }
    }
    return Array.from(byId.values()).map(t => ({
      templateId: t.template_id,
      name: t.name || t.template_id,
      version: t.version || 'v1.0',
      status: t.status || 'DRAFT',
      updatedAt: t.updated_at || null
    }));
  }

  return {
    router,
    ensureContractsSchema,
    getContractsTrashItems,
    restoreContractsTrashItem,
    permanentDeleteContractsTrashItem,
    emptyContractsTrash,
    getTrashedTemplateIds,
    getPublicTemplatesMetadata
  };
}

module.exports = {
  createContractsModule
};
