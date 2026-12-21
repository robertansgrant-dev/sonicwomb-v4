import { useEffect, useState } from 'react';

// Where the letters start and end inside the SONICWOMB banner picture (fractions of its width).
// Found once by scanning the picture for its first and last columns with any bright pixels.
let letterSpan: { left: number; right: number } | null = null;

export function getLetterSpan(strip: HTMLImageElement): { left: number; right: number } {
  if (letterSpan) return letterSpan;
  if (!strip.complete || !strip.naturalWidth) return { left: 0, right: 1 };
  try {
    const c = document.createElement('canvas');
    c.width = strip.naturalWidth;
    c.height = strip.naturalHeight;
    const g = c.getContext('2d')!;
    g.drawImage(strip, 0, 0);
    const { data } = g.getImageData(0, 0, c.width, c.height);
    const bright = (x: number) => {
      for (let y = 0; y < c.height; y++) {
        const i = (y * c.width + x) * 4;
        if (data[i] + data[i + 1] + data[i + 2] > 60) return true;
      }
      return false;
    };
    let l = 0;
    let r = c.width - 1;
    while (l < r && !bright(l)) l++;
    while (r > l && !bright(r)) r--;
    letterSpan = { left: l / c.width, right: (r + 1) / c.width };
  } catch {
    letterSpan = { left: 0, right: 1 };
  }
  return letterSpan;
}

// Where the banner picture actually sits inside its object-fit: contain box
export function containedBox(el: HTMLImageElement) {
  const r = el.getBoundingClientRect();
  const ratio = el.naturalWidth && el.naturalHeight ? el.naturalHeight / el.naturalWidth : 1;
  const h = Math.min(r.height, r.width * ratio);
  return { top: r.top + (r.height - h) / 2, height: h, width: h / ratio };
}

// Width in px of the visible SONICWOMB letters; undefined until the picture has loaded.
// On wide screens the banner is limited by its height, so the letters are narrower than the window.
export function useLetteringWidth(): number | undefined {
  const [width, setWidth] = useState<number | undefined>(undefined);
  useEffect(() => {
    const strip = document.getElementById('sonicwomb-strip') as HTMLImageElement | null;
    if (!strip) return;
    const measure = () => {
      if (!strip.complete || !strip.naturalWidth) return;
      const span = getLetterSpan(strip);
      setWidth(Math.round(containedBox(strip).width * (span.right - span.left)));
    };
    measure();
    window.addEventListener('resize', measure);
    strip.addEventListener('load', measure);
    return () => {
      window.removeEventListener('resize', measure);
      strip.removeEventListener('load', measure);
    };
  }, []);
  return width;
}
