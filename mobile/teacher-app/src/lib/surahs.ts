export interface SurahMeta {
  number: number;
  nameAr: string;
  nameEn: string;
  ayahs: number;
  juz: number;
  startPage: number;
}

export interface JuzMeta {
  juzNumber: number;
  startPage: number;
  surahNumber: number;
  surahNameAr: string;
  ayahHintAr: string;
}

/** Complete offline catalog of all 114 Surahs of the Holy Quran with Madinah Mushaf startPage */
export const SURAHS: SurahMeta[] = [
  { number: 1, nameAr: 'الفاتحة', nameEn: 'Al-Fatihah', ayahs: 7, juz: 1, startPage: 1 },
  { number: 2, nameAr: 'البقرة', nameEn: 'Al-Baqarah', ayahs: 286, juz: 1, startPage: 2 },
  { number: 3, nameAr: 'آل عمران', nameEn: 'Ali Imran', ayahs: 200, juz: 3, startPage: 50 },
  { number: 4, nameAr: 'النساء', nameEn: 'An-Nisa', ayahs: 176, juz: 4, startPage: 77 },
  { number: 5, nameAr: 'المائدة', nameEn: 'Al-Maidah', ayahs: 120, juz: 6, startPage: 106 },
  { number: 6, nameAr: 'الأنعام', nameEn: 'Al-Anam', ayahs: 165, juz: 7, startPage: 128 },
  { number: 7, nameAr: 'الأعراف', nameEn: 'Al-Araf', ayahs: 206, juz: 8, startPage: 151 },
  { number: 8, nameAr: 'الأنفال', nameEn: 'Al-Anfal', ayahs: 75, juz: 9, startPage: 177 },
  { number: 9, nameAr: 'التوبة', nameEn: 'At-Tawbah', ayahs: 129, juz: 10, startPage: 187 },
  { number: 10, nameAr: 'يونس', nameEn: 'Yunus', ayahs: 109, juz: 11, startPage: 208 },
  { number: 11, nameAr: 'هود', nameEn: 'Hud', ayahs: 123, juz: 11, startPage: 221 },
  { number: 12, nameAr: 'يوسف', nameEn: 'Yusuf', ayahs: 111, juz: 12, startPage: 235 },
  { number: 13, nameAr: 'الرعد', nameEn: 'Ar-Rad', ayahs: 43, juz: 13, startPage: 249 },
  { number: 14, nameAr: 'إبراهيم', nameEn: 'Ibrahim', ayahs: 52, juz: 13, startPage: 255 },
  { number: 15, nameAr: 'الحجر', nameEn: 'Al-Hijr', ayahs: 99, juz: 14, startPage: 262 },
  { number: 16, nameAr: 'النحل', nameEn: 'An-Nahl', ayahs: 128, juz: 14, startPage: 267 },
  { number: 17, nameAr: 'الإسراء', nameEn: 'Al-Isra', ayahs: 111, juz: 15, startPage: 282 },
  { number: 18, nameAr: 'الكهف', nameEn: 'Al-Kahf', ayahs: 110, juz: 15, startPage: 293 },
  { number: 19, nameAr: 'مريم', nameEn: 'Maryam', ayahs: 98, juz: 16, startPage: 305 },
  { number: 20, nameAr: 'طه', nameEn: 'Taha', ayahs: 135, juz: 16, startPage: 312 },
  { number: 21, nameAr: 'الأنبياء', nameEn: 'Al-Anbya', ayahs: 112, juz: 17, startPage: 322 },
  { number: 22, nameAr: 'الحج', nameEn: 'Al-Hajj', ayahs: 78, juz: 17, startPage: 332 },
  { number: 23, nameAr: 'المؤمنون', nameEn: 'Al-Muminun', ayahs: 118, juz: 18, startPage: 342 },
  { number: 24, nameAr: 'النور', nameEn: 'An-Nur', ayahs: 64, juz: 18, startPage: 350 },
  { number: 25, nameAr: 'الفرقان', nameEn: 'Al-Furqan', ayahs: 77, juz: 18, startPage: 359 },
  { number: 26, nameAr: 'الشعراء', nameEn: 'Ash-Shuara', ayahs: 227, juz: 19, startPage: 367 },
  { number: 27, nameAr: 'النمل', nameEn: 'Al-Naml', ayahs: 93, juz: 19, startPage: 377 },
  { number: 28, nameAr: 'القصص', nameEn: 'Al-Qasas', ayahs: 88, juz: 20, startPage: 385 },
  { number: 29, nameAr: 'العنكبوت', nameEn: 'Al-Ankabut', ayahs: 69, juz: 20, startPage: 396 },
  { number: 30, nameAr: 'الروم', nameEn: 'Ar-Rum', ayahs: 60, juz: 21, startPage: 404 },
  { number: 31, nameAr: 'لقمان', nameEn: 'Luqman', ayahs: 34, juz: 21, startPage: 411 },
  { number: 32, nameAr: 'السجدة', nameEn: 'As-Sajdah', ayahs: 30, juz: 21, startPage: 415 },
  { number: 33, nameAr: 'الأحزاب', nameEn: 'Al-Ahzab', ayahs: 73, juz: 21, startPage: 418 },
  { number: 34, nameAr: 'سبأ', nameEn: 'Saba', ayahs: 54, juz: 22, startPage: 428 },
  { number: 35, nameAr: 'فاطر', nameEn: 'Fatir', ayahs: 45, juz: 22, startPage: 434 },
  { number: 36, nameAr: 'يس', nameEn: 'Ya-Sin', ayahs: 83, juz: 22, startPage: 440 },
  { number: 37, nameAr: 'الصافات', nameEn: 'As-Saffat', ayahs: 182, juz: 23, startPage: 446 },
  { number: 38, nameAr: 'ص', nameEn: 'Sad', ayahs: 88, juz: 23, startPage: 453 },
  { number: 39, nameAr: 'الزمر', nameEn: 'Az-Zumar', ayahs: 75, juz: 23, startPage: 458 },
  { number: 40, nameAr: 'غافر', nameEn: 'Ghafir', ayahs: 85, juz: 24, startPage: 467 },
  { number: 41, nameAr: 'فصلت', nameEn: 'Fussilat', ayahs: 53, juz: 24, startPage: 477 },
  { number: 42, nameAr: 'الشورى', nameEn: 'Ash-Shuraa', ayahs: 53, juz: 25, startPage: 483 },
  { number: 43, nameAr: 'الزخرف', nameEn: 'Az-Zukhruf', ayahs: 89, juz: 25, startPage: 489 },
  { number: 44, nameAr: 'الدخان', nameEn: 'Ad-Dukhan', ayahs: 59, juz: 25, startPage: 496 },
  { number: 45, nameAr: 'الجاثية', nameEn: 'Al-Jathiyah', ayahs: 37, juz: 25, startPage: 499 },
  { number: 46, nameAr: 'الأحقاف', nameEn: 'Al-Ahqaf', ayahs: 35, juz: 26, startPage: 502 },
  { number: 47, nameAr: 'محمد', nameEn: 'Muhammad', ayahs: 38, juz: 26, startPage: 507 },
  { number: 48, nameAr: 'الفتح', nameEn: 'Al-Fath', ayahs: 29, juz: 26, startPage: 511 },
  { number: 49, nameAr: 'الحجرات', nameEn: 'Al-Hujurat', ayahs: 18, juz: 26, startPage: 515 },
  { number: 50, nameAr: 'ق', nameEn: 'Qaf', ayahs: 45, juz: 26, startPage: 518 },
  { number: 51, nameAr: 'الذاريات', nameEn: 'Adh-Dhariyat', ayahs: 60, juz: 26, startPage: 520 },
  { number: 52, nameAr: 'الطور', nameEn: 'At-Tur', ayahs: 49, juz: 27, startPage: 523 },
  { number: 53, nameAr: 'النجم', nameEn: 'An-Najm', ayahs: 62, juz: 27, startPage: 526 },
  { number: 54, nameAr: 'القمر', nameEn: 'Al-Qamar', ayahs: 55, juz: 27, startPage: 528 },
  { number: 55, nameAr: 'الرحمن', nameEn: 'Ar-Rahman', ayahs: 78, juz: 27, startPage: 531 },
  { number: 56, nameAr: 'الواقعة', nameEn: 'Al-Waqiah', ayahs: 96, juz: 27, startPage: 534 },
  { number: 57, nameAr: 'الحديد', nameEn: 'Al-Hadid', ayahs: 29, juz: 27, startPage: 537 },
  { number: 58, nameAr: 'المجادلة', nameEn: 'Al-Mujadila', ayahs: 22, juz: 28, startPage: 542 },
  { number: 59, nameAr: 'الحشر', nameEn: 'Al-Hashr', ayahs: 24, juz: 28, startPage: 545 },
  { number: 60, nameAr: 'الممتحنة', nameEn: 'Al-Mumtahanah', ayahs: 13, juz: 28, startPage: 549 },
  { number: 61, nameAr: 'الصف', nameEn: 'As-Saf', ayahs: 14, juz: 28, startPage: 551 },
  { number: 62, nameAr: 'الجمعة', nameEn: 'Al-Jumuah', ayahs: 11, juz: 28, startPage: 553 },
  { number: 63, nameAr: 'المنافقون', nameEn: 'Al-Munafiqun', ayahs: 11, juz: 28, startPage: 554 },
  { number: 64, nameAr: 'التغابن', nameEn: 'At-Taghabun', ayahs: 18, juz: 28, startPage: 556 },
  { number: 65, nameAr: 'الطلاق', nameEn: 'At-Talaq', ayahs: 12, juz: 28, startPage: 558 },
  { number: 66, nameAr: 'التحريم', nameEn: 'At-Tahrim', ayahs: 12, juz: 28, startPage: 560 },
  { number: 67, nameAr: 'الملك', nameEn: 'Al-Mulk', ayahs: 30, juz: 29, startPage: 562 },
  { number: 68, nameAr: 'القلم', nameEn: 'Al-Qalam', ayahs: 52, juz: 29, startPage: 564 },
  { number: 69, nameAr: 'الحاقة', nameEn: 'Al-Haqqah', ayahs: 52, juz: 29, startPage: 566 },
  { number: 70, nameAr: 'المعارج', nameEn: 'Al-Maarij', ayahs: 44, juz: 29, startPage: 568 },
  { number: 71, nameAr: 'نوح', nameEn: 'Nuh', ayahs: 28, juz: 29, startPage: 570 },
  { number: 72, nameAr: 'الجن', nameEn: 'Al-Jinn', ayahs: 28, juz: 29, startPage: 572 },
  { number: 73, nameAr: 'المزمل', nameEn: 'Al-Muzzammil', ayahs: 20, juz: 29, startPage: 574 },
  { number: 74, nameAr: 'المدثر', nameEn: 'Al-Muddaththir', ayahs: 56, juz: 29, startPage: 575 },
  { number: 75, nameAr: 'القيامة', nameEn: 'Al-Qiyamah', ayahs: 40, juz: 29, startPage: 577 },
  { number: 76, nameAr: 'الإنسان', nameEn: 'Al-Insan', ayahs: 31, juz: 29, startPage: 578 },
  { number: 77, nameAr: 'المرسلات', nameEn: 'Al-Mursalat', ayahs: 50, juz: 29, startPage: 580 },
  { number: 78, nameAr: 'النبأ', nameEn: 'An-Naba', ayahs: 40, juz: 30, startPage: 582 },
  { number: 79, nameAr: 'النازعات', nameEn: 'An-Naziat', ayahs: 46, juz: 30, startPage: 583 },
  { number: 80, nameAr: 'عبس', nameEn: 'Abasa', ayahs: 42, juz: 30, startPage: 585 },
  { number: 81, nameAr: 'التكوير', nameEn: 'At-Takwir', ayahs: 29, juz: 30, startPage: 586 },
  { number: 82, nameAr: 'الانفطار', nameEn: 'Al-Infitar', ayahs: 19, juz: 30, startPage: 587 },
  { number: 83, nameAr: 'المطففين', nameEn: 'Al-Mutaffifin', ayahs: 36, juz: 30, startPage: 587 },
  { number: 84, nameAr: 'الانشقاق', nameEn: 'Al-Inshiqaq', ayahs: 25, juz: 30, startPage: 589 },
  { number: 85, nameAr: 'البروج', nameEn: 'Al-Buruj', ayahs: 22, juz: 30, startPage: 590 },
  { number: 86, nameAr: 'الطارق', nameEn: 'At-Tariq', ayahs: 17, juz: 30, startPage: 591 },
  { number: 87, nameAr: 'الأعلى', nameEn: 'Al-Ala', ayahs: 19, juz: 30, startPage: 591 },
  { number: 88, nameAr: 'الغاشية', nameEn: 'Al-Ghashiyah', ayahs: 26, juz: 30, startPage: 592 },
  { number: 89, nameAr: 'الفجر', nameEn: 'Al-Fajr', ayahs: 30, juz: 30, startPage: 593 },
  { number: 90, nameAr: 'البلد', nameEn: 'Al-Balad', ayahs: 20, juz: 30, startPage: 594 },
  { number: 91, nameAr: 'الشمس', nameEn: 'Ash-Shams', ayahs: 15, juz: 30, startPage: 595 },
  { number: 92, nameAr: 'الليل', nameEn: 'Al-Layl', ayahs: 21, juz: 30, startPage: 595 },
  { number: 93, nameAr: 'الضحى', nameEn: 'Ad-Duhaa', ayahs: 11, juz: 30, startPage: 596 },
  { number: 94, nameAr: 'الشرح', nameEn: 'Ash-Sharh', ayahs: 8, juz: 30, startPage: 596 },
  { number: 95, nameAr: 'التين', nameEn: 'At-Tin', ayahs: 8, juz: 30, startPage: 597 },
  { number: 96, nameAr: 'العلق', nameEn: 'Al-Alaq', ayahs: 19, juz: 30, startPage: 597 },
  { number: 97, nameAr: 'القدر', nameEn: 'Al-Qadr', ayahs: 5, juz: 30, startPage: 598 },
  { number: 98, nameAr: 'البينة', nameEn: 'Al-Bayyinah', ayahs: 8, juz: 30, startPage: 598 },
  { number: 99, nameAr: 'الزلزلة', nameEn: 'Az-Zalzalah', ayahs: 8, juz: 30, startPage: 599 },
  { number: 100, nameAr: 'العاديات', nameEn: 'Al-Adiyat', ayahs: 11, juz: 30, startPage: 599 },
  { number: 101, nameAr: 'القارعة', nameEn: 'Al-Qariah', ayahs: 11, juz: 30, startPage: 600 },
  { number: 102, nameAr: 'التكاثر', nameEn: 'At-Takathur', ayahs: 8, juz: 30, startPage: 600 },
  { number: 103, nameAr: 'العصر', nameEn: 'Al-Asr', ayahs: 3, juz: 30, startPage: 601 },
  { number: 104, nameAr: 'الهمزة', nameEn: 'Al-Humazah', ayahs: 9, juz: 30, startPage: 601 },
  { number: 105, nameAr: 'الفيل', nameEn: 'Al-Fil', ayahs: 5, juz: 30, startPage: 601 },
  { number: 106, nameAr: 'قريش', nameEn: 'Quraysh', ayahs: 4, juz: 30, startPage: 602 },
  { number: 107, nameAr: 'الماعون', nameEn: 'Al-Maun', ayahs: 7, juz: 30, startPage: 602 },
  { number: 108, nameAr: 'الكوثر', nameEn: 'Al-Kawthar', ayahs: 3, juz: 30, startPage: 602 },
  { number: 109, nameAr: 'الكافرون', nameEn: 'Al-Kafirun', ayahs: 6, juz: 30, startPage: 603 },
  { number: 110, nameAr: 'النصر', nameEn: 'An-Nasr', ayahs: 3, juz: 30, startPage: 603 },
  { number: 111, nameAr: 'المسد', nameEn: 'Al-Masad', ayahs: 5, juz: 30, startPage: 603 },
  { number: 112, nameAr: 'الإخلاص', nameEn: 'Al-Ikhlas', ayahs: 4, juz: 30, startPage: 604 },
  { number: 113, nameAr: 'الفلق', nameEn: 'Al-Falaq', ayahs: 5, juz: 30, startPage: 604 },
  { number: 114, nameAr: 'الناس', nameEn: 'An-Nas', ayahs: 6, juz: 30, startPage: 604 },
];

