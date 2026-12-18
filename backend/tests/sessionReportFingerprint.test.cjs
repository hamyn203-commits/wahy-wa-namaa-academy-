'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const SessionReportDelivery = require('../models/SessionReportDelivery');
const whatsapp = require('../services/whatsapp');
const {
  claimSessionReportDelivery,
  createReportFingerprint,
} = require('../services/sessionReportDelivery');

const base = {
  sessionId: '507f1f77bcf86cd799439011',
  studentId: '507f1f77bcf86cd799439012',
  report: { memorizationScore: 9, notes: '', surahRecited: 'Al-Mulk' },
};

const recipients = [
  ['+201001234567', ['01001234567', '0100 123-4567', '201001234567', '+20 100 123 4567']],
  ['+966501234567', ['0501234567', '(050) 123-4567', '966501234567']],
  ['+14155550100', ['+1 (415) 555-0100', '14155550100', ' +1.415.555.0100 ']],
];

for (const [canonical, variants] of recipients) {
  test(`provider-equivalent recipient formatting shares fingerprint for ${canonical}`, () => {
    const expected = createReportFingerprint({ ...base, recipientPhone: canonical });
    for (const recipientPhone of [canonical, ...variants]) {
      assert.equal(createReportFingerprint({ ...base, recipientPhone }), expected, recipientPhone);
    }
  });
}

test('canonical plus-prefixed numbers retain existing durable-claim fingerprints', () => {
  const canonicalReport = [
    ['memorizationScore', 9], ['tajweedScore', null], ['surahRecited', 'Al-Mulk'],
    ['fromAyah', null], ['toAyah', null], ['nextHomework', null], ['notes', ''],
  ];
  const expected = createHash('sha256')
    .update(JSON.stringify([base.sessionId, base.studentId, '+201001234567', canonicalReport]))
    .digest('hex');
  assert.equal(createReportFingerprint({ ...base, recipientPhone: '+201001234567' }), expected);
});

test('fingerprints use the exact destination produced by the WhatsApp provider', async (t) => {
  const originalFetch = global.fetch;
  const originalLog = console.log;
  const keys = [
    'WHATSAPP_CLOUD_TOKEN', 'WHATSAPP_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID',
    'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_WHATSAPP_FROM',
  ];
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  const destinations = [];
  process.env.WHATSAPP_CLOUD_TOKEN = 'test-token';
  process.env.WHATSAPP_PHONE_NUMBER_ID = 'test-number';
  for (const key of ['WHATSAPP_TOKEN', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_WHATSAPP_FROM']) {
    delete process.env[key];
  }
  console.log = () => {};
  global.fetch = async (_url, options) => {
    destinations.push(JSON.parse(options.body).to);
    return { ok: true, json: async () => ({ messages: [{ id: 'test-id' }] }) };
  };
  t.after(() => {
    global.fetch = originalFetch;
    console.log = originalLog;
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  for (const [canonical, variants] of recipients) {
    for (const recipientPhone of [canonical, ...variants]) {
      const result = await whatsapp.sendRawWhatsAppMessage(recipientPhone, 'fingerprint test');
      assert.equal(result.success, true);
      const sentDigits = destinations.at(-1);
      assert.equal(createReportFingerprint({ ...base, recipientPhone }),
        createReportFingerprint({ ...base, recipientPhone: `+${sentDigits}` }), recipientPhone);
    }
  }
});

test('different provider destinations retain distinct fingerprints', () => {
  const fingerprint = (recipientPhone) => createReportFingerprint({ ...base, recipientPhone });
  assert.notEqual(fingerprint('+201001234567'), fingerprint('+201001234568'));
  assert.notEqual(fingerprint('+201001234567'), fingerprint('2001001234567'));
});

test('positive integer recipients use the same provider destination as strings', () => {
  assert.equal(
    createReportFingerprint({ ...base, recipientPhone: 201001234567 }),
    createReportFingerprint({ ...base, recipientPhone: '+201001234567' })
  );
});

test('report content, student and session identities remain part of the fingerprint', () => {
  const input = { ...base, recipientPhone: '+201001234567' };
  const fingerprint = createReportFingerprint(input);
  for (const changes of [
    { sessionId: '507f1f77bcf86cd799439013' },
    { studentId: '507f1f77bcf86cd799439014' },
    { report: { ...base.report, notes: 'Updated feedback' } },
  ]) {
    assert.notEqual(createReportFingerprint({ ...input, ...changes }), fingerprint);
  }
});

test('empty, invalid and non-E.164 provider destinations are rejected before claim writes', async (t) => {
  const originalUpdateOne = SessionReportDelivery.updateOne;
  let writes = 0;
  SessionReportDelivery.updateOne = async () => { writes += 1; throw new Error('unexpected write'); };
  t.after(() => { SessionReportDelivery.updateOne = originalUpdateOne; });

  for (const recipientPhone of [
    undefined, null, false, true, 0, -201001234567, 201001234567.5,
    NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, {}, ['201001234567'],
    '', '  ', '+().-', 'mock-phone', '٠١٠٠١٢٣٤٥٦٧', '1234567',
    '1234567890123456', '00201001234567', '010012345678', '05012345678',
  ]) {
    const input = { ...base, recipientPhone };
    assert.throws(() => createReportFingerprint(input), TypeError, String(recipientPhone));
    await assert.rejects(claimSessionReportDelivery(input), TypeError);
  }
  assert.equal(writes, 0);
});

test('equivalent formatting reuses an existing unknown delivery claim', async (t) => {
  const original = {
    updateOne: SessionReportDelivery.updateOne,
    findOneAndUpdate: SessionReportDelivery.findOneAndUpdate,
    create: SessionReportDelivery.create,
    findById: SessionReportDelivery.findById,
  };
  t.after(() => { Object.assign(SessionReportDelivery, original); });
  const records = new Map();
  SessionReportDelivery.updateOne = async () => ({ modifiedCount: 0 });
  SessionReportDelivery.findOneAndUpdate = async () => null;
  SessionReportDelivery.create = async (record) => {
    if (records.has(record._id)) {
      const error = new Error('duplicate delivery claim');
      error.code = 11000;
      throw error;
    }
    records.set(record._id, record);
    return record;
  };
  SessionReportDelivery.findById = (id) => ({ lean: async () => records.get(id) });

  const first = await claimSessionReportDelivery({ ...base, recipientPhone: '+201001234567' });
  first.record.status = 'unknown';
  const retry = await claimSessionReportDelivery({ ...base, recipientPhone: '(0100) 123-4567' });
  assert.equal(first.acquired, true);
  assert.equal(retry.acquired, false);
  assert.equal(retry.record.status, 'unknown');
  assert.equal(retry.record._id, first.record._id);
  assert.equal(records.size, 1);
});
