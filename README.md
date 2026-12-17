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
| Mrs Bimbo | `bimbo` | Supervisor |
| Eniola | `eniola` | Cleaner |
| George Christopher | `george` | Cleaner |
| Ali Juliana | `juliana` | Cleaner |
| Mrs Joseph | `joseph` | Cleaner (daily jobs only) |

### Before the first start
Open `seed.json` to check the names and job lists. To change a cleaner's jobs, edit the lists there.
`seed.json` is only read on the very first start, when there is no database yet. If you change it later, stop the server,
delete the `data` folder and start again (this erases all records, so only do it before real use).

### Adding people, choosing passwords, and editing jobs (supervisor)
- **Cleaners tab → Add a person:** type their full name, a username and a password (at least 8 characters), or leave the
  password empty and one is made for you. Tick "must choose their own password" if they should change it at first sign in.
  The password is shown **once**; give it to them privately. It can not be looked up later, because only a scrambled
  version is stored.
- **Open a cleaner → Jobs:** add or remove daily, weekly and monthly jobs. Removing a job only takes it off their list; old
  records keep its name.
- **Open a cleaner → Account:** choose a new password for them, or remove them (they can no longer sign in; old records stay).
- A new person has no jobs until you add them. Do not send passwords to anyone in chat or WhatsApp groups.

### Forgot a password
The supervisor can make a new temporary password for any cleaner (Cleaners → Open → Account).
If the supervisor is locked out: `npm run reset-password -- bimbo`.

### Tests
`npm test` runs 20 automatic checks on a throw-away database (logins, who can see what, flags, messages, appraisals).

## Daily work not submitted, and the date filter
- Daily work is due by **11:59 am, Lagos time**, on working days (**Monday to Friday**). After the deadline, a cleaner who has not
  submitted is marked **not done** for that day. Cleaners see a red notice, and the supervisor sees who has not submitted
  (the "Not submitted" tab lists every day, and each cleaner's card shows a count). A record submitted after the deadline
  counts as **late**.
- Change the time or days when you start the server: `DAILY_DEADLINE=17:00` (24-hour time) and `WORK_DAYS=1,2,3,4,5,6`
  (0 is Sunday, 6 is Saturday).
- **Date filter:** From/To dates (with Today, This week, This month and Clear) on records, the "not submitted" list and each
  cleaner's flags.

## A supervisor who also cleans
Not used right now, but supported: if a supervisor entry in `seed.json` has its own `jobs`, that person gets a **My work** tab.
Nobody can approve, flag, resolve or appraise their own work, so a record by someone who is both would need a second supervisor.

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
