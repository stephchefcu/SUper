// SU: Student Union | SATashkent's attendance bot and Mini App, run on SUper's Telegram bot and
// stored in SUper's database. Before SUper launches, students use only this: they never see SUper's
// name, links or website. Ported from the standalone club bot (SQLite on Railway). This file is what
// people see (the chat, the Mini App's API, the projector page's data, reminders); the rules are in
// su-core.ts.
//
// Accounts: the first message (or Mini App visit) from a Telegram user makes them a SUper account
// (uid "tg<telegram id>", no email), linked to their chat in telegramChats/{chatId} like a chat linked
// from SUper's Settings. A chat already linked to a SUper account uses that account.
// SU admins are SUper's SuperAdmins (their Telegram linked to their account).
import * as functions from 'firebase-functions/v1';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import * as crypto from 'crypto';
import * as QRCode from 'qrcode';
import { accountRef, DAY, db, fnWith, HOUR, reported, Sentry } from './core';
import { TELEGRAM_BOT_SECRET, telegramApi, telegramUpload } from './telegram-api';
import * as S from './su-core';
import type { SuEvent } from './su-core';

// The Mini App's address: a Firebase Hosting site of its own, so students never see SUper's.
export const SU_APP_URL = (process.env.SU_APP_URL || 'https://su-satashkent.web.app/app/').replace(/\/?$/, '/');
const appUrl = (query = '') => SU_APP_URL + query;
const screenUrl = (eventId: string, secret: string) => `${new URL('/screen/', SU_APP_URL)}?e=${eventId}&k=${S.screenKey(secret)}`;

export const SU_COMMANDS = [
  { command: 'start', description: '🏠 Home' },
  { command: 'events', description: '📅 Upcoming events' },
  { command: 'my', description: '🎟 My events' },
];
export const suMenuButton = () => ({ type: 'web_app', text: 'SU', web_app: { url: SU_APP_URL } });

// ---- every message the bot sends (English only) ----
const esc = (s: unknown) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);
const nth = (n: number) => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] || 'th');
const T = {
  welcome: (name: string) => `Hi ${esc(name)} 👋\n\nThis is the <b>SU</b> bot of Student Union | SATashkent.\n\nAt any SU event, scan the QR code the organizer shows and tap <b>✅ I came</b>. That's it, you're counted.`,
  blocked: 'This account can’t use SU right now. If you think this is a mistake, talk to the Student Union.',
  btnApp: '📱 Open SU',
  btnEvents: '📅 Upcoming events',
  btnMine: '🎟 My events',
  btnNew: '➕ New event',
  btnAdminEvents: '🛠 Events',

  // check-in
  here: (title: string, sub: string) => `📍 <b>${esc(title)}</b>${sub ? '\n' + esc(sub) : ''}\n\nTap the button to confirm you're here 👇`,
  btnCame: '✅ I came',
  expired: 'This QR code has expired ⌛\nScan the one on the organizer’s screen again. It changes every 30 seconds.',
  scanAgain: 'Please scan the QR code again, then tap ✅ I came.',
  checkinClosed: (t: string, opens: string | null) => (opens ? `Check-in for <b>${esc(t)}</b> opens at ${opens}.` : `Check-in for <b>${esc(t)}</b> is closed.`),
  checkedIn: (t: string, n: number, month: number) => `✅ You're counted at <b>${esc(t)}</b>!\n\nThat's your <b>${nth(n)}</b> SU event${n === 1 ? '. Welcome 🎉' : ` (${month} this month) 🔥`}`,
  alreadyIn: (t: string) => `You're already counted at <b>${esc(t)}</b> ✅`,

  // the channel check
  gate: (ch: string) => `Last step 👇\n\nJoin our channel <b>${esc(ch)}</b> and you're in. All SU events and news are posted there.`,
  gateOpen: '📢 Join the channel',
  gateDone: '✅ I’ve joined',
  gateNotYet: 'I can’t see you in the channel yet. Join it, then tap the button again.',

  // sign-up
  noEvents: 'No upcoming events right now. Watch the channel for new ones 📢',
  pickEvent: 'Upcoming events 👇',
  notFound: 'This event no longer exists.',
  cancelled: (t: string) => `❌ <b>${esc(t)}</b> was cancelled.`,
  ended: (t: string) => `<b>${esc(t)}</b> has already ended.`,
  registered: (card: string) => `✅ You're signed up!\n\n${card}\n\nI'll remind you before it starts. At the event, scan the QR and tap ✅ I came.`,
  waitlisted: (card: string, pos: number) => `⏳ The event is full, so you're on the <b>waitlist</b> (#${pos}).\n\n${card}\n\nIf a seat frees up, you'll get it automatically and I'll message you.`,
  already: (card: string) => `You're already signed up ✅\n\n${card}`,
  alreadyWait: (card: string, pos: number) => `You're on the waitlist (#${pos}) ⏳\n\n${card}`,
  btnRegister: '📝 Sign up',
  btnWaitlist: '⏳ Join the waitlist',
  btnCancelReg: '✖️ Cancel my sign-up',
  regCancelled: (t: string) => `Your sign-up for <b>${esc(t)}</b> is cancelled.`,
  promoted: (t: string, when: string) => `🎉 A seat opened up! You're now signed up for <b>${esc(t)}</b> (${when}).`,
  myNone: 'You haven’t signed up for anything yet.',
  myList: 'Your upcoming events 👇',
  reminderDay: (card: string) => `⏰ Coming up soon!\n\n${card}\n\nCan't come? Please cancel so someone else can go.`,
  reminderHour: (card: string) => `⏰ Starts in 1 hour!\n\n${card}\n\nAt the door, scan the QR and tap ✅ I came.`,
  eventCancelledNotice: (t: string, when: string) => `❌ Sorry, <b>${esc(t)}</b> (${when}) has been cancelled.`,

  // organizers: running an event
  notOrganizer: 'Only SU admins can do this.',
  aList: 'Events 👇 (tap one to manage it)',
  aNone: 'No events yet. Tap ➕ New event.',
  aCancelAsk: (t: string) => `Cancel <b>${esc(t)}</b>? Everyone signed up will be told.`,
  aCancelYes: 'Yes, cancel it',
  aCancelNo: 'No, keep it',
  aCancelDone: (n: number) => `❌ Event cancelled. ${n === 1 ? '1 person was' : `${n} people were`} told.`,
  aReposted: '📢 Posted to the channel.',
  aPostFailed: (ch: string) => `⚠️ I couldn't post to ${esc(ch)}. Make the bot an admin there with "Post messages" on, then try again.`,
};

