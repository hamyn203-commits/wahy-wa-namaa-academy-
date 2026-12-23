import { jsPDF } from 'jspdf';

const ARABIC_FONT_STACK = 'Amiri, Tajawal, "Segoe UI", Tahoma, sans-serif';

// Canvas cannot consume CSS variables directly, so resolve the certificate
// palette from the brand token source at render time. The fallbacks mirror the
// English jsPDF path below and keep rendering safe when styles are unavailable.
const CERTIFICATE_COLOR_FALLBACKS = Object.freeze({
  paper: 'rgb(255, 255, 255)',
  header: 'rgb(5, 150, 105)',
  ink: 'rgb(30, 30, 30)',
  name: 'rgb(13, 122, 82)',
  muted: 'rgb(60, 60, 60)',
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

  ctx.fillStyle = palette.paper;
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = palette.header;
  ctx.fillRect(0, 0, width, 400);

  ctx.textAlign = 'center';
  ctx.direction = 'rtl';
  ctx.fillStyle = palette.paper;
  ctx.font = `700 92px ${ARABIC_FONT_STACK}`;
  ctx.fillText('شهادة إتمام — أكاديمية وَحْيٌ وَنَمَاء', width / 2, 190);
  ctx.font = `400 44px ${ARABIC_FONT_STACK}`;
  ctx.fillText('V4.0', width / 2, 290);

  ctx.fillStyle = palette.ink;
  ctx.font = `400 56px ${ARABIC_FONT_STACK}`;
  ctx.fillText('تشهد هذه الشهادة بأن', width / 2, 560);
  ctx.fillStyle = palette.name;
  ctx.font = `700 110px ${ARABIC_FONT_STACK}`;
  ctx.fillText(studentName, width / 2, 720);
  ctx.fillStyle = palette.muted;
  ctx.font = `400 56px ${ARABIC_FONT_STACK}`;
  ctx.fillText('قد أتم بنجاح دورة', width / 2, 880);
  ctx.fillStyle = palette.ink;
  ctx.font = `700 72px ${ARABIC_FONT_STACK}`;
  ctx.fillText(courseTitle, width / 2, 1020);

  const score = Number(certificate.metadata?.score);
  const issuedDate = certificate.issuedAt ? new Date(certificate.issuedAt).toLocaleDateString('ar-EG') : '';
  ctx.textAlign = 'right';
  ctx.direction = 'rtl';
  ctx.fillStyle = palette.muted;
  ctx.font = `400 44px ${ARABIC_FONT_STACK}`;
  ctx.fillText(`التاريخ: ${issuedDate}`, width - 300, 1220);
  ctx.fillText(`النتيجة: ${Number.isFinite(score) ? score : 100}%`, width - 300, 1300);
  ctx.textAlign = 'left';
  ctx.direction = 'ltr';
  ctx.fillText(`ID: ${certificate.certificateId || ''}`, 300, 1380);

  if (certificate.qrCode) {
    try {
      const qr = await loadImageElement(certificate.qrCode);
      ctx.drawImage(qr, 2300, 1050, 450, 450);
      ctx.textAlign = 'center';
      ctx.direction = 'rtl';
      ctx.font = `400 36px ${ARABIC_FONT_STACK}`;
      ctx.fillText('امسح للتحقق', 2525, 1580);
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

  doc.setFillColor(5, 150, 105);
  doc.rect(0, 0, 297, 40, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(22);
  doc.text(ar ? 'شهادة إتمام — أكاديمية وَحْيٌ وَنَمَاء' : 'Certificate — Wahy Wa Namaa Academy', 148, 18, { align: 'center' });
  doc.setFontSize(12);
  doc.text('V4.0', 148, 28, { align: 'center' });

  doc.setTextColor(30, 30, 30);
  doc.setFontSize(14);
  doc.text(ar ? 'تشهد هذه الشهادة بأن' : 'This certifies that', 148, 55, { align: 'center' });
  doc.setFontSize(26);
  doc.setTextColor(13, 122, 82);
  doc.text(studentName, 148, 70, { align: 'center' });
  doc.setFontSize(14);
  doc.setTextColor(60, 60, 60);
  doc.text(ar ? 'قد أتم بنجاح دورة' : 'has completed', 148, 85, { align: 'center' });
  doc.setFontSize(18);
  doc.text(courseTitle, 148, 98, { align: 'center' });

  doc.setFontSize(11);
  doc.text(`${ar ? 'التاريخ' : 'Date'}: ${new Date(certificate.issuedAt).toLocaleDateString(ar ? 'ar-EG' : 'en-US')}`, 30, 120);
  doc.text(`${ar ? 'النتيجة' : 'Score'}: ${certificate.metadata?.score ?? 100}%`, 30, 128);
  doc.text(`ID: ${certificate.certificateId}`, 30, 136);

  if (certificate.qrCode) {
    try {
      doc.addImage(certificate.qrCode, 'PNG', 230, 105, 45, 45);
      doc.setFontSize(9);
      doc.text(ar ? 'امسح للتحقق' : 'Scan to verify', 252, 155, { align: 'center' });
    } catch {
      /* QR optional */
    }
  }

  doc.save(`certificate-${certificate.certificateId}.pdf`);
}
