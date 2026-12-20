const db = require('./database');

const MAX_ITEMS = 200;

// Turns pasted tracklist text into [{ artist, title }] rows. Handles both
//   "01. Artist - Track" (one track per line) and
//   "1 / Artist / Track" blocks (number, artist and title on separate lines, as copied from Mixcloud etc).
// A new block starts at a line beginning with the next expected track number; timestamps (8:58) are dropped.
// Kept in step with client/src/utils/tracklist.ts.
function parseTracklist(text) {
  // Tabs (cells copied from a table) count as line breaks
  const lines = String(text || '').split(/\r?\n|\t/).map((l) => l.trim()).filter(Boolean);
  const blocks = [];
  let current = null;
  for (const line of lines) {
    const m = line.match(/^(\d{1,3})[.)]?(?:\s+(.*))?$/);
    if (m && Number(m[1]) === blocks.length + 1) {
      current = m[2] ? [m[2].trim()] : [];
      blocks.push(current);
    } else if (current) {
      current.push(line);
    } else {
      blocks.push([line]); // unnumbered list: one track per line
    }
  }
  const items = [];
  for (const block of blocks) {
    const parts = block.filter((p) => !/^\d{1,2}:\d{2}(:\d{2})?$/.test(p));
    if (!parts.length) continue;
    if (parts.length === 1) {
      const dash = parts[0].search(/ [-–—] /);
      if (dash > 0) items.push({ artist: parts[0].slice(0, dash).trim(), title: parts[0].slice(dash + 3).trim() });
      else items.push({ artist: null, title: parts[0] });
    } else {
      items.push({ artist: parts[0], title: parts.slice(1).join(' ') });
    }
  }
  return items.filter((i) => i.title);
}

// Cleans client input; returns an error string or the rows to store
function validateItems(items) {
  if (!Array.isArray(items)) return 'items must be an array';
  if (items.length > MAX_ITEMS) return `A tracklist can have at most ${MAX_ITEMS} tracks`;
  const out = [];
  for (const item of items) {
    const title = typeof item?.title === 'string' ? item.title.trim() : '';
    if (!title) return 'Every track needs a title';
    const artist = typeof item.artist === 'string' && item.artist.trim() ? item.artist.trim() : null;
    out.push({ artist, title });
  }
  return out;
}

const deleteStmt = db.prepare('DELETE FROM tracklist_items WHERE mix_id = ?');
const insertStmt = db.prepare('INSERT INTO tracklist_items (mix_id, position, artist, title) VALUES (?, ?, ?, ?)');

const replaceTracklist = db.transaction((mixId, items) => {
  deleteStmt.run(mixId);
  items.forEach((item, i) => insertStmt.run(mixId, i, item.artist, item.title));
});

function getTracklist(mixId) {
  return db.prepare('SELECT id, position, artist, title FROM tracklist_items WHERE mix_id = ? ORDER BY position').all(mixId);
}

// All tracklists keyed by mix id, in one query
function allTracklists() {
  const byMix = new Map();
  for (const row of db.prepare('SELECT id, mix_id, position, artist, title FROM tracklist_items ORDER BY mix_id, position').all()) {
    const { mix_id, ...item } = row;
    if (!byMix.has(mix_id)) byMix.set(mix_id, []);
    byMix.get(mix_id).push(item);
  }
  return byMix;
}

// One-time copy of the old free-text tracklists into rows (guarded by a settings flag)
const migrated = db.prepare("SELECT value FROM settings WHERE key = 'tracklist_items_migrated'").get();
if (!migrated) {
  db.transaction(() => {
    const mixes = db.prepare(
      "SELECT id, tracklist FROM mixes WHERE tracklist IS NOT NULL AND TRIM(tracklist) != '' AND id NOT IN (SELECT mix_id FROM tracklist_items)"
    ).all();
    for (const mix of mixes) replaceTracklist(mix.id, parseTracklist(mix.tracklist).slice(0, MAX_ITEMS));
    db.prepare("INSERT INTO settings (key, value) VALUES ('tracklist_items_migrated', ?)").run(new Date().toISOString());
    if (mixes.length) console.log(`Tracklists: converted ${mixes.length} legacy tracklist(s) to rows`);
  })();
}

module.exports = { parseTracklist, validateItems, replaceTracklist, getTracklist, allTracklists, MAX_ITEMS };
