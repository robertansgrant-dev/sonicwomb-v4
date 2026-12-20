import { useLayoutEffect, useState } from 'react';

// Lays the words themselves out as a shape: a heart, or a plain rectangle. Each text row is intersected with the heart curve
// (two pieces across the lobes, one below), filled with words measured in the real font, and
// justified so the row edges trace the outline. The font stays a fixed readable size and the
// heart is sized so the words exactly fill it (more rows = a clearer heart shape).

const MAX_WIDTH = 760;
const fontSizeFor = (viewport: number) => (viewport < 640 ? 15 : 17);
const LINE_HEIGHT = 1.28;
const FONT = (size: number) => `700 ${size}px Arimo, Helvetica, Arial, sans-serif`;

// Words wrapped in **double asterisks** are shown one size bigger
const LEAD_SCALE = 1.2;
const LEAD = '\u0001'; // internal prefix marking a bigger word (a control character never typed)

function parseWords(text: string): string[] {
  const out: string[] = [];
  let lead = false;
  for (let token of text.split(/\s+/).filter(Boolean)) {
    if (token.startsWith('**')) {
      lead = true;
      token = token.slice(2);
    }
    const closes = token.endsWith('**');
    if (closes) token = token.slice(0, -2);
    if (token) out.push(lead ? LEAD + token : token);
    if (closes) lead = false;
  }
  return out;
}

// Classic heart: x = 16 sin³t, y = 13 cos t − k(5 cos 2t + 2 cos 3t + cos 4t).
// LOBE_DEPTH (k) sets how pronounced the top bumps are: 1 = classic deep dip, lower = gentler.
const LOBE_DEPTH = 0.6;
const HEART: [number, number][] = Array.from({ length: 480 }, (_, i) => {
  const t = (i / 480) * Math.PI * 2;
  const shape = 5 * Math.cos(2 * t) + 2 * Math.cos(3 * t) + Math.cos(4 * t);
  return [16 * Math.sin(t) ** 3, 13 * Math.cos(t) - LOBE_DEPTH * shape];
});
const Y_TOP = Math.max(...HEART.map(([, y]) => y));
const Y_BOTTOM = Math.min(...HEART.map(([, y]) => y));
const HEART_ASPECT = (Y_TOP - Y_BOTTOM) / 32; // heart height / width
const RECT_ASPECT = 0.28; // rectangle height / width (wide landscape)

// 'band': a wide strip, full width (up to BAND_MAX_WIDTH) and only as tall as the text needs
export type TextShape = 'heart' | 'rect' | 'band';
const BAND_MAX_WIDTH = 1300;
const ASPECT: Record<TextShape, number> = { heart: HEART_ASPECT, rect: RECT_ASPECT, band: 0 };

interface Segment { left: number; top: number; width: number; words: string[]; fill: number }

// The horizontal pieces of the heart at height `py` (px from the top), as [left, right] in px
function rowIntervals(py: number, width: number, height: number): [number, number][] {
  const y = Y_TOP - (py / height) * (Y_TOP - Y_BOTTOM);
  const xs: number[] = [];
  for (let i = 0; i < HEART.length; i++) {
    const [x1, y1] = HEART[i];
    const [x2, y2] = HEART[(i + 1) % HEART.length];
    if ((y1 <= y && y < y2) || (y2 <= y && y < y1)) xs.push(x1 + ((y - y1) / (y2 - y1)) * (x2 - x1));
  }
  xs.sort((a, b) => a - b);
  const toPx = (x: number) => ((x + 16) / 32) * width;
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < xs.length; i += 2) out.push([toPx(xs[i]), toPx(xs[i + 1])]);
  return out;
}

function layout(shape: TextShape, words: string[], size: number, width: number, height: number, measure: (s: string) => number) {
  const lineHeight = size * LINE_HEIGHT;
  const space = measure(' ');
  const inset = shape === 'heart' ? size * 0.55 : 0;
  const intervals = (py: number): [number, number][] =>
    shape === 'heart' ? rowIntervals(py, width, height) : [[0, width]];
  const segments: Segment[] = [];
  let next = 0;
  for (let top = 0; top + lineHeight <= height && next < words.length; top += lineHeight) {
    // A row only counts where the heart is that wide across the whole line height
    const a = intervals(top + lineHeight * 0.2);
    const b = intervals(top + lineHeight * 0.8);
    const pieces = a
      .map(([l, r]) => {
        const match = b.find(([l2, r2]) => r2 > l && l2 < r);
        return match ? [Math.max(l, match[0]) + inset, Math.min(r, match[1]) - inset] : null;
      })
      .filter((p): p is number[] => p !== null && p[1] - p[0] > size * 1.6);
    for (const [left, right] of pieces) {
      const room = right - left;
      const line: string[] = [];
      let used = 0;
      while (next < words.length) {
        const w = measure(words[next]);
        const needed = used === 0 ? w : used + space + w;
        if (needed > room) break;
        line.push(words[next]);
        used = needed;
        next++;
      }
      if (line.length) segments.push({ left, top, width: room, words: line, fill: used / room });
    }
  }
  return { segments, fits: next >= words.length };
}

interface Props {
  paragraphs: string[];
  shape?: TextShape;
  bandWidth?: number; // band only: target width in px (e.g. to match an image above it)
  bandRows?: number; // band only: scale the text to the largest size that fits this many rows
}

