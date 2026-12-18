'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const whatsapp = require('../services/whatsapp');

const providerEnvKeys = [
  'WHATSAPP_CLOUD_TOKEN',
  'WHATSAPP_TOKEN',
  'WHATSAPP_PHONE_NUMBER_ID',
  'TWILIO_ACCOUNT_SID',
  'TWILIO_AUTH_TOKEN',
  'TWILIO_WHATSAPP_FROM',
];

async function withProviderFixture(t, { twilio = true } = {}, fetchImpl) {
  const previousEnv = Object.fromEntries(
    [...providerEnvKeys, 'NODE_ENV'].map((key) => [key, process.env[key]])
  );
  const originalFetch = global.fetch;
  const originalConsoleError = console.error;

  process.env.NODE_ENV = 'development';
  process.env.WHATSAPP_CLOUD_TOKEN = 'test-cloud-token';
  process.env.WHATSAPP_PHONE_NUMBER_ID = 'test-phone-number-id';
  if (twilio) {
    process.env.TWILIO_ACCOUNT_SID = 'test-twilio-sid';
    process.env.TWILIO_AUTH_TOKEN = 'test-twilio-token';
    process.env.TWILIO_WHATSAPP_FROM = 'whatsapp:+14155550100';
  } else {
    delete process.env.TWILIO_ACCOUNT_SID;
    delete process.env.TWILIO_AUTH_TOKEN;
    delete process.env.TWILIO_WHATSAPP_FROM;
  }
  delete process.env.WHATSAPP_TOKEN;
  global.fetch = fetchImpl;
  console.error = () => {};

  t.after(() => {
    global.fetch = originalFetch;
    console.error = originalConsoleError;
    for (const [key, value] of Object.entries(previousEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

test('ambiguous provider outcomes never trigger a second WhatsApp provider', async (t) => {
  await t.test('network failure after a Cloud API request is marked unknown', async (subtest) => {
    let calls = 0;
    await withProviderFixture(subtest, {}, async () => {
      calls += 1;
      throw new Error('connection reset');
    });

    const result = await whatsapp.sendRawWhatsAppMessage('+201001234567', 'test report');

    assert.equal(calls, 1);
    assert.equal(result.success, false);
    assert.equal(result.deliveryUnknown, true);
    assert.equal(result.provider, 'whatsapp-cloud');
    assert.notEqual(result.simulated, true);
  });

  for (const status of [408, 503]) {
    await t.test(`Cloud API status ${status} does not fall through to Twilio`, async (subtest) => {
      let calls = 0;
      await withProviderFixture(subtest, {}, async () => {
        calls += 1;
        return { ok: false, status, json: async () => ({ error: 'temporary failure' }) };
      });

      const result = await whatsapp.sendRawWhatsAppMessage('+201001234567', 'test report');

      assert.equal(calls, 1);
      assert.equal(result.success, false);
      assert.equal(result.deliveryUnknown, true);
      assert.equal(result.provider, 'whatsapp-cloud');
    });
  }
});

test('a definitive Cloud API rejection can use the configured Twilio fallback', async (t) => {
  const calls = [];
  await withProviderFixture(t, {}, async (url) => {
    calls.push(String(url));
    if (calls.length === 1) {
      return { ok: false, status: 400, json: async () => ({ error: 'invalid recipient' }) };
    }
    return { ok: true, status: 201, json: async () => ({ sid: 'test-message-id' }) };
  });

  const result = await whatsapp.sendRawWhatsAppMessage('+201001234567', 'test report');

  assert.equal(calls.length, 2);
  assert.match(calls[0], /graph\.facebook\.com/);
  assert.match(calls[1], /api\.twilio\.com/);
  assert.equal(result.success, true);
  assert.equal(result.provider, 'twilio-whatsapp');
});

test('a configured provider rejection is not reported as mock delivery in development', async (t) => {
  await withProviderFixture(t, { twilio: false }, async () => ({
    ok: false,
    status: 400,
    json: async () => ({ error: 'invalid recipient' }),
  }));

  const result = await whatsapp.sendRawWhatsAppMessage('+201001234567', 'test report');

  assert.equal(result.success, false);
  assert.equal(result.provider, 'unavailable');
  assert.notEqual(result.simulated, true);
});
