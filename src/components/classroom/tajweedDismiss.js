export function resolveTajweedVisibility({ isHost, serverOpen, dismissed }) {
  if (isHost) return Boolean(serverOpen);
  return Boolean(serverOpen) && !dismissed;
}

export function nextTajweedDismissed(currentDismissed, prevModal, nextModal) {
  const nextOpen = Boolean(nextModal) && nextModal !== 'none';
  if (nextOpen && nextModal !== prevModal) return false;
  return currentDismissed;
}