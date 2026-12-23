// Tracks a visitor loves (♥), kept in their own browser. Hearts on mix tracklists save just the
// artist and title; the Explore page looks those up on Deezer when it shows the list.
import { useCallback, useEffect, useState } from 'react';
import type { ExploreTrack } from './explore';

export interface Loved {
  key: string; // artist|title, lower case, punctuation removed
  artist: string;
  title: string;
  added: number;
  track?: ExploreTrack; // the Deezer track, once known
  missing?: boolean; // Deezer doesn't have it
}

const STORE = 'sw-loved';
const EVENT = 'sw-loved-change';

const norm = (s: string) => (s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ' ').trim();
export const lovedKey = (artist: string, title: string) => `${norm(artist)}|${norm(title)}`;

function load(): Loved[] {
  try {
    const list = JSON.parse(localStorage.getItem(STORE) || '[]');
    return Array.isArray(list) ? list : [];
  } catch { return []; }
}
function save(list: Loved[]) {
  try { localStorage.setItem(STORE, JSON.stringify(list)); } catch { /* storage full or blocked */ }
  window.dispatchEvent(new Event(EVENT)); // every heart on the page follows
}

const matches = (l: Loved, artist: string, title: string, id?: number) =>
  (id != null && l.track?.id === id) || l.key === lovedKey(artist, title);

export function useLoved() {
  const [list, setList] = useState<Loved[]>(load);
  useEffect(() => {
    const update = () => setList(load());
    window.addEventListener(EVENT, update);
    window.addEventListener('storage', update); // other tabs
    return () => { window.removeEventListener(EVENT, update); window.removeEventListener('storage', update); };
  }, []);

  const isLoved = useCallback((artist: string, title: string, id?: number) => list.some((l) => matches(l, artist, title, id)), [list]);

  const toggle = useCallback((artist: string, title: string, track?: ExploreTrack) => {
    const now = load();
    if (now.some((l) => matches(l, artist, title, track?.id))) {
      save(now.filter((l) => !matches(l, artist, title, track?.id)));
    } else {
      save([{ key: lovedKey(artist, title), artist, title, added: Date.now(), track }, ...now]);
    }
  }, []);

  // Fill in the Deezer track (or mark it as not on Deezer) for a heart from a tracklist
  const resolve = useCallback((key: string, track: ExploreTrack | null) => {
    save(load().map((l) => (l.key === key ? (track ? { ...l, track, missing: false } : { ...l, missing: true }) : l)));
  }, []);

  return { list, isLoved, toggle, resolve };
}

export function Heart({ on, className = '' }: { on: boolean; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true" fill={on ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
      <path d="M12 20.5s-7.5-4.6-9.3-9.2C1.4 7.9 3.6 4.5 7 4.5c2 0 3.6 1.1 5 3 1.4-1.9 3-3 5-3 3.4 0 5.6 3.4 4.3 6.8-1.8 4.6-9.3 9.2-9.3 9.2z" />
    </svg>
  );
}
