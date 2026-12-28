// The home page keeps exploration separate from committing to a paid plan.
export const lessonGoals = {
  kids: 'foundation',
  hifz: 'memorization',
  tajweed: 'tajweed',
  ijazah: 'ijaza',
};

export const initialLesson = {
  audience: '', program: '', section: 'men_children',
  plan: 'private', sessions: 12, learners: 1, priced: false,
};

export function changeLesson(state, { type, value }) {
  switch (type) {
    case 'audience':
      return { ...state, audience: value, section: value === 'women' ? 'ladies' : 'men_children' };
    case 'program':
      return { ...state, program: value, plan: value === 'ijazah' ? 'private_intensive' : 'private', priced: false };
    case 'section': {
      const keep = state.audience === 'gift' || (value === 'men_children' && state.audience === 'kids');
      return { ...state, section: value, audience: keep ? state.audience : value === 'ladies' ? 'women' : 'men', priced: true };
    }
    case 'plan': {
      if (state.program === 'ijazah' && value !== 'private_intensive') return state;
      const grouped = ['mini', 'focused'].includes(value);
      return { ...state, plan: value, sessions: grouped ? Math.max(8, state.sessions) : state.sessions,
        priced: true };
    }
    case 'sessions':
    case 'learners':
      return { ...state, [type]: value, priced: true };
    default:
      return state;
  }
}

export function lessonQuery({ audience, program }) {
  const params = new URLSearchParams();
  if (audience) params.set('audience', audience);
  if (program) params.set('program', lessonGoals[program]);
  return params;
}

export function quoteQuery(lesson, countryCode) {
  const { plan, sessions, section, learners } = lesson;
  const params = new URLSearchParams({ plan, sessions, country: countryCode, section, learners });
  lessonQuery(lesson).forEach((value, key) => params.set(key, value));
  return params;
}

export function trialHref(lesson, countryCode) {
  const params = lesson.priced ? quoteQuery(lesson, countryCode) : lessonQuery(lesson);
  return params.size ? '/free-trial?' + params : '/free-trial';
}
