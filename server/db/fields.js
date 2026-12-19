// Accepts a BPM from a form field; returns a whole number 1–999 or null
function parseBpm(value) {
  const n = Math.round(Number(value));
  return Number.isFinite(n) && n > 0 && n < 1000 ? n : null;
}

// Accepts a YouTube URL (watch, youtu.be, embed, live, shorts) or a bare video id.
// Returns the 11-character video id, '' to clear, or undefined if the value isn't recognisable.
function parseYouTubeId(value) {
  if (value == null) return undefined;
  const text = String(value).trim();
  if (!text) return '';
  if (/^[A-Za-z0-9_-]{11}$/.test(text)) return text;
  const match = text.match(/(?:youtu\.be\/|[?&]v=|\/(?:embed|live|shorts|v)\/)([A-Za-z0-9_-]{11})/);
  return match ? match[1] : undefined;
}

module.exports = { parseBpm, parseYouTubeId };
