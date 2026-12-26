import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import type { Mix } from '../types';
import { fetchMixes } from '../utils/api';
import { playerPadding } from '../utils/layout';
import { useLetteringWidth } from '../utils/lettering';
import { analyseTrack, mixSuggestions, previewUrl, type ExploreTrack, type TrackAnalysis } from '../utils/explore';
import { Heart, useLoved } from '../utils/loved';
import { ENERGY_COLOURS, TrackCloud, beatMeter, type CloudMatch, type CloudTrack } from '../utils/trackCloud';
import PreviewSeek from '../components/PreviewSeek';

const AUTOPLAY = 'sw-cloud-autoplay';

interface Props {
  currentMix: Mix | null;
}

const SMALL_BUTTON = 'text-center whitespace-nowrap text-xs text-gray-400 hover:text-cyan-400 transition-colors px-2 py-0.5 rounded border border-white/10 hover:border-cyan-400/50';

// The tracks in Sonicwomb's mixes (and what goes with them, or your ♥ Loved tracks) as a 3D cloud:
// key round the circle, BPM out from the centre, energy up. Dots appear as each preview is analysed.
export default function Cloud({ currentMix }: Props) {
  const letteringWidth = useLetteringWidth();
  const [params, setParams] = useSearchParams();
  const source = params.get('from') || 'all';
  const [mixes, setMixes] = useState<Mix[]>([]);
  const [list, setList] = useState<(ExploreTrack & { big?: boolean })[]>([]);
  const [analysis, setAnalysis] = useState<Record<number, TrackAnalysis>>({});
  const [status, setStatus] = useState<{ text: string; error?: boolean }>({ text: '' });
  const [picked, setPicked] = useState<{ t: ExploreTrack; matches: CloudMatch[] } | null>(null);
  const [playingId, setPlayingId] = useState<number | null>(null);
  const [find, setFind] = useState('');
  const loved = useLoved();
  const box = useRef<HTMLDivElement>(null);
  const cloud = useRef<TrackCloud | null>(null);
  const byId = useRef(new Map<number, ExploreTrack>());
  // CORS (Deezer's preview server allows it), so the beat can be read for the playing dot
  const audio = useMemo(() => { const a = new Audio(); a.crossOrigin = 'anonymous'; return a; }, []);
  // The track under the pointer in the cloud: its row lights up in the list (and pointing at a row lights its dot)
  const [hoverId, setHoverId] = useState<number | null>(null);
  const playClick = useRef(0);
  // Autoplay: a newly picked track starts playing straight away (remembered in this browser)
  const [autoplay, setAutoplay] = useState(() => { try { return localStorage.getItem(AUTOPLAY) === '1'; } catch { return false; } });
  const autoplayRef = useRef(autoplay);
  const playRef = useRef<(t: ExploreTrack) => void>(() => {});
  const playingRef = useRef<number | null>(null);
  autoplayRef.current = autoplay;
  playingRef.current = playingId;
  useEffect(() => {
    if (hoverId != null) document.querySelector(`[data-cloudrow="${hoverId}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [hoverId]);
  // Spin turns round the playing track
  useEffect(() => { cloud.current?.setPlaying(playingId); }, [playingId]);
  // Radio: when a track ends, play a random one that mixes with it (not one of the last 30)
  const [radio, setRadio] = useState(false);
  const radioRef = useRef(false);
  radioRef.current = radio;
  const recent = useRef<number[]>([]);
  // No repeats (tick box by Radio, remembered): the radio never goes back to a track played on this visit
  const [noRepeats, setNoRepeats] = useState(() => { try { return localStorage.getItem('sw-cloud-norepeat') !== '0'; } catch { return true; } });
  const noRepeatsRef = useRef(noRepeats);
  noRepeatsRef.current = noRepeats;
  const visitPlayed = useRef(new Set<number>());
  const lastPlayed = useRef<number | null>(null);
  const radioNextRef = useRef<() => void>(() => {});
  const radioFails = useRef(0);
  // History for Undo / Next, like a browser's Back / Forward: the order tracks were played in and where we are in it
  const played = useRef<number[]>([]);
  const histPos = useRef(-1);
  const goingBack = useRef(false);
  const [hist, setHist] = useState({ back: false, forward: false });
  const showHist = () => setHist({ back: histPos.current > 0, forward: histPos.current < played.current.length - 1 });

  useEffect(() => {
    fetchMixes().then((all) => setMixes(all.filter((m) => m.online !== 0 && (m.tracklist_items?.length ?? 0) >= 2))).catch(() => {});
  }, []);

  // The 3D view lives for the whole visit to the page
  useEffect(() => {
    if (!box.current) return;
    const c = new TrackCloud(box.current, {
      onSelect: (t, matches, fresh) => {
        const track = t ? byId.current.get(Number(t.id)) ?? null : null;
        setPicked(track ? { t: track, matches } : null);
        if (track && fresh && autoplayRef.current && playingRef.current !== track.id) playRef.current(track);
      },
      onDouble: (t) => { const track = byId.current.get(Number(t.id)); if (track && playingRef.current !== track.id) playRef.current(track); },
      onHover: (t) => setHoverId(t ? Number(t.id) : null),
    });
    cloud.current = c;
    c.setBeat(beatMeter(audio));
    const onOtherPlay = (e: Event) => { if (e.target !== audio) { audio.pause(); setPlayingId(null); } };
    const onEnded = () => { if (radioRef.current) radioNextRef.current(); else setPlayingId(null); };
    document.addEventListener('play', onOtherPlay, true);
    audio.addEventListener('ended', onEnded);
    return () => {
      document.removeEventListener('play', onOtherPlay, true);
      audio.removeEventListener('ended', onEnded);
      audio.pause();
      c.dispose();
      cloud.current = null;
    };
  }, [audio]);

  // Which tracks: every mix's own tracks, one mix plus what goes with it, or ♥ Loved
  useEffect(() => {
    let cancelled = false;
    setPicked(null);
    (async () => {
      let tracks: (ExploreTrack & { big?: boolean })[] = [];
      try {
        if (source === 'loved') {
          tracks = loved.list.flatMap((l) => (l.track ? [l.track] : []));
          if (!tracks.length) setStatus({ text: 'No ♥ Loved tracks yet: tap the ♡ on a track in Explore or in a mix\'s tracklist.' });
        } else if (source.startsWith('mix')) {
          setStatus({ text: 'Looking up that mix and what goes with it… (up to half a minute the first time)' });
          const d = await mixSuggestions(Number(source.slice(3)));
          tracks = [...d.seeds.map((t) => ({ ...t, big: true })), ...d.suggestions];
        } else {
          const seen = new Set<number>();
          for (const [i, m] of mixes.entries()) {
            if (cancelled) return;
            setStatus({ text: `Looking up the tracks in my mixes… ${i + 1} of ${mixes.length} (slow the first time)` });
            try {
              for (const t of (await mixSuggestions(m.id)).seeds) if (!seen.has(t.id)) { seen.add(t.id); tracks.push(t); }
            } catch { /* one mix failing shouldn't stop the rest */ }
          }
        }
      } catch (e) {
        if (!cancelled) setStatus({ text: (e as Error).message, error: true });
        return;
      }
      if (cancelled) return;
      tracks.forEach((t) => byId.current.set(t.id, t));
      setList(tracks);
      if (tracks.length) setStatus({ text: '' });
      for (const t of tracks) {
        analyseTrack(t.id).then((a) => { if (!cancelled) setAnalysis((prev) => (prev[t.id] ? prev : { ...prev, [t.id]: a })); });
      }
    })();
    return () => { cancelled = true; };
  }, [source, mixes, loved.list.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // Redraw as analyses come in (a few times a second at most)
  const done = list.filter((t) => analysis[t.id]).length;
  useEffect(() => {
    const id = setTimeout(() => {
      cloud.current?.setTracks(list.map((t): CloudTrack => {
        const a = analysis[t.id];
        return {
          id: t.id, artist: t.artist, title: t.title, bpm: a?.bpm ?? null, bpmAlt: a?.bpmAlt ?? null, camelot: a?.camelot ?? null, key: a?.key ?? null, energy: a?.energy ?? null, big: t.big,
          // for Show ▾ ▸ Shape by source: round = from the mixes, diamond = suggestion, star = loved
          source: loved.isLoved(t.artist, t.title, t.id) ? 'loved' : t.big ? 'mix' : 'deezer',
        };
      }));
    }, 250);
    return () => clearTimeout(id);
  }, [list, analysis, loved.list]); // eslint-disable-line react-hooks/exhaustive-deps

  const play = useCallback(async (t: ExploreTrack) => {
    const click = ++playClick.current;
    if (playingId === t.id) { audio.pause(); setPlayingId(null); return; }
    setPlayingId(t.id);
    lastPlayed.current = t.id;
    if (!goingBack.current && played.current[histPos.current] !== t.id) {
      // Something new after an Undo starts a new trail from there
      played.current = [...played.current.slice(0, histPos.current + 1), t.id].slice(-200);
      histPos.current = played.current.length - 1;
      showHist();
    }
    recent.current = [t.id, ...recent.current.filter((id) => id !== t.id)].slice(0, 30);
    visitPlayed.current.add(t.id);
    audio.pause();
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const url = await previewUrl(t.id); // fresh each time: preview links only work for 15 minutes
        if (click !== playClick.current) return;
        if (!url) throw new Error('no preview');
        audio.src = url;
        document.querySelectorAll('audio').forEach((el) => el.pause()); // the site player
        await audio.play();
        radioFails.current = 0;
        return;
      } catch (e) {
        if (click !== playClick.current || (e as Error).name === 'AbortError') return;
      }
    }
    // On the radio, skip a track whose preview won't play (but don't loop for ever)
    if (radioRef.current && ++radioFails.current < 5) { radioNextRef.current(); return; }
    setPlayingId(null);
    setStatus({ text: "Couldn't play that preview.", error: true });
  }, [audio, playingId]);
  playRef.current = play;

  const playFromHistory = () => {
    showHist();
    const track = byId.current.get(played.current[histPos.current]);
    if (!track) return;
    goingBack.current = true;
    try {
      cloud.current?.select(track.id); // autoplay, when ticked, starts it from here
      if (!autoplayRef.current) playRef.current(track);
    } finally { goingBack.current = false; }
  };
  const radioBack = () => {
    if (histPos.current <= 0) return;
    histPos.current--;
    playFromHistory();
  };
  const radioNext = () => {
    // Forward again after an Undo
    if (histPos.current < played.current.length - 1) { histPos.current++; playFromHistory(); return; }
    if (!radioRef.current) return;
    const from = lastPlayed.current ?? picked?.t.id ?? null;
    const next = cloud.current?.relativeOf(from, new Set<string | number>([...recent.current, ...(noRepeatsRef.current ? visitPlayed.current : [])]));
    const track = next ? byId.current.get(Number(next.id)) : undefined;
    if (!track) { setPlayingId(null); return; }
    cloud.current?.select(track.id); // autoplay, when ticked, starts it from here
    if (!autoplayRef.current) playRef.current(track);
  };
  radioNextRef.current = radioNext;
  const toggleRadio = () => {
    const on = !radio;
    setRadio(on);
    radioRef.current = on;
    if (on && playingId == null) {
      if (picked) play(picked.t);
      else radioNext();
    }
  };
  const toggleAutoplay = (on: boolean) => {
    setAutoplay(on);
    try { localStorage.setItem(AUTOPLAY, on ? '1' : '0'); } catch { /* storage blocked: just for this visit */ }
  };
  const playingTrack = playingId != null ? byId.current.get(playingId) : undefined;

  const findTrack = (e: React.FormEvent) => {
    e.preventDefault();
    // Ignore dashes and punctuation, so a pick from the suggestions ("Artist - Title") and typed words both match
    const plain = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const q = plain(find);
    const hit = q ? list.find((t) => plain(`${t.artist} ${t.title}`) === q) ?? list.find((t) => plain(`${t.artist} ${t.title}`).includes(q)) : undefined;
    if (hit) cloud.current?.select(hit.id);
    else setStatus({ text: `No track matching "${find}" in the cloud.`, error: true });
  };

  const a = picked ? analysis[picked.t.id] : undefined;
  const easy = picked?.matches.filter((m) => m.tone === 'easy') ?? [];
  const nudge = picked?.matches.filter((m) => m.tone === 'nudge') ?? [];
  const creative = picked?.matches.filter((m) => m.tone === 'creative') ?? [];
  const isLoved = picked ? loved.isLoved(picked.t.artist, picked.t.title, picked.t.id) : false;

  return (
    <div className="library-page min-h-screen text-white">
      <div className="px-3 pt-[230px] pb-32" style={playerPadding(currentMix)}>
        <div className="mx-auto" style={{ maxWidth: letteringWidth }}>
          <div className="flex flex-wrap gap-3 mt-[20px]">
            <select value={source} onChange={(e) => setParams(e.target.value === 'all' ? {} : { from: e.target.value })} className="input-field sm:w-80" aria-label="Which tracks">
              <option value="all">The tracks in all my mixes</option>
              {mixes.map((m) => <option key={m.id} value={`mix${m.id}`}>{m.title} + what goes with it</option>)}
              <option value="loved">♥ Loved tracks ({loved.list.length})</option>
            </select>
            <form onSubmit={findTrack} className="flex gap-2 flex-1 min-w-0 sm:min-w-[14rem]">
              <input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a track in the cloud" aria-label="Find a track" className="input-field flex-1 min-w-0" list="cloud-tracks" />
              <datalist id="cloud-tracks">{list.map((t) => <option key={t.id} value={`${t.artist} - ${t.title}`} />)}</datalist>
              <button type="submit" className="shrink-0 text-sm text-gray-300 hover:text-cyan-400 px-3 rounded border border-white/10 hover:border-cyan-400/50 transition-colors">Find</button>
            </form>
            <button type="button" onClick={() => { cloud.current?.select(null); cloud.current?.overview(); }} className="shrink-0 text-sm text-gray-300 hover:text-cyan-400 px-3 py-1.5 rounded border border-white/10 hover:border-cyan-400/50 transition-colors">
              Whole cloud
            </button>
            <label className="shrink-0 flex items-center gap-1.5 text-sm text-gray-300 cursor-pointer" title="Play a track as soon as you click it">
              <input type="checkbox" checked={autoplay} onChange={(e) => toggleAutoplay(e.target.checked)} className="accent-cyan-400" /> Autoplay
            </label>
          </div>

          <p className={`mt-3 text-sm ${status.error ? 'text-red-400' : 'text-gray-400'}`} role="status">
            {status.text || (list.length ? `${done < list.length ? `Analysing ${done} of ${list.length}… ` : `${list.length - (cloud.current?.hidden ?? 0)} tracks. `}` : '')}
            {!status.text && list.length > 0 && 'Drag to spin · scroll or pinch to zoom · right-drag (two fingers) to move · click a dot · double-click to play.'}
          </p>

          <div className="mt-3 flex flex-col lg:flex-row gap-3">
            {/* The cloud: transparent, so the fractals show through */}
            <div ref={box} className="rounded-xl overflow-hidden flex-1 min-w-0 h-[62vh] min-h-[360px] border border-white/10 backdrop-blur-sm" style={{ background: 'radial-gradient(ellipse at center, rgba(8,10,24,0.82), rgba(0,0,0,0.9))' }} />

            {/* The selected track and what mixes with it */}
            <aside className="glass rounded-xl p-3 lg:w-80 shrink-0 lg:h-[62vh] lg:min-h-[360px] flex flex-col min-h-0">
              {!picked ? (
                <div className="text-sm text-gray-400 space-y-2">
                  <p className="text-white">How to read it</p>
                  <p><span className="text-cyan-300">Round the circle</span>: key, in Camelot order (1A … 12B on the floor, each with its usual key name beside it, e.g. 8A Am, 8B C), so neighbouring keys mix.</p>
                  <p><span className="text-cyan-300">Out from the middle</span>: BPM, slow inside, fast outside.</p>
                  <p><span className="text-cyan-300">Height and colour</span>: energy, E1 low to E10 high.</p>
                  <p>Click a dot: <span className="text-cyan-300">cyan lines</span> go to tracks that mix easily (in key, within 3% tempo), <span className="text-amber-300">amber</span> to ones that need a tempo nudge (within 8%). Tick Show ▾ ▸ <span className="text-rose-400">Creative key changes</span> for bolder key moves (+2 energy boost, ±7 semitone, diagonal, major↔minor).</p>
                </div>
              ) : (
                <>
                  <div className="flex gap-3 items-center">
                    <div className="relative shrink-0 h-20 w-20">
                      {picked.t.cover ? <img src={picked.t.cover} alt="" className="h-full w-full rounded-lg object-cover" /> : <div className="h-full w-full rounded-lg bg-gradient-to-br from-cyan-900 to-fuchsia-900" />}
                      <button type="button" onClick={() => play(picked.t)} aria-label={playingId === picked.t.id ? 'Stop' : 'Play a preview'}
                        className={`absolute inset-0 m-auto h-9 w-9 rounded-full flex items-center justify-center border backdrop-blur-sm ${playingId === picked.t.id ? 'text-cyan-400 border-cyan-400/60 bg-black/60' : 'text-white border-white/30 bg-black/50 hover:text-cyan-400'}`}>
                        <svg viewBox="0 0 100 100" className="h-3.5 w-3.5" fill="currentColor" aria-hidden="true">
                          {playingId === picked.t.id ? <rect x="18" y="18" width="64" height="64" rx="8" /> : <path d="M30 14 L84 50 L30 86 Z" />}
                        </svg>
                      </button>
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="font-bold leading-tight line-clamp-2">{picked.t.title}</div>
                      <div className="text-xs text-gray-400 truncate">{picked.t.artist}</div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-gray-300">
                        {a?.bpm && <span>{a.bpm} BPM</span>}
                        {a?.camelot && <span><span className="text-white">{a.camelot}</span> {a.key}</span>}
                        {a?.energy && <span className="text-[10px] font-bold px-1.5 rounded text-black" style={{ background: ENERGY_COLOURS[a.energy] }}>E{a.energy}</span>}
                      </div>
                    </div>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <button type="button" onClick={() => loved.toggle(picked.t.artist, picked.t.title, picked.t)} aria-pressed={isLoved}
                      className={`${SMALL_BUTTON} flex items-center gap-1 ${isLoved ? '!text-pink-400 !border-pink-400/50' : ''}`}>
                      <Heart on={isLoved} className="h-3.5 w-3.5" /> {isLoved ? 'Loved' : 'Love'}
                    </button>
                    <Link to={`/explore?track=${picked.t.id}`} className={SMALL_BUTTON}>Explore ▸</Link>
                    <a href={picked.t.link} target="_blank" rel="noopener noreferrer" className={SMALL_BUTTON}>Deezer</a>
                  </div>
                  <h3 className="mt-3 text-xs uppercase tracking-wider text-gray-400 flex items-baseline gap-2">
                    <span className="flex-1">Mixes easily with {easy.length}{nudge.length ? ` · nudge ${nudge.length}` : ''}{creative.length ? ` · creative ${creative.length}` : ''}</span>
                    <button type="button" onClick={() => cloud.current?.select(null)} title="Clear the selection (the playing track keeps playing)"
                      className="normal-case tracking-normal px-2 py-0.5 rounded border border-white/20 text-gray-300 hover:text-cyan-400 hover:border-cyan-400/50">✕ Clear</button>
                  </h3>
                  <ul className="mt-1 flex-1 min-h-0 overflow-y-auto max-h-64 lg:max-h-none pr-1 text-xs">
                    {[...easy, ...nudge, ...creative].map((m) => (
                      <li key={m.track.id}>
                        <button type="button" onClick={() => cloud.current?.select(m.track.id)} data-cloudrow={m.track.id}
                          onMouseEnter={() => cloud.current?.highlight(m.track.id)} onMouseLeave={() => cloud.current?.highlight(null)}
                          className={`w-full text-left py-1 px-1.5 rounded hover:bg-white/10 flex gap-2 ${hoverId === m.track.id ? 'bg-fuchsia-500/20 ring-1 ring-fuchsia-300/60' : ''}`}>
                          <span className={m.tone === 'easy' ? 'text-cyan-300' : m.tone === 'creative' ? 'text-rose-400' : 'text-amber-300'} title={m.move}>{m.track.camelot}</span>
                          <span className="min-w-0 flex-1 truncate"><span className="text-white">{m.track.artist}</span>{m.track.artist && <span className="text-gray-500"> - </span>}<span className="text-gray-300">{m.track.title}</span></span>
                          {m.move && <span className="text-rose-300/80 whitespace-nowrap">{m.move}</span>}
                          <span className="text-gray-500 tabular-nums">{m.tempo.toFixed(1)}%</span>
                        </button>
                      </li>
                    ))}
                    {!easy.length && !nudge.length && !creative.length && <li className="text-gray-400">Nothing in this cloud mixes easily with it.</li>}
                  </ul>
                </>
              )}
              {/* Radio: keeps playing tracks that mix with the one before */}
              <div className="mt-3 pt-2 border-t border-white/10 shrink-0 flex flex-wrap items-center gap-2 text-xs">
                <button type="button" onClick={toggleRadio} aria-pressed={radio}
                  title="Radio: when a track ends, play a random track that mixes with it"
                  className={`${SMALL_BUTTON} !text-sm ${radio ? '!text-black !bg-cyan-400 !border-cyan-400' : ''}`}>
                  📻 Radio{radio ? ' on' : ''}
                </button>
                <button type="button" onClick={radioBack} disabled={!hist.back} title="Undo: back to the track before"
                  className={`${SMALL_BUTTON} !text-sm disabled:opacity-40 disabled:pointer-events-none`}>↶ Undo</button>
                <button type="button" onClick={radioNext} disabled={!radio && !hist.forward} title="Next: forward again after an Undo, otherwise another track that mixes with this one"
                  className={`${SMALL_BUTTON} !text-sm disabled:opacity-40 disabled:pointer-events-none`}>⏭ Next</button>
                <label className="flex items-center gap-1 text-gray-300 cursor-pointer select-none"
                  title="Ticked: the radio never goes back to a track you have played on this visit. Unticked: it only avoids the last 30.">
                  <input type="checkbox" checked={noRepeats} className="accent-cyan-400"
                    onChange={(e) => { setNoRepeats(e.target.checked); try { localStorage.setItem('sw-cloud-norepeat', e.target.checked ? '1' : '0'); } catch { /* not kept */ } }} />
                  No repeats
                </label>
                <span className="text-gray-500 leading-tight">{radio ? 'plays a track that mixes with each one' : 'random tracks that mix'}</span>
              </div>
              {playingTrack && (
                <div className="mt-2 shrink-0">
                  <div className="flex items-center gap-2 text-xs">
                    <button type="button" onClick={() => play(playingTrack)} aria-label={`Stop ${playingTrack.title}`}
                      className="shrink-0 h-6 w-6 rounded-full flex items-center justify-center border text-cyan-400 border-cyan-400/60 bg-black/50">
                      <svg viewBox="0 0 100 100" className="h-2.5 w-2.5" fill="currentColor" aria-hidden="true"><rect x="18" y="18" width="64" height="64" rx="8" /></svg>
                    </button>
                    <button type="button" onClick={() => cloud.current?.select(playingTrack.id)} className="min-w-0 flex-1 text-left truncate hover:text-cyan-300" title="Show it in the cloud">
                      <span className="text-cyan-400">Playing:</span> <span className="text-white">{playingTrack.artist}</span>{playingTrack.artist && <span className="text-gray-500"> - </span>}<span className="text-gray-300">{playingTrack.title}</span>
                    </button>
                  </div>
                  <PreviewSeek audio={audio} className="mt-1" />
                </div>
              )}
            </aside>
          </div>

          <p className="mt-6 text-xs text-gray-500 leading-relaxed">
            BPM, key and energy are worked out in your browser from each track's 30-second preview, so they're a good guide rather than gospel.
            Tracks from <a href="https://www.deezer.com" target="_blank" rel="noopener noreferrer" className="text-cyan-400/80 hover:text-cyan-300">Deezer</a>.
          </p>
        </div>
      </div>
    </div>
  );
}
