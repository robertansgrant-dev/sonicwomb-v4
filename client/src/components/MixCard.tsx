import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { Mix } from '../types';
import { shareSegment, KINDS, kindOf } from '../types';
import { formatTime } from '../utils/waveform';
import { Heart, useLoved } from '../utils/loved';

interface Props {
  mix: Mix;
  isPlaying: boolean;
  onPlay: (mix: Mix) => void;
  onDelete?: (id: number) => void;
  onEdit?: (mix: Mix) => void;
  onToggleOnline?: (mix: Mix) => void;
  onToggleFeatured?: (mix: Mix) => void;
  isAdmin?: boolean;
  liveSeconds?: number;
  highlighted?: boolean;
  showKind?: boolean;
}

// Copies the player's waveform canvas into the card every frame, so both move together
function WaveMirror() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let raf = 0;
    const draw = () => {
      const dst = ref.current;
      const src = document.getElementById('player-waveform') as HTMLCanvasElement | null;
      const g = dst?.getContext('2d');
      if (dst && g) {
        const w = Math.round(dst.clientWidth * devicePixelRatio);
        const h = Math.round(dst.clientHeight * devicePixelRatio);
        if (dst.width !== w || dst.height !== h) { dst.width = w; dst.height = h; }
        g.clearRect(0, 0, w, h);
        if (src && src.width && src.height) g.drawImage(src, 0, 0, w, h);
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);
  return <canvas ref={ref} aria-hidden="true" className="absolute inset-0 -z-10 w-full h-full pointer-events-none opacity-60" />;
}

// Seek bar for the playing card: drives the same <audio> element as the player's bar
function CardSeek() {
  const [audio, setAudio] = useState<HTMLAudioElement | null>(null);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  useEffect(() => {
    // The player's <audio> may mount just after the card
    let raf = 0;
    const find = () => {
      const a = document.querySelector('audio');
      if (a) setAudio(a);
      else raf = requestAnimationFrame(find);
    };
    find();
    return () => cancelAnimationFrame(raf);
  }, []);
  useEffect(() => {
    if (!audio) return;
    const update = () => {
      setTime(audio.currentTime);
      setDuration(isFinite(audio.duration) ? audio.duration : 0);
    };
    update();
    const events = ['timeupdate', 'loadedmetadata', 'durationchange', 'seeked'];
    events.forEach((e) => audio.addEventListener(e, update));
    return () => events.forEach((e) => audio.removeEventListener(e, update));
  }, [audio]);
  if (!audio || !duration) return null;
  return (
    <div className="relative px-3 pb-2 flex items-center gap-2 text-[10px] tabular-nums text-gray-400" onClick={(e) => e.stopPropagation()}>
      <span>{formatTime(time)}</span>
      <input
        type="range"
        min={0}
        max={duration}
        step={0.5}
        value={time}
        onChange={(e) => {
          const t = parseFloat(e.target.value);
          audio.currentTime = t;
          setTime(t);
        }}
        aria-label="Seek"
        className="flex-1 min-w-0 accent-cyan-400 h-1 cursor-pointer"
      />
      <span>{formatTime(duration)}</span>
    </div>
  );
}

const GENRE_COLORS: Record<string, string> = {
  House: '#00ffff',
  Techno: '#ff00ff',
  'Drum & Bass': '#00ff00',
  Jungle: '#ffff00',
  Ambient: '#8888ff',
  Experimental: '#ff8800',
  Trance: '#ff88ff',
  Garage: '#88ffff',
  Breaks: '#88ff88',
  Other: '#aaaaaa',
};

function formatTotalTime(seconds: number): string {
  if (seconds < 60) return '<1m';
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (seconds < 86400) return m > 0 ? `${h}h ${m}m` : `${h}h`;
  const d = Math.floor(seconds / 86400);
  const rh = Math.floor((seconds % 86400) / 3600);
  return rh > 0 ? `${d}d ${rh}h` : `${d}d`;
}

