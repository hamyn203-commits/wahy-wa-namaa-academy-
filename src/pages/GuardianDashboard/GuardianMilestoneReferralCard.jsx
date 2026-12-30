import { useEffect, useState } from 'react';
import {
  Award,
  BookOpen,
  Check,
  Copy,
  Flame,
  Gift,
  Share2,
  Sparkles,
  Star,
} from 'lucide-react';
import api from '../../lib/api';
import { useI18n } from '../../i18n';
import { useToast } from '../../context/ToastProvider';

export default function GuardianMilestoneReferralCard({ child }) {
  const { locale, isRTL } = useI18n();
  const toast = useToast();
  const isAr = locale === 'ar';

  const [milestoneData, setMilestoneData] = useState(null);
  const [referralHub, setReferralHub] = useState(null);
  const [copied, setCopied] = useState(false);

  const childId = child?._id || child?.id || '';

  useEffect(() => {
    if (!childId) return;
    let active = true;

    Promise.all([
      api
        .get(`/api/referrals/weekly-milestone?studentId=${encodeURIComponent(childId)}`, { auth: true })
        .catch(() => null),
      api
        .get('/api/referrals/my', { auth: true })
        .catch(() => null),
    ]).then(([msRes, refRes]) => {
      if (!active) return;
      if (msRes?.milestone) setMilestoneData(msRes);
      if (refRes) setReferralHub(refRes);
    });

    return () => {
      active = false;
    };
  }, [childId]);

  if (!childId || (!milestoneData && !referralHub)) return null;

  const ms = milestoneData?.milestone || null;
  const inviteUrl =
    milestoneData?.referral?.freeTrialLink
    || referralHub?.freeTrialLink
    || referralHub?.link
    || '';
  const inviteCode = milestoneData?.referral?.code || referralHub?.code || '';
  const gift = referralHub?.giftSessions || null;

  const handleShareMilestone = async () => {
    const text = isAr
      ? (milestoneData?.shareTextAr || referralHub?.shareCopy?.ar || '')
      : (milestoneData?.shareTextEn || referralHub?.shareCopy?.en || '');
    if (!text) return;

    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: isAr ? `إنجاز الأسبوع — ${child.name}` : `Weekly Milestone — ${child.name}`,
          text,
          ...(inviteUrl ? { url: inviteUrl } : {}),
        });
        return;
      } catch (err) {
        if (err?.name === 'AbortError') return;
      }
    }
    if (typeof window !== 'undefined' && typeof window.open === 'function') {
      window.open(`https://api.whatsapp.com/send?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
    }
  };

  const handleCopyInvite = async () => {
    if (!inviteUrl || typeof navigator === 'undefined' || !navigator.clipboard?.writeText) return;
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopied(true);
      toast.success(
        isAr
          ? 'تم نسخ رابط الحصة المجانية — شاركه مع أهلك وأصدقائك!'
          : 'Free-trial invite link copied — share it with family & friends!'
      );
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      toast.error(isAr ? 'تعذّر نسخ الرابط' : 'Could not copy link');
    }
  };

  return (
    <div className="mt-4 grid lg:grid-cols-3 gap-4">
      {ms ? (
        <section className="lg:col-span-2 rounded-2xl border border-[var(--wn-border-mint)] bg-[var(--wn-surface)] p-5 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
            <div>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--wn-gold-soft)] px-3 py-1 text-xs font-extrabold text-[var(--wn-badge-gold-text)]">
                <Award size={14} aria-hidden="true" />
                <span>{isAr ? ms.badgeTitleAr : ms.badgeTitleEn}</span>
              </span>
              <h4 className="mt-2 text-base font-black text-[var(--wn-heading)]">
                {isAr
                  ? `بطاقة إنجاز الأسبوع القرآني — ${ms.studentName}`
                  : `Weekly Quran Milestone — ${ms.studentName}`}
              </h4>
              <p className="text-xs text-[var(--wn-text-secondary)] mt-0.5">
                {isAr ? ms.periodLabelAr : ms.periodLabelEn}
              </p>
            </div>
            <button
              type="button"
              onClick={handleShareMilestone}
              className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl bg-[var(--wn-emerald)] hover:bg-[var(--wn-emerald-hover)] px-4 text-xs font-extrabold text-[var(--wn-text-inverse)] transition shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wn-focus)]"
            >
              <Share2 size={14} aria-hidden="true" />
              <span>{isAr ? 'مشاركة البطاقة على واتساب' : 'Share Milestone on WhatsApp'}</span>
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-3">
              <span className="text-[11px] font-semibold text-[var(--wn-text-tertiary)] block">
                {isAr ? 'حصص الأسبوع' : 'This Week'}
              </span>
              <strong className="mt-1 block text-lg font-black text-[var(--wn-heading)]">
                {ms.sessionsThisWeek}
              </strong>
            </div>
            <div className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-3">
              <span className="text-[11px] font-semibold text-[var(--wn-text-tertiary)] block">
                {isAr ? 'الأجزاء المحفوظة' : 'Memorized Juz'}
              </span>
              <strong className="mt-1 block text-lg font-black text-[var(--wn-badge-emerald-text)]">
                {ms.memorizedJuz} <span className="text-xs font-bold text-[var(--wn-text-tertiary)]">/ 30</span>
              </strong>
            </div>
            <div className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-3">
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--wn-text-tertiary)]">
                <Star size={12} className="text-[var(--wn-gold)]" aria-hidden="true" />
                <span>{isAr ? 'متوسط الإتقان' : 'Mastery Avg'}</span>
              </span>
              <strong className="mt-1 block text-lg font-black text-[var(--wn-heading)]">
                {ms.avgMemorizationScore > 0 ? `${ms.avgMemorizationScore}/5` : '—'}
              </strong>
            </div>
            <div className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-3">
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--wn-text-tertiary)]">
                <Flame size={12} className="text-[var(--wn-gold)]" aria-hidden="true" />
                <span>{isAr ? 'سلسلة الالتزام' : 'Streak'}</span>
              </span>
              <strong className="mt-1 block text-lg font-black text-[var(--wn-heading)]">
                {ms.streakDays > 0
                  ? (isAr ? `${ms.streakDays} يوم` : `${ms.streakDays}d`)
                  : '—'}
              </strong>
            </div>
          </div>

          {(ms.latestSurah || ms.teacherNote) ? (
            <div className="mt-3 rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-3 text-xs text-[var(--wn-text-secondary)] space-y-1">
              {ms.latestSurah ? (
                <p className="inline-flex items-center gap-1.5 font-bold text-[var(--wn-heading)]">
                  <BookOpen size={14} className="text-[var(--wn-emerald)] shrink-0" aria-hidden="true" />
                  <span>
                    {isAr ? 'آخر تسميع: ' : 'Latest recitation: '}
                    {ms.latestSurah}
                    {ms.latestAyahRange ? ` (${ms.latestAyahRange})` : ''}
                  </span>
                </p>
              ) : null}
              {ms.teacherNote ? (
                <p className="leading-relaxed">{ms.teacherNote}</p>
              ) : null}
            </div>
          ) : null}
        </section>
      ) : null}

      {inviteUrl ? (
        <aside className={`${ms ? '' : 'lg:col-span-3'} rounded-2xl border border-[var(--wn-border-strong)] bg-[var(--wn-gold-soft)] p-5 flex flex-col justify-between gap-3`}>
          <div>
            <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[var(--wn-badge-gold-text)]">
              <Gift size={15} aria-hidden="true" />
              <span>{isAr ? 'اهدِ حصة قرآنية مجانية' : 'Gift a Free Quran Trial'}</span>
            </span>
            <h4 className="mt-1.5 text-base font-black text-[var(--wn-heading)]">
              {isAr
                ? 'شارك الخير واربح حصصاً هدية لأبنائك'
                : 'Share the Khayr & Earn Gift Sessions'}
            </h4>
            <p className="mt-1 text-xs leading-relaxed text-[var(--wn-text-secondary)]">
              {isAr
                ? 'كل قريب أو صديق يحضر حصته التجريبية عبر رابطك يمنحك 150 نقطة = حصة قرآنية مجانية لأسرتك.'
                : 'Every family member or friend who attends their free trial via your link earns you 150 points = 1 free session.'}
            </p>

            {gift ? (
              <div className="mt-3 rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface)] p-3">
                <div className="flex items-center justify-between text-xs font-bold text-[var(--wn-heading)]">
                  <span className="inline-flex items-center gap-1">
                    <Sparkles size={13} className="text-[var(--wn-gold)]" aria-hidden="true" />
                    <span>
                      {isAr
                        ? `حصص هدية مكتسبة: ${gift.earnedGiftSessions}`
                        : `Gift sessions earned: ${gift.earnedGiftSessions}`}
                    </span>
                  </span>
                  <span className="text-[var(--wn-badge-emerald-text)]">
                    {gift.pointsIntoCurrentGift}/{gift.pointsPerGiftSession}
                  </span>
                </div>
                <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[var(--wn-surface-sunken)]">
                  <div
                    className="h-full rounded-full bg-[var(--wn-emerald)] transition-all"
                    style={{ width: `${Math.max(4, Number(gift.progressPercent || 0))}%` }}
                  />
                </div>
              </div>
            ) : null}
          </div>

          <div className="space-y-2">
            {inviteCode ? (
              <div className="flex items-center justify-between rounded-lg border border-[var(--wn-border)] bg-[var(--wn-surface)] px-3 py-1.5 text-xs">
                <span className="text-[var(--wn-text-tertiary)]">
                  {isAr ? 'رمز الدعوة:' : 'Invite code:'}
                </span>
                <strong className="font-mono font-extrabold text-[var(--wn-heading)]" dir="ltr">
                  {inviteCode}
                </strong>
              </div>
            ) : null}

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleCopyInvite}
                className="flex-1 min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface)] hover:border-[var(--wn-emerald)] px-3 text-xs font-bold text-[var(--wn-heading)] transition"
              >
                {copied ? <Check size={14} className="text-[var(--wn-emerald)]" aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                <span>{copied ? (isAr ? 'تم النسخ' : 'Copied') : (isAr ? 'نسخ الرابط' : 'Copy Link')}</span>
              </button>
              <button
                type="button"
                onClick={handleShareMilestone}
                className="flex-1 min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-[var(--wn-emerald)] hover:bg-[var(--wn-emerald-hover)] px-3 text-xs font-extrabold text-[var(--wn-text-inverse)] transition"
              >
                <Share2 size={14} aria-hidden="true" />
                <span>{isRTL ? 'دعوة عبر واتساب' : 'Invite via WhatsApp'}</span>
              </button>
            </div>
          </div>
        </aside>
      ) : null}
    </div>
  );
}
