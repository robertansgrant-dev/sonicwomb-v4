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
// Tracks share the mixes table; `kind` tells them apart
if (!cols.includes('kind')) {
  db.exec("ALTER TABLE mixes ADD COLUMN kind TEXT NOT NULL DEFAULT 'mix'");
}
for (const [name, type] of [['bpm', 'INTEGER'], ['musical_key', 'TEXT'], ['label', 'TEXT']]) {
  if (!cols.includes(name)) db.exec(`ALTER TABLE mixes ADD COLUMN ${name} ${type}`);
}
// Optional YouTube video id; an item may be video-only (empty filename/filepath)
if (!cols.includes('youtube_id')) {
  db.exec('ALTER TABLE mixes ADD COLUMN youtube_id TEXT');
}
// One featured item per kind, shown on the home page
if (!cols.includes('featured')) {
  db.exec('ALTER TABLE mixes ADD COLUMN featured INTEGER NOT NULL DEFAULT 0');
}
if (!cols.includes('online')) {
  db.exec('ALTER TABLE mixes ADD COLUMN online INTEGER NOT NULL DEFAULT 1');
}
// Audio quality, read from the file header (see lib/audioInfo.js)
for (const [name, type] of [['sample_rate', 'INTEGER'], ['bitrate', 'INTEGER'], ['vbr', 'INTEGER'], ['channels', 'TEXT'], ['bit_depth', 'INTEGER']]) {
  if (!cols.includes(name)) db.exec(`ALTER TABLE mixes ADD COLUMN ${name} ${type}`);
}

// Editable site content (home page intro, photo filename)
db.exec('CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)');

// Structured tracklists: one row per track (see db/tracklist.js). The old `tracklist` text column is kept.
db.exec(`
  CREATE TABLE IF NOT EXISTS tracklist_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    mix_id INTEGER NOT NULL REFERENCES mixes(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    artist TEXT,
    title TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_tracklist_mix ON tracklist_items(mix_id, position);
`);

// Traffic counter: one row per page load. `visitor` is a hash that changes daily (no IPs stored).
db.exec(`
  CREATE TABLE IF NOT EXISTS visits (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts TEXT NOT NULL,
    day TEXT NOT NULL,
    path TEXT NOT NULL,
    mix_id INTEGER,
    visitor TEXT NOT NULL,
    source TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_visits_day ON visits(day);
  CREATE INDEX IF NOT EXISTS idx_visits_visitor ON visits(visitor, path, ts);
`);

module.exports = db;
