const path = require('path');
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');

// Pequeño envoltorio para tener la misma interfaz que usábamos (pragma y transaction).
class Database extends DatabaseSync {
  pragma(sql) { this.exec(`PRAGMA ${sql}`); }
  transaction(fn) {
    return (...args) => {
      this.exec('BEGIN');
      try { const r = fn(...args); this.exec('COMMIT'); return r; } catch (e) { this.exec('ROLLBACK'); throw e; }
    };
  }
}

function openDb(file = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'subasta.db')) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.exec(`
    CREATE TABLE IF NOT EXISTS items (
      id TEXT PRIMARY KEY,            -- fuente:idExterno
      source TEXT NOT NULL,
      ext_id TEXT NOT NULL,
      title TEXT NOT NULL,
      url TEXT,
      image TEXT,
      location TEXT,
      category TEXT,
      price REAL,
      price_label TEXT,
      closes_at TEXT,
      status TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      first_seen TEXT NOT NULL,
      last_seen TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_items_closes ON items(closes_at);
    CREATE TABLE IF NOT EXISTS price_history (
      item_id TEXT NOT NULL,
      price REAL,
      price_label TEXT,
      seen_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ph_item ON price_history(item_id, seen_at);
    CREATE TABLE IF NOT EXISTS favorites (
      item_id TEXT PRIMARY KEY,
      added_at TEXT NOT NULL,
      alerted_24h INTEGER NOT NULL DEFAULT 0,
      alerted_1h INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS saved_searches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      query TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS search_seen (
      search_id INTEGER NOT NULL,
      item_id TEXT NOT NULL,
      PRIMARY KEY (search_id, item_id)
    );
    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      item_id TEXT,
      kind TEXT NOT NULL,             -- precio | cierre | nuevo | cerrada
      message TEXT NOT NULL,
      created_at TEXT NOT NULL,
      read INTEGER NOT NULL DEFAULT 0,
      emailed INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS sync_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source TEXT NOT NULL,
      started_at TEXT NOT NULL,
      finished_at TEXT,
      count INTEGER,
      error TEXT
    );
  `);
  return db;
}

module.exports = { openDb };
