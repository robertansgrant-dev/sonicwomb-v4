import { useEffect, useState, useRef, useCallback } from 'react';
import { fetchSite, saveSite, uploadSitePhoto, deleteSitePhoto, siteMediaUrl, UnauthorizedError } from '../utils/api';
import type { SiteSettings } from '../utils/api';

const MAX_PHOTO_PX = 1200;

// Shrinks a photo in the browser so phone pictures don't eat server storage
function resizeImage(file: File): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, MAX_PHOTO_PX / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Could not process image'))), 'image/jpeg', 0.85);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not read image'));
    };
    img.src = url;
  });
}

interface Props {
  onUnauthorized: () => void;
}

export default function HomePageEditor({ onUnauthorized }: Props) {
  const [site, setSite] = useState<SiteSettings | null>(null);
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const apply = useCallback((s: SiteSettings) => {
    setSite(s);
    setTitle(s.intro_title);
    setText(s.intro_text);
  }, []);

  useEffect(() => {
    fetchSite().then(apply).catch(() => setMessage({ ok: false, text: 'Could not load home page content.' }));
  }, [apply]);

  const run = useCallback(async (action: () => Promise<SiteSettings>, done: string) => {
    setBusy(true);
    setMessage(null);
    try {
      apply(await action());
      setMessage({ ok: true, text: done });
    } catch (err) {
      if (err instanceof UnauthorizedError) onUnauthorized();
      else setMessage({ ok: false, text: err instanceof Error ? err.message : 'Something went wrong' });
    } finally {
      setBusy(false);
    }
  }, [apply, onUnauthorized]);

  const handlePhoto = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    run(async () => uploadSitePhoto(await resizeImage(file)), 'Photo updated.');
  }, [run]);

  if (!site) {
    return (
      <div className="glass rounded-xl p-6 max-w-lg w-full text-sm text-gray-400">
        {message?.text ?? 'Loading home page…'}
      </div>
    );
  }

  return (
    <form
      onSubmit={(e) => { e.preventDefault(); run(() => saveSite({ intro_title: title, intro_text: text }), 'Introduction saved.'); }}
      className="glass rounded-xl p-6 flex flex-col gap-4 max-w-lg w-full"
    >
      <div className="flex items-center justify-between">
        <h2 className="text-cyan-400 font-bold text-lg">Home Page</h2>
        <a href="/" target="_blank" rel="noopener noreferrer" className="text-xs text-gray-400 hover:text-white">View ↗</a>
      </div>

      {/* Photo */}
      <div className="flex items-center gap-4">
        {site.intro_photo ? (
          <img src={siteMediaUrl(site.intro_photo)} alt="" className="w-24 h-24 object-cover rounded-lg flex-shrink-0" />
        ) : (
          <div className="w-24 h-24 rounded-lg border border-dashed border-white/20 flex items-center justify-center text-xs text-gray-500 text-center flex-shrink-0">
            No photo
          </div>
        )}
        <div className="flex flex-col gap-2">
          <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" onChange={handlePhoto} className="hidden" />
          <button
            type="button"
            disabled={busy}
            onClick={() => fileRef.current?.click()}
            className="text-xs text-cyan-400 px-3 py-1 rounded border border-cyan-400/40 hover:border-cyan-300 disabled:opacity-40"
          >
            {site.intro_photo ? 'Change photo' : 'Add photo'}
          </button>
          {site.intro_photo && (
            <button
              type="button"
              disabled={busy}
              onClick={() => { if (window.confirm('Remove the home page photo?')) run(deleteSitePhoto, 'Photo removed.'); }}
              className="text-xs text-red-400 px-3 py-1 rounded border border-red-500/30 hover:border-red-400/50 disabled:opacity-40"
            >
              Remove photo
            </button>
          )}
        </div>
      </div>

      {/* Intro */}
      <div className="flex flex-col gap-1">
        <label className="text-xs text-gray-400 uppercase tracking-wider">Heading</label>
        <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} disabled={busy} className="input-field" />
      </div>
      <div className="flex flex-col gap-1">
        <label className="text-xs text-gray-400 uppercase tracking-wider">Introduction</label>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={8}
          disabled={busy}
          className="input-field resize-y"
        />
        <p className="text-xs text-gray-500">Leave a blank line between paragraphs. Wrap words in **double asterisks** to show them one size bigger.</p>
      </div>

      {message && <p className={`text-sm ${message.ok ? 'text-green-400' : 'text-red-400'}`}>{message.text}</p>}

      <button
        type="submit"
        disabled={busy}
        className="py-2 px-4 rounded font-semibold text-sm transition-colors bg-cyan-400/10 border border-cyan-400 text-cyan-400 hover:bg-cyan-400 hover:text-black disabled:opacity-40 disabled:cursor-not-allowed"
      >
        {busy ? 'Saving…' : 'Save Introduction'}
      </button>
    </form>
  );
}
