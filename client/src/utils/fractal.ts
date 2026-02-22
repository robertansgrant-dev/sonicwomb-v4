export interface FractalState {
  hue: number;
  cx: number;
  cy: number;
  cxTarget: number;
  cyTarget: number;
  zoom: number;
  panX: number;
  panY: number;
  panXTarget: number;
  panYTarget: number;
  time: number;
}

export function createFractalState(): FractalState {
  return {
    hue: 0,
    cx: -0.7,
    cy: 0.27,
    cxTarget: -0.7,
    cyTarget: 0.27,
    zoom: 1,
    panX: 0,
    panY: 0,
    panXTarget: 0.1,
    panYTarget: 0.4,
    time: 0,
  };
}

export function pickNewTarget(): { cx: number; cy: number; panX: number; panY: number } {
  // Interesting Julia set parameters paired with good zoom-in targets near boundaries
  const presets = [
    { cx: -0.7269, cy: 0.1889, panX: 0.30, panY: 0.15 },
    { cx: -0.4,    cy: 0.6,    panX: 0.00, panY: 0.20 },
    { cx: 0.285,   cy: 0.01,   panX: 0.35, panY: 0.10 },
    { cx: -0.835,  cy: -0.2321, panX: -0.20, panY: 0.30 },
    { cx: -0.7,    cy: 0.27,   panX: 0.10, panY: 0.40 },
    { cx: 0.0,     cy: 0.8,    panX: 0.00, panY: 0.50 },
    { cx: -0.123,  cy: 0.745,  panX: 0.20, panY: 0.30 },
    { cx: -0.391,  cy: -0.587, panX: -0.10, panY: -0.40 },
  ];
  const p = presets[Math.floor(Math.random() * presets.length)];
  // Add a small random offset so each zoom cycle explores a slightly different spot
  const jitter = () => (Math.random() - 0.5) * 0.25;
  return { cx: p.cx, cy: p.cy, panX: p.panX + jitter(), panY: p.panY + jitter() };
}

// Returns the fraction of pixels that are solid black (inside the set).
// Caller can use this to detect a boring/dead frame and force a reset.
export function renderJulia(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  cx: number,
  cy: number,
  hue: number,
  zoom: number = 1,
  panX: number = 0,
  panY: number = 0
): number {
  // Increase iteration depth with zoom so detail stays sharp as we dive
  const maxIter = Math.min(96, Math.floor(64 + Math.log2(Math.max(1, zoom)) * 5));
  const scale = 3.5;
  const offsetX = width / 2;
  const offsetY = height / 2;
  const baseZoom = Math.min(width, height) / scale;
  const effectiveZoom = baseZoom * zoom;

  let blackCount = 0;

  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      let zx = (px - offsetX) / effectiveZoom + panX;
      let zy = (py - offsetY) / effectiveZoom + panY;

      let iter = 0;
      while (iter < maxIter && zx * zx + zy * zy < 4) {
        const tmp = zx * zx - zy * zy + cx;
        zy = 2 * zx * zy + cy;
        zx = tmp;
        iter++;
      }

      const idx = (py * width + px) * 4;
      if (iter === maxIter) {
        blackCount++;
        data[idx] = 0;
        data[idx + 1] = 0;
        data[idx + 2] = 0;
        data[idx + 3] = 255;
      } else {
        const t = iter / maxIter;
        const h = (hue + t * 360) % 360; // full spectrum spread
        const s = 90 + t * 10;            // near-full saturation throughout
        const l = 30 + t * 40;            // bright midrange (30–70%)
        const [r, g, b] = hslToRgb(h, s, l);
        data[idx] = r;
        data[idx + 1] = g;
        data[idx + 2] = b;
        data[idx + 3] = 255;
      }
    }
  }

  return blackCount / (width * height);
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  s /= 100;
  l /= 100;
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) =>
    l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [Math.round(f(0) * 255), Math.round(f(8) * 255), Math.round(f(4) * 255)];
}
