'use strict';

process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/wahy_contact_reply_test';

const { describe, it, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const mongoose = require('mongoose');

const { generateAccessToken } = require('../middleware/auth');
const User = require('../models/User');
const ContactMessage = require('../models/ContactMessage');
const AdminAuditLog = require('../models/AdminAuditLog');

// MSG-01: contact.js destructures `sendEmail` at require time, so the transport must
// be stubbed BEFORE the router module is loaded. The stub reads a mutable mode flag.
const dispatcher = require('../services/notificationDispatcher');
let emailMode = 'fail';
let lastEmail = null;
dispatcher.sendEmail = async ({ to, subject, html, text }) => {
  lastEmail = { to, subject, html, text };
  if (emailMode === 'fail') {
    return { channel: 'email', sent: false, provider: 'not-configured' };
  }
  if (emailMode === 'throw') {
    throw new Error('smtp-down');
  }
  return { channel: 'email', sent: true, provider: 'smtp' };
};

const contactRouter = require('../routes/contact');

function oid() {
  return new mongoose.Types.ObjectId().toString();
}

function chainable(value) {
  const q = {
    select: () => q,
    populate: () => q,
    sort: () => q,
    skip: () => q,
    limit: () => q,
    session: () => q,
    lean: async () => value,
    catch: () => Promise.resolve(value),
    then: (resolve, reject) => Promise.resolve(value).then(resolve, reject),
  };
  return q;
}

describe('MSG-01 — contact reply delivery is real and honestly reported', () => {
  let server;
  let baseUrl;
  const originals = [];
  const adminId = oid();
  const adminToken = generateAccessToken({
    _id: adminId,
    email: 'admin-msg@wahy.test',
    role: 'admin',
    refreshTokenVersion: 0,
  });

  function patch(obj, prop, fn) {
    originals.push([obj, prop, obj[prop]]);
    obj[prop] = fn;
  }

  function restoreAll() {
    while (originals.length > 0) {
      const [obj, prop, orig] = originals.pop();
      obj[prop] = orig;
    }
  }

  async function apiRequest(method, urlPath, { body } = {}) {
    const headers = { Authorization: `Bearer ${adminToken}` };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { json = { raw: text }; }
    return { status: res.status, json };
  }

  before(async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/contact', contactRouter);
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    restoreAll();
    if (server) await new Promise((resolve) => server.close(resolve));
  });

  afterEach(() => {
    restoreAll();
    emailMode = 'fail';
    lastEmail = null;
  });

  function stubMessage(email = 'parent@example.com') {
    const messageId = oid();
    const base = {
      _id: messageId,
      name: 'أم عبد الله',
      email,
      subject: 'استفسار عن حلقة التجويد',
      message: 'السلام عليكم، أريد معرفة المواعيد.',
      status: 'new',
      replyDeliveryStatus: 'not_attempted',
      replyDeliveryProvider: '',
      replyDeliveryError: '',
      replyDeliveredAt: null,
      toObject() {
        return {
          _id: this._id,
          name: this.name,
          email: this.email,
          subject: this.subject,
          message: this.message,
          status: this.status,
          replyDeliveryStatus: this.replyDeliveryStatus,
          replyDeliveryProvider: this.replyDeliveryProvider,
          replyDeliveryError: this.replyDeliveryError,
          replyDeliveredAt: this.replyDeliveredAt,
        };
      },
    };
    patch(ContactMessage, 'findByIdAndUpdate', async (id, update, options) => {
      if (options && options.new === false) return base;
      if (update && (update.replyDeliveryStatus || update.replyDeliveredAt !== undefined)) {
        Object.assign(base, update);
        return base;
      }
      Object.assign(base, update);
      return base;
    });
    patch(AdminAuditLog, 'create', async (payload) => (Array.isArray(payload) ? [payload[0]] : payload));
    patch(User, 'findById', (id) => {
      if (String(id) === String(adminId)) {
        return chainable({
          _id: adminId,
          email: 'admin-msg@wahy.test',
          role: 'admin',
          isActive: true,
          refreshTokenVersion: 0,
        });
      }
      return chainable(null);
    });
    return { messageId, base };
  }

  it('actually sends the reply and reports delivery.sent = true', async () => {
    emailMode = 'ok';
    const { messageId } = stubMessage();

    const res = await apiRequest('PUT', `/api/contact/${messageId}/reply`, {
      body: { reply: 'وعليكم السلام، المواعيد متاحة مساءً.' },
    });

    assert.equal(res.status, 200, `unexpected: ${JSON.stringify(res.json)}`);
    assert.ok(lastEmail, 'the mail transport must be called');
    assert.equal(lastEmail.to, 'parent@example.com');
    assert.match(lastEmail.subject, /استفسار عن حلقة التجويد/);
    assert.match(lastEmail.html, /المواعيد متاحة/);

    assert.equal(res.json.delivery.attempted, true);
    assert.equal(res.json.delivery.sent, true);
    assert.equal(res.json.delivery.provider, 'smtp');
    assert.equal(res.json.replyDeliveryStatus, 'sent');
    assert.ok(res.json.replyDeliveredAt, 'delivery timestamp must be persisted');
  });

  it('reports delivery.sent = false when no mail provider is configured', async () => {
    emailMode = 'fail';
    const { messageId } = stubMessage();

    const res = await apiRequest('PUT', `/api/contact/${messageId}/reply`, {
      body: { reply: 'تم الرد داخلياً لكن لا يوجد مزوّد بريد.' },
    });

    assert.equal(res.status, 200);
    assert.equal(res.json.delivery.attempted, true);
    assert.equal(res.json.delivery.sent, false);
    assert.equal(res.json.replyDeliveryStatus, 'failed');
    assert.equal(res.json.replyDeliveredAt, null);
  });

  it('reports delivery.sent = false and an error when the transport throws', async () => {
    emailMode = 'throw';
    const { messageId } = stubMessage();

    const res = await apiRequest('PUT', `/api/contact/${messageId}/reply`, {
      body: { reply: 'فشل الإرسال، لكن الرد محفوظ.' },
    });

    assert.equal(res.status, 200);
    assert.equal(res.json.delivery.sent, false);
    assert.equal(res.json.delivery.provider, 'error');
    assert.equal(res.json.delivery.error, 'smtp-down');
    assert.equal(res.json.replyDeliveryStatus, 'failed');
  });

  it('does not attempt delivery when the message has no email address', async () => {
    emailMode = 'ok';
    const { messageId } = stubMessage('');

    const res = await apiRequest('PUT', `/api/contact/${messageId}/reply`, {
      body: { reply: 'رد بدون بريد.' },
    });

    assert.equal(res.status, 200);
    assert.equal(res.json.delivery.attempted, false);
    assert.equal(res.json.delivery.sent, false);
    assert.equal(res.json.replyDeliveryStatus, 'not_attempted');
  });
});
