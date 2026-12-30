/* Quiet Log — Supabase-backed crew workspace */
const SUPABASE_URL = 'https://trfuisdwiegeklfsdvfc.supabase.co';
const SUPABASE_KEY = 'sb_publishable_DIjH6l0vetYPFw4lC0tUjA_sSshFoDj';
const PHOTO_BUCKET = 'quiet-log-photos';
const BOARD_CATEGORIES = ['여행준비', '모임 후기', '자유'];
// v203: 게시판 카테고리 개편 — '여행'→'여행준비', '모임' 삭제(기존 '모임' 글은 '전체'에서만 보임)
// 기존 '여행' 글이 새 '여행준비' 필터에도 그대로 잡히도록 표시/매칭을 따로 둔다(저장값은 건드리지 않음).
const LEGACY_BOARD_TAG_MAP = { '여행': '여행준비' };
function boardDisplayTag(tag) { return LEGACY_BOARD_TAG_MAP[tag] || tag || ''; }
function boardPostMatchesFilter(post, filter) {
  if (!post) return false;
  if (filter === '전체') return true;
  return boardDisplayTag(post.tag) === filter;
}
const BUCKET_CATEGORIES = ['여행', '모임', '맛집', '액티비티'];
const APP_VERSION = (() => {
  const y = new Date().getFullYear();
  return y >= 2027 ? 'v1.0.0' : 'v0.9.0.211 (Beta)';
})();

function clearPushAppBadge() {
  try {
    if (navigator.clearAppBadge) navigator.clearAppBadge().catch(() => {});
  } catch {}
  try {
    if (navigator.serviceWorker && navigator.serviceWorker.controller) {
      navigator.serviceWorker.controller.postMessage({ type: 'CLEAR_BADGE' });
    }
  } catch {}
}
window.addEventListener('focus', clearPushAppBadge);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') clearPushAppBadge();
});
clearPushAppBadge();

/* v200: 포그라운드 인앱 알림음 — 앱을 켜서 보고 있을 때만 짧고 명료한 두 음 벨(C6→G6)을 Web Audio로 재생 */
const NOTIF_CHIME_COOLDOWN_MS = 1500;
let notifAudioCtx = null;
let notifAudioUnlocked = false;
let notifChimeLastAt = 0;

function getNotifAudioCtx() {
  if (notifAudioCtx) return notifAudioCtx;
  try {
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return null;
    notifAudioCtx = new Ctor();
  } catch { notifAudioCtx = null; }
  return notifAudioCtx;
}

// 첫 사용자 제스처(pointerdown/keydown)에서 AudioContext를 깨워 둔다 (iOS Safari는 제스처 안에서만 resume 허용)
function unlockNotifAudio() {
  const ctx = getNotifAudioCtx();
  if (!ctx) return false;
  try {
    if (ctx.state === 'suspended') {
      const p = ctx.resume();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    }
  } catch {}
  if (!notifAudioUnlocked) {
    try {
      // 제스처 안에서 무음 버퍼를 한 번 재생해 iOS Web Audio 잠금을 완전히 푼다
      const buf = ctx.createBuffer(1, 1, 22050);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      src.start(0);
      notifAudioUnlocked = true;
    } catch {}
  }
  return true;
}
function onFirstNotifGesture() {
  unlockNotifAudio();
  window.removeEventListener('pointerdown', onFirstNotifGesture);
  window.removeEventListener('keydown', onFirstNotifGesture);
}
window.addEventListener('pointerdown', onFirstNotifGesture, { passive: true });
window.addEventListener('keydown', onFirstNotifGesture);

function scheduleNotifChime(ctx) {
  const t0 = ctx.currentTime + 0.01;
  const note = (freq, startAt, dur, type, peak, overtone) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    try { osc.frequency.setValueAtTime(freq, t0 + startAt); } catch { osc.frequency.value = freq; }
    gain.gain.setValueAtTime(0.0001, t0 + startAt);
    gain.gain.linearRampToValueAtTime(peak, t0 + startAt + 0.008); // 8ms 부드러운 어택
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + startAt + dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t0 + startAt);
    osc.stop(t0 + startAt + dur + 0.02);
    if (overtone) {
      // 벨 느낌의 옅은 2배음(triangle)
      note(freq * 2, startAt, dur * 0.55, 'triangle', peak * 0.18, false);
    }
  };
  note(1046.5, 0, 0.14, 'sine', 0.18, true);     // C6
  note(1568.0, 0.105, 0.15, 'sine', 0.18, true); // G6 (총 ~0.25초)
  return true;
}

function playNotifChime() {
  try {
    if (typeof document === 'undefined' || document.visibilityState !== 'visible') return false;
    const now = Date.now();
    if (notifChimeLastAt && (now - notifChimeLastAt) < NOTIF_CHIME_COOLDOWN_MS) return false;
    const ctx = getNotifAudioCtx();
    if (!ctx) return false;
    if (ctx.state === 'running') {
      notifChimeLastAt = now;
      return scheduleNotifChime(ctx);
    }
    if (ctx.state === 'suspended') {
      let p = null;
      try { p = ctx.resume(); } catch {}
      if (p && typeof p.then === 'function') {
        // resume 완료 후 재생 (세션이 살아있으면 여기서 running이 된다)
        return p.then(() => {
          if (ctx.state !== 'running') return false;
          const t = Date.now();
          if (notifChimeLastAt && (t - notifChimeLastAt) < NOTIF_CHIME_COOLDOWN_MS) return false;
          notifChimeLastAt = t;
          return scheduleNotifChime(ctx);
        }).catch(() => false);
      }
      if (ctx.state === 'running') {
        notifChimeLastAt = now;
        return scheduleNotifChime(ctx);
      }
    }
    return false; // 아직 첫 터치 전 — 다음 알림부터 울린다
  } catch { return false; }
}

/* v200: 인앱 새 알림 감지 — 첫 refreshAll은 기준선만 조용히 잡고, 이후 새로 생긴
   내 미읽음 멘션·댓글·생일 DM·생일 답장·관리자 안내가 보이면 알림음을 울린다. */
let notifAlertSeenKeys = null;
let notifAlertSeenForId = '';

function collectMyAlertKeys() {
  if (!me || !me.id) return [];
  const keys = [];
  const dup = new Map();
  const pushKey = (raw) => {
    const n = (dup.get(raw) || 0) + 1;
    dup.set(raw, n);
    keys.push(n === 1 ? raw : `${raw}#${n}`);
  };
  const scanComments = (items, kind, tabOf) => {
    (items || []).forEach(it => {
      if (!it) return;
      const lastSeen = commentReadCutoff(tabOf(it), it); // v208: 탭 진입이 아니라 글별 읽음 기준
      (it.comments || []).forEach(c => {
        if (!c) return;
        const authorId = c.author_id || '';
        if (authorId ? authorId === me.id : c.author === me.name) return;
        const ts = Number(c.createdAt) || 0;
        if (ts <= lastSeen) return; // 이미 읽음 처리된 댓글
        pushKey(`c:${kind}:${it.id}:${ts}:${authorId || c.author || ''}`);
      });
    });
  };
  scanComments(meetups, 'meetup', () => 'meetups');
  scanComments(trips, 'trip', () => 'trips');
  scanComments(board, 'board', it => (it.tag === '공지' ? 'notices' : 'board'));
  scanComments(bucket, 'bucket', () => 'bucket');
  const year = curBdayYear();
  (bdayMsgs || []).forEach(m => {
    if (!m || !m.id || m.to_user_id !== me.id) return;
    if (m.from_user_id === me.id) return;
    if (Number(m.bday_year) !== year) return;
    if (m.is_read) return;
    pushKey(`${m.reply_to_id ? 'br' : 'bd'}:${m.id}`);
  });
  const adminAlert = String(me.pending_alert || '').trim();
  if (adminAlert) pushKey(`alert:${adminAlert}`);
  return keys;
}

function syncNotifAlertBaseline() {
  if (!me || !me.id) return false;
  const keys = collectMyAlertKeys();
  const next = new Set(keys);
  if (notifAlertSeenKeys === null || notifAlertSeenForId !== me.id) {
    notifAlertSeenKeys = next; // 첫 로드 기준선 — 소리 없음
    notifAlertSeenForId = me.id;
    return false;
  }
  let hasNew = false;
  next.forEach(k => { if (!notifAlertSeenKeys.has(k)) hasNew = true; });
  notifAlertSeenKeys = next;
  if (hasNew) return playNotifChime();
  return false;
}

let showCommentBadge = (() => { try { return localStorage.getItem('ql_show_comment_badge') !== '0'; } catch { return true; } })();
let showNewCommentsBtn = (() => { try { return localStorage.getItem('ql_show_new_comments_btn') === '1'; } catch { return false; } })();
// v201: 댓글 작성 시간 표시(개인 설정 토글 · 기본 꺼짐) — 기존 댓글 모양을 바꾸지 않는다
let showCommentTime = (() => { try { return localStorage.getItem('ql_show_comment_time') === '1'; } catch { return false; } })();
// Prevent accidental pinch-zoom on iOS Safari / PWA
document.addEventListener('gesturestart', (e) => e.preventDefault(), { passive: false });
document.addEventListener('gesturechange', (e) => e.preventDefault(), { passive: false });
const TAB_LABELS = { calendar: '캘린더', meetups: '모임 & 참석', board: '게시판', bucket: '버킷리스트', trips: '여행기록', notices: '공지사항' };
const ALL_TABS = ['calendar', 'meetups', 'board', 'bucket', 'trips', 'notices'];
// Reserved tab_reads key: stores the '댓글 모두 읽음' (collector) baseline so it syncs across devices/browsers.
const NC_BASELINE_TAB = '_nc_baseline';
const TABLE_OF = { meetups: 'meetups', trips: 'trips', board: 'board_posts', bucket: 'bucket_items' };

function normalizeDateStr(raw) {
  const s = String(raw || '').trim();
  if (/^\d{8}$/.test(s)) return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  return s;
}

function parseNicknames(raw) {
  if (!raw) return [];
  return String(raw).split(',').map(s => s.trim()).filter(Boolean);
}

// v195: extract every @이름/@별명 mention token, including back-to-back chains like "@수호@영진@승우".
// A chain may only start at the beginning of the text or right after a non-word, non-@ character,
// so emails such as "abc@영진" or "test@수호.com" are never matched. No lookbehind is used (iOS Safari safe).
function memberMentionTokens(text, names) {
  if (!text || !Array.isArray(names) || !names.length) return [];
  const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const alts = names.map(escRe).join('|');
  const chainRe = new RegExp(`(^|[^가-힣A-Za-z0-9_@])((?:@(?:${alts}))+)`, 'g');
  const oneRe = new RegExp(`^@(${alts})`);
  const tokens = [];
  let m;
  while ((m = chainRe.exec(text)) !== null) {
    let cursor = m.index + m[1].length;
    let chain = m[2];
    while (chain) {
      const one = chain.match(oneRe);
      if (!one) break;
      tokens.push({ start: cursor, end: cursor + one[0].length, alias: one[1] });
      cursor += one[0].length;
      chain = chain.slice(one[0].length);
    }
  }
  return tokens;
}

// v195: return the query being typed at the trailing "@..." of `before` (e.g. "@수호@영" -> "영").
// Opens after start / punctuation / space and right after a finished @이름 token,
// while ignoring emails and plain words ("abc@영", "안녕@수호" -> null).
function mentionQueryAtEnd(before, memberList) {
  if (!before || !Array.isArray(memberList) || !memberList.length) return null;
  const tail = String(before).match(/@([가-힣A-Za-z0-9_]*)$/);
  if (!tail) return null;
  const atIdx = before.length - tail[0].length;
  const prev = atIdx > 0 ? before[atIdx - 1] : '';
  if (atIdx === 0 || !/[가-힣A-Za-z0-9_@]/.test(prev)) return tail[1];
  const aliasNames = new Set();
  memberList.forEach(p => {
    if (!p || !p.name) return;
    const full = String(p.name).trim();
    const sh = shortName(full);
    if (full.length >= 2) aliasNames.add(full);
    if (sh && sh.length >= 2) aliasNames.add(sh);
    parseNicknames(p.nickname).forEach(nick => { if (nick.length >= 1) aliasNames.add(nick); });
  });
  const names = Array.from(aliasNames).sort((a, b) => b.length - a.length);
  const tokens = memberMentionTokens(String(before).slice(0, atIdx), names);
  return tokens.length > 0 && tokens[tokens.length - 1].end === atIdx ? tail[1] : null;
}

function highlightMemberMentions(escapedSegment) {
  if (!escapedSegment || typeof members === 'undefined' || !Array.isArray(members) || !members.length) return escapedSegment;
  const aliasMap = new Map();
  members.forEach(p => {
    if (!p || !p.name) return;
    const color = memberColorOf(p.name, p.id);
    const nicks = parseNicknames(p.nickname);
    const primaryNick = nicks[0] || '';
    const full = String(p.name).trim();
    const sh = shortName(full);
    const displayFor = (raw) => raw;
    if (full.length >= 2) aliasMap.set(full, { color, display: displayFor(full) });
    if (sh && sh.length >= 2) aliasMap.set(sh, { color, display: displayFor(sh) });
    nicks.forEach(nick => {
      if (nick.length >= 1) aliasMap.set(nick, { color, display: nick });
    });
  });
  if (!aliasMap.size) return escapedSegment;
  const names = Array.from(aliasMap.keys()).sort((a, b) => b.length - a.length);
  const tokens = memberMentionTokens(escapedSegment, names);
  if (!tokens.length) return escapedSegment;
  let out = '';
  let pos = 0;
  tokens.forEach(t => {
    const info = aliasMap.get(t.alias);
    if (!info) return;
    const textColor = memberTextColor(info.color);
    out += escapedSegment.slice(pos, t.start) + `<span style="color:${textColor};font-weight:700">${esc(info.display)}</span>`;
    pos = t.end;
  });
  return out + escapedSegment.slice(pos);
}

function renderLinkedText(text) {
  const escaped = esc(text || '');
  return escaped.split(/(https?:\/\/[^\s<]+)/g).map((part, idx) => {
    if (idx % 2 === 1) {
      return `<a href="${part}" target="_blank" rel="noopener" style="color:var(--accent);text-decoration:underline;word-break:break-all">${part}</a>`;
    }
    return highlightMemberMentions(part);
  }).join('');
}

/* v208: 공지 본문 가독성 포맷 레이어(formatNoticeBody) — 테섭 v268 포맷 이식.
   DB의 원문(body)은 그대로 두고 화면에 그릴 때만 줄 단위로 꼭지 제목·불릿·단계·안내문을 구분한다.
   - 원문은 항상 esc() 로 이스케이프한 뒤 텍스트에만 스타일을 입힌다 (XSS-safe · 원문 HTML·이벤트 속성 사용 0)
   - 이모지·두 자리 번호(01.)·원문자(①)·[대괄호] 로 시작하는 짧은 줄 → .nt-h (accent)
   - • / - 불릿 → .nt-li, 1. 단계 → .nt-step, ※ 참고 → .nt-note, ━━━ 구분선 → .nt-hr
   - 줄 앞 '말머리: 내용' / '말머리 — 내용' → 말머리 굵게(.nt-lead), 인라인 **굵게** → .nt-strong, URL → 클릭 가능한 링크(.nt-link)
   - v208 색 규칙: 임의의 보라/주황 강조색을 쓰지 않는다. 숫자+단위는 본문 톤 굵게(.nt-num)만.
   - 공지에는 유튜브 미리보기 카드를 붙이지 않는다(v205). */
function formatNoticeBody(rawText) {
  const src = String(rawText == null ? '' : rawText).replace(/\r\n?/g, '\n');
  if (!src.trim()) return '';
  const safeHref = (u) => String(u).replace(/"/g, '&quot;');
  const linkifyOnly = (escaped) => String(escaped).split(/(https?:\/\/[^\s<]+)/g).map((part, i) => (
    (i % 2 === 1) ? `<a href="${safeHref(part)}" target="_blank" rel="noopener noreferrer" class="nt-link">${part}</a>` : part
  )).join('');
  const highlightText = (escaped) => String(escaped).replace(/(\d[\d,.]*\s?(?:만\s?원|원|개|회|번|시간|일|개월|년|월|분))(?![가-힣A-Za-z0-9])/g, '<b class="nt-num">$1</b>');
  const inline = (escaped, opts) => {
    const o = opts || {};
    const parts = String(escaped).split(/(\*\*[^*\n]+\*\*)/g);
    return parts.map(part => {
      if (!part) return '';
      const bm = /^\*\*([^*\n]+)\*\*$/.exec(part);
      if (bm) return `<b class="nt-strong">${linkifyOnly(bm[1])}</b>`;
      if (o.heading) return linkifyOnly(part);
      let lead = '', sep = '', rest = part;
      const lm = /^([^<>\n]{1,24}?)(\s*[:—])\s+([\s\S]+)$/.exec(part);
      if (lm && !/https?|www\.|:\/\//.test(lm[1])) { lead = lm[1]; sep = lm[2]; rest = lm[3]; }
      const restHtml = String(rest).split(/(https?:\/\/[^\s<]+)/g).map((seg, i) => (
        (i % 2 === 1) ? `<a href="${safeHref(seg)}" target="_blank" rel="noopener noreferrer" class="nt-link">${seg}</a>` : highlightText(seg)
      )).join('');
      return lead ? `<b class="nt-lead">${lead}</b>${sep} ${restHtml}` : restHtml;
    }).join('');
  };
  const isEmojiHead = (trimmed) => {
    const ch = Array.from(trimmed)[0] || '';
    const cp = ch.codePointAt(0);
    return (cp >= 0x1F000 && cp <= 0x1FAFF) || (cp >= 0x2600 && cp <= 0x27BF) || (cp >= 0x2B00 && cp <= 0x2BFF) || cp === 0x25C6 || cp === 0x2726 || cp === 0x2727;
  };
  const out = [];
  const lines = src.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = String(lines[i] || '');
    const t = line.trim();
    if (!t) { out.push('<span class="nt-blank"></span>'); continue; }
    // v210: '>' 로 시작하는 연속 줄은 앰버 강조 박스(.nt-callout)로 묶는다 — 첫 줄은 굵은 제목, 나머지는 본문
    if (/^>\s?/.test(t)) {
      const block = [];
      while (i < lines.length && /^>\s?/.test(String(lines[i] || '').trim())) {
        block.push(String(lines[i]).trim().replace(/^>\s?/, ''));
        i++;
      }
      i--;
      const bodyLines = block.slice();
      let title = '';
      const bm = /^\[([^\]\n]{1,40})\](?:\s*([\s\S]*))?$/.exec((bodyLines[0] || '').trim());
      if (bm) { title = bm[1]; if (bm[2]) bodyLines[0] = bm[2]; else bodyLines.shift(); }
      let sawStrong = false;
      const bodyHtml = bodyLines.filter(x => String(x).trim()).map(raw => {
        const rt = String(raw).trim();
        const hasStrong = /\*\*[^*\n]+\*\*/.test(rt);
        // v211: 굵은 핵심 문구 아래의 일반 문장도 작은 보조 문구로 표시
        const isSub = !hasStrong && (/^[(\[]/.test(rt) || sawStrong);
        if (hasStrong) sawStrong = true;
        return `<span class="nt-callout-line${isSub ? ' nt-callout-sub' : ''}">${inline(esc(raw), {})}</span>`;
      }).join('');
      out.push(`<div class="nt-callout">${title ? `<div class="nt-callout-title">${esc(title)}</div>` : ''}<div class="nt-callout-body">${bodyHtml}</div></div>`);
      continue;
    }
    if (/^[━─═=\-]{4,}$/.test(t)) { out.push('<span class="nt-hr"></span>'); continue; }
    if (/^※/.test(t)) { out.push(`<span class="nt-note">${inline(esc(line), {})}</span>`); continue; }
    if (/^(?:[•·▪◦‣]\s*|-\s+)/.test(t)) { out.push(`<span class="nt-li">${inline(esc(line), {})}</span>`); continue; }
    if (/^\d{1,2}[.)]\s+/.test(t) && !/^\d{2}[.)]\s+/.test(t)) { out.push(`<span class="nt-step">${inline(esc(line), {})}</span>`); continue; }
    const isHead = /^\d{2}[.)]\s+\S/.test(t) || /^[①-⑳]/.test(t) || /^\[[^\]\n]{1,40}\](?:\s[\s\S]*)?$/.test(t) || (isEmojiHead(t) && t.length <= 44);
    if (isHead) { out.push(`<span class="nt-h">${inline(esc(t), { heading: true })}</span>`); continue; }
    out.push(`<span class="nt-p">${inline(esc(line), {})}</span>`);
  }
  return out.join('');
}

/* v204: YouTube 링크 미리보기 카드 — 공식 oEmbed(API 키·비용 0)로 제목·채널명을 받아 썸네일 카드로 보여 준다.
   - 게시판 본문, 모임·여행 메모, 버킷 본문, 댓글에서 유튜브 URL만 감지(watch?v= · youtu.be/ · shorts/ · m.youtube.com · music.youtube.com).
   - v205: 공지(renderNotices) 본문에서는 카드를 붙이지 않는다(공지는 기존 '링크 열기' 버튼만).
   - 기존 클릭 가능한 URL 텍스트는 그대로 두고, 그 아래에 카드가 붙는다. iframe 플레이어는 쓰지 않는다(아이폰 스크롤 속도 유지).
   - 카드를 누르면 새 탭(target=_blank rel=noopener)으로 유튜브가 열린다.
   - 결과는 메모리 + localStorage 캐시 → 스크롤/재렌더링 때 반복 요청 없음. 실패·오프라인이면 썸네일 + 'YouTube 동영상' 폴백. */
const YT_OEMBED_LS_KEY = 'ql_yt_oembed_v1';
const YT_OEMBED_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const YT_OEMBED_MAX = 200;
const YT_MAX_PER_POST = 3;
const YT_MAX_PER_COMMENT = 2;
const YT_ID_RE = /^[A-Za-z0-9_-]{11}$/;
let ytOembedStore = null;
const ytOembedPending = new Set();
const ytOembedFailed = new Set();

function ytOembedGetStore() {
  if (ytOembedStore) return ytOembedStore;
  ytOembedStore = {};
  try {
    const raw = localStorage.getItem(YT_OEMBED_LS_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === 'object') {
      const now = Date.now();
      Object.keys(parsed).forEach(vid => {
        const it = parsed[vid];
        if (!YT_ID_RE.test(vid) || !it || typeof it.title !== 'string' || !it.title) return;
        if (now - Number(it.ts || 0) > YT_OEMBED_TTL_MS) return;
        ytOembedStore[vid] = { title: it.title, author: typeof it.author === 'string' ? it.author : '', ts: Number(it.ts) || now };
      });
    }
  } catch { ytOembedStore = {}; }
  return ytOembedStore;
}
function ytOembedCacheGet(vid) {
  if (!YT_ID_RE.test(vid || '')) return null;
  const store = ytOembedGetStore();
  const hit = store[vid];
  if (!hit) return null;
  if (Date.now() - (hit.ts || 0) > YT_OEMBED_TTL_MS) { delete store[vid]; return null; }
  return hit;
}
function ytOembedCacheSet(vid, info) {
  if (!YT_ID_RE.test(vid || '') || !info || !info.title) return;
  const store = ytOembedGetStore();
  store[vid] = { title: info.title, author: info.author || '', ts: Date.now() };
  const keys = Object.keys(store);
  if (keys.length > YT_OEMBED_MAX) {
    keys.sort((a, b) => (store[a].ts || 0) - (store[b].ts || 0));
    keys.slice(0, keys.length - YT_OEMBED_MAX).forEach(k => delete store[k]);
  }
  try { localStorage.setItem(YT_OEMBED_LS_KEY, JSON.stringify(store)); } catch {}
}
function extractYouTubeIds(text, max = YT_MAX_PER_POST) {
  if (!text) return [];
  const src = String(text);
  if (!/youtu\.?be/i.test(src)) return [];
  // youtube.com/watch?v=ID · youtu.be/ID · youtube.com/shorts/ID · m./music. 하위 도메인 · embed/live
  // 다른 URL의 쿼리 파라미터(= & ? %) 안에 박힌 주소는 제외한다 (앞 글자 경계에 = ? & % 불허).
  const re = /(?:^|[^A-Za-z0-9._\-\/=?&%])(?:https?:\/\/)?(?:(?:www|m|music)\.)?(?:youtube\.com\/(?:watch\?(?:[^\s#]*?&(?:amp;)?)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])/g;
  const seen = new Set();
  const out = [];
  let m;
  while ((m = re.exec(src)) !== null) {
    const vid = m[1];
    if (seen.has(vid)) continue;
    seen.add(vid);
    out.push(vid);
    if (out.length >= max) break;
  }
  return out;
}
function ytCardHTML(vid, variant) {
  const cached = ytOembedCacheGet(vid);
  const title = cached ? cached.title : 'YouTube 동영상';
  const sub = cached && cached.author ? `▶ YouTube · ${cached.author}` : '▶ YouTube';
  const cls = variant === 'comment' ? 'yt-card yt-card--comment' : 'yt-card';
  return `<a class="${cls}" href="https://www.youtube.com/watch?v=${vid}" target="_blank" rel="noopener" data-yt-vid="${vid}" aria-label="YouTube 동영상 미리보기">` +
    `<span class="yt-thumb" aria-hidden="true"><img src="https://i.ytimg.com/vi/${vid}/hqdefault.jpg" alt="" loading="lazy" decoding="async" draggable="false" onerror="this.style.visibility='hidden'"><span class="yt-play">▶</span></span>` +
    `<span class="yt-meta"><span class="yt-title">${esc(title)}</span><span class="yt-sub">${esc(sub)}</span></span>` +
    `</a>`;
}
function buildYtPreviewStack(text, variant = 'post') {
  const max = variant === 'comment' ? YT_MAX_PER_COMMENT : YT_MAX_PER_POST;
  const vids = extractYouTubeIds(text, max);
  if (!vids.length) return '';
  return `<div class="yt-stack" data-yt-variant="${variant}">${vids.map(v => ytCardHTML(v, variant)).join('')}</div>`;
}
function ytApplyOembedMeta(card, vid) {
  if (!card) return;
  const info = ytOembedCacheGet(vid);
  if (!info) { card.dataset.ytState = 'fallback'; return; }
  const titleEl = card.querySelector('.yt-title');
  const subEl = card.querySelector('.yt-sub');
  if (titleEl) titleEl.textContent = info.title;
  if (subEl) subEl.textContent = info.author ? `▶ YouTube · ${info.author}` : '▶ YouTube';
  card.setAttribute('aria-label', `${info.title} (YouTube)`);
  card.dataset.ytState = 'ok';
}
function ytHydrateCard(card) {
  if (!card || card.dataset.ytBound === '1') return;
  card.dataset.ytBound = '1';
  const vid = card.dataset.ytVid || '';
  if (!YT_ID_RE.test(vid)) return;
  if (ytOembedCacheGet(vid)) { ytApplyOembedMeta(card, vid); return; }
  if (ytOembedFailed.has(vid) || ytOembedPending.has(vid)) return;
  ytOembedPending.add(vid);
  const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${vid}`)}&format=json`;
  fetch(oembedUrl)
    .then(r => { if (!r.ok) throw new Error('oembed ' + r.status); return r.json(); })
    .then(data => {
      const title = String((data && data.title) || '').trim().slice(0, 200);
      if (!title) throw new Error('oembed empty title');
      const author = String((data && data.author_name) || '').trim().slice(0, 120);
      ytOembedCacheSet(vid, { title, author });
    })
    .catch(() => { ytOembedFailed.add(vid); })
    .finally(() => {
      ytOembedPending.delete(vid);
      document.querySelectorAll(`.yt-card[data-yt-vid="${vid}"]`).forEach(c => ytApplyOembedMeta(c, vid));
    });
}
(function setupYtPreviewHydration() {
  if (typeof MutationObserver === 'undefined' || !document.body) return;
  const scan = (node) => {
    if (!node || node.nodeType !== 1) return;
    if (node.classList && node.classList.contains('yt-card')) { ytHydrateCard(node); return; }
    if (node.querySelectorAll) node.querySelectorAll('.yt-card').forEach(ytHydrateCard);
  };
  const mo = new MutationObserver(list => {
    for (const m of list) for (const n of m.addedNodes) scan(n);
  });
  mo.observe(document.body, { childList: true, subtree: true });
  document.querySelectorAll('.yt-card').forEach(ytHydrateCard);
})();

const OVERSEAS_PLACE_RE = /(일본|오사카|교토|도쿄|후쿠오카|삿포로|홋카이도|오키나와|나고야|고베|요코하마|나라|시부야|신주쿠|간사이|큐슈|대만|타이베이|타이중|가오슝|타이난|지우펀|홍콩|마카오|중국|상하이|베이징|칭다오|선전|광저우|장가계|하얼빈|태국|방콕|치앙마이|푸켓|파타야|끄라비|베트남|다낭|나트랑|호치민|하노이|푸꾸옥|달랏|호이안|싱가포르|말레이시아|쿠알라룸푸르|코타키나발루|페낭|인도네시아|발리|자카르타|필리핀|세부|보라카이|마닐라|보홀|클락|라오스|비엔티안|방비엥|캄보디아|씨엠립|괌|사이판|하와이|호놀룰루|미국|뉴욕|로스앤젤레스|샌프란시스코|시애틀|라스베가스|라스베이거스|시카고|보스턴|캐나다|밴쿠버|토론토|호주|시드니|멜버른|브리즈번|뉴질랜드|오클랜드|퀸즈타운|유럽|프랑스|파리|니스|영국|런던|이탈리아|로마|피렌체|베네치아|밀라노|나폴리|스페인|바르셀로나|마드리드|세비야|그라나다|포르투갈|리스본|포르투|스위스|취리히|인터라켄|루체른|제네바|독일|베를린|뮌헨|프랑크푸르트|오스트리아|비엔나|빈|잘츠부르크|할슈타트|체코|프라하|헝가리|부다페스트|네덜란드|암스테르담|벨기에|브뤼셀|크로아티아|두브로브니크|그리스|아테네|산토리니|튀르키예|터키|이스탄불|카파도키아|노르웨이|스웨덴|핀란드|덴마크|아이슬란드|두바이|아부다비|몽골|울란바토르|이집트|카이로|모로코|인도|네팔|스리랑카)/i;

function isOverseasPlace(place) {
  const p = (place || '').trim();
  if (!p) return false;
  if (OVERSEAS_PLACE_RE.test(p)) return true;
  // Pure non-Hangul text (English/Japanese/etc.) -> treat as overseas
  if (!/[가-힣]/.test(p) && /[A-Za-z\u3040-\u30ff\u4e00-\u9faf]/.test(p)) return true;
  return false;
}

function mapInfoForPlace(place) {
  const p = (place || '').trim();
  if (isOverseasPlace(p)) {
    return {
      url: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(p)}`,
      label: '구글맵',
    };
  }
  return {
    url: `https://map.naver.com/p/search/${encodeURIComponent(p)}`,
    label: '네이버지도',
  };
}

function renderPlaceLink(place, fallback = '장소 미정') {
  const p = (place || '').trim();
  if (!p || p === '장소 미정' || p === '-') return esc(p || fallback);
  const parts = p.split(/\s*,\s*/).filter(Boolean);
  return parts.map(part => {
    const info = mapInfoForPlace(part);
    return `<a href="${info.url}" target="_blank" rel="noopener" style="color:inherit;text-decoration:underline;text-decoration-style:dotted;text-underline-offset:3px" title="${info.label}에서 보기">${esc(part)}</a>`;
  }).join(', ');
}

const sb = supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
});

/* ---------- state ---------- */
let me = null;            // profile row { id, name, birthday_mmdd, role, created_at }
let myEmail = '';
let members = [];         // profile rows
let memberBirthdays = {}; // name -> 'MM-DD'
let groupName = 'Quiet Log';
let notice = { text: '' };
let inviteCode = '';
let meetups = [];
let trips = [];
let board = [];
let bucket = [];
let bdayMsgs = [];       // birthday_messages for this year (RLS: only my received + sent)
let seenTabs = {};
let darkMode = loadLS('dark', false);
let boardFilter = '전체';
let bucketFilter = '전체';
let bucketSort = 'latest'; // 'latest' = 최신순, 'desc' = 하트 많은순, 'asc' = 하트 적은순
let calMemberFilter = '전체';
let pendingFocusItemId = (function () {
  try { return new URLSearchParams(location.search).get('item') || ''; } catch { return ''; }
})();
let currentTab = (function () {
  try {
    const ut = new URLSearchParams(location.search).get('tab');
    if (ut && ALL_TABS.includes(ut)) return ut;
    const t = sessionStorage.getItem('ql_last_tab');
    if (t && ALL_TABS.includes(t)) return t;
  } catch {}
  return 'calendar';
})();
let calYear = new Date().getFullYear();
let calMonth = new Date().getMonth();

function loadLS(key, fallback) {
  try { const raw = localStorage.getItem('ql_' + key); return raw == null ? fallback : JSON.parse(raw); }
  catch { return fallback; }
}
function saveLS(key, val) { try { localStorage.setItem('ql_' + key, JSON.stringify(val)); } catch {} }

const uid = () => (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : (Date.now().toString(36) + Math.random().toString(36).slice(2, 10));

function esc(str) {
  const div = document.createElement('div');
  div.textContent = str == null ? '' : String(str);
  return div.innerHTML;
}

function applyTheme() {
  document.documentElement.classList.toggle('dark', !!darkMode);
  const useEl = document.querySelector('#themeIcon use');
  if (useEl) useEl.setAttribute('href', darkMode ? '#glyph-sun' : '#glyph-moon');
  const btn = document.getElementById('authThemeBtn');
  if (btn) btn.textContent = darkMode ? '라이트모드' : '다크모드';
}
(function setupPullToRefresh() {
  const ptr = document.getElementById('ptrPill');
  if (!ptr) return;
  let startY = null;
  let dy = 0;
  window.addEventListener('touchstart', (e) => {
    if (window.scrollY > 2) { startY = null; return; }
    if (document.getElementById('appShell').hidden) { startY = null; return; }
    if (document.getElementById('sheetBackdrop').classList.contains('open')) { startY = null; return; }
    startY = e.touches[0].clientY;
    dy = 0;
  }, { passive: true });
  window.addEventListener('touchmove', (e) => {
    if (startY === null) return;
    dy = e.touches[0].clientY - startY;
    if (dy > 16 && window.scrollY <= 0) {
      const dist = Math.min(dy - 16, 80);
      ptr.classList.add('show');
      ptr.style.transform = `translate(-50%, ${Math.round(dist * 0.55 - 10)}px)`;
      ptr.textContent = dy > 82 ? '↻ 놓으면 새로고침!' : '↻ 당겨서 새로고침';
    } else if (dy <= 0) {
      ptr.classList.remove('show');
    }
  }, { passive: true });
  window.addEventListener('touchend', async () => {
    if (startY === null) return;
    const shouldRefresh = dy > 82 && window.scrollY <= 0;
    startY = null; dy = 0;
    ptr.classList.remove('show');
    ptr.style.transform = 'translate(-50%, -60px)';
    if (shouldRefresh) {
      try { sessionStorage.setItem('ql_last_tab', currentTab); } catch {}
      location.reload();
    }
  }, { passive: true });
})();
const authThemeBtn = document.getElementById('authThemeBtn');
if (authThemeBtn) authThemeBtn.onclick = () => { darkMode = !darkMode; saveLS('dark', darkMode); applyTheme(); };
applyTheme();

/* ---------- toast / sheet ---------- */
let toastTimer = null;
function showToast(msg) {
  const el = document.getElementById('toastPill');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 1900);
}

const backdrop = document.getElementById('sheetBackdrop');
const sheet = document.getElementById('sheetContent');
function openSheet(html, onBind) {
  sheet.innerHTML = html;
  backdrop.classList.add('open');
  sheet.querySelectorAll('[data-close]').forEach(el => el.addEventListener('click', closeSheet));
  if (onBind) onBind();
}
function closeSheet() { backdrop.classList.remove('open'); bdayMsgModalShowing = false; betaEndNoticeShowing = false; const avm = document.getElementById('avatarPickerModal'); if (avm) avm.remove(); resumeCommentReadObserver(); /* v208 */ }
backdrop.addEventListener('click', e => { if (e.target === backdrop) closeSheet(); });

/* ---------- auth screens ---------- */
class AuthError extends Error {}
let authMode = 'signin';

function hideAuthError() {
  const el = document.getElementById('authError');
  el.textContent = '';
  el.classList.remove('show');
}
function showAuthError(msg) {
  const el = document.getElementById('authError');
  el.textContent = msg;
  el.classList.add('show');
}

function showAuth(mode) {
  document.getElementById('splash').hidden = true;
  document.getElementById('appShell').hidden = true;
  document.getElementById('authScreen').hidden = false;
  hideAuthError();
  setAuthMode(mode || 'signin');
}

function setAuthMode(mode) {
  authMode = mode;
  const isSignup = mode === 'signup';
  const isJoin = mode === 'join';
  const isSignin = mode === 'signin';
  document.getElementById('authTabs').hidden = isJoin;
  document.getElementById('authTitle').textContent = isJoin ? 'Quiet Log 초대코드 입력' : 'Quiet Log';
  document.getElementById('authSub').textContent = isJoin
    ? '계정은 만들어졌어요. 마지막으로 초대코드와 이름을 확인해 주세요.'
    : '초대코드를 받았다면 회원가입으로 들어와요.';
  document.getElementById('fInviteWrap').hidden = isSignin;
  document.getElementById('fEmailWrap').hidden = isJoin;
  document.getElementById('fPwWrap').hidden = isJoin;
  document.getElementById('fPw2Wrap').hidden = !isSignup;
  document.getElementById('fNameWrap').hidden = isSignin;
  document.getElementById('fBdayWrap').hidden = isSignin;
  document.getElementById('authSubmit').textContent = isSignup ? '회원가입' : isJoin ? '입장하기' : '로그인';
  document.getElementById('authNote').hidden = isJoin;
  document.getElementById('forgotPwBtn').hidden = !isSignin;
  document.getElementById('authOutBtn').hidden = !isJoin;
  document.querySelectorAll('.auth-tab').forEach(b => b.classList.toggle('active', b.dataset.auth === mode));
  const pw = document.getElementById('aPw');
  if (pw) pw.autocomplete = isSignup ? 'new-password' : 'current-password';
  hideAuthError();
}

document.querySelectorAll('.auth-tab').forEach(b => {
  b.onclick = () => { if (b.dataset.auth !== authMode) setAuthMode(b.dataset.auth); };
});
document.getElementById('authOutBtn').onclick = async () => {
  await sb.auth.signOut();
  me = null;
  disconnectCommentReadObserver();
  showAuth('signin');
};

document.getElementById('forgotPwBtn').onclick = () => {
  const prefill = (document.getElementById('aEmail').value || '').trim();
  openSheet(`
    <div class="sheet-head"><h3 class="sheet-title">비밀번호 재설정</h3><button class="icon-pill" data-close><svg class="glyph"><use href="#glyph-x"></use></svg></button></div>
    <p class="item-body" style="margin-top:0">가입할 때 쓴 이메일을 입력하면 비밀번호 변경 링크를 보내 드려요.</p>
    <div class="field"><label for="fpEmail">이메일</label><input id="fpEmail" type="email" placeholder="name@example.com" value="${esc(prefill)}" autocomplete="email"></div>
    <div class="sheet-actions"><button class="ghost-btn" data-close>취소</button><button class="primary-btn" id="fpSend">재설정 메일 보내기</button></div>
  `, () => {
    const sendBtn = document.getElementById('fpSend');
    sendBtn.onclick = async () => {
      const email = document.getElementById('fpEmail').value.trim();
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { showToast('이메일 주소를 확인해 주세요'); return; }
      sendBtn.disabled = true;
      const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
      if (error) { showToast('메일 전송 실패: ' + error.message); sendBtn.disabled = false; return; }
      closeSheet();
      showToast('재설정 메일을 보냈어요. 메일함을 확인해 주세요');
    };
  });
};

function openResetPasswordSheet() {
  openSheet(`
    <div class="sheet-head"><h3 class="sheet-title">새 비밀번호 설정</h3><button class="icon-pill" data-close><svg class="glyph"><use href="#glyph-x"></use></svg></button></div>
    <p class="item-body" style="margin-top:0">사용하실 새 비밀번호를 입력해 주세요.</p>
    <div class="field"><label for="rpPw1">새 비밀번호</label><input id="rpPw1" type="password" placeholder="6자 이상" autocomplete="new-password"></div>
    <div class="field"><label for="rpPw2">새 비밀번호 확인</label><input id="rpPw2" type="password" placeholder="한 번 더 입력" autocomplete="new-password"></div>
    <div class="sheet-actions"><button class="ghost-btn" data-close>닫기</button><button class="primary-btn" id="rpSave">비밀번호 변경</button></div>
  `, () => {
    const saveBtn = document.getElementById('rpSave');
    saveBtn.onclick = async () => {
      const p1 = document.getElementById('rpPw1').value;
      const p2 = document.getElementById('rpPw2').value;
      if (!p1 || p1.length < 6) { showToast('비밀번호는 6자 이상으로 정해 주세요'); return; }
      if (p1 !== p2) { showToast('비밀번호가 서로 일치하지 않아요'); return; }
      saveBtn.disabled = true;
      const { error } = await sb.auth.updateUser({ password: p1 });
      if (error) { showToast('변경 실패: ' + error.message); saveBtn.disabled = false; return; }
      closeSheet();
      showToast('새 비밀번호로 변경했어요');
    };
  });
}

function shortName(full) {
  const s = String(full || '').trim();
  if (/^[가-힣]{3,4}$/.test(s)) return s.slice(-2);
  return s;
}

function normBday(v) {
  let s = (v || '').trim().replace(/[./\s]/g, '-');
  if (/^\d{4}$/.test(s)) s = s.slice(0, 2) + '-' + s.slice(2);
  return s;
}
function validBday(s) {
  const m = /^(\d{2})-(\d{2})$/.exec(s || '');
  if (!m) return false;
  const mm = Number(m[1]), dd = Number(m[2]);
  return mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31;
}

function mapAuthError(error) {
  const msg = (error && (error.message || error.error_description)) || '';
  const code = error && error.code;
  if (/Invalid login credentials/i.test(msg)) return new AuthError('이메일 또는 비밀번호가 올바르지 않아요.');
  if (/Email not confirmed/i.test(msg)) return new AuthError('이메일 인증이 아직 완료되지 않았어요.');
  if (/already registered|already been registered/i.test(msg) || code === 'user_already_exists') return new AuthError('이미 가입된 이메일이에요. 로그인으로 들어와 주세요.');
  if (/Password should be at least/i.test(msg)) return new AuthError('비밀번호는 6자 이상으로 정해 주세요.');
  if (/Unable to validate email|invalid.*email/i.test(msg)) return new AuthError('이메일 주소를 확인해 주세요.');
  if (/signups not allowed|Signups not allowed/i.test(msg)) return new AuthError('지금은 새 가입을 받지 않고 있어요.');
  if (/rate limit|too many/i.test(msg)) return new AuthError('잠시 시도가 많았어요. 조금 뒤에 다시 시도해 주세요.');
  if (/Failed to fetch|NetworkError/i.test(msg)) return new AuthError('네트워크 연결을 확인해 주세요.');
  return new AuthError(msg || '잠시 후 다시 시도해 주세요.');
}

async function joinWorkspace(invite, name, bday) {
  const { data, error } = await sb.rpc('join_workspace', {
    p_invite: invite, p_name: name, p_birthday: bday || null
  });
  if (error) throw new AuthError('가입 처리 중 문제가 생겼어요: ' + error.message);
  return data; // { ok: true, role } | { ok: false, error }
}

document.getElementById('authForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  hideAuthError();
  const email = document.getElementById('aEmail').value.trim();
  const pw = document.getElementById('aPw').value;
  const pw2 = document.getElementById('aPw2').value;
  const invite = document.getElementById('aInvite').value.trim();
  const name = document.getElementById('aName').value.trim();
  const bday = normBday(document.getElementById('aBday').value);
  const btn = document.getElementById('authSubmit');
  btn.disabled = true;
  try {
    if (authMode === 'signup') {
      if (!invite) throw new AuthError('초대코드를 입력해 주세요.');
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new AuthError('이메일 주소를 확인해 주세요.');
      if (!pw || pw.length < 6) throw new AuthError('비밀번호는 6자 이상으로 정해 주세요.');
      if (pw !== pw2) throw new AuthError('비밀번호가 서로 일치하지 않아요.');
      if (!name) throw new AuthError('이름을 입력해 주세요.');
      if (bday && !validBday(bday)) throw new AuthError('생일은 MM-DD 형식으로 입력해 주세요. 예: 12-28');
      const { data, error } = await sb.auth.signUp({ email, password: pw, options: { data: { name } } });
      if (error) throw mapAuthError(error);
      if (!data.session) {
        showAuthError('가입 확인 메일이 발송됐어요. 메일함에서 링크를 누른 뒤 로그인해 주세요.');
        return;
      }
      const res = await joinWorkspace(invite, name, bday);
      if (!res || !res.ok) {
        await sb.auth.signOut();
        throw new AuthError(res && res.error === 'invite'
          ? '초대코드가 일치하지 않아요. 코드를 확인해 주세요.'
          : '가입에 실패했어요. 다시 시도해 주세요.');
      }
      await enterApp(data.user);
    } else if (authMode === 'signin') {
      if (!email || !pw) throw new AuthError('이메일과 비밀번호를 입력해 주세요.');
      const { data, error } = await sb.auth.signInWithPassword({ email, password: pw });
      if (error) throw mapAuthError(error);
      await enterApp(data.user);
    } else if (authMode === 'join') {
      const { data: { session } } = await sb.auth.getSession();
      if (!session) { showAuth('signin'); return; }
      if (!invite) throw new AuthError('초대코드를 입력해 주세요.');
      if (!name) throw new AuthError('이름을 입력해 주세요.');
      if (bday && !validBday(bday)) throw new AuthError('생일은 MM-DD 형식으로 입력해 주세요. 예: 12-28');
      const res = await joinWorkspace(invite, name, bday);
      if (!res || !res.ok) throw new AuthError('초대코드가 일치하지 않아요. 코드를 확인해 주세요.');
      await enterApp(session.user);
    }
  } catch (err) {
    showAuthError(err && err.message ? err.message : '잠시 후 다시 시도해 주세요.');
  } finally {
    btn.disabled = false;
  }
});

/* ---------- data ---------- */
const normalizeMeetup = r => ({
  id: r.id, title: r.title, date: r.date, time: r.time, place: r.place, note: r.note,
  author: r.author_name, author_id: r.author_id, rsvp: r.rsvp || {},
  settle: r.settle || {}, comments: r.comments || [], createdAt: Number(r.created_at)
});
const normalizeTrip = r => ({
  id: r.id, title: r.title, date: r.date, duration: r.duration, place: r.place, budget: r.budget, body: r.body,
  author: r.author_name, author_id: r.author_id, members: r.members || [], photos: r.photos || [],
  ratings: r.ratings || {}, settle: r.settle || {}, comments: r.comments || [], createdAt: Number(r.created_at)
});
const normalizeBoard = r => ({
  id: r.id, title: r.title, tag: r.tag, body: r.body, author: r.author_name, author_id: r.author_id,
  date: r.date, photos: r.photos || [], pollOptions: r.poll_options || [], packing: r.packing || [],
  comments: r.comments || [], createdAt: Number(r.created_at)
});
const normalizeBucket = r => ({
  id: r.id, title: r.title, category: r.category, body: r.body || '', author: r.author_name, author_id: r.author_id,
  votes: r.votes || [], done: !!r.done, comments: r.comments || [], createdAt: Number(r.created_at)
});

let refreshSeq = 0;
async function refreshAll(silent) {
  const seq = ++refreshSeq;
  const [ws, pr, mt, tr, bp, bi, bm] = await Promise.all([
    sb.from('workspace_settings').select('*').eq('id', 1).maybeSingle(),
    sb.from('profiles').select('*').order('created_at', { ascending: true }),
    sb.from('meetups').select('*').order('created_at', { ascending: true }),
    sb.from('trips').select('*').order('created_at', { ascending: false }),
    sb.from('board_posts').select('*').order('created_at', { ascending: false }),
    sb.from('bucket_items').select('*').order('created_at', { ascending: false }),
    sb.from('birthday_messages').select('*').eq('bday_year', curBdayYear()).order('created_at', { ascending: true })
  ]);
  if (seq !== refreshSeq) return; // a newer refresh is in flight
  const firstErr = [ws, pr, mt, tr, bp, bi].find(r => r.error);
  if (firstErr) {
    console.error('refreshAll', firstErr.error);
    if (!silent) showToast('불러오기 실패: ' + firstErr.error.message);
  }
  if (ws.data) {
    groupName = ws.data.group_name || 'Quiet Log';
    notice.text = ws.data.notice_text || '';
    inviteCode = ws.data.invite_code || '';
  }
  if (pr.data) {
    members = pr.data.map(p => ({ ...p, full_name: p.name, name: shortName(p.name) }));
    memberBirthdays = {};
    members.forEach(p => { if (p.birthday_mmdd) memberBirthdays[p.name] = p.birthday_mmdd; });
    const mine = members.find(p => p.id === me.id);
    if (mine) me = mine;
    if (me && !me.color) {
      const used = new Set(members.filter(p => p.id !== me.id && p.color).map(p => p.color));
      const free = MEMBER_COLORS.find(c => !used.has(c.hex) && AUTO_MEMBER_COLORS.includes(c.hex)) || MEMBER_COLORS.find(c => !used.has(c.hex));
      if (free) {
        const { error } = await sb.from('profiles').update({ color: free.hex }).eq('id', me.id);
        if (!error) {
          me.color = free.hex;
          const idx = members.findIndex(p => p.id === me.id);
          if (idx > -1) members[idx].color = free.hex;
        }
      }
    }
  }
  if (mt.data) meetups = mt.data.map(normalizeMeetup);
  if (tr.data) trips = tr.data.map(normalizeTrip);
  if (bp.data) board = bp.data.map(normalizeBoard);
  if (bi.data) bucket = bi.data.map(normalizeBucket);
  if (bm && bm.data) bdayMsgs = bm.data.filter(m => m && me && (m.to_user_id === me.id || m.from_user_id === me.id));
  if (bm && bm.error) console.warn('birthday_messages', bm.error);
  // v200: 조회가 온전히 성공했을 때만 인앱 알림음 기준선을 갱신한다(일시 오류로 생긴 헛소리 방지)
  if (!firstErr && !(bm && bm.error)) syncNotifAlertBaseline();
  saveBootCache();
  if (!document.getElementById('appShell').hidden) renderAll();
  if (!silent) autoPromoteEndedTrips();
}

function saveBootCache() {
  try {
    if (!me) return;
    localStorage.setItem('ql_boot_cache_v1', JSON.stringify({
      me, myEmail, groupName, notice, members, meetups, trips, board, bucket, bdayMsgs, seenTabs, commentBase
    }));
  } catch {}
}

function listOfKind(kind) {
  if (kind === 'meetups') return meetups;
  if (kind === 'trips') return trips;
  if (kind === 'board') return board;
  if (kind === 'bucket') return bucket;
  return null;
}

/* ---------- v201: 재렌더(patchItem→renderAll) 후 보던 카드 위치 유지 ----------
   patchItem()은 renderAll()로 #mainArea를 통째로 비웠다가 다시 그린다.
   iOS Safari는 이 순간(특히 포커스됐던 댓글 입력칸이 사라지며 키보드가 내려갈 때) 문서 스크롤을
   크게 튀겨, 사용자가 보던 카드와 새로 단 댓글에서 멀어진다.
   → 재렌더 직전 '댓글을 단 카드의 뷰포트 상단 오프셋'을 저장해 두고, 같은 카드가 다시 그려지면
     그 카드가 같은 화면 위치에 오도록 되돌린다. 새 댓글이 화면 아래로 벗어나면 그만큼만 살짝 내려
     보이게 한다. 키보드가 내려가는 동안 iOS가 스크롤을 또 건드릴 수 있어 rAF와 짧은 setTimeout으로
     몇 차례 더 맞춰 주고, 사용자가 화면을 직접 만지면(touchstart/wheel) 즉시 중단한다. */
let activeScrollAnchor = null;
function clearScrollAnchorTimers(state) {
  if (!state || !state.timers) return;
  state.timers.forEach(t => {
    if (t.raf) { try { cancelAnimationFrame(t.id); } catch {} } else clearTimeout(t.id);
  });
  state.timers = [];
}
function disposeScrollAnchor(state) {
  if (!state) return;
  clearScrollAnchorTimers(state);
  if (state.detach) { try { state.detach(); } catch {} state.detach = null; }
  if (activeScrollAnchor === state) activeScrollAnchor = null;
}
function queryCardById(id) {
  if (!id) return null;
  try { return document.querySelector(`#mainArea [data-item-id="${CSS.escape(String(id))}"]`); } catch { return null; }
}
function captureScrollAnchor(itemId, opts) {
  disposeScrollAnchor(activeScrollAnchor);
  const id = itemId == null ? '' : String(itemId);
  const card = queryCardById(id);
  const rect = card ? card.getBoundingClientRect() : null;
  return {
    id,
    cardTop: rect ? rect.top : null,
    scrollY: window.scrollY || window.pageYOffset || document.documentElement.scrollTop || 0,
    revealComments: !!(opts && opts.revealComments),
    aborted: false,
    timers: [],
    detach: null
  };
}
function anchoredScrollTarget(state) {
  const card = queryCardById(state.id);
  const curY = window.scrollY || window.pageYOffset || document.documentElement.scrollTop || 0;
  if (!card) return state.scrollY; // 카드가 사라진 경우(필터·페이지 변경 등) 원래 위치로 폴백
  let target = state.cardTop !== null ? (card.getBoundingClientRect().top + curY) - state.cardTop : state.scrollY;
  if (state.revealComments) {
    const commentEls = card.querySelectorAll('.comments-box .comment-item');
    const lastComment = commentEls.length ? commentEls[commentEls.length - 1] : null;
    if (lastComment) {
      const r = lastComment.getBoundingClientRect();
      const vh = window.innerHeight || document.documentElement.clientHeight || 0;
      const overflow = (r.bottom + curY - target) - (vh - 14);
      if (overflow > 0) target += overflow; // 새 댓글이 화면 밖이면 보이는 만큼만 살짝 내린다
    }
  }
  const docH = Math.max(document.documentElement.scrollHeight || 0, document.body ? document.body.scrollHeight : 0);
  const vh = window.innerHeight || document.documentElement.clientHeight || 0;
  return Math.max(0, Math.min(target, Math.max(0, docH - vh)));
}
function applyScrollAnchor(state) {
  if (!state || state.aborted) return;
  const y = anchoredScrollTarget(state);
  const curY = window.scrollY || window.pageYOffset || 0;
  if (Math.abs(curY - y) < 1) return;
  try { window.scrollTo({ top: y, left: 0, behavior: 'auto' }); }
  catch { window.scrollTo(0, y); }
  if (Math.abs((window.scrollY || window.pageYOffset || 0) - y) > 2) {
    try { document.documentElement.scrollTop = y; } catch {}
  }
}
function restoreScrollAnchor(state) {
  if (!state) return;
  state.aborted = false;
  activeScrollAnchor = state;
  clearScrollAnchorTimers(state);
  applyScrollAnchor(state); // renderAll 직후 즉시(같은 태스크) — 튀는 화면이 그려지기 전에 되돌린다
  if (!state.detach) {
    const stop = () => { state.aborted = true; disposeScrollAnchor(state); };
    window.addEventListener('touchstart', stop, { passive: true });
    window.addEventListener('wheel', stop, { passive: true });
    state.detach = () => {
      window.removeEventListener('touchstart', stop);
      window.removeEventListener('wheel', stop);
    };
  }
  const raf1 = requestAnimationFrame(() => {
    applyScrollAnchor(state);
    const raf2 = requestAnimationFrame(() => applyScrollAnchor(state));
    state.timers.push({ raf: true, id: raf2 });
  });
  state.timers.push({ raf: true, id: raf1 });
  [60, 180, 360, 600].forEach((ms, i, list) => {
    const id = setTimeout(() => {
      if (state.aborted) return;
      applyScrollAnchor(state);
      if (i === list.length - 1) disposeScrollAnchor(state); // 마지막 보정 후 감시 종료
    }, ms);
    state.timers.push({ raf: false, id });
  });
}

async function patchItem(kind, id, patch, opts) {
  const arr = listOfKind(kind);
  const idx = arr ? arr.findIndex(x => x.id === id) : -1;
  const prev = idx > -1 ? { ...arr[idx] } : null;
  if (idx > -1) {
    const mapped = { ...patch };
    if (mapped.poll_options) mapped.pollOptions = mapped.poll_options;
    arr[idx] = { ...arr[idx], ...mapped };
    // v201: renderAll()로 이 카드가 다시 그려져도 보던 위치(카드 앵커)를 그대로 유지한다.
    const anchor = (opts && opts.scrollAnchor) || captureScrollAnchor(id, opts);
    renderAll();
    restoreScrollAnchor(anchor);
  }
  const { error } = await sb.from(TABLE_OF[kind]).update(patch).eq('id', id);
  if (error) {
    if (prev && idx > -1) {
      arr[idx] = prev;
      const anchor = captureScrollAnchor(id, opts);
      renderAll();
      restoreScrollAnchor(anchor);
    }
    showToast('저장 실패: ' + error.message);
    return false;
  }
  return true;
}

async function insertRow(kind, row) {
  const { data: inserted, error } = await sb.from(TABLE_OF[kind]).insert(row).select('id').maybeSingle();
  if (error) { showToast('저장 실패: ' + error.message); return ''; }
  await refreshAll(true);
  const newId = (inserted && inserted.id) ? inserted.id : (row && row.id) || '';
  const postTitle = row.title || '새 글';
  const postBody = row.body || row.note || '';
  const tabKey = (kind === 'board' && row.tag === '공지') ? 'notices' : kind;
  const mentionedIds = await sendMentionPushes(`${postTitle}\n${postBody}`, postTitle, tabKey, newId);
  sendNewPostPush(tabKey, postTitle, newId, mentionedIds);
  return newId;
}

/* v203: 새 글 등록 직후 — 시트를 닫고 새 글이 있는 곳으로 화면을 옮긴다.
   · 게시판·공지는 최신 글이 맨 위에 오는 정렬이라 목록 맨 위로 스크롤하고 새 카드를 잠깐 강조
   · 모임·버킷·여행기록은 새 카드를 focusCardById로 부드럽게 이동·강조(다른 페이지면 그 페이지로 전환)
   · 현재 카테고리 필터에 가려 새 글이 안 보이면 필터를 '전체'로 풀어 보이게 한다 */
function revealNewlyCreated(kind, newId, row) {
  if (!newId) return;
  const isNotice = kind === 'board' && row && row.tag === '공지';
  const tab = isNotice ? 'notices' : kind;
  if (kind === 'board' && !isNotice && boardFilter !== '전체' && !boardPostMatchesFilter(row, boardFilter)) {
    boardFilter = '전체';
  }
  if (kind === 'bucket' && bucketFilter !== '전체' && row && row.category !== bucketFilter) {
    bucketFilter = '전체';
  }
  if (tab === 'board' || tab === 'notices') {
    listPageState[tab] = 1;
    renderAll();
    requestAnimationFrame(() => setTimeout(() => {
      try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (err) { window.scrollTo(0, 0); }
      const el = queryCardById(newId);
      if (el) {
        el.style.transition = 'box-shadow 0.25s ease';
        el.style.boxShadow = '0 0 0 3px var(--accent)';
        setTimeout(() => { el.style.boxShadow = ''; }, 1600);
      }
    }, 70));
    return;
  }
  const order = lastListOrder[tab] || [];
  if (queryCardById(newId) || order.includes(String(newId))) {
    focusCardById(newId);
    return;
  }
  // 목록에서 찾지 못하면(정렬·필터 등) 맨 위로 폴백
  try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (err) { window.scrollTo(0, 0); }
}

function extractStoragePath(url) {
  if (!url || typeof url !== 'string') return '';
  const marker = `/storage/v1/object/public/${PHOTO_BUCKET}/`;
  const idx = url.indexOf(marker);
  if (idx === -1) return '';
  return decodeURIComponent(url.slice(idx + marker.length).split('?')[0]);
}

function getCommentPhotos(c) {
  if (!c) return [];
  const out = [];
  const add = (u) => { if (typeof u === 'string' && u && !out.includes(u)) out.push(u); };
  if (Array.isArray(c.photos)) c.photos.forEach(add);
  if (typeof c.photo === 'string') add(c.photo);
  return out;
}

// v183: keep horizontal swipes inside photo strips / previews / lightboxes from reaching the global tab-swipe handler.
function blockTabSwipe(el) {
  if (!el) return;
  ['touchstart', 'touchmove', 'touchend', 'touchcancel'].forEach(ev => {
    el.addEventListener(ev, (e) => e.stopPropagation(), { passive: true });
  });
}

// v192: PC(마우스)에서 2장 이상 댓글 사진 스트립(.comment-photo-strip)을 좌우 화살표·드래그·휠로 넘긴다.
// 터치 기기는 CSS(@media hover/pointer)로 화살표를 숨기고 기존 네이티브 터치 스와이프를 그대로 쓴다.
const commentStripDrag = { strip: null, pid: null, startX: 0, startLeft: 0, moved: false, snap: '', suppressClickUntil: 0 };
function onCommentStripDragMove(e) {
  const d = commentStripDrag;
  if (!d.strip || e.pointerId !== d.pid) return;
  const dx = e.clientX - d.startX;
  if (!d.moved && Math.abs(dx) >= 6) {
    d.moved = true;
    d.strip.classList.add('dragging');
    d.snap = d.strip.__qlOrigSnap || d.strip.style.scrollSnapType || '';
    d.strip.style.scrollSnapType = 'none';
  }
  if (!d.moved) return;
  d.strip.scrollLeft = d.startLeft - dx;
  if (e.cancelable) e.preventDefault();
}
function onCommentStripDragEnd(e) {
  const d = commentStripDrag;
  if (!d.strip || e.pointerId !== d.pid) return;
  const strip = d.strip;
  const wasMoved = d.moved;
  strip.classList.remove('dragging');
  if (wasMoved) {
    d.suppressClickUntil = Date.now() + 400;
    strip.style.scrollSnapType = d.snap;
  }
  d.strip = null; d.pid = null; d.moved = false;
  if (typeof strip.__qlUpdateNav === 'function') strip.__qlUpdateNav();
}
window.addEventListener('pointermove', onCommentStripDragMove, { passive: false });
window.addEventListener('pointerup', onCommentStripDragEnd);
window.addEventListener('pointercancel', onCommentStripDragEnd);

function enhanceCommentPhotoStrip(strip) {
  if (!strip) return;
  const wrap = strip.parentElement;
  const prevBtn = wrap ? wrap.querySelector('.comment-photo-nav[data-cnav="-1"]') : null;
  const nextBtn = wrap ? wrap.querySelector('.comment-photo-nav[data-cnav="1"]') : null;
  const origSnap = strip.style.scrollSnapType || 'x mandatory';
  strip.__qlOrigSnap = origSnap;
  const maxScroll = () => Math.max(0, strip.scrollWidth - strip.clientWidth);
  const updateNav = () => {
    const max = maxScroll();
    const atStart = strip.scrollLeft <= 2;
    const atEnd = strip.scrollLeft >= max - 2;
    if (prevBtn) prevBtn.disabled = atStart;
    if (nextBtn) nextBtn.disabled = atEnd;
  };
  strip.__qlUpdateNav = updateNav;
  updateNav();
  strip.addEventListener('scroll', updateNav, { passive: true });
  if (typeof ResizeObserver !== 'undefined') {
    try { new ResizeObserver(updateNav).observe(strip); } catch (err) {}
  }
  const step = (dir) => {
    if (typeof strip.scrollBy === 'function') strip.scrollBy({ left: dir * 150, behavior: 'smooth' });
    else strip.scrollLeft += dir * 150;
    setTimeout(updateNav, 360);
  };
  if (prevBtn) prevBtn.onclick = (e) => { if (e) e.stopPropagation(); step(-1); };
  if (nextBtn) nextBtn.onclick = (e) => { if (e) e.stopPropagation(); step(1); };
  // 드래그 직후의 click은 사진 라이트박스를 열지 않는다(캡처 단계에서 차단).
  strip.addEventListener('click', (e) => {
    if (Date.now() < commentStripDrag.suppressClickUntil) {
      e.preventDefault();
      e.stopPropagation();
      commentStripDrag.suppressClickUntil = 0;
    }
  }, true);
  // 마우스 드래그 가로 스크롤
  strip.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'mouse' || e.button !== 0) return;
    if (maxScroll() <= 2) return;
    commentStripDrag.strip = strip;
    commentStripDrag.pid = e.pointerId;
    commentStripDrag.startX = e.clientX;
    commentStripDrag.startLeft = strip.scrollLeft;
    commentStripDrag.moved = false;
  });
  // 마우스 휠(deltaY) → 가로 스크롤. 양끝에서는 preventDefault하지 않아 페이지 세로 스크롤이 막히지 않는다.
  let wheelSnapTimer = null;
  const restoreSnap = () => {
    wheelSnapTimer = null;
    if (commentStripDrag.strip === strip) { wheelSnapTimer = setTimeout(restoreSnap, 120); return; }
    strip.style.scrollSnapType = origSnap;
    updateNav();
  };
  strip.addEventListener('wheel', (e) => {
    if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
    const max = maxScroll();
    if (max <= 2) return;
    let dy = e.deltaY;
    if (e.deltaMode === 1) dy *= 16;
    else if (e.deltaMode === 2) dy *= Math.max(1, strip.clientWidth);
    const atStart = strip.scrollLeft <= 0;
    const atEnd = strip.scrollLeft >= max - 1;
    if ((dy < 0 && atStart) || (dy > 0 && atEnd)) return;
    e.preventDefault();
    if (wheelSnapTimer) clearTimeout(wheelSnapTimer);
    strip.style.scrollSnapType = 'none';
    strip.scrollLeft += dy;
    updateNav();
    wheelSnapTimer = setTimeout(restoreSnap, 180);
  }, { passive: false });
}

function openCommentPhotoLightbox(cName, photos, startIdx) {
  const list = Array.isArray(photos) ? photos.filter(u => typeof u === 'string' && u) : [];
  if (!list.length) return;
  let cur = Math.max(0, Math.min(list.length - 1, Number(startIdx) || 0));
  const render = () => {
    const multi = list.length > 1;
    const atStart = cur === 0;
    const atEnd = cur === list.length - 1;
    openSheet(`
      <div class="sheet-head"><h3 class="sheet-title">${esc(cName)}님의 사진${multi ? ` <span style="font-size:12px;font-weight:700;color:var(--quiet)">${cur + 1} / ${list.length}</span>` : ''}</h3><button class="icon-pill" data-close><svg class="glyph"><use href="#glyph-x"></use></svg></button></div>
      <img id="clImg" data-no-tab-swipe src="${esc(list[cur])}" alt="" style="width:100%;max-height:62vh;object-fit:contain;border-radius:12px;display:block">
      ${multi ? `<div id="clNav" data-no-tab-swipe style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:10px">
        <button type="button" class="ghost-btn" data-nav="-1" style="min-height:44px;min-width:88px;justify-content:center${atStart ? ';opacity:.4' : ''}"${atStart ? ' disabled' : ''}>‹ 이전</button>
        <span style="font-size:13px;font-weight:700;color:var(--quiet);white-space:nowrap">${cur + 1} / ${list.length}</span>
        <button type="button" class="ghost-btn" data-nav="1" style="min-height:44px;min-width:88px;justify-content:center${atEnd ? ';opacity:.4' : ''}"${atEnd ? ' disabled' : ''}>다음 ›</button>
      </div>` : ''}
    `, () => {
      blockTabSwipe(document.getElementById('clImg'));
      blockTabSwipe(document.getElementById('clNav'));
      sheet.querySelectorAll('[data-nav]').forEach(btn => {
        btn.onclick = () => {
          const nxt = cur + (Number(btn.dataset.nav) || 0);
          if (nxt < 0 || nxt >= list.length) return;
          cur = nxt;
          render();
        };
      });
      if (multi) {
        const img = document.getElementById('clImg');
        let sx = 0, sy = 0;
        img.addEventListener('touchstart', (e) => { const t = e.touches[0]; sx = t.clientX; sy = t.clientY; }, { passive: true });
        img.addEventListener('touchend', (e) => {
          const t = e.changedTouches[0];
          const dx = t.clientX - sx, dy = t.clientY - sy;
          if (Math.abs(dx) < 40 || Math.abs(dx) < Math.abs(dy)) return;
          const nxt = cur + (dx < 0 ? 1 : -1);
          if (nxt < 0 || nxt >= list.length) return;
          cur = nxt;
          render();
        }, { passive: true });
      }
    });
  };
  render();
}

async function removeStoragePhotos(urls) {
  try {
    const paths = Array.from(new Set((urls || []).map(extractStoragePath).filter(Boolean)));
    if (!paths.length) return;
    await sb.storage.from(PHOTO_BUCKET).remove(paths);
  } catch {}
}

async function deleteRow(kind, id) {
  const arr = listOfKind(kind);
  const idx = arr ? arr.findIndex(x => x.id === id) : -1;
  const prev = idx > -1 ? arr[idx] : null;
  if (idx > -1) { arr.splice(idx, 1); renderAll(); }
  const { error } = await sb.from(TABLE_OF[kind]).delete().eq('id', id);
  if (error) {
    if (prev && idx > -1) { arr.splice(idx, 0, prev); renderAll(); }
    showToast('삭제 실패: ' + error.message);
    return false;
  }
  if (prev) {
    const urls = [];
    if (Array.isArray(prev.photos)) urls.push(...prev.photos);
    if (Array.isArray(prev.comments)) prev.comments.forEach(c => { urls.push(...getCommentPhotos(c)); });
    if (urls.length) removeStoragePhotos(urls);
  }
  return true;
}

async function enterApp(user) {
  document.getElementById('splash').hidden = true;
  const { data: prof, error } = await sb.from('profiles').select('*').eq('id', user.id).maybeSingle();
  if (error) {
    document.getElementById('splash').hidden = true;
    document.getElementById('appShell').hidden = true;
    document.getElementById('authScreen').hidden = false;
    setAuthMode('signin');
    showAuthError('프로필을 불러오지 못했어요: ' + error.message);
    return;
  }
  if (!prof) {
    showAuth('join');
    drawAuthEmail(user.email || '');
    return;
  }
  me = { ...prof, full_name: prof.name, name: shortName(prof.name) };
  myEmail = user.email || '';
  document.getElementById('authScreen').hidden = true;
  document.getElementById('appShell').hidden = false;
  // Fetch tab_reads + all workspace tables in parallel
  const [readsRes] = await Promise.all([
    sb.from('tab_reads').select('*').eq('user_id', me.id),
    refreshAll(false)
  ]);
  const reads = readsRes && readsRes.data;
  const now = Date.now();
  if (!reads || !reads.length) {
    // First-ever visit: seed every tab as seen now, plus the collector baseline.
    seenTabs = Object.fromEntries(ALL_TABS.map(t => [t, now]));
    setCollectorBaseline(now);
    const seed = ALL_TABS.map(t => ({ user_id: me.id, tab: t, last_seen: now }));
    seed.push({ user_id: me.id, tab: NC_BASELINE_TAB, last_seen: collectorBaseline || now });
    sb.from('tab_reads').upsert(seed).then(() => {});
  } else {
    seenTabs = Object.fromEntries(ALL_TABS.map(t => [t, 0]));
    applyTabReads(reads);
  }
  ensureCommentBaselines(); // v208: 예전 seenTabs 값을 탭 댓글 기준선으로 한 번 이전
  saveBootCache();
  renderAll();
}

function drawAuthEmail(email) {
  // join screen is for an already signed-in user without a profile
  const note = document.getElementById('authNote');
  if (note) note.textContent = '';
  document.getElementById('authSub').textContent = (email ? email + ' · ' : '') + '마지막으로 초대코드와 이름을 확인해 주세요.';
}

async function markTabSeen(tab) {
  if (!me || !ALL_TABS.includes(tab)) return;
  const now = Date.now();
  if ((seenTabs[tab] || 0) >= now - 300) return; // avoid redundant writes
  seenTabs[tab] = now; // synchronous: badges clear on the very next render
  saveBootCache();
  try { await sb.from('tab_reads').upsert({ user_id: me.id, tab, last_seen: now }); } catch {}
}

// Merge server tab_reads rows into local state (monotonic: a read marker only moves forward).
function applyTabReads(reads) {
  let changed = false;
  if (!Array.isArray(reads)) return changed;
  reads.forEach(r => {
    if (!r || !r.tab) return;
    const last = Number(r.last_seen) || 0;
    if (r.tab === NC_BASELINE_TAB) {
      if (setCollectorBaseline(last)) changed = true;
    } else if (r.tab.indexOf('c:') === 0) {
      // v208: 탭 댓글 읽음 기준선 (탭 진입만으로는 움직이지 않는다)
      const t = r.tab.slice(2);
      if (ALL_TABS.includes(t) && last > (commentBase[t] || 0)) { commentBase[t] = last; saveCommentBase(); changed = true; }
    } else if (r.tab.indexOf('i:') === 0) {
      // v208: 개별 글 댓글 읽음 (i:<tab>:<itemId>) — 다른 기기에서 본 글은 여기서도 읽음으로 합쳐진다
      const rest = r.tab.slice(2);
      const sep = rest.indexOf(':');
      if (sep > 0) {
        const t = rest.slice(0, sep), id = rest.slice(sep + 1);
        if (ALL_TABS.includes(t) && id && last > (seenItems[`${t}:${id}`] || 0)) {
          seenItems[`${t}:${id}`] = last; saveSeenItems(seenItems); changed = true;
        }
      }
    } else if (ALL_TABS.includes(r.tab) && last > (seenTabs[r.tab] || 0)) {
      seenTabs[r.tab] = last;
      changed = true;
    }
  });
  return changed;
}

// Pull the latest server read markers (called on boot and whenever the app comes back to the screen).
async function refreshTabReads() {
  if (!me) return false;
  try {
    const { data, error } = await sb.from('tab_reads').select('*').eq('user_id', me.id);
    if (error || !Array.isArray(data)) return false;
    const changed = applyTabReads(data);
    if (changed) saveBootCache();
    return changed;
  } catch { return false; }
}

function isAdmin() { return !!(me && me.role === 'admin'); }
function canManage(author, authorId) {
  if (!me) return false;
  if (authorId && authorId === me.id) return true;
  if (!authorId && author && author === me.name) return true;
  return false;
}

const VAPID_PUBLIC_KEY = 'BJ-9U8-CnDsEW7suhmDv3dz6nP8JHLMkPGdyzRmHQoF7wohjdGIKX6oA2fMqegAuSfduRh0Ub9SWmLtIfvP5yzU';
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js?v=4').then((reg) => {
    try { reg.update(); } catch {}
  }).catch(() => {});
  navigator.serviceWorker.addEventListener('message', (ev) => {
    if (ev.data && ev.data.type === 'QL_PUSH_RECEIVED') {
      // v200: 앱이 화면에 떠 있을 때 푸시가 오면 짧은 인앱 알림음(백그라운드에서는 OS 알림 소리 그대로)
      if (document.visibilityState === 'visible') playNotifChime();
      return;
    }
    if (ev.data && ev.data.type === 'OPEN_TARGET' && ev.data.url) {
      try {
        const u = new URL(ev.data.url, location.origin);
        const ut = u.searchParams.get('tab');
        const ui = u.searchParams.get('item') || '';
        if (ui) pendingFocusItemId = ui;
        if (ut === 'board') boardFilter = '전체';
        if (ut === 'bucket') bucketFilter = '전체';
        if (document.getElementById('sheetBackdrop').classList.contains('open')) closeSheet();
        if (ut && ALL_TABS.includes(ut)) {
          switchTab(ut);
        } else {
          renderAll();
        }
      } catch {}
    }
  });
}

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/* v197: 알림 3종 개별 ON/OFF (멘션 · 새 글 · 일반 댓글) · v199: 일반 댓글 하위 '내 멘션이 아닌 댓글 알림' */
const PUSH_PREF_FIELDS = [
  { key: 'mention', col: 'notify_mention', lsKey: 'ql_notify_mention', btnId: 'setNotifyMentionBtn' },
  { key: 'newPost', col: 'notify_new_post', lsKey: 'ql_notify_new_post', btnId: 'setNotifyNewPostBtn' },
  { key: 'comment', col: 'notify_comment', lsKey: 'ql_notify_comment', btnId: 'setNotifyCommentBtn' },
  { key: 'otherMentionComment', col: 'notify_other_mention_comment', lsKey: 'ql_notify_other_mention_comment', btnId: 'setNotifyOtherMentionBtn' },
];
function readPushPrefLS(lsKey) { try { return localStorage.getItem(lsKey) !== '0'; } catch { return true; } }
function writePushPrefLS(lsKey, v) { try { localStorage.setItem(lsKey, v ? '1' : '0'); } catch {} }
const pushPrefs = {};
PUSH_PREF_FIELDS.forEach(f => { pushPrefs[f.key] = readPushPrefLS(f.lsKey); });
function isMissingPushPrefColumnError(err) {
  if (!err) return false;
  const code = String(err.code || '');
  const msg = `${err.message || ''} ${err.details || ''} ${err.hint || ''}`.toLowerCase();
  if (code === '42703' || code === 'PGRST204') return true;
  const hasCol = /notify_mention|notify_new_post|notify_comment|notify_other_mention_comment/.test(msg);
  return hasCol && (msg.includes('column') || msg.includes('does not exist') || msg.includes('schema cache') || msg.includes('could not find'));
}
async function loadPushPrefsFromServer() {
  if (!me) return false;
  try {
    let { data, error } = await sb.from('push_subscriptions')
      .select('notify_mention,notify_new_post,notify_comment,notify_other_mention_comment')
      .eq('user_id', me.id).limit(1);
    if (error && isMissingPushPrefColumnError(error)) {
      // 15_notify_other_mention_comment.sql 이 아직 적용되지 않은 DB 안전 폴백
      ({ data, error } = await sb.from('push_subscriptions')
        .select('notify_mention,notify_new_post,notify_comment')
        .eq('user_id', me.id).limit(1));
    }
    if (error) return false;
    if (!Array.isArray(data) || !data.length) return false;
    const r = data[0];
    pushPrefs.mention = r.notify_mention !== false;
    pushPrefs.newPost = r.notify_new_post !== false;
    pushPrefs.comment = r.notify_comment !== false;
    pushPrefs.otherMentionComment = r.notify_other_mention_comment !== false; // 컬럼이 없으면 기본 true
    PUSH_PREF_FIELDS.forEach(f => writePushPrefLS(f.lsKey, !!pushPrefs[f.key]));
    return true;
  } catch { return false; }
}
async function savePushPrefsToServer() {
  if (!me) return { ok: false, missing: false };
  try {
    const patch = {};
    PUSH_PREF_FIELDS.forEach(f => { patch[f.col] = !!pushPrefs[f.key]; });
    const { error } = await sb.from('push_subscriptions').update(patch).eq('user_id', me.id);
    if (!error) return { ok: true, missing: false };
    if (isMissingPushPrefColumnError(error)) {
      // 새 컬럼이 없는 DB에서도 기존 3종 설정은 저장되도록 안전 폴백
      const basePatch = {};
      PUSH_PREF_FIELDS.forEach(f => { if (f.key !== 'otherMentionComment') basePatch[f.col] = !!pushPrefs[f.key]; });
      const retry = await sb.from('push_subscriptions').update(basePatch).eq('user_id', me.id);
      return { ok: !retry.error, missing: true };
    }
    console.warn('push prefs save failed', error);
    return { ok: false, missing: false, error };
  } catch (e) { return { ok: false, missing: false, error: e }; }
}

async function getMyPushStatus() {
  if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) {
    return { supported: false, enabled: false };
  }
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (!sub) return { supported: true, enabled: false };
    const { data } = await sb.from('push_subscriptions').select('enabled').eq('endpoint', sub.endpoint).maybeSingle();
    return { supported: true, enabled: !!(data && data.enabled && Notification.permission === 'granted') };
  } catch {
    return { supported: true, enabled: false };
  }
}

async function toggleMyPush(enable) {
  if (!me) return false;
  if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) {
    showToast('아이폰은 홈 화면에 추가한 앱에서 알림을 켤 수 있어요');
    return false;
  }
  const reg = await navigator.serviceWorker.ready;
  if (enable) {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') {
      showToast('브라우저 알림 허용이 필요해요');
      return false;
    }
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY),
      });
    }
    const json = sub.toJSON();
    const baseRow = {
      user_id: me.id,
      endpoint: json.endpoint,
      p256dh: json.keys.p256dh,
      auth: json.keys.auth,
      enabled: true,
      updated_at: new Date().toISOString(),
    };
    const prefRow = {};
    PUSH_PREF_FIELDS.forEach(f => { prefRow[f.col] = !!pushPrefs[f.key]; });
    let { error } = await sb.from('push_subscriptions').upsert({ ...baseRow, ...prefRow }, { onConflict: 'endpoint' });
    // 15_notify_other_mention_comment.sql / 14_push_prefs.sql 이 아직 적용되지 않은 DB에서도 알림 켜기가 막히지 않게
    if (error && isMissingPushPrefColumnError(error)) {
      const basePrefRow = {};
      PUSH_PREF_FIELDS.forEach(f => { if (f.key !== 'otherMentionComment') basePrefRow[f.col] = !!pushPrefs[f.key]; });
      ({ error } = await sb.from('push_subscriptions').upsert({ ...baseRow, ...basePrefRow }, { onConflict: 'endpoint' }));
      if (error) ({ error } = await sb.from('push_subscriptions').upsert(baseRow, { onConflict: 'endpoint' }));
    }
    if (error) { showToast('알림 저장 실패: ' + error.message); return false; }
    showToast('댓글 푸시 알림을 켰어요 🔔');
    return true;
  } else {
    const sub = await reg.pushManager.getSubscription();
    if (sub) {
      await sb.from('push_subscriptions').update({ enabled: false, updated_at: new Date().toISOString() }).eq('endpoint', sub.endpoint);
    }
    showToast('댓글 푸시 알림을 껐어요');
    return true;
  }
}

function extractMentionedMemberIds(text) {
  if (!text || typeof members === 'undefined' || !Array.isArray(members) || !members.length) return [];
  const nameToId = new Map();
  members.forEach(p => {
    if (!p || !p.id || !p.name || (me && p.id === me.id)) return;
    const full = String(p.name).trim();
    const sh = shortName(full);
    if (full.length >= 2) nameToId.set(full, p.id);
    if (sh && sh.length >= 2) nameToId.set(sh, p.id);
    parseNicknames(p.nickname).forEach(nick => {
      if (nick.length >= 1) nameToId.set(nick, p.id);
    });
  });
  if (!nameToId.size) return [];
  const names = Array.from(nameToId.keys()).sort((a, b) => b.length - a.length);
  const ids = new Set();
  memberMentionTokens(text, names).forEach(t => {
    const id = nameToId.get(t.alias);
    if (id) ids.add(id);
  });
  return Array.from(ids);
}

async function sendMentionPushes(text, targetTitle, kind, itemId) {
  const ids = extractMentionedMemberIds(text);
  if (!ids.length) return [];
  try {
    const { data: { session } } = await sb.auth.getSession();
    if (!session || !session.access_token) return [];
    const validTabs = ['meetups', 'trips', 'board', 'bucket', 'notices'];
    const targetTab = (kind === 'board' && itemId && board.some(x => x.id === itemId && x.tag === '공지'))
      ? 'notices'
      : (validTabs.includes(kind) ? kind : 'meetups');
    const url = `/?tab=${encodeURIComponent(targetTab)}${itemId ? `&item=${encodeURIComponent(itemId)}` : ''}`;
    ids.forEach(targetUserId => {
      fetch('/api/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + session.access_token },
        body: JSON.stringify({
          targetUserId,
          isMention: true,
          authorName: me ? me.name : '멤버',
          targetTitle: targetTitle || 'Quiet Log',
          commentText: text || '회원님을 언급했어요',
          url,
        }),
      }).catch(() => {});
    });
  } catch {}
  return ids;
}

async function sendNewPostPush(tabKey, postTitle, itemId, excludeUserIds) {
  try {
    const { data: { session } } = await sb.auth.getSession();
    if (!session || !session.access_token) return;
    const validTabs = ['meetups', 'trips', 'board', 'bucket', 'notices'];
    const targetTab = validTabs.includes(tabKey) ? tabKey : 'board';
    const tabLabel = TAB_LABELS[targetTab] || 'Quiet Log';
    const url = `/?tab=${encodeURIComponent(targetTab)}${itemId ? `&item=${encodeURIComponent(itemId)}` : ''}`;
    fetch('/api/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + session.access_token },
      body: JSON.stringify({
        isNewPost: true,
        authorName: me ? me.name : '멤버',
        targetTitle: `새 글 · ${tabLabel}`,
        commentText: postTitle || '새 글이 올라왔어요',
        url,
        excludeUserIds: Array.isArray(excludeUserIds) ? excludeUserIds : [],
      }),
    }).catch(() => {});
  } catch {}
}

// v197: 일반 댓글 알림 — isMention/isNewPost/isAlert/isBirthdayMsg 플래그 없이 보내면 push.js 기본(comment) 분기로 전달된다.
// (self 제외는 서버가 caller.id 로 처리, 이미 @멘션 알림을 받은 사용자는 excludeUserIds 로 중복 제외)
async function sendNewCommentPush(kind, targetTitle, itemId, commentText, excludeUserIds) {
  try {
    const { data: { session } } = await sb.auth.getSession();
    if (!session || !session.access_token) return;
    const validTabs = ['meetups', 'trips', 'board', 'bucket', 'notices'];
    const targetTab = (kind === 'board' && itemId && board.some(x => x.id === itemId && x.tag === '공지'))
      ? 'notices'
      : (validTabs.includes(kind) ? kind : 'meetups');
    const url = `/?tab=${encodeURIComponent(targetTab)}${itemId ? `&item=${encodeURIComponent(itemId)}` : ''}`;
    fetch('/api/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + session.access_token },
      body: JSON.stringify({
        authorName: me ? me.name : '멤버',
        targetTitle: targetTitle || 'Quiet Log',
        commentText: commentText || '새 댓글을 남겼어요',
        url,
        excludeUserIds: Array.isArray(excludeUserIds) ? excludeUserIds : [],
        // v199: 이 댓글이 다른 멤버를 @멘션했는지 (멘션된 사람은 excludeUserIds 로 빠지므로, 남은 수신자는 '내 멘션이 아닌 댓글')
        hasOtherMention: Array.isArray(excludeUserIds) && excludeUserIds.length > 0,
      }),
    }).catch(() => {});
  } catch {}
}

async function sendAlertPush(targetUserId, msg) {
  try {
    const { data: { session } } = await sb.auth.getSession();
    if (!session || !session.access_token) return;
    fetch('/api/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + session.access_token },
      body: JSON.stringify({ targetUserId, isAlert: true, commentText: msg }),
    }).catch(() => {});
  } catch {}
}

/* ---------- birthday direct messages (생일 축하 메시지 · 생일 당일에만) ---------- */
var bdayMsgModalShowing = false;
let bdayPopupSig = '';

function curBdayYear() { return Number(todayStr().slice(0, 4)); }
function todayMMDD() { return todayStr().slice(5); }
function myBdayMMDD() { return String((me && me.birthday_mmdd) || '').trim(); }
function isTodayMyBirthday() { return !!me && !!myBdayMMDD() && myBdayMMDD() === todayMMDD(); }
function todayBirthdayMembers() {
  const mmdd = todayMMDD();
  return (members || []).filter(p => String(p.birthday_mmdd || '').trim() === mmdd);
}
function bdayMsgsToMe() {
  if (!me) return [];
  const y = curBdayYear();
  // v199: 받은 '최초 축하 메시지'만 센다 (내가 단 답장 reply_to_id 는 제외)
  return bdayMsgs.filter(m => m && m.to_user_id === me.id && Number(m.bday_year) === y && !m.reply_to_id)
    .sort((a, b) => Number(a.created_at) - Number(b.created_at));
}
function bdayMsgsFromMeTo(toUserId) {
  if (!me) return [];
  const y = curBdayYear();
  // v199: 내가 보낸 '최초 축하 메시지'만 센다 (답장 reply_to_id 는 제외)
  return bdayMsgs.filter(m => m && m.from_user_id === me.id && m.to_user_id === toUserId && Number(m.bday_year) === y && !m.reply_to_id)
    .sort((a, b) => Number(a.created_at) - Number(b.created_at));
}
/* v199: 생일 DM 1:1 답장 헬퍼 */
function bdayRepliesFor(origId) {
  if (!origId) return [];
  return bdayMsgs.filter(m => m && m.reply_to_id === origId)
    .sort((a, b) => Number(a.created_at) - Number(b.created_at));
}
function bdayRepliesToMe() {
  if (!me) return [];
  const y = curBdayYear();
  return bdayMsgs.filter(m => m && m.reply_to_id && m.to_user_id === me.id && Number(m.bday_year) === y)
    .sort((a, b) => Number(a.created_at) - Number(b.created_at));
}
function bdayUnreadRepliesToMe() { return bdayRepliesToMe().filter(m => !m.is_read); }
function bdayMsgTimeLabel(ts) {
  const d = new Date(Number(ts) || 0);
  const h = d.getHours();
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${h < 12 ? '오전' : '오후'} ${h % 12 || 12}:${mm}`;
}
function bdayNameBadgeHtml(name, userId) {
  const cHex = memberColorOf(name, userId);
  return `<span class="bday-name-badge" style="display:inline-flex;align-items:center;justify-content:center;padding:5px 9px;border-radius:10px;${memberChipStyle(cHex)};font-weight:700;font-size:12px;line-height:1.2;white-space:nowrap">${esc(name)}</span>`;
}
function bdayLetterHtml(m) {
  const senderName = displayAuthor(m.from_name, m.from_user_id);
  const cHex = memberColorOf(senderName, m.from_user_id);
  return `<div style="display:flex;flex-direction:column;gap:7px;padding:12px 13px;border-radius:14px;${memberCardStyle(cHex)};text-align:left">
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
      ${bdayNameBadgeHtml(senderName, m.from_user_id)}
      <span style="font-size:11px;color:var(--faint);font-weight:600;white-space:nowrap">${esc(bdayMsgTimeLabel(m.created_at))}</span>
    </div>
    <div style="font-size:14px;color:var(--text);line-height:1.55;white-space:pre-wrap;word-break:break-word">${esc(m.message)}</div>
  </div>`;
}

function bdayReplyBubbleHtml(r, indent = true) {
  const who = displayAuthor(r.from_name, r.from_user_id);
  const cHex = memberColorOf(who, r.from_user_id);
  return `<div style="margin-left:${indent ? '16px' : '0'};display:flex;flex-direction:column;gap:3px;padding:9px 11px;border-radius:12px;border-left:3px solid var(--accent);${memberBubbleStyle(cHex)};text-align:left">
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
      <span style="font-size:11px;font-weight:800;color:var(--accent)">↩️ ${esc(who)} 답장</span>
      <span style="font-size:10.5px;color:var(--faint);font-weight:600;white-space:nowrap">${esc(bdayMsgTimeLabel(r.created_at))}</span>
    </div>
    <div style="font-size:13px;color:var(--text);line-height:1.5;white-space:pre-wrap;word-break:break-word">${esc(r.message)}</div>
  </div>`;
}

async function sendBirthdayPush(toUserId, authorName, commentText) {
  try {
    const { data: { session } } = await sb.auth.getSession();
    if (!session || !session.access_token) return;
    fetch('/api/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + session.access_token },
      body: JSON.stringify({
        isBirthdayMsg: true,
        toUserId,
        authorName: authorName || (me ? me.name : '멤버'),
        commentText: commentText || '생일 축하 메시지를 보냈어요!',
        url: '/?tab=calendar',
      }),
    }).catch(() => {});
  } catch {}
}

/* v199: 생일 DM 1:1 답장 푸시 — 받은 사람(원래 축하를 보낸 사람)에게만 */
async function sendBirthdayReplyPush(toUserId, authorName, commentText) {
  try {
    const { data: { session } } = await sb.auth.getSession();
    if (!session || !session.access_token) return;
    fetch('/api/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + session.access_token },
      body: JSON.stringify({
        isBirthdayReply: true,
        toUserId,
        authorName: authorName || (me ? me.name : '멤버'),
        commentText: commentText || '생일 축하 메시지에 답장했어요!',
        url: '/?tab=calendar',
      }),
    }).catch(() => {});
  } catch {}
}

async function sendBirthdayMessage(toUser, text) {
  if (!me || !toUser) return false;
  const clean = String(text || '').trim();
  if (!clean) { showToast('축하 메시지를 입력해 주세요'); return false; }
  if (clean.length > 200) { showToast('200자 이내로 적어 주세요'); return false; }
  const row = {
    id: uid(),
    bday_year: curBdayYear(),
    from_user_id: me.id,
    from_name: me.name,
    to_user_id: toUser.id,
    message: clean,
    is_read: false,
    created_at: Date.now(),
  };
  const { data, error } = await sb.from('birthday_messages').insert(row).select('*').maybeSingle();
  if (error) { showToast('저장 실패: ' + (error.message || '잠시 후 다시 시도해 주세요')); return false; }
  bdayMsgs.push(Object.assign({}, row, data || {}));
  sendBirthdayPush(toUser.id, me.name, clean);
  showToast('생일 축하 메시지를 보냈어요! 🎂');
  renderAll();
  return true;
}

/* v199: 받은 생일 축하 메시지에 1:1 비공개 답장 */
async function sendBirthdayReply(orig, text) {
  if (!me || !orig) return false;
  const clean = String(text || '').trim();
  if (!clean) { showToast('답장을 입력해 주세요'); return false; }
  if (clean.length > 200) { showToast('200자 이내로 적어 주세요'); return false; }
  const row = {
    id: uid(),
    bday_year: Number(orig.bday_year) || curBdayYear(),
    from_user_id: me.id,
    from_name: me.name,
    to_user_id: orig.from_user_id,
    message: clean,
    is_read: false,
    created_at: Date.now(),
    reply_to_id: orig.id,
  };
  const { data, error } = await sb.from('birthday_messages').insert(row).select('*').maybeSingle();
  if (error) { showToast('답장 저장 실패: ' + (error.message || '잠시 후 다시 시도해 주세요')); return false; }
  bdayMsgs.push(Object.assign({}, row, data || {}));
  sendBirthdayReplyPush(orig.from_user_id, me.name, clean);
  showToast('답장을 보냈어요! 💌');
  renderAll();
  return true;
}

async function markBdayMsgsRead(ids) {
  if (!me || !Array.isArray(ids) || !ids.length) return;
  const targets = bdayMsgs.filter(m => ids.includes(m.id) && m.to_user_id === me.id && !m.is_read);
  if (!targets.length) return;
  targets.forEach(m => { m.is_read = true; });
  for (const m of targets) {
    const { error } = await sb.from('birthday_messages').update({ is_read: true }).eq('id', m.id);
    if (error) console.warn('birthday mark read failed', error);
  }
  renderAll();
}

function openBirthdayInboxSheet(msgs) {
  if (!me) return;
  const list = (msgs || []).slice().sort((a, b) => Number(a.created_at) - Number(b.created_at));
  if (!list.length) { showToast('아직 도착한 생일 축하 메시지가 없어요'); return; }
  const unread = list.filter(m => !m.is_read);
  bdayMsgModalShowing = true;
  const cardHtml = (m) => {
    const replies = bdayRepliesFor(m.id);
    return `<div style="display:flex;flex-direction:column;gap:6px">
      ${bdayLetterHtml(m)}
      ${replies.map(r => bdayReplyBubbleHtml(r)).join('')}
      <button type="button" class="mini-btn" data-bday-reply-uid="${esc(m.id)}" style="align-self:flex-end;background:var(--accent-soft);color:var(--accent);border-color:var(--accent)">↩️ 답장</button>
    </div>`;
  };
  openSheet(`
    <div class="sheet-head"><h3 class="sheet-title" style="color:var(--accent)">🎂 도착한 생일 축하 메시지</h3><button class="icon-pill" id="bdayInboxClose" data-close><svg class="glyph"><use href="#glyph-x"></use></svg></button></div>
    <div style="padding:15px 14px 13px;border-radius:16px;background:linear-gradient(135deg,#EEF2FF,#FDF2F8);border:1px solid #E0E7FF;text-align:center;margin-bottom:12px">
      <div style="font-size:30px;line-height:1;margin-bottom:8px">🎉🎂💌</div>
      <div style="font-size:15.5px;font-weight:800;color:#1E1B4B">${esc(me.name)}님, 생일 진심으로 축하해요!</div>
      <div style="font-size:12.5px;color:#475569;margin-top:4px;line-height:1.5">친구들이 보내온 축하 메시지 <b>${list.length}통</b>이 도착했어요.</div>
    </div>
    <div style="display:flex;flex-direction:column;gap:12px">${list.map(cardHtml).join('')}</div>
    <div class="sheet-actions">
      ${unread.length
        ? `<button class="primary-btn" id="bdayInboxThanks" type="button" style="width:100%">고마워요! 💌</button>`
        : `<button class="primary-btn" id="bdayInboxDone" type="button" style="width:100%">닫기</button>`}
    </div>
  `, () => {
    const finish = () => { bdayMsgModalShowing = false; birthdayModalShowing = false; closeSheet(); };
    const cl = document.getElementById('bdayInboxClose'); if (cl) cl.onclick = finish;
    const done = document.getElementById('bdayInboxDone'); if (done) done.onclick = finish;
    sheet.querySelectorAll('[data-bday-reply-uid]').forEach(btn => {
      btn.onclick = () => {
        const orig = list.find(m => m.id === btn.dataset.bdayReplyUid);
        if (orig) openBirthdayReplySheet(orig);
      };
    });
    const th = document.getElementById('bdayInboxThanks');
    if (th) th.onclick = async () => {
      th.disabled = true;
      await markBdayMsgsRead(unread.map(m => m.id));
      finish();
      showToast('생일 축하 메시지를 모두 읽었어요 💌');
    };
  });
}

function openBirthdayReplySheet(orig) {
  if (!me || !orig) return;
  const who = displayAuthor(orig.from_name, orig.from_user_id);
  openSheet(`
    <div class="sheet-head"><h3 class="sheet-title" style="color:var(--accent)">↩️ 생일 축하 답장</h3><button class="icon-pill" data-close><svg class="glyph"><use href="#glyph-x"></use></svg></button></div>
    <div style="margin-bottom:10px">${bdayLetterHtml(orig)}</div>
    <div class="field"><label for="bdayReplyInput">${esc(who)} 님에게 답장 <span id="bdayReplyCount" style="font-weight:600;color:var(--muted);margin-left:4px">0 / 200</span></label>
      <textarea id="bdayReplyInput" maxlength="200" rows="3" placeholder="예: 고마워! 덕분에 기분 좋은 하루야 💛"></textarea>
    </div>
    <div style="font-size:11.5px;color:var(--quiet);line-height:1.45;margin:-2px 0 2px">답장은 ${esc(who)} 님에게만 보여요 · 1:1 비공개</div>
    <div class="sheet-actions">
      <button class="ghost-btn" id="bdayReplyCancel" type="button">취소</button>
      <button class="primary-btn" id="bdayReplySendBtn" type="button">답장 보내기 💌</button>
    </div>
  `, () => {
    const ta = document.getElementById('bdayReplyInput');
    const cnt = document.getElementById('bdayReplyCount');
    const btn = document.getElementById('bdayReplySendBtn');
    const cancel = document.getElementById('bdayReplyCancel');
    if (cancel) cancel.onclick = () => openBirthdayInboxSheet(bdayMsgsToMe());
    if (ta) {
      ta.addEventListener('input', () => { if (cnt) cnt.textContent = `${ta.value.length} / 200`; });
      try { ta.focus(); } catch {}
    }
    if (btn && ta) btn.onclick = async () => {
      const text = ta.value.trim();
      if (!text) { showToast('답장을 입력해 주세요'); ta.focus(); return; }
      btn.disabled = true;
      btn.textContent = '보내는 중…';
      const ok = await sendBirthdayReply(orig, text);
      if (!ok) { btn.disabled = false; btn.textContent = '답장 보내기 💌'; return; }
      openBirthdayInboxSheet(bdayMsgsToMe());
    };
  });
}

function openBirthdaySendFlow(targets) {
  const list = (targets || []).filter(Boolean);
  if (!list.length) return;
  if (list.length === 1) { openBirthdayComposerSheet(list[0]); return; }
  openBirthdayPickerSheet(list);
}

function openBirthdayPickerSheet(targets) {
  const rowsHtml = targets.map(p => {
    const sentN = bdayMsgsFromMeTo(p.id).length;
    return `<button type="button" class="bday-pick-row" data-uid="${esc(p.id)}" style="display:flex;align-items:center;justify-content:space-between;gap:10px;width:100%;padding:10px 12px;border-radius:14px;border:1px solid var(--border);background:var(--card);cursor:pointer;font-family:inherit;text-align:left">
      <span style="display:inline-flex;align-items:center;gap:8px;min-width:0;flex-wrap:wrap">
        <span style="font-size:16px">🎂</span>
        ${bdayNameBadgeHtml(p.name, p.id)}
        <span style="font-size:12px;color:var(--quiet);font-weight:600">${sentN ? `보낸 메시지 ${sentN}통` : '축하 메시지 보내기'}</span>
      </span>
      <span style="font-size:15px;flex-shrink:0">💌</span>
    </button>`;
  }).join('');
  openSheet(`
    <div class="sheet-head"><h3 class="sheet-title">💌 누구에게 보낼까요?</h3><button class="icon-pill" data-close><svg class="glyph"><use href="#glyph-x"></use></svg></button></div>
    <div style="font-size:13px;color:var(--quiet);line-height:1.5;margin-bottom:10px">오늘 생일인 멤버에게 따뜻한 축하 한마디를 전해 보세요.</div>
    <div style="display:flex;flex-direction:column;gap:8px">${rowsHtml}</div>
  `, () => {
    sheet.querySelectorAll('.bday-pick-row').forEach(btn => {
      btn.onclick = () => {
        const t = targets.find(p => p.id === btn.dataset.uid);
        if (t) openBirthdayComposerSheet(t);
      };
    });
  });
}

function openBirthdayComposerSheet(toUser) {
  if (!me || !toUser) return;
  const prevSent = bdayMsgsFromMeTo(toUser.id);
  const cHex = memberColorOf(toUser.name, toUser.id);
  const prevHtml = prevSent.length
    ? `<div style="margin-bottom:2px">
        <div style="font-size:11.5px;font-weight:700;color:var(--quiet);margin-bottom:6px">보낸 메시지 ${prevSent.length}통</div>
        <div style="display:flex;flex-direction:column;gap:8px">${prevSent.map(m => {
          const replies = bdayRepliesFor(m.id);
          return `<div style="display:flex;flex-direction:column;gap:5px">
            <div style="padding:9px 11px;border-radius:12px;${memberBubbleStyle(cHex)};font-size:13px;color:var(--text);line-height:1.5;white-space:pre-wrap;word-break:break-word">${esc(m.message)}<div style="font-size:10.5px;color:var(--faint);margin-top:3px">${esc(bdayMsgTimeLabel(m.created_at))}${m.is_read ? ' · 읽음' : ' · 전송됨'}</div></div>
            ${replies.map(r => bdayReplyBubbleHtml(r)).join('')}
          </div>`;
        }).join('')}</div>
      </div>`
    : '';
  openSheet(`
    <div class="sheet-head"><h3 class="sheet-title">💌 생일 축하 메시지</h3><button class="icon-pill" data-close><svg class="glyph"><use href="#glyph-x"></use></svg></button></div>
    <div style="display:flex;align-items:center;gap:9px;padding:11px 12px;border-radius:14px;background:linear-gradient(135deg,#FFFBEB,#FEF3C7);border:1px solid #FDE68A;margin-bottom:10px">
      <span style="font-size:22px;line-height:1">🎂</span>
      <div style="min-width:0">
        <div style="font-size:14px;font-weight:800;color:#78350F">To. ${esc(toUser.name)} 님</div>
        <div style="font-size:12px;color:#92400E;line-height:1.4">오늘 생일을 맞은 친구에게 한마디 남겨 주세요</div>
      </div>
    </div>
    ${prevHtml}
    <div class="field"><label for="bdayMsgInput">축하 메시지 <span id="bdayMsgCount" style="font-weight:600;color:var(--muted);margin-left:4px">0 / 200</span></label>
      <textarea id="bdayMsgInput" maxlength="200" rows="4" placeholder="예: 생일 진심으로 축하해! 🎉"></textarea>
    </div>
    <div style="font-size:11.5px;color:var(--quiet);line-height:1.45;margin:-2px 0 2px">보낸 메시지는 ${esc(toUser.name)} 님에게만 보여요 · 오늘(생일 당일)에만 보낼 수 있어요</div>
    <div class="sheet-actions"><button class="ghost-btn" data-close type="button">취소</button><button class="primary-btn" id="bdayMsgSendBtn" type="button">축하 보내기 🎂</button></div>
  `, () => {
    const ta = document.getElementById('bdayMsgInput');
    const cnt = document.getElementById('bdayMsgCount');
    const btn = document.getElementById('bdayMsgSendBtn');
    // v199: 이 화면을 열면 생일 당사자가 보낸 답장은 읽음 처리
    const unreadReplies = bdayMsgs.filter(m => m && m.reply_to_id && m.to_user_id === me.id && m.from_user_id === toUser.id && !m.is_read);
    if (unreadReplies.length) markBdayMsgsRead(unreadReplies.map(m => m.id));
    if (ta && cnt) ta.addEventListener('input', () => { cnt.textContent = `${ta.value.length} / 200`; });
    if (btn && ta) btn.onclick = async () => {
      const text = ta.value.trim();
      if (!text) { showToast('축하 메시지를 입력해 주세요'); ta.focus(); return; }
      btn.disabled = true;
      btn.textContent = '보내는 중…';
      const ok = await sendBirthdayMessage(toUser, text);
      if (!ok) { btn.disabled = false; btn.textContent = '축하 보내기 🎂'; return; }
      closeSheet();
    };
  });
}

function checkBirthdayMessagesPopup() {
  if (!me || alertModalShowing || birthdayModalShowing || v1WelcomeShowing || bdayMsgModalShowing) return;
  if (!isTodayMyBirthday()) return;
  const backdropEl = document.getElementById('sheetBackdrop');
  if (backdropEl && backdropEl.classList.contains('open')) return;
  const received = bdayMsgsToMe();
  const unread = received.filter(m => !m.is_read);
  if (!unread.length) return;
  const sig = unread.map(m => m.id).sort().join(',');
  if (bdayPopupSig === sig) return;
  bdayPopupSig = sig;
  openBirthdayInboxSheet(received);
}

/* v199: 생일 답장이 도착하면 축하를 보낸 친구에게도 팝업으로 알린다 */
let bdayReplyPopupSig = '';
function checkBirthdayReplyPopup() {
  if (!me || alertModalShowing || birthdayModalShowing || v1WelcomeShowing || bdayMsgModalShowing) return;
  const backdropEl = document.getElementById('sheetBackdrop');
  if (backdropEl && backdropEl.classList.contains('open')) return;
  const unreadReplies = bdayUnreadRepliesToMe();
  if (!unreadReplies.length) return;
  const sig = unreadReplies.map(m => m.id).sort().join(',');
  if (bdayReplyPopupSig === sig) return;
  bdayReplyPopupSig = sig;
  openBirthdayReplyNoticeSheet(unreadReplies);
}

function openBirthdayReplyNoticeSheet(replies) {
  if (!me) return;
  const list = (replies || []).filter(m => m && m.reply_to_id && m.to_user_id === me.id)
    .sort((a, b) => Number(a.created_at) - Number(b.created_at));
  if (!list.length) return;
  bdayMsgModalShowing = true;
  const cards = list.map(r => {
    const orig = bdayMsgs.find(x => x.id === r.reply_to_id);
    return `<div style="display:flex;flex-direction:column;gap:5px">
      ${orig ? `<div style="padding:8px 10px;border-radius:10px;background:var(--fill);font-size:12px;color:var(--quiet);line-height:1.45;white-space:pre-wrap;word-break:break-word">내가 보낸 축하 · ${esc(orig.message)}</div>` : ''}
      ${bdayReplyBubbleHtml(r, false)}
    </div>`;
  }).join('');
  openSheet(`
    <div class="sheet-head"><h3 class="sheet-title" style="color:var(--accent)">💌 생일 답장이 도착했어요!</h3><button class="icon-pill" id="bdayReplyNoticeClose" data-close><svg class="glyph"><use href="#glyph-x"></use></svg></button></div>
    <div style="padding:13px 14px;border-radius:14px;background:linear-gradient(135deg,#FFF7ED,#FDF2F8);border:1px solid #FDE68A;text-align:center;margin-bottom:10px">
      <div style="font-size:26px;line-height:1;margin-bottom:6px">💌🎂</div>
      <div style="font-size:14px;font-weight:800;color:#78350F">보낸 생일 축하에 답장이 왔어요!</div>
      <div style="font-size:12px;color:#92400E;margin-top:3px;line-height:1.45">답장이 도착한 축하 메시지 <b>${list.length}통</b></div>
    </div>
    <div style="display:flex;flex-direction:column;gap:10px">${cards}</div>
    <div class="sheet-actions">
      <button class="primary-btn" id="bdayReplyNoticeAck" type="button" style="width:100%">확인했어요 💌</button>
    </div>
  `, () => {
    const finish = () => { bdayMsgModalShowing = false; closeSheet(); };
    const cl = document.getElementById('bdayReplyNoticeClose'); if (cl) cl.onclick = finish;
    const ack = document.getElementById('bdayReplyNoticeAck');
    if (ack) ack.onclick = async () => {
      ack.disabled = true;
      await markBdayMsgsRead(list.filter(r => !r.is_read).map(r => r.id));
      finish();
      showToast('생일 답장을 확인했어요 💌');
    };
  });
}

let alertModalShowing = false;
function checkPendingAlert() {
  if (!me || !me.pending_alert || alertModalShowing) return;
  const msg = String(me.pending_alert).trim();
  if (!msg) return;
  alertModalShowing = true;
  openSheet(`
    <div class="sheet-head"><h3 class="sheet-title" style="color:#DC2626">⚠️ 관리자 안내</h3></div>
    <div style="padding:14px;border-radius:12px;background:#FEF2F2;border:1px solid #FECACA;color:#991B1B;font-size:14.5px;font-weight:600;line-height:1.55;white-space:pre-wrap">${esc(msg)}</div>
    <div class="sheet-actions"><button class="primary-btn" id="ackMemberAlert" style="width:100%">확인했어요</button></div>
  `, () => {
    document.getElementById('ackMemberAlert').onclick = async () => {
      me.pending_alert = null;
      alertModalShowing = false;
      closeSheet();
      await sb.rpc('clear_my_alert');
      checkBetaEndNoticePopup();
      checkBirthdayPopup();
    };
  });
}

let v1WelcomeShowing = false;
function openV1WelcomeModal(isPreview = false) {
  if (v1WelcomeShowing) return;
  v1WelcomeShowing = true;
  if (!isPreview && me) {
    try { localStorage.setItem(`ql_v1_welcome_seen_${me.id}`, '1'); } catch {}
  }
  const row = (emoji, title, desc) => `
    <div style="display:flex;align-items:flex-start;gap:10px;padding:9px 11px;border-radius:12px;background:var(--fill)">
      <span style="font-size:18px;line-height:1.2;flex-shrink:0">${emoji}</span>
      <div style="min-width:0;flex:1">
        <div style="font-size:13px;font-weight:800;color:var(--text)">${title}</div>
        <div style="font-size:12px;color:var(--quiet);line-height:1.45;margin-top:2px">${desc}</div>
      </div>
    </div>`;
  const joinedBefore2027 = (() => {
    const raw = me && me.created_at ? String(me.created_at) : '';
    return raw ? raw.slice(0, 10) < '2027-01-01' : false;
  })();
  const welcomeSub = joinedBefore2027
    ? '테스트 기간 동안 함께 다듬어 주셔서 고마워요.<br>각 공간 특징을 한눈에 정리했어요.'
    : 'Quiet Log에 오신 걸 환영해요!<br>각 공간 특징을 한눈에 정리했어요.';
  openSheet(`
    <div class="sheet-head"><h3 class="sheet-title" style="color:var(--accent)">🎉 Quiet Log v1.0 정식 오픈${isPreview ? ' (미리보기)' : ''}</h3><button class="icon-pill" id="v1Close" data-close><svg class="glyph"><use href="#glyph-x"></use></svg></button></div>
    <div style="padding:14px;border-radius:14px;background:linear-gradient(135deg,#EEF2FF,#F5F3FF);border:1px solid #E0E7FF;margin-bottom:12px;text-align:center">
      <div style="font-size:15.5px;font-weight:800;color:#1E1B4B;margin-bottom:4px">2027년 정식 버전이 시작됐어요!</div>
      <div style="font-size:12.5px;color:#475569;line-height:1.5">${welcomeSub}</div>
    </div>
    <div style="display:flex;flex-direction:column;gap:7px">
      ${row('📅', '캘린더', '모임·여행 일정이 한눈에 뜨고, <b>내 폰 캘린더(아이폰·갤럭시·네이버)</b>에 자동 추가할 수 있어요.')}
      ${row('🙋', '모임 · 참석', '<b>참석 / 불참 / 미정</b> 여부를 버튼 한 번에 체크하고 정산·지도까지 함께 관리해요.')}
      ${row('💬', '게시판', '<b>자유 주제와 여행 토론</b>, 공개·익명·복수 선택 투표와 사진까지 편하게 올려요.')}
      ${row('⭐', '버킷리스트', '하고 싶은 것·원하는 것을 적어요. <b>하트를 가장 많이 받은 글이 맨 위</b>에 올라가요!')}
      ${row('✈️', '여행기록', '여행 모임이 끝나면 자동으로 모여요. <b>사진·후기·별점</b>을 기록하고 평균 점수만 공개돼요.')}
      ${row('📌', '공지사항', '모두가 계속 참고할 글을 모아 두는 공간이에요. (상단 이용 가이드 포함)')}
    </div>
    <div class="sheet-actions" style="margin-top:14px">
      <button class="ghost-btn" id="v1GuideBtn" type="button">📖 이용 가이드</button>
      <button class="primary-btn" id="v1StartBtn" type="button">시작하기</button>
    </div>
  `, () => {
    const done = () => { v1WelcomeShowing = false; closeSheet(); };
    document.getElementById('v1StartBtn').onclick = done;
    const cl = document.getElementById('v1Close');
    if (cl) cl.onclick = done;
    document.getElementById('v1GuideBtn').onclick = () => {
      v1WelcomeShowing = false;
      closeSheet();
      openUserGuideSheet();
    };
  });
}

function checkV1WelcomePopup() {
  if (!me || alertModalShowing || birthdayModalShowing || v1WelcomeShowing) return;
  const backdrop = document.getElementById('sheetBackdrop');
  if (backdrop && backdrop.classList.contains('open')) return;
  if (todayStr() < '2027-01-01') return;
  const seenKey = `ql_v1_welcome_seen_${me.id}`;
  try { if (localStorage.getItem(seenKey) === '1') return; } catch {}
  openV1WelcomeModal(false);
}

/* v210: 테스트 종료 및 정식 오픈 안내 팝업 — 2027-01-01 00:00 KST 이전에만, 로그인한 유저마다 1회 표시
   · 자정이 지나면 조건(Date.now() < cutoff)이 맞지 않아 자동으로 뜨지 않는다
   · 한 번 뜨면 유저별 localStorage 키(ql_beta_end_notice_v1:{userId})를 남겨 다시 뜨지 않는다 */
const BETA_END_NOTICE_CUTOFF_MS = Date.parse('2027-01-01T00:00:00+09:00');
var betaEndNoticeShowing = false;
function betaEndNoticeSeenKey() { return `ql_beta_end_notice_v1:${me.id}`; }
function openBetaEndNoticePopup() {
  if (betaEndNoticeShowing) return;
  betaEndNoticeShowing = true;
  try { localStorage.setItem(betaEndNoticeSeenKey(), '1'); } catch {}
  openSheet(`
    <div class="sheet-head"><h3 class="sheet-title">테스트 종료 및 정식 오픈 안내</h3></div>
    <p class="beta-end-lead">테스트 기간 동안 이용해 주셔서 감사합니다.<br><b>2027년 1월 1일 00:00</b>에 Quiet Log v1.0.0이 정식 오픈됩니다.</p>
    <div class="beta-end-list">
      <div class="beta-end-row">
        <span class="beta-end-tag reset">초기화 예정</span>
        <div class="beta-end-row-body">테스트 기간 작성된 게시글, 모임, 여행(사진 포함), 버킷 기록<span class="beta-end-row-sub">남길 사진이 있다면 미리 저장해 주세요.</span></div>
      </div>
      <div class="beta-end-row">
        <span class="beta-end-tag keep">유지 항목</span>
        <div class="beta-end-row-body">회원 계정, 프로필, 공지사항<span class="beta-end-row-sub">재가입 없이 기존 계정으로 로그인하시면 됩니다.</span></div>
      </div>
    </div>
    <div class="notice-rich">
      <div class="nt-callout">
        <div class="nt-callout-title">앱 재설치 권장</div>
        <div class="nt-callout-body">
          <span class="nt-callout-line"><b class="nt-strong">기존 홈 화면 아이콘 삭제 → 1월 1일 00:00 이후 다시 '홈 화면에 추가'</b></span>
          <span class="nt-callout-sub">오류 및 캐시 충돌 방지를 위해 재설치를 권장합니다.</span>
        </div>
      </div>
    </div>
    <p class="beta-end-foot">오픈 후 공지사항의 이용 가이드를 한 번 확인해 주세요.</p>
    <div class="sheet-actions"><button class="primary-btn beta-end-ok" id="betaEndNoticeOk" type="button">확인</button></div>
  `, () => {
    document.getElementById('betaEndNoticeOk').onclick = () => {
      betaEndNoticeShowing = false;
      closeSheet();
      checkBirthdayPopup();
    };
  });
}
function checkBetaEndNoticePopup() {
  if (!me || alertModalShowing || betaEndNoticeShowing || bdayMsgModalShowing) return;
  if (!(Date.now() < BETA_END_NOTICE_CUTOFF_MS)) return;
  const backdropEl = document.getElementById('sheetBackdrop');
  if (backdropEl && backdropEl.classList.contains('open')) return;
  try { if (localStorage.getItem(betaEndNoticeSeenKey()) === '1') return; } catch {}
  openBetaEndNoticePopup();
}

let birthdayModalShowing = false;
function checkBirthdayPopup() {
  if (!me || alertModalShowing || birthdayModalShowing) return;
  if (!members || !members.length) return;
  const backdropEl = document.getElementById('sheetBackdrop');
  if (backdropEl && backdropEl.classList.contains('open')) return;
  const today = todayStr();
  const mmdd = today.slice(5);
  const seenKey = `ql_bday_seen_${me.id}`;
  try {
    if (localStorage.getItem(seenKey) === today) return;
  } catch {}
  const bdayMembers = members.filter(p => String(p.birthday_mmdd || '').trim() === mmdd);
  if (!bdayMembers.length) return;
  const isMyBday = bdayMembers.some(p => p.id === me.id);
  const otherTargets = bdayMembers.filter(p => p.id !== me.id);
  const otherNames = otherTargets.map(p => p.name);
  birthdayModalShowing = true;
  try { localStorage.setItem(seenKey, today); } catch {}
  if (isMyBday) {
    const received = bdayMsgsToMe();
    const unread = received.filter(m => !m.is_read);
    if (unread.length) {
      // 도착한 생일 축하 메시지가 있으면 편지함을 먼저 띄운다
      bdayPopupSig = unread.map(m => m.id).sort().join(',');
      openBirthdayInboxSheet(received);
      return;
    }
    const alsoNote = otherNames.length
      ? `<div style="margin-top:8px;font-size:13px;color:var(--accent);font-weight:600">함께 생일인 멤버: ${esc(otherNames.join(', '))}님</div>`
      : '';
    openSheet(`
      <div class="sheet-head"><h3 class="sheet-title" style="color:var(--accent)">🎂 생일 축하해요!</h3><button class="icon-pill" id="bdayClose" data-close><svg class="glyph"><use href="#glyph-x"></use></svg></button></div>
      <div style="padding:18px 16px;border-radius:14px;background:linear-gradient(135deg,#EEF2FF,#FDF2F8);border:1px solid #E0E7FF;text-align:center">
        <div style="font-size:36px;line-height:1;margin-bottom:10px">🎉🎂✨</div>
        <div style="font-size:17px;font-weight:800;color:#1E1B4B;margin-bottom:6px">오늘은 ${esc(me.name)}님의 생일이에요!</div>
        <div style="font-size:13.5px;color:#475569;line-height:1.55">Quiet Log 멤버 모두가 진심으로 축하해요.<br>행복하고 즐거운 하루 보내세요!</div>
        ${alsoNote}
      </div>
      ${received.length ? `<button class="ghost-btn" id="bdayInboxOpenBtn" type="button" style="width:100%;margin-top:10px;justify-content:center">🎂 받은 축하 (${received.length}) 다시 보기</button>` : ''}
      ${otherTargets.length ? `<button class="ghost-btn" id="bdaySendOtherBtn" type="button" style="width:100%;margin-top:8px;justify-content:center">💌 함께 생일인 ${esc(otherNames.join(', '))}님에게도 축하 보내기</button>` : ''}
      <div class="sheet-actions"><button class="primary-btn" id="bdayAck" style="width:100%">고마워요! 🎉</button></div>
    `, () => {
      const done = () => { birthdayModalShowing = false; closeSheet(); checkBirthdayReplyPopup(); };
      document.getElementById('bdayAck').onclick = done;
      const cl = document.getElementById('bdayClose');
      if (cl) cl.onclick = done;
      const inboxBtn = document.getElementById('bdayInboxOpenBtn');
      if (inboxBtn) inboxBtn.onclick = () => { birthdayModalShowing = false; openBirthdayInboxSheet(bdayMsgsToMe()); };
      const otherBtn = document.getElementById('bdaySendOtherBtn');
      if (otherBtn) otherBtn.onclick = () => { birthdayModalShowing = false; openBirthdaySendFlow(otherTargets); };
    });
  } else {
    const namesText = otherNames.join(', ');
    const sentNotes = otherTargets.map(p => {
      const n = bdayMsgsFromMeTo(p.id).length;
      return n ? `${esc(p.name)} 님에게 ${n}통 보냄` : '';
    }).filter(Boolean);
    openSheet(`
      <div class="sheet-head"><h3 class="sheet-title">🎉 오늘은 생일이에요!</h3><button class="icon-pill" id="bdayClose" data-close><svg class="glyph"><use href="#glyph-x"></use></svg></button></div>
      <div style="padding:18px 16px;border-radius:14px;background:linear-gradient(135deg,#FFFBEB,#FEF3C7);border:1px solid #FDE68A;text-align:center">
        <div style="font-size:34px;line-height:1;margin-bottom:10px">🎂🎈</div>
        <div style="font-size:16.5px;font-weight:800;color:#78350F;margin-bottom:6px">오늘은 ${esc(namesText)}님의 생일이에요!</div>
        <div style="font-size:13.5px;color:#92400E;line-height:1.55">따뜻한 축하 한마디 건네 보는 건 어떨까요?</div>
      </div>
      ${sentNotes.length ? `<div style="margin-top:8px;font-size:12px;color:var(--accent);font-weight:700;text-align:center">✅ ${sentNotes.join(' · ')}</div>` : ''}
      <div class="sheet-actions">
        <button class="ghost-btn" id="bdayAck" type="button">확인했어요 🎂</button>
        <button class="primary-btn" id="bdaySendBtn" type="button">💌 축하 메시지 보내기</button>
      </div>
    `, () => {
      const done = () => { birthdayModalShowing = false; closeSheet(); checkBirthdayReplyPopup(); };
      document.getElementById('bdayAck').onclick = done;
      const cl = document.getElementById('bdayClose');
      if (cl) cl.onclick = done;
      const sendBtn = document.getElementById('bdaySendBtn');
      if (sendBtn) sendBtn.onclick = () => { birthdayModalShowing = false; openBirthdaySendFlow(otherTargets); };
    });
  }
}

function pendingMeetupCount() {
  if (!me || !Array.isArray(meetups)) return 0;
  return meetups.filter(m => {
    const dInfo = formatMeetupDate(m.date, m.time);
    if (dInfo && dInfo.isPast) return false;
    const rsvp = m.rsvp || {};
    return !rsvp[me.name];
  }).length;
}

function tabUnreadInfo(tab) {
  if (!me) return { hasNewPost: false, newCommentCount: 0 };
  const lastSeen = seenTabs[tab] || 0;
  const isNewPost = (it) => (it.createdAt || 0) > lastSeen && it.author_id !== me.id;
  const items = tab === 'calendar' ? meetups
    : tab === 'meetups' ? meetups
    : tab === 'trips' ? trips
    : tab === 'board' ? board.filter(p => p.tag !== '공지')
    : tab === 'bucket' ? bucket
    : tab === 'notices' ? board.filter(p => p.tag === '공지')
    : [];
  const hasNewPost = items.some(isNewPost);
  // v208: 새 댓글 개수는 탭 진입(seenTabs)이 아니라 탭 댓글 기준선·글별 읽음(commentBase·seenItems)으로 센다.
  const newCommentCount = tab === 'calendar' ? 0 : tabUnreadCommentCount(tab);
  return { hasNewPost, newCommentCount };
}

function hasNewInTab(tab) {
  const info = tabUnreadInfo(tab);
  return info.hasNewPost || info.newCommentCount > 0;
}

/* ---------- copy ---------- */
function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text).then(() => true).catch(() => false);
  return Promise.resolve(false);
}

function legacyCopy(textarea) {
  try {
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, textarea.value.length);
    return document.execCommand('copy');
  } catch { return false; }
}

function copySummary(text) {
  openSheet(`
    <div class="sheet-head"><h3 class="sheet-title">단톡방 공유용 요약</h3><button class="icon-pill" data-close><svg class="glyph"><use href="#glyph-x"></use></svg></button></div>
    <div class="field"><textarea id="copyTa" rows="4" readonly style="user-select:text;-webkit-user-select:text">${esc(text)}</textarea></div>
    <div class="sheet-actions"><button class="ghost-btn" data-close>닫기</button><button class="primary-btn" id="doCopyBtn">복사하기</button></div>
  `, () => {
    const ta = document.getElementById('copyTa');
    const btn = document.getElementById('doCopyBtn');
    if (ta) { ta.focus(); ta.select(); }
    if (btn && ta) {
      btn.onclick = async () => {
        let ok = await copyText(ta.value);
        if (!ok) ok = legacyCopy(ta);
        showToast(ok ? '복사됐어요!' : '텍스트가 선택됐어요 · 꾹 눌러 복사해 주세요');
        if (ok) closeSheet();
      };
    }
  });
}

/* ---------- shared UI builders ---------- */
function formatMeetupDate(dateStr, timeStr) {
  const days = ['일', '월', '화', '수', '목', '금', '토'];
  const parts = (dateStr || '').split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return { label: `${dateStr || ''} ${timeStr || ''}`.trim(), dday: '' };
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const diff = Math.round((d - today) / 86400000);
  const dday = diff === 0 ? 'D-DAY' : diff > 0 ? `D-${diff}` : `D+${Math.abs(diff)}`;
  const label = `${parts[1]}월 ${parts[2]}일 (${days[d.getDay()]})${timeStr ? ' · ' + timeStr : ''}`;
  return { label, dday, isPast: diff < 0, isToday: diff === 0 };
}

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function buildTabActionBtn(label, onClick, leftEl) {
  const bar = document.createElement('div');
  bar.className = 'tab-action-bar';
  if (leftEl) {
    bar.style.justifyContent = 'space-between';
    bar.style.gap = '8px';
    bar.appendChild(leftEl);
  }
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'tab-write-btn';
  btn.innerHTML = `<svg class="glyph" style="width:14px;height:14px"><use href="#glyph-plus"></use></svg><span>${esc(label)}</span>`;
  btn.onclick = onClick;
  bar.appendChild(btn);
  return bar;
}

function makeUnansweredPill(count, labelText, onClick) {
  const pill = document.createElement('button');
  pill.type = 'button';
  pill.style.cssText = 'display:inline-flex;align-items:center;gap:5px;min-height:34px;padding:0 11px;border-radius:999px;border:1.5px solid #F59E0B;background:#FEF3C7;color:#92400E;font-size:12px;font-weight:800;cursor:pointer;white-space:nowrap';
  pill.textContent = `⚠️ ${labelText} ${count}건`;
  pill.onclick = onClick;
  return pill;
}

function focusCardById(id) {
  let el = document.querySelector(`[data-item-id="${CSS.escape(String(id))}"]`);
  if (!el) {
    // v192: 카드가 다른 페이지에 있으면 그 글이 있는 페이지로 전환한 뒤 다시 초점을 맞춘다.
    const order = lastListOrder[currentTab] || [];
    const idx = order.indexOf(String(id));
    if (idx >= 0) {
      const page = Math.floor(idx / LIST_PAGE_SIZE) + 1;
      if (listPageState[currentTab] !== page) {
        listPageState[currentTab] = page;
        renderAll();
        setTimeout(() => focusCardById(id), 60);
      }
    }
    return;
  }
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  el.style.transition = 'box-shadow 0.25s ease';
  el.style.boxShadow = '0 0 0 3px #F59E0B';
  setTimeout(() => { el.style.boxShadow = ''; }, 1600);
}

function isTripPast(t) {
  const dateStr = String((t && t.date) || '').trim();
  const m = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const start = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const dm = String((t && t.duration) || '').match(/(\d+)\s*일/);
  const nights = dm ? Math.max(1, Number(dm[1])) : 1;
  const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + nights - 1);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return end < today;
}

function emptyCard(text) {
  const d = document.createElement('div');
  d.className = 'card empty-card';
  d.textContent = text;
  return d;
}

/* 삭제 확인 시트 (네이티브 confirm 금지) */
function confirmDelete(onConfirm, opts) {
  const o = opts || {};
  const req = o.requireWord || '';
  const title = o.title || '정말 삭제할까요?';
  const desc = o.desc || '삭제 후에는 되돌릴 수 없어요.';
  openSheet(`
    <div class="sheet-head"><h3 class="sheet-title">${esc(title)}</h3><button class="icon-pill" data-close><svg class="glyph"><use href="#glyph-x"></use></svg></button></div>
    <p class="item-body" style="margin-top:0">${esc(desc)}</p>
    ${req ? `<div class="field" style="margin-top:6px"><label for="delWord">확인을 위해 <b>${esc(req)}</b> 를 입력해 주세요</label><input id="delWord" type="text" placeholder="${esc(req)}" autocomplete="off"></div>` : ''}
    <div class="sheet-actions"><button class="ghost-btn" id="delCancel">취소</button><button class="primary-btn" id="delConfirm" ${req ? 'disabled style="background:#DC2626;color:#fff;opacity:.4"' : 'style="background:#DC2626;color:#fff"'}>삭제하기</button></div>
  `, () => {
    document.getElementById('delCancel').onclick = closeSheet;
    const btn = document.getElementById('delConfirm');
    const inp = document.getElementById('delWord');
    if (inp && req) {
      inp.addEventListener('input', () => {
        const ok = inp.value.trim() === req;
        btn.disabled = !ok;
        btn.style.opacity = ok ? '1' : '.4';
      });
    }
    btn.onclick = async () => {
      if (req && (!inp || inp.value.trim() !== req)) return;
      btn.disabled = true;
      await onConfirm();
      closeSheet();
    };
  });
}

/* 정산: 한 명만 체크하는 단일 토글 */
function buildSettleToggle(item, kind) {
  const s = item.settle || {};
  const done = !!s.done;
  const btn = document.createElement('button');
  btn.className = 'mini-btn' + (done ? ' green-on' : '');
  btn.textContent = done ? `💸 정산 완료 ✓${s.by ? ` (${s.by})` : ''}` : '💸 정산 전';
  btn.title = done ? '눌러서 정산 전으로 되돌리기' : '정산했으면 눌러서 체크';
  btn.onclick = async () => {
    btn.disabled = true;
    const next = done ? { done: false, by: '' } : { done: true, by: me.name };
    await patchItem(kind, item.id, { settle: next });
  };
  return btn;
}

let pickingFile = false;
let pickingFileTimer = null;
let commentBusyCount = 0;
const pendingCommentPhotos = {};
const pendingCommentDrafts = {};
const pendingCommentCompressing = {};

function startPickingFile() {
  pickingFile = true;
  if (pickingFileTimer) clearTimeout(pickingFileTimer);
  pickingFileTimer = setTimeout(() => { pickingFile = false; pickingFileTimer = null; }, 180000);
}
function endPickingFile(delayMs = 1500) {
  if (pickingFileTimer) clearTimeout(pickingFileTimer);
  pickingFileTimer = setTimeout(() => { pickingFile = false; pickingFileTimer = null; }, delayMs);
}

// v189: full spectrum from White (#FFFFFF) to Black (#111827) + legacy colors kept for existing members
const MEMBER_COLORS = [
  // Neutral spectrum (밝은 색 → 어두운 색)
  { hex: '#FFFFFF', label: '화이트' },
  { hex: '#94A3B8', label: '라이트 그레이' },
  { hex: '#475569', label: '슬레이트' },
  { hex: '#334155', label: '차콜' },
  { hex: '#111827', label: '블랙' },
  // Full color spectrum
  { hex: '#DC2626', label: '레드' },
  { hex: '#EA580C', label: '오렌지' },
  { hex: '#D97706', label: '앰버' },
  { hex: '#CA8A04', label: '골드' },
  { hex: '#65A30D', label: '라임' },
  { hex: '#059669', label: '에메랄드' },
  { hex: '#0D9488', label: '틸' },
  { hex: '#0284C7', label: '스카이' },
  { hex: '#2563EB', label: '블루' },
  { hex: '#4F46E5', label: '인디고' },
  { hex: '#7C3AED', label: '바이올렛' },
  { hex: '#9333EA', label: '퍼플' },
  { hex: '#DB2777', label: '핑크' },
  { hex: '#E11D48', label: '로즈' },
  { hex: '#92400E', label: '브라운' }
];
// v189: keep the original auto-assignment priority (legacy 12 colors, White/neutral never auto-picked first)
const AUTO_MEMBER_COLORS = ['#9333EA', '#059669', '#EA580C', '#2563EB', '#E11D48', '#D97706', '#0D9488', '#DB2777', '#65A30D', '#92400E', '#0284C7', '#4F46E5'];
function hexToRgba(hex, a) {
  const h = (hex || '').replace('#', '');
  if (h.length !== 6) return `rgba(79,70,229,${a})`;
  const n = parseInt(h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
/* v189 readability guard for White (#FFFFFF) & very light signature colors */
function memberColorLuminance(hex) {
  const h = (hex || '').replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(h)) return 0;
  const lin = [0, 2, 4].map(i => {
    const v = parseInt(h.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}
function isWhiteMemberColor(hex) {
  return (hex || '').replace('#', '').toUpperCase() === 'FFFFFF' || memberColorLuminance(hex) > 0.75;
}
// contrast with white below ~3:1 (화이트 · 라이트 그레이 · 골드) → needs dark ink or dark chip
function isLightMemberColor(hex) {
  return memberColorLuminance(hex) > 0.30;
}
function memberTextColor(hex) {
  return isLightMemberColor(hex) ? 'var(--member-ink)' : hex;
}
function memberChipColors(hex) {
  if (isWhiteMemberColor(hex)) return { bg: 'var(--member-white-bg)', fg: 'var(--member-white-fg)', border: 'var(--member-white-border)' };
  if (isLightMemberColor(hex)) return { bg: hexToRgba(hex, 0.16), fg: 'var(--member-ink)', border: hexToRgba(hex, 0.55) };
  return { bg: hexToRgba(hex, 0.14), fg: hex, border: hexToRgba(hex, 0.32) };
}
// name badge / pill: white gets a crisp dark backing chip (#334155 bg + #FFFFFF text in light mode)
function memberChipStyle(hex) {
  const c = memberChipColors(hex);
  return `background:${c.bg};border:1px solid ${c.border};color:${c.fg}`;
}
// comment bubble: visible ring instead of an invisible white-on-white tint
function memberBubbleStyle(hex) {
  if (isWhiteMemberColor(hex)) return 'background:var(--member-white-bubble-bg);border:1px solid var(--member-white-border)';
  if (isLightMemberColor(hex)) return `background:${hexToRgba(hex, 0.08)};border:1px solid ${hexToRgba(hex, 0.45)}`;
  return `background:${hexToRgba(hex, 0.06)};border:1px solid ${hexToRgba(hex, 0.22)}`;
}
function memberCardStyle(hex) {
  if (isWhiteMemberColor(hex)) return 'background:linear-gradient(135deg, var(--member-white-bubble-bg), var(--card));border:1px solid var(--member-white-border)';
  if (isLightMemberColor(hex)) return `background:linear-gradient(135deg, ${hexToRgba(hex, 0.14)}, var(--card));border:1px solid ${hexToRgba(hex, 0.5)}`;
  return `background:linear-gradient(135deg, ${hexToRgba(hex, 0.12)}, var(--card));border:1px solid ${hexToRgba(hex, 0.3)}`;
}
function memberAvatarStyle(hex) {
  if (isWhiteMemberColor(hex)) return 'background:var(--member-white-bg);color:var(--member-white-fg);border:1.5px solid var(--member-ring)';
  if (isLightMemberColor(hex)) return `background:${hexToRgba(hex, 0.16)};color:var(--member-ink);border:1.5px solid ${hexToRgba(hex, 0.55)}`;
  return `background:${hexToRgba(hex, 0.14)};color:${hex}`;
}
function memberSwatchStyle(hex, active) {
  const light = isLightMemberColor(hex);
  const white = isWhiteMemberColor(hex);
  const border = active ? '2px solid var(--text)' : white ? '1px solid #CBD5E1' : light ? `1.5px solid ${hexToRgba(hex, 0.55)}` : '2px solid transparent';
  const shadow = active ? '0 0 0 2px var(--card) inset' : 'none';
  return `width:32px;height:32px;border-radius:999px;background:${hex};color:${light ? '#334155' : '#fff'};font-size:11px;font-weight:800;display:inline-flex;align-items:center;justify-content:center;border:${border};box-shadow:${shadow}`;
}
/* v191: 대표색 20색(화이트~블랙) 피커 — ⚙️ 개인 설정에서 내 정보로 이동 */
function buildProfileColorPicker(box, opts = {}) {
  if (!box) return null;
  let pickedColor = me.color || '#9333EA';
  const drawColors = () => {
    box.innerHTML = '';
    MEMBER_COLORS.forEach(c => {
      const owner = members.find(p => p.id !== me.id && p.color === c.hex);
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.hex = c.hex;
      b.title = owner ? `${c.label} (${owner.name} 사용 중)` : c.label;
      b.setAttribute('aria-label', `대표색 ${c.label}${owner ? ` (${owner.name} 사용 중)` : ''}`);
      const active = pickedColor === c.hex;
      b.style.cssText = `${memberSwatchStyle(c.hex, active)};opacity:${owner ? '0.32' : '1'};cursor:${owner ? 'not-allowed' : 'pointer'}`;
      if (owner) b.textContent = owner.name.charAt(0);
      else if (active) b.textContent = '✓';
      b.onclick = async () => {
        if (owner) { showToast(`${owner.name} 님이 사용 중인 색이에요`); return; }
        pickedColor = c.hex;
        drawColors();
        me.color = c.hex;
        const mm = members.find(p => p.id === me.id);
        if (mm) mm.color = c.hex;
        renderAll();
        if (typeof opts.onChange === 'function') opts.onChange(c.hex);
        const { error } = await sb.from('profiles').update({ color: c.hex }).eq('id', me.id);
        if (error) { showToast('색상 저장 실패: ' + error.message); await refreshAll(true); return; }
        showToast('대표 색을 바꿨어요');
      };
      box.appendChild(b);
    });
  };
  drawColors();
  return { redraw: drawColors };
}
/* ---------- v207: 내 정보 — 프로필 사진 · 월간 보스 아바타 · 댓글 이름표 미리보기 ---------- */
/* 월간 보스 아바타 레지스트리.
   매월 새 보스가 추가될 때 이 배열에 항목 하나만 더하면 「내 정보 → 📷 프로필 사진」 팝업의
   아바타 선택 타일에 자동으로 나타난다(UI 코드 수정 0).
   항목: { id: 고유 키, name: 보스 이름, sub: 부제, url: 아바타 이미지 경로/주소 }
   ※ 본서버는 2027-01-04 v1.1.0 레이드 공개 전까지 비워 둔다(미공개 보스 누출 방지). */
const BOSS_AVATAR_REGISTRY = [];
function avatarPickerAvatarTiles() {
  return (Array.isArray(BOSS_AVATAR_REGISTRY) ? BOSS_AVATAR_REGISTRY : [])
    .filter(a => a && typeof a === 'object' && a.id && a.url)
    .map(a => ({ id: String(a.id), label: String(a.name || a.id), sub: String(a.sub || ''), url: String(a.url) }));
}
function memberAvatarUrlOf(p) {
  return (p && typeof p.avatar_url === 'string') ? p.avatar_url.trim() : '';
}
function isUploadedAvatarUrl(url) {
  return !!url && String(url).indexOf(`/storage/v1/object/public/${PHOTO_BUCKET}/`) > -1;
}
function memberAvatarHtml(p, size, colorHex) {
  const cHex = colorHex || memberColorOf(p && p.name, p && p.id) || '#4F46E5';
  const sz = Number(size) || 44;
  const url = memberAvatarUrlOf(p);
  if (url) {
    return `<img class="avatar avatar-photo" src="${esc(url)}" alt="" loading="lazy" draggable="false" style="width:${sz}px;height:${sz}px;border-radius:999px;object-fit:cover;display:inline-flex;flex-shrink:0;background:var(--fill);padding:0;border:1.5px solid var(--member-ring)">`;
  }
  return `<span class="avatar" style="width:${sz}px;height:${sz}px;font-size:${Math.max(11, Math.round(sz * 0.4))}px;${memberAvatarStyle(cHex)}">${esc((p && p.name ? p.name.charAt(0) : '?'))}</span>`;
}
/* 프로필 사진: 정사각형 256×256 중앙 크롭 JPEG (기존 사진 압축 헬퍼 재사용) */
async function compressAvatarBlob(file) {
  const src = await compressImageBlob(file, 1024, 0.85);
  const objUrl = URL.createObjectURL(src);
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('프로필 사진을 불러오지 못했어요'));
      i.src = objUrl;
    });
    const side = Math.min(img.width, img.height) || 1;
    const sx = Math.round((img.width - side) / 2);
    const sy = Math.round((img.height - side) / 2);
    const canvas = document.createElement('canvas');
    canvas.width = 256; canvas.height = 256;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#FFFFFF'; ctx.fillRect(0, 0, 256, 256);
    ctx.drawImage(img, sx, sy, side, side, 0, 0, 256, 256);
    const out = await new Promise(res => canvas.toBlob(res, 'image/jpeg', 0.82));
    if (!out) throw new Error('프로필 사진 압축에 실패했어요');
    return out;
  } finally {
    URL.revokeObjectURL(objUrl);
  }
}
async function uploadAvatarBlob(blob) {
  const path = `${me.id}/avatar-${Date.now()}.jpg`;
  const { error } = await sb.storage.from(PHOTO_BUCKET).upload(path, blob, { contentType: 'image/jpeg', cacheControl: '31536000', upsert: false });
  if (error) throw new Error('프로필 사진 업로드 실패: ' + error.message);
  const { data } = sb.storage.from(PHOTO_BUCKET).getPublicUrl(path);
  return data.publicUrl;
}
async function removeAvatarStorage(url) {
  if (!isUploadedAvatarUrl(url)) return;
  try {
    const marker = `/storage/v1/object/public/${PHOTO_BUCKET}/`;
    const idx = String(url).indexOf(marker);
    if (idx === -1) return;
    const path = decodeURIComponent(String(url).slice(idx + marker.length).split('?')[0]);
    if (path) await sb.storage.from(PHOTO_BUCKET).remove([path]);
  } catch {}
}
/* 프로필 사진 저장: url(업로드 사진 / 보스 아바타) 또는 null(기본 글자 아바타로 되돌리기) */
async function setMyAvatarUrl(url) {
  if (!me) return { ok: false };
  const oldUrl = memberAvatarUrlOf(me);
  const next = url ? String(url) : null;
  const { error } = await sb.from('profiles').update({ avatar_url: next }).eq('id', me.id);
  if (error) return { ok: false, error };
  me.avatar_url = next;
  const mm = members.find(p => p.id === me.id);
  if (mm) mm.avatar_url = next;
  if (oldUrl && oldUrl !== next) removeAvatarStorage(oldUrl);
  saveBootCache();
  return { ok: true, prev: oldUrl, next };
}
function refreshMyAvatarViews() {
  const slot = document.getElementById('meAvatarSlot');
  if (slot) slot.innerHTML = memberAvatarHtml(me, 44, me.color || '#9333EA');
  renderAll();
}
function closeAvatarPickerModal() {
  const el = document.getElementById('avatarPickerModal');
  if (el) el.remove();
}
/* 「내 정보 → 📷 프로필 사진」 팝업: 0번 타일 = 사진 업로드, 그다음 기본 아바타, 그 뒤 월간 보스 아바타(레지스트리) */
function openAvatarPickerModal() {
  if (!me) return;
  closeAvatarPickerModal();
  const curUrl = memberAvatarUrlOf(me);
  const tiles = avatarPickerAvatarTiles();
  const col = me.color || '#9333EA';
  const defaultOn = !curUrl;
  const uploadOn = !!curUrl && isUploadedAvatarUrl(curUrl) && !tiles.some(t => t.url === curUrl);
  const bossTilesHtml = tiles.map(t => {
    const on = curUrl === t.url;
    return `<button type="button" class="avpick-tile${on ? ' is-on' : ''}" data-avatar-url="${esc(t.url)}" data-avatar-id="${esc(t.id)}" aria-pressed="${on ? 'true' : 'false'}">
        <span class="avpick-orb"><img src="${esc(t.url)}" alt="" draggable="false"></span>
        <span class="avpick-label">${esc(t.label)}</span>
        ${t.sub ? `<span class="avpick-sub">${esc(t.sub)}</span>` : ''}
        ${on ? '<span class="avpick-tick" aria-hidden="true">✓</span>' : ''}
      </button>`;
  }).join('');
  const wrap = document.createElement('div');
  wrap.className = 'avpick-backdrop';
  wrap.id = 'avatarPickerModal';
  wrap.setAttribute('role', 'dialog');
  wrap.setAttribute('aria-modal', 'true');
  wrap.setAttribute('aria-label', '프로필 사진 선택');
  wrap.innerHTML = `<div class="avpick-card">
      <div class="sheet-head"><h3 class="sheet-title">프로필 사진</h3><button type="button" class="icon-pill" id="avatarPickerClose" aria-label="닫기"><svg class="glyph"><use href="#glyph-x"></use></svg></button></div>
      <div class="avpick-desc">사진을 올리거나, 아래 아바타 중 하나를 골라 보세요.</div>
      <div class="avpick-grid" id="avatarPickerGrid">
        <button type="button" class="avpick-tile avpick-upload${uploadOn ? ' is-on' : ''}" id="avatarUploadTile" aria-pressed="${uploadOn ? 'true' : 'false'}">
          <span class="avpick-orb" aria-hidden="true">📷</span>
          <span class="avpick-label" id="avatarUploadLabel">📷 사진 업로드</span>
          <span class="avpick-sub">내 사진으로 설정</span>
          ${uploadOn ? '<span class="avpick-tick" aria-hidden="true">✓</span>' : ''}
        </button>
        <button type="button" class="avpick-tile${defaultOn ? ' is-on' : ''}" id="avatarDefaultTile" data-avatar-default="1" aria-pressed="${defaultOn ? 'true' : 'false'}">
          <span class="avpick-orb">${memberAvatarHtml({ name: me.name, avatar_url: '' }, 52, col)}</span>
          <span class="avpick-label">기본 아바타</span>
          <span class="avpick-sub">글자 아바타</span>
          ${defaultOn ? '<span class="avpick-tick" aria-hidden="true">✓</span>' : ''}
        </button>
        ${bossTilesHtml}
      </div>
      <div class="avpick-note" id="avatarPickerNote">🌙 새 아바타는 매월 보스가 추가될 때마다 여기에 자동으로 열려요.</div>
      <input type="file" id="meAvatarFile" accept="image/*" style="display:none">
    </div>`;
  document.body.appendChild(wrap);
  wrap.addEventListener('click', e => { if (e.target === wrap) closeAvatarPickerModal(); });
  const closeBtn = wrap.querySelector('#avatarPickerClose');
  if (closeBtn) closeBtn.onclick = closeAvatarPickerModal;
  const fileInp = wrap.querySelector('#meAvatarFile');
  const uploadTile = wrap.querySelector('#avatarUploadTile');
  const uploadLabel = wrap.querySelector('#avatarUploadLabel');
  const setUploadBusy = (busy) => {
    if (uploadTile) uploadTile.disabled = !!busy;
    if (uploadLabel) uploadLabel.textContent = busy ? '⏳ 사진 준비 중…' : '📷 사진 업로드';
  };
  if (uploadTile && fileInp) {
    uploadTile.onclick = () => { if (!uploadTile.disabled) fileInp.click(); };
    fileInp.onchange = async () => {
      const f = (fileInp.files || [])[0];
      fileInp.value = '';
      if (!f) return;
      setUploadBusy(true);
      try {
        const blob = await compressAvatarBlob(f);
        const url = await uploadAvatarBlob(blob);
        const res = await setMyAvatarUrl(url);
        if (!res.ok) {
          removeAvatarStorage(url);
          showToast('프로필 사진 저장 실패: ' + (res.error && res.error.message ? res.error.message : ''));
          setUploadBusy(false);
          return;
        }
        refreshMyAvatarViews();
        closeAvatarPickerModal();
        showToast('프로필 사진을 등록했어요 📸');
      } catch (e) {
        showToast((e && e.message) || '프로필 사진을 처리하지 못했어요');
        setUploadBusy(false);
      }
    };
  }
  wrap.querySelectorAll('[data-avatar-url]').forEach(btn => {
    btn.onclick = async () => {
      const url = btn.getAttribute('data-avatar-url') || '';
      const res = await setMyAvatarUrl(url);
      if (!res.ok) { showToast('아바타 저장 실패: ' + (res.error && res.error.message ? res.error.message : '')); return; }
      refreshMyAvatarViews();
      closeAvatarPickerModal();
      showToast('아바타를 적용했어요');
    };
  });
  const defTile = wrap.querySelector('#avatarDefaultTile');
  if (defTile) defTile.onclick = async () => {
    const res = await setMyAvatarUrl(null);
    if (!res.ok) { showToast('기본 아바타 저장 실패: ' + (res.error && res.error.message ? res.error.message : '')); return; }
    refreshMyAvatarViews();
    closeAvatarPickerModal();
    showToast('기본 아바타로 되돌렸어요');
  };
}
function memberColorOf(authorName, authorId) {
  const m = members.find(p => (authorId && p.id === authorId) || p.name === authorName);
  if (m && m.color) return m.color;
  if ((authorId && authorId === me.id) || authorName === me.name) return '#4F46E5';
  let hash = 0;
  for (let i = 0; i < (authorName || '').length; i++) hash = (hash * 31 + authorName.charCodeAt(i)) >>> 0;
  return MEMBER_COLORS[hash % MEMBER_COLORS.length].hex;
}
function displayAuthor(authorName, authorId) {
  if (authorId) {
    const m = members.find(p => p.id === authorId);
    if (m && m.name) return m.name;
  }
  return authorName || '';
}

const expandedComments = {};

/* v206: 댓글 작성 시간 라벨 — 오늘·같은 해·다른 해 모두 항상 YYYY.MM.DD HH:MM (예: 2026.12.29 09:05) */
function formatCommentTime(ts) {
  const ms = Number(ts);
  if (!ms || !isFinite(ms)) return '';
  const d = new Date(ms);
  if (isNaN(d.getTime())) return '';
  const p2 = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}.${p2(d.getMonth() + 1)}.${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
}

function buildCommentsUI(item, kind) {
  const itemKey = `${kind}:${item.id}`;
  const MAX_COMMENT_PHOTOS = 6;
  const box = document.createElement('div');
  box.className = 'comments-box';
  const comments = item.comments || [];
  const hasOverflow = comments.length > 4;
  const isExpanded = !!expandedComments[itemKey];
  if (hasOverflow) {
    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'mini-btn';
    toggleBtn.style.cssText = 'align-self:flex-start;font-size:11.5px;padding:3px 10px;margin-bottom:2px;color:var(--muted)';
    toggleBtn.textContent = isExpanded ? '이전 댓글 접기 ▲' : `이전 댓글 ${comments.length - 4}개 더 보기 ▼`;
    toggleBtn.onclick = () => { expandedComments[itemKey] = !isExpanded; renderAll(); };
    box.appendChild(toggleBtn);
  }
  const startIdx = (hasOverflow && !isExpanded) ? comments.length - 4 : 0;
  comments.slice(startIdx).forEach((c, offset) => {
    const idx = startIdx + offset;
    const row = document.createElement('div');
    row.className = 'comment-item';
    const cName = displayAuthor(c.author, c.author_id);
    const cHex = memberColorOf(cName, c.author_id);
    row.style.cssText = 'display:flex;flex-direction:row;align-items:center;gap:6px';
    const nameBadge = document.createElement('span');
    nameBadge.className = 'comment-author';
    nameBadge.style.cssText = `flex-shrink:0;display:inline-flex;align-items:center;justify-content:center;padding:5px 9px;border-radius:10px;${memberChipStyle(cHex)};font-weight:700;font-size:12px;line-height:1.2;white-space:nowrap`;
    nameBadge.textContent = cName;
    row.appendChild(nameBadge);
    const bodyWrap = document.createElement('div');
    bodyWrap.style.cssText = 'flex:1;min-width:0;display:flex;align-items:center;gap:4px';
    const bubble = document.createElement('div');
    bubble.className = 'comment-bubble';
    bubble.style.cssText = `flex:1;min-width:0;${memberBubbleStyle(cHex)}`;
    const cPhotos = getCommentPhotos(c);
    let photosHtml = '';
    if (cPhotos.length >= 1) {
      // v184/v185: ALL comment photos (1~6장) use the same 140px square thumbnail, but the horizontal
      // swipe strip (.comment-photo-strip) is ONLY for 2+ photos — a 1-photo comment has no scroll
      // container and no tab-swipe block, so swiping over it switches tabs as expected.
      // v192: 2장 이상은 .comment-photo-wrap 안에 ‹/› 화살표와 함께 두어 PC(마우스)에서도 넘길 수 있게 한다.
      const cpImgStyle = 'flex:0 0 140px;width:140px;height:140px;border-radius:10px;object-fit:cover;scroll-snap-align:start;display:block';
      if (cPhotos.length >= 2) {
        const cpStripStyle = 'display:flex;gap:6px;overflow-x:auto;-webkit-overflow-scrolling:touch;scroll-snap-type:x mandatory;padding-bottom:2px;scrollbar-width:none;overscroll-behavior-x:contain;min-width:0';
        photosHtml = `<div class="comment-photo-wrap"><div class="comment-photo-strip" style="${cpStripStyle}">${cPhotos.map((u, pi) => `<img src="${esc(u)}" class="comment-photo-img" data-pidx="${pi}" draggable="false" style="${cpImgStyle}">`).join('')}</div><button type="button" class="comment-photo-nav prev" data-cnav="-1" aria-label="이전 사진" disabled>‹</button><button type="button" class="comment-photo-nav next" data-cnav="1" aria-label="다음 사진" disabled>›</button></div>`;
      } else {
        photosHtml = `<div class="comment-photo-single" style="margin-top:6px;min-width:0"><img src="${esc(cPhotos[0])}" class="comment-photo-img" data-pidx="0" draggable="false" style="${cpImgStyle}"></div>`;
      }
    }
    // v201: 개인 설정 '댓글 작성 시간 표시'가 켜져 있으면 기존 createdAt으로 작은 시각 라벨을 붙인다(DB 변경 없음)
    const cTimeLabel = showCommentTime ? formatCommentTime(c.createdAt) : '';
    const timeHtml = cTimeLabel ? `<span class="comment-time" style="display:block;margin-top:3px;font-size:10px;font-weight:600;line-height:1.1;letter-spacing:.01em;color:var(--quiet);opacity:.78;text-align:right;white-space:nowrap;user-select:none;-webkit-user-select:none">${esc(cTimeLabel)}</span>` : '';
    bubble.innerHTML = `${c.text ? `<span style="white-space:pre-wrap;word-break:break-word">${renderLinkedText(c.text)}</span>` : ''}${c.text ? buildYtPreviewStack(c.text, 'comment') : ''}${photosHtml}${timeHtml}`; /* v198: 댓글 줄바꿈(\n) 보존 */
    bodyWrap.appendChild(bubble);
    row.appendChild(bodyWrap);
    bubble.querySelectorAll('.comment-photo-img').forEach(img => {
      img.onclick = () => openCommentPhotoLightbox(cName, cPhotos, Number(img.dataset.pidx) || 0);
    });
    // v185: only 2~6 photo comments have .comment-photo-strip; 1-photo comments keep tab swipe working.
    // v192: 2~6장 스트립에 PC(마우스) 화살표·드래그·휠 가로 스크롤을 붙인다.
    if (cPhotos.length >= 2) bubble.querySelectorAll('.comment-photo-strip').forEach(strip => { blockTabSwipe(strip); enhanceCommentPhotoStrip(strip); });
    if (canManage(c.author, c.author_id)) {
      const openEditComment = () => {
        const origPhotos = getCommentPhotos(c);
        let keepPhotos = origPhotos.slice();
        let addPhotos = [];
        let ecCompressing = false;
        let ecSaving = false;
        const ecTotal = () => keepPhotos.length + addPhotos.length;
        const ecRemoveBtnStyle = 'position:absolute;top:-5px;right:-5px;width:20px;height:20px;border-radius:999px;background:var(--text);color:var(--card);font-size:11px;line-height:1;display:flex;align-items:center;justify-content:center;border:none;cursor:pointer;padding:0';
        const buildPhotoRowHtml = () => {
          const total = ecTotal();
          const cells = [
            ...keepPhotos.map((u, pi) => `<div style="position:relative;width:56px;height:56px;flex-shrink:0"><img src="${esc(u)}" alt="" style="width:56px;height:56px;object-fit:cover;border-radius:8px;display:block"><button type="button" data-ecrm="${pi}" aria-label="사진 빼기" style="${ecRemoveBtnStyle}">×</button></div>`),
            ...addPhotos.map((p, pi) => `<div style="position:relative;width:56px;height:56px;flex-shrink:0"><img src="${esc(p.preview)}" alt="" style="width:56px;height:56px;object-fit:cover;border-radius:8px;display:block"><button type="button" data-ecrmnew="${pi}" aria-label="사진 빼기" style="${ecRemoveBtnStyle}">×</button></div>`)
          ];
          const strip = cells.length ? `<div style="display:flex;gap:6px;overflow-x:auto;padding-bottom:2px">${cells.join('')}</div>` : '';
          const addPicker = total < MAX_COMMENT_PHOTOS ? `<label class="upload-label" style="margin-top:6px"><svg class="glyph"><use href="#glyph-image"></use></svg>사진 추가 (최대 ${MAX_COMMENT_PHOTOS}장)<input id="ecPh" type="file" accept="image/*" multiple style="display:none"></label>` : '';
          const compNote = ecCompressing ? `<span style="font-size:11.5px;color:var(--accent);font-weight:700">⏳ 사진 준비 중…</span>` : `<span style="font-size:11px;color:var(--quiet);font-weight:700">${total}/${MAX_COMMENT_PHOTOS}</span>`;
          return `<div class="field" id="ecPhotoRow"><label>첨부된 사진 <span id="ecPhotoCount">${total ? `(${total}장)` : '(없음)'}</span> ${compNote}</label>${strip}${addPicker}</div>`;
        };
        const rerenderSlot = () => {
          const slot = document.getElementById('ecPhotoSlot');
          if (slot) { slot.innerHTML = buildPhotoRowHtml(); bindPhotoRow(); }
        };
        const bindPhotoRow = () => {
          document.querySelectorAll('[data-ecrm]').forEach(btn => {
            btn.onclick = () => {
              keepPhotos.splice(Number(btn.dataset.ecrm), 1);
              rerenderSlot();
            };
          });
          document.querySelectorAll('[data-ecrmnew]').forEach(btn => {
            btn.onclick = () => {
              const removedNew = addPhotos.splice(Number(btn.dataset.ecrmnew), 1)[0];
              if (removedNew) URL.revokeObjectURL(removedNew.preview);
              rerenderSlot();
            };
          });
          const ecPh = document.getElementById('ecPh');
          if (ecPh) {
            ecPh.onchange = async () => {
              const files = Array.from(ecPh.files || []);
              ecPh.value = '';
              if (!files.length) return;
              const room = Math.max(0, MAX_COMMENT_PHOTOS - ecTotal());
              if (files.length > room) showToast(`댓글 사진은 최대 ${MAX_COMMENT_PHOTOS}장까지 첨부할 수 있어요`);
              const take = files.slice(0, room);
              if (!take.length) return;
              ecCompressing = true;
              rerenderSlot();
              try {
                for (const f of take) {
                  try {
                    const blob = await compressImageBlob(f, 720, 0.65);
                    addPhotos.push({ blob, preview: URL.createObjectURL(blob) });
                  } catch (e) {
                    showToast('사진을 처리하지 못했어요: ' + (e && e.message ? e.message : '다시 시도해 주세요'));
                  }
                }
              } finally {
                ecCompressing = false;
                rerenderSlot();
              }
            };
          }
        };
        openSheet(`
          <div class="sheet-head"><h3 class="sheet-title">댓글 수정</h3><button class="icon-pill" data-close><svg class="glyph"><use href="#glyph-x"></use></svg></button></div>
          <div class="field"><label>댓글 내용</label><textarea id="ecTxt" placeholder="댓글 내용을 입력해 주세요">${esc(c.text || '')}</textarea></div>
          <div id="ecPhotoSlot">${buildPhotoRowHtml()}</div>
          <div class="sheet-actions"><button class="ghost-btn" data-close>취소</button><button class="primary-btn" id="ecSave">저장</button></div>
        `, () => {
          bindPhotoRow();
          document.getElementById('ecSave').onclick = async () => {
            if (ecCompressing) { showToast('사진을 준비하는 중이에요. 잠시 후 다시 눌러 주세요'); return; }
            if (ecSaving) return;
            const newTxt = document.getElementById('ecTxt').value.trim();
            if (!newTxt && !keepPhotos.length && !addPhotos.length) { showToast('내용이나 사진 중 하나는 있어야 해요'); return; }
            const saveBtn = document.getElementById('ecSave');
            ecSaving = true;
            if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = addPhotos.length ? '올리는 중…' : '저장 중…'; }
            try {
              const addedUrls = [];
              for (const p of addPhotos.slice()) {
                const u = await uploadPhotoBlob(p.blob);
                if (u) addedUrls.push(u);
              }
              const finalPhotos = keepPhotos.concat(addedUrls).slice(0, MAX_COMMENT_PHOTOS);
              const next = (item.comments || []).map((cm, i) => {
                if (i !== idx) return cm;
                const updated = { ...cm, text: newTxt };
                delete updated.photo;
                delete updated.photos;
                if (finalPhotos.length) updated.photos = finalPhotos.slice();
                return updated;
              });
              const ok = await patchItem(kind, item.id, { comments: next });
              if (!ok) {
                ecSaving = false;
                if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = '저장'; }
                return;
              }
              addPhotos.forEach(p => URL.revokeObjectURL(p.preview));
              const removed = origPhotos.filter(u => !keepPhotos.includes(u));
              if (removed.length) removeStoragePhotos(removed);
              ecSaving = false;
              closeSheet(); showToast('댓글을 수정했어요');
            } catch (e) {
              ecSaving = false;
              if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = '저장'; }
              showToast(e.message || '댓글 수정에 실패했어요');
            }
          };
        });
      };
      const moreBtn = document.createElement('button');
      moreBtn.type = 'button';
      moreBtn.setAttribute('aria-label', '댓글 관리');
      moreBtn.style.cssText = 'flex-shrink:0;width:24px;height:28px;border:none;background:transparent;color:var(--quiet);font-size:16px;font-weight:700;line-height:1;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;padding:0;border-radius:8px';
      moreBtn.textContent = '⋯';
      moreBtn.onclick = () => {
        openSheet(`
          <div class="sheet-head"><h3 class="sheet-title">댓글 관리</h3><button class="icon-pill" data-close><svg class="glyph"><use href="#glyph-x"></use></svg></button></div>
          <div style="display:flex;flex-direction:column;gap:8px">
            <button type="button" class="ghost-btn" id="cmActEdit" style="width:100%;justify-content:center">✏️ 수정하기</button>
            <button type="button" class="ghost-btn" id="cmActDel" style="width:100%;justify-content:center;color:#DC2626">🗑️ 삭제하기</button>
          </div>
        `, () => {
          document.getElementById('cmActEdit').onclick = () => openEditComment();
          document.getElementById('cmActDel').onclick = () => {
            confirmDelete(async () => {
              const delPhotos = getCommentPhotos(c);
              const next = (item.comments || []).filter((_, i) => i !== idx);
              const ok = await patchItem(kind, item.id, { comments: next });
              if (ok && delPhotos.length) removeStoragePhotos(delPhotos);
            });
          };
        });
      };
      bodyWrap.appendChild(moreBtn);
    }
    box.appendChild(row);
  });
  const prevRow = document.createElement('div');
  prevRow.className = 'comment-photo-preview';
  prevRow.setAttribute('data-no-tab-swipe', '');
  prevRow.style.cssText = 'display:none;align-items:center;gap:6px;margin-top:4px;overflow-x:auto;padding-bottom:2px;min-width:0';
  blockTabSwipe(prevRow);
  const form = document.createElement('div');
  form.className = 'comment-form';
  form.innerHTML = `<label class="icon-pill" style="min-width:34px;height:34px;cursor:pointer;flex-shrink:0" title="사진 첨부 (최대 ${MAX_COMMENT_PHOTOS}장)"><svg class="glyph" style="width:16px;height:16px"><use href="#glyph-image"></use></svg><input type="file" accept="image/*" multiple style="display:none"></label><input class="comment-input" placeholder="${esc(me.name)}로 댓글 달기..."><button class="comment-send">등록</button>`;
  const fileLabel = form.querySelector('label');
  const fileInp = form.querySelector('input[type="file"]');
  const inp = form.querySelector('.comment-input');
  const sendBtn = form.querySelector('.comment-send');
  if (pendingCommentDrafts[itemKey]) inp.value = pendingCommentDrafts[itemKey];
  inp.addEventListener('input', () => { pendingCommentDrafts[itemKey] = inp.value; });
  const drawPrev = () => {
    const arr = pendingCommentPhotos[itemKey] || [];
    const comp = !!pendingCommentCompressing[itemKey];
    prevRow.innerHTML = '';
    if (comp) {
      prevRow.style.display = 'flex';
      prevRow.innerHTML = `<span style="font-size:12px;color:var(--accent)">⏳ 사진 준비 중… 잠시만 기다려 주세요</span>`;
      sendBtn.disabled = true;
      return;
    }
    sendBtn.disabled = sending;
    if (!arr.length) { prevRow.style.display = 'none'; return; }
    prevRow.style.display = 'flex';
    arr.forEach((p) => {
      const w = document.createElement('div');
      w.style.cssText = 'position:relative;width:56px;height:56px;flex-shrink:0';
      const img = document.createElement('img');
      img.src = p.preview;
      img.alt = '';
      img.style.cssText = 'width:56px;height:56px;border-radius:8px;object-fit:cover;display:block;border:1px solid var(--border)';
      const rm = document.createElement('button');
      rm.type = 'button';
      rm.textContent = '×';
      rm.setAttribute('aria-label', '첨부한 사진 빼기');
      rm.style.cssText = 'position:absolute;top:-5px;right:-5px;width:20px;height:20px;border-radius:999px;background:var(--text);color:var(--card);font-size:11px;line-height:1;display:flex;align-items:center;justify-content:center;border:none;cursor:pointer;padding:0';
      rm.onclick = () => {
        URL.revokeObjectURL(p.preview);
        const cur = pendingCommentPhotos[itemKey] || [];
        const at = cur.indexOf(p);
        if (at > -1) cur.splice(at, 1);
        if (!cur.length) delete pendingCommentPhotos[itemKey];
        drawPrev();
      };
      w.appendChild(img);
      w.appendChild(rm);
      prevRow.appendChild(w);
    });
    const cnt = document.createElement('span');
    cnt.style.cssText = 'font-size:11px;color:var(--quiet);flex-shrink:0;white-space:nowrap';
    cnt.textContent = `${arr.length}/${MAX_COMMENT_PHOTOS}`;
    prevRow.appendChild(cnt);
  };
  let sending = false;
  drawPrev();
  fileLabel.addEventListener('click', () => {
    startPickingFile();
  });
  fileInp.onchange = async () => {
    startPickingFile();
    const files = Array.from(fileInp.files || []);
    fileInp.value = '';
    if (!files.length) { endPickingFile(800); return; }
    const cur = pendingCommentPhotos[itemKey] || [];
    const room = Math.max(0, MAX_COMMENT_PHOTOS - cur.length);
    if (files.length > room) showToast(`댓글 사진은 최대 ${MAX_COMMENT_PHOTOS}장까지 첨부할 수 있어요`);
    const take = files.slice(0, room);
    if (!take.length) { endPickingFile(800); return; }
    pendingCommentPhotos[itemKey] = cur;
    pendingCommentCompressing[itemKey] = true;
    commentBusyCount++;
    drawPrev();
    try {
      for (const f of take) {
        try {
          const blob = await compressImageBlob(f, 720, 0.65);
          cur.push({ blob, preview: URL.createObjectURL(blob), url: '' });
        } catch (e) {
          showToast('사진을 처리하지 못했어요: ' + (e && e.message ? e.message : '다시 시도해 주세요'));
        }
      }
    } finally {
      if (!cur.length) delete pendingCommentPhotos[itemKey];
      delete pendingCommentCompressing[itemKey];
      commentBusyCount = Math.max(0, commentBusyCount - 1);
      drawPrev();
      endPickingFile(1200);
    }
  };
  const doSend = async () => {
    const arr = (pendingCommentPhotos[itemKey] || []).slice();
    const txt = inp.value.trim();
    if (pendingCommentCompressing[itemKey]) { showToast('사진을 준비하는 중이에요. 잠시 후 다시 눌러 주세요'); return; }
    if ((!txt && !arr.length) || sending) return;
    sending = true;
    commentBusyCount++;
    // v201: 네트워크 응답을 기다리는 동안(iOS 키보드가 내려가며) 스크롤이 움직여도
    // 등록 직전 보던 카드 위치로 되돌릴 수 있게 지금 앵커를 잡아 둔다.
    const scrollAnchor = captureScrollAnchor(item.id, { revealComments: true });
    sendBtn.disabled = true;
    sendBtn.textContent = arr.length ? '올리는 중…' : '등록 중…';
    try {
      const photoUrls = [];
      for (const p of arr) {
        let photoUrl = p.url || '';
        if (!photoUrl) {
          photoUrl = await uploadPhotoBlob(p.blob);
          p.url = photoUrl;
        }
        if (photoUrl) photoUrls.push(photoUrl);
      }
      // Always fetch latest comments from DB so concurrent commenters never overwrite each other
      let baseComments = item.comments || [];
      const { data: latestRow, error: latestErr } = await sb.from(TABLE_OF[kind]).select('comments').eq('id', item.id).maybeSingle();
      if (!latestErr && latestRow && Array.isArray(latestRow.comments)) {
        baseComments = latestRow.comments;
      }
      const next = baseComments.concat([{
        author: me.name, author_id: me.id, text: txt, createdAt: Date.now(), ...(photoUrls.length ? { photos: photoUrls } : {})
      }]);
      // Clear draft/photos BEFORE patchItem() because patchItem() triggers renderAll()
      // which immediately rebuilds the comment input from pendingCommentDrafts.
      const prevDraft = pendingCommentDrafts[itemKey];
      const prevPhotos = pendingCommentPhotos[itemKey];
      delete pendingCommentDrafts[itemKey];
      delete pendingCommentPhotos[itemKey];
      inp.value = '';
      const ok = await patchItem(kind, item.id, { comments: next }, { scrollAnchor, revealComments: true });
      if (!ok) {
        if (prevDraft !== undefined) pendingCommentDrafts[itemKey] = prevDraft;
        if (prevPhotos) pendingCommentPhotos[itemKey] = prevPhotos;
        inp.value = prevDraft || txt;
        drawPrev();
        return;
      }
      if (prevPhotos) prevPhotos.forEach(p => URL.revokeObjectURL(p.preview));
      showToast('댓글을 등록했어요');
      const commentPushText = txt || (photoUrls.length ? '사진을 남겼어요' : '새 댓글을 남겼어요');
      sendMentionPushes(txt, item.title || 'Quiet Log', kind, item.id).then((mentionedIds) => {
        sendNewCommentPush(kind, item.title || 'Quiet Log', item.id, commentPushText, mentionedIds);
      });
    } catch (e) {
      showToast(e.message || '댓글 등록에 실패했어요');
    } finally {
      sending = false;
      commentBusyCount = Math.max(0, commentBusyCount - 1);
      sendBtn.disabled = !!pendingCommentCompressing[itemKey];
      sendBtn.textContent = '등록';
    }
  };
  const send = () => {
    if (pendingCommentCompressing[itemKey]) { showToast('사진을 준비하는 중이에요. 잠시 후 다시 눌러 주세요'); return; }
    const arr = pendingCommentPhotos[itemKey] || [];
    const txt = inp.value.trim();
    if ((!txt && !arr.length) || sending) return;
    // v201: 확인 모달을 여는 순간 댓글 입력칸 포커스를 풀어 iOS 키보드를 먼저 내린다.
    // (확인 버튼을 누를 때 포커스된 입력칸이 renderAll로 사라지며 스크롤이 튀는 것을 막고,
    //  키보드가 내려가며 생기는 스크롤 변화도 보던 카드 위치로 되돌린다)
    const blurAnchor = captureScrollAnchor(item.id);
    if (document.activeElement === inp) { try { inp.blur(); } catch {} }
    restoreScrollAnchor(blurAnchor);
    const preview = txt ? `<div style="background:var(--fill);border-radius:10px;padding:10px 12px;font-size:13.5px;white-space:pre-wrap;word-break:break-word">${esc(txt)}</div>` : '';
    const photoNote = arr.length ? `<div style="font-size:12px;color:var(--muted);margin-top:6px">📎 사진 ${arr.length}장 첨부됨</div>` : '';
    openSheet(`
      <div class="sheet-head"><h3 class="sheet-title">댓글을 등록할까요?</h3><button class="icon-pill" data-close><svg class="glyph"><use href="#glyph-x"></use></svg></button></div>
      <div style="margin:6px 0 4px">${preview}${photoNote}</div>
      <div class="sheet-actions"><button class="ghost-btn" id="cmCancel">취소</button><button class="primary-btn" id="cmConfirm">등록하기</button></div>
    `, () => {
      document.getElementById('cmCancel').onclick = closeSheet;
      document.getElementById('cmConfirm').onclick = async () => {
        closeSheet();
        await doSend();
      };
    });
  };
  // @mention autocomplete bar (shows real short names only, never nicknames)
  const mentionBar = document.createElement('div');
  mentionBar.style.cssText = 'display:none;gap:6px;flex-wrap:wrap;padding:6px 4px 2px';
  const hideMentionBar = () => { mentionBar.style.display = 'none'; mentionBar.innerHTML = ''; };
  const updateMentionBar = () => {
    const val = inp.value || '';
    const caret = typeof inp.selectionStart === 'number' ? inp.selectionStart : val.length;
    const before = val.slice(0, caret);
    const qRaw = mentionQueryAtEnd(before, members);
    if (qRaw === null) { hideMentionBar(); return; }
    const q = qRaw.toLowerCase();
    const candidates = members.filter(p => {
      if (!p || !p.id || !p.name || (me && p.id === me.id)) return false;
      const sh = shortName(p.name);
      return !q || sh.toLowerCase().includes(q) || String(p.name).toLowerCase().includes(q);
    });
    if (!candidates.length) { hideMentionBar(); return; }
    mentionBar.innerHTML = '';
    candidates.forEach(p => {
      const sh = shortName(p.name);
      const col = memberColorOf(p.name, p.id);
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.style.cssText = `padding:4px 10px;border-radius:999px;${memberChipStyle(col)};font-size:12.5px;font-weight:700;cursor:pointer;white-space:nowrap`;
      chip.textContent = sh;
      chip.onmousedown = (e) => e.preventDefault();
      chip.onclick = () => {
        const after = val.slice(caret);
        const startIdx = before.lastIndexOf('@');
        const nextVal = before.slice(0, startIdx) + '@' + sh + ' ' + after.replace(/^\s+/, '');
        inp.value = nextVal;
        pendingCommentDrafts[itemKey] = nextVal;
        hideMentionBar();
        inp.focus();
        const pos = startIdx + sh.length + 2;
        try { inp.setSelectionRange(pos, pos); } catch {}
      };
      mentionBar.appendChild(chip);
    });
    mentionBar.style.display = 'flex';
  };
  inp.addEventListener('input', updateMentionBar);
  inp.addEventListener('click', updateMentionBar);
  inp.addEventListener('blur', () => setTimeout(hideMentionBar, 160));
  sendBtn.onclick = send;
  inp.addEventListener('keydown', e => { if (e.key === 'Enter') { hideMentionBar(); send(); } });
  box.appendChild(prevRow);
  box.appendChild(mentionBar);
  box.appendChild(form);
  return box;
}

function buildPhotoStrip(photos) {
  if (!photos || !photos.length) return null;
  const strip = document.createElement('div');
  strip.className = 'photo-strip';
  photos.forEach(src => {
    const img = document.createElement('img');
    img.className = 'photo-thumb';
    img.src = src;
    img.alt = '여행 사진';
    img.loading = 'lazy';
    img.onclick = () => {
      openSheet(`<div class="sheet-head"><h3 class="sheet-title">사진 보기</h3><button class="icon-pill" data-close><svg class="glyph"><use href="#glyph-x"></use></svg></button></div><img src="${esc(src)}" alt="" style="width:100%;border-radius:12px;max-height:70vh;object-fit:contain">`);
    };
    strip.appendChild(img);
  });
  return strip;
}

/* ---------- render: header / nav / notice ---------- */
function todayLocalYMD() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function isNoticeCollapsed(txt) {
  const c = loadLS('notice_collapse', null);
  if (!c || !c.collapsed) return false;
  return c.date === todayLocalYMD() && c.text === txt;
}
function setNoticeCollapsed(txt, collapsed) {
  saveLS('notice_collapse', { date: todayLocalYMD(), text: txt, collapsed: !!collapsed });
  renderNotice();
}
function renderNotice() {
  const box = document.getElementById('noticeBanner');
  const txt = (notice.text || '').trim();
  if (!txt) {
    box.hidden = true;
    box.innerHTML = '';
    return;
  }
  box.hidden = false;
  if (isNoticeCollapsed(txt)) {
    box.hidden = true;
    box.innerHTML = '';
    return;
  }
  box.style.cursor = 'default';
  box.onclick = null;
  box.innerHTML = `
    <div class="notice-text">
      <span class="notice-pill">공지</span>
      <span>${esc(txt)}</span>
    </div>
    <div style="display:flex;gap:5px;flex-shrink:0;align-items:center">
      ${isAdmin() ? `<button class="icon-pill" id="editNoticeBtn" style="min-height:28px;padding:0 9px;font-size:12px">수정</button><button class="icon-pill" id="delNoticeBtn" style="min-height:28px;padding:0 9px;font-size:12px;color:#DC2626">삭제</button>` : ''}
      <button class="icon-pill" id="foldNoticeBtn" style="min-height:28px;padding:0 8px;font-size:11.5px;color:var(--muted)">닫기</button>
    </div>
  `;
  document.getElementById('foldNoticeBtn').onclick = (e) => { e.stopPropagation(); setNoticeCollapsed(txt, true); };
  if (isAdmin()) {
    document.getElementById('editNoticeBtn').onclick = openEditNoticeSheet;
    document.getElementById('delNoticeBtn').onclick = () => {
      confirmDelete(async () => {
        notice.text = '';
        renderNotice();
        const { error } = await sb.from('workspace_settings').update({ notice_text: '' }).eq('id', 1);
        if (error) { showToast('삭제 실패: ' + error.message); await refreshAll(true); return; }
        showToast('공지를 삭제했어요');
      }, { title: '한 줄 공지를 삭제할까요?', desc: '상단에 표시된 한 줄 공지가 삭제돼요.' });
    };
  }
}

function isTripMeetup(m) {
  return !!(m && m.settle && m.settle.category === 'trip');
}

function calcDurationLabel(startStr, endStr) {
  if (!startStr || !endStr || endStr <= startStr) return '당일치기';
  const s = new Date(startStr + 'T00:00:00');
  const e = new Date(endStr + 'T00:00:00');
  const days = Math.round((e - s) / 86400000) + 1;
  if (days <= 1) return '당일치기';
  return `${days - 1}박 ${days}일`;
}

let promotingTrips = false;
async function autoPromoteEndedTrips() {
  if (promotingTrips || !me || !Array.isArray(meetups) || !meetups.length) return;
  const today = todayStr();
  const ended = meetups.filter(m => {
    if (!isTripMeetup(m)) return false;
    const end = (m.settle && /^\d{4}-\d{2}-\d{2}$/.test(m.settle.endDate || '')) ? m.settle.endDate : m.date;
    return end && /^\d{4}-\d{2}-\d{2}$/.test(end) && end < today;
  });
  if (!ended.length) return;
  promotingTrips = true;
  try {
    let moved = 0;
    for (const m of ended) {
      const tripId = `trip-from-${m.id}`;
      const alreadyExists = trips.some(t => t.id === tripId);
      if (!alreadyExists) {
        const endDate = (m.settle && m.settle.endDate) || m.date;
        const yesMembers = Object.entries(m.rsvp || {}).filter(([, st]) => st === 'yes').map(([name]) => name);
        const { error: insErr } = await sb.from('trips').insert({
          id: tripId,
          title: m.title,
          date: m.date,
          duration: calcDurationLabel(m.date, endDate),
          place: m.place || '장소 미정',
          budget: '',
          body: m.note || '',
          author_id: m.author_id || me.id,
          author_name: m.author || me.name,
          members: yesMembers,
          photos: [],
          packing: [],
          settle: { done: !!(m.settle && m.settle.done), by: (m.settle && m.settle.by) || '' },
          comments: [],
          created_at: Date.now()
        });
        if (insErr && !String(insErr.message || '').toLowerCase().includes('duplicate')) continue;
      }
      await sb.from('meetups').delete().eq('id', m.id);
      moved++;
    }
    if (moved > 0) {
      showToast(`✈️ 종료된 여행 ${moved}건을 여행기록으로 자동 이동했어요!`);
      await refreshAll(true);
    }
  } finally {
    promotingTrips = false;
  }
}

function loadSeenItems() {
  try {
    const raw = localStorage.getItem('ql_seen_items_v1');
    return raw ? JSON.parse(raw) : {};
  } catch { return {}; }
}
function saveSeenItems(map) {
  try { localStorage.setItem('ql_seen_items_v1', JSON.stringify(map)); } catch {}
}
let seenItems = loadSeenItems();

/* v208: 새 댓글 개별 읽음 — 탭을 열었다고 그 탭 댓글을 전부 읽음 처리하지 않는다.
   - commentBase[tab] : 탭별 '댓글 읽음 기준선'. 탭 진입만으로는 움직이지 않고, '댓글 모두 읽음'이나
     v208 이전 seenTabs 값에서 한 번만 이전(migration)된다. 서버에는 tab_reads 'c:<tab>' 행으로 동기화.
   - seenItems['<tab>:<itemId>'] : 화면에 실제로 보인 글의 개별 읽음 시각. 서버에는 tab_reads 'i:<tab>:<itemId>' 행으로 동기화.
   - collectorBaseline(_nc_baseline) : '댓글 모두 읽음' 기준선 — 지금처럼 가장 우선한다. */
function loadCommentBase() {
  try {
    const raw = localStorage.getItem('ql_comment_base_v1');
    const parsed = raw ? JSON.parse(raw) : null;
    return (parsed && typeof parsed === 'object') ? parsed : {};
  } catch { return {}; }
}
function saveCommentBase() {
  try { localStorage.setItem('ql_comment_base_v1', JSON.stringify(commentBase)); } catch {}
}
let commentBase = loadCommentBase();
const COMMENT_TABS = ['meetups', 'board', 'bucket', 'trips', 'notices'];
let commentReadIO = null;
let commentReadTimers = new Map();

function commentItemsForTab(tab) {
  if (tab === 'meetups') return Array.isArray(meetups) ? meetups : [];
  if (tab === 'trips') return Array.isArray(trips) ? trips : [];
  if (tab === 'bucket') return Array.isArray(bucket) ? bucket : [];
  if (tab === 'notices') return Array.isArray(board) ? board.filter(p => p && p.tag === '공지') : [];
  if (tab === 'board') return Array.isArray(board) ? board.filter(p => p && p.tag !== '공지') : [];
  return [];
}
function commentReadCutoff(tab, item) {
  if (!item) return 0;
  const itemSeen = seenItems[`${tab}:${item.id}`] || 0;
  return Math.max(collectorBaseline || 0, commentBase[tab] || 0, itemSeen);
}
function itemUnreadCommentCount(tab, item) {
  if (!me || !item || !COMMENT_TABS.includes(tab)) return 0;
  const cutoff = commentReadCutoff(tab, item);
  let n = 0;
  (item.comments || []).forEach(c => {
    if (c && (c.createdAt || 0) > cutoff && c.author_id !== me.id) n++;
  });
  return n;
}
function tabUnreadCommentCount(tab) {
  if (!me || !COMMENT_TABS.includes(tab)) return 0;
  let total = 0;
  commentItemsForTab(tab).forEach(it => { total += itemUnreadCommentCount(tab, it); });
  return total;
}

function syncTabReadRow(tabKey, lastSeen) {
  if (!me) return;
  try {
    Promise.resolve(sb.from('tab_reads').upsert({ user_id: me.id, tab: tabKey, last_seen: lastSeen }))
      .then(res => { if (res && res.error) console.warn('tab_reads upsert', tabKey, res.error); })
      .catch(err => console.warn('tab_reads upsert', tabKey, err));
  } catch (err) { console.warn('tab_reads upsert', tabKey, err); }
}

function markItemCommentsSeen(tab, itemId, ts) {
  if (!tab || !itemId) return;
  const key = `${tab}:${itemId}`;
  const at = Number(ts) || Date.now();
  if (at > (seenItems[key] || 0)) seenItems[key] = at;
  saveSeenItems(seenItems);
  syncTabReadRow(`i:${tab}:${itemId}`, seenItems[key]);
}

/* v208: 예전 버전은 탭에 들어가면 seenTabs[tab]을 '지금'으로 올려 그 탭 댓글을 전부 읽음 처리했다.
   업데이트 직후 한 번, 아직 commentBase(c:<tab>)가 없는 탭은 예전 seenTabs[tab] 값을 기준선으로 물려받아
   이미 읽었던 옛 댓글이 갑자기 '새 댓글'로 되살아나지 않게 한다. */
function ensureCommentBaselines() {
  if (!me) return;
  const seed = [];
  ALL_TABS.forEach(t => {
    if (commentBase[t]) return;
    const v = Number(seenTabs[t]) || 0;
    if (v > 0) {
      commentBase[t] = v;
      seed.push({ user_id: me.id, tab: `c:${t}`, last_seen: v });
    }
  });
  if (!seed.length) return;
  saveCommentBase();
  try {
    Promise.resolve(sb.from('tab_reads').upsert(seed))
      .then(res => { if (res && res.error) console.warn('tab_reads c: upsert', res.error); })
      .catch(err => console.warn('tab_reads c: upsert', err));
  } catch (err) { console.warn('tab_reads c: upsert', err); }
}

function disconnectCommentReadObserver() {
  if (commentReadIO) { try { commentReadIO.disconnect(); } catch {} commentReadIO = null; }
  commentReadTimers.forEach(id => clearTimeout(id));
  commentReadTimers.clear();
}

function ensureCommentUnreadBadge(card, count) {
  let badge = card.querySelector('[data-cmt-new-badge]');
  if (!badge) {
    badge = document.createElement('span');
    badge.className = 'cmt-new-badge';
    badge.dataset.cmtNewBadge = '1';
    const titleEl = card.querySelector('.item-title, .bucket-title');
    if (titleEl) titleEl.appendChild(badge);
    else card.insertBefore(badge, card.firstChild);
  }
  badge.textContent = `새 댓글 ${count > 99 ? '99+' : count}`;
  return badge;
}

function commitVisibleItemRead(tab, itemId) {
  markItemCommentsSeen(tab, itemId);
  const card = document.querySelector(`#mainArea [data-item-id="${CSS.escape(String(itemId))}"]`);
  if (card) {
    const badge = card.querySelector('[data-cmt-new-badge]');
    if (badge) badge.remove();
    if (commentReadIO) { try { commentReadIO.unobserve(card); } catch {} }
  }
  renderHeaderAndNav();
}

/* v208: 화면(뷰포트)에 실제로 보인 글 카드의 새 댓글 알림만 개별 읽음 처리한다.
   - 카드가 40% 이상 보이고 약 600ms 동안 머물렀을 때만 그 글만 읽음 처리 (안 보이는 글은 그대로 유지)
   - 탭 이동/재렌더/로그아웃 시 disconnect + 타이머 정리 → 중복 타이머·메모리 누수 0 */
function setupCommentReadObserver() {
  disconnectCommentReadObserver();
  if (!me || typeof IntersectionObserver === 'undefined') return;
  if (document.visibilityState !== 'visible') return;
  if (document.getElementById('appShell').hidden) return;
  const tab = currentTab;
  if (!COMMENT_TABS.includes(tab)) return;
  const main = document.getElementById('mainArea');
  if (!main) return;
  const byId = new Map();
  commentItemsForTab(tab).forEach(it => { if (it && it.id != null) byId.set(String(it.id), it); });
  const targets = [];
  main.querySelectorAll('[data-item-id]').forEach(card => {
    const id = String(card.dataset.itemId || '');
    if (!id) return;
    const item = byId.get(id);
    if (!item) return;
    const n = itemUnreadCommentCount(tab, item);
    if (n <= 0) return;
    ensureCommentUnreadBadge(card, n);
    targets.push(card);
  });
  if (!targets.length) return;
  const VISIBLE_RATIO = 0.4;
  const DWELL_MS = 600;
  commentReadIO = new IntersectionObserver(entries => {
    entries.forEach(entry => {
      const card = entry.target;
      const id = String(card.dataset.itemId || '');
      if (!id) return;
      const visible = entry.isIntersecting && entry.intersectionRatio >= VISIBLE_RATIO;
      if (visible) {
        if (commentReadTimers.has(id)) return;
        const t = setTimeout(() => {
          commentReadTimers.delete(id);
          if (currentTab !== tab) return;
          if (document.visibilityState !== 'visible') return;
          if (document.getElementById('sheetBackdrop').classList.contains('open')) return;
          commitVisibleItemRead(tab, id);
        }, DWELL_MS);
        commentReadTimers.set(id, t);
      } else {
        const t = commentReadTimers.get(id);
        if (t) { clearTimeout(t); commentReadTimers.delete(id); }
      }
    });
  }, { threshold: [0, 0.2, VISIBLE_RATIO, 0.5, 0.75, 1] });
  targets.forEach(card => commentReadIO.observe(card));
}

/* v208: 시트를 닫거나 화면으로 돌아왔을 때 보이는 글 기준으로 다시 관찰한다 */
function resumeCommentReadObserver() {
  try {
    if (!me || document.getElementById('appShell').hidden) return;
    setupCommentReadObserver();
  } catch {}
}

function loadCollectorBaseline() {
  try {
    const raw = Number(localStorage.getItem('ql_nc_baseline_v1') || 0);
    return raw > 0 ? raw : 0;
  } catch { return 0; }
}
let collectorBaseline = loadCollectorBaseline();
function setCollectorBaseline(ts) {
  const v = Number(ts) || 0;
  if (v <= collectorBaseline) return false;
  collectorBaseline = v;
  try { localStorage.setItem('ql_nc_baseline_v1', String(collectorBaseline)); } catch {}
  return true;
}
function markAllCollectorRead() {
  const now = Date.now();
  if (now > collectorBaseline) setCollectorBaseline(now);
  // v193: sync the read-all moment to Supabase tab_reads so PC ↔ iPhone ↔ Safari ↔ PWA stay read.
  // (Even if this row were rejected, the per-tab markTabSeen() calls below still clear those tabs on other devices.)
  try {
    if (me) {
      Promise.resolve(sb.from('tab_reads').upsert({ user_id: me.id, tab: NC_BASELINE_TAB, last_seen: collectorBaseline }))
        .then(res => { if (res && res.error) console.warn('tab_reads _nc_baseline upsert', res.error); })
        .catch(err => console.warn('tab_reads _nc_baseline upsert', err));
    }
  } catch (err) { console.warn('tab_reads _nc_baseline upsert', err); }
}

function collectUnreadComments() {
  if (!me) return [];
  const results = [];
  const sources = [
    { tab: 'meetups', list: Array.isArray(meetups) ? meetups : [] },
    { tab: 'trips', list: Array.isArray(trips) ? trips : [] },
    { tab: 'board', list: Array.isArray(board) ? board.filter(p => p.tag !== '공지') : [] },
    { tab: 'notices', list: Array.isArray(board) ? board.filter(p => p.tag === '공지') : [] },
    { tab: 'bucket', list: Array.isArray(bucket) ? bucket : [] },
  ];
  sources.forEach(({ tab, list }) => {
    list.forEach(item => {
      // v208: 탭 진입(seenTabs)이 아니라 탭 댓글 기준선(commentBase)·글별 읽음(seenItems)·모두 읽음(collectorBaseline)으로 판정
      const lastSeen = commentReadCutoff(tab, item);
      (item.comments || []).forEach(c => {
        if ((c.createdAt || 0) > lastSeen && c.author_id !== me.id) {
          results.push({ tab, item, comment: c });
        }
      });
    });
  });
  results.sort((a, b) => (b.comment.createdAt || 0) - (a.comment.createdAt || 0));
  return results;
}

function getUnansweredMeetups() {
  if (!me || !Array.isArray(meetups) || !meetups.length) return [];
  const today = todayStr();
  return meetups
    .filter(m => m && m.date && m.date >= today && !(m.rsvp && m.rsvp[me.name]))
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
}

function openNewCommentsSheet() {
  const unanswered = getUnansweredMeetups();
  const list = showNewCommentsBtn ? collectUnreadComments() : [];
  const bdayReplyList = bdayUnreadRepliesToMe(); // v199: 받은 생일 답장
  if (!unanswered.length && !list.length && !bdayReplyList.length) {
    openSheet(`
      <div class="sheet-head"><h3 class="sheet-title">💬 확인할 알림</h3><button class="icon-pill" data-close><svg class="glyph"><use href="#glyph-x"></use></svg></button></div>
      <div class="empty-card" style="padding:28px 12px">${showNewCommentsBtn ? '지금 미선택 일정이나 새 댓글이 없어요! 😊' : '지금 참석 미선택 일정이 없어요! 😊<br><span style="font-size:12px;color:var(--muted)">새 댓글도 같이 보려면 ⚙️ 개인 설정에서 켜 주세요.</span>'}</div>
      <div class="sheet-actions"><button class="primary-btn" data-close style="width:100%">닫기</button></div>
    `);
    return;
  }
  const rsvpRowsHtml = unanswered.length ? `
    <div style="font-size:11.5px;font-weight:800;color:#92400E;padding:2px 2px 0">⏳ 참석 미선택 (${unanswered.length}건)</div>
    ${unanswered.map((m, idx) => `
      <button type="button" class="nc-rsvp-row" data-ridx="${idx}" style="width:100%;text-align:left;padding:10px 12px;border-radius:12px;border:1.5px solid #FCD34D;background:#FFFBEB;cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:8px">
        <div style="min-width:0;flex:1">
          <div style="font-size:11px;font-weight:700;color:#B45309">${esc(m.date || '')}${isTripMeetup(m) ? ' · ✈️ 여행' : ''}</div>
          <div style="font-size:13.5px;font-weight:800;color:#78350F;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(m.title || '')}</div>
        </div>
        <span style="flex-shrink:0;font-size:11.5px;font-weight:800;color:#B45309">선택 →</span>
      </button>
    `).join('')}
  ` : '';
  const bdayReplyRowsHtml = bdayReplyList.length ? `
    <div style="font-size:11.5px;font-weight:800;color:var(--accent);padding:${(unanswered.length || list.length) ? '8px' : '2px'} 2px 0">💌 생일 답장 (${bdayReplyList.length}개)</div>
    ${bdayReplyList.map((r, idx) => {
      const who = displayAuthor(r.from_name, r.from_user_id);
      const cHex = memberColorOf(who, r.from_user_id);
      const dt = r.created_at ? new Date(r.created_at) : null;
      const timeStr = dt ? `${dt.getMonth() + 1}/${dt.getDate()} ${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}` : '';
      const orig = bdayMsgs.find(x => x.id === r.reply_to_id);
      return `
      <button type="button" class="nc-bday-reply-row" data-bridx="${idx}" style="width:100%;text-align:left;padding:11px 12px;border-radius:12px;border:1px solid var(--border);background:var(--card);cursor:pointer;display:flex;flex-direction:column;gap:5px">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
          <div style="display:flex;align-items:center;gap:6px;min-width:0;flex:1">
            <span class="badge" style="background:var(--accent-soft);color:var(--accent);font-size:10.5px;flex-shrink:0">생일 답장</span>
            <span style="font-size:12.5px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(orig ? orig.message : '내가 보낸 생일 축하')}</span>
          </div>
          <span style="font-size:11px;color:var(--quiet);flex-shrink:0">${esc(timeStr)}</span>
        </div>
        <div style="display:flex;align-items:flex-start;gap:6px">
          <span style="flex-shrink:0;padding:2px 7px;border-radius:8px;${memberChipStyle(cHex)};font-size:11px;font-weight:700">${esc(who)}</span>
          <span style="font-size:13px;color:var(--text);line-height:1.4;min-width:0;flex:1;word-break:break-word">${esc(r.message)}</span>
        </div>
      </button>`;
    }).join('')}
  ` : '';
  const rowsHtml = list.length ? `
    <div style="font-size:11.5px;font-weight:800;color:var(--accent);padding:${(unanswered.length || bdayReplyList.length) ? '8px' : '2px'} 2px 0">💬 새 댓글 (${list.length}개)</div>
    ${list.map((entry, idx) => {
    const { tab, item, comment } = entry;
    const cName = displayAuthor(comment.author, comment.author_id);
    const cHex = memberColorOf(cName, comment.author_id);
    const tLabel = TAB_LABELS[tab] || tab;
    const dt = comment.createdAt ? new Date(comment.createdAt) : null;
    const timeStr = dt ? `${dt.getMonth() + 1}/${dt.getDate()} ${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}` : '';
    const cPreviewPhotos = getCommentPhotos(comment);
    const preview = comment.text ? renderLinkedText(comment.text) : `<span style="color:var(--quiet)">📷 ${cPreviewPhotos.length > 1 ? `사진 ${cPreviewPhotos.length}장` : '사진 댓글'}</span>`;
    return `
      <button type="button" class="nc-row" data-idx="${idx}" style="width:100%;text-align:left;padding:11px 12px;border-radius:12px;border:1px solid var(--border);background:var(--card);cursor:pointer;display:flex;flex-direction:column;gap:5px">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
          <div style="display:flex;align-items:center;gap:6px;min-width:0;flex:1">
            <span class="badge" style="background:var(--accent-soft);color:var(--accent);font-size:10.5px;flex-shrink:0">${esc(tLabel)}</span>
            <span style="font-size:12.5px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(item.title || '')}</span>
          </div>
          <span style="font-size:11px;color:var(--quiet);flex-shrink:0">${esc(timeStr)}</span>
        </div>
        <div style="display:flex;align-items:flex-start;gap:6px">
          <span style="flex-shrink:0;padding:2px 7px;border-radius:8px;${memberChipStyle(cHex)};font-size:11px;font-weight:700">${esc(cName)}</span>
          <span style="font-size:13px;color:var(--text);line-height:1.4;min-width:0;flex:1;word-break:break-word">${preview}</span>
        </div>
      </button>
    `;
  }).join('')}
  ` : '';
  const totalCnt = unanswered.length + list.length + bdayReplyList.length;
  openSheet(`
    <div class="sheet-head"><h3 class="sheet-title">💬 확인할 알림 (${totalCnt})</h3><button class="icon-pill" data-close><svg class="glyph"><use href="#glyph-x"></use></svg></button></div>
    <div style="display:flex;flex-direction:column;gap:8px;max-height:56vh;overflow-y:auto;padding-right:2px">${rsvpRowsHtml}${bdayReplyRowsHtml}${rowsHtml}</div>
    <div class="sheet-actions">
      ${list.length ? '<button class="ghost-btn" id="ncReadAllBtn" type="button">댓글 모두 읽음</button>' : ''}
      <button class="primary-btn" data-close type="button" style="${list.length ? '' : 'width:100%'}">닫기</button>
    </div>
  `, () => {
    sheet.querySelectorAll('.nc-rsvp-row').forEach(btn => {
      btn.onclick = () => {
        const m = unanswered[Number(btn.dataset.ridx)];
        if (!m) return;
        closeSheet();
        currentTab = 'meetups';
        markTabSeen('meetups');
        pendingFocusItemId = m.id;
        renderAll();
      };
    });
    sheet.querySelectorAll('.nc-bday-reply-row').forEach(btn => {
      btn.onclick = () => {
        const r = bdayReplyList[Number(btn.dataset.bridx)];
        if (!r) return;
        closeSheet();
        const bdayPerson = members.find(p => p.id === r.from_user_id) || { id: r.from_user_id, name: displayAuthor(r.from_name, r.from_user_id) };
        openBirthdayComposerSheet(bdayPerson);
      };
    });
    sheet.querySelectorAll('.nc-row').forEach(btn => {
      btn.onclick = () => {
        const entry = list[Number(btn.dataset.idx)];
        if (!entry) return;
        closeSheet();
        markItemCommentsSeen(entry.tab, entry.item.id);
        if (entry.tab === 'notices') expandedNotices[entry.item.id] = true;
        currentTab = entry.tab;
        markTabSeen(entry.tab);
        pendingFocusItemId = entry.item.id;
        renderAll();
      };
    });
    const readAllBtn = document.getElementById('ncReadAllBtn');
    if (readAllBtn) {
      readAllBtn.onclick = () => {
        list.forEach(x => markItemCommentsSeen(x.tab, x.item.id));
        markAllCollectorRead();
        const tabs = new Set(list.map(x => x.tab));
        tabs.forEach(t => markTabSeen(t));
        closeSheet();
        renderHeaderAndNav();
        showToast('새 댓글을 모두 읽음 처리했어요 (미선택 일정은 유지돼요)');
      };
    }
  });
}

function renderHeaderAndNav() {
  document.getElementById('sideTitle').textContent = groupName;
  document.getElementById('sideSub').textContent = `멤버 ${members.length}명`;
  document.getElementById('topTitle').innerHTML = `<span class="brand-wordmark">${esc(groupName)}</span><span style="font-weight:500;color:var(--muted);margin:0 5px">·</span><span style="font-weight:600;font-size:14.5px">${esc(TAB_LABELS[currentTab])}</span>`;

  document.querySelectorAll('[data-tab]').forEach(btn => {
    const tab = btn.dataset.tab;
    btn.classList.toggle('active', tab === currentTab);
    const oldDot = btn.querySelector('.new-dot');
    if (oldDot) oldDot.remove();
    const pendingCnt = tab === 'meetups' ? pendingMeetupCount() : 0;
    if (pendingCnt > 0) {
      const badge = document.createElement('span');
      badge.className = 'new-dot';
      badge.textContent = String(pendingCnt);
      badge.style.cssText = 'min-width:16px;height:16px;padding:0 4px;border-radius:999px;background:var(--pending-badge,#D97706);color:#fff;font-size:10px;font-weight:800;line-height:16px;text-align:center;display:inline-flex;align-items:center;justify-content:center';
      btn.appendChild(badge);
    } else if (tab !== currentTab) {
      const info = tabUnreadInfo(tab);
      if (info.hasNewPost) {
        const dot = document.createElement('span');
        dot.className = 'new-dot';
        dot.textContent = 'NEW';
        btn.appendChild(dot);
      } else if (showCommentBadge && info.newCommentCount > 0) {
        const badge = document.createElement('span');
        badge.className = 'new-dot';
        badge.textContent = info.newCommentCount > 99 ? '99+' : String(info.newCommentCount);
        badge.style.cssText = 'min-width:16px;height:16px;padding:0 4px;border-radius:999px;background:var(--accent);color:#fff;font-size:10px;font-weight:800;line-height:16px;text-align:center;display:inline-flex;align-items:center;justify-content:center';
        btn.appendChild(badge);
      }
    }
  });

  const ncBtn = document.getElementById('newCommentsBtn');
  const ncCnt = document.getElementById('newCommentsCnt');
  if (ncBtn) {
    ncBtn.hidden = false;
    ncBtn.onclick = openNewCommentsSheet;
    const unreadTotal = getUnansweredMeetups().length + (showNewCommentsBtn ? collectUnreadComments().length : 0) + bdayUnreadRepliesToMe().length;
    if (ncCnt) {
      if (unreadTotal > 0) {
        ncCnt.textContent = unreadTotal > 99 ? '99+' : String(unreadTotal);
        ncCnt.hidden = false;
        ncCnt.style.display = 'inline-flex';
      } else {
        ncCnt.hidden = true;
        ncCnt.style.display = 'none';
      }
    }
  }

  const myLbl = document.getElementById('myProfileLabel');
  if (myLbl) {
    myLbl.textContent = me.name;
    const myHex = me.color || '#9333EA';
    const myBtn = myLbl.closest('button');
    if (myBtn) {
      const mc = memberChipColors(myHex);
      myBtn.style.background = mc.bg;
      myBtn.style.color = mc.fg;
      myBtn.style.borderColor = mc.border;
    }
  }

  const sideM = document.getElementById('sideMembers');
  sideM.innerHTML = '';
  members.forEach(p => {
    const el = document.createElement('div');
    el.className = 'side-member-btn' + (p.id === me.id ? ' active' : '');
    el.innerHTML = `<span style="display:flex;align-items:center;gap:8px;min-width:0">${memberAvatarHtml(p, 24, memberColorOf(p.name, p.id))}${esc(p.name)}${p.role === 'admin' ? ' <span class="badge" style="padding:1px 6px;font-size:10px">관리자</span>' : ''}</span>${p.id === me.id ? '<span class="badge blue">나</span>' : ''}`;
    // v194: 관리자 회원 삭제 버튼 제거 (실수 방지 — 삭제가 필요하면 피클에게 요청)
    sideM.appendChild(el);
  });
}

/* ---------- v192: 목록 탭 10개씩 페이지네이션 (모임·여행기록·게시판·버킷·공지) ---------- */
const LIST_PAGE_SIZE = 10;
const listPageState = { meetups: 1, trips: 1, board: 1, bucket: 1, notices: 1 };
const lastListOrder = { meetups: [], trips: [], board: [], bucket: [], notices: [] };

// ordered(현재 필터·정렬이 끝난 전체 목록)를 10개씩 잘라 이번 페이지의 items를 돌려준다.
// pendingFocusItemId(알림·딥링크·점프)가 이 목록에 있으면 그 글이 있는 페이지로 자동 전환한다.
function paginateList(tab, ordered, idOf) {
  const total = ordered.length;
  const pages = Math.max(1, Math.ceil(total / LIST_PAGE_SIZE));
  const ids = ordered.map(x => String(idOf(x)));
  lastListOrder[tab] = ids;
  if (pendingFocusItemId) {
    const fi = ids.indexOf(String(pendingFocusItemId));
    if (fi >= 0) listPageState[tab] = Math.floor(fi / LIST_PAGE_SIZE) + 1;
  }
  const page = Math.max(1, Math.min(pages, Number(listPageState[tab]) || 1));
  listPageState[tab] = page;
  const start = (page - 1) * LIST_PAGE_SIZE;
  return { page, pages, total, start, items: ordered.slice(start, start + LIST_PAGE_SIZE) };
}

function buildPageNumbers(page, pages) {
  if (pages <= 7) {
    const all = [];
    for (let i = 1; i <= pages; i++) all.push(i);
    return all;
  }
  const out = [1];
  const from = Math.max(2, page - 1);
  const to = Math.min(pages - 1, page + 1);
  if (from > 2) out.push('…');
  for (let i = from; i <= to; i++) out.push(i);
  if (to < pages - 1) out.push('…');
  out.push(pages);
  return out;
}

function scrollToPagedListTop() {
  const el = document.querySelector('#mainArea [data-list-top]');
  if (!el) return;
  const tb = document.querySelector('.topbar');
  const offset = (tb ? tb.getBoundingClientRect().height : 0) + 12;
  const y = Math.max(0, el.getBoundingClientRect().top + (window.scrollY || 0) - offset);
  try { window.scrollTo({ top: y, behavior: 'smooth' }); } catch (err) { window.scrollTo(0, y); }
}

function buildPaginationBar(tab, page, pages, total) {
  if (pages <= 1) return null;
  const nav = document.createElement('nav');
  nav.className = 'page-bar';
  nav.setAttribute('aria-label', `페이지 번호 · 전체 ${total}개를 ${LIST_PAGE_SIZE}개씩`);
  const go = (p) => {
    if (p < 1 || p > pages || p === page) return;
    listPageState[tab] = p;
    renderAll();
    scrollToPagedListTop();
  };
  const mkBtn = (label, target, opts) => {
    const o = opts || {};
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'page-btn' + (o.arrow ? ' page-arrow' : '') + (o.on ? ' on' : '');
    b.textContent = label;
    if (o.ariaLabel) b.setAttribute('aria-label', o.ariaLabel);
    if (o.on) b.setAttribute('aria-current', 'page');
    if (o.disabled) b.disabled = true;
    else b.onclick = () => go(target);
    return b;
  };
  nav.appendChild(mkBtn('‹', page - 1, { arrow: true, ariaLabel: '이전 페이지', disabled: page <= 1 }));
  buildPageNumbers(page, pages).forEach(n => {
    if (n === '…') {
      const s = document.createElement('span');
      s.className = 'page-ellipsis';
      s.textContent = '…';
      nav.appendChild(s);
    } else {
      nav.appendChild(mkBtn(String(n), n, { on: n === page }));
    }
  });
  nav.appendChild(mkBtn('›', page + 1, { arrow: true, ariaLabel: '다음 페이지', disabled: page >= pages }));
  return nav;
}

// 목록을 root에 붙이고, 2페이지 이상일 때만 하단 페이지 바를 붙인다(10개 이하면 바 숨김).
function mountPagedList(root, tab, listEl, pageInfo) {
  listEl.dataset.listTop = '1';
  root.appendChild(listEl);
  const bar = buildPaginationBar(tab, pageInfo.page, pageInfo.pages, pageInfo.total);
  if (bar) root.appendChild(bar);
}

/* ---------- render: meetups ---------- */
function renderMeetups(root) {
  const sorted = meetups.slice().sort((a, b) => {
    const aPast = formatMeetupDate(a.date, a.time).isPast;
    const bPast = formatMeetupDate(b.date, b.time).isPast;
    if (aPast !== bPast) return aPast ? 1 : -1;
    const aKey = `${a.date || ''} ${a.time || ''}`;
    const bKey = `${b.date || ''} ${b.time || ''}`;
    return aPast ? bKey.localeCompare(aKey) : aKey.localeCompare(bKey);
  });
  const unansweredMeetups = sorted.filter(m => {
    const di = formatMeetupDate(m.date, m.time);
    return !di.isPast && !(m.rsvp && m.rsvp[me.name]);
  });
  const leftPill = unansweredMeetups.length
    ? makeUnansweredPill(unansweredMeetups.length, '미선택', () => focusCardById(unansweredMeetups[0].id))
    : null;
  // v203: '새 모임 만들기' 왼쪽에 여행 모임 자동 이전 안내 (한 줄·말줄임)
  const meetupHint = document.createElement('div');
  meetupHint.className = 'tab-action-hint';
  meetupHint.textContent = '여행 모임은 일정 마무리 후 여행기록으로 자동 이전돼요';
  meetupHint.title = meetupHint.textContent;
  root.appendChild(buildTabActionBtn('새 모임 만들기', openAddMeetupSheet, meetupHint));
  if (leftPill) {
    const pillBar = document.createElement('div');
    pillBar.className = 'tab-action-bar';
    pillBar.style.cssText = 'justify-content:flex-start;gap:8px';
    pillBar.appendChild(leftPill);
    root.appendChild(pillBar);
  }
  if (!meetups.length) {
    root.appendChild(emptyCard('아직 예정된 모임이 없어요. 첫 모임을 만들어 친구들을 불러 보세요!'));
    return;
  }
  const pageInfo = paginateList('meetups', sorted, m => m.id);
  const list = document.createElement('div');
  list.className = 'grid-two';
  pageInfo.items.forEach(m => {
    const card = document.createElement('article');
    card.dataset.itemId = m.id;
    const rsvp = m.rsvp || {};
    const yesCount = members.filter(p => rsvp[p.name] === 'yes').length;
    const dInfo = formatMeetupDate(m.date, m.time);
    const rawMyStatus = rsvp[me.name] || '';
    const myStatus = rawMyStatus || (dInfo.isPast ? 'no' : '');
    const needsMyChoice = !dInfo.isPast && !rawMyStatus;
    card.className = 'card' + (dInfo.isPast ? ' past-card' : '');
    if (needsMyChoice) card.style.borderColor = '#F59E0B';
    const barCls = 'meetup-date-bar' + (dInfo.isPast ? ' past' : dInfo.isToday ? ' today' : '');

    card.innerHTML = `
      <div class="item-head">
        <div>
          <div class="${barCls}" style="white-space:nowrap">
            <svg class="glyph" style="width:15px;height:15px;flex-shrink:0"><use href="#glyph-calendar"></use></svg>
            <span style="white-space:nowrap">${esc(dInfo.label)}</span>
            ${dInfo.dday ? `<span class="meetup-dday" style="flex-shrink:0">${esc(dInfo.dday)}</span>` : ''}
          </div>
          <h3 class="item-title" style="display:flex;align-items:center;flex-wrap:wrap;gap:6px">
            <span>${esc(m.title)}</span>
            ${isTripMeetup(m)
              ? `<span class="badge" style="background:#EEF2FF;color:#4F46E5;font-weight:800;font-size:11px;padding:3px 8px;white-space:nowrap">✈️ 여행 · ${esc(calcDurationLabel(m.date, m.settle && m.settle.endDate))}</span>`
              : '<span class="badge" style="background:#FEF3C7;color:#B45309;font-weight:800;font-size:11px;padding:3px 8px;white-space:nowrap">🍻 일반 모임</span>'}
          </h3>
          <div class="item-meta">
            <span class="meta-piece"><svg class="glyph" style="width:14px;height:14px"><use href="#glyph-map-pin"></use></svg>${renderPlaceLink(m.place, '장소 미정')}</span>
            <span class="meta-piece">작성 · ${esc(displayAuthor(m.author, m.author_id))}</span>
          </div>
        </div>
        <span class="badge green">참석 ${yesCount}/${members.length}</span>
      </div>
      ${m.note ? `<p class="item-body">${renderLinkedText(m.note)}</p>${buildYtPreviewStack(m.note)}` : ''}
      ${needsMyChoice ? `<div style="display:inline-flex;align-items:center;gap:5px;align-self:flex-start;margin-bottom:6px;padding:3px 9px;border-radius:999px;background:#FEF3C7;border:1px solid #FCD34D;color:#92400E;font-size:11.5px;font-weight:700">⏳ 참석 여부를 선택해 주세요</div>` : ''}
      <div class="rsvp-row">
        <button class="rsvp-btn ${myStatus === 'yes' ? 'yes' : ''}" data-status="yes">참석</button>
        <button class="rsvp-btn ${myStatus === 'maybe' ? 'maybe' : ''}" data-status="maybe">미정</button>
        <button class="rsvp-btn ${myStatus === 'no' ? 'no' : ''}" data-status="no">불참</button>
      </div>
      <div class="attendees"></div>
    `;
    card.querySelectorAll('.rsvp-btn').forEach(btn => {
      btn.onclick = async () => {
        const next = { ...(m.rsvp || {}) };
        if (next[me.name] === btn.dataset.status) delete next[me.name]; // tap again to clear
        else next[me.name] = btn.dataset.status;
        await patchItem('meetups', m.id, { rsvp: next });
      };
    });
    const attBox = card.querySelector('.attendees');
    const names = members.length ? members.map(p => p.name) : [me.name];
    const rsvpOrder = { yes: 0, maybe: 1, '': 2, no: 3 };
    const sortedNames = names.slice().sort((a, b) => {
      const sa = rsvp[a] || (dInfo.isPast ? 'no' : '');
      const sb = rsvp[b] || (dInfo.isPast ? 'no' : '');
      return (rsvpOrder[sa] ?? 2) - (rsvpOrder[sb] ?? 2);
    });
    sortedNames.forEach(n => {
      const rawSt = rsvp[n];
      const st = rawSt || (dInfo.isPast ? 'no' : '');
      const pill = document.createElement('span');
      pill.className = 'att-pill' + (st === 'yes' ? ' yes' : st === 'maybe' ? ' maybe' : st === 'no' ? ' no' : '');
      pill.textContent = `${n} · ${st === 'yes' ? '참석' : st === 'maybe' ? '미정' : st === 'no' ? '불참' : '대기'}`;
      if (dInfo.isPast && isAdmin()) {
        pill.style.cursor = 'pointer';
        pill.title = '관리자: 눌러서 참석/불참/미정 변경';
        pill.onclick = async () => {
          const order = ['yes', 'no', 'maybe'];
          const idx = order.indexOf(st);
          const nextSt = order[(idx + 1) % order.length];
          const next = { ...(m.rsvp || {}), [n]: nextSt };
          await patchItem('meetups', m.id, { rsvp: next });
        };
      }
      attBox.appendChild(pill);
    });
    const yesNames = names.filter(n => rsvp[n] === 'yes');
    const maybeNames = names.filter(n => rsvp[n] === 'maybe');
    const tools = document.createElement('div');
    tools.className = 'card-tools';
    const copyBtn = document.createElement('button');
    copyBtn.className = 'mini-btn';
    copyBtn.textContent = '📋 카톡 복사';
    copyBtn.onclick = () => {
      const txt = `📌 [${m.title}] ${dInfo.label} · ${m.place || '장소 미정'}\n참석 ${yesNames.length}명(${yesNames.join(', ') || '없음'})${maybeNames.length ? ` / 미정 ${maybeNames.length}명(${maybeNames.join(', ')})` : ''}`;
      copySummary(txt);
    };
    tools.appendChild(copyBtn);
    tools.appendChild(buildSettleToggle(m, 'meetups'));
    if (canManage(m.author, m.author_id)) {
      const editBtn = document.createElement('button');
      editBtn.className = 'mini-btn';
      editBtn.textContent = '수정';
      editBtn.onclick = () => openEditMeetupSheet(m);
      tools.appendChild(editBtn);

      const delBtn = document.createElement('button');
      delBtn.className = 'mini-btn danger';
      delBtn.textContent = '삭제';
      delBtn.onclick = () => { confirmDelete(async () => { await deleteRow('meetups', m.id); }); };
      tools.appendChild(delBtn);
    }
    card.appendChild(tools);
    card.appendChild(buildCommentsUI(m, 'meetups'));
    list.appendChild(card);
  });
  mountPagedList(root, 'meetups', list, pageInfo);
}

/* ---------- render: calendar ---------- */
const KR_HOLIDAYS = {
  // 2026
  '2026-01-01': '신정', '2026-02-16': '설날 연휴', '2026-02-17': '설날', '2026-02-18': '설날 연휴',
  '2026-03-01': '삼일절', '2026-03-02': '대체공휴일', '2026-05-01': '노동절', '2026-05-05': '어린이날',
  '2026-05-24': '부처님오신날', '2026-05-25': '대체공휴일', '2026-06-06': '현충일', '2026-07-17': '제헌절',
  '2026-08-15': '광복절', '2026-08-17': '대체공휴일', '2026-09-24': '추석 연휴', '2026-09-25': '추석',
  '2026-09-26': '추석 연휴', '2026-10-03': '개천절', '2026-10-05': '대체공휴일', '2026-10-09': '한글날',
  '2026-12-25': '크리스마스',
  // 2027
  '2027-01-01': '신정', '2027-02-06': '설날 연휴', '2027-02-07': '설날', '2027-02-08': '설날 연휴',
  '2027-02-09': '대체공휴일(설날)', '2027-03-01': '삼일절', '2027-05-01': '노동절', '2027-05-03': '대체공휴일(노동절)',
  '2027-05-05': '어린이날', '2027-05-13': '부처님오신날', '2027-06-06': '현충일', '2027-07-17': '제헌절',
  '2027-07-19': '대체공휴일(제헌절)', '2027-08-15': '광복절', '2027-08-16': '대체공휴일(광복절)',
  '2027-09-14': '추석 연휴', '2027-09-15': '추석', '2027-09-16': '추석 연휴',
  '2027-10-03': '개천절', '2027-10-04': '대체공휴일(개천절)', '2027-10-09': '한글날', '2027-10-11': '대체공휴일(한글날)',
  '2027-12-25': '크리스마스', '2027-12-27': '대체공휴일(크리스마스)',
  // 2028
  '2028-01-01': '신정', '2028-01-26': '설날 연휴', '2028-01-27': '설날', '2028-01-28': '설날 연휴',
  '2028-03-01': '삼일절', '2028-04-12': '국회의원 선거', '2028-05-01': '노동절', '2028-05-02': '부처님오신날',
  '2028-05-05': '어린이날', '2028-06-06': '현충일', '2028-07-17': '제헌절', '2028-08-15': '광복절',
  '2028-10-02': '추석 연휴', '2028-10-03': '추석 · 개천절', '2028-10-04': '추석 연휴',
  '2028-10-05': '대체공휴일', '2028-10-09': '한글날', '2028-12-25': '크리스마스'
};

function getTripDates(t) {
  const base = (t.date || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(base)) return [];
  let days = 1;
  const m = (t.duration || '').match(/(\d+)\s*일/);
  if (m) days = Math.max(1, Math.min(14, Number(m[1])));
  const [y, mo, da] = base.split('-').map(Number);
  const out = [];
  for (let i = 0; i < days; i++) {
    const dt = new Date(y, mo - 1, da + i);
    out.push(`${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`);
  }
  return out;
}

// trips 테이블에는 종료일 컬럼이 없고 date + duration("2박 3일")만 저장하므로,
// 수정 시트에서 '돌아오는 날짜'를 채우기 위해 duration에서 종료일을 역산한다.
function calcTripEndDate(dateStr, duration) {
  const base = String(dateStr || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(base)) return '';
  const m = String(duration || '').match(/(\d+)\s*일/);
  const days = m ? Math.max(1, Math.min(60, Number(m[1]))) : 1;
  if (days <= 1) return base;
  const [y, mo, da] = base.split('-').map(Number);
  const dt = new Date(y, mo - 1, da + days - 1);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

// 모임 탭의 ✈️ 여행 일정(category: 'trip')은 출발일 date ~ 돌아오는 날 endDate 를 하루 단위로 펼친다.
function getMeetupTripDates(m) {
  const base = String((m && m.date) || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(base)) return [];
  let end = base;
  const rawEnd = String((m && m.settle && m.settle.endDate) || '').slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(rawEnd) && rawEnd >= base) end = rawEnd;
  const [y, mo, da] = base.split('-').map(Number);
  const [ey, emo, eda] = end.split('-').map(Number);
  const days = Math.max(1, Math.min(60, Math.round((new Date(ey, emo - 1, eda) - new Date(y, mo - 1, da)) / 86400000) + 1));
  const out = [];
  for (let i = 0; i < days; i++) {
    const dt = new Date(y, mo - 1, da + i);
    out.push(`${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`);
  }
  return out;
}

function renderCalendar(root) {
  const filterRow = document.createElement('div');
  filterRow.className = 'cat-chips';
  ['전체', ...members.map(p => p.name)].forEach(name => {
    const b = document.createElement('button');
    b.className = 'cat-chip' + (calMemberFilter === name ? ' on' : '');
    b.textContent = name;
    b.onclick = () => { calMemberFilter = name; renderAll(); };
    filterRow.appendChild(b);
  });
  root.appendChild(filterRow);

  const card = document.createElement('section');
  card.className = 'card';
  const firstDay = new Date(calYear, calMonth, 1).getDay();
  const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate();
  const ymPrefix = `${calYear}-${String(calMonth + 1).padStart(2, '0')}`;
  const today = todayStr();

  card.innerHTML = `
    <div class="cal-head">
      <button class="icon-pill" id="prevMon"><svg class="glyph"><use href="#glyph-chevron-left"></use></svg></button>
      <div class="cal-month">${calYear}년 ${calMonth + 1}월${calMemberFilter !== '전체' ? ` · ${esc(calMemberFilter)} 참석` : ''}</div>
      <button class="icon-pill" id="nextMon"><svg class="glyph"><use href="#glyph-chevron-right"></use></svg></button>
    </div>
    <div class="cal-grid" id="calGrid">
      ${['일', '월', '화', '수', '목', '금', '토'].map((d, i) => `<div class="cal-dow" style="${i === 0 ? 'color:#EF4444' : i === 6 ? 'color:#2563EB' : ''}">${d}</div>`).join('')}
    </div>
  `;
  const grid = card.querySelector('#calGrid');
  for (let i = 0; i < firstDay; i++) grid.appendChild(document.createElement('div'));

  const filteredMeetups = calMemberFilter === '전체'
    ? meetups
    : meetups.filter(m => m.rsvp && m.rsvp[calMemberFilter] === 'yes');
  const filteredTrips = calMemberFilter === '전체'
    ? trips
    : trips.filter(t => (t.members || []).includes(calMemberFilter));

  // ✈️ 여행(모임 탭의 여행 일정 + 여행기록)을 하루 단위 구간으로 펼쳐 같은 노란 리본으로 칠한다.
  const tripSpans = [];
  filteredMeetups.forEach(m => {
    if (!isTripMeetup(m)) return;
    const dates = getMeetupTripDates(m);
    if (!dates.length) return;
    tripSpans.push({
      key: `tm-${m.id}`, kind: 'meetup', title: m.title, place: m.place || '',
      date: dates[0], endDate: dates[dates.length - 1], dates,
      firstVisibleDate: (dates.find(x => x.startsWith(ymPrefix)) || dates[0]),
      durationLabel: calcDurationLabel(dates[0], dates[dates.length - 1])
    });
  });
  filteredTrips.forEach(t => {
    const dates = getTripDates(t);
    if (!dates.length) return;
    tripSpans.push({
      key: `tr-${t.id}`, kind: 'trip', title: t.title, place: t.place || '',
      date: dates[0], endDate: dates[dates.length - 1], dates,
      firstVisibleDate: (dates.find(x => x.startsWith(ymPrefix)) || dates[0]),
      durationLabel: t.duration || calcDurationLabel(dates[0], dates[dates.length - 1])
    });
  });
  const normalMeetups = filteredMeetups.filter(m => !isTripMeetup(m));

  const filteredBirthdays = Object.entries(memberBirthdays)
    .filter(([name, md]) => md && (calMemberFilter === '전체' || calMemberFilter === name));

  const shiftDateStr = (ymd, delta) => {
    const [yy, mm, dd] = ymd.split('-').map(Number);
    const dt = new Date(yy, mm - 1, dd + delta);
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  };

  // 날짜별 일정 정보를 먼저 모은다.
  const dayInfos = [];
  const monthEvents = [];
  for (let d = 1; d <= daysInMonth; d++) {
    const ds = `${ymPrefix}-${String(d).padStart(2, '0')}`;
    const mmdd = ds.slice(5);
    const dayMeetups = normalMeetups.filter(m => (m.date || '').slice(0, 10) === ds);
    const dayTrips = tripSpans.filter(s => s.dates.includes(ds));
    const dayBdays = filteredBirthdays.filter(([, md]) => md === mmdd).map(([name]) => name);
    const holName = KR_HOLIDAYS[ds] || '';
    if (dayMeetups.length || dayTrips.length || dayBdays.length || holName) monthEvents.push({ ds, dayMeetups, dayTrips, dayBdays, holName });
    const dow = (firstDay + d - 1) % 7;
    const weekIdx = Math.floor((firstDay + d - 1) / 7);
    dayInfos.push({ d, ds, dow, weekIdx, dayMeetups, dayTrips, dayBdays, holName });
  }

  // 연달아 있는 공휴일(예: 설날 연휴)은 하나의 칩 구간으로 묶는다.
  const holidayRuns = [];
  dayInfos.forEach(di => {
    if (!di.holName) return;
    const last = holidayRuns[holidayRuns.length - 1];
    if (last && shiftDateStr(last.dates[last.dates.length - 1], 1) === di.ds) last.dates.push(di.ds);
    else holidayRuns.push({ dates: [di.ds] });
  });

  // 주 행(일~토) 단위 레인 배치:
  // - 여러 날 이어지는 여행 리본을 먼저 (출발일 빠른 순 → 긴 순) 레인 0,1,2... 에 놓아
  //   같은 주 행의 모든 날에서 리본이 정확히 같은 레인(높이)에 오게 한다.
  // - 연휴 구간도 같은 방식으로 이어 붙이고, 마지막으로 하루짜리 칩(공휴일·당일 여행·모임)을
  //   그 날짜에서 비어 있는 가장 낮은 레인에 넣는다.
  // - 빈 레인 자리는 .cal-span 과 똑같은 높이의 스페이서로 채워 레인 k 의 세로 위치가
  //   그 주 행의 모든 칸에서 픽셀까지 같아진다.
  const numWeeks = Math.max(1, Math.ceil((firstDay + daysInMonth) / 7));
  const dayLaneHtml = new Map();
  const dayLaneUsed = new Map();
  const multiDayHolDates = new Set();
  dayInfos.forEach(di => { dayLaneHtml.set(di.ds, []); dayLaneUsed.set(di.ds, new Set()); });

  for (let w = 0; w < numWeeks; w++) {
    const weekDates = dayInfos.filter(di => di.weekIdx === w).map(di => di.ds);
    const occurrences = [];
    tripSpans.forEach(s => {
      if (s.dates.length < 2) return;
      const wd = weekDates.filter(ds => s.dates.includes(ds));
      if (!wd.length) return;
      occurrences.push({ kind: 'trip', span: s, key: s.key, weekDates: wd, order: 0, sortStart: s.date, sortLen: -s.dates.length });
    });
    holidayRuns.forEach(run => {
      const wd = weekDates.filter(ds => run.dates.includes(ds));
      if (wd.length < 2) return;
      wd.forEach(ds => multiDayHolDates.add(ds));
      occurrences.push({ kind: 'hol', key: `hol-${run.dates[0]}`, weekDates: wd, order: 1, sortStart: run.dates[0], sortLen: -run.dates.length });
    });
    occurrences.sort((a, b) => a.order - b.order
      || a.sortStart.localeCompare(b.sortStart)
      || a.sortLen - b.sortLen
      || a.key.localeCompare(b.key));

    occurrences.forEach(o => {
      let lane = 0;
      while (o.weekDates.some(ds => dayLaneUsed.get(ds).has(lane))) lane++;
      const firstDs = o.weekDates[0];
      const lastDs = o.weekDates[o.weekDates.length - 1];
      o.weekDates.forEach(ds => {
        dayLaneUsed.get(ds).add(lane);
        let html;
        if (o.kind === 'trip') {
          const s = o.span;
          const tStart = ds === firstDs;
          const tEnd = ds === lastDs;
          const tCls = `cal-span trip${tStart ? ' start' : ''}${tEnd ? ' end' : ''}${!tStart && !tEnd ? ' mid' : ''}`;
          if (ds === s.firstVisibleDate) {
            const lblCols = o.weekDates.length - o.weekDates.indexOf(ds);
            html = `<div class="${tCls} has-label" style="--lbl-cols:${lblCols}"><span class="cal-span-title">${esc(s.title)}</span></div>`;
          } else {
            html = `<div class="${tCls}"></div>`;
          }
        } else {
          const hStart = ds === firstDs;
          const hEnd = ds === lastDs;
          const hCls = `cal-span hol${hStart ? ' start' : ''}${hEnd ? ' end' : ''}${!hStart && !hEnd ? ' mid' : ''}`;
          html = `<div class="${hCls}">${ds === firstDs ? esc(KR_HOLIDAYS[ds] || '') : ''}</div>`;
        }
        dayLaneHtml.get(ds)[lane] = html;
      });
    });
  }

  // 하루짜리 칩(단일 공휴일 · 당일 여행 · 일반 모임)은 그 날짜에서 비어 있는 가장 낮은 레인에 넣는다.
  dayInfos.forEach(di => {
    const ds = di.ds;
    const used = dayLaneUsed.get(ds);
    const slots = dayLaneHtml.get(ds);
    const singles = [];
    if (di.holName && !multiDayHolDates.has(ds)) {
      singles.push(`<div class="cal-span hol start end">${esc(di.holName)}</div>`);
    }
    tripSpans.forEach(s => {
      if (s.dates.length !== 1 || s.dates[0] !== ds) return;
      singles.push(`<div class="cal-span trip start end">${esc(s.title)}</div>`);
    });
    di.dayMeetups.forEach(m => {
      singles.push(`<div class="cal-span meetup">${esc(m.title)}</div>`);
    });
    singles.forEach(html => {
      let lane = 0;
      while (used.has(lane)) lane++;
      used.add(lane);
      slots[lane] = html;
    });
  });

  dayInfos.forEach(di => {
    const { d, ds, dow, dayMeetups, dayTrips, dayBdays, holName } = di;
    const dayColor = (holName || dow === 0) ? 'color:#EF4444' : dow === 6 ? 'color:#2563EB' : '';
    const cell = document.createElement('div');
    cell.className = 'cal-cell'
      + ((dayMeetups.length || dayTrips.length) ? ' has-event' : '')
      + (dayBdays.length ? ' birthday' : '')
      + (ds === today ? ' today' : '');

    const slots = dayLaneHtml.get(ds);
    let maxLane = -1;
    for (let k = slots.length - 1; k >= 0; k--) { if (slots[k] !== undefined) { maxLane = k; break; } }
    let lanesHtml = '';
    for (let k = 0; k <= maxLane; k++) {
      lanesHtml += slots[k] !== undefined ? slots[k] : '<span class="cal-span-spacer" aria-hidden="true"></span>';
    }

    cell.innerHTML = `<span class="cal-day"${dayColor ? ` style="${dayColor}"` : ''}><span class="cal-day-num">${d}</span>${dayBdays.length ? ' <span class="cal-bday">🎂</span>' : ''}</span>${lanesHtml}`;
    cell.style.cursor = 'pointer';
    cell.onclick = () => {
      let target = null;
      const isTripDay = dayTrips.length > 0;
      if (isTripDay) {
        const keys = dayTrips.map(s => s.key);
        target = Array.from(root.querySelectorAll('[data-ev-id]')).find(el => keys.includes(el.dataset.evId)) || null;
      }
      if (!target) target = root.querySelector(`[data-ev-date="${ds}"]`);
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        target.style.transition = 'box-shadow 0.25s ease';
        target.style.boxShadow = `0 0 0 2px ${isTripDay ? 'var(--amber)' : 'var(--accent)'}`;
        setTimeout(() => { target.style.boxShadow = ''; }, 1100);
      } else {
        openAddMeetupSheet(ds);
      }
    };
    grid.appendChild(cell);
  });
  root.appendChild(card);

  card.querySelector('#prevMon').onclick = () => { calMonth--; if (calMonth < 0) { calMonth = 11; calYear--; } renderAll(); };
  card.querySelector('#nextMon').onclick = () => { calMonth++; if (calMonth > 11) { calMonth = 0; calYear++; } renderAll(); };

  const todayYmd = todayLocalYMD();
  const upcomingPool = [];
  meetups.forEach(m => {
    if (!m.date) return;
    if (calMemberFilter !== '전체' && (m.rsvp || {})[calMemberFilter] !== 'yes') return;
    const dates = isTripMeetup(m) ? getMeetupTripDates(m) : [(m.date || '').slice(0, 10)];
    if (!dates.length) return;
    const start = dates[0], end = dates[dates.length - 1];
    if (end < todayYmd) return;
    // 오늘이 여행 기간 안이면 출발일이 지났어도 오늘 기준으로 '진행 중' 일정이 된다.
    const active = start <= todayYmd && todayYmd <= end;
    const effDate = active ? todayYmd : start;
    const mDuration = isTripMeetup(m) ? calcDurationLabel(m.date, m.settle && m.settle.endDate) : '';
    upcomingPool.push({
      key: isTripMeetup(m) ? `tm-${m.id}` : `mm-${m.id}`,
      kind: 'meetup', date: start, endDate: end, effDate, active,
      title: m.title,
      sub: isTripMeetup(m) ? `${m.date} · ${mDuration}${m.place ? ' · ' + m.place : ''}` : `${m.date} ${m.time || ''}${m.place ? ' · ' + m.place : ''}`,
      tab: 'meetups'
    });
  });
  trips.forEach(t => {
    if (!t.date) return;
    if (calMemberFilter !== '전체' && !(t.members || []).includes(calMemberFilter)) return;
    const dates = getTripDates(t);
    if (!dates.length) return;
    const start = dates[0], end = dates[dates.length - 1];
    if (end < todayYmd) return;
    const active = start <= todayYmd && todayYmd <= end;
    const effDate = active ? todayYmd : start;
    upcomingPool.push({
      key: `tr-${t.id}`,
      kind: 'trip', date: start, endDate: end, effDate, active,
      title: t.title,
      sub: `${t.date} · ${t.duration || '당일'}${t.place ? ' · ' + t.place : ''}`,
      tab: 'trips'
    });
  });
  upcomingPool.sort((a, b) => a.effDate.localeCompare(b.effDate) || a.date.localeCompare(b.date) || String(a.title).localeCompare(String(b.title)));
  // 가장 가까운 날짜(오늘 진행 중인 여행은 오늘)와 그 날짜에 걸린 모든 일정을 함께 대표로 표시한다.
  const nearestDate = upcomingPool.length ? upcomingPool[0].effDate : null;
  const nearestDiffDays = nearestDate ? Math.round((new Date(nearestDate + 'T00:00:00') - new Date(todayYmd + 'T00:00:00')) / 86400000) : 0;
  const pinnedPool = nearestDate ? upcomingPool.filter(p => p.effDate === nearestDate) : [];
  const pinnedKeys = new Set(pinnedPool.map(p => p.key));
  const nearestInCurrentMonth = !!(nearestDate && nearestDate.startsWith(ymPrefix));
  if (pinnedPool.length && !nearestInCurrentMonth) {
    pinnedPool.forEach(item => {
      const isToday = nearestDiffDays === 0;
      const spot = document.createElement('div');
      spot.className = 'card';
      spot.dataset.evId = item.key;
      spot.style.cssText = 'border:2px solid var(--accent);background:var(--accent-soft);padding:12px 14px;cursor:pointer;display:flex;flex-direction:column;gap:4px';
      spot.innerHTML = `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
          <span style="font-size:12px;font-weight:800;color:var(--accent)">${isToday ? '📍 오늘 일정' : '⏳ 다음 일정'}</span>
          <span class="badge" style="background:${isToday ? '#16A34A' : 'var(--accent)'};color:#fff;font-weight:800">${isToday ? 'D-DAY' : `D-${nearestDiffDays}`}</span>
        </div>
        <div style="font-size:15px;font-weight:700;color:var(--text)">${esc(item.title)}</div>
        <div style="font-size:12.5px;color:var(--muted)">${esc(item.sub)}</div>
      `;
      spot.onclick = () => { switchTab(item.tab); };
      root.appendChild(spot);
    });
  }

  if (monthEvents.length) {
    const evList = document.createElement('div');
    evList.className = 'stack';
    const seenTripKeys = new Set();
    const pinnedCards = [];
    const upcomingEvents = monthEvents.filter(ev => ev.ds >= todayYmd).sort((a, b) => a.ds.localeCompare(b.ds));
    const pastEvents = monthEvents.filter(ev => ev.ds < todayYmd).sort((a, b) => b.ds.localeCompare(a.ds));
    const orderedEvents = [...upcomingEvents, ...pastEvents];
    const renderNearestTag = (diffDays) => {
      const isToday = diffDays === 0;
      return `<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px">
        <span style="font-size:11.5px;font-weight:800;color:var(--accent)">${isToday ? '📍 오늘 일정' : '⏳ 다음 일정'}</span>
        <span class="badge" style="background:${isToday ? '#16A34A' : 'var(--accent)'};color:#fff;font-weight:800">${isToday ? 'D-DAY' : `D-${diffDays}`}</span>
      </div>`;
    };
    orderedEvents.forEach(ev => {
      const isPastDay = ev.ds < todayYmd;
      if (ev.holName) {
        const c = document.createElement('div');
        c.className = 'card';
        c.dataset.evDate = ev.ds;
        c.style.cssText = `padding:10px 14px${isPastDay ? ';opacity:0.7' : ''}`;
        c.innerHTML = `<div class="item-head"><div><h3 class="item-title" style="color:#EF4444;font-size:14px">🗓️ ${esc(ev.holName)}</h3><div class="item-meta"><span>${esc(ev.ds)}</span></div></div><span class="badge" style="background:#FEE2E2;color:#DC2626">공휴일</span></div>`;
        evList.appendChild(c);
      }
      (ev.dayBdays || []).forEach(name => {
        const bmem = members.find(p => p.name === name);
        const isTodayCard = ev.ds === todayYmd;
        const c = document.createElement('div');
        c.className = 'card';
        c.dataset.evDate = ev.ds;
        if (isPastDay) c.style.opacity = '0.7';
        let bdayAction = '';
        if (isTodayCard && bmem) {
          if (bmem.id === me.id) {
            bdayAction = `<button type="button" class="mini-btn" data-bday-inbox="${esc(bmem.id)}" style="align-self:flex-start">🎂 받은 축하 (${bdayMsgsToMe().length})</button>`;
          } else {
            const sentN = bdayMsgsFromMeTo(bmem.id).length;
            const newReplyN = bdayMsgs.filter(m => m && m.reply_to_id && m.from_user_id === bmem.id && m.to_user_id === me.id && !m.is_read).length;
            bdayAction = `<button type="button" class="mini-btn" data-bday-send="${esc(bmem.id)}" style="align-self:flex-start${sentN ? ';background:var(--fill);color:var(--quiet)' : ';background:var(--accent-soft);color:var(--accent);border-color:var(--accent)'}">${sentN ? `💌 보낸 메시지 있음 (${sentN}) · 더 보내기${newReplyN ? ` · 새 답장 ${newReplyN}` : ''}` : '💌 축하 메시지 보내기'}</button>`;
          }
        }
        c.innerHTML = `<div class="item-head"><div><h3 class="item-title">🎂 ${esc(name)} 님 생일</h3><div class="item-meta"><span>${esc(ev.ds)}</span><span>매년 함께 축하해요 🎉</span></div></div><span class="badge pink">생일</span></div>${bdayAction ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:2px">${bdayAction}</div>` : ''}`;
        const inboxBtn = c.querySelector('[data-bday-inbox]');
        if (inboxBtn) inboxBtn.onclick = (e) => { e.stopPropagation(); openBirthdayInboxSheet(bdayMsgsToMe()); };
        const sendBtn = c.querySelector('[data-bday-send]');
        if (sendBtn) sendBtn.onclick = (e) => { e.stopPropagation(); openBirthdaySendFlow([bmem]); };
        evList.appendChild(c);
      });
      ev.dayMeetups.forEach(m => {
        const isNearestCard = pinnedKeys.has(`mm-${m.id}`);
        const c = document.createElement('div');
        c.className = 'card';
        c.dataset.evDate = ev.ds;
        c.style.cursor = 'pointer';
        if (isNearestCard) {
          c.style.cssText += ';border:2px solid var(--accent);background:var(--accent-soft)';
        } else if (isPastDay) {
          c.style.opacity = '0.75';
        }
        const badgeHtml = isPastDay
          ? '<span class="badge" style="background:var(--fill);color:var(--muted)">지난 모임</span>'
          : (isTripMeetup(m)
            ? `<span class="badge" style="background:#EEF2FF;color:#4F46E5;font-weight:800">✈️ 여행 · ${esc(calcDurationLabel(m.date, m.settle && m.settle.endDate))}</span>`
            : '<span class="badge blue">예정 모임</span>');
        c.innerHTML = `${isNearestCard ? renderNearestTag(nearestDiffDays) : ''}<div class="item-head"><div><h3 class="item-title">${esc(m.title)}</h3><div class="item-meta"><span>${esc(m.date)} ${esc(m.time || '')}</span><span>${esc(m.place || '')}</span></div></div>${badgeHtml}</div>`;
        c.onclick = () => { switchTab('meetups'); };
        if (isNearestCard) pinnedCards.push(c);
        else evList.appendChild(c);
      });
      ev.dayTrips.forEach(s => {
        if (seenTripKeys.has(s.key)) return;
        seenTripKeys.add(s.key);
        const isNearestCard = pinnedKeys.has(s.key);
        const isPastTrip = s.endDate < todayYmd;
        const c = document.createElement('div');
        c.className = 'card';
        c.dataset.evDate = ev.ds;
        c.dataset.evId = s.key;
        c.style.cursor = 'pointer';
        if (isNearestCard) {
          c.style.cssText += ';border:2px solid var(--accent);background:var(--accent-soft)';
        } else if (isPastTrip) {
          c.style.opacity = '0.75';
        }
        const metaRange = s.dates.length > 1 ? `${s.date} ~ ${s.endDate} · ${s.durationLabel}` : `${s.date} · ${s.durationLabel}`;
        const badgeHtml = s.kind === 'meetup'
          ? (isPastTrip
            ? '<span class="badge" style="background:var(--fill);color:var(--muted)">지난 여행</span>'
            : `<span class="badge amber" style="font-weight:800">✈️ 여행 · ${esc(s.durationLabel)}</span>`)
          : `<span class="badge amber">${isPastTrip ? '지난 여행' : '여행'}</span>`;
        c.innerHTML = `${isNearestCard ? renderNearestTag(nearestDiffDays) : ''}<div class="item-head"><div><h3 class="item-title">${esc(s.title)}</h3><div class="item-meta"><span>${esc(metaRange)}</span><span>${esc(s.place || '')}</span></div></div>${badgeHtml}</div>`;
        c.onclick = () => { switchTab(s.kind === 'meetup' ? 'meetups' : 'trips'); };
        if (isNearestCard) pinnedCards.push(c);
        else evList.appendChild(c);
      });
    });
    // 가장 가까운 날짜에 걸린 모든 일정(동점)을 순서 그대로 목록 맨 위에 고정한다.
    pinnedCards.slice().reverse().forEach(c => evList.prepend(c));
    root.appendChild(evList);
  } else if (calMemberFilter !== '전체') {
    root.appendChild(emptyCard(`${calYear}년 ${calMonth + 1}월에 ${calMemberFilter} 님이 참석한 일정이 아직 없어요.`));
  }

  const subCard = document.createElement('div');
  subCard.className = 'card';
  subCard.style.cssText = 'padding:12px 14px;display:flex;flex-direction:column;gap:8px';
  const feedUrl = `${location.origin}/api/calendar.ics`;
  const webcalUrl = feedUrl.replace(/^https?:/, 'webcal:');
  const gcalAddUrl = `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcalUrl)}`;
  subCard.innerHTML = `
    <div>
      <div style="font-size:13px;font-weight:700">📅 내 캘린더에 Quiet Log 자동 동기화</div>
      <div style="font-size:11.5px;color:var(--muted);margin-top:2px">버튼 한 번만 누르면 친구들 캘린더에도 공휴일 제외 모임·여행이 자동 공유돼요</div>
    </div>
    <div style="display:flex;gap:6px;flex-wrap:wrap">
      <a class="mini-btn" href="${gcalAddUrl}" target="_blank" rel="noopener" style="text-decoration:none">📅 구글 캘린더 바로 추가</a>
      <a class="mini-btn" href="${webcalUrl}" style="text-decoration:none">🍎 아이폰 캘린더 바로 추가</a>
      <button class="mini-btn" id="copyCalFeedBtn" type="button">주소 복사</button>
    </div>
  `;
  subCard.querySelector('#copyCalFeedBtn').onclick = () => copySummary(feedUrl);
  root.appendChild(subCard);
}

/* ---------- render: trips (여행 아카이브) ---------- */
function buildTripRatingUI(t) {
  const ratings = t.ratings || {};
  const entries = Object.entries(ratings).filter(([, v]) => Number(v) >= 1 && Number(v) <= 5);
  const avg = entries.length ? (entries.reduce((s, [, v]) => s + Number(v), 0) / entries.length).toFixed(1) : null;
  const myVal = Number(ratings[me.name] || 0);
  const canRate = (t.members || []).includes(me.name);
  const box = document.createElement('div');
  box.className = 'mini-section';
  box.innerHTML = `<div class="mini-head" style="align-items:center"><span>⭐ 여행 평점</span><span style="font-size:12px;color:var(--muted)">${avg ? `${entries.length}명 참여` : '아직 평점 없음'}</span></div>`;
  if (canRate) {
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;align-items:center;gap:6px;flex-wrap:wrap';
    [1, 2, 3, 4, 5].forEach(n => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mini-btn';
      const filled = n <= myVal;
      btn.style.cssText = filled
        ? 'min-height:30px;padding:0 9px;font-size:13px;background:#FEF3C7;border-color:#F59E0B;color:#B45309;font-weight:800'
        : 'min-height:30px;padding:0 9px;font-size:13px';
      btn.textContent = filled ? `★ ${n}` : `☆ ${n}`;
      btn.onclick = async () => {
        const next = { ...ratings };
        if (myVal === n) delete next[me.name];
        else next[me.name] = n;
        await patchItem('trips', t.id, { ratings: next });
      };
      row.appendChild(btn);
    });
    box.appendChild(row);
  } else {
    const note = document.createElement('div');
    note.className = 'item-meta';
    note.style.margin = '0';
    note.textContent = '참여한 멤버만 별점을 남길 수 있어요.';
    box.appendChild(note);
  }
  return box;
}

function renderTrips(root) {
  const sortedTrips = trips.slice().sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const activeNamesTop = new Set(members.length ? members.map(p => p.name) : [me.name]);
  const unansweredTrips = sortedTrips.filter(t => {
    if (isTripPast(t)) return false;
    const valid = (t.members || []).filter(n => activeNamesTop.has(n));
    return !valid.includes(me.name);
  });
  const unratedTrips = sortedTrips.filter(t => {
    const valid = (t.members || []).filter(n => activeNamesTop.has(n));
    if (!valid.includes(me.name)) return false;
    const myVal = Number((t.ratings || {})[me.name] || 0);
    return !(myVal >= 1 && myVal <= 5);
  });
  let tripLeftBox = null;
  if (unansweredTrips.length || unratedTrips.length) {
    tripLeftBox = document.createElement('div');
    tripLeftBox.style.cssText = 'display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0';
    if (unansweredTrips.length) {
      tripLeftBox.appendChild(makeUnansweredPill(unansweredTrips.length, '미선택', () => focusCardById(unansweredTrips[0].id)));
    }
    if (unratedTrips.length) {
      const rp = document.createElement('button');
      rp.type = 'button';
      rp.style.cssText = 'display:inline-flex;align-items:center;gap:5px;min-height:34px;padding:0 11px;border-radius:999px;border:1.5px solid #F59E0B;background:#FFFBEB;color:#92400E;font-size:12px;font-weight:800;cursor:pointer;white-space:nowrap';
      rp.textContent = `⭐ 미평가 ${unratedTrips.length}건`;
      rp.onclick = () => focusCardById(unratedTrips[0].id);
      tripLeftBox.appendChild(rp);
    }
  }
  // v190: 여행기록 탭에서는 새 글쓰기 버튼을 표시하지 않아요. (모임 탭의 여행 모임이 끝나면 자동으로 이곳에 이동)
  // 미선택·미평가 바로가기 알약만 남긴다.
  if (tripLeftBox) {
    const leftBar = document.createElement('div');
    leftBar.className = 'tab-action-bar';
    leftBar.style.justifyContent = 'flex-start';
    leftBar.appendChild(tripLeftBox);
    root.appendChild(leftBar);
  }
  if (!trips.length) {
    root.appendChild(emptyCard('아직 기록된 여행이 없어요. 모임에 여행 일정을 만들면 끝난 뒤 이곳에 자동으로 기록돼요!'));
    return;
  }
  const pageInfo = paginateList('trips', sortedTrips, t => t.id);
  const list = document.createElement('div');
  list.className = 'stack';
  pageInfo.items.forEach(t => {
    const activeNames = new Set(members.length ? members.map(p => p.name) : [me.name]);
    const validTripMembers = (t.members || []).filter(n => activeNames.has(n));
    const tripPast = isTripPast(t);
    const needsTripChoice = !tripPast && !validTripMembers.includes(me.name);
    const myRatingVal = Number((t.ratings || {})[me.name] || 0);
    const needsMyRating = validTripMembers.includes(me.name) && !(myRatingVal >= 1 && myRatingVal <= 5);
    const tRatings = Object.entries(t.ratings || {}).filter(([, v]) => Number(v) >= 1 && Number(v) <= 5);
    const tAvg = tRatings.length ? (tRatings.reduce((s, [, v]) => s + Number(v), 0) / tRatings.length).toFixed(1) : null;
    const card = document.createElement('article');
    card.className = 'card';
    card.dataset.itemId = t.id;
    if (needsTripChoice || needsMyRating) card.style.borderColor = '#F59E0B';
    card.innerHTML = `
      <div class="item-head">
        <div>
          <h3 class="item-title">${esc(t.title)}</h3>
          <div class="item-meta">
            <span class="meta-piece"><svg class="glyph" style="width:14px;height:14px"><use href="#glyph-calendar"></use></svg>기간 · ${esc(t.date)} (${esc(t.duration || '당일')})</span>
            <span class="meta-piece"><svg class="glyph" style="width:14px;height:14px"><use href="#glyph-map-pin"></use></svg>장소 · ${renderPlaceLink(t.place, '-')}</span>
            <span class="meta-piece"><svg class="glyph" style="width:14px;height:14px"><use href="#glyph-user"></use></svg>참여 ${validTripMembers.length}명</span>
            ${t.budget ? `<span class="meta-piece">경비 · ${esc(t.budget)}</span>` : ''}
            <span class="meta-piece">작성 · ${esc(displayAuthor(t.author, t.author_id))}</span>
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:6px;flex-shrink:0">${tAvg ? `<span class="badge" style="background:#FEF3C7;color:#B45309;border:1px solid #FCD34D;font-weight:800">★ ${tAvg}</span>` : ''}<span class="badge amber">여행</span></div>
      </div>
      ${t.body ? `<p class="item-body">${renderLinkedText(t.body)}</p>${buildYtPreviewStack(t.body)}` : ''}
      ${needsTripChoice ? `<div style="display:inline-flex;align-items:center;gap:5px;align-self:flex-start;margin-bottom:6px;padding:3px 9px;border-radius:999px;background:#FEF3C7;border:1px solid #FCD34D;color:#92400E;font-size:11.5px;font-weight:700">⏳ 아래 이름을 눌러 참여 여부를 선택해 주세요</div>` : ''}
      ${needsMyRating ? `<div style="display:inline-flex;align-items:center;gap:5px;align-self:flex-start;margin-bottom:6px;padding:3px 9px;border-radius:999px;background:#FFFBEB;border:1px solid #FCD34D;color:#92400E;font-size:11.5px;font-weight:700">⭐ 아직 평점을 남기지 않았어요</div>` : ''}
    `;
    const attRow = document.createElement('div');
    attRow.className = 'attendees';
    const allNames = members.length ? members.map(p => p.name) : [me.name];
    const joinedSet = new Set(validTripMembers);
    const sortedTripNames = allNames.slice().sort((a, b) => (joinedSet.has(a) ? 0 : 1) - (joinedSet.has(b) ? 0 : 1));
    sortedTripNames.forEach(n => {
      const btn = document.createElement('button');
      btn.type = 'button';
      const joined = joinedSet.has(n);
      btn.className = joined ? 'att-pill yes' : 'att-pill no';
      btn.style.cssText = 'cursor:pointer;border:none';
      btn.textContent = joined ? `✓ ${n} · 참석` : `${n} · 불참`;
      btn.onclick = async () => {
        const next = joined
          ? validTripMembers.filter(x => x !== n)
          : validTripMembers.concat([n]);
        await patchItem('trips', t.id, { members: next });
      };
      attRow.appendChild(btn);
    });
    card.appendChild(attRow);
    const strip = buildPhotoStrip(t.photos);
    if (strip) card.appendChild(strip);
    card.appendChild(buildTripRatingUI(t));
    const tools = document.createElement('div');
    tools.className = 'card-tools';
    const copyBtn = document.createElement('button');
    copyBtn.className = 'mini-btn';
    copyBtn.textContent = '📋 카톡 복사';
    copyBtn.onclick = () => copySummary(`✈️ [${t.title}] ${t.date} (${t.duration || '당일'}) · ${t.place || '-'}\n참여: ${validTripMembers.join(', ')}`);
    tools.appendChild(copyBtn);
    tools.appendChild(buildSettleToggle(t, 'trips'));
    if (canManage(t.author, t.author_id)) {
      const editBtn = document.createElement('button');
      editBtn.className = 'mini-btn';
      editBtn.textContent = '수정';
      editBtn.onclick = () => openEditTripSheet(t);
      tools.appendChild(editBtn);

      const delBtn = document.createElement('button');
      delBtn.className = 'mini-btn danger';
      delBtn.textContent = '삭제';
      delBtn.onclick = () => { confirmDelete(async () => { await deleteRow('trips', t.id); }, { requireWord: '삭제', title: '여행 기록을 정말 삭제할까요?', desc: '사진과 추억 기록이 모두 지워지며 되돌릴 수 없어요.' }); };
      tools.appendChild(delBtn);
    }
    card.appendChild(tools);
    card.appendChild(buildCommentsUI(t, 'trips'));
    list.appendChild(card);
  });
  mountPagedList(root, 'trips', list, pageInfo);
}

/* ---------- render: board (게시판) ---------- */
function renderBoard(root) {
  const normalBoard = board.filter(p => p.tag !== '공지');
  // v192: 알림·딥링크로 점프할 글이 현재 카테고리 필터에 가려져 있으면 '전체'로 풀어준다.
  if (pendingFocusItemId && boardFilter !== '전체' && normalBoard.some(p => p.id === pendingFocusItemId) && !normalBoard.some(p => p.id === pendingFocusItemId && boardPostMatchesFilter(p, boardFilter))) {
    boardFilter = '전체';
    listPageState.board = 1;
  }
  const topRow = document.createElement('div');
  topRow.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:nowrap';
  const filterRow = document.createElement('div');
  filterRow.className = 'cat-chips';
  filterRow.style.cssText = 'flex:1;min-width:0;flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none;-webkit-overflow-scrolling:touch';
  ['전체', ...BOARD_CATEGORIES].forEach(cat => {
    const b = document.createElement('button');
    b.className = 'cat-chip' + (boardFilter === cat ? ' on' : '');
    b.style.cssText = 'flex-shrink:0;white-space:nowrap;padding:0 10px;font-size:12px;min-height:32px';
    b.textContent = cat;
    b.onclick = () => { boardFilter = cat; listPageState.board = 1; renderAll(); };
    filterRow.appendChild(b);
  });
  topRow.appendChild(filterRow);
  const wBtn = document.createElement('button');
  wBtn.className = 'tab-write-btn';
  wBtn.style.cssText = 'flex-shrink:0;white-space:nowrap;min-height:32px;padding:0 11px;font-size:12px';
  wBtn.innerHTML = `<svg class="glyph" style="width:14px;height:14px"><use href="#glyph-plus"></use></svg><span>글쓰기</span>`;
  wBtn.onclick = openAddBoardSheet;
  topRow.appendChild(wBtn);
  root.appendChild(topRow);

  if (!normalBoard.length) {
    root.appendChild(emptyCard('아직 게시글이 없어요. 여행·일정·장소를 같이 정해 보세요!'));
    return;
  }
  const items = boardFilter === '전체' ? normalBoard : normalBoard.filter(p => boardPostMatchesFilter(p, boardFilter));
  if (!items.length) {
    root.appendChild(emptyCard(`'${boardFilter}' 카테고리에 아직 글이 없어요.`));
    return;
  }
  const pageInfo = paginateList('board', items, p => p.id);
  const list = document.createElement('div');
  list.className = 'stack';
  pageInfo.items.forEach(p => {
    const card = document.createElement('article');
    card.className = 'card';
    card.dataset.itemId = p.id;
    card.innerHTML = `
      <div class="item-head">
        <div>
          <h3 class="item-title">${esc(p.title)}</h3>
          <div class="item-meta">
            <span>작성 · ${esc(displayAuthor(p.author, p.author_id))}</span>
            <span>${esc(p.date || '')}</span>
          </div>
        </div>
        <span class="badge blue">${esc(boardDisplayTag(p.tag))}</span>
      </div>
      ${p.body ? `<p class="item-body">${renderLinkedText(p.body)}</p>${buildYtPreviewStack(p.body)}` : ''}
    `;
    const bStrip = buildPhotoStrip(p.photos);
    if (bStrip) card.appendChild(bStrip);
    if (p.pollOptions && p.pollOptions.length) {
      const isAnonPoll = p.pollOptions.some(o => !!o.anonymous);
      // v202: 복수 선택 투표 — 모든 선택지에 multi:true가 저장돼 있으면 2개 이상 고를 수 있다.
      const isMultiPoll = p.pollOptions.some(o => !!o.multi);
      // 참여 인원은 '사람 수'(중복 제거) 기준 — 복수 선택에서도 3명 참여 / 2표 67%처럼 읽히도록.
      const voterSet = new Set();
      p.pollOptions.forEach(o => (o.votes || []).forEach(n => voterSet.add(n)));
      const uniqueVoters = voterSet.size;
      const pMeta = document.createElement('div');
      pMeta.style.cssText = 'display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:8px;margin-bottom:-2px';
      let metaHtml = isAnonPoll
        ? '<span style="display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:999px;background:var(--accent-soft);color:var(--accent);font-size:11px;font-weight:700">🔒 익명 투표</span>'
        : '<span style="display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:999px;background:var(--fill);color:var(--quiet);font-size:11px;font-weight:700">👁️ 공개 투표</span>';
      if (isMultiPoll) {
        metaHtml += '<span style="display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:999px;background:var(--card);border:1px solid var(--border);color:var(--quiet);font-size:11px;font-weight:700">☑️ 복수 선택</span>';
      }
      pMeta.innerHTML = metaHtml;
      card.appendChild(pMeta);
      const pBox = document.createElement('div');
      pBox.className = 'board-poll';
      p.pollOptions.forEach((opt, idx) => {
        const votes = opt.votes || [];
        const picked = votes.includes(me.name);
        const pct = uniqueVoters ? Math.round(votes.length / uniqueVoters * 100) : 0;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'board-poll-btn' + (picked ? ' picked' : '');
        btn.dataset.pollIdx = String(idx);
        btn.setAttribute('aria-pressed', picked ? 'true' : 'false');
        const countText = uniqueVoters ? `${votes.length}표 · ${pct}%` : `${votes.length}표`;
        const rightText = isAnonPoll
          ? countText
          : `${countText} · ${votes.length ? votes.join(', ') : '투표 없음'}`;
        btn.innerHTML = `<span class="board-poll-fill" style="width:${pct}%" aria-hidden="true"></span><span style="position:relative">${esc(opt.label)}</span><span style="position:relative;font-size:12px;color:var(--quiet);text-align:right">${esc(rightText)}</span>`;
        btn.onclick = async () => {
          const nextOpts = (p.pollOptions || []).map((o, i) => {
            const v = Array.isArray(o.votes) ? o.votes : [];
            const has = v.includes(me.name);
            if (i === idx) {
              return { ...o, votes: has ? v.filter(n => n !== me.name) : v.concat([me.name]) };
            }
            if (isMultiPoll) return o; // 복수 선택: 다른 선택지에 누른 내 표는 그대로 둔다
            // 단일 선택: 내 표를 새 선택지 하나로 옮긴다(다른 선택지의 내 표는 뺀다)
            return has ? { ...o, votes: v.filter(n => n !== me.name) } : o;
          });
          await patchItem('board', p.id, { poll_options: nextOpts });
        };
        pBox.appendChild(btn);
      });
      card.appendChild(pBox);
      const pFoot = document.createElement('div');
      pFoot.style.cssText = 'margin-top:5px;font-size:11px;color:var(--quiet);font-weight:600;line-height:1.4';
      pFoot.textContent = uniqueVoters
        ? `🗳️ ${uniqueVoters}명 참여${isMultiPoll ? ' · 여러 개 선택 가능' : ''}`
        : '🗳️ 아직 투표가 없어요';
      card.appendChild(pFoot);
    }
    const tools = document.createElement('div');
    tools.className = 'card-tools';
    const copyBtn = document.createElement('button');
    copyBtn.className = 'mini-btn';
    copyBtn.textContent = '📋 카톡 복사';
    copyBtn.onclick = () => {
      const isAnonPoll = (p.pollOptions || []).some(o => !!o.anonymous);
      const isMultiPoll = (p.pollOptions || []).some(o => !!o.multi);
      const pollTxt = (p.pollOptions && p.pollOptions.length)
        ? '\n' + p.pollOptions.map(o => isAnonPoll
            ? `- ${o.label}: ${(o.votes || []).length}표`
            : `- ${o.label}: ${(o.votes || []).length}표(${(o.votes || []).join(', ') || '없음'})`).join('\n')
        : '';
      copySummary(`🗳️ [${p.title}]${isAnonPoll ? ' (익명)' : ''}${isMultiPoll ? ' (복수 선택)' : ''}${pollTxt}`);
    };
    tools.appendChild(copyBtn);

    if (canManage(p.author, p.author_id)) {
      const editBtn = document.createElement('button');
      editBtn.className = 'mini-btn';
      editBtn.textContent = '수정';
      editBtn.onclick = () => openEditBoardSheet(p);
      tools.appendChild(editBtn);

      const delBtn = document.createElement('button');
      delBtn.className = 'mini-btn danger';
      delBtn.textContent = '삭제';
      delBtn.onclick = () => { confirmDelete(async () => { await deleteRow('board', p.id); }); };
      tools.appendChild(delBtn);
    }
    card.appendChild(tools);
    card.appendChild(buildCommentsUI(p, 'board'));
    list.appendChild(card);
  });
  mountPagedList(root, 'board', list, pageInfo);
}

/* ---------- render: notices (상시 공지사항) ---------- */
const expandedNotices = {};

function isPinnedNotice(p) {
  return Array.isArray(p && p.packing) && p.packing.includes('pinned');
}

function renderNotices(root) {
  root.appendChild(buildTabActionBtn('공지 올리기', openAddNoticePostSheet));

  const items = board.filter(p => p.tag === '공지').slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  if (!items.length) {
    root.appendChild(emptyCard('아직 등록된 공지사항이 없어요. 사진 클라우드 주소나 공통 안내를 올려 보세요!'));
    return;
  }

  if (pendingFocusItemId && items.some(x => x.id === pendingFocusItemId)) {
    expandedNotices[pendingFocusItemId] = true;
  }

  const pinnedItems = items.filter(isPinnedNotice);
  if (pinnedItems.length) {
    const pinBox = document.createElement('div');
    pinBox.style.cssText = 'display:flex;flex-direction:column;gap:8px';
    pinnedItems.forEach(p => {
      const card = document.createElement('button');
      card.type = 'button';
      card.style.cssText = 'width:100%;text-align:left;padding:11px 13px;border-radius:14px;border:1.5px solid var(--accent);background:var(--accent-soft);color:var(--text);cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:10px';
      card.innerHTML = `
        <div style="min-width:0;flex:1">
          <div style="font-size:11px;font-weight:800;color:var(--accent);margin-bottom:2px">📌 중요 공지</div>
          <div style="font-size:14px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(p.title)}</div>
          <div style="font-size:11.5px;color:var(--quiet);margin-top:2px">${esc(displayAuthor(p.author, p.author_id))} · ${esc(p.date || '')}</div>
        </div>
        <span style="flex-shrink:0;font-size:12px;font-weight:700;color:var(--accent)">보기 →</span>
      `;
      card.onclick = () => {
        expandedNotices[p.id] = true;
        renderAll();
        setTimeout(() => focusCardById(p.id), 40);
      };
      pinBox.appendChild(card);
    });
    root.appendChild(pinBox);
  }

  // v192: 고정 공지(위 pinBox)는 페이지와 무관하게 항상 상단에 남기고, 아래 목록만 10개씩 페이지를 나눈다.
  const pageInfo = paginateList('notices', items, p => p.id);
  const list = document.createElement('div');
  list.className = 'stack';
  pageInfo.items.forEach(p => {
    const pinned = isPinnedNotice(p);
    const isOpen = !!expandedNotices[p.id];
    const card = document.createElement('article');
    card.className = 'card';
    card.dataset.itemId = p.id;
    card.style.borderLeft = '3.5px solid var(--accent)';
    if (!isOpen) card.style.padding = '12px 14px';

    const head = document.createElement('div');
    head.className = 'item-head';
    head.style.cssText = 'cursor:pointer;user-select:none;align-items:center';
    head.innerHTML = `
      <div style="min-width:0;flex:1">
        <h3 class="item-title" style="margin:0">${esc(p.title)}</h3>
        <div class="item-meta" style="margin-top:4px">
          <span>작성 · ${esc(displayAuthor(p.author, p.author_id))}</span>
          <span>${esc(p.date || '')}</span>
          ${(p.comments && p.comments.length) ? `<span>댓글 ${p.comments.length}</span>` : ''}
        </div>
      </div>
      <div style="display:flex;align-items:center;gap:6px;flex-shrink:0">
        ${pinned ? '<span class="badge" style="background:var(--accent);color:#fff;font-weight:800">📌 고정</span>' : ''}
        <span style="font-size:12px;color:var(--quiet);width:16px;text-align:center">${isOpen ? '▲' : '▼'}</span>
      </div>
    `;
    head.onclick = () => {
      expandedNotices[p.id] = !isOpen;
      renderAll();
    };
    card.appendChild(head);

    if (isOpen) {
      const isLiveGuide = String(p.title || '').includes('Quiet Log 이용 가이드');
      if (isLiveGuide) {
        const gWrap = document.createElement('div');
        gWrap.style.cssText = 'margin-top:10px';
        gWrap.innerHTML = buildUserGuideHTML();
        bindGuideAccordions(gWrap);
        card.appendChild(gWrap);
      } else if (p.body) {
        const rawBody = String(p.body);
        const urlMatches = rawBody.match(/https?:\/\/[^\s]+/g) || [];
        const textOnly = rawBody
          .replace(/https?:\/\/[^\s]+/g, '')
          .replace(/구독\s*주소\s*:\s*$/gm, '')
          .replace(/아래\s*주소를\s*누르면\s*바로\s*열립니다!?/g, '')
          .replace(/\n{3,}/g, '\n\n')
          .trim();
        if (textOnly) {
          const bodyEl = document.createElement('div');
          bodyEl.className = 'item-body notice-rich';
          bodyEl.innerHTML = formatNoticeBody(textOnly);
          card.appendChild(bodyEl);
        }
        if (urlMatches.length) {
          const linkWrap = document.createElement('div');
          linkWrap.style.cssText = 'display:flex;flex-direction:column;gap:8px;margin-top:10px';
          urlMatches.forEach(u => {
            const isIcs = /\.ics(\?|$)/i.test(u);
            if (isIcs) {
              const webcalUrl = u.replace(/^https?:/i, 'webcal:');
              const gcalAddUrl = `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcalUrl)}`;
              const box = document.createElement('div');
              box.style.cssText = 'display:flex;flex-direction:column;gap:8px;padding:12px;border-radius:12px;background:var(--fill);border:1px solid var(--line)';
              const lbl = document.createElement('div');
              lbl.style.cssText = 'font-size:12px;font-weight:700;color:var(--text)';
              lbl.textContent = '📅 캘린더 구독 주소';
              const urlLine = document.createElement('div');
              urlLine.style.cssText = 'font-size:12.5px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--accent);background:var(--surface);padding:8px 10px;border-radius:8px;border:1px solid var(--line);word-break:break-all;user-select:all;-webkit-user-select:all';
              urlLine.textContent = u;
              const btnRow = document.createElement('div');
              btnRow.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap';
              const aIcal = document.createElement('a');
              aIcal.href = webcalUrl;
              aIcal.className = 'mini-btn';
              aIcal.style.cssText = 'text-decoration:none;font-weight:700';
              aIcal.textContent = '🍎 아이폰 캘린더 추가';
              const aGcal = document.createElement('a');
              aGcal.href = gcalAddUrl;
              aGcal.target = '_blank';
              aGcal.rel = 'noopener noreferrer';
              aGcal.className = 'mini-btn';
              aGcal.style.cssText = 'text-decoration:none;font-weight:700';
              aGcal.textContent = '📅 구글 캘린더 추가';
              const cBtn = document.createElement('button');
              cBtn.type = 'button';
              cBtn.className = 'mini-btn';
              cBtn.style.cssText = 'font-weight:700';
              cBtn.textContent = '주소 복사';
              cBtn.onclick = () => copySummary(u);
              btnRow.append(aIcal, aGcal, cBtn);
              box.append(lbl, urlLine, btnRow);
              linkWrap.appendChild(box);
              return;
            }
            const isDrive = /drive\.google\.com/i.test(u);
            const label = isDrive ? '📁 사진 · 영상 클라우드 열기 ↗' : '🔗 링크 열기 ↗';
            const row = document.createElement('div');
            row.style.cssText = 'display:flex;align-items:center;gap:8px';
            const a = document.createElement('a');
            a.href = u;
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
            a.className = 'primary-btn';
            a.style.cssText = 'flex:1;justify-content:center;text-decoration:none;min-height:42px;font-size:13.5px;font-weight:700';
            a.textContent = label;
            const cBtn = document.createElement('button');
            cBtn.type = 'button';
            cBtn.className = 'ghost-btn';
            cBtn.style.cssText = 'flex-shrink:0;min-height:42px;padding:0 12px;font-size:12.5px;white-space:nowrap';
            cBtn.textContent = '주소 복사';
            cBtn.onclick = () => copySummary(u);
            row.appendChild(a);
            row.appendChild(cBtn);
            linkWrap.appendChild(row);
          });
          card.appendChild(linkWrap);
        }
      }
      const nStrip = buildPhotoStrip(p.photos);
      if (nStrip) card.appendChild(nStrip);
      const tools = document.createElement('div');
      tools.className = 'card-tools';
      const copyBtn = document.createElement('button');
      copyBtn.className = 'mini-btn';
      copyBtn.textContent = '📋 내용 복사';
      copyBtn.onclick = () => copySummary(`📌 [${p.title}]\n${p.body || ''}`);
      tools.appendChild(copyBtn);
      if (isAdmin()) {
        const pinBtn = document.createElement('button');
        pinBtn.className = 'mini-btn';
        pinBtn.textContent = pinned ? '📌 고정 해제' : '📌 상단 고정';
        if (pinned) {
          pinBtn.style.background = 'var(--accent-soft)';
          pinBtn.style.color = 'var(--accent)';
          pinBtn.style.borderColor = 'var(--accent)';
        }
        pinBtn.onclick = async () => {
          const cur = Array.isArray(p.packing) ? p.packing.filter(x => x !== 'pinned') : [];
          const next = pinned ? cur : ['pinned', ...cur];
          const ok = await patchItem('board', p.id, { packing: next });
          if (ok) showToast(pinned ? '상단 고정을 해제했어요' : '상단에 고정했어요 📌');
        };
        tools.appendChild(pinBtn);
      }
      if (canManage(p.author, p.author_id) || isAdmin()) {
        const editBtn = document.createElement('button');
        editBtn.className = 'mini-btn';
        editBtn.textContent = '수정';
        editBtn.onclick = () => openEditBoardSheet(p);
        tools.appendChild(editBtn);

        const delBtn = document.createElement('button');
        delBtn.className = 'mini-btn danger';
        delBtn.textContent = '삭제';
        delBtn.onclick = () => { confirmDelete(async () => { await deleteRow('board', p.id); }); };
        tools.appendChild(delBtn);
      }
      card.appendChild(tools);
      card.appendChild(buildCommentsUI(p, 'board'));
    }
    list.appendChild(card);
  });
  mountPagedList(root, 'notices', list, pageInfo);
}

function openAddNoticePostSheet() {
  const photos = [];
  openSheet(`
    <div class="sheet-head"><h3 class="sheet-title">📌 공지사항 올리기</h3><button class="icon-pill" data-close><svg class="glyph"><use href="#glyph-x"></use></svg></button></div>
    <div style="padding:9px 11px;border-radius:10px;background:var(--accent-soft);border:1px solid var(--border);color:#B45309;font-size:12px;font-weight:700;line-height:1.45;margin-bottom:4px">ℹ️ 장난 글·도배는 삼가. 공지사항은 관리자가 수정·삭제 가능.</div>
    <div class="field"><label>제목</label><input id="npT" placeholder="예: 공유 사진 클라우드 주소"></div>
    <div class="field"><label>내용 (링크를 넣으면 자동으로 눌리는 주소가 돼요)</label><textarea id="npB" placeholder="예: https://...&#10;비밀번호나 사용 방법 등"></textarea></div>
    <div class="field">
      <label>사진 첨부 (선택, 최대 4장)</label>
      <label class="upload-label"><svg class="glyph"><use href="#glyph-image"></use></svg>사진 고르기<input id="npPh" type="file" accept="image/*" multiple style="display:none"></label>
      <div class="photo-preview-row" id="npPrev"></div>
    </div>
    <div class="sheet-actions"><button class="ghost-btn" data-close>취소</button><button class="primary-btn" id="npS">등록</button></div>
  `, () => {
    bindPhotoPicker('npPh', 'npPrev', photos);
    document.getElementById('npS').onclick = async () => {
      const title = document.getElementById('npT').value.trim();
      if (!title) { showToast('제목을 입력해 주세요'); return; }
      const btn = document.getElementById('npS');
      btn.disabled = true;
      btn.textContent = photos.length ? '사진 올리는 중…' : '등록 중…';
      try {
        const photoUrls = await uploadAll(photos);
        const now = new Date();
        const dateStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
        const noticeRow = {
          id: uid(), title, tag: '공지', body: document.getElementById('npB').value.trim(),
          author_id: me.id, author_name: me.name, date: dateStr,
          photos: photoUrls, poll_options: [], comments: [], created_at: Date.now()
        };
        const newId = await insertRow('board', noticeRow);
        if (newId) { closeSheet(); showToast('공지사항을 등록했어요'); revealNewlyCreated('board', newId, noticeRow); }
      } catch (e) {
        showToast(e.message || '사진 업로드에 실패했어요');
      } finally {
        btn.disabled = false;
        btn.textContent = '등록';
      }
    };
  });
}

/* ---------- render: bucket ---------- */
let bucketTickerTimer = null;
let bucketTickerResumeTimer = null;
function clearBucketTicker() {
  if (bucketTickerTimer) { clearInterval(bucketTickerTimer); bucketTickerTimer = null; }
  if (bucketTickerResumeTimer) { clearTimeout(bucketTickerResumeTimer); bucketTickerResumeTimer = null; }
}
function renderBucket(root) {
  clearBucketTicker();
  // v192: 알림·딥링크로 점프할 항목이 현재 카테고리 필터에 가려져 있으면 '전체'로 풀어준다.
  if (pendingFocusItemId && bucketFilter !== '전체' && bucket.some(b => b.id === pendingFocusItemId) && !bucket.some(b => b.id === pendingFocusItemId && b.category === bucketFilter)) {
    bucketFilter = '전체';
    listPageState.bucket = 1;
  }
  const topRow = document.createElement('div');
  topRow.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:nowrap';
  const filterRow = document.createElement('div');
  filterRow.className = 'cat-chips';
  filterRow.style.cssText = 'flex:1;min-width:0;flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none;-webkit-overflow-scrolling:touch';
  ['전체', ...BUCKET_CATEGORIES].forEach(cat => {
    const b = document.createElement('button');
    b.className = 'cat-chip' + (bucketFilter === cat ? ' on' : '');
    b.style.cssText = 'flex-shrink:0;white-space:nowrap;padding:0 10px;font-size:12px;min-height:32px';
    b.textContent = cat;
    b.onclick = () => { bucketFilter = cat; listPageState.bucket = 1; renderAll(); };
    filterRow.appendChild(b);
  });
  topRow.appendChild(filterRow);
  const wBtn = document.createElement('button');
  wBtn.className = 'tab-write-btn';
  wBtn.style.cssText = 'flex-shrink:0;white-space:nowrap;min-height:32px;padding:0 11px;font-size:12px';
  wBtn.innerHTML = `<svg class="glyph" style="width:14px;height:14px"><use href="#glyph-plus"></use></svg><span>등록하기</span>`;
  wBtn.onclick = openAddBucketSheet;
  topRow.appendChild(wBtn);
  root.appendChild(topRow);

  if (!bucket.length) {
    root.appendChild(emptyCard('아직 버킷리스트가 없어요. 함께 하고 싶은 일을 적어 보세요!'));
    return;
  }
  const filtered = bucketFilter === '전체' ? bucket : bucket.filter(b => b.category === bucketFilter);
  if (!filtered.length) {
    root.appendChild(emptyCard(`'${bucketFilter}' 카테고리에 아직 항목이 없어요.`));
    return;
  }
  const boardEl = document.createElement('div');
  boardEl.className = 'grid-two';
  const todo = filtered.filter(b => !b.done).sort((a, b) => {
    if (bucketSort === 'latest') return (b.createdAt || 0) - (a.createdAt || 0);
    const diff = (b.votes || []).length - (a.votes || []).length;
    return bucketSort === 'asc' ? -diff : diff;
  });
  const done = filtered.filter(b => b.done);
  // v192: 화면에 보이는 순서(하고 싶은 것 → 달성 완료) 그대로 10개씩 페이지를 나눈다.
  const pageInfo = paginateList('bucket', [...todo, ...done], b => b.id);
  const pageTodo = pageInfo.items.filter(b => !b.done);
  const pageDone = pageInfo.items.filter(b => b.done);

  // Highlight top uncompleted bucket item (most hearts >= 1) right above the grid, like Next Event / Pinned Notice
  // (v192: 인기 1위 점프 카드는 페이지와 무관하게 항상 상단 유지 — 다른 페이지의 항목이면 그 페이지로 전환해 점프)
  // (v203: 하트 최고점 동점이 2개 이상이면 전광판처럼 3.5초마다 번갈아 보여주고, 1개면 그대로 고정)
  const topTodoByVotes = [...todo].sort((a, b) => (b.votes || []).length - (a.votes || []).length);
  const maxVotes = topTodoByVotes.length ? (topTodoByVotes[0].votes || []).length : 0;
  if (maxVotes >= 1) {
    const topTied = topTodoByVotes.filter(b => (b.votes || []).length === maxVotes);
    if (topTied.length >= 2) {
      const ticker = document.createElement('button');
      ticker.type = 'button';
      ticker.className = 'bucket-top-ticker';
      ticker.id = 'bucketTopTicker';
      ticker.setAttribute('aria-label', `인기 1위 버킷 ${topTied.length}개 순환 — 누르면 해당 항목으로 이동`);
      ticker.innerHTML = `
        <div class="btt-head">
          <span class="btt-label">🏆 인기 1위 버킷 · 공동 ${topTied.length}</span>
          <span class="btt-meta">
            <span class="btt-dots" aria-hidden="true">${topTied.map((_, i) => `<span class="btt-dot${i === 0 ? ' on' : ''}"></span>`).join('')}</span>
            <span class="btt-count">1/${topTied.length}</span>
          </span>
        </div>
        <div class="btt-body">
          <span class="btt-title"><span class="btt-title-text">${esc(topTied[0].title)}</span></span>
          <span class="btt-heart">❤️ ${maxVotes}</span>
        </div>`;
      const titleEl = ticker.querySelector('.btt-title-text');
      const countEl = ticker.querySelector('.btt-count');
      const dotEls = Array.from(ticker.querySelectorAll('.btt-dot'));
      let cur = 0;
      let hoverPaused = false;
      let touchPaused = false;
      let swapTimer = null;
      const paintText = (i) => {
        titleEl.textContent = topTied[i].title;
        countEl.textContent = `${i + 1}/${topTied.length}`;
        dotEls.forEach((d, k) => d.classList.toggle('on', k === i));
      };
      const advanceTicker = () => {
        if (hoverPaused || touchPaused) return;
        cur = (cur + 1) % topTied.length;
        titleEl.classList.remove('in');
        titleEl.classList.add('out');
        clearTimeout(swapTimer);
        swapTimer = setTimeout(() => {
          if (!titleEl.isConnected) return;
          paintText(cur);
          titleEl.classList.remove('out');
          titleEl.classList.add('in');
          requestAnimationFrame(() => requestAnimationFrame(() => titleEl.classList.remove('in')));
        }, 190);
      };
      ticker.onclick = () => { focusCardById(topTied[cur].id); };
      ticker.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') hoverPaused = true; });
      ticker.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') hoverPaused = false; });
      ticker.addEventListener('touchstart', () => {
        touchPaused = true;
        if (bucketTickerResumeTimer) { clearTimeout(bucketTickerResumeTimer); bucketTickerResumeTimer = null; }
      }, { passive: true });
      const endTouchPause = () => {
        if (bucketTickerResumeTimer) clearTimeout(bucketTickerResumeTimer);
        bucketTickerResumeTimer = setTimeout(() => { touchPaused = false; bucketTickerResumeTimer = null; }, 3500);
      };
      ticker.addEventListener('touchend', endTouchPause, { passive: true });
      ticker.addEventListener('touchcancel', endTouchPause, { passive: true });
      clearBucketTicker();
      bucketTickerTimer = setInterval(advanceTicker, 3500);
      root.appendChild(ticker);
    } else {
      const topItem = topTied[0] || topTodoByVotes[0];
      const jumpCard = document.createElement('button');
      jumpCard.type = 'button';
      jumpCard.id = 'bucketTopJump';
      jumpCard.style.cssText = 'width:100%;text-align:left;padding:12px 14px;border-radius:14px;border:1.5px solid var(--accent);background:var(--accent-soft);cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:10px';
      jumpCard.innerHTML = `
        <div style="min-width:0;flex:1">
          <div style="font-size:11px;font-weight:800;color:var(--accent);margin-bottom:2px">🏆 인기 1위 버킷</div>
          <div style="font-size:14px;font-weight:800;color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(topItem.title)}</div>
        </div>
        <span style="flex-shrink:0;padding:4px 10px;border-radius:999px;background:var(--card);border:1px solid var(--border);font-size:12px;font-weight:800;color:#E11D48">❤️ ${maxVotes}</span>
      `;
      jumpCard.onclick = () => {
        const target = root.querySelector(`[data-item-id="${topItem.id}"]`);
        if (!target) { focusCardById(topItem.id); return; }
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        target.style.transition = 'box-shadow 0.25s ease';
        target.style.boxShadow = '0 0 0 2px var(--accent)';
        setTimeout(() => { target.style.boxShadow = ''; }, 1400);
      };
      root.appendChild(jumpCard);
    }
  }

  [
    { label: '하고 싶은 것 · 가고 싶은 곳', items: todo, pageItems: pageTodo, dotClass: 'dot', sortable: true },
    { label: '달성 완료', items: done, pageItems: pageDone, dotClass: 'dot green', sortable: false }
  ].forEach(col => {
    const colBox = document.createElement('div');
    colBox.className = 'stack';
    const head = document.createElement('div');
    head.className = 'kanban-col-head';
    head.innerHTML = `<span class="${col.dotClass}"></span><strong style="font-size:14px">${col.label}</strong><span class="badge">${col.items.length}</span>`;
    if (col.sortable) {
      const sortBtn = document.createElement('button');
      sortBtn.className = 'mini-btn';
      sortBtn.style.cssText = 'margin-left:auto;min-height:26px;padding:0 9px;font-size:11px';
      sortBtn.textContent = bucketSort === 'desc' ? '❤️ 많은순' : bucketSort === 'asc' ? '❤️ 적은순' : '🕒 최신순';
      sortBtn.onclick = () => {
        bucketSort = bucketSort === 'latest' ? 'desc' : bucketSort === 'desc' ? 'asc' : 'latest';
        listPageState.bucket = 1;
        renderAll();
      };
      head.appendChild(sortBtn);
    }
    colBox.appendChild(head);

    col.pageItems.forEach(b => {
      const card = document.createElement('article');
      card.className = 'card';
      card.dataset.itemId = b.id;
      const votes = b.votes || [];
      const voted = votes.includes(me.name);
      // v203: 달성 체크(done)는 글 작성자와 관리자만 가능 — 그 외에는 읽기 전용(점선·흐림) + 토스트 안내
      const canCheckDone = isAdmin() || canManage(b.author, b.author_id);
      const top = document.createElement('div');
      top.className = 'bucket-row';
      top.innerHTML = `
        <button type="button" class="check-btn ${b.done ? 'done' : ''}${canCheckDone ? '' : ' locked'}" aria-label="${canCheckDone ? (b.done ? '달성 체크 해제' : '달성 체크') : '달성 체크 · 작성자와 관리자만 가능'}" aria-disabled="${canCheckDone ? 'false' : 'true'}"${canCheckDone ? '' : ' title="작성자와 관리자만 달성 체크할 수 있어요"'}>
          ${b.done ? '<svg class="glyph" style="width:14px;height:14px"><use href="#glyph-check"></use></svg>' : ''}
        </button>
        <div class="bucket-main">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:6px">
            <p class="bucket-title ${b.done ? 'done' : ''}" style="margin:0">${esc(b.title)}</p>
            ${b.category ? `<span class="badge blue" style="flex-shrink:0">${esc(b.category)}</span>` : ''}
          </div>
          <div class="item-meta"><span>제안 · ${esc(displayAuthor(b.author, b.author_id))}</span></div>
          ${b.body ? `<div class="item-body" style="margin-top:6px">${renderLinkedText(b.body)}</div>${buildYtPreviewStack(b.body)}` : ''}
        </div>
        <button class="vote-btn ${voted ? 'voted' : ''}"><svg class="glyph" style="width:14px;height:14px;fill:${voted ? 'currentColor' : 'none'}"><use href="#glyph-heart"></use></svg>${votes.length}</button>
      `;
      top.querySelector('.check-btn').onclick = async () => {
        if (!canCheckDone) { showToast('작성자와 관리자만 달성 체크할 수 있어요'); return; }
        await patchItem('bucket', b.id, { done: !b.done });
      };
      top.querySelector('.vote-btn').onclick = async () => {
        const next = voted ? votes.filter(n => n !== me.name) : votes.concat([me.name]);
        await patchItem('bucket', b.id, { votes: next });
      };
      if (canManage(b.author, b.author_id)) {
        const bTools = document.createElement('div');
        bTools.className = 'card-tools';
        bTools.style.marginTop = '8px';
        const editBtn = document.createElement('button');
        editBtn.className = 'mini-btn';
        editBtn.textContent = '수정';
        editBtn.onclick = () => openEditBucketSheet(b);
        const delBtn = document.createElement('button');
        delBtn.className = 'mini-btn danger';
        delBtn.textContent = '삭제';
        delBtn.onclick = () => { confirmDelete(async () => { await deleteRow('bucket', b.id); }); };
        bTools.appendChild(editBtn);
        bTools.appendChild(delBtn);
        card.appendChild(top);
        card.appendChild(bTools);
      } else {
        card.appendChild(top);
      }
      card.appendChild(buildCommentsUI(b, 'bucket'));
      colBox.appendChild(card);
    });
    boardEl.appendChild(colBox);
  });
  mountPagedList(root, 'bucket', boardEl, pageInfo);
}

/* ---------- render all / tabs ---------- */
function renderAll() {
  if (!me) return;
  clearBucketTicker();
  // Whatever route showed this tab (tab click, swipe, notification sheet, deep link, push, restore),
  // showing it counts as accessing it → clear its NEW / comment badges immediately.
  if (document.visibilityState === 'visible' && !document.getElementById('appShell').hidden) markTabSeen(currentTab);
  renderHeaderAndNav();
  renderNotice();
  const main = document.getElementById('mainArea');
  main.innerHTML = '';
  if (currentTab === 'meetups') renderMeetups(main);
  else if (currentTab === 'calendar') renderCalendar(main);
  else if (currentTab === 'trips') renderTrips(main);
  else if (currentTab === 'board') renderBoard(main);
  else if (currentTab === 'notices') renderNotices(main);
  else renderBucket(main);
  if (pendingFocusItemId) {
    const targetEl = main.querySelector(`[data-item-id="${CSS.escape(pendingFocusItemId)}"]`);
    if (targetEl) {
      pendingFocusItemId = '';
      try {
        if (location.search.includes('item=')) history.replaceState(null, '', location.pathname);
      } catch {}
      setTimeout(() => {
        targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        targetEl.style.transition = 'box-shadow 0.25s ease';
        targetEl.style.boxShadow = '0 0 0 2px var(--accent)';
        setTimeout(() => { targetEl.style.boxShadow = ''; }, 1400);
      }, 80);
    }
  }
  checkPendingAlert();
  checkBetaEndNoticePopup();
  checkBirthdayPopup();
  checkBirthdayMessagesPopup();
  checkBirthdayReplyPopup();
  checkV1WelcomePopup();
  setupCommentReadObserver(); // v208: 화면에 실제로 보인 글의 새 댓글만 개별 읽음 처리
}

function switchTab(tab) {
  if (!ALL_TABS.includes(tab)) return;
  // v192: 탭을 새로 열면 그 탭의 목록은 1페이지부터 보여준다(딥링크·알림 점프는 paginateList가 해당 페이지로 전환).
  if (currentTab !== tab) listPageState[tab] = 1;
  currentTab = tab;
  markTabSeen(tab);
  renderAll();
  refreshAll(true);
}

document.querySelectorAll('[data-tab]').forEach(btn => {
  btn.onclick = () => switchTab(btn.dataset.tab);
});

(function setupTabSwipe() {
  const TAB_ORDER = ['calendar', 'meetups', 'board', 'bucket', 'trips', 'notices'];
  let sx = null, sy = null, st = 0, ignore = false, trackingH = false;
  const resetMotion = (animate) => {
    const main = document.getElementById('mainArea');
    if (!main) return;
    main.style.transition = animate ? 'transform 0.2s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.2s ease' : 'none';
    main.style.transform = 'translateX(0)';
    main.style.opacity = '1';
  };
  window.addEventListener('touchstart', (e) => {
    if (document.getElementById('appShell').hidden) { sx = null; return; }
    if (document.getElementById('sheetBackdrop').classList.contains('open')) { sx = null; return; }
    if (e.touches.length !== 1) { sx = null; return; }
    const tgt = e.target;
    const hasClosest = tgt && typeof tgt.closest === 'function';
    // v183/v185: never steal a horizontal swipe that starts inside 2~6-photo comment strips or previews,
    // the photo lightbox ([data-no-tab-swipe]), the photo view, or any horizontally scrollable box.
    // (1-photo comments no longer carry .comment-photo-strip, so their swipes pass through to tab switching.)
    if (hasClosest && tgt.closest('.comment-photo-strip, .comment-photo-preview, [data-no-tab-swipe], .mobile-tabs, input, textarea, select')) {
      ignore = true; sx = null; return;
    }
    let hScroll = hasClosest ? tgt.closest('.photo-strip') : null;
    let canHScroll = !!(hScroll && hScroll.scrollWidth > hScroll.clientWidth + 4);
    if (!canHScroll && hasClosest) {
      for (let el = tgt; el && el.nodeType === 1 && el !== document.body && el !== document.documentElement; el = el.parentElement) {
        if (el.scrollWidth > el.clientWidth + 4) {
          let ox = '';
          try { ox = getComputedStyle(el).overflowX; } catch (err) {}
          if (ox === 'auto' || ox === 'scroll' || ox === 'overlay') { canHScroll = true; break; }
        }
      }
    }
    ignore = canHScroll;
    if (ignore) { sx = null; return; }
    sx = e.touches[0].clientX;
    sy = e.touches[0].clientY;
    st = Date.now();
    trackingH = false;
  }, { passive: true });
  window.addEventListener('touchmove', (e) => {
    if (sx === null || ignore || !e.touches.length) return;
    const dx = e.touches[0].clientX - sx;
    const dy = e.touches[0].clientY - sy;
    if (Date.now() - st > 800) { sx = null; resetMotion(true); return; }
    if (!trackingH && Math.abs(dy) > 32 && Math.abs(dy) > Math.abs(dx)) { sx = null; return; }
    if (Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.1) trackingH = true;
    if (!trackingH) return;
    const idx = TAB_ORDER.indexOf(currentTab);
    const atEdge = (idx === 0 && dx > 0) || (idx === TAB_ORDER.length - 1 && dx < 0);
    const shift = Math.max(-72, Math.min(72, dx * (atEdge ? 0.22 : 0.5)));
    const main = document.getElementById('mainArea');
    if (main) {
      main.style.transition = 'none';
      main.style.transform = `translateX(${shift}px)`;
      main.style.opacity = String(Math.max(0.7, 1 - Math.abs(shift) / 220));
    }
    if (Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      sx = null; trackingH = false;
      const nextIdx = dx < 0 ? idx + 1 : idx - 1;
      if (nextIdx >= 0 && nextIdx < TAB_ORDER.length) {
        switchTab(TAB_ORDER[nextIdx]);
        window.scrollTo({ top: 0, behavior: 'smooth' });
        if (main) {
          main.style.transition = 'none';
          main.style.transform = `translateX(${dx < 0 ? 52 : -52}px)`;
          main.style.opacity = '0.65';
          requestAnimationFrame(() => requestAnimationFrame(() => resetMotion(true)));
        }
      } else {
        resetMotion(true);
      }
    }
  }, { passive: true });
  window.addEventListener('touchend', () => { if (trackingH) resetMotion(true); sx = null; trackingH = false; }, { passive: true });
  window.addEventListener('touchcancel', () => { if (trackingH) resetMotion(true); sx = null; trackingH = false; }, { passive: true });
})();

window.addEventListener('focus', maybeBackgroundRefresh);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { maybeBackgroundRefresh(); resumeCommentReadObserver(); /* v208 */ } else { disconnectCommentReadObserver(); /* v208: 화면을 벗어나면 타이머 정지 */ } });
function maybeBackgroundRefresh() {
  if (!me || document.getElementById('appShell').hidden) return;
  if (pickingFile || commentBusyCount > 0 || Object.keys(pendingCommentPhotos).length || Object.keys(pendingCommentCompressing).length) return;
  if (Object.values(pendingCommentDrafts).some(v => v && v.trim())) return;
  if (document.getElementById('sheetBackdrop').classList.contains('open')) return;
  const ae = document.activeElement;
  if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA')) return;
  // v193: pull read markers (e.g. '댓글 모두 읽음' tapped on another device) so the bell clears without a reload.
  refreshTabReads().then(changed => { if (changed && me) renderHeaderAndNav(); }).catch(() => {});
  refreshAll(true);
}

/* ---------- photos ---------- */
let heic2anyPromise = null;
function loadHeic2Any() {
  if (typeof window.heic2any === 'function') return Promise.resolve(window.heic2any);
  if (!heic2anyPromise) {
    heic2anyPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/heic2any@0.0.4/dist/heic2any.min.js';
      s.onload = () => typeof window.heic2any === 'function' ? resolve(window.heic2any) : reject(new Error('heic2any_missing'));
      s.onerror = () => { heic2anyPromise = null; reject(new Error('heic2any_load_fail')); };
      document.head.appendChild(s);
    });
  }
  return heic2anyPromise;
}

async function compressImageBlob(file, maxW = 1000, quality = 0.78) {
  const isHeic = /heic|heif/i.test(file.type || '') || /\.(heic|heif)$/i.test(file.name || '');
  let srcBlob = file;
  if (typeof createImageBitmap === 'function' && !isHeic) {
    try {
      const bitmap = await createImageBitmap(file);
      const scale = Math.min(1, maxW / bitmap.width);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      if (bitmap.close) bitmap.close();
      const blob = await new Promise(res => canvas.toBlob(res, 'image/jpeg', quality));
      if (blob) return blob;
    } catch {}
  }
  // Try native decode first (works on iOS Safari even for HEIC)
  try {
    const objUrl = URL.createObjectURL(srcBlob);
    try {
      const blob = await new Promise((resolve, reject) => {
        const img = new Image();
        img.onerror = () => reject(new Error('decode_fail'));
        img.onload = () => {
          const scale = Math.min(1, maxW / img.width);
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(img.width * scale));
          canvas.height = Math.max(1, Math.round(img.height * scale));
          canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
          canvas.toBlob(b => b ? resolve(b) : reject(new Error('canvas_fail')), 'image/jpeg', quality);
        };
        img.src = objUrl;
      });
      if (blob) return blob;
    } finally {
      URL.revokeObjectURL(objUrl);
    }
  } catch {}
  // Lazy-load HEIC decoder ONLY when needed (Galaxy/Android Chrome HEIC photos)
  if (isHeic) {
    try {
      const heic2any = await loadHeic2Any();
      const converted = await heic2any({ blob: file, toType: 'image/jpeg', quality: Math.min(0.88, quality + 0.08) });
      const jpegBlob = Array.isArray(converted) ? converted[0] : converted;
      if (jpegBlob) {
        srcBlob = jpegBlob;
        const objUrl = URL.createObjectURL(srcBlob);
        try {
          const resized = await new Promise((resolve, reject) => {
            const img = new Image();
            img.onerror = () => reject(new Error('heic_decode_fail'));
            img.onload = () => {
              const scale = Math.min(1, maxW / img.width);
              const canvas = document.createElement('canvas');
              canvas.width = Math.max(1, Math.round(img.width * scale));
              canvas.height = Math.max(1, Math.round(img.height * scale));
              canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
              canvas.toBlob(b => b ? resolve(b) : reject(new Error('canvas_fail')), 'image/jpeg', quality);
            };
            img.src = objUrl;
          });
          if (resized) return resized;
        } finally {
          URL.revokeObjectURL(objUrl);
        }
        return jpegBlob;
      }
    } catch {}
    throw new Error('HEIC 사진 자동 변환에 실패했어요. 스크린샷으로 올리거나 잠시 후 다시 시도해 주세요');
  }
  // Last-resort: if it's a normal JPEG/PNG/WebP under 8MB, upload original directly!
  const isStandard = /^image\/(jpeg|jpg|png|webp|gif)$/i.test(file.type || '') || /\.(jpe?g|png|webp|gif)$/i.test(file.name || '');
  if (isStandard && file.size > 0 && file.size <= 8 * 1024 * 1024) {
    return file;
  }
  throw new Error('이미지를 불러오지 못했어요 (용량이 너무 크거나 지원하지 않는 형식이에요)');
}

async function uploadPhotoBlob(blob) {
  const mime = (blob && blob.type && /^image\//.test(blob.type)) ? blob.type : 'image/jpeg';
  const ext = mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : mime.includes('gif') ? 'gif' : 'jpg';
  const path = `${me.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const { error } = await sb.storage.from(PHOTO_BUCKET).upload(path, blob, { contentType: mime, cacheControl: '31536000', upsert: false });
  if (error) throw new Error('사진 업로드 실패: ' + error.message);
  const { data } = sb.storage.from(PHOTO_BUCKET).getPublicUrl(path);
  return data.publicUrl;
}

function bindPhotoPicker(inputId, previewId, photosArr) {
  const inp = document.getElementById(inputId);
  const prev = document.getElementById(previewId);
  const draw = () => {
    prev.innerHTML = '';
    photosArr.forEach((p, idx) => {
      const w = document.createElement('div');
      w.className = 'photo-preview-wrap';
      const img = document.createElement('img');
      img.src = p.preview;
      img.alt = '';
      const rm = document.createElement('button');
      rm.className = 'photo-remove';
      rm.type = 'button';
      rm.textContent = '×';
      rm.onclick = () => { URL.revokeObjectURL(p.preview); photosArr.splice(idx, 1); draw(); };
      w.appendChild(img);
      w.appendChild(rm);
      prev.appendChild(w);
    });
  };
  inp.onchange = async () => {
    for (const f of Array.from(inp.files || [])) {
      if (photosArr.length >= 4) break;
      try {
        const blob = await compressImageBlob(f);
        photosArr.push({ blob, preview: URL.createObjectURL(blob) });
      } catch (e) { showToast('사진을 처리하지 못했어요: ' + f.name); }
    }
    inp.value = '';
    draw();
  };
}

async function uploadAll(photosArr) {
  const urls = [];
  for (const p of photosArr) {
    if (p.blob) urls.push(await uploadPhotoBlob(p.blob));
  }
  return urls;
}

/* ---------- sheets ---------- */
function buildUserGuideHTML() {
  /* v208: 이용 가이드 가독성 — 테섭 v267(.ug-*) 위계 이식 (태그 칩·본문 굵기 위계·섹션 여백).
     v209: 지난 버전에서 추가한 안내 2행을 빼고, 문구를 담백한 안내체로 정리, UI 라벨을 가리키는 이모지만 유지.
     색 규칙: 강조색은 실제 가리키는 대상의 색과 똑같을 때만 쓴다
       .ug-c-new = NEW 배지(#EF4444) · .ug-c-count = 새 댓글 개수 배지(var(--accent)) · .ug-c-pending = 모임 미선택 숫자 배지(#D97706)
     그 밖의 핵심 용어는 임의의 보라/주황이 아니라 굵기(<b>)로만 강조한다. */
  const row = (tag, text) => `
    <div class="ug-row">
      <span class="ug-tag">${tag}</span>
      <span class="ug-text">${text}</span>
    </div>`;
  const sec = (num, title, body, isOpen = false) => `
    <details class="ug-sec"${isOpen ? ' open' : ''}>
      <summary>
        <span class="ug-sec-left">
          <span class="ug-sec-num">${num}</span>
          <span class="ug-sec-title">${title}</span>
        </span>
        <span class="ug-arrow guide-arrow">▼</span>
      </summary>
      <div class="ug-sec-body">${body}</div>
    </details>`;
  return `
    <p class="ug-intro">항목을 누르면 안내가 펼쳐져요.</p>
    <div class="ug-list">
      <div class="ug-hero">
        <div class="ug-hero-title">홈 화면에 앱처럼 설치하기</div>
        <div class="ug-hero-sub">주소창 없이 열리고, <b>댓글·멘션 푸시 알림</b>도 받을 수 있어요.</div>
        <div class="ug-hero-rows">
          <div class="ug-hero-row"><b>아이폰 (Safari)</b> · 하단 <b>공유(□↑)</b> → <b>홈 화면에 추가</b></div>
          <div class="ug-hero-row"><b>갤럭시 (크롬·삼성인터넷)</b> · 메뉴(⋮ / ≡) → <b>홈 화면에 추가</b> 또는 <b>앱 설치</b></div>
        </div>
      </div>

      ${sec('01', '기본 조작', [
        row('화면 이동', '위쪽 메뉴 탭을 누르거나 화면을 좌우로 <b>스와이프</b>해 이동해요.'),
        row('새로고침', '화면 맨 위에서 아래로 당기면 최신 내용으로 다시 불러와요.'),
        row('새 글·댓글', '새 게시글은 <b class="ug-c-new">NEW</b>, 새 댓글은 <b class="ug-c-count">보라색 개수 숫자</b>, 모임 미선택은 <b class="ug-c-pending">주황색 숫자</b> 배지로 표시해요. (캘린더는 새 모임 글만 NEW)')
      ].join(''), true)}

      ${sec('02', '캘린더 (첫 화면)', [
        row('일정 터치', '일정이 있는 날짜를 누르면 <b>아래 상세 일정</b>으로 이동해요.'),
        row('빈 날 터치', '비어 있는 날짜를 누르면 <b>그 날짜로 새 모임</b>을 바로 잡을 수 있어요.'),
        row('강조 카드', '달력 아래 <b>오늘 / 다음 일정</b> 카드를 누르면 해당 모임으로 이동해요.'),
        row('공휴일·생일', '빨간 날은 <b>국가공휴일</b>, 🎂 표시는 <b>친구 생일</b>이에요.')
      ].join(''))}

      ${sec('03', '각 탭 활용하기', [
        row('모임참석', '참석·불참·미정을 버튼 한 번에 체크하고(<b>참석 → 미정 → 대기 → 불참</b> 순 자동 정렬), 정산 완료와 카톡 요약 복사를 할 수 있어요. 국내 장소는 <b>네이버지도</b>, 해외는 <b>구글맵</b>(쉼표로 구분하면 각각)으로 열려요. <b>여행 모임(✈️ 여행)</b>은 일정이 끝나면 <b>여행기록</b> 탭으로 자동 이전돼요.'),
        row('게시판', '카테고리는 <b>여행준비 · 모임 후기 · 자유</b>. 사진 첨부와 <b>공개 / 익명 / ☑️ 복수 선택</b> 투표를 만들 수 있어요. 복수 선택 투표는 <b>여러 개를 동시에</b> 고르고, 다시 누르면 철회돼요.'),
        row('버킷리스트', '함께 가고·해보고 싶은 일을 모으고 <b>하트(좋아요)</b>로 우선순위를 정해요. <b>달성 체크는 제안한 작성자와 관리자만</b> 할 수 있고, 미완료 중 <b>하트 1위</b>는 맨 위에 강조돼요. <b>동점이면 3.5초마다 번갈아</b> 보여줘요.'),
        row('여행기록', '모임 탭에서 만든 여행 모임이 끝나면 <b>자동으로 넘어와요</b>. 사진·후기를 수정할 수 있고, <b>참여 멤버만</b> 1~5점 별점을 매길 수 있으며 <b>평균 점수만</b> 공개돼요.'),
        row('공지사항', '계속 참고할 글을 모아 두는 곳이에요. 제목을 누르면 본문이 펼쳐지고, <b>중요 공지</b>는 상단 카드로 바로 이동해요.')
      ].join(''))}

      ${sec('04', '댓글 · 사진 · @멘션', [
        row('확인 창', '등록 버튼이나 엔터를 누르면 <b>“댓글을 등록할까요?”</b> 창이 먼저 떠요. 실수로 등록되는 것을 막아요.'),
        row('@멘션', '댓글창에 <b>@</b>만 치면 멤버 <b>이름</b> 목록이 떠서 선택할 수 있어요. 별명이 있는 멤버는 등록 후 <b>@ 없이 대표색 별명</b>으로 표시돼요.'),
        row('멘션 알림', '일반 댓글은 알림이 가지 않아요. <b>@이름</b>·<b>@별명</b>으로 지목된 멤버와 <b>새 게시글</b>에만 알림이 가요(중복 없음).'),
        row('사진 첨부', '사진 아이콘으로 댓글마다 <b>최대 6장</b>까지 한 번에 고르거나 나눠서 첨부할 수 있어요. 1~4장은 <b>한 줄 가로 배열</b>, 5~6장은 <b>옆으로 밀어서(스와이프)</b> 넘겨 볼 수 있고, 누르면 이전·다음으로 넘겨 볼 수 있어요. 갤럭시 <b>HEIC(고효율)</b> 사진도 자동 변환·압축돼요.<div style="margin-top:5px;line-height:1.55"><span class="warn">※ 댓글 사진은 등록 후 3개월(90일)이 지나면 매달 1일 자동 삭제돼요.</span> 본문 사진과 댓글 글자는 삭제되지 않아요.</div>'),
        row('수정·삭제', '댓글 오른쪽 <b>⋯</b> 버튼에서 <b>본인이 작성한 글·댓글만</b> 수정·삭제할 수 있어요. 수정해도 알림은 다시 가지 않아요.'),
        row('접기 보기', '댓글이 5개 이상이면 <b>최근 4개</b>만 먼저 보이고, 위 버튼으로 이전 댓글을 펼쳐요.')
      ].join(''))}

      ${sec('05', '내 폰 캘린더에 자동 연동하기', [
        row('아이폰', '캘린더 탭 맨 아래 <b>🍎 아이폰 캘린더 바로 추가</b> → 구독하기'),
        row('구글·갤럭시', '<b>📅 구글 캘린더 바로 추가</b> → 사용할 구글 계정 선택'),
        row('네이버', '<b>주소 복사</b> 후 PC 웹(calendar.naver.com) 구독 캘린더(+) → URL로 구독하기')
      ].join(''))}

      ${sec('06', '알림 소리 · 진동 설정', [
        row('알림 켜기', '<b>기본값은 꺼짐</b>이에요. 필요할 때 ⚙️ 개인 설정에서 <b>알림 켜기</b>를 누르세요.'),
        row('아이폰', '<b>설정 → 알림 → Quiet Log</b>에서 <b>배너 · 사운드</b>를 켜 주세요.<br>• 벨소리 모드: <i>사운드 및 햅틱 → 벨소리 시 햅틱 재생</i> 켜면 <b>소리+진동 함께</b><br>• 무음 모드: <i>무음 모드 시 햅틱 재생</i> 켜면 <b>진동만</b><br>• 조용히 받기: <i>사운드</i>만 끄면 배너만 떠요.'),
        row('갤럭시', '홈 화면 Quiet Log 아이콘 길게 누르기 → <b>ⓘ → 알림</b>(또는 브라우저 사이트 알림 설정).<br>• 소리 모드: 진동 옵션을 켜 두면 <b>소리+진동 함께</b><br>• 진동 모드: 진동만 / 무음 모드: 배너만 조용히 표시'),
        row('배너 클릭', '앱을 쓰는 중이든 닫혀 있든 <b>알림 배너를 누르면 해당 글로 바로 이동</b>해요.'),
        row('인앱 알림음', '앱을 보고 있을 때 알림이 오면 <b>짧은 두 음 알림음</b>이 배너와 함께 울려요. 백그라운드에서는 기기 기본 알림 소리를 써요.<br>• 아이폰은 그 세션에서 <b>한 번 터치한 뒤부터</b> 소리가 켜져요.')
      ].join(''))}

      ${sec('07', '개인 설정 · 내 정보', [
        row('개인 설정', '⚙️ 개인 설정에서 <b>푸시 알림(멘션·새 글·댓글)</b>, <b>화면 테마</b>, <b>탭 댓글 숫자</b>, <b>🕒 댓글 작성 시간 표시</b>, <b>알림창에 새 댓글 포함</b>을 바꿀 수 있어요.'),
        row('댓글 숫자', '탭의 안 읽은 댓글 개수 배지는 ⚙️ 개인 설정에서 <b>켜짐 / 꺼짐</b>을 바꿀 수 있어요.'),
        row('댓글 시간', '댓글 시각을 보려면 <b>⚙️ 개인 설정 → 🕒 댓글 작성 시간 표시</b>를 켜세요. <b>2026.12.29 09:05</b>처럼 <b>년.월.일 시:분</b>으로 표시되고, 오늘 댓글도 날짜가 함께 나와요. <b>기본은 꺼짐</b>이에요.'),
        row('모아보기', '상단 <b>💬 알림</b> 버튼은 기본 <b>꺼짐</b>이에요. <b>⚙️ 개인 설정 → 💬 알림창에 새 댓글 포함</b>을 켜면 전체 탭의 새 댓글을 최신순으로 한 번에 볼 수 있어요.'),
        row('아이콘 배지', '아이폰 홈 화면 앱은 새 글·멘션 알림 수만큼 <b>아이콘에 숫자</b>가 뜨고, 앱을 열면 자동으로 지워져요. (갤럭시는 OS 기본 배지)'),
        row('내 대표 색', '상단 <b>내 이름 버튼</b> → <b>내 정보</b>의 <b>💬 댓글 이름표 미리보기</b> 오른쪽 <b>대표색</b> 버튼을 누르면 <b>화이트~블랙 20색</b> 중 하나로 바꿀 수 있어요. 댓글 이름 배지·말풍선·멘션 등 <b>나를 구분하는 색</b>이고, 다른 멤버와 겹치지 않게 고를 수 있어요.'),
        row('프로필 사진', '내 정보 맨 위 <b>📷 프로필 사진</b> 버튼을 누르면 <b>📷 사진 업로드</b>·<b>기본 아바타</b>·<b>월간 보스 아바타</b>를 고르는 팝업이 열려요. 새 아바타는 매월 보스가 추가될 때마다 자동으로 열려요.'),
        row('화면 테마', '<b>다크모드</b>와 <b>일반(라이트)모드</b>를 언제든 바꿀 수 있어요.'),
        row('내 정보', '이름·생일(MM-DD)을 수정하고, 맨 위 <b>📷 프로필 사진</b>과 미리보기 오른쪽 <b>대표색</b>을 바꿔요. 생일 당일 첫 접속 때는 <b>축하 팝업</b>이 떠요.')
      ].join(''))}

      ${sec('08', '보안 & 익명성', [
        row('비밀번호', '단방향 암호화로 저장돼 <b>관리자도 볼 수 없어요.</b> 잊어버리면 로그인 화면에서 재설정하세요.'),
        row('익명·별점', '<b>익명 투표</b>와 여행 별점은 누가 선택했는지 <b>관리자 화면에서도 보이지 않아요.</b>'),
        row('폐쇄형 공간', '초대코드로 가입한 <b>우리 멤버만</b> 내용을 열람할 수 있어요.')
      ].join(''))}
    </div>
  `;
}

function bindGuideAccordions(rootEl) {
  rootEl.querySelectorAll('details').forEach(d => {
    const arrow = d.querySelector('.guide-arrow');
    const sync = () => { if (arrow) arrow.textContent = d.open ? '▲' : '▼'; };
    sync();
    d.addEventListener('toggle', sync);
  });
}

function openUserGuideSheet() {
  openSheet(`
    <div class="sheet-head"><h3 class="sheet-title">📖 Quiet Log 이용 가이드</h3><button class="icon-pill" data-close><svg class="glyph"><use href="#glyph-x"></use></svg></button></div>
    ${buildUserGuideHTML()}
    <div class="sheet-actions"><button class="primary-btn" data-close style="width:100%">닫기</button></div>
  `);
  bindGuideAccordions(sheet);
}

function getHistoryAwardRows() {
  let rows = [];
  const pick = (value) => { if (Array.isArray(value) && value.length) rows = value; };
  const pickAll = () => {
    try { if (typeof state !== 'undefined' && state) { pick(state.badgeAwards); if (!rows.length) pick(state.badge_awards); } } catch {}
    try { if (typeof window !== 'undefined' && window.state) { pick(window.state.badgeAwards); if (!rows.length) pick(window.state.badge_awards); } } catch {}
    try { if (typeof badgeAwards !== 'undefined') pick(badgeAwards); } catch {}
    try { if (typeof badge_awards !== 'undefined') pick(badge_awards); } catch {}
    try { if (typeof window !== 'undefined') { pick(window.badgeAwards); if (!rows.length) pick(window.badge_awards); } } catch {}
  };
  pickAll();
  return Array.isArray(rows) ? rows.filter(row => row && typeof row === 'object' && row.locked !== true && row.is_locked !== true && row.source !== 'manual') : [];
}

function historyRowTimestamp(row) {
  const raw = row && (row.created_at != null ? row.created_at : (row.awarded_at != null ? row.awarded_at : (row.date != null ? row.date : '')));
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw < 1e12 ? raw * 1000 : raw;
  const s = String(raw || '').trim();
  if (!s) return 0;
  if (/^\d+$/.test(s)) { const n = Number(s); return n < 1e12 ? n * 1000 : n; }
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return Date.parse(s + 'T00:00:00+09:00');
  const parsed = Date.parse(s);
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatHistoryDate(ts) {
  if (!Number.isFinite(ts) || ts <= 0) return '';
  const d = new Date(ts + 9 * 3600 * 1000);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

function historyWinnerNames(row) {
  const list = Array.isArray(row && row.winners) ? row.winners : [];
  return list.map(w => {
    if (typeof w === 'string') return w.trim();
    if (w && typeof w === 'object') return String(w.name || w.full_name || '').trim();
    return '';
  }).filter(Boolean);
}

function buildHistoryHTML() {
  const staticMilestones = [
    { date: '2027-01-01', version: 'v1.0.0', desc: 'Quiet Log 정식 오픈' }
  ];
  const entries = staticMilestones.map(m => ({
    kind: 'milestone', ts: Date.parse(m.date + 'T00:00:00+09:00'), date: m.date,
    version: m.version, desc: m.desc, upcoming: !!m.upcoming
  }));
  getHistoryAwardRows().forEach((row, idx) => {
    const badgeText = String(row.badge_text || row.badgeText || '').trim();
    const periodLabel = String(row.period_label || row.periodLabel || '').trim();
    const winners = historyWinnerNames(row);
    if (!badgeText && !periodLabel && !winners.length) return;
    const ts = historyRowTimestamp(row);
    entries.push({
      kind: 'award', ts, date: formatHistoryDate(ts), badgeText, periodLabel, winners,
      key: String(row.id || idx)
    });
  });
  entries.sort((a, b) => (b.ts - a.ts));
  const cards = entries.map(e => {
    if (e.kind === 'award') {
      return `
        <div class="history-item history-award" style="border:1.5px solid var(--accent);border-radius:14px;background:var(--accent-soft);padding:12px 14px;display:flex;flex-direction:column;gap:5px">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
            <span style="font-size:12.5px;font-weight:800;color:var(--accent)">🎉 ${esc(e.date)}</span>
            <span style="font-size:11px;font-weight:800;padding:2px 8px;border-radius:999px;background:var(--card);color:var(--accent);border:1px solid var(--border)">🏆 수상</span>
          </div>
          ${e.badgeText ? `<div style="font-size:14px;font-weight:800;color:var(--text);line-height:1.4">${esc(e.badgeText)}</div>` : ''}
          ${e.periodLabel ? `<div style="font-size:12px;font-weight:600;color:var(--quiet);line-height:1.45">${esc(e.periodLabel)}</div>` : ''}
          ${e.winners.length ? `<div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;margin-top:1px"><span style="font-size:11px;font-weight:700;color:var(--quiet)">수상자</span>${e.winners.map(name => `<span style="font-size:11.5px;font-weight:800;padding:2px 8px;border-radius:999px;background:var(--card);border:1px solid var(--border);color:var(--text)">${esc(name)}</span>`).join('')}</div>` : ''}
        </div>`;
    }
    return `
      <div class="history-item" style="border:${e.upcoming ? '1.5px solid var(--accent)' : '1px solid var(--border)'};border-radius:14px;background:${e.upcoming ? 'var(--accent-soft)' : 'var(--card)'};padding:12px 14px;display:flex;flex-direction:column;gap:6px">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
          <span style="display:inline-flex;align-items:center;gap:6px;font-size:12.5px;font-weight:800;color:${e.upcoming ? 'var(--accent)' : 'var(--text)'}"><span style="width:6px;height:6px;border-radius:999px;background:var(--accent);display:inline-block"></span>${esc(e.date)}</span>
          <span style="font-size:11px;font-weight:800;padding:2px 8px;border-radius:999px;background:${e.upcoming ? 'var(--accent)' : 'var(--accent-soft)'};color:${e.upcoming ? 'var(--on-accent)' : 'var(--accent)'}">${esc(e.version)}</span>
        </div>
        <div style="font-size:13px;color:var(--text);line-height:1.55">${esc(e.desc)}</div>
      </div>`;
  }).join('');
  return `
    <p style="margin:0;font-size:13px;color:var(--quiet);line-height:1.5">Quiet Log의 업데이트와 함께한 순간들을 최신순으로 모았어요.</p>
    <div class="history-list" style="display:flex;flex-direction:column;gap:9px">${cards}</div>`;
}

function openHistorySheet() {
  openSheet(`
    <div class="sheet-head"><h3 class="sheet-title">📜 Quiet Log 연혁</h3><button class="icon-pill" data-close><svg class="glyph"><use href="#glyph-x"></use></svg></button></div>
    ${buildHistoryHTML()}
    <div class="sheet-actions"><button class="primary-btn" data-close style="width:100%">닫기</button></div>
  `);
}

document.getElementById('settingsBtn').onclick = () => {
  openSheet(`
    <div class="sheet-head"><h3 class="sheet-title">⚙️ 개인 설정</h3><button class="icon-pill" data-close><svg class="glyph"><use href="#glyph-x"></use></svg></button></div>
    <div class="mini-section" style="padding:10px 12px">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
        <div>
          <div style="font-size:13px;font-weight:700">🔔 푸시 알림</div>
          <div id="setPushHint" style="font-size:11.5px;color:var(--muted);margin-top:2px">확인 중…</div>
        </div>
        <button class="mini-btn" id="setPushBtn" type="button" disabled>불러오는 중</button>
      </div>
      <div id="setPushPrefsBox" style="margin-top:9px;padding:2px 10px;border-radius:12px;background:var(--fill);opacity:.45">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 0;border-bottom:1px solid var(--border)">
          <div style="min-width:0">
            <div style="font-size:12.5px;font-weight:700">🔔 @멘션 알림</div>
            <div style="font-size:11px;color:var(--muted);margin-top:1px">누군가 나를 @멘션하면 알려줘요</div>
          </div>
          <button class="mini-btn" id="setNotifyMentionBtn" type="button" disabled style="flex-shrink:0;min-width:50px;justify-content:center">켜짐</button>
        </div>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 0;border-bottom:1px solid var(--border)">
          <div style="min-width:0">
            <div style="font-size:12.5px;font-weight:700">📝 새 글 알림</div>
            <div style="font-size:11px;color:var(--muted);margin-top:1px">새 글이 올라오면 알려줘요</div>
          </div>
          <button class="mini-btn" id="setNotifyNewPostBtn" type="button" disabled style="flex-shrink:0;min-width:50px;justify-content:center">켜짐</button>
        </div>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 0;border-bottom:1px solid var(--border)">
          <div style="min-width:0">
            <div style="font-size:12.5px;font-weight:700">💬 일반 댓글 알림</div>
            <div style="font-size:11px;color:var(--muted);margin-top:1px">댓글이 달리면 알려줘요 (@멘션된 사람은 제외)</div>
          </div>
          <button class="mini-btn" id="setNotifyCommentBtn" type="button" disabled style="flex-shrink:0;min-width:50px;justify-content:center">켜짐</button>
        </div>
        <div id="setNotifyOtherMentionRow" style="margin:6px 0 6px 16px;padding:2px 0 2px 10px;border-left:2px solid var(--border);display:flex;align-items:center;justify-content:space-between;gap:8px">
          <div style="min-width:0">
            <div style="font-size:12px;font-weight:700">↳ 내 멘션이 아닌 댓글 알림</div>
            <div id="setNotifyOtherMentionHint" style="font-size:11px;color:var(--muted);margin-top:1px">다른 멤버를 @멘션한 댓글도 알림 받아요</div>
          </div>
          <button class="mini-btn" id="setNotifyOtherMentionBtn" type="button" disabled style="flex-shrink:0;min-width:50px;justify-content:center">켜짐</button>
        </div>
      </div>
      <div id="setPushPrefsHint" style="display:none;font-size:11px;color:var(--muted);margin-top:6px">알림을 켜면 항목별로 받을지 고를 수 있어요</div>
    </div>
    <div class="mini-section" style="padding:10px 12px">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
        <div>
          <div style="font-size:13px;font-weight:700">🌙 화면 테마</div>
          <div id="setThemeHint" style="font-size:11.5px;color:var(--muted);margin-top:2px">${darkMode ? '현재 다크모드 사용 중' : '현재 일반(라이트)모드 사용 중'}</div>
        </div>
        <button class="mini-btn" id="setThemeBtn" type="button">${darkMode ? '일반모드로 전환' : '다크모드로 전환'}</button>
      </div>
    </div>
    <div class="mini-section" style="padding:10px 12px">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
        <div>
          <div style="font-size:13px;font-weight:700">💬 탭 댓글 숫자 표시</div>
          <div id="setCmtBadgeHint" style="font-size:11.5px;color:var(--muted);margin-top:2px">${showCommentBadge ? '탭에 안 읽은 댓글 개수를 표시해요' : '탭에 댓글 숫자를 표시하지 않아요'}</div>
        </div>
        <button class="mini-btn" id="setCmtBadgeBtn" type="button" style="${showCommentBadge ? 'background:var(--accent-soft);color:var(--accent);border-color:var(--accent)' : ''}">${showCommentBadge ? '켜짐' : '꺼짐'}</button>
      </div>
    </div>
    <div class="mini-section" style="padding:10px 12px">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
        <div>
          <div style="font-size:13px;font-weight:700">🕒 댓글 작성 시간 표시</div>
          <div id="setCmtTimeHint" style="font-size:11.5px;color:var(--muted);margin-top:2px">${showCommentTime ? '댓글에 단 시각을 년.월.일 시:분으로 함께 보여줘요' : '댓글에 시각을 표시하지 않아요'}</div>
        </div>
        <button class="mini-btn" id="setCmtTimeBtn" type="button" style="${showCommentTime ? 'background:var(--accent-soft);color:var(--accent);border-color:var(--accent)' : ''}">${showCommentTime ? '켜짐' : '꺼짐'}</button>
      </div>
    </div>
    <div class="mini-section" style="padding:10px 12px">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
        <div>
          <div style="font-size:13px;font-weight:700">💬 알림창에 새 댓글 포함</div>
          <div id="setNcBtnHint" style="font-size:11.5px;color:var(--muted);margin-top:2px">${showNewCommentsBtn ? '상단 💬에 참석 미선택 + 새 댓글을 같이 표시해요' : '기본은 꺼짐 · 참석 미선택만 표시 (켜면 새 댓글도 함께)'}</div>
        </div>
        <button class="mini-btn" id="setNcBtnToggle" type="button" style="${showNewCommentsBtn ? 'background:var(--accent-soft);color:var(--accent);border-color:var(--accent)' : ''}">${showNewCommentsBtn ? '켜짐' : '꺼짐'}</button>
      </div>
    </div>
    ${todayLocalYMD() >= '2027-01-01' ? '<button class="ghost-btn" id="setHistoryBtn" type="button" style="width:100%;justify-content:center">📜 Quiet Log 연혁</button>' : ''}
    <div style="text-align:center;font-size:11.5px;color:var(--faint);padding-top:2px;line-height:1.45">Quiet Log <b>${esc(APP_VERSION)}</b><br>${new Date().getFullYear() >= 2027 ? '정식 운영 중 🎉' : '2027.01.01 v1.0.0 정식 오픈 예정'}${isAdmin() ? '<div style="margin-top:6px"><button class="mini-btn" id="previewV1Btn" type="button">🎉 v1.0 오픈 배너 미리보기</button></div>' : ''}</div>
    <div class="sheet-actions"><button class="primary-btn" data-close style="width:100%">닫기</button></div>
  `, () => {
    const hBtn = document.getElementById('setHistoryBtn');
    if (hBtn) hBtn.onclick = () => openHistorySheet();
    const pv1Btn = document.getElementById('previewV1Btn');
    if (pv1Btn) pv1Btn.onclick = () => { closeSheet(); openV1WelcomeModal(true); };
    const pBtn = document.getElementById('setPushBtn');
    const pHint = document.getElementById('setPushHint');
    const prefsBox = document.getElementById('setPushPrefsBox');
    const prefsHint = document.getElementById('setPushPrefsHint');
    let pushOn = false;
    const applyPrefsUI = () => {
      const subLocked = !pushOn || !pushPrefs.comment; // 하위 토글은 마스터 알림·일반 댓글 알림이 꺼지면 비활성
      PUSH_PREF_FIELDS.forEach(f => {
        const b = document.getElementById(f.btnId);
        const isSub = f.key === 'otherMentionComment';
        const on = !!pushPrefs[f.key];
        if (b) {
          b.textContent = on ? '켜짐' : '꺼짐';
          b.style.background = on ? 'var(--accent-soft)' : '';
          b.style.color = on ? 'var(--accent)' : '';
          b.style.borderColor = on ? 'var(--accent)' : '';
          b.disabled = !pushOn || (isSub && subLocked);
        }
        if (isSub) {
          const row = document.getElementById('setNotifyOtherMentionRow');
          if (row) row.style.opacity = subLocked ? '.45' : '1';
          const subHint = document.getElementById('setNotifyOtherMentionHint');
          if (subHint) subHint.textContent = on ? '다른 멤버를 @멘션한 댓글도 알림 받아요' : '나를 @멘션하거나 멘션 없는 댓글만 받아요';
        }
      });
      if (prefsBox) prefsBox.style.opacity = pushOn ? '1' : '.45';
      if (prefsHint) prefsHint.style.display = pushOn ? 'none' : 'block';
    };
    applyPrefsUI();
    PUSH_PREF_FIELDS.forEach(f => {
      const b = document.getElementById(f.btnId);
      if (!b) return;
      b.onclick = async () => {
        if (!pushOn) return;
        if (f.key === 'otherMentionComment' && !pushPrefs.comment) return;
        pushPrefs[f.key] = !pushPrefs[f.key];
        writePushPrefLS(f.lsKey, pushPrefs[f.key]);
        applyPrefsUI();
        const res = await savePushPrefsToServer();
        if (res.missing) showToast('이 기기에는 적용됐어요 · 서버 반영은 준비 중이에요');
        else if (!res.ok) showToast('알림 설정 저장에 실패했어요');
      };
    });
    if (pBtn && pHint) {
      const syncPushUI = async () => {
        const st = await getMyPushStatus();
        if (!st.supported) {
          pushOn = false;
          pBtn.textContent = '미지원';
          pBtn.disabled = true;
          pHint.textContent = '아이폰은 홈 화면에 추가한 앱에서 켤 수 있어요';
          applyPrefsUI();
          return;
        }
        await loadPushPrefsFromServer();
        pushOn = st.enabled;
        pBtn.disabled = false;
        pBtn.textContent = pushOn ? '알림 끄기' : '알림 켜기';
        pBtn.style.background = pushOn ? 'var(--accent-soft)' : '';
        pBtn.style.color = pushOn ? 'var(--accent)' : '';
        pBtn.style.borderColor = pushOn ? 'var(--accent)' : '';
        pHint.textContent = pushOn ? '새 글 · @멘션 · 댓글 알림을 받아요' : '기본은 꺼짐 · 원할 때만 켜서 받아요';
        applyPrefsUI();
      };
      syncPushUI();
      pBtn.onclick = async () => {
        pBtn.disabled = true;
        await toggleMyPush(!pushOn);
        await syncPushUI();
      };
    }
    const tBtn = document.getElementById('setThemeBtn');
    const tHint = document.getElementById('setThemeHint');
    if (tBtn && tHint) {
      tBtn.onclick = () => {
        darkMode = !darkMode;
        saveLS('dark', darkMode);
        applyTheme();
        tBtn.textContent = darkMode ? '일반모드로 전환' : '다크모드로 전환';
        tHint.textContent = darkMode ? '현재 다크모드 사용 중' : '현재 일반(라이트)모드 사용 중';
      };
    }
    const cbBtn = document.getElementById('setCmtBadgeBtn');
    const cbHint = document.getElementById('setCmtBadgeHint');
    if (cbBtn && cbHint) {
      cbBtn.onclick = () => {
        showCommentBadge = !showCommentBadge;
        try { localStorage.setItem('ql_show_comment_badge', showCommentBadge ? '1' : '0'); } catch {}
        cbBtn.textContent = showCommentBadge ? '켜짐' : '꺼짐';
        cbBtn.style.background = showCommentBadge ? 'var(--accent-soft)' : '';
        cbBtn.style.color = showCommentBadge ? 'var(--accent)' : '';
        cbBtn.style.borderColor = showCommentBadge ? 'var(--accent)' : '';
        cbHint.textContent = showCommentBadge ? '탭에 안 읽은 댓글 개수를 표시해요' : '탭에 댓글 숫자를 표시하지 않아요';
        renderHeaderAndNav();
      };
    }
    const ctBtn = document.getElementById('setCmtTimeBtn');
    const ctHint = document.getElementById('setCmtTimeHint');
    if (ctBtn && ctHint) {
      ctBtn.onclick = () => {
        showCommentTime = !showCommentTime;
        try { localStorage.setItem('ql_show_comment_time', showCommentTime ? '1' : '0'); } catch {}
        ctBtn.textContent = showCommentTime ? '켜짐' : '꺼짐';
        ctBtn.style.background = showCommentTime ? 'var(--accent-soft)' : '';
        ctBtn.style.color = showCommentTime ? 'var(--accent)' : '';
        ctBtn.style.borderColor = showCommentTime ? 'var(--accent)' : '';
        ctHint.textContent = showCommentTime ? '댓글에 단 시각을 년.월.일 시:분으로 함께 보여줘요' : '댓글에 시각을 표시하지 않아요';
        // v201: 설정을 바꾸면 댓글이 즉시 다시 그려진다(모달 뒤 페이지 스크롤 위치는 그대로)
        const anchor = captureScrollAnchor('');
        renderAll();
        restoreScrollAnchor(anchor);
      };
    }
    const ncToggle = document.getElementById('setNcBtnToggle');
    const ncHint = document.getElementById('setNcBtnHint');
    if (ncToggle && ncHint) {
      ncToggle.onclick = () => {
        showNewCommentsBtn = !showNewCommentsBtn;
        try { localStorage.setItem('ql_show_new_comments_btn', showNewCommentsBtn ? '1' : '0'); } catch {}
        ncToggle.textContent = showNewCommentsBtn ? '켜짐' : '꺼짐';
        ncToggle.style.background = showNewCommentsBtn ? 'var(--accent-soft)' : '';
        ncToggle.style.color = showNewCommentsBtn ? 'var(--accent)' : '';
        ncToggle.style.borderColor = showNewCommentsBtn ? 'var(--accent)' : '';
        ncHint.textContent = showNewCommentsBtn ? '상단 💬에 참석 미선택 + 새 댓글을 같이 표시해요' : '기본은 꺼짐 · 참석 미선택만 표시 (켜면 새 댓글도 함께)';
        renderHeaderAndNav();
      };
    }
  });
};

function openMyInfoSheet() {
  openSheet(`
    <div class="sheet-head"><h3 class="sheet-title">내 정보</h3><button class="icon-pill" data-close><svg class="glyph"><use href="#glyph-x"></use></svg></button></div>
    <div class="mi-top">
      <div class="mi-head">
        <span class="mi-avatar-slot" id="meAvatarSlot">${memberAvatarHtml(me, 44, me.color || '#9333EA')}</span>
        <div class="mi-id">
          <div class="mi-name">${esc(me.name)} <span class="badge ${isAdmin() ? 'blue' : ''}" style="margin-left:4px">${isAdmin() ? '관리자' : '멤버'}</span></div>
          <div class="item-meta" style="margin-top:2px"><span>${esc(myEmail)}</span></div>
        </div>
        <button type="button" class="mi-chipbtn" id="meAvatarOpenBtn" aria-haspopup="dialog" aria-label="프로필 사진 변경">📷 프로필 사진</button>
      </div>
    </div>
    <div class="np-row" id="meNameplateRow">
      <div class="np-card" id="meNameplatePreview">
        <div class="np-cap">💬 댓글 이름표 미리보기</div>
        <div class="np-line">
          <span class="np-chip" id="meNpChip"></span>
          <span class="np-bubble" id="meNpBubble">오늘 모임 진짜 좋았어! 다음에 또 가자 🎉</span>
        </div>
      </div>
      <button type="button" class="mi-chipbtn" id="meColorToggle" aria-expanded="false" aria-controls="meColorPanel" aria-label="대표색 설정 열기">
        <span class="mi-color-swatch" id="meColorSwatch"></span>
        <span>대표색</span>
        <svg class="mi-color-chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>
      </button>
    </div>
    <div class="mi-color-panel" id="meColorPanel">
      <div class="mi-color-inner">
        <div class="mi-color-box">
          <div class="mi-color-cap">🎨 대표색 <span class="mi-color-cap-sub">(화이트~블랙 20색)</span></div>
          <div class="mi-color-grid" id="meInfoColorPick"></div>
          <div class="mi-color-hint">댓글 이름 배지·말풍선·멘션 등 나를 구분하는 고유 색이에요. 다른 멤버와 겹치지 않게 고를 수 있어요.</div>
        </div>
      </div>
    </div>
    <div class="field"><label>이름 (성 포함 · 앱에는 이름만 표시)</label><input id="meNameInp" placeholder="예: 홍길동" value="${esc(me.full_name || me.name || '')}"></div>
    <div class="field"><label>생일 (MM-DD · 캘린더에 🎂로 표시돼요)</label><input id="meBday" maxlength="5" inputmode="numeric" placeholder="예: 12-28" value="${esc(me.birthday_mmdd || '')}"></div>
    ${(() => {
      const myBdayToday = isTodayMyBirthday();
      const received = myBdayToday ? bdayMsgsToMe() : [];
      const targets = todayBirthdayMembers().filter(p => p.id !== me.id);
      if (!myBdayToday && !targets.length) return '';
      const unreadN = received.filter(m => !m.is_read).length;
      return `<div class="mini-section" style="padding:10px 12px">
        <div class="mini-head"><span>🎂 오늘 생일</span>${myBdayToday ? '<span class="badge pink">오늘 내 생일</span>' : ''}</div>
        ${myBdayToday ? `<button class="mini-btn" id="meBdayInboxBtn" type="button" style="justify-content:center;${unreadN ? 'background:var(--accent-soft);color:var(--accent);border-color:var(--accent)' : ''}">🎂 받은 축하 (${received.length})${unreadN ? ` · 새 메시지 ${unreadN}통` : ''}</button>` : ''}
        ${targets.map(p => {
          const sentN = bdayMsgsFromMeTo(p.id).length;
          return `<button class="mini-btn" type="button" data-me-bday-send="${esc(p.id)}" style="justify-content:center;margin-top:6px;background:var(--accent-soft);color:var(--accent);border-color:var(--accent)">${sentN ? `💌 ${esc(p.name)} 님에게 보낸 메시지 있음 (${sentN}) · 더 보내기` : `💌 ${esc(p.name)} 님에게 생일 축하 메시지 보내기`}</button>`;
        }).join('')}
      </div>`;
    })()}
    ${(notice.text || '').trim() && isNoticeCollapsed((notice.text || '').trim()) ? `<button class="mini-btn" id="reopenNoticeBtn" type="button" style="align-self:flex-start">📢 오늘 접어둔 공지 다시 보기</button>` : ''}
    <div class="sheet-actions"><button class="ghost-btn" data-close>닫기</button><button class="primary-btn" id="meSaveBday">내 정보 저장</button></div>
    <div class="mini-section">
      <div class="mini-head"><span>🔑 초대코드</span><button class="mini-btn" id="copyInvite">복사</button></div>
      <div style="font-size:20px;font-weight:800;letter-spacing:.08em">${esc(inviteCode || '-')}</div>
      <div class="item-meta" style="margin-top:0">친구에게 초대코드와 사이트 주소(${esc(location.origin + location.pathname)})를 보내면 함께 가입할 수 있어요.</div>
    </div>
    ${isAdmin() ? `
    <div class="mini-section">
      <div class="mini-head"><span>📢 한 줄 공지 관리 (관리자 전용)</span></div>
      <div class="field"><input id="admNoticeInp" placeholder="비워 두면 메인 화면에서 숨겨져요" value="${esc(notice.text || '')}"></div>
      <div style="display:flex;gap:8px;justify-content:flex-end">
        ${(notice.text || '').trim() ? `<button class="mini-btn danger" id="admNoticeDel" type="button">지우기</button>` : ''}
        <button class="mini-btn" id="admNoticeSave" type="button" style="background:var(--accent-soft);color:var(--accent);border-color:var(--accent)">저장</button>
      </div>
    </div>
    <div class="mini-section">
      <div class="mini-head"><span>✏️ 모임 이름 (관리자 전용)</span></div>
      <div style="display:flex;gap:6px;align-items:center">
        <input id="admGroupInp" style="flex:1;min-width:0;border:1px solid var(--border);border-radius:10px;padding:8px 10px;font-size:13px;background:var(--ground);color:var(--text)" value="${esc(groupName)}">
        <button class="mini-btn" id="admGroupSave" type="button" style="background:var(--accent-soft);color:var(--accent);border-color:var(--accent)">저장</button>
      </div>
    </div>
    <div class="mini-section">
      <div class="mini-head"><span>🛡️ 멤버 관리 (관리자 전용)</span></div>
      <div id="adminMemberList" style="display:flex;flex-direction:column;gap:8px"></div>
    </div>` : ''}
    <div class="sheet-actions"><button class="ghost-btn" id="signOutBtn" style="color:#DC2626">로그아웃</button></div>
  `, () => {
    const meColorBox = document.getElementById('meInfoColorPick');
    const drawNpPreview = (hex) => {
      const chip = document.getElementById('meNpChip');
      const bub = document.getElementById('meNpBubble');
      const sw = document.getElementById('meColorSwatch');
      if (chip) { chip.textContent = me.name; chip.style.cssText = `display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;padding:5px 9px;border-radius:10px;${memberChipStyle(hex)};font-weight:700;font-size:12px;line-height:1.2;white-space:nowrap`; }
      if (bub) bub.style.cssText = `flex:1;min-width:0;padding:6px 10px;border-radius:10px;font-size:13px;line-height:1.35;color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;${memberBubbleStyle(hex)}`;
      if (sw) sw.style.background = hex;
    };
    drawNpPreview(me.color || '#9333EA');
    if (meColorBox) buildProfileColorPicker(meColorBox, {
      onChange: (hex) => {
        drawNpPreview(hex);
        const slot = document.getElementById('meAvatarSlot');
        if (slot) slot.innerHTML = memberAvatarHtml(me, 44, hex);
      }
    });
    const colorToggle = document.getElementById('meColorToggle');
    const colorPanel = document.getElementById('meColorPanel');
    if (colorToggle && colorPanel) colorToggle.onclick = () => {
      const open = !colorPanel.classList.contains('open');
      colorPanel.classList.toggle('open', open);
      colorToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      colorToggle.setAttribute('aria-label', open ? '대표색 설정 닫기' : '대표색 설정 열기');
    };
    const avatarOpenBtn = document.getElementById('meAvatarOpenBtn');
    if (avatarOpenBtn) avatarOpenBtn.onclick = () => openAvatarPickerModal();
    const meInboxBtn = document.getElementById('meBdayInboxBtn');
    if (meInboxBtn) meInboxBtn.onclick = () => { closeSheet(); openBirthdayInboxSheet(bdayMsgsToMe()); };
    sheet.querySelectorAll('[data-me-bday-send]').forEach(b => {
      b.onclick = () => {
        const t = members.find(p => p.id === b.dataset.meBdaySend);
        if (t) { closeSheet(); openBirthdaySendFlow([t]); }
      };
    });
    const reopenBtn = document.getElementById('reopenNoticeBtn');
    if (reopenBtn) reopenBtn.onclick = () => {
      setNoticeCollapsed((notice.text || '').trim(), false);
      closeSheet();
      showToast('공지를 다시 펼쳤어요');
    };
    if (isAdmin()) {
      const gSave = document.getElementById('admGroupSave');
      if (gSave) gSave.onclick = async () => {
        const v = document.getElementById('admGroupInp').value.trim();
        if (!v) return;
        groupName = v;
        renderAll();
        closeSheet();
        const { error } = await sb.from('workspace_settings').update({ group_name: v }).eq('id', 1);
        if (error) { showToast('저장 실패: ' + error.message); await refreshAll(true); return; }
        showToast('모임 이름을 바꿨어요');
      };
      const nSave = document.getElementById('admNoticeSave');
      if (nSave) nSave.onclick = async () => {
        const txt = document.getElementById('admNoticeInp').value.trim();
        notice.text = txt;
        renderNotice();
        closeSheet();
        const { error } = await sb.from('workspace_settings').update({ notice_text: txt }).eq('id', 1);
        if (error) { showToast('저장 실패: ' + error.message); await refreshAll(true); return; }
        showToast(txt ? '공지를 저장했어요' : '공지를 지웠어요');
      };
      const nDel = document.getElementById('admNoticeDel');
      if (nDel) nDel.onclick = async () => {
        notice.text = '';
        renderNotice();
        closeSheet();
        const { error } = await sb.from('workspace_settings').update({ notice_text: '' }).eq('id', 1);
        if (error) { showToast('삭제 실패: ' + error.message); await refreshAll(true); return; }
        showToast('공지를 지웠어요');
      };
    }
    const adminList = document.getElementById('adminMemberList');
    if (adminList && isAdmin()) {
      const others = members.filter(p => p.id !== me.id);
      if (!others.length) {
        adminList.innerHTML = '<div class="item-meta" style="margin:0">아직 다른 가입 멤버가 없어요.</div>';
      } else {
        const renderAdminRows = (pushSet) => {
          adminList.innerHTML = '';
          const openNickSheet = (target) => {
            openSheet(`
              <div class="sheet-head"><h3 class="sheet-title">🏷️ ${esc(target.name)} 님 멘션 별명</h3><button class="icon-pill" data-close><svg class="glyph"><use href="#glyph-x"></use></svg></button></div>
              <div class="field"><label>별명 (쉼표로 여러 개 입력 가능 · @별명으로 멘션 연동)</label><input id="admNickInp" value="${esc(target.nickname || '')}" placeholder="예: 대장, 멍충이"></div>
              <div class="sheet-actions"><button class="ghost-btn" data-close>취소</button><button class="primary-btn" id="admNickSave">저장</button></div>
            `, () => {
              document.getElementById('admNickSave').onclick = async () => {
                const nk = document.getElementById('admNickInp').value.split(',').map(s => s.trim()).filter(Boolean).join(', ');
                const { error } = await sb.rpc('set_member_nickname', { target_id: target.id, new_nickname: nk });
                if (error) { showToast('저장 실패: ' + error.message); return; }
                showToast(nk ? `별명을 저장했어요 (@${nk.split(',')[0].trim()} 멘션 가능!)` : '별명을 비웠어요');
                closeSheet();
                await refreshAll(true);
              };
            });
          };
          const meEntry = members.find(p => p.id === me.id);
          const btnMiniCss = 'flex-shrink:0;white-space:nowrap;padding:0 8px;min-height:28px;font-size:11.5px';
          if (meEntry) {
            const myRow = document.createElement('div');
            myRow.style.cssText = 'display:flex;flex-direction:column;gap:4px;padding:8px 10px;border-radius:10px;background:var(--accent-soft)';
            const myTop = document.createElement('div');
            myTop.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px';
            const myPushBadge = pushSet
              ? (pushSet.has(meEntry.id)
                ? '<span style="font-size:11px;font-weight:700;padding:1px 6px;border-radius:999px;background:#DCFCE7;color:#15803D;margin-left:4px">🔔</span>'
                : '<span style="font-size:11px;padding:1px 6px;border-radius:999px;background:var(--fill);color:var(--muted);margin-left:4px">🔕</span>')
              : '';
            myTop.innerHTML = `<span style="font-size:13px;font-weight:700;flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(meEntry.full_name || meEntry.name)} <span style="font-size:11px;color:var(--accent)">(나)</span>${myPushBadge}</span>`;
            const myNickBtn = document.createElement('button');
            myNickBtn.className = 'mini-btn';
            myNickBtn.style.cssText = btnMiniCss;
            myNickBtn.textContent = '별명';
            myNickBtn.onclick = () => openNickSheet(meEntry);
            myTop.appendChild(myNickBtn);
            myRow.appendChild(myTop);
            if (meEntry.nickname) {
              const myNickLine = document.createElement('div');
              myNickLine.style.cssText = 'font-size:11.5px;color:var(--quiet);line-height:1.4;word-break:break-word';
              myNickLine.textContent = `🏷️ ${meEntry.nickname}`;
              myRow.appendChild(myNickLine);
            }
            adminList.appendChild(myRow);
          }
          others.forEach(p => {
            const row = document.createElement('div');
            row.style.cssText = 'display:flex;flex-direction:column;gap:5px;padding:8px 10px;border-radius:10px;background:var(--card)';
            const topLine = document.createElement('div');
            topLine.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:6px';
            const pushBadge = pushSet
              ? (pushSet.has(p.id)
                ? '<span style="font-size:11px;font-weight:700;padding:1px 6px;border-radius:999px;background:#DCFCE7;color:#15803D;margin-left:3px">🔔</span>'
                : '<span style="font-size:11px;padding:1px 6px;border-radius:999px;background:var(--fill);color:var(--muted);margin-left:3px">🔕</span>')
              : '';
            topLine.innerHTML = `<span style="font-size:13px;font-weight:600;flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(p.full_name || p.name)}${p.birthday_mmdd ? ` <span style="color:var(--muted);font-weight:500;font-size:12px">(${esc(p.birthday_mmdd)})</span>` : ''}${pushBadge}</span>`;
            const btnGrp = document.createElement('div');
            btnGrp.style.cssText = 'display:flex;align-items:center;gap:4px;flex-shrink:0';
            const renBtn = document.createElement('button');
            renBtn.className = 'mini-btn';
            renBtn.style.cssText = btnMiniCss;
            renBtn.textContent = '이름';
            renBtn.onclick = () => {
              openSheet(`
                <div class="sheet-head"><h3 class="sheet-title">멤버 이름 수정</h3><button class="icon-pill" data-close><svg class="glyph"><use href="#glyph-x"></use></svg></button></div>
                <div class="field"><label>새 이름 (성 포함 · 앱에는 이름만 표시)</label><input id="admRenInp" value="${esc(p.full_name || p.name || '')}" placeholder="예: 홍길동"></div>
                <div class="sheet-actions"><button class="ghost-btn" data-close>취소</button><button class="primary-btn" id="admRenSave">저장</button></div>
              `, () => {
                document.getElementById('admRenSave').onclick = async () => {
                  const nm = document.getElementById('admRenInp').value.trim();
                  if (!nm) { showToast('이름을 입력해 주세요'); return; }
                  const { error } = await sb.from('profiles').update({ name: nm }).eq('id', p.id);
                  if (error) { showToast('수정 실패: ' + error.message); return; }
                  showToast('이름을 수정했어요');
                  closeSheet();
                  await refreshAll(true);
                };
              });
            };
            btnGrp.appendChild(renBtn);
            const nickBtn = document.createElement('button');
            nickBtn.className = 'mini-btn';
            nickBtn.style.cssText = btnMiniCss;
            nickBtn.textContent = '별명';
            nickBtn.onclick = () => openNickSheet(p);
            btnGrp.appendChild(nickBtn);
            const warnBtn = document.createElement('button');
            warnBtn.className = 'mini-btn';
            warnBtn.style.cssText = btnMiniCss + ';color:#B45309;border-color:#FCD34D;background:#FEF3C7';
            warnBtn.textContent = '경고';
            warnBtn.onclick = () => {
              openSheet(`
                <div class="sheet-head"><h3 class="sheet-title">⚠️ ${esc(p.name)} 님에게 경고 팝업</h3><button class="icon-pill" data-close><svg class="glyph"><use href="#glyph-x"></use></svg></button></div>
                <div class="field"><label>전달할 안내 문구 (접속 시 화면에 바로 떠요)</label><textarea id="admWarnInp" rows="3" placeholder="예: 욕설 금지! 바르고 고운 말 쓰기 😊"></textarea></div>
                <div class="sheet-actions">
                  <button class="ghost-btn" id="admWarnPrev" type="button">미리보기</button>
                  <button class="ghost-btn" data-close>취소</button>
                  <button class="primary-btn" id="admWarnSend">보내기</button>
                </div>
              `, () => {
                document.getElementById('admWarnPrev').onclick = () => {
                  const msg = document.getElementById('admWarnInp').value.trim() || '예시: 욕설 금지! 바르고 고운 말 쓰기 😊';
                  openSheet(`
                    <div class="sheet-head"><h3 class="sheet-title" style="color:#DC2626">⚠️ 관리자 안내 (미리보기)</h3></div>
                    <div style="padding:14px;border-radius:12px;background:#FEF2F2;border:1px solid #FECACA;color:#991B1B;font-size:14.5px;font-weight:600;line-height:1.55;white-space:pre-wrap">${esc(msg)}</div>
                    <div class="sheet-actions"><button class="primary-btn" data-close style="width:100%">확인했어요</button></div>
                  `);
                };
                document.getElementById('admWarnSend').onclick = async () => {
                  const msg = document.getElementById('admWarnInp').value.trim();
                  if (!msg) { showToast('문구를 입력해 주세요'); return; }
                  const { error } = await sb.rpc('send_member_alert', { target_id: p.id, msg });
                  if (error) { showToast('전송 실패: ' + error.message); return; }
                  sendAlertPush(p.id, msg);
                  closeSheet();
                  showToast(`${p.name} 님에게 경고 팝업과 알림을 보냈어요`);
                };
              });
            };
            btnGrp.appendChild(warnBtn);
            // v194: 관리자 회원 삭제 버튼 제거 (실수 방지 — 삭제가 필요하면 피클에게 요청)
            topLine.appendChild(btnGrp);
            row.appendChild(topLine);
            if (p.nickname) {
              const nickLine = document.createElement('div');
              nickLine.style.cssText = 'font-size:11.5px;color:var(--quiet);line-height:1.4;word-break:break-word';
              nickLine.textContent = `🏷️ ${p.nickname}`;
              row.appendChild(nickLine);
            }
            adminList.appendChild(row);
          });
        };
        renderAdminRows(null);
        sb.rpc('get_push_enabled_users').then(({ data }) => {
          if (Array.isArray(data)) renderAdminRows(new Set(data));
        });
      }
    }
    document.getElementById('meSaveBday').onclick = async () => {
      const nm = document.getElementById('meNameInp').value.trim();
      if (!nm) { showToast('이름을 입력해 주세요'); return; }
      const v = normBday(document.getElementById('meBday').value);
      if (v && !validBday(v)) { showToast('생일은 MM-DD 형식으로 입력해 주세요. 예: 12-28'); return; }
      if (!v) { showToast('생일을 입력해 주세요'); return; }
      const { error } = await sb.from('profiles').update({ name: nm, birthday_mmdd: v }).eq('id', me.id);
      if (error) {
        if (error.code === '23505') showToast('방금 다른 멤버가 먼저 선택한 색이에요. 다른 색을 골라 주세요');
        else showToast('저장 실패: ' + error.message);
        return;
      }
      showToast('저장했어요');
      closeSheet();
      await refreshAll(true);
    };
    document.getElementById('copyInvite').onclick = async () => {
      let ok = await copyText(inviteCode || '');
      if (!ok) {
        const ta = document.createElement('textarea');
        ta.value = inviteCode || '';
        ta.style.cssText = 'position:fixed;opacity:0;left:-9999px';
        document.body.appendChild(ta);
        ok = legacyCopy(ta);
        ta.remove();
      }
      showToast(ok ? '초대코드를 복사했어요!' : `초대코드: ${inviteCode}`);
    };
    document.getElementById('signOutBtn').onclick = async () => {
      closeSheet();
      await sb.auth.signOut();
      me = null;
      disconnectCommentReadObserver();
      showAuth('signin');
    };
  });
}
document.getElementById('membersBtn').onclick = openMyInfoSheet;

function openAddMeetupSheet(prefillDate) {
  const d = new Date(); d.setDate(d.getDate() + 7);
  const defDate = (typeof prefillDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(prefillDate))
    ? prefillDate
    : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  let selectedCat = 'meetup';
  openSheet(`
    <div class="sheet-head"><h3 class="sheet-title">새 모임 잡기</h3><button class="icon-pill" data-close><svg class="glyph"><use href="#glyph-x"></use></svg></button></div>
    <div class="field">
      <label>유형</label>
      <div style="display:flex;gap:8px">
        <button type="button" class="cat-chip on" id="mCatMeetup" style="flex:1;justify-content:center">🍻 일반 모임</button>
        <button type="button" class="cat-chip" id="mCatTrip" style="flex:1;justify-content:center">✈️ 여행</button>
      </div>
      <div id="mTripHint" style="display:none;margin-top:5px;font-size:11.5px;color:var(--accent);line-height:1.45">종료일 다음 날 자동으로 <b>여행기록</b> 탭으로 이동해요. (댓글 제외 · 참석자·날짜·장소·메모 연동)</div>
    </div>
    <div class="field"><label>제목</label><input id="mT" placeholder="예: 급 만남"></div>
    <div class="field"><label id="mDLabel">날짜</label><input id="mD" type="date" value=""></div>
    <div class="field" id="mEndField" style="display:none"><label>돌아오는 날짜 <span id="mDurBadge" style="margin-left:6px;font-weight:700;color:var(--accent)">당일치기</span></label><input id="mEndD" type="date" min="${defDate}"></div>
    <div class="field" id="mTimeField"><label>시간 <span style="color:var(--quiet);font-weight:500">(선택사항)</span></label><input id="mTm" placeholder="예: 18:30"></div>
    <div class="field">
      <label>장소</label>
      <input id="mP" placeholder="예: 지축">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:4px;font-size:11.5px;color:var(--muted)">
        <span>🗺️ 국내는 네이버지도, 해외 지명은 구글맵으로 자동 연결돼요.</span>
        <a id="mPMap" href="https://map.naver.com/p/" target="_blank" rel="noopener" style="flex-shrink:0;color:var(--accent);font-weight:700;text-decoration:none;display:none">지도 확인 ↗</a>
      </div>
    </div>
    <div class="field"><label>메모</label><textarea id="mN" placeholder="하고 싶은 말"></textarea></div>
    <div class="sheet-actions"><button class="ghost-btn" data-close>취소</button><button class="primary-btn" id="mS">등록</button></div>
  `, () => {
    const cMeet = document.getElementById('mCatMeetup');
    const cTrip = document.getElementById('mCatTrip');
    const tHint = document.getElementById('mTripHint');
    const endField = document.getElementById('mEndField');
    const timeField = document.getElementById('mTimeField');
    const mTInp = document.getElementById('mT');
    const mDLabel = document.getElementById('mDLabel');
    const mPInp = document.getElementById('mP');
    const syncCat = () => {
      const isTrip = selectedCat === 'trip';
      cMeet.classList.toggle('on', !isTrip);
      cTrip.classList.toggle('on', isTrip);
      tHint.style.display = isTrip ? 'block' : 'none';
      endField.style.display = isTrip ? 'block' : 'none';
      if (timeField) timeField.style.display = isTrip ? 'none' : 'block';
      if (mTInp) mTInp.placeholder = isTrip ? '예: 속초 2박 3일' : '예: 급 만남';
      if (mDLabel) mDLabel.textContent = isTrip ? '출발일' : '날짜';
      if (mPInp) mPInp.placeholder = isTrip ? '예: 속초' : '예: 지축';
    };
    cMeet.onclick = () => { selectedCat = 'meetup'; syncCat(); };
    cTrip.onclick = () => { selectedCat = 'trip'; syncCat(); };
    const mpInp = document.getElementById('mP');
    const mpMap = document.getElementById('mPMap');
    const syncMp = () => {
      const v = mpInp.value.trim();
      if (v) { const mi = mapInfoForPlace(v); mpMap.href = mi.url; mpMap.textContent = `${mi.label} 확인 ↗`; mpMap.style.display = 'inline'; }
      else mpMap.style.display = 'none';
    };
    mpInp.addEventListener('input', syncMp);
    syncMp();
    const mDInp = document.getElementById('mD');
    const mEndInp = document.getElementById('mEndD');
    const mDurBadge = document.getElementById('mDurBadge');
    const syncMDur = () => {
      if (mDInp.value) mEndInp.min = mDInp.value;
      if (mEndInp.value && mDInp.value && mEndInp.value < mDInp.value) mEndInp.value = mDInp.value;
      if (mDurBadge) mDurBadge.textContent = calcDurationLabel(mDInp.value, mEndInp.value);
    };
    mDInp.onchange = syncMDur;
    mEndInp.onchange = syncMDur;
    syncMDur();
    let mSubmitting = false;
    document.getElementById('mS').onclick = async () => {
      if (mSubmitting) return;
      const title = document.getElementById('mT').value.trim();
      if (!title) { showToast('제목을 입력해 주세요'); return; }
      const date = normalizeDateStr(document.getElementById('mD').value);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { showToast(selectedCat === 'trip' ? '출발일을 선택해 주세요' : '날짜를 선택해 주세요'); return; }
      const endRaw = normalizeDateStr(document.getElementById('mEndD').value);
      if (selectedCat === 'trip' && endRaw && !/^\d{4}-\d{2}-\d{2}$/.test(endRaw)) {
        showToast('돌아오는 날짜를 선택해 주세요'); return;
      }
      if (selectedCat === 'trip' && endRaw && endRaw < date) {
        showToast('돌아오는 날짜는 출발일 이후로 선택해 주세요'); return;
      }
      const btn = document.getElementById('mS');
      mSubmitting = true;
      btn.disabled = true;
      btn.textContent = '등록 중…';
      try {
        const settleObj = selectedCat === 'trip'
          ? { done: false, by: '', category: 'trip', endDate: endRaw || date }
          : { done: false, by: '' };
        const meetupRow = {
          id: uid(), title, date, time: selectedCat === 'trip' ? '' : document.getElementById('mTm').value.trim(),
          place: document.getElementById('mP').value.trim() || '장소 미정',
          note: document.getElementById('mN').value.trim(),
          author_id: me.id, author_name: me.name,
          rsvp: { [me.name]: 'yes' }, settle: settleObj, comments: [], created_at: Date.now()
        };
        const newId = await insertRow('meetups', meetupRow);
        if (newId) {
          closeSheet();
          showToast(selectedCat === 'trip' ? '여행 일정을 등록했어요' : '모임을 등록했어요');
          revealNewlyCreated('meetups', newId, meetupRow);
        }
      } finally {
        mSubmitting = false;
        if (btn.isConnected) { btn.disabled = false; btn.textContent = '등록'; }
      }
    };
  });
}

function openAddTripSheet() {
  const photos = [];
  const selectedMembers = new Set([me.name]);
  const names = members.length ? members.map(p => p.name) : [me.name];
  openSheet(`
    <div class="sheet-head"><h3 class="sheet-title">여행기록 남기기</h3><button class="icon-pill" data-close><svg class="glyph"><use href="#glyph-x"></use></svg></button></div>
    <div class="field"><label>여행 제목</label><input id="tT" placeholder="예: 삿포로 3박 4일"></div>
    <div class="field"><label>출발일</label><input id="tD" type="date" value="${todayStr()}"></div>
    <div class="field"><label>돌아오는 날짜 <span id="tDurBadge" style="margin-left:6px;font-weight:700;color:var(--accent)">당일치기</span></label><input id="tEndD" type="date" min="${todayStr()}" value=""></div>
    <div class="field"><label>장소</label><input id="tP" placeholder="예: 강원도 강릉"></div>
    <div class="field"><label>참여 인원</label><div class="attendees" id="tMembersPick"></div></div>
    <div class="field"><label>경비 메모 (선택)</label><input id="tB" placeholder="예: 1인당 12만원"></div>
    <div class="field"><label>후기</label><textarea id="tBd" placeholder="여행에서 기억에 남는 일"></textarea></div>
    <div class="field">
      <label>사진 첨부 (최대 4장)</label>
      <label class="upload-label"><svg class="glyph"><use href="#glyph-image"></use></svg>사진 고르기<input id="tPh" type="file" accept="image/*" multiple style="display:none"></label>
      <div class="photo-preview-row" id="tPrev"></div>
    </div>
    <div class="sheet-actions"><button class="ghost-btn" data-close>취소</button><button class="primary-btn" id="tS">저장</button></div>
  `, () => {
    const mBox = document.getElementById('tMembersPick');
    const drawM = () => {
      mBox.innerHTML = '';
      names.forEach(n => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'chip' + (selectedMembers.has(n) ? ' active' : '');
        b.textContent = n;
        b.onclick = () => {
          if (selectedMembers.has(n)) selectedMembers.delete(n);
          else selectedMembers.add(n);
          drawM();
        };
        mBox.appendChild(b);
      });
    };
    drawM();
    bindPhotoPicker('tPh', 'tPrev', photos);
    const tD = document.getElementById('tD');
    const tEndD = document.getElementById('tEndD');
    const tDurBadge = document.getElementById('tDurBadge');
    const syncTDur = () => {
      if (tD.value) tEndD.min = tD.value;
      if (tEndD.value && tD.value && tEndD.value < tD.value) tEndD.value = tD.value;
      tDurBadge.textContent = calcDurationLabel(tD.value, tEndD.value);
    };
    tD.onchange = syncTDur;
    tEndD.onchange = syncTDur;
    document.getElementById('tS').onclick = async () => {
      const title = document.getElementById('tT').value.trim();
      if (!title) { showToast('여행 제목을 입력해 주세요'); return; }
      const date = normalizeDateStr(document.getElementById('tD').value) || todayStr();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { showToast('출발일을 선택해 주세요'); return; }
      const endDate = normalizeDateStr(document.getElementById('tEndD').value);
      if (endDate && endDate < date) { showToast('돌아오는 날짜는 출발일 이후로 선택해 주세요'); return; }
      const duration = calcDurationLabel(date, endDate);
      const btn = document.getElementById('tS');
      btn.disabled = true;
      try {
        btn.textContent = photos.length ? '사진 올리는 중…' : '저장 중…';
        const photoUrls = await uploadAll(photos);
        const tripRow = {
          id: uid(), title, date, duration,
          place: document.getElementById('tP').value.trim() || '-', budget: document.getElementById('tB').value.trim(),
          body: document.getElementById('tBd').value.trim(),
          author_id: me.id, author_name: me.name,
          members: Array.from(selectedMembers), photos: photoUrls,
          settle: { done: false, by: '' }, comments: [], created_at: Date.now()
        };
        const newId = await insertRow('trips', tripRow);
        if (newId) { closeSheet(); showToast('여행을 기록했어요'); revealNewlyCreated('trips', newId, tripRow); }
      } catch (e) {
        showToast(e.message || '사진 업로드에 실패했어요');
      } finally {
        btn.disabled = false;
        btn.textContent = '저장';
      }
    };
  });
}

function openEditNoticeSheet() {
  if (!isAdmin()) return;
  openSheet(`
    <div class="sheet-head"><h3 class="sheet-title">관리자 한 줄 공지 수정</h3><button class="icon-pill" data-close><svg class="glyph"><use href="#glyph-x"></use></svg></button></div>
    <div class="field"><label>한 줄 공지</label><input id="nTxt" value="${esc(notice.text)}"></div>
    <div class="sheet-actions"><button class="ghost-btn" data-close>취소</button><button class="primary-btn" id="nSave">저장</button></div>
  `, () => {
    document.getElementById('nSave').onclick = async () => {
      const txt = document.getElementById('nTxt').value.trim();
      if (!txt) return;
      const { error } = await sb.from('workspace_settings').update({ notice_text: txt }).eq('id', 1);
      if (error) { showToast('저장 실패: ' + error.message); return; }
      closeSheet();
      await refreshAll(true);
    };
  });
}

function openAddBoardSheet() {
  const photos = [];
  let pickedTag = (boardFilter !== '전체' && BOARD_CATEGORIES.includes(boardFilter)) ? boardFilter : BOARD_CATEGORIES[0];
  openSheet(`
    <div class="sheet-head"><h3 class="sheet-title">게시판 글쓰기</h3><button class="icon-pill" data-close><svg class="glyph"><use href="#glyph-x"></use></svg></button></div>
    <div class="field">
      <label>카테고리 선택</label>
      <div class="cat-chips" id="pCatChips"></div>
    </div>
    <div class="field"><label>제목</label><input id="pT" placeholder="예: 1월 여행 날짜 고르자"></div>
    <div class="field"><label>내용</label><textarea id="pB" placeholder="의견이나 후보를 적어 주세요"></textarea></div>
    <div class="field">
      <label>사진 첨부 (선택, 최대 4장)</label>
      <label class="upload-label"><svg class="glyph"><use href="#glyph-image"></use></svg>사진 고르기<input id="pPh" type="file" accept="image/*" multiple style="display:none"></label>
      <div class="photo-preview-row" id="pPrev"></div>
    </div>
    <div style="border:1px solid var(--border);border-radius:12px;padding:10px 12px;background:var(--fill)">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
        <span style="font-size:13px;font-weight:700">🗳️ 투표 기능 (선택)</span>
        <button type="button" class="mini-btn" id="pPollToggle">투표 추가하기</button>
      </div>
      <div id="pPollWrap" style="display:none;margin-top:8px">
        <label style="display:block;font-size:12px;color:var(--muted);margin-bottom:4px">투표 항목 (쉼표로 구분)</label>
        <input id="pPoll" placeholder="예: 강릉, 속초, 양양" style="width:100%;box-sizing:border-box">
        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:8px">
          <button type="button" class="cat-chip on" id="pPollPublic" style="min-height:30px;padding:0 11px;font-size:12px">👁️ 공개 투표</button>
          <button type="button" class="cat-chip" id="pPollAnon" style="min-height:30px;padding:0 11px;font-size:12px">🔒 익명 투표</button>
          <label class="cat-chip" id="pPollMultiLbl" title="2개 이상 선택 가능" style="min-height:30px;padding:0 11px;font-size:12px;display:inline-flex;align-items:center;cursor:pointer"><input type="checkbox" id="pPollMulti" style="display:none">☑️ 복수 선택</label>
        </div>
      </div>
    </div>
    <div class="sheet-actions"><button class="ghost-btn" data-close>취소</button><button class="primary-btn" id="pS">등록</button></div>
  `, () => {
    bindPhotoPicker('pPh', 'pPrev', photos);
    let usePoll = false;
    let pollAnonymous = false;
    let pollMulti = false;
    const pollToggle = document.getElementById('pPollToggle');
    const pollWrap = document.getElementById('pPollWrap');
    const pollInp = document.getElementById('pPoll');
    const pPubBtn = document.getElementById('pPollPublic');
    const pAnonBtn = document.getElementById('pPollAnon');
    const pMultiChk = document.getElementById('pPollMulti');
    const pMultiLbl = document.getElementById('pPollMultiLbl');
    const syncPollVis = () => {
      pPubBtn.classList.toggle('on', !pollAnonymous);
      pAnonBtn.classList.toggle('on', pollAnonymous);
      pMultiLbl.classList.toggle('on', pollMulti);
    };
    pPubBtn.onclick = () => { pollAnonymous = false; syncPollVis(); };
    pAnonBtn.onclick = () => { pollAnonymous = true; syncPollVis(); };
    pMultiChk.onchange = () => { pollMulti = pMultiChk.checked; syncPollVis(); };
    pollToggle.onclick = () => {
      usePoll = !usePoll;
      pollWrap.style.display = usePoll ? 'block' : 'none';
      pollToggle.textContent = usePoll ? '투표 빼기' : '투표 추가하기';
      pollToggle.style.background = usePoll ? 'var(--accent-soft)' : '';
      pollToggle.style.color = usePoll ? 'var(--accent)' : '';
      pollToggle.style.borderColor = usePoll ? 'var(--accent)' : '';
      if (usePoll) pollInp.focus();
    };
    const chipsBox = document.getElementById('pCatChips');
    function drawCatChips() {
      chipsBox.innerHTML = '';
      BOARD_CATEGORIES.forEach(cat => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'cat-chip' + (pickedTag === cat ? ' on' : '');
        b.textContent = cat;
        b.onclick = () => { pickedTag = cat; drawCatChips(); };
        chipsBox.appendChild(b);
      });
    }
    drawCatChips();
    document.getElementById('pS').onclick = async () => {
      const title = document.getElementById('pT').value.trim();
      if (!title) { showToast('제목을 입력해 주세요'); return; }
      const btn = document.getElementById('pS');
      btn.disabled = true;
      btn.textContent = photos.length ? '사진 올리는 중…' : '등록 중…';
      try {
        const photoUrls = await uploadAll(photos);
        const pollOptions = usePoll
          ? pollInp.value.split(',').map(s => s.trim()).filter(Boolean).map(label => ({ label, votes: [], anonymous: pollAnonymous, multi: pollMulti }))
          : [];
        const now = new Date();
        const dateStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
        const boardRow = {
          id: uid(), title, tag: pickedTag, body: document.getElementById('pB').value.trim(),
          author_id: me.id, author_name: me.name, date: dateStr,
          photos: photoUrls, poll_options: pollOptions, comments: [], created_at: Date.now()
        };
        const newId = await insertRow('board', boardRow);
        if (newId) { closeSheet(); showToast('게시글을 등록했어요'); revealNewlyCreated('board', newId, boardRow); }
      } catch (e) {
        showToast(e.message || '사진 업로드에 실패했어요');
      } finally {
        btn.disabled = false;
        btn.textContent = '등록';
      }
    };
  });
}

function openAddBucketSheet() {
  let pickedCat = (bucketFilter !== '전체' && BUCKET_CATEGORIES.includes(bucketFilter)) ? bucketFilter : '여행';
  openSheet(`
    <div class="sheet-head"><h3 class="sheet-title">버킷리스트 추가</h3><button class="icon-pill" data-close><svg class="glyph"><use href="#glyph-x"></use></svg></button></div>
    <div class="field"><label>카테고리 선택</label><div class="cat-chips" id="bCatChips"></div></div>
    <div class="field"><label>하고 싶은 것 / 가고 싶은 곳</label><input id="bT" placeholder="예: 삿포로 눈축제 가기"></div>
    <div class="field"><label>내용 (선택)</label><textarea id="bB" placeholder="왜 가고 싶은지, 참고할 내용 등"></textarea></div>
    <div class="sheet-actions"><button class="ghost-btn" data-close>취소</button><button class="primary-btn" id="bS">등록</button></div>
  `, () => {
    const chipsBox = document.getElementById('bCatChips');
    function drawCatChips() {
      chipsBox.innerHTML = '';
      BUCKET_CATEGORIES.forEach(cat => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'cat-chip' + (pickedCat === cat ? ' on' : '');
        b.textContent = cat;
        b.onclick = () => { pickedCat = cat; drawCatChips(); };
        chipsBox.appendChild(b);
      });
    }
    drawCatChips();
    let bSubmitting = false;
    document.getElementById('bS').onclick = async () => {
      if (bSubmitting) return;
      const title = document.getElementById('bT').value.trim();
      if (!title) { showToast('내용을 입력해 주세요'); return; }
      const btn = document.getElementById('bS');
      bSubmitting = true;
      btn.disabled = true;
      btn.textContent = '등록 중…';
      try {
        const bucketRow = {
          id: uid(), title, body: document.getElementById('bB').value.trim(), category: pickedCat,
          author_id: me.id, author_name: me.name, votes: [me.name], done: false,
          comments: [], created_at: Date.now()
        };
        const newId = await insertRow('bucket', bucketRow);
        if (newId) { closeSheet(); showToast('버킷리스트에 추가했어요'); revealNewlyCreated('bucket', newId, bucketRow); }
      } finally {
        bSubmitting = false;
        if (btn.isConnected) { btn.disabled = false; btn.textContent = '등록'; }
      }
    };
  });
}

function openEditMeetupSheet(m) {
  let selectedCat = isTripMeetup(m) ? 'trip' : 'meetup';
  const curEnd = (m.settle && m.settle.endDate) || m.date || '';
  openSheet(`
    <div class="sheet-head"><h3 class="sheet-title">모임 수정</h3><button class="icon-pill" data-close><svg class="glyph"><use href="#glyph-x"></use></svg></button></div>
    <div class="field">
      <label>유형</label>
      <div style="display:flex;gap:8px">
        <button type="button" class="cat-chip ${selectedCat === 'meetup' ? 'on' : ''}" id="emCatMeetup" style="flex:1;justify-content:center">🍻 일반 모임</button>
        <button type="button" class="cat-chip ${selectedCat === 'trip' ? 'on' : ''}" id="emCatTrip" style="flex:1;justify-content:center">✈️ 여행</button>
      </div>
    </div>
    <div class="field"><label>제목</label><input id="emT" value="${esc(m.title)}" placeholder="${selectedCat === 'trip' ? '예: 속초 2박 3일' : '예: 급 만남'}"></div>
    <div class="field"><label id="emDLabel">${selectedCat === 'trip' ? '출발일' : '날짜'}</label><input id="emD" type="date" value="${esc(m.date || '')}"></div>
    <div class="field" id="emEndField" style="display:${selectedCat === 'trip' ? 'block' : 'none'}"><label>돌아오는 날짜 <span id="emDurBadge" style="margin-left:6px;font-weight:700;color:var(--accent)">${esc(calcDurationLabel(m.date, curEnd))}</span></label><input id="emEndD" type="date" min="${esc(m.date || '')}" value="${esc(curEnd)}"></div>
    <div class="field" id="emTimeField" style="display:${selectedCat === 'trip' ? 'none' : 'block'}"><label>시간 <span style="color:var(--quiet);font-weight:500">(선택사항)</span></label><input id="emTm" value="${esc(m.time || '')}" placeholder="예: 18:30"></div>
    <div class="field">
      <label>장소</label>
      <input id="emP" value="${esc(m.place || '')}" placeholder="${selectedCat === 'trip' ? '예: 속초' : '예: 지축'}">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:4px;font-size:11.5px;color:var(--muted)">
        <span>🗺️ 국내는 네이버지도, 해외 지명은 구글맵으로 자동 연결돼요.</span>
        <a id="emPMap" href="https://map.naver.com/p/" target="_blank" rel="noopener" style="flex-shrink:0;color:var(--accent);font-weight:700;text-decoration:none;display:none">지도 확인 ↗</a>
      </div>
    </div>
    <div class="field"><label>메모</label><textarea id="emN">${esc(m.note || '')}</textarea></div>
    <div class="sheet-actions"><button class="ghost-btn" data-close>취소</button><button class="primary-btn" id="emS">저장</button></div>
  `, () => {
    const cMeet = document.getElementById('emCatMeetup');
    const cTrip = document.getElementById('emCatTrip');
    const endField = document.getElementById('emEndField');
    const emTimeField = document.getElementById('emTimeField');
    const emTInp = document.getElementById('emT');
    const emDLabel = document.getElementById('emDLabel');
    const emPInp = document.getElementById('emP');
    const syncCat = () => {
      const isTrip = selectedCat === 'trip';
      cMeet.classList.toggle('on', !isTrip);
      cTrip.classList.toggle('on', isTrip);
      endField.style.display = isTrip ? 'block' : 'none';
      if (emTimeField) emTimeField.style.display = isTrip ? 'none' : 'block';
      if (emTInp) emTInp.placeholder = isTrip ? '예: 속초 2박 3일' : '예: 급 만남';
      if (emDLabel) emDLabel.textContent = isTrip ? '출발일' : '날짜';
      if (emPInp) emPInp.placeholder = isTrip ? '예: 속초' : '예: 지축';
    };
    cMeet.onclick = () => { selectedCat = 'meetup'; syncCat(); };
    cTrip.onclick = () => { selectedCat = 'trip'; syncCat(); };
    const empInp = document.getElementById('emP');
    const empMap = document.getElementById('emPMap');
    const syncEmp = () => {
      const v = empInp.value.trim();
      if (v) { const mi = mapInfoForPlace(v); empMap.href = mi.url; empMap.textContent = `${mi.label} 확인 ↗`; empMap.style.display = 'inline'; }
      else empMap.style.display = 'none';
    };
    empInp.addEventListener('input', syncEmp);
    syncEmp();
    const emDInp = document.getElementById('emD');
    const emEndInp = document.getElementById('emEndD');
    const emDurBadge = document.getElementById('emDurBadge');
    const syncEmDur = () => {
      if (emDInp.value) emEndInp.min = emDInp.value;
      if (emEndInp.value && emDInp.value && emEndInp.value < emDInp.value) emEndInp.value = emDInp.value;
      if (emDurBadge) emDurBadge.textContent = calcDurationLabel(emDInp.value, emEndInp.value);
    };
    emDInp.onchange = syncEmDur;
    emEndInp.onchange = syncEmDur;
    syncEmDur();
    document.getElementById('emS').onclick = async () => {
      const title = document.getElementById('emT').value.trim();
      if (!title) { showToast('제목을 입력해 주세요'); return; }
      const date = normalizeDateStr(document.getElementById('emD').value);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { showToast('날짜를 선택해 주세요'); return; }
      const endRaw = normalizeDateStr(document.getElementById('emEndD').value);
      if (selectedCat === 'trip' && endRaw && !/^\d{4}-\d{2}-\d{2}$/.test(endRaw)) {
        showToast('돌아오는 날짜를 선택해 주세요'); return;
      }
      if (selectedCat === 'trip' && endRaw && endRaw < date) {
        showToast('돌아오는 날짜는 출발일 이후로 선택해 주세요'); return;
      }
      const nextSettle = { ...(m.settle || { done: false, by: '' }) };
      if (selectedCat === 'trip') {
        nextSettle.category = 'trip';
        nextSettle.endDate = endRaw || date;
      } else {
        delete nextSettle.category;
        delete nextSettle.endDate;
      }
      const ok = await patchItem('meetups', m.id, {
        title, date,
        time: document.getElementById('emTm').value.trim(),
        place: document.getElementById('emP').value.trim() || '장소 미정',
        note: document.getElementById('emN').value.trim(),
        settle: nextSettle
      });
      if (ok) { closeSheet(); showToast('모임을 수정했어요'); }
    };
  });
}

function openEditTripSheet(t) {
  const keptUrls = [...(t.photos || [])];
  const newPhotos = [];
  const selectedMembers = new Set(Array.isArray(t.members) ? t.members : []);
  const names = members.length ? members.map(p => p.name) : [me.name];
  const curEnd = calcTripEndDate(t.date, t.duration) || (t.date || '');
  openSheet(`
    <div class="sheet-head"><h3 class="sheet-title">여행 기록 수정</h3><button class="icon-pill" data-close><svg class="glyph"><use href="#glyph-x"></use></svg></button></div>
    <div class="field"><label>여행 제목</label><input id="etT" value="${esc(t.title)}"></div>
    <div class="field"><label>출발일</label><input id="etD" type="date" value="${esc(t.date || '')}"></div>
    <div class="field"><label>돌아오는 날짜 <span id="etDurBadge" style="margin-left:6px;font-weight:700;color:var(--accent)">${esc(calcDurationLabel(t.date || '', curEnd))}</span></label><input id="etEndD" type="date" min="${esc(t.date || '')}" value="${esc(curEnd)}"></div>
    <div class="field"><label>장소</label><input id="etP" value="${esc(t.place || '')}"></div>
    <div class="field"><label>참여 인원</label><div class="attendees" id="etMembersPick"></div></div>
    <div class="field"><label>경비 메모 (선택)</label><input id="etB" value="${esc(t.budget || '')}"></div>
    <div class="field"><label>후기</label><textarea id="etBd">${esc(t.body || '')}</textarea></div>
    <div class="field">
      <label>기존 사진</label>
      <div class="photo-preview-row" id="etOldPrev"></div>
      <label class="upload-label" style="margin-top:6px"><svg class="glyph"><use href="#glyph-image"></use></svg>사진 추가 (합쳐서 최대 4장)<input id="etPh" type="file" accept="image/*" multiple style="display:none"></label>
      <div class="photo-preview-row" id="etPrev"></div>
    </div>
    <div class="sheet-actions"><button class="ghost-btn" data-close>취소</button><button class="primary-btn" id="etS">저장</button></div>
  `, () => {
    const mBox = document.getElementById('etMembersPick');
    const drawM = () => {
      mBox.innerHTML = '';
      names.forEach(n => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'chip' + (selectedMembers.has(n) ? ' active' : '');
        b.textContent = n;
        b.onclick = () => {
          if (selectedMembers.has(n)) selectedMembers.delete(n);
          else selectedMembers.add(n);
          drawM();
        };
        mBox.appendChild(b);
      });
    };
    drawM();
    const oldBox = document.getElementById('etOldPrev');
    const drawOld = () => {
      oldBox.innerHTML = '';
      keptUrls.forEach((u, idx) => {
        const wrap = document.createElement('div');
        wrap.className = 'photo-preview-wrap';
        wrap.innerHTML = `<img src="${esc(u)}"><button type="button" title="제거">×</button>`;
        wrap.querySelector('button').onclick = () => { keptUrls.splice(idx, 1); drawOld(); };
        oldBox.appendChild(wrap);
      });
    };
    drawOld();
    bindPhotoPicker('etPh', 'etPrev', newPhotos);
    const etD = document.getElementById('etD');
    const etEndD = document.getElementById('etEndD');
    const etDurBadge = document.getElementById('etDurBadge');
    const syncEtDur = () => {
      if (etD.value) etEndD.min = etD.value;
      if (etEndD.value && etD.value && etEndD.value < etD.value) etEndD.value = etD.value;
      etDurBadge.textContent = calcDurationLabel(etD.value, etEndD.value);
    };
    etD.onchange = syncEtDur;
    etEndD.onchange = syncEtDur;
    syncEtDur();
    document.getElementById('etS').onclick = async () => {
      const title = document.getElementById('etT').value.trim();
      if (!title) { showToast('여행 제목을 입력해 주세요'); return; }
      const date = normalizeDateStr(document.getElementById('etD').value);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { showToast('출발일을 선택해 주세요'); return; }
      const endDate = normalizeDateStr(document.getElementById('etEndD').value);
      if (endDate && endDate < date) { showToast('돌아오는 날짜는 출발일 이후로 선택해 주세요'); return; }
      const duration = calcDurationLabel(date, endDate);
      const btn = document.getElementById('etS');
      btn.disabled = true;
      try {
        const uploaded = await uploadAll(newPhotos);
        const allPhotos = keptUrls.concat(uploaded).slice(0, 4);
        const ok = await patchItem('trips', t.id, {
          title, date,
          duration,
          place: document.getElementById('etP').value.trim() || '-',
          budget: document.getElementById('etB').value.trim(),
          body: document.getElementById('etBd').value.trim(),
          members: Array.from(selectedMembers),
          photos: allPhotos
        });
        if (ok) { closeSheet(); showToast('여행 기록을 수정했어요'); }
      } catch (e) {
        showToast(e.message || '사진 업로드에 실패했어요');
      } finally {
        btn.disabled = false;
      }
    };
  });
}

function openEditBoardSheet(p) {
  const isNoticePost = p.tag === '공지';
  const keptUrls = [...(p.photos || [])];
  const newPhotos = [];
  const existingOpts = Array.isArray(p.pollOptions) ? p.pollOptions : [];
  let usePoll = existingOpts.length > 0;
  let pollAnonymous = existingOpts.some(o => !!o.anonymous);
  let pollMulti = existingOpts.some(o => !!o.multi);
  let pickedTag = isNoticePost ? '공지' : (BOARD_CATEGORIES.includes(boardDisplayTag(p.tag)) ? boardDisplayTag(p.tag) : '자유');
  openSheet(`
    <div class="sheet-head"><h3 class="sheet-title">${isNoticePost ? '공지사항 수정' : '게시글 수정'}</h3><button class="icon-pill" data-close><svg class="glyph"><use href="#glyph-x"></use></svg></button></div>
    ${isNoticePost ? '' : '<div class="field"><label>카테고리 선택</label><div class="cat-chips" id="epCatChips"></div></div>'}
    <div class="field"><label>제목</label><input id="epT" value="${esc(p.title)}"></div>
    <div class="field"><label>내용</label><textarea id="epB">${esc(p.body || '')}</textarea></div>
    <div class="field">
      <label>기존 사진</label>
      <div class="photo-preview-row" id="epOldPrev"></div>
      <label class="upload-label" style="margin-top:6px"><svg class="glyph"><use href="#glyph-image"></use></svg>사진 추가 (합쳐서 최대 4장)<input id="epPh" type="file" accept="image/*" multiple style="display:none"></label>
      <div class="photo-preview-row" id="epPrev"></div>
    </div>
    ${isNoticePost ? '' : `
    <div style="border:1px solid var(--border);border-radius:12px;padding:10px 12px;background:var(--fill)">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
        <span style="font-size:13px;font-weight:700">🗳️ 투표 기능 (선택)</span>
        <button type="button" class="mini-btn" id="epPollToggle">${usePoll ? '투표 빼기' : '투표 추가하기'}</button>
      </div>
      <div id="epPollWrap" style="display:${usePoll ? 'block' : 'none'};margin-top:8px">
        <label style="display:block;font-size:12px;color:var(--muted);margin-bottom:4px">투표 항목 (쉼표로 구분 · 같은 이름은 기존 표 유지)</label>
        <input id="epPoll" value="${esc(existingOpts.map(o => o.label).join(', '))}" placeholder="예: 강릉, 속초, 양양" style="width:100%;box-sizing:border-box">
        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:8px">
          <button type="button" class="cat-chip ${!pollAnonymous ? 'on' : ''}" id="epPollPublic" style="min-height:30px;padding:0 11px;font-size:12px">👁️ 공개 투표</button>
          <button type="button" class="cat-chip ${pollAnonymous ? 'on' : ''}" id="epPollAnon" style="min-height:30px;padding:0 11px;font-size:12px">🔒 익명 투표</button>
          <label class="cat-chip ${pollMulti ? 'on' : ''}" id="epPollMultiLbl" title="2개 이상 선택 가능" style="min-height:30px;padding:0 11px;font-size:12px;display:inline-flex;align-items:center;cursor:pointer"><input type="checkbox" id="epPollMulti" ${pollMulti ? 'checked' : ''} style="display:none">☑️ 복수 선택</label>
        </div>
      </div>
    </div>`}
    <div class="sheet-actions"><button class="ghost-btn" data-close>취소</button><button class="primary-btn" id="epS">저장</button></div>
  `, () => {
    const epPollToggle = document.getElementById('epPollToggle');
    const epPollWrap = document.getElementById('epPollWrap');
    const epPollInp = document.getElementById('epPoll');
    const epPubBtn = document.getElementById('epPollPublic');
    const epAnonBtn = document.getElementById('epPollAnon');
    const epMultiChk = document.getElementById('epPollMulti');
    const epMultiLbl = document.getElementById('epPollMultiLbl');
    if (epPollToggle && epPollWrap && epPollInp) {
      const syncEpPollBtn = () => {
        epPollWrap.style.display = usePoll ? 'block' : 'none';
        epPollToggle.textContent = usePoll ? '투표 빼기' : '투표 추가하기';
        epPollToggle.style.background = usePoll ? 'var(--accent-soft)' : '';
        epPollToggle.style.color = usePoll ? 'var(--accent)' : '';
        epPollToggle.style.borderColor = usePoll ? 'var(--accent)' : '';
      };
      syncEpPollBtn();
      epPollToggle.onclick = () => {
        usePoll = !usePoll;
        syncEpPollBtn();
        if (usePoll) epPollInp.focus();
      };
      const syncEpVis = () => {
        if (epPubBtn) epPubBtn.classList.toggle('on', !pollAnonymous);
        if (epAnonBtn) epAnonBtn.classList.toggle('on', pollAnonymous);
        if (epMultiLbl) epMultiLbl.classList.toggle('on', pollMulti);
      };
      if (epPubBtn) epPubBtn.onclick = () => { pollAnonymous = false; syncEpVis(); };
      if (epAnonBtn) epAnonBtn.onclick = () => { pollAnonymous = true; syncEpVis(); };
      if (epMultiChk) epMultiChk.onchange = () => { pollMulti = epMultiChk.checked; syncEpVis(); };
    }
    const oldBox = document.getElementById('epOldPrev');
    const drawOld = () => {
      oldBox.innerHTML = '';
      if (!keptUrls.length) { oldBox.innerHTML = '<span style="font-size:12px;color:var(--muted)">없음</span>'; return; }
      keptUrls.forEach((u, idx) => {
        const wrap = document.createElement('div');
        wrap.className = 'photo-preview-wrap';
        wrap.innerHTML = `<img src="${esc(u)}"><button type="button" title="제거">×</button>`;
        wrap.querySelector('button').onclick = () => { keptUrls.splice(idx, 1); drawOld(); };
        oldBox.appendChild(wrap);
      });
    };
    drawOld();
    bindPhotoPicker('epPh', 'epPrev', newPhotos);
    const chipsBox = document.getElementById('epCatChips');
    if (chipsBox) {
      function drawCatChips() {
        chipsBox.innerHTML = '';
        BOARD_CATEGORIES.forEach(cat => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'cat-chip' + (pickedTag === cat ? ' on' : '');
          b.textContent = cat;
          b.onclick = () => { pickedTag = cat; drawCatChips(); };
          chipsBox.appendChild(b);
        });
      }
      drawCatChips();
    }
    document.getElementById('epS').onclick = async () => {
      const title = document.getElementById('epT').value.trim();
      if (!title) { showToast('제목을 입력해 주세요'); return; }
      const btn = document.getElementById('epS');
      btn.disabled = true;
      btn.textContent = newPhotos.length ? '사진 올리는 중…' : '저장 중…';
      try {
        const uploaded = await uploadAll(newPhotos);
        const allPhotos = keptUrls.concat(uploaded).slice(0, 4);
        const patch = {
          title, tag: pickedTag, body: document.getElementById('epB').value.trim(),
          photos: allPhotos
        };
        if (!isNoticePost && epPollInp) {
          if (usePoll) {
            const prevVotes = new Map(existingOpts.map(o => [o.label, Array.isArray(o.votes) ? o.votes : []]));
            patch.poll_options = epPollInp.value.split(',').map(s => s.trim()).filter(Boolean).map(label => ({
              label,
              votes: prevVotes.get(label) || [],
              anonymous: pollAnonymous,
              multi: pollMulti
            }));
          } else {
            patch.poll_options = [];
          }
        }
        const ok = await patchItem('board', p.id, patch);
        if (ok) { closeSheet(); showToast('게시글을 수정했어요'); }
      } catch (e) {
        showToast(e.message || '사진 업로드에 실패했어요');
      } finally {
        btn.disabled = false;
        btn.textContent = '저장';
      }
    };
  });
}

function openEditBucketSheet(b) {
  let pickedCat = BUCKET_CATEGORIES.includes(b.category) ? b.category : '여행';
  openSheet(`
    <div class="sheet-head"><h3 class="sheet-title">버킷리스트 수정</h3><button class="icon-pill" data-close><svg class="glyph"><use href="#glyph-x"></use></svg></button></div>
    <div class="field"><label>카테고리 선택</label><div class="cat-chips" id="ebCatChips"></div></div>
    <div class="field"><label>하고 싶은 것 / 가고 싶은 곳</label><input id="ebT" value="${esc(b.title)}"></div>
    <div class="field"><label>내용 (선택)</label><textarea id="ebB">${esc(b.body || '')}</textarea></div>
    <div class="sheet-actions"><button class="ghost-btn" data-close>취소</button><button class="primary-btn" id="ebS">저장</button></div>
  `, () => {
    const chipsBox = document.getElementById('ebCatChips');
    function drawCatChips() {
      chipsBox.innerHTML = '';
      BUCKET_CATEGORIES.forEach(cat => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'cat-chip' + (pickedCat === cat ? ' on' : '');
        btn.textContent = cat;
        btn.onclick = () => { pickedCat = cat; drawCatChips(); };
        chipsBox.appendChild(btn);
      });
    }
    drawCatChips();
    document.getElementById('ebS').onclick = async () => {
      const title = document.getElementById('ebT').value.trim();
      if (!title) { showToast('내용을 입력해 주세요'); return; }
      const ok = await patchItem('bucket', b.id, { title, body: document.getElementById('ebB').value.trim(), category: pickedCat });
      if (ok) { closeSheet(); showToast('버킷리스트를 수정했어요'); }
    };
  });
}

/* ---------- boot ---------- */
(async function boot() {
  try {
    const raw = localStorage.getItem('ql_boot_cache_v1');
    if (raw) {
      const c = JSON.parse(raw);
      if (c && c.me && Array.isArray(c.meetups)) {
        me = c.me; myEmail = c.myEmail || '';
        groupName = c.groupName || 'Quiet Log';
        notice = c.notice || { text: '' };
        members = c.members || [];
        memberBirthdays = {};
        members.forEach(p => { if (p.birthday_mmdd) memberBirthdays[p.name] = p.birthday_mmdd; });
        meetups = c.meetups || []; trips = c.trips || [];
        board = c.board || []; bucket = c.bucket || [];
        bdayMsgs = Array.isArray(c.bdayMsgs) ? c.bdayMsgs : [];
        seenTabs = c.seenTabs || {};
        if (c.commentBase && typeof c.commentBase === 'object') commentBase = c.commentBase;
        document.getElementById('splash').hidden = true;
        document.getElementById('authScreen').hidden = true;
        document.getElementById('appShell').hidden = false;
        renderAll();
      }
    }
  } catch {}
  try {
    const { data } = await sb.auth.getSession();
    if (data && data.session && data.session.user) {
      await enterApp(data.session.user);
    } else {
      localStorage.removeItem('ql_boot_cache_v1');
      showAuth('signin');
    }
  } catch (e) {
    console.error(e);
    if (!me) {
      showAuth('signin');
      showAuthError('앱을 여는 중 문제가 생겼어요. 새로고침해 주세요.');
    }
  }
  sb.auth.onAuthStateChange((evt) => {
    if (evt === 'PASSWORD_RECOVERY') {
      openResetPasswordSheet();
    } else if (evt === 'SIGNED_OUT') {
      localStorage.removeItem('ql_boot_cache_v1');
      me = null;
      disconnectCommentReadObserver();
      notifAlertSeenKeys = null;
      notifAlertSeenForId = '';
      if (document.getElementById('authScreen').hidden) showAuth('signin');
    }
  });
})();
