import type { Mix, TracklistItem } from '../types';

const BASE = import.meta.env.VITE_API_BASE ?? '/api';

function getToken(): string | null {
  return localStorage.getItem('sw_token');
}

// True while a saved admin login hasn't expired (the token's own expiry time; the server still checks it)
export function isLoggedIn(): boolean {
  const token = getToken();
  if (!token) return false;
  try {
    const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    return typeof payload.exp !== 'number' || payload.exp * 1000 > Date.now();
  } catch {
    return false;
  }
}

// Fired on login and logout so the menu can show or hide its Admin link straight away
export const AUTH_EVENT = 'sw-auth-change';

function authHeaders(): HeadersInit {
  const token = getToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export async function fetchMixes(): Promise<Mix[]> {
  const res = await fetch(`${BASE}/mixes`);
  if (!res.ok) throw new Error('Failed to fetch mixes');
  return res.json();
}

export async function login(password: string): Promise<string> {
  const res = await fetch(`${BASE}/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || 'Login failed');
  }
  const data = await res.json();
  return data.token as string;
}

export async function uploadMix(
  formData: FormData,
  onProgress?: (pct: number) => void
): Promise<Mix> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${BASE}/mixes`);
    const token = getToken();
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);

    xhr.upload.addEventListener('progress', (e) => {
      if (e.lengthComputable && onProgress) {
        onProgress(Math.round((e.loaded / e.total) * 100));
      }
    });

    xhr.addEventListener('load', () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText));
        } catch {
          reject(new Error('Invalid response'));
        }
      } else {
        try {
          const err = JSON.parse(xhr.responseText);
          reject(new Error(err.error || `Upload failed (${xhr.status})`));
        } catch {
          reject(new Error(`Upload failed (${xhr.status})`));
        }
      }
    });

    xhr.addEventListener('error', () => reject(new Error('Network error')));
    xhr.send(formData);
  });
}

