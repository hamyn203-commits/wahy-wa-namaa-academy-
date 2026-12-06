'use strict';

process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/wahy_admin_batch2_test';

const { describe, it, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const mongoose = require('mongoose');

const { generateAccessToken } = require('../middleware/auth');
const User = require('../models/User');
const Teacher = require('../models/Teacher');
const GroupCircle = require('../models/GroupCircle');
const StudentSubscription = require('../models/StudentSubscription');
const Session = require('../models/Session');
const Course = require('../models/Course');
const Lesson = require('../models/Lesson');
const Enrollment = require('../models/Enrollment');
const Payment = require('../models/Payment');
const AdminAuditLog = require('../models/AdminAuditLog');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const ChatMessage = require('../models/ChatMessage');
const GuardianInvitation = require('../models/GuardianInvitation');
const Guardian = require('../models/Guardian');
const TeacherLedger = require('../models/TeacherLedger');

const adminRouter = require('../routes/admin');
const paymentsRouter = require('../routes/payments');
const chatRouter = require('../routes/chat');
const adminPeopleRouter = require('../routes/adminPeople');
const coursesRouter = require('../routes/courses');
const subscriptionsRouter = require('../routes/subscriptions');
const { processTeacherPayout } = require('../services/teacherFinance');
const { logAdminAction } = require('../services/adminAudit');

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

describe('Admin critical batch 2 — bleed-stop and number-truth regressions', () => {
  let server;
  let baseUrl;
  const originals = [];

  const adminId = oid();
  const adminToken = generateAccessToken({
    _id: adminId,
    email: 'admin-batch2@wahy.test',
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

  async function apiRequest(method, urlPath, { body, token = adminToken, router = 'admin' } = {}) {
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { json = { raw: text }; }
    void router;
    return { status: res.status, json };
  }

  before(async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/admin', adminRouter);
    app.use('/api/payments', paymentsRouter);
    app.use('/api/chat', chatRouter);
    app.use('/api/admin/people', adminPeopleRouter);
    app.use('/api/courses', coursesRouter);
    app.use('/api/subscriptions', subscriptionsRouter);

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
  });

  function stubAdminUser() {
    patch(User, 'findById', (id) => {
      if (String(id) === String(adminId)) {
        return chainable({
          _id: adminId,
          email: 'admin-batch2@wahy.test',
          role: 'admin',
          isActive: true,
          refreshTokenVersion: 0,
          preferences: { language: 'ar' },
        });
      }
      return chainable(null);
    });
  }

  function captureAudit(behaviour = 'ok') {
    const captured = [];
    patch(AdminAuditLog, 'create', async (payload) => {
      captured.push(payload);
      if (behaviour === 'fail') throw new Error('audit-write-failed');
      const doc = Array.isArray(payload) ? payload[0] : payload;
      return Array.isArray(payload) ? [doc] : doc;
    });
    return captured;
  }

  /* ------------------------------------------------------------------ OPS-01 */

  describe('OPS-01 — administrator chat oversight', () => {
    function stubConversation() {
      const conversationId = oid();
      patch(Conversation, 'findById', () => chainable({
        _id: conversationId,
        type: 'direct',
        isActive: true,
        lastSeq: 0,
        chatPolicy: 'open',
        pinnedMessages: [],
      }));
      return conversationId;
    }

    it('grants read-only supervision and writes an audit record on first access', async () => {
      stubAdminUser();
      const conversationId = stubConversation();
      const captured = captureAudit();

      let createdMember = null;
      patch(ConversationMember, 'findOne', () => chainable(null));
      patch(ConversationMember, 'create', async (doc) => {
        createdMember = { ...doc, _id: new mongoose.Types.ObjectId() };
        return createdMember;
      });
      patch(ConversationMember, 'find', () => chainable([]));
      patch(ConversationMember, 'updateOne', async () => ({ acknowledged: true }));
      patch(ChatMessage, 'find', () => chainable([]));

      const res = await apiRequest('GET', `/api/chat/conversations/${conversationId}/messages`);

      assert.equal(res.status, 200, `expected 200, got ${res.status}: ${JSON.stringify(res.json)}`);
      assert.equal(createdMember.canSend, false, 'supervision membership must not be able to send');
      assert.equal(createdMember.supervisionOnly, true);

      const audit = captured.find((entry) => entry.action === 'chat.supervision.accessed');
      assert.ok(audit, 'supervision access must be audited');
      assert.equal(audit.entityType, 'conversation');
      assert.equal(audit.entityId, String(conversationId));
      assert.equal(audit.metadata.readOnly, true);
      assert.equal(String(audit.actor), String(adminId));
    });

    it('denies sending in a conversation the admin is only supervising', async () => {
      stubAdminUser();
      const conversationId = stubConversation();
      const captured = captureAudit();

      patch(ConversationMember, 'findOne', () => chainable({
        _id: new mongoose.Types.ObjectId(),
        role: 'admin',
        canSend: false,
        supervisionOnly: true,
        lastDeliveredSeq: 0,
        lastReadSeq: 0,
      }));

      const res = await apiRequest('POST', `/api/chat/conversations/${conversationId}/messages`, {
        body: { text: 'hello' },
      });

      assert.equal(res.status, 403);
      assert.equal(res.json.code, 'CHAT_SEND_FORBIDDEN');
      assert.equal(captured.length, 0, 'no audit is written for a denied send');
    });

    it('fails closed: no supervision membership survives a failed audit write', async () => {
      stubAdminUser();
      stubConversation();
      captureAudit('fail');

      patch(ConversationMember, 'findOne', () => chainable(null));
      patch(ConversationMember, 'create', async (doc) => ({ ...doc, _id: new mongoose.Types.ObjectId() }));
      let deleted = 0;
      patch(ConversationMember, 'deleteOne', async () => { deleted += 1; return { deletedCount: 1 }; });

      const res = await apiRequest('GET', '/api/chat/conversations/' + oid() + '/messages');

      assert.equal(res.status, 500);
      assert.equal(res.json.code, 'CHAT_SUPERVISION_AUDIT_REQUIRED');
      assert.equal(deleted, 1, 'the freshly created membership must be rolled back');
    });
  });

  /* ------------------------------------------------------------------ OPS-02 */

  describe('OPS-02 — guardian link approval cannot fabricate consent', () => {
    function stubGuardianInvitation() {
      const invitationId = oid();
      const studentId = oid();
      const guardianUserId = oid();
      const invitation = {
        _id: invitationId,
        student: studentId,
        relationship: 'father',
        status: 'pending',
        guardianPhoneNormalized: '201234567890',
        respondedBy: null,
        history: [],
        async save() { return this; },
      };
      patch(GuardianInvitation, 'findById', () => chainable(invitation));
      patch(User, 'find', () => chainable([
        { _id: guardianUserId, name: 'Guardian', email: 'g@wahy.test', role: 'guardian' },
      ]));
      patch(User, 'findOne', (filter) => {
        if (filter && filter.role === 'guardian') {
          return chainable({ _id: guardianUserId, name: 'Guardian', email: 'g@wahy.test', role: 'guardian' });
        }
        return chainable(null);
      });
      patch(Guardian, 'findOne', () => chainable(null));
      patch(Guardian, 'create', async () => ({ addChild: async () => true }));
      const userUpdates = [];
      patch(User, 'findByIdAndUpdate', async (id, update) => {
        userUpdates.push({ id: String(id), update });
        return {};
      });
      return { invitation, invitationId, studentId, guardianUserId, userUpdates };
    }

    it('rejects an approval with no reason', async () => {
      stubAdminUser();
      const ctx = stubGuardianInvitation();
      captureAudit();

      const res = await apiRequest(
        'POST',
        `/api/admin/people/guardian-links/${ctx.invitationId}/action`,
        { body: { action: 'approve' } }
      );

      assert.equal(res.status, 400);
      assert.equal(res.json.code, 'GUARDIAN_LINK_REASON_REQUIRED');
      assert.equal(ctx.invitation.status, 'pending');
    });

    it('rejects an approval without an explicit guardian-consent confirmation', async () => {
      stubAdminUser();
      const ctx = stubGuardianInvitation();
      captureAudit();

      const res = await apiRequest(
        'POST',
        `/api/admin/people/guardian-links/${ctx.invitationId}/action`,
        { body: { action: 'approve', reason: 'تم التواصل مع ولي الأمر وتأكيده' } }
      );

      assert.equal(res.status, 409);
      assert.equal(res.json.code, 'GUARDIAN_CONSENT_CONFIRMATION_REQUIRED');
      assert.equal(ctx.invitation.status, 'pending');
    });

    it('records the admin as the actor, never the guardian, and stamps provenance', async () => {
      stubAdminUser();
      const ctx = stubGuardianInvitation();
      const captured = captureAudit();

      const res = await apiRequest(
        'POST',
        `/api/admin/people/guardian-links/${ctx.invitationId}/action`,
        {
          body: {
            action: 'approve',
            reason: 'مكالمة موثقة مع ولي الأمر وتأكيد الربط',
            guardianConsentConfirmed: true,
            verificationMethod: 'phone_call_confirmation',
          },
        }
      );

      assert.equal(res.status, 200, `unexpected: ${JSON.stringify(res.json)}`);
      assert.equal(ctx.invitation.status, 'accepted');
      assert.equal(
        String(ctx.invitation.respondedBy),
        String(adminId),
        'respondedBy must be the acting administrator, not the guardian'
      );
      assert.equal(String(ctx.invitation.approvedByAdmin), String(adminId));
      assert.equal(ctx.invitation.verificationMethod, 'phone_call_confirmation');
      assert.equal(ctx.invitation.adminReason.length > 0, true);

      const consentUpdate = ctx.userUpdates.find(
        (entry) => entry.update && entry.update.$set && 'privacyConsent.parentalConsentVerified' in entry.update.$set
      );
      assert.ok(consentUpdate, 'student consent must be written');
      assert.equal(consentUpdate.update.$set['privacyConsent.parentalConsentMethod'], 'admin_verified_offline');
      assert.equal(String(consentUpdate.update.$set['privacyConsent.parentalConsentVerifiedBy']), String(adminId));

      const audit = captured.find((entry) => entry.action === 'guardian-links.approved-by-admin');
      assert.ok(audit, 'approval must be audited');
      assert.equal(audit.metadata.verificationMethod, 'phone_call_confirmation');
      assert.equal(audit.metadata.consentConfirmedByAdmin, true);
    });
  });

  /* ------------------------------------------------------- AUD-REF / F04 */

  describe('AUD-REF — audit metadata keeps financial references, drops secrets', () => {
    it('preserves referenceNumber and paymentReference while scrubbing secrets', async () => {
      stubAdminUser();
      const captured = captureAudit();

      await logAdminAction({
        req: { user: { id: adminId }, method: 'POST', originalUrl: '/test', ip: '127.0.0.1', get: () => '' },
        action: 'payout_processed',
        entityType: 'TeacherLedger',
        entityId: oid(),
        metadata: {
          referenceNumber: 'BANK-REF-991',
          paymentReference: 'PAY-REF-12',
          proofReference: 'uploads/payment-proof/x.jpg',
          signedUrl: 'https://signed.example/x',
          receiptUrl: 'https://example/receipt',
          token: 'abc',
          password: 'secret',
          actionUrl: '/admin/payments',
        },
      });

      const entry = captured[0];
      assert.ok(entry, 'audit entry must be written');
      const meta = entry.metadata;
      assert.equal(meta.referenceNumber, 'BANK-REF-991');
      assert.equal(meta.paymentReference, 'PAY-REF-12');
      assert.equal(meta.actionUrl, '/admin/payments');
      assert.equal(meta.proofReference, undefined, 'proofReference must never be logged');
      assert.equal(meta.signedUrl, undefined);
      assert.equal(meta.receiptUrl, undefined);
      assert.equal(meta.token, undefined);
      assert.equal(meta.password, undefined);
    });
  });

  describe('F04 — payout audit is part of the transaction (fail-closed)', () => {
    function stubPayout() {
      const payoutId = oid();
      const teacherId = oid();
      const payout = {
        _id: payoutId,
        type: 'payout',
        status: 'pending',
        amount: 500,
        currency: 'EGP',
        teacher: { _id: teacherId, user: oid() },
        payoutMethod: 'bank_transfer',
        referenceNumber: undefined,
        notes: '',
      };
      patch(TeacherLedger, 'findById', () => chainable(payout));
      patch(TeacherLedger, 'findOneAndUpdate', () => chainable({
        ...payout,
        status: 'rejected',
        referenceNumber: 'BANK-REF-1',
        payoutMethod: 'bank_transfer',
      }));
      patch(Teacher, 'updateOne', async () => ({ acknowledged: true }));
      return { payoutId, teacherId };
    }

    it('refuses to move money when the audit record cannot be written', async () => {
      const { payoutId } = stubPayout();
      captureAudit('fail');

      await assert.rejects(
        () => processTeacherPayout({
          payoutId,
          targetStatus: 'rejected',
          adminUserId: adminId,
          notes: 'رفض بسبب بيانات بنكية غير مكتملة',
          req: { user: { id: adminId }, method: 'PUT', originalUrl: '/test', get: () => '' },
        }),
        (error) => {
          assert.equal(error.code, 'AUDIT_LOG_REQUIRED');
          assert.equal(error.status, 500);
          return true;
        }
      );
    });

    it('writes the audit record together with the payout and keeps the bank reference', async () => {
      const { payoutId } = stubPayout();
      const captured = captureAudit();

      const updated = await processTeacherPayout({
        payoutId,
        targetStatus: 'rejected',
        adminUserId: adminId,
        notes: 'رفض بسبب بيانات بنكية غير مكتملة',
        req: { user: { id: adminId }, method: 'PUT', originalUrl: '/test', get: () => '' },
      });

      assert.ok(updated, 'payout update must be returned');
      const audit = captured.find((entry) => entry.action === 'payout_processed');
      assert.ok(audit, 'payout must be audited inside the transaction');
      assert.equal(audit.metadata.referenceNumber, 'BANK-REF-1');
      assert.equal(audit.metadata.status, 'rejected');
      assert.equal(String(audit.actor), String(adminId));
    });
  });

  /* -------------------------------------------------------------------- H-7 */

  describe('H-7 — DELETE /api/courses/:id is guarded', () => {
    function stubCourse() {
      const courseId = oid();
      patch(Course, 'findById', () => chainable({
        _id: courseId,
        slug: 'tajweed-basics',
        status: 'published',
        price: 149,
        currency: 'EGP',
        title: { ar: 'أساسيات التجويد', en: 'Tajweed Basics' },
      }));
      return courseId;
    }

    it('refuses to delete a course that still has enrolled students', async () => {
      stubAdminUser();
      const courseId = stubCourse();
      patch(Enrollment, 'countDocuments', async () => 3);
      patch(Payment, 'countDocuments', async () => 0);
      let deleted = 0;
      patch(Course, 'findByIdAndDelete', async () => { deleted += 1; });

      const res = await apiRequest('DELETE', `/api/courses/${courseId}`);

      assert.equal(res.status, 409);
      assert.equal(res.json.code, 'COURSE_HAS_ENROLLMENTS');
      assert.equal(res.json.enrollments, 3);
      assert.equal(deleted, 0, 'course must not be deleted');
    });

    it('refuses to delete a course that has pending or settled payments', async () => {
      stubAdminUser();
      const courseId = stubCourse();
      patch(Enrollment, 'countDocuments', async () => 0);
      patch(Payment, 'countDocuments', async () => 2);

      const res = await apiRequest('DELETE', `/api/courses/${courseId}`);

      assert.equal(res.status, 409);
      assert.equal(res.json.code, 'COURSE_HAS_PAYMENTS');
    });

    it('audits a clean delete and removes the lessons first', async () => {
      stubAdminUser();
      const courseId = stubCourse();
      const captured = captureAudit();
      patch(Enrollment, 'countDocuments', async () => 0);
      patch(Payment, 'countDocuments', async () => 0);
      patch(Lesson, 'countDocuments', async () => 4);
      let lessonsRemoved = 0;
      patch(Lesson, 'deleteMany', async () => { lessonsRemoved += 1; return { deletedCount: 4 }; });
      let courseRemoved = 0;
      patch(Course, 'findByIdAndDelete', async () => { courseRemoved += 1; return {}; });

      const res = await apiRequest('DELETE', `/api/courses/${courseId}`);

      assert.equal(res.status, 200);
      assert.equal(courseRemoved, 1);
      assert.equal(lessonsRemoved, 1);
      const audit = captured.find((entry) => entry.action === 'course.deleted');
      assert.ok(audit, 'a clean delete must be audited');
      assert.equal(audit.metadata.slug, 'tajweed-basics');
      assert.equal(audit.before.status, 'published');
    });

    it('rejects a malformed course id', async () => {
      stubAdminUser();
      const res = await apiRequest('DELETE', '/api/courses/not-an-id');
      assert.equal(res.status, 400);
      assert.equal(res.json.code, 'INVALID_COURSE_ID');
    });
  });

  /* ------------------------------------------------------------------- F13 */

  describe('F13 — no invented session balance for un-linked students', () => {
    it('returns null session fields and hasSubscription:false', async () => {
      stubAdminUser();
      const circleId = oid();
      const linkedStudentId = oid();
      const directStudentId = oid();
      const teacherId = oid();

      patch(Teacher, 'find', () => chainable([{ _id: teacherId, personalInfo: { fullName: 'معلم' }, user: null }]));
      patch(User, 'find', () => chainable([
        { _id: linkedStudentId, name: 'Linked Student', email: 'l@wahy.test' },
        { _id: directStudentId, name: 'Direct Student', email: 'd@wahy.test' },
      ]));
      patch(User, 'findById', (id) => {
        if (String(id) === String(adminId)) {
          return chainable({ _id: adminId, role: 'admin', isActive: true, refreshTokenVersion: 0 });
        }
        return chainable(null);
      });
      patch(GroupCircle, 'find', () => chainable([{
        _id: circleId,
        name: 'حلقة التجويد',
        code: 'C-1',
        status: 'active',
        teacher: teacherId,
        subscriptionPlanKey: 'group',
        subscriptionSection: 'men',
        students: [{ _id: linkedStudentId, name: 'Linked Student' }, { _id: directStudentId, name: 'Direct Student' }],
        schedule: [],
        capacity: 10,
      }]));
      patch(StudentSubscription, 'find', () => chainable([{
        _id: oid(),
        student: { _id: linkedStudentId, name: 'Linked Student' },
        circle: circleId,
        status: 'active',
        sessionCount: 8,
        sessionsRemaining: 6,
        sessionsUsed: 2,
        section: 'men',
      }]));

      const res = await apiRequest('GET', '/api/subscriptions/admin/circles');

      assert.equal(res.status, 200, `unexpected: ${JSON.stringify(res.json)}`);
      const circle = (res.json.circles || [])[0];
      assert.ok(circle, 'circle payload expected');
      const linked = circle.roster.find((row) => String(row.student?._id) === String(linkedStudentId));
      const direct = circle.roster.find((row) => String(row.student?._id) === String(directStudentId));

      assert.ok(linked, 'linked student must be in the roster');
      assert.equal(linked.sessionsRemaining, 6, 'real subscription values are preserved');

      assert.ok(direct, 'un-linked student must still be in the roster');
      assert.equal(direct.sessionsRemaining, null);
      assert.equal(direct.sessionCount, null);
      assert.equal(direct.sessionsUsed, null);
      assert.equal(direct.hasSubscription, false);
      assert.notEqual(direct.sessionsRemaining, 8, 'the fabricated default must be gone');
    });
  });

  /* ------------------------------------------------------------------- F19 */

  describe('F19 — global payment counters are independent of filters', () => {
    it('returns globalCounts that differ from the filtered summary', async () => {
      stubAdminUser();
      patch(Payment, 'find', () => chainable([]));
      // The filtered aggregate returns nothing, so summary stays at zero.
      patch(Payment, 'aggregate', async () => []);
      patch(Payment, 'countDocuments', async (filter) => {
        if (!filter || !filter.status) return 42;
        if (filter.status === 'pending') return 7;
        if (filter.status === 'succeeded') return 30;
        if (filter.status === 'failed') return 5;
        return 0;
      });

      const res = await apiRequest('GET', '/api/payments/admin/manual?status=pending&method=bank_transfer&q=nobody');

      assert.equal(res.status, 200, `unexpected: ${JSON.stringify(res.json)}`);
      assert.equal(res.json.summary.counts.pending, 0, 'filtered summary stays filter-scoped');
      assert.ok(res.json.globalCounts, 'globalCounts must be present');
      assert.equal(res.json.globalCounts.pending, 7);
      assert.equal(res.json.globalCounts.succeeded, 30);
      assert.equal(res.json.globalCounts.failed, 5);
      assert.equal(res.json.globalCounts.total, 42);
    });
  });
});
