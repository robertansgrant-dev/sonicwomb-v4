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

// Admin editor for a mix tracklist: one Artist | Title row per track, with reorder, remove,
// and a "Paste a list" box that turns copied text into rows
export default function TracklistEditor({ rows, onChange, disabled }: Props) {
  const [pasting, setPasting] = useState(false);
  const [pasteText, setPasteText] = useState('');

  const update = (i: number, field: keyof TrackRow, value: string) =>
    onChange(rows.map((r, j) => (j === i ? { ...r, [field]: value } : r)));
  const move = (i: number, by: number) => {
    const next = [...rows];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    onChange(next);
  };
  const addPasted = () => {
    const parsed = parseTracklist(pasteText);
    if (parsed.length) onChange([...rows.filter((r) => r.artist.trim() || r.title.trim()), ...parsed]);
    setPasteText('');
    setPasting(false);
  };

  return (
    <div className="flex flex-col gap-2">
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
          {pasting ? 'Cancel paste' : 'Paste a list'}
        </button>
      </div>

      {pasting && (
        <div className="flex flex-col gap-2">
          <textarea
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            rows={5}
            placeholder={'01. Artist - Track\n02. Artist - Track…\n\nor number, artist and title on separate lines'}
            className="input-field resize-y text-sm"
          />
          <button
            type="button"
            onClick={addPasted}
            disabled={!pasteText.trim()}
            className="self-start text-xs text-cyan-400 px-3 py-1 rounded border border-cyan-400/40 hover:border-cyan-300 disabled:opacity-40"
          >
            Add {parseTracklist(pasteText).length || ''} tracks
          </button>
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
                placeholder="Artist"
                aria-label={`Track ${i + 1} artist`}
                disabled={disabled}
                className="input-field min-w-0 flex-1 !py-1 text-sm"
              />
              <input
                type="text"
                value={row.title}
                onChange={(e) => update(i, 'title', e.target.value)}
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
