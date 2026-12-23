'use strict';

/**
 * Preload guard for the local LiveKit acceptance harness.
 *
 * backend/server.js and backend/app.js call dotenv.config({ path: backend/.env }).
 * When LIVEKIT_ACCEPTANCE_BLOCK_DOTENV=1 is set, this preload replaces the
 * dotenv functions with no-ops so backend/.env is never read into process.env.
 * The harness then supplies every setting explicitly and fails closed if any
 * required local setting is missing.
 */
if (process.env.LIVEKIT_ACCEPTANCE_BLOCK_DOTENV === '1') {
  const path = require('node:path');
  const backendDir = process.env.LIVEKIT_ACCEPTANCE_BACKEND_DIR;
  if (!backendDir) {
    throw new Error('LIVEKIT_ACCEPTANCE_BACKEND_DIR is required when blocking dotenv');
  }
  const dotenv = require(path.join(backendDir, 'node_modules', 'dotenv'));
  const blocked = () => ({ parsed: {} });
  dotenv.config = blocked;
  dotenv.configDotenv = blocked;
  dotenv.populate = () => ({ parsed: {} });
}
