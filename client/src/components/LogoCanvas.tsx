import { useEffect, useRef, useCallback } from 'react';

// Hue cycles at the same rate as the fractal background
const HUE_SPEED = 1.0;
// Brightness threshold per channel — pixels darker than this are treated as "black"
const BLACK_THRESHOLD = 60;
// Max canvas resolution — keeps pixel loop fast regardless of source image size
const MAX_CANVAS_PX = 400;

interface Props {
  className?: string;
  style?: React.CSSProperties;
  alt?: string;
}

export default function LogoCanvas({ className, style, alt }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rafRef = useRef<number>(0);
  const hueRef = useRef(0);
  const origDataRef = useRef<Uint8ClampedArray | null>(null);
  const blackMaskRef = useRef<Uint8Array | null>(null);
  const imageDataRef = useRef<ImageData | null>(null);

  const animate = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || !origDataRef.current || !blackMaskRef.current || !imageDataRef.current) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    hueRef.current = (hueRef.current + HUE_SPEED) % 360;
    const [r, g, b] = hslToRgb(hueRef.current, 100, 55);

    const src = origDataRef.current;
    const dst = imageDataRef.current.data;
    const mask = blackMaskRef.current;
    const len = mask.length;

    for (let i = 0; i < len; i++) {
      const idx = i * 4;
      if (mask[i]) {
        dst[idx]     = r;
        dst[idx + 1] = g;
        dst[idx + 2] = b;
        dst[idx + 3] = 255;
      } else {
        dst[idx]     = src[idx];
        dst[idx + 1] = src[idx + 1];
        dst[idx + 2] = src[idx + 2];
        dst[idx + 3] = src[idx + 3];
      }
    }

    ctx.putImageData(imageDataRef.current, 0, 0);
    rafRef.current = requestAnimationFrame(animate);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const img = new Image();
    img.src = '/cropped-womb.jpg';
    img.onload = () => {
      // Scale down to MAX_CANVAS_PX on the longest edge for performance
      const scale = Math.min(1, MAX_CANVAS_PX / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.round(img.naturalWidth * scale);
      const h = Math.round(img.naturalHeight * scale);
      canvas.width = w;
      canvas.height = h;

      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(img, 0, 0, w, h);
      const imageData = ctx.getImageData(0, 0, w, h);

      origDataRef.current = new Uint8ClampedArray(imageData.data);
      imageDataRef.current = ctx.createImageData(w, h);

      // Pre-compute black mask — 1 where all channels are below threshold
      const mask = new Uint8Array(w * h);
      const d = imageData.data;
      for (let i = 0; i < w * h; i++) {
        const idx = i * 4;
        if (d[idx] < BLACK_THRESHOLD && d[idx + 1] < BLACK_THRESHOLD && d[idx + 2] < BLACK_THRESHOLD) {
          mask[i] = 1;
        }
      }
      blackMaskRef.current = mask;
      rafRef.current = requestAnimationFrame(animate);
    };

    return () => cancelAnimationFrame(rafRef.current);
  }, [animate]);

  return <canvas ref={canvasRef} className={className} style={style} aria-label={alt} />;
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
