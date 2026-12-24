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
import { Heart, useLoved } from '../utils/loved';

interface Props {
  currentMix: Mix | null;
}

type View =
  | { kind: 'track'; seed: ExploreTrack; suggestions: ExploreTrack[] }
  | { kind: 'mix'; mix: { id: number; title: string }; seeds: ExploreTrack[]; missing: string[]; suggestions: ExploreTrack[] };

const ENERGY_COLOURS = ['', '#64748b', '#38bdf8', '#22d3ee', '#2dd4bf', '#4ade80', '#a3e635', '#facc15', '#fb923c', '#f87171', '#f472b6'];
const VERDICT_COLOURS: Record<Verdict['tone'], string> = { easy: '#4ade80', nudge: '#fcd34d', clash: '#f87171', unknown: '#9ca3af' };
const SMALL_BUTTON = 'text-center whitespace-nowrap text-xs text-gray-400 hover:text-cyan-400 transition-colors px-2 py-0.5 rounded border border-white/10 hover:border-cyan-400/50';

// Camelot codes: wheel order (1A, 1B, 2A…) and steps apart (same = 0; next number or A↔B = 1)
function camelotParts(c: string | null | undefined): [number, number] | null {
  const m = /^(\d+)([AB])$/.exec(c || '');
  return m ? [Number(m[1]), m[2] === 'B' ? 1 : 0] : null;
}
const camelotOrder = (c: string | null | undefined) => { const p = camelotParts(c); return p ? p[0] * 2 + p[1] : 999; };
function camelotSteps(a: string | null | undefined, b: string | null | undefined): number | null {
  const x = camelotParts(a), y = camelotParts(b);
  if (!x || !y) return null;
  const d = Math.abs(x[0] - y[0]);
  return Math.min(d, 12 - d) + (x[1] === y[1] ? 0 : 1);
}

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
    <span className={`max-w-full text-[11px] sm:text-xs font-semibold px-2 py-0.5 rounded-full ${className}`} style={{ color: c, border: `1px solid ${c}40` }}>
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

