export interface CountryOption {
  code: string;
  ar: string;
  en: string;
}

export const COUNTRY_OPTIONS: CountryOption[] = [
  { code: 'EG', ar: 'مصر', en: 'Egypt' },
  { code: 'SA', ar: 'السعودية', en: 'Saudi Arabia' },
  { code: 'AE', ar: 'الإمارات', en: 'UAE' },
  { code: 'KW', ar: 'الكويت', en: 'Kuwait' },
  { code: 'QA', ar: 'قطر', en: 'Qatar' },
  { code: 'BH', ar: 'البحرين', en: 'Bahrain' },
  { code: 'OM', ar: 'عُمان', en: 'Oman' },
  { code: 'JO', ar: 'الأردن', en: 'Jordan' },
  { code: 'PS', ar: 'فلسطين', en: 'Palestine' },
  { code: 'LB', ar: 'لبنان', en: 'Lebanon' },
  { code: 'SY', ar: 'سوريا', en: 'Syria' },
  { code: 'IQ', ar: 'العراق', en: 'Iraq' },
  { code: 'YE', ar: 'اليمن', en: 'Yemen' },
  { code: 'MA', ar: 'المغرب', en: 'Morocco' },
  { code: 'TN', ar: 'تونس', en: 'Tunisia' },
  { code: 'DZ', ar: 'الجزائر', en: 'Algeria' },
  { code: 'LY', ar: 'ليبيا', en: 'Libya' },
  { code: 'SD', ar: 'السودان', en: 'Sudan' },
  { code: 'TR', ar: 'تركيا', en: 'Turkey' },
  { code: 'MY', ar: 'ماليزيا', en: 'Malaysia' },
  { code: 'ID', ar: 'إندونيسيا', en: 'Indonesia' },
  { code: 'PK', ar: 'باكستان', en: 'Pakistan' },
  { code: 'GB', ar: 'بريطانيا', en: 'United Kingdom' },
  { code: 'US', ar: 'أمريكا', en: 'United States' },
  { code: 'CA', ar: 'كندا', en: 'Canada' },
  { code: 'DE', ar: 'ألمانيا', en: 'Germany' },
  { code: 'FR', ar: 'فرنسا', en: 'France' },
];

export const GOVERNORATES_BY_COUNTRY: Record<string, string[]> = {
  'مصر': [
    'القاهرة', 'الجيزة', 'الإسكندرية', 'القليوبية', 'الدقهلية', 'الشرقية', 'المنوفية',
    'الغربية', 'البحيرة', 'كفر الشيخ', 'دمياط', 'بورسعيد', 'الإسماعيلية', 'السويس',
    'الفيوم', 'بني سويف', 'المنيا', 'أسيوط', 'سوهاج', 'قنا', 'الأقصر', 'أسوان',
    'البحر الأحمر', 'الوادي الجديد', 'مطروح', 'شمال سيناء', 'جنوب سيناء',
  ],
  'السعودية': [
    'الرياض', 'مكة المكرمة', 'المدينة المنورة', 'جدة', 'الدمام والخبر', 'المنطقة الشرقية',
    'القصيم', 'عسير', 'تبوك', 'حائل', 'جازان', 'نجران', 'الباحة', 'الجوف', 'الحدود الشمالية',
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

export function getGovernoratesForCountry(countryAr: string): string[] {
  return GOVERNORATES_BY_COUNTRY[countryAr] || GOVERNORATES_BY_COUNTRY['مصر'];
}

export interface IjazahOption {
  id: string;
  ar: string;
  en: string;
}

export const IJAZAH_OPTIONS: IjazahOption[] = [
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
] as const;

export function parseSelectedIjazatIds(ijazaType?: string | null): string[] {
  const raw = String(ijazaType || '').trim();
  if (!raw) return [];
  const lower = raw.toLowerCase();
  return IJAZAH_OPTIONS.filter(
    (opt) => raw.includes(opt.ar) || lower.includes(opt.en.toLowerCase()) || lower.includes(opt.id)
  ).map((opt) => opt.id);
}

export function formatSelectedIjazatText(ids: string[]): string {
  return ids
    .map((id) => IJAZAH_OPTIONS.find((opt) => opt.id === id)?.ar)
    .filter(Boolean)
    .join('، ');
}
