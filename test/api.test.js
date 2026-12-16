'use strict';
// Run with: npm test   (uses a throw-away database, never your real one)
const os = require('os'), fs = require('fs'), path = require('path'), assert = require('assert');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hk-test-'));
const { seedIfEmpty } = require('../db');
const pw = {};
for (const u of seedIfEmpty()) pw[u.username] = u.password;
const { app } = require('../server');

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log('PASS - ' + name); }
  catch (e) { failed++; console.log('FAIL - ' + name + '\n   ' + (e.message || e)); }
}

const server = app.listen(0, async () => {
  const base = 'http://127.0.0.1:' + server.address().port;
  function client() {
    let cookie = '';
    return async (method, url, body, opts = {}) => {
      const headers = { 'Content-Type': 'application/json' };
      if (!opts.noCsrf) headers['X-Requested-With'] = 'housekeeping';
      if (cookie) headers.Cookie = cookie;
      const r = await fetch(base + url, { method, headers, body: body ? JSON.stringify(body) : undefined });
      const sc = r.headers.get('set-cookie');
      if (sc) cookie = sc.split(';')[0].startsWith('hk_session=;') ? '' : sc.split(';')[0];
      let data = {}; try { data = await r.json(); } catch (e) {}
      return { status: r.status, data };
    };
  }
  async function signIn(username, newPw) {
    const c = client();
    const r = await c('POST', '/api/login', { username, password: pw[username] });
    assert.strictEqual(r.status, 200, 'login ' + username);
    assert.strictEqual(r.data.user.must_change, true);
    const p = await c('POST', '/api/password', { current: pw[username], next: newPw });
    assert.strictEqual(p.status, 200, 'password change ' + JSON.stringify(p.data));
    pw[username] = newPw;
    return c;
  }
  const anon = client();

  await test('wrong password and unknown user are rejected', async () => {
    assert.strictEqual((await anon('POST', '/api/login', { username: 'eniola', password: 'nope' })).status, 401);
    assert.strictEqual((await anon('POST', '/api/login', { username: 'ghost', password: 'nope' })).status, 401);
  });
  await test('posts without the site header are blocked', async () => {
    const r = await anon('POST', '/api/login', { username: 'eniola', password: pw.eniola }, { noCsrf: true });
    assert.strictEqual(r.status, 403);
  });
  await test('must change temporary password before anything else', async () => {
    const c = client();
    await c('POST', '/api/login', { username: 'george', password: pw.george });
    assert.strictEqual((await c('GET', '/api/jobs')).status, 403);
    assert.strictEqual((await c('POST', '/api/password', { current: pw.george, next: 'short' })).status, 400);
    assert.strictEqual((await c('POST', '/api/password', { current: 'wrong-wrong', next: 'longenough1' })).status, 400);
    assert.strictEqual((await c('POST', '/api/password', { current: pw.george, next: 'george-new-pass' })).status, 200);
    pw.george = 'george-new-pass';
    assert.strictEqual((await c('GET', '/api/jobs')).status, 200);
    const again = await anon('POST', '/api/login', { username: 'george', password: 'old-temp' });
    assert.strictEqual(again.status, 401);
  });

  const sup = await signIn('supervisor', 'supervisor-pass-1');
  const eni = await signIn('eniola', 'eniola-pass-1234');
  const jul = await signIn('juliana', 'juliana-pass-123');
  const jos = await signIn('joseph', 'joseph-pass-1234');
  const geo = client(); await geo('POST', '/api/login', { username: 'george', password: pw.george });

  let eniJobs;
  await test('each cleaner sees only their own job lists', async () => {
    eniJobs = (await eni('GET', '/api/jobs')).data.jobs;
    assert.deepStrictEqual([eniJobs.daily.length, eniJobs.weekly.length, eniJobs.monthly.length], [7, 8, 4]);
    const j = (await jos('GET', '/api/jobs')).data.jobs;
    assert.deepStrictEqual([j.daily.length, j.weekly.length, j.monthly.length], [4, 0, 0]);
    const g = (await geo('GET', '/api/jobs')).data.jobs;
    assert.deepStrictEqual([g.daily.length, g.weekly.length, g.monthly.length], [8, 5, 3]);
    const ju = (await jul('GET', '/api/jobs')).data.jobs;
    assert.deepStrictEqual([ju.daily.length, ju.weekly.length, ju.monthly.length], [10, 4, 2]);
  });

  let rec;
  await test('cleaner submits a record; bad submissions are refused', async () => {
    const d = eniJobs.daily;
    assert.strictEqual((await eni('POST', '/api/records', { kind: 'daily', date: '2026-12-15', jobs: [] })).status, 400);
    assert.strictEqual((await eni('POST', '/api/records', { kind: 'daily', date: 'bad', jobs: [{ job_id: d[0].id }] })).status, 400);
    assert.strictEqual((await eni('POST', '/api/records', { kind: 'daily', date: '2026-12-15', jobs: [{ job_id: eniJobs.weekly[0].id }] })).status, 400, 'weekly job in daily record');
    const other = (await jul('GET', '/api/jobs')).data.jobs.daily[0].id;
    assert.strictEqual((await eni('POST', '/api/records', { kind: 'daily', date: '2026-12-15', jobs: [{ job_id: other }] })).status, 400, "someone else's job");
    const r = await eni('POST', '/api/records', { kind: 'daily', date: '2026-12-15', shift: 'Morning', jobs: [{ job_id: d[0].id, note: 'Done' }, { job_id: d[1].id }], challenges: '' });
    assert.strictEqual(r.status, 200);
    rec = r.data.record;
    assert.strictEqual(rec.status, 'pending');
    assert.strictEqual(rec.jobs.length, 2);
  });
  await test('cleaners cannot see each other, or use supervisor tools', async () => {
    assert.strictEqual((await jul('GET', '/api/records')).data.records.length, 0);
    assert.strictEqual((await jul('GET', '/api/cleaners')).status, 403);
    assert.strictEqual((await jul('POST', '/api/flags', { user_id: 1, job_id: 1, note: 'x' })).status, 403);
    assert.strictEqual((await jul('POST', `/api/records/${rec.id}/review`, { action: 'approve' })).status, 403);
    assert.strictEqual((await anon('GET', '/api/records')).status, 401);
  });

  let flagId, eniId;
  await test('supervisor flags a job as not done properly; cleaner sees the sign', async () => {
    const pend = (await sup('GET', '/api/records?status=pending')).data.records;
    assert.strictEqual(pend.length, 1);
    eniId = pend[0].user_id;
    const job = rec.jobs[0].job_id;
    assert.strictEqual((await sup('POST', '/api/flags', { user_id: eniId, job_id: job, note: '' })).status, 400);
    assert.strictEqual((await sup('POST', '/api/flags', { user_id: eniId, job_id: (await jul('GET', '/api/jobs')).data.jobs.daily[0].id, note: 'x' })).status, 404, 'job of another cleaner');
    const f = await sup('POST', '/api/flags', { user_id: eniId, job_id: job, note: 'Corners still dusty' });
    assert.strictEqual(f.status, 200); flagId = f.data.flag.id;
    const jobs = (await eni('GET', '/api/jobs')).data.jobs.daily;
    assert.strictEqual(jobs.find((j) => j.id === job).flag.note, 'Corners still dusty');
    assert.strictEqual((await eni('GET', '/api/me')).data.open_flags, 1);
    // flagging the same job again updates rather than duplicates
    await sup('POST', '/api/flags', { user_id: eniId, job_id: job, note: 'Still dusty' });
    assert.strictEqual((await sup('GET', '/api/flags?user_id=' + eniId)).data.flags.length, 1);
  });
  await test('flag lifecycle: open -> fixed (cleaner) -> resolved/reopened (supervisor)', async () => {
    assert.strictEqual((await jul('POST', `/api/flags/${flagId}/fixed`, {})).status, 404, "other cleaner's flag");
    assert.strictEqual((await eni('POST', `/api/flags/${flagId}/fixed`, { note: 'Redone' })).data.flag.status, 'fixed');
    assert.strictEqual((await eni('POST', `/api/flags/${flagId}/fixed`, {})).status, 400);
    assert.strictEqual((await sup('POST', `/api/flags/${flagId}/reopen`, { note: 'Not yet' })).data.flag.status, 'open');
    await eni('POST', `/api/flags/${flagId}/fixed`, { note: 'Redone again' });
    assert.strictEqual((await sup('POST', `/api/flags/${flagId}/resolve`)).data.flag.status, 'resolved');
    assert.strictEqual((await eni('GET', '/api/me')).data.open_flags, 0);
  });
  await test('return needs remarks; cleaner corrects and resubmits; supervisor approves', async () => {
    assert.strictEqual((await sup('POST', `/api/records/${rec.id}/review`, { action: 'return', remarks: '' })).status, 400);
    const ret = await sup('POST', `/api/records/${rec.id}/review`, { action: 'return', remarks: 'Add the reception' });
    assert.strictEqual(ret.data.record.status, 'returned');
    assert.strictEqual((await eni('PUT', `/api/records/${rec.id}`, { date: '2026-12-15', jobs: [{ job_id: eniJobs.daily[2].id }] })).status, 200);
    const mine = (await eni('GET', '/api/records')).data.records[0];
    assert.strictEqual(mine.status, 'pending'); assert.strictEqual(mine.earlier_remarks, 'Add the reception'); assert.strictEqual(mine.resubmitted, true);
    assert.strictEqual((await eni('PUT', `/api/records/${rec.id}`, { date: '2026-12-15', jobs: [{ job_id: eniJobs.daily[2].id }] })).status, 400, 'only returned records can be edited');
    assert.strictEqual((await sup('POST', `/api/records/${rec.id}/review`, { action: 'approve' })).data.record.status, 'approved');
    assert.strictEqual((await sup('POST', `/api/records/${rec.id}/review`, { action: 'approve' })).status, 400);
  });
  await test('messages: supervisor to cleaner and back, with unread counts', async () => {
    assert.strictEqual((await sup('POST', '/api/messages', { cleaner_id: eniId, body: '' })).status, 400);
    await sup('POST', '/api/messages', { cleaner_id: eniId, body: 'Please redo the reception floor.' });
    assert.strictEqual((await eni('GET', '/api/me')).data.unread, 1);
    const t = (await eni('GET', '/api/messages')).data.messages;
    assert.strictEqual(t.length, 1); assert.strictEqual(t[0].from_role, 'supervisor');
    assert.strictEqual((await eni('GET', '/api/me')).data.unread, 0);
    await eni('POST', '/api/messages', { body: 'Okay, I will do it now.' });
    const list = (await sup('GET', '/api/cleaners')).data.cleaners;
    assert.strictEqual(list.find((c) => c.id === eniId).unread, 1);
    assert.strictEqual((await jul('GET', '/api/messages')).data.messages.length, 0, "other cleaner can't see the thread");
  });
  await test('appraisals: supervisor gives, only that cleaner sees', async () => {
    const base = { user_id: eniId, period: '2026-12', cleanliness: 4, completeness: 5, honesty: 5, comment: 'Good month' };
    assert.strictEqual((await sup('POST', '/api/appraisals', { ...base, cleanliness: 6 })).status, 400);
    assert.strictEqual((await sup('POST', '/api/appraisals', { ...base, period: '12-2026' })).status, 400);
    assert.strictEqual((await eni('POST', '/api/appraisals', base)).status, 403);
    assert.strictEqual((await sup('POST', '/api/appraisals', base)).status, 200);
    assert.strictEqual((await eni('GET', '/api/appraisals')).data.appraisals.length, 1);
    assert.strictEqual((await jul('GET', '/api/appraisals')).data.appraisals.length, 0);
    assert.strictEqual((await sup('GET', '/api/cleaners')).data.cleaners.find((c) => c.id === eniId).last_rating, 4.7);
  });
  await test('supervisor can reset a cleaner password; old login stops working', async () => {
    const r = await sup('POST', `/api/cleaners/${eniId}/reset-password`);
    assert.strictEqual(r.status, 200);
    assert.strictEqual((await eni('GET', '/api/me')).status, 401, 'old session ended');
    assert.strictEqual((await anon('POST', '/api/login', { username: 'eniola', password: 'eniola-pass-1234' })).status, 401);
    const c = client();
    const l = await c('POST', '/api/login', { username: 'eniola', password: r.data.temp_password });
    assert.strictEqual(l.data.user.must_change, true);
  });
  await test('too many wrong passwords are slowed down', async () => {
    let last;
    for (let i = 0; i < 9; i++) last = await anon('POST', '/api/login', { username: 'mallory', password: 'x' + i });
    assert.strictEqual(last.status, 429);
  });
  await test('sign out ends the session', async () => {
    await jos('POST', '/api/logout');
    assert.strictEqual((await jos('GET', '/api/me')).status, 401);
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  server.close();
  process.exit(failed ? 1 : 0);
});
