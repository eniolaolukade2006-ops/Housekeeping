'use strict';
// Usage: npm run reset-password -- <username>
// Sets a new temporary password for anyone (use it if the supervisor is locked out).
const { db, hash, tempPassword } = require('../db');
const username = (process.argv[2] || '').toLowerCase();
if (!username) { console.error('Usage: npm run reset-password -- <username>'); process.exit(1); }
const u = db.prepare('SELECT id,name FROM users WHERE username=?').get(username);
if (!u) { console.error('No such user: ' + username); process.exit(1); }
const pw = tempPassword();
db.prepare('UPDATE users SET password_hash=?, must_change=1 WHERE id=?').run(hash(pw), u.id);
db.prepare('DELETE FROM sessions WHERE user_id=?').run(u.id);
console.log(`New temporary password for ${u.name} (${username}): ${pw}\nThey must change it when they sign in.`);
