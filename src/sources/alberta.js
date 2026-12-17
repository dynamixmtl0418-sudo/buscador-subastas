// Alberta Online Auction (gobierno de Alberta): registro gratis, sin comisión del comprador,
// no menciona depósito. https://surplus.gov.ab.ca/OA/
const cheerio = require('cheerio');
const { parseLocalIso, parseMoney, sleep, fetchText } = require('../util');

const ID = 'alberta';
const NAME = 'Alberta Online Auction (Gobierno de Alberta)';
const ROOT = 'https://surplus.gov.ab.ca/OA/';

function clean(s) {
  return (s || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
}

// Página principal: subcategorías con su número de artículos, p. ej. "Trailers (1)".
function parseHome(html) {
  const $ = cheerio.load(html);
  const subs = [];
  $('a[href*="ItemList.aspx?subCategoryID="]').each((_, a) => {
    const href = $(a).attr('href');
    const id = (href.match(/subCategoryID=(\d+)/) || [])[1];
    const m = clean($(a).text()).match(/^(.*)\((\d+)\)$/);
    if (id && m && +m[2] > 0) subs.push({ id, name: clean(m[1]), count: +m[2] });
  });
  return subs;
}

function parseList(html, category = null) {
  const $ = cheerio.load(html);
  const items = [];
  $('#ctl00_body_GridView1 > tbody > tr').each((_, tr) => {
    const titleA = $(tr).find('a[id$="_hlTitle"]').first();
    if (!titleA.length) return;
    const href = titleA.attr('href') || '';
    const extId = (href.match(/AuctionID=(\d+)/) || [])[1];
    if (!extId) return;
    let title = clean(titleA.text());
    let location = clean($(tr).children('td').eq(2).text()) || null;
    const locInTitle = title.match(/\(Located in ([^)]+)\)/i);
    if (locInTitle) {
      location = `${locInTitle[1]}, AB`;
      title = clean(title.replace(locInTitle[0], ''));
    } else if (location && /Surplus Sales (\w+)/i.test(location)) {
      location = `${location.match(/Surplus Sales (\w+)/i)[1]}, AB`;
    } else if (location && /^Lat/i.test(location)) {
      location = 'Alberta';
    }
    const closing = $(tr).find('[closingdate]').attr('closingdate');
    const priceText = clean($(tr).find('span[id$="_lblHighBidAmt"]').text());
    const price = parseMoney(priceText);
    const img = $(tr).find('img[id$="_Image1"]').attr('src') || null;
    items.push({
      source: ID,
      extId,
      title,
      url: new URL(href, ROOT).toString(),
      image: img ? new URL(img, ROOT).toString() : null,
      location,
      category,
      price,
      priceLabel: price != null ? 'Oferta actual' : 'Sin ofertas',
      closesAt: parseLocalIso(closing, 'America/Edmonton'),
      status: 'Open',
    });
  });
  return items;
}

// El precio real se carga por AJAX desde BidInfo.ashx (igual que hace la página).
async function fetchHighBids(ids) {
  if (!ids.length) return {};
  const url = `${ROOT}BidInfo.ashx?rand=${Date.now()}&ids=${ids.join(',')}&isHighBidOnly=1&includeClosed=N`;
  const text = await fetchText(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: '{}',
  });
  const json = JSON.parse(text);
  const out = {};
  for (const row of json.vOAHighBidInfo || []) {
    if (String(row.IsHighBid) === '1') out[String(row.OADetailID)] = parseMoney(row.BidPrice);
  }
  return out;
}

async function fetchAll({ delayMs = 1500, log = console.log } = {}) {
  const home = await fetchText(`${ROOT}ItemsSearch.aspx`);
  const subs = parseHome(home);
  log(`[${ID}] ${subs.length} subcategorías con artículos`);
  const byId = new Map();
  for (const sub of subs) {
    await sleep(delayMs);
    const html = await fetchText(`${ROOT}ItemList.aspx?subCategoryID=${sub.id}`);
    for (const it of parseList(html, sub.name)) byId.set(it.extId, it);
  }
  const items = [...byId.values()];
  // Precios en lotes de 40
  for (let i = 0; i < items.length; i += 40) {
    const batch = items.slice(i, i + 40);
    try {
      const bids = await fetchHighBids(batch.map((x) => x.extId));
      for (const it of batch) {
        if (bids[it.extId] != null) { it.price = bids[it.extId]; it.priceLabel = 'Oferta actual'; }
      }
    } catch (e) {
      log(`[${ID}] no se pudieron leer los precios: ${e.message}`);
    }
    await sleep(delayMs);
  }
  log(`[${ID}] ${items.length} artículos`);
  return items;
}

module.exports = { ID, NAME, fetchAll, parseList, parseHome };
