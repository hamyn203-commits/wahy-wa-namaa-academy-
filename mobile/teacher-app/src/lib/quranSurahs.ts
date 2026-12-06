export interface QuranSurahMeta {
  id: number;
  name: string;
  verses: number;
  startPage: number;
}

export const QURAN_SURAHS: QuranSurahMeta[] = [
  { id: 1, name: 'الفاتحة', startPage: 1, verses: 7 },
  { id: 2, name: 'البقرة', startPage: 2, verses: 286 },
  { id: 3, name: 'آل عمران', startPage: 50, verses: 200 },
  { id: 4, name: 'النساء', startPage: 77, verses: 176 },
  { id: 5, name: 'المائدة', startPage: 106, verses: 120 },
  { id: 6, name: 'الأنعام', startPage: 128, verses: 165 },
  { id: 7, name: 'الأعراف', startPage: 151, verses: 206 },
  { id: 8, name: 'الأنفال', startPage: 177, verses: 75 },
  { id: 9, name: 'التوبة', startPage: 187, verses: 129 },
  { id: 10, name: 'يونس', startPage: 208, verses: 109 },
  { id: 11, name: 'هود', startPage: 221, verses: 123 },
  { id: 12, name: 'يوسف', startPage: 235, verses: 111 },
  { id: 13, name: 'الرعد', startPage: 249, verses: 43 },
  { id: 14, name: 'إبراهيم', startPage: 255, verses: 52 },
  { id: 15, name: 'الحجر', startPage: 262, verses: 99 },
  { id: 16, name: 'النحل', startPage: 267, verses: 128 },
  { id: 17, name: 'الإسراء', startPage: 282, verses: 111 },
  { id: 18, name: 'الكهف', startPage: 293, verses: 110 },
  { id: 19, name: 'مريم', startPage: 305, verses: 98 },
  { id: 20, name: 'طه', startPage: 312, verses: 135 },
  { id: 21, name: 'الأنبياء', startPage: 322, verses: 112 },
  { id: 22, name: 'الحج', startPage: 332, verses: 78 },
  { id: 23, name: 'المؤمنون', startPage: 342, verses: 118 },
  { id: 24, name: 'النور', startPage: 350, verses: 64 },
  { id: 25, name: 'الفرقان', startPage: 359, verses: 77 },
  { id: 26, name: 'الشعراء', startPage: 367, verses: 227 },
  { id: 27, name: 'النمل', startPage: 377, verses: 93 },
  { id: 28, name: 'القصص', startPage: 385, verses: 88 },
  { id: 29, name: 'العنكبوت', startPage: 396, verses: 69 },
  { id: 30, name: 'الروم', startPage: 404, verses: 60 },
  { id: 31, name: 'لقمان', startPage: 411, verses: 34 },
  { id: 32, name: 'السجدة', startPage: 415, verses: 30 },
  { id: 33, name: 'الأحزاب', startPage: 418, verses: 73 },
  { id: 34, name: 'سبأ', startPage: 428, verses: 54 },
  { id: 35, name: 'فاطر', startPage: 434, verses: 45 },
  { id: 36, name: 'يس', startPage: 440, verses: 83 },
  { id: 37, name: 'الصافات', startPage: 446, verses: 182 },
  { id: 38, name: 'ص', startPage: 453, verses: 88 },
  { id: 39, name: 'الزمر', startPage: 458, verses: 75 },
  { id: 40, name: 'غافر', startPage: 467, verses: 85 },
  { id: 41, name: 'فصلت', startPage: 477, verses: 54 },
  { id: 42, name: 'الشورى', startPage: 483, verses: 53 },
  { id: 43, name: 'الزخرف', startPage: 489, verses: 89 },
  { id: 44, name: 'الدخان', startPage: 496, verses: 59 },
  { id: 45, name: 'الجاثية', startPage: 499, verses: 37 },
  { id: 46, name: 'الأحقاف', startPage: 502, verses: 35 },
  { id: 47, name: 'محمد', startPage: 507, verses: 38 },
  { id: 48, name: 'الفتح', startPage: 511, verses: 29 },
  { id: 49, name: 'الحجرات', startPage: 515, verses: 18 },
  { id: 50, name: 'ق', startPage: 518, verses: 45 },
  { id: 51, name: 'الذاريات', startPage: 520, verses: 60 },
  { id: 52, name: 'الطور', startPage: 523, verses: 49 },
  { id: 53, name: 'النجم', startPage: 526, verses: 62 },
  { id: 54, name: 'القمر', startPage: 528, verses: 55 },
  { id: 55, name: 'الرحمن', startPage: 531, verses: 78 },
  { id: 56, name: 'الواقعة', startPage: 534, verses: 96 },
  { id: 57, name: 'الحديد', startPage: 537, verses: 29 },
  { id: 58, name: 'المجادلة', startPage: 542, verses: 22 },
  { id: 59, name: 'الحشر', startPage: 545, verses: 24 },
  { id: 60, name: 'الممتحنة', startPage: 549, verses: 13 },
  { id: 61, name: 'الصف', startPage: 551, verses: 14 },
  { id: 62, name: 'الجمعة', startPage: 553, verses: 11 },
  { id: 63, name: 'المنافقون', startPage: 554, verses: 11 },
  { id: 64, name: 'التغابن', startPage: 556, verses: 18 },
  { id: 65, name: 'الطلاق', startPage: 558, verses: 12 },
  { id: 66, name: 'التحريم', startPage: 560, verses: 12 },
  { id: 67, name: 'الملك', startPage: 562, verses: 30 },
  { id: 68, name: 'القلم', startPage: 564, verses: 52 },
  { id: 69, name: 'الحاقة', startPage: 566, verses: 52 },
  { id: 70, name: 'المعارج', startPage: 568, verses: 44 },
  { id: 71, name: 'نوح', startPage: 570, verses: 28 },
  { id: 72, name: 'الجن', startPage: 572, verses: 28 },
  { id: 73, name: 'المزمل', startPage: 574, verses: 20 },
  { id: 74, name: 'المدثر', startPage: 575, verses: 56 },
  { id: 75, name: 'القيامة', startPage: 577, verses: 40 },
  { id: 76, name: 'الإنسان', startPage: 578, verses: 31 },
  { id: 77, name: 'المرسلات', startPage: 580, verses: 50 },
  { id: 78, name: 'النبأ', startPage: 582, verses: 40 },
  { id: 79, name: 'النازعات', startPage: 583, verses: 46 },
  { id: 80, name: 'عبس', startPage: 585, verses: 42 },
  { id: 81, name: 'التكوير', startPage: 586, verses: 29 },
  { id: 82, name: 'الانفطار', startPage: 587, verses: 19 },
  { id: 83, name: 'المطففين', startPage: 587, verses: 36 },
  { id: 84, name: 'الانشقاق', startPage: 589, verses: 25 },
  { id: 85, name: 'البروج', startPage: 590, verses: 22 },
  { id: 86, name: 'الطارق', startPage: 591, verses: 17 },
  { id: 87, name: 'الأعلى', startPage: 591, verses: 19 },
  { id: 88, name: 'الغاشية', startPage: 592, verses: 26 },
  { id: 89, name: 'الفجر', startPage: 593, verses: 30 },
  { id: 90, name: 'البلد', startPage: 594, verses: 20 },
  { id: 91, name: 'الشمس', startPage: 595, verses: 15 },
  { id: 92, name: 'الليل', startPage: 595, verses: 21 },
  { id: 93, name: 'الضحى', startPage: 596, verses: 11 },
  { id: 94, name: 'الشرح', startPage: 596, verses: 8 },
  { id: 95, name: 'التين', startPage: 597, verses: 8 },
  { id: 96, name: 'العلق', startPage: 597, verses: 19 },
  { id: 97, name: 'القدر', startPage: 598, verses: 5 },
  { id: 98, name: 'البينة', startPage: 598, verses: 8 },
  { id: 99, name: 'الزلزلة', startPage: 599, verses: 8 },
  { id: 100, name: 'العاديات', startPage: 599, verses: 11 },
  { id: 101, name: 'القارعة', startPage: 600, verses: 11 },
  { id: 102, name: 'التكاثر', startPage: 600, verses: 8 },
  { id: 103, name: 'العصر', startPage: 601, verses: 3 },
  { id: 104, name: 'الهمزة', startPage: 601, verses: 9 },
  { id: 105, name: 'الفيل', startPage: 601, verses: 5 },
  { id: 106, name: 'قريش', startPage: 602, verses: 4 },
  { id: 107, name: 'الماعون', startPage: 602, verses: 7 },
  { id: 108, name: 'الكوثر', startPage: 602, verses: 3 },
  { id: 109, name: 'الكافرون', startPage: 603, verses: 6 },
  { id: 110, name: 'النصر', startPage: 603, verses: 3 },
  { id: 111, name: 'المسد', startPage: 603, verses: 5 },
  { id: 112, name: 'الإخلاص', startPage: 604, verses: 4 },
  { id: 113, name: 'الفلق', startPage: 604, verses: 5 },
  { id: 114, name: 'الناس', startPage: 604, verses: 6 },
];

