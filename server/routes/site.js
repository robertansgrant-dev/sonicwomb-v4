const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const db = require('../db/database');
const auth = require('../middleware/auth');

const router = express.Router();

const UPLOADS_DIR = process.env.DATA_DIR ? path.join(process.env.DATA_DIR, 'uploads') : path.join(__dirname, '..', 'uploads');
const SITE_DIR = path.join(UPLOADS_DIR, 'site');
if (!fs.existsSync(SITE_DIR)) fs.mkdirSync(SITE_DIR, { recursive: true });

// Shown until the admin saves their own intro
const DEFAULTS = {
  intro_title: '',
  intro_text: [
    'DJ Sinnerji AKA Robbie-G, ( Scotland) Recording Mixing and Production space.',
    'Long-form DJ mixes drifting through psychedelic dub, psy chill, trance, house and breaks.  Field recordings captured on location  and some of my own tracks for good measure.',
    'Press play on anything below, let the fractals do their thing, and enjoy the trip.',
  ].join('\n\n'),
  intro_photo: '',
};

function getSettings() {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const saved = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return { ...DEFAULTS, ...saved };
}

function setSetting(key, value) {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
}

const photoUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, SITE_DIR),
    filename: (_req, file, cb) => {
      const ext = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' }[file.mimetype] || '.jpg';
      cb(null, `intro-${Date.now()}${ext}`);
    },
  }),
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)) cb(null, true);
    else cb(new Error('Only JPG, PNG or WebP images are allowed'));
  },
});

function removePhoto(filename) {
  if (!filename) return;
  const file = path.join(SITE_DIR, path.basename(filename));
  if (fs.existsSync(file)) fs.unlinkSync(file);
}

// GET /api/site — public home page content
router.get('/', (_req, res) => {
  try {
    res.json(getSettings());
  } catch (err) {
    console.error('Error reading site settings:', err);
    res.status(500).json({ error: 'Failed to load site settings' });
  }
});

// PATCH /api/site — update intro text (admin)
router.patch('/', auth, (req, res) => {
  const { intro_title, intro_text } = req.body;
  if (typeof intro_title !== 'string' || typeof intro_text !== 'string') {
    return res.status(400).json({ error: 'intro_title and intro_text are required' });
  }
  try {
    setSetting('intro_title', intro_title.trim().slice(0, 200));
    setSetting('intro_text', intro_text.trim().slice(0, 5000));
    res.json(getSettings());
  } catch (err) {
    console.error('Error saving site settings:', err);
    res.status(500).json({ error: 'Failed to save' });
  }
});

// POST /api/site/photo — replace intro photo (admin)
router.post('/photo', auth, photoUpload.single('photo'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No image uploaded' });
  try {
    removePhoto(getSettings().intro_photo);
    setSetting('intro_photo', req.file.filename);
    res.json(getSettings());
  } catch (err) {
    console.error('Error saving intro photo:', err);
    res.status(500).json({ error: 'Failed to save photo' });
  }
});

// DELETE /api/site/photo — remove intro photo (admin)
router.delete('/photo', auth, (_req, res) => {
  try {
    removePhoto(getSettings().intro_photo);
    setSetting('intro_photo', '');
    res.json(getSettings());
  } catch (err) {
    console.error('Error removing intro photo:', err);
    res.status(500).json({ error: 'Failed to remove photo' });
  }
});

module.exports = { router, SITE_DIR };
