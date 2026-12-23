// Explore page helpers: Deezer suggestions (via our server), preview analysis in the browser,
// and how well two tracks mix.
import { RATE, type Analysis } from './analysis';

const BASE = import.meta.env.VITE_API_BASE ?? '/api';

export interface ExploreTrack {
  id: number;
  artist: string;
  artist_id: number;
  title: string;
  album: string;
  cover: string;
  link: string;
  related_to?: string[]; // for a mix: which of its tracks this one goes with
}

export interface TrackAnalysis extends Analysis {
  bpmAlt: number | null; // when Deezer's BPM and the preview's disagree, the other reading
  preview: string;
  failed?: string;
}

async function get<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE}/explore${path}`);
  const data = await res.json().catch(() => ({ error: `Server answered ${res.status}` }));
  if (!res.ok || data.error) throw new Error(data.error || `Server answered ${res.status}`);
  return data as T;
}

export const searchTracks = (q: string) => get<ExploreTrack[]>(`/search?q=${encodeURIComponent(q)}`);
export const relatedTracks = (id: number) => get<{ seed: ExploreTrack; suggestions: ExploreTrack[] }>(`/related/${id}`);
export const mixSuggestions = (id: number) =>
  get<{ mix: { id: number; title: string }; seeds: ExploreTrack[]; missing: string[]; suggestions: ExploreTrack[] }>(`/mix/${id}`);
const freshTrack = (id: number) => get<{ preview: string; bpm: number }>(`/track/${id}`);
// Preview links expire, so get a fresh one just before playing
export async function previewUrl(id: number): Promise<string> {
  return (await freshTrack(id)).preview;
}

// ---- Analysis: decode the preview here, analyse it in a worker; three at a time, remembered in this browser

const STORE = 'sw-explore-analysis';
const saved: Record<number, Omit<TrackAnalysis, 'preview'>> = (() => {
  try { return JSON.parse(localStorage.getItem(STORE) || '{}'); } catch { return {}; }
})();
function remember(id: number, a: TrackAnalysis) {
  const { preview: _p, ...rest } = a;
  saved[id] = rest;
  const ids = Object.keys(saved);
  if (ids.length > 1500) ids.slice(0, 300).forEach((k) => delete saved[Number(k)]);
  try { localStorage.setItem(STORE, JSON.stringify(saved)); } catch { /* storage full or blocked: fine */ }
}

let worker: Worker | null = null;
const workerWaits = new Map<number, (a: Analysis) => void>();
function runWorker(id: number, samples: Float32Array): Promise<Analysis> {
  if (!worker) {
    worker = new Worker(new URL('./analysisWorker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<{ id: number; result: Analysis }>) => {
      workerWaits.get(e.data.id)?.(e.data.result);
      workerWaits.delete(e.data.id);
    };
  }
  return new Promise((resolve) => {
    workerWaits.set(id, resolve);
    worker!.postMessage({ id, samples }, [samples.buffer]);
  });
}

async function decode(url: string): Promise<Float32Array> {
  const bytes = await (await fetch(url)).arrayBuffer();
  // Decoding in a 22,050 Hz context resamples to the rate the analysis expects
  const buffer = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(bytes);
  const out = new Float32Array(buffer.length);
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const ch = buffer.getChannelData(c);
    for (let i = 0; i < ch.length; i++) out[i] += ch[i] / buffer.numberOfChannels;
  }
  return out;
}

function foldBpm(bpm: number): number {
  if (bpm <= 0) return 0;
  while (bpm < 85) bpm *= 2;
  while (bpm > 175) bpm /= 2;
  return bpm;
}
const sameTempo = (a: number, b: number) => Math.min(...[1, 2, 0.5].map((f) => Math.abs((a * f) / b - 1))) < 0.03;

async function analyseNow(id: number): Promise<TrackAnalysis> {
  if (saved[id]) return { ...saved[id], preview: '' }; // ▶ fetches a fresh link anyway
  const fresh = await freshTrack(id);
  const empty = { bpm: null, bpmSure: false, key: null, camelot: null, keySure: false, energy: null, bpmAlt: null };
  if (!fresh.preview) return { ...empty, preview: '', failed: 'no preview' };
  const a = await runWorker(id, await decode(fresh.preview));
  const result: TrackAnalysis = { ...a, bpmAlt: null, preview: fresh.preview };
  // Deezer's BPM comes from the full track; where it and the preview disagree, show both
  const deezerBpm = foldBpm(fresh.bpm || 0);
  if (deezerBpm) {
    const agree = !a.bpm || sameTempo(a.bpm, deezerBpm);
    Object.assign(result, { bpm: Math.round(deezerBpm * 10) / 10, bpmSure: agree, bpmAlt: agree ? null : a.bpm });
  }
  remember(id, result);
  return result;
}

const queue: { id: number; done: (a: TrackAnalysis) => void }[] = [];
const pending = new Map<number, Promise<TrackAnalysis>>();
let running = 0;
function pump() {
  while (running < 3 && queue.length) {
    const job = queue.shift()!;
    running++;
    analyseNow(job.id)
      .catch((e: Error) => ({ bpm: null, bpmSure: false, key: null, camelot: null, keySure: false, energy: null, bpmAlt: null, preview: '', failed: e.message }))
      .then((a) => { running--; job.done(a); pump(); });
  }
}
export function analyseTrack(id: number): Promise<TrackAnalysis> {
  let p = pending.get(id);
  if (!p) {
    p = new Promise((done) => { queue.push({ id, done }); pump(); });
    pending.set(id, p);
  }
  return p;
}

// ---- Mixing

function camelotParts(c: string | null): [number, string] | null {
  const m = /^(\d+)([AB])$/.exec(c || '');
  return m ? [Number(m[1]), m[2]] : null;
}
function keysFit(a: string | null, b: string | null): boolean | null {
  const x = camelotParts(a), y = camelotParts(b);
  if (!x || !y) return null;
  if (x[1] === y[1]) { const d = Math.abs(x[0] - y[0]); return d === 0 || d === 1 || d === 11; }
  return x[0] === y[0];
}
function tempoGap(r: TrackAnalysis, ref: TrackAnalysis): number | null {
  // Either reading of an unsure tempo may be right; half or double time mixes too
  const as = [r.bpm, r.bpmAlt].filter((v): v is number => !!v), bs = [ref.bpm, ref.bpmAlt].filter((v): v is number => !!v);
  if (!as.length || !bs.length) return null;
  return Math.min(...as.flatMap((a) => bs.flatMap((b) => [1, 2, 0.5].map((f) => Math.abs((a * f) / b - 1))))) * 100;
}

export interface Verdict { tone: 'easy' | 'nudge' | 'clash' | 'unknown'; text: string; score: number }
export function mixVerdict(r?: TrackAnalysis, ref?: TrackAnalysis): Verdict {
  if (r?.failed) return { tone: 'unknown', text: 'no preview to analyse', score: 3.5 };
  if (ref?.failed) return { tone: 'unknown', text: 'nothing to compare with', score: 3 };
  if (!r || !ref) return { tone: 'unknown', text: 'analysing…', score: 3 };
  const k = keysFit(r.camelot, ref.camelot), t = tempoGap(r, ref);
  if (k === null || t === null) return { tone: 'unknown', text: 'not enough to compare', score: 3 };
  const d = r.energy && ref.energy ? r.energy - ref.energy : null;
  const e = d === null ? '' : d === 0 ? ' · same energy' : ` · energy ${d > 0 ? '+' : ''}${d}`;
  const ed = d === null ? 0 : Math.abs(d) / 10;
  if (!k) return { tone: 'clash', text: `key clash · ${t.toFixed(0)}% tempo${e}`, score: 4 + t / 100 };
  if (t <= 3) return { tone: 'easy', text: `mixes easily · ${t.toFixed(1)}% tempo${e}`, score: t / 100 + ed };
  if (t <= 8) return { tone: 'nudge', text: `in key · nudge tempo ${t.toFixed(0)}%${e}`, score: 1 + t / 100 + ed };
  return { tone: 'clash', text: `in key · ${t.toFixed(0)}% tempo apart${e}`, score: 2 + t / 100 };
}
export function energyNear(r?: TrackAnalysis, ref?: TrackAnalysis): boolean {
  return !r?.energy || !ref?.energy || Math.abs(r.energy - ref.energy) <= 1;
}

// ---- Hear the key: a soft chord (root, octave, third, fifth) in the detected key

let drone: { ctx: AudioContext; gain: GainNode } | null = null;
export function stopDrone() {
  if (!drone) return;
  const { ctx, gain } = drone;
  gain.gain.setTargetAtTime(0, ctx.currentTime, 0.15);
  setTimeout(() => ctx.close(), 800);
  drone = null;
}
export function playDrone(key: string) {
  stopDrone();
  const m = /^([A-G][#b]?)(m?)$/.exec(key);
  if (!m) return;
  const root = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'].indexOf(m[1]);
  const minor = m[2] === 'm';
  const ctx = new AudioContext();
  const gain = ctx.createGain();
  gain.gain.value = 0;
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 1400;
  filter.connect(gain).connect(ctx.destination);
  const parts: [number, OscillatorType, number][] = [[0, 'sine', 1], [12, 'triangle', 0.5], [12 + (minor ? 3 : 4), 'triangle', 0.45], [19, 'triangle', 0.4], [24, 'sine', 0.25]];
  for (const [semi, type, level] of parts) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type;
    o.frequency.value = 440 * Math.pow(2, (48 + root + semi - 69) / 12);
    g.gain.value = level;
    o.connect(g).connect(filter);
    o.start();
  }
  gain.gain.setTargetAtTime(0.07, ctx.currentTime, 0.3);
  drone = { ctx, gain };
}
