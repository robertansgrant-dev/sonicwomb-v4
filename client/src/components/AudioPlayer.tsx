import { useEffect, useRef, useState, useCallback } from 'react';
import { drawWaveform, formatTime } from '../utils/waveform';
import type { Mix } from '../types';
import { getAudioUrl, saveDuration, addListenTime } from '../utils/api';
import { PLAYER_AT_TOP, PLAYER_HEIGHT } from '../utils/layout';

interface Props {
  mix: Mix;
  onClose: () => void;
  onPlayStateChange?: (playing: boolean) => void;
}

export default function AudioPlayer({ mix, onClose, onPlayStateChange }: Props) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const sourceRef = useRef<MediaElementAudioSourceNode | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number>(0);
  const pendingSecondsRef = useRef(0);
  const lastTimeRef = useRef<number | null>(null);
  // true until the first audio.play() succeeds; reset when track ends naturally
  const needsPlayRef = useRef(true);

  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1.0);
  const [wombSrc, setWombSrc] = useState<string | null>(null);

  // Process womb image: map pixel brightness → alpha so black becomes transparent
  useEffect(() => {
    const img = new Image();
    img.onload = () => {
      const off = document.createElement('canvas');
      off.width = img.width;
      off.height = img.height;
      const offCtx = off.getContext('2d')!;
      offCtx.drawImage(img, 0, 0);
      const imageData = offCtx.getImageData(0, 0, img.width, img.height);
      const d = imageData.data;
      for (let i = 0; i < d.length; i += 4) {
        // alpha = average brightness — black → 0 (transparent), white → 255 (opaque)
        d[i + 3] = Math.round((d[i] + d[i + 1] + d[i + 2]) / 3);
      }
      offCtx.putImageData(imageData, 0, 0);
      setWombSrc(off.toDataURL());
    };
    img.src = '/cropped-womb.png';
  }, []);

  const setupAudio = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio || ctxRef.current) return;

    const audioCtx = new AudioContext();
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.8;

    const source = audioCtx.createMediaElementSource(audio);
    source.connect(analyser);
    analyser.connect(audioCtx.destination);

    // Silent keep-alive: prevents the AudioContext from auto-suspending when
    // the audio element is paused, which would release audio focus on Android.
    const keepAlive = audioCtx.createOscillator();
    keepAlive.frequency.value = 1; // 1 Hz — completely inaudible
    const keepAliveGain = audioCtx.createGain();
    keepAliveGain.gain.value = 0;
    keepAlive.connect(keepAliveGain);
    keepAliveGain.connect(audioCtx.destination);
    keepAlive.start();

    ctxRef.current = audioCtx;
    analyserRef.current = analyser;
    sourceRef.current = source;

    await audioCtx.resume();
  }, []);

  const drawFrame = useCallback(() => {
    const canvas = canvasRef.current;
    const analyser = analyserRef.current;
    if (!canvas || !analyser) return;

    drawWaveform(canvas, analyser, playing);
    rafRef.current = requestAnimationFrame(drawFrame);
  }, [playing]);

  useEffect(() => {
    rafRef.current = requestAnimationFrame(drawFrame);
    return () => cancelAnimationFrame(rafRef.current);
  }, [drawFrame]);

  useEffect(() => {
    onPlayStateChange?.(playing);
  }, [playing, onPlayStateChange]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = volume;
  }, [volume]);

  const flushListenTime = useCallback(() => {
    if (pendingSecondsRef.current > 0) {
      addListenTime(mix.id, Math.round(pendingSecondsRef.current)).catch(() => {});
      pendingSecondsRef.current = 0;
    }
  }, [mix.id]);

  const togglePlay = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio) return;

    if (!playing) {
      if (!ctxRef.current) await setupAudio();
      if (ctxRef.current?.state === 'suspended') await ctxRef.current.resume();
      lastTimeRef.current = audio.currentTime;
      if (needsPlayRef.current) {
        // First play, or after track ended — must call audio.play()
        needsPlayRef.current = false;
        await audio.play();
      } else {
        // Resume after our own pause — use playbackRate to avoid
        // releasing/re-acquiring audio focus (which triggers the OS beep)
        audio.playbackRate = 1;
      }
      setPlaying(true);
    } else {
      flushListenTime();
      audio.playbackRate = 0;
      setPlaying(false);
    }
  }, [playing, setupAudio, flushListenTime]);

  const handleSeek = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const audio = audioRef.current;
    if (!audio) return;
    const t = parseFloat(e.target.value);
    audio.currentTime = t;
    setCurrentTime(t);
  }, []);

  const skip = useCallback((seconds: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    const next = Math.max(0, Math.min(audio.duration || 0, audio.currentTime + seconds));
    audio.currentTime = next;
    setCurrentTime(next);
  }, []);

  // Register Media Session for lock-screen / headphone controls.
  // NOTE: we deliberately do NOT set playbackState here — updating it triggers
  // Android's notification channel sound (same tone as SMS) on some devices.
  useEffect(() => {
    if (!('mediaSession' in navigator)) return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: mix.title,
      artist: mix.event || 'SonicWomb',
      album: 'SonicWomb',
    });
    navigator.mediaSession.setActionHandler('play', () => {
      const audio = audioRef.current;
      if (!audio) return;
      if (needsPlayRef.current) {
        needsPlayRef.current = false;
        audio.play().then(() => setPlaying(true)).catch(() => {});
      } else {
        audio.playbackRate = 1;
        setPlaying(true);
      }
    });
    navigator.mediaSession.setActionHandler('pause', () => {
      flushListenTime();
      if (audioRef.current) audioRef.current.playbackRate = 0;
      setPlaying(false);
    });
    navigator.mediaSession.setActionHandler('seekto', (details) => {
      const audio = audioRef.current;
      if (audio && details.seekTime != null) {
        audio.currentTime = details.seekTime;
        setCurrentTime(details.seekTime);
      }
    });
  }, [mix.title, mix.event, flushListenTime]);

  // Auto-play when player mounts (card click is the user gesture)
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const start = async () => {
      if (!ctxRef.current) await setupAudio();
      if (ctxRef.current?.state === 'suspended') await ctxRef.current.resume();
      needsPlayRef.current = false;
      audio.playbackRate = 1;
      await audio.play();
      setPlaying(true);
    };

    if (audio.readyState >= 3) {
      start().catch(() => {});
    } else {
      audio.addEventListener('canplay', () => start().catch(() => {}), { once: true });
    }
  }, [setupAudio]);

  useEffect(() => {
    window.dispatchEvent(new CustomEvent('player-open'));
    return () => {
      // Flush any unsubmitted listen time on close
      if (pendingSecondsRef.current > 0) {
        addListenTime(mix.id, Math.round(pendingSecondsRef.current)).catch(() => {});
        pendingSecondsRef.current = 0;
      }
      window.dispatchEvent(new CustomEvent('player-close'));
      ctxRef.current?.close();
      cancelAnimationFrame(rafRef.current);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      className={`glass fixed left-0 right-0 z-50 flex items-center px-3 gap-3 ${PLAYER_AT_TOP ? '' : 'bottom-0'}`}
      style={{ height: PLAYER_HEIGHT, position: 'fixed', top: PLAYER_AT_TOP ? 'var(--nav-h, 53px)' : undefined }}
    >
      {/* Womb image — centred against the full panel height */}
      {wombSrc && (
        <img
          src={wombSrc}
          alt=""
          className="hidden sm:block w-auto object-contain pointer-events-none flex-shrink-0"
          style={{ maxHeight: 150 }}
        />
      )}

      {/* Waveform + seek + info — centred against the full panel height */}
      {/* Signal line — shortened on the right */}
      <div className="relative flex-1 min-w-0 player-waveform" style={{ alignSelf: 'stretch', marginLeft: -20 }}>
        <canvas
          ref={canvasRef}
          width={800}
          height={193}
          className="w-full h-full rounded block"
        />
        <input
          type="range"
          min={0}
          max={duration || 0}
          step={0.5}
          value={currentTime}
          onChange={handleSeek}
          className="absolute inset-x-0 top-1/2 -translate-y-1/2 w-full accent-cyan-400 h-1 cursor-pointer z-10"
        />
        {/* Title + event inline, centred on the signal line — behind the seek bar */}
        <div className="track-title-container absolute inset-x-0 top-1/2 -translate-y-1/2 flex items-center justify-center gap-3 pointer-events-none z-0" style={{ marginTop: -45 }}>
          <p className="track-title-text text-cyan-400 font-bold text-3xl colour-cycle whitespace-nowrap">{mix.title}</p>
          {mix.event && <span className="text-cyan-400 text-sm colour-cycle whitespace-nowrap">{mix.event}</span>}
        </div>

        {/* Transport controls — centred under the title */}
        <div className="absolute left-1/2 -translate-x-1/2 flex items-center gap-2 z-10" style={{ bottom: 28 }}>
          <button onClick={() => skip(-300)} className="text-cyan-400 hover:text-white transition-colors text-xs font-bold tabular-nums border border-cyan-400/50 rounded px-1.5 py-0.5 leading-none">-5m</button>
          <button onClick={() => skip(-60)} className="text-cyan-400 hover:text-white transition-colors text-xs font-bold tabular-nums border border-cyan-400/50 rounded px-1.5 py-0.5 leading-none">-1m</button>
          <button onClick={() => skip(-10)} className="hidden sm:inline-flex text-cyan-400 hover:text-white transition-colors text-xs font-bold tabular-nums border border-cyan-400/50 rounded px-1.5 py-0.5 leading-none">-10s</button>
          <button
            onClick={togglePlay}
            className="w-10 h-10 rounded-full border-2 border-cyan-400 text-cyan-400 hover:bg-cyan-400 hover:text-black transition-colors flex items-center justify-center"
            aria-label={playing ? 'Pause' : 'Play'}
          >
            {playing ? (
              <svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor" aria-hidden="true">
                <rect x="2" y="1" width="4" height="12" rx="1"/>
                <rect x="8" y="1" width="4" height="12" rx="1"/>
              </svg>
            ) : (
              <svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor" style={{ marginLeft: 2 }} aria-hidden="true">
                <polygon points="2,1 13,7 2,13"/>
              </svg>
            )}
          </button>
          <button onClick={() => skip(10)} className="hidden sm:inline-flex text-cyan-400 hover:text-white transition-colors text-xs font-bold tabular-nums border border-cyan-400/50 rounded px-1.5 py-0.5 leading-none">+10s</button>
          <button onClick={() => skip(60)} className="text-cyan-400 hover:text-white transition-colors text-xs font-bold tabular-nums border border-cyan-400/50 rounded px-1.5 py-0.5 leading-none">+1m</button>
          <button onClick={() => skip(300)} className="text-cyan-400 hover:text-white transition-colors text-xs font-bold tabular-nums border border-cyan-400/50 rounded px-1.5 py-0.5 leading-none">+5m</button>
        </div>
      </div>

      {/* Time + vol — fixed to the far right of the panel */}
      <div className="absolute right-3 top-1/2 -translate-y-1/2 flex items-center gap-3 pointer-events-none z-10">
        <span className="text-gray-300 text-xs tabular-nums colour-cycle whitespace-nowrap">
          {formatTime(currentTime)} / {formatTime(duration)}
        </span>
        <div className="hidden sm:flex items-center gap-1 pointer-events-auto">
          <span className="text-gray-400 text-xs colour-cycle">VOL</span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.02}
            value={volume}
            onChange={(e) => setVolume(parseFloat(e.target.value))}
            className="w-20 accent-cyan-400 h-1 cursor-pointer"
          />
        </div>
      </div>

      {/* Close — absolute top right */}
      <button
        onClick={onClose}
        className="absolute top-2 right-3 text-gray-400 hover:text-white transition-colors text-base leading-none z-10"
        aria-label="Close player"
      >
        ×
      </button>

      {/* Hidden audio element */}
      <audio
        ref={audioRef}
        src={getAudioUrl(mix.filename)}
        crossOrigin="anonymous"
        preload="metadata"
        onTimeUpdate={(e) => {
          const t = e.currentTarget.currentTime;
          if (lastTimeRef.current !== null && !e.currentTarget.paused) {
            const diff = t - lastTimeRef.current;
            // Only count forward ticks ≤1s to ignore seeks
            if (diff > 0 && diff <= 1) {
              pendingSecondsRef.current += diff;
            }
          }
          lastTimeRef.current = t;
          setCurrentTime(t);
        }}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          setDuration(isFinite(d) ? d : 0);
          if (mix.duration == null && isFinite(d) && d > 0) {
            saveDuration(mix.id, Math.round(d)).catch(() => {});
          }
        }}
        onEnded={() => { needsPlayRef.current = true; flushListenTime(); setPlaying(false); }}
      />
    </div>
  );
}
