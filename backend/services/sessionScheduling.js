'use strict';

const DEFAULT_TIMEZONE = 'Africa/Cairo';
const DATE_KEY_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const WEEKDAY_MAP = {
  Sunday: 'sunday',
  Monday: 'monday',
  Tuesday: 'tuesday',
  Wednesday: 'wednesday',
  Thursday: 'thursday',
  Friday: 'friday',
  Saturday: 'saturday',
};

function safeTimeZone(value) {
  const candidate = String(value || DEFAULT_TIMEZONE).trim();
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: candidate }).format(new Date());
    return candidate;
  } catch {
    return DEFAULT_TIMEZONE;
  }
}

function zonedParts(date, timeZone) {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: safeTimeZone(timeZone),
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'long',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });

  const map = Object.fromEntries(
    formatter.formatToParts(date)
      .filter((part) => part.type !== 'literal')
      .map((part) => [part.type, part.value]),
  );

  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour: Number(map.hour),
    minute: Number(map.minute),
    second: Number(map.second),
    weekday: WEEKDAY_MAP[map.weekday],
  };
}

function localDateTimeToUtc(localDateTime, timeZone) {
  const match = String(localDateTime || '').match(
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/,
  );
  if (!match) return null;

  const desired = {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
    hour: Number(match[4]),
    minute: Number(match[5]),
    second: Number(match[6] || 0),
  };

  if (
    desired.month < 1 || desired.month > 12
    || desired.day < 1 || desired.day > 31
    || desired.hour < 0 || desired.hour > 23
    || desired.minute < 0 || desired.minute > 59
    || desired.second < 0 || desired.second > 59
  ) {
    return null;
  }

  const targetWallClock = Date.UTC(
    desired.year,
    desired.month - 1,
    desired.day,
    desired.hour,
    desired.minute,
    desired.second,
  );

  let guess = targetWallClock;
  const zone = safeTimeZone(timeZone);

  for (let attempt = 0; attempt < 4; attempt += 1) {
    const parts = zonedParts(new Date(guess), zone);
    const observedWallClock = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second,
    );
    const delta = targetWallClock - observedWallClock;
    if (Math.abs(delta) < 1000) break;
    guess += delta;
  }

  const result = new Date(guess);
  const confirmed = zonedParts(result, zone);
  const matches = (
    confirmed.year === desired.year
    && confirmed.month === desired.month
    && confirmed.day === desired.day
    && confirmed.hour === desired.hour
    && confirmed.minute === desired.minute
  );

  return matches && !Number.isNaN(result.getTime()) ? result : null;
}

function parseRequestedDateTime(value, timeZone) {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }

  const raw = String(value || '').trim();
  if (!raw) return null;

  if (/Z$|[+-]\d{2}:?\d{2}$/.test(raw)) {
    const date = new Date(raw);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  const normalizedLocal = raw.length === 16 ? raw + ':00' : raw;
  const zoned = localDateTimeToUtc(normalizedLocal, timeZone);
  if (zoned) return zoned;

  const fallback = new Date(raw);
  return Number.isNaN(fallback.getTime()) ? null : fallback;
}

function timeToMinutes(value) {
  const match = String(value || '').match(/^([01]\d|2[0-3]):([0-5]\d)$/);
  if (!match) return null;
  return (Number(match[1]) * 60) + Number(match[2]);
}

function addLocalDays(parts, days) {
  const date = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days, 12, 0, 0));
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
  };
}

function localDateString(parts) {
  return [
    String(parts.year).padStart(4, '0'),
    String(parts.month).padStart(2, '0'),
    String(parts.day).padStart(2, '0'),
  ].join('-');
}

function normalizeAvailabilityRules(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const clamp = (val, min, max, fallback) => {
    const num = Number(val);
    if (!Number.isFinite(num)) return fallback;
    return Math.max(min, Math.min(max, Math.round(num)));
  };
  const vac = src.vacationMode && typeof src.vacationMode === 'object' ? src.vacationMode : {};
  const cleanDate = (v) => {
    const s = String(v || '').trim();
    return DATE_KEY_REGEX.test(s) ? s : '';
  };

  return {
    bufferMinutes: clamp(src.bufferMinutes, 0, 60, 0),
    minNoticeHours: clamp(src.minNoticeHours, 0, 72, 0),
    maxDailySessions: clamp(src.maxDailySessions, 0, 20, 0),
    autoAcceptReturning: Boolean(src.autoAcceptReturning),
    vacationMode: {
      enabled: Boolean(vac.enabled),
      from: cleanDate(vac.from),
      to: cleanDate(vac.to),
      reason: String(vac.reason || '').trim().slice(0, 200),
    },
  };
}

