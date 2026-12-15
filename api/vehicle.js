// 차량 신청 통합 API (여러 엔드포인트를 하나의 서버리스 함수로 합침)
//   GET  /api/vehicle?action=status            -> 신청 열림 여부 + 상단문구/안내문 (공개)
//   GET  /api/vehicle?action=records           -> 전체 신청 목록 (관리자)
//   POST /api/vehicle { action:'login', password }                 -> 관리자 비밀번호 확인
//   POST /api/vehicle { action:'submit', name, pin, building, memo, days[] }  -> 신청 등록 (공개)
//   POST /api/vehicle { action:'lookup', name, pin }               -> 본인 신청 내역 조회 (공개)
//   POST /api/vehicle { action:'edit', name, pin, building, memo, days[] }    -> 본인 신청 수정 (공개)
//   POST /api/vehicle { action:'delete', mode:'one'|'all', id }    -> 신청 삭제 (관리자)
//   POST /api/vehicle { action:'buildings', building, ids[] }      -> 관 일괄 변경 (관리자)
//   POST /api/vehicle { action:'settings', scope?, ... }           -> 접수기간/문구/안내문 저장 (관리자)
import { db, isAdmin, readBody, toRecord, clip, getSettings, computeOpen, ensureSchema } from './_db.js';

export default async function handler(req, res) {
  const sql = db();
  try {
    // ── GET ──
    if (req.method === 'GET') {
      const action = (req.query && req.query.action) || 'status';

      if (action === 'records') {
        if (!isAdmin(req)) return res.status(401).json({ error: 'unauthorized' });
        const rows = await sql`SELECT * FROM records ORDER BY name ASC, id ASC`;
        return res.status(200).json({ records: rows.map(toRecord) });
      }

      // 기본: status
      const st = await getSettings(sql);
      return res.status(200).json({
        open: computeOpen(st),
        enabled: st.enabled, start: st.start, end: st.end,
        badge: st.badge, title: st.title, sub: st.sub,
        noticeTitle: st.noticeTitle, noticeBody: st.noticeBody,
      });
    }

    // ── POST ──
    if (req.method === 'POST') {
      const b = await readBody(req);
      const action = b.action || '';

      // 관리자 로그인 확인
      if (action === 'login') {
        const expected = process.env.ADMIN_PASSWORD || '';
        if (expected && String(b.password || '') === expected) return res.status(200).json({ ok: true });
        return res.status(401).json({ ok: false });
      }

      // 신청 등록 (공개)
      if (action === 'submit') {
        const st = await getSettings(sql);
        if (!computeOpen(st)) return res.status(403).json({ error: '현재 차량 신청 기간이 아닙니다.' });
        const name = String(b.name || '').trim();
        const pin = String(b.pin || '').trim();
        const building = clip(b.building, 10);
        const memo = String(b.memo || '');
        const days = Array.isArray(b.days) ? b.days : [];
        if (!name) return res.status(400).json({ error: '이름이 필요합니다' });
        if (!/^\d{4}$/.test(pin)) return res.status(400).json({ error: 'PIN은 숫자 4자리여야 합니다' });
        if (days.length === 0) return res.status(400).json({ error: '요일을 선택해 주세요' });

        const overwritten = [];
        for (const d of days) {
          const day = String(d.day || '');
          if (!day) continue;
          const existing = await sql`SELECT 1 FROM records WHERE name=${name} AND day=${day} LIMIT 1`;
          if (existing.length) overwritten.push(day);
          await sql`DELETE FROM records WHERE name=${name} AND day=${day}`;
          await sql`
            INSERT INTO records
              (name, pin, day, class_time, arrive_place, school_time, arrive_method, depart_place, depart_method, memo, building)
            VALUES
              (${name}, ${pin}, ${day}, ${clip(d.time,10)}, ${clip(d.arrLoc,40)}, ${clip(d.schoolTime,20)}, ${clip(d.arrMethod,10)}, ${clip(d.depLoc,40)}, ${clip(d.depMethod,10)}, ${clip(memo,200)}, ${building})
          `;
        }
        return res.status(200).json({ ok: true, overwritten });
      }

      // 본인 조회 (공개)
      if (action === 'lookup') {
        const n = String(b.name || '').trim();
        const p = String(b.pin || '').trim();
        if (!n || !p) return res.status(400).json({ error: '이름과 PIN을 입력해 주세요' });
        const rows = await sql`SELECT * FROM records WHERE name=${n} AND pin=${p} ORDER BY id ASC`;
        return res.status(200).json({ records: rows.map(toRecord) });
      }

      // 본인 수정 (공개)
      if (action === 'edit') {
        const st = await getSettings(sql);
        if (!computeOpen(st)) return res.status(403).json({ error: '현재 차량 신청 기간이 아닙니다.' });
        const name = String(b.name || '').trim();
        const pin = String(b.pin || '').trim();
        const building = clip(b.building, 10);
        const memo = String(b.memo || '');
        const days = Array.isArray(b.days) ? b.days : [];
        if (!name || !pin) return res.status(400).json({ error: '이름과 PIN이 필요합니다' });
        const own = await sql`SELECT 1 FROM records WHERE name=${name} AND pin=${pin} LIMIT 1`;
        if (own.length === 0) return res.status(403).json({ error: '수정 권한이 없습니다' });
        await sql`DELETE FROM records WHERE name=${name} AND pin=${pin}`;
        for (const d of days) {
          const day = String(d.day || '');
          if (!day) continue;
          await sql`DELETE FROM records WHERE name=${name} AND day=${day}`;
          await sql`
            INSERT INTO records
              (name, pin, day, class_time, arrive_place, school_time, arrive_method, depart_place, depart_method, memo, building)
            VALUES
              (${name}, ${pin}, ${day}, ${clip(d.time,10)}, ${clip(d.arrLoc,40)}, ${clip(d.schoolTime,20)}, ${clip(d.arrMethod,10)}, ${clip(d.depLoc,40)}, ${clip(d.depMethod,10)}, ${clip(memo,200)}, ${building})
          `;
        }
        return res.status(200).json({ ok: true });
      }

      // ↓ 아래는 관리자 전용
      if (!isAdmin(req)) return res.status(401).json({ error: 'unauthorized' });

      // 신청 삭제
      if (action === 'delete') {
        if (b.mode === 'all') { await sql`DELETE FROM records`; return res.status(200).json({ ok: true }); }
        if (b.mode === 'one' && b.id != null) { await sql`DELETE FROM records WHERE id=${b.id}`; return res.status(200).json({ ok: true }); }
        return res.status(400).json({ error: 'invalid input' });
      }

      // 관(건물) 일괄 변경
      if (action === 'buildings') {
        const building = clip(b.building, 10);
        const ids = Array.isArray(b.ids) ? b.ids.filter((x) => x != null) : [];
        if (!ids.length) return res.status(400).json({ error: 'ids required' });
        for (const id of ids) await sql`UPDATE records SET building=${building} WHERE id=${id}`;
        return res.status(200).json({ ok: true });
      }

      // 접수기간 / 상단문구 / 안내문 저장
      if (action === 'settings') {
        await ensureSchema(sql);
        const ops = [];
        const hasText = b.badge !== undefined || b.title !== undefined || b.sub !== undefined
          || b.noticeTitle !== undefined || b.noticeBody !== undefined;
        if (b.badge !== undefined) ops.push(['vehicle_badge', clip(b.badge, 80).trim()]);
        if (b.title !== undefined) ops.push(['vehicle_title', clip(b.title, 80).trim()]);
        if (b.sub !== undefined) ops.push(['vehicle_sub', clip(b.sub, 120).trim()]);
        if (b.noticeTitle !== undefined) ops.push(['vehicle_notice_title', clip(b.noticeTitle, 100).trim()]);
        if (b.noticeBody !== undefined) ops.push(['vehicle_notice_body', clip(b.noticeBody, 4000)]);
        // scope:'text' 이면 접수기간은 건드리지 않음 (문구/안내문만 저장)
        if (!(hasText && b.scope === 'text')) {
          ops.push(['enabled', b.enabled ? '1' : '0']);
          ops.push(['start_ms', (b.start != null && b.start !== '') ? String(Number(b.start)) : '']);
          ops.push(['end_ms', (b.end != null && b.end !== '') ? String(Number(b.end)) : '']);
        }
        for (const [k, v] of ops) {
          await sql`INSERT INTO settings (key, value) VALUES (${k}, ${v})
                    ON CONFLICT (key) DO UPDATE SET value = ${v}`;
        }
        return res.status(200).json({ ok: true });
      }

      return res.status(400).json({ error: 'invalid action' });
    }

    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'method not allowed' });
  } catch (e) {
    return res.status(500).json({ error: String((e && e.message) || e) });
  }
}
