import { useState, useEffect, useCallback, useRef } from 'react';
import { useParams } from 'react-router-dom';
import MixGrid from '../components/MixGrid';
import { fetchMixes } from '../utils/api';
import type { Mix, MixKind } from '../types';
import { GENRES, KINDS, kindOf } from '../types';
import { playerPadding } from '../utils/layout';
import { useLetteringWidth } from '../utils/lettering';

interface Props {
  kind: MixKind;
  currentMix: Mix | null;
  isPlayerPlaying: boolean;
  onPlay: (mix: Mix) => void;
}

export default function Library({ kind, currentMix, isPlayerPlaying, onPlay }: Props) {
  const [mixes, setMixes] = useState<Mix[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [genreFilter, setGenreFilter] = useState<string>('');
  const [search, setSearch] = useState('');
  const letteringWidth = useLetteringWidth();
  const [liveSeconds, setLiveSeconds] = useState(0);
  const liveSecondsRef = useRef(0);
  const { mixId } = useParams();
  const [highlightId, setHighlightId] = useState<number | null>(null);

  useEffect(() => {
    fetchMixes()
      .then((all) => setMixes(all.filter((m) => kindOf(m) === kind)))
      .catch(() => setError(`Could not load ${KINDS[kind].plural.toLowerCase()}.`))
      .finally(() => setLoading(false));
  }, [kind]);

  // Shared link (/mix/:id): scroll to that card and highlight it briefly
  useEffect(() => {
    if (loading || !mixId) return;
    const id = Number(mixId);
    if (!mixes.some((m) => m.id === id)) return;
    setHighlightId(id);
    requestAnimationFrame(() => {
      document.getElementById(`mix-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    const t = setTimeout(() => setHighlightId(null), 4000);
    return () => clearTimeout(t);
  }, [loading, mixId, mixes.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // Reset live counter when the active mix changes
  useEffect(() => {
    liveSecondsRef.current = 0;
    setLiveSeconds(0);
  }, [currentMix?.id]);

  // Tick up every second while playing
  useEffect(() => {
    if (!isPlayerPlaying) return;
    const id = setInterval(() => {
      liveSecondsRef.current += 1;
      setLiveSeconds(liveSecondsRef.current);
    }, 1000);
    return () => clearInterval(id);
  }, [isPlayerPlaying]);

  const handlePlay = useCallback((mix: Mix) => {
    if (currentMix?.id !== mix.id) {
      setMixes((prev) => prev.map((m) => m.id === mix.id ? { ...m, play_count: (m.play_count ?? 0) + 1 } : m));
    }
    onPlay(mix);
  }, [currentMix, onPlay]);

  const filtered = mixes.filter((m) => {
    const matchGenre = genreFilter ? m.genre === genreFilter : true;
    const q = search.toLowerCase();
    const matchSearch = q
      ? m.title.toLowerCase().includes(q) ||
        (m.event ?? '').toLowerCase().includes(q) ||
        (m.genre ?? '').toLowerCase().includes(q) ||
        (m.label ?? '').toLowerCase().includes(q)
      : true;
    return matchGenre && matchSearch;
  });

  return (
    <div className="library-page min-h-screen text-white">
      <div className="px-3 pt-[230px] pb-32" style={playerPadding(currentMix)}>

        {/* Filters: same width as the cards, so the genre box lines up with their left edge */}
        <div className="flex flex-wrap gap-3 mt-[20px] mb-6 mx-auto" style={{ maxWidth: letteringWidth }}>
          <select
            value={genreFilter}
            onChange={(e) => setGenreFilter(e.target.value)}
            className="input-field w-40"
          >
            <option value="">All genres</option>
            {Array.from(new Set(mixes.map((m) => m.genre).filter((g): g is string => Boolean(g))))
              .sort((a, b) => {
                const ai = GENRES.indexOf(a as typeof GENRES[number]);
                const bi = GENRES.indexOf(b as typeof GENRES[number]);
                if (ai !== -1 && bi !== -1) return ai - bi;
                if (ai !== -1) return -1;
                if (bi !== -1) return 1;
                return a.localeCompare(b);
              })
              .map((g) => (
                <option key={g} value={g}>{g}</option>
              ))}
          </select>
          <input
            type="search"
            placeholder="Search…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="input-field flex-1 min-w-0 sm:flex-none sm:w-48"
          />
          {(genreFilter || search) && (
            <button
              onClick={() => { setGenreFilter(''); setSearch(''); }}
              className="text-xs text-gray-400 hover:text-white transition-colors px-3 py-1 rounded border border-gray-700 hover:border-gray-500"
            >
              Clear filters
            </button>
          )}
          <h1 className="ml-auto self-center text-2xl font-black text-cyan-400/70 colour-cycle whitespace-nowrap">
            {filtered.length} {filtered.length !== 1 ? KINDS[kind].plural : KINDS[kind].label}
          </h1>
        </div>

        <MixGrid
          mixes={filtered}
          currentMix={currentMix}
          onPlay={handlePlay}
          loading={loading}
          error={error}
          liveSeconds={liveSeconds}
          highlightId={highlightId}
          emptyText={`No ${KINDS[kind].plural.toLowerCase()} yet.`}
        />
      </div>

    </div>
  );
}
