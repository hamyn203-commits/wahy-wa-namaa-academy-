import { useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowLeft, ArrowRight, CheckCircle2, SkipForward, Sparkles, UserPlus } from 'lucide-react';
import BrandLogo from '../../components/BrandLogo';
import api from '../../lib/api';
import { localizedPath } from '../../lib/locale';

const AVATARS = [
  { id: 'star', emoji: '⭐' },
  { id: 'moon', emoji: '🌙' },
  { id: 'flower', emoji: '🌸' },
  { id: 'rocket', emoji: '🚀' },
  { id: 'cat', emoji: '🐱' },
  { id: 'lion', emoji: '🦁' },
  { id: 'bird', emoji: '🐦' },
  { id: 'book', emoji: '📖' },
  { id: 'heart', emoji: '💚' },
  { id: 'crown', emoji: '👑' },
];

const COPY = {
  ar: {
    eyebrow: 'الخطوة الأخيرة — أضف طفلك الأول',
    title: 'من سيبدأ رحلة القرآن معنا؟',
    subtitle: 'بطاقة سريعة لا تستغرق 20 ثانية. لا نطلب بريداً إلكترونياً ولا رقم هاتف للطفل.',
    name: 'اسم الطفل',
    namePh: 'مثال: عمر أحمد',
    age: 'العمر',
    gender: 'النوع',
    male: 'ولد',
    female: 'بنت',
    track: 'المسار',
    tracks: {
      kids_foundation: 'تأسيس ونور البيان',
      memorization: 'حفظ القرآن الكريم',
      tajweed_ijazah: 'التجوييد والإجازة',
    },
    level: 'المستوى التقريبي',
    levels: {
      beginner: 'مبتدئ',
      intermediate: 'متوسط',
      advanced: 'متقدم',
      ijazah: 'مجاز',
    },
    avatar: 'اختر صورة يحبها الطفل',
    saveAndContinue: 'حفظ الطفل والانتقال إلى لوحة الأسرة',
    saveAnother: 'حفظ وإضافة أخ/أخت',
    skip: 'سأضيفهم لاحقاً من لوحة الأسرة',
    saved: 'تم إنشاء ملف الطفل وربطه بحسابك',
    addAnotherTitle: 'هل لديك طفل آخر؟',
    adding: 'جاري حفظ ملف الطفل...',
    err: 'تعذر حفظ ملف الطفل. تأكد من الاسم والعمر وحاول مرة أخرى.',
    guardianNote: 'أنت المسؤول الكامل عن هذا الحساب: الحضور، الواجبات، والاشتراك.',
  },
  en: {
    eyebrow: 'Last step — add your first child',
    title: 'Who starts the Quran journey with us?',
    subtitle: 'A 20-second card. We never ask for a child email or phone number.',
    name: "Child's name",
    namePh: 'Example: Omar Ahmed',
    age: 'Age',
    gender: 'Gender',
    male: 'Boy',
    female: 'Girl',
    track: 'Track',
    tracks: {
      kids_foundation: 'Foundation & Noor Al-Bayan',
      memorization: 'Quran memorization',
      tajweed_ijazah: 'Tajweed & Ijazah',
    },
    level: 'Approximate level',
    levels: {
      beginner: 'Beginner',
      intermediate: 'Intermediate',
      advanced: 'Advanced',
      ijazah: 'Ijazah',
    },
    avatar: 'Pick an avatar your child loves',
    saveAndContinue: 'Save child & open family dashboard',
    saveAnother: 'Save & add a sibling',
    skip: "I'll add them later from the dashboard",
    saved: 'Child profile created and linked to your account',
    addAnotherTitle: 'Another child?',
    adding: 'Saving child profile...',
    err: 'Could not save the child profile. Check the name and age, then retry.',
    guardianNote: 'You remain fully responsible for this account: attendance, homework, and billing.',
  },
};

const initialChild = {
  name: '',
  age: '',
  gender: 'male',
  preferredTrack: 'kids_foundation',
  currentLevel: 'beginner',
  avatarPreset: 'star',
};

