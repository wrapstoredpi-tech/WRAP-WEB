import { sendLoginCode, verifyAuthHookSignature } from '../_lib/loginCode.js';

// The signature covers the exact bytes Supabase sent, so read the body unparsed.
export const config = {
  api: {
    bodyParser: false,
  },
};

async function readRawBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString('utf-8');
}

/**
 * Supabase Auth "Send SMS" hook. Supabase calls this with a login code it generated;
 * we deliver it on WhatsApp. (Supabase calls every phone message "SMS".)
 *
 * Failures never carry a retry-after header: a retry could message the customer twice.
 */
export function createSendLoginCodeHandler({
  sendCode = sendLoginCode,
  getSecret = () => process.env.SEND_SMS_HOOK_SECRET,
} = {}) {
  return async function handler(req, res) {
    const fail = (httpCode, message) =>
      res.status(httpCode).json({ error: { http_code: httpCode, message } });

    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return fail(405, 'Method not allowed. Use POST.');
    }

    try {
      const rawBody = await readRawBody(req);
      if (!verifyAuthHookSignature({ rawBody, headers: req.headers, secret: getSecret() })) {
        console.warn('[send-login-code] Rejected a call with a missing or invalid signature.');
        return fail(401, 'Invalid signature.');
      }

      const { user, sms } = JSON.parse(rawBody);
      if (!user?.phone || !sms?.otp) return fail(400, 'Missing phone number or code.');

      await sendCode({ phone: user.phone, otp: sms.otp });
      return res.status(200).json({});
    } catch (err) {
      // Never log the payload: it contains the code.
      console.error('[send-login-code] Could not send login code:', err.message);
      return fail(err.statusCode || 500, 'Could not send the login code.');
    }
  };
}

export default createSendLoginCodeHandler();
