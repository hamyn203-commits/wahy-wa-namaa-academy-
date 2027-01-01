import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Loader2, ShieldCheck } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth.jsx';
import { useI18n } from '../../i18n';
import { localizedPath } from '../../lib/locale';
import { useToast } from '../../context/ToastProvider';

export default function SupportSessionBanner() {
  const { impersonation, exitTeacherSupportSession } = useAuth();
  const { locale, isRTL, dir } = useI18n();
  const navigate = useNavigate();
  const toast = useToast();
  const [exiting, setExiting] = useState(false);

  if (!impersonation) return null;

  const BackArrow = isRTL ? ArrowRight : ArrowLeft;
  const teacherName = impersonation.teacherName || (isRTL ? 'المعلّم' : 'Teacher');

  const handleReturnToAdmin = async () => {
    if (exiting) return;
    setExiting(true);
    try {
      const result = await exitTeacherSupportSession();
      toast.success(isRTL ? 'تمت العودة إلى لوحة الإدارة بنجاح' : 'Returned to Admin dashboard');
      const target = result?.teacherId
        ? `/admin?section=teachers&teacherId=${encodeURIComponent(result.teacherId)}`
        : '/admin?section=teachers';
      navigate(localizedPath(target, locale), { replace: true });
    } catch {
      navigate(localizedPath('/admin?section=teachers', locale), { replace: true });
    } finally {
      setExiting(false);
    }
  };

  return (
    <div
      role="region"
      aria-label={isRTL ? 'شريط وضع الدعم والمعاينة' : 'Support preview mode bar'}
      dir={dir}
      className="sticky top-0 z-[70] border-b border-[var(--wn-gold)]/45 bg-[var(--wn-emerald-deep)] text-[var(--wn-text-inverse)] shadow-md"
    >
      <div className="page-container py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--wn-gold)]/20 text-[var(--wn-gold-light)] border border-[var(--wn-gold)]/40">
            <ShieldCheck size={17} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-xs sm:text-sm font-extrabold leading-tight truncate">
              {isRTL
                ? `وضع الدعم والمعاينة النشط — تتصفح الآن بحساب المعلّم: ${teacherName}`
                : `Support Preview Active — Viewing as Teacher: ${teacherName}`}
            </p>
            <p className="text-[11px] opacity-85 leading-snug">
              {isRTL
                ? 'جلسة دعم موثّقة ومؤقتة (45 دقيقة) · لم تتغير كلمة سر المعلّم أو جلسته.'
                : 'Audited temporary support session (45m) · Teacher password and sessions are untouched.'}
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={exiting}
          onClick={handleReturnToAdmin}
          className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[var(--wn-gold)] hover:bg-[var(--wn-gold-light)] text-[var(--wn-mark-obsidian)] text-xs font-black inline-flex items-center gap-1.5 shrink-0 disabled:opacity-60"
        >
          {exiting ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <BackArrow size={14} aria-hidden="true" />}
          <span>{isRTL ? 'العودة للوحة الإدارة' : 'Return to Admin'}</span>
        </button>
      </div>
    </div>
  );
}
