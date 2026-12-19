import { useEffect, useState, useCallback } from 'react';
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
      <div className="max-w-3xl mx-auto px-4 pt-[500px] sm:pt-[500px] lg:pt-[630px] pb-32 flex flex-col gap-8">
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
          <section className="readable flex flex-col items-center gap-4 text-center text-sm">
            {site.intro_photo && (
              <img
                src={siteMediaUrl(site.intro_photo)}
                alt="Robbie, aka DJ Sinnerji"
                className="w-24 sm:w-28 aspect-square object-cover rounded-lg flex-shrink-0 shadow-[0_0_24px_rgba(0,0,0,0.8)]"
              />
            )}
            <div className="flex flex-col items-center gap-2 min-w-0 max-w-xl">
              {site.intro_title && (
                <h2 className="text-lg font-black text-cyan-400 colour-cycle">{site.intro_title}</h2>
              )}
              {site.intro_text.split(/\n\s*\n/).map((para, i) => (
                <p key={i} className="text-gray-200 leading-relaxed whitespace-pre-line">{para}</p>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
