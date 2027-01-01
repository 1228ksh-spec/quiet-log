// Quiet Log v1.0.0 — EA SPORTS FC 온라인 공식경기(1vs1, matchtype 50) 요약 프록시
// - Vercel 서버리스 함수: GET /api/fc-online?nickname=소비에트피의숙청
// - 환경변수 NEXON_FCONLINE_API_KEY (NEXON Open API > 마이페이지에서 발급; 코드/저장소에 키를 두지 않는다)
// - 응답은 엣지(CDN)에 15분 캐시 + 24시간 stale 허용: Cache-Control: public, s-maxage=900, stale-while-revalidate=86400
//   (v1.1.15: 일일 1,000회 한도 보호 — 성공 응답은 15분 캐시, 일부 실패한 부분 응답만 30초 캐시,
//    넥슨 429/5xx 시 메모리에 남은 마지막 성공값을 stale:true 로 반환. 첫 콜드 스타트에 성공값이 없으면 가짜 데이터 없이 정직한 오류)
// - 넥슨 오픈 API는 2시간 지연 반영이며, 개발 한도는 초당 5건·하루 1,000건
// - 초당 5건 제한 대응: 모든 호출을 300ms 간격으로 줄 세우고(pacing), 429·5xx는 450ms*(n+1) 백오프로 재시도한다.
// - 일부 경기 상세가 실패한 부분 응답은 s-maxage=30으로만 짧게 캐시한다(10분 캐시 금지)
const NEXON_BASE = 'https://open.api.nexon.com';
const DEFAULT_NICK = '소비에트피의숙청';
const MATCH_TYPE_OFFICIAL = 50; // 공식경기 1vs1
const RECENT_N = 5;             // 최근 5경기 상세 (일일 호출 한도 보호: 1회 갱신당 최대 9콜)
const DIVISION_META_URL = NEXON_BASE + '/static/fconline/meta/division.json';

// 웜 람다 메모리에 마지막 성공 응답을 둬서, 업스트림 429/한도 초과 시에도 마지막 요약을 돌려준다.
const g = globalThis;
g.__qlFcCache = g.__qlFcCache || { at: 0, body: null, divisionMeta: null, lastReqAt: 0 };
const cache = g.__qlFcCache;

// 넥슨 개발 키는 초당 5건 제한 → 요청 시작 간격을 300ms(최대 ~3.3건/초)로 벌려 429를 원천 차단한다.
// (웜 람다 메모리에 마지막 요청 시각을 둬서 동시 호출끼리도 간격이 겹치지 않게 한다.)
const REQ_GAP_MS = 300;
const CACHE_OK = 'public, s-maxage=900, stale-while-revalidate=86400';     // 성공(전체) — 15분 캐시 + 24시간 stale
const CACHE_PARTIAL = 'public, s-maxage=30, stale-while-revalidate=60';   // 일부 경기 상세 실패 — 30초만 캐시
const CACHE_STALE = 'public, s-maxage=120, stale-while-revalidate=60';    // 업스트림 429/5xx — 마지막 성공값(stale:true)

function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

async function pace() {
  const now = Date.now();
  const slot = Math.max(now, (cache.lastReqAt || 0) + REQ_GAP_MS);
  cache.lastReqAt = slot;
  if (slot > now) await sleep(slot - now);
}

async function getJson(url, key) {
  const r = await fetch(url, { headers: { 'x-nxopen-api-key': key, Accept: 'application/json' } });
  if (!r.ok) {
    const t = await r.text().catch(() => '');
    const err = new Error('nexon ' + r.status + ' ' + t.slice(0, 160));
    err.status = r.status;
    throw err;
  }
  return r.json();
}

// 429(초당 제한)와 일시적 5xx·네트워크 오류는 450ms*(시도+1) 후 재시도한다. 그 밖의 오류는 바로 던진다.
async function getJsonWithRetry(url, key, retries = 2) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    await pace();
    try {
      return await getJson(url, key);
    } catch (e) {
      lastErr = e;
      const st = e && e.status;
      const retryable = st === 429 || (st >= 500 && st < 600) || st == null;
      if (!retryable || attempt === retries) throw e;
      await sleep(450 * (attempt + 1));
    }
  }
  throw lastErr;
}

async function divisionMeta() {
  if (cache.divisionMeta && Date.now() - cache.divisionMeta.at < 24 * 3600 * 1000) return cache.divisionMeta.map;
  try {
    const r = await fetch(DIVISION_META_URL);
    if (!r.ok) return {};
    const arr = await r.json();
    const map = {};
    (arr || []).forEach(d => { if (d && d.divisionId != null) map[String(d.divisionId)] = d.divisionName || d.desc || ''; });
    cache.divisionMeta = { at: Date.now(), map };
    return map;
  } catch { return {}; }
}

