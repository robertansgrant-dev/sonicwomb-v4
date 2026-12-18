// Accepts a BPM from a form field; returns a whole number 1–999 or null
function parseBpm(value) {
  const n = Math.round(Number(value));
  return Number.isFinite(n) && n > 0 && n < 1000 ? n : null;
}

module.exports = { parseBpm };
