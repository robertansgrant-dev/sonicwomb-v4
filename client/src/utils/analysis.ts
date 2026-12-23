// BPM, key and energy from a short clip (a Deezer 30 s preview), worked out in the browser.
// A port of tools/relative-tracks/relative_tracks.py; the numbers below were tuned there:
//  - BPM: onset-strength autocorrelation, prefers tempos near 125 (13 of 14 known tracks right)
//  - Key: Temperley-Kostka-Payne profiles on chroma (a rough guide: check it by ear)
//  - Energy 1-10: loudness, tempo, brightness and kick punch (within one level ~80% of the time)

export const RATE = 22050;
export const NOTES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const MAJOR = [5.0, 2.0, 3.5, 2.0, 4.5, 4.0, 2.0, 4.5, 2.0, 3.5, 1.5, 4.0];
const MINOR = [5.0, 2.0, 3.5, 4.5, 2.0, 4.0, 2.0, 4.5, 3.5, 2.0, 1.5, 4.0];

export interface Analysis {
  bpm: number | null;
  bpmSure: boolean;
  key: string | null; // "Am", "F#"
  camelot: string | null; // "8A"
  keySure: boolean;
  energy: number | null; // 1-10
}

export function camelot(pitch: number, minor: boolean): string {
  // Am = 8A, C = 8B; each step round the wheel is a fifth
  return `${((7 * pitch + (minor ? 4 : 7)) % 12) + 1}${minor ? 'A' : 'B'}`;
}

// In-place radix-2 FFT
function fft(re: Float64Array, im: Float64Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti;
        re[a] += tr; im[a] += ti;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
}

// Magnitude spectrogram: frames x (size/2+1)
function spectrogram(x: Float32Array, size: number, hop: number): Float64Array[] {
  const frames = Math.max(0, 1 + Math.floor((x.length - size) / hop));
  const win = new Float64Array(size);
  for (let i = 0; i < size; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1));
  const out: Float64Array[] = [];
  const re = new Float64Array(size), im = new Float64Array(size);
  for (let f = 0; f < frames; f++) {
    const o = f * hop;
    for (let i = 0; i < size; i++) { re[i] = x[o + i] * win[i]; im[i] = 0; }
    fft(re, im);
    const mag = new Float64Array(size / 2 + 1);
    for (let i = 0; i <= size / 2; i++) mag[i] = Math.hypot(re[i], im[i]);
    out.push(mag);
  }
  return out;
}

function findBpm(spec: Float64Array[]): { bpm: number | null; sure: boolean } {
  const fps = RATE / 512;
  const logSpec = spec.map((m) => m.map((v) => Math.log1p(v * 10)));
  let flux = new Float64Array(Math.max(0, logSpec.length - 1));
  for (let f = 1; f < logSpec.length; f++) {
    let s = 0;
    for (let i = 0; i < logSpec[f].length; i++) s += Math.max(logSpec[f][i] - logSpec[f - 1][i], 0);
    flux[f - 1] = s;
  }
  // Remove slow loudness changes (16-frame moving average)
  const smooth = new Float64Array(flux.length);
  for (let i = 0; i < flux.length; i++) {
    let s = 0, n = 0;
    for (let j = i - 8; j < i + 8; j++) if (j >= 0 && j < flux.length) { s += flux[j]; n++; }
    smooth[i] = s / 16;
  }
  flux = flux.map((v, i) => Math.max(v - smooth[i], 0));
  const mean = flux.reduce((a, b) => a + b, 0) / (flux.length || 1);
  if (!flux.length || flux.every((v) => Math.abs(v - mean) < 1e-12)) return { bpm: null, sure: false };
  const maxLag = Math.min(flux.length - 1, Math.ceil((60 * fps) / 60) * 4 + 2);
  const ac = new Float64Array(maxLag + 1);
  for (let lag = 0; lag <= maxLag; lag++) {
    let s = 0;
    for (let i = 0; i + lag < flux.length; i++) s += flux[i] * flux[i + lag];
    ac[lag] = s;
  }
  const a0 = ac[0];
  for (let i = 0; i <= maxLag; i++) ac[i] /= a0;
  const strength = (bpm: number) => {
    // A real beat also lines up at 2x and 4x the period
    const lag = (60 * fps) / bpm;
    let total = 0;
    for (const [k, w] of [[1, 1], [2, 0.5], [4, 0.25]]) {
      const i = lag * k, lo = Math.floor(i);
      if (lo + 1 >= ac.length) break;
      total += w * (ac[lo] + (ac[lo + 1] - ac[lo]) * (i - lo));
    }
    return total;
  };
  let best = 0, bestScore = -Infinity, maxScore = -Infinity;
  for (let b = 60; b < 200; b += 0.1) {
    const s = strength(b);
    maxScore = Math.max(maxScore, s);
    // Beats at 3/4 or 2/3 of the tempo also line up; when it's close, prefer tempos near 125
    const prior = Math.exp(-0.5 * (Math.log2(b / 125) / 0.9) ** 2);
    if (s * prior > bestScore) { bestScore = s * prior; best = b; }
  }
  while (best < 85) best *= 2;
  while (best > 175) best /= 2;
  let fine = best, fineScore = -Infinity;
  for (let b = best - 1.5; b < best + 1.5; b += 0.02) {
    const s = strength(b);
    if (s > fineScore) { fineScore = s; fine = b; }
  }
  return { bpm: Math.round(fine * 10) / 10, sure: maxScore > 0.25 };
}

