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
}

export interface CloudMatch { track: CloudTrack; tone: 'easy' | 'nudge'; tempo: number; used?: boolean } // used: already on the trail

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
uniform float scale;
varying vec3 vTint;
varying float vAlpha;
varying float vPx;
void main() {
  vTint = tint;
  vAlpha = alpha;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = size * scale / -mv.z;
  vPx = gl_PointSize;
  gl_Position = projectionMatrix * mv;
}`;
const FRAGMENT = `
varying vec3 vTint;
varying float vAlpha;
varying float vPx;
void main() {
  float d = length(gl_PointCoord - 0.5);
  if (d > 0.5) discard;
  // The soft edge is about 1.5 screen pixels whatever the dot's size, so dots stay crisp when you zoom right in
  // (small far-off dots keep the old softer edge)
  float soft = max(1.5 / max(vPx, 1.0), 0.0);
  float edge = smoothstep(0.5, 0.5 - min(soft, 0.14), d);
  float core = smoothstep(0.3, 0.0, d);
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
  private ring = auroraRing();
  private hoverRing = ringSprite('#f0abfc', '#e879f9'); // the track under the pointer, or under it in the page's list
  private hoverId: string | number | null = null;
  private listHover: { t: CloudTrack; p: THREE.Vector3 } | null = null; // shown from the page's list: its tip follows the dot
  private onHover?: (t: CloudTrack | null) => void;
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

  constructor(private box: HTMLElement, opts: { onSelect?: (t: CloudTrack | null, matches: CloudMatch[], fresh: boolean) => void; onDouble?: (t: CloudTrack) => void; onHover?: (t: CloudTrack | null) => void } = {}) {
    this.onSelect = opts.onSelect;
    this.onDouble = opts.onDouble;
    this.onHover = opts.onHover;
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

    const el = this.renderer.domElement;
    el.addEventListener('pointermove', this.onMove);
    el.addEventListener('pointerdown', this.onDown);
    el.addEventListener('pointerup', this.onUp);
    el.addEventListener('pointerleave', this.onLeave);
    el.addEventListener('dblclick', this.onDblClick);
    // Keys once the cloud has been clicked: ← → turn a segment, T top, S side, A angled
    el.tabIndex = 0;
    el.style.outline = 'none';
    el.addEventListener('keydown', this.onKey);
    this.addViewButtons();
    this.resize = new ResizeObserver(() => this.fit());
    this.resize.observe(box);
    this.fit();
    this.loop();
  }

  // Key wheel round the floor, BPM rings, and an energy scale up the middle
  private addGuides() {
    const guide = new THREE.LineBasicMaterial({ color: 0x22d3ee, transparent: true, opacity: 0.22 });
    for (const bpm of [90, 120, 150]) {
      const r = R_IN + ((bpm - BPM_LOW) / (BPM_HIGH - BPM_LOW)) * (R_OUT - R_IN);
      const pts = Array.from({ length: 97 }, (_, i) => new THREE.Vector3(Math.sin((i / 96) * Math.PI * 2) * r, FLOOR, -Math.cos((i / 96) * Math.PI * 2) * r));
      this.scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), guide));
      const l = label(`${bpm} BPM`, '#67e8f9', 0.55);
      l.position.set(0, FLOOR + 0.35, -r);
      this.scene.add(l);
    }
    const spokes: THREE.Vector3[] = [];
    for (let n = 1; n <= 12; n++) {
      const a = ((n - 1) / 12) * Math.PI * 2;
      spokes.push(new THREE.Vector3(Math.sin(a) * R_IN * 0.8, FLOOR, -Math.cos(a) * R_IN * 0.8), new THREE.Vector3(Math.sin(a) * (R_OUT + 0.6), FLOOR, -Math.cos(a) * (R_OUT + 0.6)));
      for (const b of [false, true]) {
        const s = ((n - 1 + (b ? 0.25 : -0.25)) / 12) * Math.PI * 2;
        const l = label(`${n}${b ? 'B' : 'A'}`, b ? '#f0abfc' : '#a5f3fc', 0.75);
        l.position.set(Math.sin(s) * (R_OUT + 1.4), FLOOR, -Math.cos(s) * (R_OUT + 1.4));
        this.scene.add(l);
      }
    }
    this.scene.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(spokes), new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.07 })));
    const axis = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.25 });
    this.scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, FLOOR, 0), new THREE.Vector3(0, 7.2, 0)]), axis));
    for (const e of [1, 4, 7, 10]) {
      const l = label(`E${e}`, ENERGY_COLOURS[e], 0.6);
      l.position.set(0.6, (e - 5.5) * 1.35, 0);
      this.scene.add(l);
    }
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
    // Names on the selected track and every track it's connected to
    const tick = document.createElement('label');
    tick.title = 'Show the names of the selected track and every track it is connected to';
    Object.assign(tick.style, {
      display: 'flex', alignItems: 'center', gap: '5px', padding: '4px 9px', borderRadius: '6px', cursor: 'pointer',
      border: '1px solid rgba(255,255,255,0.18)', background: 'rgba(0,0,0,0.6)', color: '#d1d5db', lineHeight: '1.2',
    });
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = this.showNames;
    box.style.margin = '0';
    box.style.accentColor = '#22d3ee';
    box.addEventListener('click', (e) => e.stopPropagation());
    box.addEventListener('change', () => this.setLabels(box.checked));
    tick.append(box, document.createTextNode('Labels'));
    bar.appendChild(tick);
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
    if (this.facingLabel) this.facingLabel.textContent = `${this.facing}A · ${this.facing}B`;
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

  setTracks(tracks: CloudTrack[]) {
    this.shown = [];
    this.hidden = 0;
    for (const t of tracks) {
      const p = placeOf(t);
      if (p) this.shown.push({ t, p }); else this.hidden++;
    }
    if (this.points) { this.scene.remove(this.points); this.points.geometry.dispose(); (this.points.material as THREE.Material).dispose(); }
    const n = this.shown.length;
    const pos = new Float32Array(n * 3), tint = new Float32Array(n * 3), size = new Float32Array(n), alpha = new Float32Array(n);
    const c = new THREE.Color();
    this.index = new Map(this.shown.map((s, i) => [s.t.id, i]));
    this.shown.forEach(({ t, p }, i) => {
      p.toArray(pos, i * 3);
      c.set(ENERGY_COLOURS[t.energy ?? 0] ?? ENERGY_COLOURS[0]).toArray(tint, i * 3);
      // Smaller dots when there are thousands, so the cloud doesn't turn into a blob
      size[i] = n > 800 ? (t.big ? 0.45 : 0.24) : n > 200 ? (t.big ? 0.6 : 0.38) : t.big ? 0.8 : 0.58;
      alpha[i] = 1;
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('tint', new THREE.BufferAttribute(tint, 3));
    g.setAttribute('size', new THREE.BufferAttribute(size, 1));
    g.setAttribute('alpha', new THREE.BufferAttribute(alpha, 1));
    this.baseSize = size.slice();
    this.playIndex = -1;
    this.placePlaying();
    this.highlight(null);
    const m = new THREE.ShaderMaterial({ vertexShader: VERTEX, fragmentShader: FRAGMENT, uniforms: { scale: { value: 1 } }, transparent: true, depthWrite: false });
    this.points = new THREE.Points(g, m);
    this.scene.add(this.points);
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
    const found = id == null ? [] : this.matchesFor(id).filter((m) => !recent.has(m.track.id));
    const of = (tone: string, used: boolean) => found.filter((m) => m.tone === tone && !!m.used === used).map((m) => m.track);
    return pick(of('easy', false)) ?? pick(of('nudge', false)) ?? pick(of('easy', true)) ?? pick(of('nudge', true))
      ?? pick(this.shown.map((s) => s.t).filter((t) => t.id !== id && !recent.has(t.id)));
  }

  matches(t: CloudTrack): CloudMatch[] {
    const out: CloudMatch[] = [];
    const used = new Set(this.path);
    for (const { t: o } of this.shown) {
      if (o.id === t.id || !keysFit(t.camelot, o.camelot)) continue;
      const gap = tempoGap(t, o);
      if (gap <= 8) out.push({ track: o, tone: gap <= 3 ? 'easy' : 'nudge', tempo: gap, used: used.has(o.id) });
    }
    const e = (o: CloudTrack) => (o.energy && t.energy ? Math.abs(o.energy - t.energy) : 1);
    // Tracks already on the trail last, so they aren't used again unless nothing else fits
    return out.sort((a, b) => (a.used !== b.used ? (a.used ? 1 : -1)
      : a.tone === b.tone ? a.tempo / 3 + e(a.track) - (b.tempo / 3 + e(b.track)) : a.tone === 'easy' ? -1 : 1));
  }

  // onSelect's `fresh` is false when the same track is selected again (e.g. when the cloud is redrawn),
  // so a page can autoplay only on a new choice
  select(id: string | number | null, fly = true) {
    const fresh = id !== this.selectedId;
    this.selectedId = id;
    const hit = id == null ? null : this.shown.find((s) => s.t.id === id) ?? null;
    if (this.lines) { this.scene.remove(this.lines); this.lines.geometry.dispose(); (this.lines.material as THREE.Material).dispose(); this.lines = null; }
    clearGroup(this.names);
    const alpha = this.points?.geometry.getAttribute('alpha') as THREE.BufferAttribute | undefined;
    if (!hit) {
      this.ring.visible = false;
      this.restAlpha();
      this.onSelect?.(null, [], fresh);
      return;
    }
    const found = this.matches(hit.t);
    const near = new Set(found.map((m) => m.track.id));
    if (alpha) {
      const used = new Set(this.path);
      this.shown.forEach((s, i) => { (alpha.array as Float32Array)[i] = s.t.id === id ? 1 : near.has(s.t.id) && !used.has(s.t.id) ? 0.95 : used.has(s.t.id) ? 0.6 : 0.18; });
      alpha.needsUpdate = true;
    }
    // Lines to the 40 best: cyan for easy mixes, amber for a tempo nudge
    const pts: number[] = [], cols: number[] = [];
    const cyan = new THREE.Color('#22d3ee'), amber = new THREE.Color('#fcd34d');
    const name = (t: CloudTrack) => { const s = `${t.artist ? `${t.artist} - ` : ''}${t.title}`; return s.length > 48 ? `${s.slice(0, 46)}…` : s; };
    const tag = (t: CloudTrack, p: THREE.Vector3, colour: string, height: number) => {
      const l = label(name(t), colour, height, true, true);
      (l.material as THREE.SpriteMaterial).sizeAttenuation = false; // the same size on screen at any zoom, so it can be read
      l.center.set(0.5, -0.35); // sits just above its dot
      l.position.copy(p);
      this.names.add(l);
    };
    if (this.showNames) tag(hit.t, hit.p, '#ffffff', 0.034); // first, so it wins when names would overlap
    for (const m of found.filter((x) => !x.used).slice(0, 40)) {
      const p = this.shown.find((s) => s.t.id === m.track.id)!.p;
      const c = m.tone === 'easy' ? cyan : amber;
      pts.push(...hit.p.toArray(), ...p.toArray());
      cols.push(c.r, c.g, c.b, c.r, c.g, c.b);
      if (this.showNames) tag(m.track, p, m.tone === 'easy' ? '#67e8f9' : '#fcd34d', 0.024);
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
    const hits = this.raycaster.intersectObject(this.points);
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
  private onDown = (e: PointerEvent) => { this.down = { x: e.clientX, y: e.clientY }; this.renderer.domElement.focus({ preventScroll: true }); };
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

  private loop = () => {
    this.frame = requestAnimationFrame(this.loop);
    // Hidden (another tab is showing): don't draw. (offsetParent is null in full screen too, so not that)
    if (!this.box.getClientRects().length) return;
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
    this.renderer.domElement.remove();
    this.tip.remove();
    this.bar.remove();
    document.removeEventListener('fullscreenchange', this.onFullscreen);
  }
}
