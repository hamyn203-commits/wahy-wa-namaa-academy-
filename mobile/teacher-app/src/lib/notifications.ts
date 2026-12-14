import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { api } from './api';
import { APP_AUDIENCE } from './config';

export const ANDROID_DEFAULT_CHANNEL_ID = 'academy-default';
export const ANDROID_TEACHER_CHANNEL_ID = 'academy-teacher';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
  }),
});

export async function ensureNotificationChannels(locale: 'ar' | 'en' = 'ar'): Promise<void> {
  if (Platform.OS !== 'android') return;
  const channelConfig = {
    importance: Notifications.AndroidImportance.HIGH,
    vibrationPattern: [0, 250, 250, 250],
    lightColor: '#0F6B4F',
    sound: 'default',
  };
  await Promise.allSettled([
    // Canonical channel ID sent by backend/services/notificationDispatcher.js
    Notifications.setNotificationChannelAsync(ANDROID_DEFAULT_CHANNEL_ID, {
      name: locale === 'ar' ? 'تنبيهات أكاديمية وحي ونماء' : 'Wahy Wa Namaa Alerts',
      ...channelConfig,
    }),
    Notifications.setNotificationChannelAsync(ANDROID_TEACHER_CHANNEL_ID, {
      name: locale === 'ar' ? 'تذكيرات حصص المعلم' : 'Teacher Class Reminders',
      ...channelConfig,
    }),
  ]);
}

export async function registerForPushNotificationsAsync(locale: 'ar' | 'en' = 'ar'): Promise<string | null> {
  if (!Device.isDevice) {
    return null;
  }

  await ensureNotificationChannels(locale);

  const { status: existingStatus } = await Notifications.getPermissionsAsync();
  let finalStatus = existingStatus;
  if (existingStatus !== 'granted') {
    const { status } = await Notifications.requestPermissionsAsync();
    finalStatus = status;
  }

  if (finalStatus !== 'granted') {
    return null;
  }

  const projectId =
    Constants.expoConfig?.extra?.eas?.projectId
    ?? Constants.easConfig?.projectId;

  const tokenResult = projectId
    ? await Notifications.getExpoPushTokenAsync({ projectId })
    : await Notifications.getExpoPushTokenAsync();

  const token = tokenResult?.data;
  if (token) {
    await api.post(
      '/api/notifications/push-token',
      {
        token,
        platform: Platform.OS,
        appAudience: APP_AUDIENCE,
      },
      { auth: true }
    );
  }

  return token || null;
}
