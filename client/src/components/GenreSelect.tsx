import { useState } from 'react';
import { GENRES } from '../types';

interface Props {
  value: string;
  onChange: (val: string) => void;
  disabled?: boolean;
  extraGenres?: string[];
}

const CUSTOM = '__custom__';

export default function GenreSelect({ value, onChange, disabled, extraGenres }: Props) {
  const allGenres: string[] = extraGenres
    ? [...GENRES, ...extraGenres.filter((g) => !(GENRES as string[]).includes(g))]
    : [...GENRES];
  const isCustom = value !== '' && !allGenres.includes(value);
  const [showCustom, setShowCustom] = useState(isCustom);

  const handleSelect = (e: React.ChangeEvent<HTMLSelectElement>) => {
    if (e.target.value === CUSTOM) {
      setShowCustom(true);
      onChange('');
    } else {
      setShowCustom(false);
      onChange(e.target.value);
    }
  };

  return (
    <>
      <select
        value={showCustom ? CUSTOM : value}
        onChange={handleSelect}
        disabled={disabled}
        className="input-field"
      >
        <option value="">— Select —</option>
        {allGenres.map((g) => (
          <option key={g} value={g}>{g}</option>
        ))}
        <option value={CUSTOM}>+ Custom…</option>
      </select>
      {showCustom && (
        <input
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="Enter genre…"
          disabled={disabled}
          autoFocus
          className="input-field mt-1"
        />
      )}
    </>
  );
}
