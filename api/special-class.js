// 특강 신청 현황 API
//   GET  /api/special-class                      -> { data }  (공개, 현황 데이터)
//   POST /api/special-class { action:'save', data }           (관리자, 전체 저장)
import { db, isAdmin, readBody, clip } from './_db.js';

let _ready = false;
async function ensure(sql) {
  if (_ready) return;
  await sql`CREATE TABLE IF NOT EXISTS special_config (
    id INT PRIMARY KEY,
    data JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`;
  _ready = true;
}

const DEFAULT_DATA = { title: '특강 신청 현황', intro: '', maskNames: false, groups: [] };

// 저장 전 안전하게 정리(크기 제한)
function sanitize(input) {
  const d = (input && typeof input === 'object') ? input : {};
  const out = {
    title: clip(d.title || '특강 신청 현황', 60),
    intro: clip(d.intro || '', 500),
    maskNames: !!d.maskNames,
    groups: [],
  };
  const groups = Array.isArray(d.groups) ? d.groups.slice(0, 30) : [];
  for (const g of groups) {
    if (!g || typeof g !== 'object') continue;
    const cols = Array.isArray(g.cols) ? g.cols.slice(0, 24) : [];
    const cleanCols = [];
    for (const c of cols) {
      if (!c || typeof c !== 'object') continue;
      let cap = parseInt(c.cap, 10); if (!(cap >= 0)) cap = 0; if (cap > 999) cap = 999;
      let names = Array.isArray(c.names) ? c.names : [];
      names = names.map((n) => clip(n, 30).trim()).filter((n) => n).slice(0, 500);
      cleanCols.push({ label: clip(c.label || '', 20), cap, names });
    }
    out.groups.push({ name: clip(g.name || '', 40), cols: cleanCols });
  }
  return out;
}

export default async function handler(req, res) {
  const sql = db();
  try {
    await ensure(sql);

    if (req.method === 'GET') {
      const rows = await sql`SELECT data, updated_at FROM special_config WHERE id=1 LIMIT 1`;
      if (!rows.length) return res.status(200).json({ data: DEFAULT_DATA, updatedAt: null });
      const data = rows[0].data || DEFAULT_DATA;
      return res.status(200).json({ data, updatedAt: rows[0].updated_at });
    }

    if (req.method === 'POST') {
      if (!isAdmin(req)) return res.status(401).json({ error: 'unauthorized' });
      const b = await readBody(req);
      if ((b.action || 'save') !== 'save') return res.status(400).json({ error: 'invalid action' });
      const clean = sanitize(b.data);
      const json = JSON.stringify(clean);
      await sql`
        INSERT INTO special_config (id, data, updated_at)
        VALUES (1, ${json}::jsonb, now())
        ON CONFLICT (id) DO UPDATE SET data = ${json}::jsonb, updated_at = now()`;
      return res.status(200).json({ ok: true, data: clean });
    }

    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'method not allowed' });
  } catch (e) {
    return res.status(500).json({ error: String((e && e.message) || e) });
  }
}
