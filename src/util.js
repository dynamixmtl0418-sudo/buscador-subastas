// Utilidades compartidas: fechas con zona horaria, precios, pausas.

const MONTHS = {
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6,
  july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
};

// Convierte una hora "de pared" en una zona horaria (p. ej. America/Toronto) a ISO UTC.
function zonedToUtcIso(y, mo, d, h, mi, timeZone) {
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  const offsetAt = (ts) => {
    const p = Object.fromEntries(fmt.formatToParts(new Date(ts)).map((x) => [x.type, x.value]));
    const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
    return asUtc - ts;
  };
  let ts = guess - offsetAt(guess);
  ts = guess - offsetAt(ts); // segunda pasada para cambios de horario
  return new Date(ts).toISOString();
}

// "17-December-2026 @ 2:42 p.m." -> ISO UTC (hora del Este por defecto)
function parseGcDate(text, timeZone = 'America/Toronto') {
  if (!text) return null;
  const t = text.replace(/\s+/g, ' ').replace(/\u00a0/g, ' ').trim();
  const m = t.match(/(\d{1,2})-([A-Za-z]+)-(\d{4})\s*@\s*(\d{1,2}):(\d{2})\s*([ap])\.?\s*m/i);
  if (!m) return null;
  const mo = MONTHS[m[2].toLowerCase()];
  if (!mo) return null;
  let h = +m[4] % 12;
  if (m[6].toLowerCase() === 'p') h += 12;
  return zonedToUtcIso(+m[3], mo, +m[1], h, +m[5], timeZone);
}

// "2027-01-07T19:20:00" (hora local) -> ISO UTC
function parseLocalIso(text, timeZone) {
  const m = (text || '').match(/(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!m) return null;
  return zonedToUtcIso(+m[1], +m[2], +m[3], +m[4], +m[5], timeZone);
}

function parseMoney(text) {
  if (text == null) return null;
  const s = String(text).replace(/[^0-9.\-]/g, '');
  if (!s || s === '-' || s === '.') return null;
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const USER_AGENT = 'SubastaBuscador/0.1 (uso personal; consulta cada 30 min)';

async function fetchText(url, opts = {}) {
  const res = await fetch(url, {
    ...opts,
    headers: { 'User-Agent': USER_AGENT, ...(opts.headers || {}) },
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} en ${url}`);
  return res.text();
}

module.exports = { zonedToUtcIso, parseGcDate, parseLocalIso, parseMoney, sleep, fetchText, USER_AGENT };
