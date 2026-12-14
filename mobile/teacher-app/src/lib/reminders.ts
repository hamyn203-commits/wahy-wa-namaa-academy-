import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { TeacherSession } from '../types/teacher';
import { getSessionTitle } from './formatters';
import { ANDROID_TEACHER_CHANNEL_ID, ensureNotificationChannels } from './notifications';

const REMINDER_KIND = 'teacher_session_reminder';
let syncLock: Promise<void> | null = null;

function formatMinutesArabic(mins: number): string {
  if (mins >= 3 && mins <= 10) return `${mins} دقائق`;
  return `${mins} دقيقة`;
}

/**
 * Cancels only teacher session reminders (or all on explicit logout).
 */
export async function cancelAllTeacherReminders(): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    const existing = await Notifications.getAllScheduledNotificationsAsync();
    await Promise.allSettled(
      existing
        .filter((n) => (n.content.data as Record<string, unknown> | undefined)?.kind === REMINDER_KIND)
        .map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier))
    );
  } catch {
    // Non-blocking
  }
}

/**
 * Schedules offline-capable local alerts 15 minutes and 5 minutes before each upcoming accepted session.
 * Serialized so rapid dashboard refreshes cannot race or duplicate notifications.
 */
export async function syncLocalSessionReminders(
  sessions: TeacherSession[],
  locale: 'ar' | 'en' = 'ar'
): Promise<void> {
  if (Platform.OS === 'web') return;

  const run = async () => {
    try {
      const perms = await Notifications.getPermissionsAsync();
      if (perms.status !== 'granted') return;

      await ensureNotificationChannels(locale);
      await cancelAllTeacherReminders();

      const now = Date.now();
      const upcoming = sessions
        .filter((s) => s.status === 'accepted')
        .map((s) => ({ session: s, startMs: new Date(s.scheduledAt).getTime() }))
        .filter((item) => Number.isFinite(item.startMs) && item.startMs > now + 60 * 1000)
        .sort((a, b) => a.startMs - b.startMs)
        .slice(0, 12);

      for (const { session, startMs } of upcoming) {
        const titleName = getSessionTitle(session, locale);

        for (const minsBefore of [15, 5]) {
          const triggerMs = startMs - minsBefore * 60 * 1000;
          if (triggerMs <= now + 30 * 1000) continue;

          await Notifications.scheduleNotificationAsync({
            content: {
              title:
                locale === 'ar'
                  ? `تذكير بحصة خلال ${formatMinutesArabic(minsBefore)}`
                  : `Session in ${minsBefore} minutes`,
              body:
                locale === 'ar'
                  ? `حصة ${titleName} تبدأ قريباً — استعد لدخول القاعة.`
                  : `Your session with ${titleName} starts soon.`,
              sound: true,
              data: {
                kind: REMINDER_KIND,
                sessionId: session._id,
              },
            },
            trigger: {
              type: Notifications.SchedulableTriggerInputTypes.DATE,
              date: new Date(triggerMs),
              ...(Platform.OS === 'android' ? { channelId: ANDROID_TEACHER_CHANNEL_ID } : {}),
            },
          }).catch(() => {});
        }
      }
    } catch {
      // Non-blocking
    }
  };

  if (syncLock) {
    syncLock = syncLock.then(run, run);
  } else {
    syncLock = run();
  }
  const current = syncLock;
  try {
    await current;
  } finally {
    if (syncLock === current) syncLock = null;
  }
}
