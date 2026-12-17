// Descarga los artículos de cada fuente, guarda el historial de precios y crea alertas.
const { matches } = require('./search');
const { sendPendingEmails } = require('./mailer');

const SOURCES = [require('./sources/gcsurplus'), require('./sources/alberta')];

const fmtMoney = (n) => (n == null ? '—' : n.toLocaleString('es-CA', { style: 'currency', currency: 'CAD' }));

function notify(db, itemId, kind, message, now) {
  db.prepare('INSERT INTO notifications (item_id, kind, message, created_at) VALUES (?,?,?,?)')
    .run(itemId, kind, message, now);
}

// Guarda los artículos de una fuente. Devuelve cuántos se guardaron.
function storeItems(db, sourceId, items, now = new Date().toISOString()) {
  const getItem = db.prepare('SELECT * FROM items WHERE id = ?');
  const isFav = db.prepare('SELECT 1 FROM favorites WHERE item_id = ?');
  const upsert = db.prepare(`
    INSERT INTO items (id, source, ext_id, title, url, image, location, category, price, price_label,
                       closes_at, status, active, first_seen, last_seen)
    VALUES (@id,@source,@extId,@title,@url,@image,@location,@category,@price,@priceLabel,
            @closesAt,@status,1,@now,@now)
    ON CONFLICT(id) DO UPDATE SET title=excluded.title, url=excluded.url, image=excluded.image,
      location=excluded.location, category=COALESCE(excluded.category, items.category),
      price=excluded.price, price_label=excluded.price_label, closes_at=excluded.closes_at,
      status=excluded.status, active=1, last_seen=excluded.last_seen`);
  const addHist = db.prepare('INSERT INTO price_history (item_id, price, price_label, seen_at) VALUES (?,?,?,?)');

  const tx = db.transaction(() => {
    for (const it of items) {
      const id = `${it.source}:${it.extId}`;
      const prev = getItem.get(id);
      upsert.run({ ...it, id, now });
      const priceChanged = !prev || prev.price !== it.price || prev.price_label !== it.priceLabel;
      if (priceChanged) addHist.run(id, it.price, it.priceLabel, now);
      if (prev && isFav.get(id)) {
        if (prev.price !== it.price) {
          notify(db, id, 'precio',
            `Cambió el precio de "${it.title}": ${fmtMoney(prev.price)} → ${fmtMoney(it.price)}`, now);
        }
        if (prev.closes_at && it.closesAt && prev.closes_at !== it.closesAt) {
          notify(db, id, 'cierre', `Cambió la fecha de cierre de "${it.title}"`, now);
          db.prepare('UPDATE favorites SET alerted_24h=0, alerted_1h=0 WHERE item_id=?').run(id);
        }
      }
    }
    // Lo que ya no aparece en la fuente se marca como cerrado.
    const gone = db.prepare(
      'SELECT i.id, i.title, i.price, f.item_id AS fav FROM items i LEFT JOIN favorites f ON f.item_id=i.id WHERE i.source=? AND i.active=1 AND i.last_seen < ?',
    ).all(sourceId, now);
    for (const g of gone) {
      db.prepare('UPDATE items SET active=0 WHERE id=?').run(g.id);
      if (g.fav) notify(db, g.id, 'cerrada', `La subasta "${g.title}" terminó (último precio visto: ${fmtMoney(g.price)})`, now);
    }
  });
  tx();
  return items.length;
}

// Alertas de cierre (24 h y 1 h antes) para favoritos activos.
function closingAlerts(db, nowDate = new Date()) {
  const now = nowDate.toISOString();
  const favs = db.prepare(`SELECT f.*, i.title, i.closes_at, i.price FROM favorites f
    JOIN items i ON i.id=f.item_id WHERE i.active=1 AND i.closes_at IS NOT NULL`).all();
  for (const f of favs) {
    const ms = new Date(f.closes_at) - nowDate;
    if (ms <= 0) continue;
    if (ms <= 3600e3 && !f.alerted_1h) {
      notify(db, f.item_id, 'cierre', `¡Menos de 1 hora! "${f.title}" cierra pronto. Precio: ${fmtMoney(f.price)}`, now);
      db.prepare('UPDATE favorites SET alerted_1h=1, alerted_24h=1 WHERE item_id=?').run(f.item_id);
    } else if (ms <= 24 * 3600e3 && !f.alerted_24h) {
      notify(db, f.item_id, 'cierre', `"${f.title}" cierra en menos de 24 horas. Precio: ${fmtMoney(f.price)}`, now);
      db.prepare('UPDATE favorites SET alerted_24h=1 WHERE item_id=?').run(f.item_id);
    }
  }
}

// Avisa de artículos nuevos que coinciden con una búsqueda guardada.
function savedSearchAlerts(db, now = new Date().toISOString()) {
  const searches = db.prepare('SELECT * FROM saved_searches').all();
  const active = db.prepare('SELECT id, title, category, location, price FROM items WHERE active=1').all();
  const seen = db.prepare('SELECT 1 FROM search_seen WHERE search_id=? AND item_id=?');
  const mark = db.prepare('INSERT OR IGNORE INTO search_seen (search_id, item_id) VALUES (?,?)');
  for (const s of searches) {
    for (const it of active) {
      if (!matches(it, s.query) || seen.get(s.id, it.id)) continue;
      mark.run(s.id, it.id);
      notify(db, it.id, 'nuevo', `Nuevo resultado para "${s.query}": ${it.title} (${fmtMoney(it.price)})`, now);
    }
  }
}

let running = false;
async function syncAll(db, { log = console.log, sources = SOURCES } = {}) {
  if (running) { log('Ya hay una sincronización en curso'); return; }
  running = true;
  try {
    for (const src of sources) {
      const started = new Date().toISOString();
      const run = db.prepare('INSERT INTO sync_runs (source, started_at) VALUES (?,?)').run(src.ID, started);
      try {
        const items = await src.fetchAll({ log });
        // Si una fuente devuelve 0 artículos, probablemente cambió su página: no cerramos nada.
        if (!items.length) throw new Error('la fuente no devolvió artículos (¿cambió la página?)');
        const n = storeItems(db, src.ID, items, started);
        db.prepare('UPDATE sync_runs SET finished_at=?, count=? WHERE id=?').run(new Date().toISOString(), n, run.lastInsertRowid);
      } catch (e) {
        log(`[${src.ID}] error: ${e.message}`);
        db.prepare('UPDATE sync_runs SET finished_at=?, error=? WHERE id=?').run(new Date().toISOString(), e.message, run.lastInsertRowid);
      }
    }
    closingAlerts(db);
    savedSearchAlerts(db);
    await sendPendingEmails(db, { log });
  } finally {
    running = false;
  }
}

module.exports = { syncAll, storeItems, closingAlerts, savedSearchAlerts, SOURCES };
