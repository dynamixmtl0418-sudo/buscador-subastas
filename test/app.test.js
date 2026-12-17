const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { openDb } = require('../src/db');
const { storeItems, closingAlerts, savedSearchAlerts } = require('../src/sync');
const { createApp } = require('../src/server');
const gc = require('../src/sources/gcsurplus');
const ab = require('../src/sources/alberta');
const { matches } = require('../src/search');

const fx = (f) => fs.readFileSync(path.join(__dirname, 'fixtures', f), 'utf8');

test('GCSurplus: lee artículos, precio, cierre y total', () => {
  const { total, items } = gc.parseList(fx('gcsurplus-list.html'));
  assert.strictEqual(total, 29);
  assert.strictEqual(items.length, 25);
  const f150 = items.find((i) => i.extId === '783632');
  assert.strictEqual(f150.title, '2018 Ford F-150 XLT SuperCrew 4WD');
  assert.strictEqual(f150.price, 12500);
  assert.match(f150.priceLabel, /mínima/);
  assert.strictEqual(f150.location, 'Regina, SK');
  assert.match(f150.url, /^https:\/\/gcsurplus\.ca\/mn-eng\.cfm\?.*lcn=783632/);
  assert.match(f150.image, /^https:\/\/gcsurplus\.ca\/ic-ci\//);
  const cred = items.find((i) => i.extId === '783346');
  assert.strictEqual(cred.closesAt, '2026-12-17T19:42:00.000Z'); // 2:42 p.m. hora del Este
  assert.strictEqual(cred.price, 17);
});

test('Alberta: lee lista y subcategorías', () => {
  const items = ab.parseList(fx('alberta-list.html'));
  assert.strictEqual(items.length, 20);
  const flex = items.find((i) => i.extId === '56493');
  assert.strictEqual(flex.title, '2009 Ford Flex SEL');
  assert.strictEqual(flex.closesAt, '2027-01-05T01:30:00.000Z'); // 18:30 hora de Alberta
  assert.ok(ab.parseHome(fx('alberta-home.html')).length > 0);
});

test('búsqueda por palabras y prefijos', () => {
  const it = { title: '2015 Ford Explorer XLT', category: 'Cars', location: 'Ottawa, ON' };
  assert.ok(matches(it, 'ford explorer'));
  assert.ok(matches(it, 'FORD explor'));
  assert.ok(!matches(it, 'ford escape'));
});

function item(extId, price, closesAt, title = 'Ford Explorer 2015') {
  return { source: 'gcsurplus', extId, title, url: 'https://x', image: null, location: 'Ottawa, ON', category: null, price, priceLabel: 'Oferta actual', closesAt, status: 'Open' };
}

test('favoritos: alertas de precio, cierre y fin; historial', async () => {
  const db = openDb(':memory:');
  const future = new Date(Date.now() + 20 * 3600e3).toISOString();
  storeItems(db, 'gcsurplus', [item('1', 100, future), item('2', 50, future, 'Mesa')], '2026-01-01T00:00:00Z');
  db.prepare("INSERT INTO favorites (item_id, added_at) VALUES ('gcsurplus:1', 'x')").run();
  storeItems(db, 'gcsurplus', [item('1', 150, future)], '2026-01-01T00:30:00Z');
  const n = db.prepare('SELECT kind, message FROM notifications').all();
  assert.ok(n.some((x) => x.kind === 'precio' && /150/.test(x.message)));
  assert.strictEqual(db.prepare("SELECT active FROM items WHERE id='gcsurplus:2'").get().active, 0);
  assert.strictEqual(db.prepare("SELECT COUNT(*) c FROM price_history WHERE item_id='gcsurplus:1'").get().c, 2);
  closingAlerts(db);
  closingAlerts(db); // no se repite
  assert.strictEqual(db.prepare("SELECT COUNT(*) c FROM notifications WHERE kind='cierre'").get().c, 1);
  storeItems(db, 'gcsurplus', [item('3', 10, future)], '2026-01-01T01:00:00Z');
  assert.ok(db.prepare("SELECT 1 FROM notifications WHERE kind='cerrada'").get());
});

test('API: búsqueda ordenada, favoritos y búsquedas guardadas', async () => {
  const db = openDb(':memory:');
  const t = (h) => new Date(Date.now() + h * 3600e3).toISOString();
  storeItems(db, 'gcsurplus', [item('a', 9000, t(48), '2016 Ford Explorer'), item('b', 7000, t(5), '2014 Ford Explorer XLT'), item('c', 30, t(2), 'Silla')]);
  const app = createApp(db);
  const srv = app.listen(0);
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    let r = await (await fetch(`${base}/api/search?q=ford%20explorer`)).json();
    assert.deepStrictEqual(r.items.map((i) => i.ext_id), ['b', 'a']); // cierra primero
    r = await (await fetch(`${base}/api/search?q=ford&sort=price_desc`)).json();
    assert.strictEqual(r.items[0].ext_id, 'a');
    await fetch(`${base}/api/favorites/gcsurplus:a`, { method: 'POST' });
    r = await (await fetch(`${base}/api/favorites`)).json();
    assert.strictEqual(r.items.length, 1);
    await fetch(`${base}/api/searches`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: 'ford explorer' }) });
    savedSearchAlerts(db);
    assert.strictEqual(db.prepare("SELECT COUNT(*) c FROM notifications WHERE kind='nuevo'").get().c, 0); // los existentes no avisan
    storeItems(db, 'gcsurplus', [item('a', 9000, t(48)), item('b', 7000, t(5)), item('d', 5000, t(30), '2012 Ford Explorer')]);
    savedSearchAlerts(db);
    assert.strictEqual(db.prepare("SELECT COUNT(*) c FROM notifications WHERE kind='nuevo'").get().c, 1);
    const page = await (await fetch(`${base}/`)).text();
    assert.match(page, /Buscador de subastas/);
  } finally { srv.close(); }
});

