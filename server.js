'use strict';
const express = require('express');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const { db, hash, verify, tempPassword, seedIfEmpty, DUMMY, dataDir } = require('./db');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '100kb' }));

app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
    'Content-Security-Policy':
      "default-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; frame-ancestors 'none'",
  });
  next();
});

/* ---------- Lagos time and "work not submitted" rules ---------- */
// Daily work must be submitted by this time (Lagos time, 24-hour HH:MM). Change with DAILY_DEADLINE.
const DEADLINE = process.env.DAILY_DEADLINE || '11:59';
const [DH, DM] = DEADLINE.split(':').map(Number);
const DEADLINE_MIN = DH * 60 + DM;
const deadlineLabel = `${((DH + 11) % 12) + 1}:${String(DM).padStart(2, '0')} ${DH < 12 ? 'am' : 'pm'}`;
// Days when daily work is expected. 0=Sunday ... 6=Saturday. Change with WORK_DAYS, e.g. WORK_DAYS=1,2,3,4,5,6
const WORK_DAYS = new Set((process.env.WORK_DAYS || '1,2,3,4,5').split(',').map(Number));
let nowFn = () => (process.env.FAKE_NOW ? new Date(process.env.FAKE_NOW) : new Date()); // FAKE_NOW is for testing only
const lagosFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
function lagos(d) {
  const p = Object.fromEntries(lagosFmt.formatToParts(d).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, min: Number(p.hour) * 60 + Number(p.minute) };
}
const fromDb = (s) => new Date(String(s).replace(' ', 'T') + 'Z');
const dow = (ymd) => new Date(ymd + 'T12:00:00Z').getUTCDay();
function addDays(ymd, n) { const d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
const dateParam = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
const afterDeadline = (createdAt, day) => { const c = lagos(fromDb(createdAt)); return c.date > day || (c.date === day && c.min > DEADLINE_MIN); };
const hasDailyJobs = (id) => !!db.prepare("SELECT 1 FROM jobs WHERE user_id=? AND frequency='daily' AND active=1 LIMIT 1").get(id);

// Days when this person did not submit their daily work on time: 'missed' (nothing submitted) or 'late' (submitted after the deadline).
function dayProblems(u, from, to) {
  if (!hasDailyJobs(u.id)) return [];
  const now = lagos(nowFn());
  const later = (a, b) => (a > b ? a : b), earlier = (a, b) => (a < b ? a : b);
  let end = earlier(to || now.date, now.date);
  let start = later(from || addDays(now.date, -30), lagos(fromDb(u.created_at)).date);
  if (start < addDays(end, -120)) start = addDays(end, -120);
  if (start > end) return [];
  const first = new Map(db.prepare("SELECT date, MIN(created_at) AS f FROM records WHERE user_id=? AND kind='daily' AND date BETWEEN ? AND ? GROUP BY date").all(u.id, start, end).map((r) => [r.date, r.f]));
  const out = [];
  for (let d = start; d <= end; d = addDays(d, 1)) {
    if (!WORK_DAYS.has(dow(d))) continue;
    if (d === now.date && now.min <= DEADLINE_MIN) continue; // still time to submit today
    const f = first.get(d);
    if (!f) out.push({ date: d, status: 'missed' });
    else if (afterDeadline(f, d)) out.push({ date: d, status: 'late' });
  }
  return out;
}
function todayStatus(u) {
  if (!u.does_cleaning || !hasDailyJobs(u.id)) return null;
  const now = lagos(nowFn());
  if (!WORK_DAYS.has(dow(now.date))) return { date: now.date, status: 'off' };
  const f = db.prepare("SELECT MIN(created_at) AS f FROM records WHERE user_id=? AND kind='daily' AND date=?").get(u.id, now.date).f;
  if (f) return { date: now.date, status: afterDeadline(f, now.date) ? 'late' : 'done' };
  return { date: now.date, status: now.min > DEADLINE_MIN ? 'missed' : 'waiting' };
}

/* ---------- helpers ---------- */
const SESSION_DAYS = 14;
const COOKIE = 'hk_session';
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
const KINDS = ['daily', 'weekly', 'monthly'];
const SHIFTS = ['Morning', 'Afternoon', 'Night'];
const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });
const wrap = (fn) => (req, res) => {
  try { fn(req, res); } catch (e) { console.error(e); bad(res, 'Something went wrong. Please try again.', 500); }
};

