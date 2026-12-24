import { useEffect, useState } from 'react';

function clock(s: number) {
  s = Math.max(0, Math.floor(s || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// Progress bar for a preview that's playing; drag or click to jump (as on the mix cards)
export default function PreviewSeek({ audio, className = 'relative px-3 pb-2' }: { audio: HTMLAudioElement; className?: string }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const update = () => tick((n) => n + 1);
    const events = ['timeupdate', 'durationchange', 'seeked'];
    events.forEach((ev) => audio.addEventListener(ev, update));
    return () => events.forEach((ev) => audio.removeEventListener(ev, update));
  }, [audio]);
  const length = isFinite(audio.duration) ? audio.duration : 30;
  return (
    <div className={`${className} flex items-center gap-2 text-[10px] tabular-nums text-gray-400`} onClick={(e) => e.stopPropagation()}>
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
