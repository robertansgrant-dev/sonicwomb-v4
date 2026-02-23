const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const DB_DIR = process.env.DATA_DIR ? path.join(process.env.DATA_DIR, 'db') : path.join(__dirname);
const DB_PATH = path.join(DB_DIR, 'sonicwomb.db');

if (!fs.existsSync(DB_DIR)) {
  fs.mkdirSync(DB_DIR, { recursive: true });
}

const db = new Database(DB_PATH);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS mixes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    date TEXT NOT NULL,
    event TEXT,
    genre TEXT,
    tracklist TEXT,
    duration INTEGER,
    filename TEXT NOT NULL,
    filepath TEXT NOT NULL,
    uploadDate TEXT NOT NULL
  );
`);

// Safe migrations
const cols = db.pragma('table_info(mixes)').map((c) => c.name);
if (!cols.includes('play_count')) {
  db.exec('ALTER TABLE mixes ADD COLUMN play_count INTEGER NOT NULL DEFAULT 0');
}
if (!cols.includes('filesize')) {
  db.exec('ALTER TABLE mixes ADD COLUMN filesize INTEGER');
}
if (!cols.includes('sort_order')) {
  db.exec('ALTER TABLE mixes ADD COLUMN sort_order INTEGER');
  // Initialise based on current uploadDate DESC order (newest = 0)
  const rows = db.prepare('SELECT id FROM mixes ORDER BY uploadDate DESC').all();
  const stmt = db.prepare('UPDATE mixes SET sort_order = ? WHERE id = ?');
  db.transaction(() => rows.forEach((row, i) => stmt.run(i, row.id)))();
}
if (!cols.includes('total_seconds_played')) {
  db.exec('ALTER TABLE mixes ADD COLUMN total_seconds_played INTEGER NOT NULL DEFAULT 0');
}

module.exports = db;
