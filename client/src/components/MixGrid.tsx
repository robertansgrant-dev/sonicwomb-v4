import type { Mix } from '../types';
import MixCard from './MixCard';

interface Props {
  mixes: Mix[];
  currentMix: Mix | null;
  onPlay: (mix: Mix) => void;
  onDelete?: (id: number) => void;
  onEdit?: (mix: Mix) => void;
  isAdmin?: boolean;
  loading?: boolean;
  error?: string | null;
}

export default function MixGrid({
  mixes,
  currentMix,
  onPlay,
  onDelete,
  onEdit,
  isAdmin,
  loading,
  error,
}: Props) {
  if (loading) {
    return (
      <div className="flex justify-center items-center py-24">
        <div className="text-cyan-400 text-sm animate-pulse">Loading mixes…</div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex justify-center items-center py-24">
        <p className="text-red-400 text-sm">{error}</p>
      </div>
    );
  }

  if (mixes.length === 0) {
    return (
      <div className="flex flex-col justify-center items-center py-24 gap-2">
        <p className="text-gray-400 text-sm">No mixes yet.</p>
        {isAdmin && (
          <p className="text-gray-600 text-xs">Upload your first mix from the Admin panel.</p>
        )}
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
      {mixes.map((mix) => (
        <MixCard
          key={mix.id}
          mix={mix}
          isPlaying={currentMix?.id === mix.id}
          onPlay={onPlay}
          onDelete={onDelete}
          onEdit={onEdit}
          isAdmin={isAdmin}
        />
      ))}
    </div>
  );
}
