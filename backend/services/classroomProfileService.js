'use strict';

/**
 * Plan-Aware Classroom Profile Service
 * Maps subscription planKey, session type, track, age group, and family mode
 * to an exact ordered classroom workflow and strict UI feature flags.
 */

const ROOM_PROFILES = Object.freeze({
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
const ALL_WORKFLOW_STEPS = new Set(
  Object.values(ROOM_PROFILES).flatMap((p) => p.steps)
);

function selectBaseProfileKey({
  isTrainingRoom = false,
  sessionType = '',
  kind = '',
  planKey = '',
  isFamilyBundle = false,
  isSharedFamilyDevice = false,
  duration = 0,
  rosterCount = 1,
} = {}) {
  const cleanKind = String(kind || '').trim();
  const cleanType = String(sessionType || '').trim();
  const cleanPlan = String(planKey || '').trim();

  if (
    Boolean(isTrainingRoom) ||
    cleanKind === 'teacher_training' ||
    cleanType === 'teacher_training' ||
    cleanPlan === 'teacher_training'
  ) {
    return 'teacher_training';
  }
  if (cleanType === 'trial' || cleanType === 'assessment' || cleanPlan === 'trial') {
    return 'trial';
  }
  if (cleanPlan === 'mini' || Boolean(isFamilyBundle) || Boolean(isSharedFamilyDevice)) {
    return 'family_mini';
  }
  if (cleanType === 'group_circle' || ['focused', 'group', 'community'].includes(cleanPlan) || rosterCount > 1) {
    return 'group_focused';
  }
  if (cleanPlan === 'private_intensive' || Number(duration) >= 55) {
    return 'private_intensive';
  }
  return 'private';
}

function applyTrackModifier(profile, { track = 'memorization', targetAgeGroup = '' } = {}) {
  const cleanTrack = VALID_TRACKS.has(track) ? track : 'memorization';
  const cleanAge = String(targetAgeGroup || '').trim();
  const isKidAge = cleanAge === 'kids_4_7' || cleanAge === 'kids_8_12';
  const nextFeatures = { ...profile.features };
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
    if (profile.profileKey === 'private' || profile.profileKey === 'private_intensive') {
      nextFeatures.games = false;
    }
  } else {
    prioritizedTools = ['hifzVeil', 'qariAudio', 'mistakes', 'whiteboard'];
  }

  return {
    ...profile,
    track: cleanTrack,
    targetAgeGroup: cleanAge,
    prioritizedTools,
    features: nextFeatures,
  };
}

function resolveRoomProfile(input = {}) {
  const baseKey = selectBaseProfileKey(input);
  const base = ROOM_PROFILES[baseKey] || ROOM_PROFILES.private;
  return applyTrackModifier(base, input);
}

function inferProfileKeyFromSessionType(sessionType = '', rawProfileKey = '') {
  const explicit = String(rawProfileKey || '').trim();
  if (explicit && ROOM_PROFILES[explicit]) return explicit;
  const cleanType = String(sessionType || '').trim();
  if (cleanType === 'teacher_training') return 'teacher_training';
  if (cleanType === 'trial' || cleanType === 'assessment') return 'trial';
  if (cleanType === 'group_circle') return 'group_focused';
  return 'private';
}

function getProfileSteps(profileKey) {
  const resolved = ROOM_PROFILES[profileKey] || ROOM_PROFILES.private;
  return resolved.steps;
}

function isValidStepForProfile(profileKey, stepId) {
  const cleanStep = String(stepId || '').trim();
  if (!cleanStep) return false;
  const steps = getProfileSteps(profileKey);
  return steps.includes(cleanStep);
}

function nextStepId(profileKey, currentStepId) {
  const steps = getProfileSteps(profileKey);
  const idx = steps.indexOf(currentStepId);
  if (idx === -1) return steps[0];
  return idx < steps.length - 1 ? steps[idx + 1] : steps[steps.length - 1];
}

function prevStepId(profileKey, currentStepId) {
  const steps = getProfileSteps(profileKey);
  const idx = steps.indexOf(currentStepId);
  if (idx <= 0) return steps[0];
  return steps[idx - 1];
}

module.exports = {
  ROOM_PROFILES,
  ALL_WORKFLOW_STEPS,
  resolveRoomProfile,
  inferProfileKeyFromSessionType,
  getProfileSteps,
  isValidStepForProfile,
  nextStepId,
  prevStepId,
};
