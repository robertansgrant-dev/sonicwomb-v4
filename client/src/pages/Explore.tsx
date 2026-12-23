import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { Mix } from '../types';
import { fetchMixes } from '../utils/api';
import { playerPadding } from '../utils/layout';
import { useLetteringWidth } from '../utils/lettering';
import {
  analyseTrack, energyNear, mixSuggestions, mixVerdict, playDrone, previewUrl, relatedTracks, searchTracks, stopDrone,
  type ExploreTrack, type TrackAnalysis, type Verdict,
} from '../utils/explore';

interface Props {
  currentMix: Mix | null;
}

type View =
  | { kind: 'track'; seed: ExploreTrack; suggestions: ExploreTrack[] }
  | { kind: 'mix'; mix: { id: number; title: string }; seeds: ExploreTrack[]; missing: string[]; suggestions: ExploreTrack[] };

const ENERGY_COLOURS = ['', '#64748b', '#38bdf8', '#22d3ee', '#2dd4bf', '#4ade80', '#a3e635', '#facc15', '#fb923c', '#f87171', '#f472b6'];
const VERDICT_COLOURS: Record<Verdict['tone'], string> = { easy: '#4ade80', nudge: '#fcd34d', clash: '#f87171', unknown: '#9ca3af' };
const SMALL_BUTTON = 'text-xs text-gray-400 hover:text-cyan-400 transition-colors px-2 py-0.5 rounded border border-white/10 hover:border-cyan-400/50';

