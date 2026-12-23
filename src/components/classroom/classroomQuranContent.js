/**
 * Pure Quranic & Arabic linguistic content constants for the live classroom.
 * Kept separate from UI chrome so sacred Quranic verses, Surah names, Arabic alphabet
 * drills, and authentic Duas remain in Uthmani/Arabic script regardless of UI locale.
 */

export const BISMILLAH_UTHMANI = 'بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ';

export const CLOSING_KAFFARAH_DUA_AR =
  '«سُبْحَانَكَ اللَّهُمَّ وَبِحَمْدِكَ، أَشْهَدُ أَنْ لَا إِلَٰهَ إِلَّا أَنْتَ، أَسْتَغْفِرُكَ وَأَتُوبُ إِلَيْكَ»';

export const DEFAULT_WHITEBOARD_AYAH_AR = 'بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ';
export const DEFAULT_TRACING_LETTER_AR = 'ب';
export const DEFAULT_MAKHARIJ_LETTER_AR = 'ق';

export const QAIDA_LETTERS_LIST = [
  'ب', 'ت', 'ث', 'ج', 'ح', 'خ', 'د', 'ذ', 'ر', 'ز', 'س', 'ش', 'ص',
  'ض', 'ط', 'ظ', 'ع', 'غ', 'ف', 'ق', 'ك', 'ل', 'م', 'ن', 'هـ', 'و', 'ي',
];

export const MISTAKE_CLASS_BY_TYPE = {
  memorization: 'has-mistake-memorization',
  tajweed: 'has-mistake-tajweed',
  tashkeel: 'has-mistake-tashkeel',
};

export function fmtTpl(template, vars = {}) {
  return String(template || '').replace(/\{(\w+)\}/g, (_, key) =>
    vars[key] !== undefined && vars[key] !== null ? String(vars[key]) : ''
  );
}

