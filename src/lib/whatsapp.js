import { SOCIAL_LINKS } from '../config/social';
import { getKnownWaRef, trackWhatsAppCta, waitForWaRef } from './analytics';

const WA_REF_RE = /^WA-[A-Z0-9]{6,8}$/;

/**
 * The official academy number. It always comes from the one source of truth
 * (`SOCIAL_LINKS`, i.e. `VITE_WHATSAPP_URL` or its existing fallback) — never a
 * hard-coded number typed into a page.
 */
export function whatsappNumber() {
  const raw = String(SOCIAL_LINKS.whatsapp || '').trim();
  if (!raw) return '';
  const afterHost = raw.includes('wa.me/') ? raw.split('wa.me/')[1] : raw;
  const digits = String(afterHost || '').split(/[?&#]/)[0].replace(/\D/g, '');
  return digits;
}

/** `https://wa.me/<digits>?text=<arabic message>` built from the official number. */
export function buildWhatsAppLink({ message = '', number } = {}) {
  const digits = number === undefined ? whatsappNumber() : String(number).replace(/\D/g, '');
  if (!digits) return '';
  const text = String(message || '').trim();
  const base = `https://wa.me/${digits}`;
  return text ? `${base}?text=${encodeURIComponent(text)}` : base;
}

/** The attribution footer the coordinator sees in the WhatsApp thread. */
export function appendWaRef(message, waRef) {
  const ref = String(waRef || '').trim().toUpperCase();
  if (!WA_REF_RE.test(ref)) return String(message || '');
  return `${String(message || '').trim()}\n\n(مرجع المتابعة: ${ref})`;
}

/** A reference that is safe to show in the UI (never a partial/garbage code). */
export function normalizeDisplayWaRef(value) {
  const ref = String(value || '').trim().toUpperCase();
  return WA_REF_RE.test(ref) ? ref : '';
}

/**
 * WhatsApp CTA click: record `whatsapp_cta_click` (with `waRef` + `surface` +
 * the chosen plan/section) and hand the visitor to `wa.me` with the reference
 * already in the message, so the ad click and the chat are joinable.
 *
 * The visitor's reference comes from the analytics visit beacon the app sends on
 * page load. If the visitor clicks before that answers, we wait briefly instead
 * of shipping a message without a reference — attribution is the whole point.
 */
export async function openWhatsAppCta({ message = '', surface = '', target = '' } = {}) {
  if (typeof window === 'undefined') return '';

  let waRef = getKnownWaRef();
  if (!waRef) {
    try {
      waRef = await waitForWaRef(1500);
    } catch {
      waRef = '';
    }
  }

  const finalMessage = appendWaRef(message, waRef);
  const href = buildWhatsAppLink({ message: finalMessage });
  if (!href) return '';

  // Recorded with `keepalive`, before navigating away: the tab is about to leave.
  trackWhatsAppCta({ surface, target, waRef });

  window.location.assign(href);
  return href;
}