function clock(s: number) {
  s = Math.max(0, Math.floor(s || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function EnergyBadge({ e }: { e: number | null }) {
  if (!e) return null;
  return (
    <span className="shrink-0 text-[10px] font-bold px-1.5 rounded text-black" style={{ background: ENERGY_COLOURS[e] }} title={`Energy ${e} of 10`}>
      E{e}
    </span>
  );
}

function VerdictChip({ v, className = '' }: { v: Verdict; className?: string }) {
  const c = VERDICT_COLOURS[v.tone];
  return (
    <span className={`shrink-0 text-xs font-semibold px-2 py-0.5 rounded-full ${className}`} style={{ color: c, border: `1px solid ${c}40` }}>
      {v.text}
    </span>
  );
}

// BPM · key · energy, for the line under the title
function Facts({ a }: { a?: TrackAnalysis }) {
  if (!a) return <span className="italic text-gray-500">analysing…</span>;
  if (a.failed) return <span className="italic text-gray-500">no preview</span>;
  return (
    <>
      {a.bpm && (
        <span className="shrink-0">
          {a.bpm} BPM{a.bpmAlt ? <span className="text-gray-500"> (or {a.bpmAlt})</span> : !a.bpmSure ? <span className="text-gray-500">?</span> : null}
        </span>
      )}
      {a.key && (
        <span className="shrink-0" title="Camelot code and key, worked out from the preview: check it by ear with 🎹 Key">
          <span className="text-white">{a.camelot}</span> {a.key}{!a.keySure && <span className="text-gray-500">?</span>}
        </span>
      )}
      <EnergyBadge e={a.energy} />
    </>
  );
}

// Progress bar for the preview that's playing; drag or click to jump (as on the mix cards)
function Seek({ audio }: { audio: HTMLAudioElement }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const update = () => tick((n) => n + 1);
    const events = ['timeupdate', 'durationchange', 'seeked'];
    events.forEach((ev) => audio.addEventListener(ev, update));
    return () => events.forEach((ev) => audio.removeEventListener(ev, update));
  }, [audio]);
  const length = isFinite(audio.duration) ? audio.duration : 30;
  return (
    <div className="relative px-3 pb-2 flex items-center gap-2 text-[10px] tabular-nums text-gray-400" onClick={(e) => e.stopPropagation()}>
      <span>{clock(audio.currentTime)}</span>
      <input
        type="range" min={0} max={length} step={0.1} value={audio.currentTime}
        onChange={(e) => { audio.currentTime = Number(e.target.value); }}
        aria-label="Seek" className="flex-1 min-w-0 accent-cyan-400 h-1 cursor-pointer"
      />
      <span>{clock(length)}</span>
    </div>
  );
}

// One track as a thin row, like the mix cards: ▶, title and a summary line; click to open the details
function TrackRow(props: {
  t: ExploreTrack; a?: TrackAnalysis; verdict?: Verdict; startOpen?: boolean; playing: boolean; keyOn: boolean; audio: HTMLAudioElement;
  onPlay: (t: ExploreTrack) => void; onDig?: (t: ExploreTrack) => void; onKey: (t: ExploreTrack) => void;
}) {
  const { t, a, verdict, playing, keyOn, audio } = props;
  const [open, setOpen] = useState(!!props.startOpen);
  useEffect(() => { if (playing) setOpen(true); }, [playing]);
  const q = encodeURIComponent(`${t.artist} ${t.title}`);
  const accent = a?.energy ? ENERGY_COLOURS[a.energy] : '#22d3ee';
  const detailsId = `explore-${t.id}-details`;

  const onCardClick = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('button, a, input, select, textarea')) return;
    if (window.getSelection()?.toString()) return;
    setOpen((v) => !v);
  };

  return (
    <article
      className={`relative isolate glass rounded-xl overflow-hidden group cursor-pointer transition-shadow duration-700 ${playing ? 'playing-glow' : ''}`}
      onClick={onCardClick}
    >
      {/* Energy accent bar (the mix cards use the genre colour here) */}
      <div className="h-0.5 w-full" style={{ background: `linear-gradient(90deg, ${accent}, transparent)` }} />

      <div className="relative flex items-center gap-3 px-3 py-2.5">
        <div className="flex-1 basis-0 flex justify-start">
          <button
            type="button"
            onClick={() => props.onPlay(t)}
            aria-label={playing ? `Stop ${t.title}` : `Play a preview of ${t.title}`}
            className={`shrink-0 h-9 w-9 rounded-full flex items-center justify-center border transition-colors ${
              playing ? 'text-cyan-400 border-cyan-400/60 bg-cyan-400/10' : 'text-white border-white/20 hover:text-cyan-400 hover:border-cyan-400/60'
            }`}
          >
            <svg viewBox="0 0 100 100" className="h-3.5 w-3.5" fill="currentColor" aria-hidden="true">
              {playing ? <rect x="18" y="18" width="64" height="64" rx="8" />
                : <path d="M30 14 L84 50 L30 86 Z" strokeLinejoin="round" stroke="currentColor" strokeWidth="8" />}
            </svg>
          </button>
        </div>

        <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-controls={detailsId} className="min-w-0 text-center">
          <span className={`block min-w-0 font-bold text-sm sm:text-base leading-tight line-clamp-2 sm:line-clamp-1 break-words transition-colors ${
            playing ? 'text-cyan-400' : 'text-white group-hover:text-cyan-400'
          }`}>
            {t.title}
          </span>
          <span className="mt-0.5 flex flex-wrap items-center justify-center gap-x-2 text-xs text-gray-400 whitespace-nowrap">
            <span className="shrink-0">{t.artist}</span>
            <Facts a={a} />
          </span>
        </button>

        <div className="flex-1 basis-0 flex items-center justify-end gap-3">
          {verdict && <VerdictChip v={verdict} className="hidden md:inline" />}
          <span className="shrink-0 text-gray-500 group-hover:text-cyan-400 transition-colors" aria-hidden="true">{open ? '▴' : '▾'}</span>
        </div>
      </div>

      {playing && <Seek audio={audio} />}

      {open && (
        <div id={detailsId} className="flex flex-col gap-2 px-3 pb-3 pt-2 border-t border-white/5">
          <div className="flex items-start gap-3">
            {t.cover && <img src={t.cover} alt="" loading="lazy" className="h-16 w-16 rounded object-cover shrink-0" />}
            <div className="min-w-0 flex flex-col gap-1 text-xs text-gray-400">
              {verdict && <span className="md:hidden"><VerdictChip v={verdict} /></span>}
              {t.album && <span>Album: <span className="text-gray-300">{t.album}</span></span>}
              {t.related_to && <span className="text-fuchsia-300/90">Goes with {t.related_to.length} of its tracks: {t.related_to.join(' · ')}</span>}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="ml-auto flex flex-wrap gap-2">
              {props.onDig && <button type="button" onClick={() => props.onDig!(t)} className={SMALL_BUTTON}>Tracks like this ▸</button>}
              {a?.key && (
                <button type="button" onClick={() => props.onKey(t)} aria-pressed={keyOn} title={`Play a soft chord in ${a.key} to check the key by ear`}
                  className={`${SMALL_BUTTON} ${keyOn ? '!text-cyan-400 !border-cyan-400/60' : ''}`}>🎹 Key</button>
              )}
              <a href={t.link} target="_blank" rel="noopener noreferrer" className={SMALL_BUTTON}>Deezer</a>
              <a href={`https://www.youtube.com/results?search_query=${q}`} target="_blank" rel="noopener noreferrer" className={SMALL_BUTTON}>YouTube</a>
              <a href={`https://www.beatport.com/search?q=${q}`} target="_blank" rel="noopener noreferrer" className={SMALL_BUTTON}>Beatport</a>
              <a href={`https://bandcamp.com/search?q=${q}`} target="_blank" rel="noopener noreferrer" className={SMALL_BUTTON}>Bandcamp</a>
            </div>
          </div>
        </div>
      )}
    </article>
  );
}

