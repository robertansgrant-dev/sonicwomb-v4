import AudioPlayer from './AudioPlayer';
import VideoPlayer from './VideoPlayer';
import type { Mix } from '../types';

interface Props {
  mix: Mix;
  onClose: () => void;
  onPlayStateChange?: (playing: boolean) => void;
}

// Plays an item's YouTube video when it has one, otherwise its audio file
export default function MediaPlayer({ mix, onClose, onPlayStateChange }: Props) {
  if (mix.youtube_id) return <VideoPlayer mix={{ ...mix, youtube_id: mix.youtube_id }} onClose={onClose} />;
  return <AudioPlayer mix={mix} onClose={onClose} onPlayStateChange={onPlayStateChange} />;
}
