import { localizedPath } from '../../lib/locale.js';

function cleanId(value) {
  return String(value ?? '').trim();
}

/**
 * Resolve the child that owns learner actions and exit/end navigation on a
 * shared family device. Keeps the existing sibling-switch precedence:
 * explicit user selection -> server active child -> first shared child -> URL
 * `asStudent`; regular single-student rooms keep server student -> URL.
 */
export function resolveActiveChildId({
  selectedChildId = '',
  permissions = null,
  sharedChildren = [],
  asStudent = '',
} = {}) {
  const permissionChildren = Array.isArray(permissions?.sharedChildren) ? permissions.sharedChildren : [];
  const children = Array.isArray(sharedChildren) && sharedChildren.length > 0
    ? sharedChildren
    : permissionChildren;
  const selected = cleanId(selectedChildId);

  if (children.length >= 2) {
    if (selected && children.some((child) => cleanId(child?.id) === selected)) {
      return selected;
    }
    const permissionActive = cleanId(permissions?.activeStudentId);
    if (permissionActive) return permissionActive;
    const firstShared = cleanId(children[0]?.id);
    if (firstShared) return firstShared;
    return cleanId(asStudent);
  }

  return cleanId(permissions?.studentId) || cleanId(asStudent);
}

/**
 * The child context that must be used for leaving, ending, and reporting on a
 * shared device: the currently active child always wins over the URL default.
 */
export function selectExitChildId(activeChildId, asStudent = '') {
  return cleanId(activeChildId) || cleanId(asStudent);
}

export function buildGuardianDashboardPath({ activeChildId = '', asStudent = '', locale = 'ar' } = {}) {
  const childId = selectExitChildId(activeChildId, asStudent);
  return localizedPath(`/guardian/dashboard?child=${encodeURIComponent(childId)}`, locale);
}
