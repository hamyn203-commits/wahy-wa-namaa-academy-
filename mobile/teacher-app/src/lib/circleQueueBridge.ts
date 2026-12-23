import { swrCache } from './cache';
import {
  CircleQueueEvalEntry as StoreCircleQueueEvalEntry,
  CircleQueueDraftRecord as StoreCircleQueueDraftRecord,
  buildCircleQueueDraftRecord as buildStoreCircleQueueDraftRecord,
  createCircleQueueDraftStore,
} from './circleQueueDraftStore';

export type CircleQueueEvalEntry = StoreCircleQueueEvalEntry;
export type CircleQueueDraftRecord = StoreCircleQueueDraftRecord;
export const buildCircleQueueDraftRecord = buildStoreCircleQueueDraftRecord;
export { createCircleQueueDraftStore } from './circleQueueDraftStore';
export type { CircleQueueDraftStorage } from './circleQueueDraftStore';

const defaultStore = createCircleQueueDraftStore(swrCache);

export const saveCircleQueueDraftEntry = defaultStore.saveCircleQueueDraftEntry;
export const saveCircleQueueDraft = defaultStore.saveCircleQueueDraft;
export const loadCircleQueueDraftRawMap = defaultStore.loadCircleQueueDraftRawMap;
export const clearCircleQueueDraft = defaultStore.clearCircleQueueDraft;
export const flushCircleQueueDraftWrites = defaultStore.flushCircleQueueDraftWrites;
