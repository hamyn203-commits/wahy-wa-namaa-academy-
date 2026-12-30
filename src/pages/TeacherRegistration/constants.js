import { User, Mail, Lock, Video, CheckCircle } from 'lucide-react';

export const STEPS = [
  { id: 1, shortKey: 's1Short', fullKey: 's1Full', title: 'بياناتك', fullTitle: 'البيانات الشخصية والخبرة القرآنية', icon: User },
  { id: 2, shortKey: 's3Short', fullKey: 's3Full', title: 'حسابك', fullTitle: 'البريد الإلكتروني وكلمة المرور', icon: Lock },
  { id: 3, shortKey: 's4Short', fullKey: 's4Full', title: 'التلاوة والملف', fullTitle: 'نموذج التلاوة وصورة الملف', icon: Video },
  { id: 4, shortKey: 's2Short', fullKey: 's2Full', title: 'تأكيد البريد', fullTitle: 'تأكيد البريد الإلكتروني', icon: Mail },
  { id: 5, shortKey: 's5Short', fullKey: 's5Full', title: 'إرسال', fullTitle: 'المراجعة والإرسال', icon: CheckCircle },
];

export const COUNTRY_OPTIONS = [
  { code: 'EG', value: 'مصر' },
  { code: 'SA', value: 'السعودية' },
  { code: 'AE', value: 'الإمارات' },
  { code: 'KW', value: 'الكويت' },
  { code: 'QA', value: 'قطر' },
  { code: 'BH', value: 'البحرين' },
  { code: 'OM', value: 'عُمان' },
  { code: 'JO', value: 'الأردن' },
  { code: 'PS', value: 'فلسطين' },
  { code: 'LB', value: 'لبنان' },
  { code: 'SY', value: 'سوريا' },
  { code: 'IQ', value: 'العراق' },
  { code: 'YE', value: 'اليمن' },
  { code: 'MA', value: 'المغرب' },
  { code: 'TN', value: 'تونس' },
  { code: 'DZ', value: 'الجزائر' },
  { code: 'LY', value: 'ليبيا' },
  { code: 'SD', value: 'السودان' },
  { code: 'TR', value: 'تركيا' },
  { code: 'MY', value: 'ماليزيا' },
  { code: 'ID', value: 'إندونيسيا' },
  { code: 'PK', value: 'باكستان' },
  { code: 'GB', value: 'بريطانيا' },
  { code: 'US', value: 'أمريكا' },
  { code: 'CA', value: 'كندا' },
  { code: 'DE', value: 'ألمانيا' },
  { code: 'FR', value: 'فرنسا' },
];

export const COUNTRIES = COUNTRY_OPTIONS.map((item) => item.value);

