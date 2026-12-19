import { useEffect } from 'react';
import type { Mix } from '../types';

interface Props {
  mix: Mix & { youtube_id: string };
  onClose: () => void;
}

// Large YouTube player centred over the page (audio keeps the strip under the nav).
// Uses the privacy-enhanced domain, which sets no tracking cookies until the visitor plays.
export default function VideoPlayer({ mix, onClose }: Props) {
  const src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(mix.youtube_id)}?autoplay=1&rel=0&playsinline=1`;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-x-0 bottom-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-3 sm:p-6"
      style={{ top: 'var(--nav-h, 53px)' }}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={mix.title}
    >
      <div
        className="flex flex-col gap-3"
        // As large as fits: full width up to 1200px, but never taller than the space below the nav
        style={{ width: 'min(100%, 1200px, calc((100vh - var(--nav-h, 53px) - 9rem) * 16 / 9))' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="text-cyan-400 font-bold text-lg sm:text-2xl colour-cycle truncate">{mix.title}</p>
            {mix.event && <p className="text-cyan-400 text-sm colour-cycle truncate">{mix.event}</p>}
          </div>
          <button
            onClick={onClose}
            className="text-gray-300 hover:text-white transition-colors text-3xl leading-none flex-shrink-0"
            aria-label="Close video"
          >
            ×
          </button>
        </div>

        <div className="relative w-full aspect-video rounded-lg overflow-hidden bg-black shadow-[0_0_40px_rgba(34,211,238,0.25)]">
          <iframe
            key={mix.youtube_id}
            src={src}
            title={mix.title}
            className="absolute inset-0 w-full h-full"
            allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
            allowFullScreen
          />
        </div>

        <a
          href={`https://www.youtube.com/watch?v=${encodeURIComponent(mix.youtube_id)}`}
          target="_blank"
          rel="noopener noreferrer"
          className="self-end text-xs text-gray-400 hover:text-white"
        >
          Watch on YouTube ↗
        </a>
      </div>
    </div>
  );
}