module.exports = async (req, res) => {
  const key = process.env.NEXON_FCONLINE_API_KEY;
  if (!key) {
    res.statusCode = 503;
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ ok: false, error: 'NEXON_FCONLINE_API_KEY is not configured' }));
    return;
  }
  const rawNick = (req.query && req.query.nickname) ? String(req.query.nickname) : DEFAULT_NICK;
  const nickname = rawNick.trim().slice(0, 30) || DEFAULT_NICK;
  const json = (code, body) => {
    res.statusCode = code;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(body));
  };
  try {
    const idInfo = await getJsonWithRetry(`${NEXON_BASE}/fconline/v1/id?nickname=${encodeURIComponent(nickname)}`, key);
    const ouid = idInfo && idInfo.ouid;
    if (!ouid) { res.setHeader('Cache-Control', 'no-store'); return json(404, { ok: false, error: 'player_not_found' }); }

    let matchIdsFailed = false;
    const [basic, maxDivs, matchIds, divMap] = await Promise.all([
      getJsonWithRetry(`${NEXON_BASE}/fconline/v1/user/basic?ouid=${encodeURIComponent(ouid)}`, key).catch(() => ({})),
      getJsonWithRetry(`${NEXON_BASE}/fconline/v1/user/maxdivision?ouid=${encodeURIComponent(ouid)}`, key).catch(() => []),
      getJsonWithRetry(`${NEXON_BASE}/fconline/v1/user/match?ouid=${encodeURIComponent(ouid)}&matchtype=${MATCH_TYPE_OFFICIAL}&limit=${RECENT_N}`, key).catch(() => { matchIdsFailed = true; return []; }),
      divisionMeta(),
    ]);

    const md = Array.isArray(maxDivs)
      ? (maxDivs.find(d => Number(d.matchType) === MATCH_TYPE_OFFICIAL) || maxDivs[0] || null)
      : null;
    const maxDivision = md ? {
      name: divMap[String(md.division)] || md.divisionName || String(md.division || ''),
      date: String(md.achievementDate || '').slice(0, 10),
    } : null;

    const ids = Array.isArray(matchIds) ? matchIds.slice(0, RECENT_N) : [];
    // pace()가 모든 요청 시작을 300ms 간격으로 줄 세우므로, 5건을 한꺼번에 걸어도 초당 5건을 넘지 않는다.
    const details = await Promise.all(ids.map(id =>
      getJsonWithRetry(`${NEXON_BASE}/fconline/v1/match-detail?matchid=${encodeURIComponent(id)}`, key).catch(() => null)));

    const recent = [];
    details.forEach(d => {
      if (!d || !Array.isArray(d.matchInfo)) return;
      const mine = d.matchInfo.find(x => x && x.ouid === ouid);
      const opp = d.matchInfo.find(x => x && x.ouid !== ouid);
      if (!mine) return;
      const myGoal = mine.shoot ? Number(mine.shoot.goalTotalDisplay) : null;
      const oppGoal = opp && opp.shoot ? Number(opp.shoot.goalTotalDisplay) : null;
      recent.push({
        date: String(d.matchDate || '').slice(0, 16).replace('T', ' '),
        result: (mine.matchDetail && mine.matchDetail.matchResult) || '',
        score: (myGoal != null && oppGoal != null) ? `${myGoal}:${oppGoal}` : '',
        myGoal, oppGoal,
        opponent: opp ? (opp.nickname || '') : '',
        division: mine.division != null ? (divMap[String(mine.division)] || '') : '',
      });
    });
    const w = recent.filter(m => m.result === '승').length;
    const d = recent.filter(m => m.result === '무').length;
    const l = recent.filter(m => m.result === '패').length;
    const last = recent[0];
    const formArr = recent.slice().reverse().map(m => m.result).filter(Boolean);
    const formTxt = formArr.length ? formArr.join('') : '';
    let streakCount = 0;
    const firstRes = last && last.result;
    if (firstRes === '승' || firstRes === '패') {
      for (const m of recent) {
        if (m.result === firstRes) streakCount++;
        else break;
      }
    }
    const streak = streakCount >= 2 ? { type: firstRes, count: streakCount } : null;
    const streakTxt = streak ? ` · ${streak.count}연${streak.type} 중` : '';
    const divName = maxDivision && maxDivision.name ? maxDivision.name : '등급 정보 없음';
    const recordTxt = recent.length
      ? `최근 ${recent.length}경기 ${w}승 ${d}무 ${l}패${formTxt ? ' ' + formTxt : ''}`
      : '최근 경기 기록 없음';
    const lastTxt = last ? ` (최근 ${last.score || '-'} ${last.result || ''})` : '';
    const summary = `FC온라인 ${basic.nickname || nickname} · ${divName} · ${recordTxt}${lastTxt}`;

    const body = {
      ok: true, nickname: basic.nickname || nickname, level: basic.level || null,
      maxDivision, record: { w, d, l, total: recent.length }, form: formTxt, streak, recent, summary,
      updatedAt: new Date().toISOString(), source: 'NEXON Open API (2시간 지연)',
    };
    // 일부 경기 상세를 재시도 후에도 못 받았으면(또는 경기 목록 조회 실패) 깨진 부분 응답을 10분간 캐시하지 않는다.
    const partial = matchIdsFailed || (ids.length > 0 && recent.length < ids.length);
    if (partial) {
      res.setHeader('Cache-Control', CACHE_PARTIAL);
      if (!cache.body) { cache.at = Date.now(); cache.body = body; }
    } else {
      res.setHeader('Cache-Control', CACHE_OK);
      cache.at = Date.now(); cache.body = body;
    }
    return json(200, body);
  } catch (e) {
    /* v1.1.15: 넥슨 429/5xx 라도 이 람다 메모리에 마지막 성공값이 있으면 502 대신 stale 성공값을 돌려준다.
       성공값이 한 번도 없던 콜드 스타트에서는 절대 가짜 데이터를 만들지 않고 오류를 그대로 반환한다. */
    if (cache.body) {
      res.setHeader('Cache-Control', CACHE_STALE);
      return json(200, Object.assign({}, cache.body, { stale: true }));
    }
    res.setHeader('Cache-Control', 'no-store');
    return json(502, { ok: false, error: String((e && e.message) || e).slice(0, 200) });
  }
};
