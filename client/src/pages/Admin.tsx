import { useState, useEffect, useCallback } from 'react';
import AdminPanel from '../components/AdminPanel';
import MixGrid from '../components/MixGrid';
import MediaPlayer from '../components/MediaPlayer';
import EditMixModal from '../components/EditMixModal';
import TrafficStats from '../components/TrafficStats';
import HomePageEditor from '../components/HomePageEditor';
import { fetchMixes, deleteMix, login, fetchDiskUsage, reorderMixes, excludeThisBrowser, setMixOnline, setMixFeatured, UnauthorizedError, AUTH_EVENT } from '../utils/api';
import type { Mix, MixKind } from '../types';
import { GENRES, KINDS, KIND_ORDER, kindOf } from '../types';
import { playerPadding } from '../utils/layout';

const TOKEN_KEY = 'sw_token';

// sitePlaying: what the site-wide player (started on another page) is playing, if anything
export default function Admin({ sitePlaying = null }: { sitePlaying?: Mix | null }) {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem(TOKEN_KEY));
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loggingIn, setLoggingIn] = useState(false);

  const [mixes, setMixes] = useState<Mix[]>([]);
  const [tab, setTab] = useState<MixKind>('mix');
  const [currentMix, setCurrentMix] = useState<Mix | null>(null);
  const [editingMix, setEditingMix] = useState<Mix | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [disk, setDisk] = useState<{ total: number; used: number; available: number } | null>(null);

  const loadMixes = useCallback(() => {
    setLoading(true);
    fetchMixes()
      .then(setMixes)
      .catch(() => setLoadError('Could not load mixes.'))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (token) {
      excludeThisBrowser();
      loadMixes();
      fetchDiskUsage().then(setDisk).catch(() => null);
    }
  }, [token, loadMixes]);

  const handleLogin = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      setLoginError(null);
      setLoggingIn(true);
      try {
        const t = await login(password);
        localStorage.setItem(TOKEN_KEY, t);
        setToken(t);
        window.dispatchEvent(new Event(AUTH_EVENT));
      } catch (err) {
        setLoginError(err instanceof Error ? err.message : 'Login failed');
      } finally {
        setLoggingIn(false);
      }
    },
    [password]
  );

  const handleLogout = useCallback(() => {
    localStorage.removeItem(TOKEN_KEY);
    setToken(null);
    window.dispatchEvent(new Event(AUTH_EVENT));
    setMixes([]);
  }, []);

  const handleUnauthorized = useCallback(() => {
    handleLogout();
    setLoginError('Your session expired. Please log in again.');
  }, [handleLogout]);

  const handleUploaded = useCallback((mix: Mix) => {
    setMixes((prev) => [mix, ...prev]);
    setTab(kindOf(mix));
    fetchDiskUsage().then(setDisk).catch(() => null);
  }, []);

  const handleSaved = useCallback((updated: Mix) => {
    setMixes((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
    setCurrentMix((prev) => (prev?.id === updated.id ? updated : prev));
  }, []);

  // Reordering happens within one tab; the other kind keeps its own order
  const handleReorder = useCallback((reordered: Mix[]) => {
    const ids = new Set(reordered.map((m) => m.id));
    setMixes((prev) => [...reordered, ...prev.filter((m) => !ids.has(m.id))]);
    reorderMixes(reordered.map((m) => m.id)).catch(() => null);
  }, []);

  const handleToggleOnline = useCallback(async (mix: Mix) => {
    const online = mix.online === 0;
    const apply = (value: number) =>
      setMixes((prev) => prev.map((m) => (m.id === mix.id ? { ...m, online: value } : m)));
    apply(online ? 1 : 0);
    try {
      await setMixOnline(mix.id, online);
    } catch (err) {
      apply(online ? 0 : 1);
      if (err instanceof UnauthorizedError) handleUnauthorized();
      else alert(err instanceof Error ? err.message : 'Could not change online status');
    }
  }, [handleUnauthorized]);

  // One featured item per kind: featuring one clears the others of the same kind
  const handleToggleFeatured = useCallback(async (mix: Mix) => {
    const featured = mix.featured !== 1;
    const kind = kindOf(mix);
    let previous: Mix[] = [];
    setMixes((prev) => {
      previous = prev;
      return prev.map((m) =>
        m.id === mix.id ? { ...m, featured: featured ? 1 : 0 } : featured && kindOf(m) === kind ? { ...m, featured: 0 } : m
      );
    });
    try {
      await setMixFeatured(mix.id, featured);
    } catch (err) {
      setMixes(previous);
      if (err instanceof UnauthorizedError) handleUnauthorized();
      else alert(err instanceof Error ? err.message : 'Could not change featured');
    }
  }, [handleUnauthorized]);

  const handleDelete = useCallback(async (id: number) => {
    try {
      await deleteMix(id);
      setMixes((prev) => prev.filter((m) => m.id !== id));
      setCurrentMix((prev) => (prev?.id === id ? null : prev));
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Delete failed');
    }
  }, []);

  if (!token) {
    return (
      <div className="min-h-screen flex items-center justify-center px-4">
        <form
          onSubmit={handleLogin}
          className="glass rounded-xl p-8 w-full max-w-sm flex flex-col gap-4"
        >
          <h1 className="text-2xl font-black text-cyan-400 text-center">Admin</h1>
          <div className="flex flex-col gap-1">
            <label className="text-xs text-gray-400 uppercase tracking-wider">Password</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter admin password"
              required
              autoFocus
              className="input-field"
            />
          </div>
          {loginError && <p className="text-red-400 text-sm">{loginError}</p>}
          <button
            type="submit"
            disabled={loggingIn}
            className="py-2 px-4 rounded font-semibold text-sm transition-colors
              bg-cyan-400/10 border border-cyan-400 text-cyan-400
              hover:bg-cyan-400 hover:text-black
              disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {loggingIn ? 'Logging in…' : 'Login'}
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="min-h-screen text-white">
      <div className="px-3 pt-20 pb-64" style={playerPadding(currentMix ?? sitePlaying)}>
        <div className="flex items-center justify-between mb-8">
          <h1 className="text-3xl font-black text-cyan-400">Admin Panel</h1>
          <div className="flex items-center gap-2">
            <a
              href="https://search.google.com/search-console?resource_id=https%3A%2F%2Fwww.sonicwomb.com%2F"
              target="_blank"
              rel="noopener noreferrer"
              className="text-xs text-cyan-400 hover:text-cyan-300 transition-colors px-3 py-1 rounded border border-cyan-400/30 hover:border-cyan-300/50"
            >
              Google Search Console ↗
            </a>
            <button
              onClick={handleLogout}
              className="text-xs text-gray-400 hover:text-white transition-colors px-3 py-1 rounded border border-gray-700 hover:border-gray-500"
            >
              Logout
            </button>
          </div>
        </div>

        <div className="flex flex-col gap-10">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
            <AdminPanel
              kind={tab}
              onKindChange={setTab}
              onUploaded={handleUploaded}
              extraGenres={mixes.map((m) => m.genre).filter((g): g is string => g !== null && !(GENRES as string[]).includes(g))}
              footer={disk && (() => {
                const usedGb = (disk.used / 1024 ** 3).toFixed(1);
                const totalGb = (disk.total / 1024 ** 3).toFixed(1);
                const pct = Math.round((disk.used / disk.total) * 100);
                const barColor = pct >= 90 ? 'bg-red-500' : pct >= 75 ? 'bg-yellow-400' : 'bg-cyan-400';
                return (
                  <div className="flex flex-col gap-2">
                    <div className="flex items-center justify-between text-xs text-gray-400 uppercase tracking-wider">
                      <span>Storage</span>
                      <span className="tabular-nums">{usedGb} GB / {totalGb} GB used ({pct}%)</span>
                    </div>
                    <div className="w-full bg-gray-800 rounded-full h-2.5 overflow-hidden">
                      <div
                        className={`h-2.5 rounded-full transition-all duration-500 ${barColor}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <p className="text-xs text-gray-500">{(disk.available / 1024 ** 3).toFixed(1)} GB free</p>
                  </div>
                );
              })()}
            />
            <HomePageEditor onUnauthorized={handleUnauthorized} />
          </div>

          <section>
            <div className="flex flex-wrap gap-2 mb-4" role="tablist">
              {KIND_ORDER.map((k) => {
                const count = mixes.filter((m) => kindOf(m) === k).length;
                return (
                  <button
                    key={k}
                    role="tab"
                    aria-selected={tab === k}
                    onClick={() => setTab(k)}
                    className={`text-xs uppercase tracking-widest px-3 py-1 rounded border transition-colors ${
                      tab === k ? 'text-cyan-400 border-cyan-400/50 bg-cyan-400/10' : 'text-gray-500 border-white/10 hover:text-white'
                    }`}
                  >
                    {KINDS[k].plural} ({count})
                  </button>
                );
              })}
            </div>
            <MixGrid
              mixes={mixes.filter((m) => kindOf(m) === tab)}
              emptyText={`No ${KINDS[tab].plural.toLowerCase()} yet.`}
              currentMix={currentMix}
              onPlay={(m) => setCurrentMix((prev) => (prev?.id === m.id ? null : m))}
              onDelete={handleDelete}
              onEdit={setEditingMix}
              onToggleOnline={handleToggleOnline}
              onToggleFeatured={handleToggleFeatured}
              onReorder={handleReorder}
              isAdmin
              loading={loading}
              error={loadError}
            />
          </section>

          <TrafficStats onUnauthorized={handleUnauthorized} />
        </div>
      </div>

      {currentMix && <MediaPlayer key={currentMix.id} mix={currentMix} onClose={() => setCurrentMix(null)} />}
      {editingMix && (
        <EditMixModal
          mix={editingMix}
          onSaved={handleSaved}
          onClose={() => setEditingMix(null)}
          extraGenres={mixes.map((m) => m.genre).filter((g): g is string => g !== null && !(GENRES as string[]).includes(g))}
        />
      )}
    </div>
  );
}
