const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const db = require('../db/database');
const auth = require('../middleware/auth');
const { saveAudioInfo } = require('../db/audioInfo');
const { parseBpm, parseYouTubeId } = require('../db/fields');
const { validateItems, replaceTracklist, getTracklist } = require('../db/tracklist');

const UPLOADS_DIR = process.env.DATA_DIR ? path.join(process.env.DATA_DIR, 'uploads') : path.join(__dirname, '..', 'uploads');
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, UPLOADS_DIR);
  },
  filename: (_req, file, cb) => {
    const timestamp = Date.now();
    const safe = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
    cb(null, `${timestamp}_${safe}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 500 * 1024 * 1024 }, // 500MB
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const mime = file.mimetype;
    const validExt = ['.flac', '.mp3'].includes(ext);
    const validMime = ['audio/flac', 'audio/x-flac', 'audio/mpeg', 'audio/mp3'].includes(mime);
    if (validExt || validMime) {
      cb(null, true);
    } else {
      cb(new Error('Only FLAC and MP3 files are allowed'));
    }
  },
});

// POST /api/mixes
router.post('/', auth, upload.single('file'), (req, res) => {
  const { title, date, event, genre, tracklist, duration, musical_key, label } = req.body;
  const kind = ['mix', 'field', 'track', 'video'].includes(req.body.kind) ? req.body.kind : 'mix';
  const youtubeId = req.body.youtube ? parseYouTubeId(req.body.youtube) : '';
  const reject = (error) => {
    if (req.file) fs.unlinkSync(req.file.path);
    return res.status(400).json({ error });
  };

  if (youtubeId === undefined) return reject('That YouTube link was not recognised');
  if (!req.file && !youtubeId) return reject('Add an audio file or a YouTube link');
  if (kind === 'video' && !youtubeId) return reject('A video needs its YouTube link');
  if (!title || !title.trim()) return reject('Title is required');
  if (!date || !date.trim()) return reject('Date is required');

  // Structured tracklist rows arrive as a JSON string in the multipart form
  let trackItems = [];
  if (req.body.tracklist_items) {
    let parsed;
    try {
      parsed = JSON.parse(req.body.tracklist_items);
    } catch {
      return reject('Tracklist could not be read');
    }
    trackItems = validateItems(parsed);
    if (typeof trackItems === 'string') return reject(trackItems);
  }

  try {
    // Push existing mixes (or tracks) down to make room at the top
    db.prepare('UPDATE mixes SET sort_order = sort_order + 1 WHERE kind = ?').run(kind);

    const result = db.prepare(`
      INSERT INTO mixes (title, date, event, genre, tracklist, duration, filename, filepath, uploadDate, filesize, sort_order, kind, bpm, musical_key, label, youtube_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)
    `).run(
      title.trim(),
      date.trim(),
      event?.trim() || null,
      genre?.trim() || null,
      tracklist?.trim() || null,
      duration ? parseInt(duration, 10) : null,
      req.file ? req.file.filename : '',
      req.file ? req.file.path : '',
      new Date().toISOString(),
      req.file ? req.file.size : null,
      kind,
      parseBpm(req.body.bpm),
      musical_key?.trim() || null,
      label?.trim() || null,
      youtubeId || null
    );
    if (req.file) saveAudioInfo(result.lastInsertRowid, req.file.path);
    if (trackItems.length) replaceTracklist(Number(result.lastInsertRowid), trackItems);

    const mix = db.prepare('SELECT id, title, date, event, genre, tracklist, duration, filename, uploadDate, play_count, filesize, total_seconds_played, sample_rate, bitrate, vbr, channels, bit_depth, online, kind, bpm, musical_key, label, featured, youtube_id FROM mixes WHERE id = ?').get(result.lastInsertRowid);
    mix.tracklist_items = getTracklist(mix.id);
    res.status(201).json(mix);
  } catch (err) {
    console.error('Error saving mix:', err);
    if (req.file && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
    res.status(500).json({ error: 'Failed to save mix' });
  }
});

// PATCH /api/mixes/:id/file — replace audio file
router.patch('/:id/file', auth, upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });

  const { id } = req.params;
  try {
    const mix = db.prepare('SELECT filepath FROM mixes WHERE id = ?').get(id);
    if (!mix) {
      fs.unlinkSync(req.file.path);
      return res.status(404).json({ error: 'Mix not found' });
    }

    if (fs.existsSync(mix.filepath)) fs.unlinkSync(mix.filepath);

    db.prepare('UPDATE mixes SET filename = ?, filepath = ?, filesize = ? WHERE id = ?')
      .run(req.file.filename, req.file.path, req.file.size, id);
    saveAudioInfo(id, req.file.path);

    const updated = db.prepare(
      'SELECT id, title, date, event, genre, tracklist, duration, filename, uploadDate, play_count, filesize, total_seconds_played, sample_rate, bitrate, vbr, channels, bit_depth, online, kind, bpm, musical_key, label, featured, youtube_id FROM mixes WHERE id = ?'
    ).get(id);
    updated.tracklist_items = getTracklist(id);

    res.json(updated);
  } catch (err) {
    console.error('Error replacing file:', err);
    if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
    res.status(500).json({ error: 'Failed to replace file' });
  }
});

module.exports = router;
