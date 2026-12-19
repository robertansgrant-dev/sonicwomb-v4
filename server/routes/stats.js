const express = require('express');
const crypto = require('crypto');
const db = require('../db/database');
const authMiddleware = require('../middleware/auth');

const router = express.Router();

const BOT_RE = /bot|crawl|spider|slurp|preview|facebookexternalhit|whatsapp|telegram|discord|curl|wget|python|headless|lighthouse/i;
const DEDUPE_MINUTES = 30;

// Calendar day in UK time, as YYYY-MM-DD
function ukDay(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(date);
}

function classifySource(referrer) {
  if (!referrer) return 'Direct';
  let host;
  try {
    host = new URL(referrer).hostname.replace(/^www\./, '');
  } catch {
    return 'Direct';
  }
  if (/sonicwomb\.com$|localhost|127\.0\.0\.1|vercel\.app$/.test(host)) return 'Direct';
  if (/facebook\.com$|fb\.com$|fb\.me$/.test(host)) return 'Facebook';
  if (/instagram\.com$/.test(host)) return 'Instagram';
  if (/whatsapp\.com$|wa\.me$/.test(host)) return 'WhatsApp';
  if (/^t\.co$|twitter\.com$|x\.com$/.test(host)) return 'X / Twitter';
  if (/google\./.test(host)) return 'Google';
  if (/bing\.com$|duckduckgo\.com$|yahoo\./.test(host)) return 'Other search';
  if (/reddit\.com$/.test(host)) return 'Reddit';
  if (/mixcloud\.com$|soundcloud\.com$/.test(host)) return 'Mixcloud / SoundCloud';
  return host;
}

// POST /api/track — public; records one page load
router.post('/track', (req, res) => {
  const ua = req.headers['user-agent'] || '';
  if (!ua || BOT_RE.test(ua)) return res.status(204).end();

  const rawPath = typeof req.body?.path === 'string' ? req.body.path.slice(0, 200) : '/';
  const referrer = typeof req.body?.referrer === 'string' ? req.body.referrer.slice(0, 500) : '';
  const mixMatch = rawPath.match(/^\/(?:mix|field|track|video)\/(\d+)/);

  const now = new Date();
  const day = ukDay(now);
  const ip = req.headers['fly-client-ip'] || (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.ip || '';
  const secret = process.env.SECRET_KEY || 'fallback-secret';
  const visitor = crypto.createHash('sha256').update(`${secret}|${day}|${ip}|${ua}`).digest('hex').slice(0, 16);

  try {
    // Ignore reloads of the same page by the same visitor within a short window
    const since = new Date(now.getTime() - DEDUPE_MINUTES * 60 * 1000).toISOString();
    const recent = db.prepare('SELECT 1 FROM visits WHERE visitor = ? AND path = ? AND ts > ? LIMIT 1').get(visitor, rawPath, since);
    if (!recent) {
      db.prepare('INSERT INTO visits (ts, day, path, mix_id, visitor, source) VALUES (?, ?, ?, ?, ?, ?)').run(
        now.toISOString(),
        day,
        rawPath,
        mixMatch ? parseInt(mixMatch[1], 10) : null,
        visitor,
        classifySource(referrer)
      );
    }
    res.status(204).end();
  } catch (err) {
    console.error('Error recording visit:', err);
    res.status(500).json({ error: 'Failed to record visit' });
  }
});

// GET /api/admin/stats — admin only
router.get('/admin/stats', authMiddleware, (req, res) => {
  try {
    const today = ukDay();
    const noon = new Date(`${today}T12:00:00Z`).getTime();
    const dayOffset = (n) => new Date(noon - n * 86400000).toISOString().slice(0, 10);

    // Visitor hashes reset daily, so "visitors" over a range = sum of daily unique visitors
    const range = (fromDay) => db.prepare(`
      SELECT COALESCE(SUM(v), 0) AS visits, COALESCE(SUM(u), 0) AS visitors FROM (
        SELECT COUNT(*) AS v, COUNT(DISTINCT visitor) AS u FROM visits WHERE day >= ? GROUP BY day
      )`).get(fromDay);

    const totals = {
      today: range(today),
      week: range(dayOffset(6)),
      month: range(dayOffset(29)),
      all: range('0000-00-00'),
    };

    const rows = db.prepare(`
      SELECT day, COUNT(*) AS visits, COUNT(DISTINCT visitor) AS visitors
      FROM visits WHERE day >= ? GROUP BY day`).all(dayOffset(29));
    const byDay = new Map(rows.map((r) => [r.day, r]));
    const daily = [];
    for (let i = 29; i >= 0; i--) {
      const day = dayOffset(i);
      daily.push(byDay.get(day) ?? { day, visits: 0, visitors: 0 });
    }

    const topMixes = db.prepare(`
      SELECT v.mix_id AS id, m.title, m.kind, COUNT(*) AS opens
      FROM visits v JOIN mixes m ON m.id = v.mix_id
      WHERE v.mix_id IS NOT NULL
      GROUP BY v.mix_id ORDER BY opens DESC LIMIT 10`).all();

    const sources = db.prepare(`
      SELECT source, COUNT(*) AS visits FROM visits
      GROUP BY source ORDER BY visits DESC LIMIT 10`).all();

    const first = db.prepare('SELECT MIN(day) AS day FROM visits').get();

    res.json({ totals, daily, topMixes, sources, since: first?.day ?? null });
  } catch (err) {
    console.error('Error fetching stats:', err);
    res.status(500).json({ error: 'Failed to fetch stats' });
  }
});

module.exports = router;
