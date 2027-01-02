const ALLOWED_EDUCATION_KINDS = new Set(['degree', 'course', 'award', 'competition']);
const MAX_CAREER_EXPERIENCES = 15;
const MAX_IJAZAH_VAULT_ITEMS = 12;
const MAX_EDUCATION_AWARDS = 15;

function cleanText(value, maxLength) {
  if (value === undefined || value === null) return undefined;
  const text = String(value).trim().slice(0, maxLength);
  return text || undefined;
}

function cleanEditableText(value, maxLength) {
  if (value === undefined || value === null) return undefined;
  return String(value).trim().slice(0, maxLength);
}

function cleanNumber(value, min, max) {
  if (value === undefined || value === null || value === '') return undefined;
  const number = Number(value);
  if (!Number.isFinite(number) || number < min || number > max) return undefined;
  return number;
}

function sanitizeCareerProfile(raw) {
  if (!raw || typeof raw !== 'object') return undefined;
  const out = {};

  if (raw.headline !== undefined) {
    out.headline = cleanEditableText(raw.headline, 160);
  }
  if (raw.teachingPhilosophy !== undefined) {
    out.teachingPhilosophy = cleanEditableText(raw.teachingPhilosophy, 600);
  }

  if (Array.isArray(raw.experiences)) {
    out.experiences = raw.experiences
      .slice(0, MAX_CAREER_EXPERIENCES)
      .map((item) => {
        const role = cleanText(item?.role, 120);
        const institution = cleanText(item?.institution, 140);
        if (!role || !institution) return null;
        const startYear = cleanNumber(item?.startYear, 1960, 2035);
        const current = Boolean(item?.current);
        const endYear = current ? null : (cleanNumber(item?.endYear, 1960, 2035) ?? null);
        const highlights = cleanEditableText(item?.highlights, 300) || '';
        return {
          role,
          institution,
          ...(startYear !== undefined ? { startYear } : {}),
          endYear,
          current,
          highlights,
        };
      })
      .filter(Boolean);
  }

  if (Array.isArray(raw.ijazahVault)) {
    out.ijazahVault = raw.ijazahVault
      .slice(0, MAX_IJAZAH_VAULT_ITEMS)
      .map((item) => {
        const riwayah = cleanText(item?.riwayah, 140);
        const sheikhName = cleanText(item?.sheikhName, 140);
        if (!riwayah || !sheikhName) return null;
        const year = cleanNumber(item?.year, 1960, 2035) ?? null;
        const sanadSummary = cleanEditableText(item?.sanadSummary, 400) || '';
        const certificateUrl = cleanEditableText(item?.certificateUrl, 600) || '';
        return {
          riwayah,
          sheikhName,
          year,
          sanadSummary,
          certificateUrl,
          verifiedByAdmin: false,
        };
      })
      .filter(Boolean);
  }

  if (Array.isArray(raw.educationAwards)) {
    out.educationAwards = raw.educationAwards
      .slice(0, MAX_EDUCATION_AWARDS)
      .map((item) => {
        const title = cleanText(item?.title, 140);
        if (!title) return null;
        const rawKind = String(item?.kind || 'degree').trim().toLowerCase();
        const kind = ALLOWED_EDUCATION_KINDS.has(rawKind) ? rawKind : 'degree';
        const issuer = cleanEditableText(item?.issuer, 140) || '';
        const year = cleanNumber(item?.year, 1960, 2035) ?? null;
        return {
          kind,
          title,
          issuer,
          year,
        };
      })
      .filter(Boolean);
  }

  return Object.keys(out).length ? out : undefined;
}

function sanitizeTeacherProfileChange(input = {}) {
  const personalInfo = {};
  const academicInfo = {};
  const quranInfo = {};
  const user = {};

  const fullName = cleanText(input.personalInfo?.fullName, 120);
  const country = cleanText(input.personalInfo?.country, 80);
  const city = cleanText(input.personalInfo?.city, 100);
  const university = cleanText(input.academicInfo?.university, 160);
  const faculty = cleanText(input.academicInfo?.faculty, 160);
  const qualification = cleanText(input.academicInfo?.qualification, 160);
  const teachingExperience = cleanNumber(input.quranInfo?.teachingExperience, 0, 80);
  const numberOfIjazat = cleanNumber(input.quranInfo?.numberOfIjazat, 0, 100);
  const ijazaType = cleanEditableText(input.quranInfo?.ijazaType, 300);
  const bio = cleanText(input.user?.bio, 500);

  if (fullName !== undefined) personalInfo.fullName = fullName;
  if (country !== undefined) personalInfo.country = country;
  if (city !== undefined) personalInfo.city = city;
  if (university !== undefined) academicInfo.university = university;
  if (faculty !== undefined) academicInfo.faculty = faculty;
  if (qualification !== undefined) academicInfo.qualification = qualification;
  if (teachingExperience !== undefined) quranInfo.teachingExperience = teachingExperience;
  if (numberOfIjazat !== undefined) quranInfo.numberOfIjazat = numberOfIjazat;
  if (ijazaType !== undefined) quranInfo.ijazaType = ijazaType;
  if (bio !== undefined) user.bio = bio;

  const result = { personalInfo, academicInfo, quranInfo, user, media: {} };
  const careerProfile = sanitizeCareerProfile(input.careerProfile);
  if (careerProfile) {
    result.careerProfile = careerProfile;
  }
  return result;
}

