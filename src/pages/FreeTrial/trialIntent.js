const PLANS = {
  focused: ['حلقة جماعية', 'Small group', [8, 12, 24]],
  mini: ['حلقة الإخوة والثنائية', 'Siblings and pairs', [8, 12, 24]],
  private: ['فردي', 'Private', [4, 8, 12, 24]],
  private_intensive: ['فردي مكثّف', 'Intensive private', [4, 8, 12, 24]],
};

export function readTrialIntent(params, catalog) {
  const id = params.get('plan') || params.get('interestedPlanId') || '';
  const teacher = params.get('teacherPreference')?.trim() || '';
  const teacherPreference = /^[a-zA-Z0-9_-]{1,80}$/.test(teacher) ? teacher : '';
  const teacherName = teacherPreference ? params.get('teacherName')?.trim().slice(0, 90) : '';
  const count = params.has('sessions') ? Number(params.get('sessions')) : undefined;
  const learners = Number(params.get('learners') ?? 1);
  const country = params.get('country')?.toUpperCase() || catalog?.countryCode;
  const section = params.get('section') || '';
  const result = { teacherPreference, teacherName, invalidTeacher: Boolean(teacher && !teacherPreference) };
  if (!id) return result;
  const plan = Object.hasOwn(PLANS, id) && PLANS[id];
  if (!plan || (count !== undefined && !plan[2].includes(count))
    || ![1, 2, 3].includes(learners) || !['', 'ladies', 'men_children'].includes(section)
    || (country && (!/^[A-Z]{2}$/.test(country) || country === 'XX'))) {
    return { ...result, invalidPlan: true };
  }
  const unit = catalog?.countryCode === country && count ? catalog.packPricesMinor?.[id]?.[count] : null;
  return {
    ...result,
    plan: { id, ar: plan[0], en: plan[1], count, learners, country, section,
      total: Number.isSafeInteger(unit) && unit > 0 ? unit * count * learners : null },
  };
}

export function intentPayload(plan, teacherPreference) {
  return {
    teacherPreference: teacherPreference || undefined,
    interestedPlanId: plan?.id,
    interestedSessionCount: plan?.count,
    interestedLearners: plan?.learners,
    interestedCountryCode: plan?.country,
    interestedSection: plan?.section || undefined,
  };
}