/** Complete 30-Juz index with authentic Madinah Mushaf start pages */
export const JUZ_CATALOG: JuzMeta[] = [
  { juzNumber: 1, startPage: 1, surahNumber: 1, surahNameAr: 'الفاتحة', ayahHintAr: 'آية ١' },
  { juzNumber: 2, startPage: 22, surahNumber: 2, surahNameAr: 'البقرة', ayahHintAr: 'آية ١٤٢' },
  { juzNumber: 3, startPage: 42, surahNumber: 2, surahNameAr: 'البقرة', ayahHintAr: 'آية ٢٥٣' },
  { juzNumber: 4, startPage: 62, surahNumber: 3, surahNameAr: 'آل عمران', ayahHintAr: 'آية ٩٣' },
  { juzNumber: 5, startPage: 82, surahNumber: 4, surahNameAr: 'النساء', ayahHintAr: 'آية ٢٤' },
  { juzNumber: 6, startPage: 102, surahNumber: 4, surahNameAr: 'النساء', ayahHintAr: 'آية ١٤٨' },
  { juzNumber: 7, startPage: 121, surahNumber: 5, surahNameAr: 'المائدة', ayahHintAr: 'آية ٨٢' },
  { juzNumber: 8, startPage: 142, surahNumber: 6, surahNameAr: 'الأنعام', ayahHintAr: 'آية ١١١' },
  { juzNumber: 9, startPage: 162, surahNumber: 7, surahNameAr: 'الأعراف', ayahHintAr: 'آية ٨٨' },
  { juzNumber: 10, startPage: 182, surahNumber: 8, surahNameAr: 'الأنفال', ayahHintAr: 'آية ٤١' },
  { juzNumber: 11, startPage: 201, surahNumber: 9, surahNameAr: 'التوبة', ayahHintAr: 'آية ٩٣' },
  { juzNumber: 12, startPage: 222, surahNumber: 11, surahNameAr: 'هود', ayahHintAr: 'آية ٦' },
  { juzNumber: 13, startPage: 242, surahNumber: 12, surahNameAr: 'يوسف', ayahHintAr: 'آية ٥٣' },
  { juzNumber: 14, startPage: 262, surahNumber: 15, surahNameAr: 'الحجر', ayahHintAr: 'آية ١' },
  { juzNumber: 15, startPage: 282, surahNumber: 17, surahNameAr: 'الإسراء', ayahHintAr: 'آية ١' },
  { juzNumber: 16, startPage: 302, surahNumber: 18, surahNameAr: 'الكهف', ayahHintAr: 'آية ٧٥' },
  { juzNumber: 17, startPage: 322, surahNumber: 21, surahNameAr: 'الأنبياء', ayahHintAr: 'آية ١' },
  { juzNumber: 18, startPage: 342, surahNumber: 23, surahNameAr: 'المؤمنون', ayahHintAr: 'آية ١' },
  { juzNumber: 19, startPage: 362, surahNumber: 25, surahNameAr: 'الفرقان', ayahHintAr: 'آية ٢١' },
  { juzNumber: 20, startPage: 382, surahNumber: 27, surahNameAr: 'النمل', ayahHintAr: 'آية ٥٦' },
  { juzNumber: 21, startPage: 402, surahNumber: 29, surahNameAr: 'العنكبوت', ayahHintAr: 'آية ٤٦' },
  { juzNumber: 22, startPage: 422, surahNumber: 33, surahNameAr: 'الأحزاب', ayahHintAr: 'آية ٣١' },
  { juzNumber: 23, startPage: 442, surahNumber: 36, surahNameAr: 'يس', ayahHintAr: 'آية ٢٨' },
  { juzNumber: 24, startPage: 462, surahNumber: 39, surahNameAr: 'الزمر', ayahHintAr: 'آية ٣٢' },
  { juzNumber: 25, startPage: 482, surahNumber: 41, surahNameAr: 'فصلت', ayahHintAr: 'آية ٤٧' },
  { juzNumber: 26, startPage: 502, surahNumber: 46, surahNameAr: 'الأحقاف', ayahHintAr: 'آية ١' },
  { juzNumber: 27, startPage: 522, surahNumber: 51, surahNameAr: 'الذاريات', ayahHintAr: 'آية ٣١' },
  { juzNumber: 28, startPage: 542, surahNumber: 58, surahNameAr: 'المجادلة', ayahHintAr: 'آية ١' },
  { juzNumber: 29, startPage: 562, surahNumber: 67, surahNameAr: 'الملك', ayahHintAr: 'آية ١' },
  { juzNumber: 30, startPage: 582, surahNumber: 78, surahNameAr: 'النبأ', ayahHintAr: 'آية ١' },
];

export function getSurahByPage(page: number): SurahMeta {
  const safe = Math.max(1, Math.min(604, Math.floor(page) || 1));
  for (let i = SURAHS.length - 1; i >= 0; i--) {
    if (safe >= SURAHS[i].startPage) {
      return SURAHS[i];
    }
  }
  return SURAHS[0];
}

export function getJuzByPage(page: number): number {
  const safe = Math.max(1, Math.min(604, Math.floor(page) || 1));
  for (let i = JUZ_CATALOG.length - 1; i >= 0; i--) {
    if (safe >= JUZ_CATALOG[i].startPage) {
      return JUZ_CATALOG[i].juzNumber;
    }
  }
  return 1;
}