export const QURAN_SURAHS = [
  { id: 1, name: 'الفاتحة', startPage: 1, verses: 7, type: 'مكية', place: 'makki' },
  { id: 2, name: 'البقرة', startPage: 2, verses: 286, type: 'مدنية', place: 'madani' },
  { id: 3, name: 'آل عمران', startPage: 50, verses: 200, type: 'مدنية', place: 'madani' },
  { id: 4, name: 'النساء', startPage: 77, verses: 176, type: 'مدنية', place: 'madani' },
  { id: 5, name: 'المائدة', startPage: 106, verses: 120, type: 'مدنية', place: 'madani' },
  { id: 6, name: 'الأنعام', startPage: 128, verses: 165, type: 'مكية', place: 'makki' },
  { id: 7, name: 'الأعراف', startPage: 151, verses: 206, type: 'مكية', place: 'makki' },
  { id: 8, name: 'الأنفال', startPage: 177, verses: 75, type: 'مدنية', place: 'madani' },
  { id: 9, name: 'التوبة', startPage: 187, verses: 129, type: 'مدنية', place: 'madani' },
  { id: 10, name: 'يونس', startPage: 208, verses: 109, type: 'مكية', place: 'makki' },
  { id: 11, name: 'هود', startPage: 221, verses: 123, type: 'مكية', place: 'makki' },
  { id: 12, name: 'يوسف', startPage: 235, verses: 111, type: 'مكية', place: 'makki' },
  { id: 13, name: 'الرعد', startPage: 249, verses: 43, type: 'مدنية', place: 'madani' },
  { id: 14, name: 'إبراهيم', startPage: 255, verses: 52, type: 'مكية', place: 'makki' },
  { id: 15, name: 'الحجر', startPage: 262, verses: 99, type: 'مكية', place: 'makki' },
  { id: 16, name: 'النحل', startPage: 267, verses: 128, type: 'مكية', place: 'makki' },
  { id: 17, name: 'الإسراء', startPage: 282, verses: 111, type: 'مكية', place: 'makki' },
  { id: 18, name: 'الكهف', startPage: 293, verses: 110, type: 'مكية', place: 'makki' },
  { id: 19, name: 'مريم', startPage: 305, verses: 98, type: 'مكية', place: 'makki' },
  { id: 20, name: 'طه', startPage: 312, verses: 135, type: 'مكية', place: 'makki' },
  { id: 21, name: 'الأنبياء', startPage: 322, verses: 112, type: 'مكية', place: 'makki' },
  { id: 22, name: 'الحج', startPage: 332, verses: 78, type: 'مدنية', place: 'madani' },
  { id: 23, name: 'المؤمنون', startPage: 342, verses: 118, type: 'مكية', place: 'makki' },
  { id: 24, name: 'النور', startPage: 350, verses: 64, type: 'مدنية', place: 'madani' },
  { id: 25, name: 'الفرقان', startPage: 359, verses: 77, type: 'مكية', place: 'makki' },
  { id: 26, name: 'الشعراء', startPage: 367, verses: 227, type: 'مكية', place: 'makki' },
  { id: 27, name: 'النمل', startPage: 377, verses: 93, type: 'مكية', place: 'makki' },
  { id: 28, name: 'القصص', startPage: 385, verses: 88, type: 'مكية', place: 'makki' },
  { id: 29, name: 'العنكبوت', startPage: 396, verses: 69, type: 'مكية', place: 'makki' },
  { id: 30, name: 'الروم', startPage: 404, verses: 60, type: 'مكية', place: 'makki' },
  { id: 31, name: 'لقمان', startPage: 411, verses: 34, type: 'مكية', place: 'makki' },
  { id: 32, name: 'السجدة', startPage: 415, verses: 30, type: 'مكية', place: 'makki' },
  { id: 33, name: 'الأحزاب', startPage: 418, verses: 73, type: 'مدنية', place: 'madani' },
  { id: 34, name: 'سبأ', startPage: 428, verses: 54, type: 'مكية', place: 'makki' },
  { id: 35, name: 'فاطر', startPage: 434, verses: 45, type: 'مكية', place: 'makki' },
  { id: 36, name: 'يس', startPage: 440, verses: 83, type: 'مكية', place: 'makki' },
  { id: 37, name: 'الصافات', startPage: 446, verses: 182, type: 'مكية', place: 'makki' },
  { id: 38, name: 'ص', startPage: 453, verses: 88, type: 'مكية', place: 'makki' },
  { id: 39, name: 'الزمر', startPage: 458, verses: 75, type: 'مكية', place: 'makki' },
  { id: 40, name: 'غافر', startPage: 467, verses: 85, type: 'مكية', place: 'makki' },
  { id: 41, name: 'فصلت', startPage: 477, verses: 54, type: 'مكية', place: 'makki' },
  { id: 42, name: 'الشورى', startPage: 483, verses: 53, type: 'مكية', place: 'makki' },
  { id: 43, name: 'الزخرف', startPage: 489, verses: 89, type: 'مكية', place: 'makki' },
  { id: 44, name: 'الدخان', startPage: 496, verses: 59, type: 'مكية', place: 'makki' },
  { id: 45, name: 'الجاثية', startPage: 499, verses: 37, type: 'مكية', place: 'makki' },
  { id: 46, name: 'الأحقاف', startPage: 502, verses: 35, type: 'مكية', place: 'makki' },
  { id: 47, name: 'محمد', startPage: 507, verses: 38, type: 'مدنية', place: 'madani' },
  { id: 48, name: 'الفتح', startPage: 511, verses: 29, type: 'مدنية', place: 'madani' },
  { id: 49, name: 'الحجرات', startPage: 515, verses: 18, type: 'مدنية', place: 'madani' },
  { id: 50, name: 'ق', startPage: 518, verses: 45, type: 'مكية', place: 'makki' },
  { id: 51, name: 'الذاريات', startPage: 520, verses: 60, type: 'مكية', place: 'makki' },
  { id: 52, name: 'الطور', startPage: 523, verses: 49, type: 'مكية', place: 'makki' },
  { id: 53, name: 'النجم', startPage: 526, verses: 62, type: 'مكية', place: 'makki' },
  { id: 54, name: 'القمر', startPage: 528, verses: 55, type: 'مكية', place: 'makki' },
  { id: 55, name: 'الرحمن', startPage: 531, verses: 78, type: 'مدنية', place: 'madani' },
  { id: 56, name: 'الواقعة', startPage: 534, verses: 96, type: 'مكية', place: 'makki' },
  { id: 57, name: 'الحديد', startPage: 537, verses: 29, type: 'مدنية', place: 'madani' },
  { id: 58, name: 'المجادلة', startPage: 542, verses: 22, type: 'مدنية', place: 'madani' },
  { id: 59, name: 'الحشر', startPage: 545, verses: 24, type: 'مدنية', place: 'madani' },
  { id: 60, name: 'الممتحنة', startPage: 549, verses: 13, type: 'مدنية', place: 'madani' },
  { id: 61, name: 'الصف', startPage: 551, verses: 14, type: 'مدنية', place: 'madani' },
  { id: 62, name: 'الجمعة', startPage: 553, verses: 11, type: 'مدنية', place: 'madani' },
  { id: 63, name: 'المنافقون', startPage: 554, verses: 11, type: 'مدنية', place: 'madani' },
  { id: 64, name: 'التغابن', startPage: 556, verses: 18, type: 'مدنية', place: 'madani' },
  { id: 65, name: 'الطلاق', startPage: 558, verses: 12, type: 'مدنية', place: 'madani' },
  { id: 66, name: 'التحريم', startPage: 560, verses: 12, type: 'مدنية', place: 'madani' },
  { id: 67, name: 'الملك', startPage: 562, verses: 30, type: 'مكية', place: 'makki' },
  { id: 68, name: 'القلم', startPage: 564, verses: 52, type: 'مكية', place: 'makki' },
  { id: 69, name: 'الحاقة', startPage: 566, verses: 52, type: 'مكية', place: 'makki' },
  { id: 70, name: 'المعارج', startPage: 568, verses: 44, type: 'مكية', place: 'makki' },
  { id: 71, name: 'نوح', startPage: 570, verses: 28, type: 'مكية', place: 'makki' },
  { id: 72, name: 'الجن', startPage: 572, verses: 28, type: 'مكية', place: 'makki' },
  { id: 73, name: 'المزمل', startPage: 574, verses: 20, type: 'مكية', place: 'makki' },
  { id: 74, name: 'المدثر', startPage: 575, verses: 56, type: 'مكية', place: 'makki' },
  { id: 75, name: 'القيامة', startPage: 577, verses: 40, type: 'مكية', place: 'makki' },
  { id: 76, name: 'الإنسان', startPage: 578, verses: 31, type: 'مدنية', place: 'madani' },
  { id: 77, name: 'المرسلات', startPage: 580, verses: 50, type: 'مكية', place: 'makki' },
  { id: 78, name: 'النبأ', startPage: 582, verses: 40, type: 'مكية', place: 'makki' },
  { id: 79, name: 'النازعات', startPage: 583, verses: 46, type: 'مكية', place: 'makki' },
  { id: 80, name: 'عبس', startPage: 585, verses: 42, type: 'مكية', place: 'makki' },
  { id: 81, name: 'التكوير', startPage: 586, verses: 29, type: 'مكية', place: 'makki' },
  { id: 82, name: 'الانفطار', startPage: 587, verses: 19, type: 'مكية', place: 'makki' },
  { id: 83, name: 'المطففين', startPage: 587, verses: 36, type: 'مكية', place: 'makki' },
  { id: 84, name: 'الانشقاق', startPage: 589, verses: 25, type: 'مكية', place: 'makki' },
  { id: 85, name: 'البروج', startPage: 590, verses: 22, type: 'مكية', place: 'makki' },
  { id: 86, name: 'الطارق', startPage: 591, verses: 17, type: 'مكية', place: 'makki' },
  { id: 87, name: 'الأعلى', startPage: 591, verses: 19, type: 'مكية', place: 'makki' },
  { id: 88, name: 'الغاشية', startPage: 592, verses: 26, type: 'مكية', place: 'makki' },
  { id: 89, name: 'الفجر', startPage: 593, verses: 30, type: 'مكية', place: 'makki' },
  { id: 90, name: 'البلد', startPage: 594, verses: 20, type: 'مكية', place: 'makki' },
  { id: 91, name: 'الشمس', startPage: 595, verses: 15, type: 'مكية', place: 'makki' },
  { id: 92, name: 'الليل', startPage: 595, verses: 21, type: 'مكية', place: 'makki' },
  { id: 93, name: 'الضحى', startPage: 596, verses: 11, type: 'مكية', place: 'makki' },
  { id: 94, name: 'الشرح', startPage: 596, verses: 8, type: 'مكية', place: 'makki' },
  { id: 95, name: 'التين', startPage: 597, verses: 8, type: 'مكية', place: 'makki' },
  { id: 96, name: 'العلق', startPage: 597, verses: 19, type: 'مكية', place: 'makki' },
  { id: 97, name: 'القدر', startPage: 598, verses: 5, type: 'مكية', place: 'makki' },
  { id: 98, name: 'البينة', startPage: 598, verses: 8, type: 'مدنية', place: 'madani' },
  { id: 99, name: 'الزلزلة', startPage: 599, verses: 8, type: 'مدنية', place: 'madani' },
  { id: 100, name: 'العاديات', startPage: 599, verses: 11, type: 'مكية', place: 'makki' },
  { id: 101, name: 'القارعة', startPage: 600, verses: 11, type: 'مكية', place: 'makki' },
  { id: 102, name: 'التكاثر', startPage: 600, verses: 8, type: 'مكية', place: 'makki' },
  { id: 103, name: 'العصر', startPage: 601, verses: 3, type: 'مكية', place: 'makki' },
  { id: 104, name: 'الهمزة', startPage: 601, verses: 9, type: 'مكية', place: 'makki' },
  { id: 105, name: 'الفيل', startPage: 601, verses: 5, type: 'مكية', place: 'makki' },
  { id: 106, name: 'قريش', startPage: 602, verses: 4, type: 'مكية', place: 'makki' },
  { id: 107, name: 'الماعون', startPage: 602, verses: 7, type: 'مكية', place: 'makki' },
  { id: 108, name: 'الكوثر', startPage: 602, verses: 3, type: 'مكية', place: 'makki' },
  { id: 109, name: 'الكافرون', startPage: 603, verses: 6, type: 'مكية', place: 'makki' },
  { id: 110, name: 'النصر', startPage: 603, verses: 3, type: 'مدنية', place: 'madani' },
  { id: 111, name: 'المسد', startPage: 603, verses: 5, type: 'مكية', place: 'makki' },
  { id: 112, name: 'الإخلاص', startPage: 604, verses: 4, type: 'مكية', place: 'makki' },
  { id: 113, name: 'الفلق', startPage: 604, verses: 5, type: 'مكية', place: 'makki' },
  { id: 114, name: 'الناس', startPage: 604, verses: 6, type: 'مكية', place: 'makki' },
];

