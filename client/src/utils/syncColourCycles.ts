// Keeps every colour-cycle animation on one shared clock. Elements that mount later
// (cards, the player) would otherwise start their cycle at a different moment, so the
// fixed hue offset between the play symbols and the rest of the site would drift.
const CYCLED = new Set(['colour-cycle']);

function sync() {
  for (const anim of document.getAnimations()) {
    if (anim instanceof CSSAnimation && CYCLED.has(anim.animationName) && anim.startTime !== 0) {
      anim.startTime = 0;
    }
  }
}

export function syncColourCycles(): void {
  if (typeof document.getAnimations !== 'function') return;
  let queued = false;
  const schedule = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      sync();
    });
  };
  new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
  schedule();
}
