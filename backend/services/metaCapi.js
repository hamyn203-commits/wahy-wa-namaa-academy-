'use strict';

const { hashPhoneSha256 } = require('../utils/trialBooking');

function capiConfigured() {
  return Boolean(process.env.META_PIXEL_ID && process.env.META_CAPI_ACCESS_TOKEN);
}

async function sendMetaScheduleEvent({
  eventId,
  phone,
  eventSourceUrl,
  fbp,
  fbc,
  clientIp,
  userAgent,
} = {}) {
  if (!capiConfigured()) {
    return { skipped: true, reason: 'missing_credentials' };
  }

  const pixelId = process.env.META_PIXEL_ID;
  const token = process.env.META_CAPI_ACCESS_TOKEN;
  const hashedPhone = hashPhoneSha256(phone);
  const payload = {
    data: [
      {
        event_name: 'Schedule',
        event_time: Math.floor(Date.now() / 1000),
        event_id: eventId,
        action_source: 'website',
        event_source_url: eventSourceUrl || process.env.FRONTEND_URL || process.env.SITE_URL || '',
        user_data: {
          ph: hashedPhone ? [hashedPhone] : undefined,
          client_ip_address: clientIp || undefined,
          client_user_agent: userAgent || undefined,
          fbp: fbp || undefined,
          fbc: fbc || undefined,
        },
      },
    ],
  };

  if (process.env.META_CAPI_TEST_EVENT_CODE) {
    payload.test_event_code = process.env.META_CAPI_TEST_EVENT_CODE;
  }

  const url = `https://graph.facebook.com/v21.0/${encodeURIComponent(pixelId)}/events?access_token=${encodeURIComponent(token)}`;

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      console.warn('[meta-capi] Schedule event failed:', response.status, text.slice(0, 180));
      return { skipped: false, ok: false, status: response.status };
    }
    return { skipped: false, ok: true };
  } catch (error) {
    console.warn('[meta-capi] Schedule event error:', error?.message || error);
    return { skipped: false, ok: false, error: error?.message || 'network' };
  }
}

function enqueueMetaScheduleEvent(payload) {
  setImmediate(() => {
    sendMetaScheduleEvent(payload).catch((error) => {
      console.warn('[meta-capi] async Schedule dispatch failed:', error?.message || error);
    });
  });
}

module.exports = {
  capiConfigured,
  sendMetaScheduleEvent,
  enqueueMetaScheduleEvent,
};
