'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const AdminAuditLog = require('../models/AdminAuditLog');
const GroupCircle = require('../models/GroupCircle');
const Payment = require('../models/Payment');
const StudentSubscription = require('../models/StudentSubscription');
const User = require('../models/User');

const oid = () => new mongoose.Types.ObjectId();

async function withCollectionStubs(Model, stubs, run) {
  const originals = {};
  for (const [name, stub] of Object.entries(stubs)) {
    originals[name] = Model.collection[name];
    Model.collection[name] = stub;
  }
  try {
    return await run();
  } finally {
    for (const [name, original] of Object.entries(originals)) {
      Model.collection[name] = original;
    }
  }
}

test('User pre-save hashes new passwords and normalizes phones', async () => {
  const plainPassword = 'HookStrongPass-123!';
  let inserted = 0;

  await withCollectionStubs(User, {
    insertOne: async (doc) => {
      inserted += 1;
      return { acknowledged: true, insertedId: doc._id };
    },
  }, async () => {
    const user = new User({
      name: 'Hook Test User',
      email: `hook-user-${Date.now()}-${Math.random().toString(16).slice(2)}@example.test`,
      password: plainPassword,
      phone: '+20 100 123 4567',
    });

    await user.save();

    assert.equal(inserted, 1);
    assert.equal(user.isNew, false);
    assert.notEqual(user.password, plainPassword);
    assert.equal(bcrypt.getRounds(user.password), 12);
    assert.equal(await user.comparePassword(plainPassword), true);
    assert.equal(await user.comparePassword('WrongHookPass-123!'), false);
    assert.equal(user.phoneNormalized, '+201001234567');
    assert.equal(user.phoneVerified, false);
  });
});

test('User pre-save re-hashes changed credentials, revokes refresh sessions, and normalizes a changed phone', async () => {
  const oldHash = bcrypt.hashSync('OldHookPass-123!', 4);
  let updates = 0;

  await withCollectionStubs(User, {
    updateOne: async () => {
      updates += 1;
      return { acknowledged: true, matchedCount: 1, modifiedCount: 1 };
    },
  }, async () => {
    const user = User.hydrate({
      _id: oid(),
      name: 'Existing Hook User',
      email: 'old-hook@example.test',
      password: oldHash,
      phone: '+20 111 111 1111',
      phoneNormalized: '+201111111111',
      phoneVerified: true,
      role: 'student',
      refreshTokenVersion: 3,
      consumedRefreshJtis: ['jti-old'],
      sessionsRevokedAt: null,
      googleSubject: 'google-old',
      emailVerified: true,
      isActive: true,
      __v: 0,
    });

    user.email = 'new-hook@example.test';
    user.phone = '+20 100 999 8888';
    user.password = 'NewHookPass-456!';

    await user.save();

    assert.equal(updates, 1);
    assert.equal(user.refreshTokenVersion, 4);
    assert.ok(user.sessionsRevokedAt instanceof Date);
    assert.deepEqual(user.consumedRefreshJtis, []);
    assert.equal(user.googleSubject, undefined);
    assert.equal(user.emailVerified, false);
    assert.equal(user.phoneNormalized, '+201009998888');
    assert.equal(user.phoneVerified, false);
    assert.equal(bcrypt.getRounds(user.password), 12);
    assert.equal(await user.comparePassword('NewHookPass-456!'), true);
    assert.equal(await user.comparePassword('OldHookPass-123!'), false);
  });
});

