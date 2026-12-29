'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const trialsRouter = require('../routes/trials');
const { signTrialCompletionToken } = require('../utils/trialBooking');

function createServer() {
  const app = express();
  app.use(express.json());
  app.use('/api/trials', trialsRouter);
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        close: () => new Promise((done) => server.close(done)),
      });
    });
  });
}

test('GET /api/trials/:id/track rejects missing or tampered HMAC tokens with 401', async () => {
  const srv = await createServer();
  try {
    const resMissing = await fetch(`${srv.baseUrl}/api/trials/mock-trial-1/track`);
    assert.equal(resMissing.status, 401);
    const bodyMissing = await resMissing.json();
    assert.equal(bodyMissing.code, 'TRACK_TOKEN_INVALID');

    const resBad = await fetch(`${srv.baseUrl}/api/trials/mock-trial-1/track?t=tampered-token`);
    assert.equal(resBad.status, 401);
  } finally {
    await srv.close();
  }
});

test('POST /api/trials/:id/negotiate/confirm-slot and /escalate reject unauthorized callers with 401', async () => {
  const srv = await createServer();
  try {
    const confirmRes = await fetch(`${srv.baseUrl}/api/trials/mock-trial-1/negotiate/confirm-slot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messageId: 'fake' }),
    });
    assert.equal(confirmRes.status, 401);
    assert.equal((await confirmRes.json()).code, 'CONFIRM_SLOT_UNAUTHORIZED');

    const escalateRes = await fetch(`${srv.baseUrl}/api/trials/mock-trial-1/negotiate/escalate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'test' }),
    });
    assert.equal(escalateRes.status, 401);
    assert.equal((await escalateRes.json()).code, 'ESCALATE_UNAUTHORIZED');
  } finally {
    await srv.close();
  }
});

test('POST /api/trials/:id/negotiate blocks phone number sharing via inspectChatSafety even with valid visitor token', async () => {
  const srv = await createServer();
  try {
    const token = signTrialCompletionToken('mock-trial-1');
    const res = await fetch(`${srv.baseUrl}/api/trials/mock-trial-1/negotiate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        completionToken: token,
        text: 'تواصل معي على 01012345678 خارج المنصة',
      }),
    });
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.code, 'CHAT_SAFETY_BLOCKED');
  } finally {
    await srv.close();
  }
});

test('POST /api/trials/lookup enforces 2-factor referenceNumber + whatsappPhone match and issues valid tracking token', async () => {
  const srv = await createServer();
  try {
    // 1. Invalid inputs return 400
    const badInputRes = await fetch(`${srv.baseUrl}/api/trials/lookup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ referenceNumber: 'X', whatsappPhone: '123' }),
    });
    assert.equal(badInputRes.status, 400);

    // 2. Valid reference with wrong phone returns uniform 404 (no PII leak)
    const wrongPhoneRes = await fetch(`${srv.baseUrl}/api/trials/lookup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ referenceNumber: 'WN-MOCK-1001', whatsappPhone: '+201099999999' }),
    });
    assert.equal(wrongPhoneRes.status, 404);
    const wrongPhoneBody = await wrongPhoneRes.json();
    assert.equal(wrongPhoneBody.code, 'TRIAL_LOOKUP_NOT_FOUND');
    assert.equal(wrongPhoneBody.trial, undefined);

    // 3. Matching reference (case-insensitive) + Egypt local format matching stored +20 returns valid session
    const okRes = await fetch(`${srv.baseUrl}/api/trials/lookup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ referenceNumber: 'wn-mock-1001', whatsappPhone: '01012345678', locale: 'ar' }),
    });
    assert.equal(okRes.status, 200);
    const okBody = await okRes.json();
    assert.equal(okBody.success, true);
    assert.equal(okBody.trialId, 'mock-trial-1');
    assert.ok(okBody.completionToken);
    assert.equal(okBody.trial.studentName, 'عمر خالد');

    // 4. Issued token immediately authorizes GET /api/trials/:id/track
    const trackRes = await fetch(
      `${srv.baseUrl}/api/trials/${encodeURIComponent(okBody.trialId)}/track?t=${encodeURIComponent(okBody.completionToken)}`
    );
    assert.equal(trackRes.status, 200);
    const trackBody = await trackRes.json();
    assert.equal(trackBody.success, true);
    assert.equal(trackBody.trial._id, 'mock-trial-1');
  } finally {
    await srv.close();
  }
});
