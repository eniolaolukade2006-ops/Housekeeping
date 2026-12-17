'use strict';
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const app = $('#app'), who = $('#who');
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const KIND = { daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly' };
  const S = { creds: null, me: null, counts: {}, range: { from: '', to: '' }, nav: 'record', mine: false, mynav: 'record', kind: 'daily', editId: null, review: 'pending', cleanerId: null, cleanerTab: 'flags', flash: null };

  /* ---------- helpers ---------- */
  async function api(method, url, body) {
    const r = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'housekeeping' },
      body: body ? JSON.stringify(body) : undefined,
    });
    let d = {};
    try { d = await r.json(); } catch (e) { /* no body */ }
    if (r.status === 401 && url !== '/api/login') { S.me = null; route(); throw new Error(d.error || 'Please sign in.'); }
    if (!r.ok) throw new Error(d.error || 'Something went wrong. Please try again.');
    return d;
  }
  const mq = (first) => (S.mine ? (first ? '?' : '&') + 'mine=1' : '');
  // Builds ?a=b&c=d. Adds mine=1 when a supervisor is in "My work", and the chosen date range when asked.
  const qs = (extra = {}, range = false) => {
    const o = { ...extra };
    if (S.mine) o.mine = 1;
    if (range) { if (S.range.from) o.from = S.range.from; if (S.range.to) o.to = S.range.to; }
    const p = Object.entries(o).filter(([, v]) => v !== '' && v != null).map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&');
    return p ? '?' + p : '';
  };
  const dayLabel = (ymd) => new Date(ymd + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const tag = (text, cls) => `<span class="badge b-${cls}">${esc(text)}</span>`;
  const dateBar = () => `<form id="range" class="datebar"><label class="f"><span>From date</span><input type="date" name="from" value="${esc(S.range.from)}"></label>
    <label class="f"><span>To date</span><input type="date" name="to" value="${esc(S.range.to)}"></label>
    <div class="acts"><button class="btn small" type="submit">Show</button>
    <button class="btn alt small" type="button" data-act="range" data-r="today">Today</button><button class="btn alt small" type="button" data-act="range" data-r="week">This week</button><button class="btn alt small" type="button" data-act="range" data-r="month">This month</button>
    ${S.range.from || S.range.to ? '<button class="btn alt small" type="button" data-act="range" data-r="clear">Clear</button>' : ''}</div></form>`;
  const genPw = () => { const a = 'abcdefghjkmnpqrstuvwxyzACDEFGHJKLMNPQRTUVWXYZ2346789'; const r = new Uint8Array(10); crypto.getRandomValues(r); return [...r].map((x) => a[x % a.length]).join(''); };
  const rerender = () => (S.me.role === 'cleaner' ? cleanerView() : supervisorView());
  const lagosToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });
  function monday() {
    const [y, m, d] = lagosToday().split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    dt.setUTCDate(dt.getUTCDate() - ((dt.getUTCDay() + 6) % 7));
    return dt.toISOString().slice(0, 10);
  }
  const when = (s) => new Date(String(s).replace(' ', 'T') + 'Z').toLocaleString('en-GB', { timeZone: 'Africa/Lagos', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  const month = (p) => { const [y, m] = p.split('-'); return new Date(Date.UTC(+y, +m - 1, 1)).toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }); };
  const stamp = (st) => `<span class="badge b-${st}">${st === 'pending' ? 'Waiting for approval' : st === 'approved' ? 'Approved' : 'Returned'}</span>`;
  const sign = '<span class="sign" title="Not done properly" aria-label="Not done properly">!</span>';
  const msg = (t, cls = 'err') => `<p class="msg ${cls}" role="status">${esc(t)}</p>`;
  const flash = () => { const f = S.flash; S.flash = null; return f ? msg(f.t, f.c) : ''; };
  const empty = (t) => `<div class="panel empty">${esc(t)}</div>`;
  const nav = (items, active) => `<div class="chips" role="tablist">${items.map(([k, label, n]) =>
    `<button type="button" role="tab" data-nav="${k}" aria-pressed="${k === active}">${esc(label)}${n ? ` (${n})` : ''}</button>`).join('')}</div>`;
  const setMsg = (el, t, cls = 'err') => { const m = $('.msg', el) || el; m.className = 'msg ' + cls; m.textContent = t; };

  function loading() { app.innerHTML = '<div class="panel empty">Loading…</div>'; }
  function fail(e) { app.innerHTML = `<div class="panel">${msg(e.message)}<div class="acts"><button class="btn" data-act="reload">Try again</button></div></div>`; }

  /* ---------- sign in / password ---------- */
  function loginView() {
    who.hidden = true;
    app.innerHTML = `<section class="panel login"><h2>Sign in</h2>
      <p class="sub">Use the username and password you were given.</p>
      <form id="login" autocomplete="on">
        <label class="f"><span>Username</span><input type="text" name="username" autocomplete="username" autocapitalize="none" required></label>
        <label class="f"><span>Password</span><input type="password" name="password" autocomplete="current-password" required></label>
        <div class="acts"><button class="btn" type="submit">Sign in</button></div>
        <p class="msg"></p>
      </form>
      <p class="hint">Forgot your password? Ask your supervisor to reset it.</p></section>`;
  }
  function passwordView(first) {
    app.innerHTML = `<section class="panel login"><h2>${first ? 'Choose your own password' : 'Change password'}</h2>
      <p class="sub">${first ? 'You are using a temporary password. Choose a new one that only you know (at least 8 characters).' : 'Use at least 8 characters.'}</p>
      <form id="pw" autocomplete="off">
        <label class="f"><span>${first ? 'Temporary password' : 'Current password'}</span><input type="password" name="current" autocomplete="current-password" required></label>
        <label class="f"><span>New password</span><input type="password" name="next" autocomplete="new-password" minlength="8" required></label>
        <div class="acts"><button class="btn" type="submit">Save password</button></div>
        <p class="msg"></p>
      </form></section>`;
  }

  /* ---------- routing ---------- */
  async function boot() {
    try { const d = await api('GET', '/api/me'); S.me = d.user; S.counts = d; } catch (e) { S.me = null; }
    route();
  }
  function route() {
    if (!S.me) return loginView();
    who.hidden = false;
    $('#whoName').textContent = S.me.name + (S.me.role === 'supervisor' ? ' (supervisor)' : '');
    if (S.me.must_change) return passwordView(true);
    return S.me.role === 'cleaner' ? cleanerView() : supervisorView();
  }
  async function refreshCounts() { try { S.counts = await api('GET', '/api/me'); } catch (e) { /* ignore */ } }

  function notices() {
    const c = S.counts, t = c.today, d = c.deadline || '';
    const onRecord = S.me.role === 'cleaner' ? S.nav === 'record' : S.nav === 'mywork' && S.mynav === 'record';
    let h = '';
    if (t && t.status === 'missed') h += `<section class="panel alerts flagcard"><h2>Today’s work was not submitted</h2><p class="sub">It was due by ${esc(d)}, so today is marked <strong>not done</strong>. You can still submit it now, but it will show as late.</p>${onRecord ? '' : '<div class="acts"><button class="btn small" data-act="goto-record">Submit today’s work</button></div>'}</section>`;
    else if (t && t.status === 'late') h += `<div class="note"><strong>Today’s work was submitted late</strong> (after ${esc(d)}).</div>`;
    else if (t && t.status === 'waiting' && onRecord) h += `<div class="note">Submit today’s work before <strong>${esc(d)}</strong>.</div>`;
    if (c.my_open_flags && !onRecord) h += `<section class="panel alerts flagcard"><h2>${c.my_open_flags} job${c.my_open_flags > 1 ? 's were' : ' was'} marked not done properly</h2><div class="acts"><button class="btn small" data-act="goto-record">See what to fix</button></div></section>`;
    return h;
  }

  /* =====================================================================
     CLEANER
     ===================================================================== */
  async function cleanerView() {
    S.mine = false;
    loading();
    try {
      await refreshCounts();
      const tabs = nav([['record', 'Record work', S.counts.my_open_flags], ['records', 'My records'], ['messages', 'Messages', S.counts.my_unread], ['appraisals', 'Appraisals'], ['account', 'Password']], S.nav);
      let body = '';
      if (S.nav === 'record') body = await cleanerRecord();
      else if (S.nav === 'records') body = await cleanerRecords();
      else if (S.nav === 'messages') body = await threadView(null);
      else if (S.nav === 'appraisals') body = await appraisalsView(null);
      else body = '<div id="pwhost"></div>';
      app.innerHTML = tabs + notices() + body;
      if (S.nav === 'account') { passwordView(false); }
      const t = $('.thread'); if (t) t.scrollTop = t.scrollHeight;
      if (S.nav === 'messages') refreshCounts().then(() => { const b = $('[data-nav=messages]'); if (b) b.textContent = 'Messages'; });
    } catch (e) { fail(e); }
  }

  async function cleanerRecord() {
    const [{ jobs }, { flags }, recs] = await Promise.all([api('GET', '/api/jobs'), api('GET', '/api/flags' + mq(true)), S.editId ? api('GET', '/api/records' + mq(true)) : Promise.resolve(null)]);
    const er = S.editId && recs ? recs.records.find((r) => r.id === S.editId && r.status === 'returned') : null;
    if (S.editId && !er) S.editId = null;
    if (er) S.kind = er.kind;
    const kinds = ['daily', 'weekly', 'monthly'].filter((k) => jobs[k].length);
    if (!kinds.length) return empty('No jobs have been set up for you yet. Please tell your supervisor.');
    if (!kinds.includes(S.kind)) S.kind = kinds[0];
    const k = S.kind;
    const active = flags.filter((f) => f.status !== 'resolved');
    const alerts = active.length ? `<section class="panel alerts flagcard"><h2>Your supervisor says this was not done properly</h2>
      ${active.map((f) => `<div class="job"><div class="what"><div class="flagtitle">${sign}${esc(f.label)}</div><small>${esc(f.note)}</small>
        ${f.status === 'fixed' ? `<small><strong>You said it is fixed.</strong> Waiting for your supervisor to check.</small>` :
          `<label class="f"><span>What did you do? (optional)</span><input type="text" data-fixnote="${f.id}" maxlength="500"></label>`}</div>
        ${f.status === 'open' ? `<button class="btn small" data-act="fixed" data-id="${f.id}">I have fixed it</button>` : ''}</div>`).join('')}
      <p class="msg"></p></section>` : '';
    const sel = new Map((er ? er.jobs : []).map((j) => [j.job_id, j.note]));
    const rows = jobs[k].map((j) => {
      const on = sel.has(j.id);
      return `<div class="task${on ? ' on' : ''}" data-id="${j.id}"><label class="tick"><input type="checkbox" name="job" value="${j.id}"${on ? ' checked' : ''}><span>${esc(j.label)}</span>${j.flag ? sign : ''}</label>
        <div class="fields"${on ? '' : ' hidden'}><label class="f"><span>Note (optional)</span><input type="text" name="note-${j.id}" maxlength="500" value="${esc(sel.get(j.id) || '')}"></label></div></div>`;
    }).join('');
    const tabs = kinds.length > 1 && !er ? `<div class="chips">${kinds.map((x) => `<button type="button" data-kind="${x}" aria-pressed="${x === k}">${x === 'daily' ? 'Daily log' : x === 'weekly' ? 'Weekly jobs' : 'Monthly deep cleaning'}</button>`).join('')}</div>` : '';
    return `${alerts}${tabs}<section class="panel"><h2>${er ? 'Correct and resubmit your record' : k === 'daily' ? 'Record today’s work' : k === 'weekly' ? 'Record this week’s jobs' : 'Record this month’s deep cleaning'}</h2>
      ${er && er.remarks ? `<div class="note"><strong>Supervisor’s remarks:</strong> ${esc(er.remarks)}</div>` : ''}
      <p class="sub">${S.mine ? 'Tick each job you did. Another supervisor will need to check it.' : 'Tick each job you did. Your supervisor will check it.'}</p>
      <form id="rec">
        <div class="row"><label class="f"><span>Date</span><input type="date" name="date" value="${esc(er ? er.date : k === 'weekly' ? monday() : lagosToday())}" required></label>
        ${k === 'daily' ? `<label class="f"><span>Shift</span><select name="shift">${['Morning', 'Afternoon', 'Night'].map((o) => `<option${er && er.shift === o ? ' selected' : ''}>${o}</option>`).join('')}</select></label>` : ''}</div>
        ${rows}
        <label class="f" id="chal"><span>Challenges (optional)</span><textarea name="challenges" placeholder="For example: no water in the second-floor toilet">${esc(er ? er.challenges : '')}</textarea></label>
        <div class="acts"><button class="btn" type="submit">${er ? 'Resubmit for approval' : 'Submit for approval'}</button>${er ? '<button class="btn alt" type="button" data-act="cancel-edit">Cancel</button>' : ''}</div>
        ${flash() || '<p class="msg"></p>'}
      </form></section>`;
  }

  async function cleanerRecords() {
    const [{ records }, miss] = await Promise.all([api('GET', '/api/records' + qs({}, true)), api('GET', '/api/missed' + qs({}, true))]);
    const missed = miss.days.length ? `<section class="panel"><h3>Days your daily work was not submitted on time</h3><p class="sub">The deadline is ${esc(miss.deadline)}.</p>${miss.days.map((d) => `<div class="job"><div class="what">${dayLabel(d.date)}</div>${d.status === 'missed' ? tag('Not done', 'returned') : tag('Submitted late', 'pending')}</div>`).join('')}</section>` : '';
    const head = dateBar() + missed;
    if (!records.length) return head + empty('No records for these dates.');
    return head + records.map((r) => `<article class="panel rec"><div class="top"><div><h3>${KIND[r.kind]} record</h3><div class="meta">${esc(r.date)} · ${esc(r.shift)}</div></div>${stamp(r.status)}</div>
      <div>${r.jobs.map((j) => `<div class="job"><div class="what">${esc(j.label)}${j.note ? `<small>${esc(j.note)}</small>` : ''}</div>${j.flag ? sign : ''}</div>`).join('') || '<p class="meta">No jobs ticked.</p>'}</div>
      ${r.challenges ? `<div class="note"><strong>Challenges:</strong> ${esc(r.challenges)}</div>` : ''}
      ${r.remarks ? `<div class="note"><strong>Supervisor’s remarks:</strong> ${esc(r.remarks)}</div>` : ''}
      ${r.earlier_remarks && r.status !== 'returned' ? `<div class="note"><strong>Earlier remarks:</strong> ${esc(r.earlier_remarks)}</div>` : ''}
      ${r.status === 'returned' ? `<div class="acts"><button class="btn" data-act="edit" data-id="${r.id}">Edit and resubmit</button></div>` : ''}</article>`).join('');
  }

  /* ---------- messages & appraisals (shared by both roles) ---------- */
  async function threadView(cleanerId) {
    const d = await api('GET', '/api/messages' + (cleanerId ? '?cleaner_id=' + cleanerId : mq(true)));
    const mine = S.me.id;
    return `<section class="panel"><h2>${cleanerId ? 'Messages with ' + esc(d.cleaner.name) : 'Messages from your supervisor'}</h2>
      <div class="thread">${d.messages.length ? d.messages.map((m) => `<div class="bubble${m.from_user === mine ? ' me' : ''}">${esc(m.body)}<small>${esc(m.from_name)} · ${when(m.created_at)}</small></div>`).join('') : '<p class="meta">No messages yet.</p>'}</div>
      <form id="msg" data-cleaner="${cleanerId || ''}"><label class="f"><span>${cleanerId ? 'Write to ' + esc(d.cleaner.name) : 'Reply to your supervisor'}</span><textarea name="body" maxlength="2000" required></textarea></label>
      <div class="acts"><button class="btn" type="submit">Send</button></div><p class="msg"></p></form></section>`;
  }

  async function appraisalsView(cleanerId) {
    const { appraisals } = await api('GET', '/api/appraisals' + (cleanerId ? '?user_id=' + cleanerId : mq(true)));
    const list = appraisals.length ? appraisals.map((a) => `<article class="panel"><div class="top"><h3>${esc(month(a.period))}</h3><span class="meta">by ${esc(a.by_name)}</span></div>
      <div class="score"><span>Cleanliness <b>${a.cleanliness}/5</b></span><span>Finishing jobs <b>${a.completeness}/5</b></span><span>Honest records <b>${a.honesty}/5</b></span></div>
      ${a.comment ? `<div class="note">${esc(a.comment)}</div>` : ''}</article>`).join('') : empty('No appraisals yet.');
    if (!cleanerId) return `<h2 class="kindrow">Your appraisals</h2>${list}`;
    const rate = (name, label) => `<fieldset class="rate"><legend>${label}</legend><div class="rate-opts">${[1, 2, 3, 4, 5].map((n) => `<label><input type="radio" name="${name}" value="${n}"><span>${n}</span></label>`).join('')}</div></fieldset>`;
    return `<section class="panel"><h2>Give an appraisal</h2><p class="sub">1 is poor and 5 is excellent. The cleaner can see this.</p>
      <form id="appr" data-user="${cleanerId}"><label class="f"><span>Month</span><input type="month" name="period" value="${lagosToday().slice(0, 7)}" required></label><br>
      ${rate('cleanliness', 'Cleanliness of the places they clean')}${rate('completeness', 'Finishing all their jobs')}${rate('honesty', 'Honest, complete records')}
      <label class="f"><span>Comment</span><textarea name="comment" maxlength="2000" placeholder="What went well and what to improve"></textarea></label>
      <div class="acts"><button class="btn" type="submit">Save appraisal</button></div><p class="msg"></p></form></section>
      <h2 class="kindrow">Earlier appraisals</h2>${list}`;
  }

  /* =====================================================================
     SUPERVISOR
     ===================================================================== */
  async function supervisorView() {
    S.mine = S.nav === 'mywork';
    loading();
    try {
      await refreshCounts();
      const top = [['check', 'To check', S.counts.pending], ['cleaners', 'Cleaners', S.counts.unread]];
      if (S.me.does_cleaning) top.push(['mywork', 'My work', (S.counts.my_open_flags || 0) + (S.counts.my_unread || 0)]);
      top.push(['account', 'Password']);
      const tabs = nav(top, S.nav === 'cleaner' ? 'cleaners' : S.nav === 'record' ? 'check' : S.nav);
      let body = '';
      const keep = {};
      $$('[data-rem]').forEach((t) => { keep[t.dataset.rem] = t.value; });
      if (S.nav === 'cleaner') body = await cleanerDetail();
      else if (S.nav === 'cleaners') body = await cleanersList();
      else if (S.nav === 'account') body = '';
      else if (S.nav === 'mywork') {
        const sub = nav([['record', 'Record work', S.counts.my_open_flags], ['records', 'My records'], ['messages', 'Messages', S.counts.my_unread], ['appraisals', 'Appraisals']], S.mynav).replace(/data-nav=/g, 'data-mynav=');
        const c = S.mynav === 'record' ? await cleanerRecord() : S.mynav === 'records' ? await cleanerRecords() : S.mynav === 'messages' ? await threadView(null) : await appraisalsView(null);
        body = sub + notices() + c;
      } else body = await checkView();
      app.innerHTML = tabs + body;
      if (S.nav === 'account') passwordView(false);
      $$('[data-rem]').forEach((t) => { if (keep[t.dataset.rem]) t.value = keep[t.dataset.rem]; });
      const t = $('.thread'); if (t) t.scrollTop = t.scrollHeight;
    } catch (e) { fail(e); }
  }

  async function checkView() {
    const md = S.counts.missed_today || [];
    const banner = md.length ? `<section class="panel alerts flagcard"><h2>Not submitted today</h2><p class="sub">These cleaners had not submitted today’s work by ${esc(S.counts.deadline || '')}: <strong>${md.map(esc).join(', ')}</strong></p><div class="acts"><button class="btn small" data-act="show-missed">See all days not submitted</button></div></section>` : '';
    const tabs = `<div class="chips">${[['pending', 'Waiting'], ['approved', 'Approved'], ['returned', 'Returned'], ['missed', 'Not submitted']].map(([k, l]) => `<button type="button" data-review="${k}" aria-pressed="${S.review === k}">${l}</button>`).join('')}</div>`;
    if (S.review === 'missed') {
      const miss = await api('GET', '/api/missed' + qs({}, true));
      return banner + tabs + dateBar() + (miss.days.length ? `<p class="sub">Daily work is due by ${esc(miss.deadline)} on working days.</p>` + miss.days.map((d) => `<article class="panel rec"><div class="top"><div><h3>${esc(d.name)}</h3><div class="meta">${dayLabel(d.date)}</div></div>${d.status === 'missed' ? tag('Not done', 'returned') : tag('Submitted late', 'pending')}</div></article>`).join('') : empty('Every daily record was submitted on time for these dates.'));
    }
    const { records } = await api('GET', '/api/records' + qs({ status: S.review }, true));
    const head = banner + tabs + dateBar();
    if (!records.length) return head + empty(S.review === 'pending' ? 'Nothing waiting for these dates.' : 'No records here for these dates.');
    return head + records.map((r) => `<article class="panel rec" data-rec="${r.id}"><div class="top"><div><h3>${esc(r.cleaner_name)}</h3><div class="meta">${KIND[r.kind]} · ${esc(r.date)} · ${esc(r.shift)}${r.resubmitted ? ' · corrected and resubmitted' : ''}</div></div>${stamp(r.status)}</div>
      <div>${r.jobs.map((j) => `<div class="job"><div class="what">${esc(j.label)}${j.note ? `<small>${esc(j.note)}</small>` : ''}${j.flag ? `<small><strong>Flagged:</strong> ${esc(j.flag.note)}${j.flag.status === 'fixed' ? ' (cleaner says fixed)' : ''}</small>` : ''}</div>
        ${j.flag ? sign : r.status === 'pending' && j.job_id ? `<button class="btn alt small" data-act="flag-open">Not done properly</button>` : ''}</div>
        ${r.status === 'pending' && j.job_id && !j.flag ? `<div class="flagform" hidden><textarea placeholder="Tell ${esc(r.cleaner_name.split(' ')[0])} what was not done properly" maxlength="1000"></textarea>
          <button class="btn danger small" data-act="flag-save" data-user="${r.user_id}" data-job="${j.job_id}">Flag it</button> <button class="btn alt small" data-act="flag-close">Cancel</button><p class="msg"></p></div>` : ''}`).join('') || '<p class="meta">No jobs ticked.</p>'}</div>
      ${r.challenges ? `<div class="note"><strong>Challenges:</strong> ${esc(r.challenges)}</div>` : ''}
      ${r.earlier_remarks ? `<div class="note"><strong>Earlier remarks:</strong> ${esc(r.earlier_remarks)}</div>` : ''}
      ${r.remarks ? `<div class="note"><strong>Remarks:</strong> ${esc(r.remarks)}</div>` : ''}
      ${r.status === 'pending' ? `<label class="f"><span>Inspection remarks</span><textarea data-rem="${r.id}" maxlength="2000" placeholder="Add remarks from your inspection"></textarea></label>
        <div class="acts"><button class="btn" data-act="approve" data-id="${r.id}">Approve record</button><button class="btn alt" data-act="return" data-id="${r.id}">Return for correction</button></div><p class="msg"></p>` : ''}</article>`).join('');
  }

  async function cleanersList() {
    const { cleaners } = await api('GET', '/api/cleaners');
    const cr = S.creds; S.creds = null;
    const credsHtml = cr ? `<section class="panel"><h2>${esc(cr.name)} was added</h2><p class="sub">Give these to ${esc(cr.name.split(' ')[0])} privately. The password is shown only now and can not be looked up later.</p><div class="temp">${esc(cr.username)} / ${esc(cr.password)}</div><div class="acts"><button class="btn small" data-act="open-cleaner" data-id="${cr.id}" data-tab="jobs">Add their jobs</button></div></section>` : '';
    const addForm = `<details class="panel add"><summary>Add a person</summary><form id="addperson" autocomplete="off">
      <label class="f"><span>Full name</span><input type="text" name="name" maxlength="60" required></label><br>
      <label class="f"><span>Username (they sign in with this)</span><input type="text" name="username" maxlength="30" autocapitalize="none" required></label><br>
      <label class="f"><span>Password (at least 8 characters)</span><input type="text" name="password" maxlength="200" autocomplete="off" placeholder="Leave empty and I will make one"></label>
      <div class="acts"><button type="button" class="btn alt small" data-act="gen-pw">Make a password for me</button></div>
      <label class="check"><input type="checkbox" name="must" checked> <span>They must choose their own password the first time they sign in</span></label>
      <div class="acts"><button class="btn" type="submit">Add person</button></div><p class="msg"></p></form></details>`;
    return `${credsHtml}<h2 class="kindrow">Your cleaners</h2>${addForm}<div class="grid">${cleaners.map((c) => `<article class="panel"><h3>${esc(c.name)}</h3><div class="meta">Username: ${esc(c.username)}${c.must_change ? ' · has not signed in yet' : ''}</div>
      <div class="stats">${c.pending ? `<span class="stat">${c.pending} waiting</span>` : ''}${c.open_flags ? `<span class="stat alert">${c.open_flags} not done properly</span>` : ''}${c.fixed_flags ? `<span class="stat">${c.fixed_flags} to confirm</span>` : ''}${c.unread ? `<span class="stat alert">${c.unread} new message${c.unread > 1 ? 's' : ''}</span>` : ''}${c.today === 'missed' ? '<span class="stat alert">Today not submitted</span>' : ''}${c.today === 'late' ? '<span class="stat">Today submitted late</span>' : ''}${c.missed_30 ? `<span class="stat alert">${c.missed_30} day${c.missed_30 > 1 ? 's' : ''} not submitted (30 days)</span>` : ''}${c.last_rating != null ? `<span class="stat good">Last rating ${c.last_rating}/5</span>` : ''}${!c.pending && !c.open_flags && !c.fixed_flags && !c.unread && !c.missed_30 && c.today !== 'missed' ? '<span class="stat good">All clear</span>' : ''}</div>
      <div class="acts"><button class="btn small" data-act="open-cleaner" data-id="${c.id}">Open</button></div></article>`).join('')}</div>`;
  }

  async function cleanerDetail() {
    const { cleaners } = await api('GET', '/api/cleaners');
    const c = cleaners.find((x) => x.id === S.cleanerId);
    if (!c) { S.nav = 'cleaners'; return cleanersList(); }
    const tabs = `<div class="acts"><button class="btn alt small" data-act="back">← All cleaners</button></div><h2 class="kindrow">${esc(c.name)}</h2>` +
      nav([['flags', 'Not done properly', c.open_flags + c.fixed_flags], ['messages', 'Messages', c.unread], ['appraisal', 'Appraisal'], ['jobs', 'Jobs'], ['manage', 'Account']], S.cleanerTab).replace(/data-nav=/g, 'data-ctab=');
    let body = '';
    if (S.cleanerTab === 'flags') {
      const [{ jobs }, { flags }] = await Promise.all([api('GET', '/api/jobs?user_id=' + c.id), api('GET', '/api/flags' + qs({ user_id: c.id }, true))]);
      const opts = ['daily', 'weekly', 'monthly'].filter((k) => jobs[k].length).map((k) => `<optgroup label="${KIND[k]}">${jobs[k].map((j) => `<option value="${j.id}">${esc(j.label)}</option>`).join('')}</optgroup>`).join('');
      body = `<section class="panel"><h2>Mark a place as not done properly</h2><p class="sub">${esc(c.name.split(' ')[0])} will see a red sign on this job and your note.</p>
        <form id="flag" data-user="${c.id}"><label class="f"><span>Job</span><select name="job_id">${opts}</select></label><br>
        <label class="f"><span>What was not done properly?</span><textarea name="note" maxlength="1000" required></textarea></label>
        <div class="acts"><button class="btn danger" type="submit">Flag it</button></div><p class="msg"></p></form></section>
        ${dateBar()}${flags.length ? flags.map((f) => `<article class="panel flagcard ${f.status === 'fixed' ? 'waiting' : f.status === 'resolved' ? 'done' : ''}"><div class="top"><div class="flagtitle">${f.status === 'resolved' ? '' : sign}${esc(f.label)}</div>
          <span class="meta">${f.status === 'open' ? 'Open' : f.status === 'fixed' ? 'Cleaner says fixed' : 'Resolved'} · ${when(f.updated_at)}</span></div>
          <div class="note">${esc(f.note)}</div>${f.cleaner_note ? `<div class="note"><strong>${esc(c.name.split(' ')[0])} says:</strong> ${esc(f.cleaner_note)}</div>` : ''}
          <div class="acts">${f.status !== 'resolved' ? `<button class="btn small" data-act="resolve" data-id="${f.id}">${f.status === 'fixed' ? 'Confirm it is fixed' : 'Mark as resolved'}</button>` : ''}${f.status !== 'open' ? `<button class="btn alt small" data-act="reopen" data-id="${f.id}">Not fixed, reopen</button>` : ''}</div></article>`).join('') : empty('Nothing flagged for ' + c.name.split(' ')[0] + '.')}`;
    } else if (S.cleanerTab === 'messages') body = await threadView(c.id);
    else if (S.cleanerTab === 'appraisal') body = await appraisalsView(c.id);
    else if (S.cleanerTab === 'jobs') {
      const { jobs } = await api('GET', '/api/jobs?user_id=' + c.id);
      body = ['daily', 'weekly', 'monthly'].map((k) => `<section class="panel"><h3>${KIND[k]} jobs</h3>
        ${jobs[k].length ? jobs[k].map((j) => `<div class="job"><div class="what">${esc(j.label)}</div><button class="btn alt small" data-act="rm-job" data-id="${j.id}" data-label="${esc(j.label)}">Remove</button></div>`).join('') : '<p class="meta">None yet.</p>'}
        <form class="addjob" data-user="${c.id}" data-freq="${k}"><label class="f"><span>Add a ${k} job</span><input type="text" name="label" maxlength="120" required></label>
        <div class="acts"><button class="btn small" type="submit">Add job</button></div><p class="msg"></p></form></section>`).join('') +
        '<p class="hint">Removing a job only takes it off their list. Old records keep its name.</p>';
    } else body = `<section class="panel"><h2>Account</h2><p class="sub">Username: <strong>${esc(c.username)}</strong>. Passwords are never shown, but you can choose a new one for ${esc(c.name.split(' ')[0])}. Their old password stops working at once.</p>
      <form id="setpw" data-user="${c.id}" data-name="${esc(c.name)}" autocomplete="off"><label class="f"><span>New password (at least 8 characters)</span><input type="text" name="password" maxlength="200" autocomplete="off" required></label>
      <div class="acts"><button type="button" class="btn alt small" data-act="gen-pw">Make a password for me</button></div>
      <label class="check"><input type="checkbox" name="must" checked> <span>They must choose their own password the next time they sign in</span></label>
      <div class="acts"><button class="btn" type="submit">Set password</button></div><p class="msg"></p></form><div id="tempbox"></div>
      <div class="acts"><button class="btn alt" data-act="reset" data-id="${c.id}">Make a random temporary password instead</button></div></section>
      <section class="panel"><h3>Remove ${esc(c.name.split(' ')[0])}</h3><p class="sub">They will not be able to sign in, and they disappear from your list. Their old records are kept.</p>
      <div class="acts"><button class="btn danger" data-act="remove-person" data-id="${c.id}" data-name="${esc(c.name)}">Remove ${esc(c.name)}</button></div></section>`;
    return tabs + body;
  }

  /* ---------- events ---------- */
  document.addEventListener('submit', async (e) => {
    const f = e.target; e.preventDefault();
    const btn = $('[type=submit]', f); if (btn) btn.disabled = true;
    try {
      if (f.id === 'range') {
        const fd = new FormData(f);
        let a = fd.get('from') || '', z = fd.get('to') || '';
        if (a && z && a > z) [a, z] = [z, a];
        S.range = { from: a, to: z }; return rerender();
      }
      if (f.id === 'addperson') {
        const fd = new FormData(f);
        const d = await api('POST', '/api/cleaners', { name: fd.get('name'), username: fd.get('username'), password: fd.get('password'), must_change: !!fd.get('must') });
        S.creds = { id: d.cleaner.id, name: d.cleaner.name, username: d.cleaner.username, password: d.password || fd.get('password') };
        return supervisorView();
      }
      if (f.id === 'setpw') {
        const fd = new FormData(f);
        await api('POST', `/api/cleaners/${f.dataset.user}/set-password`, { password: fd.get('password'), must_change: !!fd.get('must') });
        $('#tempbox').innerHTML = `<p class="sub">Password set for ${esc(f.dataset.name)}. Tell them privately. It is not shown again.</p><div class="temp">${esc(fd.get('password'))}</div>`;
        f.reset(); if (btn) btn.disabled = false; return;
      }
      if (f.classList.contains('addjob')) {
        await api('POST', '/api/jobs', { user_id: +f.dataset.user, frequency: f.dataset.freq, label: new FormData(f).get('label') });
        return supervisorView();
      }
      if (f.id === 'login') {
        const fd = new FormData(f);
        const d = await api('POST', '/api/login', { username: fd.get('username'), password: fd.get('password') });
        S.me = d.user; S.nav = S.me.role === 'cleaner' ? 'record' : 'check'; route();
      } else if (f.id === 'pw') {
        const fd = new FormData(f);
        await api('POST', '/api/password', { current: fd.get('current'), next: fd.get('next') });
        S.me.must_change = false; S.flash = null; S.nav = S.me.role === 'cleaner' ? 'record' : 'check'; route();
      } else if (f.id === 'rec') {
        const fd = new FormData(f);
        const jobs = $$('input[name=job]:checked', f).map((i) => ({ job_id: +i.value, note: (f.elements['note-' + i.value] || {}).value || '' }));
        const body = { kind: S.kind, date: fd.get('date'), shift: fd.get('shift'), challenges: fd.get('challenges'), jobs };
        const who = S.mine ? 'Another supervisor will need to check it.' : 'Your supervisor will check it.';
        if (S.editId) { await api('PUT', '/api/records/' + S.editId, body); S.editId = null; S.flash = { t: 'Corrected record resubmitted. ' + who, c: 'good' }; }
        else { await api('POST', '/api/records', body); S.flash = { t: 'Submitted. ' + who, c: 'good' }; }
        rerender();
      } else if (f.id === 'msg') {
        const fd = new FormData(f);
        await api('POST', '/api/messages', { cleaner_id: +f.dataset.cleaner || undefined, mine: S.mine || undefined, body: fd.get('body') });
        rerender();
      } else if (f.id === 'appr') {
        const fd = new FormData(f);
        const n = (k) => Number(fd.get(k));
        await api('POST', '/api/appraisals', { user_id: +f.dataset.user, period: fd.get('period'), cleanliness: n('cleanliness'), completeness: n('completeness'), honesty: n('honesty'), comment: fd.get('comment') });
        supervisorView();
      } else if (f.id === 'flag') {
        const fd = new FormData(f);
        await api('POST', '/api/flags', { user_id: +f.dataset.user, job_id: +fd.get('job_id'), note: fd.get('note') });
        supervisorView();
      }
    } catch (err) {
      if (btn) btn.disabled = false;
      const m = $('.msg', f); if (m) { m.className = 'msg err'; m.textContent = err.message; }
    }
  });

  document.addEventListener('input', (e) => {
    const f = e.target.form;
    if (!f || f.id !== 'addperson') return;
    if (e.target.name === 'username') e.target.dataset.touched = '1';
    if (e.target.name === 'name' && !f.elements.username.dataset.touched) f.elements.username.value = e.target.value.trim().split(/\s+/)[0].toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 30);
  });

  document.addEventListener('change', (e) => {
    if (e.target.name === 'job') {
      const task = e.target.closest('.task');
      task.classList.toggle('on', e.target.checked);
      $('.fields', task).hidden = !e.target.checked;
    }
  });

  document.addEventListener('click', async (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const act = b.dataset.act;
    try {
      if (b.dataset.nav) { S.nav = b.dataset.nav; S.editId = null; return route(); }
      if (b.dataset.mynav) { S.mynav = b.dataset.mynav; S.editId = null; return supervisorView(); }
      if (b.dataset.kind) { S.kind = b.dataset.kind; S.editId = null; return rerender(); }
      if (b.dataset.review) { S.review = b.dataset.review; return supervisorView(); }
      if (b.dataset.ctab) { S.cleanerTab = b.dataset.ctab; return supervisorView(); }
      if (!act) return;
      if (act === 'range') {
        const r = b.dataset.r, today = lagosToday();
        S.range = r === 'today' ? { from: today, to: today } : r === 'week' ? { from: monday(), to: today } : r === 'month' ? { from: today.slice(0, 8) + '01', to: today } : { from: '', to: '' };
        return rerender();
      }
      if (act === 'goto-record') { if (S.me.role === 'cleaner') S.nav = 'record'; else { S.nav = 'mywork'; S.mynav = 'record'; } return rerender(); }
      if (act === 'show-missed') { S.review = 'missed'; S.nav = 'check'; return supervisorView(); }
      if (act === 'logout') { await api('POST', '/api/logout'); S.me = null; return route(); }
      if (act === 'reload') return route();
      if (act === 'edit') { S.editId = +b.dataset.id; if (S.me.role === 'cleaner') S.nav = 'record'; else { S.nav = 'mywork'; S.mynav = 'record'; } return rerender(); }
      if (act === 'cancel-edit') { S.editId = null; return rerender(); }
      if (act === 'fixed') {
        const note = ($(`[data-fixnote="${b.dataset.id}"]`) || {}).value || '';
        b.disabled = true; await api('POST', `/api/flags/${b.dataset.id}/fixed`, { note }); return rerender();
      }
      if (act === 'open-cleaner') { S.cleanerId = +b.dataset.id; S.cleanerTab = b.dataset.tab || 'flags'; S.nav = 'cleaner'; return supervisorView(); }
      if (act === 'gen-pw') { const f = b.closest('form'); f.elements.password.value = genPw(); return; }
      if (act === 'rm-job') {
        if (!confirm(`Remove "${b.dataset.label}" from the list?`)) return;
        await api('POST', `/api/jobs/${b.dataset.id}/remove`); return supervisorView();
      }
      if (act === 'remove-person') {
        if (!confirm(`Remove ${b.dataset.name}? They will not be able to sign in. Their old records are kept.`)) return;
        await api('POST', `/api/cleaners/${b.dataset.id}/remove`); S.nav = 'cleaners'; return supervisorView();
      }
      if (act === 'back') { S.nav = 'cleaners'; return supervisorView(); }
      if (act === 'flag-open') { const form = b.closest('.job').nextElementSibling; form.hidden = !form.hidden; return; }
      if (act === 'flag-close') { b.closest('.flagform').hidden = true; return; }
      if (act === 'flag-save') {
        const form = b.closest('.flagform');
        try { await api('POST', '/api/flags', { user_id: +b.dataset.user, job_id: +b.dataset.job, note: $('textarea', form).value }); supervisorView(); }
        catch (err) { setMsg(form, err.message); }
        return;
      }
      if (act === 'approve' || act === 'return') {
        const card = b.closest('.rec');
        try { await api('POST', `/api/records/${b.dataset.id}/review`, { action: act, remarks: $('[data-rem]', card).value }); $('[data-rem]', card).value = ''; supervisorView(); }
        catch (err) { setMsg(card, err.message); }
        return;
      }
      if (act === 'resolve' || act === 'reopen') {
        await api('POST', `/api/flags/${b.dataset.id}/${act}`, {}); return supervisorView();
      }
      if (act === 'reset') {
        if (!confirm('Make a new temporary password? Their current password will stop working.')) return;
        const d = await api('POST', `/api/cleaners/${b.dataset.id}/reset-password`);
        $('#tempbox').innerHTML = `<p class="sub">Give this to ${esc(d.name)} privately. It is shown only once, and they must choose their own password when they sign in.</p><div class="temp">${esc(d.temp_password)}</div>`;
      }
    } catch (err) {
      if (b) b.disabled = false;
      alert(err.message);
    }
  });

  boot();
})();
