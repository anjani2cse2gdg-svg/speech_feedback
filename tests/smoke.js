'use strict';
/*
 * End-to-end check. Starts the server, then plays a whole speaker round with 150 students:
 * everyone polls, everyone sends a review at the same time, some resend, some send bad data,
 * then the host closes voting, checks the numbers, and clears everything.
 * Run with: npm test
 */
const { spawn } = require('child_process');
const path = require('path');

const PORT = 3100 + Math.floor(Math.random() * 500);
const BASE = 'http://127.0.0.1:' + PORT;
const PASSWORD = 'test-pass';
const STUDENTS = 150;

let failed = 0;
function check(name, ok, extra) {
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (extra ? '  ' + extra : ''));
  if (!ok) failed++;
}
async function call(method, p, body, headers) {
  const res = await fetch(BASE + p, {
    method,
    headers: Object.assign({ 'Content-Type': 'application/json' }, headers || {}),
    body: body ? JSON.stringify(body) : undefined
  });
  const json = await res.json().catch(function () { return {}; });
  return { status: res.status, json };
}
const host = { 'x-host-key': PASSWORD };
function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

async function waitUp() {
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch(BASE + '/health'); if (r.ok) return; } catch (e) { /* retry */ }
    await sleep(100);
  }
  throw new Error('Server did not start');
}