export const GOVERNORATES_BY_COUNTRY = {
  'مصر': [
    'القاهرة',
    'الجيزة',
    'الإسكندرية',
    'القليوبية',
    'الدقهلية',
    'الشرقية',
    'المنوفية',
    'الغربية',
    'البحيرة',
    'كفر الشيخ',
    'دمياط',
    'بورسعيد',
    'الإسماعيلية',
    'السويس',
    'الفيوم',
    'بني سويف',
    'المنيا',
    'أسيوط',
    'سوهاج',
    'قنا',
    'الأقصر',
    'أسوان',
    'البحر الأحمر',
    'الوادي الجديد',
    'مطروح',
    'شمال سيناء',
    'جنوب سيناء',
  ],
  'السعودية': [
    'الرياض',
    'مكة المكرمة',
    'المدينة المنورة',
    'جدة',
    'الدمام والخبر',
    'المنطقة الشرقية',
    'القصيم',
    'عسير',
    'تبوك',
    'حائل',
    'جازان',
    'نجران',
    'الباحة',
    'الجوف',
    'الحدود الشمالية',
  ],
  'الإمارات': ['دبي', 'أبوظبي', 'الشارقة', 'عجمان', 'رأس الخيمة', 'الفجيرة', 'أم القيوين'],
  'الكويت': ['العاصمة', 'حولي', 'الفروانية', 'الأحمدي', 'الجهراء', 'مبارك الكبير'],
  'قطر': ['الدوحة', 'الريان', 'الوكرة', 'الخور', 'أم صلال', 'الشمال'],
  'البحرين': ['المنامة (العاصمة)', 'المحرق', 'الشمالية', 'الجنوبية'],
  'عُمان': ['مسقط', 'ظفار (صلالة)', 'الباطنة', 'الداخلية', 'الشرقية', 'الظاهرة', 'البريمي'],
  'الأردن': ['عمّان', 'إربد', 'الزرقاء', 'العقبة', 'البلقاء', 'الكرك', 'المفرق', 'مادبا', 'جرش', 'عجلون'],
  'فلسطين': ['القدس', 'غزة', 'رام الله والبيرة', 'الخليل', 'نابلس', 'جنين', 'طولكرم', 'بيت لحم', 'قلقيلية'],
  'لبنان': ['بيروت', 'طرابلس', 'صيدا', 'جبل لبنان', 'البقاع', 'الشمال', 'الجنوب'],
  'سوريا': ['دمشق', 'ريف دمشق', 'حلب', 'حمص', 'حماة', 'اللاذقية', 'إدلب', 'درعا', 'دير الزور'],
  'العراق': ['بغداد', 'البصرة', 'نينوى (الموصل)', 'أربيل', 'الأنبار', 'النجف', 'كربلاء', 'السليمانية', 'كركوك'],
  'اليمن': ['صنعاء', 'عدن', 'تعز', 'حضرموت', 'الحديدة', 'إب', 'مأرب'],
  'المغرب': ['الرباط', 'الدار البيضاء', 'فاس', 'مراكش', 'طنجة', 'أكادير', 'مكناس', 'وجدة', 'تطوان'],
  'تونس': ['تونس العاصمة', 'صفاقس', 'سوسة', 'القيروان', 'بنزرت', 'المنستير', 'نابل', 'قابس'],
  'الجزائر': ['الجزائر العاصمة', 'وهران', 'قسنطينة', 'سطيف', 'عنابة', 'تلمسان', 'بجاية', 'البليدة'],
  'ليبيا': ['طرابلس', 'بنغازي', 'مصراتة', 'الزاوية', 'سبها', 'البيضاء'],
  'السودان': ['الخرطوم', 'أم درمان', 'بورتسودان', 'مدني (الجزيرة)', 'الأبيض', 'كسلا', 'عطبرة'],
  'تركيا': ['إسطنبول', 'أنقرة', 'إزمير', 'بورصة', 'أنطاليا', 'قونية', 'غازي عنتاب', 'مرسين'],
  'ماليزيا': ['كوالالمبور', 'سيلانغور', 'بينانغ', 'جوهور', 'ملقا', 'بيراك'],
  'إندونيسيا': ['جاكرتا', 'باندونغ', 'سورابايا', 'يوجياكرتا', 'ميدان', 'ماكاسار'],
  'باكستان': ['إسلام آباد', 'كراتشي', 'لاهور', 'راولبندي', 'فيصل آباد', 'ملتان', 'بيشاور'],
  'بريطانيا': ['لندن', 'برمنغهام', 'مانشستر', 'ليدز', 'ليفربول', 'إدنبرة', 'غلاسكو'],
  'أمريكا': ['نيويورك', 'تكساس', 'كاليفورنيا', 'إلينوي (شيكاغو)', 'ميشيغان', 'فيرجينيا', 'فلوريدا', 'نيوجيرسي'],
  'كندا': ['أونتاريو (تورنتو)', 'كيبيك (مونتريال)', 'ألبرتا (كالغاري)', 'كولومبيا البريطانية (فانكوفر)'],
  'ألمانيا': ['برلين', 'ميونخ', 'فرانكفورت', 'هامبورغ', 'كولونيا', 'دوسلدورف', 'شتوتغارت'],
  'فرنسا': ['باريس', 'ليون', 'مرسيليا', 'تولوز', 'ليل', 'ستراسبورغ', 'بوردو'],
};

export function getGovernoratesForCountry(countryValue) {
  return GOVERNORATES_BY_COUNTRY[countryValue] || GOVERNORATES_BY_COUNTRY['مصر'];
}

export function countryLabel(value, tr) {
  const match = COUNTRY_OPTIONS.find((item) => item.value === value || item.code === value);
  if (!match) return value || '';
  return tr?.countries?.[match.code] || match.value;
}

