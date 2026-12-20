const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const db = require('../db/database');
const auth = require('../middleware/auth');
const { parseBpm, parseYouTubeId } = require('../db/fields');
const { validateItems, replaceTracklist, getTracklist, allTracklists } = require('../db/tracklist');

// GET /api/mixes
router.get('/', (req, res) => {
  try {
    const mixes = db.prepare(
      'SELECT id, title, date, event, genre, tracklist, duration, filename, uploadDate, play_count, filesize, total_seconds_played, sample_rate, bitrate, vbr, channels, bit_depth, online, kind, bpm, musical_key, label, featured, youtube_id FROM mixes ORDER BY COALESCE(sort_order, 9999) ASC'
    ).all();
    const tracklists = allTracklists();
    for (const mix of mixes) mix.tracklist_items = tracklists.get(mix.id) ?? [];
    res.json(mixes);
  } catch (err) {
    console.error('Error fetching mixes:', err);
    res.status(500).json({ error: 'Failed to fetch mixes' });
  }
});

// PATCH /api/mixes/reorder — must be before /:id
router.patch('/reorder', auth, (req, res) => {
  const { order } = req.body;
  if (!Array.isArray(order)) return res.status(400).json({ error: 'order must be an array' });
  try {
    const stmt = db.prepare('UPDATE mixes SET sort_order = ? WHERE id = ?');
    db.transaction(() => order.forEach((id, i) => stmt.run(i, id)))();
    res.json({ success: true });
  } catch (err) {
    console.error('Error reordering:', err);
    res.status(500).json({ error: 'Failed to reorder' });
  }
});

// POST /api/mixes/:id/play — increment play count (no auth required)
router.post('/:id/play', (req, res) => {
  const { id } = req.params;
  try {
    const mix = db.prepare('SELECT id FROM mixes WHERE id = ?').get(id);
    if (!mix) return res.status(404).json({ error: 'Mix not found' });
    db.prepare('UPDATE mixes SET play_count = play_count + 1 WHERE id = ?').run(id);
    const updated = db.prepare('SELECT play_count FROM mixes WHERE id = ?').get(id);
    res.json({ play_count: updated.play_count });
  } catch (err) {
    console.error('Error incrementing play count:', err);
    res.status(500).json({ error: 'Failed to increment play count' });
  }
});

// PATCH /api/mixes/:id/online — take a mix online/offline (admin)
router.patch('/:id/online', auth, (req, res) => {
  const { id } = req.params;
  const { online } = req.body;
  if (typeof online !== 'boolean') return res.status(400).json({ error: 'online must be true or false' });
  try {
    const result = db.prepare('UPDATE mixes SET online = ? WHERE id = ?').run(online ? 1 : 0, id);
    if (!result.changes) return res.status(404).json({ error: 'Mix not found' });
    res.json({ online });
  } catch (err) {
    console.error('Error updating online status:', err);
    res.status(500).json({ error: 'Failed to update online status' });
  }
});

// PATCH /api/mixes/:id/featured — feature on the home page (admin); one per kind
router.patch('/:id/featured', auth, (req, res) => {
  const { id } = req.params;
  const { featured } = req.body;
  if (typeof featured !== 'boolean') return res.status(400).json({ error: 'featured must be true or false' });
  try {
    const mix = db.prepare('SELECT kind FROM mixes WHERE id = ?').get(id);
    if (!mix) return res.status(404).json({ error: 'Mix not found' });
    db.transaction(() => {
      if (featured) db.prepare('UPDATE mixes SET featured = 0 WHERE kind = ?').run(mix.kind);
      db.prepare('UPDATE mixes SET featured = ? WHERE id = ?').run(featured ? 1 : 0, id);
    })();
    res.json({ featured });
  } catch (err) {
    console.error('Error updating featured:', err);
    res.status(500).json({ error: 'Failed to update featured' });
  }
});

// PATCH /api/mixes/:id/listen-time — accumulate actual seconds listened (no auth)
router.patch('/:id/listen-time', (req, res) => {
  const { id } = req.params;
  const { seconds } = req.body;
  if (typeof seconds !== 'number' || !isFinite(seconds) || seconds <= 0) {
    return res.status(400).json({ error: 'Invalid seconds' });
  }
  try {
    const mix = db.prepare('SELECT id FROM mixes WHERE id = ?').get(id);
    if (!mix) return res.status(404).json({ error: 'Mix not found' });
    db.prepare('UPDATE mixes SET total_seconds_played = total_seconds_played + ? WHERE id = ?').run(Math.round(seconds), id);
    res.json({ success: true });
  } catch (err) {
    console.error('Error saving listen time:', err);
    res.status(500).json({ error: 'Failed to save listen time' });
  }
});

