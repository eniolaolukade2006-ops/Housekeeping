'use strict';
const Database = require('better-sqlite3');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const dataDir = process.env.DATA_DIR || path.join(__dirname, 'data');
fs.mkdirSync(dataDir, { recursive: true });
const db = new Database(process.env.DB_FILE || path.join(dataDir, 'housekeeping.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  username TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK(role IN ('cleaner','supervisor')),
  password_hash TEXT NOT NULL,
  must_change INTEGER NOT NULL DEFAULT 1,
  active INTEGER NOT NULL DEFAULT 1,
  does_cleaning INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sessions(
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS jobs(
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  frequency TEXT NOT NULL CHECK(frequency IN ('daily','weekly','monthly')),
  label TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS records(
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('daily','weekly','monthly')),
  date TEXT NOT NULL,
  shift TEXT NOT NULL DEFAULT '',
  challenges TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','returned')),
  remarks TEXT NOT NULL DEFAULT '',
  earlier_remarks TEXT NOT NULL DEFAULT '',
  resubmitted INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS record_jobs(
  id INTEGER PRIMARY KEY,
  record_id INTEGER NOT NULL REFERENCES records(id) ON DELETE CASCADE,
  job_id INTEGER REFERENCES jobs(id) ON DELETE SET NULL,
  label TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS flags(
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  job_id INTEGER REFERENCES jobs(id) ON DELETE SET NULL,
  label TEXT NOT NULL,
  note TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','fixed','resolved')),
  cleaner_note TEXT NOT NULL DEFAULT '',
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS messages(
  id INTEGER PRIMARY KEY,
  cleaner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  from_user INTEGER NOT NULL REFERENCES users(id),
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  read_at TEXT
);
CREATE TABLE IF NOT EXISTS appraisals(
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  by_user INTEGER NOT NULL REFERENCES users(id),
  period TEXT NOT NULL,
  cleanliness INTEGER NOT NULL CHECK(cleanliness BETWEEN 1 AND 5),
  completeness INTEGER NOT NULL CHECK(completeness BETWEEN 1 AND 5),
  honesty INTEGER NOT NULL CHECK(honesty BETWEEN 1 AND 5),
  comment TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_records_user ON records(user_id, status);
CREATE INDEX IF NOT EXISTS idx_flags_user ON flags(user_id, status);
CREATE INDEX IF NOT EXISTS idx_messages_cleaner ON messages(cleaner_id, id);
`);

// Older database without the does_cleaning column: add it (cleaners do cleaning).
if (!db.prepare('PRAGMA table_info(users)').all().some((c) => c.name === 'does_cleaning')) {
  db.exec("ALTER TABLE users ADD COLUMN does_cleaning INTEGER NOT NULL DEFAULT 0");
  db.exec("UPDATE users SET does_cleaning=1 WHERE role='cleaner'");
}

function hash(pw) {
  const salt = crypto.randomBytes(16);
  return salt.toString('hex') + ':' + crypto.scryptSync(pw, salt, 64).toString('hex');
}
const DUMMY = hash('not-a-real-password');
function verify(pw, stored) {
  const [s, h] = String(stored).split(':');
  const calc = crypto.scryptSync(String(pw), Buffer.from(s, 'hex'), 64);
  return crypto.timingSafeEqual(calc, Buffer.from(h, 'hex'));
}
function tempPassword() {
  const alphabet = 'abcdefghjkmnpqrstuvwxyzACDEFGHJKLMNPQRTUVWXYZ2346789';
  let out = '';
  for (const b of crypto.randomBytes(10)) out += alphabet[b % alphabet.length];
  return out;
}

// First run only: create the supervisor and cleaners from seed.json with random temporary passwords.
function seedIfEmpty() {
  if (db.prepare('SELECT COUNT(*) n FROM users').get().n > 0) return null;
  const seed = JSON.parse(fs.readFileSync(process.env.SEED_FILE || path.join(__dirname, 'seed.json'), 'utf8'));
  const created = [];
  const addJob = db.prepare('INSERT INTO jobs(user_id,frequency,label,sort) VALUES(?,?,?,?)');
  const addUser = db.prepare('INSERT INTO users(name,username,role,password_hash,must_change,does_cleaning) VALUES(?,?,?,?,1,?)');
  const addJobs = (id, jobs) => { for (const f of ['daily', 'weekly', 'monthly']) ((jobs && jobs[f]) || []).forEach((label, i) => addJob.run(id, f, label, i)); };
  db.transaction(() => {
    for (const s of seed.supervisors || []) {
      const pw = tempPassword();
      const hasJobs = ['daily', 'weekly', 'monthly'].some((f) => ((s.jobs && s.jobs[f]) || []).length);
      const id = addUser.run(s.name, s.username.toLowerCase(), 'supervisor', hash(pw), hasJobs ? 1 : 0).lastInsertRowid;
      addJobs(id, s.jobs);
      created.push({ role: 'supervisor', name: s.name, username: s.username.toLowerCase(), password: pw });
    }
    for (const c of seed.cleaners || []) {
      const pw = tempPassword();
      const id = addUser.run(c.name, c.username.toLowerCase(), 'cleaner', hash(pw), 1).lastInsertRowid;
      addJobs(id, c.jobs);
      created.push({ role: 'cleaner', name: c.name, username: c.username.toLowerCase(), password: pw });
    }
  })();
  return created;
}

module.exports = { db, hash, verify, tempPassword, seedIfEmpty, DUMMY, dataDir };