async function main() {
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'local-server.js')], {
    env: Object.assign({}, process.env, { PORT: String(PORT), HOST_PASSWORD: PASSWORD, CLASS_CODE: '' }),
    stdio: 'ignore'
  });
  try {
    await waitUp();

    // Page and state
    const page = await fetch(BASE + '/');
    check('home page is served', page.status === 200 && (await page.text()).includes('Speech feedback'));
    let r = await call('GET', '/api/state');
    check('starts in waiting state', r.status === 200 && r.json.phase === 'waiting' && r.json.round === 0);

    // Host protection
    r = await call('POST', '/api/host/start', { speaker: 'Anjani' });
    check('host start without password is refused', r.status === 401);
    r = await call('POST', '/api/host/start', { speaker: 'Anjani' }, { 'x-host-key': 'wrong' });
    check('host start with wrong password is refused', r.status === 401);
    r = await call('GET', '/api/host/results');
    check('results without password are refused', r.status === 401);

    // Reviews before voting opens are refused
    r = await call('POST', '/api/review', { token: 'early-token-1', round: 0, scores: { voice: 5, content: 5, confidence: 5, pace: 5, eye: 5 } });
    check('review before voting is refused', r.status === 409);

    // Host starts
    r = await call('POST', '/api/host/start', { speaker: 'Anjani', size: STUDENTS }, host);
    check('host can start voting', r.status === 200 && r.json.session.round === 1 && r.json.session.phase === 'open');
    r = await call('GET', '/api/state');
    check('students see the speaker', r.json.phase === 'open' && r.json.speaker === 'Anjani');

    // 150 students poll at once
    const t0 = Date.now();
    const polls = await Promise.all(Array.from({ length: STUDENTS * 3 }, function () { return call('GET', '/api/state'); }));
    check('450 simultaneous polls all succeed', polls.every(function (p) { return p.status === 200; }), '(' + (Date.now() - t0) + ' ms)');

    // 150 students send at once. Student i gives every skill the same score: 1..10 repeating.
    const t1 = Date.now();
    const sends = await Promise.all(Array.from({ length: STUDENTS }, function (_, i) {
      const s = (i % 10) + 1;
      return call('POST', '/api/review', {
        token: 'student-token-' + String(i).padStart(4, '0'),
        round: 1,
        scores: { voice: s, content: s, confidence: s, pace: s, eye: s },
        tags: i % 3 === 0 ? ['Voice too low', 'Long pauses', 'not-a-real-tag'] : ['Clear voice'],
        good: 'Good example ' + i,
        improve: i % 2 ? 'Speak louder' : ''
      });
    }));
    check('150 simultaneous reviews all accepted', sends.every(function (x) { return x.status === 200; }), '(' + (Date.now() - t1) + ' ms)');

    // Bad data
    r = await call('POST', '/api/review', { token: 'bad-token-0001', round: 1, scores: { voice: 11, content: 5, confidence: 5, pace: 5, eye: 5 } });
    check('score above 10 is refused', r.status === 400);
    r = await call('POST', '/api/review', { token: 'bad-token-0002', round: 1, scores: { voice: 5 } });
    check('missing skills are refused', r.status === 400);
    r = await call('POST', '/api/review', { token: 'x', round: 1, scores: { voice: 5, content: 5, confidence: 5, pace: 5, eye: 5 } });
    check('short device id is refused', r.status === 400);
    r = await call('POST', '/api/review', { token: 'stale-token-001', round: 0, scores: { voice: 5, content: 5, confidence: 5, pace: 5, eye: 5 } });
    check('review for an old round is refused', r.status === 409);

    // A student changes their mind: replaces, does not add
    r = await call('POST', '/api/review', {
      token: 'student-token-0000', round: 1,
      scores: { voice: 10, content: 10, confidence: 10, pace: 10, eye: 10 }, tags: [], good: 'Changed my mind', improve: ''
    });
    check('a student can replace their review', r.status === 200);

    // Host sees a live count and no device ids
    r = await call('GET', '/api/host/results', null, host);
    check('host sees 150 reviews (replace did not add)', r.status === 200 && r.json.reviews.length === STUDENTS, 'got ' + r.json.reviews.length);
    check('host results contain no device ids', !JSON.stringify(r.json).includes('student-token'));
    check('unknown tags were dropped', !JSON.stringify(r.json).includes('not-a-real-tag'));

    // Close and check the numbers
    r = await call('POST', '/api/host/close', {}, host);
    check('host can close voting', r.status === 200 && r.json.session.phase === 'closed');
    r = await call('POST', '/api/review', { token: 'late-token-0001', round: 1, scores: { voice: 5, content: 5, confidence: 5, pace: 5, eye: 5 } });
    check('review after closing is refused', r.status === 409);

    r = await call('GET', '/api/host/results', null, host);
    // Scores: student 0 replaced 1 with 10. Other students cycle 1..10, 15 each.
    // Sum = 15 * 55 - 1 + 10 = 834 over 150 reviews.
    const avg = r.json.reviews.reduce(function (s, x) { return s + x.scores.voice; }, 0) / r.json.reviews.length;
    check('average is correct', Math.abs(avg - 834 / 150) < 1e-9, 'avg ' + avg.toFixed(3));
    const low = r.json.reviews.filter(function (x) { return x.tags.indexOf('Voice too low') >= 0; }).length;
    check('"Voice too low" count is correct', low === 49, 'got ' + low); // 50 students had it, student 0 replaced theirs

    // Next speaker wipes everything
    r = await call('POST', '/api/host/next', {}, host);
    check('next speaker works', r.status === 200 && r.json.session.phase === 'waiting');
    r = await call('GET', '/api/host/results', null, host);
    check('all reviews are deleted', r.json.reviews.length === 0);
    r = await call('GET', '/api/state');
    check('students see waiting again', r.json.phase === 'waiting' && r.json.speaker === '');

    // Second speaker starts at round 2 with an empty box
    r = await call('POST', '/api/host/start', { speaker: 'Second speaker', size: 100 }, host);
    check('second speaker is round 2', r.json.session.round === 2);
    r = await call('GET', '/api/host/results', null, host);
    check('second round starts empty', r.json.reviews.length === 0);
  } finally {
    child.kill();
  }
  console.log(failed ? '\n' + failed + ' check(s) failed' : '\nAll checks passed');
  process.exit(failed ? 1 : 0);
}

main().catch(function (e) { console.error(e); process.exit(1); });
