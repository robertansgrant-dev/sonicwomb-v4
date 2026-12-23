require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const path = require('path');
const { execSync } = require('child_process');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const loginLimit = require('./middleware/loginLimit');

const mixesRouter = require('./routes/mixes');
const uploadRouter = require('./routes/upload');
const statsRouter = require('./routes/stats');
const exploreRouter = require('./routes/explore');
const { router: siteRouter, SITE_DIR } = require('./routes/site');
const { backfillAudioInfo } = require('./db/audioInfo');

const app = express();
const PORT = process.env.PORT || 3001;
const SECRET_KEY = process.env.SECRET_KEY || 'fallback-secret';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin';

// Security
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
}));

const allowedOrigins = (process.env.CLIENT_ORIGIN || 'http://localhost:5173').split(',');
app.use(cors({
  origin: (origin, callback) => {
    if (!origin || allowedOrigins.includes(origin)) {
      callback(null, true);
    } else {
      callback(new Error('Not allowed by CORS'));
    }
  },
  credentials: true,
}));

app.use(express.json({ limit: '1mb' }));

// Serve audio files
const UPLOADS_DIR = process.env.DATA_DIR ? require('path').join(process.env.DATA_DIR, 'uploads') : path.join(__dirname, 'uploads');
app.use('/api/audio', express.static(UPLOADS_DIR, {
  setHeaders: (res) => {
    res.set('Accept-Ranges', 'bytes');
    res.set('Access-Control-Allow-Origin', '*');
  },
}));

// Site images (home page photo)
app.use('/api/site-media', express.static(SITE_DIR, {
  setHeaders: (res) => res.set('Access-Control-Allow-Origin', '*'),
}));

// Admin disk usage
app.get('/api/admin/disk', (req, res) => {
  const authHeader = req.headers.authorization;
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Unauthorized' });
  try {
    jwt.verify(token, SECRET_KEY);
  } catch {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  try {
    const dataDir = process.env.DATA_DIR || '/data';
    const output = execSync(`df -k "${dataDir}"`).toString();
    const parts = output.trim().split('\n')[1].trim().split(/\s+/);
    res.json({
      total: parseInt(parts[1], 10) * 1024,
      used: parseInt(parts[2], 10) * 1024,
      available: parseInt(parts[3], 10) * 1024,
    });
  } catch {
    res.status(500).json({ error: 'Could not read disk usage' });
  }
});

// Same-length comparison that takes the same time whatever the password, so timing gives nothing away
function passwordMatches(given) {
  const a = crypto.createHash('sha256').update(String(given)).digest();
  const b = crypto.createHash('sha256').update(ADMIN_PASSWORD).digest();
  return crypto.timingSafeEqual(a, b);
}

// Admin login: 3 wrong passwords from one address locks it out for 15 minutes
app.post('/api/admin/login', (req, res) => {
  const ip = loginLimit.clientIp(req);
  const minutes = loginLimit.lockedFor(ip);
  if (minutes) {
    return res.status(429).json({ error: `Too many wrong passwords. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.` });
  }
  const { password } = req.body;
  if (!password || !passwordMatches(password)) {
    if (loginLimit.recordFail(ip)) {
      console.warn(`[login] ${loginLimit.MAX_FAILS} wrong admin passwords from ${ip}; locked for ${loginLimit.LOCK_MINUTES} min`);
      return res.status(429).json({ error: `Too many wrong passwords. Try again in ${loginLimit.LOCK_MINUTES} minutes.` });
    }
    return res.status(401).json({ error: 'Invalid password' });
  }
  loginLimit.recordSuccess(ip);
  const token = jwt.sign({ role: 'admin' }, SECRET_KEY, { expiresIn: '24h' });
  res.json({ token });
});

// Request logger (debug)
app.use((req, _res, next) => {
  console.log(`[${new Date().toISOString()}] ${req.method} ${req.url} origin=${req.headers.origin} ct=${req.headers['content-type']}`);
  next();
});

// Routes
app.use('/api/mixes', mixesRouter);
app.use('/api/mixes', uploadRouter);
app.use('/api', statsRouter);
app.use('/api/explore', exploreRouter);
app.use('/api/site', siteRouter);

// Serve client build in production
if (process.env.NODE_ENV === 'production') {
  const CLIENT_BUILD = path.join(__dirname, '..', 'client', 'dist');
  app.use(express.static(CLIENT_BUILD));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(CLIENT_BUILD, 'index.html'));
  });
}

app.use((err, _req, res, _next) => {
  console.error(err);
  if (err.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({ error: 'File too large. Max 500MB.' });
  }
  res.status(500).json({ error: err.message || 'Internal server error' });
});

backfillAudioInfo();

app.listen(PORT, '0.0.0.0', () => {
  console.log(`SonicWomb server running on http://0.0.0.0:${PORT}`);
});
