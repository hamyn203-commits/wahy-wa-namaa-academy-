/**
 * Client-side Plan-Aware Classroom Profile Resolver
 * Mirrors backend/services/classroomProfileService.js so Web, Teacher App WebView,
 * and Student/Guardian App WebView adapt steps and controls identically across all 6 plans.
 */

export const ROOM_PROFILES = Object.freeze({
  private: Object.freeze({
    profileKey: 'private',
    planKey: 'private',
    steps: Object.freeze(['opening', 'recitation', 'coaching', 'harvest']),
    defaultDurationMin: 30,
    features: Object.freeze({
      turnQueue: false,
      siblingSwitcher: false,
      handRaise: false,
      listenerBell: false,
      miniBoards: false,
      games: true,
      hifzVeil: true,
      qariAudio: true,
      tajweedLab: true,
      qaida: true,
      tracing: true,
      metronome: true,
      makharij: true,
      trialPlacement: false,
      trainingControls: false,
      defaultMicPolicy: 'open',
      defaultCameraPolicy: 'open',
    }),
  }),
  private_intensive: Object.freeze({
    profileKey: 'private_intensive',
    planKey: 'private_intensive',
    steps: Object.freeze(['opening', 'major_review', 'new_recitation', 'tajweed_stop', 'harvest']),
    defaultDurationMin: 60,
    features: Object.freeze({
      turnQueue: false,
      siblingSwitcher: false,
      handRaise: false,
      listenerBell: false,
      miniBoards: false,
      games: false,
      hifzVeil: true,
      qariAudio: true,
      tajweedLab: true,
      qaida: false,
      tracing: false,
      metronome: true,
      makharij: true,
      trialPlacement: false,
      trainingControls: false,
      defaultMicPolicy: 'open',
      defaultCameraPolicy: 'open',
    }),
  }),
  family_mini: Object.freeze({
    profileKey: 'family_mini',
    planKey: 'mini',
    steps: Object.freeze(['opening', 'sibling_turns', 'shared_coaching', 'family_challenge', 'harvest']),
    defaultDurationMin: 45,
    features: Object.freeze({
      turnQueue: false,
      siblingSwitcher: true,
      handRaise: false,
      listenerBell: false,
      miniBoards: true,
      games: true,
      hifzVeil: true,
      qariAudio: true,
      tajweedLab: true,
      qaida: true,
      tracing: true,
      metronome: true,
      makharij: true,
      trialPlacement: false,
      trainingControls: false,
      defaultMicPolicy: 'open',
      defaultCameraPolicy: 'open',
    }),
  }),
  group_focused: Object.freeze({
    profileKey: 'group_focused',
    planKey: 'focused',
    steps: Object.freeze(['opening', 'circle_turns', 'group_coaching', 'circle_challenge', 'harvest']),
    defaultDurationMin: 45,
    features: Object.freeze({
      turnQueue: true,
      siblingSwitcher: false,
      handRaise: true,
      listenerBell: true,
      miniBoards: true,
      games: true,
      hifzVeil: true,
      qariAudio: true,
      tajweedLab: true,
      qaida: true,
      tracing: true,
      metronome: true,
      makharij: true,
      trialPlacement: false,
      trainingControls: false,
      defaultMicPolicy: 'reciter_only',
      defaultCameraPolicy: 'reciter_only',
    }),
  }),
  trial: Object.freeze({
    profileKey: 'trial',
    planKey: 'trial',
    steps: Object.freeze(['welcome', 'reading_check', 'hifz_tajweed_check', 'placement']),
    defaultDurationMin: 30,
    features: Object.freeze({
      turnQueue: false,
      siblingSwitcher: false,
      handRaise: false,
      listenerBell: false,
      miniBoards: false,
      games: false,
      hifzVeil: false,
      qariAudio: true,
      tajweedLab: true,
      qaida: true,
      tracing: true,
      metronome: true,
      makharij: true,
      trialPlacement: true,
      trainingControls: false,
      defaultMicPolicy: 'open',
      defaultCameraPolicy: 'open',
    }),
  }),
  teacher_training: Object.freeze({
    profileKey: 'teacher_training',
    planKey: 'teacher_training',
    steps: Object.freeze(['summon_welcome', 'tools_walkthrough', 'practice_handoff', 'readiness_signoff']),
    defaultDurationMin: 90,
    features: Object.freeze({
      turnQueue: true,
      siblingSwitcher: false,
      handRaise: true,
      listenerBell: false,
      miniBoards: true,
      games: true,
      hifzVeil: true,
      qariAudio: true,
      tajweedLab: true,
      qaida: true,
      tracing: true,
      metronome: true,
      makharij: true,
      trialPlacement: false,
      trainingControls: true,
      defaultMicPolicy: 'open',
      defaultCameraPolicy: 'open',
    }),
  }),
});

const VALID_TRACKS = new Set(['memorization', 'tajweed_ijazah', 'kids_foundation']);

