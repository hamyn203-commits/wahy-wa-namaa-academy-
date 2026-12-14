import React, { useCallback, useEffect, useState } from 'react';
import { AppState, Platform, StyleSheet, View } from 'react-native';
import { Redirect, Tabs } from 'expo-router';
import { Bell, BookOpen, CalendarClock, Home, MessageCircle, User } from 'lucide-react-native';
import { useAuth } from '../../src/context/AuthContext';
import { useI18n } from '../../src/i18n/I18nProvider';
import { api } from '../../src/lib/api';
import { colors, fonts, radius, shadows } from '../../src/theme/tokens';
import { isManagedKidUser } from '../../src/lib/childHelpers';

function TabIconWrap({ focused, children }: { focused: boolean; children: React.ReactNode }) {
  return (
    <View style={[styles.iconPill, focused && styles.iconPillActive]}>
      {children}
    </View>
  );
}

export default function TabsLayout() {
  const { user, isAuthenticated, loading } = useAuth();
  const { t } = useI18n();
  const isManagedKid = isManagedKidUser(user);
  const [unreadChatCount, setUnreadChatCount] = useState(0);

  const refreshUnread = useCallback(async () => {
    if (!isAuthenticated || isManagedKid) return;
    try {
      const res = await api.get<{ totalUnread?: number }>('/api/chat/unread-count', { auth: true });
      setUnreadChatCount(Math.max(0, Number(res?.totalUnread || 0)));
    } catch {
      // Keep last badge count
    }
  }, [isAuthenticated, isManagedKid]);

  useEffect(() => {
    if (!isAuthenticated || isManagedKid) return undefined;
    void refreshUnread();
    const timer = setInterval(() => void refreshUnread(), 12000);
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void refreshUnread();
    });
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, [isAuthenticated, isManagedKid, refreshUnread]);

  if (!loading && !isAuthenticated) {
    return <Redirect href="/(auth)/login" />;
  }

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.emerald,
        tabBarInactiveTintColor: colors.textTertiary,
        tabBarStyle: {
          backgroundColor: colors.white,
          borderTopWidth: 1,
          borderTopColor: colors.borderSoft,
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
          href: isManagedKid ? null : undefined,
          title: t.tabs.messages,
          tabBarBadge: !isManagedKid && unreadChatCount > 0 ? (unreadChatCount > 99 ? '99+' : unreadChatCount) : undefined,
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
        name="homework"
        options={{
          title: t.tabs.homework,
          tabBarIcon: ({ color, focused }) => (
            <TabIconWrap focused={focused}>
              <BookOpen size={20} color={color} strokeWidth={focused ? 2.4 : 2} />
            </TabIconWrap>
          ),
        }}
      />
      <Tabs.Screen
        name="notifications"
        options={{
          title: t.tabs.notifications,
          tabBarIcon: ({ color, focused }) => (
            <TabIconWrap focused={focused}>
              <Bell size={20} color={color} strokeWidth={focused ? 2.4 : 2} />
            </TabIconWrap>
          ),
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: t.tabs.profile,
          tabBarIcon: ({ color, focused }) => (
            <TabIconWrap focused={focused}>
              <User size={20} color={color} strokeWidth={focused ? 2.4 : 2} />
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
