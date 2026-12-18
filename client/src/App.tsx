import { useState, useCallback } from 'react';
import { BrowserRouter, Routes, Route, NavLink, useLocation } from 'react-router-dom';
import FractalBackground from './components/FractalBackground';
import AudioPlayer from './components/AudioPlayer';
import Home from './pages/Home';
import Library from './pages/Library';
import Admin from './pages/Admin';
import { incrementPlayCount } from './utils/api';
import type { Mix } from './types';

function Nav() {
  const { pathname } = useLocation();
  const linkClass = ({ isActive }: { isActive: boolean }) =>
    `text-sm transition-colors ${isActive ? 'text-cyan-400' : 'text-gray-400 hover:text-white'}`;

  return (
    <nav className="fixed top-0 left-0 right-0 z-40 flex items-center justify-between px-6 py-4 glass border-b border-white/5">
      <div className="flex items-center gap-4 sm:gap-6">
        <NavLink to="/" end className={({ isActive }) => linkClass({ isActive: isActive || pathname.startsWith('/mix/') })}>
          Mixes
        </NavLink>
        <NavLink to="/tracks" end className={({ isActive }) => linkClass({ isActive: isActive || pathname.startsWith('/track/') })}>
          Tracks
        </NavLink>
        <NavLink to="/Just_Fractals" className={linkClass}>
          Just Fractals
        </NavLink>
        <NavLink to="/admin" className={linkClass}>
          Admin
        </NavLink>
      </div>
      <span className="hidden sm:block absolute left-1/2 -translate-x-1/2 text-base text-gray-400/75 font-bold tracking-wide colour-cycle">
        Raw Unfiltered Mixes by DJ Sinner-G (Scotland)
      </span>
    </nav>
  );
}

export default function App() {
  const [currentMix, setCurrentMix] = useState<Mix | null>(null);
  const [isPlayerPlaying, setIsPlayerPlaying] = useState(false);

  const handlePlay = useCallback((mix: Mix) => {
    setCurrentMix((prev) => {
      if (prev?.id === mix.id) return null;
      incrementPlayCount(mix.id).catch(() => {});
      return mix;
    });
  }, []);

  const handleClose = useCallback(() => setCurrentMix(null), []);

  return (
    <BrowserRouter>
      <FractalBackground />
      {/* Full-screen logo watermark — screen blend makes black areas show fractal colours */}
      <img
        src="/cropped-womb.png"
        alt=""
        aria-hidden="true"
        style={{
          position: 'fixed',
          top: '60px',
          left: '50%',
          transform: 'translateX(-50%)',
          width: '90vw',
          height: 'calc(100vh - 253px)',
          objectFit: 'contain',
          zIndex: -1,
          mixBlendMode: 'screen',
          animation: 'womb-pulse 6s ease-in-out infinite',
          pointerEvents: 'none',
        }}
      />
      {/* Sonicwomb image behind the player — z-49 so the glass backdrop-filter blurs it */}
      <img
        src="/sonicwomb.jpg"
        alt=""
        aria-hidden="true"
        style={{
          position: 'fixed',
          bottom: 0,
          left: 0,
          right: 0,
          width: '100%',
          height: '200px',
          objectFit: 'contain',
          zIndex: 49,
          mixBlendMode: 'screen',
          animation: 'colour-cycle 8s linear infinite',
          clipPath: 'inset(8px 0)',
          opacity: currentMix ? 1 : 0.25,
          transition: 'opacity 1s ease',
          pointerEvents: 'none',
        }}
      />
      <Nav />
      <Routes>
        <Route path="/" element={<Library kind="mix" currentMix={currentMix} isPlayerPlaying={isPlayerPlaying} onPlay={handlePlay} />} />
        <Route path="/mix/:mixId" element={<Library kind="mix" currentMix={currentMix} isPlayerPlaying={isPlayerPlaying} onPlay={handlePlay} />} />
        <Route path="/tracks" element={<Library kind="track" currentMix={currentMix} isPlayerPlaying={isPlayerPlaying} onPlay={handlePlay} />} />
        <Route path="/track/:mixId" element={<Library kind="track" currentMix={currentMix} isPlayerPlaying={isPlayerPlaying} onPlay={handlePlay} />} />
        <Route path="/Just_Fractals" element={<Home currentMix={currentMix} onPlay={handlePlay} />} />
        <Route path="/admin" element={<Admin />} />
      </Routes>
      {currentMix && <AudioPlayer mix={currentMix} onClose={handleClose} onPlayStateChange={setIsPlayerPlaying} />}
    </BrowserRouter>
  );
}
