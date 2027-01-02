'use strict';

const crypto = require('crypto');
const { cleanPhoneNumber, resolveSiteUrl, sendRawWhatsAppMessage } = require('./whatsapp');
const { sendEmail } = require('./notificationDispatcher');
const { isSyntheticAccountEmail } = require('../utils/phone');

const ARABIC_TRANSLIT = Object.freeze({
  'ا': 'a', 'أ': 'a', 'إ': 'e', 'آ': 'a', 'ى': 'a', 'ة': 'a',
  'ب': 'b', 'ت': 't', 'ث': 'th', 'ج': 'g', 'ح': 'h', 'خ': 'kh',
  'د': 'd', 'ذ': 'z', 'ر': 'r', 'ز': 'z', 'س': 's', 'ش': 'sh',
  'ص': 's', 'ض': 'd', 'ط': 't', 'ظ': 'z', 'ع': 'a', 'غ': 'gh',
  'ف': 'f', 'ق': 'q', 'ك': 'k', 'ل': 'l', 'م': 'm', 'ن': 'n',
  'ه': 'h', 'و': 'w', 'ؤ': 'w', 'ي': 'y', 'ئ': 'y', 'ء': '',
});

const PASS_UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const PASS_LOWER = 'abcdefghjkmnpqrstuvwxyz';
const PASS_DIGITS = '23456789';

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function normalizeUsername(raw) {
  const input = String(raw || '').trim().toLowerCase();
  if (!input || input.includes('@')) return '';
  const cleaned = input
    .replace(/\s+/g, '.')
    .replace(/[^a-z0-9._-]/g, '')
    .replace(/^[._-]+|[._-]+$/g, '')
    .replace(/[._-]{2,}/g, '.')
    .slice(0, 36);
  return cleaned.length >= 3 ? cleaned : '';
}

function transliterateToSlug(name) {
  const raw = String(name || '').trim().toLowerCase();
  if (!raw) return '';
  let out = '';
  for (const ch of raw) {
    if (/[a-z0-9]/.test(ch)) {
      out += ch;
    } else if (Object.prototype.hasOwnProperty.call(ARABIC_TRANSLIT, ch)) {
      out += ARABIC_TRANSLIT[ch];
    } else if (/[\s._-]/.test(ch)) {
      out += '.';
    }
  }
  const parts = out
    .split('.')
    .map((p) => p.replace(/[^a-z0-9]/g, ''))
    .filter(Boolean)
    .slice(0, 2);
  return parts.join('.').slice(0, 26);
}

function suggestUsernameBase(fullName = '', phone = '') {
  const slug = transliterateToSlug(fullName);
  const phoneTail = String(phone || '').replace(/\D/g, '').slice(-3);
  if (slug && slug.length >= 3) {
    return normalizeUsername(phoneTail ? `${slug}.${phoneTail}` : slug) || 'wn.teacher';
  }
  if (phoneTail) {
    return `wn.teacher.${phoneTail}`;
  }
  return `wn.teacher.${crypto.randomInt(100, 999)}`;
}

async function resolveUniqueUsername(UserModel, { desiredUsername = '', fullName = '', phone = '', excludeUserId = null } = {}) {
  const explicit = normalizeUsername(desiredUsername);
  const base = explicit || suggestUsernameBase(fullName, phone);
  if (!base) return '';

  const canQuery = Boolean(UserModel && typeof UserModel.findOne === 'function');
  if (!canQuery) return base;

  const isTaken = async (candidate) => {
    const query = { username: candidate };
    if (excludeUserId) query._id = { $ne: excludeUserId };
    try {
      const existing = await UserModel.findOne(query).select('_id').lean();
      return Boolean(existing);
    } catch {
      return false;
    }
  };

  if (!(await isTaken(base))) return base;

  // If the admin explicitly typed a username that is already taken, signal conflict.
  if (explicit) {
    const err = new Error('اسم المستخدم مسجل مسبقاً، يرجى اختيار اسم مستخدم آخر');
    err.status = 409;
    err.code = 'USERNAME_TAKEN';
    throw err;
  }

  for (let i = 0; i < 8; i += 1) {
    const suffix = crypto.randomInt(10, 999);
    const candidate = `${base.slice(0, 30)}.${suffix}`;
    if (!(await isTaken(candidate))) return candidate;
  }

  return `${base.slice(0, 24)}.${crypto.randomBytes(2).toString('hex')}`;
}

function pickChar(alphabet) {
  return alphabet[crypto.randomInt(0, alphabet.length)];
}

