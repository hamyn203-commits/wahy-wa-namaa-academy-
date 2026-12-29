const { normalizePhone, allSyntheticPhoneEmails } = require('./utils/phone');
const { slugifyTeacherName } = require('./utils/teacherSlug');

const users = [];

function addMockUser(user) {
  const existing = findMockUserByEmail(user.email);
  if (existing) return existing;
  const newUser = {
    ...user,
    _id: user._id || `mock-${Date.now()}`,
    id: user.id || user._id || `mock-${Date.now()}`,
    role: user.role || 'student',
    isActive: user.isActive !== undefined ? user.isActive : true,
  };
  users.push(newUser);
  return newUser;
}

function findMockUserByEmail(email) {
  if (!email) return null;
  return users.find((user) => user.email?.toLowerCase() === email.toLowerCase());
}

function findMockUserByPhone(phone) {
  const normalized = normalizePhone(phone);
  const synthetics = new Set(allSyntheticPhoneEmails(phone));
  if (!normalized && synthetics.size === 0) return null;
  return users.find((user) => {
    const userPhone = normalizePhone(user.phone || user.phoneNormalized || '');
    if (normalized && userPhone && userPhone === normalized) return true;
    if (user.email && synthetics.has(user.email.toLowerCase())) return true;
    return false;
  }) || null;
}

function findMockUserById(id) {
  if (!id) return null;
  return users.find((user) => user._id === id || user.id === id);
}

function updateMockUser(id, updates) {
  const user = findMockUserById(id);
  if (!user) return null;
  Object.assign(user, updates);
  return user;
}

function getMockUsers() {
  return users;
}

function deleteMockUser(id) {
  const idx = users.findIndex((u) => String(u._id) === String(id) || String(u.id) === String(id));
  if (idx === -1) return false;
  users.splice(idx, 1);
  return true;
}

const teachers = [];
const portfolioItems = [];
const tasks = [];
const withdrawals = [];
const guardianChildren = new Map();
const circles = [];
const subscriptions = [];

function addMockTeacher(teacher) {
  const existingIndex = teachers.findIndex((t) => t.user === teacher.user || t.user?._id === teacher.user);
  if (existingIndex >= 0) {
    teachers[existingIndex] = { ...teachers[existingIndex], ...teacher };
    return teachers[existingIndex];
  }
  const fallbackSlug = teacher.slug
    || (teacher._id === 'mock-teacher-1' ? 'sheikh-abdulrahman'
      : teacher._id === 'mock-teacher-2' ? 'ustadha-fatima'
        : teacher._id === 'mock-teacher-3' ? 'sheikh-youssef'
          : teacher._id === 'mock-teacher-4' ? 'ustadha-maryam'
            : slugifyTeacherName(teacher.personalInfo?.fullName || teacher._id));
  const newT = {
    _id: teacher._id || `mock-teacher-${Date.now()}`,
    id: teacher.id || teacher._id || `mock-teacher-${Date.now()}`,
    slug: fallbackSlug,
    status: teacher.status || 'approved',
    isVerified: teacher.isVerified !== undefined ? teacher.isVerified : true,
    isFeatured: Boolean(teacher.isFeatured),
    isPublic: teacher.isPublic !== false,
    rating: { average: 4.9, count: 12 },
    portfolioStats: { viewsCount: 142, totalPlays: 318, totalLikes: 64, referralTrialsCount: 7 },
    hourlyRate: teacher.hourlyRate ?? 50,
    wallet: { pendingEarnings: 0, totalWithdrawn: 0 },
    languages: teacher.languages || ['arabic', 'english'],
    availabilityTimezone: teacher.availabilityTimezone || 'Africa/Cairo',
    reviewChecklist: teacher.reviewChecklist || [],
    reviewNotes: teacher.reviewNotes || [],
    createdAt: teacher.createdAt || new Date(),
    ...teacher,
  };
  teachers.push(newT);
  return newT;
}

function findMockTeacherByUserId(userId) {
  if (!userId) return null;
  return teachers.find((t) => String(t.user) === String(userId) || String(t.user?._id) === String(userId) || String(t.user?.id) === String(userId));
}

