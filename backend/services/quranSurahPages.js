'use strict';

// Canonical 114-surah Uthmani Medina Mushaf start pages (matches src/components/classroom/classroomQuranContent.js)
const SURAH_START_PAGES = Object.freeze([
  { id: 1, nameAr: 'الفاتحة', startPage: 1 },
  { id: 2, nameAr: 'البقرة', startPage: 2 },
  { id: 3, nameAr: 'آل عمران', startPage: 50 },
  { id: 4, nameAr: 'النساء', startPage: 77 },
  { id: 5, nameAr: 'المائدة', startPage: 106 },
  { id: 6, nameAr: 'الأنعام', startPage: 128 },
  { id: 7, nameAr: 'الأعراف', startPage: 151 },
  { id: 8, nameAr: 'الأنفال', startPage: 177 },
  { id: 9, nameAr: 'التوبة', startPage: 187 },
  { id: 10, nameAr: 'يونس', startPage: 208 },
  { id: 11, nameAr: 'هود', startPage: 221 },
  { id: 12, nameAr: 'يوسف', startPage: 235 },
  { id: 13, nameAr: 'الرعد', startPage: 249 },
  { id: 14, nameAr: 'إبراهيم', startPage: 255 },
  { id: 15, nameAr: 'الحجر', startPage: 262 },
  { id: 16, nameAr: 'النحل', startPage: 267 },
  { id: 17, nameAr: 'الإسراء', startPage: 282 },
  { id: 18, nameAr: 'الكهف', startPage: 293 },
  { id: 19, nameAr: 'مريم', startPage: 305 },
  { id: 20, nameAr: 'طه', startPage: 312 },
  { id: 21, nameAr: 'الأنبياء', startPage: 322 },
  { id: 22, nameAr: 'الحج', startPage: 332 },
  { id: 23, nameAr: 'المؤمنون', startPage: 342 },
  { id: 24, nameAr: 'النور', startPage: 350 },
  { id: 25, nameAr: 'الفرقان', startPage: 359 },
  { id: 26, nameAr: 'الشعراء', startPage: 367 },
  { id: 27, nameAr: 'النمل', startPage: 377 },
  { id: 28, nameAr: 'القصص', startPage: 385 },
  { id: 29, nameAr: 'العنكبوت', startPage: 396 },
  { id: 30, nameAr: 'الروم', startPage: 404 },
  { id: 31, nameAr: 'لقمان', startPage: 411 },
  { id: 32, nameAr: 'السجدة', startPage: 415 },
  { id: 33, nameAr: 'الأحزاب', startPage: 418 },
  { id: 34, nameAr: 'سبأ', startPage: 428 },
  { id: 35, nameAr: 'فاطر', startPage: 434 },
  { id: 36, nameAr: 'يس', startPage: 440 },
  { id: 37, nameAr: 'الصافات', startPage: 446 },
  { id: 38, nameAr: 'ص', startPage: 453 },
  { id: 39, nameAr: 'الزمر', startPage: 458 },
  { id: 40, nameAr: 'غافر', startPage: 467 },
  { id: 41, nameAr: 'فصلت', startPage: 477 },
  { id: 42, nameAr: 'الشورى', startPage: 483 },
  { id: 43, nameAr: 'الزخرف', startPage: 489 },
  { id: 44, nameAr: 'الدخان', startPage: 496 },
  { id: 45, nameAr: 'الجاثية', startPage: 499 },
  { id: 46, nameAr: 'الأحقاف', startPage: 502 },
  { id: 47, nameAr: 'محمد', startPage: 507 },
  { id: 48, nameAr: 'الفتح', startPage: 511 },
  { id: 49, nameAr: 'الحجرات', startPage: 515 },
  { id: 50, nameAr: 'ق', startPage: 518 },
  { id: 51, nameAr: 'الذاريات', startPage: 520 },
  { id: 52, nameAr: 'الطور', startPage: 523 },
  { id: 53, nameAr: 'النجم', startPage: 526 },
  { id: 54, nameAr: 'القمر', startPage: 528 },
  { id: 55, nameAr: 'الرحمن', startPage: 531 },
  { id: 56, nameAr: 'الواقعة', startPage: 534 },
  { id: 57, nameAr: 'الحديد', startPage: 537 },
  { id: 58, nameAr: 'المجادلة', startPage: 542 },
  { id: 59, nameAr: 'الحشر', startPage: 545 },
  { id: 60, nameAr: 'الممتحنة', startPage: 549 },
  { id: 61, nameAr: 'الصف', startPage: 551 },
  { id: 62, nameAr: 'الجمعة', startPage: 553 },
  { id: 63, nameAr: 'المنافقون', startPage: 554 },
  { id: 64, nameAr: 'التغابن', startPage: 556 },
  { id: 65, nameAr: 'الطلاق', startPage: 558 },
  { id: 66, nameAr: 'التحريم', startPage: 560 },
  { id: 67, nameAr: 'الملك', startPage: 562 },
  { id: 68, nameAr: 'القلم', startPage: 564 },
  { id: 69, nameAr: 'الحاقة', startPage: 566 },
  { id: 70, nameAr: 'المعارج', startPage: 568 },
  { id: 71, nameAr: 'نوح', startPage: 570 },
  { id: 72, nameAr: 'الجن', startPage: 572 },
  { id: 73, nameAr: 'المزمل', startPage: 574 },
  { id: 74, nameAr: 'المدثر', startPage: 575 },
  { id: 75, nameAr: 'القيامة', startPage: 577 },
  { id: 76, nameAr: 'الإنسان', startPage: 578 },
  { id: 77, nameAr: 'المرسلات', startPage: 580 },
  { id: 78, nameAr: 'النبأ', startPage: 582 },
  { id: 79, nameAr: 'النازعات', startPage: 583 },
  { id: 80, nameAr: 'عبس', startPage: 585 },
  { id: 81, nameAr: 'التكوير', startPage: 586 },
  { id: 82, nameAr: 'الانفطار', startPage: 587 },
  { id: 83, nameAr: 'المطففين', startPage: 587 },
  { id: 84, nameAr: 'الانشقاق', startPage: 589 },
  { id: 85, nameAr: 'البروج', startPage: 590 },
  { id: 86, nameAr: 'الطارق', startPage: 591 },
  { id: 87, nameAr: 'الأعلى', startPage: 591 },
  { id: 88, nameAr: 'الغاشية', startPage: 592 },
  { id: 89, nameAr: 'الفجر', startPage: 593 },
  { id: 90, nameAr: 'البلد', startPage: 594 },
  { id: 91, nameAr: 'الشمس', startPage: 595 },
  { id: 92, nameAr: 'الليل', startPage: 595 },
  { id: 93, nameAr: 'الضحى', startPage: 596 },
  { id: 94, nameAr: 'الشرح', startPage: 596 },
  { id: 95, nameAr: 'التين', startPage: 597 },
  { id: 96, nameAr: 'العلق', startPage: 597 },
  { id: 97, nameAr: 'القدر', startPage: 598 },
  { id: 98, nameAr: 'البينة', startPage: 598 },
  { id: 99, nameAr: 'الزلزلة', startPage: 599 },
  { id: 100, nameAr: 'العاديات', startPage: 599 },
  { id: 101, nameAr: 'القارعة', startPage: 600 },
  { id: 102, nameAr: 'التكاثر', startPage: 600 },
  { id: 103, nameAr: 'العصر', startPage: 601 },
  { id: 104, nameAr: 'الهمزة', startPage: 601 },
  { id: 105, nameAr: 'الفيل', startPage: 601 },
  { id: 106, nameAr: 'قريش', startPage: 602 },
  { id: 107, nameAr: 'الماعون', startPage: 602 },
  { id: 108, nameAr: 'الكوثر', startPage: 602 },
  { id: 109, nameAr: 'الكافرون', startPage: 603 },
  { id: 110, nameAr: 'النصر', startPage: 603 },
  { id: 111, nameAr: 'المسد', startPage: 603 },
  { id: 112, nameAr: 'الإخلاص', startPage: 604 },
  { id: 113, nameAr: 'الفلق', startPage: 604 },
  { id: 114, nameAr: 'الناس', startPage: 604 },
]);

