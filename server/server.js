require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const path = require('path');
const jwt = require('jsonwebtoken');

const mixesRouter = require('./routes/mixes');
const uploadRouter = require('./routes/upload');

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

// Admin login
app.post('/api/admin/login', (req, res) => {
  const { password } = req.body;
  if (!password || password !== ADMIN_PASSWORD) {
    return res.status(401).json({ error: 'Invalid password' });
  }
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

app.listen(PORT, '0.0.0.0', () => {
  console.log(`SonicWomb server running on http://0.0.0.0:${PORT}`);
});