export const SAMPLE_PAGE_VERSES = {
  1: {
    surahName: 'سورة الفاتحة',
    isBismillah: false,
    verses: [
      { num: 1, surahNum: 1, key: '1:1', text: 'بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ' },
      { num: 2, surahNum: 1, key: '1:2', text: 'الْحَمْدُ لِلَّهِ رَبِّ الْعَالَمِينَ' },
      { num: 3, surahNum: 1, key: '1:3', text: 'الرَّحْمَٰنِ الرَّحِيمِ' },
      { num: 4, surahNum: 1, key: '1:4', text: 'مَالِكِ يَوْمِ الدِّينِ' },
      { num: 5, surahNum: 1, key: '1:5', text: 'إِيَّاكَ نَعْبُدُ وَإِيَّاكَ نَسْتَعِينُ' },
      { num: 6, surahNum: 1, key: '1:6', text: 'اهْدِنَا الصِّرَاطَ الْمُسْتَقِيمَ' },
      { num: 7, surahNum: 1, key: '1:7', text: 'صِرَاطَ الَّذِينَ أَنْعَمْتَ عَلَيْهِمْ غَيْرِ الْمَغْضُوبِ عَلَيْهِمْ وَلَا الضَّالِّينَ' },
    ],
  },
  2: {
    surahName: 'سورة البقرة',
    isBismillah: true,
    verses: [
      { num: 1, surahNum: 2, key: '2:1', text: 'الم' },
      { num: 2, surahNum: 2, key: '2:2', text: 'ذَٰلِكَ الْكِتَابُ لَا رَيْبَ ۛ فِيهِ ۛ هُدًى لِّلْمُتَّقِينَ' },
      { num: 3, surahNum: 2, key: '2:3', text: 'الَّذِينَ يُؤْمِنُونَ بِالْغَيْبِ وَيُقِيمُونَ الصَّلَاةَ وَمِمَّا رَزَقْنَاهُمْ يُنفِقُونَ' },
      { num: 4, surahNum: 2, key: '2:4', text: 'وَالَّذِينَ يُؤْمِنُونَ بِمَا أُنزِلَ إِلَيْكَ وَمَا أُنزِلَ مِن قَبْلِكَ وَبِالْآخِرَةِ هُمْ يُوقِنُونَ' },
      { num: 5, surahNum: 2, key: '2:5', text: 'أُولَٰئِكَ عَلَىٰ هُدًى مِّن رَّبِّهِمْ ۖ وَأُولَٰئِكَ هُمُ الْمُفْلِحُونَ' },
    ],
  },
  562: {
    surahName: 'سورة الملك',
    isBismillah: true,
    verses: [
      { num: 1, surahNum: 67, key: '67:1', text: 'تَبَارَكَ الَّذِي بِيَدِهِ الْمُلْكُ وَهُوَ عَلَىٰ كُلِّ شَيْءٍ قَدِيرٌ' },
      { num: 2, surahNum: 67, key: '67:2', text: 'الَّذِي خَلَقَ الْمَوْتَ وَالْحَيَاةَ لِيَبْلُوَكُمْ أَيُّكُمْ أَحْسَنُ عَمَلًا ۚ وَهُوَ الْعَزِيزُ الْغَفُورُ' },
      { num: 3, surahNum: 67, key: '67:3', text: 'الَّذِي خَلَقَ سَبْعَ سَمَاوَاتٍ طِبَاقًا ۖ مَّا تَرَىٰ فِي خَلْقِ الرَّحْمَٰنِ مِن تَفَاوُتٍ ۖ فَارْجِعِ الْبَصَرَ هَلْ تَرَىٰ مِن فُطُورٍ' },
      { num: 4, surahNum: 67, key: '67:4', text: 'ثُمَّ ارْجِعِ الْبَصَرَ كَرَّتَيْنِ يَنقَلِبْ إِلَيْكَ الْبَصَرُ خَاسِئًا وَهُوَ حَسِيرٌ' },
      { num: 5, surahNum: 67, key: '67:5', text: 'وَلَقَدْ زَيَّنَّا السَّمَاءَ الدُّنْيَا بِمَصَابِيحَ وَجَعَلْنَاهَا رُجُومًا لِّلشَّيَاطِينِ ۖ وَأَعْتَدْنَا لَهُمْ عَذَابَ السَّعِيرِ' },
      { num: 6, surahNum: 67, key: '67:6', text: 'وَلِلَّذِينَ كَفَرُوا بِرَبِّهِمْ عَذَابُ جَهَنَّمَ ۖ وَبِئْسَ الْمَصِيرُ' },
    ],
  },
  604: {
    surahName: 'سورة الإخلاص والمعوذتين',
    isBismillah: true,
    verses: [
      { num: 1, surahNum: 112, key: '112:1', text: 'قُلْ هُوَ اللَّهُ أَحَدٌ' },
      { num: 2, surahNum: 112, key: '112:2', text: 'اللَّهُ الصَّمَدُ' },
      { num: 3, surahNum: 112, key: '112:3', text: 'لَمْ يَلِدْ وَلَمْ يُولَدْ' },
      { num: 4, surahNum: 112, key: '112:4', text: 'وَلَمْ يَكُن لَّهُ كُفُوًا أَحَدٌ' },
      { num: 1, surahNum: 113, key: '113:1', text: 'قُلْ أَعُوذُ بِرَبِّ الْفَلَقِ' },
      { num: 2, surahNum: 113, key: '113:2', text: 'مِن شَرِّ مَا خَلَقَ' },
      { num: 3, surahNum: 113, key: '113:3', text: 'وَمِن شَرِّ غَاسِقٍ إِذَا وَقَبَ' },
      { num: 4, surahNum: 113, key: '113:4', text: 'وَمِن شَرِّ النَّفَّاثَاتِ فِي الْعُقَدِ' },
      { num: 5, surahNum: 113, key: '113:5', text: 'وَمِن شَرِّ حَاسِدٍ إِذَا حَسَدَ' },
      { num: 1, surahNum: 114, key: '114:1', text: 'قُلْ أَعُوذُ بِرَبِّ النَّاسِ' },
      { num: 2, surahNum: 114, key: '114:2', text: 'مَلِكِ النَّاسِ' },
      { num: 3, surahNum: 114, key: '114:3', text: 'إِلَٰهِ النَّاسِ' },
      { num: 4, surahNum: 114, key: '114:4', text: 'مِن شَرِّ الْوَسْوَاسِ الْخَنَّاسِ' },
      { num: 5, surahNum: 114, key: '114:5', text: 'الَّذِي يُوَسْوِسُ فِي صُدُورِ النَّاسِ' },
      { num: 6, surahNum: 114, key: '114:6', text: 'مِنَ الْجِنَّةِ وَالنَّاسِ' },
    ],
  },
};