function isDateInVacation(localDateKey, vacationMode) {
  if (!vacationMode?.enabled) return false;
  const from = String(vacationMode.from || '').trim();
  const to = String(vacationMode.to || '').trim();
  if (from && localDateKey < from) return false;
  if (to && localDateKey > to) return false;
  return true;
}

function findDateOverride(teacher, localDateKey) {
  const overrides = Array.isArray(teacher?.availabilityOverrides) ? teacher.availabilityOverrides : [];
  return overrides.find((item) => String(item?.date || '').trim() === localDateKey) || null;
}

function resolveDaySlotsForTeacher(teacher, localDateKey, weekday) {
  const rules = normalizeAvailabilityRules(teacher?.availabilityRules);
  if (isDateInVacation(localDateKey, rules.vacationMode)) {
    return { status: 'vacation', slots: [] };
  }

  const override = findDateOverride(teacher, localDateKey);
  if (override) {
    if (override.unavailable) {
      return { status: 'blocked', slots: [], override };
    }
    return {
      status: 'override',
      slots: Array.isArray(override.slots) ? override.slots : [],
      override,
    };
  }

  const availability = Array.isArray(teacher?.availability) ? teacher.availability : [];
  if (!availability.length) {
    return { status: 'unconfigured', slots: [] };
  }

  const day = availability.find((item) => item.day === weekday);
  return {
    status: day ? 'weekly' : 'day_off',
    slots: day?.slots || [],
  };
}

function teacherAvailabilityDecision(
  teacher,
  scheduledAt,
  durationMinutes = 60,
  { now = new Date(), ignoreMinNotice = false } = {},
) {
  const date = scheduledAt instanceof Date ? scheduledAt : new Date(scheduledAt);
  if (Number.isNaN(date.getTime())) {
    return { allowed: false, configured: false, code: 'INVALID_SESSION_TIME' };
  }

  const timeZone = safeTimeZone(teacher?.availabilityTimezone);
  const rules = normalizeAvailabilityRules(teacher?.availabilityRules);
  const parts = zonedParts(date, timeZone);
  const dateKey = localDateString(parts);

  if (isDateInVacation(dateKey, rules.vacationMode)) {
    return {
      allowed: false,
      configured: true,
      timeZone,
      code: 'TEACHER_ON_VACATION',
      vacationUntil: rules.vacationMode.to || null,
    };
  }

  if (!ignoreMinNotice && rules.minNoticeHours > 0) {
    const minStartMs = new Date(now).getTime() + (rules.minNoticeHours * 60 * 60 * 1000);
    if (date.getTime() < minStartMs) {
      return {
        allowed: false,
        configured: true,
        timeZone,
        code: 'BOOKING_MIN_NOTICE',
        minNoticeHours: rules.minNoticeHours,
      };
    }
  }

  const resolved = resolveDaySlotsForTeacher(teacher, dateKey, parts.weekday);
  if (resolved.status === 'blocked') {
    return {
      allowed: false,
      configured: true,
      timeZone,
      code: 'TEACHER_DATE_BLOCKED',
    };
  }

  if (resolved.status === 'unconfigured') {
    return {
      allowed: true,
      configured: false,
      timeZone,
    };
  }

  if (!resolved.slots.length) {
    return {
      allowed: false,
      configured: true,
      timeZone,
      code: 'TEACHER_UNAVAILABLE',
    };
  }

  const start = (parts.hour * 60) + parts.minute;
  const end = start + Math.max(15, Number(durationMinutes || 60));

  const slot = resolved.slots.find((item) => {
    const slotStart = timeToMinutes(item.startTime);
    const slotEnd = timeToMinutes(item.endTime);
    return slotStart != null && slotEnd != null && start >= slotStart && end <= slotEnd;
  });

  return {
    allowed: Boolean(slot),
    configured: true,
    timeZone,
    code: slot ? null : 'TEACHER_UNAVAILABLE',
    matchedSlot: slot || null,
  };
}

function overlaps(startA, durationA, startB, durationB, bufferMinutes = 0) {
  const padMs = Math.max(0, Number(bufferMinutes || 0)) * 60 * 1000;
  const aStart = new Date(startA).getTime();
  const bStart = new Date(startB).getTime();
  const aEnd = aStart + (Math.max(15, Number(durationA || 60)) * 60 * 1000);
  const bEnd = bStart + (Math.max(15, Number(durationB || 60)) * 60 * 1000);
  return aStart < (bEnd + padMs) && (bStart - padMs) < aEnd;
}

/**
 * Checks whether a candidate session overlaps any recurring weekly slot of active GroupCircles
 * assigned to the teacher (even if next week's GroupCircle Session docs aren't materialized yet).
 */
