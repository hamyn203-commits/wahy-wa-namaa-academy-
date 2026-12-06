import React, { useCallback, useEffect, useState } from 'react';
import { AppState, Platform, StyleSheet, View } from 'react-native';
import { Redirect, Tabs } from 'expo-router';
import { BookOpenCheck, CalendarClock, Home, LayoutGrid, MessageCircle, Users } from 'lucide-react-native';
import { useAuth } from '../../src/context/AuthContext';
import { useTheme } from '../../src/context/ThemeContext';
import { useI18n } from '../../src/i18n/I18nProvider';
import { api } from '../../src/lib/api';
import { TeacherApprovalGate } from '../../src/components/TeacherApprovalGate';
import { colors, fonts, radius, shadows } from '../../src/theme/tokens';

function TabIconWrap({ focused, children }: { focused: boolean; children: React.ReactNode }) {
  return (
    <View style={[styles.iconPill, focused && styles.iconPillActive]}>
      {children}
    </View>
  );
}

export default function TeacherTabsLayout() {
  const { isAuthenticated, isApprovedTeacher, loading } = useAuth();
  const { palette } = useTheme();
  const { t } = useI18n();
  const [unreadChatCount, setUnreadChatCount] = useState(0);

  const refreshUnread = useCallback(async () => {
    if (!isAuthenticated || !isApprovedTeacher) return;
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
    const timer = setInterval(() => void refreshUnread(), 12000);
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void refreshUnread();
    });
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, [isAuthenticated, isApprovedTeacher, refreshUnread]);

  if (!loading && !isAuthenticated) {
    return <Redirect href="/(auth)/login" />;
  }

  if (!loading && isAuthenticated && !isApprovedTeacher) {
    return <TeacherApprovalGate />;
  }

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: palette.emerald,
        tabBarInactiveTintColor: palette.textTertiary,
        tabBarStyle: {
          backgroundColor: palette.surface,
          borderTopWidth: 1,
          borderTopColor: palette.border,
          height: Platform.OS === 'ios' ? 84 : 70,
          paddingBottom: Platform.OS === 'ios' ? 22 : 10,
          paddingTop: 8,
          ...shadows.tabBar,
        },
        tabBarLabelStyle: {
          fontSize: 11,
          fontFamily: fonts.bold,
          marginTop: 2,
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: t.tabs.home,
          tabBarIcon: ({ color, focused }) => (
            <TabIconWrap focused={focused}>
              <Home size={20} color={color} strokeWidth={focused ? 2.4 : 2} />
            </TabIconWrap>
          ),
        }}
      />
      <Tabs.Screen
        name="sessions"
        options={{
          title: t.tabs.sessions,
          tabBarIcon: ({ color, focused }) => (
            <TabIconWrap focused={focused}>
              <CalendarClock size={20} color={color} strokeWidth={focused ? 2.4 : 2} />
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
            <TabIconWrap focused={focused}>
              <MessageCircle size={20} color={color} strokeWidth={focused ? 2.4 : 2} />
            </TabIconWrap>
          ),
        }}
      />
      <Tabs.Screen
        name="students"
        options={{
          title: t.tabs.students,
          tabBarIcon: ({ color, focused }) => (
            <TabIconWrap focused={focused}>
              <Users size={20} color={color} strokeWidth={focused ? 2.4 : 2} />
            </TabIconWrap>
          ),
        }}
      />
      <Tabs.Screen
        name="homework"
        options={{
          title: t.tabs.homework,
          tabBarIcon: ({ color, focused }) => (
            <TabIconWrap focused={focused}>
              <BookOpenCheck size={20} color={color} strokeWidth={focused ? 2.4 : 2} />
            </TabIconWrap>
          ),
        }}
      />
      <Tabs.Screen
        name="more"
        options={{
          title: t.tabs.more,
          tabBarIcon: ({ color, focused }) => (
            <TabIconWrap focused={focused}>
              <LayoutGrid size={20} color={color} strokeWidth={focused ? 2.4 : 2} />
            </TabIconWrap>
          ),
        }}
      />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  iconPill: {
    width: 44,
    height: 30,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconPillActive: {
    backgroundColor: colors.emeraldSoft,
  },
});
