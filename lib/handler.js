'use strict';
/*
 * All API logic. Used by local-server.js (local / any Node host) and api/[...path].js (Vercel).
 *
 * Public:   GET  /api/state            current speaker and whether voting is open
 *           POST /api/review           send or replace one review
 * Host only (header x-host-key):
 *           GET  /api/host-results     session + every review of this round (no tokens)
 *           POST /api/host-start       { speaker, size }  begin voting for a new speaker
 *           POST /api/host-close       stop voting
 *           POST /api/host-next        delete all reviews, wait for the next speaker
 */

const crypto = require('crypto');
const { getStore, httpError } = require('./store');

const CATS = ['voice', 'content', 'confidence', 'pace', 'eye'];
const TAGS = [
  'Voice too low', 'Too fast', 'Too slow', 'Long pauses', 'Filler words (um, uh)',
  'Reading from notes', 'Little eye contact', 'Nervous body language',
  'Clear voice', 'Strong opening', 'Great example', 'Confident', 'Good eye contact', 'Well structured'
];
const MAX_REVIEWS = 1000;
const MAX_BODY = 20 * 1024;

const DEFAULT_SESSION = { round: 0, phase: 'waiting', speaker: '', size: 100 };

function hostPassword() { return process.env.HOST_PASSWORD || 'teacher123'; }
function classCode() { return (process.env.CLASS_CODE || '').trim().toLowerCase(); }

function send(res, status, body) {
  const text = JSON.stringify(body);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(text);
}

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

async function readBody(req) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'string') {
      try { return JSON.parse(req.body); } catch (e) { throw httpError(400, 'Invalid JSON'); }
    }
    return req.body;
  }
  return new Promise(function (resolve, reject) {
    let size = 0;
    const chunks = [];
    req.on('data', function (c) {
      size += c.length;
      if (size > MAX_BODY) { reject(httpError(413, 'Request too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', function () {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch (e) { reject(httpError(400, 'Invalid JSON')); }
    });
    req.on('error', reject);
  });
}

function requireHost(req) {
  const key = req.headers['x-host-key'] || '';
  if (!key || !safeEqual(key, hostPassword())) throw httpError(401, 'Wrong host password');
}

function publicState(s) {
  return {
    round: s.round,
    phase: s.phase,
    speaker: s.phase === 'waiting' ? '' : s.speaker,
    needsCode: Boolean(classCode())
  };
}

function cleanText(v) {
  return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 140);
}

function validateReview(body, session) {
  const token = String(body.token || '');
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(token)) throw httpError(400, 'Missing device id. Reload the page.');
  if (body.round !== session.round) throw httpError(409, 'This speaker has changed. Reload the page.');
  const scores = {};
  for (const k of CATS) {
    const n = Number(body.scores && body.scores[k]);
    if (!Number.isInteger(n) || n < 1 || n > 10) throw httpError(400, 'Give every skill a score from 1 to 10.');
    scores[k] = n;
  }
  const tags = Array.isArray(body.tags)
    ? Array.from(new Set(body.tags.filter(function (t) { return TAGS.indexOf(t) >= 0; })))
    : [];
  return { token, review: { round: session.round, scores, tags, good: cleanText(body.good), improve: cleanText(body.improve) } };
}

function stripForHost(r) {
  return { scores: r.scores, tags: r.tags, good: r.good, improve: r.improve };
}

async function handle(req, res) {
  try {
    const url = new URL(req.url, 'http://local');
    // Host routes are single segments (/api/host-results) because some hosts only route one level under /api.
    const path = (url.pathname.replace(/^\/api/, '').replace(/\/+$/, '') || '/').replace(/^\/host-/, '/host/');
    const method = req.method;
    const store = getStore();

    if (method === 'GET' && path === '/state') {
      const s = (await store.getSession()) || DEFAULT_SESSION;
      return send(res, 200, publicState(s));
    }

    if (method === 'POST' && path === '/review') {
      const body = await readBody(req);
      const s = (await store.getSession()) || DEFAULT_SESSION;
      if (s.phase !== 'open') throw httpError(409, 'Voting is not open right now.');
      const need = classCode();
      if (need && String(body.code || '').trim().toLowerCase() !== need) throw httpError(403, 'Wrong class code.');
      const { token, review } = validateReview(body, s);
      if ((await store.countReviews()) >= MAX_REVIEWS && !(await store.hasReview(token))) {
        throw httpError(429, 'Too many reviews for this speaker.');
      }
      await store.putReview(token, review);
      return send(res, 200, { ok: true });
    }

    if (path.indexOf('/host/') === 0) {
      requireHost(req);
      const s = (await store.getSession()) || DEFAULT_SESSION;

      if (method === 'GET' && path === '/host/results') {
        const reviews = (await store.allReviews()).filter(function (r) { return r.round === s.round; });
        return send(res, 200, { session: s, reviews: reviews.map(stripForHost) });
      }

      if (method === 'POST' && path === '/host/start') {
        const body = await readBody(req);
        const speaker = cleanText(body.speaker).slice(0, 60);
        if (!speaker) throw httpError(400, 'Type the speaker name first.');
        const size = Math.max(1, Math.min(1000, parseInt(body.size, 10) || 100));
        await store.clearReviews();
        const next = { round: s.round + 1, phase: 'open', speaker, size };
        await store.setSession(next);
        return send(res, 200, { session: next });
      }

      if (method === 'POST' && path === '/host/close') {
        const next = Object.assign({}, s, { phase: 'closed' });
        await store.setSession(next);
        return send(res, 200, { session: next });
      }

      if (method === 'POST' && path === '/host/next') {
        await store.clearReviews();
        const next = Object.assign({}, s, { phase: 'waiting', speaker: '' });
        await store.setSession(next);
        return send(res, 200, { session: next });
      }
    }

    throw httpError(404, 'Not found');
  } catch (e) {
    const status = e.status || 500;
    if (status >= 500) console.error(e);
    send(res, status, { error: status >= 500 && !e.status ? 'Server error' : e.message });
  }
}

module.exports = { handle, CATS, TAGS };