export type TgUser = { id: number; is_bot?: boolean; first_name?: string; last_name?: string; username?: string; language_code?: string };

const cleanText = (s: unknown, max: number) => String(s ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const nameOf = (u: TgUser) => cleanText([u.first_name, u.last_name].filter(Boolean).join(' '), 60) || 'Student';


// ---- accounts ----
// Finds the SUper account for a Telegram user, making one the first time. Returns null when the
// account can't use SU (suspended or deleted).
export async function suAccount(from: TgUser): Promise<{ uid: string; name: string; created: boolean } | null> {
  const chatRef = db.collection('telegramChats').doc(String(from.id));
  const name = nameOf(from);
  const username = from.username ? cleanText(from.username, 64) : null;
  const linked = (await chatRef.get()).data()?.uid as string | undefined;
  if (linked) {
    const [profile, account] = await Promise.all([db.collection('users').doc(linked).get(), accountRef(linked).get()]);
    const p = profile.data();
    if (!p || p.isSuspended || p.isDeleted || account.data()?.deletionScheduledFor) return null;
    // Keep the Telegram name and username current (an SU account's name is its Telegram name).
    const a = account.data() || {};
    if (a.telegram?.username !== username || a.telegram?.firstName !== (from.first_name || null)) {
      await accountRef(linked).update({ 'telegram.username': username, 'telegram.firstName': from.first_name || null });
    }
    if (p.source === 'su' && p.fullName !== name) await profile.ref.update({ fullName: name });
    return { uid: linked, name: p.source === 'su' ? name : (p.fullName || name), created: false };
  }

  const uid = `tg${from.id}`;
  try {
    await getAuth().createUser({ uid, displayName: name });
  } catch (e) {
    if ((e as { code?: string }).code !== 'auth/uid-already-exists') throw e;
  }
  const created = await db.runTransaction(async (t) => {
    const userRef = db.collection('users').doc(uid);
    const [chat, user, account] = await Promise.all([t.get(chatRef), t.get(userRef), t.get(accountRef(uid))]);
    if (chat.exists) return false; // made by a message that arrived at the same time
    if (!user.exists) {
      // The same fields as a profile made by SUper's sign-up (initAccount).
      t.set(userRef, {
        uid, fullName: name, username: '', profileUrl: '', avatarUrl: '', bio: '', intendedMajor: '', dreamUniversity: '',
        languages: [], skills: [], externalLinks: {}, isAvailableForProjects: true, profileCompletion: 0,
        followingCount: 0, followersCount: 0, isSuspended: false, isPendingDeletion: false, isDeleted: false,
        source: 'su', createdAt: FieldValue.serverTimestamp(),
      });
    }
    if (!account.exists) {
      t.set(accountRef(uid), {
        email: null, role: 'Student', lastLogin: FieldValue.serverTimestamp(),
        notificationPrefs: { eventReminders: true, applicationUpdates: true, collabRequests: true, mentions: true, comments: true },
        dismissedAnnouncements: [],
        telegram: { chatId: from.id, username, firstName: from.first_name || null, linkedAt: FieldValue.serverTimestamp() },
        su: { joinedAt: FieldValue.serverTimestamp() },
      });
    }
    t.set(chatRef, { uid, linkedAt: FieldValue.serverTimestamp(), source: 'su' });
    return true;
  });
  if (!created) return suAccount(from);
  return { uid, name, created: true };
}


// ---- how an event looks in the chat and the channel ----
const subtitle = (ev: SuEvent) => [ev.club, ev.branch].filter(Boolean).join(' · ');
function card(ev: SuEvent, opts: { counts?: boolean } = {}) {
  const lines = [`<b>${esc(ev.title)}</b>`];
  if (subtitle(ev)) lines.push(esc(subtitle(ev)));
  lines.push('', `📅 ${S.fmtWhen(ev.startsAt)}–${S.fmtTime(ev.endsAt)}`);
  if (ev.place) lines.push(`📍 ${esc(ev.place)}`);
  if (opts.counts !== false) {
    lines.push('', ev.seats ? `👥 ${ev.going}/${ev.seats} signed up${ev.waitlist ? ` · ${ev.waitlist} waiting` : ''}` : `👥 ${ev.going} signed up`);
  }
  if (ev.status === 'cancelled') lines.unshift('❌ <b>CANCELLED</b>', '');
  return lines.join('\n');
}
type Button = { text: string; callback_data?: string; url?: string; web_app?: { url: string } };
const say = (chatId: number | string, text: string, rows?: Button[][]) => telegramApi('sendMessage', {
  chat_id: chatId, text, parse_mode: 'HTML', link_preview_options: { is_disabled: true },
  ...(rows ? { reply_markup: { inline_keyboard: rows } } : {}),
});
/** Messages people by account (their linked Telegram chat), a little apart so Telegram doesn't refuse. */
async function tell(uids: string[], text: string, rows?: Button[][]) {
  const chats = await S.chatsOf(uids);
  for (const chatId of chats.values()) {
    await say(chatId, text, rows);
    await new Promise((r) => setTimeout(r, 40));
  }
}
const cancelRow = (eventId: string): Button[][] => [[{ text: T.btnCancelReg, callback_data: `cx:${eventId}` }]];
const gateRows = (): Button[][] => [[{ text: T.gateOpen, url: S.channelUrl() }], [{ text: T.gateDone, callback_data: 'gate' }]];

// ---- the channel post: the card and a sign-up button, kept up to date ----
async function postButtons(ev: SuEvent): Promise<Button[][]> {
  if (ev.status !== 'open' || ev.endsAt <= Date.now()) return [];
  return [[{ text: S.isFull(ev) ? T.btnWaitlist : T.btnRegister, url: await S.signUpLink(ev.id) }]];
}
export async function postToChannel(ev: SuEvent) {
  const r = await telegramApi('sendMessage', {
    chat_id: S.SU_CHANNEL, text: card(ev), parse_mode: 'HTML', link_preview_options: { is_disabled: true },
    reply_markup: { inline_keyboard: await postButtons(ev) },
  });
  const messageId = (r.result as { message_id?: number } | undefined)?.message_id;
  if (r.ok && messageId) await db.collection('events').doc(ev.id).update({ suPost: { chatId: S.SU_CHANNEL, messageId } });
  return r.ok;
}
async function refreshPost(eventId: string) {
  const ev = await S.getEvent(eventId);
  if (!ev?.post) return;
  await telegramApi('editMessageText', {
    chat_id: ev.post.chatId, message_id: ev.post.messageId, text: card(ev), parse_mode: 'HTML',
    link_preview_options: { is_disabled: true }, reply_markup: { inline_keyboard: await postButtons(ev) },
  });
}

// ---- students: check-in ----
function problemText(error: S.Problem, ev?: SuEvent, opensAt?: number | null) {
  switch (error) {
    case 'notfound': return T.notFound;
    case 'cancelled': return T.cancelled(ev?.title || '');
    case 'already': return T.alreadyIn(ev?.title || '');
    case 'closed': return T.checkinClosed(ev?.title || '', opensAt ? S.fmtWhen(opensAt) : null);
    case 'expired': return T.expired;
    case 'ended': return T.ended(ev?.title || '');
    default: return T.scanAgain;
  }
}
async function scannedChat(chatId: number, uid: string, eventId: string, token: string) {
  const r = await S.scan(uid, eventId, token);
  if ('ok' in r) return say(chatId, T.here(r.event.title, subtitle(r.event)), [[{ text: T.btnCame, callback_data: `came:${eventId}` }]]);
  return say(chatId, problemText(r.error, r.event, r.opensAt));
}
async function cameChat(chatId: number, uid: string, telegramId: number, eventId: string, fresh: boolean) {
  const r = await S.came(uid, telegramId, eventId, fresh);
  if ('ok' in r) return say(chatId, T.checkedIn(r.event.title, r.stats.total, r.stats.month));
  if (r.error === 'channel') return say(chatId, T.gate(S.SU_CHANNEL), gateRows());
  return say(chatId, problemText(r.error, r.event, 'opensAt' in r ? r.opensAt : null));
}

// ---- students: sign-up ----
async function signUpChat(chatId: number, uid: string, telegramId: number, eventId: string, fresh: boolean) {
  if (!(await S.isMember(uid, telegramId, fresh))) {
    await S.markGateShown(uid);
    await S.setState(uid, { step: 'gate', kind: 'signup', eventId, at: Date.now() });
    return say(chatId, T.gate(S.SU_CHANNEL), gateRows());
  }
  await S.clearState(uid);
  const r = await S.signUp(uid, eventId);
  if ('error' in r) return say(chatId, problemText(r.error, r.event));
  if (!r.already) await refreshPost(eventId);
  const c = card(r.event, { counts: false });
  if (r.status === 'going') return say(chatId, r.already ? T.already(c) : T.registered(c), cancelRow(eventId));
  return say(chatId, r.already ? T.alreadyWait(c, r.pos) : T.waitlisted(c, r.pos), cancelRow(eventId));
}
async function cancelChat(chatId: number, uid: string, eventId: string) {
  const r = await S.cancelSignUp(uid, eventId);
  if (!r) return;
  await tell(r.promoted, T.promoted(r.event.title, S.fmtWhen(r.event.startsAt)), cancelRow(eventId));
  await refreshPost(eventId);
  return say(chatId, T.regCancelled(r.event.title));
}

// ---- menus ----
async function home(chatId: number, uid: string, name: string) {
  const rows: Button[][] = [
    [{ text: T.btnApp, web_app: { url: appUrl() } }],
    [{ text: T.btnEvents, callback_data: 'list' }, { text: T.btnMine, callback_data: 'mine' }],
  ];
  if (await S.isAdmin(uid)) rows.push([{ text: T.btnAdminEvents, callback_data: 'admin' }, { text: T.btnNew, web_app: { url: appUrl('?tab=org') } }]);
  return say(chatId, T.welcome(name), rows);
}
const row = (ev: SuEvent, mark = '') => [{ text: `${mark}${S.fmtWhen(ev.startsAt)} · ${ev.title}`.slice(0, 60), callback_data: `se:${ev.id}` }];
async function listEvents(chatId: number) {
  const evs = await S.upcomingEvents();
  if (!evs.length) return say(chatId, T.noEvents);
  return say(chatId, T.pickEvent, evs.slice(0, 20).map((e) => row(e)));
}
async function showEvent(chatId: number, uid: string, eventId: string) {
  const ev = await S.getEvent(eventId);
  if (!ev) return say(chatId, T.notFound);
  if (ev.status === 'cancelled') return say(chatId, T.cancelled(ev.title));
  if (ev.endsAt <= Date.now()) return say(chatId, T.ended(ev.title));
  const mine = (await S.myStatus(uid, [eventId])).get(eventId);
  const rows = mine === 'Registered' || mine === 'Waitlisted'
    ? cancelRow(eventId)
    : mine === 'CheckedIn' ? [] : [[{ text: S.isFull(ev) ? T.btnWaitlist : T.btnRegister, callback_data: `rg:${eventId}` }]];
  return say(chatId, card(ev), rows);
}
async function myEventsChat(chatId: number, uid: string) {
  const mine = await S.myEvents(uid);
  if (!mine.length) return say(chatId, T.myNone, [[{ text: T.btnEvents, callback_data: 'list' }]]);
  return say(chatId, T.myList, mine.map((m) => row(m.event, m.status === 'Waitlisted' ? '⏳ ' : '✅ ')));
}

// ---- organizers: running an event (creating one is in the Mini App) ----
async function adminList(chatId: number, uid: string) {
  const evs = await S.managedEvents(uid);
  if (!evs.length) return say(chatId, T.aNone, [[{ text: T.btnNew, web_app: { url: appUrl('?tab=org') } }]]);
  return say(chatId, T.aList, evs.slice(0, 30).map((e) => [{ text: `${e.status === 'cancelled' ? '❌ ' : ''}${S.fmtWhen(e.startsAt)} · ${e.title}`.slice(0, 60), callback_data: `ev:${e.id}` }]));
}
async function adminCard(chatId: number, eventId: string) {
  const ev = await S.getEvent(eventId);
  if (!ev) return say(chatId, T.notFound);
  const open = S.checkinOpen(ev);
  const mode = {
    auto: `🕒 Check-in: automatic, ${S.fmtTime(ev.startsAt - S.CHECKIN_BEFORE_MS)}–${S.fmtTime(ev.endsAt + S.CHECKIN_AFTER_MS)}${open ? ' (open now)' : ''}`,
    open: '🔓 Check-in: OPEN', closed: '🔒 Check-in: CLOSED',
  }[ev.checkin];
  const text = [card(ev, { counts: false }), '', `✅ Counted: <b>${ev.checked}</b>${ev.going ? ` · 📝 signed up: ${ev.going}` : ''}`, mode].join('\n');
  const rows: Button[][] = ev.status === 'cancelled' ? [[{ text: '📋 Attendance list', callback_data: `csv:${eventId}` }]] : [
    [{ text: '📺 Show QR', web_app: { url: appUrl(`?live=${eventId}`) } }],
    [{ text: '📋 Attendance list', callback_data: `csv:${eventId}` }, { text: '🔄 Refresh', callback_data: `ev:${eventId}` }],
    [ev.checkin === 'open' ? { text: '🔒 Close check-in', callback_data: `ci:${eventId}:closed` } : { text: '🔓 Open check-in now', callback_data: `ci:${eventId}:open` },
      { text: '🕒 Automatic', callback_data: `ci:${eventId}:auto` }],
    [{ text: ev.post ? '📢 Post again' : '📢 Post to channel', callback_data: `rp:${eventId}` }, { text: '❌ Cancel event', callback_data: `cn:${eventId}` }],
  ];
  return say(chatId, text, rows);
}
export async function sendCsv(chatId: number, eventId: string) {
  const ev = await S.getEvent(eventId);
  if (!ev) return { ok: false };
  const { csv, came } = await S.attendanceCsv(eventId);
  return telegramUpload('sendDocument', 'document', { chat_id: chatId, caption: `📋 ${esc(ev.title)}\n✅ ${came} came`, parse_mode: 'HTML' },
    { data: Buffer.from(csv), name: `attendance-${S.fileName(ev.title)}.csv`, type: 'text/csv' });
}
async function cancelEventChat(chatId: number, eventId: string) {
  const ev = await S.getEvent(eventId);
  if (!ev || ev.status === 'cancelled') return adminCard(chatId, eventId);
  const people = await S.cancelEvent(eventId);
  await refreshPost(eventId);
  await tell(people, T.eventCancelledNotice(ev.title, S.fmtWhen(ev.startsAt)));
  return say(chatId, T.aCancelDone(people.length));
}

// ---- incoming messages and button taps ----
export async function handleSuMessage(chatId: number, from: TgUser, text: string) {
  const me = await suAccount(from);
  if (!me) { await say(chatId, T.blocked); return; }
  let m: RegExpExecArray | null;
  if ((m = /^\/start\s+(c[A-Za-z0-9]{20}_\d{6})\s*$/.exec(text))) {
    const s = S.parseScan(m[1])!;
    await scannedChat(chatId, me.uid, s.eventId, s.token);
  } else if ((m = /^\/start\s+r([A-Za-z0-9]{20})\s*$/.exec(text))) {
    await signUpChat(chatId, me.uid, from.id, m[1], false);
  } else if (/^\/events\b/.test(text)) {
    await listEvents(chatId);
  } else if (/^\/my\b/.test(text)) {
    await myEventsChat(chatId, me.uid);
  } else {
    await home(chatId, me.uid, from.first_name || me.name);
  }
}

export async function handleSuCallback(cb: { id: string; from: TgUser; data?: string; message?: { chat?: { id: number } } }) {
  const chatId = cb.message?.chat?.id ?? cb.from.id;
  const d = cb.data || '';
  const answer = (extra: Record<string, unknown> = {}) => telegramApi('answerCallbackQuery', { callback_query_id: cb.id, ...extra });
  const me = await suAccount(cb.from);
  if (!me) { await answer(); await say(chatId, T.blocked); return; }
  const uid = me.uid;
  let m: RegExpExecArray | null;

  // "I've joined": check again for real, then carry on with what they were doing.
  if (d === 'gate') {
    const st = await S.getState(uid);
    if (!st || st.step !== 'gate') { await answer(); await home(chatId, uid, cb.from.first_name || me.name); return; }
    if (!(await S.isMember(uid, cb.from.id, true))) { await answer({ text: T.gateNotYet, show_alert: true }); return; }
    await answer();
    if (st.kind === 'came') { await S.setState(uid, { step: 'scanned', eventId: st.eventId, at: st.at }); await cameChat(chatId, uid, cb.from.id, st.eventId, false); }
    else await signUpChat(chatId, uid, cb.from.id, st.eventId, false);
    return;
  }
  await answer();
  if ((m = /^came:([A-Za-z0-9]{20})$/.exec(d))) { await cameChat(chatId, uid, cb.from.id, m[1], false); return; }
  if (d === 'list') { await listEvents(chatId); return; }
  if (d === 'mine') { await myEventsChat(chatId, uid); return; }
  if ((m = /^se:([A-Za-z0-9]{20})$/.exec(d))) { await showEvent(chatId, uid, m[1]); return; }
  if ((m = /^rg:([A-Za-z0-9]{20})$/.exec(d))) { await signUpChat(chatId, uid, cb.from.id, m[1], false); return; }
  if ((m = /^cx:([A-Za-z0-9]{20})$/.exec(d))) { await cancelChat(chatId, uid, m[1]); return; }

  // organizers below
  const organizerOnly = /^(admin|ev:|csv:|ci:|rp:|cn:|cny:)/.test(d);
  if (!organizerOnly) { await home(chatId, uid, cb.from.first_name || me.name); return; }
  if (!(await S.isAdmin(uid))) { await say(chatId, T.notOrganizer); return; }
  if (d === 'admin') { await adminList(chatId, uid); return; }
  if ((m = /^ev:([A-Za-z0-9]{20})$/.exec(d))) { await adminCard(chatId, m[1]); return; }
  if ((m = /^csv:([A-Za-z0-9]{20})$/.exec(d))) { await sendCsv(chatId, m[1]); return; }
  if ((m = /^ci:([A-Za-z0-9]{20}):(open|closed|auto)$/.exec(d))) {
    if (await S.getEvent(m[1])) await S.setCheckin(m[1], m[2] as S.CheckinMode);
    await adminCard(chatId, m[1]);
    return;
  }
  if ((m = /^rp:([A-Za-z0-9]{20})$/.exec(d))) {
    const ev = await S.getEvent(m[1]);
    if (ev) await say(chatId, (await postToChannel(ev)) ? T.aReposted : T.aPostFailed(S.SU_CHANNEL));
    return;
  }
  if ((m = /^cn:([A-Za-z0-9]{20})$/.exec(d))) {
    const ev = await S.getEvent(m[1]);
    if (ev) await say(chatId, T.aCancelAsk(ev.title), [[{ text: T.aCancelYes, callback_data: `cny:${ev.id}` }, { text: T.aCancelNo, callback_data: `ev:${ev.id}` }]]);
    return;
  }
  if ((m = /^cny:([A-Za-z0-9]{20})$/.exec(d))) { await cancelEventChat(chatId, m[1]); return; }
}

// ---- reminders: a day before and an hour before, to everyone signed up ----
// Every 10 minutes (one small scheduled job; reports join it later).
export const suTick = fnWith({ secrets: TELEGRAM_BOT_SECRET, timeoutSeconds: 300 }).pubsub.schedule('every 10 minutes')
  .onRun(reported('suTick', async () => {
    await sendReminders(Date.now());
    return null;
  }));

export async function sendReminders(now: number) {
  const snap = await db.collection('events').where('su', '==', true)
    .where('startDateTime', '>', Timestamp.fromMillis(now)).where('startDateTime', '<=', Timestamp.fromMillis(now + DAY)).get();
  for (const doc of snap.docs) {
    const ev = S.toEvent(doc);
    if (!ev || ev.status !== 'open') continue;
    const left = ev.startsAt - now;
    const kind = left <= HOUR ? (ev.reminded.hour ? null : 'hour') : (ev.reminded.day ? null : 'day');
    if (!kind) continue;
    // Marked first, so a slow run that overlaps the next one never sends twice.
    await doc.ref.update(kind === 'hour' ? { 'suReminded.hour': true, 'suReminded.day': true } : { 'suReminded.day': true });
    const going = await doc.ref.collection('attendees').where('status', '==', 'Registered').get();
    const text = (kind === 'hour' ? T.reminderHour : T.reminderDay)(card(ev, { counts: false }));
    await tell(going.docs.map((a) => a.id), text, kind === 'day' ? cancelRow(ev.id) : undefined);
  }
}

// ---- the Mini App's backend ----
// The app (hosting/su, served at SU_APP_URL) calls /api/<route>, which the Hosting site sends here.
// Every request carries Telegram's signed init data, which proves who is asking.

/** Telegram's signature on the Mini App's init data. Returns the Telegram user, or null. */
export function verifyInitData(initData: string, botToken: string, now = Date.now(), maxAgeSec = 7 * 86400): TgUser | null {
  if (!initData || !botToken) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash || !/^[0-9a-f]{64}$/.test(hash)) return null;
  params.delete('hash');
  const check = [...params.entries()].map(([k, v]) => `${k}=${v}`).sort().join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const mine = crypto.createHmac('sha256', secret).update(check).digest('hex');
  if (!crypto.timingSafeEqual(Buffer.from(mine), Buffer.from(hash))) return null;
  const authDate = Number(params.get('auth_date') || 0);
  if (!authDate || now / 1000 - authDate > maxAgeSec) return null;
  try {
    const user = JSON.parse(params.get('user') || 'null');
    return user && Number.isInteger(user.id) ? user as TgUser : null;
  } catch {
    return null;
  }
}

