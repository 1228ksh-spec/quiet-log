const SUPABASE_URL = 'https://trfuisdwiegeklfsdvfc.supabase.co';
const SUPABASE_KEY = 'sb_publishable_DIjH6l0vetYPFw4lC0tUjA_sSshFoDj';

function escIcs(s) {
  return String(s || '')
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

function addDaysYMD(ymd, days) {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}${mm}${dd}`;
}

function parseTripDays(duration) {
  const m = String(duration || '').match(/(\d+)\s*일/);
  return m ? Math.max(1, Math.min(14, Number(m[1]))) : 1;
}

module.exports = async (req, res) => {
  const key = (req.query && req.query.key) ? String(req.query.key) : 'QUIET2004';
  try {
    const resp = await fetch(`${SUPABASE_URL}/rest/v1/rpc/get_calendar_feed`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: SUPABASE_KEY,
        Authorization: `Bearer ${SUPABASE_KEY}`
      },
      body: JSON.stringify({ feed_key: key })
    });
    if (!resp.ok) {
      const txt = await resp.text();
      res.status(resp.status === 400 ? 403 : 500).send(`Calendar feed error: ${txt}`);
      return;
    }
    const data = await resp.json();
    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Quiet Log//Crew Calendar//KO',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      'X-WR-CALNAME:Quiet Log 모임·여행',
      'X-WR-TIMEZONE:Asia/Seoul'
    ];
    const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';

    (data.meetups || []).forEach((m) => {
      const ds = String(m.date || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(ds)) return;
      const ymd = ds.replace(/-/g, '');
      const tmMatch = String(m.time || '').match(/(\d{1,2}):(\d{2})/);
      lines.push('BEGIN:VEVENT');
      lines.push(`UID:meetup-${m.id}@quietlog.vercel.app`);
      lines.push(`DTSTAMP:${stamp}`);
      if (tmMatch) {
        const hh = String(tmMatch[1]).padStart(2, '0');
        const mm = tmMatch[2];
        const endH = String((Number(hh) + 2) % 24).padStart(2, '0');
        lines.push(`DTSTART;TZID=Asia/Seoul:${ymd}T${hh}${mm}00`);
        lines.push(`DTEND;TZID=Asia/Seoul:${ymd}T${endH}${mm}00`);
      } else {
        lines.push(`DTSTART;VALUE=DATE:${ymd}`);
        lines.push(`DTEND;VALUE=DATE:${addDaysYMD(ds, 1)}`);
      }
      lines.push(`SUMMARY:${escIcs(m.title)}`);
      if (m.place) lines.push(`LOCATION:${escIcs(m.place)}`);
      if (m.note) lines.push(`DESCRIPTION:${escIcs(m.note)}`);
      lines.push('END:VEVENT');
    });

    (data.trips || []).forEach((t) => {
      const ds = String(t.date || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(ds)) return;
      const days = parseTripDays(t.duration);
      lines.push('BEGIN:VEVENT');
      lines.push(`UID:trip-${t.id}@quietlog.vercel.app`);
      lines.push(`DTSTAMP:${stamp}`);
      lines.push(`DTSTART;VALUE=DATE:${ds.replace(/-/g, '')}`);
      lines.push(`DTEND;VALUE=DATE:${addDaysYMD(ds, days)}`);
      lines.push(`SUMMARY:${escIcs('✈️ ' + t.title)}`);
      if (t.place) lines.push(`LOCATION:${escIcs(t.place)}`);
      lines.push('END:VEVENT');
    });

    lines.push('END:VCALENDAR');
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.status(200).send(lines.join('\r\n') + '\r\n');
  } catch (e) {
    res.status(500).send('Failed to build calendar feed');
  }
};