function startSession(res, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').run(sha(token), userId, Date.now() + SESSION_DAYS * 864e5);
  res.setHeader('Set-Cookie',
    `${COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS * 86400}${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`);
}
function clearCookie(res) {
  res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
}

app.use((req, res, next) => {
  req.user = null;
  const m = new RegExp('(?:^|; )' + COOKIE + '=([a-f0-9]{64})').exec(req.headers.cookie || '');
  if (m) {
    const th = sha(m[1]);
    const u = db.prepare(`SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id
                          WHERE s.token_hash=? AND s.expires_at>? AND u.active=1`).get(th, Date.now());
    if (u) { req.user = u; req.tokenHash = th; }
  }
  next();
});

// Browsers send this custom header only from our own pages, which blocks cross-site form posts.
app.use('/api', (req, res, next) => {
  if (req.method !== 'GET' && req.get('X-Requested-With') !== 'housekeeping') return bad(res, 'Blocked request.', 403);
  next();
});

const needUser = (req, res, next) => {
  if (!req.user) return bad(res, 'Please sign in.', 401);
  if (req.user.must_change && !['/api/password', '/api/logout', '/api/me'].includes(req.path)) return bad(res, 'Please set a new password first.', 403);
  next();
};
const needRole = (role) => (req, res, next) => (req.user.role === role ? next() : bad(res, 'Not allowed.', 403));
const needCleaning = (req, res, next) => (req.user.does_cleaning ? next() : bad(res, 'You do not have cleaning jobs.', 403));
const cleaner = [needUser, needCleaning]; // anyone with their own cleaning jobs (cleaners, and a supervisor who also cleans)
const mineOf = (req) => req.user.role === 'cleaner' || req.query.mine === '1' || (req.body && req.body.mine === true);
const supervisor = [needUser, needRole('supervisor')];

const publicUser = (u) => ({ id: u.id, name: u.name, username: u.username, role: u.role, does_cleaning: !!u.does_cleaning, must_change: !!u.must_change });

/* ---------- sign in ---------- */
const attempts = new Map();
const tooMany = (key) => {
  const now = Date.now();
  const a = (attempts.get(key) || []).filter((t) => now - t < 15 * 60e3);
  attempts.set(key, a);
  return a.length >= 8;
};

app.post('/api/login', wrap((req, res) => {
  const username = str(req.body.username, 60).toLowerCase();
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  const key = req.ip + '|' + username;
  if (tooMany(key)) return bad(res, 'Too many tries. Please wait 15 minutes and try again.', 429);
  const u = db.prepare('SELECT * FROM users WHERE username=? AND active=1').get(username);
  const ok = verify(password, u ? u.password_hash : DUMMY) && !!u;
  if (!ok) {
    attempts.get(key).push(Date.now());
    return bad(res, 'Wrong username or password.', 401);
  }
  attempts.delete(key);
  startSession(res, u.id);
  res.json({ user: publicUser(u) });
}));

app.post('/api/logout', wrap((req, res) => {
  if (req.tokenHash) db.prepare('DELETE FROM sessions WHERE token_hash=?').run(req.tokenHash);
  clearCookie(res);
  res.json({ ok: true });
}));

app.get('/api/me', wrap((req, res) => {
  if (!req.user) return bad(res, 'Please sign in.', 401);
  const u = req.user;
  const out = { user: publicUser(u) };
  out.deadline = deadlineLabel;
  if (u.does_cleaning) {
    out.today = todayStatus(u);
    out.my_unread = db.prepare('SELECT COUNT(*) n FROM messages WHERE cleaner_id=? AND from_user!=? AND read_at IS NULL').get(u.id, u.id).n;
    out.my_open_flags = db.prepare("SELECT COUNT(*) n FROM flags WHERE user_id=? AND status='open'").get(u.id).n;
  }
  if (u.role === 'supervisor') {
    out.pending = db.prepare("SELECT COUNT(*) n FROM records WHERE status='pending' AND user_id!=?").get(u.id).n;
    out.unread = db.prepare('SELECT COUNT(*) n FROM messages WHERE from_user=cleaner_id AND cleaner_id!=? AND read_at IS NULL').get(u.id).n;
    out.missed_today = db.prepare('SELECT * FROM users WHERE does_cleaning=1 AND active=1 AND id!=? ORDER BY id').all(u.id)
      .filter((c) => { const t = todayStatus(c); return t && t.status === 'missed'; }).map((c) => c.name);
  }
  res.json(out);
}));