class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }
function need(cond: unknown, status: number, message: string): asserts cond {
  if (!cond) throw new HttpError(status, message);
}

const pub = (ev: SuEvent, now = Date.now()) => ({
  id: ev.id, title: ev.title, club: ev.club, branch: ev.branch, place: ev.place, startsAt: ev.startsAt, endsAt: ev.endsAt,
  seats: ev.seats, status: ev.status, checkin: ev.checkin, checkinOpen: S.checkinOpen(ev, now), opensAt: S.opensAt(ev, now),
});
const qrSvg = (link: string) => QRCode.toString(link, { type: 'svg', margin: 1, errorCorrectionLevel: 'H', color: { dark: '#1A1416', light: '#FFFFFF' } });
const STATUS: Record<string, string> = { Registered: 'going', Waitlisted: 'waitlist', CheckedIn: 'came' };

type Who = { uid: string; name: string; tg: TgUser };
type Route = (who: Who, body: Record<string, unknown>) => Promise<unknown>;
const organizer = async (uid: string) => need(await S.isAdmin(uid), 403, 'Only SU admins can do this');
async function managed(uid: string, id: unknown) {
  await organizer(uid);
  const ev = await S.getEvent(String(id ?? ''));
  need(ev, 404, 'Event not found');
  return ev;
}

