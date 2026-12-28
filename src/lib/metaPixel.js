const PIXEL_ID = String(import.meta.env.VITE_META_PIXEL_ID || '').trim();

function canUseDom() {
  return typeof window !== 'undefined' && typeof document !== 'undefined';
}

export function createMetaEventId() {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch { /* fallback below */ }
  return `evt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function readMetaBrowserIds() {
  if (!canUseDom()) return { fbp: '', fbc: '' };
  const cookies = String(document.cookie || '');
  const read = (name) => {
    const match = cookies.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
    return match ? decodeURIComponent(match[1]) : '';
  };
  return { fbp: read('_fbp'), fbc: read('_fbc') };
}

export function initMetaPixel() {
  if (!PIXEL_ID || !canUseDom() || window.fbq) return;
  /* eslint-disable */
  !(function (f, b, e, v, n, t, s) {
    if (f.fbq) return;
    n = f.fbq = function () {
      n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments);
    };
    if (!f._fbq) f._fbq = n;
    n.push = n;
    n.loaded = !0;
    n.version = '2.0';
    n.queue = [];
    t = b.createElement(e);
    t.async = !0;
    t.src = v;
    s = b.getElementsByTagName(e)[0];
    s.parentNode.insertBefore(t, s);
  })(window, document, 'script', 'https://connect.facebook.net/en_US/fbevents.js');
  /* eslint-enable */
  window.fbq('init', PIXEL_ID);
  window.fbq('track', 'PageView');
}

export function trackMetaEvent(eventName, params = {}, eventId) {
  if (!PIXEL_ID || !canUseDom() || typeof window.fbq !== 'function') return;
  if (eventId) {
    window.fbq('track', eventName, params, { eventID: eventId });
    return;
  }
  window.fbq('track', eventName, params);
}
