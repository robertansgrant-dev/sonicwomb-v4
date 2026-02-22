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
SonicwombV2/
├── client/
│   └── src/
│       ├── components/     # Reusable UI components
│       ├── pages/          # Route-level page components
│       ├── utils/          # API helpers and utilities
│       ├── types.ts        # Shared TypeScript types
│       └── App.tsx         # Root app component
└── server/
    ├── db/                 # SQLite DB setup and queries
    ├── middleware/         # Express middleware (auth, etc.)
    ├── routes/             # API route handlers
    ├── uploads/            # Uploaded mix files (gitignored)
    └── server.js           # Express entry point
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

- **Home**: Latest mixes, click any card to play
- **Library**: Full mix list with genre/search filters
- **Admin**: Upload and delete mixes (password protected via JWT)

## Deployment

- **Frontend**: Vercel (root dir: `client/`, output: `dist/`)
  - Set `VITE_API_BASE=<railway-url>` env var
- **Backend**: Railway (root dir: `server/`)
  - Set `ADMIN_PASSWORD`, `SECRET_KEY`, `PORT`, `NODE_ENV=production`, `CLIENT_ORIGIN=<vercel-url>`

## Coding Conventions

- TypeScript strict mode on the client
- Express routes follow REST conventions
- SQLite queries in `server/db/`
- Tailwind utility classes for styling — avoid custom CSS unless necessary
- Keep audio/canvas logic in dedicated components, not pages

## SonicwombV2 Summary

- **Date completed**: 2026-02-21
- **Project state**: Complete DJ mix library — fully functional
- **Key features implemented**:
  - FLAC audio playback via HTML5 Audio + Web Audio API
  - Live waveform visualisation on HTML5 Canvas
  - Animated Julia set fractal background
  - Library page with genre/search filters and transparent glass cards
  - Persistent audio player (survives page navigation between Home and Library)
  - Play count tracking per mix (SQLite-backed, optimistic UI update)
  - Admin panel with upload, edit, delete (JWT auth)
  - Colour-cycling animations on key UI elements
- **Tech stack**: React 18 + TypeScript + Vite + Tailwind CSS (client), Node.js + Express + better-sqlite3 (server)
- **Migrated to**: SonicwombV3
