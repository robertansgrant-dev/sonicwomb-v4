import { useState, useCallback, useLayoutEffect, useRef, useEffect, lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, NavLink, useLocation } from 'react-router-dom';
import FractalBackground from './components/FractalBackground';
import MediaPlayer from './components/MediaPlayer';
import Home from './pages/Home';
import Library from './pages/Library';
import Landing from './pages/Landing';
import Admin from './pages/Admin';
import Explore from './pages/Explore';
// The 3D library is big, so the Cloud page loads only when it's opened
const Cloud = lazy(() => import('./pages/Cloud'));
import { incrementPlayCount, isLoggedIn, AUTH_EVENT } from './utils/api';
import type { Mix } from './types';
import { KINDS, KIND_ORDER } from './types';
import { PLAYER_AT_TOP, PLAYER_HEIGHT, audioStripOpen } from './utils/layout';

function Nav() {
  const { pathname } = useLocation();
  const navRef = useRef<HTMLElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [loggedIn, setLoggedIn] = useState(isLoggedIn);

  // Re-check on navigation (the login expires after 24h), on login/logout, and in other tabs
  useEffect(() => setLoggedIn(isLoggedIn()), [pathname]);
  useEffect(() => {
    const update = () => setLoggedIn(isLoggedIn());
    window.addEventListener(AUTH_EVENT, update);
    window.addEventListener('storage', update);
    return () => {
      window.removeEventListener(AUTH_EVENT, update);
      window.removeEventListener('storage', update);
    };
  }, []);

  // Publish the nav's height as --nav-h so the player can sit directly beneath it
  useLayoutEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const update = () => document.documentElement.style.setProperty('--nav-h', `${nav.offsetHeight}px`);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(nav);
    return () => observer.disconnect();
  }, []);

  // Close the phone menu after navigating, or on Escape
  useEffect(() => setMenuOpen(false), [pathname]);
  // Open each page at its top; otherwise it keeps the last page's scroll position and its top
  // starts hidden under the nav and player. (Shared /mix/:id links then scroll to their card.)
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [pathname]);
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  const links: { to: string; label: string; active: (isActive: boolean) => boolean; end: boolean; red?: boolean }[] = [
    ...KIND_ORDER.map((k) => ({
      to: KINDS[k].listPath,
      label: KINDS[k].plural,
      active: (isActive: boolean) => isActive || pathname.startsWith(`/${KINDS[k].segment}/`),
      end: true,
    })),
    { to: '/explore', label: 'Explore', active: (isActive: boolean) => isActive, end: false },
    { to: '/cloud', label: 'Cloud', active: (isActive: boolean) => isActive, end: false },
    { to: '/Just_Fractals', label: 'Fractals', active: (isActive: boolean) => isActive, end: false },
    // Only on devices where Robbie is logged in; anyone else gets to /admin by typing it
    ...(loggedIn ? [{ to: '/admin', label: 'Admin', active: (isActive: boolean) => isActive, end: false, red: true }] : []),
  ];

  return (
    <nav ref={navRef} className="fixed top-0 left-0 right-0 z-40 flex items-center justify-between px-4 sm:px-6 py-1 glass border-b border-white/5">
      <NavLink
        to="/"
        end
        aria-label="Sonicwomb home"
        className={({ isActive }) => `font-black whitespace-nowrap colour-cycle transition-colors text-base py-1 ${isActive ? 'text-cyan-400' : 'text-cyan-400/70 hover:text-cyan-400'}`}
      >
        Sonicwomb
      </NavLink>

      {/* Desktop and tablet: links in a row */}
      <div className="hidden md:flex items-center gap-6">
        {links.map((l) => (
          <NavLink
            key={l.to}
            to={l.to}
            end={l.end}
            className={({ isActive }) => `text-sm whitespace-nowrap transition-colors ${
              l.red ? (l.active(isActive) ? 'text-red-400' : 'text-red-500 hover:text-red-400') : l.active(isActive) ? 'text-cyan-400' : 'text-gray-400 hover:text-white'
            }`}
          >
            {l.label}
          </NavLink>
        ))}
      </div>

      {/* Phones: menu button with a drop-down list */}
      <button
        type="button"
        onClick={() => setMenuOpen((o) => !o)}
        aria-expanded={menuOpen}
        aria-controls="phone-menu"
        aria-label={menuOpen ? 'Close menu' : 'Open menu'}
        className="md:hidden text-gray-300 hover:text-white p-1.5 -mr-1.5"
      >
        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
          {menuOpen ? (
            <path d="M6 6l12 12M18 6L6 18" />
          ) : (
            <path d="M4 7h16M4 12h16M4 17h16" />
          )}
        </svg>
      </button>
      {menuOpen && (
        <div id="phone-menu" className="md:hidden absolute top-full left-0 right-0 bg-black/95 backdrop-blur border-b border-white/10 flex flex-col py-2 shadow-[0_12px_24px_rgba(0,0,0,0.6)]">
          {links.map((l) => (
            <NavLink
              key={l.to}
              to={l.to}
              end={l.end}
              className={({ isActive }) => `px-5 py-3 text-lg transition-colors ${
                l.red ? (l.active(isActive) ? 'text-red-400' : 'text-red-500 hover:text-red-400 hover:bg-white/5') : l.active(isActive) ? 'text-cyan-400' : 'text-gray-200 hover:text-white hover:bg-white/5'
              }`}
            >
              {l.label}
            </NavLink>
          ))}
        </div>
      )}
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
        id="womb-watermark"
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
        id="sonicwomb-strip"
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
        <Route path="/explore" element={<Explore currentMix={currentMix} />} />
        <Route path="/cloud" element={<Suspense fallback={null}><Cloud currentMix={currentMix} /></Suspense>} />
        <Route path="/Just_Fractals" element={<Home currentMix={currentMix} onPlay={handlePlay} />} />
        <Route path="/admin" element={<Admin sitePlaying={currentMix} />} />
      </Routes>
      {currentMix && <MediaPlayer key={currentMix.id} mix={currentMix} onClose={handleClose} onPlayStateChange={setIsPlayerPlaying} />}
    </BrowserRouter>
  );
}
