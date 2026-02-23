const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const db = require('../db/database');
const auth = require('../middleware/auth');

// GET /api/mixes
router.get('/', (req, res) => {
  try {
    const mixes = db.prepare(
      'SELECT id, title, date, event, genre, tracklist, duration, filename, uploadDate, play_count, filesize FROM mixes ORDER BY uploadDate DESC'
    ).all();
    res.json(mixes);
  } catch (err) {
    console.error('Error fetching mixes:', err);
    res.status(500).json({ error: 'Failed to fetch mixes' });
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

// PATCH /api/mixes/:id — update metadata
router.patch('/:id', auth, (req, res) => {
  const { id } = req.params;
  const { title, date, event, genre, tracklist } = req.body;

  if (!title?.trim()) return res.status(400).json({ error: 'Title is required' });
  if (!date?.trim()) return res.status(400).json({ error: 'Date is required' });

  try {
    const mix = db.prepare('SELECT id FROM mixes WHERE id = ?').get(id);
    if (!mix) return res.status(404).json({ error: 'Mix not found' });

    db.prepare(
      'UPDATE mixes SET title = ?, date = ?, event = ?, genre = ?, tracklist = ? WHERE id = ?'
    ).run(
      title.trim(),
      date.trim(),
      event?.trim() || null,
      genre || null,
      tracklist?.trim() || null,
      id
    );

    const updated = db.prepare(
      'SELECT id, title, date, event, genre, tracklist, duration, filename, uploadDate, play_count, filesize FROM mixes WHERE id = ?'
    ).get(id);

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