app.post('/api/password', needUser, wrap((req, res) => {
  const cur = typeof req.body.current === 'string' ? req.body.current : '';
  const next = typeof req.body.next === 'string' ? req.body.next : '';
  if (!verify(cur, req.user.password_hash)) return bad(res, 'Your current password is not right.');
  if (next.length < 8) return bad(res, 'The new password must be at least 8 characters.');
  if (next === cur) return bad(res, 'Choose a different password from the old one.');
  db.prepare('UPDATE users SET password_hash=?, must_change=0 WHERE id=?').run(hash(next), req.user.id);
  db.prepare('DELETE FROM sessions WHERE user_id=? AND token_hash!=?').run(req.user.id, req.tokenHash);
  res.json({ ok: true });
}));

/* ---------- jobs ---------- */
function flagByJob(userId) {
  const map = new Map();
  for (const f of db.prepare("SELECT * FROM flags WHERE user_id=? AND status IN ('open','fixed')").all(userId)) map.set(f.job_id, f);
  return map;
}
function jobsFor(userId) {
  const flags = flagByJob(userId);
  const out = { daily: [], weekly: [], monthly: [] };
  for (const j of db.prepare('SELECT * FROM jobs WHERE user_id=? AND active=1 ORDER BY sort,id').all(userId)) {
    const f = flags.get(j.id);
    out[j.frequency].push({ id: j.id, label: j.label, flag: f ? { id: f.id, note: f.note, status: f.status, cleaner_note: f.cleaner_note } : null });
  }
  return out;
}

app.get('/api/jobs', needUser, wrap((req, res) => {
  const target = req.query.user_id ? Number(req.query.user_id) : req.user.id;
  if (target !== req.user.id && req.user.role !== 'supervisor') return bad(res, 'Not allowed.', 403);
  if (!db.prepare('SELECT 1 FROM users WHERE id=? AND does_cleaning=1').get(target)) return bad(res, 'Cleaner not found.', 404);
  res.json({ jobs: jobsFor(target) });
}));

/* ---------- supervisor: manage jobs ---------- */
app.post('/api/jobs', ...supervisor, wrap((req, res) => {
  const userId = Number(req.body.user_id), freq = req.body.frequency, label = str(req.body.label, 120);
  if (!KINDS.includes(freq)) return bad(res, 'Choose daily, weekly or monthly.');
  if (label.length < 2) return bad(res, 'Write the job first.');
  if (!db.prepare('SELECT 1 FROM users WHERE id=? AND does_cleaning=1 AND active=1').get(userId)) return bad(res, 'Cleaner not found.', 404);
  if (db.prepare('SELECT 1 FROM jobs WHERE user_id=? AND frequency=? AND active=1 AND lower(label)=lower(?)').get(userId, freq, label)) return bad(res, 'That job is already on the list.', 409);
  const sort = db.prepare('SELECT COALESCE(MAX(sort),-1)+1 AS n FROM jobs WHERE user_id=? AND frequency=?').get(userId, freq).n;
  const id = db.prepare('INSERT INTO jobs(user_id,frequency,label,sort) VALUES(?,?,?,?)').run(userId, freq, label, sort).lastInsertRowid;
  res.json({ job: { id, label, frequency: freq } });
}));
app.post('/api/jobs/:id/remove', ...supervisor, wrap((req, res) => {
  // The job disappears from the list, but old records keep its name.
  const r = db.prepare('UPDATE jobs SET active=0 WHERE id=? AND active=1').run(Number(req.params.id));
  if (!r.changes) return bad(res, 'Job not found.', 404);
  res.json({ ok: true });
}));

