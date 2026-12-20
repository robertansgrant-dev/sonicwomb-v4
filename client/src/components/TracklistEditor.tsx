import { useState } from 'react';
import { parseTracklist } from '../utils/tracklist';
import type { TrackRow } from '../utils/tracklist';

interface Props {
  rows: TrackRow[];
  onChange: (rows: TrackRow[]) => void;
  disabled?: boolean;
}

const smallBtn =
  'w-6 h-6 shrink-0 flex items-center justify-center rounded text-xs border border-white/10 text-gray-400 hover:text-white hover:border-white/30 disabled:opacity-30 disabled:cursor-not-allowed';

// Admin editor for a mix tracklist: one Artist | Title row per track, with reorder and remove.
// A copied list (e.g. from the Mixcloud creator dashboard) becomes rows three ways: the
// "Paste from Mixcloud" box, pasting several lines into any row, or dropping text on the editor.
export default function TracklistEditor({ rows, onChange, disabled }: Props) {
  const [pasting, setPasting] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [dropping, setDropping] = useState(false);
  const preview = parseTracklist(pasteText);
  const filled = rows.filter((r) => r.artist.trim() || r.title.trim());

  const update = (i: number, field: keyof TrackRow, value: string) =>
    onChange(rows.map((r, j) => (j === i ? { ...r, [field]: value } : r)));
  const move = (i: number, by: number) => {
    const next = [...rows];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    onChange(next);
  };
  const addPasted = (replace: boolean) => {
    if (preview.length) onChange(replace ? preview : [...filled, ...preview]);
    setPasteText('');
    setPasting(false);
  };
  // Several lines pasted into one row's box become rows there (a single line pastes normally)
  const pasteIntoRow = (i: number, e: React.ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text');
    if (!/[\n\t]/.test(text.trim())) return;
    const parsed = parseTracklist(text);
    if (!parsed.length) return;
    e.preventDefault();
    const row = rows[i];
    const keep = row.artist.trim() || row.title.trim() ? [row] : [];
    onChange([...rows.slice(0, i), ...keep, ...parsed, ...rows.slice(i + 1)]);
  };
  const handleDrop = (e: React.DragEvent) => {
    setDropping(false);
    const parsed = parseTracklist(e.dataTransfer.getData('text'));
    if (disabled || !parsed.length) return;
    e.preventDefault();
    onChange([...filled, ...parsed]);
  };

  return (
    <div
      className={`flex flex-col gap-2 rounded transition-colors ${dropping ? 'bg-cyan-400/10 outline-dashed outline-1 outline-cyan-400/60' : ''}`}
      onDragOver={(e) => {
        if (disabled || !e.dataTransfer.types.includes('text/plain')) return;
        e.preventDefault();
        setDropping(true);
      }}
      onDragLeave={() => setDropping(false)}
      onDrop={handleDrop}
    >
      <div className="flex items-center justify-between">
        <label className="text-xs text-gray-400 uppercase tracking-wider">
          Tracklist{rows.length > 0 && ` (${rows.length})`}
        </label>
        <button
          type="button"
          onClick={() => setPasting((p) => !p)}
          disabled={disabled}
          className="text-xs text-gray-400 hover:text-cyan-400 transition-colors disabled:opacity-40"
        >
          {pasting ? 'Cancel paste' : 'Paste from Mixcloud'}
        </button>
      </div>

      {pasting && (
        <div className="flex flex-col gap-2">
          <textarea
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            rows={5}
            autoFocus
            placeholder={'Copy the tracklist from your Mixcloud creator dashboard and paste it here.\n\nAlso works with lines like:\n01. Artist - Track'}
            className="input-field resize-y text-sm"
          />
          {preview.length > 0 && (
            <p className="text-xs text-gray-400">
              Found {preview.length} {preview.length === 1 ? 'track' : 'tracks'}:{' '}
              {preview.slice(0, 3).map((t) => (t.artist ? `${t.artist} — ${t.title}` : t.title)).join(' · ')}
              {preview.length > 3 && ' …'}
            </p>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => addPasted(false)}
              disabled={!preview.length}
              className="text-xs text-cyan-400 px-3 py-1 rounded border border-cyan-400/40 hover:border-cyan-300 disabled:opacity-40"
            >
              {filled.length ? `Add ${preview.length || ''} to the end` : `Add ${preview.length || ''} tracks`}
            </button>
            {filled.length > 0 && (
              <button
                type="button"
                onClick={() => { if (window.confirm(`Replace the ${filled.length} tracks already here?`)) addPasted(true); }}
                disabled={!preview.length}
                className="text-xs text-gray-400 px-3 py-1 rounded border border-white/10 hover:text-white hover:border-white/30 disabled:opacity-40"
              >
                Replace all
              </button>
            )}
          </div>
        </div>
      )}

      {rows.length > 0 && (
        <ol className="flex flex-col gap-1.5 max-h-72 overflow-y-auto pr-1">
          {rows.map((row, i) => (
            <li key={i} className="flex items-center gap-1.5 border-b border-white/5 pb-1.5 sm:border-0 sm:pb-0">
              <span className="w-5 shrink-0 text-right text-xs text-gray-500">{i + 1}</span>
              {/* Artist above title on phones, side by side from sm up */}
              <div className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:gap-1.5">
                <input
                  type="text"
                  value={row.artist}
                  onChange={(e) => update(i, 'artist', e.target.value)}
                  onPaste={(e) => pasteIntoRow(i, e)}
                  placeholder="Artist"
                  aria-label={`Track ${i + 1} artist`}
                  disabled={disabled}
                  className="input-field min-w-0 flex-1 !py-1 text-sm"
                />
                <input
                  type="text"
                  value={row.title}
                  onChange={(e) => update(i, 'title', e.target.value)}
                  onPaste={(e) => pasteIntoRow(i, e)}
                  placeholder="Track title *"
                  aria-label={`Track ${i + 1} title`}
                  disabled={disabled}
                  className={`input-field min-w-0 flex-1 !py-1 text-sm ${row.artist.trim() && !row.title.trim() ? '!border-red-500/60' : ''}`}
                />
              </div>
              <button type="button" onClick={() => move(i, -1)} disabled={disabled || i === 0} aria-label="Move up" className={smallBtn}>↑</button>
              <button type="button" onClick={() => move(i, 1)} disabled={disabled || i === rows.length - 1} aria-label="Move down" className={smallBtn}>↓</button>
              <button
                type="button"
                onClick={() => onChange(rows.filter((_, j) => j !== i))}
                disabled={disabled}
                aria-label={`Remove track ${i + 1}`}
                className={`${smallBtn} hover:!text-red-400 hover:!border-red-400/50`}
              >
                ×
              </button>
            </li>
          ))}
        </ol>
      )}

      <button
        type="button"
        onClick={() => onChange([...rows, { artist: '', title: '' }])}
        disabled={disabled}
        className="self-start text-xs text-cyan-400 px-3 py-1 rounded border border-cyan-400/40 hover:border-cyan-300 disabled:opacity-40"
      >
        + Add track
      </button>
    </div>
  );
}