export const IJAZAH_OPTIONS = [
  { id: 'hafs', ar: 'رواية حفص عن عاصم', en: 'Hafs an Asim' },
  { id: 'shubah', ar: 'رواية شعبة عن عاصم', en: 'Shubah an Asim' },
  { id: 'warsh', ar: 'رواية ورش عن نافع', en: 'Warsh an Nafi' },
  { id: 'qalun', ar: 'رواية قالون عن نافع', en: 'Qalun an Nafi' },
  { id: 'ibn_kathir', ar: 'قراءة ابن كثير المكي', en: 'Qiraat Ibn Kathir' },
  { id: 'abu_amr', ar: 'قراءة أبي عمرو البصري', en: 'Qiraat Abu Amr' },
  { id: 'ibn_amir', ar: 'قراءة ابن عامر الشامي', en: 'Qiraat Ibn Amir' },
  { id: 'hamzah', ar: 'قراءة حمزة الكوفي', en: 'Qiraat Hamzah' },
  { id: 'kisai', ar: 'قراءة الكسائي', en: 'Qiraat Al-Kisai' },
  { id: 'sabaa', ar: 'القراءات السبع', en: 'Seven Qiraat' },
  { id: 'ashr_sughra', ar: 'القراءات العشر الصغرى', en: 'Ten Minor Qiraat' },
  { id: 'ashr_kubra', ar: 'القراءات العشر الكبرى', en: 'Ten Major Qiraat' },
  { id: 'tuhfah', ar: 'متن تحفة الأطفال', en: 'Tuhfat Al-Atfal' },
  { id: 'jazariyyah', ar: 'متن المقدمة الجزرية', en: 'Al-Jazariyyah' },
];

export const EXPERIENCE_OPTIONS = [
  { value: 0, ar: 'أقل من سنة', en: 'Under 1 year' },
  { value: 2, ar: '1 – 2 سنوات', en: '1–2 years' },
  { value: 4, ar: '3 – 5 سنوات', en: '3–5 years' },
  { value: 8, ar: '6 – 10 سنوات', en: '6–10 years' },
  { value: 12, ar: 'أكثر من 10 سنوات', en: '10+ years' },
];

export const UNIVERSITY_PRESETS = [
  { value: 'جامعة الأزهر الشريف', ar: 'جامعة الأزهر الشريف', en: 'Al-Azhar University' },
  { value: 'معهد القراءات الأزهري', ar: 'معهد القراءات الأزهري', en: 'Al-Azhar Qiraat Institute' },
  { value: 'كلية دار العلوم', ar: 'كلية دار العلوم', en: 'Dar Al-Uloom Faculty' },
  { value: 'كلية الشريعة / أصول الدين', ar: 'كلية الشريعة / أصول الدين', en: 'Sharia / Usul Al-Din' },
  { value: 'الجامعة الإسلامية بالمدينة المنورة', ar: 'الجامعة الإسلامية بالمدينة', en: 'Islamic University of Madinah' },
  { value: 'كلية التربية / الآداب', ar: 'كلية التربية / الآداب', en: 'Education / Arts Faculty' },
];

export const AGE_OPTIONS = Array.from({ length: 58 }, (_, i) => 18 + i);

const CURRENT_YEAR = new Date().getFullYear();
export const GRADUATION_YEAR_OPTIONS = Array.from(
  { length: CURRENT_YEAR + 1 - 1975 + 1 },
  (_, i) => CURRENT_YEAR + 1 - i
);