/* ---------- records ---------- */
function readRecordBody(req, userId, kind) {
  const date = str(req.body.date, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) return { error: 'Choose a valid date.' };
  const challenges = str(req.body.challenges, 2000);
  const shift = kind === 'daily' ? (SHIFTS.includes(req.body.shift) ? req.body.shift : 'Morning') : kind === 'weekly' ? 'Weekly' : 'Monthly';
  const items = Array.isArray(req.body.jobs) ? req.body.jobs.slice(0, 60) : [];
  const jobs = [];
  const seen = new Set();
  for (const it of items) {
    const id = Number(it && it.job_id);
    if (seen.has(id)) continue;
    const j = db.prepare('SELECT * FROM jobs WHERE id=? AND user_id=? AND frequency=? AND active=1').get(id, userId, kind);
    if (!j) return { error: 'One of the jobs does not belong to you.' };
    seen.add(id);
    jobs.push({ job_id: j.id, label: j.label, note: str(it.note, 500) });
  }
  if (!jobs.length && !challenges) return { error: 'Tick at least one job or describe a challenge.' };
  return { date, challenges, shift, jobs };
}

function loadRecords(where, params, order = 'r.id DESC', limit = 200) {
  const rows = db.prepare(`SELECT r.*, u.name AS cleaner_name FROM records r JOIN users u ON u.id=r.user_id
                           ${where} ORDER BY ${order} LIMIT ${limit}`).all(...params);
  if (!rows.length) return [];
  const byId = new Map(rows.map((r) => [r.id, { ...r, resubmitted: !!r.resubmitted, jobs: [] }]));
  const ids = rows.map((r) => r.id);
  const rj = db.prepare(`SELECT * FROM record_jobs WHERE record_id IN (${ids.map(() => '?').join(',')}) ORDER BY id`).all(...ids);
  const flagMaps = new Map();
  for (const x of rj) {
    const rec = byId.get(x.record_id);
    if (!flagMaps.has(rec.user_id)) flagMaps.set(rec.user_id, flagByJob(rec.user_id));
    const f = flagMaps.get(rec.user_id).get(x.job_id);
    rec.jobs.push({ job_id: x.job_id, label: x.label, note: x.note, flag: f ? { id: f.id, note: f.note, status: f.status } : null });
  }
  return rows.map((r) => byId.get(r.id));
}

app.post('/api/records', ...cleaner, wrap((req, res) => {
  const kind = req.body.kind;
  if (!KINDS.includes(kind)) return bad(res, 'Unknown record type.');
  const b = readRecordBody(req, req.user.id, kind);
  if (b.error) return bad(res, b.error);
  const id = db.transaction(() => {
    const rid = db.prepare('INSERT INTO records(user_id,kind,date,shift,challenges) VALUES(?,?,?,?,?)').run(req.user.id, kind, b.date, b.shift, b.challenges).lastInsertRowid;
    const ins = db.prepare('INSERT INTO record_jobs(record_id,job_id,label,note) VALUES(?,?,?,?)');
    for (const j of b.jobs) ins.run(rid, j.job_id, j.label, j.note);
    return rid;
  })();
  res.json({ record: loadRecords('WHERE r.id=?', [id])[0] });
}));

app.put('/api/records/:id', ...cleaner, wrap((req, res) => {
  const r = db.prepare('SELECT * FROM records WHERE id=? AND user_id=?').get(Number(req.params.id), req.user.id);
  if (!r) return bad(res, 'Record not found.', 404);
  if (r.status !== 'returned') return bad(res, 'Only a returned record can be corrected.');
  const b = readRecordBody(req, req.user.id, r.kind);
  if (b.error) return bad(res, b.error);
  db.transaction(() => {
    db.prepare(`UPDATE records SET date=?,shift=?,challenges=?,status='pending',earlier_remarks=?,remarks='',resubmitted=1,updated_at=datetime('now') WHERE id=?`)
      .run(b.date, b.shift, b.challenges, r.remarks || r.earlier_remarks, r.id);
    db.prepare('DELETE FROM record_jobs WHERE record_id=?').run(r.id);
    const ins = db.prepare('INSERT INTO record_jobs(record_id,job_id,label,note) VALUES(?,?,?,?)');
    for (const j of b.jobs) ins.run(r.id, j.job_id, j.label, j.note);
  })();
  res.json({ record: loadRecords('WHERE r.id=?', [r.id])[0] });
}));

