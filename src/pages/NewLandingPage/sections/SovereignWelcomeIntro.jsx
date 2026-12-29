import { useEffect, useState } from 'react';
import WahyNamaaEmblem from '../../../components/WahyNamaaEmblem';
import { useI18n } from '../../../i18n';

const STORAGE_KEY = 'wn_sovereign_welcome_v1';

function shouldPlayWelcomeIntro() {
  if (typeof window === 'undefined') return false;
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('welcome') === '1') return true;
    if (
      params.has('utm_source')
      || params.has('utm_medium')
      || params.has('utm_campaign')
      || params.has('fbclid')
      || params.has('gclid')
      || params.has('ttclid')
      || params.has('audience')
      || params.has('program')
    ) {
      return false;
    }
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) {
      return false;
    }
    if (window.sessionStorage?.getItem(STORAGE_KEY) === '1') {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

const MOTES = [1, 2, 3, 4, 5, 6];

export default function SovereignWelcomeIntro() {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const [phase, setPhase] = useState(() => (shouldPlayWelcomeIntro() ? 'enter' : 'done'));

  useEffect(() => {
    if (phase === 'done') return undefined;
    try {
      window.sessionStorage?.setItem(STORAGE_KEY, '1');
    } catch {
      /* ignore storage access issues */
    }
    const openTimer = window.setTimeout(() => setPhase('parting'), 4050);
    const doneTimer = window.setTimeout(() => setPhase('done'), 5000);
    const onKey = (e) => {
      if (e.key === 'Escape') setPhase('done');
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.clearTimeout(openTimer);
      window.clearTimeout(doneTimer);
      window.removeEventListener('keydown', onKey);
    };
  }, [phase]);

  if (phase === 'done') return null;

  return (
    <div
      className={'wn-intro-stage' + (phase === 'parting' ? ' is-parting' : '')}
      role="dialog"
      aria-label={isAr ? 'ترحيب أكاديمية وَحْيٌ وَنَمَاء' : 'Welcome to Wahy Wa Namaa Academy'}
      onClick={() => setPhase('done')}
    >
      <div className="wn-intro-curtain wn-intro-curtain--start" aria-hidden="true" />
      <div className="wn-intro-curtain wn-intro-curtain--end" aria-hidden="true" />

      {/* Breathing golden ambient aura + floating light motes */}
      <div className="wn-intro-aura" aria-hidden="true" />
      <div className="wn-intro-motes" aria-hidden="true">
        {MOTES.map((idx) => (
          <span key={idx} className={`wn-intro-mote wn-intro-mote--${idx}`} />
        ))}
      </div>

      <div className="wn-intro-center">
        {/* Continuous 3D orbital astrolabe + extruded solid-gold medallion */}
        <div className="wn-intro-emblem-rig" aria-hidden="true">
          <span className="wn-intro-orbit wn-intro-orbit--outer" />
          <span className="wn-intro-orbit wn-intro-orbit--inner" />

          <div className="wn-intro-coin-enter">
            <div className="wn-intro-coin">
              <span className="wn-intro-coin__depth wn-intro-coin__depth--4" />
              <span className="wn-intro-coin__depth wn-intro-coin__depth--3" />
              <span className="wn-intro-coin__depth wn-intro-coin__depth--2" />
              <span className="wn-intro-coin__depth wn-intro-coin__depth--1" />
              <span className="wn-intro-coin__face">
                <WahyNamaaEmblem size={90} variant="light" seal decorative />
                <span className="wn-intro-coin__sheen" />
              </span>
            </div>
          </div>
        </div>

        <p className="wn-intro-greeting">
          {isAr ? 'أهلاً بك في رحاب القرآن' : 'Welcome to the Sanctuary of the Quran'}
        </p>
        <p className="wn-intro-brand">
          {isAr ? 'أكاديمية وَحْيٌ وَنَمَاء · وَحْيٌ يُتلى وأثرٌ ينمو' : 'WAHY WA NAMAA ACADEMY · Rooted in Revelation. Alive in Growth.'}
        </p>
        <span className="wn-intro-bar" aria-hidden="true">
          <span className="wn-intro-bar__fill" />
        </span>
      </div>

      <button
        type="button"
        className="wn-intro-skip"
        onClick={(e) => {
          e.stopPropagation();
          setPhase('done');
        }}
      >
        {isAr ? 'تخطّي الترحيب' : 'Skip'}
      </button>
    </div>
  );
}
