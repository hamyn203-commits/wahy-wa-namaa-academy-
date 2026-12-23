function participantUserIds(identity) {
  const normalized = String(identity || '').trim();
  if (!normalized) return [];
  if (normalized.startsWith('family:')) {
    return normalized.slice('family:'.length).split('+').map((member) => member.trim()).filter(Boolean);
  }
  return [normalized.replace(/^(student|teacher|admin|guardian|supervisor):/, '')].filter(Boolean);
}

export function collectOnlineUserIds(participants = [], currentUserId = '') {
  const identities = [currentUserId, ...(Array.isArray(participants) ? participants : []).map((participant) => participant?.identity)];
  return new Set(identities.flatMap(participantUserIds));
}
