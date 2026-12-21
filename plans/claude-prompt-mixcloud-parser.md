# Claude Code Prompt — Update Tracklist Parser for Mixcloud Format

Copy everything below the line into Claude Code.

---

## Task: Update Tracklist Parser to Handle Mixcloud Dashboard Copy Format

### Context

Sonicwomb is a monorepo: `client/` (React 18 + TypeScript + Vite + Tailwind) and `server/` (Node.js + Express + better-sqlite3). Read `CLAUDE.md` first for architecture, conventions, and deployment.

Currently, the tracklist parser in `client/src/utils/tracklist.ts` and `server/db/tracklist.js` handles two formats:
1.  `01. Artist - Track` (one track per line)
2.  `1 / Artist / Track` blocks (number, artist and title on separate lines)

The user wants to add support for a third format, which is copied directly from the Mixcloud dashboard:
```
1
Fucked Up Intro
Tosca
2
Close
Acid Pauli
...
```
This format consists of blocks of three lines: `Number`, `Title`, `Artist`.

### Requirements

**1. Update `client/src/utils/tracklist.ts`**
- Modify the `parseTracklist` function.
- The current logic groups lines into blocks based on the track number. This logic is sound and should be kept.
- Inside the block processing loop, we need to handle the case where a block has multiple parts (specifically 2 parts for the Mixcloud format).
- The current code assumes `parts[0]` is the artist and `parts.slice(1)` is the title.
- For the Mixcloud format, `parts[0]` is the title and `parts[1]` is the artist.
- Change the `else` block (where `parts.length > 1`) to swap the artist and title mapping.

**2. Update `server/db/tracklist.js`**
- Apply the exact same logic change to the server-side parser to ensure consistency.
- Modify the `parseTracklist` function.
- Change the `else` block (where `parts.length > 1`) to swap the artist and title mapping.

### Constraints
- Follow the existing coding conventions in `CLAUDE.md` (TypeScript strict, Tailwind utility classes, no new dependencies).
- Do not drop or rename the legacy `tracklist` column; do not change the public API response shape in a breaking way.
- The one-time legacy parse migration must be idempotent — running the server twice must not duplicate rows.

### Done when
- Pasting the Mixcloud format into the "Paste a list" box in the admin panel correctly populates the tracklist with Artist and Title in the correct fields.
- The existing formats (`01. Artist - Track` and `1 / Artist / Track`) continue to work as expected.
- `npm run build` succeeds in both `client/` and `server/`.
