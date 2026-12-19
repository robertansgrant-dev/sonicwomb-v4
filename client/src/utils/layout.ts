// Where the audio player sits: directly under the nav bar (true) or along the bottom (false)
export const PLAYER_AT_TOP = true;

// Fixed height of the audio player panel, in px
export const PLAYER_HEIGHT = 193;

// True while the audio player strip is showing (videos open in a centred overlay instead)
export function audioStripOpen(current: { youtube_id?: string | null } | null): boolean {
  return current !== null && !current.youtube_id;
}

// Extra top padding a page needs while the audio strip is open, so content isn't hidden under it
export function playerPadding(current: { youtube_id?: string | null } | null): React.CSSProperties | undefined {
  return PLAYER_AT_TOP && audioStripOpen(current) ? { paddingTop: `calc(5rem + ${PLAYER_HEIGHT}px)` } : undefined;
}
