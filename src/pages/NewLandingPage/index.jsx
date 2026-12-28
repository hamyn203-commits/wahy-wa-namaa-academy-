import { useI18n } from '../../i18n';
import './approved-homepage.css';
import './homepage-enhancements.css';
import './v3-architectural.css';
import GlobalHeader from '../../components/GlobalHeader';
import GlobalFooter from '../../components/GlobalFooter';
import SEOHead from '../../components/SEOHead';
import { useSEO } from '../../hooks/useSEO';
import { LOCALE_BRAND } from '../../seo/brand';
import HomepageMotionController from './HomepageMotionController';

import HeroSection from './sections/HeroSection';
import StudentJourneySection from './sections/StudentJourneySection';
import ProgramsSection from './sections/ProgramsSection';
import TeachersSection from './sections/TeachersSection';
import PricingCalculatorSection from './sections/PricingCalculatorSection';
import FAQHomeSection from './sections/FAQHomeSection';
import CTASection from './sections/CTASection';

export default function NewLandingPage() {
  const { locale, t } = useI18n();
  const { createWebPageSchema, createOrganizationSchema } = useSEO();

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
      <GlobalHeader />
      <HomepageMotionController />
      <main className="wn-approved-home" id="main-content" tabIndex={-1}>
        <HeroSection />
        <StudentJourneySection />
        <ProgramsSection />
        <TeachersSection />
        <PricingCalculatorSection />
        <FAQHomeSection />
        <CTASection />
      </main>
      <GlobalFooter />
    </>
  );
}
