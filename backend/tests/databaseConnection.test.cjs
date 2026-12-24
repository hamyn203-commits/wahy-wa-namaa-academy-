'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const originalConnect = mongoose.connect;
const originalReadyStateDescriptor = Object.getOwnPropertyDescriptor(mongoose.connection, 'readyState');
let readyState = 0;
Object.defineProperty(mongoose.connection, 'readyState', {
  configurable: true,
  get() {
    return readyState;
  },
});

const pendingResolvers = [];
let connectCalls = 0;
mongoose.connect = async function fakeConnect() {
  connectCalls += 1;
  await new Promise((resolve) => pendingResolvers.push(resolve));
  readyState = 1;
  return mongoose.connection;
};

process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/wn_database_reconnect_unit_test';
const databaseModulePath = require.resolve('../config/database');
delete require.cache[databaseModulePath];
const { connectDB } = require(databaseModulePath);

test('connectDB clears settled attempts, dedupes in-flight connects, and reconnects after a connection drop', async () => {
  const first = connectDB();
  assert.equal(connectCalls, 1);
  pendingResolvers.shift()();
  assert.equal(await first, true);

  // Simulate the existing connection dropping after it was established.
  readyState = 0;
  const second = connectDB();
  const third = connectDB();
  assert.equal(connectCalls, 2, 'a new attempt is required after the connection drops');
  pendingResolvers.shift()();
  assert.deepEqual(await Promise.all([second, third]), [true, true], 'concurrent callers share the in-flight attempt');

  await new Promise((resolve) => setImmediate(resolve));
  readyState = 0;
  const fourth = connectDB();
  assert.equal(connectCalls, 3, 'a settled successful attempt must not suppress a later reconnect');
  pendingResolvers.shift()();
  assert.equal(await fourth, true);
});

test.after(() => {
  mongoose.connect = originalConnect;
  if (originalReadyStateDescriptor) {
    Object.defineProperty(mongoose.connection, 'readyState', originalReadyStateDescriptor);
  } else {
    delete mongoose.connection.readyState;
  }
  delete require.cache[databaseModulePath];
});
