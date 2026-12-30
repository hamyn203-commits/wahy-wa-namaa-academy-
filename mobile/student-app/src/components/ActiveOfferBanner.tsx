import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { ArrowLeft, ArrowRight, Gift, Sparkles } from 'lucide-react-native';
import { useI18n } from '../i18n/I18nProvider';
import { api } from '../lib/api';
import { colors, fonts, radius, shadows, spacing } from '../theme/tokens';

interface ActiveMobileOffer {
  _id: string;
  slug: string;
  badgeAr?: string;
  badgeEn?: string;
  titleAr: string;
  titleEn?: string;
  discountLabelAr?: string;
  discountLabelEn?: string;
  ctaLabelAr?: string;
  ctaLabelEn?: string;
  recommendedPlanKey?: string;
  promoCode?: string;
  endsAt?: string | null;
}

interface ActiveOfferBannerProps {
  /** 'guest' routes into Free Trial tab; 'home' routes into Plans (or Free Trial) */
  mode?: 'guest' | 'home';
}

export function ActiveOfferBanner({ mode = 'guest' }: ActiveOfferBannerProps) {
  const router = useRouter();
  const { locale, isRTL } = useI18n();
  const ar = locale === 'ar';
  const align = isRTL ? 'right' : 'left';
  const rowDir = isRTL ? 'row-reverse' : 'row';
  const ArrowIcon = isRTL ? ArrowLeft : ArrowRight;

  const [offer, setOffer] = useState<ActiveMobileOffer | null>(null);

  useEffect(() => {
    let ignore = false;
    api
      .get<{ mobileSpotlight?: ActiveMobileOffer | null }>('/api/offers/active')
      .then((res) => {
        if (ignore) return;
        const item = res?.mobileSpotlight || null;
        if (item?.slug) {
          setOffer(item);
          void api
            .post(`/api/offers/public/${encodeURIComponent(item.slug)}/track`, { action: 'view' })
            .catch(() => {});
        }
      })
      .catch(() => {
        // Non-blocking: silently omit banner when offline or no active offer
      });
    return () => {
      ignore = true;
    };
  }, []);

  if (!offer) return null;

  const badge = ar ? offer.badgeAr : (offer.badgeEn || offer.badgeAr);
  const title = ar ? offer.titleAr : (offer.titleEn || offer.titleAr);
  const discount = ar ? offer.discountLabelAr : (offer.discountLabelEn || offer.discountLabelAr);
  const cta = ar
    ? (offer.ctaLabelAr || 'استفد من العرض الآن')
    : (offer.ctaLabelEn || 'Claim Offer Now');

  const handlePress = () => {
    void api
      .post(`/api/offers/public/${encodeURIComponent(offer.slug)}/track`, { action: 'cta_click' })
      .catch(() => {});
    if (mode === 'home' && offer.recommendedPlanKey) {
      router.push({
        pathname: '/plans',
        params: { plan: offer.recommendedPlanKey },
      });
      return;
    }
    router.push({
      pathname: '/teachers',
      params: { tab: 'trial' },
    });
  };

  return (
    <Pressable
      onPress={handlePress}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
      accessibilityRole="button"
    >
      <View style={[styles.topRow, { flexDirection: rowDir }]}>
        <View style={[styles.badge, { flexDirection: rowDir }]}>
          <Sparkles size={12} color={colors.emeraldNight} />
          <Text style={styles.badgeText}>
            {badge || (ar ? 'عرض خاص الآن' : 'Limited Offer')}
          </Text>
        </View>
        {offer.promoCode ? (
          <View style={styles.codePill}>
            <Text style={styles.codeText}>{offer.promoCode}</Text>
          </View>
        ) : (
          <Gift size={18} color={colors.goldBright} />
        )}
      </View>

      <Text style={[styles.title, { textAlign: align }]}>{title}</Text>
      {discount ? (
        <Text style={[styles.discount, { textAlign: align }]}>{discount}</Text>
      ) : null}

      <View style={[styles.ctaRow, { flexDirection: rowDir }]}>
        <Text style={styles.ctaText}>{cta}</Text>
        <ArrowIcon size={15} color={colors.emeraldNight} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.emeraldNight,
    borderRadius: radius.xl,
    borderWidth: 1.2,
    borderColor: colors.gold,
    padding: spacing.lg,
    gap: 8,
    ...shadows.elevated,
  },
  pressed: { opacity: 0.92, transform: [{ scale: 0.99 }] },
  topRow: { alignItems: 'center', justifyContent: 'space-between', gap: spacing.xs },
  badge: {
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.goldBright,
    borderRadius: radius.pill,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  badgeText: { fontSize: 11, fontFamily: fonts.extraBold, color: colors.emeraldNight },
  codePill: {
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.goldBright,
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  codeText: { fontSize: 11, fontFamily: fonts.extraBold, color: colors.goldBright },
  title: { fontSize: 16, fontFamily: fonts.extraBold, color: colors.textInverse, lineHeight: 24 },
  discount: { fontSize: 13, fontFamily: fonts.bold, color: colors.goldBright, lineHeight: 20 },
  ctaRow: {
    marginTop: 4,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: colors.goldBright,
    borderRadius: radius.lg,
    paddingVertical: 10,
    paddingHorizontal: 14,
  },
  ctaText: { fontSize: 13, fontFamily: fonts.extraBold, color: colors.emeraldNight },
});
