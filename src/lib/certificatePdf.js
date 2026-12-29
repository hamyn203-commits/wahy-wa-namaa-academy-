import { jsPDF } from 'jspdf';

const ARABIC_FONT_STACK = 'Amiri, Tajawal, "Segoe UI", Tahoma, sans-serif';

// Canvas cannot consume CSS variables directly, so resolve the certificate
// palette from the brand token source at render time.
const CERTIFICATE_COLOR_FALLBACKS = Object.freeze({
  paper: 'rgb(250, 247, 240)',
  header: 'rgb(4, 30, 22)',
  gold: 'rgb(200, 160, 75)',
  goldLight: 'rgb(231, 202, 126)',
  ink: 'rgb(20, 35, 28)',
  name: 'rgb(7, 56, 42)',
  muted: 'rgb(72, 88, 80)',
});

function readCertificatePalette() {
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') {
    return CERTIFICATE_COLOR_FALLBACKS;
  }
  const styles = getComputedStyle(document.documentElement);
  const read = (name, fallback) => styles.getPropertyValue(name).trim() || fallback;
  return {
    paper: read('--wn-certificate-paper', CERTIFICATE_COLOR_FALLBACKS.paper),
    header: read('--wn-certificate-header', CERTIFICATE_COLOR_FALLBACKS.header),
    gold: read('--wn-certificate-gold', CERTIFICATE_COLOR_FALLBACKS.gold),
    goldLight: read('--wn-certificate-gold-light', CERTIFICATE_COLOR_FALLBACKS.goldLight),
    ink: read('--wn-certificate-ink', CERTIFICATE_COLOR_FALLBACKS.ink),
    name: read('--wn-certificate-name', CERTIFICATE_COLOR_FALLBACKS.name),
    muted: read('--wn-certificate-muted', CERTIFICATE_COLOR_FALLBACKS.muted),
  };
}

function loadImageElement(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = src;
  });
}

function drawRoyalSealOnCanvas(ctx, cx, cy, size, primaryColor, accentColor) {
  if (typeof Path2D === 'undefined') return;
  ctx.save();
  ctx.translate(cx - size / 2, cy - size / 2);
  ctx.scale(size / 240, size / 240);

  const octagon = new Path2D(
    'M72 22 H168 L218 72 V168 L168 218 H72 L22 168 V72 Z M76 31 H164 L209 76 V164 L164 209 H76 L31 164 V76 Z'
  );
  ctx.fillStyle = accentColor;
  ctx.fill(octagon, 'evenodd');

  ctx.fillStyle = primaryColor;
  ctx.fill(new Path2D('M120 38 L125 43 L120 48 L115 43 Z'));
  ctx.fill(new Path2D('M120 192 L125 197 L120 202 L115 197 Z'));

  ctx.translate(120, 120);
  ctx.scale(0.64, 0.64);
  ctx.translate(-120, -118);

  ctx.fillStyle = primaryColor;
  ctx.fill(new Path2D('M30 58 L50 44 V130 H110 V58 L130 44 V138 L118 150 H42 L30 138 Z'));
  ctx.fillStyle = accentColor;
  ctx.fill(new Path2D('M80 65 Q83.8 78.2 97 82 Q83.8 85.8 80 99 Q76.2 85.8 63 82 Q76.2 78.2 80 65 Z'));
  ctx.fill(
    new Path2D(
      'M162 50 H198 L210 62 V178 L198 190 H42 L26 170 H190 V110 H162 L150 98 V62 Z '
      + 'M174 70 H186 L190 74 V86 L186 90 H174 L170 86 V74 Z'
    ),
    'evenodd'
  );
  ctx.restore();
}