export default function GuardianFirstChildStep({ locale, isRTL, dir, navigate, guardianName = '' }) {
  const copy = isRTL ? COPY.ar : COPY.en;
  const ArrowIcon = isRTL ? ArrowLeft : ArrowRight;
  const [child, setChild] = useState(initialChild);
  const [saved, setSaved] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [savedNotice, setSavedNotice] = useState('');

  const update = (key, value) => {
    setChild((current) => ({ ...current, [key]: value }));
    setError('');
    setSavedNotice('');
  };

  const persist = async () => {
    const age = Number(child.age);
    if (child.name.trim().length < 2) {
      setError(isRTL ? 'اكتب اسم الطفل (حرفان على الأقل).' : 'Enter the child name (at least 2 characters).');
      return false;
    }
    if (!Number.isInteger(age) || age < 4 || age > 17) {
      setError(isRTL ? 'عمر الطفل يجب أن يكون بين 4 و 17 سنة.' : 'Child age must be between 4 and 17.');
      return false;
    }
    setBusy(true);
    setError('');
    try {
      const result = await api.post('/api/guardian/children', {
        name: child.name.trim(),
        age,
        gender: child.gender,
        preferredTrack: child.preferredTrack,
        currentLevel: child.currentLevel,
        avatarPreset: child.avatarPreset,
      }, { auth: true });
      const created = result?.child;
      setSaved((current) => [...current, created]);
      setSavedNotice(`${copy.saved}: ${created?.name || child.name.trim()}`);
      setChild((current) => ({ ...initialChild, gender: current.gender, preferredTrack: current.preferredTrack }));
      return true;
    } catch (err) {
      setError(err?.message || copy.err);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const finish = () => navigate(localizedPath('/guardian/dashboard', locale), { replace: true });

  const saveAndContinue = async () => {
    const ok = await persist();
    if (ok) finish();
  };

  const saveAnother = async () => {
    await persist();
  };

  const fieldClass = 'mt-1.5 block w-full min-h-[44px] rounded-xl border border-[var(--wn-border-strong)] bg-[var(--wn-surface)] px-3.5 py-3 text-sm text-[var(--wn-text-primary)] outline-none transition focus:border-[var(--wn-gold)] focus:ring-2 focus:ring-[var(--wn-gold)]/20';
  const labelClass = 'block text-xs font-bold text-[var(--wn-text-primary)]';

  return (
    <main id="main-content" tabIndex={-1} className="wn-public-shell" dir={dir}>
      <div className="mx-auto flex min-h-[100dvh] w-full max-w-2xl items-center justify-center px-4 py-10">
        <motion.div
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35 }}
          className="wn-public-form-card w-full"
        >
          <div className="wn-public-form-card__header">
            <div className="flex justify-center">
              <BrandLogo size={54} to={localizedPath('/', locale)} />
            </div>
            <span className="wn-public-eyebrow">
              <Sparkles size={14} aria-hidden="true" /> {copy.eyebrow}
            </span>
            <h1 className="text-2xl font-extrabold text-[var(--wn-heading)]">
              {saved.length > 0 ? copy.addAnotherTitle : copy.title}
            </h1>
            <p className="text-sm leading-7 text-[var(--wn-text-secondary)]">
              {guardianName ? `${guardianName} — ` : ''}{copy.subtitle}
            </p>
          </div>

          {savedNotice && (
            <div className="mb-4 flex items-start gap-2 rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] p-3 text-sm text-[var(--wn-heading)]" role="status">
              <CheckCircle2 size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
              <span>{savedNotice}</span>
            </div>
          )}
          {error && <div className="wn-public-error mb-4" role="alert">{error}</div>}

          <form className="grid gap-4" onSubmit={(event) => { event.preventDefault(); saveAndContinue(); }}>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label htmlFor="first-child-name" className={labelClass}>{copy.name}</label>
                <input
                  id="first-child-name"
                  className={fieldClass}
                  type="text"
                  value={child.name}
                  onChange={(event) => update('name', event.target.value)}
                  placeholder={copy.namePh}
                  maxLength={100}
                  autoComplete="off"
                  required
                />
              </div>

              <div>
                <label htmlFor="first-child-age" className={labelClass}>{copy.age}</label>
                <input
                  id="first-child-age"
                  className={fieldClass}
                  type="number"
                  min={4}
                  max={17}
                  inputMode="numeric"
                  value={child.age}
                  onChange={(event) => update('age', event.target.value)}
                  required
                />
              </div>

              <div>
                <span className={labelClass}>{copy.gender}</span>
                <div className="mt-1.5 grid grid-cols-2 gap-2" role="group" aria-label={copy.gender}>
                  {[['male', copy.male], ['female', copy.female]].map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={child.gender === value}
                      onClick={() => update('gender', value)}
                      className={`min-h-[44px] rounded-xl border px-3 text-sm font-bold transition ${
                        child.gender === value
                          ? 'border-[var(--wn-emerald)] bg-[var(--wn-emerald-soft)] text-[var(--wn-heading)]'
                          : 'border-[var(--wn-border-strong)] bg-[var(--wn-surface)] text-[var(--wn-text-secondary)]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label htmlFor="first-child-track" className={labelClass}>{copy.track}</label>
                <select
                  id="first-child-track"
                  className={fieldClass}
                  value={child.preferredTrack}
                  onChange={(event) => update('preferredTrack', event.target.value)}
                >
                  {Object.entries(copy.tracks).map(([value, label]) => (
                    <option key={value} value={value}>{label}</option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="first-child-level" className={labelClass}>{copy.level}</label>
                <select
                  id="first-child-level"
                  className={fieldClass}
                  value={child.currentLevel}
                  onChange={(event) => update('currentLevel', event.target.value)}
                >
                  {Object.entries(copy.levels).map(([value, label]) => (
                    <option key={value} value={value}>{label}</option>
                  ))}
                </select>
              </div>
            </div>

            <fieldset>
              <legend className={labelClass}>{copy.avatar}</legend>
              <div className="mt-2 grid grid-cols-5 gap-2 sm:grid-cols-10">
                {AVATARS.map((avatar) => (
                  <button
                    key={avatar.id}
                    type="button"
                    aria-pressed={child.avatarPreset === avatar.id}
                    aria-label={avatar.id}
                    onClick={() => update('avatarPreset', avatar.id)}
                    className={`flex h-11 items-center justify-center rounded-xl border text-xl transition ${
                      child.avatarPreset === avatar.id
                        ? 'border-[var(--wn-emerald)] bg-[var(--wn-emerald-soft)]'
                        : 'border-[var(--wn-border-strong)] bg-[var(--wn-surface)]'
                    }`}
                  >
                    {avatar.emoji}
                  </button>
                ))}
              </div>
            </fieldset>

            <p className="rounded-xl border border-[var(--wn-border-strong)] bg-[var(--wn-surface-muted)] p-3 text-xs leading-6 text-[var(--wn-text-secondary)]">
              {copy.guardianNote}
            </p>

            <button
              type="submit"
              disabled={busy}
              aria-busy={busy}
              className="wn-btn wn-btn--primary wn-btn--block wn-btn--lg min-h-[44px] disabled:opacity-60"
            >
              {busy ? (
                <span className="text-sm font-bold">{copy.adding}</span>
              ) : (
                <>
                  <UserPlus size={18} aria-hidden="true" />
                  <span>{copy.saveAndContinue}</span>
                  <ArrowIcon size={17} aria-hidden="true" />
                </>
              )}
            </button>

            {saved.length > 0 && (
              <div className="grid gap-2 sm:grid-cols-2">
                <button type="button" onClick={saveAnother} disabled={busy} className="wn-btn wn-btn--secondary min-h-[44px]">
                  <UserPlus size={16} aria-hidden="true" />
                  {copy.saveAnother}
                </button>
                <button type="button" onClick={finish} className="wn-btn wn-btn--secondary min-h-[44px]">
                  {copy.skip}
                </button>
              </div>
            )}

            {saved.length === 0 && (
              <button type="button" onClick={finish} className="wn-btn wn-btn--ghost min-h-[44px] mx-auto inline-flex items-center gap-2">
                <SkipForward size={16} aria-hidden="true" />
                {copy.skip}
              </button>
            )}
          </form>
        </motion.div>
      </div>
    </main>
  );
}
