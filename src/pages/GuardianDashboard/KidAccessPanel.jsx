import { useEffect, useId, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Lock,
  QrCode,
  RefreshCw,
  Save,
  ShieldOff,
  Smartphone,
} from 'lucide-react';
import Modal from '../../components/shared/Modal';
import api from '../../lib/api';
import { useI18n } from '../../i18n';
import { getFamilyPortalCopy } from '../../i18n/familyPortalLocales';
import KidLoginCard from './KidLoginCard';

const AVATARS = ['⭐', '🌙', '🌸', '🚀', '🐱', '🦁', '🐦', '📖', '💚', '👑'];
const AVATAR_IDS = ['star', 'moon', 'flower', 'rocket', 'cat', 'lion', 'bird', 'book', 'heart', 'crown'];

function formatWhen(value, locale) {
  if (!value) return '';
  try {
    return new Date(value).toLocaleTimeString(locale || undefined, { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export default function KidAccessPanel({ child, isRTL, locale, onUpdated }) {
  const { locale: activeLocale } = useI18n();
  const familyCopy = getFamilyPortalCopy(activeLocale || locale);
  const copy = {
    ...familyCopy.kidAccess,
    tracks: familyCopy.tracks,
    levels: familyCopy.levels,
  };
  const avatarLabels = familyCopy.avatars;
  const pinId = useId();
  const nameId = useId();
  const ageId = useId();
  const trackId = useId();
  const levelId = useId();

  const [profile, setProfile] = useState({
    name: '',
    age: '',
    gender: 'male',
    preferredTrack: 'memorization',
    currentLevel: 'beginner',
    avatarPreset: '',
  });
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileNotice, setProfileNotice] = useState('');
  const [profileError, setProfileError] = useState('');

  const [pin, setPin] = useState('');
  const [rotateCode, setRotateCode] = useState(false);
  const [accessBusy, setAccessBusy] = useState(false);
  const [accessError, setAccessError] = useState('');
  const [accessNotice, setAccessNotice] = useState('');
  const [access, setAccess] = useState(null);
  const [showRevokeConfirm, setShowRevokeConfirm] = useState(false);

  const studentId = child?.studentId;
  const canManage = child?.canManageChild === true;

  useEffect(() => {
    if (!child) return;
    setProfile({
      name: child.name || '',
      age: child.age ?? '',
      gender: child.gender || 'male',
      preferredTrack: child.preferredTrack || 'memorization',
      currentLevel: child.currentLevel || 'beginner',
      avatarPreset: child.avatarPreset || '',
    });
    setProfileNotice('');
    setProfileError('');
    setAccess(null);
    setAccessNotice('');
    setAccessError('');
    setPin('');
    setRotateCode(false);
  // Reset only when a different child is selected: refreshing the dashboard after
  // saving must not wipe the just-issued PIN/QR from the screen.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [studentId]);

  useEffect(() => {
    if (!studentId || !canManage) return;
    let cancelled = false;
    (async () => {
      try {
        const result = await api.get(`/api/guardian/children/${studentId}/kid-access`, { auth: true });
        if (!cancelled) setAccess(result);
      } catch {
        // A missing access record is not an error: nothing has been issued yet.
      }
    })();
    return () => { cancelled = true; };
  }, [studentId, canManage]);

  if (!child) return null;

  const saveProfile = async (event) => {
    event.preventDefault();
    if (savingProfile) return;
    setSavingProfile(true);
    setProfileError('');
    setProfileNotice('');
    try {
      const result = await api.patch(`/api/guardian/children/${studentId}`, {
        name: profile.name.trim(),
        age: Number(profile.age),
        gender: profile.gender,
        preferredTrack: profile.preferredTrack,
        currentLevel: profile.currentLevel,
        avatarPreset: profile.avatarPreset,
      }, { auth: true });
      setProfileNotice(copy.profileSaved);
      if (onUpdated) await onUpdated(result?.child);
    } catch (err) {
      setProfileError(err?.message || copy.profileErr);
    } finally {
      setSavingProfile(false);
    }
  };

  const generateAccess = async () => {
    if (accessBusy) return;
    setAccessBusy(true);
    setAccessError('');
    setAccessNotice('');
    try {
      const appLocale = String(locale || '').split('-')[0].toLowerCase();
      const result = await api.post(`/api/guardian/children/${studentId}/kid-access`, {
        ...(pin ? { pin } : {}),
        rotateCode,
        createQr: true,
        ...(appLocale ? { locale: appLocale } : {}),
      }, { auth: true });
      setAccess(result);
      setAccessNotice(copy.generatedNotice);
      setPin('');
      setRotateCode(false);
      if (onUpdated) await onUpdated(null);
    } catch (err) {
      setAccessError(err?.message || copy.accessErr);
    } finally {
      setAccessBusy(false);
    }
  };

  const revokeAccess = async () => {
    if (accessBusy) return;
    setAccessBusy(true);
    setAccessError('');
    try {
      await api.delete(`/api/guardian/children/${studentId}/kid-access`, { auth: true });
      setAccess(null);
      setShowRevokeConfirm(false);
      setAccessNotice(copy.revoked);
      if (onUpdated) await onUpdated(null);
    } catch (err) {
      setAccessError(err?.message || copy.accessErr);
    } finally {
      setAccessBusy(false);
    }
  };

  const ensureQrPath = async () => {
    const existing = access?.qrLoginPath || access?.qrLoginUrl;
    const expiresAtMs = access?.qrExpiresAt ? new Date(access.qrExpiresAt).getTime() : 0;
    if (existing && (!expiresAtMs || expiresAtMs > Date.now() + 15000)) {
      return existing;
    }
    const appLocale = String(locale || '').split('-')[0].toLowerCase();
    const result = await api.post(`/api/guardian/children/${studentId}/kid-access`, {
      createQr: true,
      ...(appLocale ? { locale: appLocale } : {}),
    }, { auth: true });
    setAccess(result);
    if (onUpdated) await onUpdated(null);
    return result?.qrLoginPath || result?.qrLoginUrl || '';
  };

  const fieldClass = 'mt-1.5 block w-full min-h-[44px] rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface)] px-3.5 py-2.5 text-sm text-[var(--wn-text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--wn-focus)]';
  const selectClass = 'mt-1.5 block w-full h-11 rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface)] px-3 py-0 text-sm leading-normal text-[var(--wn-text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--wn-focus)]';
  const labelClass = 'block text-xs font-bold text-[var(--wn-text-primary)]';

  return (
    <div className="space-y-5">
      <div className="rounded-2xl border border-[var(--wn-border-mint)] bg-[var(--wn-surface)] p-5">
        <h3 className="text-lg font-bold text-[var(--wn-heading)]">{copy.title}</h3>
        <p className="mt-1 text-xs leading-6 text-[var(--wn-text-secondary)]">{copy.subtitle}</p>
      </div>

      {!canManage ? (
        <div className="rounded-2xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-5 text-sm leading-7 text-[var(--wn-text-secondary)]">
          <Lock size={18} className="mb-2 text-[var(--wn-text-gold)]" aria-hidden="true" />
          {copy.selfManaged}
        </div>
      ) : (
        <>
          <form onSubmit={saveProfile} className="rounded-2xl border border-[var(--wn-border)] bg-[var(--wn-surface)] p-5">
            <h4 className="mb-3 font-bold text-[var(--wn-heading)]">{copy.profile}</h4>
            {profileNotice && (
              <div className="mb-3 flex items-center gap-2 rounded-xl bg-[var(--wn-emerald-soft)] p-2.5 text-xs font-bold text-[var(--wn-badge-emerald-text)]" role="status">
                <CheckCircle2 size={15} aria-hidden="true" />{profileNotice}
              </div>
            )}
            {profileError && <div className="wn-public-error mb-3" role="alert">{profileError}</div>}
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label htmlFor={nameId} className={labelClass}>{copy.name}</label>
                <input id={nameId} className={fieldClass} value={profile.name} onChange={(event) => setProfile((c) => ({ ...c, name: event.target.value }))} maxLength={100} required />
              </div>
              <div>
                <label htmlFor={ageId} className={labelClass}>{copy.age}</label>
                <input id={ageId} className={fieldClass} type="number" min={4} max={17} value={profile.age} onChange={(event) => setProfile((c) => ({ ...c, age: event.target.value }))} required />
              </div>
              <div>
                <span className={labelClass}>{copy.gender}</span>
                <div className="mt-1.5 grid grid-cols-2 gap-2" role="group" aria-label={copy.gender}>
                  {[['male', copy.male], ['female', copy.female]].map(([value, label]) => (
                    <button key={value} type="button" aria-pressed={profile.gender === value} onClick={() => setProfile((c) => ({ ...c, gender: value }))} className={`min-h-[44px] rounded-xl border text-sm font-bold ${profile.gender === value ? 'border-[var(--wn-emerald)] bg-[var(--wn-emerald-soft)] text-[var(--wn-heading)]' : 'border-[var(--wn-border)] bg-[var(--wn-surface)] text-[var(--wn-text-secondary)]'}`}>
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label htmlFor={trackId} className={labelClass}>{copy.track}</label>
                <select id={trackId} className={selectClass} value={profile.preferredTrack} onChange={(event) => setProfile((c) => ({ ...c, preferredTrack: event.target.value }))}>
                  {Object.entries(copy.tracks).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor={levelId} className={labelClass}>{copy.level}</label>
                <select id={levelId} className={selectClass} value={profile.currentLevel} onChange={(event) => setProfile((c) => ({ ...c, currentLevel: event.target.value }))}>
                  {Object.entries(copy.levels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </div>
            </div>
            <fieldset className="mt-4">
              <legend className={labelClass}>{copy.avatar}</legend>
              <div className="mt-2 grid grid-cols-5 gap-2 sm:grid-cols-10" role="radiogroup" aria-label={copy.avatar}>
                {AVATAR_IDS.map((id, index) => (
                    <button
                      key={id}
                      type="button"
                      role="radio"
                      aria-checked={profile.avatarPreset === id}
                      aria-label={avatarLabels[id] || id}
                      onClick={() => setProfile((c) => ({ ...c, avatarPreset: id }))}
                      className={`flex h-11 items-center justify-center rounded-xl border text-xl ${profile.avatarPreset === id ? 'border-[var(--wn-emerald)] bg-[var(--wn-emerald-soft)]' : 'border-[var(--wn-border)] bg-[var(--wn-surface)]'}`}
                    >
                      {AVATARS[index]}
                    </button>
                  ))}
              </div>
            </fieldset>
            <button type="submit" disabled={savingProfile} className="mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[var(--wn-emerald)] px-5 text-sm font-bold text-[var(--wn-text-inverse)] disabled:opacity-50">
              {savingProfile ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Save size={16} aria-hidden="true" />}
              {savingProfile ? copy.savingProfile : copy.saveProfile}
            </button>
          </form>

          <section className="rounded-2xl border border-[var(--wn-border-mint)] bg-[var(--wn-surface)] p-5">
            <div className="flex items-start gap-3">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[var(--wn-emerald-soft)] text-[var(--wn-badge-emerald-text)]">
                <Smartphone size={22} aria-hidden="true" />
              </span>
              <div>
                <h4 className="font-bold text-[var(--wn-heading)]">{copy.kidAccess}</h4>
                <p className="mt-1 text-xs leading-6 text-[var(--wn-text-secondary)]">{copy.kidAccessDesc}</p>
              </div>
            </div>

            {access?.pinLockedUntil && (
              <p className="mt-3 rounded-xl border border-[var(--wn-border-strong)] bg-[var(--wn-gold-soft)] p-2.5 text-xs font-bold text-[var(--wn-text-gold)]">
                {copy.locked.replace('{when}', formatWhen(access.pinLockedUntil, locale))}
              </p>
            )}
            {accessNotice && (
              <div className="mt-3 flex items-center gap-2 rounded-xl bg-[var(--wn-emerald-soft)] p-2.5 text-xs font-bold text-[var(--wn-badge-emerald-text)]" role="status">
                <CheckCircle2 size={15} aria-hidden="true" />{accessNotice}
              </div>
            )}
            {accessError && <div className="wn-public-error mt-3" role="alert">{accessError}</div>}

            <KidLoginCard
              child={child}
              loginCode={access?.childLoginCode || child.childLoginCode || ''}
              newPin={access?.pin || ''}
              qrLoginPath={access?.qrLoginPath || access?.qrLoginUrl || ''}
              qrDataUrl={access?.qrDataUrl || ''}
              isRTL={isRTL}
              locale={locale}
              onEnsureQrPath={ensureQrPath}
            />

            {access?.qrDataUrl && (
              <div className="mt-4 flex flex-col items-center gap-2 rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface)] p-4 text-center">
                <QrCode size={18} className="text-[var(--wn-badge-emerald-text)]" aria-hidden="true" />
                <strong className="text-sm text-[var(--wn-heading)]">{copy.qrTitle}</strong>
                <img src={access.qrDataUrl} alt={copy.qrTitle} width={220} height={220} className="rounded-lg bg-[var(--wn-white)] p-1" />
                <p className="text-[11px] leading-5 text-[var(--wn-text-secondary)]">{copy.qrDesc}</p>
              </div>
            )}

            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor={pinId} className={labelClass}>{copy.pinLabel}</label>
                <input
                  id={pinId}
                  className={fieldClass}
                  dir="ltr"
                  inputMode="numeric"
                  autoComplete="new-password"
                  placeholder={copy.pinPlaceholder}
                  value={pin}
                  maxLength={6}
                  onChange={(event) => setPin(event.target.value.replace(/\D/g, '').slice(0, 6))}
                />
              </div>
              <label className="mt-6 flex min-h-[44px] items-center gap-2 text-xs font-bold text-[var(--wn-text-secondary)]">
                <input type="checkbox" checked={rotateCode} onChange={(event) => setRotateCode(event.target.checked)} className="h-4 w-4" />
                {copy.rotate}
              </label>
            </div>

            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" onClick={generateAccess} disabled={accessBusy} className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[var(--wn-emerald)] px-4 text-sm font-bold text-[var(--wn-text-inverse)] disabled:opacity-50">
                {accessBusy ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <RefreshCw size={16} aria-hidden="true" />}
                {accessBusy ? copy.generating : copy.generate}
              </button>
              {(access?.childLoginCode || child.hasKidAccess) && (
                <button type="button" onClick={() => setShowRevokeConfirm(true)} disabled={accessBusy} className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[var(--wn-danger)]/35 px-4 text-sm font-bold text-[var(--wn-text-danger)] disabled:opacity-50">
                  <ShieldOff size={16} aria-hidden="true" />
                  {accessBusy ? copy.revoking : copy.revoke}
                </button>
              )}
            </div>
          </section>

          <Modal
            isOpen={showRevokeConfirm}
            onClose={() => { if (!accessBusy) setShowRevokeConfirm(false); }}
            title={copy.revokeConfirmTitle}
            disableClose={accessBusy}
            maxWidth="440px"
          >
            <div className="space-y-4">
              <div className="flex items-start gap-2.5 rounded-xl border border-[var(--wn-danger)]/30 bg-[var(--wn-danger-soft)] p-3 text-xs leading-6 text-[var(--wn-text-danger)]">
                <AlertTriangle size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
                <p>{copy.revokeConfirmDesc}</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={revokeAccess}
                  disabled={accessBusy}
                  className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--wn-danger)] px-4 text-sm font-bold text-[var(--wn-text-inverse)] disabled:opacity-50"
                >
                  {accessBusy ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <ShieldOff size={16} aria-hidden="true" />}
                  <span>{accessBusy ? copy.revoking : copy.revokeConfirmBtn}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowRevokeConfirm(false)}
                  disabled={accessBusy}
                  className="min-h-[44px] rounded-xl border border-[var(--wn-border)] px-4 text-sm font-semibold text-[var(--wn-text-secondary)]"
                >
                  {copy.revokeCancelBtn}
                </button>
              </div>
            </div>
          </Modal>
        </>
      )}
    </div>
  );
}
