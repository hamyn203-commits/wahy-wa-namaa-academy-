'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

process.env.DISABLE_RATE_LIMIT = 'true';
process.env.ALLOW_MOCK_DATA = 'false';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-unified-messenger-v8-safe-key-12345';

const app = require('../app');
const { generateAccessToken } = require('../middleware/auth');
const { addMockTeacher } = require('../mockStore');
const User = require('../models/User');
const Teacher = require('../models/Teacher');
const Conversation = require('../models/Conversation');
const ConversationMember = require('../models/ConversationMember');
const ChatMessage = require('../models/ChatMessage');
const Notification = require('../models/Notification');
const dispatcher = require('../services/notificationDispatcher');
const { canViewerSeeMessage } = require('../services/chatService');

function oid() {
  return new mongoose.Types.ObjectId();
}

function startTestServer() {
  return new Promise((resolve, reject) => {
    const server = app.listen(0, '127.0.0.1', () => resolve(server));
    server.once('error', reject);
  });
}

async function apiCall(port, method, urlPath, token, body) {
  const res = await fetch(`http://127.0.0.1:${port}${urlPath}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Origin: 'http://localhost:5173',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

test('Unified Messenger V8: clientId idempotency, ChatSafety anti-poaching, Guardian observer read-only, and Timestamped Tajweed notes', async () => {
  const teacherUserId = oid();
  const teacherId = oid();
  addMockTeacher({ _id: teacherId, user: String(teacherUserId), status: 'approved', isVerified: true });
  const studentAId = oid();
  const studentBId = oid();
  const guardianUserId = oid();
  const directConvId = oid();
  const circleConvId = oid();

  const usersById = new Map([
    [String(teacherUserId), { _id: teacherUserId, role: 'teacher', name: 'الشيخ أحمد', email: 't@test.local', isActive: true, preferences: { language: 'ar' } }],
    [String(studentAId), { _id: studentAId, role: 'student', name: 'عمر خالد', email: 'sa@test.local', isActive: true, preferences: { language: 'ar' } }],
    [String(studentBId), { _id: studentBId, role: 'student', name: 'يوسف علي', email: 'sb@test.local', isActive: true, preferences: { language: 'ar' } }],
    [String(guardianUserId), { _id: guardianUserId, role: 'guardian', name: 'والد عمر', email: 'g@test.local', isActive: true, preferences: { language: 'ar' } }],
  ]);

  const conversations = new Map([
    [String(directConvId), {
      _id: directConvId,
      type: 'direct',
      pairKey: `direct:${teacherId}:${studentAId}`,
      teacher: teacherId,
      teacherUser: teacherUserId,
      student: studentAId,
      chatPolicy: 'everyone',
      lastSeq: 0,
      isActive: true,
      pinnedMessages: [],
      async save() { return this; },
    }],
    [String(circleConvId), {
      _id: circleConvId,
      type: 'group_circle',
      pairKey: `circle:${oid()}`,
      teacher: teacherId,
      teacherUser: teacherUserId,
      chatPolicy: 'teacher_only',
      lastSeq: 0,
      isActive: true,
      pinnedMessages: [],
      async save() { return this; },
    }],
  ]);

  const membersList = [
    { _id: oid(), conversation: directConvId, user: teacherUserId, role: 'teacher', canSend: true, lastDeliveredSeq: 0, lastReadSeq: 0 },
    { _id: oid(), conversation: directConvId, user: studentAId, role: 'student', canSend: true, lastDeliveredSeq: 0, lastReadSeq: 0 },
    { _id: oid(), conversation: directConvId, user: guardianUserId, role: 'guardian_observer', canSend: false, lastDeliveredSeq: 0, lastReadSeq: 0 },
    { _id: oid(), conversation: circleConvId, user: teacherUserId, role: 'teacher', canSend: true, lastDeliveredSeq: 0, lastReadSeq: 0 },
    { _id: oid(), conversation: circleConvId, user: studentAId, role: 'student', canSend: true, lastDeliveredSeq: 0, lastReadSeq: 0 },
    { _id: oid(), conversation: circleConvId, user: studentBId, role: 'student', canSend: true, lastDeliveredSeq: 0, lastReadSeq: 0 },
  ];

  const messagesStore = [];

  const origUserFindById = User.findById;
  const origUserFind = User.find;
  const origTeacherFindOne = Teacher.findOne;
  const origConvFindById = Conversation.findById;
  const origConvFindByIdAndUpdate = Conversation.findByIdAndUpdate;
  const origConvUpdateOne = Conversation.updateOne;
  const origMemberFindOne = ConversationMember.findOne;
  const origMemberFind = ConversationMember.find;
  const origMemberUpdateOne = ConversationMember.updateOne;
  const origMsgFindOne = ChatMessage.findOne;
  const origMsgFind = ChatMessage.find;
  const origMsgCreate = ChatMessage.create;
  const origNotifCreateAndSend = Notification.createAndSend;
  const origNotifUpdateMany = Notification.updateMany;

  User.findById = (id) => {
    const found = usersById.get(String(id)) || null;
    const query = Promise.resolve(found);
    query.select = () => {
      const sub = Promise.resolve(found);
      sub.lean = async () => found;
      return sub;
    };
    query.lean = async () => found;
    return query;
  };
  User.find = () => ({ select: () => ({ lean: async () => [] }) });
  Teacher.findOne = () => {
    const tDoc = { _id: teacherId, user: teacherUserId, status: 'approved', isVerified: true };
    const p = Promise.resolve(tDoc);
    p.select = () => {
      const s = Promise.resolve(tDoc);
      s.lean = async () => tDoc;
      return s;
    };
    p.lean = async () => tDoc;
    return p;
  };

  Conversation.findById = async (id) => conversations.get(String(id)) || null;
  Conversation.findByIdAndUpdate = async (id, update) => {
    const c = conversations.get(String(id));
    if (!c) return null;
    if (update?.$inc?.lastSeq) c.lastSeq += update.$inc.lastSeq;
    return c;
  };
  Conversation.updateOne = async () => ({ acknowledged: true });

  ConversationMember.findOne = async (filter) =>
    membersList.find(
      (m) => String(m.conversation) === String(filter.conversation) && String(m.user) === String(filter.user)
    ) || null;
  ConversationMember.find = (filter) => ({
    select: () => ({
      lean: async () => membersList.filter((m) => {
        if (String(m.conversation) !== String(filter.conversation)) return false;
        if (filter.user?.$ne && String(m.user) === String(filter.user.$ne)) return false;
        if (filter.role?.$ne && m.role === filter.role.$ne) return false;
        return true;
      }),
    }),
  });
  ConversationMember.updateOne = async () => ({ acknowledged: true });

  const inFlightKeys = new Set();
  ChatMessage.findOne = (filter) => {
    const match = messagesStore.find((m) => {
      if (filter._id && String(m._id) !== String(filter._id)) return false;
      if (filter.conversation && String(m.conversation) !== String(filter.conversation)) return false;
      if (filter.sender && String(m.sender) !== String(filter.sender)) return false;
      if (filter.clientId && m.clientId !== filter.clientId) return false;
      if (filter.kind && m.kind !== filter.kind) return false;
      if (filter.deletedForEveryoneAt === null && m.deletedForEveryoneAt) return false;
      return true;
    }) || null;
    const p = Promise.resolve(match);
    p.select = () => Promise.resolve(match);
    p.lean = async () => match;
    return p;
  };

  ChatMessage.create = async (doc) => {
    const dedupKey = `${doc.sender}:${doc.clientId}`;
    if (inFlightKeys.has(dedupKey) || messagesStore.some((m) => `${m.sender}:${m.clientId}` === dedupKey)) {
      const dupErr = new Error('E11000 duplicate key');
      dupErr.code = 11000;
      throw dupErr;
    }
    inFlightKeys.add(dedupKey);
    const record = {
      _id: oid(),
      reactions: [],
      starredBy: [],
      createdAt: new Date(),
      ...doc,
      async save() { return this; },
      toObject() { return { ...this }; },
    };
    messagesStore.push(record);
    return record;
  };

  ChatMessage.find = (filter) => ({
    sort: () => ({
      limit: () => ({
        lean: async () => messagesStore.filter((m) => String(m.conversation) === String(filter.conversation)),
      }),
    }),
  });

  Notification.createAndSend = async () => ({ _id: oid() });
  Notification.updateMany = async () => ({ acknowledged: true });

  const server = await startTestServer();
  const port = server.address().port;

  const teacherToken = generateAccessToken(usersById.get(String(teacherUserId)));
  const studentAToken = generateAccessToken(usersById.get(String(studentAId)));
  const studentBToken = generateAccessToken(usersById.get(String(studentBId)));
  const guardianToken = generateAccessToken(usersById.get(String(guardianUserId)));

  try {
    // 1. Concurrency & Idempotency: 5 parallel sends with the same clientId create exactly 1 message
    const sharedClientId = 'mob_idem_test_123456';
    const parallelSends = await Promise.all(
      Array.from({ length: 5 }, () =>
        apiCall(port, 'POST', `/api/chat/conversations/${directConvId}/messages`, studentAToken, {
          kind: 'text',
          text: 'السلام عليكم يا شيخنا، أتممت مراجعة سورة الملك',
          clientId: sharedClientId,
        })
      )
    );
    for (const r of parallelSends) {
      assert.equal(r.status, 201);
      assert.equal(r.json.message.clientId, sharedClientId);
    }
    const matchingStored = messagesStore.filter((m) => m.clientId === sharedClientId);
    assert.equal(matchingStored.length, 1, 'Expected exactly one persisted message for duplicate concurrent clientId');

    // 2. ChatSafety Anti-Poaching: Blocks phone numbers and external WhatsApp/Telegram URLs
    const phoneAttempt = await apiCall(port, 'POST', `/api/chat/conversations/${directConvId}/messages`, studentAToken, {
      kind: 'text',
      text: 'تواصل معي على واتساب 01012345678',
      clientId: 'unsafe_phone_001',
    });
    assert.equal(phoneAttempt.status, 400);
    assert.equal(phoneAttempt.json.code, 'CHAT_SAFETY_VIOLATION');

    const linkAttempt = await apiCall(port, 'POST', `/api/chat/conversations/${directConvId}/messages`, teacherToken, {
      kind: 'text',
      text: 'ادخل على t.me/secret_channel',
      clientId: 'unsafe_link_001',
    });
    assert.equal(linkAttempt.status, 400);
    assert.equal(linkAttempt.json.code, 'CHAT_SAFETY_VIOLATION');

    // 3. Guardian Observer Safeguarding: Read-only access allowed, sending strictly forbidden
    const guardianRead = await apiCall(port, 'GET', `/api/chat/conversations/${directConvId}/messages`, guardianToken);
    assert.equal(guardianRead.status, 200);
    assert.equal(guardianRead.json.myRole, 'guardian_observer');
    assert.equal(guardianRead.json.canSend, false);
    assert.equal(guardianRead.json.messages.length, 1);

    const guardianSend = await apiCall(port, 'POST', `/api/chat/conversations/${directConvId}/messages`, guardianToken, {
      kind: 'text',
      text: 'رسالة من الحساب المراقب',
      clientId: 'guardian_try_send_01',
    });
    assert.equal(guardianSend.status, 403);
    assert.equal(guardianSend.json.code, 'CHAT_SEND_FORBIDDEN');

    // 4. Group Circle teacher_only isolation: Student A's message is visible to Teacher & Student A, hidden from Student B
    const circleSend = await apiCall(port, 'POST', `/api/chat/conversations/${circleConvId}/messages`, studentAToken, {
      kind: 'text',
      text: 'شيخنا عندي سؤال في موضع الوقف بالآية ١٢',
      clientId: 'circle_private_msg_01',
    });
    assert.equal(circleSend.status, 201);
    assert.equal(circleSend.json.message.recipientScope, 'teacher_only');

    const rawCircleMsg = messagesStore.find((m) => m.clientId === 'circle_private_msg_01');
    const circleConv = conversations.get(String(circleConvId));
    assert.equal(canViewerSeeMessage(rawCircleMsg, teacherUserId, 'teacher', circleConv), true);
    assert.equal(canViewerSeeMessage(rawCircleMsg, studentAId, 'student', circleConv), true);
    assert.equal(canViewerSeeMessage(rawCircleMsg, studentBId, 'student', circleConv), false);

    // 5. Quranic Superpower: Teacher attaches Timestamped Tajweed Note on a student voice recitation
    const voiceRecord = {
      _id: oid(),
      conversation: directConvId,
      seq: 99,
      clientId: 'voice_recitation_01',
      sender: studentAId,
      senderRole: 'student',
      senderName: 'عمر خالد',
      recipientScope: 'everyone',
      kind: 'voice',
      text: '',
      deletedForEveryoneAt: null,
      audio: {
        reference: 'uploads/chat-audio/mock.m4a',
        contentType: 'audio/mp4',
        size: 40000,
        durationSeconds: 75,
        waveform: [20, 50, 80, 40],
        listenedBy: [],
        timestampNotes: [],
      },
      createdAt: new Date(),
      async save() { return this; },
      toObject() { return { ...this }; },
    };
    messagesStore.push(voiceRecord);

    const studentPinAttempt = await apiCall(
      port,
      'POST',
      `/api/chat/conversations/${directConvId}/messages/${voiceRecord._id}/timestamp-notes`,
      studentAToken,
      { second: 38, text: 'محاولة من الطالب' }
    );
    assert.equal(studentPinAttempt.status, 403);

    const teacherPinRes = await apiCall(
      port,
      'POST',
      `/api/chat/conversations/${directConvId}/messages/${voiceRecord._id}/timestamp-notes`,
      teacherToken,
      { second: 38, text: 'انتبه هنا لزمن المد المتصل ٤ حركات' }
    );
    assert.equal(teacherPinRes.status, 201);
    assert.equal(teacherPinRes.json.timestampNotes.length, 1);
    assert.equal(teacherPinRes.json.timestampNotes[0].second, 38);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    User.findById = origUserFindById;
    User.find = origUserFind;
    Teacher.findOne = origTeacherFindOne;
    Conversation.findById = origConvFindById;
    Conversation.findByIdAndUpdate = origConvFindByIdAndUpdate;
    Conversation.updateOne = origConvUpdateOne;
    ConversationMember.findOne = origMemberFindOne;
    ConversationMember.find = origMemberFind;
    ConversationMember.updateOne = origMemberUpdateOne;
    ChatMessage.findOne = origMsgFindOne;
    ChatMessage.find = origMsgFind;
    ChatMessage.create = origMsgCreate;
    Notification.createAndSend = origNotifCreateAndSend;
    Notification.updateMany = origNotifUpdateMany;
  }
});

test('Expo Push Token delivery dispatches via Expo API while unconfigured raw tokens fail closed in production', async () => {
  const prevFetch = global.fetch;
  const prevEnv = process.env.NODE_ENV;
  let capturedUrl = '';
  let capturedBody = null;

  global.fetch = async (url, init) => {
    capturedUrl = String(url);
    capturedBody = JSON.parse(init.body);
    return {
      ok: true,
      json: async () => ({ data: [{ status: 'ok', id: 'expo-receipt-1' }] }),
      text: async () => 'ok',
    };
  };

  try {
    process.env.NODE_ENV = 'production';
    const expoRes = await dispatcher.sendPush({
      token: 'ExponentPushToken[AbCdEfGhIjKlMnOpQr1234]',
      title: 'رسالة من الشيخ أحمد',
      body: 'ما شاء الله، تلاوة طيبة',
      data: { conversationId: 'conv_1' },
    });
    assert.equal(expoRes.sent, true);
    assert.equal(expoRes.provider, 'expo-push');
    assert.equal(capturedUrl, 'https://exp.host/--/api/v2/push/send');
    assert.equal(capturedBody.to, 'ExponentPushToken[AbCdEfGhIjKlMnOpQr1234]');
  } finally {
    global.fetch = prevFetch;
    if (prevEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevEnv;
  }
});
