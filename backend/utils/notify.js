const Notification = require('../models/Notification');
const User = require('../models/User');
const Guardian = require('../models/Guardian');
const { isSyntheticAccountEmail } = require('./phone');

async function notifyUser(userId, { type, title, message, data = {}, priority = 'medium', channels }) {
  const user = await User.findById(userId).select('preferences email phone pushToken telegramId');
  const prefs = user?.preferences?.notifications || {};
  const hasRealEmail = Boolean(user?.email && !isSyntheticAccountEmail(user.email));

  const defaultChannels = {
    inApp: { enabled: true },
    email: { enabled: prefs.email !== false && hasRealEmail },
    push: { enabled: prefs.push !== false && !!user?.pushToken },
    telegram: { enabled: !!(prefs.telegram !== false && process.env.TELEGRAM_BOT_TOKEN && user?.telegramId) },
    sms: { enabled: !!(prefs.sms !== false && process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && user?.phone) },
  };

  const resolvedChannels = channels
    ? {
        ...channels,
        ...(channels.email ? { email: { ...channels.email, enabled: Boolean(channels.email.enabled) && hasRealEmail } } : {}),
      }
    : defaultChannels;

  return Notification.createAndSend(userId, {
    type,
    title,
    message,
    data,
    priority,
    channels: resolvedChannels,
  });
}

async function notifyAdmins(payload) {
  const admins = await User.find({
    role: 'admin',
    isActive: { $ne: false },
  }).select('_id');

  return Promise.allSettled(
    admins.map((admin) => notifyUser(admin._id, payload))
  );
}

async function notifyGuardiansForStudent(studentId, payload) {
  if (!studentId) return [];

  const guardians = await Guardian.find({
    isActive: { $ne: false },
    children: {
      $elemMatch: {
        student: studentId,
        'permissions.receiveNotifications': { $ne: false },
      },
    },
  }).select('user');

  return Promise.allSettled(
    guardians.map((guardian) => notifyUser(guardian.user, payload))
  );
}

async function notifyTeacherForSessionRequest(session, teacherUserId) {
  const timezone = String(session?.timezone || 'Africa/Cairo');
  const scheduled = new Date(session.scheduledAt);
  return notifyUser(teacherUserId, {
    type: 'session-request',
    title: { ar: 'طلب حصة جديد', en: 'New session request' },
    message: {
      ar: `طلب حصة ${session.type === 'trial' ? 'تجريبية' : ''} — ${scheduled.toLocaleString('ar-EG', { timeZone: timezone })} (${timezone})`,
      en: `New ${session.type} session — ${scheduled.toLocaleString('en-US', { timeZone: timezone })} (${timezone})`,
    },
    data: {
      session: session._id,
      actionUrl: `/teacher/dashboard?tab=${session.type === 'trial' ? 'trials' : 'sessions'}&session=${session._id}`,
    },
    priority: 'high',
  });
}

function resolveSafeTimeZone(raw) {
  const candidate = String(raw || 'Africa/Cairo').trim() || 'Africa/Cairo';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: candidate });
    return candidate;
  } catch {
    return 'Africa/Cairo';
  }
}

async function loadStudentLean(studentId, fields) {
  if (!studentId) return null;
  try {
    const query = User.findById(studentId);
    const selected = query && typeof query.select === 'function' ? query.select(fields) : query;
    const resolved = selected && typeof selected.lean === 'function' ? selected.lean() : selected;
    return await resolved;
  } catch {
    return null;
  }
}