app.get('/api/records', needUser, wrap((req, res) => {
  const status = ['pending', 'approved', 'returned'].includes(req.query.status) ? req.query.status : null;
  const from = dateParam(req.query.from), to = dateParam(req.query.to);
  const conds = [], params = [];
  if (mineOf(req)) { conds.push('r.user_id=?'); params.push(req.user.id); }
  else {
    conds.push('r.user_id!=?'); params.push(req.user.id); // a supervisor never reviews their own work
    if (req.query.user_id) { conds.push('r.user_id=?'); params.push(Number(req.query.user_id)); }
  }
  if (status) { conds.push('r.status=?'); params.push(status); }
  if (from) { conds.push('r.date>=?'); params.push(from); }
  if (to) { conds.push('r.date<=?'); params.push(to); }
  res.json({ records: loadRecords('WHERE ' + conds.join(' AND '), params, !mineOf(req) && status === 'pending' ? 'r.id ASC' : 'r.id DESC') });
}));

app.post('/api/records/:id/review', ...supervisor, wrap((req, res) => {
  const r = db.prepare('SELECT * FROM records WHERE id=?').get(Number(req.params.id));
  if (!r) return bad(res, 'Record not found.', 404);
  if (r.user_id === req.user.id) return bad(res, 'You cannot approve your own work. Another supervisor must check it.', 403);
  if (r.status !== 'pending') return bad(res, 'This record has already been reviewed.');
  const action = req.body.action;
  const remarks = str(req.body.remarks, 2000);
  if (!['approve', 'return'].includes(action)) return bad(res, 'Choose approve or return.');
  if (action === 'return' && !remarks) return bad(res, 'Write what the cleaner should correct before returning the record.');
  db.prepare("UPDATE records SET status=?, remarks=?, updated_at=datetime('now') WHERE id=?").run(action === 'approve' ? 'approved' : 'returned', remarks, r.id);
  res.json({ record: loadRecords('WHERE r.id=?', [r.id])[0] });
}));

/* ---------- "not done properly" flags ---------- */
const flagRow = (f) => f && ({ id: f.id, user_id: f.user_id, cleaner_name: f.cleaner_name, job_id: f.job_id, label: f.label, note: f.note, status: f.status, cleaner_note: f.cleaner_note, created_at: f.created_at, updated_at: f.updated_at });
const loadFlag = (id) => flagRow(db.prepare('SELECT f.*, u.name AS cleaner_name FROM flags f JOIN users u ON u.id=f.user_id WHERE f.id=?').get(id));

app.post('/api/flags', ...supervisor, wrap((req, res) => {
  const userId = Number(req.body.user_id), jobId = Number(req.body.job_id);
  const note = str(req.body.note, 1000);
  if (!note) return bad(res, 'Tell the cleaner what was not done properly.');
  if (userId === req.user.id) return bad(res, 'You cannot flag your own work.', 403);
  const job = db.prepare("SELECT j.* FROM jobs j JOIN users u ON u.id=j.user_id WHERE j.id=? AND j.user_id=? AND u.does_cleaning=1").get(jobId, userId);
  if (!job) return bad(res, 'That job does not belong to this cleaner.', 404);
  const existing = db.prepare("SELECT * FROM flags WHERE user_id=? AND job_id=? AND status IN ('open','fixed')").get(userId, jobId);
  let id;
  if (existing) {
    db.prepare("UPDATE flags SET note=?, status='open', cleaner_note='', updated_at=datetime('now') WHERE id=?").run(note, existing.id);
    id = existing.id;
  } else {
    id = db.prepare('INSERT INTO flags(user_id,job_id,label,note,created_by) VALUES(?,?,?,?,?)').run(userId, jobId, job.label, note, req.user.id).lastInsertRowid;
  }
  res.json({ flag: loadFlag(id) });
}));

app.get('/api/flags', needUser, wrap((req, res) => {
  const order = "CASE f.status WHEN 'open' THEN 0 WHEN 'fixed' THEN 1 ELSE 2 END, f.id DESC";
  const base = 'SELECT f.*, u.name AS cleaner_name FROM flags f JOIN users u ON u.id=f.user_id';
  const conds = [], params = [];
  if (mineOf(req)) { conds.push('f.user_id=?'); params.push(req.user.id); }
  else {
    conds.push('f.user_id!=?'); params.push(req.user.id);
    if (req.query.user_id) { conds.push('f.user_id=?'); params.push(Number(req.query.user_id)); }
  }
  const ffrom = dateParam(req.query.from), fto = dateParam(req.query.to);
  if (ffrom) { conds.push("date(f.created_at,'+1 hour')>=?"); params.push(ffrom); }
  if (fto) { conds.push("date(f.created_at,'+1 hour')<=?"); params.push(fto); }
  if (['open', 'fixed', 'resolved'].includes(req.query.status)) { conds.push('f.status=?'); params.push(req.query.status); }
  res.json({ flags: db.prepare(`${base} ${conds.length ? 'WHERE ' + conds.join(' AND ') : ''} ORDER BY ${order} LIMIT 200`).all(...params).map(flagRow) });
}));

