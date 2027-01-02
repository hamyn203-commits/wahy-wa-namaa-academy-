import React, { useEffect, useRef } from 'react';
import { ActivityIndicator, Linking, StyleSheet, View } from 'react-native';
import { Stack, usePathname, useRouter, useSegments } from 'expo-router';
import * as Notifications from 'expo-notifications';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import {
  useFonts,
  Cairo_400Regular,
  Cairo_500Medium,
  Cairo_600SemiBold,
  Cairo_700Bold,
  Cairo_800ExtraBold,
} from '@expo-google-fonts/cairo';
import { Amiri_400Regular, Amiri_700Bold } from '@expo-google-fonts/amiri';
import { I18nProvider, useI18n } from '../src/i18n/I18nProvider';
import { AuthProvider, useAuth } from '../src/context/AuthContext';
import { ThemeProvider, useTheme } from '../src/context/ThemeContext';
import { parseLiveRoomInviteInput, resolveTeacherNotificationRoute } from '../src/lib/contracts';
import { AppErrorBoundary } from '../src/components/AppErrorBoundary';
import { TeacherApprovalGate } from '../src/components/TeacherApprovalGate';
import { UpdateGate } from '../src/components/UpdateGate';
import { trackMobileAppVisit } from '../src/lib/api';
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

/**
 * Centralized guard protecting ALL routes (tabs + secondary Stack screens)
 * from deep links or notification taps before authentication/approval.
 */
function AuthRouteGuard({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const segments = useSegments();
  const pathname = usePathname();
  const { isAuthenticated, isApprovedTeacher, loading } = useAuth();
  const { palette } = useTheme();
  const inAuthGroup = segments[0] === '(auth)';
  const isIndex = !segments.length || segments[0] === 'index';
  const isTrainingLiveRoom = typeof pathname === 'string' && pathname.startsWith('/live/training_');

  useEffect(() => {
    if (loading) return;
    if (!isAuthenticated && !inAuthGroup && !isIndex && !isTrainingLiveRoom) {
      router.replace('/(auth)/login');
    } else if (isAuthenticated && inAuthGroup) {
      router.replace('/(tabs)');
    }
  }, [loading, isAuthenticated, inAuthGroup, isIndex, isTrainingLiveRoom, router]);

  if (loading && !inAuthGroup && !isIndex) {
    return (
      <View style={[styles.splashHold, { backgroundColor: palette.bg }]}>
        <ActivityIndicator size="large" color={palette.emerald} />
      </View>
    );
  }

  if (!loading && isAuthenticated && !isApprovedTeacher && !inAuthGroup && !isTrainingLiveRoom) {
    return <TeacherApprovalGate />;
  }

  return <>{children}</>;
}

function PushDeepLinkBridge() {
  const router = useRouter();
  const { isAuthenticated, isApprovedTeacher, loading } = useAuth();
  const pendingRouteRef = useRef<string | null>(null);
  const handledColdStartRef = useRef(false);

  const navigateOrQueue = React.useCallback(
    (route: string | null) => {
      if (!route) return;
      const isTrainingRoute = route.startsWith('/live/training_');
      if (loading || (!isTrainingRoute && (!isAuthenticated || !isApprovedTeacher))) {
        pendingRouteRef.current = route;
        return;
      }
      router.push(route as never);
    },
    [isApprovedTeacher, isAuthenticated, loading, router]
  );

  // Flush queued deep-link once teacher auth & approval are ready (or immediately for training rooms)
  useEffect(() => {
    if (loading || !pendingRouteRef.current) return;
    const target = pendingRouteRef.current;
    const isTrainingRoute = target.startsWith('/live/training_');
    if (isTrainingRoute || (isAuthenticated && isApprovedTeacher)) {
      pendingRouteRef.current = null;
      router.push(target as never);
    }
  }, [loading, isAuthenticated, isApprovedTeacher, router]);

  // Handle cold-start notification tap & universal/custom-scheme training invite links once
  useEffect(() => {
    if (handledColdStartRef.current) return;
    handledColdStartRef.current = true;
    void Notifications.getLastNotificationResponseAsync()
      .then((response) => {
        if (!response) return;
        const data = response.notification.request.content.data as Record<string, unknown> | undefined;
        const route = resolveTeacherNotificationRoute({ data });
        navigateOrQueue(route);
      })
      .catch(() => {});

    void Linking.getInitialURL()
      .then((initialUrl) => {
        if (!initialUrl) return;
        const parsed = parseLiveRoomInviteInput(initialUrl);
        if (parsed && parsed.roomId.startsWith('training_') && parsed.invite) {
          navigateOrQueue(
            `/live/${encodeURIComponent(parsed.roomId)}?invite=${encodeURIComponent(parsed.invite)}`
          );
        }
      })
      .catch(() => {});
  }, [navigateOrQueue]);

  // Handle foreground/background notification taps
  useEffect(() => {
    const sub = Notifications.addNotificationResponseReceivedListener((response) => {
      const data = response.notification.request.content.data as Record<string, unknown> | undefined;
      const route = resolveTeacherNotificationRoute({ data });
      navigateOrQueue(route);
    });
    return () => sub.remove();
  }, [navigateOrQueue]);

  // Handle foreground/background custom-scheme or universal training invite links
  useEffect(() => {
    const sub = Linking.addEventListener('url', ({ url }) => {
      const parsed = parseLiveRoomInviteInput(url);
      if (parsed && parsed.roomId.startsWith('training_') && parsed.invite) {
        navigateOrQueue(
          `/live/${encodeURIComponent(parsed.roomId)}?invite=${encodeURIComponent(parsed.invite)}`
        );
      }
    });
    return () => sub.remove();
  }, [navigateOrQueue]);

  return null;
}

function ThemedRootStack() {
  const { palette } = useTheme();
  const { isRTL } = useI18n();

  return (
    <AuthRouteGuard>
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: palette.bg },
          animation: isRTL ? 'slide_from_left' : 'slide_from_right',
        }}
      >
        <Stack.Screen name="index" />
        <Stack.Screen name="(auth)" />
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="chat/[conversationId]" />
        <Stack.Screen name="ai-copilot" />
        <Stack.Screen name="achievement-card" />
        <Stack.Screen name="mushaf-board" />
        <Stack.Screen name="circle-queue" />
        <Stack.Screen name="wallet" />
        <Stack.Screen name="schedule" />
        <Stack.Screen name="updates" />
        <Stack.Screen name="analytics" />
        <Stack.Screen name="reviews" />
        <Stack.Screen name="notifications" />
        <Stack.Screen name="portfolio" />
        <Stack.Screen name="career-cv" />
        <Stack.Screen name="profile" />
        <Stack.Screen name="student/[studentId]" />
        <Stack.Screen name="session-chat/[sessionId]" />
        <Stack.Screen name="live/[roomId]" options={{ animation: 'fade' }} />
      </Stack>
    </AuthRouteGuard>
  );
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    Cairo_400Regular,
    Cairo_500Medium,
    Cairo_600SemiBold,
    Cairo_700Bold,
    Cairo_800ExtraBold,
    Amiri_400Regular,
    Amiri_700Bold,
  });

  if (!fontsLoaded && !fontError) {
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
        <ThemeProvider>
          <I18nProvider>
            <AuthProvider>
              <StatusBar style="light" backgroundColor={colors.emeraldDeep} />
              <AppScreenTracker />
              <PushDeepLinkBridge />
              <UpdateGate>
                <ThemedRootStack />
              </UpdateGate>
            </AuthProvider>
          </I18nProvider>
        </ThemeProvider>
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
