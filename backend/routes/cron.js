const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const { connectDB } = require('../config/database');
const { checkUpcomingSessions } = require('../services/scheduler');
const { isWeakProductionSecret } = require('../middleware/auth');

function safeEqual(a, b) {
  const left = crypto.createHash('sha256').update(String(a || '')).digest();
  const right = crypto.createHash('sha256').update(String(b || '')).digest();
  return crypto.timingSafeEqual(left, right);
}

async function handleRemindersCron(req, res) {
  const secret = process.env.CRON_SECRET;
  const supplied = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');

  if (process.env.NODE_ENV === 'production' && isWeakProductionSecret(secret)) {
    return res.status(503).json({ error: 'Scheduler secret is not securely configured' });
  }

  if (!secret || !supplied || !safeEqual(secret, supplied)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  try {
    const connected = await connectDB();
    if (!connected) return res.status(503).json({ error: 'Database unavailable' });

    const summary = await checkUpcomingSessions();
    return res.json({ success: true, ranAt: new Date().toISOString(), summary });
  } catch (error) {
    console.error('Reminder cron failed:', error.message);
    return res.status(500).json({ error: 'Reminder job failed' });
  }
}

router.get('/reminders', handleRemindersCron);
router.post('/reminders', handleRemindersCron);
router.get('/session-reminders', handleRemindersCron);
router.post('/session-reminders', handleRemindersCron);

/**
 * Daily operational digest — the four conditions that must never wait for a
 * human to open a screen by chance. Idempotent per calendar day.
 */
async function handleDailyOpsDigest(req, res) {
  const secret = process.env.CRON_SECRET;
  const supplied = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');

  if (process.env.NODE_ENV === 'production' && isWeakProductionSecret(secret)) {
    return res.status(503).json({ error: 'Scheduler secret is not securely configured' });
  }

  if (!secret || !supplied || !safeEqual(secret, supplied)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  try {
    const connected = await connectDB();
    if (!connected) return res.status(503).json({ error: 'Database unavailable' });

    const dryRun = String(req.query.dryRun || '').toLowerCase() === 'true';
    const { sendDailyDigest } = require('../services/opsDigest');
    const result = await sendDailyDigest({ dryRun });

    return res.json({ success: true, ranAt: new Date().toISOString(), ...result });
  } catch (error) {
    console.error('Daily ops digest failed:', error.message);
    return res.status(500).json({ error: 'Daily ops digest failed' });
  }
}

router.get('/daily-ops-digest', handleDailyOpsDigest);
router.post('/daily-ops-digest', handleDailyOpsDigest);

/**
 * Analytics retention (approved policy).
 *  - IP hashes are scrubbed after 30 days while the aggregate row is kept.
 *  - Personal identity is detached from the visitor profile after 180 days,
 *    leaving anonymous counters for year-over-year comparisons.
 * Raw events / drafts disappear through their own TTL indexes.
 */
async function handleAnalyticsRetention(req, res) {
  const secret = process.env.CRON_SECRET;
  const supplied = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');

  if (process.env.NODE_ENV === 'production' && isWeakProductionSecret(secret)) {
    return res.status(503).json({ error: 'Scheduler secret is not securely configured' });
  }
  if (!secret || !supplied || !safeEqual(secret, supplied)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const dryRun = String(req.query.dryRun || '') === 'true';
  try {
    const connected = await connectDB();
    if (!connected) return res.status(503).json({ error: 'Database unavailable' });

    const SiteVisit = require('../models/SiteVisit');
    const VisitorProfile = require('../models/VisitorProfile');

    const now = Date.now();
    const ipCutoff = new Date(now - 30 * 24 * 60 * 60 * 1000);
    const identityCutoff = new Date(now - 180 * 24 * 60 * 60 * 1000);

    const ipFilter = { createdAt: { $lt: ipCutoff }, ipHash: { $ne: '' } };
    const identityFilter = { lastSeenAt: { $lt: identityCutoff }, 'identity.phone': { $ne: '' } };

    if (dryRun) {
      const [ipRows, identityRows] = await Promise.all([
        SiteVisit.countDocuments(ipFilter),
        VisitorProfile.countDocuments(identityFilter),
      ]);
      return res.json({ success: true, dryRun: true, wouldScrubIps: ipRows, wouldDetachIdentities: identityRows });
    }

    const ipResult = await SiteVisit.updateMany(ipFilter, { $set: { ipHash: '', ipMasked: '' } });
    const identityResult = await VisitorProfile.updateMany(identityFilter, {
      $set: {
        'identity.userId': null,
        'identity.name': '',
        'identity.phone': '',
        'identity.whatsapp': '',
        'identity.email': '',
        'identity.leadType': '',
        'identity.leadId': null,
        'identity.confidence': 0,
        'identity.linkedAt': null,
      },
    });

    const summary = {
      scrubbedIps: ipResult?.modifiedCount || 0,
      detachedIdentities: identityResult?.modifiedCount || 0,
    };
    console.log('[analytics-retention]', summary);
    return res.json({ success: true, ranAt: new Date().toISOString(), summary });
  } catch (error) {
    console.error('Analytics retention cron failed:', error.message);
    return res.status(500).json({ error: 'Analytics retention job failed' });
  }
}

router.get('/analytics-retention', handleAnalyticsRetention);
router.post('/analytics-retention', handleAnalyticsRetention);

/**
 * Managed-children age-18 graduation sweep.
 * Transitions any managed child who has reached age 18 into an independent adult
 * student account, revoking child tablet credentials and transferring consent.
 */
async function handleManagedChildrenGraduation(req, res) {
  const secret = process.env.CRON_SECRET;
  const supplied = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');

  if (process.env.NODE_ENV === 'production' && isWeakProductionSecret(secret)) {
    return res.status(503).json({ error: 'Scheduler secret is not securely configured' });
  }
  if (!secret || !supplied || !safeEqual(secret, supplied)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const dryRun = String(req.query.dryRun || '').toLowerCase() === 'true';
  try {
    const connected = await connectDB();
    if (!connected) return res.status(503).json({ error: 'Database unavailable' });

    const { graduateAdultManagedChildren } = require('../services/managedChildren');
    const summary = await graduateAdultManagedChildren({ dryRun });
    return res.json({ success: true, ranAt: new Date().toISOString(), summary });
  } catch (error) {
    console.error('Managed children graduation cron failed:', error.message);
    return res.status(500).json({ error: 'Managed children graduation job failed' });
  }
}

router.get('/managed-children-graduation', handleManagedChildrenGraduation);
router.post('/managed-children-graduation', handleManagedChildrenGraduation);

module.exports = router;