test('acceso con contraseña: página de inicio y cookie', async () => {
  process.env.APP_PASSWORD = 'Secreto123';
  const app = createApp(openDb(':memory:'));
  delete process.env.APP_PASSWORD;
  const srv = app.listen(0);
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    let r = await fetch(`${base}/`, { redirect: 'manual' });
    assert.strictEqual(r.headers.get('location'), '/login');
    r = await fetch(`${base}/login`, { method: 'POST', body: new URLSearchParams({ password: 'malo' }), redirect: 'manual' });
    assert.strictEqual(r.status, 401);
    r = await fetch(`${base}/login`, { method: 'POST', body: new URLSearchParams({ password: ' Secreto123 ' }), redirect: 'manual' });
    assert.strictEqual(r.status, 302);
    const cookie = r.headers.get('set-cookie').split(';')[0];
    r = await fetch(`${base}/api/status`, { headers: { cookie } });
    assert.strictEqual(r.status, 200);
  } finally { srv.close(); }
});

test('filtro por ciudad', async () => {
  const db = openDb(':memory:');
  const t = new Date(Date.now() + 5 * 3600e3).toISOString();
  storeItems(db, 'gcsurplus', [
    { ...item('x', 1, t, 'Ford Explorer'), location: 'Ottawa, ON' },
    { ...item('y', 2, t, 'Ford Explorer'), location: 'Montreal, QC' },
  ]);
  const srv = createApp(db).listen(0);
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    const cities = await (await fetch(`${base}/api/cities`)).json();
    assert.deepStrictEqual(cities.map((c) => c.location), ['Montreal, QC', 'Ottawa, ON']);
    const r = await (await fetch(`${base}/api/search?q=ford&city=${encodeURIComponent('Montreal, QC')}`)).json();
    assert.deepStrictEqual(r.items.map((i) => i.ext_id), ['y']);
  } finally { srv.close(); }
});
