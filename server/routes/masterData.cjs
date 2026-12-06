const express = require('express');
const fs = require('fs');
const path = require('path');

const STARTER_MASTER_LISTS = [
  {
    id: 'ml_companies',
    code: 'companies',
    name: 'Companies',
    description: 'Internal legal entities & bank payment accounts (Party A)',
    sortOrder: 1,
    fields: [
      { id: 'f_comp_name', key: 'company_name', label: 'Company Name', type: 'text', required: true, isTitleField: true, showInTable: true },
      { id: 'f_comp_short', key: 'short_name', label: 'Short Name', type: 'text', showInTable: true },
      { id: 'f_comp_tax', key: 'tax_code', label: 'Tax ID', type: 'text', showInTable: true },
      { id: 'f_comp_issued_by', key: 'issued_by', label: 'Issued By', type: 'text' },
      { id: 'f_comp_issued_date', key: 'issued_date', label: 'Issued Date', type: 'date' },
      { id: 'f_comp_address', key: 'address', label: 'Address', type: 'textarea' },
      { id: 'f_comp_salutation', key: 'salutation', label: 'Salutation', type: 'select', options: ['Ông', 'Bà'] },
      { id: 'f_comp_rep', key: 'representative', label: 'Representative', type: 'text', showInTable: true },
      { id: 'f_comp_pos', key: 'position', label: 'Position', type: 'text' },
      { id: 'f_comp_bank_ben', key: 'bank_beneficiary', label: 'Bank Beneficiary', type: 'text' },
      { id: 'f_comp_bank_acc', key: 'bank_account_number', label: 'Bank Account No.', type: 'text' },
      { id: 'f_comp_bank_name', key: 'bank_name', label: 'Bank Name', type: 'text' }
    ]
  },
  {
    id: 'ml_partners',
    code: 'partners',
    name: 'Partners',
    description: 'Customers & Suppliers (Party B / Counterparties)',
    sortOrder: 2,
    fields: [
      { id: 'f_part_name', key: 'company_name', label: 'Company Name', type: 'text', required: true, isTitleField: true, showInTable: true },
      { id: 'f_part_type', key: 'partner_type', label: 'Type', type: 'select', required: true, showInTable: true, options: ['Customer', 'Supplier', 'Both'] },
      { id: 'f_part_short', key: 'short_name', label: 'Short Name', type: 'text' },
      { id: 'f_part_tax', key: 'tax_code', label: 'Tax ID', type: 'text', showInTable: true },
      { id: 'f_part_issued_by', key: 'issued_by', label: 'Issued By', type: 'text' },
      { id: 'f_part_issued_date', key: 'issued_date', label: 'Issued Date', type: 'date' },
      { id: 'f_part_address', key: 'address', label: 'Address', type: 'textarea' },
      { id: 'f_part_salutation', key: 'salutation', label: 'Salutation', type: 'select', options: ['Ông', 'Bà'] },
      { id: 'f_part_rep', key: 'representative', label: 'Representative', type: 'text', showInTable: true },
      { id: 'f_part_pos', key: 'position', label: 'Position', type: 'text' },
      { id: 'f_part_phone', key: 'phone', label: 'Phone', type: 'phone' },
      { id: 'f_part_email', key: 'email', label: 'Email', type: 'email' }
    ]
  },
  {
    id: 'ml_services',
    code: 'services',
    name: 'Services',
    description: 'ERP modules, software packages, and service scopes',
    sortOrder: 3,
    fields: [
      { id: 'f_srv_name', key: 'service_name', label: 'Service / Module', type: 'text', required: true, isTitleField: true, showInTable: true },
      { id: 'f_srv_code', key: 'service_code', label: 'Code', type: 'text', showInTable: true },
      { id: 'f_srv_unit', key: 'unit', label: 'Unit', type: 'select', options: ['Gói', 'ha/tháng', 'Tháng', 'Năm', 'Lần'] },
      { id: 'f_srv_setup', key: 'setup_fee', label: 'Setup Fee', type: 'currency', showInTable: true },
      { id: 'f_srv_recurring', key: 'recurring_fee', label: 'Recurring Fee', type: 'currency', showInTable: true },
      { id: 'f_srv_duration', key: 'default_duration', label: 'Duration', type: 'text' },
      { id: 'f_srv_vat', key: 'vat_rate', label: 'VAT', type: 'select', options: ['KCT', '0%', '8%', '10%'] },
      { id: 'f_srv_summary', key: 'solution_summary', label: 'Solution Summary', type: 'textarea' },
      { id: 'f_srv_features', key: 'standard_features', label: 'Standard Features', type: 'textarea' },
      { id: 'f_srv_warranty', key: 'warranty_scope', label: 'Warranty Scope', type: 'textarea' }
    ]
  }
];

