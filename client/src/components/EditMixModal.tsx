import { useState, useCallback } from 'react';
import { updateMix } from '../utils/api';
import type { Mix } from '../types';
import { GENRES } from '../types';

interface Props {
  mix: Mix;
  onSaved: (updated: Mix) => void;
  onClose: () => void;
}

export default function EditMixModal({ mix, onSaved, onClose }: Props) {
  const [title, setTitle] = useState(mix.title);
  const [date, setDate] = useState(mix.date);
  const [event, setEvent] = useState(mix.event ?? '');
  const [genre, setGenre] = useState(mix.genre ?? '');
  const [tracklist, setTracklist] = useState(mix.tracklist ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (!title.trim()) return setError('Title is required.');
      if (!date.trim()) return setError('Date is required.');

      setError(null);
      setSaving(true);
      try {
        const updated = await updateMix(mix.id, {
          title: title.trim(),
          date: date.trim(),
          event: event.trim() || undefined,
          genre: genre || undefined,
          tracklist: tracklist.trim() || undefined,
        });
        onSaved(updated);
        onClose();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Save failed');
      } finally {
        setSaving(false);
      }
    },
    [mix.id, title, date, event, genre, tracklist, onSaved, onClose]
  );

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center p-4"
      style={{ background: 'rgba(0,0,0,0.7)' }}
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        className="glass rounded-xl p-6 flex flex-col gap-4 w-full max-w-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-cyan-400 font-bold text-lg">Edit Mix</h2>
          <button
            type="button"
            onClick={onClose}
            className="text-gray-400 hover:text-white transition-colors text-xl leading-none"
          >
            ×
          </button>
        </div>

        <div className="flex flex-col gap-1">
          <label className="text-xs text-gray-400 uppercase tracking-wider">Title *</label>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            disabled={saving}
            required
            className="input-field"
          />
        </div>

        <div className="flex flex-col gap-1">
          <label className="text-xs text-gray-400 uppercase tracking-wider">Date *</label>
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            disabled={saving}
            required
            className="input-field"
          />
        </div>

        <div className="flex flex-col gap-1">
          <label className="text-xs text-gray-400 uppercase tracking-wider">Event</label>
          <input
            type="text"
            value={event}
            onChange={(e) => setEvent(e.target.value)}
            placeholder="e.g. Fabric, Berghain…"
            disabled={saving}
            className="input-field"
          />
        </div>

        <div className="flex flex-col gap-1">
          <label className="text-xs text-gray-400 uppercase tracking-wider">Genre</label>
          <select
            value={genre}
            onChange={(e) => setGenre(e.target.value)}
            disabled={saving}
            className="input-field"
          >
            <option value="">— Select —</option>
            {GENRES.map((g) => (
              <option key={g} value={g}>{g}</option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1">
          <label className="text-xs text-gray-400 uppercase tracking-wider">Tracklist</label>
          <textarea
            value={tracklist}
            onChange={(e) => setTracklist(e.target.value)}
            rows={4}
            placeholder="01. Artist - Track&#10;02. Artist - Track…"
            disabled={saving}
            className="input-field resize-none"
          />
        </div>

        {error && <p className="text-red-400 text-sm">{error}</p>}

        <div className="flex gap-3 mt-1">
          <button
            type="submit"
            disabled={saving}
            className="flex-1 py-2 px-4 rounded font-semibold text-sm transition-colors
              bg-cyan-400/10 border border-cyan-400 text-cyan-400
              hover:bg-cyan-400 hover:text-black
              disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {saving ? 'Saving…' : 'Save Changes'}
          </button>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="py-2 px-4 rounded font-semibold text-sm transition-colors
              border border-gray-600 text-gray-400 hover:text-white hover:border-gray-400
              disabled:opacity-40 disabled:cursor-not-allowed"
          >
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}
