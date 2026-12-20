'use strict';

/**
 * US-025 — protected admin routes for unknown/failed/stale session report deliveries.
 * Mounted at /api/admin/report-deliveries before the generic /api/admin router.
 * Action paths take an opaque AES-256-GCM delivery token from the listing.
 */

const express = require('express');
const router = express.Router();
const { protect, authorize } = require('../middleware/auth');
const {
  confirmSessionReportDeliveryManually,
  listSessionReportDeliveries,
  recoverStaleSessionReportDeliveryManually,
  retrySessionReportDeliveryManually,
} = require('../services/sessionReportDeliveryAdmin');

router.use(protect, authorize('admin'));

const CONTROLLED_ERROR_CODES = new Set([
  'AUDIT_LOG_REQUIRED',
  'DELIVERY_RECOVERY_REQUIRED',
  'DATABASE_UNAVAILABLE',
  'DELIVERY_TRANSACTION_REQUIRED',
  'DELIVERY_TOKEN_SECRET_UNAVAILABLE',
  'DELIVERY_SOURCE_VERIFICATION_FAILED',
]);

function queryValue(value) {
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && value.every((entry) => typeof entry === 'string')) {
    return value.join(',');
  }
  return value;
}

function requestBody(req) {
  return req.body && typeof req.body === 'object' && !Array.isArray(req.body)
    ? req.body
    : {};
}

function sendDeliveryAdminError(res, error) {
  const code = error?.code ? String(error.code) : null;
  if (code === 'AUDIT_LOG_REQUIRED') {
    return res.status(500).json({
      error: 'Could not record the required audit entry for this delivery action',
      code: 'AUDIT_LOG_REQUIRED',
    });
  }
  if (code && CONTROLLED_ERROR_CODES.has(code)) {
    const status = Number.isInteger(error?.status) && error.status >= 500 && error.status < 600
      ? error.status
      : 503;
    return res.status(status).json({
      error: error?.message || 'Delivery action could not be completed safely',
      code,
    });
  }
  const status = Number.isInteger(error?.status) && error.status >= 400 && error.status < 500
    ? error.status
    : 500;
  if (status >= 500) {
    console.error('[AdminReportDeliveries] Request failed:', code || error?.name || 'error');
    return res.status(500).json({ error: 'Internal server error' });
  }
  return res.status(status).json({
    error: error?.message || 'Request could not be processed',
    ...(code ? { code } : {}),
  });
}

router.get('/', async (req, res) => {
  try {
    const result = await listSessionReportDeliveries({
      status: queryValue(req.query.status),
      session: queryValue(req.query.session),
      student: queryValue(req.query.student),
      page: queryValue(req.query.page),
      limit: queryValue(req.query.limit),
    });
    return res.json({ success: true, ...result });
  } catch (error) {
    return sendDeliveryAdminError(res, error);
  }
});

router.post('/:token/confirm-delivered', async (req, res) => {
  try {
    const body = requestBody(req);
    const result = await confirmSessionReportDeliveryManually({
      token: req.params.token,
      reason: body.reason,
      actorId: req.user?.id,
      req,
    });
    return res.json({ success: true, ...result });
  } catch (error) {
    return sendDeliveryAdminError(res, error);
  }
});

router.post('/:token/recover-stale', async (req, res) => {
  try {
    const body = requestBody(req);
    const result = await recoverStaleSessionReportDeliveryManually({
      token: req.params.token,
      reason: body.reason,
      confirmPossibleDuplicate: body.confirmPossibleDuplicate,
      actorId: req.user?.id,
      req,
    });
    return res.json({ success: true, ...result });
  } catch (error) {
    return sendDeliveryAdminError(res, error);
  }
});

router.post('/:token/retry', async (req, res) => {
  try {
    const body = requestBody(req);
    const result = await retrySessionReportDeliveryManually({
      token: req.params.token,
      reason: body.reason,
      confirmPossibleDuplicate: body.confirmPossibleDuplicate,
      actorId: req.user?.id,
      req,
    });
    return res.json({ success: true, ...result });
  } catch (error) {
    return sendDeliveryAdminError(res, error);
  }
});

module.exports = router;
