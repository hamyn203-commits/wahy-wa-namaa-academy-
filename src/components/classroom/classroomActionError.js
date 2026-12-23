/**
 * Normalizes classroom mutation failures from the API layer into a stable,
 * serializable shape so UI surfaces can decide between retrying and explaining.
 *
 * 409 is intentionally split in two families:
 * - optimistic-concurrency conflicts (LIVE_SESSION_CHANGED, snapshot conflicts)
 *   refresh canonical state and must NEVER auto-replay a captured relative
 *   operation (next turn, launch round, append stamp, ...).
 * - validation/business 409s (INVALID_WHITEBOARD_TARGET, SESSION_ENDED, ...)
 *   are terminal for the same payload; retrying cannot succeed.
 */
const NON_CONFLICT_409_CODES = new Set([
  'INVALID_WHITEBOARD_TARGET',
  'SESSION_ENDED',
  'ALREADY_SUBMITTED',
  'GAME_ROUND_EXPIRED',
]);

export function normalizeClassroomActionError(error, fallbackMessage = '') {
  const status = Number(error?.status ?? error?.response?.status ?? 0) || 0;
  const rawCode = String(error?.code || error?.data?.code || error?.response?.data?.code || '');
  const message = String(
    error?.data?.message || error?.response?.data?.message || error?.message || fallbackMessage || ''
  ).trim();
  const conflict = status === 409 && !NON_CONFLICT_409_CODES.has(rawCode);
  const validation = status === 409 && !conflict;
  // Timeouts/gateway failures may arrive after the mutation committed. Their
  // outcome is unknown, so replaying a relative or appending operation could
  // duplicate work against the newly reconciled state.
  const statusUnknown = !status || status === 408 || status === 502 || status === 504;
  const retryable =
    !status ||
    status === 408 ||
    status === 425 ||
    status === 429 ||
    status >= 500 ||
    conflict;
  return {
    status,
    code: rawCode || (status ? `HTTP_${status}` : 'NETWORK_ERROR'),
    message: message || fallbackMessage,
    retryable,
    // Concurrency conflicts need a human decision against the refreshed state;
    // relative/non-idempotent closures must never be replayed automatically.
    autoRetryable: retryable && !conflict && !statusUnknown,
    conflict,
    validation,
    isNetwork: !status,
    statusUnknown,
  };
}

function isNormalizedActionError(value) {
  return Boolean(
    value &&
      typeof value === 'object' &&
      'status' in value &&
      'retryable' in value &&
      'code' in value &&
      typeof value.message === 'string'
  );
}

/**
 * Maps a normalized failure to a localized, actionable message.
 * `labels` mirrors the `live.room.action*` translation keys.
 */
export function classroomActionErrorMessage(error, labels = {}, fallbackMessage = '') {
  const info = isNormalizedActionError(error)
    ? error
    : normalizeClassroomActionError(error, fallbackMessage);
  const l = labels || {};
  if (info.status === 409) {
    if (info.conflict === false) {
      // Validation/business conflict: show the server's actual reason.
      return info.message || l.actionFailed || fallbackMessage;
    }
    return l.actionConflict || info.message || l.actionFailed || fallbackMessage;
  }
  if (!info.status) return l.actionNetwork || info.message || l.actionFailed || fallbackMessage;
  if (info.status === 401 || info.status === 403) {
    return l.actionForbidden || info.message || l.actionFailed || fallbackMessage;
  }
  if (info.status >= 500) return l.actionUnavailable || info.message || l.actionFailed || fallbackMessage;
  return info.message || l.actionFailed || fallbackMessage;
}

export function classroomActionFailure(error, fallbackMessage = '', extra = {}) {
  return {
    ok: false,
    error: normalizeClassroomActionError(error, fallbackMessage),
    ...extra,
  };
}