app.post('/api/flags/:id/fixed', ...cleaner, wrap((req, res) => {
  const f = db.prepare('SELECT * FROM flags WHERE id=? AND user_id=?').get(Number(req.params.id), req.user.id);
  if (!f) return bad(res, 'Not found.', 404);
  if (f.status !== 'open') return bad(res, 'This one is not waiting for you.');
  db.prepare("UPDATE flags SET status='fixed', cleaner_note=?, updated_at=datetime('now') WHERE id=?").run(str(req.body.note, 1000), f.id);
  res.json({ flag: loadFlag(f.id) });
}));

app.post('/api/flags/:id/resolve', ...supervisor, wrap((req, res) => {
  const f = db.prepare('SELECT * FROM flags WHERE id=?').get(Number(req.params.id));
  if (!f) return bad(res, 'Not found.', 404);
  if (f.user_id === req.user.id) return bad(res, 'You cannot resolve your own flag.', 403);
  if (f.status === 'resolved') return bad(res, 'Already resolved.');
  db.prepare("UPDATE flags SET status='resolved', updated_at=datetime('now') WHERE id=?").run(f.id);
  res.json({ flag: loadFlag(f.id) });
}));

app.post('/api/flags/:id/reopen', ...supervisor, wrap((req, res) => {
  const f = db.prepare('SELECT * FROM flags WHERE id=?').get(Number(req.params.id));
  if (!f) return bad(res, 'Not found.', 404);
  if (f.user_id === req.user.id) return bad(res, 'You cannot reopen your own flag.', 403);
  if (f.status === 'open') return bad(res, 'Already open.');
  const dup = f.job_id && db.prepare("SELECT id FROM flags WHERE user_id=? AND job_id=? AND status IN ('open','fixed') AND id!=?").get(f.user_id, f.job_id, f.id);
  if (dup) return bad(res, 'This job already has an active flag.');
  const note = str(req.body.note, 1000) || f.note;
  db.prepare("UPDATE flags SET status='open', note=?, cleaner_note='', updated_at=datetime('now') WHERE id=?").run(note, f.id);
  res.json({ flag: loadFlag(f.id) });
}));

/* ---------- messages (one thread per cleaner) ---------- */
function threadOwner(req, res, fromBody) {
  const src = fromBody ? req.body : req.query;
  const id = mineOf(req) ? req.user.id : Number(src.cleaner_id);
  if (!db.prepare('SELECT 1 FROM users WHERE id=? AND does_cleaning=1').get(id)) { bad(res, 'Cleaner not found.', 404); return null; }
  if (id === req.user.id && req.user.role === 'supervisor' && !mineOf(req)) { bad(res, 'Choose a cleaner.', 400); return null; }
  return id;
}

app.get('/api/messages', needUser, wrap((req, res) => {
  const cleanerId = threadOwner(req, res, false); if (!cleanerId) return;
  const c = db.prepare('SELECT id,name FROM users WHERE id=?').get(cleanerId);
  const rows = db.prepare(`SELECT m.id, m.from_user, m.body, m.created_at, m.read_at, u.name AS from_name, u.role AS from_role
                           FROM messages m JOIN users u ON u.id=m.from_user WHERE m.cleaner_id=? ORDER BY m.id DESC LIMIT 100`).all(cleanerId).reverse();
  // Opening a thread marks the other side's messages as read.
  if (cleanerId === req.user.id) db.prepare("UPDATE messages SET read_at=datetime('now') WHERE cleaner_id=? AND from_user!=? AND read_at IS NULL").run(cleanerId, cleanerId);
  else db.prepare("UPDATE messages SET read_at=datetime('now') WHERE cleaner_id=? AND from_user=? AND read_at IS NULL").run(cleanerId, cleanerId);
  res.json({ cleaner: c, messages: rows });
}));

