'use strict';

const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { getAccessSecret } = require('../middleware/auth');

const TRAINING_TOKEN_PURPOSE = 'teacher-training-room';
const ALLOWED_TRAINING_TEACHER_STATUSES = new Set(['approved', 'pending', 'under-review']);

function hashInviteToken(rawToken) {
  const clean = String(rawToken || '').trim();
  if (!clean) return '';
  return crypto.createHash('sha256').update(clean, 'utf8').digest('hex');
}

function generateInviteToken() {
  const token = crypto.randomBytes(24).toString('base64url');
  return {
    token,
    hash: hashInviteToken(token),
  };
}

function verifyInviteTokenHash(rawToken, storedHash) {
  const cleanToken = String(rawToken || '').trim();
  const cleanHash = String(storedHash || '').trim();
  if (!cleanToken || !cleanHash || cleanHash.length !== 64) return false;
  const candidate = hashInviteToken(cleanToken);
  if (candidate.length !== cleanHash.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(candidate, 'hex'), Buffer.from(cleanHash, 'hex'));
  } catch {
    return false;
  }
}

function signTrainingRoomToken({ userId, roomId, name = '', refreshTokenVersion = 0 }) {
  const secret = getAccessSecret();
  return jwt.sign(
    {
      id: String(userId),
      role: 'teacher',
      name: String(name || '').trim().slice(0, 120),
      roomId: String(roomId),
      purpose: TRAINING_TOKEN_PURPOSE,
      v: Number(refreshTokenVersion || 0),
    },
    secret,
    {
      algorithm: 'HS256',
      expiresIn: '3h',
    }
  );
}

function verifyTrainingRoomToken(rawJwt) {
  const token = String(rawJwt || '').trim();
  if (!token) return null;
  try {
    const decoded = jwt.verify(token, getAccessSecret(), { algorithms: ['HS256'] });
    if (
      !decoded
      || typeof decoded !== 'object'
      || decoded.purpose !== TRAINING_TOKEN_PURPOSE
      || decoded.role !== 'teacher'
      || !decoded.id
      || !decoded.roomId
    ) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

function isEligibleTrainingTeacherStatus(status) {
  return ALLOWED_TRAINING_TEACHER_STATUSES.has(String(status || '').trim());
}

module.exports = {
  TRAINING_TOKEN_PURPOSE,
  ALLOWED_TRAINING_TEACHER_STATUSES,
  hashInviteToken,
  generateInviteToken,
  verifyInviteTokenHash,
  signTrainingRoomToken,
  verifyTrainingRoomToken,
  isEligibleTrainingTeacherStatus,
};