function conflictsWithGroupCircles(circles, scheduledAt, durationMinutes = 60, bufferMinutes = 0, ignoreCircleId = null) {
  const list = Array.isArray(circles) ? circles : [];
  if (!list.length) return null;

  const candidateStart = scheduledAt instanceof Date ? scheduledAt : new Date(scheduledAt);
  if (Number.isNaN(candidateStart.getTime())) return null;

  for (const circle of list) {
    if (!circle || !Array.isArray(circle.schedule) || !circle.schedule.length) continue;
    if (ignoreCircleId && String(circle._id) === String(ignoreCircleId)) continue;
    const tz = safeTimeZone(circle.timezone);
    const parts = zonedParts(candidateStart, tz);
    const localDayStr = localDateString(parts);

    for (const row of circle.schedule) {
      if (String(row?.day || '').trim().toLowerCase() !== parts.weekday) continue;
      const startMin = timeToMinutes(row.startTime);
      const parsedEndMin = timeToMinutes(row.endTime);
      const endMin = parsedEndMin != null
        ? parsedEndMin
        : (startMin != null && Number(row.durationMinutes) > 0
            ? startMin + Number(row.durationMinutes)
            : null);
      if (startMin == null || endMin == null || endMin <= startMin) continue;

      const circleUtc = localDateTimeToUtc(`${localDayStr}T${row.startTime}:00`, tz);
      if (!circleUtc) continue;
      const circleDur = endMin - startMin;
      if (overlaps(candidateStart, durationMinutes, circleUtc, circleDur, bufferMinutes)) {
        return circle;
      }
    }
  }
  return null;
}

function countSessionsOnLocalDate(sessions, localDateKey, timeZone) {
  let count = 0;
  for (const s of sessions || []) {
    if (!s?.scheduledAt) continue;
    const d = new Date(s.scheduledAt);
    if (Number.isNaN(d.getTime())) continue;
    if (localDateString(zonedParts(d, timeZone)) === localDateKey) {
      count += 1;
    }
  }
  return count;
}

function generateTeacherSlotStarts(teacher, {
  days = 14,
  intervalMinutes = 30,
  durationMinutes = 60,
  now = new Date(),
  existingSessions = null,
  groupCircles = null,
} = {}) {
  const availability = Array.isArray(teacher?.availability) ? teacher.availability : [];
  const overrides = Array.isArray(teacher?.availabilityOverrides) ? teacher.availabilityOverrides : [];
  if (!availability.length && !overrides.some((o) => !o?.unavailable && Array.isArray(o?.slots) && o.slots.length)) {
    return [];
  }

  const timeZone = safeTimeZone(teacher?.availabilityTimezone);
  const rules = normalizeAvailabilityRules(teacher?.availabilityRules);
  const minStartMs = new Date(now).getTime() + (rules.minNoticeHours * 60 * 60 * 1000);
  const today = zonedParts(now, timeZone);
  const results = [];

  for (let offset = 0; offset < Math.max(1, Number(days || 14)); offset += 1) {
    const localDay = addLocalDays(today, offset);
    const dateKey = localDateString(localDay);
    const noon = localDateTimeToUtc(dateKey + 'T12:00:00', timeZone);
    if (!noon) continue;
    const weekday = zonedParts(noon, timeZone).weekday;

    const resolved = resolveDaySlotsForTeacher(teacher, dateKey, weekday);
    if (!resolved.slots.length) continue;

    if (
      Array.isArray(existingSessions)
      && rules.maxDailySessions > 0
      && countSessionsOnLocalDate(existingSessions, dateKey, timeZone) >= rules.maxDailySessions
    ) {
      continue;
    }

    for (const slot of resolved.slots) {
      const slotStart = timeToMinutes(slot.startTime);
      const slotEnd = timeToMinutes(slot.endTime);
      if (slotStart == null || slotEnd == null) continue;

      for (
        let minute = slotStart;
        minute + durationMinutes <= slotEnd;
        minute += intervalMinutes
      ) {
        const hours = Math.floor(minute / 60);
        const minutes = minute % 60;
        const local = dateKey
          + 'T'
          + String(hours).padStart(2, '0')
          + ':'
          + String(minutes).padStart(2, '0')
          + ':00';
        const utc = localDateTimeToUtc(local, timeZone);
        if (!utc || utc.getTime() <= now.getTime() || utc.getTime() < minStartMs) continue;

        if (
          Array.isArray(existingSessions)
          && existingSessions.some((s) => overlaps(utc, durationMinutes, s.scheduledAt, s.duration || 60, rules.bufferMinutes))
        ) {
          continue;
        }

        if (
          Array.isArray(groupCircles)
          && conflictsWithGroupCircles(groupCircles, utc, durationMinutes, rules.bufferMinutes)
        ) {
          continue;
        }

        results.push({
          startsAt: utc,
          duration: durationMinutes,
          teacherTimeZone: timeZone,
          teacherLocalDate: dateKey,
          teacherLocalTime: String(hours).padStart(2, '0') + ':' + String(minutes).padStart(2, '0'),
        });
      }
    }
  }

  return results.sort((a, b) => a.startsAt - b.startsAt);
}