export default function HeartText({ paragraphs, shape = 'heart', bandWidth, bandRows }: Props) {
  const [viewport, setViewport] = useState(() => window.innerWidth);
  const [fontsReady, setFontsReady] = useState(false);
  const [result, setResult] = useState<{ size: number; width: number; segments: Segment[] } | null>(null);

  useLayoutEffect(() => {
    const onResize = () => setViewport(window.innerWidth);
    window.addEventListener('resize', onResize);
    document.fonts?.load(FONT(16)).then(() => setFontsReady(true), () => setFontsReady(true));
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useLayoutEffect(() => {
    const words = parseWords(paragraphs.join(' ♥ '));
    const ctx = document.createElement('canvas').getContext('2d');
    if (!ctx || !words.length) return;
    let size = fontSizeFor(viewport);
    const maxWidth = Math.min(shape === 'band' ? bandWidth ?? BAND_MAX_WIDTH : MAX_WIDTH, viewport - 24);
    ctx.font = FONT(size);
    const measure = (s: string) => {
      if (!s.startsWith(LEAD)) return ctx.measureText(s).width;
      ctx.font = FONT(size * LEAD_SCALE);
      const w = ctx.measureText(s.slice(1)).width;
      ctx.font = FONT(size);
      return w;
    };
    // A band has no height limit: it takes as many rows as the text needs at that width
    const solve = (w: number) =>
      layout(shape, words, size, w, shape === 'band' ? 100000 : Math.round(w * ASPECT[shape]), measure);
    if (shape === 'band' && bandRows) {
      // Largest text size that keeps the intro within `bandRows` lines at the band width
      const rowsAt = (s: number) => {
        size = s;
        ctx.font = FONT(s);
        return solve(maxWidth).segments.length;
      };
      let lo = 8;
      let hi = 60;
      while (hi - lo > 0.25) {
        const mid = (lo + hi) / 2;
        if (rowsAt(mid) <= bandRows) lo = mid;
        else hi = mid;
      }
      rowsAt(lo);
    }
    // Very long intros on narrow screens: shrink the text until it fits the widest heart allowed
    while (size > 9 && !solve(maxWidth).fits) {
      size -= 0.5;
      ctx.font = FONT(size);
    }
    // Smallest shape that still holds every word (a band simply uses the full width)
    let lo = 120;
    let hi = maxWidth;
    while (shape !== 'band' && hi - lo > 2) {
      const mid = (lo + hi) / 2;
      if (solve(mid).fits) hi = mid;
      else lo = mid;
    }
    let w = Math.round(hi);
    if (shape === 'band' && bandWidth === undefined) {
      // Same number of rows, but narrow slightly if that makes the last line fuller
      // (skipped when the band must match a given width exactly)
      const rows = (r: ReturnType<typeof solve>) => r.segments.length;
      const full = solve(maxWidth);
      let bestFill = full.segments[full.segments.length - 1].fill;
      for (let cand = maxWidth - 2; cand >= maxWidth * 0.8; cand -= 2) {
        const r = solve(cand);
        if (rows(r) !== rows(full)) break;
        const fill = r.segments[r.segments.length - 1].fill;
        if (fill > bestFill + 0.01) {
          bestFill = fill;
          w = cand;
        }
      }
    }
    if (shape === 'rect') {
      // Try slightly wider blocks and keep the one whose last line is fullest
      let bestFill = -1;
      for (let cand = w; cand <= Math.min(maxWidth, w * 1.3); cand += 2) {
        const r = solve(cand);
        const fill = r.fits ? r.segments[r.segments.length - 1].fill : -1;
        if (fill > bestFill + 0.01) {
          bestFill = fill;
          w = cand;
        }
        if (fill > 0.92) break;
      }
    }
    setResult({ size, width: w, segments: solve(w).segments });
  }, [paragraphs, shape, bandWidth, bandRows, viewport, fontsReady]);

  const width = result?.width ?? Math.min(shape === 'band' ? bandWidth ?? BAND_MAX_WIDTH : MAX_WIDTH, viewport - 24);
  const lastRow = result?.segments[result.segments.length - 1];
  const height =
    shape === 'band'
      ? (lastRow ? lastRow.top + result!.size * LINE_HEIGHT : 0)
      : Math.round(width * ASPECT[shape]);

  const text = paragraphs.join(' ').replace(/\*\*/g, '');
  return (
    // A band can be wider than its column; without auto margins the flex parent centres the overflow
    <div className={shape === 'band' ? 'relative flex-shrink-0' : 'relative mx-auto'} style={{ width, height }}>
      <p className="sr-only">{text}</p>
      {result?.segments.map((seg, i) => {
        const last = i === result.segments.length - 1;
        // Rectangle: every row edge to edge. Heart: centre a lone word or the final row.
        const centre = shape === 'heart'
          ? last || seg.words.length <= 2
          : seg.words.length === 1 || (last && seg.fill < 0.75); // rect and band
        return (
          <div
            key={i}
            aria-hidden="true"
            className="absolute whitespace-nowrap text-white"
            style={{
              left: seg.left,
              top: seg.top,
              width: seg.width,
              fontSize: result.size,
              lineHeight: LINE_HEIGHT,
              fontFamily: 'Arimo, Helvetica, Arial, sans-serif',
              fontWeight: 700,
              // Justify full rows so the edges trace the heart; centre a lone word or the final row
              textAlign: centre ? 'center' : 'justify',
              textAlignLast: centre ? 'center' : 'justify',
              whiteSpace: 'normal',
            }}
          >
            {seg.words.map((w, j) => (
              <span key={j}>
                {j > 0 && ' '}
                {w.startsWith(LEAD) ? <span style={{ fontSize: `${LEAD_SCALE}em` }}>{w.slice(1)}</span> : w}
              </span>
            ))}
          </div>
        );
      })}
    </div>
  );
}