const STARTER_MASTER_RECORDS = [
  {
    id: 'mr_fda_01',
    listId: 'ml_companies',
    title: 'CÔNG TY TNHH FARMNET DIGITAL ADVISORY',
    data: {
      company_name: 'CÔNG TY TNHH FARMNET DIGITAL ADVISORY',
      short_name: 'FDA',
      tax_code: '0318591121',
      issued_by: 'Phòng Đăng ký kinh doanh TP. Hồ Chí Minh',
      issued_date: '2024-07-26',
      address: 'Số 1 đường 24B, Phường Bình Trưng, Thành phố Hồ Chí Minh, Việt Nam',
      salutation: 'Ông',
      representative: 'Nguyễn Minh Tuấn',
      position: 'Giám đốc',
      bank_beneficiary: 'Công ty TNHH Farmnet Digital Advisory',
      bank_account_number: '9576668888',
      bank_name: 'Ngân Hàng TMCP Quân Đội (MBBank)'
    }
  },
  {
    id: 'mr_srv_farmos',
    listId: 'ml_services',
    title: 'Phân hệ Quản lý Vùng Trồng FARMOS',
    data: {
      service_name: 'Phân hệ Quản lý Vùng Trồng FARMOS',
      service_code: 'FARMOS',
      unit: 'ha/tháng',
      setup_fee: '50000000',
      recurring_fee: '250000',
      default_duration: '12 tháng',
      vat_rate: 'KCT',
      solution_summary: 'Bên A cung cấp cho Bên B quyền sử dụng Phân hệ Quản Lý Vùng Trồng FARMOS, một phần thuộc Hệ thống ERP của Bên A. Hệ thống số hóa toàn diện quy trình canh tác, quản lý nhân công và theo dõi chi phí vận hành theo từng vườn, từng hộ và từng vụ mùa.',
      standard_features: '- Số hóa quy trình canh tác theo từng giai đoạn sinh trưởng\n- Giao và nhận việc qua QR Code tại vườn\n- Nhắc việc tự động theo giai đoạn sinh trưởng\n- Theo dõi chi phí theo ha/vụ/hộ\n- Báo cáo năng suất và so sánh vườn real-time\n- Bản đồ GIS vùng trồng\n- Phân quyền theo vai trò: Admin / Manager / Kỹ thuật viên / Nông hộ',
      warranty_scope: 'Bảo hành miễn phí đối với lỗi chức năng phần mềm, lỗi dữ liệu, lỗi giao diện và trải nghiệm người dùng, lỗi đồng bộ dữ liệu giữa app mobile và web dashboard, và lỗi QR định danh.'
    }
  },
  {
    id: 'mr_srv_cerify',
    listId: 'ml_services',
    title: 'Phân hệ Quản lý Thông Tin Đơn Hàng (Cerify)',
    data: {
      service_name: 'Phân hệ Quản lý Thông Tin Đơn Hàng (Cerify)',
      service_code: 'CERIFY-OM',
      unit: 'Gói',
      setup_fee: '50000000',
      recurring_fee: '250000000',
      default_duration: '12 tháng',
      vat_rate: 'KCT',
      solution_summary: 'Phân hệ Quản Lý Thông Tin Đơn Hàng là hệ thống nền tảng quản lý chuỗi cung ứng và thông tin tiến độ sản xuất, chất lượng sản phẩm theo đơn hàng bán từ khâu thu mua, đóng gói, kiểm soát chất lượng đến vận chuyển.',
      standard_features: '- Quản lý đơn bán hàng (Sales Order Management)\n- Quản lý thực hiện đơn hàng (Order Fulfillment)\n- Quản lý vận chuyển và giao nhận (Shipment Management)\n- Quản lý thông tin chất lượng (Quality Control Information)\n- Quản lý hồ sơ sản xuất lô hàng (Production Batch Record)',
      warranty_scope: 'Bảo hành miễn phí đối với lỗi chức năng phần mềm, lỗi dữ liệu, và lỗi giao diện và trải nghiệm người dùng.'
    }
  }
];

function deriveRecordTitle(fields, data) {
  const list = Array.isArray(fields) ? fields : [];
  const titleField = list.find(f => f && f.isTitleField) || list[0];
  if (!titleField || !data) return 'Untitled';
  const raw = data[titleField.key];
  const str = raw !== undefined && raw !== null ? String(raw).trim() : '';
  return str || 'Untitled';
}

function mapListRow(row, countMap) {
  const fields = Array.isArray(row.fields) ? row.fields : (typeof row.fields === 'string' ? JSON.parse(row.fields || '[]') : []);
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    description: row.description || '',
    fields,
    sortOrder: row.sort_order ?? row.sortOrder ?? 0,
    recordCount: countMap ? (countMap.get(row.id) || 0) : (Number(row.record_count) || 0),
    createdBy: row.created_by || row.createdBy || null,
    createdAt: row.created_at || row.createdAt || null,
    updatedAt: row.updated_at || row.updatedAt || null,
    deletedAt: row.deleted_at || row.deletedAt || null,
    deletedBy: row.deleted_by || row.deletedBy || null
  };
}

function mapRecordRow(row) {
  const data = row.data && typeof row.data === 'object' ? row.data : (typeof row.data === 'string' ? JSON.parse(row.data || '{}') : {});
  return {
    id: row.id,
    listId: row.list_id || row.listId,
    title: row.title || 'Untitled',
    data,
    createdBy: row.created_by || row.createdBy || null,
    createdAt: row.created_at || row.createdAt || null,
    updatedAt: row.updated_at || row.updatedAt || null,
    deletedAt: row.deleted_at || row.deletedAt || null,
    deletedBy: row.deleted_by || row.deletedBy || null
  };
}

