import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  BookOpen,
  CalendarClock,
  CheckCircle2,
  Clock3,
  Loader2,
  Play,
  RefreshCw,
  Share2,
  ShieldCheck,
  Sparkles,
  UserRoundCheck,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import { useToast } from '../../context/ToastProvider';
import api from '../../lib/api';
import { localizedPath, resolveIntlLocale } from '../../lib/locale';
import {
  isFemaleTeacher,
  safeTeacherAvatarSrc,
  teacherProfileRoute,
} from '../../lib/teacherMedia';
import TeacherAvatar from '../../components/shared/TeacherAvatar';
import TeacherQuickPreviewModal from '../StudentDashboard/TeacherQuickPreviewModal';
import GuardianMilestoneReferralCard from './GuardianMilestoneReferralCard';
import {
  formatLocalizedTeacherName,
  formatSafeDate,
  formatSafeTime,
  formatSessionStatus,
  formatStudentLevel,
} from '../../utils/childDisplay';
import { shareFamilyWeeklySummary } from '../../utils/familySummaryShare';

function formatMsg(template, vars = {}) {
  let out = String(template || '');
  for (const [key, val] of Object.entries(vars)) {
    out = out.replaceAll(`{${key}}`, String(val ?? ''));
  }
  return out;
}

function statusLabel(status, labels = {}, isRTL = true) {
  return formatSessionStatus(status, labels, isRTL);
}

