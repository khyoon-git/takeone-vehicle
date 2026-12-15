// POST /api/settings  { enabled, start, end }  (관리자 전용)
// start / end 는 epoch ms 숫자 또는 null(빈 문자열)
import { db, isAdmin, readBody, ensureSchema } from './_db.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'method not allowed' });
  }
  if (!isAdmin(req)) return res.status(401).json({ error: 'unauthorized' });

  const sql = db();
  try {
    await ensureSchema(sql);
    const b = await readBody(req);
    const ops = [];

    // 상단 문구만 저장하는 요청(action:'text')과 접수기간 저장을 구분
    const clip = (v, n) => String(v == null ? '' : v).slice(0, n);
    const hasText = b.badge !== undefined || b.title !== undefined || b.sub !== undefined
      || b.noticeTitle !== undefined || b.noticeBody !== undefined;
    if (b.badge !== undefined) ops.push(['vehicle_badge', clip(b.badge, 80).trim()]);
    if (b.title !== undefined) ops.push(['vehicle_title', clip(b.title, 80).trim()]);
    if (b.sub !== undefined) ops.push(['vehicle_sub', clip(b.sub, 120).trim()]);
    if (b.noticeTitle !== undefined) ops.push(['vehicle_notice_title', clip(b.noticeTitle, 100).trim()]);
    if (b.noticeBody !== undefined) ops.push(['vehicle_notice_body', clip(b.noticeBody, 4000)]);

    // 접수기간(enabled/start/end)은 문구 전용 저장이 아닐 때만 갱신
    if (!(hasText && b.action === 'text')) {
      ops.push(['enabled', b.enabled ? '1' : '0']);
      ops.push(['start_ms', (b.start != null && b.start !== '') ? String(Number(b.start)) : '']);
      ops.push(['end_ms', (b.end != null && b.end !== '') ? String(Number(b.end)) : '']);
    }

    for (const [k, v] of ops) {
      await sql`INSERT INTO settings (key, value) VALUES (${k}, ${v})
                ON CONFLICT (key) DO UPDATE SET value = ${v}`;
    }
    return res.status(200).json({ ok: true });
  } catch (e) {
    return res.status(500).json({ error: String((e && e.message) || e) });
  }
}