/**
 * Generates a strong yet human-readable 11-character temporary password
 * (e.g. `Wn-4829-Km7`) that avoids ambiguous characters (0/O/o/1/l/I)
 * so teachers can easily type it on mobile phones.
 */
function generateReadablePassword() {
  const digits = Array.from({ length: 4 }, () => pickChar(PASS_DIGITS)).join('');
  const tail = `${pickChar(PASS_UPPER)}${pickChar(PASS_LOWER)}${pickChar(PASS_DIGITS)}`;
  return `Wn-${digits}-${tail}`;
}

function buildTeacherCredentialsPayload({
  teacherName = 'المعلم الفاضل',
  username = '',
  phone = '',
  email = '',
  password = '',
  isApproved = false,
  isReset = false,
  mustChangePassword = false,
  locale = 'ar',
} = {}) {
  const siteUrl = resolveSiteUrl();
  const safeLocale = locale === 'en' ? 'en' : 'ar';
  const loginUrl = `${siteUrl}/${safeLocale}/teacher/login`;
  const teacherAppUrl = `${siteUrl}/${safeLocale}/apps`;

  const cleanName = String(teacherName || 'المعلم الفاضل').trim();
  const cleanUsername = String(username || '').trim();
  const cleanPhone = String(phone || '').trim();
  const rawEmail = String(email || '').trim().toLowerCase();
  const publicEmail = rawEmail && !isSyntheticAccountEmail(rawEmail) ? rawEmail : '';
  const loginIdentifier = cleanUsername || cleanPhone || publicEmail;

  const heading = isReset
    ? '🔐 *تحديث بيانات الدخول — أكاديمية وَحْيٌ وَنَمَاء*'
    : '🌿 *أهلاً بك في أكاديمية وَحْيٌ وَنَمَاء — بيانات حساب المعلّم*';

  const introLine = isReset
    ? `السلام عليكم ورحمة الله وبركاته، أستاذنا الفاضل *${cleanName}*،\nتم تحديث بيانات دخولك إلى منصة وتطبيق المعلم في أكاديمية وَحْيٌ وَنَمَاء:`
    : `السلام عليكم ورحمة الله وبركاته، أستاذنا الفاضل *${cleanName}*،\nيسعدنا انضمامكم إلى أسرة معلّمي *أكاديمية وَحْيٌ وَنَمَاء* 🤍\nإليكم بيانات الدخول الخاصة بحسابكم:`;

  const credLines = [
    cleanUsername ? `👤 *اسم المستخدم:* \`${cleanUsername}\`` : '',
    cleanPhone ? `📱 *رقم الهاتف (بديل للدخول):* ${cleanPhone}` : '',
    publicEmail ? `📧 *البريد الإلكتروني:* ${publicEmail}` : '',
    password ? `🔑 *كلمة المرور:* \`${password}\`` : '',
  ].filter(Boolean);

  const statusLine = isApproved
    ? '✅ *حالة الحساب:* مفعّل وجاهز لتسجيل الدخول الآن.'
    : '⏳ *حالة الحساب:* جارٍ المراجعة النهائية والتفعيل من الإدارة، وستصلكم رسالة فور جاهزية الدخول.';

  const securityTip = mustChangePassword && password
    ? '🛡️ *ملاحظة أمان:* يُفضّل تغيير كلمة المرور من «الإعدادات» بعد أول تسجيل دخول.'
    : '';

  const whatsappMessage = [
    heading,
    '',
    introLine,
    '',
    ...credLines,
    '',
    statusLine,
    securityTip,
    '',
    `🌐 *رابط الدخول (الموقع):*\n${loginUrl}`,
    `📱 *تطبيق المعلّم (أندرويد وآيفون):*\n${teacherAppUrl}`,
    '',
    'وفقكم الله وبارك في علمكم وعطائكم 🌿.',
  ].filter((line, idx, arr) => !(line === '' && arr[idx - 1] === '')).join('\n').trim();

  const waDigits = cleanPhoneNumber(cleanPhone);
  const whatsappLink = waDigits
    ? `https://wa.me/${waDigits}?text=${encodeURIComponent(whatsappMessage)}`
    : '';

  const emailSubject = isReset
    ? 'تحديث بيانات الدخول لحساب المعلّم — أكاديمية وَحْيٌ وَنَمَاء'
    : 'بيانات دخولك إلى أكاديمية وَحْيٌ وَنَمَاء (حساب المعلّم)';

  const emailText = whatsappMessage.replace(/[*`]/g, '');

  const emailHtml = `
<div dir="rtl" style="font-family: Tahoma, Arial, sans-serif; max-width: 600px; margin: 0 auto; background: #fbf9f4; border: 1px solid #e5dcc8; border-radius: 16px; overflow: hidden; color: #1b2a24;">
  <div style="background: #0f3d2e; color: #ffffff; padding: 24px 28px; text-align: right;">
    <p style="margin: 0 0 6px; font-size: 12px; color: #e2c275; font-weight: bold;">أكاديمية وَحْيٌ وَنَمَاء</p>
    <h2 style="margin: 0; font-size: 20px;">${isReset ? 'تحديث بيانات الدخول لحساب المعلّم' : 'أهلاً بك في أسرة معلّمي وَحْيٌ وَنَمَاء'}</h2>
  </div>
  <div style="padding: 24px 28px; line-height: 1.8; font-size: 14px;">
    <p style="margin-top: 0;">السلام عليكم ورحمة الله وبركاته، أستاذنا الفاضل <strong>${escapeHtml(cleanName)}</strong>،</p>
    <p>${isReset ? 'تم تحديث بيانات دخولك إلى منصة وتطبيق المعلّم:' : 'تم إنشاء حساب المعلّم الخاص بكم بنجاح، وإليكم بيانات الدخول:'}</p>
    <div style="background: #ffffff; border: 1px solid #d9e6df; border-radius: 12px; padding: 16px 18px; margin: 16px 0;">
      ${cleanUsername ? `<p style="margin: 6px 0;"><strong>اسم المستخدم:</strong> <code style="background:#f2f6f4;padding:2px 8px;border-radius:6px;direction:ltr;display:inline-block;">${escapeHtml(cleanUsername)}</code></p>` : ''}
      ${cleanPhone ? `<p style="margin: 6px 0;"><strong>رقم الهاتف (يصلح للدخول أيضاً):</strong> <span dir="ltr">${escapeHtml(cleanPhone)}</span></p>` : ''}
      ${publicEmail ? `<p style="margin: 6px 0;"><strong>البريد الإلكتروني:</strong> <span dir="ltr">${escapeHtml(publicEmail)}</span></p>` : ''}
      ${password ? `<p style="margin: 6px 0;"><strong>كلمة المرور:</strong> <code style="background:#fff7e0;padding:3px 10px;border-radius:6px;font-weight:bold;direction:ltr;display:inline-block;">${escapeHtml(password)}</code></p>` : ''}
    </div>
    <p style="background: ${isApproved ? '#e9f6ef' : '#fef8e7'}; border-radius: 10px; padding: 10px 14px; font-size: 13px;">
      ${isApproved ? '✅ حسابك مفعّل وجاهز لتسجيل الدخول الآن.' : '⏳ حسابك قيد الاعتماد النهائي من الإدارة، وستصلك رسالة فور التفعيل.'}
    </p>
    <div style="margin-top: 18px;">
      <a href="${escapeHtml(loginUrl)}" style="display:inline-block;background:#0f5132;color:#ffffff;text-decoration:none;padding:11px 22px;border-radius:10px;font-weight:bold;margin-left:8px;">تسجيل الدخول الآن</a>
      <a href="${escapeHtml(teacherAppUrl)}" style="display:inline-block;background:#ffffff;color:#0f5132;border:1px solid #0f5132;text-decoration:none;padding:10px 18px;border-radius:10px;font-weight:bold;">تحميل تطبيق المعلّم</a>
    </div>
  </div>
</div>`.trim();

  return {
    credentialsCard: {
      teacherName: cleanName,
      loginIdentifier,
      username: cleanUsername,
      phone: cleanPhone,
      email: publicEmail,
      temporaryPassword: password || '',
      isApproved: Boolean(isApproved),
      mustChangePassword: Boolean(mustChangePassword),
      loginUrl,
      teacherAppUrl,
      whatsappMessage,
      whatsappLink,
    },
    emailSubject,
    emailText,
    emailHtml,
  };
}

async function dispatchTeacherCredentials({
  teacher,
  user,
  password = '',
  channels = { whatsapp: true, email: true },
  isApproved = false,
  isReset = false,
  mustChangePassword = false,
  sendNow = true,
} = {}) {
  const teacherName = teacher?.personalInfo?.fullName || user?.name || 'المعلم الفاضل';
  const username = user?.username || '';
  const phone = teacher?.personalInfo?.whatsapp || teacher?.personalInfo?.phone || user?.whatsappPhone || user?.phone || '';
  const email = user?.email || '';
  const publicEmail = email && !isSyntheticAccountEmail(email) ? email : '';

  const payload = buildTeacherCredentialsPayload({
    teacherName,
    username,
    phone,
    email: publicEmail,
    password,
    isApproved,
    isReset,
    mustChangePassword,
  });

  const delivery = {
    whatsapp: { attempted: false, sent: false, provider: 'skipped', reason: '' },
    email: { attempted: false, sent: false, provider: 'skipped', reason: '' },
    anyAutoSent: false,
    channelsSent: [],
    statusLabel: 'prepared',
  };

  if (sendNow) {
    if (channels?.whatsapp !== false && phone) {
      delivery.whatsapp.attempted = true;
      try {
        const waRes = await sendRawWhatsAppMessage(phone, payload.credentialsCard.whatsappMessage);
        delivery.whatsapp.sent = Boolean(waRes?.success);
        delivery.whatsapp.provider = waRes?.provider || 'unknown';
        delivery.whatsapp.reason = waRes?.reason || '';
        if (delivery.whatsapp.sent) delivery.channelsSent.push('whatsapp');
      } catch (err) {
        delivery.whatsapp.sent = false;
        delivery.whatsapp.provider = 'error';
        delivery.whatsapp.reason = err?.message || 'WhatsApp send failed';
      }
    } else if (channels?.whatsapp !== false && !phone) {
      delivery.whatsapp.reason = 'لا يوجد رقم هاتف/واتساب';
    }

    if (channels?.email !== false && publicEmail) {
      delivery.email.attempted = true;
      try {
        const mailRes = await sendEmail({
          to: publicEmail,
          subject: payload.emailSubject,
          text: payload.emailText,
          html: payload.emailHtml,
        });
        delivery.email.sent = Boolean(mailRes?.sent);
        delivery.email.provider = mailRes?.provider || 'unknown';
        if (delivery.email.sent) delivery.channelsSent.push('email');
      } catch (err) {
        delivery.email.sent = false;
        delivery.email.provider = 'error';
        delivery.email.reason = err?.message || 'Email send failed';
      }
    } else if (channels?.email !== false && !publicEmail) {
      delivery.email.reason = 'لا يوجد بريد إلكتروني';
    }

    delivery.anyAutoSent = delivery.channelsSent.length > 0;
    if (delivery.whatsapp.sent && delivery.email.sent) {
      delivery.statusLabel = 'sent_all';
    } else if (delivery.anyAutoSent) {
      delivery.statusLabel = 'sent_partial';
    } else {
      delivery.statusLabel = 'manual_handoff_ready';
    }
  }

  return {
    credentialsCard: payload.credentialsCard,
    delivery,
  };
}

async function dispatchTeacherApprovalNotice({ teacher, user } = {}) {
  const teacherName = teacher?.personalInfo?.fullName || user?.name || 'المعلم الفاضل';
  const phone = teacher?.personalInfo?.whatsapp || teacher?.personalInfo?.phone || user?.whatsappPhone || user?.phone || '';
  const username = user?.username || '';
  const loginIdentifier = username || phone || (!isSyntheticAccountEmail(user?.email) ? user?.email : '');
  const siteUrl = resolveSiteUrl();
  const loginUrl = `${siteUrl}/ar/teacher/login`;
  const teacherAppUrl = `${siteUrl}/ar/apps`;

  const lines = [
    '✅ *تم اعتماد وتفعيل حسابك في أكاديمية وَحْيٌ وَنَمَاء!*',
    'السلام عليكم ورحمة الله وبركاته،',
    '',
    `مبارك أستاذنا الفاضل *${teacherName}*، تم اعتماد ملفكم بنجاح وحسابكم مفتوح الآن للعمل واستقبال الطلاب.`,
    loginIdentifier ? `👤 *بيانات الدخول (اسم المستخدم / الهاتف):* ${loginIdentifier}` : '',
    '',
    `🌐 *رابط الدخول (الموقع):*\n${loginUrl}`,
    `📱 *تطبيق المعلّم:*\n${teacherAppUrl}`,
    '',
    'نسأل الله لكم التوفيق والبركة 🌿.',
  ].filter(Boolean);

  if (!phone) {
    return { sent: false, reason: 'missing_phone' };
  }
  return sendRawWhatsAppMessage(phone, lines.join('\n'));
}

module.exports = {
  normalizeUsername,
  suggestUsernameBase,
  resolveUniqueUsername,
  generateReadablePassword,
  buildTeacherCredentialsPayload,
  dispatchTeacherCredentials,
  dispatchTeacherApprovalNotice,
};
