import { useState } from 'react';
import type { Mix } from '../types';
import { shareSegment, KINDS, kindOf } from '../types';
import { formatTime } from '../utils/waveform';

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

export default function MixCard({ mix, isPlaying, onPlay, onDelete, onEdit, onToggleOnline, onToggleFeatured, isAdmin, liveSeconds = 0, highlighted, showKind }: Props) {
  const [copied, setCopied] = useState(false);
  const [showTracks, setShowTracks] = useState(false);
  const tracks = mix.tracklist_items ?? [];
  const offline = mix.online === 0;
  // Visitors can't play offline mixes; the admin can still preview them
  const playable = isAdmin || !offline;

  const handleShare = async (e: React.MouseEvent) => {
    e.stopPropagation();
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

  return (
    <article
      id={`mix-${mix.id}`}
      className={`relative glass rounded-xl overflow-hidden group transition-all duration-700 ${
        playable ? 'cursor-pointer hover:scale-[1.02] active:scale-[0.98]' : 'cursor-default'
      } ${highlighted ? 'ring-2 ring-cyan-400 shadow-[0_0_30px_rgba(34,211,238,0.6)]' : ''}`}
      onClick={playable ? () => onPlay(mix) : undefined}
      aria-label={playable ? `Play ${mix.title}` : `${mix.title} (offline)`}
    >
      {/* Large play (or pause, while playing) symbol behind the card content */}
      {playable && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none" aria-hidden="true">
          <svg
            viewBox="0 0 100 100"
            className={`h-24 w-24 transition-[opacity,transform] duration-300 ${
              isPlaying ? 'text-cyan-400 opacity-30' : 'text-white opacity-[0.12] group-hover:opacity-30 group-hover:scale-110'
            }`}
            fill="currentColor"
          >
            {isPlaying ? (
              <>
                <rect x="24" y="16" width="18" height="68" rx="4" />
                <rect x="58" y="16" width="18" height="68" rx="4" />
              </>
            ) : (
              <path d="M30 14 L84 50 L30 86 Z" strokeLinejoin="round" stroke="currentColor" strokeWidth="8" />
            )}
          </svg>
        </div>
      )}

      {/* Genre accent bar */}
      <div
        className="relative h-0.5 w-full"
        style={{ background: `linear-gradient(90deg, ${genreColor}, transparent)` }}
      />

      <div className="relative p-4 flex flex-col gap-2">
        {/* Title */}
        <div className="flex items-start gap-2">
          <h3 className={`font-bold text-base leading-tight truncate transition-colors ${
            playable ? 'text-white group-hover:text-cyan-400' : 'text-gray-400'
          }`}>
            {mix.title}
          </h3>
          {offline && isAdmin && (
            <span className="ml-auto shrink-0 text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded border border-gray-600 text-gray-400">
              Offline
            </span>
          )}
        </div>

        {/* Meta */}
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-gray-400">
          {showKind && <span className="text-cyan-400/80 uppercase tracking-wider">{KINDS[kindOf(mix)].label}</span>}
          {mix.youtube_id && kindOf(mix) !== 'video' && <span className="text-red-400 font-bold">▶ Video</span>}
          <span>{dateFormatted}</span>
          {mix.event && <span className="truncate">{mix.event}</span>}
          {mix.label && <span className="truncate">{mix.label}</span>}
          {mix.bpm != null && <span>{mix.bpm} BPM</span>}
          {mix.musical_key && <span>{mix.musical_key}</span>}
        </div>

        {/* Genre + Duration row */}
        <div className="flex items-center justify-between mt-1">
          {mix.genre && (
            <span
              className="text-xs font-semibold px-2 py-0.5 rounded-full"
              style={{ color: genreColor, border: `1px solid ${genreColor}40` }}
            >
              {mix.genre}
            </span>
          )}
          {mix.duration != null && (
            <span className="text-xs text-gray-500 ml-auto">
              {formatTime(mix.duration)}
            </span>
          )}
        </div>

        {/* Tracklist: collapsed by default; clicks here don't start playback */}
        {tracks.length > 0 && (
          <div onClick={(e) => e.stopPropagation()} className="cursor-default">
            <button
              type="button"
              onClick={() => setShowTracks((v) => !v)}
              aria-expanded={showTracks}
              className="text-xs text-gray-400 hover:text-cyan-400 transition-colors"
            >
              Tracklist ({tracks.length}) <span aria-hidden="true">{showTracks ? '▴' : '▾'}</span>
            </button>
            {showTracks && (
              <ol className="mt-2 flex flex-col gap-0.5 text-xs text-gray-300 max-h-80 overflow-y-auto pr-1">
                {tracks.map((t, i) => (
                  <li key={t.id ?? i} className="flex gap-2">
                    <span className="w-5 shrink-0 text-right text-gray-500">{i + 1}</span>
                    <span>
                      {t.artist && <span className="text-white">{t.artist}</span>}
                      {t.artist && <span className="text-gray-500"> — </span>}
                      {t.title}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </div>
        )}

        {/* File info (admin only) */}
        {isAdmin && (
          <div className="flex items-center gap-2 mt-1">
            <span className="text-xs font-mono uppercase px-1.5 py-0.5 rounded bg-white/5 text-gray-400">
              {mix.filename ? mix.filename.split('.').pop()?.toUpperCase() : 'YouTube'}
            </span>
            {mix.filesize != null && (
              <span className="text-xs text-gray-500">
                {(mix.filesize / 1024 / 1024).toFixed(1)} MB
              </span>
            )}
            {onToggleFeatured && (
              <button
                onClick={(e) => { e.stopPropagation(); onToggleFeatured(mix); }}
                aria-pressed={mix.featured === 1}
                title={mix.featured === 1 ? 'Shown on the home page. Click to un-feature.' : 'Show this on the home page'}
                className={`ml-auto text-xs font-semibold px-2 py-0.5 rounded border transition-colors ${
                  mix.featured === 1
                    ? 'text-yellow-300 border-yellow-300/50 hover:border-yellow-200'
                    : 'text-gray-400 border-gray-600 hover:text-white hover:border-gray-400'
                }`}
              >
                {mix.featured === 1 ? '★ Featured' : '☆ Feature'}
              </button>
            )}
            {onToggleOnline && (
              <button
                onClick={(e) => { e.stopPropagation(); onToggleOnline(mix); }}
                aria-pressed={!offline}
                title={offline ? 'Hidden from play on the public site. Click to put online.' : 'Playable on the public site. Click to take offline.'}
                className={`${onToggleFeatured ? '' : 'ml-auto '}text-xs font-semibold px-2 py-0.5 rounded border transition-colors ${
                  offline
                    ? 'text-gray-400 border-gray-600 hover:text-white hover:border-gray-400'
                    : 'text-cyan-400 border-cyan-400/40 hover:border-cyan-300'
                }`}
              >
                {offline ? '○ Offline' : '● Online'}
              </button>
            )}
          </div>
        )}
        {isAdmin && mix.sample_rate != null && (() => {
          const lowQuality = (mix.bitrate != null && mix.bitrate < 128) || mix.sample_rate < 44100;
          const parts = [
            mix.bit_depth ? `${mix.bit_depth}-bit` : null,
            mix.bitrate != null ? `${mix.bit_depth || !mix.vbr ? '' : '~'}${mix.bitrate} kbps${mix.bit_depth ? '' : mix.vbr ? ' VBR' : ' CBR'}` : null,
            `${mix.sample_rate / 1000} kHz`,
            mix.channels,
          ].filter(Boolean);
          return (
            <div className={`text-xs ${lowQuality ? 'text-amber-400' : 'text-gray-500'}`}>
              {parts.join(' · ')}
              {lowQuality && ' · low quality'}
            </div>
          );
        })()}

        {/* Play indicator */}
        <div className="flex items-center justify-between mt-1">
          <span
            className={`text-xs font-bold transition-colors ${
              isPlaying ? 'text-cyan-400' : playable ? 'text-gray-600 group-hover:text-gray-400' : 'text-gray-700'
            }`}
          >
            {isPlaying ? '▶ Now Playing' : '▶ Play'}
          </span>
          <span className="text-xs text-gray-400 ml-auto mr-2">
            {mix.play_count ?? 0} {(mix.play_count ?? 0) === 1 ? 'play' : 'plays'}
            {((mix.total_seconds_played ?? 0) + liveSeconds) > 0 && (
              <span className="text-gray-600 ml-1">· {formatTotalTime((mix.total_seconds_played ?? 0) + liveSeconds)}</span>
            )}
          </span>

          {offline && !isAdmin && (
            <span className="offline-flash text-xs font-bold text-red-400 mr-2">Offline</span>
          )}

          {!isAdmin && (
            <button
              onClick={handleShare}
              aria-label={`Copy link to ${mix.title}`}
              className="text-xs text-gray-400 hover:text-cyan-400 transition-colors px-2 py-0.5 rounded border border-white/10 hover:border-cyan-400/50"
            >
              {copied ? 'Link copied!' : 'Share'}
            </button>
          )}

          {isAdmin && (
            <div className="flex gap-2">
              {onEdit && (
                <button
                  onClick={(e) => { e.stopPropagation(); onEdit(mix); }}
                  className="text-xs text-cyan-400 hover:text-cyan-300 transition-colors px-2 py-0.5 rounded border border-cyan-400/30 hover:border-cyan-300/50"
                >
                  Edit
                </button>
              )}
              {onDelete && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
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
          )}
        </div>
      </div>
    </article>
  );
}
