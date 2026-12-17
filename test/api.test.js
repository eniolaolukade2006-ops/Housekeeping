'use strict';
// Run with: npm test   (uses a throw-away database, never your real one)
const os = require('os'), fs = require('fs'), path = require('path'), assert = require('assert');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hk-test-'));
const { db, hash, seedIfEmpty } = require('../db');
const pw = {};
for (const u of seedIfEmpty()) pw[u.username] = u.password;
// A supervisor who also has cleaning jobs (supported, but nobody is set up this way in seed.json).
{
  const id = db.prepare("INSERT INTO users(name,username,role,password_hash,must_change,does_cleaning) VALUES('Dual Supervisor','dual','supervisor',?,1,1)").run(hash('dual-temp')).lastInsertRowid;
  ['Mop the office', 'Clean the toilet', 'Water the flowers'].forEach((l, i) => db.prepare("INSERT INTO jobs(user_id,frequency,label,sort) VALUES(?,?,?,?)").run(id, 'daily', l, i));
  pw.dual = 'dual-temp';
}
const { app, setNow } = require('../server');
db.prepare("UPDATE users SET created_at='2026-12-01 00:00:00'").run(); // accounts existed before the dates used in the tests below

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

  const sup = await signIn('bimbo', 'bimbo-pass-12345');
  const eni = await signIn('eniola', 'eniola-pass-1234');
  const jul = await signIn('juliana', 'juliana-pass-123');
  const jos = await signIn('joseph', 'joseph-pass-1234');
  const dual = await signIn('dual', 'dual-pass-12345');
  const geo = client(); await geo('POST', '/api/login', { username: 'george', password: pw.george });

  let eniJobs;
  await test('each cleaner sees only their own job lists', async () => {
    eniJobs = (await eni('GET', '/api/jobs')).data.jobs;
    assert.deepStrictEqual([eniJobs.daily.length, eniJobs.weekly.length, eniJobs.monthly.length], [7, 8, 4]);
    const j = (await jos('GET', '/api/jobs')).data.jobs;
    assert.deepStrictEqual([j.daily.length, j.weekly.length, j.monthly.length], [4, 5, 2]);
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
    assert.strictEqual((await eni('GET', '/api/me')).data.my_open_flags, 1);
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
    assert.strictEqual((await eni('GET', '/api/me')).data.my_open_flags, 0);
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
    assert.strictEqual((await eni('GET', '/api/me')).data.my_unread, 1);
    const t = (await eni('GET', '/api/messages')).data.messages;
    assert.strictEqual(t.length, 1); assert.strictEqual(t[0].from_role, 'supervisor');
    assert.strictEqual((await eni('GET', '/api/me')).data.my_unread, 0);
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

  await test('A supervisor who also cleans: own jobs, own record, cannot approve it herself', async () => {
    const me = (await dual('GET', '/api/me')).data.user;
    assert.strictEqual(me.role, 'supervisor'); assert.strictEqual(me.does_cleaning, true);
    const jobs = (await dual('GET', '/api/jobs')).data.jobs;
    const r = await dual('POST', '/api/records', { kind: 'daily', date: '2026-12-16', jobs: [{ job_id: jobs.daily[0].id }, { job_id: jobs.daily[1].id }] });
    assert.strictEqual(r.status, 200);
    const mine = r.data.record;
    assert.strictEqual((await dual('GET', '/api/records?status=pending')).data.records.length, 0, 'her own record is not in her to-check list');
    assert.strictEqual((await dual('GET', '/api/records?mine=1')).data.records.length, 1, 'but it is in their own list');
    assert.strictEqual((await dual('GET', '/api/me')).data.pending, 0);
    assert.strictEqual((await dual('POST', `/api/records/${mine.id}/review`, { action: 'approve' })).status, 403);
    assert.strictEqual((await dual('POST', '/api/flags', { user_id: me.id, job_id: jobs.daily[0].id, note: 'x' })).status, 403, 'cannot flag herself');
    assert.strictEqual((await dual('POST', '/api/appraisals', { user_id: me.id, period: '2026-12', cleanliness: 5, completeness: 5, honesty: 5 })).status, 403, 'cannot appraise herself');
    assert.ok(!(await dual('GET', '/api/cleaners')).data.cleaners.some((c) => c.id === me.id), 'not in her own cleaners list');
    // the real supervisor sees and approves it
    assert.strictEqual((await sup('GET', '/api/records?status=pending')).data.records.length, 1);
    assert.strictEqual((await sup('GET', '/api/cleaners')).data.cleaners.some((c) => c.id === me.id), true);
    assert.strictEqual((await sup('POST', `/api/records/${mine.id}/review`, { action: 'approve' })).data.record.status, 'approved');
  });
  await test('A supervisor who also cleans can supervise the others, and another supervisor can flag, message and appraise them', async () => {
    const me = (await dual('GET', '/api/me')).data.user;
    const juJob = (await jul('GET', '/api/jobs')).data.jobs.daily[0].id;
    const juId = (await dual('GET', '/api/cleaners')).data.cleaners.find((c) => c.username === 'juliana').id;
    assert.strictEqual((await dual('POST', '/api/flags', { user_id: juId, job_id: juJob, note: 'Wipe the sill' })).status, 200);
    assert.strictEqual((await jul('GET', '/api/me')).data.my_open_flags, 1);
    // second supervisor -> Mrs Joseph
    const myJob = (await sup('GET', '/api/jobs?user_id=' + me.id)).data.jobs.daily[2].id;
    assert.strictEqual((await sup('POST', '/api/flags', { user_id: me.id, job_id: myJob, note: 'Hall toilet needs redoing' })).status, 200);
    await sup('POST', '/api/messages', { cleaner_id: me.id, body: 'Please see the flag.' });
    await sup('POST', '/api/appraisals', { user_id: me.id, period: '2026-12', cleanliness: 5, completeness: 4, honesty: 5, comment: 'Good' });
    const meNow = (await dual('GET', '/api/me')).data;
    assert.strictEqual(meNow.my_open_flags, 1); assert.strictEqual(meNow.my_unread, 1);
    assert.strictEqual((await dual('GET', '/api/flags?mine=1')).data.flags.length, 1);
    assert.strictEqual((await dual('GET', '/api/messages?mine=1')).data.messages.length, 1);
    assert.strictEqual((await dual('POST', '/api/messages', { mine: true, body: 'On it.' })).status, 200);
    assert.strictEqual((await dual('GET', '/api/appraisals?mine=1')).data.appraisals.length, 1);
    assert.strictEqual((await dual('GET', '/api/flags')).data.flags.every((f) => f.user_id !== me.id), true, 'her supervisor view hides her own flags');
    assert.strictEqual((await jul('GET', '/api/jobs?user_id=' + me.id)).status, 403, 'a cleaner cannot read another cleaner\'s jobs');
  });
  await test('work not submitted: waiting before the deadline, missed after, weekends skipped, late flagged', async () => {
    const at = (iso) => setNow(() => new Date(iso)); // Lagos is UTC+1, so 11:30Z is 12:30 in Lagos
    at('2026-12-16T09:00:00Z'); // Wed 10:00 Lagos: before the 11:59 deadline
    assert.deepStrictEqual((await sup('GET', '/api/missed?from=2026-12-16&to=2026-12-16')).data.days, []);
    assert.strictEqual((await jul('GET', '/api/me')).data.today.status, 'waiting');
    at('2026-12-16T11:30:00Z'); // Wed 12:30 Lagos: after the deadline
    const wed = (await sup('GET', '/api/missed?from=2026-12-16&to=2026-12-16')).data;
    assert.strictEqual(wed.deadline, '11:59 am');
    const by = Object.fromEntries(wed.days.map((d) => [d.name, d.status]));
    assert.strictEqual(by['Eniola'], 'missed'); assert.strictEqual(by['Ali Juliana'], 'missed'); assert.strictEqual(by['Mrs Joseph'], 'missed');
    assert.strictEqual(by['Dual Supervisor'], 'late', 'a record made on a later day counts as late');
    assert.strictEqual((await jul('GET', '/api/me')).data.today.status, 'missed');
    assert.ok((await sup('GET', '/api/me')).data.missed_today.includes('Ali Juliana'));
    // weekend is not a working day
    at('2026-12-21T11:00:00Z'); // Mon 12:00 Lagos
    assert.deepStrictEqual((await sup('GET', '/api/missed?from=2026-12-19&to=2026-12-20')).data.days, []);
    assert.ok((await sup('GET', '/api/missed?from=2026-12-21&to=2026-12-21')).data.days.length >= 4, 'Monday after the deadline');
    // a record made on time is fine; one made after the deadline is late
    const gId = (await sup('GET', '/api/cleaners')).data.cleaners.find((c) => c.username === 'george').id;
    const juId = (await sup('GET', '/api/cleaners')).data.cleaners.find((c) => c.username === 'juliana').id;
    const ins = db.prepare("INSERT INTO records(user_id,kind,date,shift,created_at) VALUES(?,?,?,?,?)");
    ins.run(gId, 'daily', '2026-12-17', 'Morning', '2026-12-17 08:00:00'); // 09:00 Lagos
    ins.run(juId, 'daily', '2026-12-17', 'Morning', '2026-12-17 12:30:00'); // 13:30 Lagos
    at('2026-12-17T15:00:00Z');
    const thu = Object.fromEntries((await sup('GET', '/api/missed?from=2026-12-17&to=2026-12-17')).data.days.map((d) => [d.name, d.status]));
    assert.strictEqual(thu['George Christopher'], undefined, 'on time');
    assert.strictEqual(thu['Ali Juliana'], 'late');
    assert.strictEqual(thu['Eniola'], 'missed');
    assert.strictEqual((await jul('GET', '/api/me')).data.today.status, 'late');
    assert.strictEqual((await geo('GET', '/api/me')).data.today.status, 'done');
    // each cleaner sees only their own missed days
    const mine = (await jul('GET', '/api/missed?user_id=' + gId)).data.days;
    assert.ok(mine.length > 0 && mine.every((d) => d.user_id === juId));
    // the cleaners overview shows the counts
    const row = (await sup('GET', '/api/cleaners')).data.cleaners.find((c) => c.id === juId);
    assert.ok(row.missed_30 >= 1 && row.today === 'late');
  });
  await test('date filter on records and flags', async () => {
    const gId = (await sup('GET', '/api/cleaners')).data.cleaners.find((c) => c.username === 'george').id;
    const gj = (await geo('GET', '/api/jobs')).data.jobs.daily[0].id;
    for (const date of ['2026-11-01', '2026-11-15', '2026-11-28']) assert.strictEqual((await geo('POST', '/api/records', { kind: 'daily', date, jobs: [{ job_id: gj }] })).status, 200);
    const dates = (r) => r.data.records.map((x) => x.date).sort();
    assert.deepStrictEqual(dates(await sup('GET', `/api/records?user_id=${gId}&from=2026-11-10&to=2026-11-30`)), ['2026-11-15', '2026-11-28']);
    assert.deepStrictEqual(dates(await sup('GET', `/api/records?user_id=${gId}&from=2026-11-20`)).filter((d) => d < '2026-12-01'), ['2026-11-28']);
    assert.deepStrictEqual(dates(await geo('GET', '/api/records?from=2026-11-01&to=2026-11-14')), ['2026-11-01']);
    assert.strictEqual((await sup('GET', `/api/records?user_id=${gId}&from=garbage`)).data.records.length >= 3, true, 'a bad date is ignored');
    await sup('POST', '/api/flags', { user_id: gId, job_id: gj, note: 'Dusty' });
    const today = (await sup('GET', '/api/flags?user_id=' + gId)).data.flags.length;
    assert.strictEqual((await sup('GET', `/api/flags?user_id=${gId}&to=2026-11-30`)).data.flags.length, 0);
    assert.strictEqual((await sup('GET', `/api/flags?user_id=${gId}&from=2026-11-30`)).data.flags.length, today);
    assert.strictEqual((await geo('GET', '/api/flags?from=2026-11-01')).data.flags.length, today);
  });
  await test('supervisor adds a person with a chosen password; they can sign in', async () => {
    assert.strictEqual((await jul('POST', '/api/cleaners', { name: 'New Person', username: 'newbie', password: 'password123' })).status, 403, 'only a supervisor');
    assert.strictEqual((await sup('POST', '/api/cleaners', { name: 'N', username: 'newbie', password: 'password123' })).status, 400, 'name too short');
    assert.strictEqual((await sup('POST', '/api/cleaners', { name: 'New Person', username: 'has space', password: 'password123' })).status, 400, 'bad username');
    assert.strictEqual((await sup('POST', '/api/cleaners', { name: 'New Person', username: 'newbie', password: 'short' })).status, 400, 'short password');
    assert.strictEqual((await sup('POST', '/api/cleaners', { name: 'Copy', username: 'EnIoLa', password: 'password123' })).status, 409, 'username taken (any capitals)');
    const add = await sup('POST', '/api/cleaners', { name: 'New Person', username: 'Newbie', password: 'password123' });
    assert.strictEqual(add.status, 200); assert.strictEqual(add.data.password, undefined, 'a typed password is not sent back');
    const c = client();
    const l = await c('POST', '/api/login', { username: 'newbie', password: 'password123' });
    assert.strictEqual(l.status, 200); assert.strictEqual(l.data.user.must_change, true);
    // blank password: the server makes one
    const gen = await sup('POST', '/api/cleaners', { name: 'Auto Pass', username: 'autopass' });
    assert.ok(gen.data.password && gen.data.password.length >= 8);
    // choose-own-password switched off: signs straight in
    await sup('POST', '/api/cleaners', { name: 'No Force', username: 'noforce', password: 'password123', must_change: false });
    assert.strictEqual((await client()('POST', '/api/login', { username: 'noforce', password: 'password123' })).data.user.must_change, false);
    assert.ok((await sup('GET', '/api/cleaners')).data.cleaners.some((x) => x.username === 'newbie'));
    // new person has no jobs yet; supervisor adds and removes jobs
    const nid = add.data.cleaner.id;
    assert.strictEqual((await sup('POST', '/api/jobs', { user_id: nid, frequency: 'daily', label: 'Mop the lobby' })).status, 200);
    assert.strictEqual((await sup('POST', '/api/jobs', { user_id: nid, frequency: 'daily', label: 'mop the lobby' })).status, 409, 'duplicate job');
    assert.strictEqual((await sup('POST', '/api/jobs', { user_id: nid, frequency: 'yearly', label: 'Paint walls' })).status, 400);
    assert.strictEqual((await jul('POST', '/api/jobs', { user_id: nid, frequency: 'daily', label: 'Sneaky' })).status, 403);
    const j2 = await sup('POST', '/api/jobs', { user_id: nid, frequency: 'weekly', label: 'Wash windows' });
    const mine = (await sup('GET', '/api/jobs?user_id=' + nid)).data.jobs;
    assert.deepStrictEqual([mine.daily.length, mine.weekly.length], [1, 1]);
    assert.strictEqual((await sup('POST', `/api/jobs/${j2.data.job.id}/remove`)).status, 200);
    assert.strictEqual((await sup('GET', '/api/jobs?user_id=' + nid)).data.jobs.weekly.length, 0);
    assert.strictEqual((await jul('POST', `/api/jobs/${j2.data.job.id}/remove`)).status, 403);
  });
  await test('supervisor sets a chosen password, and can remove someone from the list', async () => {
    const nid = (await sup('GET', '/api/cleaners')).data.cleaners.find((x) => x.username === 'newbie').id;
    const old = client(); await old('POST', '/api/login', { username: 'newbie', password: 'password123' });
    assert.strictEqual((await sup('POST', `/api/cleaners/${nid}/set-password`, { password: 'short' })).status, 400);
    assert.strictEqual((await jul('POST', `/api/cleaners/${nid}/set-password`, { password: 'password456' })).status, 403);
    assert.strictEqual((await sup('POST', `/api/cleaners/${nid}/set-password`, { password: 'password456', must_change: false })).status, 200);
    assert.strictEqual((await old('GET', '/api/me')).status, 401, 'old session ended');
    assert.strictEqual((await anon('POST', '/api/login', { username: 'newbie', password: 'password123' })).status, 401, 'old password no longer works');
    assert.strictEqual((await client()('POST', '/api/login', { username: 'newbie', password: 'password456' })).data.user.must_change, false);
    const supId = (await sup('GET', '/api/me')).data.user.id;
    assert.strictEqual((await sup('POST', `/api/cleaners/${supId}/remove`)).status, 404, 'cannot remove yourself');
    assert.strictEqual((await sup('POST', `/api/cleaners/${nid}/remove`)).status, 200);
    assert.strictEqual((await anon('POST', '/api/login', { username: 'newbie', password: 'password456' })).status, 401, 'removed person cannot sign in');
    assert.ok(!(await sup('GET', '/api/cleaners')).data.cleaners.some((x) => x.id === nid));
  });
  await test('sign out ends the session', async () => {
    await jos('POST', '/api/logout');
    assert.strictEqual((await jos('GET', '/api/me')).status, 401);
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  server.close();
  process.exit(failed ? 1 : 0);
});
