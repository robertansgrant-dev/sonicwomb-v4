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
  - Transport bar: -5m | -1m | -10s | ▶ | ‖ | +10s | +1m | +5m (separate play and pause buttons since 2026-12-24; the one in effect is filled cyan)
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

Status: done (2026-12-21, pushed — local tool, nothing deployed)
Requested by: Robbie (prompt written by Zoo, saved as `plans/claude-prompt-track-identifier.md`)

### Goal
Build a local-only Python tool `tools/identify.py` that takes a DJ mix MP3, identifies the tracks with Pyzam (free, Shazam-backed), and outputs a plain-text tracklist Robbie can paste straight into the admin panel's tracklist paste box.

### Requirements
1. **Deliverables:** `tools/identify.py` (single file) and `tools/README.md` (setup + usage notes).
2. **Behaviour:**
   - CLI arg = path to audio file (mp3/m4a/wav/flac/ogg — anything ffmpeg reads); prompt if none given.
   - Run Pyzam in mixtape mode against the file.
   - Parse Pyzam's CSV output and reformat to the paste-box format: `01. Artist - Track`, one per line.
   - Deduplicate consecutive identical tracks (same track recognised across multiple sample windows).
   - Unrecognised segments → blank artist row (e.g. `07. Unknown`), never silently dropped.
   - Write result to `<inputfilename>_tracklist.txt` next to the input file (UTF-8) and print to stdout.
   - Clear error messages for missing ffmpeg (with install instructions) and missing pyzam (`pip install pyzam`).
3. **Verify, don't guess:** after `pip install pyzam`, run it once on a short test audio file, inspect the actual CSV columns, then write the parsing code to match the installed version.
4. **Output must paste cleanly** into the admin tracklist paste box — verify against `parseTracklist()` in `client/src/utils/tracklist.ts` (it accepts `01. Artist - Track` lines, tab-separated cells, and stacked number/artist/title blocks; timestamps like `8:58` are dropped).
5. **Prerequisites to document:** Python 3.9+, ffmpeg on PATH (`winget install ffmpeg`), `pip install pyzam`.

### Constraints
- Do NOT modify anything in `client/` or `server/`; no changes to `package.json` or server config.
- Windows-friendly paths and UTF-8 output. Single file, no package structure.
- Ask Robbie before adding `tools/` to `.gitignore` (whether generated `*_tracklist.txt` files should be committed).

