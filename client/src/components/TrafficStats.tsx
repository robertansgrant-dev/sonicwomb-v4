import { useEffect, useState } from 'react';
import { fetchStats, UnauthorizedError } from '../utils/api';
import type { TrafficStats as Stats } from '../utils/api';

interface Props {
  onUnauthorized: () => void;
}

const PERIODS = [
  { key: 'today', label: 'Today' },
  { key: 'week', label: 'Last 7 days' },
  { key: 'month', label: 'Last 30 days' },
  { key: 'all', label: 'All time' },
] as const;

function shortDate(day: string): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

export default function TrafficStats({ onUnauthorized }: Props) {
  const [stats, setStats] = useState<Stats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    fetchStats()
      .then(setStats)
      .catch((err) => {
        if (err instanceof UnauthorizedError) onUnauthorized();
        else setError('Could not load traffic stats.');
      });
  }, [onUnauthorized]);

  if (error) return <p className="text-red-400 text-sm">{error}</p>;
  if (!stats) return <p className="text-cyan-400 text-sm animate-pulse">Loading traffic…</p>;

  const max = Math.max(1, ...stats.daily.map((d) => d.visits));
  const hovered = hover !== null ? stats.daily[hover] : null;

  return (
    <section className="flex flex-col gap-4">
      <div className="flex items-baseline justify-between">
        <h2 className="text-xs uppercase tracking-widest text-gray-500">Traffic</h2>
        {stats.since && <span className="text-xs text-gray-600">Counting since {shortDate(stats.since)}</span>}
      </div>

      {/* Headline numbers */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {PERIODS.map(({ key, label }) => (
          <div key={key} className="glass rounded-xl px-4 py-3">
            <div className="text-xs text-gray-400 uppercase tracking-wider">{label}</div>
            <div className="text-2xl font-black text-white tabular-nums mt-1">{stats.totals[key].visits}</div>
            <div className="text-xs text-gray-500 tabular-nums">
              {stats.totals[key].visits === 1 ? 'visit' : 'visits'} · {stats.totals[key].visitors} unique
            </div>
          </div>
        ))}
      </div>

      {/* Daily visits, last 30 days */}
      <div className="glass rounded-xl px-5 py-4">
        <div className="flex items-baseline justify-between mb-3 text-xs">
          <span className="text-gray-400 uppercase tracking-wider">Daily visits, last 30 days</span>
          <span className="text-gray-300 tabular-nums h-4">
            {hovered && `${shortDate(hovered.day)}: ${hovered.visits} ${hovered.visits === 1 ? 'visit' : 'visits'}, ${hovered.visitors} unique`}
          </span>
        </div>
        <div className="relative h-32 border-b border-white/10" onMouseLeave={() => setHover(null)}>
          <span className="absolute -top-1 left-0 text-[10px] text-gray-600 tabular-nums">{max}</span>
          <div className="absolute inset-0 flex items-end gap-[2px] pl-6">
            {stats.daily.map((d, i) => (
              <div
                key={d.day}
                className="flex-1 h-full flex items-end cursor-default"
                onMouseEnter={() => setHover(i)}
                onTouchStart={() => setHover(i)}
                aria-hidden="true"
              >
                <div
                  className={`w-full rounded-t-[4px] transition-colors ${hover === i ? 'bg-cyan-300' : 'bg-cyan-400/70'}`}
                  style={{ height: d.visits ? `${(d.visits / max) * 100}%` : 0, minHeight: d.visits ? 2 : 0 }}
                />
              </div>
            ))}
          </div>
        </div>
        <div className="flex justify-between pl-6 mt-1 text-[10px] text-gray-600">
          <span>{shortDate(stats.daily[0].day)}</span>
          <span>{shortDate(stats.daily[15].day)}</span>
          <span>Today</span>
        </div>
        <table className="sr-only">
          <caption>Daily visits, last 30 days</caption>
          <thead><tr><th>Day</th><th>Visits</th><th>Unique visitors</th></tr></thead>
          <tbody>
            {stats.daily.map((d) => (
              <tr key={d.day}><td>{d.day}</td><td>{d.visits}</td><td>{d.visitors}</td></tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Top lists */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className="glass rounded-xl px-5 py-4">
          <div className="text-xs text-gray-400 uppercase tracking-wider mb-2">Shared links opened</div>
          {stats.topMixes.length === 0 ? (
            <p className="text-xs text-gray-600">No shared links opened yet.</p>
          ) : (
            <ul className="flex flex-col gap-1 text-sm">
              {stats.topMixes.map((m) => (
                <li key={m.id} className="flex justify-between gap-3">
                  <span className="truncate text-gray-300">
                    {m.title}
                    {m.kind && m.kind !== 'mix' && <span className="text-gray-600"> · {m.kind === 'field' ? 'field recording' : m.kind}</span>}
                  </span>
                  <span className="tabular-nums text-gray-400">{m.opens}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="glass rounded-xl px-5 py-4">
          <div className="text-xs text-gray-400 uppercase tracking-wider mb-2">Where visitors came from</div>
          {stats.sources.length === 0 ? (
            <p className="text-xs text-gray-600">No visits yet.</p>
          ) : (
            <ul className="flex flex-col gap-1 text-sm">
              {stats.sources.map((s) => (
                <li key={s.source} className="flex justify-between gap-3">
                  <span className="truncate text-gray-300">{s.source}</span>
                  <span className="tabular-nums text-gray-400">{s.visits}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <p className="text-xs text-gray-600">
        Your own browser isn't counted once you've logged in here. Unique visitors are counted per day; WhatsApp and most apps don't pass on where a link came from, so those show as Direct.
      </p>
    </section>
  );
}
