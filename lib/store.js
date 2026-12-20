'use strict';
/*
 * Storage for the live session and the reviews.
 *
 * - Locally (or on any host that keeps one Node process running) the data lives in memory.
 * - On Vercel the code runs as short-lived functions, so memory is not shared.
 *   There it uses a Redis database through the Upstash REST API instead.
 *   Set UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN
 *   (or KV_REST_API_URL and KV_REST_API_TOKEN, which Vercel adds for you).
 *
 * Reviews are stored one per device token, so a repeat submission replaces the old one.
 */

const REST_URL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '';
const REST_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || '';
const useRedis = Boolean(REST_URL && REST_TOKEN);

const SESSION_KEY = 'sf:session';
const REVIEWS_KEY = 'sf:reviews';
const ONE_DAY = 86400;

function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

/* ---------- memory store ---------- */
const mem = { session: null, reviews: new Map() };
const memoryStore = {
  mode: 'memory',
  async getSession() { return mem.session; },
  async setSession(s) { mem.session = s; },
  async putReview(token, review) { mem.reviews.set(token, review); },
  async hasReview(token) { return mem.reviews.has(token); },
  async countReviews() { return mem.reviews.size; },
  async allReviews() { return Array.from(mem.reviews.values()); },
  async clearReviews() { mem.reviews.clear(); }
};

/* ---------- Redis (Upstash REST) store ---------- */
async function redis(command) {
  const res = await fetch(REST_URL, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + REST_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify(command)
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.error) throw httpError(502, 'Storage error: ' + (body.error || res.status));
  return body.result;
}
async function redisPipeline(commands) {
  const res = await fetch(REST_URL.replace(/\/$/, '') + '/pipeline', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + REST_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify(commands)
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || !Array.isArray(body)) throw httpError(502, 'Storage error: ' + res.status);
  return body.map(function (x) { return x.result; });
}
// Every student polls the session every few seconds. A short in-process cache keeps that
// from becoming one database request per poll (each function instance serves many students).
const SESSION_CACHE_MS = 2000;
let sessionCache = { value: null, at: 0 };
const redisStore = {
  mode: 'redis',
  async getSession() {
    if (Date.now() - sessionCache.at < SESSION_CACHE_MS) return sessionCache.value;
    const v = await redis(['GET', SESSION_KEY]);
    const value = v ? JSON.parse(v) : null;
    sessionCache = { value, at: Date.now() };
    return value;
  },
  async setSession(s) {
    await redis(['SET', SESSION_KEY, JSON.stringify(s), 'EX', String(ONE_DAY * 3)]);
    sessionCache = { value: s, at: Date.now() };
  },
  async putReview(token, review) {
    await redisPipeline([
      ['HSET', REVIEWS_KEY, token, JSON.stringify(review)],
      ['EXPIRE', REVIEWS_KEY, String(ONE_DAY)]
    ]);
  },
  async hasReview(token) { return (await redis(['HEXISTS', REVIEWS_KEY, token])) === 1; },
  async countReviews() { return Number(await redis(['HLEN', REVIEWS_KEY])) || 0; },
  async allReviews() {
    const flat = (await redis(['HGETALL', REVIEWS_KEY])) || [];
    const out = [];
    for (let i = 1; i < flat.length; i += 2) {
      try { out.push(JSON.parse(flat[i])); } catch (e) { /* skip a broken row */ }
    }
    return out;
  },
  async clearReviews() { await redis(['DEL', REVIEWS_KEY]); }
};

function getStore() {
  if (useRedis) return redisStore;
  if (process.env.VERCEL) {
    throw httpError(500, 'Storage is not set up. In Vercel, add an Upstash Redis database to this project and redeploy.');
  }
  return memoryStore;
}

module.exports = { getStore, httpError, useRedis };
