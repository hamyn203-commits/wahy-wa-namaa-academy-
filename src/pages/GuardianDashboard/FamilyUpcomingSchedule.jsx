import { Link } from 'react-router-dom';
import { Calendar, Camera, Clock, Eye, Smartphone, Users } from 'lucide-react';
import { localizedPath } from '../../lib/locale';
import {
  formatLocalizedCircleName,
  formatLocalizedTeacherName,
  formatSafeDate,
  formatSafeTime,
  getAvatarEmoji,
} from '../../utils/childDisplay';

const COPY = {
  ar: {
    eyebrow: 'جدول الأسرة الموحد',
    title: 'حصص الأسرة القادمة',
    empty: 'لا توجد حصص قادمة مجدولة للأبناء حاليًا.',
    teacherPrefix: 'المعلم:',
    defaultTeacher: 'معلم الحلقة',
    startAsChild: 'بدء الحصة باسم {name}',
    joinTogether: 'دخول الإخوة معاً من هذا الجهاز ({names})',
    separateDeviceHint: 'أو يدخل كل طفل من جهازه المستقل بكود الطفل (تابلت / جوال) في نفس الوقت.',
    sharedBadge: 'حلقة مشتركة للإخوة',
    watchSilently: 'متابعة صامتة',
    opensSoon: 'تتاح القاعة قبل الموعد بـ 30 دقيقة',
  },
  en: {
    eyebrow: 'Unified Family Schedule',
    title: 'Upcoming Family Lessons',
    empty: 'No upcoming lessons scheduled for your children yet.',
    teacherPrefix: 'Tutor:',
    defaultTeacher: 'Circle Tutor',
    startAsChild: 'Start lesson as {name}',
    joinTogether: 'Join together on this device ({names})',
    separateDeviceHint: 'Or each child can join from their own tablet/phone using their Kid Code at the same time.',
    sharedBadge: 'Shared sibling circle',
    watchSilently: 'Watch silently',
    opensSoon: 'Room opens 30 min before start',
  },
};

function isMinorSessionChild(child) {
  if (!child) return false;
  if (child.isManagedChild === true) return true;
  const age = Number(child.age);
  return Number.isFinite(age) && age > 0 && age < 18;
}

function firstName(fullName, fallback) {
  const clean = String(fullName || '').trim();
  if (!clean) return fallback;
  return clean.split(/\s+/)[0] || clean;
}

function groupSessionsById(sessions, defaultStudent) {
  const groups = new Map();
  for (const session of Array.isArray(sessions) ? sessions : []) {
    const sid = String(session?._id || session?.instanceKey || '');
    if (!sid) continue;
    const childId = String(session.child?.id || session.childId || '');
    const childObj = {
      id: childId,
      name: session.child?.name || defaultStudent,
      avatarPreset: session.child?.avatarPreset || '',
      isManagedChild: session.child?.isManagedChild === true,
      age: session.child?.age ?? null,
    };
    if (!groups.has(sid)) {
      groups.set(sid, {
        key: sid,
        session,
        children: childId ? [childObj] : [],
      });
    } else {
      const existing = groups.get(sid);
      if (childId && !existing.children.some((c) => c.id === childId)) {
        existing.children.push(childObj);
      }
      if (!existing.session.meetingLink && session.meetingLink) {
        existing.session = session;
      }
    }
  }
  return Array.from(groups.values()).slice(0, 8);
}