/**
 * Picks up to `limit` well-spaced conflict-free alternative slots for 1-tap teacher rescheduling.
 */
function suggestAlternativeSlots(teacher, {
  days = 10,
  durationMinutes = 60,
  now = new Date(),
  minLeadMs = 12 * 60 * 60 * 1000,
  existingSessions = [],
  groupCircles = [],
  limit = 5,
} = {}) {
  const earliestMs = new Date(now).getTime() + Math.max(0, Number(minLeadMs || 0));
  const candidates = generateTeacherSlotStarts(teacher, {
    days,
    intervalMinutes: 30,
    durationMinutes,
    now,
    existingSessions,
    groupCircles,
  }).filter((slot) => slot.startsAt.getTime() >= earliestMs);

  // Spread suggestions across distinct days/times (at least 2h apart) so teacher sees meaningful choices
  const picked = [];
  for (const slot of candidates) {
    if (picked.length >= limit) break;
    const tooClose = picked.some((p) => Math.abs(p.startsAt.getTime() - slot.startsAt.getTime()) < 2 * 60 * 60 * 1000);
    if (!tooClose) picked.push(slot);
  }
  if (picked.length < limit) {
    for (const slot of candidates) {
      if (picked.length >= limit) break;
      if (!picked.some((p) => p.startsAt.getTime() === slot.startsAt.getTime())) {
        picked.push(slot);
      }
    }
  }

  return picked.map((slot) => ({
    startsAt: slot.startsAt.toISOString(),
    duration: slot.duration,
    teacherTimeZone: slot.teacherTimeZone,
    teacherLocalDate: slot.teacherLocalDate,
    teacherLocalTime: slot.teacherLocalTime,
  }));
}

function circleLocalDateKey(circleId, scheduledAt, timeZone) {
  const date = scheduledAt instanceof Date ? scheduledAt : new Date(scheduledAt);
  if (!circleId || Number.isNaN(date.getTime())) return null;
  const parts = zonedParts(date, safeTimeZone(timeZone));
  return `${String(circleId)}:${localDateString(parts)}`;
}

function circleScheduleDecision(circle, scheduledAt, durationMinutes = 60) {
  const date = scheduledAt instanceof Date ? scheduledAt : new Date(scheduledAt);
  if (Number.isNaN(date.getTime())) {
    return { allowed: false, configured: false, code: 'INVALID_SESSION_TIME' };
  }
  const schedule = Array.isArray(circle?.schedule) ? circle.schedule : [];
  const timeZone = safeTimeZone(circle?.timezone);
  if (!schedule.length) {
    return { allowed: true, configured: false, timeZone };
  }
  const parts = zonedParts(date, timeZone);
  const start = (parts.hour * 60) + parts.minute;
  const end = start + Math.max(15, Number(durationMinutes || 60));

  const matchedSlot = schedule.find((row) => {
    if (String(row?.day || '').trim().toLowerCase() !== parts.weekday) return false;
    const slotStart = timeToMinutes(row.startTime);
    const slotEnd = timeToMinutes(row.endTime);
    if (slotStart == null || slotEnd == null) return false;
    // Allow starting within the configured circle slot window (with 15m grace tolerance)
    return start >= (slotStart - 15) && end <= (slotEnd + 15);
  });

  return {
    allowed: Boolean(matchedSlot),
    configured: true,
    timeZone,
    code: matchedSlot ? null : 'CIRCLE_SCHEDULE_MISMATCH',
    matchedSlot: matchedSlot || null,
  };
}

module.exports = {
  DEFAULT_TIMEZONE,
  safeTimeZone,
  zonedParts,
  localDateTimeToUtc,
  localDateString,
  parseRequestedDateTime,
  normalizeAvailabilityRules,
  isDateInVacation,
  resolveDaySlotsForTeacher,
  teacherAvailabilityDecision,
  circleLocalDateKey,
  circleScheduleDecision,
  overlaps,
  conflictsWithGroupCircles,
  countSessionsOnLocalDate,
  generateTeacherSlotStarts,
  suggestAlternativeSlots,
};
