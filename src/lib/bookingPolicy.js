/**
 * Shared helper for interpreting Wave 5+ teacher `bookingPolicy` / `availabilityRules`
 * across Student Booking, Teacher Profile, Quick Preview, and Student Dashboard.
 */
export function getBookingPolicySummary(availability, teacher, locale = 'ar') {
  const isAr = String(locale || 'ar').toLowerCase().startsWith('ar');
  const policy = availability?.bookingPolicy || teacher?.availabilityRules || null;
  const vacation = policy?.vacationMode || {};
  const onVacation = Boolean(vacation.enabled);
  const vacationFrom = String(vacation.from || '').trim();
  const vacationTo = String(vacation.to || '').trim();
  const vacationReason = String(vacation.reason || '').trim();
  const minNoticeHours = Number(policy?.minNoticeHours || 0);
  const maxDailySessions = Number(policy?.maxDailySessions || 0);
  const bufferMinutes = Number(policy?.bufferMinutes || 0);
  const autoAcceptReturning = Boolean(policy?.autoAcceptReturning);

  const configured = Boolean(availability?.configured);
  const slotsCount = Array.isArray(availability?.slots) ? availability.slots.length : 0;
  const hasNoSlotsWhenConfigured = configured && slotsCount === 0;

  let vacationMessage = '';
  if (onVacation) {
    if (vacationFrom && vacationTo) {
      vacationMessage = isAr
        ? `المعلم في إجازة مؤقتة من ${vacationFrom} إلى ${vacationTo}`
        : `This tutor is temporarily on vacation from ${vacationFrom} to ${vacationTo}`;
    } else if (vacationTo) {
      vacationMessage = isAr
        ? `المعلم في إجازة مؤقتة حتى ${vacationTo}`
        : `This tutor is temporarily on vacation until ${vacationTo}`;
    } else {
      vacationMessage = isAr
        ? 'المعلم في إجازة مؤقتة حالياً ولا يقبل حجوزات جديدة.'
        : 'This tutor is temporarily on vacation and not accepting new bookings.';
    }
    if (vacationReason) {
      vacationMessage += ` — ${vacationReason}`;
    }
  }

  let noSlotsMessage = '';
  if (onVacation && hasNoSlotsWhenConfigured) {
    noSlotsMessage = isAr
      ? `${vacationMessage}. لا توجد مواعيد متاحة خلال الـ 14 يوماً القادمة.`
      : `${vacationMessage}. No open slots are available in the next 14 days.`;
  } else if (hasNoSlotsWhenConfigured) {
    noSlotsMessage = isAr
      ? 'جدول المعلم مكتمل حالياً خلال الـ 14 يوماً القادمة (قد يكون بسبب الحد اليومي للحصص أو الحلقات المنتظمة). جرّب لاحقاً أو اختر معلماً آخر.'
      : 'This tutor has no open slots in the next 14 days (due to daily capacity or active group circles). Please check back later or browse another tutor.';
  } else if (onVacation) {
    noSlotsMessage = vacationMessage;
  }

  const policyHints = [];
  if (autoAcceptReturning) {
    policyHints.push(isAr ? 'قبول تلقائي للطلاب الدائمين' : 'Instant confirmation for returning students');
  }
  if (minNoticeHours > 0) {
    policyHints.push(
      isAr
        ? `الحجز قبل ${minNoticeHours} ساعة على الأقل`
        : `Requires ${minNoticeHours}h advance notice`
    );
  }
  if (maxDailySessions > 0) {
    policyHints.push(
      isAr
        ? `حد أقصى ${maxDailySessions} حصص يومياً`
        : `Max ${maxDailySessions} sessions/day`
    );
  }

  return {
    configured,
    slotsCount,
    hasNoSlotsWhenConfigured,
    onVacation,
    vacationFrom,
    vacationTo,
    vacationReason,
    vacationMessage,
    noSlotsMessage,
    autoAcceptReturning,
    minNoticeHours,
    maxDailySessions,
    bufferMinutes,
    policyHints,
  };
}