// One track per panel, tall enough for its cover: ▶ on the cover, title and details in the middle,
// links on the right (below on phones). Everything shows at once, so nothing needs opening.
function TrackRow(props: {
  t: ExploreTrack; a?: TrackAnalysis; verdict?: Verdict; playing: boolean; keyOn: boolean; audio: HTMLAudioElement; loved: boolean;
  onPlay: (t: ExploreTrack) => void; onDig?: (t: ExploreTrack) => void; onKey: (t: ExploreTrack) => void; onLove: (t: ExploreTrack) => void;
}) {
  const { t, a, verdict, playing, keyOn, audio, loved } = props;
  const q = encodeURIComponent(`${t.artist} ${t.title}`);
  const accent = a?.energy ? ENERGY_COLOURS[a.energy] : '#22d3ee';
  const actions = (
    <>
      {props.onDig && <button type="button" onClick={() => props.onDig!(t)} className={SMALL_BUTTON} title="Find tracks that go with this one">Explore ▸</button>}
      {a?.key && (
        <button type="button" onClick={() => props.onKey(t)} aria-pressed={keyOn} title={`Play a soft chord in ${a.key} to check the key by ear`}
          className={`${SMALL_BUTTON} ${keyOn ? '!text-cyan-400 !border-cyan-400/60' : ''}`}>🎹 Key</button>
      )}
      <a href={t.link} target="_blank" rel="noopener noreferrer" className={SMALL_BUTTON}>Deezer</a>
      <a href={`https://www.youtube.com/results?search_query=${q}`} target="_blank" rel="noopener noreferrer" className={SMALL_BUTTON}>YouTube</a>
      <a href={`https://www.beatport.com/search?q=${q}`} target="_blank" rel="noopener noreferrer" className={SMALL_BUTTON}>Beatport</a>
      <a href={`https://bandcamp.com/search?q=${q}`} target="_blank" rel="noopener noreferrer" className={SMALL_BUTTON}>Bandcamp</a>
    </>
  );

  return (
    <article className={`relative isolate glass rounded-xl overflow-hidden group transition-shadow duration-700 ${playing ? 'playing-glow' : ''}`}>
      {/* Energy accent bar (the mix cards use the genre colour here) */}
      <div className="h-0.5 w-full" style={{ background: `linear-gradient(90deg, ${accent}, transparent)` }} />

      <div className="flex items-center gap-3 p-2.5">
        {/* Cover with the ▶ on it */}
        <div className="relative shrink-0 h-20 w-20 sm:h-24 sm:w-24">
          {t.cover ? <img src={t.cover} alt="" loading="lazy" className="h-full w-full rounded-lg object-cover" />
            : <div className="h-full w-full rounded-lg bg-gradient-to-br from-cyan-900 to-fuchsia-900" />}
          <button
            type="button"
            onClick={() => props.onPlay(t)}
            aria-label={playing ? `Stop ${t.title}` : `Play a preview of ${t.title}`}
            className={`absolute inset-0 m-auto h-9 w-9 rounded-full flex items-center justify-center border backdrop-blur-sm transition-colors ${
              playing ? 'text-cyan-400 border-cyan-400/60 bg-black/60' : 'text-white border-white/30 bg-black/50 hover:text-cyan-400 hover:border-cyan-400/60'
            }`}
          >
            <svg viewBox="0 0 100 100" className="h-3.5 w-3.5" fill="currentColor" aria-hidden="true">
              {playing ? <rect x="18" y="18" width="64" height="64" rx="8" />
                : <path d="M30 14 L84 50 L30 86 Z" strokeLinejoin="round" stroke="currentColor" strokeWidth="8" />}
            </svg>
          </button>
          {/* ♥ in the corner of the cover */}
          <button
            type="button"
            onClick={() => props.onLove(t)}
            aria-pressed={loved}
            aria-label={loved ? `Remove ${t.title} from tracks I love` : `Love ${t.title}`}
            title={loved ? 'Loved: in your ♥ Loved list' : 'Love this track (saved in this browser)'}
            className={`absolute top-0.5 right-0.5 h-8 w-8 rounded-full flex items-center justify-center bg-black/55 backdrop-blur-sm transition-colors ${
              loved ? 'text-pink-500 hover:text-pink-400' : 'text-white/80 hover:text-pink-400'
            }`}
          >
            <Heart on={loved} className="h-5 w-5" />
          </button>
        </div>

        <div className="min-w-0 flex-1 text-center">
          <div className={`font-bold text-sm sm:text-base leading-tight line-clamp-2 break-words ${playing ? 'text-cyan-400' : 'text-white'}`}>{t.title}</div>
          <div className="mt-0.5 flex flex-wrap items-center justify-center gap-x-2 text-xs text-gray-400">
            <span>{t.artist}</span>
            <Facts a={a} />
          </div>
          {(verdict || t.related_to) && (
            <div className="mt-1.5 flex flex-wrap items-center justify-center gap-x-2 gap-y-1">
              {verdict && <VerdictChip v={verdict} />}
              {t.related_to && (
                <span className="text-[11px] text-fuchsia-300/90" title={t.related_to.join('\n')}>
                  goes with {t.related_to.length} of its tracks
                </span>
              )}
            </div>
          )}
        </div>

        {/* Links: beside the details on wide screens */}
        <div className="hidden md:grid grid-cols-2 gap-1.5 shrink-0 w-64">{actions}</div>
      </div>

      {/* …and underneath on phones and tablets */}
      <div className="md:hidden flex flex-wrap justify-center gap-1.5 px-2.5 pb-2.5">{actions}</div>

      {playing && <Seek audio={audio} />}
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
  const [lovedSort, setLovedSort] = useState('added');
  const [copied, setCopied] = useState(false);
  const loved = useLoved();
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
  const mixParam = params.get('mix'), trackParam = params.get('track'), findParam = params.get('find');
  const lovedParam = params.has('loved');
  useEffect(() => {
    let cancelled = false;
    if (lovedParam) {
      setView(null);
      setStatus({ text: '' });
    } else if (findParam && !mixParam && !trackParam) {
      // From a mix's tracklist (?find=Artist - Title): look it up, then show what goes with it
      setView(null);
      setQuery(findParam);
      setStatus({ text: `Looking up ${findParam}…` });
      searchTracks(findParam.replace(/\s+[-–—]\s+/, ' ')).then((hits) => {
        if (cancelled) return;
        if (!hits.length) return setStatus({ text: `Deezer doesn't have "${findParam}". Try searching for just the artist.`, error: true });
        setAlts(hits.slice(1));
        setParams({ track: String(hits[0].id) }, { replace: true });
      }).catch((e: Error) => !cancelled && setStatus({ text: e.message, error: true }));
    } else if (mixParam) {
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
  }, [mixParam, trackParam, findParam, lovedParam, analyseAll]); // eslint-disable-line react-hooks/exhaustive-deps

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

  // Deezer's preview links only work for 15 minutes, so ▶ always gets a fresh one (the server keeps it for
  // 10 minutes), and tries once more if it fails. Only the latest click counts: an earlier one still
  // loading mustn't stop or replace it.
  const playClick = useRef(0);
  const play = async (t: ExploreTrack) => {
    const click = ++playClick.current;
    if (playingId === t.id) { audio.pause(); setPlayingId(null); return; }
    setPlayingId(t.id);
    audio.pause();
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const url = await previewUrl(t.id);
        if (click !== playClick.current) return;
        if (!url) throw new Error('no preview');
        audio.src = url;
        document.querySelectorAll('audio').forEach((el) => el.pause()); // the site player
        await audio.play();
        if (click === playClick.current) setStatus((s) => (s.text === "Couldn't play that preview." ? { text: '' } : s));
        return;
      } catch (e) {
        if (click !== playClick.current || (e as Error).name === 'AbortError') return; // another ▶ took over
      }
    }
    setPlayingId(null);
    setStatus({ text: "Couldn't play that preview.", error: true });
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
      // Nearest key to the track it's mixing after first, then round the wheel (plain wheel order without one)
      key: (x) => {
        const c = analysis[x.t.id]?.camelot;
        if (!c) return 1e7 + x.i;
        return (camelotSteps(c, ref?.camelot) ?? 0) * 1e5 + camelotOrder(c) * 100 + x.i;
      },
      deezer: (x) => x.i,
    };
    return list
      .filter((x) => (!easyOnly || x.v.tone === 'easy') && (!nearOnly || energyNear(analysis[x.t.id], ref)))
      .sort((a, b) => by[sort](a) - by[sort](b));
  }, [view, analysis, ref, sort, easyOnly, nearOnly]);

  const love = (t: ExploreTrack) => loved.toggle(t.artist, t.title, t);
  const row = (t: ExploreTrack, opts: { seed?: boolean; verdict?: Verdict } = {}) => (
    <TrackRow key={t.id} t={t} a={analysis[t.id]} verdict={opts.verdict} audio={audio}
      playing={playingId === t.id} keyOn={keyId === t.id} onPlay={play} onKey={toggleKey} onDig={opts.seed ? undefined : dig}
      loved={loved.isLoved(t.artist, t.title, t.id)} onLove={love} />
  );

  // ---- ♥ Loved list (?loved): hearts from tracklists only have a name, so look those up on Deezer, one at a time
  const looking = useRef(new Set<string>());
  useEffect(() => {
    if (!lovedParam) return;
    const todo = loved.list.filter((l) => !l.track && !l.missing && !looking.current.has(l.key));
    (async () => {
      for (const l of todo) {
        looking.current.add(l.key);
        try {
          const hits = await searchTracks(`${l.artist} ${l.title}`.trim());
          loved.resolve(l.key, hits[0] ?? null);
        } catch { looking.current.delete(l.key); }
      }
    })();
    analyseAll(loved.list.flatMap((l) => (l.track ? [l.track] : [])));
  }, [lovedParam, loved.list]); // eslint-disable-line react-hooks/exhaustive-deps

  const lovedShown = useMemo(() => {
    const by: Record<string, (l: (typeof loved.list)[number]) => number> = {
      added: (l) => -l.added,
      bpm: (l) => (l.track && analysis[l.track.id]?.bpm) || 999,
      key: (l) => camelotOrder(l.track && analysis[l.track.id]?.camelot),
      energy: (l) => (l.track && analysis[l.track.id]?.energy) || 99,
    };
    return [...loved.list].sort((a, b) => by[lovedSort](a) - by[lovedSort](b));
  }, [loved.list, analysis, lovedSort]);

  const copyLoved = async () => {
    const text = lovedShown.map((l) => (l.track ? `${l.track.artist} - ${l.track.title}` : l.artist ? `${l.artist} - ${l.title}` : l.title)).join('\n');
    try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* clipboard blocked */ }
  };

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
            <button
              type="button"
              onClick={() => { setAlts([]); setParams({ loved: '' }); }}
              aria-pressed={lovedParam}
              className={`shrink-0 flex items-center gap-1.5 text-sm px-3 py-1.5 rounded border transition-colors ${
                lovedParam ? 'text-pink-400 border-pink-400/60' : 'text-gray-300 border-white/10 hover:text-pink-400 hover:border-pink-400/50'
              }`}
            >
              <Heart on={loved.list.length > 0} className="h-5 w-5 text-pink-500" /> Loved ({loved.list.length})
            </button>
          </div>

          {lovedParam && (
            <div className="mt-5 flex flex-col gap-3">
              <h2 className="text-xs uppercase tracking-wider text-gray-400">Tracks I love</h2>
              {loved.list.length === 0 ? (
                <p className="text-sm text-gray-400">
                  Nothing yet. Tap the ♡ on any track here, or next to a track in a mix's tracklist, and it's saved here.
                  The list is kept in this browser, so it's only on this device.
                </p>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-3 text-sm text-gray-300">
                    <select value={lovedSort} onChange={(e) => setLovedSort(e.target.value)} className="input-field w-48" aria-label="Sort">
                      <option value="added">Newest first</option>
                      <option value="bpm">BPM</option>
                      <option value="key">Key (Camelot)</option>
                      <option value="energy">Energy</option>
                    </select>
                    <button type="button" onClick={copyLoved} className={SMALL_BUTTON}>{copied ? 'Copied ✓' : 'Copy list'}</button>
                    <span className="ml-auto text-xs text-gray-500">{loved.list.length} tracks · saved in this browser</span>
                  </div>
                  {lovedShown.map((l) => l.track ? row(l.track) : (
                    // A heart from a tracklist that's still being looked up, or isn't on Deezer
                    <article key={l.key} className="glass rounded-xl overflow-hidden flex items-center gap-3 p-2.5">
                      <div className="min-w-0 flex-1 text-center">
                        <div className="font-bold text-sm sm:text-base text-white">{l.title}</div>
                        <div className="text-xs text-gray-400">{l.artist}{' '}
                          <span className="italic text-gray-500">{l.missing ? '· not on Deezer' : '· looking it up…'}</span>
                        </div>
                      </div>
                      <button type="button" onClick={() => loved.toggle(l.artist, l.title)} aria-label={`Remove ${l.title} from tracks I love`}
                        className="shrink-0 p-1 text-pink-500 hover:text-pink-400"><Heart on className="h-6 w-6" /></button>
                    </article>
                  ))}
                </>
              )}
            </div>
          )}

          {!view && !status.text && !lovedParam && (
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
                  <option value="key">Key</option>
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
