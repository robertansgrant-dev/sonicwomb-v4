import { useEffect, useLayoutEffect, useRef, useState, useCallback } from 'react';
import MixGrid from '../components/MixGrid';
import { fetchMixes, fetchSite, siteMediaUrl } from '../utils/api';
import type { SiteSettings } from '../utils/api';
import type { Mix } from '../types';
import { KIND_ORDER, kindOf } from '../types';

interface Props {
  currentMix: Mix | null;
  onPlay: (mix: Mix) => void;
}

export default function Landing({ currentMix, onPlay }: Props) {
  const [site, setSite] = useState<SiteSettings | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const introRef = useRef<HTMLElement>(null);
  const [padTop, setPadTop] = useState<number | null>(null);
  const [items, setItems] = useState<Mix[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchSite().then(setSite).catch(() => null);
    fetchMixes()
      .then(setItems)
      .catch(() => setError('Could not load the library.'))
      .finally(() => setLoading(false));
  }, []);

  const handlePlay = useCallback((mix: Mix) => {
    if (currentMix?.id !== mix.id) {
      setItems((prev) => prev.map((m) => (m.id === mix.id ? { ...m, play_count: (m.play_count ?? 0) + 1 } : m)));
    }
    onPlay(mix);
  }, [currentMix, onPlay]);

  // The admin's featured pick for each section (online only), in section order; nothing is shown by default
  const featured = KIND_ORDER.flatMap((k) =>
    items.filter((m) => kindOf(m) === k && m.featured === 1 && m.online !== 0)
  );

  // Centre the intro on the womb/speaker logo behind the page (a fixed image sized to the window).
  // The class padding above is only the fallback until this has measured.
  useLayoutEffect(() => {
    const align = () => {
      const womb = document.getElementById('womb-watermark');
      const box = boxRef.current;
      const intro = introRef.current;
      if (!womb || !box || !intro) return;
      const logo = womb.getBoundingClientRect();
      const logoCentre = logo.top + logo.height / 2 + window.scrollY;
      const boxTop = box.getBoundingClientRect().top + window.scrollY;
      const currentPad = parseFloat(getComputedStyle(box).paddingTop);
      // How far the intro sits below the top of the content (i.e. below any Featured cards)
      const introOffset = intro.getBoundingClientRect().top + window.scrollY - boxTop - currentPad;
      const pad = logoCentre - intro.offsetHeight / 2 - boxTop - introOffset;
      setPadTop(Math.max(120, Math.round(pad)));
    };
    align();
    const observer = new ResizeObserver(align);
    if (introRef.current) observer.observe(introRef.current);
    window.addEventListener('resize', align);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', align);
    };
  }, [site, featured.length]);

  return (
    <div className="library-page min-h-screen text-white">
      {/* Top padding clears the SONICWOMB strip and the audio player strip, so no extra player padding here */}
      <div
        ref={boxRef}
        className="max-w-3xl mx-auto px-4 pt-[730px] lg:pt-[calc(50vh+100px)] pb-32 flex flex-col gap-8"
        style={padTop !== null ? { paddingTop: padTop } : undefined}
      >
        <h1 className="sr-only">Sonicwomb</h1>

        {/* Featured: one per section, only when the admin has picked something */}
        {featured.length > 0 && (
          <section>
            <h2 className="readable text-xs uppercase tracking-widest text-gray-300 mb-3">Featured</h2>
            <MixGrid
              mixes={featured}
              currentMix={currentMix}
              onPlay={handlePlay}
              loading={loading}
              error={error}
              showKind
              singleColumn
            />
          </section>
        )}

        {/* Introduction, at the foot of the page in smaller text (shadowed to read over the fractals) */}
        {site && (
          <section ref={introRef} className="readable flex flex-col items-center gap-4 text-center text-sm">
            {site.intro_photo && (
              <img
                src={siteMediaUrl(site.intro_photo)}
                alt="Robbie, aka DJ Sinnerji"
                className="w-24 sm:w-28 aspect-square object-cover rounded-lg flex-shrink-0 shadow-[0_0_24px_rgba(0,0,0,0.8)]"
              />
            )}
            <div className="flex flex-col items-center gap-3 min-w-0 max-w-md [text-wrap:balance]">
              {site.intro_title && (
                <h2 className="text-lg font-black text-cyan-400 colour-cycle">{site.intro_title}</h2>
              )}
              {site.intro_text
                .split(/\n\s*\n/)
                .map((para) => para.replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').trim())
                .filter(Boolean)
                .map((para, i) => (
                  <p
                    key={i}
                    className={`leading-relaxed whitespace-pre-line ${i === 0 ? 'text-base text-white' : 'text-gray-200'}`}
                  >
                    {/* Keep hyphenated words like "long-form" and "Psy-chill" on one line */}
                    {para.split(/(\S+-\S+)/).map((part, j) =>
                      j % 2 ? <span key={j} className="whitespace-nowrap">{part}</span> : part
                    )}
                  </p>
                ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
