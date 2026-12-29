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