test('User pre-save leaves an unchanged password and refresh-token version intact', async () => {
  const existingHash = bcrypt.hashSync('KeepHookPass-123!', 4);
  let updates = 0;

  await withCollectionStubs(User, {
    updateOne: async () => {
      updates += 1;
      return { acknowledged: true, matchedCount: 1, modifiedCount: 1 };
    },
  }, async () => {
    const user = User.hydrate({
      _id: oid(),
      name: 'Keep Hook User',
      email: 'keep-hook@example.test',
      password: existingHash,
      phone: '+20 100 555 4444',
      phoneNormalized: '+201005554444',
      phoneVerified: true,
      role: 'student',
      refreshTokenVersion: 2,
      sessionsRevokedAt: null,
      googleSubject: 'google-keep',
      emailVerified: true,
      isActive: true,
      __v: 0,
    });

    user.name = 'Renamed Hook User';
    await user.save();

    assert.equal(updates, 1);
    assert.equal(user.password, existingHash);
    assert.equal(await user.comparePassword('KeepHookPass-123!'), true);
    assert.equal(user.refreshTokenVersion, 2);
    assert.equal(user.sessionsRevokedAt, null);
    assert.equal(user.googleSubject, 'google-keep');
    assert.equal(user.emailVerified, true);
  });
});

test('Payment pre-validate enforces relation references for every payment kind', async () => {
  const base = { amountMinor: 250, currency: 'USD' };
  const student = oid();
  const invalidCases = [
    [{ kind: 'course_enrollment' }, /Course payments require student and course/],
    [{ kind: 'course_enrollment', student }, /Course payments require student and course/],
    [{ kind: 'subscription' }, /Subscription payments require student and subscription/],
    [{ kind: 'subscription', student }, /Subscription payments require student and subscription/],
    [{ kind: 'donation' }, /Donation payments require a donation reference/],
  ];

  for (const [fields, expected] of invalidCases) {
    const payment = new Payment({ ...base, ...fields });
    await assert.rejects(
      () => payment.validate(),
      (err) => {
        assert.match(err.message, expected);
        return true;
      },
      JSON.stringify(fields)
    );
  }

  await new Payment({ ...base, kind: 'course_enrollment', student, course: oid() }).validate();
  await new Payment({ ...base, kind: 'subscription', student, subscription: oid() }).validate();
  await new Payment({ ...base, kind: 'donation', donation: oid() }).validate();
});

test('StudentSubscription pre-validate enforces session counter invariants', async () => {
  const base = {
    student: oid(),
    planKey: 'group',
    section: 'men_children',
    sessionCount: 8,
    sessionsUsed: 2,
    sessionsRemaining: 6,
    pricePerSessionMinor: 1000,
    totalAmountMinor: 8000,
  };

  await new StudentSubscription(base).validate();
  await new StudentSubscription({ ...base, sessionsUsed: 4, sessionsRemaining: 4 }).validate();

  await assert.rejects(
    () => new StudentSubscription({ ...base, sessionsUsed: 9, sessionsRemaining: 0 }).validate(),
    (err) => {
      assert.match(err.errors.sessionsUsed.message, /Used sessions cannot exceed the package size/);
      assert.match(
        err.errors.sessionsRemaining.message,
        /Used and remaining sessions exceed the package size/
      );
      return true;
    }
  );

  await assert.rejects(
    () => new StudentSubscription({ ...base, sessionsUsed: 0, sessionsRemaining: 9 }).validate(),
    (err) => {
      assert.ok(err.errors.sessionsRemaining);
      assert.match(err.errors.sessionsRemaining.message, /exceed the package size/);
      return true;
    }
  );

  await assert.rejects(
    () => new StudentSubscription({ ...base, sessionsUsed: -1, sessionsRemaining: 9 }).validate(),
    (err) => {
      assert.equal(
        err.errors.sessionsRemaining.message,
        'Remaining sessions cannot exceed the package size'
      );
      return true;
    }
  );

  await assert.rejects(
    () => new StudentSubscription({ ...base, sessionsUsed: 5, sessionsRemaining: 5 }).validate(),
    (err) => {
      assert.equal(err.errors.sessionsUsed, undefined);
      assert.equal(
        err.errors.sessionsRemaining.message,
        'Used and remaining sessions exceed the package size'
      );
      return true;
    }
  );
});

