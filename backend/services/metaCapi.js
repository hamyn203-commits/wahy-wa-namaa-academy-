'use strict';

const crypto = require('crypto');
const { hashPhoneSha256, hashFirstNameSha256 } = require('../utils/trialBooking');

function capiConfigured() {
  return Boolean(process.env.META_PIXEL_ID && process.env.META_CAPI_ACCESS_TOKEN);
}

function buildMetaUserData({ phone, firstName, clientIp, userAgent, fbp, fbc } = {}) {
  const hashedPhone = hashPhoneSha256(phone);
  const hashedFirstName = hashFirstNameSha256(firstName);
  return {
    ph: hashedPhone ? [hashedPhone] : undefined,
    fn: hashedFirstName ? [hashedFirstName] : undefined,
    client_ip_address: clientIp || undefined,
    client_user_agent: userAgent || undefined,
    fbp: fbp || undefined,
    fbc: fbc || undefined,
  };
}

async function sendMetaEvent({
  eventName = 'Lead',
  eventId,
  phone,
  firstName,
  eventSourceUrl,
  fbp,
  fbc,
  clientIp,
  userAgent,
} = {}) {
  const resolvedEventId = String(eventId || '').trim() || crypto.randomUUID();
  if (!capiConfigured()) {
    return { skipped: true, reason: 'missing_credentials', eventId: resolvedEventId, eventName };
  }

  const pixelId = process.env.META_PIXEL_ID;
  const token = process.env.META_CAPI_ACCESS_TOKEN;
  const payload = {
    data: [
      {
        event_name: eventName,
        event_time: Math.floor(Date.now() / 1000),
        event_id: resolvedEventId,
        action_source: 'website',
        event_source_url: eventSourceUrl || process.env.FRONTEND_URL || process.env.SITE_URL || '',
        user_data: buildMetaUserData({ phone, firstName, clientIp, userAgent, fbp, fbc }),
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
      console.warn(`[meta-capi] ${eventName} event failed:`, response.status, text.slice(0, 180));
      return { skipped: false, ok: false, status: response.status, eventId: resolvedEventId, eventName };
    }
    return { skipped: false, ok: true, eventId: resolvedEventId, eventName };
  } catch (error) {
    console.warn(`[meta-capi] ${eventName} event error:`, error?.message || error);
    return { skipped: false, ok: false, error: error?.message || 'network', eventId: resolvedEventId, eventName };
  }
}

async function sendMetaLeadEvent(payload = {}) {
  return sendMetaEvent({ ...payload, eventName: 'Lead' });
}

async function sendMetaScheduleEvent(payload = {}) {
  return sendMetaEvent({ ...payload, eventName: 'Schedule' });
}

function enqueueMetaEvent(payload) {
  setImmediate(() => {
    sendMetaEvent(payload).catch((error) => {
      console.warn(`[meta-capi] async ${payload?.eventName || 'Lead'} dispatch failed:`, error?.message || error);
    });
  });
}

function enqueueMetaLeadEvent(payload = {}) {
  enqueueMetaEvent({ ...payload, eventName: 'Lead' });
}

function enqueueMetaScheduleEvent(payload = {}) {
  enqueueMetaEvent({ ...payload, eventName: 'Schedule' });
}

module.exports = {
  capiConfigured,
  buildMetaUserData,
  sendMetaEvent,
  sendMetaLeadEvent,
  sendMetaScheduleEvent,
  enqueueMetaEvent,
  enqueueMetaLeadEvent,
  enqueueMetaScheduleEvent,
};
