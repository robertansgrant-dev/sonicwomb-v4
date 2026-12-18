// Where the audio player sits: directly under the nav bar (true) or along the bottom (false)
export const PLAYER_AT_TOP = true;

// Fixed height of the audio player panel, in px
export const PLAYER_HEIGHT = 193;

// Extra top padding a page needs while the player is open, so content isn't hidden under it
export function playerPadding(playerOpen: boolean): React.CSSProperties | undefined {
  return PLAYER_AT_TOP && playerOpen ? { paddingTop: `calc(5rem + ${PLAYER_HEIGHT}px)` } : undefined;
}
