import { useMemo, useState } from 'react';
import { AlertCircle, Check, Loader2, ShieldCheck, Users, X } from 'lucide-react';
import api from '../../lib/api';
import { formatRegionalMoney } from '../../lib/regionalPricing';
import { getAvatarEmoji } from '../../utils/childDisplay';

const OPEN_SUB_STATUSES = new Set([
  'payment_review', 'renewal_queued', 'awaiting_placement', 'placed', 'active', 'paused',
]);

const getChildId = (child) => String(child?.studentId || child?.id || child?._id || '').trim();

function validateBundleChildren(selected, isArabic) {
  if (selected.length < 2) return { valid: false, error: '' };
  if (selected.length > 3) {
    return { valid: false, error: isArabic ? 'باقة العيلة تشمل من 2 إلى 3 إخوة كحد أقصى.' : 'Family bundle supports 2 to 3 siblings maximum.' };
  }
  if (selected.some((c) => !c.gender || !(Number(c.age) > 0))) {
    return { valid: false, error: isArabic ? 'يرجى استكمال العمر والنوع في ملف كل طفل قبل المتابعة.' : 'Complete age and gender for each child first.' };
  }
  if (selected.some((c) => Number(c.age) < 18) && selected.some((c) => Number(c.age) >= 18)) {
    return {
      valid: false,
      error: isArabic
        ? 'لا يمكن جمع قاصر (أقل من 18 عاماً) مع طالب بالغ في حلقة واحدة. يرجى اختيار حلقة منفصلة لكل فئة عمرية.'
        : 'Minors (under 18) and adults (18+) cannot share one circle. Please choose separate circles.',
    };
  }
  const hasMale = selected.some((c) => String(c.gender).toLowerCase() === 'male');
  const hasFemale = selected.some((c) => String(c.gender).toLowerCase() === 'female');
  if (hasMale && hasFemale && !selected.every((c) => Number(c.age) > 0 && Number(c.age) <= 12)) {
    return {
      valid: false,
      error: isArabic
        ? 'وفق ضوابط الأكاديمية، لا يُسمح بدمج الذكور والإناث في حلقة واحدة إذا تجاوز عمر أي منهما 12 عاماً. يرجى اختيار حلقة منفصلة.'
        : 'Per academy safeguarding rules, boys and girls can only share a circle up to age 12. Please book separate circles.',
    };
  }
  return { valid: true, error: '' };
}

