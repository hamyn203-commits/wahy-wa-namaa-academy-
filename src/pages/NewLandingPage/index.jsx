import { useEffect, useReducer, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useI18n } from '../../i18n';
import './approved-homepage.css';
import './homepage-enhancements.css';
import './v3-architectural.css';
import GlobalHeader from '../../components/GlobalHeader';
import GlobalFooter from '../../components/GlobalFooter';
import SEOHead from '../../components/SEOHead';
import { useSEO } from '../../hooks/useSEO';
import { LOCALE_BRAND } from '../../seo/brand';
import './welcome.css';
import './homepage-3d.css';
import { useMarket } from '../../context/MarketProvider';
import { changeLesson, lessonFromSearch, trialHref } from './homeLesson';
import { mergeTrialJourney } from '../../lib/trialJourney';

import SovereignWelcomeIntro from './sections/SovereignWelcomeIntro';
import HomepageMotionController from './HomepageMotionController';
import HeroSection from './sections/HeroSection';
import StudentJourneySection from './sections/StudentJourneySection';
import ProgramsSection from './sections/ProgramsSection';
import TeachersSection from './sections/TeachersSection';
import SanctuaryHighlightsSection from './sections/SanctuaryHighlightsSection';
import ParentsGiftSpotlight from './sections/ParentsGiftSpotlight';
import PricingCalculatorSection from './sections/PricingCalculatorSection';
import MobileAppsSection from './sections/MobileAppsSection';
import FAQHomeSection from './sections/FAQHomeSection';
import CTASection from './sections/CTASection';
import QuietWhatsAppFloat from './sections/QuietWhatsAppFloat';

export default function NewLandingPage() {
  const { locale, t } = useI18n();
  const { createWebPageSchema, createOrganizationSchema } = useSEO();
  const { hash, search } = useLocation();

  const [lesson, dispatch] = useReducer(changeLesson, search, lessonFromSearch);
  const [introReplayKey, setIntroReplayKey] = useState(0);
  const { regionalPricing } = useMarket();
  const trialPath = trialHref(lesson, regionalPricing.countryCode);
  const choose = (type, value) => dispatch({ type, value });

  const handleReplayIntro = () => {
    try {
      window.sessionStorage?.removeItem('wn_sovereign_welcome_v1');
    } catch {
      /* ignore */
    }
    setIntroReplayKey((k) => k + 1);
  };

  useEffect(() => {
    const programMap = { kids: 'foundation', hifz: 'memorization', tajweed: 'tajweed', ijazah: 'ijaza' };
    if (lesson.audience || lesson.program || lesson.learners > 1 || lesson.plan !== 'private') {
      mergeTrialJourney({
        ...(lesson.audience ? { audience: lesson.audience } : {}),
        ...(lesson.program ? { program: programMap[lesson.program] || lesson.program } : {}),
        ...(lesson.learners > 1 ? { learners: lesson.learners } : {}),
        ...(lesson.section ? { section: lesson.section } : {}),
      });
    }
  }, [lesson.audience, lesson.program, lesson.learners, lesson.plan, lesson.section]);

  useEffect(() => {
    if (!hash) return;
    const section = document.getElementById(hash.slice(1));
    section?.scrollIntoView({ block: 'start' });
  }, [hash]);

  const cleanSlogan = String(t.common.slogan || '').replace(/[.۔]+$/, '');
  const pageTitle = LOCALE_BRAND[locale]?.homeTitle || `${t.common.appNameFull || t.common.appName} | ${cleanSlogan}`;
  const pageDesc = t.common.seoDescription || t.hero?.subtitle || '';

  const homeSchemas = [
    createWebPageSchema({
      name: pageTitle,
      description: pageDesc,
      url: '/',
    }),
    ...(typeof createOrganizationSchema === 'function' ? [createOrganizationSchema()] : []),
  ].filter(Boolean);

  return (
    <>
      <SEOHead
        page={{
          title: pageTitle,
          description: pageDesc,
          url: '/',
          type: 'website',
          schema: homeSchemas,
        }}
      />
      <SovereignWelcomeIntro key={introReplayKey} />
      <HomepageMotionController />
      <GlobalHeader trialPath={trialPath} seamlessHero />
      <main className="wn-approved-home" id="main-content" tabIndex={-1}>
        <HeroSection audience={lesson.audience} choose={choose} trialPath={trialPath} onReplayIntro={handleReplayIntro} />
        <StudentJourneySection trialPath={trialPath} />
        <ProgramsSection lesson={lesson} choose={choose} />
        <TeachersSection trialPath={trialPath} audience={lesson.audience} />
        <SanctuaryHighlightsSection trialPath={trialPath} />
        <ParentsGiftSpotlight />
        <PricingCalculatorSection lesson={lesson} choose={choose} />
        <MobileAppsSection />
        <FAQHomeSection />
        <CTASection trialPath={trialPath} />
      </main>
      <QuietWhatsAppFloat />
      <GlobalFooter trialPath={trialPath} />
    </>
  );
}
