# Claude Code Prompt — Structured Tracklist (Option A)

Copy everything below the line into Claude Code.

---

## Task: Replace the free-form tracklist textarea with structured Artist | Track rows

### Context

Sonicwomb is a monorepo: `client/` (React 18 + TypeScript + Vite + Tailwind) and `server/` (Node.js + Express + better-sqlite3). Read `CLAUDE.md` first for architecture, conventions, and deployment.

Currently the tracklist is a single opaque free-form string:
- Edited via a plain textarea in `client/src/components/EditMixModal.tsx` (only rendered when `kind === 'mix'`), placeholder convention `01. Artist - Track`
- Sent as `tracklist.trim() || undefined` and stored as `tracklist?.trim() || null` in both `server/routes/upload.js` (POST /api/mixes) and `server/routes/mixes.js` (PATCH /api/mixes/:id)
- Stored in the `tracklist TEXT` column of the `mixes` table (`server/db/database.js`)
- Never displayed anywhere — `client/src/components/MixCard.tsx` does not render it

This causes data-entry errors (e.g. a mix title typed into the tracklist field). We want structured rows: each track has a separate **artist** and **title**, with position ordering.

### Requirements

**1. Database — `server/db/database.js`**
- Add a new table using the existing safe startup-migration idiom (`CREATE TABLE IF NOT EXISTS`):
  ```sql
  CREATE TABLE IF NOT EXISTS tracklist_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    mix_id INTEGER NOT NULL REFERENCES mixes(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    artist TEXT,
    title TEXT NOT NULL
  );
  ```
- One-time data migration: for every `mixes` row with a non-null `tracklist` string and no existing `tracklist_items`, parse lines matching the `01. Artist - Track` convention (strip leading numbering like `01.` / `1.`, split on the first ` - ` into artist/title; lines without a dash go entirely into `title`) and insert them as rows. Do this migration exactly once (guard it, e.g. with a `settings` key or by checking whether any tracklist_items exist for that mix).
- Keep the legacy `tracklist` column in place (do not drop it) so nothing else breaks.

**2. Server — `server/routes/mixes.js`**
- `GET /api/mixes`: include each mix's tracklist items. Preferred approach: a single query `SELECT * FROM tracklist_items ORDER BY mix_id, position` and attach as a `tracklist_items` array on each mix object (avoid N+1 queries).
- New authed route `PUT /api/mixes/:id/tracklist` that replaces the full tracklist for a mix in one transaction: body is `{ items: [{ artist, title }, ...] }`. Delete existing rows for the mix and re-insert with positions 0..n-1. Validate: reject if any item has an empty title; cap at a sane limit (e.g. 200 items).
- `DELETE /api/mixes/:id` must clean up tracklist_items (FK cascade should handle it — verify `PRAGMA foreign_keys = ON` is set, which it is).
- Update `server/routes/mixes.test.js` if it exists and covers these routes; add tests for the new PUT route following the existing test style.

**3. Client types — `client/src/types.ts`**
- Add:
  ```ts
  export interface TracklistItem {
    id?: number;
    position: number;
    artist: string | null;
    title: string;
  }
  ```
- Add `tracklist_items?: TracklistItem[]` to the `Mix` interface.

**4. Client API — `client/src/utils/api.ts`**
- Add `saveTracklist(id: number, items: { artist: string | null; title: string }[]): Promise<void>` calling the new PUT route with `authHeaders()`.

**5. Editor — `client/src/components/EditMixModal.tsx`**
- Replace the free-form textarea (currently only shown for `kind === 'mix'`) with a structured row editor:
  - Each row: two inputs side by side — Artist (optional) and Track title (required), plus a remove (×) button.
  - "Add track" button appends an empty row; rows are ordered, with up/down move buttons or drag handles (keep it simple — up/down buttons are fine).
  - Initialise rows from `mix.tracklist_items` if present, else parse the legacy `mix.tracklist` string client-side using the same parsing rules as the server migration (so old data displays correctly even before the server migration runs).
  - On save: call `saveTracklist(mix.id, items)` after the existing `updateMix` succeeds. Only send items where title is non-empty after trim.
  - Keep the editor available for `kind === 'mix'` only (same condition as today).

**6. Display — `client/src/components/MixCard.tsx`**
- Render the tracklist in a collapsed-by-default disclosure on the card: a small toggle like "Tracklist (12)" that expands to a numbered list of `Artist — Title` rows (omit the artist part when null). Style consistently with the existing glass/card Tailwind styling; keep the collapsed state compact so the grid layout is unaffected.
- Stop rendering the raw `mix.tracklist` string anywhere if it appears (it currently doesn't — verify).

### Constraints
- Follow the existing coding conventions in `CLAUDE.md` (TypeScript strict, Tailwind utility classes, no new dependencies).
- Do not drop or rename the legacy `tracklist` column; do not change the public API response shape in a breaking way (adding `tracklist_items` is additive).
- All mutating routes must use the existing JWT auth middleware.
- The one-time legacy parse migration must be idempotent — running the server twice must not duplicate rows.

### Done when
- Existing mixes with legacy tracklist text show their tracks as structured rows in the edit modal after one server start.
- Admin can edit tracks as Artist | Title rows, reorder, add/remove, and the changes persist after reload.
- Visitors can expand "Tracklist (n)" on a mix card and see the numbered list.
- `server/routes/mixes.test.js` passes (extended with the new route tests).
- `npm run build` succeeds in both `client/` and `server/`.