export default function FamilyBundleSelector({
  siblings = [],
  sessionCount = 12,
  allowedPacks = [8, 12, 24],
  perStudentSessionMinor = 0,
  currency = 'EGP',
  locale = 'ar',
  isRTL = true,
  initialSelectedId = '',
  onCancel,
  onSuccess,
}) {
  const isArabic = locale === 'ar' || isRTL;
  const effectiveSessions = allowedPacks.includes(sessionCount) ? sessionCount : (allowedPacks[0] || 12);
  const [selectedIds, setSelectedIds] = useState(() => {
    if (!initialSelectedId) return [];
    const target = siblings.find((c) => getChildId(c) === String(initialSelectedId));
    return target && !OPEN_SUB_STATUSES.has(target.subscription?.status) ? [getChildId(target)] : [];
  });
  const [submitting, setSubmitting] = useState(false);
  const [apiError, setApiError] = useState('');

  const selectedChildren = useMemo(
    () => siblings.filter((c) => selectedIds.includes(getChildId(c))),
    [siblings, selectedIds]
  );
  const validation = useMemo(() => validateBundleChildren(selectedChildren, isArabic), [selectedChildren, isArabic]);

  const perStudentTotalMinor = Math.max(0, Math.round(Number(perStudentSessionMinor) || 0)) * effectiveSessions;
  const bundleTotalMinor = perStudentTotalMinor * selectedChildren.length;

  const toggleChild = (cid) => {
    setApiError('');
    setSelectedIds((prev) => (prev.includes(cid) ? prev.filter((id) => id !== cid) : prev.length >= 3 ? prev : [...prev, cid]));
  };

  const handleSubmit = async () => {
    if (submitting || !validation.valid) return;
    setSubmitting(true);
    setApiError('');
    try {
      const data = await api.post(
        '/api/subscriptions/select-family-bundle',
        { planKey: 'mini', studentIds: selectedIds, sessionCount: effectiveSessions },
        { auth: true }
      );
      if (data?.familyBundleId && onSuccess) onSuccess(data);
    } catch (error) {
      setApiError(error?.message || (isArabic ? 'تعذر إنشاء باقة العيلة حالياً.' : 'Could not create the family bundle.'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section
      id="family-bundle-selector"
      aria-label={isArabic ? 'حجز باقة العيلة والإخوة' : 'Family and siblings bundle selector'}
      className="mb-6 rounded-2xl border-2 border-[var(--wn-emerald)] bg-[var(--wn-surface)] p-5 shadow-md space-y-4"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[var(--wn-emerald-soft)] text-[var(--wn-emerald-dark)]">
            <Users size={20} aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-lg font-extrabold text-[var(--wn-heading)]">
              {isArabic ? 'باقة العيلة والإخوة (2–3 إخوة في حلقة واحدة)' : 'Family & Siblings Bundle (2–3 siblings together)'}
            </h2>
            <p className="text-xs text-[var(--wn-text-secondary)] mt-0.5">
              {isArabic
                ? 'اختر أخوين أو 3 إخوة لحجز حلقة مشتركة وإيصال تحويل واحد وموحد.'
                : 'Select 2 or 3 siblings for one shared circle and a single unified transfer receipt.'}
            </p>
          </div>
        </div>
        {onCancel ? (
          <button
            type="button"
            onClick={onCancel}
            aria-label={isArabic ? 'إغلاق باقة العيلة' : 'Close family bundle'}
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] text-[var(--wn-text-secondary)] hover:bg-[var(--wn-surface-mint)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wn-focus)]"
          >
            <X size={18} aria-hidden="true" />
          </button>
        ) : null}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {siblings.map((child) => {
          const cid = getChildId(child);
          const isSelected = selectedIds.includes(cid);
          const hasOpenSub = OPEN_SUB_STATUSES.has(child.subscription?.status);
          const isDisabled = hasOpenSub || (!isSelected && selectedIds.length >= 3);
          const isFemale = String(child.gender || '').toLowerCase() === 'female';
          return (
            <button
              key={cid}
              type="button"
              role="checkbox"
              aria-checked={isSelected}
              disabled={isDisabled}
              onClick={() => toggleChild(cid)}
              className={`min-h-[44px] rounded-xl border p-3 text-start transition flex items-center justify-between gap-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wn-focus)] ${
                isSelected ? 'border-[var(--wn-emerald)] bg-[var(--wn-emerald-soft)]' : 'border-[var(--wn-border)] bg-[var(--wn-surface-soft)] hover:bg-[var(--wn-surface-mint)]'
              } ${isDisabled ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[var(--wn-surface)] border border-[var(--wn-border-mint)] text-lg" aria-hidden="true">
                  {getAvatarEmoji(child.avatarPreset, child.name?.charAt(0))}
                </span>
                <div className="min-w-0">
                  <strong className="block truncate text-sm font-bold text-[var(--wn-heading)]">{child.name}</strong>
                  <span className="block text-xs text-[var(--wn-text-secondary)]">
                    {child.age ? `${child.age} ${isArabic ? 'سنة' : 'yrs'}` : (isArabic ? 'العمر غير محدد' : 'No age')} · {isFemale ? (isArabic ? 'قسم السيدات/البنات' : 'Girls/Ladies') : (isArabic ? 'قسم البنين' : 'Boys/Men')}
                  </span>
                  {hasOpenSub ? (
                    <span className="mt-1 inline-block rounded-full bg-[var(--wn-gold-soft)] px-2 py-0.5 text-xs font-bold text-[var(--wn-text-gold)]">
                      {isArabic ? 'لديه اشتراك قائم' : 'Active subscription'}
                    </span>
                  ) : null}
                </div>
              </div>
              <span
                aria-hidden="true"
                className={`grid h-6 w-6 shrink-0 place-items-center rounded-full border ${
                  isSelected ? 'border-[var(--wn-emerald)] bg-[var(--wn-emerald)] text-[var(--wn-text-inverse)]' : 'border-[var(--wn-border-strong)] bg-[var(--wn-surface)]'
                }`}
              >
                {isSelected ? <Check size={14} /> : null}
              </span>
            </button>
          );
        })}
      </div>

      {validation.error || apiError ? (
        <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-[var(--wn-status-danger-border)] bg-[var(--wn-status-danger-bg)] p-3.5 text-xs font-semibold text-[var(--wn-status-danger-text)]">
          <AlertCircle size={17} className="shrink-0 mt-0.5" aria-hidden="true" />
          <span>{apiError || validation.error}</span>
        </div>
      ) : null}

      <div className="rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1 text-xs text-[var(--wn-text-secondary)]">
          <div className="flex items-center gap-1.5 font-bold text-[var(--wn-emerald-dark)]">
            <ShieldCheck size={15} aria-hidden="true" />
            <span>{isArabic ? `حساب التسعير (${effectiveSessions} حصة لكل طالب)` : `Pricing (${effectiveSessions} sessions / student)`}</span>
          </div>
          <p>
            {formatRegionalMoney(perStudentTotalMinor, currency, locale)} × {selectedChildren.length} {isArabic ? 'إخوة' : 'siblings'} ={' '}
            <strong className="text-sm text-[var(--wn-heading)]">{formatRegionalMoney(bundleTotalMinor, currency, locale)}</strong>
          </p>
        </div>
        <button
          type="button"
          disabled={!validation.valid || submitting}
          onClick={handleSubmit}
          className="wn-btn wn-btn--primary min-h-[44px] inline-flex items-center justify-center gap-2 px-5 disabled:opacity-50"
        >
          {submitting ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Users size={16} aria-hidden="true" />}
          <span>
            {selectedChildren.length < 2
              ? (isArabic ? 'اختر أخوين على الأقل' : 'Select at least 2 siblings')
              : (isArabic
                ? `متابعة السداد الموحد (${formatRegionalMoney(bundleTotalMinor, currency, locale)})`
                : `Continue to Payment (${formatRegionalMoney(bundleTotalMinor, currency, locale)})`)}
          </span>
        </button>
      </div>
    </section>
  );
}
