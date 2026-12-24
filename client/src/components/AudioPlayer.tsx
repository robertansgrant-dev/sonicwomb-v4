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
  const closeTimerRef = useRef<number>(0);

  const [playing, setPlaying] = useState(false);
  // Shown under the transport: buffering, autoplay blocked by the browser, or load failure
  const [buffering, setBuffering] = useState(true);
  const [needsTap, setNeedsTap] = useState(false);
  const [loadError, setLoadError] = useState(false);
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

  // Builds the Web Audio graph (for the waveform). Synchronous so that play() can still be
  // called straight away inside the user's tap.
  const setupAudio = useCallback(() => {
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

  // Starts (or resumes) playback. Safe to call from a tap, the media keys, or on mount.
  const startPlayback = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio) return;
    setupAudio();
    const ctx = ctxRef.current;
    lastTimeRef.current = audio.currentTime;
    // Our pause sets playbackRate to 0 (avoids the OS focus beep); a real play() is only
    // needed when the element is actually paused — first start, after an error or the end
    audio.playbackRate = 1;
    try {
      const resumed = ctx && ctx.state !== 'running' ? ctx.resume().catch(() => {}) : null;
      if (audio.paused) await audio.play();
      // resume() can stay pending forever outside a tap on some browsers, so don't wait long
      await Promise.race([resumed, new Promise((r) => setTimeout(r, 1500))]);
    } catch (err) {
      setPlaying(false);
      if (err instanceof DOMException && err.name === 'NotAllowedError') setNeedsTap(true);
      return;
    }
    if (ctx && ctx.state !== 'running') {
      // The element is playing but the browser kept the audio graph asleep, so it would be
      // silent. Hold it and ask for a tap, which is allowed to wake the graph.
      audio.playbackRate = 0;
      setPlaying(false);
      setNeedsTap(true);
      return;
    }
    setNeedsTap(false);
    setLoadError(false);
    setPlaying(true);
  }, [setupAudio]);

  const pausePlayback = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    flushListenTime();
    audio.playbackRate = 0;
    // A browser that ignores a rate of 0 would keep playing: pause it properly there
    if (audio.playbackRate !== 0) audio.pause();
    setPlaying(false);
  }, [flushListenTime]);

  const retryLoad = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    setLoadError(false);
    setBuffering(true);
    audio.load();
    startPlayback();
  }, [startPlayback]);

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
    navigator.mediaSession.setActionHandler('play', () => { startPlayback(); });
    navigator.mediaSession.setActionHandler('pause', pausePlayback);
    navigator.mediaSession.setActionHandler('seekto', (details) => {
      const audio = audioRef.current;
      if (audio && details.seekTime != null) {
        audio.currentTime = details.seekTime;
        setCurrentTime(details.seekTime);
      }
    });
  }, [mix.title, mix.event, startPlayback, pausePlayback]);

  // Auto-play when the player mounts. The card click is the user gesture, so play() is
  // called immediately (not after buffering) to stay within the browser's allowance.
  // The player is keyed by mix id in its parents, so this runs once per mix.
  useEffect(() => {
    startPlayback();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // If the browser kept the audio graph asleep, any tap on the page may wake it
  useEffect(() => {
    if (!needsTap) return;
    const wake = () => {
      const ctx = ctxRef.current;
      if (ctx && ctx.state !== 'running') ctx.resume().catch(() => {});
    };
    document.addEventListener('pointerdown', wake, true);
    return () => document.removeEventListener('pointerdown', wake, true);
  }, [needsTap]);

  useEffect(() => {
    // React's dev StrictMode unmounts and remounts once; cancel the close scheduled by that
    // fake unmount, because an audio element can only ever be attached to one AudioContext
    clearTimeout(closeTimerRef.current);
    window.dispatchEvent(new CustomEvent('player-open'));
    return () => {
      // Flush any unsubmitted listen time on close
      if (pendingSecondsRef.current > 0) {
        addListenTime(mix.id, Math.round(pendingSecondsRef.current)).catch(() => {});
        pendingSecondsRef.current = 0;
      }
      window.dispatchEvent(new CustomEvent('player-close'));
      const ctx = ctxRef.current;
      closeTimerRef.current = window.setTimeout(() => ctx?.close(), 0);
      cancelAnimationFrame(rafRef.current);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      className={`fixed left-0 right-0 z-50 flex items-center px-3 gap-3 border-y border-white/5 ${PLAYER_AT_TOP ? '' : 'bottom-0'}`}
      style={{
        height: PLAYER_HEIGHT,
        position: 'fixed',
        top: PLAYER_AT_TOP ? 'var(--nav-h, 53px)' : undefined,
        // Light tint and only a slight blur so the SONICWOMB banner behind stays clear
        background: 'rgba(10, 10, 10, 0.3)',
        backdropFilter: 'blur(2px)',
        WebkitBackdropFilter: 'blur(2px)',
      }}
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
          id="player-waveform"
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
          {mix.event && <span className="hidden sm:inline text-cyan-400 text-sm colour-cycle whitespace-nowrap">{mix.event}</span>}
        </div>

        {/* Transport controls — centred under the title */}
        <div className="absolute left-1/2 -translate-x-1/2 flex items-center gap-2 z-10" style={{ bottom: 28 }}>
          <button onClick={() => skip(-300)} className="text-cyan-400 hover:text-white transition-colors text-xs font-bold tabular-nums border border-cyan-400/50 rounded px-1.5 py-0.5 leading-none">-5m</button>
          <button onClick={() => skip(-60)} className="text-cyan-400 hover:text-white transition-colors text-xs font-bold tabular-nums border border-cyan-400/50 rounded px-1.5 py-0.5 leading-none">-1m</button>
          <button onClick={() => skip(-10)} className="hidden sm:inline-flex text-cyan-400 hover:text-white transition-colors text-xs font-bold tabular-nums border border-cyan-400/50 rounded px-1.5 py-0.5 leading-none">-10s</button>
          {/* Separate play and pause buttons; the one in effect is lit */}
          <button
            onClick={() => { if (!playing) startPlayback(); }}
            className={`w-10 h-10 rounded-full border-2 border-cyan-400 transition-colors flex items-center justify-center ${
              playing ? 'bg-cyan-400 text-black' : 'text-cyan-400 hover:bg-cyan-400 hover:text-black'
            } ${needsTap ? 'animate-pulse ring-2 ring-cyan-400/60 ring-offset-2 ring-offset-black' : ''}`}
            aria-label="Play"
            aria-pressed={playing}
          >
            <svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor" style={{ marginLeft: 2 }} aria-hidden="true">
              <polygon points="2,1 13,7 2,13"/>
            </svg>
          </button>
          <button
            onClick={() => { if (playing) pausePlayback(); }}
            className={`w-10 h-10 rounded-full border-2 border-cyan-400 transition-colors flex items-center justify-center ${
              !playing && !needsTap && !buffering ? 'bg-cyan-400 text-black' : 'text-cyan-400 hover:bg-cyan-400 hover:text-black'
            }`}
            aria-label="Pause"
            aria-pressed={!playing}
          >
            <svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor" aria-hidden="true">
              <rect x="2" y="1" width="4" height="12" rx="1"/>
              <rect x="8" y="1" width="4" height="12" rx="1"/>
            </svg>
          </button>
          <button onClick={() => skip(10)} className="hidden sm:inline-flex text-cyan-400 hover:text-white transition-colors text-xs font-bold tabular-nums border border-cyan-400/50 rounded px-1.5 py-0.5 leading-none">+10s</button>
          <button onClick={() => skip(60)} className="text-cyan-400 hover:text-white transition-colors text-xs font-bold tabular-nums border border-cyan-400/50 rounded px-1.5 py-0.5 leading-none">+1m</button>
          <button onClick={() => skip(300)} className="text-cyan-400 hover:text-white transition-colors text-xs font-bold tabular-nums border border-cyan-400/50 rounded px-1.5 py-0.5 leading-none">+5m</button>
        </div>
      </div>

      {/* Playback status, under the transport */}
      {(loadError || needsTap || (buffering && !playing)) && (
        <div className="absolute left-1/2 -translate-x-1/2 z-10 text-xs whitespace-nowrap" style={{ bottom: 6 }}>
          {loadError ? (
            <span className="text-red-400">
              Couldn't load audio ·{' '}
              <button onClick={retryLoad} className="underline hover:text-white">Retry</button>
            </span>
          ) : needsTap ? (
            <span className="text-cyan-400 animate-pulse">Tap ▶ to play</span>
          ) : (
            <span className="text-gray-400 animate-pulse">Loading…</span>
          )}
        </div>
      )}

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
        onWaiting={() => setBuffering(true)}
        onPlaying={() => { setBuffering(false); setLoadError(false); }}
        onCanPlay={() => setBuffering(false)}
        onError={() => { setLoadError(true); setBuffering(false); setPlaying(false); }}
        onEnded={() => { flushListenTime(); setPlaying(false); }}
      />
    </div>
  );
}