export const QURAN_JUZ_INDEX = [
  { juz: 1, startPage: 1, surahName: 'الفاتحة', ayahNum: 1, ayahLabel: 'آية ١' },
  { juz: 2, startPage: 22, surahName: 'البقرة', ayahNum: 142, ayahLabel: 'آية ١٤٢' },
  { juz: 3, startPage: 42, surahName: 'البقرة', ayahNum: 253, ayahLabel: 'آية ٢٥٣' },
  { juz: 4, startPage: 62, surahName: 'آل عمران', ayahNum: 93, ayahLabel: 'آية ٩٣' },
  { juz: 5, startPage: 82, surahName: 'النساء', ayahNum: 24, ayahLabel: 'آية ٢٤' },
  { juz: 6, startPage: 102, surahName: 'النساء', ayahNum: 148, ayahLabel: 'آية ١٤٨' },
  { juz: 7, startPage: 121, surahName: 'المائدة', ayahNum: 82, ayahLabel: 'آية ٨٢' },
  { juz: 8, startPage: 142, surahName: 'الأنعام', ayahNum: 111, ayahLabel: 'آية ١١١' },
  { juz: 9, startPage: 162, surahName: 'الأعراف', ayahNum: 88, ayahLabel: 'آية ٨٨' },
  { juz: 10, startPage: 182, surahName: 'الأنفال', ayahNum: 41, ayahLabel: 'آية ٤١' },
  { juz: 11, startPage: 201, surahName: 'التوبة', ayahNum: 93, ayahLabel: 'آية ٩٣' },
  { juz: 12, startPage: 222, surahName: 'هود', ayahNum: 6, ayahLabel: 'آية ٦' },
  { juz: 13, startPage: 242, surahName: 'يوسف', ayahNum: 53, ayahLabel: 'آية ٥٣' },
  { juz: 14, startPage: 262, surahName: 'الحجر', ayahNum: 1, ayahLabel: 'آية ١' },
  { juz: 15, startPage: 282, surahName: 'الإسراء', ayahNum: 1, ayahLabel: 'آية ١' },
  { juz: 16, startPage: 302, surahName: 'الكهف', ayahNum: 75, ayahLabel: 'آية ٧٥' },
  { juz: 17, startPage: 322, surahName: 'الأنبياء', ayahNum: 1, ayahLabel: 'آية ١' },
  { juz: 18, startPage: 342, surahName: 'المؤمنون', ayahNum: 1, ayahLabel: 'آية ١' },
  { juz: 19, startPage: 362, surahName: 'الفرقان', ayahNum: 21, ayahLabel: 'آية ٢١' },
  { juz: 20, startPage: 382, surahName: 'النمل', ayahNum: 56, ayahLabel: 'آية ٥٦' },
  { juz: 21, startPage: 402, surahName: 'العنكبوت', ayahNum: 46, ayahLabel: 'آية ٤٦' },
  { juz: 22, startPage: 422, surahName: 'الأحزاب', ayahNum: 31, ayahLabel: 'آية ٣١' },
  { juz: 23, startPage: 442, surahName: 'يس', ayahNum: 28, ayahLabel: 'آية ٢٨' },
  { juz: 24, startPage: 462, surahName: 'الزمر', ayahNum: 32, ayahLabel: 'آية ٣٢' },
  { juz: 25, startPage: 482, surahName: 'فصلت', ayahNum: 47, ayahLabel: 'آية ٤٧' },
  { juz: 26, startPage: 502, surahName: 'الأحقاف', ayahNum: 1, ayahLabel: 'آية ١' },
  { juz: 27, startPage: 522, surahName: 'الذاريات', ayahNum: 31, ayahLabel: 'آية ٣١' },
  { juz: 28, startPage: 542, surahName: 'المجادلة', ayahNum: 1, ayahLabel: 'آية ١' },
  { juz: 29, startPage: 562, surahName: 'الملك', ayahNum: 1, ayahLabel: 'آية ١' },
  { juz: 30, startPage: 582, surahName: 'النبأ', ayahNum: 1, ayahLabel: 'آية ١' },
];

