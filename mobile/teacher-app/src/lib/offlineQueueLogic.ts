export type OfflineHttpMethod = 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface OfflineMutationItem {
  id: string;
  method: OfflineHttpMethod;
  path: string;
  body?: unknown;
  dedupeKey?: string;
  labelAr?: string;
  labelEn?: string;
  createdAt: number;
  attempts: number;
}

export function isRetryableNetworkError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const maybe = err as { status?: unknown; name?: unknown; message?: unknown };
  if (typeof maybe.status === 'number') {
    if (maybe.status === 0 || maybe.status >= 500 || maybe.status === 408) return true;
    if (maybe.status >= 400 && maybe.status < 500) return false;
  }
  const msg = String(maybe.message || '').toLowerCase();
  const name = String(maybe.name || '').toLowerCase();
  if (
    name === 'aborterror'
    || msg.includes('network request failed')
    || msg.includes('failed to fetch')
    || msg.includes('timeout')
    || msg.includes('timed out')
    || msg.includes('offline')
    || msg.includes('internet')
  ) {
    return true;
  }
  return false;
}

export function upsertOfflineItem(
  queue: OfflineMutationItem[],
  incoming: Omit<OfflineMutationItem, 'id' | 'createdAt' | 'attempts'>
): OfflineMutationItem[] {
  const nextItem: OfflineMutationItem = {
    ...incoming,
    id: `off_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    createdAt: Date.now(),
    attempts: 0,
  };
  if (incoming.dedupeKey) {
    const filtered = queue.filter((item) => item.dedupeKey !== incoming.dedupeKey);
    return [...filtered, nextItem].slice(-40);
  }
  return [...queue, nextItem].slice(-40);
}

export async function processOfflineQueue(
  queue: OfflineMutationItem[],
  executor: (item: OfflineMutationItem) => Promise<void>
): Promise<{
  succeeded: number;
  dropped: number;
  remaining: OfflineMutationItem[];
}> {
  let succeeded = 0;
  let dropped = 0;
  const remaining: OfflineMutationItem[] = [];

  for (let i = 0; i < queue.length; i += 1) {
    const item = queue[i];
    try {
      await executor(item);
      succeeded += 1;
    } catch (err) {
      if (isRetryableNetworkError(err)) {
        remaining.push({ ...item, attempts: item.attempts + 1 }, ...queue.slice(i + 1));
        break;
      }
      // Permanent 4xx error — drop so it doesn't poison subsequent mutations
      dropped += 1;
    }
  }

  return { succeeded, dropped, remaining };
}
