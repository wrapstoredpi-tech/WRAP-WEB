import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { sendOtpSms, verifyAuthHookSignature } from './sms.js';
import { createSendSmsHandler } from '../webhooks/send-sms.js';
import { isOrderOwnedByUser } from './orderManagement.js';

const KEY = crypto.randomBytes(32).toString('base64');
const SECRET = `v1,whsec_${KEY}`;

function sign(rawBody, { key = KEY, id = 'msg_1', at = Date.now() } = {}) {
  const timestamp = String(Math.floor(at / 1000));
  const sig = crypto.createHmac('sha256', Buffer.from(key, 'base64')).update(`${id}.${timestamp}.${rawBody}`).digest('base64');
  return { 'webhook-id': id, 'webhook-timestamp': timestamp, 'webhook-signature': `v1,${sig}` };
}

async function call(handler, { method = 'POST', rawBody = '', headers = {} } = {}) {
  const req = Object.assign(Readable.from([Buffer.from(rawBody)]), { method, headers });
  const res = { statusCode: 0, body: null, setHeader() {}, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  await handler(req, res);
  return res;
}

const BODY = JSON.stringify({ user: { phone: '919876543210' }, sms: { otp: '561166' } });

test('signature: matches the published Standard Webhooks example', () => {
  assert.equal(
    verifyAuthHookSignature({
      rawBody: '{"test": 2432232314}',
      secret: 'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw',
      headers: {
        'webhook-id': 'msg_p5jXN8AQM9LWM0D4loKWxJek',
        'webhook-timestamp': '1614265330',
        'webhook-signature': 'v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=',
      },
      nowMs: 1614265330000,
    }),
    true
  );
});

test('signature: rejects tampering, wrong key, stale calls and missing setup; allows rotation', () => {
  const headers = sign(BODY);
  assert.equal(verifyAuthHookSignature({ rawBody: BODY, headers, secret: SECRET }), true);
  assert.equal(verifyAuthHookSignature({ rawBody: BODY, headers, secret: `v1,whsec_AAAA|${SECRET}` }), true);
  assert.equal(verifyAuthHookSignature({ rawBody: `${BODY} `, headers, secret: SECRET }), false);
  assert.equal(verifyAuthHookSignature({ rawBody: BODY, headers: sign(BODY, { key: 'AAAA' }), secret: SECRET }), false);
  assert.equal(verifyAuthHookSignature({ rawBody: BODY, headers: sign(BODY, { at: Date.now() - 600000 }), secret: SECRET }), false);
  assert.equal(verifyAuthHookSignature({ rawBody: BODY, headers: {}, secret: SECRET }), false);
  assert.equal(verifyAuthHookSignature({ rawBody: BODY, headers, secret: undefined }), false);
});

test('hook: a signed call sends the code; an unsigned one sends nothing', async () => {
  const sent = [];
  const handler = createSendSmsHandler({ getSecret: () => SECRET, sendSms: async (m) => sent.push(m) });

  assert.equal((await call(handler, { rawBody: BODY })).statusCode, 401);
  assert.deepEqual(sent, []);

  assert.equal((await call(handler, { rawBody: BODY, headers: sign(BODY) })).statusCode, 200);
  assert.deepEqual(sent, [{ phone: '919876543210', otp: '561166' }]);
});

test('hook: a delivery failure is reported to Supabase and the code is not logged', async (t) => {
  const log = t.mock.method(console, 'error', () => {});
  const handler = createSendSmsHandler({ getSecret: () => SECRET, sendSms: async () => { throw new Error('MSG91 down'); } });
  const res = await call(handler, { rawBody: BODY, headers: sign(BODY) });
  assert.equal(res.statusCode, 500);
  assert.equal(JSON.stringify(log.mock.calls.map((c) => c.arguments)).includes('561166'), false);
});

test('MSG91: request shape, and "HTTP 200 but type error" counts as a failure', async () => {
  const calls = [];
  const reply = (body) => async (url, init) => { calls.push({ url: new URL(url), init }); return new Response(JSON.stringify(body)); };
  const args = { phone: '919876543210', otp: '561166', authKey: 'k', templateId: 't1' };

  await sendOtpSms({ ...args, fetchImpl: reply({ type: 'success' }) });
  const { url, init } = calls[0];
  assert.deepEqual(Object.fromEntries(url.searchParams), { template_id: 't1', mobile: '919876543210', otp: '561166' });
  assert.equal(init.headers.authkey, 'k');
  assert.equal(url.href.includes('authkey'), false);

  await assert.rejects(sendOtpSms({ ...args, fetchImpl: reply({ type: 'error', message: 'Template not found' }) }), /Template not found/);
});

test('MSG91: foreign numbers and missing keys never reach the provider', async () => {
  const fetchImpl = async () => assert.fail('should not send');
  await assert.rejects(sendOtpSms({ phone: '14155550100', otp: '1', authKey: 'k', templateId: 't', fetchImpl }), /Indian/);
  await assert.rejects(sendOtpSms({ phone: '919876543210', otp: '1', authKey: '', templateId: 't', fetchImpl }), /not set/);
});

test('a verified phone number does not count as a verified email', () => {
  const order = { customer_email: 'a@example.com', online_user_id: null };
  const user = { id: 'u1', email: 'a@example.com', confirmed_at: '2026-12-22', app_metadata: { provider: 'phone' } };
  assert.equal(isOrderOwnedByUser(order, user), false);
  assert.equal(isOrderOwnedByUser(order, { ...user, email_confirmed_at: '2026-12-22' }), true);
});
