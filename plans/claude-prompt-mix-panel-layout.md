# Claude Code Prompt — Single-Column, Collapsible Mix Panels

Copy everything below the line into Claude Code.

---

## Task: Replace the multi-column mix grid with a single stacked column of collapsible, compressable panels

### Context

Sonicwomb is a monorepo: `client/` (React 18 + TypeScript + Vite + Tailwind) and `server/` (Node.js + Express + better-sqlite3). Read `CLAUDE.md` first for architecture, conventions, and deployment.

Current layout:
- `client/src/components/MixGrid.tsx` renders `grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4` (single column only when the `singleColumn` prop is set — used by the Landing page featured grid).
- `client/src/components/MixCard.tsx` is a square-ish card: title, meta row (event, label, BPM, key), genre chip + duration, collapsible tracklist (toggle button, collapsed by default), admin file info, play row. Clicking the card body plays the mix.
- MixGrid is used on three pages: `client/src/pages/Landing.tsx` (featured, `singleColumn`), `client/src/pages/Library.tsx`, `client/src/pages/Admin.tsx`.

Robbie's direction: the current shape is problematic. He wants **longer, thinner panels stacked in a single column on all screen sizes** — this works well on phones too. Cards should be **collapsible and compressable on demand**. On desktop the column must be capped at a comfortable reading width (~700–800px, centred) — cards must never stretch edge-to-edge on wide screens.

### Requirements

**1. Grid — `client/src/components/MixGrid.tsx`**
- Change the grid wrapper to always render a single column: `grid grid-cols-1 gap-4` (tighten to `gap-3` if it looks better).
- Wrap the grid in a centred max-width container so the column is ~700–800px wide on desktop: e.g. `max-w-3xl mx-auto` (Tailwind `max-w-3xl` = 768px — use it, or a custom value in the 700–800px range if you prefer).
- Keep the `singleColumn` prop in the signature for backwards compatibility but make it a no-op (all layouts are single column now). Remove its usages in `client/src/pages/Landing.tsx` if trivial; otherwise leave the prop accepted and unused.
- Do not change any data fetching, filtering, or drag-reorder logic.

**2. Card — `client/src/components/MixCard.tsx`**
Restructure the card into two collapse states, both user-controlled:

- **Compressed (default state):** one compact horizontal row containing:
  - An explicit ▶ play button (this is now the only way to start playback — see behaviour change below)
  - Mix title (truncate with `truncate` if long)
  - Genre chip (reuse existing `GenreSelect` display styling if it has a read-only mode; otherwise a small styled span)
  - Duration (formatted as now)
  - Date and play count (compact, muted text — may hide on very narrow screens if needed)
  - A chevron (▾ collapsed / ▴ expanded) indicating state
- **Expanded state:** the compressed row stays at the top, and below it renders the full detail: meta row (event, label, BPM, key), the tracklist section (keep the existing nested "Tracklist (n) ▾" toggle, collapsed by default), admin file info, and the admin/share/edit/delete controls.

Mechanics:
- Clicking the card body (anywhere except the ▶ button, links, or admin controls — use `e.stopPropagation()` on those) toggles expand/collapse.
- **Behaviour change:** clicking the card no longer plays the mix. Playback moves to the explicit ▶ button. This is intentional (Spotify/Apple Music pattern) — do not keep click-to-play on the card body.
- The ▶ button must still call the existing play logic and update the currently-playing state exactly as before (the `isPlaying`/`currentMixId` wiring in the parent pages must keep working — check how `MixGrid` passes play callbacks to `MixCard` and preserve it).
- Keyboard accessible: the toggle should be a `<button>` or have `role="button"` + `tabIndex` + Enter/Space handling, matching the existing accessibility style in the file.
- Optional nice-to-have: persist per-mix expanded state in `localStorage` (key e.g. `sw_expanded_mix_<id>`). Only do this if it stays simple.

**3. Pages — verify, don't redesign**
- `client/src/pages/Landing.tsx`: featured grid becomes single column automatically. Verify the HeartText hero above it still looks right.
- `client/src/pages/Library.tsx`: genre filter and search unchanged. Verify the grid renders correctly with the new wrapper.
- `client/src/pages/Admin.tsx`: admin controls now live inside the expanded card. Verify drag-reorder still works (drag targets are full-width rows now) and the edit modal is unaffected.
- Do not change any page-level logic beyond removing/keeping the `singleColumn` prop usage.

**4. Styling constraints**
- Tailwind only — no new CSS files, no inline styles unless the file already uses them.
- Match the existing dark theme palette and spacing conventions in `MixCard.tsx`.
- The compressed row must fit comfortably on a 390px-wide phone without horizontal overflow.

### Verification (do all of these)

1. `cd client && npm run build` — must pass with no TypeScript errors.
2. `npm run dev` locally and check Library, Landing, Admin at desktop width (~1280px): single centred column, ~768px wide, cards compress/expand correctly, ▶ plays, tracklist toggle works inside expanded cards.
3. Phone check at 390×844 (use the puppeteer script pattern from `CLAUDE.md` if available, or Chrome DevTools device emulation): compressed scan mode fits, expanding a card doesn't overflow horizontally, ▶ plays audio.
4. Do NOT deploy. Robbie will say "push" when he wants to deploy.

### Out of scope

- No server changes.
- No changes to the tracklist data model or editor.
- No changes to the waveform player or audio logic beyond preserving existing play wiring.