const CACHE = new Map<number, Array<{ numberInSurah: number; text: string }>>();

export async function fetchUthmaniAyahRange(surahId: number, fromAyah: number, toAyah: number): Promise<string> {
  let ayahs = CACHE.get(surahId);
  if (!ayahs) {
    const res = await fetch(`https://api.alquran.cloud/v1/surah/${surahId}/quran-uthmani`);
    if (!res.ok) return '';
    const json = (await res.json()) as { data?: { ayahs?: Array<{ numberInSurah: number; text: string }> } };
    ayahs = json?.data?.ayahs || [];
    if (ayahs.length > 0) CACHE.set(surahId, ayahs);
  }
  const start = Math.max(1, fromAyah);
  const end = Math.max(start, toAyah);
  return ayahs
    .filter((a) => a.numberInSurah >= start && a.numberInSurah <= end)
    .slice(0, 12)
    .map((a) => `${a.text} ﴿${a.numberInSurah}﴾`)
    .join(' ')
    .slice(0, 2400);
}

export function getDayKey(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

export function formatDaySeparator(iso: string, locale = 'ar'): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const key = getDayKey(iso);
  if (key === getDayKey(now.toISOString())) return locale === 'ar' ? 'اليوم' : 'Today';
  if (key === getDayKey(yesterday.toISOString())) return locale === 'ar' ? 'أمس' : 'Yesterday';
  return d.toLocaleDateString(locale === 'ar' ? 'ar-EG' : 'en-US', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
}

export function formatInboxTime(iso?: string, locale = 'ar'): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const key = getDayKey(iso);
  if (key === getDayKey(now.toISOString())) {
    return d.toLocaleTimeString(locale === 'ar' ? 'ar-EG' : 'en-US', { hour: '2-digit', minute: '2-digit' });
  }
  if (key === getDayKey(yesterday.toISOString())) {
    return locale === 'ar' ? 'أمس' : 'Yesterday';
  }
  return d.toLocaleDateString(locale === 'ar' ? 'ar-EG' : 'en-US', { day: 'numeric', month: 'short' });
}
