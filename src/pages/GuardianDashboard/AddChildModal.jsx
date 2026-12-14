import { useId, useState } from 'react';
import { CheckCircle2, ChevronDown, Loader2, UserPlus, Link2 } from 'lucide-react';
import Modal from '../../components/shared/Modal';
import api from '../../lib/api';
import { useI18n } from '../../i18n';
import { getFamilyPortalCopy } from '../../i18n/familyPortalLocales';

const AVATARS = ['⭐', '🌙', '🌸', '🚀', '🐱', '🦁', '🐦', '📖', '💚', '👑'];
const AVATAR_IDS = ['star', 'moon', 'flower', 'rocket', 'cat', 'lion', 'bird', 'book', 'heart', 'crown'];

const emptyChild = {
  name: '',
  age: '',
  gender: 'male',
  relationship: 'guardian',
  preferredTrack: 'kids_foundation',
  currentLevel: 'beginner',
  avatarPreset: 'star',
};

export default function AddChildModal({ isOpen, onClose, onChanged, maxChildren = 10 }) {
  const { locale } = useI18n();
  const familyCopy = getFamilyPortalCopy(locale);
  const copy = {
    ...familyCopy.addChild,
    tracks: familyCopy.tracks,
    levels: familyCopy.levels,
    relFather: familyCopy.relationships.father,
    relMother: familyCopy.relationships.mother,
    relGuardian: familyCopy.relationships.guardian,
  };
  const avatarLabels = familyCopy.avatars;
  const nameId = useId();
  const ageId = useId();
  const trackId = useId();
  const levelId = useId();
  const linkId = useId();
  const relId = useId();

  const [child, setChild] = useState(emptyChild);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [showLink, setShowLink] = useState(false);
  const [link, setLink] = useState({ code: '', relationship: 'father' });

  const reset = () => {
    setChild(emptyChild);
    setLink({ code: '', relationship: 'father' });
    setError('');
    setNotice('');
    setShowLink(false);
  };

  const close = (force = false) => {
    if (busy && !force) return;
    reset();
    onClose();
  };

  const update = (key, value) => {
    setChild((current) => ({ ...current, [key]: value }));
    setError('');
    setNotice('');
  };

  const saveChild = async (keepOpen) => {
    const age = Number(child.age);
    if (child.name.trim().length < 2) {
      setError(copy.nameErr);
      return;
    }
    if (!Number.isInteger(age) || age < 4 || age > 17) {
      setError(copy.ageErr);
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    let savedOk = false;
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
      setNotice(`${copy.saved}: ${created?.name || child.name.trim()}`);
      setChild((current) => ({
        ...emptyChild,
        gender: current.gender,
        relationship: current.relationship,
        preferredTrack: current.preferredTrack,
      }));
      savedOk = true;
      if (onChanged) await onChanged(created);
    } catch (err) {
      setError(err?.message || copy.err);
    } finally {
      setBusy(false);
      if (savedOk && !keepOpen) close(true);
    }
  };

  const submitLink = async (event) => {
    event.preventDefault();
    if (busy) return;
    if (!link.code.trim()) {
      setError(copy.linkErr);
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api.post('/api/guardian/link-child', {
        studentCode: link.code.trim(),
        relationship: link.relationship,
      }, { auth: true });
      if (onChanged) await onChanged(null);
      close();
    } catch (err) {
      setError(err?.message || copy.linkErr);
    } finally {
      setBusy(false);
    }
  };

  const fieldClass = 'mt-1.5 block w-full min-h-[44px] rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface)] px-3.5 py-2.5 text-sm text-[var(--wn-text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--wn-focus)]';
  const labelClass = 'block text-xs font-bold text-[var(--wn-text-primary)]';

  return (
    <Modal
      isOpen={isOpen}
      onClose={close}
      title={copy.title}
      disableClose={busy}
      maxWidth="520px"
    >
      <p className="mb-4 text-sm leading-6 text-[var(--wn-text-secondary)]">{copy.desc}</p>

      {notice && (
        <div className="mb-4 flex items-start gap-2 rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] p-3 text-sm text-[var(--wn-heading)]" role="status">
          <CheckCircle2 size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>{notice}</span>
        </div>
      )}
      {error && <div className="wn-public-error mb-4" role="alert">{error}</div>}

      <form className="grid gap-4" onSubmit={(event) => { event.preventDefault(); saveChild(false); }}>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label htmlFor={nameId} className={labelClass}>{copy.name}</label>
            <input id={nameId} className={fieldClass} value={child.name} onChange={(event) => update('name', event.target.value)} placeholder={copy.namePh} maxLength={100} required />
          </div>
          <div>
            <label htmlFor={ageId} className={labelClass}>{copy.age}</label>
            <input id={ageId} className={fieldClass} type="number" min={4} max={17} inputMode="numeric" value={child.age} onChange={(event) => update('age', event.target.value)} required />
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
                  className={`min-h-[44px] rounded-xl border px-2 text-sm font-bold transition ${child.gender === value ? 'border-[var(--wn-emerald)] bg-[var(--wn-emerald-soft)] text-[var(--wn-heading)]' : 'border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-secondary)]'}`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label htmlFor={trackId} className={labelClass}>{copy.track}</label>
            <select id={trackId} className={fieldClass} value={child.preferredTrack} onChange={(event) => update('preferredTrack', event.target.value)}>
              {Object.entries(copy.tracks).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor={levelId} className={labelClass}>{copy.level}</label>
            <select id={levelId} className={fieldClass} value={child.currentLevel} onChange={(event) => update('currentLevel', event.target.value)}>
              {Object.entries(copy.levels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </div>
          <div className="sm:col-span-2">
            <label htmlFor={`${relId}-child`} className={labelClass}>{copy.relationship}</label>
            <select
              id={`${relId}-child`}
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
            {AVATAR_IDS.map((id, index) => (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={child.avatarPreset === id}
                  aria-label={avatarLabels[id] || id}
                  onClick={() => update('avatarPreset', id)}
                  className={`flex h-11 items-center justify-center rounded-xl border text-xl transition ${child.avatarPreset === id ? 'border-[var(--wn-emerald)] bg-[var(--wn-emerald-soft)]' : 'border-[var(--wn-border)] bg-[var(--wn-surface)]'}`}
                >
                  {AVATARS[index]}
                </button>
              ))}
          </div>
        </fieldset>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button type="submit" disabled={busy} className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--wn-emerald)] px-4 text-sm font-bold text-[var(--wn-text-inverse)] disabled:opacity-50">
            {busy ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <UserPlus size={16} aria-hidden="true" />}
            <span>{busy ? copy.saving : copy.save}</span>
          </button>
          <button type="button" disabled={busy} onClick={() => saveChild(true)} className="min-h-[44px] rounded-xl border border-[var(--wn-border)] px-4 text-sm font-bold text-[var(--wn-text-primary)] disabled:opacity-50">
            {copy.saveAnother}
          </button>
        </div>
        <p className="text-[11px] leading-5 text-[var(--wn-text-tertiary)]">{copy.limit.replace('{max}', String(maxChildren || 10))}</p>
      </form>

      <div className="mt-5 border-t border-[var(--wn-border)] pt-4">
        <button
          type="button"
          onClick={() => { setShowLink((v) => !v); setError(''); }}
          aria-expanded={showLink}
          className="flex min-h-[44px] w-full items-center justify-between gap-2 text-start text-xs font-bold text-[var(--wn-text-secondary)]"
        >
          <span className="inline-flex items-center gap-2"><Link2 size={14} aria-hidden="true" />{copy.linkToggle}</span>
          <ChevronDown size={16} className={showLink ? 'rotate-180 transition' : 'transition'} aria-hidden="true" />
        </button>

        {showLink && (
          <form onSubmit={submitLink} className="mt-3 grid gap-3">
            <p className="text-xs leading-6 text-[var(--wn-text-secondary)]">{copy.linkDesc}</p>
            <div>
              <label htmlFor={linkId} className={labelClass}>{copy.linkCode}</label>
              <input
                id={linkId}
                dir="ltr"
                className={fieldClass}
                placeholder="WN-7F3A91C2"
                value={link.code}
                onChange={(event) => { setLink((current) => ({ ...current, code: event.target.value.toUpperCase() })); setError(''); }}
              />
            </div>
            <div>
              <label htmlFor={relId} className={labelClass}>{copy.relationship}</label>
              <select id={relId} className={fieldClass} value={link.relationship} onChange={(event) => setLink((current) => ({ ...current, relationship: event.target.value }))}>
                <option value="father">{copy.relFather}</option>
                <option value="mother">{copy.relMother}</option>
                <option value="guardian">{copy.relGuardian}</option>
              </select>
            </div>
            <button type="submit" disabled={busy} className="min-h-[44px] rounded-xl border border-[var(--wn-border-mint)] bg-[var(--wn-emerald-soft)] px-4 text-sm font-bold text-[var(--wn-heading)] disabled:opacity-50">
              {busy ? copy.linking : copy.linkSubmit}
            </button>
          </form>
        )}
      </div>
    </Modal>
  );
}
