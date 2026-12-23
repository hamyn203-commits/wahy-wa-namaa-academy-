#!/usr/bin/env node
// Controlled external acceptance sender for email and WhatsApp.
//
// Safety contract:
// - No credentials are embedded or auto-loaded from .env; the operator must
//   provide them explicitly (for example with `node --env-file=...`).
// - Only real providers are accepted. Console/mock/wa.me fallbacks are reported
//   as NOT verified and exit non-zero.
// - A successful provider call is recorded as pending recipient confirmation.
//   This script never sets any *_E2E_VERIFIED flag; the owner must confirm
//   receipt and change environment flags separately.
// - Reports never contain credentials, raw recipient addresses, or raw provider
//   error bodies.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';

const require = createRequire(import.meta.url);
const { sendEmail, sendWhatsApp } = require('../../../backend/services/notificationDispatcher.js');
const { getEmailProviderStatus } = require('../../../backend/config/emailProvider.js');

function argValue(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : '';
}

function hasEnv(name) {
  return Boolean(String(process.env[name] || '').trim());
}

function maskEmail(address) {
  const [local = '', domain = ''] = String(address || '').split('@');
  return `${local.slice(0, 1) || '*'}***@${domain || 'unknown'}`;
}

function maskPhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  return `+${digits.slice(0, 1) || '*'}***${digits.slice(-2) || '**'}`;
}

function safeError(error) {
  const value = String(error?.message || error || 'unknown error');
  return value
    .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
    .replace(/\b[A-Za-z0-9_-]{24,}\b/g, '[redacted]')
    .slice(0, 180);
}

function readCommit() {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
}

