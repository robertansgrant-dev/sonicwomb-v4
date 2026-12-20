// A tracklist row while it is being edited (both fields free text)
export interface TrackRow {
  artist: string;
  title: string;
}

// Turns pasted tracklist text into rows. Handles both
//   "01. Artist - Track" (one track per line) and
//   "1 / Artist / Track" blocks (number, artist and title on separate lines, as copied from Mixcloud etc).
// A new block starts at a line beginning with the next expected track number; timestamps (8:58) are dropped.
// Kept in step with server/db/tracklist.js.
export function parseTracklist(text: string): TrackRow[] {
  // Tabs (cells copied from a table) count as line breaks
  const lines = text.split(/\r?\n|\t/).map((l) => l.trim()).filter(Boolean);
  const blocks: string[][] = [];
  let current: string[] | null = null;
  for (const line of lines) {
    const m = line.match(/^(\d{1,3})[.)]?(?:\s+(.*))?$/);
    if (m && Number(m[1]) === blocks.length + 1) {
      current = m[2] ? [m[2].trim()] : [];
      blocks.push(current);
    } else if (current) {
      current.push(line);
    } else {
      blocks.push([line]); // unnumbered list: one track per line
    }
  }
  const rows: TrackRow[] = [];
  for (const block of blocks) {
    const parts = block.filter((p) => !/^\d{1,2}:\d{2}(:\d{2})?$/.test(p));
    if (!parts.length) continue;
    if (parts.length === 1) {
      const dash = parts[0].search(/ [-–—] /);
      if (dash > 0) rows.push({ artist: parts[0].slice(0, dash).trim(), title: parts[0].slice(dash + 3).trim() });
      else rows.push({ artist: '', title: parts[0] });
    } else {
      rows.push({ artist: parts[0], title: parts.slice(1).join(' ') });
    }
  }
  return rows.filter((r) => r.title);
}

// Rows ready to send: blank-title rows dropped, empty artist sent as null
export function cleanRows(rows: TrackRow[]): { artist: string | null; title: string }[] {
  return rows
    .filter((r) => r.title.trim())
    .map((r) => ({ artist: r.artist.trim() || null, title: r.title.trim() }));
}
