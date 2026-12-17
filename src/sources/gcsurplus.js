// GCSurplus (gobierno federal de Canadá): registro gratis, sin depósito para ofertar,
// sin comisión del comprador. https://gcsurplus.ca
const cheerio = require('cheerio');
const { parseGcDate, parseMoney, sleep, fetchText } = require('../util');

const ID = 'gcsurplus';
const NAME = 'GCSurplus (Gobierno de Canadá)';
const BASE = 'https://gcsurplus.ca/mn-eng.cfm';
// En el HTML del servidor los enlaces e imágenes son relativos: los convertimos en absolutos.
const abs = (u) => (u ? new URL(u.replace(/&amp;/g, '&'), 'https://gcsurplus.ca/').toString() : null);
const PER_PAGE = 25;

function listUrl(start) {
  const p = new URLSearchParams({
    snc: 'wfsav', vndsld: '0', sc: 'ach-shop', lci: '', sf: 'ferm-clos', so: 'ASC',
    saleType: '', srchtype: '', hpcs: '', hpsr: '', kws: '', jstp: 'sly',
    str: String(start), sr: '1', rpp: String(PER_PAGE),
  });
  return `${BASE}?${p}`;
}

function clean(s) {
  return (s || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
}

function parseList(html) {
  const $ = cheerio.load(html);
  const header = clean($('h2.panel-title').filter((_, h) => /records?/i.test($(h).text())).first().text());
  const totalMatch = header.match(/(\d[\d,]*)\s+records?/i);
  const total = totalMatch ? parseInt(totalMatch[1].replace(/,/g, ''), 10) : null;

  const items = [];
  // El atributo role="row" lo añade JavaScript en el navegador; aquí buscamos las filas por su enlace.
  const rows = new Set();
  $('.novisit a[href*="lcn="]').each((_, a) => { const tr = $(a).closest('tr').get(0); if (tr) rows.add(tr); });
  [...rows].forEach((tr) => {
    const info = $(tr).find('td').has('.novisit').first();
    if (!info.length) return;
    const link = info.find('.novisit a').first();
    const href = link.attr('href');
    if (!href) return;
    const lcn = (href.match(/[?&]lcn=(\d+)/) || [])[1];
    if (!lcn) return;
    const title = clean(link.clone().children('.hideIt').remove().end().text());

    const fields = {};
    info.find('dl.table-display dt').each((__, dt) => {
      const key = clean($(dt).text()).replace(/:$/, '');
      if (!key) return;
      const dd = $(dt).nextAll('dd').first();
      fields[key] = dd;
    });
    const status = clean(info.find('dd.redBold').first().text()) || null;

    let current = null; let minimum = null;
    for (const key of Object.keys(fields)) {
      if (/current bid/i.test(key)) current = parseMoney(fields[key].find('span').first().text());
      else if (/minimum bid/i.test(key)) minimum = parseMoney(clean(fields[key].text()).split(' ')[0]);
    }
    let price = null; let priceLabel = null;
    if (current != null && current > 0) { price = current; priceLabel = 'Oferta actual'; }
    else if (minimum != null) { price = minimum; priceLabel = 'Oferta mínima (sin ofertas)'; }
    else if (current != null) { price = current; priceLabel = 'Sin ofertas'; }
    const get = (re) => {
      const k = Object.keys(fields).find((x) => re.test(x));
      return k ? clean(fields[k].text()) : null;
    };
    const img = $(tr).find('img[src*="/images/"]').not('[src*="bidding"]').last().attr('src') || null;
    const location = (get(/^location/i) || '').replace(/,\s*/g, ', ') || null;

    items.push({
      source: ID,
      extId: lcn,
      title,
      url: abs(href),
      image: abs(img),
      location,
      category: get(/^commodity/i),
      price,
      priceLabel,
      closesAt: parseGcDate(get(/^closing/i)),
      status,
    });
  });
  return { total, items };
}

async function fetchAll({ delayMs = 1500, maxPages = 200, log = console.log } = {}) {
  const all = [];
  let start = 1; let total = null; let page = 0;
  while (page < maxPages) {
    const html = await fetchText(listUrl(start));
    const { total: t, items } = parseList(html);
    if (total == null) total = t;
    all.push(...items);
    page += 1;
    log(`[${ID}] página ${page}: ${items.length} artículos (total ${total ?? '?'})`);
    if (!items.length || (total != null && start + PER_PAGE > total)) break;
    start += PER_PAGE;
    await sleep(delayMs);
  }
  return all;
}

module.exports = { ID, NAME, fetchAll, parseList, listUrl };
