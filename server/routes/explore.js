// Explore: tracks that go with a track, or with one of Robbie's mixes, from Deezer's free public API
// (artist radio + top tracks of related artists). Deezer can't be called from the browser, so
// the server asks and caches; BPM / key / energy are worked out in the visitor's browser
// from each track's 30 s preview (client/src/utils/analysis.ts).
const express = require('express');
const db = require('../db/database');
const { getTracklist } = require('../db/tracklist');

const router = express.Router();
const DEEZER = 'https://api.deezer.com';
const CACHE_DAYS = 7;

db.exec('CREATE TABLE IF NOT EXISTS explore_cache (key TEXT PRIMARY KEY, value TEXT NOT NULL, at INTEGER NOT NULL)');
const cacheGet = db.prepare('SELECT value, at FROM explore_cache WHERE key = ?');
const cacheSet = db.prepare('INSERT OR REPLACE INTO explore_cache (key, value, at) VALUES (?, ?, ?)');
db.prepare('DELETE FROM explore_cache WHERE at < ?').run(Date.now() - CACHE_DAYS * 86400000);

async function cached(key, make) {
  const row = cacheGet.get(key);
  if (row && Date.now() - row.at < CACHE_DAYS * 86400000) return JSON.parse(row.value);
  const value = await make();
  cacheSet.run(key, JSON.stringify(value), Date.now());
  return value;
}

// Deezer allows about 50 requests per 5 s from one address (all visitors share the server's),
// so requests are spaced out and retried when Deezer says the quota is used up
let lastRequest = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function deezer(path, params = {}) {
  const url = `${DEEZER}/${path}?${new URLSearchParams(params)}`;
  for (let attempt = 0; attempt < 6; attempt++) {
    const wait = lastRequest + 120 - Date.now();
    lastRequest = Math.max(Date.now(), lastRequest + 120);
    if (wait > 0) await sleep(wait);
    const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
    const data = await res.json();
    if (!data.error) return data;
    if (/quota/i.test(data.error.message || '') && attempt < 5) {
      await sleep(2000 + attempt * 2000);
      continue;
    }
    throw new Error(`Deezer: ${data.error.message || 'error'}`);
  }
  throw new Error('Deezer is busy; try again in a minute');
}

// A list from Deezer; "no data" (some artists have no radio, related artists or top tracks) is an empty list
async function deezerList(path, params) {
  try {
    return (await deezer(path, params)).data || [];
  } catch (e) {
    if (/no data/i.test(e.message)) return [];
    throw e;
  }
}

function trackInfo(t) {
  return {
    id: t.id,
    artist: t.artist.name,
    artist_id: t.artist.id,
    title: t.title,
    album: t.album?.title || '',
    cover: t.album?.cover_medium || '',
    link: t.link || `https://www.deezer.com/track/${t.id}`,
  };
}

const norm = (s) => (s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ' ').trim();

// A tracklist title without notes: "Solstice ( i think ) from Hallucinogen in DUB" → "Solstice",
// "Little Fluffy Clouds/Earth from Adventures…" → "Little Fluffy Clouds"
const plainTitle = (title) => title.replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').split(/\s+from\s+|\s*\/\s*/i)[0].replace(/\s+/g, ' ').trim();

// The best Deezer match for "artist" + "title"; when an artist is given, the hit's artist must share a word with it.
// If the title as written finds nothing, try again without its notes
async function findTrack(artist, title) {
  const found = await findExact(artist, title);
  const plain = plainTitle(title);
  return found || (plain && plain !== title ? findExact(artist, plain) : null);
}

async function findExact(artist, title) {
  const hits = await deezerList('search', { q: `${artist || ''} ${title}`.trim(), limit: 5 });
  if (!artist) return hits[0] ? trackInfo(hits[0]) : null;
  const want = new Set(norm(artist).split(' ').filter((w) => w.length > 1));
  const joined = norm(artist).replace(/ /g, '');
  // "Drum Spyder" is "Drumspyder" on Deezer: compare without spaces too
  const hit = hits.find((h) => {
    const name = norm(h.artist.name);
    return name.split(' ').some((w) => want.has(w)) || name.replace(/ /g, '').includes(joined) || joined.includes(name.replace(/ /g, ''));
  });
  return hit ? trackInfo(hit) : null;
}