function findMockTeacherById(id) {
  if (!id) return null;
  const key = String(id).trim().toLowerCase();
  return teachers.find((t) => (
    String(t._id).toLowerCase() === key
    || String(t.id).toLowerCase() === key
    || String(t.slug || '').toLowerCase() === key
  ));
}

function updateMockTeacher(id, updates) {
  const teacher = findMockTeacherById(id);
  if (!teacher) return null;
  Object.assign(teacher, updates);
  return teacher;
}

function deleteMockTeacher(id) {
  const idx = teachers.findIndex((t) => String(t._id) === String(id) || String(t.id) === String(id));
  if (idx === -1) return false;
  teachers.splice(idx, 1);
  return true;
}

function getMockTeachers() {
  return teachers;
}

function getMockCircles() {
  return circles;
}

function findMockCircleById(id) {
  if (!id) return null;
  return circles.find((c) => String(c._id) === String(id) || String(c.id) === String(id));
}

function addMockCircle(circle) {
  const id = circle._id || `mock-circle-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const newCircle = {
    _id: id,
    id,
    code: circle.code || `CIR-${String(circles.length + 1).padStart(3, '0')}`,
    name: circle.name || 'مجموعة قرآنية',
    status: circle.status || 'forming',
    subscriptionPlanKey: circle.subscriptionPlanKey || 'group',
    subscriptionSection: circle.subscriptionSection || 'men_children',
    track: circle.track || 'memorization',
    level: circle.level || 'beginner',
    gender: circle.gender || 'men',
    targetAgeGroup: circle.targetAgeGroup || 'adults',
    capacity: circle.capacity || 8,
    teacher: circle.teacher || null,
    students: Array.isArray(circle.students) ? circle.students : [],
    schedule: Array.isArray(circle.schedule) ? circle.schedule : [],
    timezone: circle.timezone || 'Africa/Cairo',
    startedAt: circle.startedAt || null,
    createdAt: circle.createdAt || new Date(),
    ...circle,
  };
  circles.push(newCircle);
  return newCircle;
}

function updateMockCircle(id, updates) {
  const circle = findMockCircleById(id);
  if (!circle) return null;
  Object.assign(circle, updates);
  return circle;
}

function deleteMockCircle(id) {
  const idx = circles.findIndex((c) => String(c._id) === String(id) || String(c.id) === String(id));
  if (idx === -1) return false;
  circles.splice(idx, 1);
  return true;
}

function getMockSubscriptions() {
  return subscriptions;
}

function findMockSubscriptionById(id) {
  if (!id) return null;
  return subscriptions.find((s) => String(s._id) === String(id) || String(s.id) === String(id));
}

function addMockSubscription(sub) {
  const id = sub._id || `mock-sub-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const newSub = {
    _id: id,
    id,
    student: sub.student,
    planKey: sub.planKey || 'group',
    section: sub.section || 'men_children',
    sessionCount: sub.sessionCount || 8,
    sessionsUsed: sub.sessionsUsed || 0,
    sessionsRemaining: sub.sessionsRemaining ?? (sub.sessionCount || 8),
    currency: sub.currency || 'EGP',
    pricePerSessionMinor: sub.pricePerSessionMinor || 5500,
    totalAmountMinor: sub.totalAmountMinor || 44000,
    status: sub.status || 'awaiting_placement',
    preferredTeacher: sub.preferredTeacher || null,
    circle: sub.circle || null,
    paidAt: sub.paidAt || new Date(),
    placedAt: sub.placedAt || null,
    startedAt: sub.startedAt || null,
    createdAt: sub.createdAt || new Date(),
    ...sub,
  };
  subscriptions.push(newSub);
  return newSub;
}

function updateMockSubscription(id, updates) {
  const sub = findMockSubscriptionById(id);
  if (!sub) return null;
  Object.assign(sub, updates);
  return sub;
}

