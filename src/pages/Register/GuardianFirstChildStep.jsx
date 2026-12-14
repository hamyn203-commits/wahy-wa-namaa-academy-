import { useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowLeft, ArrowRight, CheckCircle2, SkipForward, Sparkles, UserPlus } from 'lucide-react';
import BrandLogo from '../../components/BrandLogo';
import api from '../../lib/api';
import { localizedPath } from '../../lib/locale';
import { getFamilyPortalCopy } from '../../i18n/familyPortalLocales';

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

const initialChild = {
  name: '',
  age: '',
  gender: 'male',
  relationship: 'guardian',
  preferredTrack: 'kids_foundation',
  currentLevel: 'beginner',
  avatarPreset: 'star',
};

export default function GuardianFirstChildStep({
  locale,
  isRTL,
  dir,
  navigate,
  guardianName = '',
  defaultSection = '',
  prefillChild = null,
}) {
  const familyCopy = getFamilyPortalCopy(locale);
  const copy = {
    ...familyCopy.firstChildStep,
    tracks: familyCopy.tracks,
    levels: familyCopy.levels,
    relFather: familyCopy.relationships.father,
    relMother: familyCopy.relationships.mother,
    relGuardian: familyCopy.relationships.guardian,
  };
  const avatarLabels = familyCopy.avatars;
  const ArrowIcon = isRTL ? ArrowLeft : ArrowRight;
  const [child, setChild] = useState(() => {
    const defaultGender = prefillChild?.gender === 'female' || defaultSection === 'women'
      ? 'female'
      : 'male';
    const defaultRelationship = defaultSection === 'women' ? 'mother' : 'father';
    const allowedTracks = ['kids_foundation', 'memorization', 'tajweed_ijazah'];
    const mappedTrack = prefillChild?.preferredTrack === 'foundation'
      ? 'kids_foundation'
      : prefillChild?.preferredTrack === 'ijaza'
        ? 'tajweed_ijazah'
        : prefillChild?.preferredTrack;
    return {
      ...initialChild,
      name: prefillChild?.name || '',
      age: prefillChild?.age || '',
      gender: defaultGender,
      relationship: defaultRelationship,
      preferredTrack: allowedTracks.includes(mappedTrack) ? mappedTrack : initialChild.preferredTrack,
      currentLevel: prefillChild?.currentLevel || initialChild.currentLevel,
    };
  });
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
      setError(copy.nameErr);
      return false;
    }
    if (!Number.isInteger(age) || age < 4 || age > 17) {
      setError(copy.ageErr);
      return false;
    }
    setBusy(true);
    setError('');
    try {
      const result = await api.post('/api/guardian/children', {
        name: child.name.trim(),
        age,
        gender: child.gender,
        relationship: child.relationship || 'guardian',
        preferredTrack: child.preferredTrack,
        currentLevel: child.currentLevel,
        avatarPreset: child.avatarPreset,
      }, { auth: true });
      const created = result?.child;
      setSaved((current) => [...current, created]);
      setSavedNotice(`${copy.saved}: ${created?.name || child.name.trim()}`);
      setChild((current) => ({
        ...initialChild,
        gender: current.gender,
        relationship: current.relationship,
        preferredTrack: current.preferredTrack,
      }));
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
              <div className="sm:col-span-2">
                <label htmlFor="first-child-relationship" className={labelClass}>{copy.relationship}</label>
                <select
                  id="first-child-relationship"
                  className={fieldClass}
                  value={child.relationship || 'guardian'}
                  onChange={(event) => update('relationship', event.target.value)}
                >
                  <option value="father">{copy.relFather}</option>
                  <option value="mother">{copy.relMother}</option>
                  <option value="guardian">{copy.relGuardian}</option>
                </select>
              </div>
            </div>

            <fieldset>
              <legend className={labelClass}>{copy.avatar}</legend>
              <div className="mt-2 grid grid-cols-5 gap-2 sm:grid-cols-10" role="radiogroup" aria-label={copy.avatar}>
                {AVATARS.map((avatar) => (
                  <button
                    key={avatar.id}
                    type="button"
                    role="radio"
                    aria-checked={child.avatarPreset === avatar.id}
                    aria-label={avatarLabels[avatar.id] || avatar.id}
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

            {saved.length > 0 && !child.name.trim() ? (
              <div className="grid gap-2">
                <button
                  type="button"
                  onClick={finish}
                  disabled={busy}
                  className="wn-btn wn-btn--primary wn-btn--block wn-btn--lg min-h-[44px] disabled:opacity-60"
                >
                  <span>{copy.openDashboardCount.replace('{count}', String(saved.length))}</span>
                  <ArrowIcon size={17} aria-hidden="true" />
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="wn-btn wn-btn--secondary min-h-[44px] inline-flex items-center justify-center gap-2 disabled:opacity-60"
                >
                  <UserPlus size={16} aria-hidden="true" />
                  <span>{copy.saveAnother}</span>
                </button>
              </div>
            ) : (
              <>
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

                <div className="grid gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={saveAnother}
                    disabled={busy}
                    className="wn-btn wn-btn--secondary min-h-[44px] inline-flex items-center justify-center gap-2 disabled:opacity-60"
                  >
                    <UserPlus size={16} aria-hidden="true" />
                    <span>{copy.saveAnother}</span>
                  </button>
                  <button
                    type="button"
                    onClick={finish}
                    disabled={busy}
                    className="wn-btn wn-btn--ghost min-h-[44px] inline-flex items-center justify-center gap-2"
                  >
                    <SkipForward size={16} aria-hidden="true" />
                    <span>
                      {saved.length > 0
                        ? copy.openDashboardCount.replace('{count}', String(saved.length))
                        : copy.skip}
                    </span>
                  </button>
                </div>
              </>
            )}
          </form>
        </motion.div>
      </div>
    </main>
  );
}