function applyTrackLayer(baseProfile, { track = 'memorization', targetAgeGroup = '' } = {}) {
  const cleanTrack = VALID_TRACKS.has(track) ? track : 'memorization';
  const cleanAge = String(targetAgeGroup || '').trim();
  const isKidAge = cleanAge === 'kids_4_7' || cleanAge === 'kids_8_12';
  const nextFeatures = { ...baseProfile.features };
  let prioritizedTools;

  if (cleanTrack === 'kids_foundation' || (cleanTrack !== 'tajweed_ijazah' && isKidAge)) {
    prioritizedTools = ['qaida', 'tracing', 'games', 'stars'];
    nextFeatures.qaida = true;
    nextFeatures.tracing = true;
    if (cleanTrack === 'kids_foundation') {
      nextFeatures.metronome = false;
      nextFeatures.makharij = false;
    }
  } else if (cleanTrack === 'tajweed_ijazah') {
    prioritizedTools = ['makharij', 'metronome', 'mistakes', 'hifzVeil'];
    nextFeatures.qaida = false;
    nextFeatures.tracing = false;
    nextFeatures.metronome = true;
    nextFeatures.makharij = true;
    if (baseProfile.profileKey === 'private' || baseProfile.profileKey === 'private_intensive') {
      nextFeatures.games = false;
    }
  } else {
    prioritizedTools = ['hifzVeil', 'qariAudio', 'mistakes', 'whiteboard'];
  }

  return {
    ...baseProfile,
    track: cleanTrack,
    targetAgeGroup: cleanAge,
    prioritizedTools,
    features: nextFeatures,
  };
}

export function resolveClientRoomProfile(sessionContext = {}, overrides = {}) {
  const ctx = sessionContext && typeof sessionContext === 'object' ? sessionContext : {};
  const isTraining = Boolean(
    overrides.isTrainingRoom || ctx.isTrainingRoom || ctx.kind === 'teacher_training' || ctx.sessionType === 'teacher_training'
  );
  const isSharedFamily = Boolean(overrides.isSharedFamilyDevice || ctx.isFamilyBundle);

  if (
    ctx.roomProfile &&
    typeof ctx.roomProfile === 'object' &&
    ROOM_PROFILES[ctx.roomProfile.profileKey] &&
    !(isSharedFamily && ctx.roomProfile.profileKey !== 'family_mini' && !isTraining && ctx.sessionType !== 'trial')
  ) {
    return ctx.roomProfile;
  }

  const sessionType = String(ctx.sessionType || '').trim();
  const planKey = String(ctx.planKey || '').trim();
  const rosterCount = Array.isArray(ctx.roster) ? ctx.roster.length : 1;
  const duration = Number(ctx.duration || 60);

  let baseKey = 'private';
  if (isTraining || planKey === 'teacher_training') {
    baseKey = 'teacher_training';
  } else if (sessionType === 'trial' || sessionType === 'assessment' || planKey === 'trial') {
    baseKey = 'trial';
  } else if (planKey === 'mini' || isSharedFamily) {
    baseKey = 'family_mini';
  } else if (sessionType === 'group_circle' || ['focused', 'group', 'community'].includes(planKey) || rosterCount > 1) {
    baseKey = 'group_focused';
  } else if (planKey === 'private_intensive' || duration >= 55) {
    baseKey = 'private_intensive';
  }

  return applyTrackLayer(ROOM_PROFILES[baseKey] || ROOM_PROFILES.private, {
    track: ctx.track || 'memorization',
    targetAgeGroup: ctx.targetAgeGroup || '',
  });
}

export function resolveActiveStepInfo(roomProfile, workflow = {}) {
  const steps = Array.isArray(roomProfile?.steps) && roomProfile.steps.length > 0
    ? roomProfile.steps
    : ROOM_PROFILES.private.steps;
  const rawActive = String(workflow?.activeStepId || '').trim();
  const foundIdx = steps.indexOf(rawActive);
  const activeIndex = foundIdx >= 0 ? foundIdx : 0;
  const activeStepId = steps[activeIndex];
  const totalSteps = steps.length;
  const completedStepIds = Array.isArray(workflow?.completedStepIds) ? workflow.completedStepIds : [];

  return {
    steps,
    activeStepId,
    activeIndex,
    totalSteps,
    isFirstStep: activeIndex === 0,
    isLastStep: activeIndex >= totalSteps - 1,
    nextStepId: activeIndex < totalSteps - 1 ? steps[activeIndex + 1] : steps[totalSteps - 1],
    prevStepId: activeIndex > 0 ? steps[activeIndex - 1] : steps[0],
    completedStepIds,
  };
}

export function getAllowedMenus(roomProfile, { isHost = false, isObserver = false } = {}) {
  if (!isHost || isObserver) return [{ id: 'mushaf', variant: 'comfort' }];
  const features = roomProfile?.features || {};
  const circleVariant = features.turnQueue
    ? 'turns'
    : features.siblingSwitcher
      ? 'family'
      : 'individual';
  return [
    { id: 'mushaf', variant: 'mushaf' },
    { id: 'tools', variant: 'tools' },
    { id: 'circle', variant: circleVariant },
  ];
}
