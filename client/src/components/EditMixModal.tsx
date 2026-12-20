import { useState, useCallback, useRef } from 'react';
import { updateMix, replaceFile, saveTracklist } from '../utils/api';
import { parseTracklist, cleanRows } from '../utils/tracklist';
import type { TrackRow } from '../utils/tracklist';
import TracklistEditor from './TracklistEditor';
import type { Mix } from '../types';
import { KINDS, kindOf } from '../types';
import GenreSelect from './GenreSelect';

function toDisplay(yyyymmdd: string): string {
  const [y, m, d] = yyyymmdd.split('-');
  return `${d}/${m}/${y}`;
}
function toIso(ddmmyyyy: string): string {
  const [d, m, y] = ddmmyyyy.split('/');
  return `${y}-${m}-${d}`;
}
function formatDateInput(raw: string): string {
  const digits = raw.replace(/\D/g, '').slice(0, 8);
  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}/${digits.slice(2)}`;
  return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;
}

interface Props {
  mix: Mix;
  onSaved: (updated: Mix) => void;
  onClose: () => void;
  extraGenres?: string[];
}

export default function EditMixModal({ mix, onSaved, onClose, extraGenres }: Props) {
  const [title, setTitle] = useState(mix.title);
  const [date, setDate] = useState(toDisplay(mix.date));
  const [event, setEvent] = useState(mix.event ?? '');
  const [genre, setGenre] = useState(mix.genre ?? '');
  // Saved rows, or the old free-text tracklist parsed into rows
  const [tracks, setTracks] = useState<TrackRow[]>(() =>
    mix.tracklist_items?.length
      ? mix.tracklist_items.map((t) => ({ artist: t.artist ?? '', title: t.title }))
      : parseTracklist(mix.tracklist ?? '')
  );
  const [bpm, setBpm] = useState(mix.bpm != null ? String(mix.bpm) : '');
  const [musicalKey, setMusicalKey] = useState(mix.musical_key ?? '');
  const [label, setLabel] = useState(mix.label ?? '');
  const [youtube, setYoutube] = useState(mix.youtube_id ? `https://youtu.be/${mix.youtube_id}` : '');
  const kind = kindOf(mix);
  const isTrack = kind === 'track';
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [newFile, setNewFile] = useState<File | null>(null);
  const [fileProgress, setFileProgress] = useState<number | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [fileSuccess, setFileSuccess] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0] ?? null;
    if (!f) return;
    const ext = f.name.split('.').pop()?.toLowerCase();
    if (ext !== 'flac' && ext !== 'mp3') {
      setFileError('Only .flac or .mp3 files are accepted.');
      setNewFile(null);
      return;
    }
    setFileError(null);
    setFileSuccess(false);
    setNewFile(f);
  }, []);

  const handleReplaceFile = useCallback(async () => {
    if (!newFile) return;
    setFileError(null);
    setFileSuccess(false);
    setFileProgress(0);
    const fd = new FormData();
    fd.append('file', newFile);
    try {
      await replaceFile(mix.id, fd, setFileProgress);
      setFileSuccess(true);
      setNewFile(null);
      setFileProgress(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    } catch (err) {
      setFileError(err instanceof Error ? err.message : 'Replace failed');
      setFileProgress(null);
    }
  }, [mix.id, newFile]);

  const handleSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (!title.trim()) return setError('Title is required.');
      if (!date.trim()) return setError('Date is required.');
      if (!/^\d{2}\/\d{2}\/\d{4}$/.test(date.trim())) return setError('Date must be DD/MM/YYYY.');
      if (kind === 'mix' && tracks.some((t) => t.artist.trim() && !t.title.trim())) {
        return setError('Every track with an artist needs a title.');
      }

      setError(null);
      setSaving(true);
      try {
        const updated = await updateMix(mix.id, {
          title: title.trim(),
          date: toIso(date.trim()),
          event: event.trim() || undefined,
          genre: genre || undefined,
          bpm: bpm ? Number(bpm) : undefined,
          musical_key: musicalKey.trim() || undefined,
          label: label.trim() || undefined,
          youtube: youtube.trim(),
        });
        if (kind === 'mix') updated.tracklist_items = await saveTracklist(mix.id, cleanRows(tracks));
        onSaved(updated);
        onClose();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Save failed');
      } finally {
        setSaving(false);
      }
    },
    [mix.id, kind, title, date, event, genre, tracks, bpm, musicalKey, label, youtube, onSaved, onClose]
  );

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center p-4"
      style={{ background: 'rgba(0,0,0,0.7)' }}
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        className="glass rounded-xl p-6 flex flex-col gap-4 w-full min-w-0 max-w-lg max-h-[calc(100vh-2rem)] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-cyan-400 font-bold text-lg">Edit {KINDS[kind].label}</h2>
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
            type="text"
            value={date}
            onChange={(e) => setDate(formatDateInput(e.target.value))}
            placeholder="DD/MM/YYYY"
            disabled={saving}
            className="input-field"
          />
        </div>

        {isTrack ? (
          <>
            <div className="flex flex-col gap-1">
              <label className="text-xs text-gray-400 uppercase tracking-wider">Label / Release</label>
              <input
                type="text"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                disabled={saving}
                className="input-field"
              />
            </div>
            <div className="flex gap-3">
              <div className="flex flex-col gap-1 w-1/2">
                <label className="text-xs text-gray-400 uppercase tracking-wider">BPM</label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={bpm}
                  onChange={(e) => setBpm(e.target.value.replace(/\D/g, '').slice(0, 3))}
                  disabled={saving}
                  className="input-field"
                />
              </div>
              <div className="flex flex-col gap-1 w-1/2">
                <label className="text-xs text-gray-400 uppercase tracking-wider">Key</label>
                <input
                  type="text"
                  value={musicalKey}
                  onChange={(e) => setMusicalKey(e.target.value.slice(0, 12))}
                  disabled={saving}
                  className="input-field"
                />
              </div>
            </div>
          </>
        ) : (
        <div className="flex flex-col gap-1">
          <label className="text-xs text-gray-400 uppercase tracking-wider">{kind === 'field' ? 'Location' : 'Event'}</label>
          <input
            type="text"
            value={event}
            onChange={(e) => setEvent(e.target.value)}
            placeholder="e.g. Fabric, Berghain…"
            disabled={saving}
            className="input-field"
          />
        </div>
        )}

        <div className="flex flex-col gap-1">
          <label className="text-xs text-gray-400 uppercase tracking-wider">Genre</label>
          <GenreSelect value={genre} onChange={setGenre} disabled={saving} extraGenres={extraGenres} />
        </div>

        {kind === 'mix' && <TracklistEditor rows={tracks} onChange={setTracks} disabled={saving} />}

        <div className="flex flex-col gap-1">
          <label className="text-xs text-gray-400 uppercase tracking-wider">YouTube Link</label>
          <input
            type="url"
            value={youtube}
            onChange={(e) => setYoutube(e.target.value)}
            placeholder="https://youtu.be/… (leave empty for audio only)"
            disabled={saving}
            className="input-field"
          />
        </div>

        {/* Replace audio file (not for videos) */}
        {kind !== 'video' && <div className="flex flex-col gap-2 border-t border-white/10 pt-4">
          <label className="text-xs text-gray-400 uppercase tracking-wider">Replace Audio File</label>
          <p className="text-xs text-gray-500 break-all">Current: {mix.filename}</p>
          <input
            ref={fileInputRef}
            type="file"
            accept=".flac,.mp3,audio/flac,audio/x-flac,audio/mpeg"
            onChange={handleFileChange}
            disabled={fileProgress !== null}
            className="text-sm text-gray-300 file:mr-3 file:py-1 file:px-3 file:rounded file:border-0 file:text-xs file:bg-cyan-400/10 file:text-cyan-400 hover:file:bg-cyan-400/20 file:cursor-pointer cursor-pointer"
          />
          {newFile && (
            <p className="text-xs text-gray-500">{newFile.name} ({(newFile.size / 1024 / 1024).toFixed(1)} MB)</p>
          )}
          {fileProgress !== null && (
            <div className="flex flex-col gap-1">
              <div className="w-full bg-gray-800 rounded-full h-2 overflow-hidden">
                <div className="h-2 rounded-full bg-cyan-400 transition-all duration-200" style={{ width: `${fileProgress}%` }} />
              </div>
              <p className="text-xs text-gray-400 text-center">{fileProgress}% uploaded</p>
            </div>
          )}
          {fileError && <p className="text-red-400 text-xs">{fileError}</p>}
          {fileSuccess && <p className="text-green-400 text-xs">File replaced successfully!</p>}
          {newFile && fileProgress === null && (
            <button
              type="button"
              onClick={handleReplaceFile}
              className="py-1.5 px-3 rounded text-sm font-semibold transition-colors
                bg-cyan-400/10 border border-cyan-400 text-cyan-400
                hover:bg-cyan-400 hover:text-black self-start"
            >
              Upload New File
            </button>
          )}
        </div>}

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
