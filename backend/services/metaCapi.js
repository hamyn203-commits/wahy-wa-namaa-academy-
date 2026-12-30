'use strict';

const crypto = require('crypto');
const { hashPhoneSha256, hashFirstNameSha256 } = require('../utils/trialBooking');

function capiConfigured() {
  return Boolean(process.env.META_PIXEL_ID && process.env.META_CAPI_ACCESS_TOKEN);
}

function hashEmailSha256(email) {
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized || !normalized.includes('@')) return '';
  return crypto.createHash('sha256').update(normalized).digest('hex');
}

function hashExternalIdSha256(externalId) {
  const normalized = String(externalId || '').trim();
  if (!normalized) return '';
  return crypto.createHash('sha256').update(normalized).digest('hex');
}

function buildMetaFbc({ fbc, fbclid, fbclidAt } = {}) {
  const explicit = String(fbc || '').trim();
  if (explicit) return explicit;
  const cleanFbclid = String(fbclid || '').trim();
  if (!cleanFbclid) return undefined;
  const tsMs = fbclidAt ? new Date(fbclidAt).getTime() : Date.now();
  const safeTs = Number.isFinite(tsMs) && tsMs > 0 ? Math.floor(tsMs) : Date.now();
  return `fb.1.${safeTs}.${cleanFbclid}`;
}

function buildMetaUserData({
  phone,
  firstName,
  email,
  externalId,
  clientIp,
  userAgent,
  fbp,
  fbc,
  fbclid,
  fbclidAt,
} = {}) {
  const hashedPhone = hashPhoneSha256(phone);
  const hashedFirstName = hashFirstNameSha256(firstName);
  const hashedEmail = hashEmailSha256(email);
  const hashedExternalId = hashExternalIdSha256(externalId);
  const resolvedFbc = buildMetaFbc({ fbc, fbclid, fbclidAt });
  const data = {};
  if (hashedPhone) data.ph = [hashedPhone];
  if (hashedFirstName) data.fn = [hashedFirstName];
  if (hashedEmail) data.em = [hashedEmail];
  if (hashedExternalId) data.external_id = [hashedExternalId];
  if (clientIp) data.client_ip_address = clientIp;
  if (userAgent) data.client_user_agent = userAgent;
  if (fbp) data.fbp = fbp;
  if (resolvedFbc) data.fbc = resolvedFbc;
  return data;
}

function buildMetaCustomData(customData) {
  if (!customData || typeof customData !== 'object') return undefined;
  const out = {};
  if (Number.isFinite(Number(customData.value)) && Number(customData.value) >= 0) {
    out.value = Math.round(Number(customData.value) * 100) / 100;
  }
  if (customData.currency) {
    out.currency = String(customData.currency).trim().toUpperCase().slice(0, 8);
  }
  if (customData.orderId || customData.order_id) {
    out.order_id = String(customData.orderId || customData.order_id).trim().slice(0, 80);
  }
  if (customData.contentType || customData.content_type) {
    out.content_type = String(customData.contentType || customData.content_type).trim().slice(0, 40);
  }
  if (customData.contentName || customData.content_name) {
    out.content_name = String(customData.contentName || customData.content_name).trim().slice(0, 120);
  }
  const rawIds = customData.contentIds || customData.content_ids;
  if (Array.isArray(rawIds) && rawIds.length > 0) {
    out.content_ids = rawIds.map((id) => String(id || '').trim()).filter(Boolean).slice(0, 20);
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

async function sendMetaEvent({
  eventName = 'Lead',
  eventId,
  phone,
  firstName,
  email,
  externalId,
  eventSourceUrl,
  fbp,
  fbc,
  fbclid,
  fbclidAt,
  clientIp,
  userAgent,
  customData,
} = {}) {
  const resolvedEventId = String(eventId || '').trim() || crypto.randomUUID();
  const normalizedCustomData = buildMetaCustomData(customData);
  if (!capiConfigured()) {
    return {
      skipped: true,
      reason: 'missing_credentials',
      eventId: resolvedEventId,
      eventName,
      ...(normalizedCustomData ? { customData: normalizedCustomData } : {}),
    };
  }

  const pixelId = process.env.META_PIXEL_ID;
  const token = process.env.META_CAPI_ACCESS_TOKEN;
  const eventEntry = {
    event_name: eventName,
    event_time: Math.floor(Date.now() / 1000),
    event_id: resolvedEventId,
    action_source: 'website',
    event_source_url: eventSourceUrl || process.env.FRONTEND_URL || process.env.SITE_URL || '',
    user_data: buildMetaUserData({
      phone,
      firstName,
      email,
      externalId,
      clientIp,
      userAgent,
      fbp,
      fbc,
      fbclid,
      fbclidAt,
    }),
    ...(normalizedCustomData ? { custom_data: normalizedCustomData } : {}),
  };
  const payload = { data: [eventEntry] };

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

async function sendMetaPurchaseEvent(payload = {}) {
  const paymentId = String(payload.paymentId || payload.orderId || '').trim();
  const eventId = String(payload.eventId || (paymentId ? `purchase:${paymentId}` : '')).trim() || undefined;
  const amountValue = payload.value !== undefined
    ? Number(payload.value)
    : (payload.amountMinor !== undefined ? Number(payload.amountMinor) / 100 : undefined);
  const customData = {
    ...(payload.customData || {}),
    ...(Number.isFinite(amountValue) ? { value: amountValue } : {}),
    currency: payload.currency || payload.customData?.currency || 'EGP',
    orderId: paymentId || payload.customData?.orderId || undefined,
    contentType: payload.contentType || payload.customData?.contentType || 'product',
    contentName: payload.contentName || payload.customData?.contentName || undefined,
    contentIds: payload.contentIds || payload.customData?.contentIds || undefined,
  };
  return sendMetaEvent({
    ...payload,
    eventName: 'Purchase',
    eventId,
    customData,
  });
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

function enqueueMetaPurchaseEvent(payload = {}) {
  setImmediate(() => {
    sendMetaPurchaseEvent(payload).catch((error) => {
      console.warn('[meta-capi] async Purchase dispatch failed:', error?.message || error);
    });
  });
}

module.exports = {
  capiConfigured,
  hashEmailSha256,
  hashExternalIdSha256,
  buildMetaFbc,
  buildMetaUserData,
  buildMetaCustomData,
  sendMetaEvent,
  sendMetaLeadEvent,
  sendMetaScheduleEvent,
  sendMetaPurchaseEvent,
  enqueueMetaEvent,
  enqueueMetaLeadEvent,
  enqueueMetaScheduleEvent,
  enqueueMetaPurchaseEvent,
};