export const BIO_TEMPLATES = [
  {
    id: 'adults_tajweed',
    arLabel: 'قالب التجويد للكبار والمشغولين',
    enLabel: 'Adults & Tajweed Template',
    ar: 'معلّم قرآن كريم وتجويد عملي بأسلوب ميسّر وواضح يناسب المشغولين والمبتدئين والمتقدمين، مع خطة حفظ ومراجعة متدرّجة تضمن الثبات والإتقان.',
    en: 'Certified Quran & practical Tajweed tutor with a calm, structured method tailored for busy professionals and learners at every level.',
  },
  {
    id: 'kids_foundation',
    arLabel: 'قالب تأسيس الأطفال والقاعدة النورانية',
    enLabel: 'Kids & Foundation Template',
    ar: 'متخصّص في تأسيس الأطفال بالقراءة والقاعدة النورانية وتحفيظ القرآن بأسلوب محبّب وتفاعلي يزرع حب كتاب الله في قلوب الأبناء مع متابعة دورية لولي الأمر.',
    en: 'Specialized in teaching children Quran reading (Noorani Qaida) and memorization through an encouraging, interactive approach with regular parent updates.',
  },
  {
    id: 'ijazah_sanad',
    arLabel: 'قالب الإقراء والإجازة بالسند',
    enLabel: 'Ijazah & Sanad Template',
    ar: 'مقرئ مجاز بالسند المتصل إلى رسول الله ﷺ، أُشرف على ختمات العرض والتحقيق وضبط مخارج الحروف وأصول الرواية ومتون التجويد للراغبين في الإتقان ونيل الإجازة.',
    en: 'Certified Mujiz scholar with connected Sanad, guiding full Khatmah recitation, precision Tajweed, and classical Ijazah preparation.',
  },
];

export const SPECIALIZATION_OPTIONS = [
  { id: 'tajweed', label: 'أحكام التجويد' },
  { id: 'children', label: 'تحفيظ الأطفال' },
  { id: 'adults', label: 'تحفيظ الكبار' },
  { id: 'women', label: 'تحفيظ السيدات والفتيات' },
  { id: 'ijaza', label: 'الإقراء والإجازات' },
  { id: 'non-arabic', label: 'تأسيس غير الناطقين بالعربية' },
  { id: 'arabic-language', label: 'اللغة العربية والقاعدة النورانية' },
];

export const LANGUAGE_OPTIONS = [
  { id: 'arabic', label: 'العربية' },
  { id: 'english', label: 'الإنجليزية' },
  { id: 'french', label: 'الفرنسية' },
  { id: 'german', label: 'الألمانية' },
  { id: 'turkish', label: 'التركية' },
  { id: 'urdu', label: 'الأردية' },
  { id: 'indonesian', label: 'الإندونيسية' },
  { id: 'malay', label: 'الملايوية' },
];

export const TASK_TYPES = [
  { id: 'memorization', label: 'حفظ جديد' },
  { id: 'review-recent', label: 'مراجعة قريبة' },
  { id: 'review-far', label: 'مراجعة بعيدة' },
  { id: 'audio', label: 'تسجيل صوتي' },
  { id: 'test', label: 'اختبار' },
];

export const INITIAL_FORM = {
  bio: '',
  personalInfo: {
    fullName: '',
    age: '25',
    gender: 'male',
    country: 'مصر',
    city: 'القاهرة',
    address: '',
    phone: '',
    whatsapp: '',
    whatsappSameAsPhone: true,
    telegram: '',
  },
  academicInfo: {
    university: 'جامعة الأزهر الشريف',
    graduationYear: String(CURRENT_YEAR),
  },
  quranInfo: {
    teachingExperience: 2,
    selectedIjazat: [],
    numberOfIjazat: 0,
    ijazaType: '',
    specializations: ['tajweed'],
  },
  languages: ['arabic'],
  documentAvailability: {
    graduationCertificate: null,
    tajweedCertificates: null,
    ijazat: null,
  },
};

export const DRAFT_KEY = 'teacher_registration_draft';
export const STATUS_TOKEN_KEY = 'teacher_application_status_token';

export const VIDEO_GUIDE_KEYS = [
  { key: 'duration', fallback: 'مدة المقطع من دقيقة إلى 3 دقائق' },
  { key: 'clearAudio', fallback: 'صوتك واضح ونقي بدون ضوضاء خلفية' },
  { key: 'readQuran', fallback: 'اقرأ من المصحف أو من حفظك — تلاوة قرآنية متقنة' },
  { key: 'formats', fallback: 'صيغة الفيديو: MP4 أو WebM أو MOV (والمعلمات يمكنهن رفع صوت MP3 / M4A / WAV)' },
  { key: 'maxSize', fallback: 'الحد الأقصى للملف: 100 MB' },
];

export const VIDEO_GUIDE = VIDEO_GUIDE_KEYS.map((item) => item.fallback);
