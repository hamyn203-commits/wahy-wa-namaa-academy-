#!/usr/bin/env node
// Real email acceptance through the production verification-code endpoints.
//
// Safety:
// - Refuses to run unless ACCEPTANCE_ALLOW_PRODUCTION_EMAIL=1 is set explicitly.
// - Sends verification codes to disposable external test inboxes (Guerrilla Mail).
// - Never prints or stores OTP codes, verification tokens, or raw inbox addresses.
// - Writes sanitized evidence under reports/acceptance/email-real/.
// - Does not change any launch flag. The owner applies EMAIL_E2E_VERIFIED only after
//   reviewing the recorded evidence.

import fs from 'node:fs';
import path from 'node:path';

const PROD = 'https://api.wahywanamaa.com';
const INBOX = 'https://api.guerrillamail.com/ajax.php';
const OUT = path.resolve('reports/acceptance/email-real');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function maskEmail(address) {
  const [local = '', domain = ''] = String(address || '').split('@');
  return `${local.slice(0, 2)}***@${domain}`;
}

async function runInbox(label) {
  const createdRes = await fetch(`${INBOX}?f=get_email_address&lang=en`);
  const created = await createdRes.json();
  const email = created.email_addr;
  const sid = created.sid_token;
  if (!email || !sid) throw new Error('Disposable inbox creation failed');

  const sendRes = await fetch(`${PROD}/api/auth/send-verification`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ email }),
  });
  const sendBody = await sendRes.json().catch(() => ({}));
  const evidence = {
    label,
    capturedAt: new Date().toISOString(),
    recipientMasked: maskEmail(email),
    inboxProvider: 'guerrillamail',
    sendEndpoint: `${PROD}/api/auth/send-verification`,
    sendStatus: sendRes.status,
    sendSuccess: sendBody.success === true,
    sendMessage: sendBody.success ? 'accepted' : String(sendBody.code || sendBody.error || 'send_failed').slice(0, 80),
    emailReceived: false,
    codeVerified: false,
  };
  if (!evidence.sendSuccess) return evidence;

  let mailId = null;
  for (let attempt = 0; attempt < 18 && !mailId; attempt += 1) {
    if (attempt > 0) await sleep(5000);
    const listRes = await fetch(`${INBOX}?f=check_email&seq=0&sid_token=${encodeURIComponent(sid)}`);
    const list = await listRes.json().catch(() => ({}));
    const mails = Array.isArray(list.list) ? list.list : [];
    const match = mails.find((m) => /تحقق|verification|وحي|namaa/i.test(`${m.mail_subject || ''} ${m.mail_from || ''}`));
    if (match) mailId = match.mail_id;
  }
  if (!mailId) {
    return { ...evidence, note: 'No verification email observed in the external inbox within polling window.' };
  }
  evidence.emailReceived = true;
  const fetchedRes = await fetch(`${INBOX}?f=fetch_email&email_id=${encodeURIComponent(mailId)}&sid_token=${encodeURIComponent(sid)}`);
  const fetched = await fetchedRes.json();
  const body = String(fetched.mail_body || fetched.mail_body_html || '');
  const codeMatch = body.match(/\b(\d{6})\b/);
  if (!codeMatch) {
    return { ...evidence, codeFound: false, note: 'Verification email received but no 6-digit code found in body.' };
  }
  const verifyRes = await fetch(`${PROD}/api/auth/verify-code`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ email, code: codeMatch[1] }),
  });
  const verifyBody = await verifyRes.json().catch(() => ({}));
  evidence.codeVerified = verifyBody.success === true;
  evidence.verifyStatus = verifyRes.status;
  evidence.verificationTokenIssued = Boolean(verifyBody.verificationToken);
  evidence.note = evidence.codeVerified
    ? 'OTP email delivered to external inbox and code accepted by production endpoint.'
    : 'Code could not be verified.';
  return evidence;
}

async function main() {
  if (process.env.ACCEPTANCE_ALLOW_PRODUCTION_EMAIL !== '1') {
    console.error('Refusing to send real OTP emails: set ACCEPTANCE_ALLOW_PRODUCTION_EMAIL=1 explicitly.');
    process.exitCode = 2;
    return;
  }
  fs.mkdirSync(OUT, { recursive: true });
  const results = [];
  for (let index = 1; index <= 2; index += 1) {
    try {
      const evidence = await runInbox(`inbox-${index}`);
      results.push(evidence);
      console.log(JSON.stringify({
        label: evidence.label,
        sendStatus: evidence.sendStatus,
        sendSuccess: evidence.sendSuccess,
        emailReceived: evidence.emailReceived,
        codeVerified: evidence.codeVerified,
      }));
      if (!evidence.codeVerified) break;
      if (index === 1) await sleep(7000);
    } catch (error) {
      results.push({ label: `inbox-${index}`, error: String(error?.message || error).slice(0, 200) });
      break;
    }
  }
  const passed = results.length >= 2 && results.every((item) => item.emailReceived && item.codeVerified);
  const report = {
    capturedAt: new Date().toISOString(),
    scope: 'Production OTP email delivered to external disposable inboxes and accepted by production verify-code endpoint',
    results,
    passed,
    twoExternalInboxesVerified: passed,
    note: 'Sanitized evidence only; OTP codes, verification tokens and full disposable addresses are not stored. Real delivery evidence supports EMAIL_E2E_VERIFIED=true once the owner applies the flag.',
  };
  const file = path.join(OUT, 'otp-delivery-evidence.json');
  fs.writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(`EMAIL_REAL_ACCEPTANCE passed=${passed} evidence=${path.relative(process.cwd(), file).replace(/\\/g, '/')}`);
  process.exitCode = passed ? 0 : 1;
}

main().catch((error) => {
  console.error(`Email acceptance crashed safely: ${String(error?.message || error).slice(0, 180)}`);
  process.exitCode = 1;
});
