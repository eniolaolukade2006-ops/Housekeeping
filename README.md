# Housekeeping daily log (Pertinence Group) – version 2 with logins

Cleaners and the supervisor each sign in with their own login.

- **Cleaners** see only their own jobs (daily, weekly, monthly), tick what they did, and submit it for approval.
- **Supervisor** checks each record, approves or returns it, and can mark any single job as **not done properly**.
  The cleaner sees a red sign on that job with the supervisor's note, and taps "I have fixed it" when done.
- **Messages** between the supervisor and each cleaner.
- **Appraisals**: the supervisor rates each cleaner (cleanliness, finishing jobs, honest records, 1–5) with a comment. Each cleaner sees only their own.

## Run it on your computer

```
npm install
npm start
```

Open http://localhost:3000.

The first time it starts, it creates the supervisor and the four cleaners from `seed.json` and prints a **temporary
password for each person** (it also saves them in `data/initial-passwords.txt`). Give each person their own password
privately. Everyone must choose their own password the first time they sign in.

| Person | Username | Role |
|---|---|---|
| Mrs Joseph | `joseph` | Supervisor, and she also does 4 daily jobs ("My work" tab) |
| Eniola | `eniola` | Cleaner |
| George Christopher | `george` | Cleaner |
| Ali Juliana | `juliana` | Cleaner |

### Before the first start
Open `seed.json` to check names and job lists. To add a second supervisor, add another entry under `supervisors`.
`seed.json` is only read on the very first start, when there is no database yet. If you change it later, stop the server,
delete the `data` folder and start again (this erases all records, so only do it before real use).

### Forgot a password
The supervisor can make a new temporary password for any cleaner (Cleaners → Open → Account).
If a supervisor is locked out: `npm run reset-password -- joseph`.

### Tests
`npm test` runs 16 automatic checks on a throw-away database (logins, who can see what, flags, messages, appraisals).

## Mrs Joseph's double role
Mrs Joseph is the supervisor and also has her own daily jobs. She has a **My work** tab to record them, and she supervises the
three cleaners as normal. Nobody can approve, flag, resolve or appraise **their own** work, so her own records stay
"waiting" until **another supervisor** checks them. There is no second supervisor yet. Add one in `seed.json`, or decide
that her own records do not need approval.

## Putting it online

This needs a host that **runs Node.js and keeps a disk between restarts**, because records are stored in one SQLite file
(`data/housekeeping.db`). GitHub Pages can not run it. Good options are a small VPS, or Railway, Render or Fly.io **with a
persistent disk/volume**. Free plans that erase the disk on restart would lose your records.

Settings:
- `NODE_ENV=production` (turns on secure cookies; the site must be served over HTTPS)
- `PORT` (the host usually sets it)
- `DATA_DIR` (point it at the persistent disk, e.g. `/data`)

**Back up** `housekeeping.db` regularly (copy the file).

## Not included yet
- There is no screen to add, remove or rename jobs or cleaners. Today that means editing `seed.json` on a fresh database.
- Photos of the finished work.
- Automatic WhatsApp/email alerts (the supervisor sees new records and messages when they sign in).

The old version without logins (records saved on each phone only) is still on the `main` branch.
