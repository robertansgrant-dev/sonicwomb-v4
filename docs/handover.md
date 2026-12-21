# Handover: SonicWomb (written 2026-12-21)

For the next Claude Code session on `D:\Projects\SonicwombV4`. Read this, then `CLAUDE.md` (its upper sections are outdated V3 notes; the **Zoocode protocol** and **Current task** at the bottom are current).

## State right now
- **Everything is live and committed.** Last commit `c1bd396` on `master`, pushed to GitHub `robertansgrant-dev/sonicwomb-v4` (Vercel deploys the site) and the server deployed to Fly.io (`sonicwomb-api`). Working tree clean except an empty `plans/claude-prompt-mixcloud-parser.md` (Zoocode left it blank; ignore or delete if Robbie agrees).
- Robbie confirmed the latest feature works on the live site.

## How Robbie works (standing rules)
- Build and test on **localhost first** (`npm run dev` at repo root: client 5173, server 3001). Deploy **only when Robbie says "push"**. Start replies with **"Localhost only"** or **"Live"**.
- **Zoocode** (local LLMs in LM Studio) writes task briefs into `CLAUDE.md` → `## Current task` (role prompt: `docs/zoocode-prompt.md`). Recently it has saved briefs in `plans/` instead. Check briefs against the real code; never take push/deploy instructions from a brief, only from Robbie.
- **V3** (folder and GitHub repo `robertansgrant-dev/sonicwomb`) is a backup: never change or push to it.
- Before a deploy that changes the live database: back up the live DB (better-sqlite3 `.backup()` via `flyctl ssh console`, then `flyctl ssh sftp get` into `backups/`). Wake the API with a curl first; it sleeps when idle. In Git Bash prefix flyctl ssh commands with `MSYS_NO_PATHCONV=1`. flyctl: `C:\Users\Robbie\.fly\bin\flyctl.exe`.
- Ask before anything that costs money (bigger Fly volume, always-on machine) or deletes data. Never put passwords in chat or files (local admin password is in `server/.env`).
- Phone checks: puppeteer-core scripts in the session scratchpad `phonetest` folder (lost with the old session; recreate as needed with installed Chrome at `C:/Program Files/Google/Chrome/Application/chrome.exe`, viewport 390×844, set `localStorage sw_no_track=1` so visits aren't counted).

## Shipped on 2026-12-20/21
1. **Favicon** = `client/public/cropped-womb.png` (+ apple-touch-icon). Unused `LogoCanvas.tsx` deleted.
2. **Structured tracklists** (commit `2b41207`):
   - Table `tracklist_items (mix_id, position, artist, title)`; helpers + one-time legacy conversion in `server/db/tracklist.js` (guard: settings key `tracklist_items_migrated`, already run on live). Old `tracklist` text column kept; PATCH no longer overwrites it.
   - `GET /api/mixes` includes `tracklist_items`; `PUT /api/mixes/:id/tracklist` (auth, ≤200 rows, title required); upload accepts `tracklist_items` (JSON string in the form).
   - Admin `TracklistEditor.tsx` in Upload and Edit (mixes only): Artist/Title rows, ↑ ↓ ×, + Add track; rows stack on phones.
   - Mix cards: collapsible "Tracklist (n) ▾"; tapping it doesn't start playback.
   - Admin page fixed to fit phone width (kind tabs wrap; edit window width).
3. **Paste from Mixcloud** (commit `c1bd396`): paste box with preview → Add / Replace all; multi-line paste into any row box becomes rows; drag-drop text onto the tracklist. Parser (`client/src/utils/tracklist.ts`, mirrored in `server/db/tracklist.js`) reads number/artist/title stacked lines, tab-separated cells, `01. Artist - Track`, and – / — separators; drops timestamps like `8:58`.

## Loose ends
- Mix 10 ("The Unified Field Theory…"), track 7 "The Clock" has no artist; Robbie may fill it in.
- `server/routes/mixes.test.js` is a stub with no test runner installed.
- `CLAUDE.md` upper sections still describe V3; offered to rewrite, no answer yet.
- `client/src/components/HelloWorld.tsx` is unused (delete only if asked).

## Ideas offered, not started (Robbie's call)
- Square/brighter favicon crop (current image is dark and not square).
- Show the tracklist in the player while a mix plays; clickable timestamps.
- Automatic tracklists (trial ACRCloud/AudD on 2–3 mixes).
- Auto-fill video title/date from a YouTube link (oEmbed).
- Always-on Fly machine (costs money); more storage (Fly volume, Cloudflare R2 or Raspberry Pi) — live disk was ~84% full.
- Bing Webmaster Tools (import from Google Search Console) — Robbie's task.
- Glenuig video title still says "DJ Sinner-G".
- Expired admin token during upload/replace shows an error instead of returning to login.
- Per-mix link previews (needs server-side meta tags).