async function notifySessionAccepted(session, studentId, meetingUrl) {
  const result = await notifyUser(studentId, {
    type: 'session-accepted',
    title: { ar: 'تم قبول الحصة', en: 'Session accepted' },
    message: {
      ar: `تم قبول حصتك. رابط الانضمام: ${meetingUrl || 'سيُرسل لاحقاً'}`,
      en: `Your session was accepted. Join: ${meetingUrl || 'link pending'}`,
    },
    data: {
      session: session._id,
      meetingLink: meetingUrl,
      actionUrl: `/student/dashboard?tab=${session.type === 'trial' ? 'trials' : 'sessions'}&session=${session._id}`,
    },
    priority: 'high',
  });

  const student = await loadStudentLean(studentId, 'name age isManagedChild');
  const studentAge = Number(student?.age);
  const isMinor = Boolean(
    student?.isManagedChild === true
    || (Number.isFinite(studentAge) && studentAge > 0 && studentAge < 18)
  );
  const cleanMeetingUrl = typeof meetingUrl === 'string' ? meetingUrl.trim() : '';
  const guardianMeetingLink = cleanMeetingUrl.startsWith('/live/')
    && isMinor
    && !/[?&]asStudent=/.test(cleanMeetingUrl)
    ? `${cleanMeetingUrl}${cleanMeetingUrl.includes('?') ? '&' : '?'}asStudent=${encodeURIComponent(String(studentId))}`
    : meetingUrl;

  const tz = resolveSafeTimeZone(session?.timezone);
  const scheduledDate = session?.scheduledAt ? new Date(session.scheduledAt) : null;
  const hasValidDate = Boolean(scheduledDate && !Number.isNaN(scheduledDate.getTime()));
  const arTime = hasValidDate ? scheduledDate.toLocaleString('ar-EG', { timeZone: tz }) : '';
  const enTime = hasValidDate ? scheduledDate.toLocaleString('en-US', { timeZone: tz }) : '';
  const studentNameAr = String(student?.name || '').trim() || 'طفلك';
  const studentNameEn = String(student?.name || '').trim() || 'your child';
  const childIdStr = String(studentId);
  const sessionIdStr = String(session._id);

  await notifyGuardiansForStudent(studentId, {
    type: 'session-accepted',
    title: {
      ar: `تم تأكيد موعد حصة ${studentNameAr}`,
      en: `${studentNameEn}'s session is confirmed`,
    },
    message: {
      ar: hasValidDate
        ? `تم تأكيد موعد الحصة${session.type === 'trial' ? ' التجريبية' : ''} لـ ${studentNameAr} بتاريخ ${arTime} (${tz}). يمكنك المتابعة والانضمام من لوحة ولي الأمر.`
        : `تم تأكيد موعد الحصة${session.type === 'trial' ? ' التجريبية' : ''} لـ ${studentNameAr}. يمكنك المتابعة والانضمام من لوحة ولي الأمر.`,
      en: hasValidDate
        ? `The ${session.type === 'trial' ? 'trial ' : ''}session for ${studentNameEn} is confirmed for ${enTime} (${tz}). View and join from the family dashboard.`
        : `The ${session.type === 'trial' ? 'trial ' : ''}session for ${studentNameEn} is confirmed. View and join from the family dashboard.`,
    },
    data: {
      session: session._id,
      meetingLink: guardianMeetingLink,
      actionUrl: `/guardian/dashboard?child=${encodeURIComponent(childIdStr)}`,
      metadata: {
        studentId: childIdStr,
        sessionId: sessionIdStr,
      },
    },
    priority: 'high',
  }).catch(() => []);

  return result;
}

async function notifyCourseEnrollment(userId, course) {
  const title = course.title?.ar || course.title?.en || 'دورة';
  return notifyUser(userId, {
    type: 'course-enrollment',
    title: { ar: 'تم التسجيل في الدورة', en: 'Course enrollment confirmed' },
    message: {
      ar: `سجّلت بنجاح في: ${title}`,
      en: `Enrolled in: ${course.title?.en || title}`,
    },
    data: { course: course._id },
  });
}

async function notifyCertificateIssued(userId, certificate, course) {
  return notifyUser(userId, {
    type: 'certificate-issued',
    title: { ar: 'شهادة جديدة', en: 'Certificate issued' },
    message: {
      ar: `تهانينا! حصلت على شهادة إتمام: ${course?.title?.ar || ''}`,
      en: `Congratulations! Certificate for: ${course?.title?.en || ''}`,
    },
    data: { certificate: certificate._id, course: course?._id },
    priority: 'high',
  });
}

module.exports = {
  notifyUser,
  notifyAdmins,
  notifyTeacherForSessionRequest,
  notifySessionAccepted,
  notifyGuardiansForStudent,
  notifyCourseEnrollment,
  notifyCertificateIssued,
};
