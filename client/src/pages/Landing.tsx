import { useEffect, useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import MixGrid from '../components/MixGrid';
import { fetchMixes, fetchSite, siteMediaUrl } from '../utils/api';
import type { SiteSettings } from '../utils/api';
import type { Mix } from '../types';
import { KINDS, KIND_ORDER, kindOf } from '../types';
import { playerPadding } from '../utils/layout';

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

  // One item per section, in section order: the admin's featured pick, else the newest online one
  const featured = KIND_ORDER.flatMap((k) => {
    const online = items.filter((m) => kindOf(m) === k && m.online !== 0);
    const pick = online.find((m) => m.featured === 1)
      ?? online.sort((a, b) => b.uploadDate.localeCompare(a.uploadDate))[0];
    return pick ? [pick] : [];
  });

  return (
    <div className="library-page min-h-screen text-white">
      <div className="max-w-7xl mx-auto px-4 pt-[230px] pb-32 flex flex-col gap-10" style={playerPadding(currentMix !== null)}>
        {/* Introduction */}
        {site && (
          <section className="glass rounded-xl p-5 sm:p-6 flex flex-col sm:flex-row gap-5 sm:gap-6 items-start">
            {site.intro_photo && (
              <img
                src={siteMediaUrl(site.intro_photo)}
                alt="Robbie, aka DJ Sinnerji"
                className="w-full sm:w-56 md:w-64 aspect-square object-cover rounded-lg flex-shrink-0"
              />
            )}
            <div className="flex flex-col gap-3 min-w-0">
              {site.intro_title ? (
                <h1 className="text-2xl sm:text-3xl font-black text-cyan-400/80 colour-cycle">{site.intro_title}</h1>
              ) : (
                <h1 className="sr-only">Sonicwomb</h1>
              )}
              {site.intro_text.split(/\n\s*\n/).map((para, i) => (
                <p key={i} className="text-gray-300 leading-relaxed whitespace-pre-line">{para}</p>
              ))}
            </div>
          </section>
        )}

        {/* Sections */}
        <section className="grid grid-cols-1 sm:grid-cols-3 gap-4" aria-label="Browse">
          {KIND_ORDER.map((k) => {
            const count = items.filter((m) => kindOf(m) === k).length;
            return (
              <Link
                key={k}
                to={KINDS[k].listPath}
                className="relative glass rounded-xl overflow-hidden group p-6 min-h-[11rem] flex flex-col justify-end transition-transform hover:scale-[1.02] active:scale-[0.98]"
              >
                <div className="absolute inset-0 flex items-center justify-center pointer-events-none" aria-hidden="true">
                  <svg viewBox="0 0 100 100" className="h-28 w-28 text-white opacity-[0.12] transition-all duration-300 group-hover:opacity-30 group-hover:scale-110" fill="currentColor">
                    <path d="M30 14 L84 50 L30 86 Z" strokeLinejoin="round" stroke="currentColor" strokeWidth="8" />
                  </svg>
                </div>
                <div className="relative">
                  <h2 className="text-2xl font-black text-white group-hover:text-cyan-400 transition-colors">{KINDS[k].plural}</h2>
                  <p className="text-sm text-gray-400">{KINDS[k].hint}</p>
                  {!loading && (
                    <p className="text-xs text-gray-500 mt-1">
                      {count} {(count === 1 ? KINDS[k].label : KINDS[k].plural).toLowerCase()} →
                    </p>
                  )}
                </div>
              </Link>
            );
          })}
        </section>

        {/* Featured: one per section */}
        <section>
          <h2 className="text-xs uppercase tracking-widest text-gray-500 mb-4">Featured</h2>
          <MixGrid
            mixes={featured}
            currentMix={currentMix}
            onPlay={handlePlay}
            loading={loading}
            error={error}
            showKind
            emptyText="Nothing uploaded yet."
          />
        </section>
      </div>
    </div>
  );
}
