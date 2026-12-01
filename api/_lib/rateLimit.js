/**
 * api/_lib/rateLimit.js
 * In-memory sliding-window rate limiter for serverless API endpoints.
 * Provides protection against automated script flooding without requiring paid add-ons.
 *
 * For distributed multi-region deployments, this interface can be backed by
 * Upstash Redis (@upstash/ratelimit) using UPSTASH_REDIS_REST_URL.
 */

const ipRequests = new Map();
const CLEANUP_INTERVAL_MS = 60000;
let lastCleanup = Date.now();

function cleanupStaleEntries() {
  const now = Date.now();
  if (now - lastCleanup < CLEANUP_INTERVAL_MS) return;
  lastCleanup = now;

  for (const [key, record] of ipRequests.entries()) {
    if (now - record.resetTime > 60000) {
      ipRequests.delete(key);
    }
  }
}

export function checkRateLimit(req, { limit = 20, windowMs = 60000 } = {}) {
  cleanupStaleEntries();

  // Extract client IP from standard proxy headers
  const forwarded = req.headers['x-forwarded-for'];
  const clientIp = forwarded ? forwarded.split(',')[0].trim() : req.socket?.remoteAddress || '127.0.0.1';
  const now = Date.now();

  const record = ipRequests.get(clientIp) || { count: 0, resetTime: now + windowMs };

  if (now > record.resetTime) {
    record.count = 1;
    record.resetTime = now + windowMs;
  } else {
    record.count += 1;
  }

  ipRequests.set(clientIp, record);

  const isRateLimited = record.count > limit;
  return {
    isRateLimited,
    current: record.count,
    limit,
    remaining: Math.max(0, limit - record.count),
    resetTime: record.resetTime,
  };
}
