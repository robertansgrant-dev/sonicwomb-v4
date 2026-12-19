import { useState, useCallback, useLayoutEffect, useRef } from 'react';
import { BrowserRouter, Routes, Route, NavLink, useLocation } from 'react-router-dom';
import FractalBackground from './components/FractalBackground';
import MediaPlayer from './components/MediaPlayer';
import Home from './pages/Home';
import Library from './pages/Library';
import Landing from './pages/Landing';
import Admin from './pages/Admin';
import { incrementPlayCount } from './utils/api';
import type { Mix } from './types';
import { KINDS, KIND_ORDER } from './types';
import { PLAYER_AT_TOP, PLAYER_HEIGHT, audioStripOpen } from './utils/layout';

function Nav() {
  const { pathname } = useLocation();
  const navRef = useRef<HTMLElement>(null);
  const linksRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLSpanElement>(null);
  const [titleFits, setTitleFits] = useState(false);

  // Publish the nav's height as --nav-h so the player can sit directly beneath it,
  // and only show the centred title when it clears the links
  useLayoutEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const update = () => {
      document.documentElement.style.setProperty('--nav-h', `${nav.offsetHeight}px`);
      const links = linksRef.current?.getBoundingClientRect();
      const title = titleRef.current?.getBoundingClientRect();
      if (links && title) setTitleFits(title.left > links.right + 24);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(nav);
    return () => observer.disconnect();
  }, []);
  const linkClass = ({ isActive }: { isActive: boolean }) =>
    `text-xs sm:text-sm whitespace-nowrap transition-colors ${isActive ? 'text-cyan-400' : 'text-gray-400 hover:text-white'}`;

  return (
    <nav ref={navRef} className="fixed top-0 left-0 right-0 z-40 flex items-center justify-between px-4 sm:px-6 py-1 glass border-b border-white/5">
      <div ref={linksRef} className="flex items-center gap-3 sm:gap-6 overflow-x-auto">
        <NavLink
          to="/"
          end
          aria-label="Sonicwomb home"
          className={({ isActive }) => `font-black whitespace-nowrap colour-cycle transition-colors text-sm sm:text-base ${isActive ? 'text-cyan-400' : 'text-cyan-400/70 hover:text-cyan-400'}`}
        >
          <span className="sm:hidden">SW</span>
          <span className="hidden sm:inline">Sonicwomb</span>
        </NavLink>
        {KIND_ORDER.map((k) => (
          <NavLink
            key={k}
            to={KINDS[k].listPath}
            end
            className={({ isActive }) => linkClass({ isActive: isActive || pathname.startsWith(`/${KINDS[k].segment}/`) })}
          >
            {KINDS[k].plural}
          </NavLink>
        ))}
        <NavLink to="/Just_Fractals" className={linkClass}>
          Fractals
        </NavLink>
        <NavLink to="/admin" className={linkClass}>
          Admin
        </NavLink>
      </div>
      {/* Centred on the page (so it lines up with the middle of the cards); hidden when it would hit the links */}
      <span
        ref={titleRef}
        aria-hidden={!titleFits}
        className={`absolute left-1/2 -translate-x-1/2 whitespace-nowrap text-base text-gray-400/75 font-bold tracking-wide colour-cycle pointer-events-none ${
          titleFits ? '' : 'invisible'
        }`}
      >
        {'-<Divine Crenulations>-'}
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
          top: PLAYER_AT_TOP ? `calc(var(--nav-h, 53px) + ${PLAYER_HEIGHT + 8}px)` : '60px',
          left: '50%',
          transform: 'translateX(-50%)',
          width: '90vw',
          height: PLAYER_AT_TOP ? `calc(100vh - var(--nav-h, 53px) - ${PLAYER_HEIGHT + 68}px)` : 'calc(100vh - 253px)',
          objectFit: 'contain',
          zIndex: -1,
          mixBlendMode: 'screen',
          animation: 'womb-pulse 6s ease-in-out infinite',
          pointerEvents: 'none',
        }}
      />
      {/* Sonicwomb image: behind the player while it's open (z-49, blurred by its glass);
          otherwise behind the page so the cards pass over it */}
      <img
        src="/sonicwomb.jpg"
        alt=""
        aria-hidden="true"
        style={{
          position: 'fixed',
          ...(PLAYER_AT_TOP ? { top: 'var(--nav-h, 53px)' } : { bottom: 0 }),
          left: 0,
          right: 0,
          width: '100%',
          height: PLAYER_AT_TOP ? `${PLAYER_HEIGHT}px` : '200px',
          objectFit: 'contain',
          zIndex: audioStripOpen(currentMix) ? 49 : -1,
          mixBlendMode: 'screen',
          animation: 'colour-cycle 6s linear infinite',
          clipPath: 'inset(8px 0)',
          opacity: audioStripOpen(currentMix) ? 1 : 0.25,
          transition: 'opacity 1s ease',
          pointerEvents: 'none',
        }}
      />
      <Nav />
      <Routes>
        <Route path="/" element={<Landing currentMix={currentMix} onPlay={handlePlay} />} />
        {KIND_ORDER.flatMap((k) => [
          <Route key={k} path={KINDS[k].listPath} element={<Library kind={k} currentMix={currentMix} isPlayerPlaying={isPlayerPlaying} onPlay={handlePlay} />} />,
          <Route key={`${k}-item`} path={`/${KINDS[k].segment}/:mixId`} element={<Library kind={k} currentMix={currentMix} isPlayerPlaying={isPlayerPlaying} onPlay={handlePlay} />} />,
        ])}
        <Route path="/Just_Fractals" element={<Home currentMix={currentMix} onPlay={handlePlay} />} />
        <Route path="/admin" element={<Admin />} />
      </Routes>
      {currentMix && <MediaPlayer key={currentMix.id} mix={currentMix} onClose={handleClose} onPlayStateChange={setIsPlayerPlaying} />}
    </BrowserRouter>
  );
}
