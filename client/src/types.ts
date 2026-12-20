export interface TracklistItem {
  id?: number;
  position: number;
  artist: string | null;
  title: string;
}

export interface Mix {
  id: number;
  title: string;
  date: string;
  event: string | null;
  genre: string | null;
  tracklist: string | null; // legacy free text; kept for old data
  tracklist_items?: TracklistItem[];
  duration: number | null;
  filename: string;
  filesize: number | null;
  uploadDate: string;
  play_count: number;
  total_seconds_played: number;
  sample_rate?: number | null;
  bitrate?: number | null;
  vbr?: number | null;
  channels?: string | null;
  bit_depth?: number | null;
  online?: number;
  kind?: MixKind;
  bpm?: number | null;
  musical_key?: string | null;
  label?: string | null;
  featured?: number;
  youtube_id?: string | null; // set for items that play a YouTube video
}

export type MixKind = 'mix' | 'field' | 'track' | 'video';

interface KindInfo {
  label: string; // "Mix"
  plural: string; // "Mixes"
  listPath: string; // page listing this kind
  segment: string; // shared-link path segment, e.g. /mix/12
  hint: string; // shown on the admin upload choice
}

// Everything that differs between mixes, field recordings and tracks; nav order follows this
export const KINDS: Record<MixKind, KindInfo> = {
  mix: { label: 'Mix', plural: 'Mixes', listPath: '/mixes', segment: 'mix', hint: 'DJ mix or live set' },
  field: { label: 'Field Recording', plural: 'Field Recordings', listPath: '/field-recordings', segment: 'field', hint: 'Sound captured on location' },
  track: { label: 'Track', plural: 'Tracks', listPath: '/tracks', segment: 'track', hint: 'Music tracks' },
  video: { label: 'Video', plural: 'Videos', listPath: '/videos', segment: 'video', hint: 'Live sets on YouTube' },
};

export const KIND_ORDER: MixKind[] = ['mix', 'field', 'track', 'video'];

export function kindOf(mix: Pick<Mix, 'kind'>): MixKind {
  return mix.kind && mix.kind in KINDS ? mix.kind : 'mix';
}

// Path segment used for a shared link to this item
export function shareSegment(mix: Pick<Mix, 'kind'>): string {
  return KINDS[kindOf(mix)].segment;
}

export type Genre =
  | 'House'
  | 'Techno'
  | 'Drum & Bass'
  | 'Jungle'
  | 'Ambient'
  | 'Experimental'
  | 'Trance'
  | 'Psychedelic Dub'
  | 'Electronica'
  | 'Garage'
  | 'Breaks'
  | 'Other';

export const GENRES: Genre[] = [
  'House',
  'Techno',
  'Drum & Bass',
  'Jungle',
  'Ambient',
  'Experimental',
  'Trance',
  'Psychedelic Dub',
  'Electronica',
  'Garage',
  'Breaks',
  'Other',
];
