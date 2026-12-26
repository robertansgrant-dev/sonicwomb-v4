// A 3D cloud of tracks you can spin (drag), zoom (scroll) and move (right-drag), used by the Cloud page
// on the site and the Cloud tab of the Relative Tracks PC app (bundled with `npm run build:cloud`).
// Where a track sits means something for mixing:
//  - round the circle: its key, in Camelot wheel order, so keys that mix are next to each other
//  - out from the centre: its BPM (slow in the middle, fast outside)
//  - height: its energy, E1 at the bottom to E10 at the top (colour too)
// Clicking a dot selects it and draws lines to the tracks that mix easily with it. Buttons in the corner
// snap the view to straight above, square on from the side or angled, and turn it one Camelot segment at a time.
// setPath() draws a numbered dotted trail through a playlist being built; tracks on it go to the back of the matches.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';

export interface CloudTrack {
  id: string | number;
  artist: string;
  title: string;
  bpm: number | null;
  bpmAlt?: number | null;
  camelot: string | null;
  key?: string | null;
  energy: number | null;
  big?: boolean; // drawn larger (e.g. the tracks in a mix, among suggestions)
  genre?: string | null; // for 'Colour by genre'
  rating?: number | null; // 0–5 stars, for 'Size by stars'
  added?: number | null; // when it came into the collection (any time unit), for 'New tracks glow'
  played?: boolean; // already listened to, for 'Played as rings'
  source?: 'mine' | 'deezer' | 'want' | 'loved' | 'mix'; // for 'Shape by source'
  tags?: string[]; // what it sounds like (e.g. rekordbox My Tags: genre, components): sharing them ranks a match higher
}

/** The extra ways of drawing the cloud, each a tick box under 'Show ▾' (remembered). */
export interface CloudLooks {
  genreColour: boolean; starSize: boolean; newGlow: boolean; playedRings: boolean; sourceShape: boolean; bpmPulse: boolean;
  flat: boolean; map: boolean; drift: boolean; history: boolean; creativeKeys: boolean; hideGrid: boolean;
}
const LOOKS_KEY = 'cloud-looks';
const NO_LOOKS: CloudLooks = { genreColour: false, starSize: false, newGlow: false, playedRings: false, sourceShape: false, bpmPulse: false, flat: false, map: false, drift: false, history: false, creativeKeys: false, hideGrid: false };
function loadLooks(): CloudLooks {
  try { return { ...NO_LOOKS, ...JSON.parse(localStorage.getItem(LOOKS_KEY) || '{}') }; } catch { return { ...NO_LOOKS }; }
}
// Distinct colours for the most common genres (the rest grey)
export const GENRE_COLOURS = ['#f472b6', '#22d3ee', '#facc15', '#4ade80', '#a78bfa', '#fb923c', '#f87171', '#2dd4bf', '#60a5fa', '#e879f9', '#a3e635', '#fcd34d'];
const OTHER_GENRE = '#6b7280';
// Key colours for the BPM × energy map: round the colour wheel by Camelot number, B a little lighter
function keyColour(camelot: string | null, c: THREE.Color) {
  const k = parts(camelot);
  if (!k) return c.set('#6b7280');
  return c.setHSL((k[0] - 1) / 12, 0.75, k[1] ? 0.68 : 0.55);
}
// The traditional key for a Camelot code: 1A = A♭ minor … 12B = E major
const MINOR_KEYS = ['A♭m', 'E♭m', 'B♭m', 'Fm', 'Cm', 'Gm', 'Dm', 'Am', 'Em', 'Bm', 'F♯m', 'D♭m'];
const MAJOR_KEYS = ['B', 'F♯', 'D♭', 'A♭', 'E♭', 'B♭', 'F', 'C', 'G', 'D', 'A', 'E'];
export function traditionalKey(n: number, major: boolean): string {
  return (major ? MAJOR_KEYS : MINOR_KEYS)[(((n - 1) % 12) + 12) % 12];
}
const MAP_W = 13; // half the map's width (BPM 85 at -MAP_W, 175 at +MAP_W)
// Where a track sits in the BPM × energy map: BPM across, energy up, a little depth by key so equal ones don't stack
function mapPlace(t: CloudTrack): THREE.Vector3 | null {
  const k = parts(t.camelot);
  if (!k || !t.bpm) return null;
  const x = -MAP_W + ((foldBpm(t.bpm) - BPM_LOW) / (BPM_HIGH - BPM_LOW)) * MAP_W * 2 + jitter(t.id, 2) * 0.2;
  const y = ((t.energy ?? 5.5) - 5.5) * 1.35 + jitter(t.id, 3) * 0.4;
  const z = ((k[0] - 1 + (k[1] ? 0.5 : 0)) / 12 - 0.5) * 5 + jitter(t.id, 1) * 0.15;
  return new THREE.Vector3(x, y, z);
}

// tone: easy = in key + close tempo, nudge = in key + tempo nudge, creative = a bolder key change (Show ▾ ▸ Creative key changes)
// move: for creative ones, what the key change is (e.g. '+2 energy boost'); used: already on the trail
export interface CloudMatch { track: CloudTrack; tone: 'easy' | 'nudge' | 'creative'; tempo: number; used?: boolean; move?: string; shared?: string[]; like?: number }

/** Tags two tracks share, and how alike that makes them (0–1: shared ÷ √(tags of one × tags of the other)). */
export function tagLikeness(a: CloudTrack, b: CloudTrack): { shared: string[]; like: number } {
  if (!a.tags?.length || !b.tags?.length) return { shared: [], like: 0 };
  const other = new Set(b.tags.map((x) => x.toLowerCase()));
  const shared = a.tags.filter((x) => other.has(x.toLowerCase()));
  return { shared, like: shared.length / Math.sqrt(a.tags.length * b.tags.length) };
}
// How much sharing tags counts when ordering matches: all tags shared outweighs about 3% of tempo plus 1 energy step
const TAG_WEIGHT = 2;
export const CREATIVE_COLOUR = '#fb7185';

export type CloudView = 'top' | 'side' | 'angle';

export const ENERGY_COLOURS = ['#9ca3af', '#64748b', '#38bdf8', '#22d3ee', '#2dd4bf', '#4ade80', '#a3e635', '#facc15', '#fb923c', '#f87171', '#f472b6'];

const BPM_LOW = 85, BPM_HIGH = 175;
const R_IN = 3, R_OUT = 12;
const FLOOR = -7.6;
const CENTRE = new THREE.Vector3(0, -2.5, 0); // a little below the middle, so the key wheel on the floor fits in view

function parts(c: string | null | undefined): [number, boolean] | null {
  const m = /^(\d{1,2})([AB])$/.exec(c || '');
  return m ? [Number(m[1]), m[2] === 'B'] : null;
}
function foldBpm(b: number): number {
  while (b < BPM_LOW) b *= 2;
  while (b > BPM_HIGH) b /= 2;
  return b;
}
function keysFit(a: string | null, b: string | null): boolean {
  const x = parts(a), y = parts(b);
  if (!x || !y) return false;
  if (x[1] === y[1]) { const d = Math.abs(x[0] - y[0]); return d === 0 || d === 1 || d === 11; }
  return x[0] === y[0];
}
/** Key changes beyond the neighbouring ones that DJs use on purpose (null when none fits):
 * ±2 round the wheel (a whole tone up / down), +7 / -7 (a semitone up / down), the diagonal
 * (8A → 9B, 8B → 7A), and the same root note swapping major and minor (8B C → 5A Cm, 5A → 8B). */
export function creativeMove(a: string | null, b: string | null): string | null {
  const x = parts(a), y = parts(b);
  if (!x || !y || keysFit(a, b)) return null;
  const step = (((y[0] - x[0]) % 12) + 12) % 12; // how far clockwise
  if (x[1] === y[1]) {
    if (step === 2) return '+2 energy boost';
    if (step === 10) return '−2 calmer';
    if (step === 7) return '+7 semitone up';
    if (step === 5) return '−7 semitone down';
    return null;
  }
  if (!x[1] && step === 1) return 'diagonal (minor → major)'; // e.g. 8A Am → 9B G
  if (x[1] && step === 11) return 'diagonal (major → minor)'; // e.g. 8B C → 7A Dm
  if (!x[1] && step === 3) return 'same root, minor → major'; // 5A Cm → 8B C
  if (x[1] && step === 9) return 'same root, major → minor'; // 8B C → 5A Cm
  return null;
}
// Smallest tempo gap in %, counting either reading of an unsure tempo and half / double time
function tempoGap(a: CloudTrack, b: CloudTrack): number {
  const as = [a.bpm, a.bpmAlt].filter((v): v is number => !!v), bs = [b.bpm, b.bpmAlt].filter((v): v is number => !!v);
  let best = Infinity;
  for (const x of as) for (const y of bs) for (const f of [1, 2, 0.5]) best = Math.min(best, Math.abs((x * f) / y - 1));
  return best * 100;
}
// The same small random nudge for a track every time, so dots on the same key/BPM/energy don't sit on top of each other
function jitter(id: string | number, salt: number): number {
  let h = 2166136261 ^ salt;
  for (const ch of String(id)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return ((h >>> 0) / 4294967295) * 2 - 1;
}

export function placeOf(t: CloudTrack): THREE.Vector3 | null {
  const k = parts(t.camelot);
  if (!k || !t.bpm) return null;
  // Am = 8A sits at the top of the wheel; B is a quarter step clockwise of its A, so 8A, 8B, 9A… run round in order
  const step = k[0] - 1 + (k[1] ? 0.25 : -0.25) + jitter(t.id, 1) * 0.12;
  const angle = (step / 12) * Math.PI * 2;
  const r = R_IN + ((foldBpm(t.bpm) - BPM_LOW) / (BPM_HIGH - BPM_LOW)) * (R_OUT - R_IN) + jitter(t.id, 2) * 0.22;
  const y = ((t.energy ?? 5.5) - 5.5) * 1.35 + jitter(t.id, 3) * 0.4;
  return new THREE.Vector3(Math.sin(angle) * r, y, -Math.cos(angle) * r);
}

function label(text: string, colour: string, height = 0.7, onTop = false, backed = false): THREE.Sprite {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d')!;
  // Drawn at twice the size, so labels stay sharp close up
  const font = 'bold 88px Arimo, Helvetica, Arial, sans-serif';
  ctx.font = font;
  canvas.width = Math.ceil(ctx.measureText(text).width) + 32;
  canvas.height = 120;
  ctx.font = font;
  if (backed) {
    // A dark pill behind the text, so it reads over bright dots of the same colour
    ctx.fillStyle = 'rgba(4,6,16,0.72)';
    ctx.beginPath();
    ctx.roundRect(4, 8, canvas.width - 8, canvas.height - 12, 24);
    ctx.fill();
  }
  ctx.fillStyle = colour;
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0,0,0,0.9)';
  ctx.shadowBlur = 16;
  ctx.fillText(text, 16, 62);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false, depthTest: !onTop }));
  sprite.scale.set((canvas.width / canvas.height) * height, height, 1);
  if (onTop) sprite.renderOrder = 9;
  return sprite;
}

