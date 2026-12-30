import { useCallback, useEffect, useState } from 'react';
import {
  CreditCard, Globe2, Loader2, Plus, RefreshCw, RotateCcw,
  Save, ShieldCheck, Trash2,
} from 'lucide-react';
import Skeleton from '../../components/shared/Skeleton';
import { useToast } from '../../context/ToastProvider';
import { useI18n } from '../../i18n';
import api from '../../lib/api';
import { resolveIntlLocale } from '../../lib/locale';

const METHOD_PRESETS = [
  { id: 'instapay', ar: 'إنستا باي (مصر)', en: 'InstaPay (Egypt)', regions: ['EG'], currencies: ['EGP'], placeholder: '01151814312 أو name@instapay' },
  { id: 'mobile_wallet', ar: 'محفظة إلكترونية (مصر)', en: 'Mobile Wallet (Egypt)', regions: ['EG'], currencies: ['EGP'], placeholder: '01557891330' },
  { id: 'bank_transfer', ar: 'تحويل بنكي (مصري / خليجي IBAN)', en: 'Bank Transfer (IBAN)', regions: ['EG', 'GCC'], currencies: ['EGP', 'USD'], placeholder: 'SA00 0000 0000 0000 0000 0000' },
  { id: 'stc_pay', ar: 'STC Pay (السعودية)', en: 'STC Pay (KSA)', regions: ['GCC'], currencies: ['USD'], placeholder: '+9665XXXXXXXX' },
  { id: 'paypal', ar: 'باي بال (PayPal دولي)', en: 'PayPal (International)', regions: ['GCC', 'WEST', 'INTL'], currencies: ['USD'], placeholder: 'payments@wahywanamaa.com أو paypal.me/...' },
  { id: 'wise', ar: 'وايز (Wise دولي)', en: 'Wise (International)', regions: ['WEST', 'INTL', 'GCC'], currencies: ['USD'], placeholder: 'wise.com/pay/me/...' },
  { id: 'international_bank', ar: 'تحويل بنكي دولي (SWIFT / IBAN)', en: 'International Bank (SWIFT)', regions: ['GCC', 'WEST', 'INTL'], currencies: ['USD'], placeholder: 'IBAN + SWIFT/BIC' },
  { id: 'western_union', ar: 'ويسترن يونيون (Western Union)', en: 'Western Union', regions: ['GCC', 'WEST', 'INTL'], currencies: ['USD'], placeholder: 'الاسم الكامل + الدولة للتحويل' },
];

const REGION_OPTIONS = [
  { id: 'EG', ar: 'مصر (EG)', en: 'Egypt (EG)' },
  { id: 'GCC', ar: 'الخليج (GCC)', en: 'Gulf (GCC)' },
  { id: 'WEST', ar: 'أوروبا وأمريكا (WEST)', en: 'West (WEST)' },
  { id: 'INTL', ar: 'باقي الدول (INTL)', en: 'Intl (INTL)' },
];

const CURRENCY_OPTIONS = ['EGP', 'USD'];

