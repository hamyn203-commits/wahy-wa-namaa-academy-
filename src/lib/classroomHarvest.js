const SURAH_STARTS = [
  [1, 'الفاتحة', 1], [2, 'البقرة', 2], [3, 'آل عمران', 50], [4, 'النساء', 77], [5, 'المائدة', 106],
  [6, 'الأنعام', 128], [7, 'الأعراف', 151], [8, 'الأنفال', 177], [9, 'التوبة', 187], [10, 'يونس', 208],
  [11, 'هود', 221], [12, 'يوسف', 235], [13, 'الرعد', 249], [14, 'إبراهيم', 255], [15, 'الحجر', 262],
  [16, 'النحل', 267], [17, 'الإسراء', 282], [18, 'الكهف', 293], [19, 'مريم', 305], [20, 'طه', 312],
  [21, 'الأنبياء', 322], [22, 'الحج', 332], [23, 'المؤمنون', 342], [24, 'النور', 350], [25, 'الفرقان', 359],
  [26, 'الشعراء', 367], [27, 'النمل', 377], [28, 'القصص', 385], [29, 'العنكبوت', 396], [30, 'الروم', 404],
  [31, 'لقمان', 411], [32, 'السجدة', 415], [33, 'الأحزاب', 418], [34, 'سبأ', 428], [35, 'فاطر', 434],
  [36, 'يس', 440], [37, 'الصافات', 446], [38, 'ص', 453], [39, 'الزمر', 458], [40, 'غافر', 467],
  [41, 'فصلت', 477], [42, 'الشورى', 483], [43, 'الزخرف', 489], [44, 'الدخان', 496], [45, 'الجاثية', 499],
  [46, 'الأحقاف', 502], [47, 'محمد', 507], [48, 'الفتح', 511], [49, 'الحجرات', 515], [50, 'ق', 518],
  [51, 'الذاريات', 520], [52, 'الطور', 523], [53, 'النجم', 526], [54, 'القمر', 528], [55, 'الرحمن', 531],
  [56, 'الواقعة', 534], [57, 'الحديد', 537], [58, 'المجادلة', 542], [59, 'الحشر', 545], [60, 'الممتحنة', 549],
  [61, 'الصف', 551], [62, 'الجمعة', 553], [63, 'المنافقون', 554], [64, 'التغابن', 556], [65, 'الطلاق', 558],
  [66, 'التحريم', 560], [67, 'الملك', 562], [68, 'القلم', 564], [69, 'الحاقة', 566], [70, 'المعارج', 568],
  [71, 'نوح', 570], [72, 'الجن', 572], [73, 'المزمل', 574], [74, 'المدثر', 575], [75, 'القيامة', 577],
  [76, 'الإنسان', 578], [77, 'المرسلات', 580], [78, 'النبأ', 582], [79, 'النازعات', 583], [80, 'عبس', 585],
  [81, 'التكوير', 586], [82, 'الانفطار', 587], [83, 'المطففين', 587], [84, 'الانشقاق', 589], [85, 'البروج', 590],
  [86, 'الطارق', 591], [87, 'الأعلى', 591], [88, 'الغاشية', 592], [89, 'الفجر', 593], [90, 'البلد', 594],
  [91, 'الشمس', 595], [92, 'الليل', 595], [93, 'الضحى', 596], [94, 'الشرح', 596], [95, 'التين', 597],
  [96, 'العلق', 597], [97, 'القدر', 598], [98, 'البينة', 598], [99, 'الزلزلة', 599], [100, 'العاديات', 599],
  [101, 'القارعة', 600], [102, 'التكاثر', 600], [103, 'العصر', 601], [104, 'الهمزة', 601], [105, 'الفيل', 601],
  [106, 'قريش', 602], [107, 'الماعون', 602], [108, 'الكوثر', 602], [109, 'الكافرون', 603], [110, 'النصر', 603],
  [111, 'المسد', 603], [112, 'الإخلاص', 604], [113, 'الفلق', 604], [114, 'الناس', 604],
];

export function resolveSurahNameForPage(page) {
  const num = Number(page) || 1;
  for (let i = SURAH_STARTS.length - 1; i >= 0; i -= 1) {
    if (num >= SURAH_STARTS[i][2]) return SURAH_STARTS[i][1];
  }
  return 'الفاتحة';
}

export function extractClassroomHarvestSummary(classroomState) {
  if (!classroomState || typeof classroomState !== 'object') return null;
  const mushaf = classroomState.mushaf || {};
  const engagement = classroomState.engagement || {};
  const rawVisited = Array.isArray(engagement.visitedPages) ? engagement.visitedPages : [];
  const activePage = Number(mushaf.page) || 1;

  // Exclude default page 1 if student immediately moved to another surah
  const meaningfulPages =
    rawVisited.length > 1 && activePage !== 1
      ? rawVisited.filter((p) => Number(p) !== 1)
      : rawVisited.length > 0
        ? rawVisited
        : [activePage];

  const surahSet = new Set();
  for (const p of meaningfulPages) {
    surahSet.add(`سورة ${resolveSurahNameForPage(p)}`);
  }
  const studiedSurahs = Array.from(surahSet);
  const pinnedMistakes = Array.isArray(mushaf.pinnedMistakes) ? mushaf.pinnedMistakes : [];
  const totalStars = Number(engagement.totalStars) || 0;
  const resolvedMistakesCount = Number(engagement.resolvedMistakesCount) || 0;

  const openMistakeWords = Array.from(
    new Set(pinnedMistakes.map((m) => String(m?.wordText || '').trim()).filter(Boolean))
  ).slice(0, 6);

  const notesParts = [];
  if (totalStars > 0) notesParts.push(`نجوم التميز في الحصة: ${totalStars}`);
  if (resolvedMistakesCount > 0) notesParts.push(`تنبيهات أتقنها الطالب أثناء المجلس: ${resolvedMistakesCount}`);
  if (openMistakeWords.length > 0) {
    notesParts.push(`مفردات تحتاج تثبيتاً: ${openMistakeWords.map((w) => `«${w}»`).join('، ')}`);
  }

  return {
    surahRecited: studiedSurahs.slice(0, 3).join('، '),
    overallNotes: notesParts.join(' — '),
    nextHomework:
      openMistakeWords.length > 0
        ? `تثبيت ومراجعة الكلمات المنبّه عليها في ${studiedSurahs[0] || 'المقرر'}: ${openMistakeWords.map((w) => `«${w}»`).join('، ')}`
        : studiedSurahs.length > 0
          ? `مراجعة وتثبيت ما تيسر من ${studiedSurahs.slice(0, 2).join(' و')}`
          : '',
    studiedSurahs,
    visitedPagesCount: meaningfulPages.length,
    totalStars,
    resolvedMistakesCount,
    openMistakeWords,
  };
}

const RATED_STORAGE_KEY = 'wn:rated-sessions-v1';

export function markSessionRatedLocally(sessionId) {
  const clean = String(sessionId || '').trim();
  if (!clean || typeof window === 'undefined') return;
  try {
    const raw = window.sessionStorage.getItem(RATED_STORAGE_KEY);
    const list = raw ? JSON.parse(raw) : [];
    const next = Array.from(new Set([...(Array.isArray(list) ? list : []), clean])).slice(-60);
    window.sessionStorage.setItem(RATED_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
}

export function isSessionRatedLocally(sessionId) {
  const clean = String(sessionId || '').trim();
  if (!clean || typeof window === 'undefined') return false;
  try {
    const raw = window.sessionStorage.getItem(RATED_STORAGE_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) && list.includes(clean);
  } catch {
    return false;
  }
}