export async function updateMix(
  id: number,
  data: {
    title: string;
    date: string;
    event?: string;
    genre?: string;
    tracklist?: string;
    bpm?: number;
    musical_key?: string;
    label?: string;
    youtube?: string; // URL or id; '' removes the video
  }
): Promise<Mix> {
  const res = await fetch(`${BASE}/mixes/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeaders() },
    body: JSON.stringify(data),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || 'Update failed');
  }
  return res.json();
}

// Replaces a mix's whole tracklist; returns the saved rows
export async function saveTracklist(id: number, items: { artist: string | null; title: string }[]): Promise<TracklistItem[]> {
  const res = await fetch(`${BASE}/mixes/${id}/tracklist`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...authHeaders() },
    body: JSON.stringify({ items }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || 'Saving the tracklist failed');
  }
  return ((await res.json()) as { tracklist_items: TracklistItem[] }).tracklist_items;
}

export async function deleteMix(id: number): Promise<void> {
  const res = await fetch(`${BASE}/mixes/${id}`, {
    method: 'DELETE',
    headers: authHeaders(),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || 'Delete failed');
  }
}

export async function saveDuration(id: number, duration: number): Promise<void> {
  await fetch(`${BASE}/mixes/${id}/duration`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ duration }),
  });
}

export async function incrementPlayCount(id: number): Promise<void> {
  await fetch(`${BASE}/mixes/${id}/play`, { method: 'POST' });
}

export async function addListenTime(id: number, seconds: number): Promise<void> {
  await fetch(`${BASE}/mixes/${id}/listen-time`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ seconds }),
  });
}

export async function fetchDiskUsage(): Promise<{ total: number; used: number; available: number }> {
  const res = await fetch(`${BASE}/admin/disk`, { headers: authHeaders() });
  if (!res.ok) throw new Error('Failed to fetch disk usage');
  return res.json();
}

export interface TrafficStats {
  totals: Record<'today' | 'week' | 'month' | 'all', { visits: number; visitors: number }>;
  daily: { day: string; visits: number; visitors: number }[];
  topMixes: { id: number; title: string; kind: string; opens: number }[];
  sources: { source: string; visits: number }[];
  since: string | null;
}

export class UnauthorizedError extends Error {}

export async function fetchStats(): Promise<TrafficStats> {
  const res = await fetch(`${BASE}/admin/stats`, { headers: authHeaders() });
  if (res.status === 401) throw new UnauthorizedError('Session expired');
  if (!res.ok) throw new Error('Failed to fetch stats');
  return res.json();
}

const NO_TRACK_KEY = 'sw_no_track';

// Marks this browser as the admin's so its visits aren't counted
export function excludeThisBrowser(): void {
  try {
    localStorage.setItem(NO_TRACK_KEY, '1');
  } catch {
    // storage unavailable
  }
}

export function trackVisit(): void {
  try {
    if (localStorage.getItem(NO_TRACK_KEY)) return;
  } catch {
    // storage unavailable — still count the visit
  }
  if (window.location.pathname.toLowerCase().startsWith('/admin')) return;
  fetch(`${BASE}/track`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: window.location.pathname, referrer: document.referrer }),
    keepalive: true,
  }).catch(() => {});
}

export async function replaceFile(
  id: number,
  formData: FormData,
  onProgress?: (pct: number) => void
): Promise<Mix> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PATCH', `${BASE}/mixes/${id}/file`);
    const token = getToken();
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);

    xhr.upload.addEventListener('progress', (e) => {
      if (e.lengthComputable && onProgress) {
        onProgress(Math.round((e.loaded / e.total) * 100));
      }
    });

    xhr.addEventListener('load', () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText));
        } catch {
          reject(new Error('Invalid response'));
        }
      } else {
        try {
          const err = JSON.parse(xhr.responseText);
          reject(new Error(err.error || `Replace failed (${xhr.status})`));
        } catch {
          reject(new Error(`Replace failed (${xhr.status})`));
        }
      }
    });

    xhr.addEventListener('error', () => reject(new Error('Network error')));
    xhr.send(formData);
  });
}

export async function setMixOnline(id: number, online: boolean): Promise<void> {
  const res = await fetch(`${BASE}/mixes/${id}/online`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeaders() },
    body: JSON.stringify({ online }),
  });
  if (res.status === 401) throw new UnauthorizedError('Session expired');
  if (!res.ok) throw new Error('Failed to update online status');
}

export async function setMixFeatured(id: number, featured: boolean): Promise<void> {
  const res = await fetch(`${BASE}/mixes/${id}/featured`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeaders() },
    body: JSON.stringify({ featured }),
  });
  if (res.status === 401) throw new UnauthorizedError('Session expired');
  if (!res.ok) throw new Error('Failed to update featured');
}

export async function reorderMixes(ids: number[]): Promise<void> {
  const res = await fetch(`${BASE}/mixes/reorder`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeaders() },
    body: JSON.stringify({ order: ids }),
  });
  if (!res.ok) throw new Error('Failed to reorder');
}

export function getAudioUrl(filename: string): string {
  return `${BASE}/audio/${encodeURIComponent(filename)}`;
}

export interface SiteSettings {
  intro_title: string;
  intro_text: string;
  intro_photo: string; // filename, '' when none
}

export async function fetchSite(): Promise<SiteSettings> {
  const res = await fetch(`${BASE}/site`);
  if (!res.ok) throw new Error('Failed to load site settings');
  return res.json();
}

export async function saveSite(data: Pick<SiteSettings, 'intro_title' | 'intro_text'>): Promise<SiteSettings> {
  const res = await fetch(`${BASE}/site`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeaders() },
    body: JSON.stringify(data),
  });
  if (res.status === 401) throw new UnauthorizedError('Session expired');
  if (!res.ok) throw new Error('Save failed');
  return res.json();
}

export async function uploadSitePhoto(photo: Blob): Promise<SiteSettings> {
  const fd = new FormData();
  fd.append('photo', photo, 'intro.jpg');
  const res = await fetch(`${BASE}/site/photo`, { method: 'POST', headers: authHeaders(), body: fd });
  if (res.status === 401) throw new UnauthorizedError('Session expired');
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || 'Photo upload failed');
  }
  return res.json();
}

export async function deleteSitePhoto(): Promise<SiteSettings> {
  const res = await fetch(`${BASE}/site/photo`, { method: 'DELETE', headers: authHeaders() });
  if (res.status === 401) throw new UnauthorizedError('Session expired');
  if (!res.ok) throw new Error('Could not remove photo');
  return res.json();
}

export function siteMediaUrl(filename: string): string {
  return `${BASE}/site-media/${encodeURIComponent(filename)}`;
}