const routes: Record<string, Route> = {
  async me({ uid, name }) {
    const role = await S.roleOf(uid);
    return {
      user: { id: uid, name }, role, clubs: [],
      tabs: role === 'student' ? ['checkin', 'me', 'events'] : ['checkin', 'me', 'events', 'org'],
      stats: await S.statsFor(uid), channel: S.SU_CHANNEL, channelUrl: S.channelUrl(),
    };
  },

  // students: check-in
  async scan({ uid }, b) {
    const s = S.parseScan(b.param);
    need(s, 400, 'Not an SU check-in code');
    const r = await S.scan(uid, s.eventId, s.token);
    if ('ok' in r) return { ok: true, event: pub(r.event), counted: r.event.checked };
    return { ok: false, error: r.error, event: r.event ? pub(r.event) : null, opensAt: r.opensAt ?? null };
  },
  async came({ uid, tg }, b) {
    const r = await S.came(uid, tg.id, String(b.eventId ?? ''), !!b.fresh);
    if ('ok' in r) return { ok: true, event: pub(r.event), stats: r.stats };
    return { ok: false, error: r.error, event: r.event ? pub(r.event) : null, channelUrl: r.error === 'channel' ? S.channelUrl() : null };
  },

  // students: events and sign-up
  async events({ uid }) {
    const evs = await S.upcomingEvents();
    const mine = await S.myStatus(uid, evs.map((e) => e.id));
    return { events: evs.map((e) => ({ ...pub(e), myStatus: STATUS[mine.get(e.id) || ''] || null, signedUp: e.going, full: S.isFull(e) })) };
  },
  async register({ uid, tg }, b) {
    const eventId = String(b.eventId ?? '');
    if (!(await S.isMember(uid, tg.id, !!b.fresh))) {
      await S.markGateShown(uid);
      return { ok: false, error: 'channel', channelUrl: S.channelUrl() };
    }
    const r = await S.signUp(uid, eventId);
    if ('error' in r) return { ok: false, error: r.error };
    if (!r.already) await refreshPost(eventId);
    return { ok: true, status: r.status, pos: r.pos };
  },
  async cancel({ uid }, b) {
    const r = await S.cancelSignUp(uid, String(b.eventId ?? ''));
    if (!r) return { ok: false };
    await tell(r.promoted, T.promoted(r.event.title, S.fmtWhen(r.event.startsAt)), cancelRow(r.event.id));
    await refreshPost(r.event.id);
    return { ok: true };
  },

  // organizers
  async 'org/events'({ uid }) {
    await organizer(uid);
    const [clubs, branches, events] = await Promise.all([S.clubs(), S.branches(), S.managedEvents(uid)]);
    return {
      clubs, canAddClub: true, branches: [...branches, S.OTHER_BRANCH],
      events: events.map((e) => ({ ...pub(e), counted: e.checked, signedUp: e.going })),
    };
  },
  async 'org/create'({ uid }, b) {
    await organizer(uid);
    const title = cleanText(b.title, 80);
    need(title.length >= 2, 400, 'Give the event a title');
    const minutes = Number(b.minutes);
    need(Number.isInteger(minutes) && minutes >= 10 && minutes <= 1440, 400, 'Length must be 10–1440 minutes');
    let startsAt = Math.floor(Date.now() / 60000) * 60000;
    if (b.startsAt) {
      const at = S.parseLocal(b.startsAt);
      need(at && at > Date.now() - 12 * HOUR, 400, 'Pick a valid start time');
      startsAt = at;
    }
    const seats = Number(b.seats ?? 0);
    need(Number.isInteger(seats) && seats >= 0 && seats <= 100000, 400, 'Seats must be a whole number');
    const branches = await S.branches();
    const branch = branches.includes(String(b.branch)) ? String(b.branch) : S.OTHER_BRANCH;
    let club: S.Club | undefined;
    if (b.clubId) {
      club = (await S.clubs()).find((c) => c.id === b.clubId);
      need(club, 400, 'Pick a club');
    } else {
      const clubName = cleanText(b.clubName, 40);
      need(clubName.length >= 2, 400, 'Pick a club');
      club = await S.ensureClub(clubName, uid);
    }
    const ev = await S.createEvent(uid, { title, club, branch, place: cleanText(b.place, 100), startsAt, minutes, seats });
    const posted = b.post ? await postToChannel(ev) : null;
    return { event: pub(ev), posted };
  },
  async 'org/live'({ uid }, b) {
    const ev = await managed(uid, b.eventId);
    const secret = await S.eventSecret(ev.id);
    const now = Date.now();
    const lc = S.liveCode(secret, now);
    const open = S.checkinOpen(ev, now);
    return {
      event: pub(ev, now), open, step: lc.code, leftMs: lc.leftMs, counted: ev.checked,
      svg: open ? await qrSvg(await S.scanLink(ev.id, secret, now)) : '', screenUrl: screenUrl(ev.id, secret),
    };
  },
  async 'org/checkin'({ uid }, b) {
    const ev = await managed(uid, b.eventId);
    need(['open', 'closed', 'auto'].includes(String(b.mode)), 400, 'Bad mode');
    await S.setCheckin(ev.id, b.mode as S.CheckinMode);
    return { event: pub((await S.getEvent(ev.id))!) };
  },
  async 'org/csv'({ uid, tg }, b) {
    const ev = await managed(uid, b.eventId);
    const r = await sendCsv(tg.id, ev.id);
    return { sent: !!r.ok };
  },
};