// One mix as a thin row: ▶, title and a summary line. Clicking the row opens the details below it.
export default function MixCard({ mix, isPlaying, onPlay, onDelete, onEdit, onToggleOnline, onToggleFeatured, isAdmin, liveSeconds = 0, highlighted, showKind }: Props) {
  const [copied, setCopied] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const tracks = mix.tracklist_items ?? [];
  const loved = useLoved();
  const offline = mix.online === 0;
  // Visitors can't play offline mixes; the admin can still preview them
  const playable = isAdmin || !offline;
  const listenSeconds = (mix.total_seconds_played ?? 0) + liveSeconds;
  const detailsId = `mix-${mix.id}-details`;

  // Open the card when its mix starts playing, or when a shared link highlights it
  useEffect(() => {
    if (isPlaying || highlighted) setExpanded(true);
  }, [isPlaying, highlighted]);

  // Clicking anywhere on the card opens/closes it, except on controls, the tracklist or selected text
  const handleCardClick = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('button, a, input, select, textarea')) return;
    if (window.getSelection()?.toString()) return;
    setExpanded((v) => !v);
  };

  const handleShare = async () => {
    const url = `${window.location.origin}/${shareSegment(mix)}/${mix.id}`;
    // Native share sheet on mobile; clipboard copy elsewhere
    if (navigator.share && window.matchMedia('(pointer: coarse)').matches) {
      try {
        await navigator.share({ title: mix.title, url });
      } catch {
        // user cancelled
      }
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      window.prompt('Copy this link:', url);
      return;
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const genreColor = mix.genre ? (GENRE_COLORS[mix.genre] ?? '#aaaaaa') : '#aaaaaa';
  const dateFormatted = new Date(mix.date).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  const hasMeta = Boolean((mix.youtube_id && kindOf(mix) !== 'video') || mix.event || mix.label || mix.bpm != null || mix.musical_key);

  return (
    <article
      id={`mix-${mix.id}`}
      className={`relative isolate glass rounded-xl overflow-hidden group cursor-pointer transition-shadow duration-700 ${
        isPlaying ? 'playing-glow' : highlighted ? 'ring-2 ring-cyan-400 shadow-[0_0_30px_rgba(34,211,238,0.6)]' : ''
      }`}
      onClick={handleCardClick}
    >
      {/* Genre accent bar */}
      <div
        className="h-0.5 w-full"
        style={{ background: `linear-gradient(90deg, ${genreColor}, transparent)` }}
      />

      {/* Compressed row: always shown. Equal-width sides keep the wording centred in the card */}
      <div className="relative flex items-center gap-3 px-3 py-2.5">
        {/* The player's waveform, mirrored behind the row while this one plays */}
        {isPlaying && <WaveMirror />}
        <div className="flex-1 basis-0 flex justify-start">
          <button
            type="button"
            onClick={() => onPlay(mix)}
            disabled={!playable}
            aria-label={!playable ? `${mix.title} is offline` : isPlaying ? `Stop ${mix.title}` : `Play ${mix.title}`}
            className={`shrink-0 h-9 w-9 rounded-full flex items-center justify-center border transition-colors ${
              isPlaying
                ? 'text-cyan-400 border-cyan-400/60 bg-cyan-400/10'
                : playable
                  ? 'text-white border-white/20 hover:text-cyan-400 hover:border-cyan-400/60'
                  : 'text-gray-700 border-white/10 cursor-not-allowed'
            }`}
          >
            <svg viewBox="0 0 100 100" className="h-3.5 w-3.5" fill="currentColor" aria-hidden="true">
              {isPlaying ? (
                <rect x="18" y="18" width="64" height="64" rx="8" />
              ) : (
                <path d="M30 14 L84 50 L30 86 Z" strokeLinejoin="round" stroke="currentColor" strokeWidth="8" />
              )}
            </svg>
          </button>
        </div>

        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          aria-controls={detailsId}
          className="min-w-0 text-center"
        >
          <span className="flex items-center justify-center gap-2">
            <span className={`min-w-0 font-bold text-sm sm:text-base leading-tight line-clamp-2 sm:line-clamp-1 break-words transition-colors ${
              isPlaying ? 'text-cyan-400' : playable ? 'text-white group-hover:text-cyan-400' : 'text-gray-400'
            }`}>
              {mix.title}
            </span>
            {offline && isAdmin && (
              <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded border border-gray-600 text-gray-400">
                Offline
              </span>
            )}
          </span>
          <span className="mt-0.5 flex flex-wrap items-center justify-center gap-x-2 text-xs text-gray-400 whitespace-nowrap">
            {offline && !isAdmin && <span className="shrink-0 offline-flash font-bold text-red-400">Offline</span>}
            {showKind && <span className="shrink-0 text-cyan-400/80 uppercase tracking-wider">{KINDS[kindOf(mix)].label}</span>}
            <span className="shrink-0">{dateFormatted}</span>
            <span className="shrink-0 text-gray-500">
              {mix.play_count ?? 0} {(mix.play_count ?? 0) === 1 ? 'play' : 'plays'}
              {listenSeconds > 0 && <span className="hidden sm:inline"> · {formatTotalTime(listenSeconds)}</span>}
            </span>
          </span>
        </button>

        <div className="flex-1 basis-0 flex items-center justify-end gap-3">
          {mix.genre && (
            <span
              className="hidden sm:inline shrink-0 text-xs font-semibold px-2 py-0.5 rounded-full"
              style={{ color: genreColor, border: `1px solid ${genreColor}40` }}
            >
              {mix.genre}
            </span>
          )}
          {mix.duration != null && (
            <span className="shrink-0 text-xs text-gray-400 tabular-nums">{formatTime(mix.duration)}</span>
          )}
          <span className="shrink-0 text-gray-500 group-hover:text-cyan-400 transition-colors" aria-hidden="true">
            {expanded ? '▴' : '▾'}
          </span>
        </div>
      </div>

      {/* Seek bar while playing (always visible, even with the card closed) */}
      {isPlaying && <CardSeek />}

      {/* Details: shown when opened */}
      {expanded && (
        <div id={detailsId} className="flex flex-col gap-2 px-3 pb-3 pt-2 border-t border-white/5">
          {(hasMeta || mix.genre) && (
            <div className={`flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-400 ${hasMeta ? 'flex' : 'flex sm:hidden'}`}>
              {/* The collapsed row has no room for the genre on phones, so it shows here */}
              {mix.genre && (
                <span
                  className="sm:hidden font-semibold px-2 py-0.5 rounded-full"
                  style={{ color: genreColor, border: `1px solid ${genreColor}40` }}
                >
                  {mix.genre}
                </span>
              )}
              {mix.youtube_id && kindOf(mix) !== 'video' && <span className="text-red-400 font-bold">▶ Video</span>}
              {mix.event && <span>{mix.event}</span>}
              {mix.label && <span>{mix.label}</span>}
              {mix.bpm != null && <span>{mix.bpm} BPM</span>}
              {mix.musical_key && <span>{mix.musical_key}</span>}
            </div>
          )}

          {/* Tracklist: shown whenever the card is open; clicks inside (e.g. selecting text) don't close the card */}
          {tracks.length > 0 && (
            <div onClick={(e) => e.stopPropagation()} className="cursor-default">
              <h3 className="text-xs text-gray-400">Tracklist ({tracks.length})</h3>
              <ol className="mt-2 flex flex-col gap-0.5 text-xs text-gray-300 max-h-80 overflow-y-auto pr-1">
                {tracks.map((t, i) => (
                  <li key={t.id ?? i} className="flex items-baseline gap-2">
                    <span className="w-5 shrink-0 text-right text-gray-500">{i + 1}</span>
                    <span className="min-w-0 flex-1">
                      {t.artist && <span className="text-white">{t.artist}</span>}
                      {t.artist && <span className="text-gray-500"> — </span>}
                      {t.title}
                    </span>
                    {/* ♥ (kept in this browser) and Explore: tracks that go with this one */}
                    {!/^unknown$/i.test(t.title.trim()) && (() => {
                      const on = loved.isLoved(t.artist ?? '', t.title);
                      return (
                        <button
                          type="button"
                          onClick={() => loved.toggle(t.artist ?? '', t.title)}
                          aria-pressed={on}
                          aria-label={on ? `Remove ${t.title} from tracks I love` : `Love ${t.title}`}
                          title={on ? 'Loved: see them all on Explore' : 'Love this track (saved in this browser)'}
                          className={`shrink-0 self-center p-0.5 transition-colors ${on ? 'text-pink-500 hover:text-pink-400' : 'text-gray-500 hover:text-pink-400'}`}
                        >
                          <Heart on={on} className="h-5 w-5" />
                        </button>
                      );
                    })()}
                    {!/^unknown$/i.test(t.title.trim()) && (
                      <Link
                        to={`/explore?find=${encodeURIComponent(t.artist ? `${t.artist} - ${t.title}` : t.title)}`}
                        className="shrink-0 text-[11px] text-gray-400 hover:text-cyan-400 transition-colors px-1.5 py-px rounded border border-white/10 hover:border-cyan-400/50"
                        title="Find tracks that go with this one"
                      >
                        Explore ▸
                      </Link>
                    )}
                  </li>
                ))}
              </ol>
            </div>
          )}

          {/* File info (admin only) */}
          {isAdmin && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-mono uppercase px-1.5 py-0.5 rounded bg-white/5 text-gray-400">
                {mix.filename ? mix.filename.split('.').pop()?.toUpperCase() : 'YouTube'}
              </span>
              {mix.filesize != null && (
                <span className="text-xs text-gray-500">
                  {(mix.filesize / 1024 / 1024).toFixed(1)} MB
                </span>
              )}
              {mix.sample_rate != null && (() => {
                const lowQuality = (mix.bitrate != null && mix.bitrate < 128) || mix.sample_rate < 44100;
                const parts = [
                  mix.bit_depth ? `${mix.bit_depth}-bit` : null,
                  mix.bitrate != null ? `${mix.bit_depth || !mix.vbr ? '' : '~'}${mix.bitrate} kbps${mix.bit_depth ? '' : mix.vbr ? ' VBR' : ' CBR'}` : null,
                  `${mix.sample_rate / 1000} kHz`,
                  mix.channels,
                ].filter(Boolean);
                return (
                  <span className={`text-xs ${lowQuality ? 'text-amber-400' : 'text-gray-500'}`}>
                    {parts.join(' · ')}
                    {lowQuality && ' · low quality'}
                  </span>
                );
              })()}
            </div>
          )}

          {/* Actions */}
          <div className="flex flex-wrap items-center gap-2">
            {listenSeconds > 0 && (
              <span className="text-xs text-gray-500 sm:hidden">{formatTotalTime(listenSeconds)} listened</span>
            )}
            <div className="ml-auto flex flex-wrap gap-2">
              {!isAdmin && (
                <button
                  type="button"
                  onClick={handleShare}
                  aria-label={`Copy link to ${mix.title}`}
                  className="text-xs text-gray-400 hover:text-cyan-400 transition-colors px-2 py-0.5 rounded border border-white/10 hover:border-cyan-400/50"
                >
                  {copied ? 'Link copied!' : 'Share'}
                </button>
              )}
              {isAdmin && onToggleFeatured && (
                <button
                  type="button"
                  onClick={() => onToggleFeatured(mix)}
                  aria-pressed={mix.featured === 1}
                  title={mix.featured === 1 ? 'Shown on the home page. Click to un-feature.' : 'Show this on the home page'}
                  className={`text-xs font-semibold px-2 py-0.5 rounded border transition-colors ${
                    mix.featured === 1
                      ? 'text-yellow-300 border-yellow-300/50 hover:border-yellow-200'
                      : 'text-gray-400 border-gray-600 hover:text-white hover:border-gray-400'
                  }`}
                >
                  {mix.featured === 1 ? '★ Featured' : '☆ Feature'}
                </button>
              )}
              {isAdmin && onToggleOnline && (
                <button
                  type="button"
                  onClick={() => onToggleOnline(mix)}
                  aria-pressed={!offline}
                  title={offline ? 'Hidden from play on the public site. Click to put online.' : 'Playable on the public site. Click to take offline.'}
                  className={`text-xs font-semibold px-2 py-0.5 rounded border transition-colors ${
                    offline
                      ? 'text-gray-400 border-gray-600 hover:text-white hover:border-gray-400'
                      : 'text-cyan-400 border-cyan-400/40 hover:border-cyan-300'
                  }`}
                >
                  {offline ? '○ Offline' : '● Online'}
                </button>
              )}
              {isAdmin && onEdit && (
                <button
                  type="button"
                  onClick={() => onEdit(mix)}
                  className="text-xs text-cyan-400 hover:text-cyan-300 transition-colors px-2 py-0.5 rounded border border-cyan-400/30 hover:border-cyan-300/50"
                >
                  Edit
                </button>
              )}
              {isAdmin && onDelete && (
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm(`Delete "${mix.title}"? This cannot be undone.`)) {
                      onDelete(mix.id);
                    }
                  }}
                  className="text-xs text-red-500 hover:text-red-400 transition-colors px-2 py-0.5 rounded border border-red-500/30 hover:border-red-400/50"
                >
                  Delete
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </article>
  );
}