// Removes and frees everything in a group (labels, trail)
function clearGroup(group: THREE.Group) {
  for (const o of [...group.children]) {
    group.remove(o);
    const m = o as THREE.Line | THREE.Sprite;
    m.geometry?.dispose();
    const mat = m.material as THREE.SpriteMaterial;
    mat.map?.dispose();
    mat.dispose();
  }
}

const LABELS_KEY = 'cloud-labels';
function loadLabels(): boolean {
  try { return localStorage.getItem(LABELS_KEY) === '1'; } catch { return false; }
}
const LINKED_KEY = 'cloud-only-linked';
function loadLinked(): boolean {
  try { return localStorage.getItem(LINKED_KEY) === '1'; } catch { return false; }
}

/** How hard the beat is hitting right now (0–1), from the bass of what `audio` is playing; the playing track's dot
 * swells with it (TrackCloud.setBeat). The Web Audio graph is only made once the browser lets it run (after a click),
 * because a suspended one would silence the element. Cross-site audio needs CORS (audio.crossOrigin = 'anonymous'). */
const meters = new WeakMap<HTMLMediaElement, () => number>();
export function beatMeter(audio: HTMLMediaElement): () => number {
  // One per element: an element can only be wired into Web Audio once (React's double start in dev would make two)
  const had = meters.get(audio);
  if (had) return had;
  let ctx: AudioContext | null = null, an: AnalyserNode | null = null, bins: Uint8Array<ArrayBuffer> | null = null, hooking = false;
  let avg = -1, env = 0, last = 0;
  const hook = async () => {
    if (an) { if (ctx!.state !== 'running') ctx!.resume().catch(() => {}); return; }
    if (hooking) return;
    hooking = true;
    try {
      const c = ctx ?? (ctx = new AudioContext());
      if (c.state !== 'running') await c.resume().catch(() => {});
      if (c.state !== 'running') return; // not allowed yet: tried again on the next play
      const src = c.createMediaElementSource(audio);
      const a = c.createAnalyser();
      a.fftSize = 1024;
      a.smoothingTimeConstant = 0.5;
      src.connect(c.destination);
      src.connect(a);
      bins = new Uint8Array(a.frequencyBinCount);
      an = a;
    } catch { /* no beat: the dot just doesn't pulse */ } finally { hooking = false; }
  };
  audio.addEventListener('play', hook);
  if (!audio.paused) hook();
  const meter = () => {
    if (!an || !ctx || audio.paused) return (env *= 0.9);
    an.getByteFrequencyData(bins!);
    // The kick drum's band (about 45–140 Hz), against its own recent average, so a hit stands out at any volume
    const hz = ctx.sampleRate / an.fftSize, top = Math.max(2, Math.round(140 / hz));
    let sum = 0;
    for (let i = 1; i <= top; i++) sum += bins![i];
    const level = sum / top / 255;
    // Timed in seconds, so it acts the same however fast the page draws: the average follows over ~0.6 s,
    // a hit fades over ~0.15 s
    const now = performance.now(), dt = last ? Math.min(0.25, (now - last) / 1000) : 0.016;
    last = now;
    if (avg < 0) avg = level;
    avg += (level - avg) * (1 - Math.exp(-dt / 0.6));
    env = Math.max(Math.min(1, Math.max(0, (level - avg) * 5)), env * Math.exp(-dt / 0.15));
    return env;
  };
  meters.set(audio, meter);
  return meter;
}

function ringSprite(colour = '#ffffff', glow = '#22d3ee'): THREE.Sprite {
  const canvas = document.createElement('canvas');
  // Drawn large, so it stays sharp close up
  canvas.width = canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  ctx.strokeStyle = colour;
  ctx.lineWidth = 36;
  ctx.shadowColor = glow;
  ctx.shadowBlur = 64;
  ctx.beginPath();
  ctx.arc(256, 256, 176, 0, Math.PI * 2);
  ctx.stroke();
  const map = new THREE.CanvasTexture(canvas);
  map.anisotropy = 4;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map, transparent: true, depthWrite: false, depthTest: false }));
  sprite.renderOrder = 10;
  return sprite;
}

// The selected track's halo: a soft aurora (green → cyan → violet curtains that drift and shimmer), not a solid ring.
// A flat square turned to face the camera every frame; drawn additively so it glows over the dots
const AURORA_VERTEX = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const AURORA_FRAGMENT = `
uniform float time;
uniform float beat;
varying vec2 vUv;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
void main() {
  vec2 p = vUv - 0.5;
  float r = length(p) * 2.0;           // 0 at the dot, 1 at the square's edge
  float a = atan(p.y, p.x) / 6.2831853 + 0.5;  // 0–1 round the circle
  // Noise sampled round a circle (so it joins up), drifting with time
  vec2 c = vec2(cos(a * 6.2831853), sin(a * 6.2831853));
  float n = noise(c * 1.6 + vec2(time * 0.35, time * 0.21)) * 0.6 + noise(c * 3.5 - vec2(time * 0.5, -time * 0.3)) * 0.4;
  float rays = noise(vec2(a * 46.0, time * 0.9)) * 0.6 + noise(vec2(a * 17.0, -time * 0.6)) * 0.4;
  float rad = 0.3 + (n - 0.5) * 0.1 + beat * 0.05;  // a wavy edge that breathes with the beat
  float d = r - rad;
  // Bright soft edge, a quick fade inwards, long rayed curtains outwards
  float glow = d < 0.0 ? exp(d * 16.0) : exp(-d * 3.6) * (0.4 + 1.0 * rays);
  glow += 0.16 * (1.0 - smoothstep(0.0, rad, r)); // a faint haze inside, so the middle isn't a dark hole
  glow *= 0.8 + 0.8 * n + beat * 0.6;
  glow *= smoothstep(1.0, 0.75, r);    // nothing at the square's edges
  vec3 green = vec3(0.25, 1.0, 0.6), cyan = vec3(0.13, 0.83, 0.93), violet = vec3(0.72, 0.36, 1.0);
  float hue = clamp(d * 3.0 + 0.45 + 0.35 * sin(a * 12.566 + time * 0.7), 0.0, 1.0);
  vec3 col = hue < 0.5 ? mix(green, cyan, hue * 2.0) : mix(cyan, violet, hue * 2.0 - 1.0);
  float alpha = clamp(glow, 0.0, 1.0) * 0.8;
  gl_FragColor = vec4(col, alpha); // additive: the colour is scaled by alpha once, in the blending
}`;

function auroraRing(): THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> {
  const mat = new THREE.ShaderMaterial({
    vertexShader: AURORA_VERTEX, fragmentShader: AURORA_FRAGMENT, uniforms: { time: { value: 0 }, beat: { value: 0 } },
    transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 3.4), mat);
  mesh.renderOrder = 10;
  return mesh;
}

const VERTEX = `
attribute float size;
attribute float alpha;
attribute vec3 tint;
attribute float shape; // 0 round, 1 diamond, 2 star
attribute float ring;  // 1 = drawn hollow (played)
attribute float bpm;   // for the pulse at each track's own tempo
uniform float scale;
uniform float time;
uniform float pulse;
varying vec3 vTint;
varying float vAlpha;
varying float vPx;
varying float vShape;
varying float vRing;
void main() {
  vTint = tint;
  vAlpha = alpha;
  vShape = shape;
  vRing = ring;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float beat = bpm > 0.0 ? pow(1.0 - fract(time * bpm / 60.0), 6.0) : 0.0;
  gl_PointSize = size * (1.0 + pulse * 0.45 * beat) * scale / -mv.z;
  vPx = gl_PointSize;
  gl_Position = projectionMatrix * mv;
}`;
const FRAGMENT = `
varying vec3 vTint;
varying float vAlpha;
varying float vPx;
varying float vShape;
varying float vRing;
void main() {
  vec2 q = gl_PointCoord - 0.5;
  float d = length(q);
  if (vShape > 1.5) {
    // five-pointed star, a point at the top
    float a = atan(q.x, -q.y);
    d = d / (0.62 + 0.38 * cos(5.0 * a));
  } else if (vShape > 0.5) {
    d = abs(q.x) + abs(q.y); // diamond
  }
  if (d > 0.5) discard;
  // The soft edge is about 1.5 screen pixels whatever the dot's size, so dots stay crisp when you zoom right in
  // (small far-off dots keep the old softer edge)
  float soft = max(1.5 / max(vPx, 1.0), 0.0);
  float edge = smoothstep(0.5, 0.5 - min(soft, 0.14), d);
  float core = smoothstep(0.3, 0.0, d);
  if (vRing > 0.5) {
    // hollow: only an outline
    edge *= smoothstep(0.26, 0.26 + min(soft, 0.14), d);
    core = 0.0;
  }
  gl_FragColor = vec4(vTint + core * 0.35, edge * vAlpha);
}`;

