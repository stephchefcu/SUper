// SU Mini App. Plain JavaScript, no build step. Talks to /api/... on the same site (the Hosting
// site sends those to the suApi function). Attendance has no badges: events this month, weeks in a
// row and history only.
(function () {
  'use strict';
  const tg = window.Telegram && window.Telegram.WebApp && window.Telegram.WebApp.initData ? window.Telegram.WebApp : null;
  const qs = new URLSearchParams(location.search);
  const DEV_USER = qs.get('dev'); // only works when the server runs with DEV_FAKE_AUTH=on (local testing)
  const $screen = document.getElementById('screen'), $tabs = document.getElementById('tabs'), $toast = document.getElementById('toast');
  const calm = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const S = { me: null, tab: 'checkin', poll: null, reportKind: 'lw', reportDept: 'internal', form: { branch: null, minutes: 120, clubId: null, post: false, schedule: false } };

  // ── helpers ────────────────────────────────────────────────────────────────
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const OFF = 5 * 3600000; // Tashkent is UTC+5
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const loc = (ms) => new Date(ms + OFF);
  const hhmm = (ms) => { const d = loc(ms); return String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0'); };
  const dayKey = (ms) => { const d = loc(ms); return d.getUTCFullYear() * 400 + d.getUTCMonth() * 32 + d.getUTCDate(); };
  function when(ms, end) {
    const d = loc(ms), today = dayKey(Date.now());
    const k = dayKey(ms), label = k === today ? 'Today' : k === dayKey(Date.now() + 86400000) ? 'Tomorrow' : `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MON[d.getUTCMonth()]}`;
    return `${label} · ${hhmm(ms)}${end ? '–' + hhmm(end) : ''}`;
  }
  const ord = (n) => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th'));
  function toast(text, ms = 2600) { $toast.textContent = text; $toast.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => { $toast.classList.remove('show'); }, ms); }
  const haptic = (kind) => { try { if (tg && tg.HapticFeedback) { kind === 'success' || kind === 'error' ? tg.HapticFeedback.notificationOccurred(kind) : tg.HapticFeedback.impactOccurred('light'); } } catch (e) { /* older Telegram */ } };
  function paint(color) { try { if (tg) { tg.setHeaderColor(color); tg.setBackgroundColor(color); } } catch (e) { /* older Telegram */ } document.body.style.background = color; }
  function openTg(url) { if (tg && tg.openTelegramLink) { tg.openTelegramLink(url); } else { window.open(url, '_blank'); } }
  function openLink(url) { if (tg && tg.openLink) { tg.openLink(url); } else { window.open(url, '_blank'); } }
  function back(fn) {
    if (!tg || !tg.BackButton) { return; }
    tg.BackButton.offClick(back.fn || (() => {}));
    if (fn) { back.fn = fn; tg.BackButton.onClick(fn); tg.BackButton.show(); } else { tg.BackButton.hide(); }
  }

  async function api(route, body) {
    const headers = { 'content-type': 'application/json' };
    if (tg) { headers['x-telegram-init-data'] = tg.initData; } else if (DEV_USER) { headers['x-dev-user'] = DEV_USER; }
    let r, j;
    try { r = await fetch('/api/' + route, { method: 'POST', headers, body: JSON.stringify(body || {}) }); j = await r.json(); } catch (e) { throw new Error("Can't reach SU. Check your internet and try again."); }
    if (!r.ok) { const err = new Error(j.error || 'Something went wrong'); err.status = r.status; throw err; }
    return j;
  }

  // ── icons (stroke icons, no emoji) ─────────────────────────────────────────
  const I = (d, size = 16, color = 'currentColor', w = 2) => `<svg class="ic" width="${size}" height="${size}" style="width:${size}px;height:${size}px" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const P = {
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    users: '<circle cx="9" cy="7" r="4"/><path d="M3 21v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/><path d="M21 21v-2a4 4 0 0 0-3-3.85"/>',
    pin: '<path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/>',
    cal: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 11h18"/>',
    qr: '<path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 18h2v2h-2z"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    mega: '<path d="M3 11v2a1 1 0 0 0 1 1h3l5 4V6L7 10H4a1 1 0 0 0-1 1z"/><path d="M16 8.5a5 5 0 0 1 0 7"/><path d="M19 6a8.5 8.5 0 0 1 0 12"/>',
    send: '<path d="M21 4L3 11l6 2 2 6 3-4 5 4z"/><path d="M9 13l8-6"/>',
    medal: '<circle cx="12" cy="9" r="6"/><path d="M8.5 14L7 22l5-3 5 3-1.5-8"/>',
    lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
    unlock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.5-2"/>',
    flame: '<path d="M12 3c1 3.5 5 5.5 5 10a5 5 0 0 1-10 0c0-2 1-3.5 2-4.5.5 1.5 1.5 2.5 3 2.5-1-3 0-5.5 0-8z"/>',
    arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    back: '<path d="M19 12H5M11 18l-6-6 6-6"/>',
    screen: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
    list: '<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/>',
    down: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
    alert: '<circle cx="12" cy="12" r="9"/><path d="M12 8v4M12 16h.01"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    shield: '<path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
    chevron: '<path d="M9 6l6 6-6 6"/>',
    edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13 7l4 4"/>',
    repeat: '<path d="M17 2l3 3-3 3"/><path d="M4 11V9a4 4 0 0 1 4-4h12"/><path d="M7 22l-3-3 3-3"/><path d="M20 13v2a4 4 0 0 1-4 4H4"/>',
  };
  const brand = () => `<div class="brand"><img src="/app/logo.jpg" alt="Student Union logo" class="logo"><div><b>Student Union</b><span>SATashkent</span></div></div>`;

  // ── tabs ───────────────────────────────────────────────────────────────────
  function tabsFor(me) {
    const t = [['checkin', 'Check in', P.qr], ['me', 'Me', P.user], ['events', 'Events', P.cal]];
    if (me && me.role !== 'student') { t.push(['org', 'Organize', P.plus], ['report', 'Reports', P.chart]); }
    if (me && me.role === 'admin') { t.push(['people', 'People', P.users]); }
    // only the parts the server says are ready
    return me && Array.isArray(me.tabs) ? t.filter(([id]) => me.tabs.includes(id)) : t;
  }
  function drawTabs(show) {
    $tabs.hidden = !show;
    if (!show) { return; }
    $tabs.innerHTML = tabsFor(S.me).map(([id, label, icon]) => `<button type="button" data-tab="${id}" class="${S.tab === id ? 'on' : ''}" ${S.tab === id ? 'aria-current="page"' : ''}>${I(icon, 22)}${label}</button>`).join('');
  }
  $tabs.addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) { haptic(); go(b.dataset.tab); } });

  function stopPoll() { if (S.poll) { clearInterval(S.poll); S.poll = null; } }
  function view(html, opts = {}) {
    stopPoll();
    back(opts.back || null);
    $screen.className = (opts.red ? 'red' : opts.flush ? 'flush' : '') + (opts.tabs === false ? ' notabs' : '');
    paint(opts.red ? '#A6172B' : '#FFF9F9');
    $screen.innerHTML = html;
    $screen.querySelectorAll(':scope > *:not(.livescreen):not(.sheet):not(.loading), .livescreen > *, .sheet > *').forEach((el, i) => {
      el.classList.add('enter'); el.style.setProperty('--i', Math.min(i, 7));
    });
    drawTabs(opts.tabs !== false);
    window.scrollTo(0, 0);
  }
  const loading = () => view(`<div class="loading"><img src="/app/logo.jpg" alt="Loading" class="logo-lg"></div>`, { tabs: !!S.me });
  function failed(err, retry) {
    view(`${brand()}<div class="card center" style="display:flex;flex-direction:column;gap:12px;align-items:center;padding:28px 18px">${I(P.alert, 40, '#A6172B')}<b>${esc(err.message)}</b><button class="btn sm" data-act="retry">Try again</button></div>`, { tabs: !!S.me });
    S.retry = retry;
  }

  // one click handler for every screen: buttons carry data-act
  $screen.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b || b.disabled) { return; }
    const fn = ACT[b.dataset.act];
    if (fn) { haptic(); fn(b); }
  });
  const ACT = {
    retry: () => S.retry && S.retry(),
    scanqr: () => scanWithTelegram(),
    came: (b) => came(b.dataset.id, false, b),
    joined: (b) => came(b.dataset.id, true, b),
    joinch: (b) => openTg(b.dataset.url),
    tab: (b) => go(b.dataset.to),
    reg: (b) => register(b.dataset.id, false, b),
    regjoined: (b) => register(b.dataset.id, true, b),
    unreg: (b) => unregister(b.dataset.id, b),
    live: (b) => live(b.dataset.id),
    event: (b) => eventInfo(b.dataset.id, b.dataset.from),
    branch: (b) => { S.form.branch = b.dataset.v; drawForm(); },
    dur: (b) => { S.form.minutes = Number(b.dataset.v); drawForm(); },
    create: (b) => createEvent(b),
    toggle: (b) => toggleCheckin(b.dataset.id, b.dataset.mode, b),
    csv: (b) => sendCsv(b.dataset.id, b),
    link: (b) => shareLink(b.dataset.url, b.dataset.title),
    edit: () => editForm(),
    saveedit: (b) => saveEdit(b),
    repeat: () => repeatEvent(),
    sendmsg: (b) => sendMessage(b),
    del: (b) => deleteEvent(b.dataset.id, b.dataset.title, Number(b.dataset.n), b),
    projector: (b) => openLink(b.dataset.url),
    period: (b) => { S.reportKind = b.dataset.k; report(); },
    dept: (b) => { S.reportDept = b.dataset.d; report(); },
    rcsv: (b) => reportCsv(b),
    person: (b) => person(b.dataset.uid),
    more: (b) => morePeople(b),
    setadmin: (b) => setAdmin(b.dataset.uid, b.dataset.on === '1', b),
  };

  function go(tab) {
    S.tab = tab;
    ({ checkin: home, me, events, org, report, people })[tab]();
  }

  // ── check in ───────────────────────────────────────────────────────────────
  function home() {
    const s = S.me.stats;
    view(`${brand()}
      <div class="hero" style="gap:10px">
        <span class="pill glass">${I(P.qr, 14, '#fff')} Check in</span>
        <h1 style="font-size:26px">At an SU event?</h1>
        <p style="margin:0;color:var(--red-tint);line-height:1.5">Scan the QR code the organizer shows with your phone camera, then tap <b>I came</b>.</p>
      </div>
      ${tg && tg.showScanQrPopup ? `<button class="btn" data-act="scanqr">${I(P.qr, 20, '#fff')} Scan QR code</button>` : ''}
      <div class="card row">
        <div class="badge-ic">${I(P.medal, 26, '#9A5B1E')}</div>
        <div class="grow"><b>${s.month} event${s.month === 1 ? '' : 's'} this month</b><span>${s.total} in total${s.streak ? ` · ${s.streak} week${s.streak === 1 ? '' : 's'} in a row` : ''}</span></div>
      </div>`);
  }
  function scanWithTelegram() {
    tg.showScanQrPopup({ text: 'Scan the QR the organizer shows' }, (text) => {
      const m = /startapp=(c[A-Za-z0-9]{20}_\d{6})|start=(c[A-Za-z0-9]{20}_\d{6})/.exec(text || '');
      if (!m) { toast("That isn't an SU check-in code"); return false; }
      tg.closeScanQrPopup();
      scan(m[1] || m[2]);
      return true;
    });
  }
  async function scan(param) {
    S.tab = 'checkin';
    loading();
    let r;
    try { r = await api('scan', { param }); } catch (e) { return failed(e, () => scan(param)); }
    if (!r.ok) { return problem(r.error, r.event, r.opensAt); }
    const ev = r.event;
    view(`${brand()}
      <div class="hero">
        <span class="pill glass"><span class="dot"></span>Check-in open</span>
        <h1>${esc(ev.title)}</h1>
        <div class="meta">
          ${ev.club ? `<div>${I(P.users, 16, '#fff')}${esc(ev.club)}</div>` : ''}
          <div>${I(P.pin, 16, '#fff')}${esc([ev.branch, ev.place].filter(Boolean).join(' · ') || 'SU event')}</div>
          <div>${I(P.cal, 16, '#fff')}${esc(when(ev.startsAt, ev.endsAt))}</div>
        </div>
      </div>
      <div class="came-wrap">
        <p class="muted" style="margin:0;font-size:16px">Are you here? Tap to get counted</p>
        <button class="came" data-act="came" data-id="${ev.id}" aria-label="I came">${I(P.check, 52, '#fff', 2.4)}<span>I came</span></button>
      </div>
      ${r.counted ? `<div class="card row" style="justify-content:center;padding:12px 14px">${I(P.users, 18, '#A6172B')}<span><b>${r.counted} ${r.counted === 1 ? 'person' : 'people'}</b> already counted</span></div>` : ''}`, { tabs: false });
  }
  async function came(eventId, fresh, btn) {
    if (btn) { btn.disabled = true; }
    let r;
    try { r = await api('came', { eventId, fresh }); } catch (e) { if (btn) { btn.disabled = false; } return toast(e.message); }
    if (r.ok) { return counted(r.event, r.stats); }
    if (r.error === 'channel') {
      if (fresh) { haptic('error'); toast("I can't see you in the channel yet. Join it, then tap again."); if (btn) { btn.disabled = false; } return; }
      return joinScreen(r.channelUrl, 'joined', eventId);
    }
    problem(r.error, r.event);
  }
  function joinScreen(url, act, id) {
    const ch = (S.me && S.me.channel) || '@SATashkent_SU';
    view(`${brand()}
      <div class="steps" aria-hidden="true"><span class="on"></span><span class="on"></span><span></span></div>
      <div class="join-mid">
        <div class="icon-tile">${I(P.mega, 48, '#A6172B')}</div>
        <h1 style="font-size:30px">One last step</h1>
        <p>Join our channel and ${act === 'joined' ? 'your attendance is counted' : 'your sign-up is saved'}. Every SU event and announcement is posted there.</p>
        <div class="card row" style="width:100%;text-align:left"><img src="/app/logo.jpg" alt="" class="logo" style="width:52px;height:52px"><div class="grow"><b style="font-size:15px">Student Union | SATashkent</b><span>${esc(ch)} · Telegram channel</span></div></div>
      </div>
      <div style="display:flex;flex-direction:column;gap:10px">
        <button class="btn" data-act="joinch" data-url="${esc(url)}">${I(P.send, 20, '#fff')} Join the channel</button>
        <button class="btn outline" data-act="${act}" data-id="${id}">${I(P.check, 20, '#A6172B', 2.2)} I've joined</button>
        <p class="small muted center" style="margin:4px 0 0">Already a member? You'll never see this screen again.</p>
      </div>`, { tabs: false, flush: true });
  }
  function counted(ev, s) {
    haptic('success');
    $toast.classList.remove('show');
    const colors = ['#FFFFFF', '#FFE3E8', '#F7E6D4', '#FFFFFF', '#FDECEF'];
    const confetti = calm() ? '' : `<div class="confetti" aria-hidden="true">${Array.from({ length: 22 }, (_, k) => {
      const a = (k / 22) * Math.PI * 2 + Math.random() * 0.3, dist = 110 + Math.random() * 90;
      return `<i style="--x:${Math.round(Math.cos(a) * dist)}px;--y:${Math.round(Math.sin(a) * dist * 0.8 + 60)}px;--r:${Math.round(Math.random() * 540 - 270)}deg;--d:${200 + Math.round(Math.random() * 120)}ms;background:${colors[k % colors.length]}"></i>`;
    }).join('')}</div>`;
    S.me.stats = s;
    view(`<div class="counted-top">${confetti}
        <div class="check-big"><svg width="60" height="60" viewBox="0 0 24 24" fill="none" stroke="#A6172B" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path class="draw" pathLength="1" d="M5 12.5l4.5 4.5L19 7.5"/></svg></div>
        <h1>You're counted!</h1>
        <p>${esc([ev.title, ev.branch].filter(Boolean).join(' · '))} · ${hhmm(Date.now())}</p>
      </div>
      <div class="sheet">
        <div class="stats3">
          <div class="stat"><b style="color:var(--red)">${ord(s.total)}</b><span>SU event</span></div>
          <div class="stat"><b>${s.month}</b><span>this month</span></div>
          <div class="stat"><b style="display:flex;align-items:center;gap:4px">${s.streak}${I(P.flame, 20, '#E8590C')}</b><span>week${s.streak === 1 ? '' : 's'} in a row</span></div>
        </div>
        <div style="flex:1"></div>
        <button class="btn dark" data-act="tab" data-to="me">See my attendance ${I(P.arrow, 20, '#fff')}</button>
      </div>`, { red: true, tabs: false });
  }
  function problem(code, ev, opensAt) {
    const title = ev ? esc(ev.title) : '';
    const M = {
      expired: ['This QR code has expired', "It changes every 30 seconds. Scan the one on the organizer's screen again.", P.clock],
      tooMany: ['Too many wrong codes', "Wait 10 minutes, then scan the QR code on the organizer's screen.", P.clock],
      closed: [opensAt ? 'Check-in opens soon' : 'Check-in is closed', opensAt ? `Check-in for ${title} opens ${when(opensAt)}.` : `Check-in for ${title} has closed.`, P.lock],
      already: ["You're already counted", `You checked in to ${title}. See you at the next one!`, P.check],
      scan: ['Scan the QR again', "It's been a while since you scanned. Scan the code again, then tap I came.", P.qr],
      cancelled: ['This event was cancelled', title, P.alert],
      notfound: ['Event not found', 'This QR code is not for a current SU event.', P.alert],
    }[code] || ['Something went wrong', 'Please scan the QR code again.', P.alert];
    view(`${brand()}<div class="join-mid"><div class="icon-tile">${I(M[2], 44, '#A6172B')}</div><h1 style="font-size:26px">${M[0]}</h1><p>${M[1]}</p></div>
      ${tg && tg.showScanQrPopup && code !== 'already' ? `<button class="btn" data-act="scanqr">${I(P.qr, 20, '#fff')} Scan again</button>` : ''}`);
  }

  // ── me ─────────────────────────────────────────────────────────────────────
  async function me() {
    loading();
    try { S.me = await api('me'); } catch (e) { return failed(e, me); }
    const s = S.me.stats, now = Date.now(), d = loc(now);
    const todayIdx = (d.getUTCDay() + 6) % 7;
    const initials = esc(S.me.user.name.trim().split(/\s+/).map((w) => Array.from(w)[0] || '').slice(0, 2).join('').toUpperCase() || '?');
    const since = s.memberSince ? `${MONTHS[loc(s.memberSince).getUTCMonth()]} ${loc(s.memberSince).getUTCFullYear()}` : '';
    const roleTag = S.me.role === 'admin' ? '<span class="pill dark">SU admin</span>' : S.me.role === 'leader' ? `<span class="pill dark">Leader · ${esc(S.me.clubs.map((c) => c.name).join(', '))}</span>` : '';
    view(`<div class="row">
        <div style="width:48px;height:48px;border-radius:50%;background:var(--red-soft);color:var(--red-dark);display:flex;align-items:center;justify-content:center;font-weight:700">${initials}</div>
        <div class="grow"><h1 style="font-size:22px">${esc(S.me.user.name)}</h1>${since ? `<span>Member since ${since}</span>` : ''}</div>${roleTag}
      </div>
      <div class="month">
        <div class="row" style="justify-content:space-between;align-items:flex-end">
          <div><div class="small" style="color:var(--red-tint)">${MONTHS[d.getUTCMonth()]}</div><div class="big">${s.month} event${s.month === 1 ? '' : 's'}</div></div>
          <div style="text-align:right"><div class="small" style="color:var(--red-tint)">All time</div><div style="font-family:var(--head);font-size:22px;font-weight:700">${s.total}</div></div>
        </div>
        <div class="week">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((x) => `<span>${x}</span>`).join('')}
          ${[0, 1, 2, 3, 4, 5, 6].map((i) => `<i class="${s.thisWeekDays.includes(i) ? 'on' : ''} ${i === todayIdx ? 'today' : ''}"></i>`).join('')}</div>
        <span class="small" style="color:var(--red-tint)">This week · white = you came${s.streak ? ` · ${s.streak} week${s.streak === 1 ? '' : 's'} in a row` : ''}</span>
      </div>
      <h2 class="sec">History</h2>
      ${s.history.length ? `<div class="list">${s.history.map((h) => { const x = loc(h.startsAt); return `<div><span class="date">${x.getUTCDate()}<small>${MON[x.getUTCMonth()]}</small></span><div class="grow"><b>${esc(h.title)}</b><span>${esc([h.club, h.branch].filter(Boolean).join(' · '))}</span></div>${I(P.check, 18, '#1E8E5A', 2.4)}</div>`; }).join('')}</div>`
        : `<div class="card empty">No events yet. Scan the QR at your first SU event!</div>`}`);
  }

  // ── events (students) ──────────────────────────────────────────────────────
  async function events() {
    loading();
    let r;
    try { r = await api('events'); } catch (e) { return failed(e, events); }
    const list = r.events.map((e) => {
      const x = loc(e.startsAt);
      const act = e.myStatus === 'came' ? `<span class="chip on" style="width:96px;text-align:center">Came ✓</span>`
        : e.myStatus === 'going' ? `<button class="chip on" style="width:96px" data-act="unreg" data-id="${e.id}">Signed up</button>`
        : e.myStatus === 'waitlist' ? `<button class="chip" style="width:96px" data-act="unreg" data-id="${e.id}">Waitlist</button>`
        : `<button class="chip" style="width:96px" data-act="reg" data-id="${e.id}">${e.full ? 'Waitlist' : 'Sign up'}</button>`;
      return `<div><span class="date">${x.getUTCDate()}<small>${MON[x.getUTCMonth()]}</small></span><div class="grow"><b>${esc(e.title)}</b><span>${esc(when(e.startsAt, e.endsAt))}${e.branch ? ' · ' + esc(e.branch) : ''}</span>${e.checkinOpen ? '<span style="color:var(--green);font-weight:600">Check-in open now</span>' : ''}</div>${act}</div>`;
    }).join('');
    view(`${brand()}<h1 style="font-size:24px">Upcoming events</h1>
      ${r.events.length ? `<div class="list">${list}</div><p class="small muted center" style="margin:0">Tap Signed up to cancel. At the event, scan the QR and tap I came.</p>` : `<div class="card empty">No events planned right now. Watch the channel for new ones.</div>`}`);
  }
  async function register(eventId, fresh, btn) {
    if (btn) { btn.disabled = true; }
    let r;
    try { r = await api('register', { eventId, fresh }); } catch (e) { if (btn) { btn.disabled = false; } return toast(e.message); }
    if (r.error === 'channel') {
      if (fresh) { haptic('error'); toast("I can't see you in the channel yet. Join it, then tap again."); if (btn) { btn.disabled = false; } return; }
      return joinScreen(r.channelUrl, 'regjoined', eventId);
    }
    if (!r.ok) { if (btn) { btn.disabled = false; } return toast('This event is no longer open for sign-ups.'); }
    haptic('success');
    toast(r.status === 'going' ? "You're signed up! See you there." : `The event is full, so you're on the waitlist (#${r.pos}).`);
    S.tab = 'events'; events();
  }
  async function unregister(eventId, btn) {
    btn.disabled = true;
    try { await api('cancel', { eventId }); toast('Your sign-up is cancelled.'); events(); } catch (e) { btn.disabled = false; toast(e.message); }
  }

  // ── organize (SU admins and club leaders) ──────────────────────────────────
  async function org() {
    loading();
    try { S.org = await api('org/events'); } catch (e) { return failed(e, org); }
    const f = S.form;
    if (!f.branch) { f.branch = S.org.branches[0]; }
    // SU admins start with an SU event (open to everyone); club leaders with their club
    if (!f.clubId) { f.clubId = S.org.canSuEvent ? 'su' : S.org.clubs.length ? S.org.clubs[0].id : null; }
    const evs = S.org.events.map((e) => {
      const tag = e.status === 'cancelled' ? '<span class="pill soft">Cancelled</span>' : e.checkinOpen ? '<span class="pill live"><span class="dot"></span>Live</span>' : e.endsAt < Date.now() ? '<span class="pill soft">Ended</span>' : '<span class="pill soft">Planned</span>';
      return `<button class="evrow" data-act="live" data-id="${e.id}" style="background:none;border:none;text-align:left;width:100%"><div class="grow"><b>${e.kind === 'event' ? '⭐ ' : ''}${esc(e.title)}</b><span>${esc(when(e.startsAt))} · ${esc(e.kind === 'event' ? 'SU event' : e.club || '')}${e.branch ? ' · ' + esc(e.branch) : ''} · ${e.counted} counted</span></div>${tag}</button>`;
    }).join('');
    view(`<div class="row"><img src="/app/logo.jpg" alt="Student Union logo" class="logo"><h1 style="font-size:24px;flex:1">Events</h1><span class="pill dark">${S.me.role === 'admin' ? 'SU admin' : 'Club leader'}</span></div>
      <div class="card" id="form" style="display:flex;flex-direction:column;gap:12px"></div>
      <h2 class="sec">Today and upcoming</h2>
      ${S.org.events.length ? `<div class="list">${evs}</div>` : `<div class="card empty">No events yet. Start one above.</div>`}`);
    drawForm();
  }
  function drawForm() {
    const f = S.form, o = S.org, box = document.getElementById('form');
    if (!box) { return; }
    const keep = (id) => { const x = document.getElementById(id); return x ? x.value : ''; };
    const vals = { title: keep('f-title') || f.title || '', club: keep('f-clubname') || '', place: keep('f-place') || f.place || '', when: keep('f-when') || f.when || '', seats: keep('f-seats') || f.seats || '' };
    const su = f.clubId === 'su';
    // SU events and club meetings are on Sundays: when planning, start from the next Sunday (it can still be changed)
    if (f.schedule && !vals.when && o.nextSunday) { vals.when = o.nextSunday.replace(' ', 'T'); }
    const clubs = (o.canSuEvent ? `<option value="su" ${su ? 'selected' : ''}>⭐ SU event · open to everyone</option>` : '')
      + o.clubs.map((c) => `<option value="${c.id}" ${String(f.clubId) === String(c.id) ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
    box.innerHTML = `<h2 style="font-size:17px">${f.schedule ? 'Plan an event' : 'Start an event now'}</h2>
      <div class="field"><label for="f-title">Title</label><input id="f-title" class="input" maxlength="80" placeholder="Zakovat quiz league" value="${esc(vals.title)}"></div>
      <div class="field"><label for="f-club">${o.canSuEvent ? 'Who runs it' : 'Club'}</label>
        ${o.clubs.length || o.canSuEvent ? `<select id="f-club" class="input">${clubs}${o.canAddClub ? '<option value="new">+ New club…</option>' : ''}</select>` : ''}
        ${o.canAddClub && ((!o.clubs.length && !o.canSuEvent) || f.clubId === 'new') ? `<input id="f-clubname" class="input" maxlength="40" placeholder="Club name, e.g. Debate" value="${esc(vals.club)}">` : ''}
        <span class="small muted">${su ? 'Open to everyone, also guests from other schools.' : 'A club meeting, for SATashkent students.'} Events are on Sundays.</span></div>
      <div class="field"><span class="lab">Branch</span><div class="chips fit">${o.branches.map((b) => `<button type="button" class="chip ${f.branch === b ? 'on' : ''}" data-act="branch" data-v="${esc(b)}">${esc(b)}</button>`).join('')}</div></div>
      <div class="field"><span class="lab">How long</span><div class="chips">${[[60, '1 h'], [90, '1.5 h'], [120, '2 h'], [180, '3 h']].map(([v, l]) => `<button type="button" class="chip ${f.minutes === v ? 'on' : ''}" data-act="dur" data-v="${v}">${l}</button>`).join('')}</div></div>
      <label class="check"><input type="checkbox" id="f-schedule" ${f.schedule ? 'checked' : ''}> Plan it for later (and let students sign up)</label>
      ${f.schedule ? `<div class="field"><label for="f-when">Starts</label><input id="f-when" type="datetime-local" class="input" value="${esc(vals.when)}"></div>
        <div class="field"><label for="f-place">Place (optional)</label><input id="f-place" class="input" maxlength="100" placeholder="Room 204" value="${esc(vals.place)}"></div>
        <div class="field"><label for="f-seats">Seat limit (0 = no limit)</label><input id="f-seats" type="number" min="0" class="input" value="${esc(vals.seats || '0')}"></div>
        <label class="check"><input type="checkbox" id="f-post" ${f.post ? 'checked' : ''}> Post it to the SU channel</label>` : ''}
      <p id="f-err" class="err" hidden></p>
      <button class="btn sm" data-act="create">${I(P.qr, 20, '#fff')} ${f.schedule ? 'Save event' : 'Start and show QR'}</button>`;
    const sel = document.getElementById('f-club');
    if (sel) { sel.onchange = () => { f.clubId = sel.value; drawForm(); }; }
    document.getElementById('f-schedule').onchange = (e) => { f.title = keep('f-title'); f.schedule = e.target.checked; drawForm(); };
    const post = document.getElementById('f-post');
    if (post) { post.onchange = (e) => { f.post = e.target.checked; }; }
  }
  /** The sign-up link: Telegram's share sheet (pick a chat or group), and copied for posts elsewhere. */
  function shareLink(url, title) {
    try { if (navigator.clipboard) { navigator.clipboard.writeText(url).then(() => toast('Sign-up link copied. Paste it in posts.'), () => {}); } } catch (e) { /* not allowed here */ }
    openTg(`https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(title || '')}`);
  }
  async function createEvent(btn) {
    const f = S.form, err = document.getElementById('f-err');
    const val = (id) => { const x = document.getElementById(id); return x ? x.value.trim() : ''; };
    const body = { title: val('f-title'), branch: f.branch, minutes: f.minutes, post: f.schedule && f.post };
    if (f.clubId && f.clubId !== 'new') { body.clubId = f.clubId; } else { body.clubName = val('f-clubname'); }
    if (f.schedule) { body.startsAt = val('f-when'); body.place = val('f-place'); body.seats = Number(val('f-seats') || 0); }
    const bad = body.title.length < 2 ? 'Give the event a title.' : (!body.clubId && !body.clubName) ? 'Pick a club.' : (f.schedule && !body.startsAt) ? 'Pick when it starts.' : '';
    if (bad) { err.textContent = bad; err.hidden = false; return; }
    btn.disabled = true;
    try {
      const r = await api('org/create', body);
      S.form = { branch: f.branch, minutes: 120, clubId: f.clubId === 'new' ? null : f.clubId, post: false, schedule: false };
      if (!f.schedule) { return live(r.event.id); }
      org();
      // the warning stays on screen: no share sheet over it (the link is also on the event's screen)
      if (r.posted === false) { return toast("Saved, but I couldn't post to the channel. Is the bot an admin there?", 4000); }
      toast('Event saved.');
      if (r.signUpLink) { shareLink(r.signUpLink, r.event.title); }
    } catch (e) { btn.disabled = false; err.textContent = e.message; err.hidden = false; }
  }

  // live QR screen: refreshes every second, swaps the QR when it changes
  async function live(id) {
    S.tab = 'org';
    let d;
    try { d = await api('org/live', { eventId: id, first: true }); } catch (e) { return failed(e, () => live(id)); }
    const ev = d.event;
    view(`<div class="livescreen">
        <div class="row" style="justify-content:space-between">
          <button class="icon-btn" data-act="tab" data-to="org" aria-label="Back to events">${I(P.back, 20, '#fff')}</button>
          <span class="pill glass" id="lv-status"></span>
        </div>
        <div class="center" style="display:flex;flex-direction:column;gap:4px"><h1>${esc(ev.title)}</h1><span style="color:var(--red-tint)" class="small">Scan with your phone camera, then tap I came</span></div>
        <div class="qr-card">
          <div id="lv-qr"></div>
          <div style="width:100%;display:flex;flex-direction:column;gap:6px" id="lv-timer"><div class="bar" style="height:8px"><i id="lv-bar" style="width:100%"></i></div>
          <span class="small muted center">New QR every 30 s, so photos sent to friends stop working</span></div>
        </div>
        <div class="count-big"><b id="lv-count">${d.counted}</b><span>people<br>counted</span></div>
        <div class="grid2" id="lv-actions"></div>
        <button class="btn ghost-w sm" data-act="event" data-id="${ev.id}" data-from="live">${I(P.list, 18, '#fff')} Event page: edit, message, who came</button>
        <button class="btn ghost-w sm" data-act="csv" data-id="${ev.id}">${I(P.down, 18, '#fff')} Send attendance list to my chat</button>
        ${d.signUpLink ? `<button class="btn ghost-w sm" data-act="link" data-url="${esc(d.signUpLink)}" data-title="${esc(ev.title)}">${I(P.send, 18, '#fff')} Share sign-up link</button>` : ''}
        ${d.canDelete ? `<button class="btn ghost-w sm" data-act="del" data-id="${ev.id}" data-title="${esc(ev.title)}" data-n="${d.counted}">${I(P.trash, 18, '#fff')} Delete event</button>` : ''}
      </div>`, { red: true, tabs: false, back: () => go('org') });
    let shown = '', lastCount = d.counted, lastLeft = 0, lastActions = '';
    const paintLive = (x) => {
      const $count = document.getElementById('lv-count');
      if (!$count) { return; } // left the screen while a request was in flight
      if (x.counted !== lastCount) {
        $count.textContent = x.counted;
        if (x.counted > lastCount && !calm() && $count.animate) { $count.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.16)' }, { transform: 'scale(1)' }], { duration: 280, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' }); haptic(); }
        lastCount = x.counted;
      }
      const status = x.open ? `<span class="dot"></span>${x.event.checkin === 'open' ? 'Check-in open' : `Check-in open until ${hhmm(x.event.endsAt + 30 * 60000)}`}` : `${I(P.lock, 14, '#fff')} Check-in closed`;
      const $status = document.getElementById('lv-status');
      if ($status.dataset.v !== status) { $status.innerHTML = status; $status.dataset.v = status; }
      document.getElementById('lv-timer').style.visibility = x.open ? 'visible' : 'hidden';
      // the bar empties over 30 s; when a new code starts, jump back to full without animating backwards
      const $bar = document.getElementById('lv-bar');
      if (x.leftMs > lastLeft + 500) { $bar.style.transition = 'none'; $bar.style.transform = `scaleX(${x.leftMs / 30000})`; void $bar.offsetWidth; $bar.style.transition = ''; }
      else { $bar.style.transform = `scaleX(${Math.max(0, (x.leftMs - 1000) / 30000)})`; }
      lastLeft = x.leftMs;
      if (x.open && x.step !== shown) {
        document.getElementById('lv-qr').innerHTML = `<div class="qr-box${shown ? ' qr-in' : ''}" role="img" aria-label="Check-in QR code">${x.svg}<img src="/app/logo.jpg" alt=""></div>`;
        shown = x.step;
      } else if (!x.open && shown !== 'closed') {
        document.getElementById('lv-qr').innerHTML = `<div class="qr-closed qr-in">${x.event.opensAt ? `Check-in opens ${esc(when(x.event.opensAt))}` : 'Check-in is closed'}</div>`;
        shown = 'closed';
      }
      const actions =
        (x.screenUrl ? `<button class="btn ghost-w sm" data-act="projector" data-url="${esc(x.screenUrl)}">${I(P.screen, 18, '#fff')} Projector</button>` : '') +
        (x.open ? `<button class="btn dark sm" data-act="toggle" data-id="${x.event.id}" data-mode="closed" style="${x.screenUrl ? '' : 'grid-column:span 2'}">${I(P.lock, 18, '#fff')} Close check-in</button>`
          : `<button class="btn dark sm" data-act="toggle" data-id="${x.event.id}" data-mode="open" style="${x.screenUrl ? '' : 'grid-column:span 2'}">${I(P.unlock, 18, '#fff')} Open check-in now</button>`);
      // rebuilt only when it changes, so a tap never lands on a button being replaced
      if (actions !== lastActions) { document.getElementById('lv-actions').innerHTML = actions; lastActions = actions; }
    };
    paintLive(d);
    let busy = false;
    S.poll = setInterval(async () => {
      if (busy || document.hidden) { return; }
      busy = true;
      try { paintLive(await api('org/live', { eventId: id })); } catch (e) { /* keep the last QR; try again next second */ } finally { busy = false; }
    }, 1000);
  }
  // a list that opens and closes: a few faces and the count when closed, everyone when opened
  function fold(title, people, row, empty) {
    if (!people.length) { return `<div class="card empty">${esc(empty || '')}</div>`; }
    const faces = people.slice(0, 4).map((p) => avatar(p.name, 28)).join('');
    return `<details class="fold"><summary><div class="grow"><b>${esc(title)}</b><span class="small muted">${people.length} ${people.length === 1 ? 'person' : 'people'} · tap to ${'<span class="fold-open">see</span><span class="fold-close">hide</span>'}</span></div><span class="faces">${faces}</span>${I(P.chevron, 18, '#9C7C83')}</summary>
      <div class="fold-list">${people.map(row).join('')}</div></details>`;
  }
  // an event's page for organizers: who made it and when, and who came
  async function eventInfo(id, from) {
    stopPoll();
    loading();
    let r;
    try { r = await api('org/event', { eventId: id }); } catch (e) { return failed(e, () => eventInfo(id, from)); }
    S.ev = { r, from };
    const ev = r.event;
    const back = from === 'live' ? `data-act="live" data-id="${esc(ev.id)}"` : `data-act="tab" data-to="${from === 'report' ? 'report' : 'org'}"`;
    const stamp = (ms) => { const d = loc(ms); return `${when(ms)}:${String(d.getUTCSeconds()).padStart(2, '0')}`; };
    const came = r.people.filter((p) => p.came), rest = r.people.filter((p) => !p.came);
    const row = (p, i) => `<div><span class="muted small" style="width:22px">${i + 1}.</span>${avatar(p.name, 32)}<div class="grow"><b>${esc(p.name)}</b>${p.username ? `<span>${esc(p.username)}</span>` : ''}</div>${p.at ? `<span class="small muted">${esc(hhmm(p.at))}</span>` : ''}</div>`;
    view(`<div class="row"><button class="icon-btn dark" ${back} aria-label="Back">${I(P.back, 20)}</button><h1 style="font-size:20px;flex:1">Event</h1></div>
      <div class="card" style="display:flex;flex-direction:column;gap:6px">
        <h2 style="font-size:20px">${esc(ev.title)}</h2>
        <span class="small muted">${esc(when(ev.startsAt))}${ev.branch ? ' · ' + esc(ev.branch) : ''}${ev.place ? ' · ' + esc(ev.place) : ''}</span>
        <span class="small muted">${ev.kind === 'event' ? '⭐ SU event · open to everyone' : '🏷 ' + esc(ev.club || 'Club meeting')}${ev.status === 'cancelled' ? ' · cancelled' : ''}</span>
      </div>
      <div class="card" style="display:flex;align-items:center;gap:12px">
        ${r.madeBy ? avatar(r.madeBy.name, 44) : ''}
        <div class="grow" style="display:flex;flex-direction:column;gap:2px">
          <small class="muted">Made by</small>
          <b>${r.madeBy ? esc(r.madeBy.name) : 'Unknown'}${r.madeBy && r.madeBy.username ? ` <span class="muted small">@${esc(r.madeBy.username)}</span>` : ''}</b>
          ${r.createdAt ? `<span class="small muted">Created ${esc(stamp(r.createdAt))}</span>` : ''}
        </div>
      </div>
      <div class="metrics">
        <div class="metric hot"><small>Came</small><b>${r.counted}</b><span class="small">checked in</span></div>
        <div class="metric"><small>Signed up</small><b>${r.signedUp}</b><span class="small muted">before it</span></div>
      </div>
      ${fold('Who came', came, row, 'No one has checked in yet.')}
      ${rest.length ? fold("Signed up, didn't check in", rest, row) : ''}
      <button class="btn dark sm" data-act="csv" data-id="${esc(ev.id)}">${I(P.down, 18, '#fff')} Send attendance list to my chat</button>
      ${r.edit || r.repeat ? `<div class="grid2">
        ${r.edit ? `<button class="btn outline sm" data-act="edit" style="${r.repeat ? '' : 'grid-column:span 2'}">${I(P.edit, 18)} Edit</button>` : ''}
        ${r.repeat ? `<button class="btn outline sm" data-act="repeat" style="${r.edit ? '' : 'grid-column:span 2'}">${I(P.repeat, 18)} Next Sunday</button>` : ''}
      </div>` : ''}
      ${r.message ? `<h2 class="sec">Message everyone on it</h2>
      <div class="card" style="display:flex;flex-direction:column;gap:10px">
        ${r.message.reach && r.message.left ? `<textarea id="msg-text" class="input" maxlength="1000" rows="4" style="height:auto;padding:10px 12px;resize:vertical;font:inherit;font-size:16px" placeholder="We're in room 204 today. Bring a pen!"></textarea>
        <button class="btn sm" data-act="sendmsg">${I(P.send, 18, '#fff')} Send to ${r.message.reach} ${r.message.reach === 1 ? 'person' : 'people'}</button>
        <span class="small muted">Everyone signed up, waiting or who came gets it from the bot, under the event's name. ${r.message.left} message${r.message.left === 1 ? '' : 's'} left for this event.</span>`
          : `<span class="small muted">${r.message.reach ? 'This event has had the most messages it can have.' : 'No one has signed up yet, so there is no one to message.'}</span>`}
      </div>` : ''}`);
  }
  // Edit: the event's details as a form; people on it are told when the time, place or branch changes
  function editForm() {
    const { r } = S.ev, ev = r.event, e = r.edit;
    view(`<div class="row"><button class="icon-btn dark" data-act="event" data-id="${esc(ev.id)}" data-from="${esc(S.ev.from || 'org')}" aria-label="Back">${I(P.back, 20)}</button><h1 style="font-size:20px;flex:1">Edit event</h1></div>
      <div class="card" style="display:flex;flex-direction:column;gap:12px">
        <div class="field"><label for="e-title">Title</label><input id="e-title" class="input" maxlength="80" value="${esc(ev.title)}"></div>
        <div class="field"><label for="e-when">Starts</label><input id="e-when" type="datetime-local" class="input" value="${esc(e.starts.replace(' ', 'T'))}"></div>
        <div class="field"><label for="e-min">Length (minutes)</label><input id="e-min" type="number" min="10" max="1440" class="input" value="${e.minutes}"></div>
        <div class="field"><label for="e-branch">Branch</label><select id="e-branch" class="input">${e.branches.map((b) => `<option ${b === (ev.branch || 'Other / online') ? 'selected' : ''}>${esc(b)}</option>`).join('')}</select></div>
        <div class="field"><label for="e-place">Place (optional)</label><input id="e-place" class="input" maxlength="100" value="${esc(ev.place || '')}"></div>
        <div class="field"><label for="e-seats">Seat limit (0 = no limit)</label><input id="e-seats" type="number" min="0" class="input" value="${ev.seats || 0}"></div>
        <p class="small muted" style="margin:0">If you change the start, length, place or branch, everyone signed up gets a message. Raising the seat limit gives seats to the waitlist.</p>
        <p id="e-err" class="err" hidden></p>
        <button class="btn sm" data-act="saveedit">${I(P.check, 20, '#fff')} Save changes</button>
      </div>`, { back: () => eventInfo(ev.id, S.ev.from) });
  }
  async function saveEdit(btn) {
    const ev = S.ev.r.event, err = document.getElementById('e-err');
    const val = (id) => document.getElementById(id).value.trim();
    const body = { eventId: ev.id, title: val('e-title'), startsAt: val('e-when'), minutes: Number(val('e-min')), branch: val('e-branch'), place: val('e-place'), seats: Number(val('e-seats') || 0) };
    btn.disabled = true;
    try { const r = await api('org/edit', body); haptic('success'); toast(r.saved, 4000); eventInfo(ev.id, S.ev.from); } catch (e) { btn.disabled = false; err.textContent = e.message; err.hidden = false; }
  }
  // Same again next Sunday: the new-event form, filled in; the organizer checks it and saves
  function repeatEvent() {
    const x = S.ev.r.repeat;
    S.form = { title: x.title, clubId: x.clubId, branch: x.branch, minutes: x.minutes, place: x.place, seats: String(x.seats || 0), when: x.when.replace(' ', 'T'), schedule: true, post: false };
    go('org');
    toast('Filled in for next Sunday. Check it, then Save event.', 3500);
  }
  async function sendMessage(btn) {
    const { r } = S.ev, box = document.getElementById('msg-text'), text = box.value.trim();
    if (!text) { return toast('Write the message first.'); }
    if (!(await confirmed(`Send this message to ${r.message.reach} ${r.message.reach === 1 ? 'person' : 'people'}?`))) { return; }
    btn.disabled = true;
    try { const x = await api('org/message', { eventId: r.event.id, text }); haptic('success'); toast(`Sent to ${x.sent} ${x.sent === 1 ? 'person' : 'people'}.`); eventInfo(r.event.id, S.ev.from); } catch (e) { btn.disabled = false; toast(e.message, 4000); }
  }
  async function deleteEvent(id, title, counted, btn) {
    const n = counted ? ` Its ${counted} check-in${counted === 1 ? '' : 's'} will stop counting in people's history and the reports.` : '';
    if (!(await confirmed(`Delete "${title}" for good?${n} This can't be undone. To only call it off, cancel it in the bot instead.`))) { return; }
    btn.disabled = true;
    try { await api('org/delete', { eventId: id }); haptic('success'); stopPoll(); toast('Event deleted.'); go('org'); } catch (e) { btn.disabled = false; toast(e.message, 4000); }
  }
  async function toggleCheckin(id, mode, btn) {
    btn.disabled = true;
    try { await api('org/checkin', { eventId: id, mode }); haptic('success'); live(id); } catch (e) { btn.disabled = false; toast(e.message); }
  }
  async function sendCsv(id, btn) {
    btn.disabled = true;
    try { const r = await api('org/csv', { eventId: id }); toast(r.sent ? 'Sent to your chat with the bot.' : "Couldn't send it. Open the bot chat once, then try again."); } catch (e) { toast(e.message); }
    btn.disabled = false;
  }

  // ── reports ────────────────────────────────────────────────────────────────
  async function report() {
    loading();
    let r;
    try { r = await api('org/report', { kind: S.reportKind, dept: S.reportDept }); } catch (e) { return failed(e, report); }
    const vs = (k) => {
      if (!r.prev) { return ''; }
      const a = r[k], b = r.prev[k];
      const text = b ? `${a >= b ? '+' : ''}${Math.round(((a - b) / b) * 100)}% vs ${r.prev.word}` : `none ${r.prev.word}`;
      return `<span class="small ${a > b ? 'up' : ''}">${esc(text)}</span>`;
    };
    const max = Math.max(1, ...r.branches.map((b) => b.people));
    view(`<div class="row"><img src="/app/logo.jpg" alt="Student Union logo" class="logo"><div class="grow"><h1 style="font-size:22px">${esc(r.name)}</h1><span>${esc(r.label)} · ${esc(r.scope)}</span></div></div>
      ${r.all ? `<div class="seg dept" role="tablist" aria-label="Department">${[['internal', 'Internal affairs'], ['foreign', 'Foreign affairs'], ['all', 'All SU']].map(([d, l]) => `<button role="tab" aria-selected="${S.reportDept === d}" class="${S.reportDept === d ? 'on' : ''}" data-act="dept" data-d="${d}">${l}</button>`).join('')}</div>` : ''}
      <div class="seg" role="tablist">${[['tw', 'This week'], ['lw', 'Last week'], ['tm', 'This month'], ['lm', 'Last month']].map(([k, l]) => `<button role="tab" aria-selected="${S.reportKind === k}" class="${S.reportKind === k ? 'on' : ''}" data-act="period" data-k="${k}">${l}</button>`).join('')}</div>
      <div class="metrics">
        <div class="metric hot"><small>People</small><b>${r.people}</b>${vs('people')}</div>
        <div class="metric"><small>Check-ins</small><b>${r.checkins}</b>${vs('checkins')}</div>
        <div class="metric"><small>First-time</small><b>${r.firstTime}</b><span class="small muted">came to their 1st event</span></div>
        ${r.joined === null ? `<div class="metric"><small>Events</small><b>${r.events.length}</b><span class="small muted">${r.events.length ? (r.checkins / r.events.length).toFixed(1) + ' per event' : 'none yet'}</span></div>`
          : `<div class="metric"><small>Joined channel</small><b>${r.joined}</b><span class="small muted">through the bot</span></div>`}
      </div>
      ${r.branches.length ? `<div class="card" style="display:flex;flex-direction:column;gap:10px"><h2 style="font-size:14px">People by branch</h2><div class="bars">${r.branches.map((b, i) => `<span>${esc(b.name)}</span><i style="--i:${i};width:${Math.max(4, Math.round((b.people / max) * 100))}%"></i><b>${b.people}</b>`).join('')}</div></div>` : ''}
      ${r.events.length ? `<div class="list">${r.events.slice(0, 20).map((e) => `<button class="evrow" data-act="event" data-id="${esc(e.id)}" data-from="report" style="background:none;border:none;text-align:left;width:100%"><div class="grow"><b>${esc(e.title)}</b><span>${esc(when(e.startsAt))}${e.branch ? ' · ' + esc(e.branch) : ''}</span></div><b style="font-family:var(--head);font-size:18px">${e.n}</b>${I(P.chevron, 18, '#9C7C83')}</button>`).join('')}</div><p class="small muted center" style="margin:0">Tap an event to see who made it and who came.</p>` : `<div class="card empty">No events in this period.</div>`}
      ${r.top.length ? `<div class="card" style="display:flex;flex-direction:column;gap:6px"><h2 style="font-size:14px">Most active</h2>${r.top.map((t, i) => `<div class="row small"><b>${i + 1}.</b><span class="grow">${esc(t.name)}</span><span class="muted">${t.n} events</span></div>`).join('')}</div>` : ''}
      <button class="btn dark sm" data-act="rcsv">${I(P.down, 18, '#fff')} Send the full list to my chat</button>`);
  }
  async function reportCsv(btn) {
    btn.disabled = true;
    try { const r = await api('org/report-csv', { kind: S.reportKind, dept: S.reportDept }); toast(r.sent ? 'Sent to your chat with the bot.' : "Couldn't send it. Open the bot chat once, then try again."); } catch (e) { toast(e.message); }
    btn.disabled = false;
  }

  // ── people (SU admins): everyone who uses the bot, and who is an SU admin ──
  const initialsOf = (name) => esc(String(name || '').trim().split(/\s+/).map((w) => Array.from(w)[0] || '').slice(0, 2).join('').toUpperCase() || '?');
  const avatar = (name, size = 40) => `<span class="avatar" style="width:${size}px;height:${size}px;font-size:${Math.round(size * 0.36)}px">${initialsOf(name)}</span>`;
  const sinceText = (ms) => ms ? `Joined ${MON[loc(ms).getUTCMonth()]} ${loc(ms).getUTCFullYear()}` : '';
  const adminPill = (kind) => kind === 'website' ? '<span class="pill dark">Website admin</span>' : kind === 'su' ? '<span class="pill dark">SU admin</span>' : '';
  function personRow(p) {
    const sub = [p.username ? '@' + p.username : '', sinceText(p.joinedAt)].filter(Boolean).join(' · ');
    return `<button class="evrow" data-act="person" data-uid="${esc(p.uid)}">${avatar(p.name)}<div class="grow"><b>${esc(p.name)}</b>${sub ? `<span>${esc(sub)}</span>` : ''}</div>${adminPill(p.admin)}${I(P.chevron, 18, '#9C7C83')}</button>`;
  }
  function drawPeople() {
    const box = document.getElementById('pp-list');
    if (!box) { return; }
    const x = S.people;
    box.innerHTML = x.list.length ? `<div class="list">${x.list.map(personRow).join('')}</div>${x.next ? '<button class="btn outline sm" data-act="more">Show more</button>' : ''}`
      : `<div class="card empty">${x.q ? `No one called “${esc(x.q)}” uses SU yet.` : 'No one uses SU yet.'}</div>`;
  }
  async function loadPeople(q) {
    const seq = (S.peopleSeq = (S.peopleSeq || 0) + 1);
    let r;
    try { r = await api('admin/people', { q }); } catch (e) { if (seq === S.peopleSeq) { toast(e.message); } return; }
    if (seq !== S.peopleSeq) { return; } // a newer search already started
    S.people = { q, list: r.people, next: r.next };
    drawPeople();
  }
  async function people() {
    S.tab = 'people';
    const q = (S.people && S.people.q) || '';
    view(`<div class="row"><img src="/app/logo.jpg" alt="Student Union logo" class="logo"><h1 style="font-size:24px;flex:1">People</h1><span class="pill dark">SU admin</span></div>
      <p class="small muted" style="margin:0">Everyone who uses SU. Tap someone to see their attendance or make them an SU admin.</p>
      <div class="search">${I(P.search, 18, '#9C7C83')}<input id="pp-q" class="input" type="search" enterkeyhint="search" maxlength="60" placeholder="Search by name" aria-label="Search people by name" value="${esc(q)}"></div>
      <div id="pp-list" style="display:flex;flex-direction:column;gap:12px"><div class="card empty">Loading…</div></div>`);
    const input = document.getElementById('pp-q');
    input.addEventListener('input', () => { clearTimeout(people.t); people.t = setTimeout(() => loadPeople(input.value.trim()), 350); });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); clearTimeout(people.t); input.blur(); loadPeople(input.value.trim()); } });
    await loadPeople(q);
  }
  async function morePeople(btn) {
    const x = S.people;
    btn.disabled = true;
    let r;
    try { r = await api('admin/people', { q: x.q, after: x.next }); } catch (e) { btn.disabled = false; return toast(e.message); }
    S.people = { q: x.q, list: x.list.concat(r.people.filter((p) => !x.list.some((o) => o.uid === p.uid))), next: r.next };
    drawPeople();
  }
  async function person(uid) {
    S.tab = 'people';
    loading();
    let r;
    try { r = await api('admin/person', { uid }); } catch (e) { return failed(e, () => person(uid)); }
    drawPerson(r.person, r.me);
  }
  function drawPerson(p, isMe) {
    const sub = [p.username ? '@' + p.username : '', sinceText(p.joinedAt)].filter(Boolean).join(' · ');
    const role = p.admin === 'website' ? 'Website admin' : p.admin === 'su' ? 'SU admin' : p.clubs.length ? 'Club leader' : 'Student';
    const action = isMe ? '<p class="small muted center" style="margin:0">This is you. Another SU admin can change your role.</p>'
      : p.admin === 'website' ? '<p class="small muted center" style="margin:0">Website admins are SU admins automatically. Their role is managed on the SUper website.</p>'
      : p.admin === 'su' ? `<button class="btn outline sm" data-act="setadmin" data-uid="${esc(p.uid)}" data-on="0">Remove SU admin</button>`
      : p.suspended ? '<p class="small muted center" style="margin:0">This account is suspended, so it can’t be made an SU admin.</p>'
      : `<button class="btn sm" data-act="setadmin" data-uid="${esc(p.uid)}" data-on="1">${I(P.shield, 20, '#fff')} Make SU admin</button>`;
    view(`<div class="row"><button class="icon-btn dark" data-act="tab" data-to="people" aria-label="Back to people">${I(P.back, 20)}</button><h1 style="font-size:20px;flex:1">Person</h1></div>
      <div class="card" style="display:flex;flex-direction:column;align-items:center;gap:8px;text-align:center;padding:22px 16px">
        ${avatar(p.name, 64)}
        <h2 style="font-size:20px">${esc(p.name)}</h2>
        ${sub ? `<span class="small muted">${esc(sub)}</span>` : ''}
        <span class="pill ${p.admin ? 'dark' : 'soft'}" style="align-self:center">${esc(role)}</span>
      </div>
      <div class="metrics">
        <div class="metric"><small>Check-ins</small><b>${p.checkins}</b><span class="small muted">all time</span></div>
        <div class="metric"><small>This month</small><b>${p.month}</b><span class="small muted">SU events</span></div>
      </div>
      ${p.clubs.length ? `<div class="card" style="display:flex;flex-direction:column;gap:6px"><h2 style="font-size:14px">Leads</h2>${p.clubs.map((c) => `<span>${esc(c.name)}</span>`).join('')}</div>` : ''}
      ${p.admin !== 'website' && !isMe ? '<p class="small muted" style="margin:0">SU admins can run every club’s events, approve new clubs, manage branches, see all reports and make other people SU admins. They get no powers on the SUper website.</p>' : ''}
      ${action}`, { back: () => go('people') });
  }
  function confirmed(text) {
    return new Promise((done) => {
      if (tg && tg.showConfirm) { try { tg.showConfirm(text, (ok) => done(!!ok)); return; } catch (e) { /* older Telegram */ } }
      done(window.confirm(text));
    });
  }
  async function setAdmin(uid, on, btn) {
    const p = S.people && S.people.list.find((x) => x.uid === uid);
    const who = p ? p.name : 'this person';
    if (!(await confirmed(on ? `Make ${who} an SU admin? They'll be able to run every club's events, approve clubs and make other admins.` : `Remove ${who}'s SU admin role?`))) { return; }
    btn.disabled = true;
    let r;
    try { r = await api('admin/set-admin', { uid, admin: on }); } catch (e) { btn.disabled = false; haptic('error'); return toast(e.message); }
    haptic('success');
    toast(on ? `${r.person.name} is now an SU admin.` : `${r.person.name} is no longer an SU admin.`);
    if (S.people) { S.people.list = S.people.list.map((x) => x.uid === uid ? { ...x, admin: r.person.admin } : x); }
    drawPerson(r.person, false);
  }

  // ── start ──────────────────────────────────────────────────────────────────
  async function boot() {
    if (tg) { tg.ready(); tg.expand(); try { tg.disableVerticalSwipes && tg.disableVerticalSwipes(); } catch (e) { /* older Telegram */ } }
    if (!tg && !DEV_USER) {
      view(`${brand()}<div class="join-mid"><div class="icon-tile">${I(P.alert, 44, '#A6172B')}</div><h1 style="font-size:24px">Open SU in Telegram</h1><p>This app works inside Telegram. Open the SU bot and tap the menu button.</p></div>`, { tabs: false });
      return;
    }
    try { S.me = await api('me'); } catch (e) { return failed(e, boot); }
    const param = (tg && tg.initDataUnsafe && tg.initDataUnsafe.start_param) || qs.get('startapp') || '';
    if (/^c[A-Za-z0-9]{20}_\d{6}$/.test(param)) { return scan(param); }
    // the chat's "Show QR" button opens the live QR of one event
    if (qs.get('live') && tabsFor(S.me).some((t) => t[0] === 'org')) { return live(qs.get('live')); }
    go(qs.get('tab') && tabsFor(S.me).some((t) => t[0] === qs.get('tab')) ? qs.get('tab') : 'checkin');
  }
  boot();
})();