function createMasterDataModule({ dbPool, dataDir, requirePermission }) {
  const guard = typeof requirePermission === 'function' ? requirePermission : () => (_req, _res, next) => next();
  const router = express.Router();
  const offlineFilePath = path.join(dataDir, 'master_data.json');
  let schemaPromise = null;

  function readOfflineStore() {
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    if (!fs.existsSync(offlineFilePath)) {
      const now = new Date().toISOString();
      const seeded = {
        lists: STARTER_MASTER_LISTS.map(l => ({
          ...l,
          created_by: 'system',
          created_at: now,
          updated_at: now,
          deleted_at: null,
          deleted_by: null
        })),
        records: STARTER_MASTER_RECORDS.map(r => ({
          id: r.id,
          list_id: r.listId,
          title: r.title,
          data: r.data,
          created_by: 'system',
          created_at: now,
          updated_at: now,
          deleted_at: null,
          deleted_by: null
        }))
      };
      fs.writeFileSync(offlineFilePath, JSON.stringify(seeded, null, 2), 'utf8');
      return seeded;
    }
    try {
      const raw = fs.readFileSync(offlineFilePath, 'utf8');
      const parsed = JSON.parse(raw || '{}');
      return {
        lists: Array.isArray(parsed.lists) ? parsed.lists : [],
        records: Array.isArray(parsed.records) ? parsed.records : []
      };
    } catch {
      return { lists: [], records: [] };
    }
  }

  function writeOfflineStore(store) {
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    fs.writeFileSync(offlineFilePath, JSON.stringify(store, null, 2), 'utf8');
  }

  async function ensureMasterDataSchema() {
    if (!dbPool) {
      readOfflineStore();
      return;
    }
    if (!schemaPromise) {
      schemaPromise = (async () => {
        await dbPool.query(`
          CREATE TABLE IF NOT EXISTS master_lists (
            id TEXT PRIMARY KEY,
            code TEXT UNIQUE NOT NULL,
            name TEXT NOT NULL,
            description TEXT DEFAULT '',
            fields JSONB NOT NULL DEFAULT '[]'::jsonb,
            sort_order INTEGER NOT NULL DEFAULT 0,
            created_by TEXT DEFAULT NULL,
            created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
            deleted_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
            deleted_by TEXT DEFAULT NULL
          );

          CREATE TABLE IF NOT EXISTS master_records (
            id TEXT PRIMARY KEY,
            list_id TEXT NOT NULL REFERENCES master_lists(id) ON UPDATE CASCADE ON DELETE CASCADE,
            title TEXT NOT NULL,
            data JSONB NOT NULL DEFAULT '{}'::jsonb,
            created_by TEXT DEFAULT NULL,
            created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
            deleted_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
            deleted_by TEXT DEFAULT NULL
          );

          CREATE INDEX IF NOT EXISTS idx_master_records_list_id ON master_records(list_id);
          CREATE INDEX IF NOT EXISTS idx_master_records_list_active ON master_records(list_id, deleted_at, updated_at DESC);

          ALTER TABLE master_lists ENABLE ROW LEVEL SECURITY;
          ALTER TABLE master_records ENABLE ROW LEVEL SECURITY;
        `);

        // Seed starter lists & records ONLY when table has zero rows total (including soft-deleted)
        const countRes = await dbPool.query('SELECT COUNT(*)::int AS cnt FROM master_lists');
        if ((countRes.rows[0]?.cnt || 0) === 0) {
          for (const list of STARTER_MASTER_LISTS) {
            await dbPool.query(
              `INSERT INTO master_lists (id, code, name, description, fields, sort_order, created_by)
               VALUES ($1, $2, $3, $4, $5::jsonb, $6, 'system')
               ON CONFLICT (id) DO NOTHING`,
              [list.id, list.code, list.name, list.description, JSON.stringify(list.fields), list.sortOrder]
            );
          }
          for (const rec of STARTER_MASTER_RECORDS) {
            await dbPool.query(
              `INSERT INTO master_records (id, list_id, title, data, created_by)
               VALUES ($1, $2, $3, $4::jsonb, 'system')
               ON CONFLICT (id) DO NOTHING`,
              [rec.id, rec.listId, rec.title, JSON.stringify(rec.data)]
            );
          }
        }
      })().catch((err) => {
        schemaPromise = null;
        throw err;
      });
    }
    await schemaPromise;
  }

  // GET /api/master-data/bootstrap (Single-round active lists + active records payload)
  router.get('/bootstrap', async (req, res) => {
    try {
      res.set('Cache-Control', 'no-store');
      await ensureMasterDataSchema();
      if (dbPool) {
        const [listsRes, recsRes] = await Promise.all([
          dbPool.query(
            `SELECT * FROM master_lists WHERE deleted_at IS NULL ORDER BY sort_order ASC, created_at ASC`
          ),
          dbPool.query(
            `SELECT r.*
             FROM master_records r
             JOIN master_lists l ON l.id = r.list_id
             WHERE r.deleted_at IS NULL AND l.deleted_at IS NULL
             ORDER BY r.updated_at DESC, r.created_at DESC`
          )
        ]);
        const countMap = new Map();
        for (const r of recsRes.rows) {
          countMap.set(r.list_id, (countMap.get(r.list_id) || 0) + 1);
        }
        return res.json({
          lists: listsRes.rows.map(row => mapListRow(row, countMap)),
          records: recsRes.rows.map(mapRecordRow)
        });
      }

      const store = readOfflineStore();
      const activeListIds = new Set(store.lists.filter(l => !l.deleted_at).map(l => l.id));
      const countMap = new Map();
      const activeRecords = store.records
        .filter(r => !r.deleted_at && activeListIds.has(r.list_id))
        .sort((a, b) => new Date(b.updated_at || b.created_at || 0).getTime() - new Date(a.updated_at || a.created_at || 0).getTime());
      for (const r of activeRecords) {
        countMap.set(r.list_id, (countMap.get(r.list_id) || 0) + 1);
      }
      const lists = store.lists
        .filter(l => !l.deleted_at)
        .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
        .map(l => mapListRow(l, countMap));
      return res.json({
        lists,
        records: activeRecords.map(mapRecordRow)
      });
    } catch (err) {
      console.error('Error bootstrapping Master Data:', err);
      res.status(500).json({ error: 'Failed to load Master Data' });
    }
  });

  // GET /api/master-data/lists
  router.get('/lists', async (req, res) => {
    try {
      res.set('Cache-Control', 'no-store');
      await ensureMasterDataSchema();
      if (dbPool) {
        const result = await dbPool.query(`
          SELECT l.*, COALESCE(rc.cnt, 0)::int AS record_count
          FROM master_lists l
          LEFT JOIN (
            SELECT list_id, COUNT(*)::int AS cnt
            FROM master_records
            WHERE deleted_at IS NULL
            GROUP BY list_id
          ) rc ON rc.list_id = l.id
          WHERE l.deleted_at IS NULL
          ORDER BY l.sort_order ASC, l.created_at ASC
        `);
        return res.json(result.rows.map(r => mapListRow(r)));
      }
      const store = readOfflineStore();
      const countMap = new Map();
      for (const r of store.records) {
        if (!r.deleted_at) {
          countMap.set(r.list_id, (countMap.get(r.list_id) || 0) + 1);
        }
      }
      const lists = store.lists
        .filter(l => !l.deleted_at)
        .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
        .map(l => mapListRow(l, countMap));
      return res.json(lists);
    } catch (err) {
      console.error('Error listing master_lists:', err);
      res.status(500).json({ error: 'Failed to load Master Data lists' });
    }
  });

  // POST /api/master-data/lists
  router.post('/lists', guard('design_contracts'), async (req, res) => {
    try {
      await ensureMasterDataSchema();
      const { code, name, description = '', fields = [], sortOrder, createdBy = null } = req.body || {};
      const cleanCode = String(code || '').trim().toLowerCase();
      const cleanName = String(name || '').trim();
      if (!cleanCode || !cleanName || !Array.isArray(fields) || fields.length === 0) {
        return res.status(400).json({ error: 'code, name, and at least one field are required.' });
      }
      const id = `ml_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

      if (dbPool) {
        const dup = await dbPool.query('SELECT id FROM master_lists WHERE LOWER(code) = $1 LIMIT 1', [cleanCode]);
        if (dup.rows.length > 0) {
          return res.status(409).json({ error: `A list with code "${cleanCode}" already exists.` });
        }
        const maxOrderRes = await dbPool.query('SELECT COALESCE(MAX(sort_order), 0)::int AS max_order FROM master_lists');
        const nextOrder = Number.isFinite(Number(sortOrder)) ? Number(sortOrder) : (maxOrderRes.rows[0].max_order + 1);
        const inserted = await dbPool.query(
          `INSERT INTO master_lists (id, code, name, description, fields, sort_order, created_by)
           VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)
           RETURNING *`,
          [id, cleanCode, cleanName, String(description || ''), JSON.stringify(fields), nextOrder, createdBy]
        );
        return res.status(201).json(mapListRow({ ...inserted.rows[0], record_count: 0 }));
      }

      const store = readOfflineStore();
      if (store.lists.some(l => l.code.toLowerCase() === cleanCode)) {
        return res.status(409).json({ error: `A list with code "${cleanCode}" already exists.` });
      }
      const nextOrder = Number.isFinite(Number(sortOrder))
        ? Number(sortOrder)
        : store.lists.reduce((m, l) => Math.max(m, l.sort_order || 0), 0) + 1;
      const now = new Date().toISOString();
      const row = {
        id,
        code: cleanCode,
        name: cleanName,
        description: String(description || ''),
        fields,
        sort_order: nextOrder,
        created_by: createdBy,
        created_at: now,
        updated_at: now,
        deleted_at: null,
        deleted_by: null
      };
      store.lists.push(row);
      writeOfflineStore(store);
      return res.status(201).json(mapListRow({ ...row, record_count: 0 }));
    } catch (err) {
      console.error('Error creating master_list:', err);
      res.status(500).json({ error: 'Failed to create Master Data list' });
    }
  });

  // PUT /api/master-data/lists/:id
  router.put('/lists/:id', guard('design_contracts'), async (req, res) => {
    try {
      await ensureMasterDataSchema();
      const { id } = req.params;
      const { code, name, description = '', fields } = req.body || {};
      const cleanName = String(name || '').trim();
      const cleanCode = code !== undefined ? String(code).trim().toLowerCase() : undefined;
      if (!cleanName || !Array.isArray(fields) || fields.length === 0) {
        return res.status(400).json({ error: 'name and at least one field are required.' });
      }

      if (dbPool) {
        const existing = await dbPool.query('SELECT * FROM master_lists WHERE id = $1 AND deleted_at IS NULL', [id]);
        if (existing.rows.length === 0) {
          return res.status(404).json({ error: 'List not found' });
        }
        const targetCode = cleanCode || existing.rows[0].code;
        if (targetCode !== existing.rows[0].code) {
          const dup = await dbPool.query('SELECT id FROM master_lists WHERE LOWER(code) = $1 AND id <> $2', [targetCode, id]);
          if (dup.rows.length > 0) {
            return res.status(409).json({ error: `A list with code "${targetCode}" already exists.` });
          }
        }
        const updated = await dbPool.query(
          `UPDATE master_lists
           SET code = $2, name = $3, description = $4, fields = $5::jsonb, updated_at = CURRENT_TIMESTAMP
           WHERE id = $1
           RETURNING *`,
          [id, targetCode, cleanName, String(description || ''), JSON.stringify(fields)]
        );
        // Re-sync record titles in case title field changed
        const recs = await dbPool.query('SELECT id, data FROM master_records WHERE list_id = $1 AND deleted_at IS NULL', [id]);
        for (const rec of recs.rows) {
          const nextTitle = deriveRecordTitle(fields, rec.data);
          await dbPool.query('UPDATE master_records SET title = $2 WHERE id = $1', [rec.id, nextTitle]);
        }
        return res.json(mapListRow({ ...updated.rows[0], record_count: recs.rows.length }));
      }

      const store = readOfflineStore();
      const list = store.lists.find(l => l.id === id && !l.deleted_at);
      if (!list) return res.status(404).json({ error: 'List not found' });
      const targetCode = cleanCode || list.code;
      if (targetCode !== list.code && store.lists.some(l => l.code.toLowerCase() === targetCode && l.id !== id)) {
        return res.status(409).json({ error: `A list with code "${targetCode}" already exists.` });
      }
      list.code = targetCode;
      list.name = cleanName;
      list.description = String(description || '');
      list.fields = fields;
      list.updated_at = new Date().toISOString();
      let activeCount = 0;
      for (const rec of store.records) {
        if (rec.list_id === id && !rec.deleted_at) {
          rec.title = deriveRecordTitle(fields, rec.data);
          activeCount++;
        }
      }
      writeOfflineStore(store);
      return res.json(mapListRow({ ...list, record_count: activeCount }));
    } catch (err) {
      console.error('Error updating master_list:', err);
      res.status(500).json({ error: 'Failed to update Master Data list' });
    }
  });

  // DELETE /api/master-data/lists/:id (Soft Delete)
  router.delete('/lists/:id', guard('design_contracts'), async (req, res) => {
    try {
      await ensureMasterDataSchema();
      const { id } = req.params;
      const deletedBy = req.body?.deletedBy || req.query.deletedBy || null;
      if (dbPool) {
        const result = await dbPool.query(
          `UPDATE master_lists SET deleted_at = CURRENT_TIMESTAMP, deleted_by = $2 WHERE id = $1 AND deleted_at IS NULL RETURNING id`,
          [id, deletedBy]
        );
        if (result.rows.length === 0) return res.status(404).json({ error: 'List not found' });
        return res.json({ success: true, id });
      }
      const store = readOfflineStore();
      const list = store.lists.find(l => l.id === id && !l.deleted_at);
      if (!list) return res.status(404).json({ error: 'List not found' });
      list.deleted_at = new Date().toISOString();
      list.deleted_by = deletedBy;
      writeOfflineStore(store);
      return res.json({ success: true, id });
    } catch (err) {
      console.error('Error deleting master_list:', err);
      res.status(500).json({ error: 'Failed to delete Master Data list' });
    }
  });

  // GET /api/master-data/bootstrap (Single-round active lists + active records payload)
  router.get('/bootstrap', async (req, res) => {
    try {
      res.set('Cache-Control', 'no-store');
      await ensureMasterDataSchema();
      if (dbPool) {
        const [listsRes, recsRes] = await Promise.all([
          dbPool.query(
            `SELECT * FROM master_lists WHERE deleted_at IS NULL ORDER BY sort_order ASC, created_at ASC`
          ),
          dbPool.query(
            `SELECT r.*
             FROM master_records r
             JOIN master_lists l ON l.id = r.list_id
             WHERE r.deleted_at IS NULL AND l.deleted_at IS NULL
             ORDER BY r.updated_at DESC, r.created_at DESC`
          )
        ]);
        const countMap = new Map();
        for (const r of recsRes.rows) {
          countMap.set(r.list_id, (countMap.get(r.list_id) || 0) + 1);
        }
        return res.json({
          lists: listsRes.rows.map(row => mapListRow(row, countMap)),
          records: recsRes.rows.map(mapRecordRow)
        });
      }

      const store = readOfflineStore();
      const activeListIds = new Set(store.lists.filter(l => !l.deleted_at).map(l => l.id));
      const countMap = new Map();
      const activeRecords = store.records
        .filter(r => !r.deleted_at && activeListIds.has(r.list_id))
        .sort((a, b) => new Date(b.updated_at || b.created_at || 0).getTime() - new Date(a.updated_at || a.created_at || 0).getTime());
      for (const r of activeRecords) {
        countMap.set(r.list_id, (countMap.get(r.list_id) || 0) + 1);
      }
      const lists = store.lists
        .filter(l => !l.deleted_at)
        .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
        .map(l => mapListRow(l, countMap));
      return res.json({
        lists,
        records: activeRecords.map(mapRecordRow)
      });
    } catch (err) {
      console.error('Error bootstrapping Master Data:', err);
      res.status(500).json({ error: 'Failed to load Master Data' });
    }
  });

  // GET /api/master-data/lists/:id/records
  router.get('/lists/:id/records', async (req, res) => {
    try {
      res.set('Cache-Control', 'no-store');
      await ensureMasterDataSchema();
      const { id } = req.params;
      if (dbPool) {
        const result = await dbPool.query(
          `SELECT r.*
           FROM master_records r
           JOIN master_lists l ON l.id = r.list_id
           WHERE r.list_id = $1 AND r.deleted_at IS NULL AND l.deleted_at IS NULL
           ORDER BY r.updated_at DESC, r.created_at DESC`,
          [id]
        );
        return res.json(result.rows.map(mapRecordRow));
      }
      const store = readOfflineStore();
      const listActive = store.lists.some(l => l.id === id && !l.deleted_at);
      if (!listActive) return res.json([]);
      const records = store.records
        .filter(r => r.list_id === id && !r.deleted_at)
        .sort((a, b) => new Date(b.updated_at || 0).getTime() - new Date(a.updated_at || 0).getTime())
        .map(mapRecordRow);
      return res.json(records);
    } catch (err) {
      console.error('Error listing master_records:', err);
      res.status(500).json({ error: 'Failed to load Master Data records' });
    }
  });

  // GET /api/master-data/records (All active records, optional ?listId= or ?listCode=)
  router.get('/records', async (req, res) => {
    try {
      res.set('Cache-Control', 'no-store');
      await ensureMasterDataSchema();
      const { listId, listCode } = req.query;
      if (dbPool) {
        let query = `
          SELECT r.*
          FROM master_records r
          JOIN master_lists l ON l.id = r.list_id
          WHERE r.deleted_at IS NULL AND l.deleted_at IS NULL
        `;
        const params = [];
        if (listId) {
          params.push(String(listId));
          query += ` AND r.list_id = $${params.length}`;
        }
        if (listCode) {
          params.push(String(listCode).toLowerCase());
          query += ` AND LOWER(l.code) = $${params.length}`;
        }
        query += ' ORDER BY r.title ASC';
        const result = await dbPool.query(query, params);
        return res.json(result.rows.map(mapRecordRow));
      }
      const store = readOfflineStore();
      const activeListMap = new Map(store.lists.filter(l => !l.deleted_at).map(l => [l.id, l]));
      const records = store.records
        .filter(r => {
          if (r.deleted_at) return false;
          const parent = activeListMap.get(r.list_id);
          if (!parent) return false;
          if (listId && r.list_id !== String(listId)) return false;
          if (listCode && parent.code.toLowerCase() !== String(listCode).toLowerCase()) return false;
          return true;
        })
        .sort((a, b) => String(a.title || '').localeCompare(String(b.title || '')))
        .map(mapRecordRow);
      return res.json(records);
    } catch (err) {
      console.error('Error fetching master_records:', err);
      res.status(500).json({ error: 'Failed to load Master Data records' });
    }
  });

  // POST /api/master-data/lists/:id/records
  router.post('/lists/:id/records', guard(['design_contracts', 'create_contract']), async (req, res) => {
    try {
      await ensureMasterDataSchema();
      const { id: listId } = req.params;
      const { data = {}, title: explicitTitle, createdBy = null } = req.body || {};
      const recId = `mr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

      if (dbPool) {
        const listRes = await dbPool.query('SELECT fields FROM master_lists WHERE id = $1 AND deleted_at IS NULL', [listId]);
        if (listRes.rows.length === 0) return res.status(404).json({ error: 'Master Data list not found' });
        const fields = Array.isArray(listRes.rows[0].fields) ? listRes.rows[0].fields : [];
        const title = (explicitTitle && String(explicitTitle).trim()) || deriveRecordTitle(fields, data);
        const inserted = await dbPool.query(
          `INSERT INTO master_records (id, list_id, title, data, created_by)
           VALUES ($1, $2, $3, $4::jsonb, $5)
           RETURNING *`,
          [recId, listId, title, JSON.stringify(data || {}), createdBy]
        );
        return res.status(201).json(mapRecordRow(inserted.rows[0]));
      }

      const store = readOfflineStore();
      const list = store.lists.find(l => l.id === listId && !l.deleted_at);
      if (!list) return res.status(404).json({ error: 'Master Data list not found' });
      const title = (explicitTitle && String(explicitTitle).trim()) || deriveRecordTitle(list.fields, data);
      const now = new Date().toISOString();
      const row = {
        id: recId,
        list_id: listId,
        title,
        data: data || {},
        created_by: createdBy,
        created_at: now,
        updated_at: now,
        deleted_at: null,
        deleted_by: null
      };
      store.records.push(row);
      writeOfflineStore(store);
      return res.status(201).json(mapRecordRow(row));
    } catch (err) {
      console.error('Error creating master_record:', err);
      res.status(500).json({ error: 'Failed to create record' });
    }
  });

  // PUT /api/master-data/records/:id
  router.put('/records/:id', guard('design_contracts'), async (req, res) => {
    try {
      await ensureMasterDataSchema();
      const { id } = req.params;
      const { data = {}, title: explicitTitle } = req.body || {};

      if (dbPool) {
        const existing = await dbPool.query(
          `SELECT r.id, r.list_id, l.fields
           FROM master_records r
           JOIN master_lists l ON l.id = r.list_id
           WHERE r.id = $1 AND r.deleted_at IS NULL`,
          [id]
        );
        if (existing.rows.length === 0) return res.status(404).json({ error: 'Record not found' });
        const fields = Array.isArray(existing.rows[0].fields) ? existing.rows[0].fields : [];
        const title = (explicitTitle && String(explicitTitle).trim()) || deriveRecordTitle(fields, data);
        const updated = await dbPool.query(
          `UPDATE master_records
           SET title = $2, data = $3::jsonb, updated_at = CURRENT_TIMESTAMP
           WHERE id = $1
           RETURNING *`,
          [id, title, JSON.stringify(data || {})]
        );
        return res.json(mapRecordRow(updated.rows[0]));
      }

      const store = readOfflineStore();
      const rec = store.records.find(r => r.id === id && !r.deleted_at);
      if (!rec) return res.status(404).json({ error: 'Record not found' });
      const list = store.lists.find(l => l.id === rec.list_id);
      const title = (explicitTitle && String(explicitTitle).trim()) || deriveRecordTitle(list?.fields || [], data);
      rec.title = title;
      rec.data = data || {};
      rec.updated_at = new Date().toISOString();
      writeOfflineStore(store);
      return res.json(mapRecordRow(rec));
    } catch (err) {
      console.error('Error updating master_record:', err);
      res.status(500).json({ error: 'Failed to update record' });
    }
  });

  // DELETE /api/master-data/records/:id (Soft Delete)
  router.delete('/records/:id', guard('design_contracts'), async (req, res) => {
    try {
      await ensureMasterDataSchema();
      const { id } = req.params;
      const deletedBy = req.body?.deletedBy || req.query.deletedBy || null;
      if (dbPool) {
        const result = await dbPool.query(
          `UPDATE master_records SET deleted_at = CURRENT_TIMESTAMP, deleted_by = $2 WHERE id = $1 AND deleted_at IS NULL RETURNING id`,
          [id, deletedBy]
        );
        if (result.rows.length === 0) return res.status(404).json({ error: 'Record not found' });
        return res.json({ success: true, id });
      }
      const store = readOfflineStore();
      const rec = store.records.find(r => r.id === id && !r.deleted_at);
      if (!rec) return res.status(404).json({ error: 'Record not found' });
      rec.deleted_at = new Date().toISOString();
      rec.deleted_by = deletedBy;
      writeOfflineStore(store);
      return res.json({ success: true, id });
    } catch (err) {
      console.error('Error deleting master_record:', err);
      res.status(500).json({ error: 'Failed to delete record' });
    }
  });

  // ── Trash Integration Helpers ────────────────────────────────────────────────
  async function getMasterDataTrashItems() {
    await ensureMasterDataSchema();
    if (dbPool) {
      const [listsRes, recsRes] = await Promise.all([
        dbPool.query('SELECT id, code, name, deleted_at, deleted_by FROM master_lists WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC'),
        dbPool.query(`
          SELECT r.id, r.list_id, r.title, r.deleted_at, r.deleted_by, l.name AS list_name
          FROM master_records r
          LEFT JOIN master_lists l ON l.id = r.list_id
          WHERE r.deleted_at IS NOT NULL
          ORDER BY r.deleted_at DESC
        `)
      ]);
      return {
        listItems: listsRes.rows.map(l => ({
          entityType: 'master_list',
          id: l.id,
          title: l.name,
          subtitle: `List (${l.code})`,
          deletedAt: l.deleted_at,
          deletedBy: l.deleted_by || null,
          meta: { listId: l.id, listName: l.name }
        })),
        recordItems: recsRes.rows.map(r => ({
          entityType: 'master_record',
          id: r.id,
          title: r.title || r.id,
          subtitle: r.list_name ? `In ${r.list_name}` : 'Master Record',
          deletedAt: r.deleted_at,
          deletedBy: r.deleted_by || null,
          meta: { listId: r.list_id, listName: r.list_name || undefined }
        }))
      };
    }

    const store = readOfflineStore();
    const listMap = new Map(store.lists.map(l => [l.id, l]));
    return {
      listItems: store.lists.filter(l => Boolean(l.deleted_at)).map(l => ({
        entityType: 'master_list',
        id: l.id,
        title: l.name,
        subtitle: `List (${l.code})`,
        deletedAt: l.deleted_at,
        deletedBy: l.deleted_by || null,
        meta: { listId: l.id, listName: l.name }
      })),
      recordItems: store.records.filter(r => Boolean(r.deleted_at)).map(r => {
        const parent = listMap.get(r.list_id);
        return {
          entityType: 'master_record',
          id: r.id,
          title: r.title || r.id,
          subtitle: parent ? `In ${parent.name}` : 'Master Record',
          deletedAt: r.deleted_at,
          deletedBy: r.deleted_by || null,
          meta: { listId: r.list_id, listName: parent?.name }
        };
      })
    };
  }

  async function restoreMasterDataTrashItem(entityType, id) {
    await ensureMasterDataSchema();
    if (dbPool) {
      if (entityType === 'master_list') {
        const r = await dbPool.query('UPDATE master_lists SET deleted_at = NULL, deleted_by = NULL WHERE id = $1 AND deleted_at IS NOT NULL', [id]);
        return r.rowCount || 0;
      }
      if (entityType === 'master_record') {
        const r = await dbPool.query('UPDATE master_records SET deleted_at = NULL, deleted_by = NULL WHERE id = $1 AND deleted_at IS NOT NULL', [id]);
        return r.rowCount || 0;
      }
      return 0;
    }
    const store = readOfflineStore();
    let count = 0;
    if (entityType === 'master_list') {
      store.lists.forEach(l => {
        if (l.id === id && l.deleted_at) { l.deleted_at = null; l.deleted_by = null; count++; }
      });
    } else if (entityType === 'master_record') {
      store.records.forEach(r => {
        if (r.id === id && r.deleted_at) { r.deleted_at = null; r.deleted_by = null; count++; }
      });
    }
    if (count > 0) writeOfflineStore(store);
    return count;
  }

  async function permanentDeleteMasterDataTrashItem(entityType, id) {
    await ensureMasterDataSchema();
    if (dbPool) {
      if (entityType === 'master_list') {
        const r = await dbPool.query('DELETE FROM master_lists WHERE id = $1 AND deleted_at IS NOT NULL', [id]);
        return r.rowCount || 0;
      }
      if (entityType === 'master_record') {
        const r = await dbPool.query('DELETE FROM master_records WHERE id = $1 AND deleted_at IS NOT NULL', [id]);
        return r.rowCount || 0;
      }
      return 0;
    }
    const store = readOfflineStore();
    let count = 0;
    if (entityType === 'master_list') {
      const prevLen = store.lists.length;
      store.lists = store.lists.filter(l => !(l.id === id && l.deleted_at));
      count = prevLen - store.lists.length;
      if (count > 0) {
        store.records = store.records.filter(r => r.list_id !== id);
      }
    } else if (entityType === 'master_record') {
      const prevLen = store.records.length;
      store.records = store.records.filter(r => !(r.id === id && r.deleted_at));
      count = prevLen - store.records.length;
    }
    if (count > 0) writeOfflineStore(store);
    return count;
  }

  async function emptyMasterDataTrash(typeFilter = 'all') {
    await ensureMasterDataSchema();
    let deletedCount = 0;
    if (dbPool) {
      if (typeFilter === 'all' || typeFilter === 'master_record') {
        const r = await dbPool.query('DELETE FROM master_records WHERE deleted_at IS NOT NULL');
        deletedCount += r.rowCount || 0;
      }
      if (typeFilter === 'all' || typeFilter === 'master_list') {
        const r = await dbPool.query('DELETE FROM master_lists WHERE deleted_at IS NOT NULL');
        deletedCount += r.rowCount || 0;
      }
      return deletedCount;
    }
    const store = readOfflineStore();
    if (typeFilter === 'all' || typeFilter === 'master_record') {
      const prevLen = store.records.length;
      store.records = store.records.filter(r => !r.deleted_at);
      deletedCount += prevLen - store.records.length;
    }
    if (typeFilter === 'all' || typeFilter === 'master_list') {
      const trashedIds = new Set(store.lists.filter(l => l.deleted_at).map(l => l.id));
      const prevLen = store.lists.length;
      store.lists = store.lists.filter(l => !l.deleted_at);
      deletedCount += prevLen - store.lists.length;
      if (trashedIds.size > 0) {
        store.records = store.records.filter(r => !trashedIds.has(r.list_id));
      }
    }
    if (deletedCount > 0) writeOfflineStore(store);
    return deletedCount;
  }

  return {
    router,
    ensureMasterDataSchema,
    getMasterDataTrashItems,
    restoreMasterDataTrashItem,
    permanentDeleteMasterDataTrashItem,
    emptyMasterDataTrash
  };
}

module.exports = {
  createMasterDataModule
};