async function suggestions(seed, relatedArtists = 10, perArtist = 2) {
  const found = [];
  const seen = new Set([seed.id, `${norm(seed.artist)}|${norm(seed.title)}`]);
  const add = (t) => {
    const info = trackInfo(t);
    const name = `${norm(info.artist)}|${norm(info.title)}`;
    if (seen.has(info.id) || seen.has(name)) return;
    seen.add(info.id); seen.add(name);
    found.push(info);
  };
  (await deezerList(`artist/${seed.artist_id}/radio`, { limit: 25 })).forEach(add);
  const related = await deezerList(`artist/${seed.artist_id}/related`, { limit: relatedArtists });
  for (const a of related) (await deezerList(`artist/${a.id}/top`, { limit: perArtist })).forEach(add);
  // Mostly other artists: the radio leans on the seed's own artist
  const others = found.filter((t) => t.artist_id !== seed.artist_id);
  return [...others, ...found.filter((t) => t.artist_id === seed.artist_id).slice(0, 5)].slice(0, 30);
}

// A small limit per visitor, so one person can't use up the shared Deezer allowance
const hits = new Map();
router.use((req, res, next) => {
  const ip = req.headers['fly-client-ip'] || req.ip;
  const now = Date.now();
  const h = (hits.get(ip) || []).filter((t) => now - t < 60000);
  // A mix page alone fetches ~50 preview links, so allow a few pages a minute
  if (h.length >= 240) return res.status(429).json({ error: 'Slow down a little: too many searches in a minute.' });
  h.push(now);
  hits.set(ip, h);
  if (hits.size > 5000) hits.clear();
  next();
});

const handle = (fn) => async (req, res) => {
  try {
    res.json(await fn(req));
  } catch (e) {
    res.status(502).json({ error: e.message || 'Deezer could not be reached' });
  }
};

// GET /api/explore/search?q=…  → up to 8 tracks
router.get('/search', handle(async (req) => {
  const q = String(req.query.q || '').trim().slice(0, 200);
  if (!q) return [];
  return cached(`search:${norm(q)}`, async () => (await deezerList('search', { q, limit: 8 })).map(trackInfo));
}));

// GET /api/explore/related/:id  → { seed, suggestions }
router.get('/related/:id', handle(async (req) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) throw new Error('Bad track id');
  return cached(`related:${id}`, async () => {
    const seed = trackInfo(await deezer(`track/${id}`));
    return { seed, suggestions: await suggestions(seed) };
  });
}));

// GET /api/explore/track/:id  → preview link and Deezer's BPM. Preview links expire, so these
// are only remembered for 10 minutes (in memory)
const fresh = new Map();
router.get('/track/:id', handle(async (req) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) throw new Error('Bad track id');
  const hit = fresh.get(id);
  if (hit && Date.now() - hit.at < 10 * 60000) return hit.value;
  const t = await deezer(`track/${id}`);
  const value = { preview: t.preview || '', bpm: t.bpm || 0 };
  if (fresh.size > 5000) fresh.clear();
  fresh.set(id, { value, at: Date.now() });
  return value;
}));

// GET /api/explore/mix/:id  → tracks that go with a mix's tracklist, ranked by how many of its tracks they relate to
router.get('/mix/:id', handle(async (req) => {
  const id = Number(req.params.id);
  const mix = db.prepare('SELECT id, title, online FROM mixes WHERE id = ?').get(id);
  if (!mix || mix.online === 0) throw new Error('No such mix');
  const items = getTracklist(id).filter((t) => t.title && !/^unknown$/i.test(t.title)).slice(0, 40);
  const key = `mix:${id}:${norm(items.map((t) => `${t.artist}|${t.title}`).join(';'))}`;
  return cached(key, async () => {
    const seeds = [], missing = [], votes = new Map();
    for (const item of items) {
      const seed = await findTrack(item.artist, item.title);
      if (!seed || seeds.some((s) => s.id === seed.id)) {
        if (!seed) missing.push(item.artist ? `${item.artist} - ${item.title}` : item.title);
        continue;
      }
      seeds.push(seed);
      // Fewer related artists per track than for one track: a tracklist has plenty of seeds
      for (const t of await suggestions(seed, 5, 1)) {
        const v = votes.get(t.id) || { ...t, related_to: [] };
        v.related_to.push(`${seed.artist} - ${seed.title}`);
        votes.set(t.id, v);
      }
    }
    const seedIds = new Set(seeds.map((s) => s.id));
    const ranked = [...votes.values()].filter((v) => !seedIds.has(v.id))
      .sort((a, b) => b.related_to.length - a.related_to.length).slice(0, 40);
    return { mix: { id: mix.id, title: mix.title }, seeds, missing, suggestions: ranked };
  });
}));

module.exports = router;