function writeEvidence(payload) {
  const dir = path.join(process.cwd(), 'reports', 'acceptance', 'email-whatsapp');
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const file = path.join(dir, `${payload.channel}-${stamp}.json`);
  fs.writeFileSync(file, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  return path.relative(process.cwd(), file).replace(/\\/g, '/');
}

function configuredChannels() {
  const email = getEmailProviderStatus();
  const whatsappCloud = (hasEnv('WHATSAPP_CLOUD_TOKEN') || hasEnv('WHATSAPP_TOKEN')) && hasEnv('WHATSAPP_PHONE_NUMBER_ID');
  const whatsappTwilio = hasEnv('TWILIO_ACCOUNT_SID') && hasEnv('TWILIO_AUTH_TOKEN') && hasEnv('TWILIO_WHATSAPP_FROM');
  return { email, whatsappCloud, whatsappTwilio };
}

async function runEmail() {
  const missing = [];
  const status = getEmailProviderStatus();
  if (!['resend', 'smtp'].includes(status.provider) || !status.configured) {
    missing.push('EMAIL_PROVIDER + (RESEND_API_KEY and EMAIL_FROM) or (SMTP_USER and SMTP_PASS)');
  }
  if (!hasEnv('ACCEPTANCE_EMAIL_TO')) missing.push('ACCEPTANCE_EMAIL_TO');
  const marker = `email-${crypto.randomBytes(8).toString('hex')}`;
  const base = {
    channel: 'email',
    capturedAt: new Date().toISOString(),
    commit: readCommit(),
    provider: status.provider || null,
    recipientMasked: hasEnv('ACCEPTANCE_EMAIL_TO') ? maskEmail(process.env.ACCEPTANCE_EMAIL_TO) : null,
    marker,
    recipientReceiptConfirmed: false,
    affectsLaunchFlags: false,
  };
  if (missing.length > 0) {
    const evidence = { ...base, status: 'blocked', missingPrerequisites: missing, note: 'No message was sent. Provide explicit credentials and a controlled test inbox, then rerun.' };
    const file = writeEvidence(evidence);
    console.error(`EMAIL ACCEPTANCE BLOCKED: missing ${missing.join(', ')}. Evidence: ${file}`);
    process.exitCode = 2;
    return;
  }
  try {
    const result = await sendEmail({
      to: process.env.ACCEPTANCE_EMAIL_TO,
      subject: `[Wahy Wa Namaa] Launch acceptance ${marker}`,
      text: `Controlled launch acceptance message ${marker}. If received, confirm the inbox receipt so the owner can set EMAIL_E2E_VERIFIED=true.`,
      html: `<div dir="rtl" style="font-family:Arial,sans-serif;line-height:1.8"><h3>رسالة قبول إطلاق تجريبية</h3><p>رمز الرسالة: <code>${marker}</code></p><p>إذا وصلت هذه الرسالة، أكّد الاستلام من صندوق الاختبار قبل تفعيل علم <code>EMAIL_E2E_VERIFIED</code>.</p></div>`,
    });
    const realProvider = result?.sent === true && ['resend', 'smtp'].includes(result?.provider);
    const evidence = {
      ...base,
      provider: result?.provider || status.provider,
      status: realProvider ? 'sent_pending_recipient_confirmation' : 'not_verified',
      sendResult: { sent: Boolean(result?.sent), provider: result?.provider || null },
      nextStep: realProvider
        ? 'Confirm the marker arrived in the external test inbox, retain the receipt evidence, then the owner may set EMAIL_E2E_VERIFIED=true in the target environment.'
        : 'Provider did not report a real delivery. Do not set EMAIL_E2E_VERIFIED.',
    };
    const file = writeEvidence(evidence);
    if (!realProvider) {
      console.error(`EMAIL ACCEPTANCE NOT VERIFIED: provider=${result?.provider || 'none'} sent=${Boolean(result?.sent)}. Evidence: ${file}`);
      process.exitCode = 1;
      return;
    }
    console.log(`EMAIL ACCEPTANCE SENT via ${result.provider} to ${base.recipientMasked}; marker=${marker}. Evidence: ${file}`);
    console.log('Now confirm the marker arrived in the external inbox. This script did NOT set any E2E flag.');
  } catch (error) {
    const evidence = { ...base, status: 'send_failed', error: safeError(error), note: 'Send failed; recipient cannot confirm. Do not set EMAIL_E2E_VERIFIED.' };
    const file = writeEvidence(evidence);
    console.error(`EMAIL ACCEPTANCE FAILED: ${evidence.error}. Evidence: ${file}`);
    process.exitCode = 1;
  }
}

async function runWhatsApp() {
  const status = configuredChannels();
  const missing = [];
  if (!status.whatsappCloud && !status.whatsappTwilio) {
    missing.push('(WHATSAPP_CLOUD_TOKEN or WHATSAPP_TOKEN + WHATSAPP_PHONE_NUMBER_ID) or (TWILIO_ACCOUNT_SID + TWILIO_AUTH_TOKEN + TWILIO_WHATSAPP_FROM)');
  }
  if (!hasEnv('ACCEPTANCE_WHATSAPP_TO')) missing.push('ACCEPTANCE_WHATSAPP_TO');
  const marker = `wa-${crypto.randomBytes(8).toString('hex')}`;
  const base = {
    channel: 'whatsapp',
    capturedAt: new Date().toISOString(),
    commit: readCommit(),
    provider: status.whatsappCloud ? 'whatsapp-cloud' : (status.whatsappTwilio ? 'twilio-whatsapp' : null),
    recipientMasked: hasEnv('ACCEPTANCE_WHATSAPP_TO') ? maskPhone(process.env.ACCEPTANCE_WHATSAPP_TO) : null,
    marker,
    recipientReceiptConfirmed: false,
    affectsLaunchFlags: false,
    templateCaveat: 'The backend currently sends free-form text. Meta Cloud API normally requires an approved template for business-initiated messages outside the customer-service window; confirm your provider permits this test or provide a template-compatible path.',
  };
  if (missing.length > 0) {
    const evidence = { ...base, status: 'blocked', missingPrerequisites: missing, note: 'No message was sent. Configure a real provider and controlled opted-in test recipient, then rerun.' };
    const file = writeEvidence(evidence);
    console.error(`WHATSAPP ACCEPTANCE BLOCKED: missing provider credentials or test recipient. Evidence: ${file}`);
    process.exitCode = 2;
    return;
  }
  try {
    const result = await sendWhatsApp({
      phone: process.env.ACCEPTANCE_WHATSAPP_TO,
      text: `Wahy Wa Namaa launch acceptance ${marker}. Please confirm receipt of this controlled test message.`,
    });
    const realProvider = result?.sent === true && ['whatsapp-cloud', 'twilio-whatsapp'].includes(result?.provider);
    const evidence = {
      ...base,
      provider: result?.provider || base.provider,
      status: realProvider ? 'sent_pending_recipient_confirmation' : 'not_verified',
      sendResult: { sent: Boolean(result?.sent), provider: result?.provider || null },
      nextStep: realProvider
        ? 'Confirm the WhatsApp message arrived on the opted-in test number, retain the receipt evidence, then the owner may set WHATSAPP_E2E_VERIFIED=true in the target environment.'
        : 'Provider did not report a real delivery. Do not set WHATSAPP_E2E_VERIFIED.',
    };
    const file = writeEvidence(evidence);
    if (!realProvider) {
      console.error(`WHATSAPP ACCEPTANCE NOT VERIFIED: provider=${result?.provider || 'none'} sent=${Boolean(result?.sent)}. Evidence: ${file}`);
      process.exitCode = 1;
      return;
    }
    console.log(`WHATSAPP ACCEPTANCE SENT via ${result.provider} to ${base.recipientMasked}; marker=${marker}. Evidence: ${file}`);
    console.log('Now confirm the marker arrived on the test phone. This script did NOT set any E2E flag.');
  } catch (error) {
    const evidence = { ...base, status: 'send_failed', error: safeError(error), note: 'Send failed; recipient cannot confirm. Do not set WHATSAPP_E2E_VERIFIED.' };
    const file = writeEvidence(evidence);
    console.error(`WHATSAPP ACCEPTANCE FAILED: ${evidence.error}. Evidence: ${file}`);
    process.exitCode = 1;
  }
}

async function main() {
  const channel = argValue('--channel');
  if (channel === 'email') return runEmail();
  if (channel === 'whatsapp') return runWhatsApp();
  console.error('Usage: node scripts/acceptance/external/email-whatsapp-acceptance.mjs --channel <email|whatsapp>');
  process.exitCode = 2;
}

main().catch((error) => {
  console.error(`Acceptance harness crashed safely: ${safeError(error)}`);
  process.exitCode = 1;
});
