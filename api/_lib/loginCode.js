import crypto from 'node:crypto';
import { toIndianMobile } from '../../shared/phone.js';

const GRAPH_API = 'https://graph.facebook.com/v25.0';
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
 * Sends a login code on WhatsApp through Meta's Cloud API. Supabase creates and checks the
 * code; Meta only delivers it, using an approved "Authentication" template with a
 * copy-code button.
 *
 * Meta accepting the message does not prove it arrived: a number without WhatsApp is only
 * reported later, so the login form tells customers what to do if nothing comes.
 */
export async function sendLoginCode({
  phone,
  otp,
  accessToken = process.env.WHATSAPP_ACCESS_TOKEN,
  phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID,
  templateName = process.env.WHATSAPP_OTP_TEMPLATE,
  templateLanguage = process.env.WHATSAPP_OTP_TEMPLATE_LANG || 'en',
  fetchImpl = fetch,
  timeoutMs = 3500, // Supabase gives the whole hook 5 seconds
}) {
  if (!accessToken || !phoneNumberId || !templateName) {
    throw new Error('WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID or WHATSAPP_OTP_TEMPLATE is not set.');
  }

  const mobile = toIndianMobile(phone);
  if (!mobile) {
    const err = new Error('Only Indian mobile numbers can receive a login code.');
    err.statusCode = 400;
    throw err;
  }

  const code = { type: 'text', text: String(otp) };
  const response = await fetchImpl(`${GRAPH_API}/${phoneNumberId}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: `91${mobile}`,
      type: 'template',
      template: {
        name: templateName,
        language: { code: templateLanguage },
        // Meta wants the code twice: in the text and behind the copy button.
        components: [
          { type: 'body', parameters: [code] },
          { type: 'button', sub_type: 'url', index: '0', parameters: [code] },
        ],
      },
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const body = await response.json().catch(() => null);

  if (!response.ok || !body?.messages?.[0]?.id) {
    const reason = body?.error ? `${body.error.code}: ${body.error.message}` : 'no details';
    throw new Error(`WhatsApp did not accept the message (HTTP ${response.status}) ${reason}`);
  }
}
