const CACHE_PREFIX = 'wn_chat_v1:';
const OUTBOX_KEY = 'wn_chat_outbox_v1';

function safeReadJson(key, fallback) {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function safeWriteJson(key, value) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Quota exceeded or private mode — degrade gracefully without crashing UI.
  }
}

export function readCachedInbox(userId) {
  if (!userId) return [];
  return safeReadJson(`${CACHE_PREFIX}inbox:${userId}`, []);
}

export function writeCachedInbox(userId, conversations) {
  if (!userId || !Array.isArray(conversations)) return;
  safeWriteJson(`${CACHE_PREFIX}inbox:${userId}`, conversations.slice(0, 80));
}

export function readCachedMessages(conversationId) {
  if (!conversationId) return [];
  return safeReadJson(`${CACHE_PREFIX}msgs:${conversationId}`, []);
}

export function writeCachedMessages(conversationId, messages) {
  if (!conversationId || !Array.isArray(messages)) return;
  const clean = messages.filter((m) => !m?._optimistic).slice(-120);
  safeWriteJson(`${CACHE_PREFIX}msgs:${conversationId}`, clean);
}

export function readOfflineOutbox(userId) {
  if (!userId) return [];
  const all = safeReadJson(OUTBOX_KEY, {});
  return Array.isArray(all[userId]) ? all[userId] : [];
}

export function enqueueOfflineMessage(userId, item) {
  if (!userId || !item?.clientId) return;
  const all = safeReadJson(OUTBOX_KEY, {});
  const list = Array.isArray(all[userId]) ? all[userId] : [];
  if (!list.some((entry) => entry.clientId === item.clientId)) {
    all[userId] = [...list, item].slice(-40);
    safeWriteJson(OUTBOX_KEY, all);
  }
}

export function removeOfflineMessage(userId, clientId) {
  if (!userId || !clientId) return;
  const all = safeReadJson(OUTBOX_KEY, {});
  const list = Array.isArray(all[userId]) ? all[userId] : [];
  all[userId] = list.filter((entry) => entry.clientId !== clientId);
  safeWriteJson(OUTBOX_KEY, all);
}

export function mergeSortedMessages(existing = [], incoming = []) {
  const byId = new Map();
  const byClientId = new Map();

  for (const item of existing) {
    if (!item) continue;
    if (item._id) byId.set(String(item._id), item);
    if (item.clientId) byClientId.set(String(item.clientId), item);
  }

  for (const next of incoming) {
    if (!next) continue;
    const prevOptimistic = next.clientId ? byClientId.get(String(next.clientId)) : null;
    if (prevOptimistic && prevOptimistic._id !== next._id) {
      byId.delete(String(prevOptimistic._id));
    }
    byId.set(String(next._id), next);
    if (next.clientId) byClientId.set(String(next.clientId), next);
  }

  return [...byId.values()].sort((a, b) => {
    const seqA = Number(a.seq || 0);
    const seqB = Number(b.seq || 0);
    if (seqA && seqB && seqA !== seqB) return seqA - seqB;
    return new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime();
  });
}

export function buildFallbackWaveform(seedStr = '', bars = 40) {
  let hash = 2166136261;
  const s = String(seedStr || 'wahy');
  for (let i = 0; i < s.length; i += 1) {
    hash ^= s.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const out = [];
  for (let i = 0; i < bars; i += 1) {
    hash ^= i + 17;
    hash = Math.imul(hash, 16777619);
    const norm = Math.abs(hash % 78) + 16;
    out.push(norm);
  }
  return out;
}

export function formatAudioClock(seconds = 0) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  const m = Math.floor(s / 60).toString().padStart(2, '0');
  const rem = (s % 60).toString().padStart(2, '0');
  return `${m}:${rem}`;
}

export function getChatDayKey(isoDate) {
  if (!isoDate) return '';
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function formatChatDayHeader(isoDate, intlLocale = 'ar-EG', labels = {}) {
  if (!isoDate) return '';
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const todayKey = getChatDayKey(now);
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const yesterdayKey = getChatDayKey(yesterday);
  const key = getChatDayKey(d);

  if (key === todayKey) return labels.today || 'اليوم';
  if (key === yesterdayKey) return labels.yesterday || 'أمس';
  return d.toLocaleDateString(intlLocale, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
}

export function formatSmartChatTime(isoDate, intlLocale = 'ar-EG', labels = {}) {
  if (!isoDate) return '';
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const todayKey = getChatDayKey(now);
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const yesterdayKey = getChatDayKey(yesterday);
  const key = getChatDayKey(d);

  if (key === todayKey) {
    return d.toLocaleTimeString(intlLocale, { hour: '2-digit', minute: '2-digit' });
  }
  if (key === yesterdayKey) {
    return labels.yesterday || 'أمس';
  }
  return d.toLocaleDateString(intlLocale, { day: 'numeric', month: 'short' });
}