export default function AdminPaymentMethodsPanel() {
  const { locale, isRTL } = useI18n();
  const toast = useToast();
  const intlLocale = resolveIntlLocale(locale);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [source, setSource] = useState('env');
  const [paymobAvailable, setPaymobAvailable] = useState(false);
  const [updatedAt, setUpdatedAt] = useState(null);
  const [recipientName, setRecipientName] = useState('');
  const [methods, setMethods] = useState([]);

  const loadConfig = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get('/api/payments/admin/methods-config', { auth: true });
      const cfg = res?.config || {};
      setSource(cfg.source || 'env');
      setPaymobAvailable(Boolean(cfg.paymobAvailable));
      setUpdatedAt(cfg.updatedAt || null);
      setRecipientName(cfg.recipientName || '');
      setMethods(
        (cfg.methods || []).map((m, idx) => ({
          id: m.id,
          labelAr: m.labelAr || m.label || m.id,
          labelEn: m.labelEn || m.label || m.id,
          destination: m.destination || '',
          recipientName: m.recipientName || '',
          instructionsAr: m.instructionsAr || '',
          instructionsEn: m.instructionsEn || '',
          regions: Array.isArray(m.regions) ? m.regions : [],
          currencies: Array.isArray(m.currencies) ? m.currencies : [],
          enabled: m.enabled !== false,
          sortOrder: Number.isFinite(Number(m.sortOrder)) ? Number(m.sortOrder) : idx,
        }))
      );
    } catch (err) {
      toast.error(err?.message || (isRTL ? 'تعذّر تحميل إعدادات وسائل الدفع' : 'Failed to load payment methods'));
    } finally {
      setLoading(false);
    }
  }, [isRTL, toast]);

  useEffect(() => {
    loadConfig();
  }, [loadConfig]);

  const usedIds = new Set(methods.map((m) => m.id));
  const availablePresets = METHOD_PRESETS.filter((p) => !usedIds.has(p.id));

  const addPresetMethod = (preset) => {
    setMethods((prev) => [
      ...prev,
      {
        id: preset.id,
        labelAr: preset.ar,
        labelEn: preset.en,
        destination: '',
        recipientName: '',
        instructionsAr: '',
        instructionsEn: '',
        regions: [...preset.regions],
        currencies: [...preset.currencies],
        enabled: true,
        sortOrder: prev.length,
      },
    ]);
  };

  const updateMethod = (idx, patch) => {
    setMethods((prev) => prev.map((item, i) => (i === idx ? { ...item, ...patch } : item)));
  };

  const toggleMethodArray = (idx, field, val) => {
    setMethods((prev) => prev.map((item, i) => {
      if (i !== idx) return item;
      const list = Array.isArray(item[field]) ? item[field] : [];
      const next = list.includes(val) ? list.filter((v) => v !== val) : [...list, val];
      return { ...item, [field]: next };
    }));
  };

  const removeMethod = (idx) => {
    setMethods((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (saving) return;
    if (!methods.length) {
      toast.error(isRTL ? 'أضف وسيلة دفع واحدة على الأقل قبل الحفظ' : 'Add at least one payment method');
      return;
    }
    setSaving(true);
    try {
      const res = await api.put(
        '/api/payments/admin/methods-config',
        {
          recipientName: recipientName.trim(),
          methods: methods.map((m, idx) => ({ ...m, sortOrder: idx })),
        },
        { auth: true }
      );
      if (res?.config) {
        setSource(res.config.source || 'cms');
        setUpdatedAt(res.config.updatedAt || new Date().toISOString());
      }
      toast.success(
        isRTL
          ? 'تم حفظ وسائل الدفع الإقليمية وتطبيقها فوراً على الموقع والتطبيق!'
          : 'Regional payment methods saved and applied live!'
      );
      await loadConfig();
    } catch (err) {
      toast.error(err?.message || (isRTL ? 'تعذّر حفظ وسائل الدفع' : 'Failed to save payment methods'));
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    if (resetting) return;
    setResetting(true);
    try {
      await api.post('/api/payments/admin/methods-config/reset', {}, { auth: true });
      toast.success(isRTL ? 'تمت استعادة الإعدادات الافتراضية من الخادم' : 'Reset to environment defaults');
      await loadConfig();
    } catch (err) {
      toast.error(err?.message || (isRTL ? 'تعذّرت الاستعادة' : 'Reset failed'));
    } finally {
      setResetting(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-44 w-full" />
      </div>
    );
  }

  return (
    <form onSubmit={handleSave} className="space-y-5">
      {/* Online Paymob Status + CMS Info Banner */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div className="wn-dashboard-surface border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)]/40 flex items-start gap-3">
          <Globe2 size={20} className="text-[var(--wn-emerald)] shrink-0 mt-0.5" aria-hidden="true" />
          <div className="text-xs space-y-1">
            <strong className="block text-sm text-[var(--wn-heading)]">
              {isRTL ? 'إدارة وسائل الدفع الإقليمية (مصر / الخليج / دولي)' : 'Regional Payment Methods CMS'}
            </strong>
            <p className="text-[var(--wn-text-secondary)]">
              {isRTL
                ? 'يعرض الموقع وتطبيق الطالب تلقائياً الوسائل المناسبة لدولة وعملة ولي الأمر (مثلاً إنستا باي لمصر، وIBAN / STC Pay / PayPal للخليج وأوروبا).'
                : 'Web and mobile checkout automatically prioritize methods matching the parent’s region and currency.'}
            </p>
            <p className="text-[11px] font-bold text-[var(--wn-emerald-dark)]">
              {source === 'cms'
                ? (isRTL ? `المصدر: لوحة الإدارة المباشرة${updatedAt ? ` · آخر تحديث: ${new Date(updatedAt).toLocaleString(intlLocale)}` : ''}` : 'Source: Live Admin CMS')
                : (isRTL ? 'المصدر الحالي: متغيرات الخادم الافتراضية (احفظ هنا لتخصيص الخليج والدولي)' : 'Source: Server Env Defaults')}
            </p>
          </div>
        </div>

        <div className="wn-dashboard-surface flex items-start gap-3">
          <CreditCard size={20} className="text-[var(--wn-gold)] shrink-0 mt-0.5" aria-hidden="true" />
          <div className="text-xs space-y-1">
            <div className="flex items-center gap-2">
              <strong className="text-sm text-[var(--wn-heading)]">
                {isRTL ? 'الدفع الإلكتروني المباشر للاشتراكات (Paymob)' : 'Direct Online Card Checkout (Paymob)'}
              </strong>
              <span
                className={`px-2 py-0.5 rounded-full text-[11px] font-extrabold ${
                  paymobAvailable
                    ? 'bg-[var(--wn-emerald-soft)] text-[var(--wn-emerald-dark)]'
                    : 'bg-[var(--wn-gold-soft)] text-[var(--wn-badge-gold-text)]'
                }`}
              >
                {paymobAvailable ? (isRTL ? 'مفعّل ✓' : 'Live ✓') : (isRTL ? 'جاهز للتفعيل' : 'Ready to Enable')}
              </span>
            </div>
            <p className="text-[var(--wn-text-secondary)]">
              {paymobAvailable
                ? (isRTL
                    ? 'زر الدفع المباشر بالفيزا/ماستركارد مفعّل للاشتراكات وباقات الأسرة ويتم التفعيل تلقائياً فور نجاح الدفع.'
                    : 'Card checkout is active for subscriptions & family bundles with instant webhook settlement.')
                : (isRTL
                    ? 'تم ربط الكود بالكامل للاشتراكات وباقات الأسرة والتسوية التلقائية — بمجرد إضافة مفاتيح Paymob على Vercel سيظهر زر الدفع بالبطاقة تلقائياً.'
                    : 'Code & webhook auto-settlement are live — add Paymob env keys on Vercel to expose instant card checkout automatically.')}
            </p>
          </div>
        </div>
      </div>

      {/* Global Recipient Name */}
      <div className="wn-dashboard-surface space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-extrabold text-[var(--wn-heading)]">
              {isRTL ? 'اسم المستلم الافتراضي للتحويلات' : 'Default Transfer Recipient Name'}
            </h3>
            <p className="text-[11px] text-[var(--wn-text-secondary)]">
              {isRTL
                ? 'يظهر للعميل في شاشة الدفع ليطمئن عند التحويل (مثلاً: أكاديمية وحي ونماء / اسم صاحب الحساب).'
                : 'Displayed on checkout so parents can verify the account name before transferring.'}
            </p>
          </div>
        </div>
        <input
          type="text"
          maxLength={120}
          placeholder={isRTL ? 'مثال: أكاديمية وَحْيٌ وَنَمَاء — حسام أمين' : 'e.g. Wahy Wa Namaa Academy'}
          value={recipientName}
          onChange={(e) => setRecipientName(e.target.value)}
          className="w-full max-w-xl min-h-[44px] border border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-primary)] rounded-xl px-3.5 py-2 text-sm"
        />
      </div>

      {/* Add Method Presets Bar */}
      {availablePresets.length > 0 ? (
        <div className="wn-dashboard-surface space-y-2.5">
          <strong className="block text-xs font-extrabold text-[var(--wn-heading)]">
            {isRTL ? '+ إضافة وسيلة دفع جديدة (مصر / الخليج / دولي):' : '+ Add Regional Payment Method:'}
          </strong>
          <div className="flex flex-wrap gap-2">
            {availablePresets.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => addPresetMethod(preset)}
                className="min-h-[38px] px-3 py-1.5 rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)]/50 hover:bg-[var(--wn-emerald-soft)] text-[var(--wn-emerald-dark)] text-xs font-bold inline-flex items-center gap-1.5"
              >
                <Plus size={14} aria-hidden="true" />
                <span>{isRTL ? preset.ar : preset.en}</span>
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {/* Configured Methods Cards */}
      <div className="space-y-3.5">
        {methods.map((m, idx) => {
          const preset = METHOD_PRESETS.find((p) => p.id === m.id);
          return (
            <article
              key={m.id}
              className={`wn-dashboard-surface space-y-3.5 border ${
                m.enabled ? 'border-[var(--wn-border-strong)]' : 'border-[var(--wn-border)] opacity-75'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--wn-border)] pb-2.5">
                <div className="flex items-center gap-2">
                  <ShieldCheck size={16} className="text-[var(--wn-emerald)]" aria-hidden="true" />
                  <strong className="text-sm font-extrabold text-[var(--wn-heading)]">
                    {isRTL ? (m.labelAr || preset?.ar || m.id) : (m.labelEn || preset?.en || m.id)}
                  </strong>
                  <code className="text-[11px] px-2 py-0.5 rounded bg-[var(--wn-surface-soft)] border border-[var(--wn-border)] text-[var(--wn-text-secondary)]">
                    {m.id}
                  </code>
                </div>
                <div className="flex items-center gap-3">
                  <label className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--wn-heading)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={m.enabled}
                      onChange={(e) => updateMethod(idx, { enabled: e.target.checked })}
                      className="w-4 h-4 accent-[var(--wn-emerald)]"
                    />
                    <span>{m.enabled ? (isRTL ? 'مفعّلة' : 'Enabled') : (isRTL ? 'موقوفة' : 'Disabled')}</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => removeMethod(idx)}
                    className="min-h-[36px] px-2.5 py-1 rounded-lg border border-[var(--wn-status-danger-border)] bg-[var(--wn-status-danger-bg)] text-[var(--wn-status-danger-text)] text-xs font-bold inline-flex items-center gap-1"
                  >
                    <Trash2 size={13} aria-hidden="true" />
                    <span>{isRTL ? 'حذف' : 'Remove'}</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                <label className="text-xs font-bold text-[var(--wn-heading)] space-y-1">
                  <span>{isRTL ? 'الاسم بالعربية *' : 'Arabic Label *'}</span>
                  <input
                    type="text"
                    required
                    value={m.labelAr}
                    onChange={(e) => updateMethod(idx, { labelAr: e.target.value })}
                    className="w-full min-h-[42px] border border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-primary)] rounded-xl px-3 py-2 text-xs"
                  />
                </label>

                <label className="text-xs font-bold text-[var(--wn-heading)] space-y-1">
                  <span>{isRTL ? 'الاسم بالإنجليزية' : 'English Label'}</span>
                  <input
                    type="text"
                    dir="ltr"
                    value={m.labelEn}
                    onChange={(e) => updateMethod(idx, { labelEn: e.target.value })}
                    className="w-full min-h-[42px] border border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-primary)] rounded-xl px-3 py-2 text-xs text-left"
                  />
                </label>

                <label className="text-xs font-bold text-[var(--wn-heading)] space-y-1">
                  <span>{isRTL ? 'اسم المستلم لهذه الوسيلة (اختياري)' : 'Recipient Override (optional)'}</span>
                  <input
                    type="text"
                    placeholder={recipientName || (isRTL ? 'الاسم الافتراضي بالأعلى' : 'Uses default above')}
                    value={m.recipientName}
                    onChange={(e) => updateMethod(idx, { recipientName: e.target.value })}
                    className="w-full min-h-[42px] border border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-primary)] rounded-xl px-3 py-2 text-xs"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                <label className="text-xs font-bold text-[var(--wn-heading)] space-y-1">
                  <span>{isRTL ? 'رقم المحفظة / IBAN / حساب التحويل *' : 'Transfer Destination (Number / IBAN / Account) *'}</span>
                  <input
                    type="text"
                    required
                    dir="ltr"
                    placeholder={preset?.placeholder || ''}
                    value={m.destination}
                    onChange={(e) => updateMethod(idx, { destination: e.target.value })}
                    className="w-full min-h-[44px] border border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-primary)] rounded-xl px-3 py-2 text-sm font-mono text-left"
                  />
                </label>

                <label className="text-xs font-bold text-[var(--wn-heading)] space-y-1">
                  <span>{isRTL ? 'تعليمات مختصرة للعميل (اختياري)' : 'Short Instructions for Parent (optional)'}</span>
                  <input
                    type="text"
                    placeholder={isRTL ? 'مثال: اكتب اسم الطالب في ملاحظة التحويل ثم ارفع الإيصال' : 'e.g. Write student name in transfer note'}
                    value={m.instructionsAr}
                    onChange={(e) => updateMethod(idx, { instructionsAr: e.target.value })}
                    className="w-full min-h-[44px] border border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-primary)] rounded-xl px-3 py-2 text-xs"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-6 pt-1 text-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-bold text-[var(--wn-text-secondary)]">{isRTL ? 'تظهر في:' : 'Regions:'}</span>
                  {REGION_OPTIONS.map((reg) => {
                    const active = m.regions.includes(reg.id);
                    return (
                      <button
                        key={reg.id}
                        type="button"
                        onClick={() => toggleMethodArray(idx, 'regions', reg.id)}
                        className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition ${
                          active
                            ? 'bg-[var(--wn-emerald)] text-[var(--wn-text-inverse)] border-[var(--wn-emerald)]'
                            : 'bg-[var(--wn-surface-soft)] text-[var(--wn-text-secondary)] border-[var(--wn-border)]'
                        }`}
                      >
                        {active ? '✓ ' : ''}{isRTL ? reg.ar : reg.en}
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-bold text-[var(--wn-text-secondary)]">{isRTL ? 'العملات:' : 'Currencies:'}</span>
                  {CURRENCY_OPTIONS.map((cur) => {
                    const active = m.currencies.includes(cur);
                    return (
                      <button
                        key={cur}
                        type="button"
                        onClick={() => toggleMethodArray(idx, 'currencies', cur)}
                        className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition ${
                          active
                            ? 'bg-[var(--wn-gold-soft)] text-[var(--wn-badge-gold-text)] border-[var(--wn-border-strong)]'
                            : 'bg-[var(--wn-surface-soft)] text-[var(--wn-text-secondary)] border-[var(--wn-border)]'
                        }`}
                      >
                        {active ? '✓ ' : ''}{cur}
                      </button>
                    );
                  })}
                </div>
              </div>
            </article>
          );
        })}
      </div>

      {/* Save & Reset Actions */}
      <div className="wn-dashboard-surface flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={handleReset}
          disabled={resetting || saving}
          className="wn-btn wn-btn--secondary min-h-[44px] text-xs inline-flex items-center gap-1.5"
        >
          {resetting ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <RotateCcw size={14} aria-hidden="true" />}
          <span>{isRTL ? 'استعادة افتراضيات الخادم' : 'Reset to Server Defaults'}</span>
        </button>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={loadConfig}
            disabled={loading || saving}
            className="wn-btn wn-btn--secondary min-h-[44px] text-xs inline-flex items-center gap-1.5"
          >
            <RefreshCw size={14} aria-hidden="true" />
            <span>{isRTL ? 'تحديث' : 'Refresh'}</span>
          </button>
          <button
            type="submit"
            disabled={saving}
            className="wn-btn wn-btn--primary min-h-[44px] px-5 text-sm font-extrabold inline-flex items-center gap-2"
          >
            {saving ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Save size={16} aria-hidden="true" />}
            <span>{isRTL ? 'حفظ وتطبيق وسائل الدفع الآن' : 'Save & Publish Payment Methods'}</span>
          </button>
        </div>
      </div>
    </form>
  );
}