// jsPDF's built-in fonts are Latin-1 only and it does not shape Arabic text.
// Render the Arabic certificate in the browser (which shapes Arabic natively)
// and embed the result as a full-page image inside the PDF.
async function renderArabicCertificatePage({ certificate, courseTitle, studentName }) {
  if (typeof document === 'undefined') return null;
  try {
    await document.fonts?.ready;
  } catch {
    /* webfonts are optional; the browser fallback still shapes Arabic */
  }

  const width = 2970;
  const height = 2100;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const palette = readCertificatePalette();

  // Warm museum parchment canvas + double gold architectural border
  ctx.fillStyle = palette.paper;
  ctx.fillRect(0, 0, width, height);

  ctx.strokeStyle = palette.gold;
  ctx.lineWidth = 10;
  ctx.strokeRect(70, 70, width - 140, height - 140);
  ctx.lineWidth = 3;
  ctx.strokeRect(102, 102, width - 204, height - 204);

  // Obsidian emerald top institutional header band
  ctx.fillStyle = palette.header;
  ctx.fillRect(104, 104, width - 208, 360);

  // Embossed Royal Octagonal Seal (Evolution B) centered in header
  drawRoyalSealOnCanvas(ctx, width / 2, 232, 180, palette.paper, palette.goldLight);

  ctx.textAlign = 'center';
  ctx.direction = 'rtl';
  ctx.fillStyle = palette.goldLight;
  ctx.font = `700 44px ${ARABIC_FONT_STACK}`;
  ctx.fillText('أكاديمية وَحْيٌ وَنَمَاء  ·  WAHY WA NAMAA ACADEMY', width / 2, 396);

  ctx.fillStyle = palette.name;
  ctx.font = `700 94px ${ARABIC_FONT_STACK}`;
  ctx.fillText('شهادة إتمام وإتقان', width / 2, 620);

  ctx.fillStyle = palette.muted;
  ctx.font = `400 54px ${ARABIC_FONT_STACK}`;
  ctx.fillText('تشهد أكاديمية وَحْيٌ وَنَمَاء بأن', width / 2, 745);

  ctx.fillStyle = palette.ink;
  ctx.font = `700 116px ${ARABIC_FONT_STACK}`;
  ctx.fillText(studentName, width / 2, 910);

  // Decorative hairline rule under student name
  ctx.strokeStyle = palette.gold;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(width / 2 - 420, 960);
  ctx.lineTo(width / 2 + 420, 960);
  ctx.stroke();

  ctx.fillStyle = palette.muted;
  ctx.font = `400 54px ${ARABIC_FONT_STACK}`;
  ctx.fillText('قد أتمّ بنجاح وإتقان برنامج', width / 2, 1065);

  ctx.fillStyle = palette.name;
  ctx.font = `700 76px ${ARABIC_FONT_STACK}`;
  ctx.fillText(courseTitle, width / 2, 1195);

  // Signature slogan line
  ctx.fillStyle = palette.gold;
  ctx.font = `700 46px ${ARABIC_FONT_STACK}`;
  ctx.fillText('وَحْيٌ يُتلى… وأثرٌ ينمو', width / 2, 1340);

  const score = Number(certificate.metadata?.score);
  const issuedDate = certificate.issuedAt ? new Date(certificate.issuedAt).toLocaleDateString('ar-EG') : '';
  ctx.textAlign = 'right';
  ctx.direction = 'rtl';
  ctx.fillStyle = palette.muted;
  ctx.font = `400 42px ${ARABIC_FONT_STACK}`;
  ctx.fillText(`التاريخ: ${issuedDate}`, width - 260, 1590);
  ctx.fillText(`التقدير: ${Number.isFinite(score) ? score : 100}%`, width - 260, 1670);
  ctx.textAlign = 'left';
  ctx.direction = 'ltr';
  ctx.fillText(`Certificate ID: ${certificate.certificateId || ''}`, 260, 1670);

  if (certificate.qrCode) {
    try {
      const qr = await loadImageElement(certificate.qrCode);
      ctx.drawImage(qr, width / 2 - 170, 1460, 340, 340);
      ctx.textAlign = 'center';
      ctx.direction = 'rtl';
      ctx.font = `400 34px ${ARABIC_FONT_STACK}`;
      ctx.fillText('امسح للتحقق من الأصالة', width / 2, 1865);
    } catch {
      /* QR optional */
    }
  }

  return canvas.toDataURL('image/png');
}

export async function downloadCertificatePdf({ certificate, locale = 'ar' }) {
  const ar = locale === 'ar';
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const courseTitle = certificate.course?.title?.[locale] || certificate.course?.title?.ar || 'Course';
  const studentName = certificate.student?.name || 'Student';

  if (ar) {
    const pageImage = await renderArabicCertificatePage({ certificate, courseTitle, studentName });
    if (pageImage) {
      doc.addImage(pageImage, 'PNG', 0, 0, 297, 210);
      doc.save(`certificate-${certificate.certificateId}.pdf`);
      return;
    }
  }

  // Museum parchment background + antique gold double border
  doc.setFillColor(250, 247, 240);
  doc.rect(0, 0, 297, 210, 'F');
  doc.setDrawColor(200, 160, 75);
  doc.setLineWidth(1.2);
  doc.rect(8, 8, 281, 194);
  doc.setLineWidth(0.4);
  doc.rect(11, 11, 275, 188);

  doc.setFillColor(4, 30, 22);
  doc.rect(11, 11, 275, 36, 'F');
  doc.setTextColor(231, 202, 126);
  doc.setFontSize(18);
  doc.text('WAHY WA NAMAA ACADEMY', 148.5, 25, { align: 'center' });
  doc.setFontSize(10);
  doc.setTextColor(250, 247, 240);
  doc.text('Rooted in Revelation. Alive in Growth.', 148.5, 35, { align: 'center' });

  doc.setTextColor(7, 56, 42);
  doc.setFontSize(22);
  doc.text('Certificate of Mastery', 148.5, 66, { align: 'center' });
  doc.setTextColor(72, 88, 80);
  doc.setFontSize(13);
  doc.text('This certifies that', 148.5, 80, { align: 'center' });
  doc.setFontSize(28);
  doc.setTextColor(20, 35, 28);
  doc.text(studentName, 148.5, 98, { align: 'center' });
  doc.setFontSize(13);
  doc.setTextColor(72, 88, 80);
  doc.text('has successfully completed', 148.5, 114, { align: 'center' });
  doc.setFontSize(18);
  doc.setTextColor(7, 56, 42);
  doc.text(courseTitle, 148.5, 128, { align: 'center' });

  doc.setTextColor(72, 88, 80);
  doc.setFontSize(11);
  doc.text(`Date: ${new Date(certificate.issuedAt).toLocaleDateString('en-US')}`, 26, 166);
  doc.text(`Score: ${certificate.metadata?.score ?? 100}%`, 26, 174);
  doc.text(`ID: ${certificate.certificateId}`, 26, 182);

  if (certificate.qrCode) {
    try {
      doc.addImage(certificate.qrCode, 'PNG', 226, 144, 42, 42);
      doc.setFontSize(9);
      doc.text('Scan to verify', 247, 191, { align: 'center' });
    } catch {
      /* QR optional */
    }
  }

  doc.save(`certificate-${certificate.certificateId}.pdf`);
}
