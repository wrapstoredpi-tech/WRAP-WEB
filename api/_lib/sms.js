import crypto from 'node:crypto';
import { toIndianMobile } from '../../shared/phone.js';

const MSG91_OTP_URL = 'https://control.msg91.com/api/v5/otp';
const TIMESTAMP_TOLERANCE_S = 5 * 60;

/**
 * Checks the Standard Webhooks signature Supabase Auth puts on its hook calls.
 * `secret` is the value shown in the Supabase dashboard ("v1,whsec_..."); several can be
 * joined with "|" while rotating.
 */
export function verifyAuthHookSignature({ rawBody, headers = {}, secret, nowMs = Date.now() }) {
  const id = headers['webhook-id'];
  const timestamp = headers['webhook-timestamp'];
  const signatures = headers['webhook-signature'];
  if (!secret || !id || !timestamp || !signatures || typeof rawBody !== 'string') return false;

  const sentAt = Number(timestamp);
  if (!Number.isFinite(sentAt) || Math.abs(nowMs / 1000 - sentAt) > TIMESTAMP_TOLERANCE_S) return false;

  const received = String(signatures)
    .split(' ')
    .filter((part) => part.startsWith('v1,'))
    .map((part) => Buffer.from(part.slice(3), 'base64'));

  return String(secret)
    .split('|')
    .map((s) => s.trim().replace(/^v1,/, '').replace(/^whsec_/, ''))
    .filter(Boolean)
    .some((key) => {
      const expected = crypto
        .createHmac('sha256', Buffer.from(key, 'base64'))
        .update(`${id}.${timestamp}.${rawBody}`)
        .digest();
      return received.some((sig) => sig.length === expected.length && crypto.timingSafeEqual(sig, expected));
    });
}

/**
 * Sends a login code through MSG91's OTP API. Supabase creates and checks the code;
 * MSG91 only delivers it, using the DLT-approved template.
 */
export async function sendOtpSms({
  phone,
  otp,
  authKey = process.env.MSG91_AUTH_KEY,
  templateId = process.env.MSG91_OTP_TEMPLATE_ID,
  fetchImpl = fetch,
  timeoutMs = 3500, // Supabase gives the whole hook 5 seconds
}) {
  if (!authKey || !templateId) throw new Error('MSG91_AUTH_KEY or MSG91_OTP_TEMPLATE_ID is not set.');

  const mobile = toIndianMobile(phone);
  if (!mobile) {
    const err = new Error('Only Indian mobile numbers can receive a login code.');
    err.statusCode = 400;
    throw err;
  }

  const url = new URL(MSG91_OTP_URL);
  url.searchParams.set('template_id', templateId);
  url.searchParams.set('mobile', `91${mobile}`);
  url.searchParams.set('otp', String(otp));

  const response = await fetchImpl(url, {
    method: 'POST',
    headers: { authkey: authKey, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  const body = await response.json().catch(() => null);

  // MSG91 answers HTTP 200 even for failures, so the body decides.
  if (!response.ok || body?.type !== 'success') {
    throw new Error(`MSG91 did not accept the message (HTTP ${response.status}): ${body?.message || 'no details'}`);
  }
}
