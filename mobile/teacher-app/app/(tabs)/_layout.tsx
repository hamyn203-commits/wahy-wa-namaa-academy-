import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, StyleSheet, View } from 'react-native';
import { Redirect, Tabs } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BookOpenCheck, CalendarClock, Home, LayoutGrid, MessageCircle, Users } from 'lucide-react-native';
import { useAuth } from '../../src/context/AuthContext';
import { useTheme } from '../../src/context/ThemeContext';
import { useI18n } from '../../src/i18n/I18nProvider';
import { api } from '../../src/lib/api';
import { TeacherApprovalGate } from '../../src/components/TeacherApprovalGate';
import { OfflineSyncBanner } from '../../src/components/OfflineSyncBanner';
import { colors, fonts, radius, shadows } from '../../src/theme/tokens';

function TabIconWrap({
  focused,
  activeBg,
  children,
}: {
  focused: boolean;
  activeBg: string;
  children: React.ReactNode;
}) {
  return (
    <View style={[styles.iconPill, focused && { backgroundColor: activeBg }]}>
      {children}
    </View>
  );
}

export default function TeacherTabsLayout() {
  const insets = useSafeAreaInsets();
  const { isAuthenticated, isApprovedTeacher, loading } = useAuth();
  const { palette } = useTheme();
  const { t } = useI18n();
  const [unreadChatCount, setUnreadChatCount] = useState(0);
  const appStateRef = useRef(AppState.currentState);

  const refreshUnread = useCallback(async () => {
    if (!isAuthenticated || !isApprovedTeacher) return;
    if (appStateRef.current !== 'active') return;
    try {
      const res = await api.get<{ totalUnread?: number }>('/api/chat/unread-count', { auth: true });
      setUnreadChatCount(Math.max(0, Number(res?.totalUnread || 0)));
    } catch {
      // Keep last badge count
    }
  }, [isAuthenticated, isApprovedTeacher]);

  useEffect(() => {
    if (!isAuthenticated || !isApprovedTeacher) return undefined;
    void refreshUnread();
    const timer = setInterval(() => void refreshUnread(), 15000);
    const sub = AppState.addEventListener('change', (nextState) => {
      appStateRef.current = nextState;
      if (nextState === 'active') void refreshUnread();
    });
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, [isAuthenticated, isApprovedTeacher, refreshUnread]);

  if (loading) {
    return (
      <View style={[styles.center, { backgroundColor: palette.bg }]}>
        <ActivityIndicator size="large" color={palette.emerald} />
      </View>
    );
  }

  if (!isAuthenticated) {
    return <Redirect href="/(auth)/login" />;
  }

  if (!isApprovedTeacher) {
    return <TeacherApprovalGate />;
  }

  const bottomPad = Math.max(8, insets.bottom);

  return (
    <View style={{ flex: 1 }}>
      <OfflineSyncBanner />
      <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: palette.emerald,
        tabBarInactiveTintColor: palette.textTertiary,
        tabBarStyle: {
          backgroundColor: palette.surface,
          borderTopWidth: 1,
          borderTopColor: palette.border,
          height: 58 + bottomPad,
          paddingBottom: bottomPad,
          paddingTop: 6,
          ...shadows.tabBar,
        },
        tabBarLabelStyle: {
          fontSize: 10,
          fontFamily: fonts.bold,
          marginTop: 1,
        },
        tabBarAllowFontScaling: false,
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: t.tabs.home,
          tabBarIcon: ({ color, focused }) => (
            <TabIconWrap focused={focused} activeBg={palette.emeraldSoft}>
              <Home size={19} color={color} strokeWidth={focused ? 2.4 : 2} />
            </TabIconWrap>
          ),
        }}
      />
      <Tabs.Screen
        name="sessions"
        options={{
          title: t.tabs.sessions,
          tabBarIcon: ({ color, focused }) => (
            <TabIconWrap focused={focused} activeBg={palette.emeraldSoft}>
              <CalendarClock size={19} color={color} strokeWidth={focused ? 2.4 : 2} />
            </TabIconWrap>
          ),
        }}
      />
      <Tabs.Screen
        name="messages"
        options={{
          title: t.tabs.messages,
          tabBarBadge: unreadChatCount > 0 ? (unreadChatCount > 99 ? '99+' : unreadChatCount) : undefined,
          tabBarBadgeStyle: {
            backgroundColor: colors.emerald,
            color: colors.white,
            fontFamily: fonts.bold,
            fontSize: 10,
          },
          tabBarIcon: ({ color, focused }) => (
            <TabIconWrap focused={focused} activeBg={palette.emeraldSoft}>
              <MessageCircle size={19} color={color} strokeWidth={focused ? 2.4 : 2} />
            </TabIconWrap>
          ),
        }}
      />
      <Tabs.Screen
        name="students"
        options={{
          title: t.tabs.students,
          tabBarIcon: ({ color, focused }) => (
            <TabIconWrap focused={focused} activeBg={palette.emeraldSoft}>
              <Users size={19} color={color} strokeWidth={focused ? 2.4 : 2} />
            </TabIconWrap>
          ),
        }}
      />
      <Tabs.Screen
        name="homework"
        options={{
          title: t.tabs.homework,
          tabBarIcon: ({ color, focused }) => (
            <TabIconWrap focused={focused} activeBg={palette.emeraldSoft}>
              <BookOpenCheck size={19} color={color} strokeWidth={focused ? 2.4 : 2} />
            </TabIconWrap>
          ),
        }}
      />
      <Tabs.Screen
        name="more"
        options={{
          title: t.tabs.more,
          tabBarIcon: ({ color, focused }) => (
            <TabIconWrap focused={focused} activeBg={palette.emeraldSoft}>
              <LayoutGrid size={19} color={color} strokeWidth={focused ? 2.4 : 2} />
            </TabIconWrap>
          ),
        }}
      />
    </Tabs>
    </View>
  );
}

const styles = StyleSheet.create({
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconPill: {
    width: 38,
    height: 28,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
