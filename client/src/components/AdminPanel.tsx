import { useState, useCallback, useRef } from 'react';
import { uploadMix } from '../utils/api';
import type { Mix, MixKind } from '../types';
import { KINDS, KIND_ORDER } from '../types';
import GenreSelect from './GenreSelect';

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
  kind: MixKind;
  onKindChange: (kind: MixKind) => void;
  onUploaded: (mix: Mix) => void;
  extraGenres?: string[];
  footer?: React.ReactNode; // shown at the bottom of the upload box (e.g. storage usage)
}

export default function AdminPanel({ kind, onKindChange, onUploaded, extraGenres, footer }: Props) {
  const [bpm, setBpm] = useState('');
  const [musicalKey, setMusicalKey] = useState('');
  const [label, setLabel] = useState('');
  const [youtube, setYoutube] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [fileDuration, setFileDuration] = useState<number | null>(null);
  const [title, setTitle] = useState('');
  const [date, setDate] = useState('');
  const [event, setEvent] = useState('');
  const [genre, setGenre] = useState('');
  const [tracklist, setTracklist] = useState('');
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0] ?? null;
    if (!f) return;
    const ext = f.name.split('.').pop()?.toLowerCase();
    if (ext !== 'flac' && ext !== 'mp3') {
      setError('Only .flac or .mp3 files are accepted.');
      setFile(null);
      return;
    }
    if (f.size > 500 * 1024 * 1024) {
      setError('File exceeds 500MB limit.');
      setFile(null);
      return;
    }
    setError(null);
    setFile(f);
    setFileDuration(null);
    const url = URL.createObjectURL(f);
    const audio = new Audio();
    audio.onloadedmetadata = () => {
      if (isFinite(audio.duration)) setFileDuration(Math.round(audio.duration));
      URL.revokeObjectURL(url);
    };
    audio.onerror = () => URL.revokeObjectURL(url);
    audio.src = url;
  }, []);

  const handleSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (kind === 'video' && !youtube.trim()) return setError('Add the YouTube link for this video.');
      if (!file && !youtube.trim()) return setError('Choose a FLAC or MP3 file, or add a YouTube link.');
      if (!title.trim()) return setError('Title is required.');
      if (!date.trim()) return setError('Date is required.');
      if (!/^\d{2}\/\d{2}\/\d{4}$/.test(date.trim())) return setError('Date must be DD/MM/YYYY.');

      setError(null);
      setSuccess(false);
      setProgress(0);

      const fd = new FormData();
      if (file && kind !== 'video') fd.append('file', file);
      if (youtube.trim()) fd.append('youtube', youtube.trim());
      fd.append('title', title.trim());
      fd.append('date', toIso(date.trim()));
      fd.append('kind', kind);
      if (genre) fd.append('genre', genre);
      if (kind !== 'track' && event.trim()) fd.append('event', event.trim());
      if (kind === 'mix' && tracklist.trim()) fd.append('tracklist', tracklist.trim());
      if (kind === 'track') {
        if (bpm.trim()) fd.append('bpm', bpm.trim());
        if (musicalKey.trim()) fd.append('musical_key', musicalKey.trim());
        if (label.trim()) fd.append('label', label.trim());
      }
      if (fileDuration != null) fd.append('duration', String(fileDuration));

      try {
        const mix = await uploadMix(fd, setProgress);
        onUploaded(mix);
        setSuccess(true);
        setTitle('');
        setDate('');
        setEvent('');
        setGenre('');
        setTracklist('');
        setBpm('');
        setMusicalKey('');
        setLabel('');
        setYoutube('');
        setFile(null);
        setFileDuration(null);
        setProgress(null);
        if (fileInputRef.current) fileInputRef.current.value = '';
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Upload failed');
        setProgress(null);
      }
    },
    [file, fileDuration, title, date, event, genre, tracklist, kind, bpm, musicalKey, label, onUploaded]
  );

  const uploading = progress !== null;

  return (
    <form onSubmit={handleSubmit} className="glass rounded-xl p-6 flex flex-col gap-4 max-w-lg w-full">
      <h2 className="text-cyan-400 font-bold text-lg">Upload</h2>

      {/* What is being uploaded */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2" role="group" aria-label="What are you uploading?">
        {KIND_ORDER.map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => { onKindChange(k); setSuccess(false); }}
            disabled={uploading}
            aria-pressed={kind === k}
            className={`rounded-lg border px-3 py-2.5 text-left transition-colors disabled:opacity-40 ${
              kind === k
                ? 'border-cyan-400 bg-cyan-400/15 text-cyan-400'
                : 'border-white/10 text-gray-400 hover:text-white hover:border-white/30'
            }`}
          >
            <div className="font-bold text-sm sm:text-base leading-tight">{kind === k ? '● ' : '○ '}{KINDS[k].label}</div>
            <div className="text-xs opacity-80 mt-0.5">{KINDS[k].hint}</div>
          </button>
        ))}
      </div>

      {/* File (not for videos) */}
      {kind !== 'video' && <div className="flex flex-col gap-1">
        <label className="text-xs text-gray-400 uppercase tracking-wider">Audio File (FLAC or MP3){youtube.trim() ? ' (optional)' : ' *'}</label>
        <input
          ref={fileInputRef}
          type="file"
          accept=".flac,.mp3,audio/flac,audio/x-flac,audio/mpeg"
          onChange={handleFileChange}
          disabled={uploading}
          className="text-sm text-gray-300 file:mr-3 file:py-1 file:px-3 file:rounded file:border-0 file:text-xs file:bg-cyan-400/10 file:text-cyan-400 hover:file:bg-cyan-400/20 file:cursor-pointer cursor-pointer"
        />
        {file && (
          <p className="text-xs text-gray-500">
            {file.name} ({(file.size / 1024 / 1024).toFixed(1)} MB)
          </p>
        )}
      </div>}

      {/* YouTube */}
      <div className="flex flex-col gap-1">
        <label className="text-xs text-gray-400 uppercase tracking-wider">YouTube Link{kind === 'video' ? ' *' : ''}</label>
        <input
          type="url"
          value={youtube}
          onChange={(e) => setYoutube(e.target.value)}
          placeholder={kind === 'video' ? 'https://www.youtube.com/watch?v=…' : 'https://youtu.be/… (plays the video instead of audio)'}
          disabled={uploading}
          className="input-field"
        />
      </div>

      {/* Title */}
      <div className="flex flex-col gap-1">
        <label className="text-xs text-gray-400 uppercase tracking-wider">Title *</label>
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={{ mix: 'e.g. Fabric Live Set', field: 'e.g. Dawn Chorus, Glen Affric', track: 'e.g. Artist - Track Name', video: 'e.g. Live at Glenuig Hall' }[kind]}
          disabled={uploading}
          required
          className="input-field"
        />
      </div>

      {/* Date */}
      <div className="flex flex-col gap-1">
        <label className="text-xs text-gray-400 uppercase tracking-wider">Date *</label>
        <input
          type="text"
          value={date}
          onChange={(e) => setDate(formatDateInput(e.target.value))}
          placeholder="DD/MM/YYYY"
          disabled={uploading}
          className="input-field"
        />
      </div>

      {/* Event (mixes) / Location (field recordings) */}
      {kind !== 'track' && <div className="flex flex-col gap-1">
        <label className="text-xs text-gray-400 uppercase tracking-wider">{kind === 'field' ? 'Location' : 'Event'}</label>
        <input
          type="text"
          value={event}
          onChange={(e) => setEvent(e.target.value)}
          placeholder={kind === 'field' ? 'e.g. Loch Ness, Highlands' : 'e.g. Fabric, Berghain…'}
          disabled={uploading}
          className="input-field"
        />
      </div>}

      {/* Track details */}
      {kind === 'track' && (
        <>
          <div className="flex flex-col gap-1">
            <label className="text-xs text-gray-400 uppercase tracking-wider">Label / Release</label>
            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="e.g. Self-released, Ott's Dub EP…"
              disabled={uploading}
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
                placeholder="e.g. 128"
                disabled={uploading}
                className="input-field"
              />
            </div>
            <div className="flex flex-col gap-1 w-1/2">
              <label className="text-xs text-gray-400 uppercase tracking-wider">Key</label>
              <input
                type="text"
                value={musicalKey}
                onChange={(e) => setMusicalKey(e.target.value.slice(0, 12))}
                placeholder="e.g. A minor, 8A"
                disabled={uploading}
                className="input-field"
              />
            </div>
          </div>
        </>
      )}

      {/* Genre */}
      <div className="flex flex-col gap-1">
        <label className="text-xs text-gray-400 uppercase tracking-wider">Genre</label>
        <GenreSelect value={genre} onChange={setGenre} disabled={uploading} extraGenres={extraGenres} />
      </div>

      {/* Tracklist (mixes) */}
      {kind === 'mix' && <div className="flex flex-col gap-1">
        <label className="text-xs text-gray-400 uppercase tracking-wider">Tracklist</label>
        <textarea
          value={tracklist}
          onChange={(e) => setTracklist(e.target.value)}
          rows={4}
          placeholder="01. Artist - Track&#10;02. Artist - Track…"
          disabled={uploading}
          className="input-field resize-none"
        />
      </div>}

      {/* Progress */}
      {uploading && (
        <div className="flex flex-col gap-1">
          <div className="w-full bg-gray-800 rounded-full h-2 overflow-hidden">
            <div
              className="h-2 rounded-full bg-cyan-400 transition-all duration-200"
              style={{ width: `${progress}%` }}
            />
          </div>
          <p className="text-xs text-gray-400 text-center">{progress}% uploaded</p>
        </div>
      )}

      {error && <p className="text-red-400 text-sm">{error}</p>}
      {success && <p className="text-green-400 text-sm">{KINDS[kind].label} uploaded successfully!</p>}

      <button
        type="submit"
        disabled={uploading}
        className="mt-1 py-2 px-4 rounded font-semibold text-sm transition-colors
          bg-cyan-400/10 border border-cyan-400 text-cyan-400
          hover:bg-cyan-400 hover:text-black
          disabled:opacity-40 disabled:cursor-not-allowed"
      >
        {uploading ? 'Uploading…' : `Upload ${KINDS[kind].label}`}
      </button>
      {footer && <div className="border-t border-white/10 pt-4 mt-1">{footer}</div>}
    </form>
  );
}
