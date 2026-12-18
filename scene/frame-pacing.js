// A deadline on the display clock. Preserve normal cadence, but rebase after
// a late frame so the next callback cannot replay part of the missed interval.
export function nextFrameAt(now, deadline, budget) {
  if (deadline && now + 1 < deadline) return null;
  return deadline && now-deadline < budget/2 ? deadline+budget : now+budget;
}
