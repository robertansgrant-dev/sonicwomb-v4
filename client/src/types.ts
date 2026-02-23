export interface Mix {
  id: number;
  title: string;
  date: string;
  event: string | null;
  genre: string | null;
  tracklist: string | null;
  duration: number | null;
  filename: string;
  filesize: number | null;
  uploadDate: string;
  play_count: number;
  total_seconds_played: number;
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
