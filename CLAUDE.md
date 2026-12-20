# SonicWomb - Claude Code Context

## Project Overview

SonicWomb is a DJ mix library web app with psychedelic fractal backgrounds, FLAC audio playback, and waveform visualisation.

## Architecture

Monorepo with two sub-packages:

| Directory | Purpose |
|-----------|---------|
| `client/` | React 18 + TypeScript + Vite + Tailwind CSS frontend |
| `server/` | Node.js + Express REST API + SQLite database |

## Stack

- **Frontend**: React 18, TypeScript, Vite, Tailwind CSS
- **Backend**: Node.js, Express
- **Database**: SQLite via `better-sqlite3`
- **Audio**: HTML5 Audio + Web Audio API
- **Visualisation**: HTML5 Canvas (Julia set fractal, waveform)
- **Upload**: Multer (max 500MB)
- **Auth**: JWT (`jsonwebtoken`)

## Key Directories

```
SonicwombV3/
├── client/
│   └── src/
│       ├── components/     # Reusable UI components
│       ├── pages/          # Route-level page components
│       ├── utils/          # API helpers and utilities
│       ├── types.ts        # Shared TypeScript types
│       └── App.tsx         # Root app component
├── server/
│   ├── db/                 # SQLite DB setup and queries
│   ├── middleware/         # Express middleware (auth, etc.)
│   ├── routes/             # API route handlers
│   ├── uploads/            # Uploaded mix files (gitignored)
│   └── server.js           # Express entry point
└── docs/
    └── requirements.md     # Full requirements analysis (features, API spec, DB schema, dep graph)
```

## Dev Commands

```bash
# Install all dependencies
npm run install:all

# Start both client (port 5173) and server (port 3001) concurrently
npm run dev

# Build client for production
npm run build

# Start production server
npm start
```

## Environment Variables

Server requires `server/.env`:

```
ADMIN_PASSWORD=your-password-here
SECRET_KEY=a-long-random-secret
PORT=3001
```

Copy from `.env.example` if present.

## Features

- **Mixes** (`/`): Full mix list with genre/search filters — homepage
- **Just Fractals** (`/Just_Fractals`): Fractal background page
- **Admin**: Upload, edit, delete, and replace audio files for mixes (JWT auth); drag-and-drop reordering (order persists to Library); file type + size shown per card; disk usage bar

## Deployment

### Live URLs
- **Frontend**: https://sonicwomb.com (also https://www.sonicwomb.com)
- **Backend**: https://sonicwomb-api.fly.dev

### Frontend — Vercel
- Project: `sonicwomb` under `robertansgrant-8599s-projects`
- Root dir: `client/`, output: `dist/`
- Custom domain: `sonicwomb.com` via GoDaddy DNS
  - A record: `@` → `76.76.21.21`
  - CNAME: `www` → `cname.vercel-dns.com`
- Env var: `VITE_API_BASE=https://sonicwomb-api.fly.dev/api`

### Backend — Fly.io
- App name: `sonicwomb-api`, region: `lhr` (London)
- Docker-based deploy from `server/` directory
- Persistent volume: `sonicwomb_data_new` mounted at `/data` (2GB)
  - SQLite DB stored at `/data/db/sonicwomb.db`
  - FLAC uploads stored at `/data/uploads/`
- Env vars set in `server/fly.toml`: `PORT=3001`, `NODE_ENV=production`, `DATA_DIR=/data`
- Secrets (set via `flyctl secrets set`): `ADMIN_PASSWORD`, `SECRET_KEY`, `CLIENT_ORIGIN`
  - `CLIENT_ORIGIN` must include both origins: `https://sonicwomb.com,https://www.sonicwomb.com`

### Deploy Script
A PowerShell script `deploy.ps1` at the repo root handles full deploys in one command:
```powershell
# Builds client, commits + pushes to git (triggers Vercel), then deploys server to Fly.io
.\deploy.ps1 "optional commit message"
```

### Redeploy Backend Only
```bash
# From server/ directory
C:\Users\Robbie\.fly\bin\flyctl.exe deploy --app sonicwomb-api
```

### Fly.io Secrets
```bash
# View/update secrets
C:\Users\Robbie\.fly\bin\flyctl.exe secrets set KEY=value --app sonicwomb-api
C:\Users\Robbie\.fly\bin\flyctl.exe secrets list --app sonicwomb-api
```

## Database Schema Notes

- `mixes` table gains new columns via safe migrations on startup (no manual SQL needed)
- `play_count INTEGER DEFAULT 0` — added post-initial deploy
- `filesize INTEGER` — bytes of the uploaded audio file
- `sort_order INTEGER` — admin-controlled display order (0 = first); initialised from uploadDate DESC on first migration; new uploads get sort_order 0 (top)
- `duration INTEGER` — mix length in seconds; auto-read from the audio file on upload (client-side HTML5 Audio) and saved via `PATCH /api/mixes/:id/duration` (no auth) on first player load for existing mixes

## Coding Conventions

- TypeScript strict mode on the client
- Express routes follow REST conventions
- SQLite queries in `server/db/`
- Tailwind utility classes for styling — avoid custom CSS unless necessary
- Keep audio/canvas logic in dedicated components, not pages

## SonicwombV3 Summary

