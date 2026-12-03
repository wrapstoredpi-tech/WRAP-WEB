import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

/**
 * Razorpay Server-side Service
 * Uses official Razorpay Orders and Payments REST APIs.
 * Supports Test Mode and Live Mode based on environment keys.
 */

// Load .env automatically if running locally outside of Vercel/Vite
function loadLocalEnv() {
  if (!process.env.RAZORPAY_KEY_ID && !process.env.RAZORPAY_KEY_SECRET) {
    try {
      const envPath = path.resolve(process.cwd(), '.env');
      if (fs.existsSync(envPath)) {
        const content = fs.readFileSync(envPath, 'utf-8');
        for (const line of content.split('\n')) {
          const trimmed = line.trim();
          if (trimmed && !trimmed.startsWith('#')) {
            const eqIdx = trimmed.indexOf('=');
            if (eqIdx !== -1) {
              const key = trimmed.slice(0, eqIdx).trim();
              const val = trimmed.slice(eqIdx + 1).trim();
              if (!process.env[key]) {
                process.env[key] = val;
              }
            }
          }
        }
      }
    } catch (e) {
      // ignore
    }
  }
}

export function getRazorpayKeys() {
  loadLocalEnv();
  const keyId = process.env.RAZORPAY_KEY_ID || process.env.VITE_RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;

  return { keyId, keySecret, webhookSecret };
}

function getAuthHeader(keyId, keySecret) {
  if (!keyId || !keySecret) {
    throw new Error('Razorpay credentials missing. Please configure RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET.');
  }
  return 'Basic ' + Buffer.from(`${keyId}:${keySecret}`).toString('base64');
}

/**
 * Creates an order in Razorpay using the Orders API.
 * Amount must be in paise (1 INR = 100 paise).
 */
export async function createRazorpayOrder({ amountInPaise, currency = 'INR', receipt, notes = {} }) {
  const { keyId, keySecret } = getRazorpayKeys();
  const auth = getAuthHeader(keyId, keySecret);

  const payload = {
    amount: Math.round(Number(amountInPaise)),
    currency,
    receipt: String(receipt).slice(0, 40),
    notes: {
      ...notes,
      source: 'wrapstore_web',
    },
  };

  const response = await fetch('https://api.razorpay.com/v1/orders', {
    method: 'POST',
    headers: {
      Authorization: auth,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  const data = await response.json();

  if (!response.ok) {
    console.error('[Razorpay] createRazorpayOrder failed:', data);
    throw new Error(data.error?.description || data.message || 'Failed to create Razorpay order');
  }

  return data;
}

/**
 * Verifies the payment signature using HMAC SHA256 and constant-time comparison.
 * Signature formula: HMAC_SHA256(order_id + "|" + payment_id, secret)
 */
export function verifyPaymentSignature({ razorpayOrderId, razorpayPaymentId, razorpaySignature }) {
  const { keySecret } = getRazorpayKeys();
  if (!keySecret) {
    throw new Error('RAZORPAY_KEY_SECRET is not configured on the server.');
  }

  if (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
    return false;
  }

  const body = `${razorpayOrderId}|${razorpayPaymentId}`;
  const expectedSignature = crypto
    .createHmac('sha256', keySecret)
    .update(body)
    .digest('hex');

  const expectedBuf = Buffer.from(expectedSignature, 'utf-8');
  const receivedBuf = Buffer.from(razorpaySignature, 'utf-8');

  if (expectedBuf.length !== receivedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuf, receivedBuf);
}

/**
 * Verifies Razorpay Webhook signature using RAZORPAY_WEBHOOK_SECRET and constant-time comparison.
 */
export function verifyWebhookSignature({ rawBody, signature }) {
  const { webhookSecret } = getRazorpayKeys();
  if (!webhookSecret) {
    throw new Error('RAZORPAY_WEBHOOK_SECRET is not configured on the server.');
  }

  if (!rawBody || !signature) {
    return false;
  }

  const expectedSignature = crypto
    .createHmac('sha256', webhookSecret)
    .update(rawBody)
    .digest('hex');

  const expectedBuf = Buffer.from(expectedSignature, 'utf-8');
  const receivedBuf = Buffer.from(signature, 'utf-8');

  if (expectedBuf.length !== receivedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuf, receivedBuf);
}

/**
 * Fetches verified payment details directly from Razorpay server-side API.
 */
export async function fetchRazorpayPayment(paymentId) {
  const { keyId, keySecret } = getRazorpayKeys();
  const auth = getAuthHeader(keyId, keySecret);

  const response = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}`, {
    method: 'GET',
    headers: {
      Authorization: auth,
      'Content-Type': 'application/json',
    },
  });

  const data = await response.json();

  if (!response.ok) {
    console.error('[Razorpay] fetchRazorpayPayment failed:', data);
    throw new Error(data.error?.description || data.message || 'Failed to fetch Razorpay payment');
  }

  return data;
}

/**
 * Fetches all payment attempts associated with a Razorpay Order ID.
 */
export async function fetchRazorpayOrderPayments(orderId) {
  const { keyId, keySecret } = getRazorpayKeys();
  const auth = getAuthHeader(keyId, keySecret);

  const response = await fetch(`https://api.razorpay.com/v1/orders/${encodeURIComponent(orderId)}/payments`, {
    method: 'GET',
    headers: {
      Authorization: auth,
      'Content-Type': 'application/json',
    },
  });

  const data = await response.json();

  if (!response.ok) {
    console.error('[Razorpay] fetchRazorpayOrderPayments failed:', data);
    throw new Error(data.error?.description || data.message || 'Failed to fetch Razorpay order payments');
  }

  return data;
}