export class TrackCloud {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private points: THREE.Points | null = null;
  private lines: THREE.LineSegments | null = null;
  private path: (string | number)[] = [];
  private trail = new THREE.Group();
  private trailMat: LineMaterial | null = null;
  private names = new THREE.Group(); // name labels on the selected track and the ones it's connected to
  private showNames = loadLabels();
  private onlyLinked = loadLinked(); // with a track selected, hide every dot it has no line to
  private offDots = new Set<number>(); // indexes of dots hidden by onlyLinked: can't be hovered or clicked
  private looks = loadLooks();
  private looksBoxes: Partial<Record<keyof CloudLooks, HTMLLabelElement>> = {};
  private legend!: HTMLDivElement;
  private wheelGuides = new THREE.Group();
  private mapGuides = new THREE.Group();
  private home: THREE.Vector3[] = []; // where each dot sits before drifting
  private driftTo: THREE.Vector3[] | null = null; // where drifting dots are heading
  private driftEnd = 0; // when they should have got there: then the lines are redrawn
  private playedIds = new Set<string | number>();
  private history: { id: string | number; at: number }[] = []; // tracks played here, for the fading trail
  private historyLine: THREE.LineSegments | null = null;
  private historyDrawn = 0;
  private ring = auroraRing();
  private hoverRing = ringSprite('#f0abfc', '#e879f9'); // the track under the pointer, or under it in the page's list
  private hoverId: string | number | null = null;
  private listHover: { t: CloudTrack; p: THREE.Vector3 } | null = null; // shown from the page's list: its tip follows the dot
  private onHover?: (t: CloudTrack | null) => void;
  private onContext?: (t: CloudTrack, x: number, y: number) => void;
  private rightDown: { x: number; y: number } | null = null;
  private beat: (() => number) | null = null;
  private baseSize: Float32Array | null = null;
  private index = new Map<string | number, number>();
  private playIndex = -1;
  private tip: HTMLDivElement;
  private raycaster = new THREE.Raycaster();
  private shown: { t: CloudTrack; p: THREE.Vector3 }[] = [];
  private selectedId: string | number | null = null;
  private playingId: string | number | null = null;
  private frame = 0;
  private flight: { from: THREE.Vector3; to: THREE.Vector3; start: number } | null = null;
  private down: { x: number; y: number } | null = null;
  private resize: ResizeObserver;
  private onSelect?: (t: CloudTrack | null, matches: CloudMatch[], fresh: boolean) => void;
  private onDouble?: (t: CloudTrack) => void;
  private turn: { from: THREE.Spherical; to: THREE.Spherical; start: number } | null = null;
  private facing = 6; // the Camelot segment nearest the viewer (starts with 6A / 6B at the bottom, 12 at the top)
  private viewMode: CloudView | 'free' = 'top';
  private untouched = true; // still in the opening view: refitted to the box when it changes size
  private facingLabel!: HTMLSpanElement;
  private bar!: HTMLDivElement;
  private viewButtons: Partial<Record<CloudView, HTMLButtonElement>> = {};
  private fullButton: HTMLButtonElement | null = null;
  private spinButton!: HTMLButtonElement;
  hidden = 0; // tracks left out because their key or BPM isn't known
  private closeMenu: () => void = () => {};

  constructor(private box: HTMLElement, opts: { onSelect?: (t: CloudTrack | null, matches: CloudMatch[], fresh: boolean) => void; onDouble?: (t: CloudTrack) => void; onHover?: (t: CloudTrack | null) => void;
    /** Right-click on a dot (not the end of a right-drag); without it the browser's own menu shows. */
    onContext?: (t: CloudTrack, x: number, y: number) => void } = {}) {
    this.onSelect = opts.onSelect;
    this.onDouble = opts.onDouble;
    this.onHover = opts.onHover;
    this.onContext = opts.onContext;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.touchAction = 'none';
    box.style.position = box.style.position || 'relative';
    box.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(55, 1, 0.1, 400);
    // Opens looking straight down on the key wheel like a clock face: 12 at the top, 6 at the bottom
    this.camera.position.copy(CENTRE).add(new THREE.Vector3().setFromSpherical(new THREE.Spherical(31, 0.0005, Math.PI - (5 / 12) * Math.PI * 2)));
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.copy(CENTRE);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 2;
    this.controls.maxDistance = 70;
    this.controls.addEventListener('start', () => { this.untouched = false; this.flight = null; this.turn = null; this.setMode('free'); });

    this.tip = document.createElement('div');
    Object.assign(this.tip.style, {
      position: 'absolute', pointerEvents: 'none', display: 'none', padding: '4px 8px', borderRadius: '6px',
      background: 'rgba(0,0,0,0.8)', color: '#fff', font: 'bold 12px Arimo, Helvetica, Arial, sans-serif',
      whiteSpace: 'nowrap', border: '1px solid rgba(34,211,238,0.4)', zIndex: '2',
    });
    box.appendChild(this.tip);

    this.ring.visible = false;
    this.scene.add(this.ring);
    this.hoverRing.visible = false;
    this.hoverRing.renderOrder = 11;
    this.hoverRing.scale.set(0.85, 0.85, 1);
    this.scene.add(this.hoverRing);
    // A group's own order decides when its contents are drawn (three r159+), so these draw over the dots
    this.trail.renderOrder = 8;
    this.names.renderOrder = 9;
    this.scene.add(this.trail);
    this.scene.add(this.names);
    this.addGuides();
    this.addMapGuides();
    this.scene.add(this.wheelGuides, this.mapGuides);
    this.showGuides();

    const el = this.renderer.domElement;
    el.addEventListener('pointermove', this.onMove);
    el.addEventListener('pointerdown', this.onDown);
    el.addEventListener('pointerup', this.onUp);
    el.addEventListener('pointerleave', this.onLeave);
    el.addEventListener('dblclick', this.onDblClick);
    el.addEventListener('contextmenu', this.onContextMenu);
    // Keys once the cloud has been clicked: ← → turn a segment, T top, S side, A angled
    el.tabIndex = 0;
    el.style.outline = 'none';
    el.addEventListener('keydown', this.onKey);
    this.addViewButtons();
    this.resize = new ResizeObserver(() => this.fit());
    this.resize.observe(box);
    this.fit();
    if (this.looks.map) this.faceMap();
    this.loop();
  }

