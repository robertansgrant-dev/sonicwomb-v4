# Plan: Single-Column, Collapsible Mix/Track Panels

## Goal

Replace the multi-column grid of mix cards with a single stacked column of full-width panels on all screen sizes. Panels should be **collapsible and compressable on demand** so a visitor can scan the library quickly or expand a card for detail.

## Current State

- [`MixGrid.tsx`](../client/src/components/MixGrid.tsx) renders `grid-cols-1 sm:grid-cols-2 lg:grid-cols-3` (single column only when `singleColumn` prop is set, used by Landing page).
- [`MixCard.tsx`](../client/src/components/MixCard.tsx) is a square-ish card: title, meta row, genre/duration row, collapsible tracklist, admin file info, play row.
- Used on three pages: Landing (featured), Library, Admin.

## Design

### 1. Grid → single column (MixGrid.tsx)

- Change the grid wrapper to always `grid-cols-1` (keep `gap-4`, or tighten to `gap-3`).
- Keep the `singleColumn` prop accepted for backwards compatibility but it becomes a no-op (or remove it and its usages in Landing.tsx).
- Add a max-width container so cards don't stretch edge-to-edge on wide desktops: `max-w-3xl mx-auto` (or similar — tune visually).

### 2. Collapsible / compressable cards (MixCard.tsx)

Each card gets two collapse states, both user-controlled:

- **Compressed (default)**: one compact row — play button, title, genre chip, duration, date, play count. This is the "scan the library" mode.
- **Expanded**: full detail — meta row (event, label, BPM, key), tracklist, admin file info, share/edit/delete controls.

Mechanics:
- Clicking the card body toggles expand/collapse (replacing the current "click = play" behaviour — playback moves to an explicit ▶ button in the compressed row).
- A chevron (▾/▴) indicates state.
- Tracklist keeps its existing nested toggle inside the expanded card (collapsed by default).
- Persist expanded state per mix in `localStorage` (optional, nice-to-have).

### 3. Page-level effects

- **Landing.tsx**: featured grid becomes single column automatically; verify the HeartText hero still looks right above it.
- **Library.tsx**: filters (genre/search) unchanged; verify drag-reorder still works in Admin (drag targets are full-width rows now — should be simpler).
- **Admin.tsx**: admin controls (Edit/Delete/Feature/Online) live in the expanded card; verify the edit modal width on phones is unaffected.

### 4. Verification

- `npm run build` passes.
- Localhost check (`npm run dev`): Library, Landing, Admin at desktop width.
- Phone check (390×844 puppeteer script, `localStorage sw_no_track=1`): compressed scan mode, expand a card, open tracklist, play a mix.
- Deploy only when Robbie says "push".

## Open Questions for Robbie

1. **Playback trigger**: currently clicking a card plays the mix. In the new design, clicking the card expands it — playback moves to an explicit ▶ button. OK?
2. **Default state**: all cards compressed by default, or the currently-playing card auto-expanded?
3. **Desktop width cap**: ~768px (`max-w-3xl`) centred, or full width?

## Files Touched

- `client/src/components/MixGrid.tsx` — grid classes
- `client/src/components/MixCard.tsx` — collapse/expand logic, compressed row layout
- `client/src/pages/Landing.tsx` — remove/keep `singleColumn` prop usage
- Possibly `client/src/index.css` — only if a small animation helper is needed