export function getJuzFromPage(page) {
  for (let i = QURAN_JUZ_INDEX.length - 1; i >= 0; i -= 1) {
    if (page >= QURAN_JUZ_INDEX[i].startPage) {
      return QURAN_JUZ_INDEX[i].juz;
    }
  }
  return 1;
}

export function getSurahForPage(page) {
  for (let i = QURAN_SURAHS.length - 1; i >= 0; i -= 1) {
    if (page >= QURAN_SURAHS[i].startPage) {
      return QURAN_SURAHS[i];
    }
  }
  return QURAN_SURAHS[0];
}

/**
 * Single source of truth for the ayah the Qari should recite.
 * Priority: an explicitly selected ayah -> the ayah currently shown in the
 * stream -> the first ayah on the loaded page -> the page's surah start.
 * The drawer/compass must use the same target as the in-Mushaf play button.
 */
export function resolveQariTarget({ ayahKey = '', visibleAyah = null, pageData = null, page = 1 } = {}) {
  const fromKeyMatch = /^(\d+):(\d+)$/.exec(String(ayahKey || '').trim());
  if (fromKeyMatch) {
    const surah = Number(fromKeyMatch[1]);
    const ayah = Number(fromKeyMatch[2]);
    if (surah > 0 && ayah > 0) return { surah, ayah, key: `${surah}:${ayah}` };
  }

  const visibleSurah = Number(visibleAyah?.surahNum || 0);
  const visibleNum = Number(visibleAyah?.num || 0);
  const visiblePageIsCurrent = !visibleAyah?.page || Number(visibleAyah.page) === Number(page);
  if (visiblePageIsCurrent && visibleSurah > 0 && visibleNum > 0) {
    return {
      surah: visibleSurah,
      ayah: visibleNum,
      key: String(visibleAyah.key || `${visibleSurah}:${visibleNum}`),
    };
  }

  const pageDataIsCurrent =
    !pageData?.page || Number(pageData.page) === Number(page);
  const firstPageVerse = pageDataIsCurrent && Array.isArray(pageData?.verses)
    ? pageData.verses.find((verse) => Number(verse?.surahNum) > 0 && Number(verse?.num) > 0)
    : null;
  if (firstPageVerse) {
    return {
      surah: Number(firstPageVerse.surahNum),
      ayah: Number(firstPageVerse.num),
      key: String(firstPageVerse.key || `${firstPageVerse.surahNum}:${firstPageVerse.num}`),
    };
  }

  const surahObj = getSurahForPage(page);
  return { surah: surahObj.id, ayah: 1, key: `${surahObj.id}:1` };
}

