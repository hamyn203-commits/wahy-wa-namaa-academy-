import React, { useEffect, useRef } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { Stack, usePathname, useRouter } from 'expo-router';
import * as Notifications from 'expo-notifications';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { trackMobileAppVisit } from '../src/lib/api';
import {
  useFonts,
  Cairo_400Regular,
  Cairo_500Medium,
  Cairo_600SemiBold,
  Cairo_700Bold,
  Cairo_800ExtraBold,
} from '@expo-google-fonts/cairo';
import { Amiri_400Regular, Amiri_700Bold } from '@expo-google-fonts/amiri';
import { I18nProvider } from '../src/i18n/I18nProvider';
import { AuthProvider } from '../src/context/AuthContext';
import { AppErrorBoundary } from '../src/components/AppErrorBoundary';
import { UpdateGate } from '../src/components/UpdateGate';
import { colors } from '../src/theme/tokens';

function AppScreenTracker() {
  const pathname = usePathname();
  const lastTrackedRef = useRef<string>('');

  useEffect(() => {
    const clean = typeof pathname === 'string' && pathname.trim() ? pathname.trim() : '/';
    if (clean === lastTrackedRef.current) return;
    lastTrackedRef.current = clean;
    void trackMobileAppVisit(clean, { event: 'app_screen' });
  }, [pathname]);

  return null;
}

function PushDeepLinkBridge() {
  const router = useRouter();

  useEffect(() => {
    const sub = Notifications.addNotificationResponseReceivedListener((response) => {
      const data = response.notification.request.content.data as Record<string, unknown> | undefined;
      const meta = data?.metadata as Record<string, unknown> | undefined;
      const convId = String(meta?.conversationId || data?.conversationId || '');
      if (convId) {
        router.push(`/chat/${encodeURIComponent(convId)}` as never);
      }
    });
    return () => sub.remove();
  }, [router]);

  return null;
}

export default function RootLayout() {
  const [fontsLoaded] = useFonts({
    Cairo_400Regular,
    Cairo_500Medium,
    Cairo_600SemiBold,
    Cairo_700Bold,
    Cairo_800ExtraBold,
    Amiri_400Regular,
    Amiri_700Bold,
  });

  if (!fontsLoaded) {
    return (
      <View style={styles.splashHold}>
        <StatusBar style="light" backgroundColor={colors.emeraldDeep} />
        <ActivityIndicator size="large" color={colors.gold} />
      </View>
    );
  }

  return (
    <SafeAreaProvider>
      <AppErrorBoundary>
        <I18nProvider>
          <AuthProvider>
            <StatusBar style="light" backgroundColor={colors.emeraldDeep} />
            <AppScreenTracker />
            <PushDeepLinkBridge />
            <UpdateGate>
              <Stack
                screenOptions={{
                  headerShown: false,
                  contentStyle: { backgroundColor: colors.ivory },
                  animation: 'slide_from_right',
                }}
              >
                <Stack.Screen name="index" />
                <Stack.Screen name="guest" />
                <Stack.Screen name="(auth)" />
                <Stack.Screen name="(tabs)" />
                <Stack.Screen name="chat/[conversationId]" />
                <Stack.Screen name="teachers" />
                <Stack.Screen name="teacher/[id]" />
                <Stack.Screen name="trial-track" />
                <Stack.Screen name="mushaf" />
                <Stack.Screen name="progress" />
                <Stack.Screen name="referrals" />
                <Stack.Screen name="courses" />
                <Stack.Screen name="plans" />
                <Stack.Screen name="manual-payment" />
                <Stack.Screen name="support" />
                <Stack.Screen name="guardian-child" />
                <Stack.Screen name="edit-profile" />
                <Stack.Screen name="games/index" />
                <Stack.Screen name="games/play" />
                <Stack.Screen name="khatmah" />
                <Stack.Screen name="live/[roomId]" options={{ animation: 'fade' }} />
              </Stack>
            </UpdateGate>
          </AuthProvider>
        </I18nProvider>
      </AppErrorBoundary>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  splashHold: {
    flex: 1,
    backgroundColor: colors.emeraldDeep,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
