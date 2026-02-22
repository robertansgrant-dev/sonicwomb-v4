# SonicWomb

DJ mix library with psychedelic fractal background, FLAC playback, and waveform visualisation.

## Prerequisites

- Node.js 18+
- npm 9+

## Setup

### 1. Install dependencies

```bash
# Root
npm install

# Client
npm install --prefix client

# Server
npm install --prefix server
```

Or use the convenience script:
```bash
npm run install:all
```

### 2. Configure environment

```bash
cp .env.example server/.env
```

Edit `server/.env`:

```
ADMIN_PASSWORD=your-password-here
SECRET_KEY=a-long-random-secret
PORT=3001
```

### 3. Development

```bash
npm run dev
```

This starts both the Vite dev server (port 5173) and the Express API (port 3001) concurrently.

Open [http://localhost:5173](http://localhost:5173)

### 4. Production build

```bash
npm run build   # builds the React app to client/dist/
npm start       # serves via Express on PORT
```

Set `NODE_ENV=production` so Express serves the built client.

## Deployment

### Vercel + Railway

**Backend (Railway):**
1. Create a new Railway project
2. Add a service from GitHub (point to the `server/` directory)
3. Set env vars: `ADMIN_PASSWORD`, `SECRET_KEY`, `PORT`, `NODE_ENV=production`, `CLIENT_ORIGIN=<your-vercel-url>`
4. Railway auto-detects Node.js and runs `npm start`

**Frontend (Vercel):**
1. Import the repo on Vercel
2. Set root directory to `client/`
3. Build command: `npm run build`
4. Output directory: `dist`
5. Add env var: `VITE_API_BASE=<your-railway-url>`
   - Update `client/src/utils/api.ts` to use `import.meta.env.VITE_API_BASE` as the base URL

## Usage

- **Home** — Latest mixes, click any card to play
- **Library** — Full mix list with genre/search filters
- **Admin** — Upload and delete mixes (password protected)

## Stack

| Layer | Tech |
|-------|------|
| Frontend | React 18, TypeScript, Vite, Tailwind CSS |
| Backend | Node.js, Express |
| Database | SQLite (better-sqlite3) |
| Audio | HTML5 Audio + Web Audio API |
| Visualisation | HTML5 Canvas (Julia set fractal, waveform) |
| Upload | Multer (max 500MB) |
| Auth | JWT (jsonwebtoken) |