export default function Explore({ currentMix }: Props) {
  const letteringWidth = useLetteringWidth();
  const [params, setParams] = useSearchParams();
  const [mixes, setMixes] = useState<Mix[]>([]);
  const [query, setQuery] = useState('');
  const [alts, setAlts] = useState<ExploreTrack[]>([]);
  const [view, setView] = useState<View | null>(null);
  const [status, setStatus] = useState<{ text: string; error?: boolean }>({ text: '' });
  const [analysis, setAnalysis] = useState<Record<number, TrackAnalysis>>({});
  const [playingId, setPlayingId] = useState<number | null>(null);
  const [keyId, setKeyId] = useState<number | null>(null);
  const [sort, setSort] = useState('mix');
  const [easyOnly, setEasyOnly] = useState(false);
  const [nearOnly, setNearOnly] = useState(false);
  const [compareId, setCompareId] = useState<number | null>(null);
  const audio = useMemo(() => new Audio(), []);
  const alive = useRef(true);

  useEffect(() => {
    fetchMixes().then((all) => setMixes(all.filter((m) => m.online !== 0 && (m.tracklist_items?.length ?? 0) >= 2))).catch(() => {});
  }, []);

  // Stop the preview and the key chord when leaving the page; stop the preview when the site player starts
  useEffect(() => {
    alive.current = true;
    const onOtherPlay = (e: Event) => { if (e.target !== audio) { audio.pause(); setPlayingId(null); } };
    const onEnded = () => setPlayingId(null);
    document.addEventListener('play', onOtherPlay, true);
    audio.addEventListener('ended', onEnded);
    return () => {
      alive.current = false;
      document.removeEventListener('play', onOtherPlay, true);
      audio.removeEventListener('ended', onEnded);
      audio.pause();
      stopDrone();
    };
  }, [audio]);

  const analyseAll = useCallback((list: ExploreTrack[]) => {
    for (const t of list) {
      analyseTrack(t.id).then((a) => { if (alive.current) setAnalysis((prev) => (prev[t.id] ? prev : { ...prev, [t.id]: a })); });
    }
  }, []);

  // What's shown follows the address (?mix=10 or ?track=123), so results can be shared and Back works
  const mixParam = params.get('mix'), trackParam = params.get('track');
  useEffect(() => {
    let cancelled = false;
    if (mixParam) {
      const title = mixes.find((m) => m.id === Number(mixParam))?.title;
      setView(null);
      setStatus({ text: `Looking up ${title ? `the tracks in ${title}` : 'the tracks in that mix'} and what goes with them… (up to half a minute the first time)` });
      mixSuggestions(Number(mixParam)).then((d) => {
        if (cancelled) return;
        setView({ kind: 'mix', ...d });
        setCompareId(d.seeds[d.seeds.length - 1]?.id ?? null);
        setSort('votes');
        setStatus({ text: `Found ${d.seeds.length} of its ${d.seeds.length + d.missing.length} tracks on Deezer${d.missing.length ? ` (not found: ${d.missing.join(' · ')})` : ''}.` });
        analyseAll([...d.seeds, ...d.suggestions]);
      }).catch((e: Error) => !cancelled && setStatus({ text: e.message, error: true }));
    } else if (trackParam) {
      setStatus({ text: 'Finding tracks that go with it…' });
      relatedTracks(Number(trackParam)).then((d) => {
        if (cancelled) return;
        setView({ kind: 'track', ...d });
        setCompareId(d.seed.id);
        setSort((s) => (s === 'votes' ? 'mix' : s));
        setStatus({ text: d.suggestions.length ? '' : 'Deezer has no related tracks for this one.' });
        analyseAll([d.seed, ...d.suggestions]);
      }).catch((e: Error) => !cancelled && setStatus({ text: e.message, error: true }));
    } else {
      setView(null);
      setStatus({ text: '' });
    }
    return () => { cancelled = true; };
  }, [mixParam, trackParam, analyseAll]); // eslint-disable-line react-hooks/exhaustive-deps

  const search = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const q = query.trim();
    if (!q) return;
    setStatus({ text: 'Searching…' });
    try {
      const hits = await searchTracks(q);
      if (!hits.length) return setStatus({ text: `Nothing found for "${q}". Try fewer words, or just the artist.`, error: true });
      setAlts(hits.slice(1));
      setParams({ track: String(hits[0].id) });
    } catch (err) { setStatus({ text: (err as Error).message, error: true }); }
  };

  const play = async (t: ExploreTrack) => {
    if (playingId === t.id) { audio.pause(); setPlayingId(null); return; }
    setPlayingId(t.id);
    try {
      audio.src = analysis[t.id]?.preview || await previewUrl(t.id);
      document.querySelectorAll('audio').forEach((el) => el.pause()); // the site player
      await audio.play();
    } catch {
      setPlayingId(null);
      setStatus({ text: "Couldn't play that preview.", error: true });
    }
  };
  const toggleKey = (t: ExploreTrack) => {
    if (keyId === t.id) { stopDrone(); setKeyId(null); return; }
    const k = analysis[t.id]?.key;
    if (k) { playDrone(k); setKeyId(t.id); }
  };
  const dig = (t: ExploreTrack) => { setAlts([]); setParams({ track: String(t.id) }); window.scrollTo({ top: 0, behavior: 'smooth' }); };

  const refId = view ? (view.kind === 'track' ? view.seed.id : compareId) : null;
  const ref = refId != null ? analysis[refId] : undefined;
  const shown = useMemo(() => {
    if (!view) return [];
    const list = view.suggestions.map((t, i) => ({ t, i, v: mixVerdict(analysis[t.id], ref) }));
    const by: Record<string, (x: typeof list[number]) => number> = {
      mix: (x) => x.v.score * 1000 + x.i,
      votes: (x) => -(x.t.related_to?.length ?? 0) * 1000 + x.i,
      bpm: (x) => analysis[x.t.id]?.bpm ?? 999,
      energy: (x) => analysis[x.t.id]?.energy ?? 99,
      deezer: (x) => x.i,
    };
    return list
      .filter((x) => (!easyOnly || x.v.tone === 'easy') && (!nearOnly || energyNear(analysis[x.t.id], ref)))
      .sort((a, b) => by[sort](a) - by[sort](b));
  }, [view, analysis, ref, sort, easyOnly, nearOnly]);

  const row = (t: ExploreTrack, opts: { seed?: boolean; verdict?: Verdict } = {}) => (
    <TrackRow key={t.id} t={t} a={analysis[t.id]} verdict={opts.verdict} startOpen={opts.seed} audio={audio}
      playing={playingId === t.id} keyOn={keyId === t.id} onPlay={play} onKey={toggleKey} onDig={opts.seed ? undefined : dig} />
  );

  return (
    <div className="library-page min-h-screen text-white">
      <div className="px-3 pt-[230px] pb-32" style={playerPadding(currentMix)}>
        <div className="mx-auto" style={{ maxWidth: letteringWidth }}>

          {/* Controls: same look as the filter row on the mix pages */}
          <div className="flex flex-wrap gap-3 mt-[20px]">
            <select
              value={mixParam ?? ''}
              onChange={(e) => { setAlts([]); if (e.target.value) setParams({ mix: e.target.value }); }}
              className="input-field sm:w-72"
              aria-label="Start from one of my mixes"
            >
              <option value="">Start from one of my mixes…</option>
              {mixes.map((m) => <option key={m.id} value={m.id}>{m.title} ({m.tracklist_items?.length} tracks)</option>)}
            </select>
            <form onSubmit={search} className="flex gap-2 flex-1 min-w-0 sm:min-w-[16rem]">
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="…or search for any track" aria-label="Search for a track" className="input-field flex-1 min-w-0" />
              <button type="submit" className="shrink-0 text-sm text-gray-300 hover:text-cyan-400 px-3 rounded border border-white/10 hover:border-cyan-400/50 transition-colors">Find</button>
            </form>
          </div>

          {!view && !status.text && (
            <p className="mt-4 text-sm text-gray-400">
              Find tracks that go with the music on Sonicwomb: start from one of my mixes, or search for any track.
              Each one shows its BPM, key and energy, and how easily it would mix in.
            </p>
          )}
          {status.text && <p className={`mt-4 text-sm ${status.error ? 'text-red-400' : 'text-gray-400'}`} role="status">{status.text}</p>}

          {view && (
            <div className="mt-5 flex flex-col gap-3">
              <h2 className="text-xs uppercase tracking-wider text-gray-400">Tracks that go with</h2>
              {view.kind === 'track' ? row(view.seed, { seed: true }) : (
                <div className="glass rounded-xl overflow-hidden">
                  <div className="h-0.5 w-full" style={{ background: 'linear-gradient(90deg, #22d3ee, transparent)' }} />
                  <div className="px-3 py-3 text-center">
                    <div className="font-bold text-sm sm:text-base text-cyan-400">{view.mix.title}</div>
                    <div className="text-xs text-gray-400 mt-0.5">Ranked by how many of its tracks they go with</div>
                  </div>
                </div>
              )}

              {alts.length > 0 && view.kind === 'track' && (
                <select value="" onChange={(e) => e.target.value && setParams({ track: e.target.value })} className="input-field sm:w-96" aria-label="Not this one?">
                  <option value="">Not this one? Other matches…</option>
                  {alts.map((h) => <option key={h.id} value={h.id}>{h.artist} - {h.title}{h.album ? ` (${h.album})` : ''}</option>)}
                </select>
              )}

              <div className="mt-2 flex flex-wrap items-center gap-3 text-sm text-gray-300">
                {view.kind === 'mix' && view.seeds.length > 0 && (
                  <select value={compareId ?? ''} onChange={(e) => setCompareId(Number(e.target.value))} className="input-field sm:w-72" aria-label="Mix after which track">
                    {view.seeds.map((s) => <option key={s.id} value={s.id}>Mix after: {s.artist} - {s.title}</option>)}
                  </select>
                )}
                <select value={sort} onChange={(e) => setSort(e.target.value)} className="input-field w-48" aria-label="Sort">
                  <option value="mix">Best to mix in</option>
                  {view.kind === 'mix' && <option value="votes">Most related</option>}
                  <option value="bpm">BPM</option>
                  <option value="energy">Energy</option>
                  <option value="deezer">Deezer's order</option>
                </select>
                <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={easyOnly} onChange={(e) => setEasyOnly(e.target.checked)} className="accent-cyan-400" /> Only easy mixes</label>
                <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={nearOnly} onChange={(e) => setNearOnly(e.target.checked)} className="accent-cyan-400" /> Energy within ±1</label>
                <span className="ml-auto text-xs text-gray-500">{shown.length} tracks</span>
              </div>

              {shown.map(({ t, v }) => row(t, { verdict: v }))}
              {!shown.length && <p className="text-sm text-gray-400">Nothing matches those filters.</p>}
            </div>
          )}

          <p className="mt-8 text-xs text-gray-500 leading-relaxed">
            Keys are in Camelot code: the same number, or one step round the wheel (8A → 7A, 9A or 8B), mixes in key.
            <span className="text-green-400"> Mixes easily</span> = in key and within 3% tempo; <span className="text-amber-300">nudge tempo</span> = in key, within 8%.
            Energy runs from E1 (no beat) through E5 (deep) and E6 (house, techno) to E8–9 (anthems). BPM, key and energy are worked out
            in your browser from each 30-second preview, so they're a good guide rather than gospel: 🎹 Key plays a chord in the detected key to check by ear.
            Suggestions and previews from <a href="https://www.deezer.com" target="_blank" rel="noopener noreferrer" className="text-cyan-400/80 hover:text-cyan-300">Deezer</a>.
          </p>
        </div>
      </div>
    </div>
  );
}