- **Date deployed**: 2026-02-22
- **Last updated**: 2026-02-25 (session 4)
- **Project state**: Fully deployed and live at sonicwomb.com
- **Key features implemented**:
  - FLAC and MP3 audio playback via HTML5 Audio + Web Audio API
  - Live waveform visualisation on HTML5 Canvas
  - Animated Julia set fractal background (RENDER_SCALE = 0.5)
  - Mixes page (homepage `/`) with genre/search filters and transparent glass cards
  - Just Fractals page at `/Just_Fractals`
  - Persistent audio player (survives page navigation)
  - Play count tracking per mix (SQLite-backed, optimistic UI update)
  - Actual listen time tracked per mix (`total_seconds_played` column, SQLite); accumulated via `timeupdate` diffs in AudioPlayer, flushed to server on pause/end/close via `PATCH /api/mixes/:id/listen-time`
  - Listen time counter on mix card counts up live second-by-second while playing (Library interval → MixGrid → MixCard); shows `total_seconds_played + liveSeconds`, formatted compactly (e.g. `1h 23m`, `2d 4h`)
  - Player time display (`formatTime`) handles hours correctly (e.g. `2:30:00`)
  - Clicking a mix card auto-plays immediately (no need to press ▶ in player)
  - Duration auto-read from audio file on upload (client-side HTML5 Audio); backfilled for existing mixes on first play via `PATCH /api/mixes/:id/duration`
  - Mobile player: track title scrolls right-to-left via CSS marquee animation
  - Admin panel: upload, edit, delete, audio file replace (JWT auth)
  - Admin date entry auto-formats as DD/MM/YYYY (stored as YYYY-MM-DD)
  - Genre selector supports custom genres (typed inline via `+ Custom…` option)
  - File type badge (FLAC/MP3) and file size (MB) shown on admin mix cards
  - Drag-and-drop reordering of mixes in admin; order persists to Mixes page via `sort_order` column
  - New uploads always appear at the top; sort_order initialised from uploadDate on first deploy
  - Disk usage bar in admin panel (colour-coded: cyan / yellow ≥75% / red ≥90%)
  - Colour-cycling animations on key UI elements
  - SVG favicon (`/favicon.svg`) — black background, cyan "SW" at maximum size (font-size 24)
  - PowerShell deploy script (`deploy.ps1`) for one-command full deploys
  - Nav order: Mixes | Just Fractals | Admin
  - Transport bar: -5m | -1m | -10s | ▶ | +10s | +1m | +5m
  - Mobile responsive: nav tagline, womb image, -10s/+10s buttons, and vol slider hidden on small screens; waveform margin collapses on mobile
  - Nav tagline text: "Raw Unfiltered DJ Mixes"
  - Nav bar fixed at top (App.tsx) — do NOT add `relative` to the `<nav>` element as it overrides `fixed`
  - Play/pause button uses inline SVGs (not emoji) — `⏸`/`▶` emojis render with a coloured square on mobile browsers
- **Tech stack**: React 18 + TypeScript + Vite + Tailwind CSS (client), Node.js + Express + better-sqlite3 (server)
- **Hosting**: Vercel (frontend) + Fly.io (backend + persistent volume)
- **Migrated from**: SonicwombV2

## Zoocode protocol

Task briefs are written by Zoocode (local LLM in LM Studio) into the `## Current task` section below, using the template in `docs/zoocode-prompt.md`. Claude Code:
- treats a brief with `Status: ready` as a request from Robbie;
- checks it against the real code and asks Robbie if anything is unclear or wrong;
- builds and tests on localhost, and deploys only when Robbie says "push";
- updates the `Status:` line (`in progress` → `done` with a short summary, or `blocked` with the reason).

## Current task

Status: done (2026-12-20, localhost only — not pushed)
Requested by: Robbie (prompt written by Zoo)

### Goal
Use `cropped-womb.png` as the browser tab favicon (replace the current SVG favicon).

### Context
- The image `client/public/cropped-womb.png` already exists and is served at `/cropped-womb.png`.
- The current favicon is declared in `client/index.html` (line 6):
  `<link rel="icon" type="image/svg+xml" href="/favicon.svg" />`

### Changes
1. In `client/index.html`, replace the existing `<link rel="icon" ...>` line with:
   `<link rel="icon" type="image/png" href="/cropped-womb.png" />`
2. Add an Apple touch icon for iOS (right after the icon line):
   `<link rel="apple-touch-icon" href="/cropped-womb.png" />`
3. Do NOT delete `client/public/favicon.svg` — leave it in case anything else references it.

### Constraints
- Only modify `client/index.html`.
- Do not change the og:image, twitter card, or any other meta tags.
- Do not rename or move the PNG file.

### Done when
- `client/index.html` references `/cropped-womb.png` as the icon (with correct `image/png` type) and includes the apple-touch-icon link.
- `npm run build` succeeds.
- Browser tab shows the cropped-womb image (hard refresh / private window to bypass favicon cache).

### Result (Claude)
- Verified: `favicon.svg` was referenced only by that one line in `client/index.html`.
- `client/index.html` now has `<link rel="icon" type="image/png" href="/cropped-womb.png" />` and `<link rel="apple-touch-icon" href="/cropped-womb.png" />`. No other files or meta tags changed; `favicon.svg` kept.
- `npm run build` passes; localhost serves `/cropped-womb.png` as `image/png`.
- Note for Robbie: the image is 346×322 (not square) and mostly dark, so at 16px tab size it will look like a small dark square with faint detail; iPhones may also pad it. A square, high-contrast crop would read better as an icon.
