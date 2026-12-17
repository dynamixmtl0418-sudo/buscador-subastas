const path = require('path');
const express = require('express');
const { openDb } = require('./db');
const { syncAll, SOURCES } = require('./sync');
const { matches } = require('./search');
const mailer = require('./mailer');

function createApp(db) {
  const app = express();
  app.use(express.json());

  // Contraseña opcional (recomendada si la app se publica en internet).
  // Página de acceso propia con cookie: más fácil que la ventana del navegador.
  if (process.env.APP_PASSWORD) {
    const crypto = require('crypto');
    const expected = process.env.APP_PASSWORD.trim();
    const token = crypto.createHmac('sha256', expected).update('subasta-sesion').digest('hex');
    const hasCookie = (req) => (req.headers.cookie || '').split(';').some((c) => c.trim() === `sesion=${token}`);
    const loginPage = (error) => `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1"><title>Entrar — Subastas</title>
      <style>body{font:16px system-ui,sans-serif;background:#f6f7f9;display:grid;place-items:center;min-height:100vh;margin:0}
      form{background:#fff;padding:28px;border-radius:12px;border:1px solid #e4e7ec;width:min(340px,90vw)}
      input,button{width:100%;padding:10px;font:inherit;border-radius:8px;border:1px solid #d0d5dd;box-sizing:border-box;margin-top:10px}
      button{background:#1d4ed8;color:#fff;border:none;cursor:pointer}.err{color:#b42318;margin-top:10px}</style></head>
      <body><form method="post" action="/login"><h2 style="margin:0">🔨 Buscador de subastas</h2>
      <input type="password" name="password" placeholder="Contraseña" autofocus autocomplete="current-password">
      <button>Entrar</button>${error ? '<div class="err">Contraseña incorrecta. Inténtalo de nuevo.</div>' : ''}</form></body></html>`;
    app.get('/login', (req, res) => res.send(loginPage(false)));
    app.post('/login', express.urlencoded({ extended: false }), (req, res) => {
      const given = String((req.body && req.body.password) || '').trim();
      if (given === expected) {
        res.set('Set-Cookie', `sesion=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${60 * 60 * 24 * 365}${req.secure || req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}`);
        return res.redirect('/');
      }
      res.status(401).send(loginPage(true));
    });
    app.use((req, res, next) => {
      if (hasCookie(req)) return next();
      if (req.path.startsWith('/api/')) return res.status(401).json({ error: 'Inicia sesión' });
      res.redirect('/login');
    });
  }

  app.use(express.static(path.join(__dirname, '..', 'public')));

  const favSet = () => new Set(db.prepare('SELECT item_id FROM favorites').all().map((r) => r.item_id));
  const withHistoryInfo = (rows) => {
    const cnt = db.prepare('SELECT COUNT(*) c, MIN(price) mn, MAX(price) mx FROM price_history WHERE item_id=?');
    const favs = favSet();
    return rows.map((r) => {
      const h = cnt.get(r.id);
      return { ...r, favorite: favs.has(r.id), price_changes: Math.max(0, h.c - 1) };
    });
  };

  // Búsqueda: /api/search?q=ford explorer&sort=closing|price_asc|price_desc|new&source=
  app.get('/api/search', (req, res) => {
    const q = String(req.query.q || '');
    const sort = String(req.query.sort || 'closing');
    const source = String(req.query.source || '');
    const city = String(req.query.city || '');
    const now = new Date().toISOString();
    let rows = db.prepare(`SELECT * FROM items WHERE active=1 AND (closes_at IS NULL OR closes_at > ?)
      ${source ? 'AND source = ?' : ''}`).all(...(source ? [now, source] : [now]));
    rows = rows.filter((r) => matches(r, q) && (!city || (r.location || '') === city));
    const cmp = {
      closing: (a, b) => (a.closes_at || '9').localeCompare(b.closes_at || '9'),
      price_asc: (a, b) => (a.price ?? Infinity) - (b.price ?? Infinity),
      price_desc: (a, b) => (b.price ?? -1) - (a.price ?? -1),
      new: (a, b) => b.first_seen.localeCompare(a.first_seen),
    }[sort] || ((a, b) => (a.closes_at || '9').localeCompare(b.closes_at || '9'));
    rows.sort(cmp);
    res.json({ count: rows.length, items: withHistoryInfo(rows.slice(0, 300)) });
  });

  // Ciudades con subastas activas, para el filtro.
  app.get('/api/cities', (req, res) => {
    const rows = db.prepare(`SELECT location, COUNT(*) AS count FROM items
      WHERE active=1 AND location IS NOT NULL AND location <> '' AND (closes_at IS NULL OR closes_at > ?)
      GROUP BY location ORDER BY location`).all(new Date().toISOString());
    res.json(rows);
  });

  app.get('/api/items/:id', (req, res) => {
    const item = db.prepare('SELECT * FROM items WHERE id=?').get(req.params.id);
    if (!item) return res.status(404).json({ error: 'No encontrado' });
    const history = db.prepare('SELECT price, price_label, seen_at FROM price_history WHERE item_id=? ORDER BY seen_at').all(item.id);
    res.json({ ...withHistoryInfo([item])[0], history });
  });

  app.get('/api/favorites', (req, res) => {
    const rows = db.prepare(`SELECT i.* FROM favorites f JOIN items i ON i.id=f.item_id
      ORDER BY i.active DESC, i.closes_at`).all();
    res.json({ items: withHistoryInfo(rows) });
  });
  app.post('/api/favorites/:id', (req, res) => {
    db.prepare('INSERT OR IGNORE INTO favorites (item_id, added_at) VALUES (?,?)').run(req.params.id, new Date().toISOString());
    res.json({ ok: true });
  });
  app.delete('/api/favorites/:id', (req, res) => {
    db.prepare('DELETE FROM favorites WHERE item_id=?').run(req.params.id);
    res.json({ ok: true });
  });

  app.get('/api/searches', (req, res) => res.json(db.prepare('SELECT * FROM saved_searches ORDER BY id DESC').all()));
  app.post('/api/searches', (req, res) => {
    const q = String(req.body.query || '').trim();
    if (!q) return res.status(400).json({ error: 'Escribe una búsqueda' });
    const r = db.prepare('INSERT OR IGNORE INTO saved_searches (query, created_at) VALUES (?,?)').run(q, new Date().toISOString());
    // Los resultados que ya existen no generan alerta: solo los nuevos.
    const s = db.prepare('SELECT * FROM saved_searches WHERE query=?').get(q);
    if (r.changes) {
      const mark = db.prepare('INSERT OR IGNORE INTO search_seen (search_id, item_id) VALUES (?,?)');
      db.prepare('SELECT id, title, category, location FROM items WHERE active=1').all()
        .filter((it) => matches(it, q)).forEach((it) => mark.run(s.id, it.id));
    }
    res.json(s);
  });
  app.delete('/api/searches/:id', (req, res) => {
    db.prepare('DELETE FROM saved_searches WHERE id=?').run(req.params.id);
    db.prepare('DELETE FROM search_seen WHERE search_id=?').run(req.params.id);
    res.json({ ok: true });
  });

  app.get('/api/notifications', (req, res) => {
    const rows = db.prepare(`SELECT n.*, i.url, i.title FROM notifications n LEFT JOIN items i ON i.id=n.item_id
      ORDER BY n.id DESC LIMIT 100`).all();
    res.json({ unread: rows.filter((r) => !r.read).length, items: rows });
  });
  app.post('/api/notifications/read', (req, res) => {
    db.prepare('UPDATE notifications SET read=1').run();
    res.json({ ok: true });
  });

  app.get('/api/status', (req, res) => {
    const last = SOURCES.map((s) => ({
      id: s.ID, name: s.NAME,
      last: db.prepare('SELECT * FROM sync_runs WHERE source=? ORDER BY id DESC LIMIT 1').get(s.ID) || null,
      active: db.prepare('SELECT COUNT(*) c FROM items WHERE source=? AND active=1').get(s.ID).c,
    }));
    res.json({ sources: last, email: mailer.configured() });
  });
  app.post('/api/sync', (req, res) => {
    syncAll(db).catch((e) => console.error(e));
    res.json({ ok: true, message: 'Actualización iniciada' });
  });

  return app;
}

if (require.main === module) {
  const db = openDb();
  const app = createApp(db);
  const port = Number(process.env.PORT || 3000);
  const minutes = Number(process.env.SYNC_MINUTES || 30);
  app.listen(port, () => console.log(`Buscador de subastas en http://localhost:${port}`));
  const run = () => syncAll(db).catch((e) => console.error('Error al sincronizar:', e));
  run();
  setInterval(run, minutes * 60e3);
  // Revisión de cierres cada 5 min, para no perder la alerta de 1 hora.
  const { closingAlerts } = require('./sync');
  setInterval(() => { closingAlerts(db); mailer.sendPendingEmails(db); }, 5 * 60e3);
}

module.exports = { createApp };
