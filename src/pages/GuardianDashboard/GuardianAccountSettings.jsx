import { useId, useState } from 'react';
import { Bell, CheckCircle2, KeyRound, Loader2, Save, UserCog } from 'lucide-react';
import api from '../../lib/api';
import { useAuth } from '../../hooks/useAuth';
import { useI18n } from '../../i18n';
import { getFamilyPortalCopy } from '../../i18n/familyPortalLocales';

/**
 * Guardian own-account settings panel:
 *  - Update guardian name & phone via `PATCH /api/auth/me`
 *  - Change password via `POST /api/auth/change-password`
 *  - Update notification & report preferences via `PUT /api/guardians/settings`
 */
export default function GuardianAccountSettings() {
  const { user, updateProfile, changePassword } = useAuth();
  const { locale } = useI18n();
  const copy = getFamilyPortalCopy(locale).accountSettings;

  const nameId = useId();
  const phoneId = useId();
  const curPwId = useId();
  const newPwId = useId();
  const cfmPwId = useId();
  const freqId = useId();

  const [name, setName] = useState(user?.name || '');
  const [phone, setPhone] = useState(user?.phone || '');
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileStatus, setProfileStatus] = useState({ type: '', text: '' });

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingPw, setSavingPw] = useState(false);
  const [pwStatus, setPwStatus] = useState({ type: '', text: '' });

  const [emailEnabled, setEmailEnabled] = useState(user?.preferences?.notifications?.email !== false);
  const [pushEnabled, setPushEnabled] = useState(user?.preferences?.notifications?.push !== false);
  const [smsEnabled, setSmsEnabled] = useState(Boolean(user?.preferences?.notifications?.sms));
  const [reportFrequency, setReportFrequency] = useState('weekly');
  const [savingNotif, setSavingNotif] = useState(false);
  const [notifStatus, setNotifStatus] = useState({ type: '', text: '' });

  const fieldClass = 'mt-1 block w-full min-h-[44px] rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface)] px-3.5 py-2 text-sm text-[var(--wn-text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--wn-focus)]';
  const labelClass = 'block text-xs font-bold text-[var(--wn-text-primary)]';

  const handleSaveProfile = async (event) => {
    event.preventDefault();
    if (savingProfile) return;
    setSavingProfile(true);
    setProfileStatus({ type: '', text: '' });
    try {
      const result = await updateProfile({
        name: name.trim(),
        phone: phone.trim(),
      });
      if (result?.success) {
        setProfileStatus({ type: 'ok', text: copy.profileSaved });
      } else {
        setProfileStatus({ type: 'err', text: result?.error || copy.profileErr });
      }
    } catch (err) {
      setProfileStatus({ type: 'err', text: err?.message || copy.profileErr });
    } finally {
      setSavingProfile(false);
    }
  };

  const handleChangePassword = async (event) => {
    event.preventDefault();
    if (savingPw) return;
    setPwStatus({ type: '', text: '' });
    if (newPassword.length < 8) {
      setPwStatus({ type: 'err', text: copy.passwordShort });
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwStatus({ type: 'err', text: copy.passwordMismatch });
      return;
    }
    setSavingPw(true);
    try {
      const result = await changePassword(currentPassword, newPassword);
      if (result?.success) {
        setCurrentPassword('');
        setNewPassword('');
        setConfirmPassword('');
        setPwStatus({ type: 'ok', text: copy.passwordSaved });
      } else {
        setPwStatus({ type: 'err', text: result?.error || copy.profileErr });
      }
    } catch (err) {
      setPwStatus({ type: 'err', text: err?.message || copy.profileErr });
    } finally {
      setSavingPw(false);
    }
  };

  const handleSaveNotif = async (event) => {
    event.preventDefault();
    if (savingNotif) return;
    setSavingNotif(true);
    setNotifStatus({ type: '', text: '' });
    try {
      await api.put('/api/guardians/settings', {
        notificationPreferences: {
          email: { enabled: emailEnabled },
          push: { enabled: pushEnabled },
          sms: { enabled: smsEnabled },
        },
        settings: {
          language: locale,
          reportFrequency,
        },
      }, { auth: true });
      setNotifStatus({ type: 'ok', text: copy.notifSaved });
    } catch (err) {
      setNotifStatus({ type: 'err', text: err?.message || copy.notifErr });
    } finally {
      setSavingNotif(false);
    }
  };

  return (
    <section className="rounded-2xl border border-[var(--wn-border)] bg-[var(--wn-surface)] p-5 space-y-6">
      <div className="flex items-start gap-3">
        <span className="w-10 h-10 rounded-xl bg-[var(--wn-emerald-soft)] text-[var(--wn-badge-emerald-text)] flex items-center justify-center shrink-0">
          <UserCog size={20} aria-hidden="true" />
        </span>
        <div>
          <h3 className="text-base font-extrabold text-[var(--wn-heading)]">{copy.title}</h3>
          <p className="text-xs text-[var(--wn-text-secondary)] mt-0.5 leading-6">{copy.subtitle}</p>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Guardian Profile */}
        <form onSubmit={handleSaveProfile} className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-4 space-y-3">
          <h4 className="text-sm font-bold text-[var(--wn-heading)]">{copy.profileHeading}</h4>
          <div>
            <label htmlFor={nameId} className={labelClass}>{copy.nameLabel}</label>
            <input id={nameId} type="text" value={name} onChange={(e) => setName(e.target.value)} minLength={2} maxLength={100} required className={fieldClass} />
          </div>
          <div>
            <label htmlFor={phoneId} className={labelClass}>{copy.phoneLabel}</label>
            <input id={phoneId} type="tel" dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} required className={fieldClass} />
          </div>
          {profileStatus.text && (
            <p role={profileStatus.type === 'err' ? 'alert' : 'status'} className={`text-xs font-semibold flex items-center gap-1.5 ${profileStatus.type === 'err' ? 'text-[var(--wn-text-danger)]' : 'text-[var(--wn-badge-emerald-text)]'}`}>
              {profileStatus.type === 'ok' ? <CheckCircle2 size={14} aria-hidden="true" /> : null}
              <span>{profileStatus.text}</span>
            </p>
          )}
          <button
            type="submit"
            disabled={savingProfile}
            className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--wn-emerald)] hover:bg-[var(--wn-emerald-hover)] px-4 text-xs font-bold text-[var(--wn-text-inverse)] disabled:opacity-50"
          >
            {savingProfile ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : <Save size={15} aria-hidden="true" />}
            <span>{savingProfile ? copy.savingProfile : copy.saveProfile}</span>
          </button>
        </form>

        {/* Password Change */}
        <form onSubmit={handleChangePassword} className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-4 space-y-3">
          <h4 className="text-sm font-bold text-[var(--wn-heading)] flex items-center gap-1.5">
            <KeyRound size={15} aria-hidden="true" />
            <span>{copy.passwordHeading}</span>
          </h4>
          <div>
            <label htmlFor={curPwId} className={labelClass}>{copy.currentPassword}</label>
            <input id={curPwId} type="password" autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} required className={fieldClass} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor={newPwId} className={labelClass}>{copy.newPassword}</label>
              <input id={newPwId} type="password" autoComplete="new-password" minLength={8} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required className={fieldClass} />
            </div>
            <div>
              <label htmlFor={cfmPwId} className={labelClass}>{copy.confirmPassword}</label>
              <input id={cfmPwId} type="password" autoComplete="new-password" minLength={8} value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} required className={fieldClass} />
            </div>
          </div>
          {pwStatus.text && (
            <p role={pwStatus.type === 'err' ? 'alert' : 'status'} className={`text-xs font-semibold ${pwStatus.type === 'err' ? 'text-[var(--wn-text-danger)]' : 'text-[var(--wn-badge-emerald-text)]'}`}>
              {pwStatus.text}
            </p>
          )}
          <button
            type="submit"
            disabled={savingPw}
            className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-[var(--wn-border-strong)] bg-[var(--wn-surface)] hover:bg-[var(--wn-surface-muted)] px-4 text-xs font-bold text-[var(--wn-heading)] disabled:opacity-50"
          >
            {savingPw ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : <KeyRound size={15} aria-hidden="true" />}
            <span>{savingPw ? copy.changingPassword : copy.changePasswordBtn}</span>
          </button>
        </form>
      </div>

      {/* Notification Preferences */}
      <form onSubmit={handleSaveNotif} className="rounded-xl border border-[var(--wn-border)] bg-[var(--wn-surface-soft)] p-4 space-y-3">
        <h4 className="text-sm font-bold text-[var(--wn-heading)] flex items-center gap-1.5">
          <Bell size={15} aria-hidden="true" />
          <span>{copy.notificationsHeading}</span>
        </h4>
        <div className="grid gap-2.5 sm:grid-cols-3">
          <label className="min-h-[44px] inline-flex items-center gap-2 text-xs font-semibold text-[var(--wn-text-primary)] cursor-pointer">
            <input type="checkbox" checked={emailEnabled} onChange={(e) => setEmailEnabled(e.target.checked)} className="h-4 w-4 rounded accent-[var(--wn-emerald)]" />
            <span>{copy.emailNotif}</span>
          </label>
          <label className="min-h-[44px] inline-flex items-center gap-2 text-xs font-semibold text-[var(--wn-text-primary)] cursor-pointer">
            <input type="checkbox" checked={pushEnabled} onChange={(e) => setPushEnabled(e.target.checked)} className="h-4 w-4 rounded accent-[var(--wn-emerald)]" />
            <span>{copy.pushNotif}</span>
          </label>
          <label className="min-h-[44px] inline-flex items-center gap-2 text-xs font-semibold text-[var(--wn-text-primary)] cursor-pointer">
            <input type="checkbox" checked={smsEnabled} onChange={(e) => setSmsEnabled(e.target.checked)} className="h-4 w-4 rounded accent-[var(--wn-emerald)]" />
            <span>{copy.smsNotif}</span>
          </label>
        </div>
        <div className="max-w-xs">
          <label htmlFor={freqId} className={labelClass}>{copy.reportFreq}</label>
          <select id={freqId} value={reportFrequency} onChange={(e) => setReportFrequency(e.target.value)} className={fieldClass}>
            <option value="daily">{copy.freqDaily}</option>
            <option value="weekly">{copy.freqWeekly}</option>
            <option value="monthly">{copy.freqMonthly}</option>
            <option value="never">{copy.freqNever}</option>
          </select>
        </div>
        {notifStatus.text && (
          <p role={notifStatus.type === 'err' ? 'alert' : 'status'} className={`text-xs font-semibold ${notifStatus.type === 'err' ? 'text-[var(--wn-text-danger)]' : 'text-[var(--wn-badge-emerald-text)]'}`}>
            {notifStatus.text}
          </p>
        )}
        <button
          type="submit"
          disabled={savingNotif}
          className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--wn-emerald)] hover:bg-[var(--wn-emerald-hover)] px-4 text-xs font-bold text-[var(--wn-text-inverse)] disabled:opacity-50"
        >
          {savingNotif ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : <Save size={15} aria-hidden="true" />}
          <span>{savingNotif ? copy.savingNotif : copy.saveNotif}</span>
        </button>
      </form>
    </section>
  );
}
