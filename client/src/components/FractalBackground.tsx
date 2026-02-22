import { useEffect, useRef, useCallback } from 'react';
import {
  createFractalState,
  pickNewTarget,
  renderJulia,
  type FractalState,
} from '../utils/fractal';

// Resolution — 0.45 keeps it smooth; raise toward 0.6 on fast machines
const RENDER_SCALE = 0.45;

// Zoom — at 60fps this takes ~42 seconds to reach MAX_ZOOM
const ZOOM_SPEED = 0.003;
const MAX_ZOOM = 2000;

// Color cycling — full revolution every ~6 seconds at 60fps
const HUE_SPEED = 1.0;

// Julia parameter lerp (settles within first ~2s of each cycle)
const C_LERP = 0.002;

// Pan — very slow drift so the zoom feels like exploring, not static
const PAN_LERP = 0.0006;

// Every 18 seconds, nudge the pan target slightly so the dive keeps evolving
const PAN_SHIFT_INTERVAL = 18000;

// Crossfade duration when cycling to a new region (frames)
const BLEND_FRAMES = 60;

// If this many consecutive frames are >85% black, we've dived into the solid
// interior — force an immediate reset before the screen goes fully dark.
const BLACK_FRAME_LIMIT = 30;

export default function FractalBackground() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stateRef = useRef<FractalState>(createFractalState());
  const rafRef = useRef<number>(0);
  const imageDataRef = useRef<ImageData | null>(null);

  // Crossfade state
  const prevCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const blendFramesRef = useRef(0);

  // Pan shift timer
  const lastPanShiftRef = useRef(0);

  // Black-screen watchdog
  const blackFramesRef = useRef(0);

  const doReset = useCallback((canvas: HTMLCanvasElement, ts: number) => {
    const ctx = canvas.getContext('2d');
    const state = stateRef.current;

    // Snapshot current frame so we can crossfade out of it
    const snap = document.createElement('canvas');
    snap.width = canvas.width;
    snap.height = canvas.height;
    if (ctx) snap.getContext('2d')!.drawImage(canvas, 0, 0);
    prevCanvasRef.current = snap;
    blendFramesRef.current = BLEND_FRAMES;

    // Jump to a fresh region
    state.zoom = 1;
    state.panX = 0;
    state.panY = 0;
    const t = pickNewTarget();
    state.cx = t.cx;
    state.cy = t.cy;
    state.cxTarget = t.cx;
    state.cyTarget = t.cy;
    state.panXTarget = t.panX;
    state.panYTarget = t.panY;
    lastPanShiftRef.current = ts;
    blackFramesRef.current = 0;
  }, []);

  const animate = useCallback((ts: number) => {
    try {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const state = stateRef.current;
      state.time = ts;

      // Cycle hue continuously
      state.hue = (state.hue + HUE_SPEED) % 360;

      // Lerp Julia parameter toward target
      state.cx += (state.cxTarget - state.cx) * C_LERP * 60;
      state.cy += (state.cyTarget - state.cy) * C_LERP * 60;

      // Slowly drift pan toward target
      state.panX += (state.panXTarget - state.panX) * PAN_LERP * 60;
      state.panY += (state.panYTarget - state.panY) * PAN_LERP * 60;

      // Continuously zoom in
      state.zoom *= (1 + ZOOM_SPEED);

      // Periodically nudge the pan target so the dive keeps wandering.
      // Nudge is proportional to 1/zoom so the on-screen displacement stays
      // roughly constant (~15px) regardless of depth — no jarring jumps.
      if (ts - lastPanShiftRef.current > PAN_SHIFT_INTERVAL) {
        const nudge = 0.06 / state.zoom;
        state.panXTarget = state.panX + (Math.random() - 0.5) * nudge;
        state.panYTarget = state.panY + (Math.random() - 0.5) * nudge;
        lastPanShiftRef.current = ts;
      }

      // When max zoom reached, crossfade to a fresh region
      if (state.zoom >= MAX_ZOOM) {
        doReset(canvas, ts);
      }

      const { width, height } = canvas;
      if (
        !imageDataRef.current ||
        imageDataRef.current.width !== width ||
        imageDataRef.current.height !== height
      ) {
        imageDataRef.current = ctx.createImageData(width, height);
      }

      const blackFraction = renderJulia(
        imageDataRef.current.data,
        width,
        height,
        state.cx,
        state.cy,
        state.hue,
        state.zoom,
        state.panX,
        state.panY,
      );
      ctx.putImageData(imageDataRef.current, 0, 0);

      // Crossfade: overlay the previous frame, fading it out over BLEND_FRAMES
      if (blendFramesRef.current > 0 && prevCanvasRef.current) {
        ctx.globalAlpha = blendFramesRef.current / BLEND_FRAMES;
        ctx.drawImage(prevCanvasRef.current, 0, 0);
        ctx.globalAlpha = 1;
        blendFramesRef.current--;
      }

      // Black-screen watchdog — if we've dived into the solid interior, escape
      if (blackFraction > 0.85) {
        blackFramesRef.current++;
        if (blackFramesRef.current >= BLACK_FRAME_LIMIT) doReset(canvas, ts);
      } else {
        blackFramesRef.current = 0;
      }
    } catch (err) {
      console.error('[FractalBackground] animate error:', err);
    } finally {
      // Always re-schedule — the journey must never end
      rafRef.current = requestAnimationFrame(animate);
    }
  }, [doReset]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const resize = () => {
      canvas.width = Math.floor(window.innerWidth * RENDER_SCALE);
      canvas.height = Math.floor(window.innerHeight * RENDER_SCALE);
      imageDataRef.current = null;
    };

    resize();
    rafRef.current = requestAnimationFrame(animate);

    const observer = new ResizeObserver(resize);
    observer.observe(document.documentElement);

    // If the tab was hidden (RAF suspended) and comes back, restart the loop
    const handleVisibility = () => {
      if (!document.hidden) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = requestAnimationFrame(animate);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      cancelAnimationFrame(rafRef.current);
      observer.disconnect();
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [animate]);

  return (
    <canvas
      ref={canvasRef}
      style={{
        position: 'fixed',
        inset: 0,
        width: '100vw',
        height: '100vh',
        zIndex: -1,
        imageRendering: 'auto', // smooth bilinear upscaling — no pixel blocks
      }}
    />
  );
}