/**
 * Initiates a refund on a captured Razorpay payment using server-side credentials.
 * Supports X-Razorpay-Idempotency to protect against retries/double clicks.
 */
export async function createRazorpayRefund({
  paymentId,
  amountInPaise,
  receipt = null,
  notes = {},
  idempotencyKey = null,
}) {
  if (!paymentId || !String(paymentId).startsWith('pay_')) {
    throw new Error('Valid Razorpay paymentId (pay_...) is required for refund.');
  }

  const { keyId, keySecret } = getRazorpayKeys();
  const auth = getAuthHeader(keyId, keySecret);

  const payload = {
    speed: 'normal',
    notes: {
      ...notes,
      source: 'wrapstore_web',
    },
  };

  if (amountInPaise !== undefined && amountInPaise !== null) {
    payload.amount = Math.round(Number(amountInPaise));
  }
  if (receipt) {
    payload.receipt = String(receipt).slice(0, 40);
  }

  const headers = {
    Authorization: auth,
    'Content-Type': 'application/json',
  };
  if (idempotencyKey) {
    headers['X-Razorpay-Idempotency'] = String(idempotencyKey).slice(0, 64);
  }

  const response = await fetch(
    `https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}/refund`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    }
  );

  const data = await response.json();

  if (!response.ok) {
    console.error('[Razorpay] createRazorpayRefund failed:', data);
    const err = new Error(
      data.error?.description || data.message || 'Failed to initiate refund with Razorpay'
    );
    err.statusCode = response.status >= 400 && response.status < 500 ? 400 : 502;
    err.gatewayError = data.error || data;
    throw err;
  }

  return data;
}

/**
 * Fetches an individual Razorpay refund entity server-side.
 */
export async function fetchRazorpayRefund(refundId) {
  if (!refundId || !String(refundId).startsWith('rfnd_')) {
    throw new Error('Valid Razorpay refundId (rfnd_...) is required.');
  }

  const { keyId, keySecret } = getRazorpayKeys();
  const auth = getAuthHeader(keyId, keySecret);

  const response = await fetch(
    `https://api.razorpay.com/v1/refunds/${encodeURIComponent(refundId)}`,
    {
      method: 'GET',
      headers: {
        Authorization: auth,
        'Content-Type': 'application/json',
      },
    }
  );

  const data = await response.json();

  if (!response.ok) {
    console.error('[Razorpay] fetchRazorpayRefund failed:', data);
    throw new Error(data.error?.description || data.message || 'Failed to fetch Razorpay refund');
  }

  return data;
}

/**
 * Lists all refunds recorded in Razorpay for a given payment ID.
 */
export async function fetchRazorpayPaymentRefunds(paymentId) {
  if (!paymentId || !String(paymentId).startsWith('pay_')) {
    throw new Error('Valid Razorpay paymentId (pay_...) is required.');
  }

  const { keyId, keySecret } = getRazorpayKeys();
  const auth = getAuthHeader(keyId, keySecret);

  const response = await fetch(
    `https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}/refunds`,
    {
      method: 'GET',
      headers: {
        Authorization: auth,
        'Content-Type': 'application/json',
      },
    }
  );

  const data = await response.json();

  if (!response.ok) {
    console.error('[Razorpay] fetchRazorpayPaymentRefunds failed:', data);
    throw new Error(
      data.error?.description || data.message || 'Failed to fetch Razorpay payment refunds'
    );
  }

  return data;
}