app.post('/api/messages', needUser, wrap((req, res) => {
  const cleanerId = threadOwner(req, res, true); if (!cleanerId) return;
  const body = str(req.body.body, 2000);
  if (!body) return bad(res, 'Write a message first.');
  const id = db.prepare('INSERT INTO messages(cleaner_id,from_user,body) VALUES(?,?,?)').run(cleanerId, req.user.id, body).lastInsertRowid;
  res.json({ message: db.prepare('SELECT id,from_user,body,created_at FROM messages WHERE id=?').get(id) });
}));

/* ---------- appraisals ---------- */
app.post('/api/appraisals', ...supervisor, wrap((req, res) => {
  const userId = Number(req.body.user_id);
  if (!db.prepare('SELECT 1 FROM users WHERE id=? AND does_cleaning=1').get(userId)) return bad(res, 'Cleaner not found.', 404);
  if (userId === req.user.id) return bad(res, 'You cannot appraise yourself.', 403);
  const period = str(req.body.period, 7);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) return bad(res, 'Choose a valid month.');
  const { cleanliness, completeness, honesty } = req.body;
  if (![cleanliness, completeness, honesty].every((n) => isInt(n, 1, 5))) return bad(res, 'Give each rating from 1 to 5.');
  const id = db.prepare('INSERT INTO appraisals(user_id,by_user,period,cleanliness,completeness,honesty,comment) VALUES(?,?,?,?,?,?,?)')
    .run(userId, req.user.id, period, cleanliness, completeness, honesty, str(req.body.comment, 2000)).lastInsertRowid;
  res.json({ appraisal: db.prepare('SELECT * FROM appraisals WHERE id=?').get(id) });
}));

app.get('/api/appraisals', needUser, wrap((req, res) => {
  const userId = mineOf(req) ? req.user.id : Number(req.query.user_id);
  if (!db.prepare('SELECT 1 FROM users WHERE id=? AND does_cleaning=1').get(userId)) return bad(res, 'Cleaner not found.', 404);
  res.json({ appraisals: db.prepare(`SELECT a.id,a.period,a.cleanliness,a.completeness,a.honesty,a.comment,a.created_at,u.name AS by_name
                                     FROM appraisals a JOIN users u ON u.id=a.by_user WHERE a.user_id=? ORDER BY a.period DESC, a.id DESC LIMIT 60`).all(userId) });
}));

/* ---------- days when daily work was not submitted ---------- */
app.get('/api/missed', needUser, wrap((req, res) => {
  const from = dateParam(req.query.from), to = dateParam(req.query.to);
  const users = mineOf(req) ? [req.user]
    : db.prepare(`SELECT * FROM users WHERE does_cleaning=1 AND active=1 AND id!=? ${req.query.user_id ? 'AND id=?' : ''} ORDER BY id`).all(...(req.query.user_id ? [req.user.id, Number(req.query.user_id)] : [req.user.id]));
  const days = [];
  for (const u of users) for (const p of dayProblems(u, from, to)) days.push({ user_id: u.id, name: u.name, ...p });
  days.sort((a, b) => b.date.localeCompare(a.date) || a.name.localeCompare(b.name));
  res.json({ deadline: deadlineLabel, days });
}));

/* ---------- supervisor: cleaners overview and password reset ---------- */
app.get('/api/cleaners', ...supervisor, wrap((req, res) => {
  res.json({ cleaners: db.prepare(`
    SELECT u.id,u.name,u.username,u.must_change,
      (SELECT COUNT(*) FROM records r WHERE r.user_id=u.id AND r.status='pending') AS pending,
      (SELECT COUNT(*) FROM flags f WHERE f.user_id=u.id AND f.status='open') AS open_flags,
      (SELECT COUNT(*) FROM flags f WHERE f.user_id=u.id AND f.status='fixed') AS fixed_flags,
      (SELECT COUNT(*) FROM messages m WHERE m.cleaner_id=u.id AND m.from_user=u.id AND m.read_at IS NULL) AS unread,
      (SELECT ROUND((cleanliness+completeness+honesty)/3.0,1) FROM appraisals a WHERE a.user_id=u.id ORDER BY a.period DESC, a.id DESC LIMIT 1) AS last_rating
    FROM users u WHERE u.does_cleaning=1 AND u.active=1 AND u.id!=? ORDER BY u.id`).all(req.user.id)
    .map((c) => {
      const u = db.prepare('SELECT * FROM users WHERE id=?').get(c.id);
      const t = todayStatus(u);
      return { ...c, missed_30: dayProblems(u, null, null).filter((p) => p.status === 'missed').length, today: t ? t.status : null };
    }) });
}));

