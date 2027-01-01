/**
 * api/_lib/rateLimit.js
 * Request limits shared by every serverless instance, counted in the database
 * (supabase/migrations/20270101_api_rate_limits.sql).
 *
 * If the database count is not available, each instance counts in memory
 * instead, so a limit never stops the shop from working.
 */
import { createHash } from 'node:crypto';
import { serverSupabase } from './supabase.js';

const memory = new Map();
const MAX_MEMORY_KEYS = 10000;

function consumeInMemory(key, { limit, windowMs, cost }) {
  const now = Date.now();
  if (memory.size > MAX_MEMORY_KEYS) {
    for (const [k, r] of memory) if (r.resetTime <= now) memory.delete(k);
  }
  let record = memory.get(key);
  if (!record || record.resetTime <= now) {
    record = { used: 0, resetTime: now + windowMs };
    memory.set(key, record);
  }
  const allowed = record.used + cost <= limit;
  if (allowed) record.used += cost;
  return { isRateLimited: !allowed, resetTime: record.resetTime };
}

/** Vercel sets x-forwarded-for itself and drops any value the caller sends. */
export function clientIp(req) {
  const forwarded = req.headers?.['x-forwarded-for'];
  return forwarded ? String(forwarded).split(',')[0].trim() : req.socket?.remoteAddress || 'unknown';
}

/**
 * Uses `cost` of an allowance of `limit` per `windowMs`.
 * name: which limit this is (each has its own count).
 * subject: who is being counted; the caller's IP address unless given.
 */
export async function checkRateLimit(
  req,
  { name, limit, windowMs, cost = 1, subject = null, db = serverSupabase }
) {
  const who = createHash('sha256').update(String(subject ?? clientIp(req))).digest('hex');
  const key = `${name}:${who}`;
  try {
    const { data, error } = await db.rpc('consume_rate_limit', {
      p_key: key,
      p_limit: limit,
      p_window_seconds: Math.ceil(windowMs / 1000),
      p_cost: cost,
    });
    if (error) throw error;
    if (typeof data?.allowed !== 'boolean') throw new Error('unexpected answer');
    return { isRateLimited: !data.allowed, resetTime: Date.parse(data.resets_at) };
  } catch (err) {
    console.warn('[RateLimit] counting in memory instead:', err?.message);
    return consumeInMemory(key, { limit, windowMs, cost });
  }
}

/** Answers 429 with a Retry-After header. */
export function sendRateLimited(res, rate, error) {
  const seconds = Math.max(1, Math.ceil(((rate.resetTime || 0) - Date.now()) / 1000));
  res.setHeader('Retry-After', String(seconds));
  return res.status(429).json({ error, code: 'RATE_LIMITED' });
}