const HONORIFIC_PREFIX_RE = /^(?:فضيلة\s+|سماحة\s+)?(?:الشيخ(?:ة)?|الدكتور(?:ة)?|الأستاذ(?:ة)?|المعلم(?:ة)?|د\.|أ\.|م\.|Sheikh|Shaykh|Ustadh|Ustadha|Dr\.|Prof\.)\s*/gi;

export function extractArabicPersonBadge(rawName, fallbackInitial = 'ح') {
  const raw = String(rawName || '').trim();
  if (!raw) return { initial: fallbackInitial, shortName: '' };
  // Strip trailing role suffixes after em-dash/en-dash/pipe and parenthetical status tags like "(قيد الاعتماد)"
  const full = raw
    .replace(/\s*[—–|]\s*.*$/, '')
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim() || raw;
  let stripped = full;
  for (let i = 0; i < 3; i += 1) {
    const next = stripped.replace(HONORIFIC_PREFIX_RE, '').trim();
    if (!next || next === stripped) break;
    stripped = next;
  }
  const coreFirst = stripped.split(/\s+/)[0] || full.split(/\s+/)[0] || '';
  const initial = coreFirst.charAt(0) || fallbackInitial;
  const hasSheikh = /الشيخ/.test(full);
  const shortName =
    hasSheikh && coreFirst && coreFirst !== 'الشيخ'
      ? `الشيخ ${coreFirst}`
      : stripped.split(/\s+/).slice(0, 2).join(' ') || full;
  return { initial, shortName };
}
