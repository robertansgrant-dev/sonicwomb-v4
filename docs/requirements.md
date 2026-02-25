# SonicWomb — Requirements Analysis

> **Status**: Live at [sonicwomb.com](https://sonicwomb.com)
> **Last updated**: 2026-02-25
> **Scope**: This document captures the complete functional and non-functional requirements of SonicWomb V3, derived from the live codebase, CLAUDE.md, and the deployed API.

---

## Table of Contents

1. [Project Overview](#1-project-overview)
2. [Functional Requirements](#2-functional-requirements)
3. [Non-Functional Requirements](#3-non-functional-requirements)
4. [Feature Matrix & User Stories](#4-feature-matrix--user-stories)
5. [API Contract](#5-api-contract)
6. [Data Model](#6-data-model)
7. [Dependency Graph](#7-dependency-graph)
8. [Technology Stack Justification](#8-technology-stack-justification)
9. [Build & Deploy Pipeline](#9-build--deploy-pipeline)
10. [Open Tasks & Sub-Tasks](#10-open-tasks--sub-tasks)

---

## 1. Project Overview

SonicWomb is a personal DJ mix library web application. It provides:
- A public-facing mix browser with audio playback, waveform visualisation, and animated fractal backgrounds.
- A private admin panel for uploading, editing, reordering, and deleting mixes.

**Monorepo layout:**

```
SonicwombV3/
├── client/          React 18 + TypeScript + Vite + Tailwind CSS
├── server/          Node.js + Express + SQLite (better-sqlite3)
├── docs/            This document and future architecture notes
├── deploy.ps1       One-command full deploy (PowerShell)
└── package.json     Root orchestrator (concurrently)
```

---

## 2. Functional Requirements

### 2.1 Public Features

| ID | Requirement |
|----|-------------|
| F-01 | Users can browse all mixes on the homepage (`/`), sorted by admin-defined order |
| F-02 | Users can filter mixes by genre via a dropdown |
| F-03 | Users can search mixes by title via a text input |
| F-04 | Clicking a mix card immediately begins playback |
| F-05 | The audio player persists across page navigation (SPA) |
| F-06 | The player shows a live waveform visualisation via Web Audio API + Canvas |
| F-07 | The player transport bar provides seek controls: −5m, −1m, −10s, ▶/⏸, +10s, +1m, +5m |
| F-08 | The player displays elapsed / total time (handles durations > 1 hour, e.g. `2:30:00`) |
| F-09 | Play count increments by 1 each time a mix is played (persisted to SQLite) |
| F-10 | Actual listen time (seconds) is accumulated per mix and stored in SQLite |
| F-11 | Mix cards show a live listen-time counter that ticks up while playing |
| F-12 | Duration is auto-detected from the audio file on first player load and backfilled to the DB |
| F-13 | The Just Fractals page (`/Just_Fractals`) shows a full-screen animated Julia set |
| F-14 | A psychedelic fractal background animates continuously behind all pages |
| F-15 | Navigation bar is fixed at the top with links: Mixes | Just Fractals | Admin |
| F-16 | Mobile layout: hides tagline, womb image, −10s/+10s buttons, volume slider; collapses waveform margin |
| F-17 | Mobile track title scrolls right-to-left via CSS marquee |
| F-18 | Mix cards display: title, date, event, genre, file type badge (FLAC/MP3), file size (MB) |

### 2.2 Admin Features (JWT-authenticated)

| ID | Requirement |
|----|-------------|
| A-01 | Admin can log in with a password; receives a 24-hour JWT |
| A-02 | Admin can upload a new mix (FLAC or MP3, max 500 MB) with metadata: title, date, event, genre, tracklist |
| A-03 | Admin can edit metadata of any existing mix |
| A-04 | Admin can delete a mix (removes DB row and audio file from disk) |
| A-05 | Admin can replace the audio file of an existing mix without changing metadata |
| A-06 | Admin can drag-and-drop reorder mixes; order persists to the public Mixes page |
| A-07 | New uploads always appear at the top (`sort_order = 0`) |
| A-08 | Admin panel shows a disk usage bar (colour-coded: cyan / amber ≥75% / red ≥90%) |
| A-09 | Date input auto-formats to DD/MM/YYYY; stored internally as YYYY-MM-DD |
| A-10 | Genre selector supports all predefined genres plus a `+ Custom…` free-text option |

---

## 3. Non-Functional Requirements

| ID | Category | Requirement |
|----|----------|-------------|
| NF-01 | Performance | Fractal canvas renders at RENDER_SCALE = 0.5 to maintain smooth animation on mid-range devices |
| NF-02 | Performance | SQLite with WAL journal mode; reads are non-blocking |
| NF-03 | Security | All write/delete/upload endpoints require a valid JWT (`Authorization: Bearer <token>`) |
| NF-04 | Security | CORS restricted to `https://sonicwomb.com` and `https://www.sonicwomb.com` in production |
| NF-05 | Security | Helmet.js applied to all responses (sets secure HTTP headers) |
| NF-06 | Reliability | Server auto-migrates new DB columns on startup; no manual SQL needed after deploys |
| NF-07 | Reliability | File uploads are cleaned up from disk if the DB insert fails |
| NF-08 | Scalability | Single-instance SQLite on a 2 GB Fly.io persistent volume; suitable for personal-scale traffic |
| NF-09 | Maintainability | TypeScript strict mode on the client; all shared types in `client/src/types.ts` |
| NF-10 | Accessibility | Play/pause uses inline SVGs — avoids emoji rendering artefacts on mobile browsers |
| NF-11 | Upload limits | Accepts only `.flac` and `.mp3` (extension + MIME checked); max file size 500 MB |
| NF-12 | Availability | Frontend on Vercel (CDN-backed); backend on Fly.io (London region) |

---

## 4. Feature Matrix & User Stories

| Feature | User Story | API Endpoint(s) | Notes |
|---------|-----------|-----------------|-------|
| Mix list | As a listener I want to see all mixes so I can discover what's available | `GET /api/mixes` | Sorted by `sort_order` ASC |
| Genre filter | As a listener I want to filter by genre so I hear the style I'm in the mood for | Client-side filter on `GET /api/mixes` response | No server-side filtering |
| Search | As a listener I want to search by title so I can find a specific mix | Client-side filter | No server-side search |
| Audio playback | As a listener I want to click a mix and immediately hear it | `GET /api/audio/:filename` (static) | HTML5 Audio + range requests |
| Play count | As a listener I want to see how many times a mix has been played | `POST /api/mixes/:id/play` | Optimistic UI update |
| Listen time | As a listener I want to see total community listen time per mix | `PATCH /api/mixes/:id/listen-time` | Flushed on pause/end/close |
| Duration | As a listener I want to see the length of each mix | `PATCH /api/mixes/:id/duration` | Auto-backfilled on first load |
| Waveform | As a listener I want a live waveform so I can see the audio energy | No API — Web Audio API | Canvas, `waveform.ts` |
| Fractal background | As a visitor I want a visually immersive background | No API — Canvas | Julia set, `fractal.ts`, RENDER_SCALE=0.5 |
| Just Fractals | As a visitor I want a full-screen fractal experience | Route `/Just_Fractals` | No audio |
| Admin login | As an admin I want to log in securely so I can manage mixes | `POST /api/admin/login` | Returns 24h JWT |
| Upload mix | As an admin I want to upload a new mix with metadata | `POST /api/mixes` | multipart/form-data, auth |
| Edit metadata | As an admin I want to correct mix details after upload | `PATCH /api/mixes/:id` | auth, JSON body |
| Delete mix | As an admin I want to remove a mix and its file | `DELETE /api/mixes/:id` | auth, deletes file from disk |
| Replace audio | As an admin I want to swap the audio file without re-entering metadata | `PATCH /api/mixes/:id/file` | auth, multipart |
| Reorder mixes | As an admin I want to drag-and-drop reorder the mix list | `PATCH /api/mixes/reorder` | auth, array of IDs |
| Disk usage | As an admin I want to know how much storage is left | `GET /api/admin/disk` | auth, `df -k` on server |

---

## 5. API Contract

Base URL (production): `https://sonicwomb-api.fly.dev/api`
Base URL (local dev): `http://localhost:3001/api`

### 5.1 Authentication

| Endpoint | Method | Auth | Request Body | Response | Status Codes |
|----------|--------|------|-------------|----------|-------------|
| `/admin/login` | POST | None | `{ "password": string }` | `{ "token": string }` | 200 OK, 401 Unauthorized |

JWT payload: `{ role: "admin" }`, expires 24 h.
All protected endpoints require header: `Authorization: Bearer <token>`

### 5.2 Mixes

| Endpoint | Method | Auth | Request | Response | Status Codes |
|----------|--------|------|---------|----------|-------------|
| `/mixes` | GET | None | — | `Mix[]` (see schema below) | 200, 500 |
| `/mixes` | POST | ✓ | `multipart/form-data`: `file`, `title`*, `date`*, `event?`, `genre?`, `tracklist?`, `duration?` | `Mix` | 201, 400, 401, 413, 500 |
| `/mixes/reorder` | PATCH | ✓ | `{ "order": number[] }` | `{ "success": true }` | 200, 400, 401, 500 |
| `/mixes/:id` | PATCH | ✓ | `{ title*, date*, event?, genre?, tracklist? }` | `Mix` | 200, 400, 401, 404, 500 |
| `/mixes/:id` | DELETE | ✓ | — | `{ "success": true }` | 200, 401, 404, 500 |
| `/mixes/:id/file` | PATCH | ✓ | `multipart/form-data`: `file` | `Mix` | 200, 400, 401, 404, 413, 500 |
| `/mixes/:id/play` | POST | None | — | `{ "play_count": number }` | 200, 404, 500 |
| `/mixes/:id/listen-time` | PATCH | None | `{ "seconds": number }` | `{ "success": true }` | 200, 400, 404, 500 |
| `/mixes/:id/duration` | PATCH | None | `{ "duration": number }` | `{ "success": true }` | 200, 400, 404, 500 |

### 5.3 Admin

| Endpoint | Method | Auth | Response | Status Codes |
|----------|--------|------|----------|-------------|
| `/admin/disk` | GET | ✓ | `{ total: number, used: number, available: number }` (bytes) | 200, 401, 500 |

### 5.4 Static Audio Files

```
GET /api/audio/:filename
```
Served from the `uploads/` directory via `express.static`.
Includes `Accept-Ranges: bytes` and open CORS headers for range request support (required for audio seeking).

### 5.5 Mix Response Schema

```json
{
  "id": 1,
  "title": "Jungle Mix Vol. 1",
  "date": "2024-03-15",
  "event": "Fabric",
  "genre": "Jungle",
  "tracklist": "1. Artist - Track\n2. ...",
  "duration": 3720,
  "filename": "1708000000000_Jungle_Mix.flac",
  "uploadDate": "2024-03-16T12:00:00.000Z",
  "play_count": 42,
  "filesize": 314572800,
  "total_seconds_played": 158400
}
```

### 5.6 Error Response Schema

```json
{ "error": "Human-readable error message" }
```

### 5.7 Validation Rules

| Field | Rule |
|-------|------|
| `title` | Required, non-empty string after trim |
| `date` | Required, non-empty string after trim (stored as YYYY-MM-DD) |
| `event` | Optional string |
| `genre` | Optional string (client enforces predefined list + custom) |
| `tracklist` | Optional string |
| `duration` | Positive finite number (seconds) |
| `seconds` | Positive finite number (listen-time delta) |
| `file` | `.flac` or `.mp3` extension or matching MIME; max 500 MB |
| `order` | Array of integers (mix IDs) |

---

## 6. Data Model

### 6.1 `mixes` Table

```sql
CREATE TABLE IF NOT EXISTS mixes (
  id                   INTEGER PRIMARY KEY AUTOINCREMENT,
  title                TEXT    NOT NULL,
  date                 TEXT    NOT NULL,       -- YYYY-MM-DD
  event                TEXT,
  genre                TEXT,
  tracklist            TEXT,
  duration             INTEGER,               -- seconds; nullable (backfilled on first play)
  filename             TEXT    NOT NULL,      -- stored filename (timestamped)
  filepath             TEXT    NOT NULL,      -- absolute path on disk
  uploadDate           TEXT    NOT NULL,      -- ISO 8601 timestamp
  play_count           INTEGER NOT NULL DEFAULT 0,
  filesize             INTEGER,               -- bytes
  sort_order           INTEGER,               -- admin display order (0 = top); nullable → COALESCE 9999
  total_seconds_played INTEGER NOT NULL DEFAULT 0
);
```

**Indexes (implicit):** `id` (PK). No explicit secondary indexes; read volume is low.

**PRAGMA settings:**
- `journal_mode = WAL` — concurrent reads during writes
- `foreign_keys = ON` — enforced referential integrity (no FKs currently, but enables future use)

### 6.2 Migrations Strategy

Columns are added via safe `ALTER TABLE … ADD COLUMN` guards on server startup:

```
startup
  └─ CHECK pragma table_info(mixes)
       ├─ play_count missing?      → ADD COLUMN play_count INTEGER NOT NULL DEFAULT 0
       ├─ filesize missing?        → ADD COLUMN filesize INTEGER
       ├─ sort_order missing?      → ADD COLUMN sort_order INTEGER
       │                               + initialise from uploadDate DESC
       └─ total_seconds_played?   → ADD COLUMN total_seconds_played INTEGER NOT NULL DEFAULT 0
```

No migration framework is used; the pattern avoids destructive changes and is idempotent.

### 6.3 ER Diagram

```
┌─────────────────────────────────────────────────────┐
│ mixes                                               │
├─────────────────────────────────────────────────────┤
│ id                  PK  INTEGER                     │
│ title                   TEXT  NOT NULL              │
│ date                    TEXT  NOT NULL  (YYYY-MM-DD)│
│ event                   TEXT  NULLABLE              │
│ genre                   TEXT  NULLABLE              │
│ tracklist               TEXT  NULLABLE              │
│ duration                INTEGER NULLABLE (seconds)  │
│ filename                TEXT  NOT NULL              │
│ filepath                TEXT  NOT NULL              │
│ uploadDate              TEXT  NOT NULL  (ISO 8601)  │
│ play_count              INTEGER DEFAULT 0           │
│ filesize                INTEGER NULLABLE (bytes)    │
│ sort_order              INTEGER NULLABLE            │
│ total_seconds_played    INTEGER DEFAULT 0           │
└─────────────────────────────────────────────────────┘

No other tables exist. Authentication is stateless (JWT only).
Genres are free-text strings — no separate genres table.
```

---

## 7. Dependency Graph

### 7.1 Root Package

```
sonicwomb (root)
└── devDependencies
    └── concurrently ^8.2.2   (runs client + server dev servers in parallel)
```

### 7.2 Client Dependencies

```
sonicwomb-client
├── dependencies
│   ├── react ^18.3.1
│   ├── react-dom ^18.3.1
│   └── react-router-dom ^6.22.3   (SPA routing, BrowserRouter)
└── devDependencies
    ├── @types/react ^18.3.1
    ├── @types/react-dom ^18.3.0
    ├── @vitejs/plugin-react ^4.2.1
    ├── autoprefixer ^10.4.18
    ├── postcss ^8.4.35
    ├── tailwindcss ^3.4.1
    ├── typescript ^5.4.2
    └── vite ^5.1.6
```

No third-party audio or canvas libraries — all via browser-native APIs:
- `HTMLAudioElement` for playback
- `AudioContext` + `AnalyserNode` for waveform data
- `HTMLCanvasElement` for rendering (waveform + Julia set fractal)

### 7.3 Server Dependencies

```
sonicwomb-server
├── dependencies
│   ├── better-sqlite3 ^9.4.3   (synchronous SQLite driver)
│   ├── cors ^2.8.5
│   ├── dotenv ^16.4.5
│   ├── express ^4.18.3
│   ├── helmet ^7.1.0
│   ├── jsonwebtoken ^9.0.2
│   └── multer ^2.0.2            (multipart file upload)
└── devDependencies
    └── nodemon ^3.1.0
```

### 7.4 Internal Module Dependency Graph (Mermaid)

```mermaid
graph TD
    subgraph Client
        App["App.tsx\n(Router + Nav + AudioPlayer)"]
        Library["pages/Library.tsx\n(mix list, filters)"]
        Admin["pages/Admin.tsx"]
        JustFractals["pages/JustFractals"]

        AudioPlayer["components/AudioPlayer.tsx\n(HTMLAudio + Web Audio)"]
        MixGrid["components/MixGrid.tsx"]
        MixCard["components/MixCard.tsx"]
        AdminPanel["components/AdminPanel.tsx"]
        FractalBg["components/FractalBackground.tsx"]
        EditModal["components/EditMixModal.tsx"]
        GenreSelect["components/GenreSelect.tsx"]
        LogoCanvas["components/LogoCanvas.tsx"]

        ApiUtil["utils/api.ts"]
        WaveformUtil["utils/waveform.ts"]
        FractalUtil["utils/fractal.ts"]
        Types["types.ts"]

        App --> Library
        App --> Admin
        App --> JustFractals
        App --> AudioPlayer
        App --> FractalBg
        Library --> MixGrid
        MixGrid --> MixCard
        Admin --> AdminPanel
        AdminPanel --> EditModal
        AdminPanel --> GenreSelect
        AudioPlayer --> WaveformUtil
        FractalBg --> FractalUtil
        Library --> ApiUtil
        AdminPanel --> ApiUtil
        AudioPlayer --> ApiUtil
        MixCard --> Types
        AudioPlayer --> Types
        ApiUtil --> Types
    end

    subgraph Server
        ServerJS["server.js\n(Express app)"]
        MixesRoute["routes/mixes.js"]
        UploadRoute["routes/upload.js"]
        AuthMW["middleware/auth.js"]
        DB["db/database.js\n(better-sqlite3)"]

        ServerJS --> MixesRoute
        ServerJS --> UploadRoute
        MixesRoute --> AuthMW
        MixesRoute --> DB
        UploadRoute --> AuthMW
        UploadRoute --> DB
    end

    Client -- "HTTP/REST" --> Server
```

---

## 8. Technology Stack Justification

| Layer | Choice | Justification |
|-------|--------|---------------|
| UI Framework | React 18 | Mature ecosystem; Concurrent Mode for smooth animations alongside audio playback |
| Language | TypeScript (strict) | Catches type errors early; `Mix` interface shared across components |
| Bundler | Vite 5 | Sub-second HMR; native ESM; ideal for canvas-heavy dev iteration |
| Styling | Tailwind CSS 3 | Utility-first; avoids CSS file proliferation; responsive breakpoints built-in |
| Routing | react-router-dom v6 | SPA routing for persistent audio player across navigation |
| Audio | HTML5 Audio + Web Audio API | No library overhead; range requests built into browsers for FLAC seeking |
| Canvas | HTML5 Canvas (native) | Direct pixel control for fractal and waveform — no SVG/WebGL abstraction needed |
| Server | Express 4 | Minimal boilerplate; well-understood; sufficient for low-traffic personal app |
| Database | SQLite (better-sqlite3) | Zero-config persistence; synchronous API simplifies route handlers; fits on Fly.io volume |
| Auth | JWT (jsonwebtoken) | Stateless; single-admin use case; no session store needed |
| Uploads | Multer | De-facto Express multipart middleware; stream-to-disk for large FLAC files |
| Security | Helmet | One-line hardened HTTP headers |
| Hosting (FE) | Vercel | Git-push deploys; global CDN; free tier |
| Hosting (BE) | Fly.io | Persistent volumes; Docker-based; London region for low EU latency |
| Deploy | PowerShell + flyctl | Single command full-stack deploy; CI not needed at personal scale |

### Versioning Strategy

- **client**: Pin minor versions (`^`) — React and Vite follow semver and rarely introduce breaking changes in minor releases.
- **server**: Pin minor versions (`^`) for `express`, `better-sqlite3`, `multer`. Security patches land in patches, minors are rare breakers.
- **Node.js runtime**: Managed by Fly.io Docker image — currently Node 18 LTS (from `Dockerfile`).
- **SQLite**: Embedded in `better-sqlite3`; upgrade by bumping npm package.

---

## 9. Build & Deploy Pipeline

```mermaid
graph LR
    Dev["Local Dev\nnpm run dev"] --> |"concurrently"| Vite["Vite dev server\n:5173"] & Nodemon["nodemon\n:3001"]

    Build["npm run build\n(root)"] --> |"tsc && vite build"| Dist["client/dist/"]

    Deploy["deploy.ps1\n(PowerShell)"]
    Deploy --> |"1. npm run build"| Dist
    Deploy --> |"2. git add + commit + push"| GitHub["GitHub → Vercel\n(auto-deploy)"]
    Deploy --> |"3. flyctl deploy"| FlyIO["Fly.io\nsonicwomb-api"]

    GitHub --> Vercel["Vercel CDN\nsonicwomb.com"]
    FlyIO --> FlyVolume["Persistent Volume\n/data (2GB)\n  ├── db/sonicwomb.db\n  └── uploads/"]
```

### Environment Variables

| Scope | Variable | Description |
|-------|----------|-------------|
| Server | `ADMIN_PASSWORD` | Admin login password (Fly secret) |
| Server | `SECRET_KEY` | JWT signing secret (Fly secret) |
| Server | `PORT` | HTTP port (default 3001) |
| Server | `NODE_ENV` | `production` on Fly |
| Server | `DATA_DIR` | `/data` on Fly; omit for local (`./db`, `./uploads`) |
| Server | `CLIENT_ORIGIN` | Comma-separated allowed CORS origins |
| Client | `VITE_API_BASE` | `https://sonicwomb-api.fly.dev/api` (Vercel env var) |

---

## 10. Open Tasks & Sub-Tasks

| # | Task | Status | Notes |
|---|------|--------|-------|
| 1 | Analyze requirements | ✅ Complete | This document |
| 2 | Design architecture | ⬜ Pending | Sequence diagrams, component interaction |
| 3 | Implement core logic | ⬜ Pending | Future features TBD |
| 4 | Write tests | ⬜ Pending | `server/routes/mixes.test.js` exists but needs expansion |
| 5 | Update documentation | ⬜ Pending | README, API changelog |

### Potential Sub-Tasks Identified During Analysis

- [ ] Add an index on `mixes(sort_order)` for large collections
- [ ] Consider adding `genre` as a normalised lookup table if custom genres proliferate
- [ ] The `filepath` column stores absolute paths — may break if `DATA_DIR` changes; consider storing relative paths
- [ ] `GET /api/admin/disk` uses shell `df -k` — not portable to non-Linux environments; add a Windows fallback for local dev
- [ ] No rate limiting on `POST /api/mixes/:id/play` — could be gamed; low priority for personal site
- [ ] Expand `mixes.test.js` to cover: upload, reorder, listen-time, duration, auth rejection
- [ ] Document `middleware/auth.js` in this spec once read
