import { useState } from 'react';
import type { Mix } from '../types';
import MixCard from './MixCard';
import { useLetteringWidth } from '../utils/lettering';

interface Props {
  mixes: Mix[];
  currentMix: Mix | null;
  onPlay: (mix: Mix) => void;
  onDelete?: (id: number) => void;
  onEdit?: (mix: Mix) => void;
  onToggleOnline?: (mix: Mix) => void;
  onToggleFeatured?: (mix: Mix) => void;
  onReorder?: (reordered: Mix[]) => void;
  isAdmin?: boolean;
  loading?: boolean;
  error?: string | null;
  liveSeconds?: number;
  highlightId?: number | null;
  emptyText?: string;
  showKind?: boolean; // label each card Mix / Field Recording / Track (for mixed lists)
}

export default function MixGrid({
  mixes,
  currentMix,
  onPlay,
  onDelete,
  onEdit,
  onToggleOnline,
  onToggleFeatured,
  onReorder,
  isAdmin,
  loading,
  error,
  liveSeconds,
  highlightId,
  emptyText = 'No mixes yet.',
  showKind,
}: Props) {
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);
  const letteringWidth = useLetteringWidth();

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
        <p className="text-gray-400 text-sm">{emptyText}</p>
        {isAdmin && (
          <p className="text-gray-600 text-xs">Upload one from the form above.</p>
        )}
      </div>
    );
  }

  const handleDragStart = (i: number) => setDragIndex(i);

  const handleDragOver = (e: React.DragEvent, i: number) => {
    e.preventDefault();
    if (overIndex !== i) setOverIndex(i);
  };

  const handleDrop = (e: React.DragEvent, i: number) => {
    e.preventDefault();
    if (dragIndex !== null && dragIndex !== i) {
      const reordered = [...mixes];
      const [moved] = reordered.splice(dragIndex, 1);
      reordered.splice(i, 0, moved);
      onReorder?.(reordered);
    }
    setDragIndex(null);
    setOverIndex(null);
  };

  const handleDragEnd = () => {
    setDragIndex(null);
    setOverIndex(null);
  };

  return (
    // One column of thin rows, no wider than the SONICWOMB lettering (or the page's px-3 edge, if narrower)
    <div className="grid grid-cols-1 gap-3 mx-auto" style={{ maxWidth: letteringWidth }}>
      {mixes.map((mix, i) => (
        <div
          key={mix.id}
          draggable={isAdmin}
          onDragStart={isAdmin ? () => handleDragStart(i) : undefined}
          onDragOver={isAdmin ? (e) => handleDragOver(e, i) : undefined}
          onDrop={isAdmin ? (e) => handleDrop(e, i) : undefined}
          onDragEnd={isAdmin ? handleDragEnd : undefined}
          className={[
            'transition-all duration-150',
            isAdmin ? 'cursor-grab active:cursor-grabbing' : '',
            dragIndex === i ? 'opacity-40 scale-95' : '',
            overIndex === i && dragIndex !== i ? 'ring-2 ring-cyan-400 rounded-xl' : '',
          ].join(' ')}
        >
          <MixCard
            mix={mix}
            isPlaying={currentMix?.id === mix.id}
            onPlay={onPlay}
            onDelete={onDelete}
            onEdit={onEdit}
            onToggleOnline={onToggleOnline}
            onToggleFeatured={onToggleFeatured}
            isAdmin={isAdmin}
            liveSeconds={currentMix?.id === mix.id ? (liveSeconds ?? 0) : 0}
            highlighted={highlightId === mix.id}
            showKind={showKind}
          />
        </div>
      ))}
    </div>
  );
}
