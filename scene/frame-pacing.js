// Keep the fractional remainder when a refresh falls between two deadlines
// (e.g. 75 Hz driving 60 FPS). Only rebase after missing a whole interval.
export function nextFrameAt(now, deadline, budget) {
  const due = now + 1; // Allow 1 ms of timestamp rounding.
  if (due < deadline) return null;
  const next = deadline + budget;
  return deadline && due < next ? next : now + budget;
}