function listChangedFields(proposed = {}) {
  const fields = [];
  for (const group of ['personalInfo', 'academicInfo', 'quranInfo', 'user', 'media']) {
    for (const key of Object.keys(proposed[group] || {})) {
      if (proposed[group][key] !== undefined && proposed[group][key] !== null && proposed[group][key] !== '') {
        fields.push(`${group}.${key}`);
      }
    }
  }
  if (proposed.careerProfile && typeof proposed.careerProfile === 'object') {
    for (const key of ['headline', 'teachingPhilosophy', 'experiences', 'ijazahVault', 'educationAwards']) {
      if (proposed.careerProfile[key] !== undefined) {
        fields.push(`careerProfile.${key}`);
      }
    }
  }
  return fields;
}

function mergeTeacherMedia(current = {}, proposed = {}) {
  return {
    ...current,
    ...Object.fromEntries(Object.entries(proposed || {}).filter(([, value]) => Boolean(value))),
  };
}

function mergePendingProfileChange(existing = {}, incoming = {}) {
  const base = existing && typeof existing === 'object' ? existing : {};
  const next = incoming && typeof incoming === 'object' ? incoming : {};
  const merged = {
    personalInfo: { ...(base.personalInfo || {}), ...(next.personalInfo || {}) },
    academicInfo: { ...(base.academicInfo || {}), ...(next.academicInfo || {}) },
    quranInfo: { ...(base.quranInfo || {}), ...(next.quranInfo || {}) },
    user: { ...(base.user || {}), ...(next.user || {}) },
    media: mergeTeacherMedia(base.media || {}, next.media || {}),
  };

  if (base.careerProfile || next.careerProfile) {
    const baseCp = base.careerProfile && typeof base.careerProfile === 'object' ? base.careerProfile : {};
    const nextCp = next.careerProfile && typeof next.careerProfile === 'object' ? next.careerProfile : {};
    const mergedCp = {};
    for (const key of ['headline', 'teachingPhilosophy', 'experiences', 'ijazahVault', 'educationAwards']) {
      if (nextCp[key] !== undefined) {
        mergedCp[key] = nextCp[key];
      } else if (baseCp[key] !== undefined) {
        mergedCp[key] = baseCp[key];
      }
    }
    if (Object.keys(mergedCp).length > 0) {
      merged.careerProfile = mergedCp;
    }
  }

  return merged;
}

function applyTeacherProfileChange(teacher, userDoc, proposed = {}) {
  const isFemaleTeacher =
    String(teacher.get?.('personalInfo.gender') ?? teacher.personalInfo?.gender ?? '').toLowerCase() === 'female';

  for (const [key, value] of Object.entries(proposed.personalInfo || {})) {
    teacher.set(`personalInfo.${key}`, value);
  }
  for (const [key, value] of Object.entries(proposed.academicInfo || {})) {
    teacher.set(`academicInfo.${key}`, value);
  }
  for (const [key, value] of Object.entries(proposed.quranInfo || {})) {
    teacher.set(`quranInfo.${key}`, value);
  }
  for (const [key, value] of Object.entries(proposed.media || {})) {
    if (!value) continue;
    if (key === 'profilePhoto' && isFemaleTeacher) {
      teacher.set('media.profilePhoto', '/assets/logo.png');
    } else {
      teacher.set(`media.${key}`, value);
    }
  }

  if (proposed.careerProfile && typeof proposed.careerProfile === 'object') {
    if (proposed.careerProfile.headline !== undefined) {
      teacher.set('careerProfile.headline', proposed.careerProfile.headline);
    }
    if (proposed.careerProfile.teachingPhilosophy !== undefined) {
      teacher.set('careerProfile.teachingPhilosophy', proposed.careerProfile.teachingPhilosophy);
    }
    if (Array.isArray(proposed.careerProfile.experiences)) {
      teacher.set('careerProfile.experiences', proposed.careerProfile.experiences);
    }
    if (Array.isArray(proposed.careerProfile.ijazahVault)) {
      const verifiedVault = proposed.careerProfile.ijazahVault.map((entry) => ({
        ...(entry?.toObject ? entry.toObject() : entry),
        verifiedByAdmin: true,
      }));
      teacher.set('careerProfile.ijazahVault', verifiedVault);
      // Keep quranInfo.numberOfIjazat at least equal to verified vault entries when not explicitly set
      const currentCount = Number(teacher.get?.('quranInfo.numberOfIjazat') ?? teacher.quranInfo?.numberOfIjazat ?? 0);
      if (verifiedVault.length > currentCount && proposed.quranInfo?.numberOfIjazat === undefined) {
        teacher.set('quranInfo.numberOfIjazat', verifiedVault.length);
      }
    }
    if (Array.isArray(proposed.careerProfile.educationAwards)) {
      teacher.set('careerProfile.educationAwards', proposed.careerProfile.educationAwards);
    }
  }

  if (userDoc) {
    if (proposed.personalInfo?.fullName) userDoc.name = proposed.personalInfo.fullName;
    if (proposed.user?.bio !== undefined) userDoc.bio = proposed.user.bio;
    if (proposed.media?.profilePhoto) {
      userDoc.avatar = isFemaleTeacher ? '/assets/logo.png' : proposed.media.profilePhoto;
    }
  }

  return { teacher, userDoc };
}

module.exports = {
  sanitizeCareerProfile,
  sanitizeTeacherProfileChange,
  listChangedFields,
  mergeTeacherMedia,
  mergePendingProfileChange,
  applyTeacherProfileChange,
};