if (process.env.NODE_ENV !== 'production') {
  addMockUser({
    _id: 'mock-admin-1',
    id: 'mock-admin-1',
    name: 'مدير الأكاديمية',
    email: 'admin@wahy.com',
    password: 'Admin123456!',
    phone: '+201000000001',
    role: 'admin',
    isActive: true,
    emailVerified: true,
  });
  addMockUser({
    _id: 'mock-admin-2',
    id: 'mock-admin-2',
    name: 'إدارة وحي ونماء',
    email: 'admin@wahynamaa.com',
    password: 'Admin123456!',
    phone: '+201000000002',
    role: 'admin',
    isActive: true,
    emailVerified: true,
  });
  addMockUser({
    _id: 'mock-admin-e2e',
    id: 'mock-admin-e2e',
    name: 'E2E Admin',
    email: 'e2e.admin@example.test',
    password: 'Playwright123!',
    phone: '+201000003000',
    role: 'admin',
    isActive: true,
    emailVerified: true,
  });

  const demoTeacherUser = addMockUser({
    _id: 'mock-teacher-user-1',
    id: 'mock-teacher-user-1',
    name: 'الشيخ عبد الرحمن الأزهرى',
    email: 'teacher@wahy.com',
    password: 'Teacher123456!',
    phone: '+201011112222',
    whatsappPhone: '+201011112222',
    gender: 'male',
    age: 34,
    bio: 'معلم قرآن كريم وتجويد مجاز بالقراءات العشر من الأزهر الشريف.',
    role: 'teacher',
    isActive: true,
    emailVerified: true,
  });

  addMockTeacher({
    _id: 'mock-teacher-1',
    id: 'mock-teacher-1',
    user: demoTeacherUser._id,
    personalInfo: {
      fullName: demoTeacherUser.name,
      age: 34,
      gender: 'male',
      country: 'مصر',
      city: 'القاهرة',
      address: 'مدينة نصر، القاهرة',
      phone: '+201011112222',
      whatsapp: '+201011112222',
      telegram: '@sheikh_abdelrahman',
    },
    academicInfo: {
      university: 'جامعة الأزهر',
      faculty: 'كلية القرآن الكريم',
      graduationYear: 2014,
      specialization: 'القراءات وعلوم القرآن',
      qualification: 'إجازة عالية في القراءات',
    },
    quranInfo: {
      memorizedParts: 30,
      teachingExperience: 9,
      numberOfIjazat: 3,
      ijazaType: 'حفص وشعبة عن عاصم',
      sheikhName: 'الشيخ محمود خليل',
      sanad: 'سند متصل إلى النبي ﷺ',
      specializations: ['tajweed', 'ijaza', 'adults', 'children'],
    },
    rating: { average: 4.9, count: 18 },
    stats: { totalStudents: 48, completedSessions: 120 },
    media: {
      profilePhoto: '/images/plans/men-private.jpg',
      introductionVideo: '/media/lesson-preview.mp4',
      recitationVideo: '/media/lesson-preview.mp4',
      teachingMethodVideo: '/media/lesson-preview.mp4',
      audioRecordings: [],
    },
    availabilityTimezone: 'Africa/Cairo',
    availability: [
      { day: 'sunday', slots: [{ startTime: '16:00', endTime: '20:00' }] },
      { day: 'tuesday', slots: [{ startTime: '16:00', endTime: '20:00' }] },
      { day: 'thursday', slots: [{ startTime: '17:00', endTime: '21:00' }] },
    ],
    status: 'approved',
    isVerified: true,
    isFeatured: true,
    hourlyRate: 60,
    languages: ['arabic', 'english'],
  });

  const demoMaleTeacher2User = addMockUser({
    _id: 'mock-teacher-user-3',
    id: 'mock-teacher-user-3',
    name: 'الشيخ يوسف المنشاوي',
    email: 'teacher3@wahy.com',
    password: 'Teacher123456!',
    phone: '+201011114444',
    whatsappPhone: '+201011114444',
    gender: 'male',
    age: 31,
    bio: 'متخصص في تأسيس القراءة للأطفال بنور البيان وتحفيظ الصغار بأسلوب تربوي محبب.',
    role: 'teacher',
    isActive: true,
    emailVerified: true,
  });

  addMockTeacher({
    _id: 'mock-teacher-3',
    id: 'mock-teacher-3',
    user: demoMaleTeacher2User._id,
    personalInfo: {
      fullName: demoMaleTeacher2User.name,
      age: 31,
      gender: 'male',
      country: 'مصر',
      city: 'الإسكندرية',
      phone: '+201011114444',
      whatsapp: '+201011114444',
    },
    academicInfo: {
      university: 'جامعة الأزهر',
      faculty: 'كلية الدعوة الإسلامية',
      graduationYear: 2016,
      specialization: 'تأسيس القراءة وتحفيظ الأطفال',
      qualification: 'ليسانس الدعوة وإجازة حفص عن عاصم',
    },
    quranInfo: {
      memorizedParts: 30,
      teachingExperience: 6,
      numberOfIjazat: 1,
      ijazaType: 'حفص عن عاصم',
      specializations: ['children', 'tajweed', 'adults'],
    },
    rating: { average: 4.8, count: 14 },
    stats: { totalStudents: 39, completedSessions: 112 },
    media: {
      profilePhoto: '/images/plans/men-focused.jpg',
      introductionVideo: '/media/lesson-preview.mp4',
      recitationVideo: '/media/lesson-preview.mp4',
      teachingMethodVideo: '/media/lesson-preview.mp4',
      audioRecordings: [],
    },
    availabilityTimezone: 'Africa/Cairo',
    availability: [
      { day: 'saturday', slots: [{ startTime: '14:00', endTime: '18:00' }] },
      { day: 'monday', slots: [{ startTime: '17:00', endTime: '21:00' }] },
      { day: 'wednesday', slots: [{ startTime: '17:00', endTime: '21:00' }] },
    ],
    status: 'approved',
    isVerified: true,
    isFeatured: true,
    hourlyRate: 55,
    languages: ['arabic'],
  });

  const demoFemaleTeacherUser = addMockUser({
    _id: 'mock-teacher-user-2',
    id: 'mock-teacher-user-2',
    name: 'المعلمة فاطمة الزهراء',
    email: 'teacher2@wahy.com',
    password: 'Teacher123456!',
    phone: '+201011113333',
    whatsappPhone: '+201011113333',
    gender: 'female',
    age: 30,
    bio: 'معلمة تحفيظ وتأسيس أطفال ومجازة برواية حفص عن عاصم لقسم السيدات والفتيات.',
    role: 'teacher',
    isActive: true,
    emailVerified: true,
  });

  addMockTeacher({
    _id: 'mock-teacher-2',
    id: 'mock-teacher-2',
    user: demoFemaleTeacherUser._id,
    personalInfo: {
      fullName: demoFemaleTeacherUser.name,
      age: 30,
      gender: 'female',
      country: 'المملكة العربية السعودية',
      city: 'المدينة المنورة',
      phone: '+201011113333',
      whatsapp: '+201011113333',
    },
    academicInfo: {
      university: 'الجامعة الإسلامية',
      faculty: 'الدراسات القرآنية',
      graduationYear: 2017,
      specialization: 'التجويد وتأسيس الأطفال',
      qualification: 'بكالوريوس الدراسات الإسلامية',
    },
    quranInfo: {
      memorizedParts: 30,
      teachingExperience: 7,
      numberOfIjazat: 2,
      ijazaType: 'حفص عن عاصم',
      specializations: ['children', 'tajweed', 'women', 'ijaza'],
    },
    documents: {
      ijazatAvailable: true,
    },
    rating: { average: 4.9, count: 15 },
    stats: { totalStudents: 35, completedSessions: 94 },
    media: {
      profilePhoto: '',
      introductionVideo: '',
      recitationVideo: '/media/lesson-preview.mp4',
      teachingMethodVideo: '',
      audioRecordings: [],
    },
    availabilityTimezone: 'Asia/Riyadh',
    availability: [
      { day: 'saturday', slots: [{ startTime: '15:00', endTime: '19:00' }] },
      { day: 'monday', slots: [{ startTime: '16:00', endTime: '20:00' }] },
      { day: 'wednesday', slots: [{ startTime: '16:00', endTime: '20:00' }] },
    ],
    status: 'approved',
    isVerified: true,
    isFeatured: true,
    hourlyRate: 55,
    languages: ['arabic'],
  });

  const demoFemaleTeacher2User = addMockUser({
    _id: 'mock-teacher-user-4',
    id: 'mock-teacher-user-4',
    name: 'الأستاذة مريم الحافظ',
    email: 'teacher4@wahy.com',
    password: 'Teacher123456!',
    phone: '+201011115555',
    whatsappPhone: '+201011115555',
    gender: 'female',
    age: 33,
    bio: 'معلمة مجازة بالقراءات متخصصة في قسم السيدات وبرّ الوالدين والفتيات بأسلوب هادئ وصبور.',
    role: 'teacher',
    isActive: true,
    emailVerified: true,
  });

  addMockTeacher({
    _id: 'mock-teacher-4',
    id: 'mock-teacher-4',
    user: demoFemaleTeacher2User._id,
    personalInfo: {
      fullName: demoFemaleTeacher2User.name,
      age: 33,
      gender: 'female',
      country: 'مصر',
      city: 'القاهرة',
      phone: '+201011115555',
      whatsapp: '+201011115555',
    },
    academicInfo: {
      university: 'جامعة الأزهر',
      faculty: 'كلية الدراسات الإسلامية للبنات',
      graduationYear: 2015,
      specialization: 'القراءات والتجويد للسيدات',
      qualification: 'إجازة عالية في القراءات العشر',
    },
    quranInfo: {
      memorizedParts: 30,
      teachingExperience: 8,
      numberOfIjazat: 3,
      ijazaType: 'حفص وشعبة وورش',
      specializations: ['women', 'tajweed', 'ijaza', 'children'],
    },
    documents: {
      ijazatAvailable: true,
    },
    rating: { average: 4.9, count: 21 },
    stats: { totalStudents: 52, completedSessions: 145 },
    media: {
      profilePhoto: '',
      introductionVideo: '',
      recitationVideo: '/media/lesson-preview.mp4',
      teachingMethodVideo: '',
      audioRecordings: [],
    },
    availabilityTimezone: 'Africa/Cairo',
    availability: [
      { day: 'sunday', slots: [{ startTime: '10:00', endTime: '13:00' }, { startTime: '18:00', endTime: '21:00' }] },
      { day: 'tuesday', slots: [{ startTime: '17:00', endTime: '20:00' }] },
      { day: 'thursday', slots: [{ startTime: '16:00', endTime: '20:00' }] },
    ],
    status: 'approved',
    isVerified: true,
    isFeatured: true,
    hourlyRate: 60,
    languages: ['arabic', 'english'],
  });

  const demoStudent1 = addMockUser({
    _id: 'mock-student-1',
    id: 'mock-student-1',
    name: 'عمر خالد المنصوري',
    email: 'student1@wahy.com',
    password: 'Student123456!',
    phone: '+201022223333',
    whatsappPhone: '+201022223333',
    role: 'student',
    gender: 'male',
    enrollmentSection: 'men_children',
    age: 22,
    currentLevel: 'beginner',
    preferredTrack: 'memorization',
    memorizedJuz: 3,
    memorizationDetails: 'يحفظ جزء عم وتبارك وقد سمع',
    bio: 'طالب جامعي يرغب في إتقان الحفظ والتجويد',
    isActive: true,
    emailVerified: true,
    createdAt: new Date(),
  });

  const demoStudent2 = addMockUser({
    _id: 'mock-student-2',
    id: 'mock-student-2',
    name: 'يوسف أحمد الشافعي',
    email: 'student2@wahy.com',
    password: 'Student123456!',
    phone: '+201033334444',
    whatsappPhone: '+201033334444',
    role: 'student',
    gender: 'male',
    enrollmentSection: 'men_children',
    age: 19,
    currentLevel: 'intermediate',
    preferredTrack: 'tajweed_ijazah',
    memorizedJuz: 8,
    memorizationDetails: 'مراجعة وتثبيت مع أحكام التجويد',
    isActive: true,
    emailVerified: true,
    createdAt: new Date(),
  });

  const demoCircle = addMockCircle({
    _id: 'mock-circle-1',
    id: 'mock-circle-1',
    code: 'CIR-001',
    name: 'مجموعة الإمام حفص للتحفيظ والتجويد',
    status: 'forming',
    subscriptionPlanKey: 'group',
    subscriptionSection: 'men_children',
    track: 'memorization',
    level: 'beginner',
    gender: 'men',
    targetAgeGroup: 'adults',
    capacity: 8,
    teacher: 'mock-teacher-1',
    students: [demoStudent2._id],
    schedule: [
      { day: 'sunday', startTime: '19:00', endTime: '20:30' },
      { day: 'wednesday', startTime: '19:00', endTime: '20:30' },
    ],
    timezone: 'Africa/Cairo',
  });
  demoStudent2.circle = demoCircle._id;

  addMockSubscription({
    _id: 'mock-sub-1',
    student: demoStudent1._id,
    planKey: 'group',
    section: 'men_children',
    sessionCount: 8,
    sessionsUsed: 0,
    sessionsRemaining: 8,
    currency: 'EGP',
    pricePerSessionMinor: 5500,
    totalAmountMinor: 44000,
    status: 'awaiting_placement',
    preferredTeacher: 'mock-teacher-1',
    circle: null,
    paidAt: new Date(),
  });

  addMockSubscription({
    _id: 'mock-sub-2',
    student: demoStudent2._id,
    planKey: 'group',
    section: 'men_children',
    sessionCount: 8,
    sessionsUsed: 0,
    sessionsRemaining: 8,
    currency: 'EGP',
    pricePerSessionMinor: 5500,
    totalAmountMinor: 44000,
    status: 'placed',
    preferredTeacher: 'mock-teacher-1',
    circle: demoCircle._id,
    paidAt: new Date(),
    placedAt: new Date(),
  });

  portfolioItems.push(
    {
      _id: '507f1f77bcf86cd799439101',
      teacher: 'mock-teacher-1',
      teacherUser: 'mock-teacher-user-1',
      type: 'video_recitation',
      title: 'تلاوة خاشعة من سورة الشرح — تطبيق عملي لمخارج الحروف',
      description: 'نموذج تلاوة مجوّدة برواية حفص عن عاصم مع إبراز الوقف والابتداء والمدود الطبيعية والفرعية.',
      surah: 'سورة الشرح',
      riwayah: 'حفص عن عاصم',
      tags: ['تجويد', 'تلاوة'],
      mediaUrl: '/media/lesson-preview.mp4',
      mediaKind: 'video',
      mediaMime: 'video/mp4',
      durationSeconds: 74,
      isPinned: true,
      status: 'approved',
      playsCount: 184,
      likesCount: 41,
      publishedAt: new Date(Date.now() - 86400000 * 5),
      createdAt: new Date(Date.now() - 86400000 * 5),
    },
    {
      _id: '507f1f77bcf86cd799439102',
      teacher: 'mock-teacher-1',
      teacherUser: 'mock-teacher-user-1',
      type: 'lesson_clip',
      title: 'كيف تضبط أحكام الإخفاء الحقيقي والغنة في دقيقتين؟',
      description: 'شرح تطبيقي مبسّط يناسب الكبار والمبتدئين والمهندسين والأطباء الباحثين عن تصحيح تلاوة عملي.',
      surah: 'أحكام النون الساكنة',
      riwayah: 'حفص عن عاصم',
      tags: ['تجويد', 'شرح'],
      mediaUrl: '/media/lesson-preview.mp4',
      mediaKind: 'video',
      mediaMime: 'video/mp4',
      durationSeconds: 118,
      isPinned: true,
      status: 'approved',
      playsCount: 96,
      likesCount: 23,
      publishedAt: new Date(Date.now() - 86400000 * 3),
      createdAt: new Date(Date.now() - 86400000 * 3),
    },
    {
      _id: '507f1f77bcf86cd799439103',
      teacher: 'mock-teacher-1',
      teacherUser: 'mock-teacher-user-1',
      type: 'credential_post',
      title: 'إجازة بالسند المتصل في القراءات العشر الصغرى من طريق الشاطبية والدرة',
      description: 'تلقّى الشيخ الإجازة بالسند المتصل إلى رسول الله ﷺ من مشايخ الأزهر الشريف، وأجاز أكثر من 18 طالبًا وطالبة.',
      surah: '',
      riwayah: 'القراءات العشر الصغرى',
      tags: ['إجازة', 'سند متصل'],
      mediaUrl: '',
      mediaKind: 'none',
      isPinned: false,
      status: 'approved',
      playsCount: 38,
      likesCount: 19,
      publishedAt: new Date(Date.now() - 86400000 * 10),
      createdAt: new Date(Date.now() - 86400000 * 10),
    },
    {
      _id: '507f1f77bcf86cd799439104',
      teacher: 'mock-teacher-2',
      teacherUser: 'mock-teacher-user-2',
      type: 'video_recitation',
      title: 'تلاوة صوتية بموشن جرافيك — سورة الضحى (قسم السيدات)',
      description: 'تلاوة نموذجية لقسم السيدات والفتيات بخصوصية تامة مع بيان أحكام التفخيم والترقيق.',
      surah: 'سورة الضحى',
      riwayah: 'حفص عن عاصم',
      tags: ['قسم السيدات', 'تلاوة'],
      mediaUrl: '/media/lesson-preview.mp4',
      mediaKind: 'video',
      mediaMime: 'video/mp4',
      durationSeconds: 65,
      isMotionGraphicOrScreen: true,
      isPinned: true,
      status: 'approved',
      playsCount: 112,
      likesCount: 34,
      publishedAt: new Date(Date.now() - 86400000 * 4),
      createdAt: new Date(Date.now() - 86400000 * 4),
    },
  );
}

