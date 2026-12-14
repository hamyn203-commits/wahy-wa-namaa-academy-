import { useEffect, useId, useRef, useState } from 'react';
import { LogOut, ShieldCheck, Users, X } from 'lucide-react';

function createMathChallenge() {
  const a = Math.floor(Math.random() * 5) + 4; // 4..8
  const minB = Math.max(3, 10 - a);
  const maxB = Math.min(9, 15 - a);
  const b = Math.floor(Math.random() * (maxB - minB + 1)) + minB;
  return { a, b, answer: a + b };
}

export default function KidParentGateModal({
  isOpen = false,
  onClose,
  onReturnToGuardian,
  onSwitchChild,
  isRTL = true,
}) {
  const titleId = useId();
  const inputId = useId();
  const inputRef = useRef(null);

  const [challenge, setChallenge] = useState(createMathChallenge);
  const [answerInput, setAnswerInput] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [unlocked, setUnlocked] = useState(false);

  useEffect(() => {
    if (!isOpen) return undefined;
    setChallenge(createMathChallenge());
    setAnswerInput('');
    setErrorMsg('');
    setUnlocked(false);

    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose?.();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    const focusTimer = window.setTimeout(() => inputRef.current?.focus(), 60);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.clearTimeout(focusTimer);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleVerify = (event) => {
    event.preventDefault();
    const numeric = Number.parseInt(String(answerInput || '').trim(), 10);
    if (numeric === challenge.answer) {
      setErrorMsg('');
      setUnlocked(true);
      return;
    }
    setErrorMsg(
      isRTL
        ? 'الإجابة غير صحيحة — هذه الخطوة مخصصة لولي الأمر.'
        : 'Incorrect answer — this step is for a parent or guardian.'
    );
    setAnswerInput('');
    inputRef.current?.focus();
  };

  return (
    <div
      className="fixed inset-0 z-[var(--wn-z-modal)] flex items-center justify-center bg-[var(--wn-emerald-deep)]/65 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      dir={isRTL ? 'rtl' : 'ltr'}
      onClick={() => onClose?.()}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-[var(--wn-border-mint)] bg-[var(--wn-surface)] p-5 shadow-xl space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span
              className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[var(--wn-emerald-soft)] text-[var(--wn-badge-emerald-text)]"
              aria-hidden="true"
            >
              <ShieldCheck size={20} />
            </span>
            <div>
              <h2 id={titleId} className="text-base font-black text-[var(--wn-heading)]">
                {isRTL ? 'بوابة أمان ولي الأمر' : 'Parent Safety Gate'}
              </h2>
              <p className="text-xs text-[var(--wn-text-secondary)]">
                {isRTL
                  ? 'أجب على المسألة البسيطة للخروج من مساحة الطفل أو التبديل بين الإخوة.'
                  : 'Solve this quick check to leave the child space or switch siblings.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onClose?.()}
            aria-label={isRTL ? 'إغلاق' : 'Close'}
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] text-[var(--wn-text-secondary)] hover:text-[var(--wn-heading)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wn-focus)]"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        {!unlocked ? (
          <form onSubmit={handleVerify} className="space-y-3">
            <div className="rounded-xl border border-[var(--wn-border-strong)] bg-[var(--wn-gold-soft)] p-4 text-center">
              <p className="text-xs font-bold text-[var(--wn-text-gold)]">
                {isRTL ? 'كم يساوي ناتج الجمع؟' : 'What is the sum?'}
              </p>
              <p className="mt-1 text-2xl font-black text-[var(--wn-heading)]" dir="ltr">
                {challenge.a} + {challenge.b} = ?
              </p>
            </div>

            <div>
              <label htmlFor={inputId} className="block text-xs font-bold text-[var(--wn-text-primary)] mb-1">
                {isRTL ? 'الإجابة بالأرقام' : 'Numeric answer'}
              </label>
              <input
                ref={inputRef}
                id={inputId}
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                dir="ltr"
                value={answerInput}
                onChange={(e) => {
                  setAnswerInput(e.target.value.replace(/\D/g, '').slice(0, 3));
                  setErrorMsg('');
                }}
                placeholder={isRTL ? 'اكتب الرقم هنا' : 'Enter number'}
                className="w-full min-h-[44px] rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface)] px-3.5 text-center text-base font-bold text-[var(--wn-text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wn-focus)]"
                required
              />
            </div>

            {errorMsg && (
              <p role="alert" className="rounded-xl bg-[var(--wn-danger-soft)] px-3 py-2 text-xs font-bold text-[var(--wn-text-danger)]">
                {errorMsg}
              </p>
            )}

            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="submit"
                className="flex-1 min-h-[44px] inline-flex items-center justify-center rounded-xl bg-[var(--wn-emerald)] hover:bg-[var(--wn-emerald-hover)] px-4 text-sm font-bold text-[var(--wn-text-inverse)] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wn-focus)]"
              >
                {isRTL ? 'تأكيد' : 'Verify'}
              </button>
              <button
                type="button"
                onClick={() => onClose?.()}
                className="min-h-[44px] rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface)] px-4 text-sm font-semibold text-[var(--wn-text-secondary)] hover:bg-[var(--wn-surface-soft)] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wn-focus)]"
              >
                {isRTL ? 'إلغاء' : 'Cancel'}
              </button>
            </div>
          </form>
        ) : (
          <div className="space-y-3" aria-live="polite">
            <p className="rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] px-3.5 py-2.5 text-xs font-bold text-[var(--wn-badge-emerald-text)]">
              {isRTL
                ? 'تم التحقق بنجاح. اختر الوجهة المطلوبة:'
                : 'Verified! Choose where to go next:'}
            </p>
            <button
              type="button"
              onClick={() => onReturnToGuardian?.()}
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--wn-emerald)] hover:bg-[var(--wn-emerald-hover)] px-4 text-sm font-bold text-[var(--wn-text-inverse)] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wn-focus)]"
            >
              <LogOut size={16} aria-hidden="true" />
              <span>{isRTL ? 'العودة لحساب ولي الأمر' : 'Return to parent account'}</span>
            </button>
            <button
              type="button"
              onClick={() => onSwitchChild?.()}
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] hover:bg-[var(--wn-surface-mint)] px-4 text-sm font-bold text-[var(--wn-badge-emerald-text)] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wn-focus)]"
            >
              <Users size={16} aria-hidden="true" />
              <span>{isRTL ? 'تبديل إلى طفل آخر' : 'Switch to another child'}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