test('GroupCircle pre-save generates missing codes and fills only active or full circles at capacity', async () => {
  let inserted = 0;

  await withCollectionStubs(GroupCircle, {
    insertOne: async (doc) => {
      inserted += 1;
      return { acknowledged: true, insertedId: doc._id };
    },
  }, async () => {
    const teacher = oid();
    const full = new GroupCircle({
      name: 'Hook Circle At Capacity',
      gender: 'boys',
      teacher,
      capacity: 2,
      students: [oid(), oid()],
      status: 'active',
    });
    await full.save();
    assert.match(full.code, /^CIR-B-\d{4}$/);
    assert.equal(full.status, 'full');

    const active = new GroupCircle({
      name: 'Hook Circle Under Capacity',
      gender: 'girls',
      teacher,
      capacity: 3,
      students: [oid()],
      status: 'active',
      code: 'CIR-CUSTOM-42',
    });
    await active.save();
    assert.equal(active.code, 'CIR-CUSTOM-42');
    assert.equal(active.status, 'active');

    const ready = new GroupCircle({
      name: 'Hook Circle Ready',
      gender: 'men',
      teacher,
      capacity: 1,
      students: [oid()],
      status: 'ready',
    });
    await ready.save();
    assert.match(ready.code, /^CIR-M-\d{4}$/);
    assert.equal(ready.status, 'ready');

    assert.equal(inserted, 3);
  });
});

test('AdminAuditLog pre-save and query hooks keep audit entries append-only without database access', async () => {
  const immutableOperations = [
    'updateOne',
    'updateMany',
    'replaceOne',
    'findOneAndUpdate',
    'deleteOne',
    'deleteMany',
    'findOneAndDelete',
  ];
  let inserts = 0;
  let prohibitedWrites = 0;
  const stubs = {
    insertOne: async (doc) => {
      inserts += 1;
      return { acknowledged: true, insertedId: doc._id };
    },
  };
  for (const operation of immutableOperations) {
    stubs[operation] = async () => {
      prohibitedWrites += 1;
      if (operation.startsWith('findOne')) return null;
      return {
        acknowledged: true,
        matchedCount: 1,
        modifiedCount: 1,
        deletedCount: 1,
      };
    };
  }

  await withCollectionStubs(AdminAuditLog, stubs, async () => {
    const fresh = new AdminAuditLog({
      actor: oid(),
      action: 'audit.hook.created',
      entityType: 'hook-test',
      entityId: '1',
    });
    await fresh.save();
    assert.equal(inserts, 1);

    const existing = AdminAuditLog.hydrate({
      _id: oid(),
      actor: oid(),
      action: 'audit.hook.created',
      entityType: 'hook-test',
      entityId: '1',
      isNew: false,
    });
    existing.action = 'audit.hook.tampered';
    await assert.rejects(
      () => existing.save(),
      /Admin audit log entries are append-only/
    );

    const queries = [
      ['updateOne', () => AdminAuditLog.updateOne({ _id: existing._id }, { $set: { action: 'tampered' } })],
      ['updateMany', () => AdminAuditLog.updateMany({}, { $set: { action: 'tampered' } })],
      ['replaceOne', () => AdminAuditLog.replaceOne({ _id: existing._id }, { action: 'tampered' })],
      ['findOneAndUpdate', () => AdminAuditLog.findOneAndUpdate({ _id: existing._id }, { $set: { action: 'tampered' } })],
      ['deleteOne', () => AdminAuditLog.deleteOne({ _id: existing._id })],
      ['deleteMany', () => AdminAuditLog.deleteMany({})],
      ['findOneAndDelete', () => AdminAuditLog.findOneAndDelete({ _id: existing._id })],
    ];
    for (const [operation, buildQuery] of queries) {
      await assert.rejects(
        () => buildQuery().exec(),
        (err) => {
          assert.match(err.message, /Admin audit log entries are append-only/);
          return true;
        },
        operation
      );
    }

    assert.equal(prohibitedWrites, 0, 'blocked audit mutations must never reach the collection');
    assert.equal(inserts, 1, 'rejected existing-document saves must not insert');
  });
});