function getMockGuardianChildren(guardianUserId) {
  if (!guardianChildren.has(guardianUserId)) {
    guardianChildren.set(guardianUserId, []);
  }
  return guardianChildren.get(guardianUserId);
}

function addMockGuardianChild(guardianUserId, childData) {
  const current = getMockGuardianChildren(guardianUserId);
  const newChild = {
    studentId: childData.studentId || `mock-child-${Date.now()}`,
    name: childData.name || 'طالب جديد',
    email: childData.email || 'newchild@example.com',
    phone: childData.phone || '',
    avatar: null,
    relationship: childData.relationship || 'guardian',
    permissions: { viewProgress: true, viewGrades: true, viewAttendance: true, receiveNotifications: true },
    circle: {
      _id: 'mock-circle-2',
      name: 'حلقة الإمام عاصم (تحفيظ مكثف)',
      level: 'intermediate',
      schedule: 'الأحد والثلاثاء والخميس 06:00 م',
      capacity: 10
    },
    studentProfile: {
      plan: 'تحفيظ جزء عم',
      currentSurah: 'سورة النبأ',
      points: 100,
      streak: 1,
      level: 'مبتدئ'
    },
    attendance: { rate: 100, total: 1, attended: 1, excused: 0, absent: 0 },
    latestEvaluation: {
      memorizationScore: 10,
      tajweedScore: 9,
      surahRecited: 'النبأ',
      fromAyah: 1,
      toAyah: 10,
      nextHomework: 'حفظ الآيات 11 إلى 20',
      notes: 'بداية ممتازة ومبشرة',
      date: new Date()
    },
    coursesProgress: []
  };
  current.push(newChild);
  guardianChildren.set(guardianUserId, current);
  return newChild;
}

const sessionRsvps = new Map();

function setMockSessionRsvp(sessionId, rsvpData) {
  sessionRsvps.set(sessionId, rsvpData);
}

function getMockSessionRsvp(sessionId) {
  return sessionRsvps.get(sessionId) || null;
}

module.exports = {
  addMockUser,
  findMockUserByEmail,
  findMockUserByPhone,
  findMockUserById,
  updateMockUser,
  getMockUsers,
  deleteMockUser,
  addMockTeacher,
  findMockTeacherByUserId,
  findMockTeacherById,
  updateMockTeacher,
  deleteMockTeacher,
  getMockTeachers,
  getMockCircles,
  findMockCircleById,
  addMockCircle,
  updateMockCircle,
  deleteMockCircle,
  getMockSubscriptions,
  findMockSubscriptionById,
  addMockSubscription,
  updateMockSubscription,
  getMockGuardianChildren,
  addMockGuardianChild,
  setMockSessionRsvp,
  getMockSessionRsvp,
  tasks,
  withdrawals,
  portfolioItems,
};

