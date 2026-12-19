const fs = require('fs');
const path = require('path');
const db = require('./database');
const { readAudioInfo } = require('../lib/audioInfo');

const UPLOADS_DIR = process.env.DATA_DIR ? path.join(process.env.DATA_DIR, 'uploads') : path.join(__dirname, '..', 'uploads');

// Reads the file header and stores its quality info; also fills in a missing duration or file size
function saveAudioInfo(id, filePath) {
  const info = readAudioInfo(filePath);
  if (!info) return;
  db.prepare(`
    UPDATE mixes SET sample_rate = ?, bitrate = ?, vbr = ?, channels = ?, bit_depth = ?,
      duration = COALESCE(duration, ?),
      filesize = CASE WHEN filesize IS NULL OR filesize = 0 THEN ? ELSE filesize END
    WHERE id = ?
  `).run(info.sample_rate, info.bitrate, info.vbr, info.channels, info.bit_depth, info.duration, fs.statSync(filePath).size, id);
}

// Fills in quality info for mixes uploaded before it was recorded
function backfillAudioInfo() {
  const rows = db.prepare("SELECT id, filename, filepath FROM mixes WHERE sample_rate IS NULL AND filename != ''").all();
  for (const row of rows) {
    const filePath = fs.existsSync(row.filepath) ? row.filepath : path.join(UPLOADS_DIR, row.filename);
    if (fs.existsSync(filePath)) saveAudioInfo(row.id, filePath);
  }
  if (rows.length) console.log(`Audio info backfilled for ${rows.length} mix(es)`);
}

module.exports = { saveAudioInfo, backfillAudioInfo };