// PATCH /api/mixes/:id/duration — save duration (no auth, called by player on first load)
router.patch('/:id/duration', (req, res) => {
  const { id } = req.params;
  const { duration } = req.body;
  if (typeof duration !== 'number' || !isFinite(duration) || duration <= 0) {
    return res.status(400).json({ error: 'Invalid duration' });
  }
  try {
    const mix = db.prepare('SELECT id FROM mixes WHERE id = ?').get(id);
    if (!mix) return res.status(404).json({ error: 'Mix not found' });
    db.prepare('UPDATE mixes SET duration = ? WHERE id = ?').run(Math.round(duration), id);
    res.json({ success: true });
  } catch (err) {
    console.error('Error saving duration:', err);
    res.status(500).json({ error: 'Failed to save duration' });
  }
});

// PUT /api/mixes/:id/tracklist — replace the whole tracklist (admin). Body: { items: [{ artist, title }] }
router.put('/:id/tracklist', auth, (req, res) => {
  const { id } = req.params;
  const items = validateItems(req.body?.items);
  if (typeof items === 'string') return res.status(400).json({ error: items });
  try {
    if (!db.prepare('SELECT id FROM mixes WHERE id = ?').get(id)) return res.status(404).json({ error: 'Mix not found' });
    replaceTracklist(Number(id), items);
    res.json({ tracklist_items: getTracklist(id) });
  } catch (err) {
    console.error('Error saving tracklist:', err);
    res.status(500).json({ error: 'Failed to save tracklist' });
  }
});

// PATCH /api/mixes/:id — update metadata
router.patch('/:id', auth, (req, res) => {
  const { id } = req.params;
  const { title, date, event, genre, tracklist, musical_key, label } = req.body;
  const bpm = parseBpm(req.body.bpm);
  // A missing `youtube` field leaves the current video as it is
  const youtubeGiven = req.body.youtube !== undefined;
  const parsedYouTube = youtubeGiven ? parseYouTubeId(req.body.youtube) : null;

  if (parsedYouTube === undefined) return res.status(400).json({ error: 'That YouTube link was not recognised' });
  if (!title?.trim()) return res.status(400).json({ error: 'Title is required' });
  if (!date?.trim()) return res.status(400).json({ error: 'Date is required' });

  try {
    const mix = db.prepare('SELECT id, filename, youtube_id FROM mixes WHERE id = ?').get(id);
    if (!mix) return res.status(404).json({ error: 'Mix not found' });
    const youtubeId = youtubeGiven ? parsedYouTube : mix.youtube_id;
    if (!youtubeId && !mix.filename) {
      return res.status(400).json({ error: 'A video-only item needs its YouTube link' });
    }

    db.prepare(
      'UPDATE mixes SET title = ?, date = ?, event = ?, genre = ?, tracklist = COALESCE(?, tracklist), bpm = ?, musical_key = ?, label = ?, youtube_id = ? WHERE id = ?'
    ).run(
      title.trim(),
      date.trim(),
      event?.trim() || null,
      genre || null,
      tracklist?.trim() || null,
      bpm,
      musical_key?.trim() || null,
      label?.trim() || null,
      youtubeId || null,
      id
    );

    const updated = db.prepare(
      'SELECT id, title, date, event, genre, tracklist, duration, filename, uploadDate, play_count, filesize, total_seconds_played, sample_rate, bitrate, vbr, channels, bit_depth, online, kind, bpm, musical_key, label, featured, youtube_id FROM mixes WHERE id = ?'
    ).get(id);
    updated.tracklist_items = getTracklist(id);

    res.json(updated);
  } catch (err) {
    console.error('Error updating mix:', err);
    res.status(500).json({ error: 'Failed to update mix' });
  }
});

// DELETE /api/mixes/:id
router.delete('/:id', auth, (req, res) => {
  const { id } = req.params;
  try {
    const mix = db.prepare('SELECT filepath FROM mixes WHERE id = ?').get(id);
    if (!mix) {
      return res.status(404).json({ error: 'Mix not found' });
    }

    if (fs.existsSync(mix.filepath)) {
      fs.unlinkSync(mix.filepath);
    }

    db.prepare('DELETE FROM mixes WHERE id = ?').run(id);
    res.json({ success: true });
  } catch (err) {
    console.error('Error deleting mix:', err);
    res.status(500).json({ error: 'Failed to delete mix' });
  }
});

module.exports = router;