export default function FamilyUpcomingSchedule({
  sessions = [],
  isRTL = true,
  locale = 'ar',
  intlLocale = 'ar-EG',
}) {
  const copy = isRTL ? COPY.ar : COPY.en;
  const defaultStudent = isRTL ? 'الطالب' : 'Student';
  const grouped = groupSessionsById(sessions, defaultStudent);

  return (
    <section
      id="guardian-family-upcoming-sessions"
      className="mb-4 min-w-0 max-w-full rounded-2xl border border-[var(--wn-border-mint)] bg-[var(--wn-surface)] p-5 shadow-sm"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="text-xs font-bold text-[var(--wn-text-accent)]">
            {copy.eyebrow}
          </span>
          <h3 className="text-base font-black text-[var(--wn-heading)] flex items-center gap-2 mt-0.5">
            <Calendar size={18} className="text-[var(--wn-text-accent)] shrink-0" aria-hidden="true" />
            <span>{copy.title}</span>
          </h3>
        </div>
      </div>

      {grouped.length === 0 ? (
        <p className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-4 text-sm text-[var(--wn-text-secondary)]">
          {copy.empty}
        </p>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {grouped.map(({ key, session, children }) => {
            const primaryChild = children[0] || { id: '', name: defaultStudent, avatarPreset: '' };
            const minorChildren = children.filter((c) => c.id && isMinorSessionChild(c));
            const isSharedSiblings = minorChildren.length >= 2 && minorChildren.length <= 3;
            const dateText = formatSafeDate(session.scheduledAt, intlLocale, {
              weekday: 'short',
              day: 'numeric',
              month: 'short',
            });
            const timeText = formatSafeTime(session.scheduledAt, intlLocale, {
              hour: '2-digit',
              minute: '2-digit',
            });
            const rawLink = session.meetingLink || (session.roomId ? `/live/${session.roomId}` : '');
            const liveRoomTo = typeof rawLink === 'string' && rawLink.startsWith('/live/')
              ? localizedPath(rawLink, locale)
              : null;
            const sep = liveRoomTo && liveRoomTo.includes('?') ? '&' : '?';

            const sharedIds = isSharedSiblings
              ? minorChildren.map((c) => c.id).join(',')
              : '';
            const sharedNames = isSharedSiblings
              ? minorChildren.map((c) => firstName(c.name, defaultStudent)).join(' + ')
              : '';
            const sharedJoinTo = liveRoomTo && isSharedSiblings
              ? `${liveRoomTo}${sep}asStudents=${encodeURIComponent(sharedIds)}`
              : null;

            const singleMinor = !isSharedSiblings && minorChildren.length === 1 ? minorChildren[0] : null;
            const singleChildJoinTo = liveRoomTo && singleMinor
              ? `${liveRoomTo}${sep}asStudent=${encodeURIComponent(singleMinor.id)}`
              : null;

            const headingTitle = children.length > 1
              ? children.map((c) => firstName(c.name, defaultStudent)).join(' + ')
              : primaryChild.name;

            return (
              <article
                key={key}
                className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-4 flex flex-col justify-between gap-3"
              >
                <div className="space-y-2">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="flex items-center -space-x-2 rtl:space-x-reverse shrink-0" aria-hidden="true">
                        {children.slice(0, 3).map((child) => (
                          <span
                            key={child.id || child.name}
                            className="grid h-9 w-9 place-items-center rounded-full border-2 border-[var(--wn-surface-soft)] bg-[var(--wn-emerald-soft)] text-base"
                          >
                            {getAvatarEmoji(child.avatarPreset, child.name.charAt(0))}
                          </span>
                        ))}
                      </div>
                      <div className="min-w-0">
                        <strong className="block truncate text-sm font-black text-[var(--wn-heading)]">
                          {headingTitle}
                        </strong>
                        <span className="block truncate text-[11px] font-semibold text-[var(--wn-badge-emerald-text)]">
                          {formatLocalizedCircleName(session, isRTL)}
                        </span>
                      </div>
                    </div>
                    {children.length > 1 ? (
                      <span className="shrink-0 rounded-full bg-[var(--wn-emerald-soft)] border border-[var(--wn-border-mint)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--wn-badge-emerald-text)]">
                        {copy.sharedBadge}
                      </span>
                    ) : null}
                  </div>

                  <div className="space-y-1 text-xs text-[var(--wn-text-secondary)]">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Clock size={14} className="text-[var(--wn-text-accent)] shrink-0" aria-hidden="true" />
                      <span>{dateText || '—'}</span>
                      {timeText ? (
                        <span className="font-bold text-[var(--wn-heading)]">· {timeText}</span>
                      ) : null}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Users size={14} className="text-[var(--wn-text-tertiary)] shrink-0" aria-hidden="true" />
                      <span className="truncate">
                        {copy.teacherPrefix}{' '}
                        <strong className="text-[var(--wn-heading)]">
                          {formatLocalizedTeacherName(session, isRTL, copy.defaultTeacher)}
                        </strong>
                      </span>
                    </div>
                  </div>
                </div>

                {liveRoomTo ? (
                  <div className="space-y-2 pt-2 border-t border-[var(--wn-border)]">
                    {sharedJoinTo ? (
                      <>
                        <Link
                          to={sharedJoinTo}
                          className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--wn-emerald)] hover:bg-[var(--wn-emerald-hover)] px-3 py-2 text-xs font-extrabold text-[var(--wn-text-inverse)] shadow-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wn-focus)]"
                        >
                          <Users size={15} aria-hidden="true" />
                          <span>{copy.joinTogether.replace('{names}', sharedNames)}</span>
                        </Link>
                        <div className="flex flex-wrap items-center gap-2">
                          {minorChildren.map((child) => (
                            <Link
                              key={child.id}
                              to={`${liveRoomTo}${sep}asStudent=${encodeURIComponent(child.id)}`}
                              className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] hover:bg-[var(--wn-surface-mint)] px-2.5 text-xs font-bold text-[var(--wn-badge-emerald-text)] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wn-focus)]"
                            >
                              <Camera size={13} aria-hidden="true" />
                              <span className="truncate">
                                {copy.startAsChild.replace('{name}', firstName(child.name, defaultStudent))}
                              </span>
                            </Link>
                          ))}
                          <Link
                            to={liveRoomTo}
                            className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface)] px-3 text-xs font-bold text-[var(--wn-text-secondary)] hover:bg-[var(--wn-surface-mint)] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wn-focus)]"
                          >
                            <Eye size={14} aria-hidden="true" />
                            <span>{copy.watchSilently}</span>
                          </Link>
                        </div>
                        <p className="flex items-start gap-1.5 text-[11px] leading-5 text-[var(--wn-text-tertiary)]">
                          <Smartphone size={13} className="shrink-0 mt-0.5 text-[var(--wn-text-accent)]" aria-hidden="true" />
                          <span>{copy.separateDeviceHint}</span>
                        </p>
                      </>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2">
                        {singleChildJoinTo && (
                          <Link
                            to={singleChildJoinTo}
                            className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--wn-emerald)] hover:bg-[var(--wn-emerald-hover)] px-3 text-xs font-bold text-[var(--wn-text-inverse)] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wn-focus)]"
                          >
                            <Camera size={14} aria-hidden="true" />
                            <span>{copy.startAsChild.replace('{name}', singleMinor.name)}</span>
                          </Link>
                        )}
                        <Link
                          to={liveRoomTo}
                          className={`${singleChildJoinTo ? '' : 'flex-1'} min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface)] px-3 text-xs font-bold text-[var(--wn-text-secondary)] hover:bg-[var(--wn-surface-mint)] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wn-focus)]`}
                        >
                          <Eye size={14} aria-hidden="true" />
                          <span>{copy.watchSilently}</span>
                        </Link>
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="pt-2 border-t border-[var(--wn-border)] text-[11px] font-semibold text-[var(--wn-text-tertiary)]">
                    {copy.opensSoon}
                  </p>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