### Result (Claude)
- Built `tools/identify.py` + `tools/README.md` with **shazamio directly instead of Pyzam** (Robbie agreed): Pyzam pins numpy<=2.2.6, which won't install on Python 3.14, its mixtape mode reads the whole mix into RAM (~5 GB for 2 h), and its CSV has no rows for misses, so Unknown rows were impossible. ffmpeg cuts one 12 s clip every 30 s.
- Installed on Robbie's PC: ffmpeg 9.1 (`winget`, Gyan.FFmpeg) and `shazamio`. `*_tracklist.txt` added to `.gitignore` (Robbie agreed).
- Shazam rate limit measured at ~3 requests/min (not 20): script paces at 20 s and backs off when shazamio's hidden retries show up. 38-min Shiva Cafe mix: 77 samples in 26 min, 10 tracks.
- Merging: repeats collapse; a single miss (blend) or misses inside one track are dropped; a one-sample match inside another track (mistaken match) is dropped; ≥2 consecutive misses → `NN. Unknown`.
- Follow-up: Robbie found ffmpeg commands too complicated and chose a drag-and-drop shortcut over an admin button (live-server and localhost-only options were offered). `tools/make-shortcut.ps1` creates Desktop\Identify tracks.lnk → `python identify.py --pause`; accepts several mixes, copies the last tracklist to the clipboard (PowerShell Set-Clipboard, Unicode-safe), window stays open after finishing/errors, finds winget's ffmpeg if PATH is stale. Tested with a filename containing spaces, &, brackets and an apostrophe.
- Output checked against the real `parseTracklist()` (Node): all rows parse; Unknown → empty artist, title "Unknown". Missing ffmpeg / shazamio messages tested.
- Links (Robbie asked, 2026-12-23): identify.py also takes links. sonicwomb.com share links (`/mix|track|field|video/:id`) are looked up via the live API (read only) and ffmpeg reads `/api/audio/<file>` directly (no download, no play counted); video items go to their YouTube link. Other links (Mixcloud, SoundCloud, YouTube…) are downloaded with yt-dlp (installed) to a temp folder that is deleted after. `.url` link files work when dropped. Double-click with no file offers a link on the clipboard. Tracklists from links go to Downloads. Tested: sonicwomb mix 10, a YouTube link via a .url file, clipboard prompt, bad links, a local file.
- Noisy output (Robbie, 2026-12-23): yt-dlp's own progress went to stdout and wrapped on every update (~195 KB for one Mixcloud mix). Now `noprogress` + a quiet logger + a progress hook writing one short `Downloading: NN% (MB)` line that only counts up; errors trimmed to one line (`short_error`); the tracklist is shown once (the plain list goes to stdout only when it's piped); library warnings hidden. Mixcloud run now ~6 KB of output.
- Spurious tracks (Robbie, 2026-12-23; his 37-row Housey list had one-off guesses, repeats and version duplicates): `build_tracklist` rewritten. Hits are grouped per `track_key` (artist before , & feat x; title without brackets / " - Single" / feat; punctuation stripped), split into plays when >4 samples apart; plays with <2 hits dropped; a ≤3-hit play inside a longer one dropped; name = most common for that play; ≥3 uncovered samples → Unknown; a track split by a gap or Unknown merges back. Tested on the saved Shiva Cafe sample log (stray one-off guess gone, 10 correct rows) and a synthetic messy list.
- Re-check (Robbie asked; must stay free — ACRCloud/AudD/Gracenote ruled out): after the main pass, `doubtful()` finds matched runs of ≤2 samples unlike their nearest matched neighbours; `recheck()` asks Shazam again at ±8 s and adds the answers as extra samples (not votes that replace the original — that lost confirmed tracks). Thresholds are now seconds (`SPLIT_AFTER` 120, `UNKNOWN_AFTER` 90) because re-check samples are closer than 30 s. Pacing moved into an `Asker` class. Tested on mix 10 (The Unified Field Theory…, Robbie's correct 12-track list): 120 samples + 44 re-checks; result 10 of 12 tracks found in the right order, 7 stray guesses outvoted. Left: track 1 is Shazam's "Return to Tunguska" (not Antarctica); "Buhbuh - Ski" heard repeatedly over Fingerbeat; A Series of Heads + The Clock not known to Shazam (one Unknown row).
- "Crashes part way through" (Robbie, 2026-12-24; committed 2026-12-24): it was a hang, not a crash. The Housey run (sonicwomb mix 16) sat at sample 136/202 overnight: no ffmpeg child, socket to Shazam in CLOSE_WAIT, so `shazam.recognize` waited for ever after Shazam dropped the connection (it had throttled to 60 s gaps). Now `asyncio.wait_for(..., SHAZAM_TIMEOUT=120)` and a timeout is retried like other errors; `cut_clip` retries 3× (5/15/30 s, 180 s ffmpeg timeout) and then counts the sample as no match; any unexpected error in the loop keeps the samples found and writes the tracklist. Tested with a never-answering fake Shazam, an unreadable file, a mid-run exception, and a real 6-sample run of mix 10.
- Rekordbox tracklist (Robbie said "perfect", 2026-12-24; committed 2026-12-24): Housey's Shazam list (22 rows) had 5 tracks not in the rekordbox History for 2026-12-15 (19 tracks, same order; Robbie flagged two of them). New `tools/rekordbox_tracklist.py` (pyrekordbox 0.5.0, installed): copies master.db(+wal/shm) to a temp dir, lists History sessions with tracks (newest first, 25 then 'more'), writes `Downloads/rekordbox <date> (n tracks)_tracklist.txt`, copies to clipboard; strips a repeated artist from titles; `engine.dispose()` so the temp copy can be deleted. Desktop shortcut via `tools/make-rekordbox-shortcut.ps1` (created). Output checked with the server's `parseTracklist`: 19/19 rows with artists. Housey was uploaded 14 Dec but the history is 15 Dec: asked Robbie whether that session was a replay.

### Done when
- `python tools/identify.py somefile.mp3` produces `somefile_tracklist.txt` with numbered `Artist - Track` lines.
- Output pastes cleanly into the admin tracklist paste box.
- Unrecognised segments appear as blank/Unknown rows.
- Clear errors for missing ffmpeg / pyzam.

### Relative Tracks (Robbie asked, 2026-12-23; committed 2026-12-23)
- Separate local app in `tools/relative-tracks/` (`relative_tracks.py` stdlib server on 127.0.0.1:8765 + `index.html`; desktop shortcut via `make-shortcut.ps1`; `cache.json` gitignored). Doesn't touch client/ or server/.
- Shazam's related tracks are gone (shazamio 0.9.0 has no related_tracks; `track-similarities` endpoints return 204 / 401 Unauthorized; shazam.com pages return random songs), so suggestions come from Deezer's free public API: artist radio + top 2 tracks of 10 related artists. Deezer quota ~50 req / 5 s: paced at 0.12 s and retries on "Quota limit exceeded".
- Analysis of the 30 s Deezer preview with numpy only (no librosa/scipy on Python 3.14): BPM = spectral-flux autocorrelation comb with a log-normal prior around 125 (sd 0.9 octave), folded to 85–175 (13/14 on known tracks); key = TKP profiles on sqrt chroma (7/15 exact, 12/15 exact or Camelot neighbour; KK was 4/15); chords = triad templates per bar (rough). Deezer BPM (folded) preferred; when it and the preview disagree (2:3 / 3:4 common in psychill, 22 of 113) both are shown and either counts.
- Page: single search or pasted tracklist (ranked by how many of your tracks each suggestion relates to), previews, Dig ▸ trail, compare-with selector, sort, "only easy mixes", want list (localStorage), Deezer/YouTube/Beatport/Bandcamp links. Tested with puppeteer at 1280 and 390 px.
- After looking at Mixed In Key Pro (Robbie said "go for it"): **My collection** tab scanning `Z:\__DJ Library` only (Robbie: just that folder; 3,413 FLAC, 138 GB; files have INITIALKEY tags, no BPM tags). Per file: ffprobe tags + ffmpeg 180 s from 25 % in, ~1.4 s/track, 3 threads, `collection.json` saved every 25 (resumable; gitignored with settings.json). Tag key preferred; our key vs tags on 97 tracks: 38 % exact, 67 % compatible. **Energy 1–10**: linear fit of RMS dB, BPM, log spectral centroid, kick flux on 24 labelled Deezer previews (LOO within ±1: 79 %). **🎹 Key** Web Audio drone. **Progress bar** (Robbie asked "can each panel have a progress bar"): the playing card/row shows a draggable seek bar; `/api/file` streams your files with Range support. "From your collection" matches above Deezer suggestions; Match ▸ = Dynamic-Playlist-style matches (in key, ≤8 % tempo, optional energy ±1).
- Robbie started the shortcut while it was being built (15:08); that instance runs the scan. Preview cache entries without energy are re-analysed (needs a restart of the app to take effect).
- "Failed to fetch" (Robbie, 2026-12-23; committed 2026-12-24): `ThreadingHTTPServer`'s listen queue is 5, and Windows refuses connections beyond it (ECONNREFUSED) while analysis keeps the GIL busy. `request_queue_size = 128` in `main()`. Stress test (171 mixed requests at once: collection, analyse, search, file ranges): 87 refused before, 0 after (twice). The collection scan had finished: 3,413 tracks, 0 errors.

### Explore page on sonicwomb.com (Robbie asked, 2026-12-23; pushed + Fly deployed 2026-12-23, live DB backed up to backups/live-db-2026-12-23.db; no-expand panel layout pushed 2026-12-23, client only)
- Robbie chose: public (everyone), opens with "start from one of my mixes". Nav: Mixes | Field Recordings | Tracks | Videos | **Explore** | Fractals; route `/explore` (`?mix=10` / `?track=<deezer id>` in the address, so results can be shared and Back works).
- Server `server/routes/explore.js` (`/api/explore/search|related/:id|track/:id|mix/:id`): Deezer public API, paced 120 ms + quota retry, results cached 7 days in new table `explore_cache` (created on startup — back up the live DB before deploying), preview links cached 10 min in memory (they expire), 240 requests/min per visitor (a mix page fetches ~50). Mix mode uses the mix's `tracklist_items` (online mixes only), artist must loosely match ("Drum Spyder" = "Drumspyder"); 5 related artists × 1 track per seed. Mix 10: 10 of 12 tracks found, ~14 s first time, 0.3 s cached.
- Client: `utils/analysis.ts` (TS port of the PC app's BPM/key/energy; same results on 6 tracks, ~0.2 s each) in a Web Worker (`analysisWorker.ts`); `utils/explore.ts` (decode the preview in a 22,050 Hz OfflineAudioContext, 3 at a time, results kept in localStorage `sw-explore-analysis`; mix verdicts; 🎹 drone). Deezer's preview CDN sends CORS `*`.
- `pages/Explore.tsx`: Robbie said "make the format similar", so rows copy MixCard: thin glass row, ▶ · centred title + artist/BPM/key/energy line · verdict chip · ▾; click opens details (cover, album, "goes with" list, Tracks like this ▸, 🎹 Key, Deezer/YouTube/Beatport/Bandcamp); playing row gets `playing-glow` + seek bar; energy colour as the accent bar. Controls styled like the Library filter row; width = lettering width (rows 1251 px, same as mix cards). Then (Robbie: "each track should be tall enough to have the thumbnail in the panel… don't need to expand"): no expanding; each panel = cover (80/96 px) with ▶ on it · centred title, artist/BPM/key/energy, verdict chip · 2-column link buttons on md+ (below on phones). Panels 144 px desktop, ~196 px phone. Previews use their own `Audio()` (not in the DOM, so CardSeek's `querySelector('audio')` is unaffected) and pause the site player.
- Explore buttons in tracklists (Robbie asked, 2026-12-23; pushed 2026-12-23, client only): each track row in an open MixCard has `Explore ▸` (not on Unknown rows), a link to `/explore?find=Artist - Title`; Explore searches Deezer for it and swaps the address to `?track=<id>` (replace, so Back returns to the mix). Tested on mix 10 at 1280 and 390 px. Explore cards' "Tracks like this ▸" button renamed "Explore ▸" to match (not on the seed, which is already the explored track).
- ♥ Loved (Robbie said "try it" to the browser-only option, 2026-12-23; hearts made bigger, pushed 2026-12-23, client only): `client/src/utils/loved.tsx` (`useLoved()` + `Heart`), list in localStorage `sw-loved`, synced across components by a window event. Hearts on MixCard tracklist rows (save artist/title only) and in the top-right corner of every Explore card cover. Explore controls row has `♥ Loved (n)` → `/explore?loved`: tracklist hearts looked up on Deezer one at a time (first search hit, or marked not on Deezer), same cards as suggestions, sort newest/BPM/Camelot/energy, Copy list (`Artist - Title` lines). Matching is by Deezer id or normalised artist|title. No server or DB change.
- Key sort (Robbie asked, 2026-12-23; pushed, client only): the Explore sort menu (default "Best to mix in") has **Key**: Camelot steps from the track it's mixing after (same = 0; next number or A↔B = 1), then wheel order. Helpers `camelotParts` / `camelotOrder` / `camelotSteps` at the top of Explore.tsx (Loved's key sort uses `camelotOrder`).
- ▶ stopping until refresh (Robbie, 2026-12-24; pushed 2026-12-24, client only): Deezer preview links expire after 15 min (`exp=` in the link, 403 after), and `play()` reused the link kept from analysis. Now ▶ always asks `/api/explore/track/:id` for a fresh one (server keeps it 10 min), retries once, and a click counter ignores older clicks (AbortError from a newer ▶ isn't an error). Tested with every track's first link expired (plays after retry), two quick clicks (second plays), Stop.
- **Cloud** (Robbie asked for a 3D cloud of tracks navigable by mouse, in a new menu "Cloud", on both the site and the PC app, 2026-12-24; pushed 2026-12-24, client only): `client/src/utils/trackCloud.ts` (three 0.170.0, OrbitControls; framework-free `TrackCloud` class): angle = Camelot (n, B a quarter step after A, 8A… in order), radius = folded BPM 85–175 → 3–12, height = energy; deterministic jitter per id; custom point shader (per-dot size/alpha/tint, energy colours); floor guides (BPM rings, 1A–12B labels, E axis); click selects (ring, lines: cyan easy ≤3% + key fit, amber nudge ≤8%, max 40; other dots dimmed), camera flies to it; hover tooltip; dblclick callback; camera aimed at y=-2.5 and backed off on narrow screens. Site: `pages/Cloud.tsx` (lazy-loaded route `/cloud`, nav after Explore; separate 515 KB chunk, main bundle unchanged): sources all mixes' Deezer seeds (`?from=` none) / one mix + suggestions (`?from=mix16`) / ♥ Loved; browser analysis as in Explore; side panel with ▶ preview (fresh link), ♥, Explore ▸, Deezer, matches list. PC app: `npm run build:cloud` (esbuild) → `tools/relative-tracks/cloud.js` (window.TrackCloud), served at /cloud.js; Cloud tab with the collection (3,379 of 3,381 placed; mixes left out), side panel with ▶ (own file), Match ▸, Want, matches. Tested: site at 1280/390 with live mix data via request interception (57 tracks, dot click, Housey + suggestions), app with puppeteer (select, ▶ plays file, match click, Find), no errors.
- Cloud view buttons (Robbie asked, 2026-12-24; pushed 2026-12-24, client only): a bar in the cloud's top-left corner, built inside `TrackCloud` so the site and the PC app both get it. **Top** (phi 0.0005, the facing segment at the bottom of the screen), **Side** (phi π/2, level and square on to the facing segment), **Angle** (phi 1.16); ◀ / ▶ turn one Camelot segment (`facing` 1–12, camera theta = π − (n−1)/12·2π, animated the short way round, keeping the current tilt); label "7A · 7B" = the segment in front. Top/Side/Angle also glide the centre back to the whole cloud. After a free drag, the nearest segment becomes `facing`. Keys once the canvas is clicked: ← → T S A. `dispose()` now removes the bar (React StrictMode's double mount had left a dead bar whose buttons did nothing). `cloud.js` rebuilt. Tested on the site at 1280/390 (labels 7→6→7→8, views, keys) and in the app (Top + ◀).
- Cloud playback (Robbie asked for a progress slider on the playing track and an autoplay tick box, 2026-12-24; pushed 2026-12-24, client only): `onSelect(t, matches, fresh)` — `fresh` false when the same track is re-selected (cloud redraws), so autoplay only fires on a new pick. Site: Autoplay checkbox (localStorage `sw-cloud-autoplay`), now-playing strip at the bottom of the side panel (■, title → selects it, shared `components/PreviewSeek.tsx`, now also used by Explore); double-click plays. Find now ignores punctuation (picking "Artist - Title" from its suggestions used to fail). App: `#cloudAuto` (store `rt-cloud-autoplay`), `nowPlaying()` strip with the app's `seekBar`; double-click only starts. Tested both: autoplay on/off, seek to 20 s, switching tracks, stop, setting remembered.
- Genre filter in Relative Tracks (Robbie: "i dont see genre in the drop down filter menu", 2026-12-24; committed 2026-12-24): 2,640 of 3,413 files have a genre tag (109 genres). `Genre` drop-down in My collection and in Cloud (`fillGenres()`: case-insensitive, by count, `(none)` last; keeps the choice when the collection reloads), `Genre` sort option, genre shown after the artist in rows and the Cloud panel. Cloud redraws when the genre changes (`cloudShown` = collection size | genre). Tested: 105 options + none, Psy Dub 31 rows, Trance cloud 144.
- Relative Tracks as an app window (Robbie asked for full screen with Chrome/Brave-style minimise / maximise / close, 2026-12-24; committed 2026-12-24): `open_app_window()` starts Brave (else Chrome, else Edge; else a normal tab) with `--app=http://localhost:8765/ --start-maximized` and its own profile in `%LOCALAPPDATA%\RelativeTracksrowser`, so that browser process ends when the window closes; `main()` serves in a thread, waits for it, lets a running scan stop and save (≤30 s), then shuts down. Shortcut now runs `pythonw.exe` (no console); prints go to `relative-tracks.log` (gitignored); numpy/ffmpeg problems show a message box (`stop_with_message`). A second launch opens another window on the running server. F11 = true full screen. Tested: maximised Brave app window titled Relative Tracks, server 200, closing the window ends pythonw + Brave.
- Properly full screen (Robbie, 2026-12-24; committed 2026-12-24): Brave opens with `--start-fullscreen` (plus `--start-maximized`, so leaving full screen gives a maximised window). In full screen there's no title bar, so the page draws Chrome-style buttons (`#winbar`, top right, 46×32, ✕ red on hover): ─ minimise, ❐/⛶ full screen toggle, ✕ close; out of full screen only the toggle shows (the window's own buttons are back). They POST `/api/window` {action}: the server finds the visible `Chrome_WidgetWin*` window titled Relative Tracks (the foreground one first) and uses `ShowWindow(SW_MINIMIZE)`, `WM_CLOSE`, or F11 via `keybd_event`. `RT_PORT` / `RT_PROFILE` env vars run a test copy beside the real one. Tested on the real desktop: 1920×1080 full screen, toggle → maximised → back, minimise + restore stays full screen, close ends the app.
- Pause button (Robbie: "in the online transport bar we need a pause button added", 2026-12-24; pushed 2026-12-24, client only): the single ▶/‖ toggle in `AudioPlayer.tsx` is now two buttons, ▶ (`startPlayback`, filled while playing, pulses when a tap is needed) and ‖ (`pausePlayback`, filled while paused); `togglePlay` removed. Pause still sets playbackRate 0 (no OS focus beep) but now falls back to `audio.pause()` if a browser ignores rate 0 (`startPlayback` already calls play() when paused). Tested 1280 / 390: playing advances, ‖ holds the time, ‖ again stays paused, ▶ resumes; no sideways scroll.
- Cloud match lists and now-playing strips show "Artist - Title" like the cloud's hover labels (Robbie: labels were reversed, 2026-12-24; pushed), on the site (Cloud.tsx) and in the app (index.html).
- Psydub 1 + 2 failed with "Deezer: no data" (Robbie, 2026-12-23; pushed + Fly deployed 2026-12-23): Deezer answers `no data` for some artists' radio / related / top, and one such answer failed the whole mix. `deezerList()` in `server/routes/explore.js` now treats it as an empty list. `findTrack` also retries with `plainTitle()` (drops (…)/[…] notes, " from Album", "/second title"). Tested on a copy of the local DB with the live tracklists: Psydub1 8/10, Psydub2 7/13 (was 5 before the retry), mix 10 unchanged 9/12. Errors aren't cached, so the live mixes work as soon as it's deployed.

---

### Previous task (done 2026-12-20)

Status: done (2026-12-20, localhost only — not pushed)
Requested by: Robbie (prompt written by Zoo, saved as `plans/claude-prompt-tracklist.md`)

### Goal
Replace the free-text tracklist box with structured Artist | Track rows, and let visitors open the tracklist on a mix card.

### Result (Claude)
- New `tracklist_items` table (`server/db/database.js`); helpers + one-time legacy conversion in `server/db/tracklist.js` (guarded by settings key `tracklist_items_migrated`). Old `tracklist` text column kept and no longer overwritten by edits.
- `GET /api/mixes` adds `tracklist_items` to every item (one query); new `PUT /api/mixes/:id/tracklist` (auth, max 200 rows, every row needs a title); upload accepts `tracklist_items` too; deleting a mix removes its rows (FK cascade, tested).
- Admin: shared `TracklistEditor` row editor (artist, title, ↑ ↓ ×, + Add track, "Paste a list") in both the upload form and the edit window (brief only named the edit window).
- Mix cards: collapsed "Tracklist (n) ▾" that expands to a numbered list; tapping it doesn't start playback.
- Deviation from brief: the only real tracklist (mix 10) was number / artist / title on separate lines, not `01. Artist - Track`, so the parser handles both layouts (client + server copies). Track 7 came through as title "The Clock" with no artist (its artist line was a timestamp, 8:58).
- `server/routes/mixes.test.js` is a 9-line stub with no test runner installed (no jest/supertest), so not extended; routes tested with scripted requests on localhost instead. `npm run build` passes.
- Also fixed: admin page was ~80px wider than a phone screen (kind tabs row didn't wrap); edit window width on phones; tracklist rows stack artist above title on phones.

### Follow-up (2026-12-20, localhost only — not pushed): paste from Mixcloud
- Robbie asked to paste a tracklist copied from the Mixcloud creator dashboard, keeping one-by-one entry. (`plans/claude-prompt-mixcloud-parser.md` was empty on disk.)
- "Paste a list" is now "Paste from Mixcloud": previews what it found, then "Add N tracks" / "Add N to the end", or "Replace all" (asks first).
- Pasting several lines into any Artist/Title box turns them into rows there; dropping copied text onto the tracklist adds rows.
- Parser also accepts tab-separated cells (copied tables) and – / — as the artist/title separator.

---

### Next task: single-column collapsible mix panels

Status: done (2026-12-21, pushed — client only via Vercel)
Requested by: Robbie (prompt written by Zoo, saved as `plans/claude-prompt-mix-panel-layout.md`; plan in `plans/mix-panel-layout.md`)

#### Result (Claude)
- `MixGrid.tsx`: always one column, `gap-3`, `max-w-3xl mx-auto`. `singleColumn` prop removed (its only use, in Landing, removed too).
- `MixCard.tsx`: collapsed row = ▶ (round button) · title · date · plays (· listen time on sm+) · genre chip (sm+) · duration · ▾. Clicking the row or card opens details (meta, tracklist toggle, admin file info + quality, Share / Feature / Online / Edit / Delete). Clicks on buttons, inside the tracklist, or while selecting text don't toggle. Row toggle is a real `<button aria-expanded aria-controls>`.
- Title and date line centred in the card (Robbie asked): row = [▶ side | title button | genre/duration/▾ side] with both sides `flex-1 basis-0`, so short titles sit exactly centred (long ones, and phones, within ~20px). The row toggle `<button>` is now just the title block; clicks elsewhere on the row toggle via the card.
- Card body no longer plays; ▶ calls the same `onPlay`. While playing it shows ■ and pressing it closes the player, same as clicking a playing card did before.
- A card opens when its mix starts playing (also when returning to the page mid-play; Robbie asked); it can still be closed by hand. Shared links (`/mix/:id`) open the highlighted card. Big background play symbol and hover-scale removed (looked wrong on wide rows).
- Phones: titles wrap to 2 lines instead of truncating; genre moves into the opened card (it was cut to one letter in the row).
- Then Robbie asked for the width of the SONICWOMB lettering: MixGrid is `mx-auto` with `maxWidth` = visible letters' width from `useLetteringWidth()` (new `client/src/utils/lettering.ts`; the bright-pixel scan and `containedBox` moved there from Landing, which now uses them). The banner is 774×108 drawn 193px tall, so the letters are at most ~1383px wide: on screens up to ~1400px the px-3 page edge is narrower and wins; wider screens get panels exactly S-to-B (tested at 1920: card 273–1647, letters 274–1648). Search/filter row still spans the page.
- Width: Robbie asked for the panels to match the player strip, so no max width: MixGrid fills its page, and Library, Admin and Landing containers are now `px-3` (the player's padding) instead of `max-w-7xl`/`max-w-3xl mx-auto px-4`. Cards sit 14px from each edge on every screen size; the filter row and admin forms widen with them. Landing intro still centres on the logo (positioned from the lettering, not the container).
- Tracklist: Robbie found the extra "Tracklist ▾" click silly, so the numbered list now shows as soon as a card opens (heading "Tracklist (n)", no toggle). Clicking a track doesn't close the card.
- Filters (Robbie asked): search box now sits to the right of the genre box in `Library.tsx`. On phones search fills the rest of the row (`flex-1 min-w-0 sm:flex-none sm:w-48`), so the two stay on one line. Then the filter row got the same `mx-auto` + lettering `maxWidth` as MixGrid, so on wide screens the genre box lines up with the cards' left edge and the count with their right edge.
- Playing card (Robbie asked, 2026-12-22): `playing-glow` aura (smooth 2s pulse: thin cyan glow ↔ bright magenta border with a wide magenta/cyan halo and inner glow; made stronger 2026-12-23 at Robbie's request. Both keyframes have the same 5 shadow layers in the same order, inset last — mismatched layers made it snap on/off; static under reduced motion) and `WaveMirror` in MixCard — copies the player's `#player-waveform` canvas into the card's collapsed row every frame (behind the text, 60% opacity), so both move together. `CardSeek` (Robbie asked for a working progress bar): a real seek slider with times along the bottom of the playing card, shown even when the card is closed; it sets the same `<audio>` element's `currentTime`, so the transport bar follows. At the bottom, not across the middle, so it doesn't cover the ▶ button and title. Offline / date / plays line wraps on phones instead of clipping.
- Admin covered by the player (Robbie, 2026-12-23): Admin only padded for its own preview player, not the site-wide one started on another page. App now passes `sitePlaying={currentMix}` and Admin pads for `currentMix ?? sitePlaying`. Real cause of "can't click the top links": pages kept the previous page's scroll position, so Admin opened scrolled down with its top under the nav + player. Nav now scrolls to the top on every route change (`behavior: 'instant'`, block body so the effect returns nothing); shared `/mix/:id` links still scroll to their card afterwards.
- Admin link + login limit (Robbie chose, 2026-12-23): the nav shows Admin only while a saved login hasn't expired (`isLoggedIn()` reads the JWT's `exp`; `AUTH_EVENT` fired on login/logout so the link appears/disappears at once); visitors reach /admin by typing it. Server: `server/middleware/loginLimit.js` — 3 wrong passwords from one address (Fly-Client-IP) lock it out for 15 min (429 with a message the login form shows), in memory (a restart clears it); success resets; password compared with `crypto.timingSafeEqual` on SHA-256 hashes. Pushed + Fly deployed 2026-12-23. Email alert / login link: Robbie chose "no email for now", still thinking about the login link. Then the Admin nav link was made red (Robbie asked): `red` flag on the link, red-500, red-400 when active or hovered, desktop row and phone menu. Local nodemon wasn't restarting on changes (server process dated 20 Dec), so the local API was restarted by hand with `node server.js`.
- No localStorage persistence of open cards (optional; skipped to keep it simple).
- Verified: `npm run build`; puppeteer at 1280×900 and 390×844 on /mixes, /, /admin, /mix/:id — one column, no sideways scroll, open/close by click, Enter, Space, tracklist inside card, ▶ plays audio without opening the card, Stop closes player, admin rows still draggable, Edit opens the edit window. Drag-reorder logic unchanged (not dragged in the test).