function findKey(x: Float32Array): { key: string | null; camelot: string | null; sure: boolean } {
  const size = 8192;
  const spec = spectrogram(x, size, 4096);
  const pcOf: number[] = [];
  for (let i = 0; i <= size / 2; i++) {
    const f = (i * RATE) / size;
    pcOf.push(f < 55 || f > 2000 ? -1 : (((Math.round(12 * Math.log2(f / 440) + 9)) % 12) + 12) % 12);
  }
  // Each frame's pitch-class energies, square-rooted, then summed over the clip
  const profile = new Float64Array(12);
  const frameChroma = new Float64Array(12);
  for (const frame of spec) {
    frameChroma.fill(0);
    for (let i = 0; i <= size / 2; i++) if (pcOf[i] >= 0) frameChroma[pcOf[i]] += frame[i];
    for (let pc = 0; pc < 12; pc++) profile[pc] += Math.sqrt(frameChroma[pc]);
  }
  if (profile.every((v) => v === 0)) return { key: null, camelot: null, sure: false };
  const corr = (a: ArrayLike<number>, b: number[]) => {
    const ma = Array.from(a).reduce((s, v) => s + v, 0) / 12, mb = b.reduce((s, v) => s + v, 0) / 12;
    let n = 0, da = 0, db = 0;
    for (let i = 0; i < 12; i++) { n += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2; }
    return n / Math.sqrt(da * db);
  };
  const scores: [number, number, boolean][] = [];
  for (let pc = 0; pc < 12; pc++) {
    for (const [minor, shape] of [[false, MAJOR], [true, MINOR]] as [boolean, number[]][]) {
      const rolled = shape.map((_, i) => shape[(i - pc + 12) % 12]);
      scores.push([corr(profile, rolled), pc, minor]);
    }
  }
  scores.sort((a, b) => b[0] - a[0]);
  const [score, pc, minor] = scores[0];
  return { key: NOTES[pc] + (minor ? 'm' : ''), camelot: camelot(pc, minor), sure: score > 0.6 && score - scores[1][0] > 0.03 };
}

const E_MEAN = [-12.04, 127.95, 6.291, 0.0635];
const E_SD = [5.494, 19.49, 0.59, 0.0197];
const E_W = [1.7395, 1.0054, 0.6959, 0.7384];
const E_BASE = 5.2917;

function findEnergy(x: Float32Array, spec: Float64Array[], bpm: number | null): number {
  let sq = 0;
  for (let i = 0; i < x.length; i++) sq += x[i] * x[i];
  const rms = 20 * Math.log10(Math.sqrt(sq / x.length) + 1e-9);
  const bins = spec[0]?.length ?? 0;
  const freq = (i: number) => (i * RATE) / 2048;
  let centroidSum = 0;
  const low: number[][] = [];
  for (const m of spec) {
    let p = 0, pf = 0;
    const l: number[] = [];
    for (let i = 0; i < bins; i++) {
      const pw = m[i] * m[i];
      p += pw; pf += pw * freq(i);
      if (freq(i) >= 40 && freq(i) < 150) l.push(Math.log1p(m[i] * 10));
    }
    centroidSum += pf / (p + 1e-12);
    low.push(l);
  }
  const centroid = centroidSum / (spec.length || 1);
  let rise = 0, level = 0;
  for (let f = 0; f < low.length; f++) {
    level += low[f].reduce((a, b) => a + b, 0);
    if (f > 0) for (let i = 0; i < low[f].length; i++) rise += Math.max(low[f][i] - low[f - 1][i], 0);
  }
  const kick = (rise / Math.max(low.length - 1, 1)) / (level / (low.length || 1) + 1e-9);
  const features = [rms, Math.min(Math.max(bpm || 0, 80), 180), Math.log(Math.max(centroid, 1)), kick];
  let e = E_BASE;
  for (let i = 0; i < 4; i++) e += ((features[i] - E_MEAN[i]) / E_SD[i]) * E_W[i];
  return Math.min(10, Math.max(1, Math.round(e)));
}

export function analyse(x: Float32Array): Analysis {
  if (x.length < RATE * 5) return { bpm: null, bpmSure: false, key: null, camelot: null, keySure: false, energy: null };
  const spec = spectrogram(x, 2048, 512);
  const { bpm, sure } = findBpm(spec);
  const k = findKey(x);
  return { bpm, bpmSure: sure, key: k.key, camelot: k.camelot, keySure: k.sure, energy: findEnergy(x, spec, bpm) };
}
