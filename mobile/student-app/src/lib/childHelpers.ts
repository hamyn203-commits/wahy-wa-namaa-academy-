import { AcademyUser, GuardianChildSummary, SessionItem } from '../types/academy';

export const MOBILE_AVATAR_EMOJI_MAP: Record<string, string> = {
  star: '⭐',
  moon: '🌙',
  flower: '🌸',
  rocket: '🚀',
  cat: '🐱',
  lion: '🦁',
  bird: '🐦',
  book: '📖',
  heart: '💚',
  crown: '👑',
};

export function getMobileAvatarEmoji(avatarPreset?: string | null, fallback = '⭐'): string {
  const key = String(avatarPreset || '').trim().toLowerCase();
  return MOBILE_AVATAR_EMOJI_MAP[key] || fallback;
}

export function isManagedKidUser(user: AcademyUser | null | undefined): boolean {
  return Boolean(user?.role === 'student' && (user?.isManagedChild || user?.managedByGuardian));
}

export function isMinorChildSummary(child: GuardianChildSummary | null | undefined): boolean {
  if (!child) return false;
  if (child.isManagedChild === true) return true;
  const age = Number(child.age ?? child.student?.age);
  return Number.isFinite(age) && age > 0 && age < 18;
}

export function getGuardianChildId(child: GuardianChildSummary | null | undefined): string {
  return String(child?.studentId || child?.student?._id || '').trim();
}

export function getGuardianChildName(child: GuardianChildSummary | null | undefined, fallback: string): string {
  return child?.name || child?.student?.name || fallback;
}

export function resolveGuardianAsStudentId(session: SessionItem, isGuardian: boolean): string {
  if (!isGuardian || !session?.child) return '';
  const age = Number(session.child.age);
  const isMinor = session.child.isManagedChild === true
    || (Number.isFinite(age) && age > 0 && age < 18);
  if (!isMinor) return '';
  return String(session.child.id || session.child._id || '').trim();
}

export interface GuardianSessionChild {
  id: string;
  name: string;
  avatarPreset: string;
  isManagedChild: boolean;
  age: number | null;
  isMinor: boolean;
}

export interface GroupedGuardianSession {
  key: string;
  session: SessionItem;
  children: GuardianSessionChild[];
  minorChildren: GuardianSessionChild[];
}

export function groupGuardianSessions(
  sessions: SessionItem[],
  fallbackName = ''
): GroupedGuardianSession[] {
  const map = new Map<string, GroupedGuardianSession>();
  for (const session of Array.isArray(sessions) ? sessions : []) {
    const sid = String(session?._id || session?.instanceKey || '').trim();
    if (!sid) continue;
    const rawChild = session.child;
    const childId = String(rawChild?.id || rawChild?._id || '').trim();
    const rawAge = rawChild?.age !== undefined && rawChild?.age !== null ? Number(rawChild.age) : null;
    const age = rawAge !== null && Number.isFinite(rawAge) ? rawAge : null;
    const isManagedChild = rawChild?.isManagedChild === true;
    const isMinor = isManagedChild || (age !== null && age > 0 && age < 18);
    const childObj: GuardianSessionChild | null = childId
      ? {
          id: childId,
          name: String(rawChild?.name || fallbackName || '').trim() || fallbackName,
          avatarPreset: String(rawChild?.avatarPreset || ''),
          isManagedChild,
          age,
          isMinor,
        }
      : null;

    if (!map.has(sid)) {
      map.set(sid, {
        key: sid,
        session,
        children: childObj ? [childObj] : [],
        minorChildren: childObj && childObj.isMinor ? [childObj] : [],
      });
    } else {
      const existing = map.get(sid)!;
      if (childObj && !existing.children.some((c) => c.id === childObj.id)) {
        existing.children.push(childObj);
        if (childObj.isMinor) existing.minorChildren.push(childObj);
      }
      if (!existing.session.meetingLink && session.meetingLink) {
        existing.session = session;
      }
    }
  }
  return Array.from(map.values());
}

export function resolveSessionRoomId(session: SessionItem): string {
  if (session.roomId) return String(session.roomId).trim();
  if (typeof session.meetingLink === 'string' && session.meetingLink.startsWith('/live/')) {
    return session.meetingLink.slice('/live/'.length).split('?')[0].trim();
  }
  return String(session._id || '').trim();
}

const LEGACY_CIRCLE_EN: Record<string, string> = {
  'حصة تجريبية مجانية': 'Free Trial Lesson',
  'حلقة فردية': 'Private 1-on-1 Session',
  'معلم الأكاديمية': 'Academy Tutor',
};

export function resolveMobileSessionTitle(
  session: SessionItem,
  locale: 'ar' | 'en',
  fallback: string,
): string {
  const isAr = locale === 'ar';
  const localizedCircle = isAr
    ? (session.circleNameLocalized?.ar || session.circleName)
    : (session.circleNameLocalized?.en || LEGACY_CIRCLE_EN[String(session.circleName || '').trim()] || session.circleName);
  if (localizedCircle) return localizedCircle;
  if (session.circle?.name) return session.circle.name;
  const localizedTeacher = isAr
    ? (session.teacher?.nameLocalized?.ar || session.teacher?.name)
    : (session.teacher?.nameLocalized?.en || LEGACY_CIRCLE_EN[String(session.teacher?.name || '').trim()] || session.teacher?.name);
  return (
    localizedTeacher
    || session.teacher?.personalInfo?.fullName
    || session.teacher?.user?.name
    || fallback
  );
}