function normalizeArabicSurahName(raw = '') {
  return String(raw || '')
    .trim()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/^سورة\s+/i, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim();
}

const NORMALIZED_INDEX = SURAH_START_PAGES.map((s) => ({
  ...s,
  norm: normalizeArabicSurahName(s.nameAr),
  normWithoutAl: normalizeArabicSurahName(s.nameAr).replace(/^ال/, ''),
}));

/**
 * Resolve Mushaf start page and canonical surah entry from a surah number or Arabic name.
 */
function resolvePageFromSurahNameOrNumber(surahNameOrNum) {
  if (surahNameOrNum === undefined || surahNameOrNum === null || surahNameOrNum === '') {
    return null;
  }
  const num = Number(surahNameOrNum);
  if (Number.isInteger(num) && num >= 1 && num <= 114) {
    const entry = SURAH_START_PAGES[num - 1];
    return entry ? { page: entry.startPage, surahNumber: entry.id, surahName: entry.nameAr } : null;
  }
  const clean = normalizeArabicSurahName(String(surahNameOrNum));
  if (!clean) return null;
  const cleanNoAl = clean.replace(/^ال/, '');
  const exact = NORMALIZED_INDEX.find(
    (s) => s.norm === clean || (cleanNoAl && s.normWithoutAl === cleanNoAl)
  );
  if (exact) {
    return { page: exact.startPage, surahNumber: exact.id, surahName: exact.nameAr };
  }
  const partial = NORMALIZED_INDEX.find(
    (s) => clean.includes(s.norm) || (s.norm.length >= 2 && s.norm.includes(clean))
  );
  return partial ? { page: partial.startPage, surahNumber: partial.id, surahName: partial.nameAr } : null;
}

function getSurahForPageBackend(pageNum) {
  const safePage = Math.max(1, Math.min(604, Number.parseInt(pageNum, 10) || 1));
  let matched = SURAH_START_PAGES[0];
  for (const s of SURAH_START_PAGES) {
    if (s.startPage <= safePage) matched = s;
    else break;
  }
  return matched;
}

module.exports = {
  SURAH_START_PAGES,
  normalizeArabicSurahName,
  resolvePageFromSurahNameOrNumber,
  getSurahForPageBackend,
};
