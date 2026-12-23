'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  DEFAULT_PUBLIC_FEATURES,
  getFeatureProofs,
  getLaunchReadiness,
  getRequiredFeatures,
} = require('../config/launchReadiness');

const KEYS = [
  'WHATSAPP_CLOUD_TOKEN',
  'WHATSAPP_TOKEN',
  'WHATSAPP_PHONE_NUMBER_ID',
  'TWILIO_ACCOUNT_SID',
  'TWILIO_AUTH_TOKEN',
  'TWILIO_WHATSAPP_FROM',
  'WHATSAPP_E2E_VERIFIED',
];

function withCleanWhatsAppEnv(fn) {
  const snapshot = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));
  for (const key of KEYS) delete process.env[key];

  try {
    return fn();
  } finally {
    for (const [key, value] of Object.entries(snapshot)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test('launch readiness accepts Meta WhatsApp Cloud configuration', () => {
  withCleanWhatsAppEnv(() => {
    process.env.WHATSAPP_CLOUD_TOKEN = 'test-token';
    process.env.WHATSAPP_PHONE_NUMBER_ID = '123456789';

    const proof = getFeatureProofs().whatsapp;
    assert.equal(proof.configured, true);
    assert.equal(proof.provider, 'meta-cloud');
    assert.equal(proof.e2eVerified, false);
  });
});

test('launch readiness accepts Twilio WhatsApp configuration', () => {
  withCleanWhatsAppEnv(() => {
    process.env.TWILIO_ACCOUNT_SID = 'AC-test';
    process.env.TWILIO_AUTH_TOKEN = 'test-token';
    process.env.TWILIO_WHATSAPP_FROM = 'whatsapp:+10000000000';

    const proof = getFeatureProofs().whatsapp;
    assert.equal(proof.configured, true);
    assert.equal(proof.provider, 'twilio');
  });
});

test('WhatsApp launch proof remains fail-closed without a complete provider config', () => {
  withCleanWhatsAppEnv(() => {
    process.env.WHATSAPP_CLOUD_TOKEN = 'token-without-phone-id';

    const proof = getFeatureProofs().whatsapp;
    assert.equal(proof.configured, false);
    assert.equal(proof.provider, null);
  });
});

const LAUNCH_ENV_KEYS = [
  'LAUNCH_MODE',
  'LAUNCH_REQUIRED_FEATURES',
  'SITE_URL',
  'FRONTEND_URL',
  'EMAIL_PROVIDER',
  'SMTP_USER',
  'SMTP_PASS',
  'RESEND_API_KEY',
  'EMAIL_FROM',
  'EMAIL_DOMAIN_VERIFIED',
  'EMAIL_E2E_VERIFIED',
  'MANUAL_PAYMENT_ENABLED',
  'MANUAL_PAYMENT_INSTAPAY',
  'MANUAL_PAYMENT_MOBILE_WALLET',
  'MANUAL_PAYMENT_BANK_DETAILS',
  'MANUAL_PAYMENT_E2E_VERIFIED',
  'LIVEKIT_API_KEY',
  'LIVEKIT_API_SECRET',
  'LIVEKIT_URL',
  'LIVEKIT_E2E_VERIFIED',
  ...KEYS,
];

function withLaunchEnv(overrides, fn) {
  const snapshot = Object.fromEntries(LAUNCH_ENV_KEYS.map((key) => [key, process.env[key]]));
  for (const key of LAUNCH_ENV_KEYS) delete process.env[key];
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }

  try {
    return fn();
  } finally {
    for (const [key, value] of Object.entries(snapshot)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test('US-020: public mode cannot drop mandatory launch features via LAUNCH_REQUIRED_FEATURES', () => {
  withLaunchEnv({ LAUNCH_MODE: 'public', LAUNCH_REQUIRED_FEATURES: 'email' }, () => {
    const required = getRequiredFeatures('public');
    assert.deepEqual(required.slice().sort(), ['email', 'livekit', 'manual-payment']);
    assert.deepEqual(required, DEFAULT_PUBLIC_FEATURES);
  });

  // An unset LAUNCH_MODE still means public mode.
  withLaunchEnv({ LAUNCH_REQUIRED_FEATURES: 'manual-payment' }, () => {
    const result = getLaunchReadiness({ databaseConnected: false });
    assert.equal(result.mode, 'public');
    assert.equal(result.ready, false);
    assert.deepEqual(result.requiredFeatures, DEFAULT_PUBLIC_FEATURES);
  });
});

test('US-020: public mode unions explicit feature extras with the mandatory defaults', () => {
  withLaunchEnv({
    LAUNCH_MODE: 'public',
    LAUNCH_REQUIRED_FEATURES: ' EMAIL , whatsapp , custom-check, paymob, Email ',
  }, () => {
    const required = getRequiredFeatures('public');
    assert.equal(new Set(required).size, required.length, 'required features must be de-duplicated');
    assert.deepEqual(required.slice().sort(), [
      'custom-check',
      'email',
      'livekit',
      'manual-payment',
      'paymob',
    ]);
    assert.equal(required.includes('whatsapp'), false, 'WhatsApp is optional in public mode');
  });
});

test('WhatsApp is optional for public launch even when explicitly listed or unconfigured', () => {
  withLaunchEnv({
    LAUNCH_MODE: 'public',
    LAUNCH_REQUIRED_FEATURES: 'whatsapp',
  }, () => {
    const required = getRequiredFeatures('public');
    assert.deepEqual(required.slice().sort(), ['email', 'livekit', 'manual-payment']);
    const result = getLaunchReadiness({ databaseConnected: false });
    assert.equal(result.features.whatsapp.configured, false);
    assert.equal(
      result.blockers.some((blocker) => blocker.feature === 'whatsapp'),
      false,
      'unconfigured WhatsApp must not block the public launch gate'
    );
  });
});

test('US-020: partial public feature list still returns ready:false with every missing mandatory blocker', () => {
  withLaunchEnv({
    LAUNCH_MODE: 'public',
    LAUNCH_REQUIRED_FEATURES: 'email',
    SITE_URL: 'https://academy.example.test',
    FRONTEND_URL: 'https://academy.example.test',
  }, () => {
    const result = getLaunchReadiness({ databaseConnected: false });

    assert.equal(result.mode, 'public');
    assert.equal(result.ready, false);
    assert.deepEqual(result.requiredFeatures, DEFAULT_PUBLIC_FEATURES);

    const missingFeatures = result.blockers
      .filter((blocker) => blocker.code === 'FEATURE_NOT_CONFIGURED')
      .map((blocker) => blocker.feature)
      .sort();
    assert.deepEqual(missingFeatures, ['email', 'livekit', 'manual-payment']);
    assert.ok(
      result.blockers.some((blocker) => blocker.code === 'DATABASE_NOT_CONNECTED'),
      'unrelated readiness blockers must still be reported'
    );
  });
});

test('US-020: closed-beta may still narrow required features explicitly', () => {
  withLaunchEnv({ LAUNCH_MODE: 'closed-beta' }, () => {
    assert.deepEqual(getRequiredFeatures('closed-beta'), ['email']);
  });

  withLaunchEnv({
    LAUNCH_MODE: 'closed-beta',
    LAUNCH_REQUIRED_FEATURES: 'email',
    SITE_URL: 'https://beta.example.test',
    FRONTEND_URL: 'https://beta.example.test',
  }, () => {
    assert.deepEqual(getRequiredFeatures('closed-beta'), ['email']);
    const result = getLaunchReadiness({ databaseConnected: false });
    assert.equal(result.mode, 'closed-beta');
    assert.deepEqual(result.requiredFeatures, ['email']);
    assert.equal(
      result.blockers.some((blocker) => ['manual-payment', 'livekit'].includes(blocker.feature)),
      false,
      'closed-beta must keep its documented narrowing behavior'
    );
  });
});