const USERNAME_RE = /^[a-z0-9._-]{3,30}$/;
app.post('/api/cleaners', ...supervisor, wrap((req, res) => {
  const name = str(req.body.name, 60), username = str(req.body.username, 30).toLowerCase();
  if (name.length < 2) return bad(res, 'Enter the person’s full name.');
  if (!USERNAME_RE.test(username)) return bad(res, 'The username must be 3 to 30 letters or numbers (dots, dashes and underscores are fine, no spaces).');
  if (db.prepare('SELECT 1 FROM users WHERE username=?').get(username)) return bad(res, 'That username is already taken. Choose another.', 409);
  let password = typeof req.body.password === 'string' ? req.body.password : '', generated = false;
  if (!password) { password = tempPassword(); generated = true; }
  else if (password.length < 8 || password.length > 200) return bad(res, 'The password must be at least 8 characters.');
  const id = db.prepare("INSERT INTO users(name,username,role,password_hash,must_change,does_cleaning) VALUES(?,?,'cleaner',?,?,1)")
    .run(name, username, hash(password), req.body.must_change === false ? 0 : 1).lastInsertRowid;
  res.json({ cleaner: { id, name, username }, password: generated ? password : undefined });
}));

app.post('/api/cleaners/:id/set-password', ...supervisor, wrap((req, res) => {
  const u = db.prepare('SELECT id,name FROM users WHERE id=? AND does_cleaning=1 AND active=1').get(Number(req.params.id));
  if (!u || u.id === req.user.id) return bad(res, 'Cleaner not found.', 404);
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  if (password.length < 8 || password.length > 200) return bad(res, 'The password must be at least 8 characters.');
  db.prepare('UPDATE users SET password_hash=?, must_change=? WHERE id=?').run(hash(password), req.body.must_change === false ? 0 : 1, u.id);
  db.prepare('DELETE FROM sessions WHERE user_id=?').run(u.id);
  res.json({ name: u.name });
}));

app.post('/api/cleaners/:id/remove', ...supervisor, wrap((req, res) => {
  const u = db.prepare('SELECT id,name FROM users WHERE id=? AND does_cleaning=1 AND active=1').get(Number(req.params.id));
  if (!u || u.id === req.user.id) return bad(res, 'Cleaner not found.', 404);
  db.prepare('UPDATE users SET active=0 WHERE id=?').run(u.id);
  db.prepare('DELETE FROM sessions WHERE user_id=?').run(u.id);
  res.json({ name: u.name });
}));

app.post('/api/cleaners/:id/reset-password', ...supervisor, wrap((req, res) => {
  const u = db.prepare('SELECT id,name FROM users WHERE id=? AND does_cleaning=1').get(Number(req.params.id));
  if (!u || u.id === req.user.id) return bad(res, 'Cleaner not found.', 404);
  const pw = tempPassword();
  db.prepare('UPDATE users SET password_hash=?, must_change=1 WHERE id=?').run(hash(pw), u.id);
  db.prepare('DELETE FROM sessions WHERE user_id=?').run(u.id);
  res.json({ name: u.name, temp_password: pw });
}));

/* ---------- static site ---------- */
app.use('/api', (req, res) => bad(res, 'Not found.', 404));
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

// Housekeeping: clear expired sessions now and then.
setInterval(() => db.prepare('DELETE FROM sessions WHERE expires_at<?').run(Date.now()), 3600e3).unref();

function start(port = process.env.PORT || 3000) {
  const created = seedIfEmpty();
  if (created) {
    const lines = ['Housekeeping log: first start. Temporary passwords (each person must change theirs when they first sign in):', ''];
    for (const u of created) lines.push(`${u.role.padEnd(10)} ${u.name.padEnd(22)} username: ${u.username.padEnd(12)} password: ${u.password}`);
    const text = lines.join('\n');
    console.log('\n' + text + '\n');
    try { fs.writeFileSync(path.join(dataDir, 'initial-passwords.txt'), text + '\n', { mode: 0o600 }); } catch (e) { /* ignore */ }
  }
  return app.listen(port, () => console.log(`Housekeeping log running on port ${port}`));
}

if (require.main === module) start();
module.exports = { app, start, setNow: (fn) => { nowFn = fn; } };