// The projector page (hosting/su/screen) has no Telegram sign-in: its address carries a key made
// from the event's secret, so only an organizer's link shows the code.
async function screenData(b: Record<string, unknown>) {
  const ev = await S.getEvent(String(b.eventId ?? ''));
  need(ev, 404, 'Event not found');
  const secret = await S.eventSecret(ev.id);
  const key = String(b.key ?? '');
  const want = S.screenKey(secret);
  need(key.length === want.length && crypto.timingSafeEqual(Buffer.from(key), Buffer.from(want)), 403, 'This projector link is not valid');
  const now = Date.now();
  const lc = S.liveCode(secret, now);
  const open = S.checkinOpen(ev, now);
  return {
    title: ev.title, sub: subtitle(ev), open, step: lc.code, leftMs: lc.leftMs, checked: ev.checked,
    svg: open ? await qrSvg(await S.scanLink(ev.id, secret, now)) : '',
  };
}

// Only in the emulator: the app opened in a normal browser can say who it is (x-dev-user: a Telegram id).
const devUser = (req: functions.https.Request): TgUser | null => {
  if (process.env.FUNCTIONS_EMULATOR !== 'true') return null;
  const id = Number(req.get('x-dev-user'));
  return Number.isInteger(id) && id > 0 ? { id, first_name: `Dev ${id}` } : null;
};
// The token that signs the Mini App's init data: the bot's (a dev bot's when testing locally with one).
const initDataToken = () => (process.env.FUNCTIONS_EMULATOR === 'true' && process.env.SU_DEV_BOT_TOKEN) || process.env.TELEGRAM_BOT_TOKEN || '';

export const suApi = fnWith({ secrets: TELEGRAM_BOT_SECRET }).https.onRequest(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const m = /^\/api\/([a-z/-]+)$/.exec(req.path);
  if (req.method !== 'POST' || !m) { res.status(404).json({ error: 'Not found' }); return; }
  const body = req.body && typeof req.body === 'object' ? req.body as Record<string, unknown> : {};
  try {
    if (m[1] === 'screen') { res.status(200).json(await screenData(body)); return; }
    const route = routes[m[1]];
    need(route, 404, 'Not found');
    const tg = verifyInitData(String(req.get('x-telegram-init-data') || ''), initDataToken()) || devUser(req);
    need(tg, 401, 'Open SU from Telegram');
    const me = await suAccount(tg);
    need(me, 403, T.blocked);
    res.status(200).json(await route({ uid: me.uid, name: me.name, tg }, body));
  } catch (e) {
    if (!(e instanceof HttpError)) {
      console.error('[su api]', e);
      Sentry?.captureException(e, { tags: { function: 'suApi' } });
    }
    res.status(e instanceof HttpError ? e.status : 500).json({ error: e instanceof HttpError ? e.message : 'Something went wrong' });
  }
});
