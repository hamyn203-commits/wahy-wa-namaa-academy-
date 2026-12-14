import { swrCache } from './cache';

export interface CircleQueueEvalEntry {
  studentId: string;
  name: string;
  done: boolean;
  skipped?: boolean;
  memorization: number;
  tajweed: number;
  surah: string;
  note: string;
}

export interface CircleQueueDraft {
  circleId: string;
  updatedAt: number;
  entries: CircleQueueEvalEntry[];
}

const MAX_AGE_MS = 6 * 60 * 60 * 1000;

function draftKey(circleId: string): string {
  return `circle_queue_draft_${circleId}`;
}

export async function saveCircleQueueDraft(circleId: string, entries: CircleQueueEvalEntry[]): Promise<void> {
  if (!circleId) return;
  const payload: CircleQueueDraft = {
    circleId,
    updatedAt: Date.now(),
    entries,
  };
  await swrCache.set(draftKey(circleId), payload);
}

export async function loadCircleQueueDraft(circleId: string): Promise<CircleQueueDraft | null> {
  if (!circleId) return null;
  return swrCache.get<CircleQueueDraft>(draftKey(circleId), MAX_AGE_MS);
}

export async function clearCircleQueueDraft(circleId: string): Promise<void> {
  if (!circleId) return;
  await swrCache.clear(draftKey(circleId));
}