  // Key wheel round the floor, BPM rings, and an energy scale up the middle
  private addGuides() {
    const guide = new THREE.LineBasicMaterial({ color: 0x22d3ee, transparent: true, opacity: 0.22 });
    for (const bpm of [90, 120, 150]) {
      const r = R_IN + ((bpm - BPM_LOW) / (BPM_HIGH - BPM_LOW)) * (R_OUT - R_IN);
      const pts = Array.from({ length: 97 }, (_, i) => new THREE.Vector3(Math.sin((i / 96) * Math.PI * 2) * r, FLOOR, -Math.cos((i / 96) * Math.PI * 2) * r));
      this.wheelGuides.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), guide));
      const l = label(`${bpm} BPM`, '#67e8f9', 0.55);
      l.position.set(0, FLOOR + 0.35, -r);
      this.wheelGuides.add(l);
    }
    const spokes: THREE.Vector3[] = [];
    for (let n = 1; n <= 12; n++) {
      const a = ((n - 1) / 12) * Math.PI * 2;
      spokes.push(new THREE.Vector3(Math.sin(a) * R_IN * 0.8, FLOOR, -Math.cos(a) * R_IN * 0.8), new THREE.Vector3(Math.sin(a) * (R_OUT + 0.6), FLOOR, -Math.cos(a) * (R_OUT + 0.6)));
      for (const b of [false, true]) {
        const s = ((n - 1 + (b ? 0.25 : -0.25)) / 12) * Math.PI * 2;
        const l = label(`${n}${b ? 'B' : 'A'}`, b ? '#f0abfc' : '#a5f3fc', 0.75);
        l.position.set(Math.sin(s) * (R_OUT + 1.4), FLOOR, -Math.cos(s) * (R_OUT + 1.4));
        this.wheelGuides.add(l);
        // The traditional key just outside it, smaller (e.g. 8A Am, 8B C)
        const k = label(traditionalKey(n, b), b ? '#f5d0fe' : '#cffafe', 0.68);
        k.material.opacity = 0.8;
        k.position.set(Math.sin(s) * (R_OUT + 2.7), FLOOR, -Math.cos(s) * (R_OUT + 2.7));
        this.wheelGuides.add(k);
      }
    }
    this.wheelGuides.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(spokes), new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.07 })));
    const axis = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.25 });
    this.wheelGuides.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, FLOOR, 0), new THREE.Vector3(0, 7.2, 0)]), axis));
    for (const e of [1, 4, 7, 10]) {
      const l = label(`E${e}`, ENERGY_COLOURS[e], 0.6);
      l.position.set(0.6, (e - 5.5) * 1.35, 0);
      this.wheelGuides.add(l);
    }
  }

  // BPM along the bottom and energy up the left, for the BPM × energy map
  private addMapGuides() {
    const g = this.mapGuides;
    const line = (a: THREE.Vector3, b: THREE.Vector3, opacity: number) =>
      g.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([a, b]), new THREE.LineBasicMaterial({ color: 0x22d3ee, transparent: true, opacity })));
    const yLow = (1 - 5.5) * 1.35 - 1, yHigh = (10 - 5.5) * 1.35 + 0.8;
    for (const bpm of [90, 100, 110, 120, 130, 140, 150, 160, 170]) {
      const x = -MAP_W + ((bpm - BPM_LOW) / (BPM_HIGH - BPM_LOW)) * MAP_W * 2;
      line(new THREE.Vector3(x, yLow, 0), new THREE.Vector3(x, yHigh, 0), bpm % 30 === 0 ? 0.22 : 0.08);
      const l = label(`${bpm}`, '#67e8f9', 0.6);
      l.position.set(x, yLow - 0.6, 0);
      g.add(l);
    }
    const t = label('BPM', '#67e8f9', 0.6);
    t.position.set(MAP_W + 1.4, yLow - 0.6, 0);
    g.add(t);
    for (let e = 1; e <= 10; e++) {
      const y = (e - 5.5) * 1.35;
      line(new THREE.Vector3(-MAP_W, y, 0), new THREE.Vector3(MAP_W, y, 0), e % 3 === 1 ? 0.14 : 0.05);
      const l = label(`E${e}`, ENERGY_COLOURS[e], 0.6);
      l.position.set(-MAP_W - 1, y, 0);
      g.add(l);
    }
    g.visible = false;
  }

  private addViewButtons() {
    const bar = (this.bar = document.createElement('div'));
    Object.assign(bar.style, {
      position: 'absolute', top: '8px', left: '8px', display: 'flex', flexWrap: 'wrap', gap: '4px', alignItems: 'center', zIndex: '3',
      font: 'bold 12px Arimo, Helvetica, Arial, sans-serif',
    });
    const button = (text: string, title: string, onClick: () => void) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = text;
      b.title = title;
      Object.assign(b.style, {
        padding: '4px 9px', borderRadius: '6px', border: '1px solid rgba(255,255,255,0.18)', background: 'rgba(0,0,0,0.6)',
        color: '#d1d5db', cursor: 'pointer', font: 'inherit', lineHeight: '1.2',
      });
      b.addEventListener('click', (e) => { e.stopPropagation(); onClick(); });
      bar.appendChild(b);
      return b;
    };
    this.viewButtons.top = button('Top', 'Look straight down on the key wheel (T)', () => this.view('top'));
    this.viewButtons.side = button('Side', 'Square on from the side: energy straight up (S)', () => this.view('side'));
    this.viewButtons.angle = button('Angle', 'The angled view (A)', () => this.view('angle'));
    const gap = document.createElement('span');
    gap.style.width = '6px';
    bar.appendChild(gap);
    button('◀', 'Turn one Camelot segment (←)', () => this.step(1));
    this.facingLabel = document.createElement('span');
    Object.assign(this.facingLabel.style, {
      padding: '4px 8px', borderRadius: '6px', background: 'rgba(0,0,0,0.6)', color: '#67e8f9', minWidth: '62px', textAlign: 'center',
    });
    this.facingLabel.title = 'The key segment facing you';
    bar.appendChild(this.facingLabel);
    button('▶', 'Turn one Camelot segment (→)', () => this.step(-1));
    const gap2 = document.createElement('span');
    gap2.style.width = '6px';
    bar.appendChild(gap2);
    // A slow spin, and the cloud on its own filling the screen
    this.spinButton = button('⟳ Spin', 'Spin slowly round (again to stop)', () => this.toggleSpin());
    // Show ▾: more ways of drawing the cloud, each a tick box
    const menu = document.createElement('div');
    menu.style.position = 'relative';
    const open = button('Show ▾', 'More ways of showing the tracks', () => { panel.style.display = panel.style.display === 'none' ? 'flex' : 'none'; });
    menu.appendChild(open);
    const panel = document.createElement('div');
    Object.assign(panel.style, {
      display: 'none', position: 'absolute', top: '28px', left: '0', flexDirection: 'column', gap: '2px', padding: '8px 10px', minWidth: '230px',
      borderRadius: '8px', border: '1px solid rgba(255,255,255,0.18)', background: 'rgba(4,6,16,0.92)', color: '#d1d5db', zIndex: '4',
    });
    panel.addEventListener('click', (e) => e.stopPropagation());
    panel.addEventListener('pointerdown', (e) => e.stopPropagation());
    const head = (text: string) => {
      const h = document.createElement('div');
      h.textContent = text;
      Object.assign(h.style, { color: '#67e8f9', fontSize: '10px', letterSpacing: '0.08em', textTransform: 'uppercase', margin: '6px 0 2px' });
      panel.appendChild(h);
    };
    const look = (key: keyof CloudLooks, text: string, title: string) => {
      const row = document.createElement('label');
      row.title = title;
      Object.assign(row.style, { display: 'flex', gap: '6px', alignItems: 'center', cursor: 'pointer', padding: '2px 0', fontWeight: 'normal' });
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = this.looks[key];
      box.style.margin = '0';
      box.style.accentColor = '#22d3ee';
      box.addEventListener('change', () => this.setLook(key, box.checked));
      row.append(box, document.createTextNode(text));
      panel.appendChild(row);
      this.looksBoxes[key] = row;
    };
    const setting = (text: string, title: string, on: boolean, change: (on: boolean) => void) => {
      const row = document.createElement('label');
      row.title = title;
      Object.assign(row.style, { display: 'flex', gap: '6px', alignItems: 'center', cursor: 'pointer', padding: '2px 0', fontWeight: 'normal' });
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = on;
      box.style.margin = '0';
      box.style.accentColor = '#22d3ee';
      box.addEventListener('change', () => change(box.checked));
      row.append(box, document.createTextNode(text));
      panel.appendChild(row);
    };
    head('Selected track');
    // Names on the selected track and every track it's connected to
    setting('Labels', 'Show the names of the selected track and every track it is connected to', this.showNames, (on) => this.setLabels(on));
    // Everything off but the selected track and the tracks it has lines to
    setting('Only linked', 'With a track selected, hide every track it is not linked to', this.onlyLinked, (on) => this.setOnlyLinked(on));
    head('Dots');
    look('genreColour', 'Colour by genre', 'Each of the most common genres its own colour (the rest grey); the key is shown bottom left');
    look('starSize', 'Size by stars', 'Higher-rated tracks drawn bigger, unrated ones small');
    look('newGlow', 'New tracks glow', 'The most recently added tracks bright, older ones dimmer');
    look('playedRings', 'Played as rings', 'Tracks you have already listened to drawn as hollow rings');
    look('sourceShape', 'Shape by source', 'Round: your tracks · diamond: suggestions · star: want list / loved');
    look('bpmPulse', 'Pulse at their BPM', 'Every dot throbs at its own tempo: dots pulsing together mix together');
    head('Layout');
    look('flat', 'Flat wheel', 'Everything on one level (energy shown by colour only): a classic key wheel seen from above');
    look('map', 'BPM × energy map', 'BPM left to right, energy bottom to top, coloured by key: good for planning a set that builds');
    look('hideGrid', 'Hide grid', 'Take away the rings, spokes, key names and energy scale, leaving just the tracks');
    head('Mixing');
    look('creativeKeys', 'Creative key changes', 'Also link tracks a bolder key change away (within 3% tempo): +2 energy boost, −2 calmer, ±7 semitone up/down, diagonal, same root major↔minor. Drawn in rose.');
    head('Movement');
    look('drift', 'Drift towards the playing track', 'Tracks that mix with the one playing move partway towards it (easy mixes most)');
    look('history', 'Fading listening trail', 'A line through the tracks played here, fading as they get older');
    menu.appendChild(panel);
    bar.appendChild(menu);
    // Clicking anywhere else closes the menu
    document.addEventListener('pointerdown', this.closeMenu = () => { panel.style.display = 'none'; });
    // Colour key for 'Colour by genre'
    this.legend = document.createElement('div');
    Object.assign(this.legend.style, {
      position: 'absolute', right: '8px', top: '8px', display: 'none', flexDirection: 'column', gap: '2px', padding: '6px 9px', zIndex: '2',
      borderRadius: '6px', background: 'rgba(0,0,0,0.6)', color: '#d1d5db', font: '11px Arimo, Helvetica, Arial, sans-serif', pointerEvents: 'none',
    });
    this.box.appendChild(this.legend);
    if (document.fullscreenEnabled) {
      this.fullButton = button('⛶', 'Full screen (Esc to come back)', () => this.toggleFullscreen());
      document.addEventListener('fullscreenchange', this.onFullscreen);
    }
    this.box.appendChild(bar);
    this.setMode('top');
  }

  /** The track playing now: Spin turns round it (else round the selected track, else the whole cloud). */
  setPlaying(id: string | number | null) {
    const changed = id !== this.playingId;
    this.playingId = id;
    this.placePlaying();
    if (changed && id != null) {
      this.history.push({ id, at: performance.now() });
      if (this.history.length > 200) this.history.shift();
      const wasPlayed = this.playedIds.has(id);
      this.playedIds.add(id);
      if (this.looks.playedRings && !wasPlayed) this.paint();
      this.drawHistory();
    }
    if (changed) this.startDrift();
    if (changed && this.controls.autoRotate) this.spinCentre();
  }

  /** A function giving the beat's strength now (0–1), e.g. beatMeter(audio): the playing track's dot swells with it. */
  setBeat(level: (() => number) | null) {
    this.beat = level;
  }

  // Which dot is playing (its size is driven by the beat); the one before goes back to its own size
  private placePlaying() {
    const size = this.points?.geometry.getAttribute('size') as THREE.BufferAttribute | undefined;
    if (size && this.baseSize && this.playIndex >= 0 && this.playIndex < this.baseSize.length) {
      (size.array as Float32Array)[this.playIndex] = this.baseSize[this.playIndex];
      size.needsUpdate = true;
    }
    this.playIndex = this.playingId == null ? -1 : this.index.get(this.playingId) ?? -1;
  }

  /** Marks a track as if the pointer were on it (from the page's list); null clears it. Doesn't call onHover. */
  highlight(id: string | number | null) {
    const hit = id == null ? null : this.shown.find((s) => s.t.id === id) ?? null;
    this.listHover = hit;
    this.showHover(hit);
    if (!hit) this.hideTip();
  }

  private showHover(hit: { t: CloudTrack; p: THREE.Vector3 } | null) {
    this.hoverId = hit ? hit.t.id : null;
    this.hoverRing.visible = !!hit;
    if (hit) this.hoverRing.position.copy(hit.p);
  }

  private tipText(t: CloudTrack) {
    return `${t.artist ? `${t.artist} - ` : ''}${t.title} · ${t.bpm ? Math.round(t.bpm) : '?'} BPM · ${t.camelot ?? '?'}${t.energy ? ` · E${t.energy}` : ''}`;
  }

  private placeTip(x: number, y: number) {
    const r = this.box.getBoundingClientRect();
    this.tip.style.display = 'block';
    this.tip.style.left = `${Math.max(4, Math.min(x + 14, r.width - this.tip.offsetWidth - 4))}px`;
    this.tip.style.top = `${Math.max(4, y - 34)}px`;
  }

  private spinCentre() {
    const id = this.playingId ?? this.selectedId;
    const hit = id == null ? null : this.shown.find((s) => s.t.id === id);
    if (!hit) return;
    this.flight = { from: this.controls.target.clone(), to: hit.p.clone(), start: performance.now() };
    this.untouched = false;
  }

  toggleSpin(on = !this.controls.autoRotate) {
    this.controls.autoRotate = on;
    if (on) this.spinCentre();
    this.controls.autoRotateSpeed = 0.6;
    this.spinButton.style.color = on ? '#22d3ee' : '#d1d5db';
    this.spinButton.style.borderColor = on ? 'rgba(34,211,238,0.6)' : 'rgba(255,255,255,0.18)';
  }

  /** Name labels on the selected track and the tracks it's connected to (remembered). */
  setLabels(on: boolean) {
    this.showNames = on;
    try { localStorage.setItem(LABELS_KEY, on ? '1' : '0'); } catch { /* not kept */ }
    if (this.selectedId != null) this.select(this.selectedId, false);
  }

  /** With a track selected, show only it and the tracks it has lines to (remembered). */
  setOnlyLinked(on: boolean) {
    this.onlyLinked = on;
    try { localStorage.setItem(LINKED_KEY, on ? '1' : '0'); } catch { /* not kept */ }
    if (this.selectedId != null) this.select(this.selectedId, false);
  }

  toggleFullscreen() {
    if (document.fullscreenElement === this.box) document.exitFullscreen().catch(() => {});
    else this.box.requestFullscreen().catch(() => {});
  }

  private onFullscreen = () => {
    const full = document.fullscreenElement === this.box;
    if (this.fullButton) {
      this.fullButton.textContent = full ? '✕' : '⛶';
      this.fullButton.title = full ? 'Leave full screen (Esc)' : 'Full screen (Esc to come back)';
    }
    // The box keeps its own background when it fills the screen
    if (full && !getComputedStyle(this.box).backgroundImage.includes('gradient')) this.box.style.background = 'radial-gradient(ellipse at center, #10102a, #050508)';
    this.fit();
  };

  private setMode(mode: CloudView | 'free') {
    this.viewMode = mode;
    for (const [k, b] of Object.entries(this.viewButtons)) {
      const on = k === mode;
      b!.style.color = on ? '#22d3ee' : '#d1d5db';
      b!.style.borderColor = on ? 'rgba(34,211,238,0.6)' : 'rgba(255,255,255,0.18)';
    }
    if (this.facingLabel) this.facingLabel.textContent = `${this.facing}A ${traditionalKey(this.facing, false)} · ${this.facing}B ${traditionalKey(this.facing, true)}`;
  }

  // Where the camera sits (round the target) to have segment n square on in front of it
  private thetaFor(n: number): number {
    return Math.PI - ((n - 1) / 12) * Math.PI * 2;
  }

  private moveTo(phi: number, theta: number) {
    const from = new THREE.Spherical().setFromVector3(this.camera.position.clone().sub(this.controls.target));
    // The short way round
    let t = theta;
    while (t - from.theta > Math.PI) t -= Math.PI * 2;
    while (t - from.theta < -Math.PI) t += Math.PI * 2;
    this.turn = { from, to: new THREE.Spherical(from.radius, phi, t), start: performance.now() };
    this.untouched = false;
    this.flight = null;
  }

  /** Straight above, square on from the side, or the angled view; keeps the segment that's in front. */
  view(mode: CloudView) {
    // After free dragging, face whichever segment is nearest the camera
    if (this.viewMode === 'free') {
      const sph = new THREE.Spherical().setFromVector3(this.camera.position.clone().sub(this.controls.target));
      const n = Math.round(((Math.PI - sph.theta) / (Math.PI * 2)) * 12);
      this.facing = ((n % 12) + 12) % 12 + 1;
    }
    const phi = mode === 'top' ? 0.0005 : mode === 'side' ? Math.PI / 2 : 1.16;
    this.moveTo(phi, this.thetaFor(this.facing));
    // Centred on the whole cloud again (a selected track moves the centre to it)
    this.flight = { from: this.controls.target.clone(), to: CENTRE.clone(), start: performance.now() };
    this.setMode(mode);
  }

  /** Turn one Camelot segment: 1 brings the next number round to the front, -1 the one before. */
  step(dir: 1 | -1) {
    if (this.viewMode === 'free') this.view('angle');
    this.facing = ((this.facing - 1 + dir + 12) % 12) + 1;
    const current = new THREE.Spherical().setFromVector3(this.camera.position.clone().sub(this.controls.target));
    this.moveTo(current.phi, this.thetaFor(this.facing));
    this.setMode(this.viewMode);
  }

  private onKey = (e: KeyboardEvent) => {
    const k = e.key.toLowerCase();
    if (k === 'arrowleft') this.step(1);
    else if (k === 'arrowright') this.step(-1);
    else if (k === 't') this.view('top');
    else if (k === 's') this.view('side');
    else if (k === 'a') this.view('angle');
    else return;
    e.preventDefault();
  };

  // Where a dot goes in the chosen layout
  private placeFor(t: CloudTrack): THREE.Vector3 | null {
    if (this.looks.map) return mapPlace(t);
    const p = placeOf(t);
    if (p && this.looks.flat) p.y = FLOOR + 0.6 + jitter(t.id, 3) * 0.15;
    return p;
  }

  // Colours, sizes, shapes and rings from the tick boxes under Show ▾
  private paint() {
    if (!this.points) return;
    const g = this.points.geometry;
    const tint = g.getAttribute('tint') as THREE.BufferAttribute, size = g.getAttribute('size') as THREE.BufferAttribute;
    const shape = g.getAttribute('shape') as THREE.BufferAttribute, ring = g.getAttribute('ring') as THREE.BufferAttribute;
    const L = this.looks, n = this.shown.length, c = new THREE.Color();
    // The most common genres among these tracks get their own colour
    // "Psy Dub", "Psydub" and "psydub" are one genre (named as most of its tracks spell it)
    const gk = (g: string | null | undefined) => (g || '').toLowerCase().replace(/[^a-z0-9&]+/g, '');
    const genreRank = new Map<string, number>();
    if (L.genreColour) {
      const count = new Map<string, number>(), spell = new Map<string, Map<string, number>>();
      for (const s of this.shown) {
        const k = gk(s.t.genre);
        if (!k) continue;
        count.set(k, (count.get(k) || 0) + 1);
        const sp = spell.get(k) || new Map<string, number>();
        sp.set(s.t.genre!.trim(), (sp.get(s.t.genre!.trim()) || 0) + 1);
        spell.set(k, sp);
      }
      const top = [...count.entries()].sort((a, b) => b[1] - a[1]).slice(0, GENRE_COLOURS.length);
      top.forEach(([k], i) => genreRank.set(k, i));
      const nameOf = (k: string) => [...spell.get(k)!.entries()].sort((a, b) => b[1] - a[1])[0][0];
      this.legend.innerHTML = top.map(([k]) => nameOf(k)).map((k, i) => `<div style="display:flex;gap:6px;align-items:center"><span style="width:9px;height:9px;border-radius:50%;background:${GENRE_COLOURS[i]}"></span>${k.replace(/[<&]/g, '')}</div>`).join('')
        + `<div style="display:flex;gap:6px;align-items:center;opacity:.8"><span style="width:9px;height:9px;border-radius:50%;background:${OTHER_GENRE}"></span>other / none</div>`;
    }
    this.legend.style.display = L.genreColour && genreRank.size ? 'flex' : 'none';
    // Newness as a rank (0 oldest … 1 newest), so it works whatever the dates are
    const newness = new Map<number, number>();
    if (L.newGlow) {
      const dated = this.shown.map((s, i) => ({ i, a: s.t.added })).filter((x) => x.a != null).sort((a, b) => (a.a as number) - (b.a as number));
      dated.forEach((x, k) => newness.set(x.i, dated.length > 1 ? k / (dated.length - 1) : 1));
    }
    const STAR = [0.7, 0.85, 1, 1.2, 1.45, 1.8];
    this.shown.forEach(({ t }, i) => {
      if (L.genreColour) { const r = genreRank.get(gk(t.genre)); c.set(r == null ? OTHER_GENRE : GENRE_COLOURS[r]); }
      else if (L.map) keyColour(t.camelot, c);
      else c.set(ENERGY_COLOURS[t.energy ?? 0] ?? ENERGY_COLOURS[0]);
      if (L.newGlow) { const k = newness.get(i); c.multiplyScalar(k == null ? 0.35 : 0.3 + 0.7 * k * k + (k > 0.95 ? 0.35 : 0)); }
      c.toArray(tint.array as Float32Array, i * 3);
      // Smaller dots when there are thousands, so the cloud doesn't turn into a blob
      let sz = n > 800 ? (t.big ? 0.45 : 0.24) : n > 200 ? (t.big ? 0.6 : 0.38) : t.big ? 0.8 : 0.58;
      if (L.starSize) sz *= STAR[Math.max(0, Math.min(5, Math.round(t.rating || 0)))];
      if (L.sourceShape && t.source && t.source !== 'mine' && t.source !== 'mix') sz *= 1.25; // diamonds and stars need a little more room
      (size.array as Float32Array)[i] = sz;
      (shape.array as Float32Array)[i] = !L.sourceShape ? 0 : t.source === 'deezer' ? 1 : t.source === 'want' || t.source === 'loved' ? 2 : 0;
      (ring.array as Float32Array)[i] = L.playedRings && (t.played || this.playedIds.has(t.id)) ? 1 : 0;
    });
    tint.needsUpdate = size.needsUpdate = shape.needsUpdate = ring.needsUpdate = true;
    this.baseSize = (size.array as Float32Array).slice();
    (this.points.material as THREE.ShaderMaterial).uniforms.pulse.value = L.bpmPulse ? 1 : 0;
  }

  /** Turns one of the Show ▾ options on or off (remembered). */
  setLook(key: keyof CloudLooks, on: boolean) {
    this.looks[key] = on;
    if (on && key === 'map') this.looks.flat = false; // the two layouts can't both be on
    if (on && key === 'flat') this.looks.map = false;
    try { localStorage.setItem(LOOKS_KEY, JSON.stringify(this.looks)); } catch { /* not kept */ }
    for (const [k, row] of Object.entries(this.looksBoxes)) row!.querySelector('input')!.checked = this.looks[k as keyof CloudLooks];
    if (key === 'flat' || key === 'map') return this.relayout(key === 'map');
    if (key === 'drift') return this.startDrift();
    if (key === 'history') return this.drawHistory();
    if (key === 'hideGrid') return this.showGuides();
    if (key === 'creativeKeys') {
      // new matches: redraw the selection's lines and tell the page (its list), drift too
      if (this.selectedId != null) this.select(this.selectedId, false);
      return this.startDrift();
    }
    this.paint();
    this.placePlaying();
  }

  // Moves every dot to the chosen layout and redraws what hangs off their places
  private relayout(mapChanged: boolean) {
    const tracks = this.shown.map((s) => s.t);
    this.showGuides();
    this.setTracks(tracks);
    if (this.looks.map) this.faceMap();
    else if (mapChanged) this.view(this.looks.flat ? 'top' : 'angle');
    else if (this.looks.flat) this.view('top');
    this.startDrift();
  }

  // The floor grid (key wheel, BPM rings, energy scale) or the map's grid, unless Hide grid is ticked
  private showGuides() {
    this.wheelGuides.visible = !this.looks.map && !this.looks.hideGrid;
    this.mapGuides.visible = this.looks.map && !this.looks.hideGrid;
  }

  // Square on to the BPM × energy map: BPM left to right, energy up
  private faceMap() {
    this.setMode('side'); // so view() keeps the segment chosen here
    this.facing = 7;
    this.view('side');
  }

  // Hides the options that mean nothing for these tracks (e.g. no star ratings on the website)
  private showLookOptions() {
    const has = (f: (t: CloudTrack) => unknown) => this.shown.some((s) => f(s.t));
    const need: Partial<Record<keyof CloudLooks, boolean>> = {
      genreColour: has((t) => t.genre), starSize: has((t) => t.rating), newGlow: has((t) => t.added != null),
      sourceShape: has((t) => t.source === 'deezer' || t.source === 'want' || t.source === 'loved'),
    };
    for (const [k, ok] of Object.entries(need)) { const row = this.looksBoxes[k as keyof CloudLooks]; if (row) row.style.display = ok ? 'flex' : 'none'; }
  }

  /** Tracks already listened to (for 'Played as rings'); the cloud also counts the ones played while it's open. */
  markPlayed(ids: Iterable<string | number>) {
    for (const id of ids) this.playedIds.add(id);
    if (this.looks.playedRings) this.paint();
  }

  /** Forgets which tracks were played (e.g. after the page clears its played marks). */
  clearPlayed() {
    this.playedIds.clear();
    this.shown.forEach((s) => { s.t.played = false; });
    if (this.looks.playedRings) this.paint();
  }

  // Drift: the playing track's easy mixes move 35 % of the way towards it, nudges 15 %; everything else goes home
  private startDrift() {
    if (!this.points) return;
    const to = this.home.map((h) => h.clone());
    const at = this.playingId == null ? -1 : this.index.get(this.playingId) ?? -1;
    if (this.looks.drift && at >= 0) {
      const centre = this.home[at];
      for (const m of this.matches(this.shown[at].t)) {
        const i = this.index.get(m.track.id);
        if (i != null) to[i].lerp(centre, m.tone === 'easy' ? 0.35 : 0.15);
      }
    }
    this.driftTo = to;
    this.driftEnd = performance.now() + 1400;
  }

  private stepDrift(dt: number) {
    if (!this.driftTo || !this.points) return;
    const pos = this.points.geometry.getAttribute('position') as THREE.BufferAttribute;
    const k = 1 - Math.exp(-dt / 0.3);
    this.shown.forEach((s, i) => { s.p.lerp(this.driftTo![i], k); s.p.toArray(pos.array as Float32Array, i * 3); });
    pos.needsUpdate = true;
    this.points.geometry.computeBoundingSphere();
    if (performance.now() > this.driftEnd) {
      this.shown.forEach((s, i) => { s.p.copy(this.driftTo![i]); s.p.toArray(pos.array as Float32Array, i * 3); });
      pos.needsUpdate = true;
      this.driftTo = null;
      // Lines, labels, the trail and rings follow the dots to their new places
      this.setPath(this.path);
      if (this.hoverId != null) this.highlight(this.hoverId);
      this.drawHistory();
    }
  }

  // The fading listening trail: a line through the tracks played here, newest bright, older fading out
  private drawHistory() {
    if (this.historyLine) { this.scene.remove(this.historyLine); this.historyLine.geometry.dispose(); (this.historyLine.material as THREE.Material).dispose(); this.historyLine = null; }
    this.historyDrawn = performance.now();
    if (!this.looks.history) return;
    const at = new Map(this.shown.map((s) => [s.t.id, s.p]));
    const stops = this.history.slice(-40).map((h) => ({ p: at.get(h.id), at: h.at })).filter((s): s is { p: THREE.Vector3; at: number } => !!s.p);
    if (stops.length < 2) return;
    const now = performance.now(), pts: number[] = [], cols: number[] = [], c = new THREE.Color('#f0abfc');
    for (let i = 1; i < stops.length; i++) {
      // fades over an hour, and the older half of the trail is dimmer anyway
      const fade = (s: { at: number }, k: number) => Math.max(0.06, Math.exp(-(now - s.at) / 3600000) * (0.35 + 0.65 * k));
      const a = fade(stops[i - 1], (i - 1) / (stops.length - 1)), b = fade(stops[i], i / (stops.length - 1));
      pts.push(...stops[i - 1].p.toArray(), ...stops[i].p.toArray());
      cols.push(c.r * a, c.g * a, c.b * a, c.r * b, c.g * b, c.b * b);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    this.historyLine = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false }));
    this.historyLine.renderOrder = 7;
    this.scene.add(this.historyLine);
  }

  setTracks(tracks: CloudTrack[]) {
    this.shown = [];
    this.hidden = 0;
    this.offDots.clear();
    for (const t of tracks) {
      const p = this.placeFor(t);
      if (p) this.shown.push({ t, p }); else this.hidden++;
      if (t.played) this.playedIds.add(t.id);
    }
    this.home = this.shown.map((s) => s.p.clone());
    this.driftTo = null;
    if (this.points) { this.scene.remove(this.points); this.points.geometry.dispose(); (this.points.material as THREE.Material).dispose(); }
    const n = this.shown.length;
    const pos = new Float32Array(n * 3), alpha = new Float32Array(n);
    this.index = new Map(this.shown.map((s, i) => [s.t.id, i]));
    this.shown.forEach(({ p }, i) => { p.toArray(pos, i * 3); alpha[i] = 1; });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('tint', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute('size', new THREE.BufferAttribute(new Float32Array(n), 1));
    g.setAttribute('alpha', new THREE.BufferAttribute(alpha, 1));
    g.setAttribute('shape', new THREE.BufferAttribute(new Float32Array(n), 1));
    g.setAttribute('ring', new THREE.BufferAttribute(new Float32Array(n), 1));
    g.setAttribute('bpm', new THREE.BufferAttribute(new Float32Array(this.shown.map((s) => s.t.bpm || 0)), 1));
    this.playIndex = -1;
    const m = new THREE.ShaderMaterial({
      vertexShader: VERTEX, fragmentShader: FRAGMENT, transparent: true, depthWrite: false,
      uniforms: { scale: { value: 1 }, time: { value: 0 }, pulse: { value: this.looks.bpmPulse ? 1 : 0 } },
    });
    this.points = new THREE.Points(g, m);
    this.scene.add(this.points);
    this.paint();
    this.placePlaying();
    this.highlight(null);
    this.showLookOptions();
    this.drawHistory();
    this.raycaster.params.Points = { threshold: n > 800 ? 0.16 : 0.3 };
    this.fit();
    // Keep the selection if that track is still here
    const still = this.selectedId != null && this.shown.some((s) => s.t.id === this.selectedId);
    if (!still) this.selectedId = null;
    this.setPath(this.path); // selects again too
    if (!still) this.select(null, false);
  }

  tracks(): CloudTrack[] { return this.shown.map((s) => s.t); }

  /** The matches for a track in the cloud (by id), as for a selection: easy mixes first, then tempo nudges. */
  matchesFor(id: string | number): CloudMatch[] {
    const hit = this.shown.find((s) => s.t.id === id);
    return hit ? this.matches(hit.t) : [];
  }

  /** A random track to play after `id` (radio): one that mixes easily, or failing that one needing a tempo nudge,
   * avoiding `recent` and the trail (a trail track only when no other one mixes); when nothing relates, any track. */
  relativeOf(id: string | number | null, recent: Set<string | number>): CloudTrack | null {
    const pick = <T,>(list: T[]) => (list.length ? list[Math.floor(Math.random() * list.length)] : null);
    // Random, but tracks sharing more tags with this one are likelier (all shared: 7 times as likely as none)
    const weighted = (list: CloudMatch[]) => {
      if (!list.length) return null;
      const w = list.map((m) => 1 + 6 * (m.like ?? 0));
      let r = Math.random() * w.reduce((a, b) => a + b, 0);
      for (let i = 0; i < list.length; i++) if ((r -= w[i]) <= 0) return list[i].track;
      return list[list.length - 1].track;
    };
    const found = id == null ? [] : this.matchesFor(id).filter((m) => !recent.has(m.track.id));
    const of = (tone: string, used: boolean) => weighted(found.filter((m) => m.tone === tone && !!m.used === used));
    return of('easy', false) ?? of('nudge', false) ?? of('creative', false) ?? of('easy', true) ?? of('nudge', true)
      ?? pick(this.shown.map((s) => s.t).filter((t) => t.id !== id && !recent.has(t.id)));
  }

  matches(t: CloudTrack): CloudMatch[] {
    const out: CloudMatch[] = [];
    const used = new Set(this.path);
    for (const { t: o } of this.shown) {
      if (o.id === t.id) continue;
      if (keysFit(t.camelot, o.camelot)) {
        const gap = tempoGap(t, o);
        if (gap <= 8) out.push({ track: o, tone: gap <= 3 ? 'easy' : 'nudge', tempo: gap, used: used.has(o.id), ...tagLikeness(t, o) });
      } else if (this.looks.creativeKeys) {
        // a bolder key change: only with the tempo close, so the key is the only stretch
        const move = creativeMove(t.camelot, o.camelot);
        const gap = move ? tempoGap(t, o) : Infinity;
        if (gap <= 3) out.push({ track: o, tone: 'creative', tempo: gap, used: used.has(o.id), move: move!, ...tagLikeness(t, o) });
      }
    }
    const e = (o: CloudTrack) => (o.energy && t.energy ? Math.abs(o.energy - t.energy) : 1);
    const order = { easy: 0, nudge: 1, creative: 2 };
    // Closer tempo, closer energy and more tags in common come first
    const cost = (m: CloudMatch) => m.tempo / 3 + e(m.track) - TAG_WEIGHT * (m.like ?? 0);
    // Tracks already on the trail last, so they aren't used again unless nothing else fits
    return out.sort((a, b) => (a.used !== b.used ? (a.used ? 1 : -1)
      : a.tone === b.tone ? cost(a) - cost(b) : order[a.tone] - order[b.tone]));
  }

  // onSelect's `fresh` is false when the same track is selected again (e.g. when the cloud is redrawn),
  // so a page can autoplay only on a new choice
  select(id: string | number | null, fly = true) {
    const fresh = id !== this.selectedId;
    this.selectedId = id;
    const hit = id == null ? null : this.shown.find((s) => s.t.id === id) ?? null;
    if (this.lines) { this.scene.remove(this.lines); this.lines.geometry.dispose(); (this.lines.material as THREE.Material).dispose(); this.lines = null; }
    clearGroup(this.names);
    this.offDots.clear();
    const alpha = this.points?.geometry.getAttribute('alpha') as THREE.BufferAttribute | undefined;
    if (!hit) {
      this.ring.visible = false;
      this.restAlpha();
      this.onSelect?.(null, [], fresh);
      return;
    }
    const found = this.matches(hit.t);
    const near = new Set(found.map((m) => m.track.id));
    // The tracks that get a line (40 best not already on the trail)
    const linked = [...found.filter((x) => !x.used && x.tone !== 'creative').slice(0, 40), ...found.filter((x) => !x.used && x.tone === 'creative').slice(0, 25)];
    const linkedIds = new Set(linked.map((m) => m.track.id));
    if (alpha) {
      const used = new Set(this.path);
      this.shown.forEach((s, i) => {
        const keep = s.t.id === id || linkedIds.has(s.t.id) || s.t.id === this.playingId;
        if (this.onlyLinked && !keep) { (alpha.array as Float32Array)[i] = 0; this.offDots.add(i); return; }
        (alpha.array as Float32Array)[i] = s.t.id === id ? 1 : near.has(s.t.id) && !used.has(s.t.id) ? 0.95 : used.has(s.t.id) ? 0.6 : 0.18;
      });
      alpha.needsUpdate = true;
    }
    // Lines to the 40 best: cyan for easy mixes, amber for a tempo nudge
    const pts: number[] = [], cols: number[] = [];
    const cyan = new THREE.Color('#22d3ee'), amber = new THREE.Color('#fcd34d'), rose = new THREE.Color(CREATIVE_COLOUR);
    const name = (t: CloudTrack) => { const s = `${t.artist ? `${t.artist} - ` : ''}${t.title}`; return s.length > 48 ? `${s.slice(0, 46)}…` : s; };
    const tag = (t: CloudTrack, p: THREE.Vector3, colour: string, height: number) => {
      const l = label(name(t), colour, height, true, true);
      (l.material as THREE.SpriteMaterial).sizeAttenuation = false; // the same size on screen at any zoom, so it can be read
      l.center.set(0.5, -0.35); // sits just above its dot
      l.position.copy(p);
      this.names.add(l);
    };
    if (this.showNames) tag(hit.t, hit.p, '#ffffff', 0.034); // first, so it wins when names would overlap
    for (const m of linked) {
      const p = this.shown.find((s) => s.t.id === m.track.id)!.p;
      const c = m.tone === 'easy' ? cyan : m.tone === 'creative' ? rose : amber;
      pts.push(...hit.p.toArray(), ...p.toArray());
      cols.push(c.r, c.g, c.b, c.r, c.g, c.b);
      if (this.showNames) tag(m.track, p, m.tone === 'easy' ? '#67e8f9' : m.tone === 'creative' ? '#fda4af' : '#fcd34d', 0.024);
    }
    if (pts.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
      this.lines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.75, depthWrite: false }));
      this.scene.add(this.lines);
    }
    this.ring.position.copy(hit.p);
    this.ring.visible = true;
    if (fly) this.flight = { from: this.controls.target.clone(), to: hit.p.clone(), start: performance.now() };
    this.untouched = false;
    this.onSelect?.(hit.t, found, fresh);
  }

  /** A dotted trail through these tracks in order (a playlist being built), numbered at each stop and
   * brightening towards the end, so you can see where it's heading in key, BPM and energy. [] clears it. */
  setPath(ids: (string | number)[]) {
    this.path = ids.slice();
    clearGroup(this.trail);
    const at = new Map(this.shown.map((s) => [s.t.id, s.p]));
    const stops = this.path.map((id, i) => ({ n: i + 1, p: at.get(id) })).filter((s): s is { n: number; p: THREE.Vector3 } => !!s.p);
    if (stops.length > 1) {
      // A thick dashed line drawn over the dots: violet at the start, white at the latest track
      const g = new LineGeometry();
      g.setPositions(stops.flatMap((s) => s.p.toArray()));
      const from = new THREE.Color('#a855f7'), to = new THREE.Color('#ffffff'), cols: number[] = [];
      stops.forEach((_, i) => { const c = from.clone().lerp(to, i / (stops.length - 1)); cols.push(c.r, c.g, c.b); });
      g.setColors(cols);
      this.trailMat = new LineMaterial({ vertexColors: true, linewidth: 3, dashed: true, dashSize: 0.32, gapSize: 0.2, transparent: true, depthTest: false, depthWrite: false });
      this.trailMat.resolution.set(this.box.clientWidth || 1, this.box.clientHeight || 1);
      const line = new Line2(g, this.trailMat);
      line.computeLineDistances();
      line.renderOrder = 8;
      this.trail.add(line);
    } else this.trailMat = null;
    stops.forEach((s, i) => {
      const l = label(String(s.n), i === stops.length - 1 ? '#ffffff' : '#e9d5ff', 0.55, true);
      l.position.copy(s.p).add(new THREE.Vector3(0, 0.5, 0));
      this.trail.add(l);
    });
    // Redraw the selection's lines and dimming with the new trail (not counted as a new choice)
    if (this.selectedId != null) this.select(this.selectedId, false);
    else this.restAlpha();
  }

  // Nothing selected: every dot bright, or with a trail, the rest a little dimmer so the trail stands out
  private restAlpha() {
    const alpha = this.points?.geometry.getAttribute('alpha') as THREE.BufferAttribute | undefined;
    if (!alpha) return;
    const used = new Set(this.path);
    this.shown.forEach((s, i) => { (alpha.array as Float32Array)[i] = !used.size || used.has(s.t.id) ? 1 : 0.45; });
    alpha.needsUpdate = true;
  }

  // Back to the whole cloud
  overview() {
    this.flight = { from: this.controls.target.clone(), to: CENTRE.clone(), start: performance.now() };
  }

  private hitAt(e: PointerEvent | MouseEvent): { t: CloudTrack; p: THREE.Vector3 } | null {
    if (!this.points) return null;
    const r = this.renderer.domElement.getBoundingClientRect();
    const v = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(v, this.camera);
    const hits = this.raycaster.intersectObject(this.points).filter((h) => h.index == null || !this.offDots.has(h.index));
    if (!hits.length) return null;
    // Nearest to the pointer, not the nearest to the camera
    const best = hits.reduce((a, b) => ((b.distanceToRay ?? 0) < (a.distanceToRay ?? 0) ? b : a));
    return best.index != null ? this.shown[best.index] : null;
  }

  private onMove = (e: PointerEvent) => {
    if (e.buttons) return this.hideTip();
    const hit = this.hitAt(e);
    this.renderer.domElement.style.cursor = hit ? 'pointer' : 'grab';
    this.listHover = null;
    if ((hit ? hit.t.id : null) !== this.hoverId) {
      this.showHover(hit);
      this.onHover?.(hit ? hit.t : null);
    }
    if (!hit) return this.hideTip();
    const r = this.box.getBoundingClientRect();
    this.tip.textContent = this.tipText(hit.t);
    this.placeTip(e.clientX - r.left, e.clientY - r.top);
  };
  private hideTip = () => { this.tip.style.display = 'none'; };
  private onLeave = () => {
    this.hideTip();
    if (this.hoverId != null && !this.listHover) { this.showHover(null); this.onHover?.(null); }
  };
  private onDown = (e: PointerEvent) => {
    this.down = { x: e.clientX, y: e.clientY };
    if (e.button === 2) this.rightDown = { x: e.clientX, y: e.clientY };
    this.renderer.domElement.focus({ preventScroll: true });
  };
  private onContextMenu = (e: MouseEvent) => {
    if (!this.onContext) return;
    e.preventDefault();
    const d = this.rightDown;
    this.rightDown = null;
    if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6) return; // the end of a right-drag (moving the view)
    const hit = this.hitAt(e);
    if (hit) this.onContext(hit.t, e.clientX, e.clientY);
  };
  private onUp = (e: PointerEvent) => {
    // A click, not the end of a drag
    if (!this.down || Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y) > 6 || e.button !== 0) return;
    this.down = null;
    const hit = this.hitAt(e);
    if (hit) this.select(hit.t.id);
  };
  private onDblClick = (e: MouseEvent) => {
    const hit = this.hitAt(e);
    if (hit) this.onDouble?.(hit.t);
  };

  private fit() {
    const w = this.box.clientWidth, h = this.box.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = `${w}px`;
    this.renderer.domElement.style.height = `${h}px`;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.trailMat?.resolution.set(w, h);
    // Before the first drag: stand back far enough to see the whole wheel, further on narrow (phone) screens
    if (this.untouched) {
      const dir = this.camera.position.clone().sub(this.controls.target).normalize();
      this.camera.position.copy(this.controls.target).addScaledVector(dir, 31 / Math.min(1, Math.pow(w / h, 0.75)));
    }
    if (this.points) {
      const scale = (h * this.renderer.getPixelRatio()) / (2 * Math.tan((this.camera.fov * Math.PI) / 360));
      (this.points.material as THREE.ShaderMaterial).uniforms.scale.value = scale;
    }
  }

  private lastFrame = performance.now();
  private loop = () => {
    this.frame = requestAnimationFrame(this.loop);
    // Hidden (another tab is showing): don't draw. (offsetParent is null in full screen too, so not that)
    if (!this.box.getClientRects().length) return;
    const now = performance.now(), dt = Math.min(0.1, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    if (this.points) (this.points.material as THREE.ShaderMaterial).uniforms.time.value = now / 1000;
    this.stepDrift(dt);
    if (this.looks.history && this.historyLine && now - this.historyDrawn > 30000) this.drawHistory(); // keep fading
    if (this.flight) {
      const k = Math.min(1, (performance.now() - this.flight.start) / 700);
      const ease = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
      const next = this.flight.from.clone().lerp(this.flight.to, ease);
      this.camera.position.add(next.clone().sub(this.controls.target)); // move the camera with its target
      this.controls.target.copy(next);
      if (k === 1) this.flight = null;
    }
    if (this.turn) {
      const k = Math.min(1, (performance.now() - this.turn.start) / 650);
      const ease = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
      const { from, to } = this.turn;
      const sph = new THREE.Spherical(from.radius, from.phi + (to.phi - from.phi) * ease, from.theta + (to.theta - from.theta) * ease);
      this.camera.position.copy(this.controls.target).add(new THREE.Vector3().setFromSpherical(sph));
      if (k === 1) this.turn = null;
    }
    if (this.names.children.length) this.declutter();
    // The playing track's dot swells with the beat (a little bigger than the rest even between beats)
    const hit = this.beat && this.playIndex >= 0 ? this.beat() : 0;
    const size = this.points?.geometry.getAttribute('size') as THREE.BufferAttribute | undefined;
    if (size && this.baseSize && this.playIndex >= 0 && this.playIndex < this.baseSize.length) {
      (size.array as Float32Array)[this.playIndex] = this.baseSize[this.playIndex] * (1.4 + hit * 1.6);
      size.needsUpdate = true;
    }
    if (this.ring.visible) {
      // The aurora drifts all the time, and swells on the beat when the selected track is the one playing
      const onBeat = this.selectedId != null && this.selectedId === this.playingId && this.beat ? hit : 0;
      this.ring.material.uniforms.time.value = performance.now() / 1000;
      this.ring.material.uniforms.beat.value = onBeat;
      const s = 1.1 + onBeat * 0.3 + Math.sin(performance.now() / 900) * 0.04;
      this.ring.scale.set(s, s, 1);
      this.ring.quaternion.copy(this.camera.quaternion); // always faces you
    }
    // A track pointed at in the page's list: its name follows the dot as the view moves
    if (this.listHover) {
      const v = this.listHover.p.clone().project(this.camera);
      if (v.z < 1) {
        this.tip.textContent = this.tipText(this.listHover.t);
        this.placeTip(((v.x + 1) / 2) * this.box.clientWidth, ((1 - v.y) / 2) * this.box.clientHeight);
      } else this.hideTip();
    }
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  };

  // Name labels that would overlap one already shown are hidden (the selected track first, then the best matches),
  // so close together they don't turn into a smudge; zooming in spreads them out and more appear
  private declutter() {
    const w = this.box.clientWidth, h = this.box.clientHeight;
    const k = h / (2 * Math.tan((this.camera.fov * Math.PI) / 360)); // screen pixels per unit of a fixed-size sprite
    const placed: number[][] = [];
    const v = new THREE.Vector3();
    for (const o of this.names.children as THREE.Sprite[]) {
      v.copy(o.position).project(this.camera);
      if (v.z > 1) { o.visible = false; continue; } // behind the camera
      const x = ((v.x + 1) / 2) * w, y = ((1 - v.y) / 2) * h;
      const W = o.scale.x * k * 0.92, H = o.scale.y * k; // the text, not the canvas's side padding
      const r = [x - W / 2 - 3, y - 1.25 * H, x + W / 2 + 3, y - 0.45 * H];
      o.visible = !placed.some((q) => r[0] < q[2] && r[2] > q[0] && r[1] < q[3] && r[3] > q[1]);
      if (o.visible) placed.push(r);
    }
  }

  dispose() {
    cancelAnimationFrame(this.frame);
    this.resize.disconnect();
    this.controls.dispose();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
      mats.forEach((x) => { (x as THREE.SpriteMaterial).map?.dispose(); x.dispose(); });
    });
    this.renderer.dispose();
    this.renderer.domElement.removeEventListener('keydown', this.onKey);
    this.renderer.domElement.removeEventListener('contextmenu', this.onContextMenu);
    this.renderer.domElement.remove();
    this.tip.remove();
    this.bar.remove();
    this.legend.remove();
    document.removeEventListener('pointerdown', this.closeMenu);
    document.removeEventListener('fullscreenchange', this.onFullscreen);
  }
}
