import { useEffect, useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import MixGrid from '../components/MixGrid';
import { fetchMixes, fetchSite, siteMediaUrl } from '../utils/api';
import type { SiteSettings } from '../utils/api';
import type { Mix } from '../types';
import { KINDS, KIND_ORDER, kindOf } from '../types';

interface Props {
  currentMix: Mix | null;
  onPlay: (mix: Mix) => void;
}

export default function Landing({ currentMix, onPlay }: Props) {
  const [site, setSite] = useState<SiteSettings | null>(null);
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

  return (
    <div className="library-page min-h-screen text-white">
      {/* Top padding clears the SONICWOMB strip and the audio player strip, so no extra player padding here */}
      <div className="max-w-3xl mx-auto px-4 pt-[160px] sm:pt-[300px] lg:pt-[430px] pb-32 flex flex-col gap-8">
        {/* Introduction: transparent, with a soft shadow so it reads over the fractals */}
        {site && (
          <section className="readable flex flex-col sm:flex-row gap-5 sm:gap-6 items-start">
            {site.intro_photo && (
              <img
                src={siteMediaUrl(site.intro_photo)}
                alt="Robbie, aka DJ Sinnerji"
                className="w-40 sm:w-48 aspect-square object-cover rounded-lg flex-shrink-0 shadow-[0_0_24px_rgba(0,0,0,0.8)]"
              />
            )}
            <div className="flex flex-col gap-3 min-w-0">
              {site.intro_title ? (
                <h1 className="text-2xl sm:text-3xl font-black text-cyan-400 colour-cycle">{site.intro_title}</h1>
              ) : (
                <h1 className="sr-only">Sonicwomb</h1>
              )}
              {site.intro_text.split(/\n\s*\n/).map((para, i) => (
                <p key={i} className="text-white leading-relaxed whitespace-pre-line">{para}</p>
              ))}
            </div>
          </section>
        )}

        {/* Sections: wide, slim bars in one column */}
        <nav className="flex flex-col gap-3" aria-label="Browse">
          {KIND_ORDER.map((k) => {
            const count = items.filter((m) => kindOf(m) === k).length;
            return (
              <Link
                key={k}
                to={KINDS[k].listPath}
                className="glass rounded-xl group flex items-center gap-4 px-4 sm:px-5 py-3 transition-transform hover:scale-[1.01] active:scale-[0.99]"
              >
                <svg viewBox="0 0 100 100" className="h-9 w-9 flex-shrink-0 text-cyan-400 opacity-70 transition-opacity group-hover:opacity-100" fill="currentColor" aria-hidden="true">
                  <path d="M30 14 L84 50 L30 86 Z" strokeLinejoin="round" stroke="currentColor" strokeWidth="8" />
                </svg>
                <p className="min-w-0 flex-1 truncate">
                  <span className="text-lg sm:text-xl font-black text-white group-hover:text-cyan-400 transition-colors">{KINDS[k].plural}</span>
                  <span className="text-sm text-gray-300"> · {KINDS[k].hint}</span>
                </p>
                {!loading && (
                  <span className="text-sm text-gray-300 tabular-nums whitespace-nowrap">{count} →</span>
                )}
              </Link>
            );
          })}
        </nav>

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
      </div>
    </div>
  );
}
