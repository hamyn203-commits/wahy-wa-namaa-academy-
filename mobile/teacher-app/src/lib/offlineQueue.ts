import * as FileSystem from 'expo-file-system';
import { api } from './api';
import {
  isRetryableNetworkError,
  OfflineHttpMethod,
  OfflineMutationItem,
  processOfflineQueue,
  upsertOfflineItem,
} from './offlineQueueLogic';

const QUEUE_FILE = `${FileSystem.documentDirectory || FileSystem.cacheDirectory || ''}wn-teacher-offline-queue.json`;

type QueueListener = (count: number) => void;
const listeners = new Set<QueueListener>();
let flushingPromise: Promise<{ succeeded: number; dropped: number; remainingCount: number }> | null = null;

function notify(count: number) {
  for (const fn of listeners) {
    try {
      fn(count);
    } catch {
      // Ignore subscriber errors
    }
  }
}

async function readQueue(): Promise<OfflineMutationItem[]> {
  if (!QUEUE_FILE || QUEUE_FILE === 'wn-teacher-offline-queue.json') return [];
  try {
    const info = await FileSystem.getInfoAsync(QUEUE_FILE);
    if (!info.exists) return [];
    const raw = await FileSystem.readAsStringAsync(QUEUE_FILE);
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OfflineMutationItem[]) : [];
  } catch {
    return [];
  }
}

async function writeQueue(items: OfflineMutationItem[]): Promise<void> {
  if (!QUEUE_FILE || QUEUE_FILE === 'wn-teacher-offline-queue.json') return;
  try {
    if (items.length === 0) {
      await FileSystem.deleteAsync(QUEUE_FILE, { idempotent: true });
    } else {
      await FileSystem.writeAsStringAsync(QUEUE_FILE, JSON.stringify(items));
    }
  } catch {
    // Non-fatal persistence failure
  }
  notify(items.length);
}

export const offlineQueue = {
  isRetryableNetworkError,

  subscribe(listener: QueueListener): () => void {
    listeners.add(listener);
    void readQueue().then((items) => listener(items.length));
    return () => {
      listeners.delete(listener);
    };
  },

  async getPendingCount(): Promise<number> {
    const items = await readQueue();
    return items.length;
  },

  async enqueue(item: {
    method: OfflineHttpMethod;
    path: string;
    body?: unknown;
    dedupeKey?: string;
    labelAr?: string;
    labelEn?: string;
  }): Promise<number> {
    const current = await readQueue();
    const next = upsertOfflineItem(current, item);
    await writeQueue(next);
    return next.length;
  },

  async flush(): Promise<{ succeeded: number; dropped: number; remainingCount: number }> {
    if (flushingPromise) return flushingPromise;
    flushingPromise = (async () => {
      const current = await readQueue();
      if (current.length === 0) {
        notify(0);
        return { succeeded: 0, dropped: 0, remainingCount: 0 };
      }
      const result = await processOfflineQueue(current, async (item) => {
        if (item.method === 'POST') {
          await api.post(item.path, item.body, { auth: true, timeoutMs: 12000 });
        } else if (item.method === 'PUT') {
          await api.put(item.path, item.body, { auth: true, timeoutMs: 12000 });
        } else if (item.method === 'PATCH') {
          await api.patch(item.path, item.body, { auth: true, timeoutMs: 12000 });
        } else {
          await api.delete(item.path, { auth: true, timeoutMs: 12000 });
        }
      });
      await writeQueue(result.remaining);
      return {
        succeeded: result.succeeded,
        dropped: result.dropped,
        remainingCount: result.remaining.length,
      };
    })().finally(() => {
      flushingPromise = null;
    });
    return flushingPromise;
  },

  async clear(): Promise<void> {
    await writeQueue([]);
  },
};