export default function GuardianOverviewCenter({ child, nextSession }) {
  const { locale, isRTL, t } = useI18n();
  const navigate = useNavigate();
  const toast = useToast();
  const [previewTeacher, setPreviewTeacher] = useState(null);
  const [renewingChildSub, setRenewingChildSub] = useState(false);

  if (!child) return null;

  const childSub = child.subscription || null;
  const subNeedsRenewal = Boolean(
    childSub
    && (
      (childSub.status === 'active' && Number(childSub.sessionsRemaining ?? 99) <= 2)
      || childSub.status === 'completed'
    )
    && (!childSub.hasQueuedRenewal || Boolean(childSub.pendingRenewalId))
  );

  const handleQuickChildRenew = async () => {
    if (!childSub?._id || renewingChildSub) return;
    if (childSub.pendingRenewalId) {
      navigate(`${localizedPath('/payment/manual', locale)}?subscription=${encodeURIComponent(childSub.pendingRenewalId)}`);
      return;
    }
    if (!childSub.canAutoRenew) {
      navigate(localizedPath('/plans', locale));
      return;
    }
    setRenewingChildSub(true);
    try {
      const result = await api.post(
        `/api/subscriptions/${encodeURIComponent(childSub._id)}/renew`,
        { sessionCount: Number(childSub.sessionCount || 8) },
        { auth: true }
      );
      const createdId = result?.subscription?._id;
      toast.success(
        isRTL
          ? 'تم تجهيز تجديد الباقة مع نفس المعلم — أكمل التحويل لتفعيلها تلقائياً.'
          : 'Renewal prepared with the same tutor — complete payment to activate.'
      );
      if (createdId) {
        navigate(`${localizedPath('/payment/manual', locale)}?subscription=${encodeURIComponent(createdId)}`);
      }
    } catch (err) {
      if (err?.code === 'RENEWAL_ALREADY_EXISTS' && err?.data?.subscription?._id) {
        navigate(`${localizedPath('/payment/manual', locale)}?subscription=${encodeURIComponent(err.data.subscription._id)}`);
      } else if (err?.code === 'RENEWAL_PLACEMENT_CONTEXT_MISSING') {
        navigate(localizedPath('/plans', locale));
      } else {
        toast.error(err?.message || (isRTL ? 'تعذّر تجهيز التجديد' : 'Could not prepare renewal'));
      }
    } finally {
      setRenewingChildSub(false);
    }
  };

  const gp = t?.guardianPortal || {};
  const oc = gp.overviewCenter || {};
  const permLabels = oc.permLabels || {};
  const intlLocale = resolveIntlLocale(locale);

  const permissions = child.permissions || {};
  const evaluation = child.latestEvaluation;
  const memScore = Number(evaluation?.memorizationScore ?? 0);
  const tajScore = Number(evaluation?.tajweedScore ?? 0);
  const attendanceRate = Number(child.attendance?.rate ?? 0);

  const permissionItems = [
    ['viewProgress', permLabels.viewProgress || 'متابعة التقدم'],
    ['viewGrades', permLabels.viewGrades || 'الاطلاع على التقييمات'],
    ['viewAttendance', permLabels.viewAttendance || 'متابعة الحضور'],
    ['receiveNotifications', permLabels.receiveNotifications || 'استقبال التنبيهات'],
    ['approveEnrollments', permLabels.approveEnrollments || 'اعتماد الاشتراكات'],
  ];

  return (
    <div>
    <div className="grid lg:grid-cols-3 gap-4">
      <section className="lg:col-span-2 rounded-2xl border border-[var(--wn-border-mint)] bg-[var(--wn-surface)] p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--wn-text-accent)]">
              <Sparkles size={14} aria-hidden="true" />
              <span>{oc.eyebrow || 'مركز المتابعة السريع'}</span>
            </span>
            <h3 className="mt-1 text-lg font-black text-[var(--wn-heading)]">
              {formatMsg(oc.journeyTitle || 'رحلة {name} الآن', { name: child.name })}
            </h3>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-[var(--wn-emerald-soft)] px-3 py-1 text-xs font-bold text-[var(--wn-badge-emerald-text)]">
              {formatStudentLevel(child.studentProfile?.level || child.currentLevel, locale)}
            </span>
            <button
              type="button"
              onClick={() => shareFamilyWeeklySummary({ child, nextSession, locale, intlLocale })}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] hover:bg-[var(--wn-surface-mint)] px-3.5 text-xs font-bold text-[var(--wn-badge-emerald-text)] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wn-focus)]"
            >
              <Share2 size={14} aria-hidden="true" />
              <span>{isRTL ? 'مشاركة ملخص الأسبوع للأسرة' : 'Share weekly summary'}</span>
            </button>
          </div>
        </div>

        {subNeedsRenewal ? (
          <div
            role="status"
            className="mb-4 rounded-xl border border-[var(--wn-status-warn-border)] bg-[var(--wn-status-warn-bg)] p-3.5 flex flex-wrap items-center justify-between gap-3"
          >
            <div className="text-xs leading-relaxed text-[var(--wn-status-warn-text)]">
              <strong className="block text-sm font-extrabold text-[var(--wn-heading)]">
                {childSub.status === 'completed'
                  ? (isRTL ? `اكتملت باقة حصص ${child.name}` : `${child.name}'s session package is complete`)
                  : (isRTL
                      ? `متبقّي ${childSub.sessionsRemaining} ${Number(childSub.sessionsRemaining) === 1 ? 'حصة' : 'حصص'} فقط في باقة ${child.name}`
                      : `Only ${childSub.sessionsRemaining} session(s) left for ${child.name}`)}
              </strong>
              <span>
                {isRTL
                  ? 'جدّد الآن بضغطة واحدة للحفاظ على نفس المعلم والموعد دون انقطاع.'
                  : 'Renew in one click to keep the same teacher and schedule uninterrupted.'}
              </span>
            </div>
            <button
              type="button"
              disabled={renewingChildSub}
              onClick={handleQuickChildRenew}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-[var(--wn-emerald)] hover:bg-[var(--wn-emerald-hover)] text-[var(--wn-text-inverse)] text-xs font-extrabold inline-flex items-center gap-1.5 shrink-0 disabled:opacity-60"
            >
              {renewingChildSub ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <RefreshCw size={14} aria-hidden="true" />}
              <span>
                {childSub.pendingRenewalId
                  ? (isRTL ? 'إكمال دفع التجديد' : 'Complete Renewal Payment')
                  : (isRTL ? 'جدّد الباقة الآن مع نفس المعلم' : 'Renew Now with Same Tutor')}
              </span>
            </button>
          </div>
        ) : null}

        <div className="grid sm:grid-cols-2 gap-3">
          <div className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-4">
            <div className="flex items-center gap-2 text-[var(--wn-text-tertiary)] text-xs mb-2">
              <CalendarClock size={15} aria-hidden="true" />
              <span>{oc.nextSessionLabel || 'الحصة القادمة'}</span>
            </div>
            {nextSession ? (
              <>
                {(() => {
                  const sessionDateText = formatSafeDate(nextSession.scheduledAt, intlLocale, {
                    weekday: 'long',
                    day: 'numeric',
                    month: 'long',
                  });
                  const sessionTimeText = formatSafeTime(nextSession.scheduledAt, intlLocale, {
                    hour: '2-digit',
                    minute: '2-digit',
                  });
                  const sessionKind = nextSession.type === 'trial'
                    ? (oc.trialSession || (isRTL ? 'حصة تجريبية' : 'Trial session'))
                    : (oc.regularSession || (isRTL ? 'حصة منتظمة' : 'Regular session'));
                  return (
                    <>
                      <p className="font-bold text-[var(--wn-heading)]">
                        {sessionDateText || '—'}
                      </p>
                      <p className="mt-1 text-sm text-[var(--wn-text-secondary)]">
                        {sessionTimeText ? `${sessionTimeText} · ${sessionKind}` : sessionKind}
                      </p>
                    </>
                  );
                })()}
                <span className="mt-2 inline-flex rounded-full bg-[var(--wn-gold-soft)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--wn-text-gold)]">
                  {statusLabel(nextSession.status, gp.sessionStatuses, isRTL)}
                </span>
              </>
            ) : (
              <p className="text-sm text-[var(--wn-text-secondary)]">
                {oc.noUpcoming || 'لا توجد حصة قادمة حاليًا.'}
              </p>
            )}
          </div>

          <div className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-4">
            <div className="flex items-center gap-2 text-[var(--wn-text-tertiary)] text-xs mb-2">
              <UserRoundCheck size={15} aria-hidden="true" />
              <span>{oc.currentTutorLabel || 'المعلم الحالي'}</span>
            </div>
            {(() => {
              const resolvedTeacher = nextSession?.teacher?.id
                ? nextSession.teacher
                : (child?.assignedTeacher?.id || child?.assignedTeacher?._id ? child.assignedTeacher : nextSession?.teacher);
              const teacherDisplayName = formatLocalizedTeacherName(resolvedTeacher, locale) || resolvedTeacher?.name || '';
              const teacherId = resolvedTeacher?.id || resolvedTeacher?._id || '';
              const female = isFemaleTeacher(resolvedTeacher);
              const profilePath = teacherId ? localizedPath(teacherProfileRoute(resolvedTeacher), locale) : '';

              return teacherDisplayName ? (
                <div className="space-y-3">
                  <div className="flex items-center gap-3">
                    <TeacherAvatar
                      src={safeTeacherAvatarSrc(resolvedTeacher)}
                      name={teacherDisplayName}
                      size="sm"
                      className="h-11 w-11 rounded-full shrink-0"
                    />
                    <div className="min-w-0">
                      <p className="font-bold text-[var(--wn-heading)] truncate">{teacherDisplayName}</p>
                      <p className="text-xs text-[var(--wn-text-tertiary)] truncate">
                        {female
                          ? (isRTL ? 'قسم السيدات · خصوصية كاملة' : 'Ladies section · Privacy protected')
                          : (resolvedTeacher?.ijazaType || oc.internalCommHint || 'التواصل يتم داخل الأكاديمية')}
                      </p>
                    </div>
                  </div>
                  {teacherId && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setPreviewTeacher({
                          _id: teacherId,
                          id: teacherId,
                          slug: resolvedTeacher.slug || '',
                          name: teacherDisplayName,
                          gender: resolvedTeacher.gender || '',
                          personalInfo: { fullName: teacherDisplayName, gender: resolvedTeacher.gender || '' },
                          quranInfo: {
                            teachingExperience: resolvedTeacher.experience || 0,
                            numberOfIjazat: resolvedTeacher.ijazat || 0,
                            ijazaType: resolvedTeacher.ijazaType || '',
                          },
                        })}
                        className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] px-2.5 py-1.5 text-xs font-bold text-[var(--wn-badge-emerald-text)] hover:bg-[var(--wn-surface-mint)] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wn-focus)]"
                      >
                        <Play size={13} aria-hidden="true" />
                        <span>{isRTL ? 'سماع التلاوة والمعاينة' : 'Preview & audio'}</span>
                      </button>
                      <Link
                        to={profilePath}
                        className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] px-2.5 py-1.5 text-xs font-bold text-[var(--wn-heading)] hover:border-[var(--wn-emerald)] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wn-focus)]"
                      >
                        <BookOpen size={13} aria-hidden="true" />
                        <span>{isRTL ? 'ملف المعلم ومعرضه' : 'Tutor portfolio'}</span>
                      </Link>
                    </div>
                  )}
                </div>
              ) : (
                <p className="text-sm text-[var(--wn-text-secondary)]">
                  {oc.tutorPlaceholder || 'سيظهر المعلم هنا عند تأكيد الحجز.'}
                </p>
              );
            })()}
          </div>

          <div className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-4">
            <div className="flex items-center gap-2 text-[var(--wn-text-tertiary)] text-xs mb-2">
              <BookOpen size={15} aria-hidden="true" />
              <span>{oc.lastEvalLabel || 'آخر تقييم'}</span>
            </div>
            {evaluation ? (
              <div className="space-y-2.5 text-sm">
                <div>
                  <div className="flex items-center justify-between text-xs text-[var(--wn-text-secondary)]">
                    <span>{oc.memorization || 'الحفظ'}</span>
                    <strong className="text-[var(--wn-badge-emerald-text)]">{evaluation.memorizationScore ?? '—'}/10</strong>
                  </div>
                  <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-[var(--wn-surface-sunken)]">
                    <div
                      className="h-full rounded-full bg-[var(--wn-emerald)]"
                      style={{ width: `${Math.min(100, memScore * 10)}%` }}
                    />
                  </div>
                </div>
                <div>
                  <div className="flex items-center justify-between text-xs text-[var(--wn-text-secondary)]">
                    <span>{oc.tajweed || 'التجويد'}</span>
                    <strong className="text-[var(--wn-text-accent)]">{evaluation.tajweedScore ?? '—'}/10</strong>
                  </div>
                  <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-[var(--wn-surface-sunken)]">
                    <div
                      className="h-full rounded-full bg-[var(--wn-teal-dark)]"
                      style={{ width: `${Math.min(100, tajScore * 10)}%` }}
                    />
                  </div>
                </div>
              </div>
            ) : (
              <p className="text-sm text-[var(--wn-text-secondary)]">
                {oc.noEval || 'لا يوجد تقييم مسجل بعد.'}
              </p>
            )}
          </div>

          <div className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-4">
            <div className="flex items-center gap-2 text-[var(--wn-text-tertiary)] text-xs mb-2">
              <Clock3 size={15} aria-hidden="true" />
              <span>{oc.attendanceLabel || 'الحضور'}</span>
            </div>
            <p className="text-xl font-black text-[var(--wn-heading)]">
              {child.attendance?.rate != null ? `${child.attendance.rate}%` : '—'}
            </p>
            {child.attendance?.rate != null && (
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--wn-surface-sunken)]">
                <div
                  className="h-full rounded-full bg-[var(--wn-emerald)]"
                  style={{ width: `${Math.min(100, attendanceRate)}%` }}
                />
              </div>
            )}
            <p className="text-xs text-[var(--wn-text-secondary)] mt-1.5">
              {child.attendance
                ? formatMsg(oc.attendanceBreakdown || '{attended} حضور · {absent} غياب · {excused} اعتذار', {
                    attended: child.attendance.attended || 0,
                    absent: child.attendance.absent || 0,
                    excused: child.attendance.excused || 0,
                  })
                : (oc.noPermissionData || 'هذه البيانات غير متاحة حسب الصلاحيات.')}
            </p>
          </div>
        </div>
      </section>

      <aside className="rounded-2xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-5">
        <div className="flex items-center gap-2 mb-4">
          <ShieldCheck size={19} className="text-[var(--wn-text-accent)]" aria-hidden="true" />
          <h3 className="font-black text-[var(--wn-heading)]">
            {oc.permissionsTitle || 'صلاحيات المتابعة'}
          </h3>
        </div>

        {child.isManagedChild === true ? (
          <div className="rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] p-4 space-y-2">
            <div className="flex items-center gap-2 text-[var(--wn-badge-emerald-text)]">
              <CheckCircle2 size={18} className="shrink-0" aria-hidden="true" />
              <strong className="text-sm font-black">
                {isRTL ? 'حساب مُدار أسرياً بالكامل' : 'Fully family-managed account'}
              </strong>
            </div>
            <p className="text-xs leading-6 text-[var(--wn-text-secondary)]">
              {isRTL
                ? 'تمتلك كامل صلاحيات المتابعة لهذا الطفل: الحضور، الواجبات الصوتية، التقييمات، الاشتراك، والتواصل المباشر مع المعلم.'
                : 'You have full guardian oversight for this child: attendance, voice homework, evaluations, billing, and direct tutor messaging.'}
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {permissionItems.map(([key, label]) => {
              const enabled = Boolean(permissions[key]);
              return (
                <div
                  key={key}
                  className="flex items-center justify-between gap-2 rounded-lg bg-[var(--wn-surface)] px-3 py-2 border border-[var(--wn-border)]"
                >
                  <span className="text-sm text-[var(--wn-text-primary)]">{label}</span>
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold shrink-0 ${
                      enabled
                        ? 'bg-[var(--wn-emerald-soft)] text-[var(--wn-badge-emerald-text)]'
                        : 'bg-[var(--wn-surface-sunken)] text-[var(--wn-text-tertiary)]'
                    }`}
                  >
                    <CheckCircle2 size={13} aria-hidden="true" />
                    <span>{enabled ? (oc.enabledBadge || 'مفعّل') : (oc.restrictedBadge || 'مقيد')}</span>
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </aside>
      {previewTeacher && (
        <TeacherQuickPreviewModal
          teacher={previewTeacher}
          locale={locale}
          hideBookButton
          onClose={() => setPreviewTeacher(null)}
        />
      )}
    </div>
    <GuardianMilestoneReferralCard child={child} />
    </div>
  );
}
