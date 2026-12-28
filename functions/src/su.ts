// SU: Student Union | SATashkent's attendance bot and Mini App, run on SUper's Telegram bot and
// stored in SUper's database. Before SUper launches, students use only this: they never see SUper's
// name, links or website. Ported from the standalone club bot (SQLite on Railway). This file is what
// people see (the chat, the Mini App's API, the projector page's data, reminders); the rules are in
// su-core.ts.
//
// Accounts: the first message (or Mini App visit) from a Telegram user makes them a SUper account
// (uid "tg<telegram id>", no email), linked to their chat in telegramChats/{chatId} like a chat linked
// from SUper's Settings. A chat already linked to a SUper account uses that account.
// SU admins are SUper's SuperAdmins (their Telegram linked to their account) and the people an SU admin
// made one in the Mini App's People tab (suAdmins/{uid}: the bot's admin powers only).
import * as functions from 'firebase-functions/v1';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import { AsyncLocalStorage } from 'async_hooks';
import * as crypto from 'crypto';
import * as QRCode from 'qrcode';
import { accountRef, DAY, db, fnWith, HOUR, reported, reportError, warmDb } from './core';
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
  btnHome: '🏠 Home',
  btnBack: '⬅️ Back',
  btnOrganizer: '🛠 Organizer tools',
  orgMenu: '🛠 <b>Organizer tools</b>\n\nMake an event, run your events, see reports.',
  btnAllEvents: '⬅️ All events',
  btnMore: '⚙️ More',
  moreFor: (t: string) => `⚙️ More for <b>${esc(t)}</b>`,
  cancelRegAsk: (t: string, waitlist: boolean) => `Cancel your ${waitlist ? 'place on the waitlist' : 'sign-up'} for <b>${esc(t)}</b>?${waitlist ? '' : ' Your seat goes to the next person waiting.'}`,
  cancelRegYes: 'Yes, cancel it',
  cancelRegNo: 'No, keep it',
  youreIn: '✅ you’re signed up',
  youWait: '⏳ you’re on the waitlist',
  stray: '🤔 I didn’t get that. Tap a button below, or send /start for the menu.',
  // pop-ups on a tapped button
  pSignedUp: '✅ You’re signed up',
  pWaitlist: '⏳ You’re on the waitlist',
  pUnsigned: 'Sign-up cancelled',
  pCounted: '✅ You’re counted!',
  pSaved: '✅ Saved',
  pEventSaved: '✅ Event saved',
  pPosted: '📢 Posted to the channel',
  pPostFailed: '⚠️ Couldn’t post to the channel',
  pSent: '✉️ Sent',
  pCancelled: '❌ Event cancelled',
  pDeleted: '🗑 Event deleted',
  pRefreshed: '🔄 Up to date',
  pLink: '🔗 The link is below 👇',
  pCsv: '📋 Sending the list…',
  pCheckin: { open: '🔓 Check-in is open', closed: '🔒 Check-in is closed', auto: '🕒 Check-in is automatic' } as Record<string, string>,
  youCame: '✅ you’re checked in',
  full: '🔴 full, waitlist open',
  seatsLeft: (n: number) => `${n} seat${n === 1 ? '' : 's'} left`,
  btnMine: '🎟 My events',
  btnNew: '➕ New event',
  btnAdminEvents: '🛠 Events',

  // check-in
  here: (title: string, sub: string) => `📍 <b>${esc(title)}</b>${sub ? '\n' + esc(sub) : ''}\n\nTap the button to confirm you're here 👇`,
  btnCame: '✅ I came',
  expired: 'This QR code has expired ⌛\nScan the one on the organizer’s screen again. It changes every 30 seconds.',
  tooManyCodes: 'Too many wrong codes ⏳\nWait 10 minutes, then scan the QR code on the organizer’s screen.',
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
  pickEvent: '📅 <b>Upcoming events</b>\nTap one to see it or sign up.',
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
  myList: '🎟 <b>Your events</b>',
  reminderDay: (card: string) => `⏰ Coming up soon!\n\n${card}\n\nCan't come? Please cancel so someone else can go.`,
  reminderHour: (card: string) => `⏰ Starts in 1 hour!\n\n${card}\n\nAt the door, scan the QR and tap ✅ I came.`,
  eventCancelledNotice: (t: string, when: string) => `❌ Sorry, <b>${esc(t)}</b> (${when}) has been cancelled.`,

  // organizers: a new event, step by step
  notOrganizer: 'Only SU admins and club leaders can do this.',
  notYours: 'This event belongs to another club.',
  notAdmin: 'Only SU admins can do this.',
  aTitle: 'New event ➕\n\n1/7 · <b>Title</b>? (e.g. Zakovat quiz league)\n\nSend /cancel anytime to stop.',
  aClubPick: '2/7 · Which <b>club</b>?',
  aClubPickAdmin: '2/7 · Is it an <b>SU event</b> (open to everyone), or a <b>club</b> meeting? Tap one, or send a new club name.',
  aSuEvent: '⭐ SU event · open to everyone',
  aWhenSunday: (day: string, ex: string) => `4/7 · <b>When</b> does it start?\nSU events and club meetings are on Sundays: send the time for <b>${day}</b> (e.g. <code>14:00</code>), or another date like <code>${ex}</code>`,
  kindEvent: '⭐ SU event · open to everyone',
  kindClub: '🏷 Club meeting · SATashkent students',
  btnLink: '🔗 Sign-up link',
  btnShare: '📤 Share',
  aLink: (t: string, link: string) => `🔗 Sign-up link for <b>${esc(t)}</b>\n\n${link}\n\nSend it to anyone, or put it in posts and groups. It opens the bot and signs them up (they join our channel first).`,
  aClub: '2/7 · Which <b>club</b>? (e.g. Zakovat, Co-Act, Photo Club)',
  aBranch: '3/7 · Which <b>branch</b>?',
  aWhen: (ex: string) => `4/7 · <b>When</b> does it start?\nTap the button, or send a date like <code>${ex}</code>`,
  aNow: '▶️ Starting now',
  aWhenBad: (ex: string) => `I couldn't read that. Use this format: <code>${ex}</code>`,
  aDur: '5/7 · How <b>long</b>? (or send minutes, e.g. 90)',
  aDurBad: 'Send a number of minutes between 10 and 1440.',
  aPlace: '6/7 · <b>Where</b>? (room, address)',
  aSeats: '7/7 · Seat limit for sign-ups? Send a number, or tap No limit.',
  aNoLimit: 'No limit',
  aSeatsBad: 'Send a whole number, or tap No limit.',
  skip: 'Skip ⏭',
  aPreview: (card: string) => `Check it 👇\n\n${card}`,
  aSavePost: '📢 Save + post to channel',
  aSaveOnly: '✅ Save only',
  aDiscard: '🗑 Discard',
  aDiscarded: 'Discarded.',
  aStopped: 'Stopped. Nothing was saved.',
  aSaved: '✅ Saved.',
  aPosted: (ch: string) => `✅ Saved and posted to ${esc(ch)}.`,
  aSavedPostFailed: (ch: string) => `⚠️ Saved, but I couldn't post to ${esc(ch)}. Make the bot an admin there with "Post messages" on, then use 📢 Post to channel.`,

  // admins: clubs and leaders
  btnClubs: '🏷 Clubs and leaders',
  cList: 'Clubs 👇 Tap one to manage its leaders.',
  cNone: 'No clubs yet. Add one, then send its leader an invite link.',
  cAdd: '➕ Add a club',
  cAskName: 'Name of the club? (e.g. Zakovat, Debate, Photo Club)\n\nSend /cancel to stop.',
  cExists: (n: string) => `<b>${esc(n)}</b> already exists.`,
  cCard: (n: string, leaders: { name: string; username: string | null }[]) => `🏷 <b>${esc(n)}</b>\n\n`
    + (leaders.length ? 'Leaders:\n' + leaders.map((l) => `• ${esc(l.name)}${l.username ? ' @' + esc(l.username) : ''}`).join('\n') : 'No leaders yet.')
    + '\n\nLeaders can create events for this club, show its QR and see its numbers.',
  cInvite: 'Invite a leader',
  cNewLink: 'New link (old one stops working)',
  cInviteText: (n: string, link: string) => `Send this link to the leader of <b>${esc(n)}</b>. When they open it, they become a leader of the club.\n\n${link}\n\nAnyone with the link can become a leader, so send it only to them.`,
  cRemoveAsk: (who: string, n: string, only: boolean) => `Remove <b>${esc(who)}</b> as a leader of <b>${esc(n)}</b>?\n\n`
    + (only ? 'They are its only leader. The club and its events stay, and SU admins run them until you invite a new leader.\n\n' : '')
    + "The club's current invite link stops working too.",
  cRemoveYes: 'Yes, remove',
  cRemoveNo: 'No, keep them',
  cRemoved: (who: string, n: string) => `${esc(who)} is no longer a leader of ${esc(n)}. The old invite link no longer works.`,
  cReopened: (n: string) => `<b>${esc(n)}</b> was closed before, so it's open again with its past events.`,
  cBadLink: 'This leader link is no longer valid. Ask an SU admin for a new one.',
  cWelcome: (n: string) => `✅ You're now a leader of <b>${esc(n)}</b>!\n\nYou can create ${esc(n)} events, show their QR at the door and see your club's numbers.`,
  cLeaderAdded: (who: string, n: string) => `👤 ${esc(who)} is now a leader of <b>${esc(n)}</b>.`,

  // organizers: reports
  btnReports: '📊 Reports',
  rPick: '📊 Which period?',
  rCsv: '📋 Full list (CSV)',
  rApp: '📱 Open in the app',
  rKinds: { tw: 'This week', lw: 'Last week', tm: 'This month', lm: 'Last month' } as Record<S.ReportKind, string>,
  rDepts: { internal: '🏛 Internal affairs', foreign: '🌍 Foreign affairs', all: '📊 All SU' } as Record<S.Dept | 'all', string>,
  rNone: 'No check-ins in this period.',
  rCsvEmpty: 'No check-ins in this period, so there is no list.',

  // students: asking to start a club
  btnStartClub: '🏷 Start a club',
  qName: 'Want to start a club? 🙌\n\nWhat will it be called? (e.g. Zakovat, Debate, Photo Club)\n\nSend /cancel to stop.',
  qAbout: (n: string) => `<b>${esc(n)}</b>: in one line, what will the club do?`,
  qSent: (n: string) => `✅ Sent! An SU admin will look at <b>${esc(n)}</b> and I'll message you when they decide.`,
  qPending: (n: string) => `You've already asked to start <b>${esc(n)}</b>. An SU admin will reply soon.`,
  qExists: (n: string) => `There's already a club called <b>${esc(n)}</b>. To help run it, ask an SU admin for a leader link.`,
  qApproved: (n: string) => `🎉 <b>${esc(n)}</b> is approved, and you're its leader!\n\nYou can now create ${esc(n)} events, show their QR at the door and see your club's numbers.`,
  qDeclined: (n: string) => `Your request to start <b>${esc(n)}</b> wasn't approved this time. If you have questions, talk to the SU team.`,
  // admins: club requests
  qNew: (n: string, about: string, who: string) => `🏷 <b>Club request</b>\n\n<b>${esc(n)}</b>${about ? `\n${esc(about)}` : ''}\n\nFrom: ${who}`,
  qApprove: '✅ Approve',
  qDecline: '✖ Decline',
  qDidApprove: (n: string, who: string) => `✅ Approved: <b>${esc(n)}</b>. ${who} is its leader.`,
  qDidDecline: (n: string) => `Declined: <b>${esc(n)}</b>. They were told.`,
  qAlready: (n: string, how: string) => `<b>${esc(n)}</b> was already ${how}.`,
  qTaken: (n: string) => `A club called <b>${esc(n)}</b> already exists now. To add them to it, send them its leader link; or decline this request.`,
  qRequests: (n: number) => `📥 Requests (${n})`,
  qNone: 'No club requests waiting.',

  // SU admins made in the Mini App
  nowAdmin: (by: string) => `🛡 ${by} made you an <b>SU admin</b>.\n\nYou can now run every club's events, approve new clubs, manage branches and see all reports. Open SU to start.`,
  noLongerAdmin: (by: string) => `${by} removed your <b>SU admin</b> role. You can still check in and sign up for events as before.`,

  // admins: branches
  btnBranches: '📍 Branches',
  bList: (list: string[]) => `📍 <b>Branches</b>\n\n${list.map((b) => `• ${esc(b)}`).join('\n')}\n\nRemoving a branch hides it from new events; old events keep it.`,
  bAdd: '➕ Add a branch',
  bAskName: 'Name of the new branch?\n\nSend /cancel to stop.',
  bExists: (n: string) => `<b>${esc(n)}</b> is already on the list.`,

  // organizers: running an event
  aList: '🛠 <b>Your events</b>\nTap one to run it: QR, edit, message, attendance.',
  aNone: 'No events yet. Tap ➕ New event.',
  aCancelAsk: (t: string) => `Cancel <b>${esc(t)}</b>? Everyone signed up will be told.`,
  aCancelYes: 'Yes, cancel it',
  aCancelNo: 'No, keep it',
  btnDelete: '🗑 Delete event',
  oops: "😕 Sorry, something went wrong on our side. Please try again in a minute.",
  btnEdit: '✏️ Edit',
  btnRepeat: '🔁 Same again next Sunday',
  btnMessage: '✉️ Message signed-up',
  eWhat: (t: string) => `✏️ What do you want to change in <b>${esc(t)}</b>?`,
  eFields: { title: 'Title', when: 'Start', dur: 'Length', branch: 'Branch', place: 'Place', seats: 'Seat limit' } as Record<EditField, string>,
  eAsk: {
    title: 'Send the new <b>title</b>.',
    when: 'Send the new <b>start</b>: a time like <code>15:00</code> (same day), or a date and time like <code>2026-12-20 15:00</code>.',
    dur: 'How <b>long</b>? Tap one, or send minutes (e.g. 75).',
    branch: 'Which <b>branch</b>?',
    place: 'Send the new <b>place</b> (room, address).',
    seats: 'Send the new <b>seat limit</b>, or tap No limit.',
  } as Record<EditField, string>,
  eNoPlace: 'No place',
  eSaved: (told: number, promoted: number, over: number) => `✅ Saved.${told ? ` ${told === 1 ? '1 person signed up was' : `${told} people signed up were`} told about the change.` : ''}${promoted ? ` ${promoted === 1 ? '1 person' : `${promoted} people`} from the waitlist got a seat.` : ''}${over > 0 ? ` ${over} more ${over === 1 ? 'person is' : 'people are'} signed up than the new limit: nobody loses their seat, and new sign-ups go to the waitlist.` : ''}`,
  eCancelled: "A cancelled event can't be changed.",
  eTitleBad: 'The title needs at least 2 characters.',
  eventChanged: (c: string) => `📝 <b>An event you signed up for has changed.</b>\n\n${c}`,
  rnIntro: (when: string) => `🔁 The same event on <b>${when}</b>. Check it, then save (you can still change it afterwards with ✏️ Edit).`,
  mAsk: (t: string, n: number, left: number) => `✉️ Write the message for the <b>${n}</b> ${n === 1 ? 'person' : 'people'} on <b>${esc(t)}</b> (signed up, waiting or came). It comes from the bot, under the event's name.\n\n${left} message${left === 1 ? '' : 's'} left for this event. Send /cancel to stop.`,
  mNobody: 'No one has signed up for this event yet, so there is no one to message.',
  mPreview: (n: number, msg: string) => `They'll get this:\n\n${msg}\n\nSend it to <b>${n}</b> ${n === 1 ? 'person' : 'people'}?`,
  mYes: '✉️ Send it',
  mNo: "Don't send",
  mSent: (n: number, left: number) => `✉️ Sent to ${n === 1 ? '1 person' : `${n} people`}. ${left} message${left === 1 ? '' : 's'} left for this event.`,
  mLimit: (n: number) => `This event has had ${n} messages already, the most it can have.`,
  mEmpty: 'Send the message as text (up to 1000 characters).',
  orgMessage: (title: string, from: string, text: string) => `📣 <b>${esc(title)}</b>\n<i>From ${esc(from)}</i>\n\n${esc(text)}`,
  aDeleteAsk: (t: string, n: number) => `Delete <b>${esc(t)}</b> for good?\n\nIt disappears from every list${n ? `, and its <b>${n}</b> check-in${n === 1 ? '' : 's'} stop counting in people's history and the reports` : ''}. This can't be undone.\n\nOnly want to call it off? Use ❌ Cancel event instead.`,
  aDeleteYes: 'Yes, delete it',
  aDeleteDone: (t: string, n: number) => `🗑 <b>${esc(t)}</b> is deleted.${n ? ` ${n === 1 ? '1 person signed up was' : `${n} people signed up were`} told it's off.` : ''}`,
  aDeleteHasCheckins: (t: string) => `People have checked in to <b>${esc(t)}</b>, so only an SU admin can delete it. To call it off, use ❌ Cancel event.`,
  aCancelDone: (n: number) => `❌ Event cancelled. ${n === 1 ? '1 person was' : `${n} people were`} told.`,
  aReposted: '📢 Posted to the channel.',
  aPostFailed: (ch: string) => `⚠️ I couldn't post to ${esc(ch)}. Make the bot an admin there with "Post messages" on, then try again.`,
};

export type TgUser = { id: number; is_bot?: boolean; first_name?: string; last_name?: string; username?: string; language_code?: string };

const cleanText = (s: unknown, max: number) => String(s ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
/** A message's text: line breaks kept (up to two in a row), other control characters dropped. */
const messageText = (s: unknown) => String(s ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, ' ')
  .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 1000);
const nameOf = (u: TgUser) => cleanText([u.first_name, u.last_name].filter(Boolean).join(' '), 60) || 'Student';


// ---- accounts ----
// Finds the SUper account for a Telegram user, making one the first time. Returns null when the
// account can't use SU (suspended or deleted).
export async function suAccount(from: TgUser): Promise<{ uid: string; name: string; created: boolean } | null> {
  const chatRef = db.collection('telegramChats').doc(String(from.id));
  const name = nameOf(from);
  const username = from.username ? cleanText(from.username, 64) : null;
  const personOf = (id: string) => [db.collection('users').doc(id), accountRef(id)];
  // Most people have the account the bot made for them, so it's read along with the link to it.
  const [chat, ...own] = await db.getAll(chatRef, ...personOf(`tg${from.id}`));
  const linked = chat.data()?.uid as string | undefined;
  if (linked) {
    const [profile, account] = linked === `tg${from.id}` ? own : await db.getAll(...personOf(linked));
    const p = profile.data();
    if (!p || p.isSuspended || p.isDeleted || account.data()?.deletionScheduledFor) return null;
    // Keep the Telegram name and username current (an SU account's name is its Telegram name).
    const a = account.data() || {};
    // A bot account whose merge into this one didn't finish: finish it now.
    if (typeof a.telegramMergeFrom === 'string') {
      await S.mergeBotAccount(a.telegramMergeFrom, linked).catch(async (e) => {
        console.error(`Could not merge bot account ${a.telegramMergeFrom} into ${linked} yet`, e);
        await reportError(e, 'mergeBotAccount');
      });
    }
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
  lines.push(ev.kind === 'event' ? T.kindEvent : T.kindClub);
  lines.push('', `📅 ${S.fmtWhen(ev.startsAt)}–${S.fmtTime(ev.endsAt)}`);
  if (ev.place) lines.push(`📍 ${esc(ev.place)}`);
  if (opts.counts !== false) {
    lines.push('', ev.seats ? `👥 ${ev.going}/${ev.seats} signed up${ev.waitlist ? ` · ${ev.waitlist} waiting` : ''}` : `👥 ${ev.going} signed up`);
  }
  if (ev.status === 'cancelled') lines.unshift('❌ <b>CANCELLED</b>', '');
  return lines.join('\n');
}
type Button = { text: string; callback_data?: string; url?: string; web_app?: { url: string } };
type EditField = 'title' | 'when' | 'dur' | 'branch' | 'place' | 'seats';
/** Always a new message: for things to keep (notices, links, reminders) and for messages to others. */
const send = (chatId: number | string, text: string, rows?: Button[][]) => telegramApi('sendMessage', {
  chat_id: chatId, text, parse_mode: 'HTML', link_preview_options: { is_disabled: true },
  ...(rows ? { reply_markup: { inline_keyboard: rows } } : {}),
});
/** While a tap is handled: the message its button is on. The tap's first reply replaces that message, so menus
 *  and old buttons don't pile up in the chat; anything after it is a new message. */
type TapContext = { cbId: string; chatId: number; messageId?: number; used: boolean; pop?: string; answered?: boolean };
const tapped = new AsyncLocalStorage<TapContext>();
/** A small pop-up on the tapped button once the tap is handled ("✅ You're signed up"): feedback without another message. */
const pop = (text: string) => { const t = tapped.getStore(); if (t) t.pop = text; };
/** Answers the tap now (Telegram stops the button's spinner and shows the pop-up, if any). Done once, at the end
 *  of the tap or with its first reply, or earlier before a slow part (messaging many people), so the button
 *  doesn't spin meanwhile. Set the pop-up (pop) before that first reply. */
async function answerTap(extra: Record<string, unknown> = {}) {
  const t = tapped.getStore();
  if (!t || t.answered) return;
  t.answered = true;
  await telegramApi('answerCallbackQuery', { callback_query_id: t.cbId, ...(t.pop ? { text: t.pop.slice(0, 200) } : {}), ...extra });
}
async function say(chatId: number | string, text: string, rows?: Button[][]) {
  const t = tapped.getStore();
  if (t && t.messageId && !t.used && t.chatId === chatId) {
    t.used = true;
    const [r] = await Promise.all([telegramApi('editMessageText', {
      chat_id: chatId, message_id: t.messageId, text, parse_mode: 'HTML', link_preview_options: { is_disabled: true },
      reply_markup: { inline_keyboard: rows || [] },
    }), answerTap()]);
    // Unchanged (🔄 Refresh with nothing new) is fine; a message that can't be edited (a file, too old) gets a new one.
    if (r.ok || /not modified/i.test(r.description || '')) return r;
  }
  return send(chatId, text, rows);
}
/** Messages people by account (their linked Telegram chat), a little apart so Telegram doesn't refuse. */
async function tell(uids: string[], text: string, rows?: Button[][]) {
  const chats = await S.chatsOf(uids);
  if (chats.size > 10) await answerTap(); // a while at 40 ms each: answer the tap first
  for (const chatId of chats.values()) {
    await send(chatId, text, rows);
    await new Promise((r) => setTimeout(r, 40));
  }
}
const cancelRow = (eventId: string): Button[][] => [[{ text: T.btnCancelReg, callback_data: `cx:${eventId}` }]];
const homeRow = (): Button[] => [{ text: T.btnHome, callback_data: 'home' }];
/** Where to go next as a student: their events, all events, home. */
const nextRows = (): Button[][] => [[{ text: T.btnMine, callback_data: 'mine' }, { text: T.btnEvents, callback_data: 'list' }], homeRow()];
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
/** The channel post's numbers after someone signed up or cancelled. Done after they have their answer, and a
 *  failure here isn't theirs to hear about. */
const refreshPostAfter = (eventId: string) => refreshPost(eventId).catch(async (e) => {
  console.error('[su] could not update the channel post', e);
  await reportError(e, 'refreshPost');
});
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
    case 'tooMany': return T.tooManyCodes;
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
  if ('ok' in r) { pop(T.pCounted); return say(chatId, T.checkedIn(r.event.title, r.stats.total, r.stats.month)); }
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
  const [r] = await Promise.all([S.signUp(uid, eventId), S.clearState(uid)]);
  if ('error' in r) return say(chatId, problemText(r.error, r.event));
  const c = card(r.event, { counts: false });
  if (!r.already) pop(r.status === 'going' ? T.pSignedUp : T.pWaitlist);
  const text = r.status === 'going' ? (r.already ? T.already(c) : T.registered(c)) : (r.already ? T.alreadyWait(c, r.pos) : T.waitlisted(c, r.pos));
  const said = await say(chatId, text, [...cancelRow(eventId), ...nextRows()]);
  if (!r.already) await refreshPostAfter(eventId);
  return said;
}
/** Cancelling a sign-up asks first: one stray tap would give the seat away to the waitlist. */
async function cancelAsk(chatId: number, uid: string, eventId: string) {
  const [ev, statuses] = await Promise.all([S.getEvent(eventId), S.myStatus(uid, [eventId])]);
  const mine = statuses.get(eventId);
  if (!ev || (mine !== 'Registered' && mine !== 'Waitlisted')) return showEvent(chatId, uid, eventId);
  return say(chatId, T.cancelRegAsk(ev.title, mine === 'Waitlisted'),
    [[{ text: T.cancelRegYes, callback_data: `cxy:${eventId}` }, { text: T.cancelRegNo, callback_data: `se:${eventId}` }]]);
}
async function cancelChat(chatId: number, uid: string, eventId: string) {
  const r = await S.cancelSignUp(uid, eventId);
  if (!r) return showEvent(chatId, uid, eventId);
  pop(T.pUnsigned);
  const said = await say(chatId, T.regCancelled(r.event.title), nextRows());
  await tell(r.promoted, T.promoted(r.event.title, S.fmtWhen(r.event.startsAt)), cancelRow(eventId));
  await refreshPostAfter(eventId);
  return said;
}

// ---- menus ----
// Students see what they need (the app, events, their events); organizer tools are one tap further.
async function homeRows(uid: string) {
  const rows: Button[][] = [
    [{ text: T.btnApp, web_app: { url: appUrl() } }],
    [{ text: T.btnEvents, callback_data: 'list' }, { text: T.btnMine, callback_data: 'mine' }],
  ];
  const role = await S.roleOf(uid);
  if (role !== 'student') rows.push([{ text: T.btnOrganizer, callback_data: 'org' }]);
  if (role !== 'admin') rows.push([{ text: T.btnStartClub, callback_data: 'rq' }]);
  return rows;
}
const home = async (chatId: number, uid: string, name: string) => say(chatId, T.welcome(name), await homeRows(uid));
async function organizerMenu(chatId: number, uid: string) {
  const rows: Button[][] = [
    [{ text: T.btnNew, callback_data: 'new' }, { text: T.btnAdminEvents, callback_data: 'admin' }],
    [{ text: T.btnReports, callback_data: 'rep:lw' }],
  ];
  if (await S.isAdmin(uid)) rows.push([{ text: T.btnClubs, callback_data: 'clubs' }, { text: T.btnBranches, callback_data: 'br' }]);
  rows.push(homeRow());
  return say(chatId, T.orgMenu, rows);
}
/** How an event stands for this person: signed up, waiting, full, or the seats left. */
function standing(ev: SuEvent, mine?: string) {
  if (mine === 'CheckedIn') return { mark: '✅ ', note: T.youCame };
  if (mine === 'Registered') return { mark: '✅ ', note: T.youreIn };
  if (mine === 'Waitlisted') return { mark: '⏳ ', note: T.youWait };
  if (S.isFull(ev)) return { mark: '🔴 ', note: T.full };
  return { mark: '', note: ev.seats ? T.seatsLeft(ev.seats - ev.going) : '' };
}
/** The events as an agenda, a heading per day; each event is a button below (from: l = the list, m = my events). */
function agenda(title: string, evs: { ev: SuEvent; mine?: string }[], from: 'l' | 'm') {
  const lines = [title];
  let day = '';
  for (const { ev, mine } of evs) {
    const d = S.fmtDay(ev.startsAt);
    if (d !== day) { lines.push('', `<b>${d}</b>`); day = d; }
    const { note } = standing(ev, mine);
    lines.push(`${S.fmtTime(ev.startsAt)} · ${esc(ev.title)}${ev.place ? ` · 📍 ${esc(ev.place)}` : ''}${note ? ` · ${note}` : ''}`);
  }
  const rows = evs.map(({ ev, mine }) => [{
    text: `${standing(ev, mine).mark}${S.fmtDay(ev.startsAt)} ${S.fmtTime(ev.startsAt)} · ${ev.title}`.slice(0, 60),
    callback_data: from === 'm' ? `se:${ev.id}:m` : `se:${ev.id}`,
  }]);
  return { text: lines.join('\n'), rows };
}
async function listEvents(chatId: number, uid: string) {
  const evs = (await S.upcomingEvents()).slice(0, 20);
  if (!evs.length) return say(chatId, T.noEvents, [[{ text: T.btnMine, callback_data: 'mine' }], homeRow()]);
  const mine = await S.myStatus(uid, evs.map((e) => e.id));
  const a = agenda(T.pickEvent, evs.map((ev) => ({ ev, mine: mine.get(ev.id) })), 'l');
  return say(chatId, a.text, [...a.rows, [{ text: T.btnMine, callback_data: 'mine' }], homeRow()]);
}
async function showEvent(chatId: number, uid: string, eventId: string, from: 'l' | 'm' = 'l') {
  const back: Button[][] = [[{ text: T.btnBack, callback_data: from === 'm' ? 'mine' : 'list' }, ...homeRow()]];
  const [ev, statuses] = await Promise.all([S.getEvent(eventId), S.myStatus(uid, [eventId])]);
  if (!ev) return say(chatId, T.notFound, back);
  if (ev.status === 'cancelled') return say(chatId, T.cancelled(ev.title), back);
  if (ev.endsAt <= Date.now()) return say(chatId, T.ended(ev.title), back);
  const mine = statuses.get(eventId);
  const note = standing(ev, mine).note;
  const rows = mine === 'Registered' || mine === 'Waitlisted'
    ? cancelRow(eventId)
    : mine === 'CheckedIn' ? [] : [[{ text: S.isFull(ev) ? T.btnWaitlist : T.btnRegister, callback_data: `rg:${eventId}` }]];
  return say(chatId, mine ? `${card(ev)}\n\n${note}` : card(ev), [...rows, ...back]);
}
async function myEventsChat(chatId: number, uid: string) {
  const mine = await S.myEvents(uid);
  if (!mine.length) return say(chatId, T.myNone, [[{ text: T.btnEvents, callback_data: 'list' }], homeRow()]);
  const a = agenda(T.myList, mine.map((m) => ({ ev: m.event, mine: m.status })), 'm');
  return say(chatId, a.text, [...a.rows, [{ text: T.btnEvents, callback_data: 'list' }], homeRow()]);
}

// ---- organizers: running an event ----
async function adminList(chatId: number, uid: string) {
  const evs = await S.managedEvents(uid);
  const foot: Button[][] = [[{ text: T.btnNew, callback_data: 'new' }], [{ text: T.btnBack, callback_data: 'org' }, ...homeRow()]];
  if (!evs.length) return say(chatId, T.aNone, foot);
  return say(chatId, T.aList, [...evs.slice(0, 30).map((e) => [{ text: `${e.status === 'cancelled' ? '❌ ' : ''}${S.fmtWhen(e.startsAt)} · ${e.title}`.slice(0, 60), callback_data: `ev:${e.id}` }]), ...foot]);
}
/** The event's sign-up link, to send to anyone or put in posts, with a Telegram share button. */
async function linkChat(chatId: number, ev: SuEvent) {
  const link = await S.signUpLink(ev.id);
  const share = `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(`${ev.title} · ${S.fmtWhen(ev.startsAt)}`)}`;
  return send(chatId, T.aLink(ev.title, link), [[{ text: T.btnShare, url: share }]]); // a message to keep and forward
}
/** An event's card for its organizers: the main actions, and the rest under ⚙️ More. A note (what just happened) goes on top. */
async function adminCard(chatId: number, uid: string, eventId: string, opts: { note?: string; more?: boolean } = {}) {
  const ev = await S.getEvent(eventId);
  if (!ev) return say(chatId, T.notFound, [[{ text: T.btnAllEvents, callback_data: 'admin' }]]);
  const del: Button[][] = (await S.canDelete(uid, ev)) ? [[{ text: T.btnDelete, callback_data: `dl:${eventId}` }]] : [];
  const open = S.checkinOpen(ev);
  const mode = {
    auto: `🕒 Check-in: automatic, ${S.fmtTime(ev.startsAt - S.CHECKIN_BEFORE_MS)}–${S.fmtTime(ev.endsAt + S.CHECKIN_AFTER_MS)}${open ? ' (open now)' : ''}`,
    open: '🔓 Check-in: OPEN', closed: '🔒 Check-in: CLOSED',
  }[ev.checkin];
  const info = [card(ev, { counts: false }), '', `✅ Counted: <b>${ev.checked}</b>${ev.going ? ` · 📝 signed up: ${ev.going}` : ''}`, mode].join('\n');
  const text = [opts.note, opts.more ? T.moreFor(ev.title) : '', info].filter(Boolean).join('\n\n');
  const repeat: Button = { text: T.btnRepeat, callback_data: `rn:${eventId}` };
  const csv: Button = { text: '📋 Attendance list', callback_data: `csv:${eventId}` };
  const back: Button[] = [{ text: T.btnAllEvents, callback_data: 'admin' }];
  const rows: Button[][] = ev.status === 'cancelled' ? [[csv], [repeat], ...del, back] : opts.more ? [
    [csv],
    [ev.checkin === 'open' ? { text: '🔒 Close check-in', callback_data: `ci:${eventId}:closed` } : { text: '🔓 Open check-in now', callback_data: `ci:${eventId}:open` },
      { text: '🕒 Automatic', callback_data: `ci:${eventId}:auto` }],
    [{ text: ev.post ? '📢 Post again' : '📢 Post to channel', callback_data: `rp:${eventId}` }],
    [repeat],
    [{ text: '❌ Cancel event', callback_data: `cn:${eventId}` }],
    ...del,
    [{ text: T.btnBack, callback_data: `ev:${eventId}` }],
  ] : [
    [{ text: '📺 Show QR', web_app: { url: appUrl(`?live=${eventId}`) } }, { text: T.btnLink, callback_data: `sl:${eventId}` }],
    [{ text: T.btnEdit, callback_data: `ed:${eventId}` }, { text: T.btnMessage, callback_data: `mg:${eventId}` }],
    [{ text: '🔄 Refresh', callback_data: `ev:${eventId}:r` }, { text: T.btnMore, callback_data: `mo:${eventId}` }],
    back,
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
async function cancelEventChat(chatId: number, uid: string, eventId: string) {
  const ev = await S.getEvent(eventId);
  if (!ev || ev.status === 'cancelled') return adminCard(chatId, uid, eventId);
  const people = await S.cancelEvent(eventId);
  await refreshPost(eventId);
  pop(T.pCancelled);
  await tell(people, T.eventCancelledNotice(ev.title, S.fmtWhen(ev.startsAt)));
  return adminCard(chatId, uid, eventId, { note: T.aCancelDone(people.length) });
}
/** After an event is deleted: its channel post goes (or, when Telegram won't delete an old one, says it's off), and people signed up hear it's off. */
async function afterDelete(ev: SuEvent, people: string[]) {
  if (ev.post) {
    const gone = await telegramApi('deleteMessage', { chat_id: ev.post.chatId, message_id: ev.post.messageId });
    if (!gone.ok) {
      await telegramApi('editMessageText', {
        chat_id: ev.post.chatId, message_id: ev.post.messageId, text: T.cancelled(ev.title), parse_mode: 'HTML', reply_markup: { inline_keyboard: [] },
      });
    }
  }
  await tell(people, T.eventCancelledNotice(ev.title, S.fmtWhen(ev.startsAt)));
}
async function deleteEventChat(chatId: number, uid: string, eventId: string) {
  const r = await S.deleteEvent(uid, eventId);
  if ('error' in r) {
    const ev = r.error === 'hasCheckins' ? await S.getEvent(eventId) : null;
    return say(chatId, ev ? T.aDeleteHasCheckins(ev.title) : T.notFound);
  }
  pop(T.pDeleted);
  await afterDelete(r.event, r.tell);
  return say(chatId, T.aDeleteDone(r.event.title, r.tell.length), [[{ text: T.btnAllEvents, callback_data: 'admin' }]]);
}

/** When handling someone's message or tap fails, they still get an answer (the error itself goes to Sentry). */
export async function replyToFailedUpdate(update: { message?: { chat?: { id?: number; type?: string } }; callback_query?: { id?: string; from?: { id?: number }; message?: { chat?: { id?: number; type?: string } } } }) {
  const cb = update.callback_query;
  const chat = cb ? (cb.message?.chat?.type && cb.message.chat.type !== 'private' ? null : cb.message?.chat?.id ?? cb.from?.id)
    : update.message?.chat?.type === 'private' ? update.message.chat.id : null;
  if (cb?.id) await telegramApi('answerCallbackQuery', { callback_query_id: cb.id });
  if (Number.isInteger(chat)) await say(chat!, T.oops);
}

// ---- organizers: changing an event, the same again next Sunday, a message to everyone on it ----
/** Checks a change an organizer asked for (the chat and the app share it); returns the change or what's wrong with it. */
async function checkChange(ev: SuEvent, field: EditField, value: unknown): Promise<S.EventChanges | string> {
  const t = String(value ?? '').trim();
  switch (field) {
    case 'title': { const title = cleanText(t, 80); return title.length >= 2 ? { title } : T.eTitleBad; }
    case 'when': {
      // a bare time keeps the day
      const hm = /^(\d{1,2})[:.](\d{2})$/.exec(t);
      const at = hm && Number(hm[1]) < 24 && Number(hm[2]) < 60
        ? S.parseLocal(`${S.fmtStamp(ev.startsAt).slice(0, 10)} ${hm[1]}:${hm[2]}`) : S.parseLocal(t);
      if (at === ev.startsAt) return {};
      return at && at > Date.now() - 12 * HOUR ? { startsAt: at } : T.aWhenBad(whenExample());
    }
    case 'dur': { const minutes = Number(t); return Number.isInteger(minutes) && minutes >= 10 && minutes <= 1440 ? { minutes } : T.aDurBad; }
    case 'branch': { const list = [...(await S.branches()), S.OTHER_BRANCH]; return list.includes(t) ? { branch: t } : T.aBranch; }
    case 'place': return { place: cleanText(t, 100) };
    case 'seats': { const seats = Number(t); return Number.isInteger(seats) && seats >= 0 && seats <= 100000 ? { seats } : T.aSeatsBad; }
  }
}
/** Saves a change and tells people: a new time, place or branch to everyone on it; a freed seat to who gets it. */
async function changeEvent(eventId: string, c: S.EventChanges) {
  const r = await S.editEvent(eventId, c);
  if ('error' in r) return r;
  if (r.before.post) await refreshPost(eventId);
  if (r.tell.length) await tell(r.tell, T.eventChanged(card(r.event, { counts: false })), cancelRow(eventId));
  if (r.promoted.length) await tell(r.promoted, T.promoted(r.event.title, S.fmtWhen(r.event.startsAt)), cancelRow(eventId));
  return r;
}
const changedText = (r: { event: SuEvent; tell: string[]; promoted: string[] }) =>
  T.eSaved(r.tell.length, r.promoted.length, r.event.seats > 0 ? r.event.going - r.event.seats : 0);
async function editMenu(chatId: number, ev: SuEvent) {
  if (ev.status === 'cancelled') return say(chatId, T.eCancelled);
  const f = (k: EditField) => ({ text: T.eFields[k], callback_data: `ef:${ev.id}:${k}` });
  return say(chatId, T.eWhat(ev.title), [[f('title'), f('when')], [f('dur'), f('branch')], [f('place'), f('seats')], [{ text: '⬅️ Back', callback_data: `ev:${ev.id}` }]]);
}
async function askEdit(chatId: number, uid: string, ev: SuEvent, field: EditField) {
  if (ev.status === 'cancelled') return say(chatId, T.eCancelled);
  await S.setState(uid, { step: `edit:${field}`, eventId: ev.id, at: Date.now() });
  const rows: Button[][] = field === 'dur' ? [[60, 90, 120, 180].map((m) => ({ text: `${m / 60} h`, callback_data: `ex:${ev.id}:dur:${m}` }))]
    : field === 'place' ? [[{ text: T.eNoPlace, callback_data: `ex:${ev.id}:place:` }]]
      : field === 'seats' ? [[{ text: T.aNoLimit, callback_data: `ex:${ev.id}:seats:0` }]]
        : [];
  if (field === 'branch') {
    const list = [...(await S.branches()), S.OTHER_BRANCH];
    list.forEach((b, i) => { if (i % 2 === 0) rows.push([]); rows[rows.length - 1].push({ text: b, callback_data: `ex:${ev.id}:branch:${i}` }); });
  }
  rows.push([{ text: '⬅️ Back', callback_data: `ed:${ev.id}` }]);
  return say(chatId, T.eAsk[field], rows);
}
/** An answer to an edit question (typed, or a button's value). */
async function editAnswer(chatId: number, uid: string, eventId: string, field: EditField, value: string) {
  const ev = await S.getEvent(eventId);
  if (!ev || !(await S.canManage(uid, ev))) { await S.clearState(uid); return say(chatId, T.notYours); }
  const c = await checkChange(ev, field, value);
  if (typeof c === 'string') return say(chatId, c);
  await S.clearState(uid);
  const r = await changeEvent(eventId, c);
  if ('error' in r) return say(chatId, r.error === 'cancelled' ? T.eCancelled : T.notFound);
  pop(T.pSaved);
  return adminCard(chatId, uid, eventId, { note: changedText(r) });
}
/** The same event next Sunday: a filled-in draft at its last step, to check and save like a new one. */
async function repeatChat(chatId: number, uid: string, ev: SuEvent) {
  const su = ev.kind === 'event';
  if (su && !(await S.isAdmin(uid))) return say(chatId, T.notYours);
  const at = S.repeatAt(ev);
  return askStep(chatId, uid, 'confirm', {
    title: ev.title, su, ...(su ? {} : { clubId: ev.clubId, clubName: ev.club }), branch: ev.branch || S.OTHER_BRANCH,
    startsAt: at, minutes: Math.round((ev.endsAt - ev.startsAt) / 60000), place: ev.place, seats: ev.seats,
  }, T.rnIntro(S.fmtWhen(at)));
}
/** Who a message about the event comes from, in its header. */
const messageFrom = (ev: SuEvent) => (ev.kind === 'event' ? 'the Student Union' : ev.club || 'the organizers');
async function messageAsk(chatId: number, uid: string, ev: SuEvent) {
  if (ev.status === 'cancelled') return say(chatId, T.eCancelled);
  const left = await S.messagesLeft(ev.id);
  if (!left) return say(chatId, T.mLimit(S.MESSAGES_PER_EVENT));
  const n = (await S.reachOf(ev.id));
  if (!n) return say(chatId, T.mNobody);
  await S.setState(uid, { step: 'msg', eventId: ev.id, at: Date.now() });
  return say(chatId, T.mAsk(ev.title, n, left), [[{ text: T.mNo, callback_data: `ev:${ev.id}` }]]);
}
/** Sends an organizer's message to everyone on the event; the count of messages it may have is checked first. */
async function sendEventMessage(ev: SuEvent, text: string) {
  const r = await S.messageEvent(ev.id);
  if ('error' in r) return r;
  await tell(r.to, T.orgMessage(r.event.title, messageFrom(r.event), text));
  return { sent: r.to.length, left: r.left };
}

// ---- organizers: a new event, step by step ----
// Each answer is kept in suState/{uid} (step 'new:<what>'), so the chat can ask the next question.
type Draft = { title?: string; su?: boolean; clubId?: string; clubName?: string; branch?: string; startsAt?: number; minutes?: number; place?: string; seats?: number };
const NEW_STEPS = ['title', 'club', 'branch', 'when', 'dur', 'place', 'seats', 'confirm'] as const;
type NewStep = typeof NEW_STEPS[number];
const whenExample = () => `${S.fmtStamp(Date.now() + DAY).slice(0, 10)} 18:00`;
const ask = (uid: string, step: NewStep, data: Draft) => S.setState(uid, { step: `new:${step}`, data, at: Date.now() });

async function newEvent(chatId: number, uid: string) {
  if (!(await S.isOrganizer(uid))) return say(chatId, T.notOrganizer);
  await ask(uid, 'title', {});
  return say(chatId, T.aTitle);
}
/** Asks the question for a step (after saving what came before). */
async function askStep(chatId: number, uid: string, step: NewStep, d: Draft, intro?: string) {
  await ask(uid, step, d);
  switch (step) {
    case 'title': return say(chatId, T.aTitle);
    case 'club': {
      const admin = await S.isAdmin(uid);
      const list = await S.clubsFor(uid);
      const rows = list.slice(0, 30).map((c) => [{ text: c.name, callback_data: `nc:${c.id}` }]);
      // SU admins can make an SU event (no club); club leaders make their club's meetings
      if (admin) rows.unshift([{ text: T.aSuEvent, callback_data: 'nc:su' }]);
      return say(chatId, admin ? T.aClubPickAdmin : T.aClubPick, rows);
    }
    case 'branch': {
      const list = [...(await S.branches()), S.OTHER_BRANCH];
      const rows: Button[][] = [];
      list.forEach((b, i) => { if (i % 2 === 0) rows.push([]); rows[rows.length - 1].push({ text: b, callback_data: `nb:${i}` }); });
      return say(chatId, T.aBranch, rows);
    }
    // SU events and club meetings are on Sundays
    case 'when': return say(chatId, T.aWhenSunday(S.fmtDay(S.nextSunday()), whenExample()), [[{ text: T.aNow, callback_data: 'nw' }]]);
    case 'dur': return say(chatId, T.aDur, [[60, 90, 120, 180].map((m) => ({ text: `${m / 60} h`, callback_data: `nd:${m}` }))]);
    case 'place': return say(chatId, T.aPlace, [[{ text: T.skip, callback_data: 'np' }]]);
    case 'seats': return say(chatId, T.aSeats, [[{ text: T.aNoLimit, callback_data: 'ns' }]]);
    case 'confirm': return say(chatId, (intro ? `${intro}\n\n` : '') + T.aPreview(draftCard(d)), [
      [{ text: T.aSavePost, callback_data: 'nf:post' }],
      [{ text: T.aSaveOnly, callback_data: 'nf:save' }, { text: T.aDiscard, callback_data: 'nf:drop' }],
    ]);
  }
}
function draftCard(d: Draft) {
  const end = (d.startsAt || 0) + (d.minutes || 0) * 60000;
  const lines = [`<b>${esc(d.title)}</b>`, esc([d.su ? 'Student Union' : d.clubName, d.branch].filter(Boolean).join(' · ')), d.su ? T.kindEvent : T.kindClub, '', `📅 ${S.fmtWhen(d.startsAt || 0)}–${S.fmtTime(end)}`];
  if (d.place) lines.push(`📍 ${esc(d.place)}`);
  lines.push(`👥 ${d.seats ? `${d.seats} seat${d.seats === 1 ? '' : 's'}` : 'No seat limit'}`);
  return lines.join('\n');
}
/** The draft without some answers. Firestore refuses undefined values, so answers are removed, never set to undefined. */
const without = (d: Draft, ...keys: (keyof Draft)[]) => { const c = { ...d }; for (const k of keys) delete c[k]; return c; };
const nextStep = (step: NewStep) => NEW_STEPS[NEW_STEPS.indexOf(step) + 1];
/** A typed answer to the question the chat is waiting on. */
async function draftAnswer(chatId: number, uid: string, step: NewStep, d: Draft, text: string) {
  const t = text.trim();
  switch (step) {
    case 'title': {
      const title = cleanText(t, 80);
      if (title.length < 2) return say(chatId, T.aTitle);
      return askStep(chatId, uid, 'club', { ...d, title });
    }
    case 'club': {
      // Leaders tap one of their clubs; admins may also type a club's name (a new name makes the club).
      const name = cleanText(t, 40);
      const list = await S.clubsFor(uid);
      const found = list.find((c) => c.name.toLowerCase() === name.toLowerCase());
      if (found) return askStep(chatId, uid, 'branch', { ...d, su: false, clubId: found.id, clubName: found.name });
      if (!(await S.isAdmin(uid)) || name.length < 2) return askStep(chatId, uid, 'club', d);
      return askStep(chatId, uid, 'branch', { ...without(d, 'clubId'), su: false, clubName: name });
    }
    case 'when': {
      // a bare time means the next Sunday at that time (everything is on Sundays)
      const hm = /^(\d{1,2})[:.](\d{2})$/.exec(t);
      const at = hm && Number(hm[1]) < 24 && Number(hm[2]) < 60 ? S.nextSunday(Number(hm[1]), Number(hm[2])) : S.parseLocal(t);
      if (!at || at < Date.now() - 12 * HOUR) return say(chatId, T.aWhenBad(whenExample()), [[{ text: T.aNow, callback_data: 'nw' }]]);
      return askStep(chatId, uid, 'dur', { ...d, startsAt: at });
    }
    case 'dur': {
      const minutes = Number(t);
      if (!Number.isInteger(minutes) || minutes < 10 || minutes > 1440) return say(chatId, T.aDurBad);
      return askStep(chatId, uid, 'place', { ...d, minutes });
    }
    case 'place': return askStep(chatId, uid, 'seats', { ...d, place: cleanText(t, 100) });
    case 'seats': {
      const seats = Number(t);
      if (!Number.isInteger(seats) || seats < 0 || seats > 100000) return say(chatId, T.aSeatsBad, [[{ text: T.aNoLimit, callback_data: 'ns' }]]);
      return askStep(chatId, uid, 'confirm', { ...d, seats });
    }
    default: return askStep(chatId, uid, step, d); // branch and confirm are buttons: ask again
  }
}
/** The organizer's buttons in the new-event steps (nc: club, nb: branch, nw: now, nd: length, np: no place, ns: no limit, nf: finish). */
async function draftButton(chatId: number, uid: string, data: string) {
  const st = await S.getState(uid);
  const step = st?.step.startsWith('new:') ? st.step.slice(4) as NewStep : null;
  if (!st || !step) return say(chatId, T.aStopped);
  const d = (st.data || {}) as Draft;
  let m: RegExpExecArray | null;
  if (step === 'club' && data === 'nc:su') {
    return (await S.isAdmin(uid)) ? askStep(chatId, uid, 'branch', { ...without(d, 'clubId', 'clubName'), su: true }) : askStep(chatId, uid, 'club', d);
  }
  if (step === 'club' && (m = /^nc:([A-Za-z0-9]{20})$/.exec(data))) {
    const club = (await S.clubsFor(uid)).find((c) => c.id === m![1]);
    return club ? askStep(chatId, uid, 'branch', { ...d, su: false, clubId: club.id, clubName: club.name }) : askStep(chatId, uid, 'club', d);
  }
  if (step === 'branch' && (m = /^nb:(\d+)$/.exec(data))) {
    const list = [...(await S.branches()), S.OTHER_BRANCH];
    const branch = list[Number(m[1])];
    return branch ? askStep(chatId, uid, 'when', { ...d, branch }) : askStep(chatId, uid, 'branch', d);
  }
  if (step === 'when' && data === 'nw') return askStep(chatId, uid, 'dur', { ...d, startsAt: Math.floor(Date.now() / 60000) * 60000 });
  if (step === 'dur' && (m = /^nd:(\d+)$/.exec(data))) return askStep(chatId, uid, 'place', { ...d, minutes: Number(m[1]) });
  if (step === 'place' && data === 'np') return askStep(chatId, uid, 'seats', { ...d, place: '' });
  if (step === 'seats' && data === 'ns') return askStep(chatId, uid, 'confirm', { ...d, seats: 0 });
  if (step === 'confirm' && (m = /^nf:(post|save|drop)$/.exec(data))) {
    await S.clearState(uid);
    if (m[1] === 'drop') return say(chatId, T.aDiscarded, [[{ text: T.btnBack, callback_data: 'org' }, ...homeRow()]]);
    // Leaders only for their own clubs (checked again: a leader may have been removed meanwhile).
    // SU events (no club) are for SU admins only, checked again here
    const su = !!d.su && (await S.isAdmin(uid));
    let club = !su && d.clubId ? (await S.clubsFor(uid)).find((c) => c.id === d.clubId) : undefined;
    if (!su && !club && !d.clubId && d.clubName && (await S.isAdmin(uid))) club = await S.ensureClub(d.clubName, uid);
    if ((!su && !club) || !d.title || !d.branch || !d.startsAt || !d.minutes) return say(chatId, T.notOrganizer);
    const ev = await S.createEvent(uid, { title: d.title, club: su ? null : club!, branch: d.branch, place: d.place || '', startsAt: d.startsAt, minutes: d.minutes, seats: d.seats || 0 });
    const posted = m[1] === 'post' && (await postToChannel(ev));
    const note = m[1] === 'post' ? (posted ? T.aPosted(S.SU_CHANNEL) : T.aSavedPostFailed(S.SU_CHANNEL)) : T.aSaved;
    pop(m[1] === 'post' && !posted ? T.pPostFailed : T.pEventSaved);
    await adminCard(chatId, uid, ev.id, { note });
    return linkChat(chatId, ev);
  }
  return askStep(chatId, uid, step, d); // an old button from an earlier question
}

// ---- admins: clubs and their leaders ----
async function clubList(chatId: number) {
  const list = await S.clubs();
  const rows: Button[][] = list.slice(0, 40).map((c) => [{ text: c.name, callback_data: `cl:${c.id}` }]);
  rows.push([{ text: T.cAdd, callback_data: 'ca' }]);
  const waiting = await S.pendingRequests();
  if (waiting.length) rows.push([{ text: T.qRequests(waiting.length), callback_data: 'rql' }]);
  rows.push([{ text: T.btnBack, callback_data: 'org' }, ...homeRow()]);
  return say(chatId, list.length ? T.cList : T.cNone, rows);
}
async function clubCard(chatId: number, clubId: string, note?: string) {
  const club = await S.getClub(clubId);
  if (!club) return clubList(chatId);
  const leaders = await S.leadersOf(club.id);
  const rows: Button[][] = leaders.map((l) => [{ text: S.removeLabel(l.name), callback_data: `lr:${club.id}:${l.uid}` }]);
  rows.unshift([{ text: T.cInvite, callback_data: `li:${club.id}` }]);
  rows.push([{ text: '⬅️ Clubs', callback_data: 'clubs' }]);
  return say(chatId, (note ? `${note}\n\n` : '') + T.cCard(club.name, leaders), rows);
}
async function inviteChat(chatId: number, uid: string, clubId: string, fresh: boolean) {
  const club = await S.getClub(clubId);
  if (!club) return clubList(chatId);
  const link = await S.inviteLink(await S.inviteToken(club.id, uid, fresh));
  return say(chatId, T.cInviteText(club.name, link), [[{ text: T.cNewLink, callback_data: `ln:${club.id}` }], [{ text: '⬅️ ' + club.name, callback_data: `cl:${club.id}` }]]);
}
async function acceptInviteChat(chatId: number, uid: string, name: string, token: string) {
  const r = await S.acceptInvite(uid, token);
  if (!r) return say(chatId, T.cBadLink);
  if (r.invitedBy && r.invitedBy !== uid) await tell([r.invitedBy], T.cLeaderAdded(name, r.club.name), [[{ text: '🏷 ' + r.club.name, callback_data: `cl:${r.club.id}` }]]);
  return say(chatId, T.cWelcome(r.club.name), [[{ text: T.btnNew, callback_data: 'new' }, { text: T.btnAdminEvents, callback_data: 'admin' }]]);
}

// ---- club requests ----
async function startRequest(chatId: number, uid: string) {
  const pending = await S.pendingRequestOf(uid);
  if (pending) return say(chatId, T.qPending(pending.name));
  await S.setState(uid, { step: 'req:name', at: Date.now() });
  return say(chatId, T.qName);
}
async function whoIs(uid: string) {
  const [p, a] = await Promise.all([db.collection('users').doc(uid).get(), accountRef(uid).get()]);
  const u = a.data()?.telegram?.username;
  return `${esc(p.data()?.fullName || 'Student')}${u ? ` @${esc(u)}` : ''}`;
}
const requestRows = (id: string): Button[][] => [[{ text: T.qApprove, callback_data: `qa:${id}` }, { text: T.qDecline, callback_data: `qd:${id}` }]];
async function sendRequest(chatId: number, uid: string, name: string, about: string) {
  const r = await S.requestClub(uid, name, about);
  if ('error' in r) return say(chatId, r.error === 'pending' ? T.qPending(r.name) : T.qExists(r.name));
  const who = await whoIs(uid);
  await tell((await S.adminIds()).filter((a) => a !== uid), T.qNew(r.name, r.about, who), requestRows(r.id));
  return say(chatId, T.qSent(r.name));
}
async function requestList(chatId: number) {
  const list = await S.pendingRequests();
  if (!list.length) return say(chatId, T.qNone);
  for (const r of list) await send(chatId, T.qNew(r.name, r.about, await whoIs(r.uid)), requestRows(r.id));
}
async function decideChat(chatId: number, adminId: string, id: string, approve: boolean) {
  const r = await S.decideRequest(adminId, id, approve);
  if (!r) return say(chatId, T.notFound);
  const { request } = r;
  if (r.taken) return say(chatId, T.qTaken(r.taken.name), [[{ text: '🏷 ' + r.taken.name, callback_data: `cl:${r.taken.id}` }, { text: T.qDecline, callback_data: `qd:${id}` }]]);
  if (r.already) return say(chatId, T.qAlready(request.name, request.status === 'approved' ? 'approved' : 'declined'));
  if (!approve) {
    await tell([request.uid], T.qDeclined(request.name));
    return say(chatId, T.qDidDecline(request.name));
  }
  await tell([request.uid], T.qApproved(request.name), [[{ text: T.btnNew, callback_data: 'new' }, { text: T.btnAdminEvents, callback_data: 'admin' }]]);
  return say(chatId, T.qDidApprove(request.name, await whoIs(request.uid)), [[{ text: '🏷 ' + request.name, callback_data: `cl:${r.club!.id}` }]]);
}

// ---- admins: branches ----
async function branchList(chatId: number) {
  const list = await S.branches();
  const rows: Button[][] = list.map((b, i) => [{ text: S.removeLabel(b), callback_data: `bx:${i}:${S.branchTag(b)}` }]);
  rows.unshift([{ text: T.bAdd, callback_data: 'ba' }]);
  return say(chatId, T.bList(list), rows);
}

// ---- organizers: reports ----
function vs(a: number, b: number, word: string) {
  if (!b) return a ? ` (none ${word})` : '';
  const pct = Math.round(((a - b) / b) * 100);
  return ` (${pct >= 0 ? '+' : ''}${pct}% vs ${word})`;
}
export function reportText(r: S.Report, title: string) {
  const lines = [`📊 <b>${esc(title)}${r.dept ? ` · ${esc(r.name)}` : ''}</b>`, `${esc(r.label)} · ${esc(r.dept ? r.scope : r.all ? 'all clubs' : r.name)}`, ''];
  if (!r.checkins && !r.events.length) return [...lines, T.rNone].join('\n');
  lines.push(
    `👥 People: <b>${r.people}</b>${vs(r.people, r.prev.people, r.prev.word)}`,
    `✅ Check-ins: <b>${r.checkins}</b>${vs(r.checkins, r.prev.checkins, r.prev.word)}`,
    `🌱 First time: <b>${r.firstTime}</b>`,
  );
  if (r.joined !== null) lines.push(`📢 Joined the channel through the bot: <b>${r.joined}</b>`);
  lines.push(`📅 Events: <b>${r.events.length}</b>`);
  if (r.branches.length > 1) lines.push('', '<b>By branch</b>', ...r.branches.map((b) => `${esc(b.name)}: ${b.people}`));
  if (r.events.length) {
    lines.push('', '<b>Events</b>', ...r.events.slice(0, 15).map((e) => `• ${S.fmtWhen(e.startsAt)} · ${esc(e.title)}${r.all && e.club ? ` (${esc(e.club)})` : ''}: <b>${e.n}</b>`));
    if (r.events.length > 15) lines.push(`…and ${r.events.length - 15} more`);
  }
  if (r.top.length) lines.push('', '<b>Most active</b>', ...r.top.map((t, i) => `${i + 1}. ${esc(t.name)}: ${t.n} events`));
  return lines.join('\n');
}
const reportTitle = (kind: S.ReportKind) => (kind === 'tw' || kind === 'lw' ? 'Weekly report' : 'Monthly report');
/** The report's buttons: the period, and for SU admins the department (Internal / Foreign affairs / all of SU). */
function reportRows(kind: S.ReportKind, scope: S.Scope): Button[][] {
  const dept = scope.dept || 'all';
  const tab = (k: S.ReportKind) => ({ text: (k === kind ? '• ' : '') + T.rKinds[k], callback_data: `rep:${k}:${dept}` });
  const depts = (['internal', 'foreign', 'all'] as const).map((x) => ({ text: (x === dept ? '• ' : '') + T.rDepts[x], callback_data: `rep:${kind}:${x}` }));
  return [...(scope.all ? [depts.slice(0, 2), [depts[2]]] : []), [tab('tw'), tab('lw')], [tab('tm'), tab('lm')],
    [{ text: T.rCsv, callback_data: `rc:${kind}:${dept}` }, { text: T.rApp, web_app: { url: appUrl('?tab=report') } }]];
}
async function reportChat(chatId: number, uid: string, kind: S.ReportKind, dept?: string) {
  const scope = await S.scopeFor(uid, dept);
  if (!scope) return say(chatId, T.notOrganizer);
  return say(chatId, reportText(await S.buildReport(scope, kind), reportTitle(kind)), [...reportRows(kind, scope), [{ text: T.btnBack, callback_data: 'org' }, ...homeRow()]]);
}
export async function sendReportCsv(chatId: number, scope: S.Scope, kind: S.ReportKind) {
  const r = await S.reportCsv(scope, kind);
  if (!r.rows) { await send(chatId, T.rCsvEmpty); return { ok: true }; } // under the report, which stays
  return telegramUpload('sendDocument', 'document', { chat_id: chatId, caption: `📋 ${esc(scope.name)} · ${esc(r.label)}\n✅ ${r.rows} check-in${r.rows === 1 ? '' : 's'}`, parse_mode: 'HTML' },
    { data: Buffer.from(r.csv), name: `su-${S.fileName(r.label)}.csv`, type: 'text/csv' });
}
/** Monday 09:00 (last week) and the 1st at 09:00 (last month), to SU admins and to each club's leaders. */
export async function sendReports(now: number) {
  for (const due of S.reportsDue(now)) {
    if (!(await S.claimReport(due.key))) continue;
    const people = await S.reportRecipients();
    const chats = await S.chatsOf(people.map((p) => p.uid));
    for (const { uid, scope } of people) {
      const chatId = chats.get(uid);
      if (!chatId) continue;
      // SU admins get one report per department (Internal affairs, Foreign affairs); leaders their clubs'
      for (const sc of scope.all ? S.DEPTS.map(S.deptScope) : [scope]) {
        const r = await S.buildReport(sc, due.kind, now);
        if (!r.events.length && (!scope.all || sc.dept === 'foreign')) continue; // nothing on: no message (Internal affairs always gets one)
        await say(chatId, reportText(r, reportTitle(due.kind)), [[{ text: T.rCsv, callback_data: `rc:${due.kind}:${sc.dept || 'all'}` }, { text: T.rApp, web_app: { url: appUrl('?tab=report') } }]]);
        await new Promise((res) => setTimeout(res, 40));
      }
    }
  }
}

// ---- incoming messages and button taps ----
export const handleSuMessage = (chatId: number, from: TgUser, text: string) => S.inOneRequest(() => onMessage(chatId, from, text));
async function onMessage(chatId: number, from: TgUser, text: string) {
  const me = await suAccount(from);
  if (!me) { await say(chatId, T.blocked); return; }
  let m: RegExpExecArray | null;
  // An answer to a question the chat asked (a new event's step, a club or branch name).
  const st = await S.getState(me.uid);
  const asking = st && (st.step.startsWith('new:') || st.step.startsWith('req:') || st.step.startsWith('edit:') || st.step.startsWith('msg')
    || st.step === 'club:name' || st.step === 'branch:name') ? st : null;
  if (asking && /^\/cancel\b/.test(text)) { await S.clearState(me.uid); await say(chatId, T.aStopped); return; }
  if (asking && !text.startsWith('/')) { await answerQuestion(chatId, me.uid, asking, text); return; }
  if (asking) await S.clearState(me.uid); // another command: drop the question

  if ((m = /^\/start\s+lead_([A-Za-z0-9_-]{12})\s*$/.exec(text))) {
    await acceptInviteChat(chatId, me.uid, me.name, m[1]);
  } else if ((m = /^\/start\s+(c[A-Za-z0-9]{20}_\d{6})\s*$/.exec(text))) {
    const s = S.parseScan(m[1])!;
    await scannedChat(chatId, me.uid, s.eventId, s.token);
  } else if ((m = /^\/start\s+r([A-Za-z0-9]{20})\s*$/.exec(text))) {
    await signUpChat(chatId, me.uid, from.id, m[1], false);
  } else if (/^\/events\b/.test(text)) {
    await listEvents(chatId, me.uid);
  } else if (/^\/my\b/.test(text)) {
    await myEventsChat(chatId, me.uid);
  } else if (/^\/clubs\b/.test(text)) {
    await ((await S.isAdmin(me.uid)) ? clubList(chatId) : say(chatId, T.notAdmin));
  } else if (/^\/(new|admin|report)\b/.test(text) && !(await S.isOrganizer(me.uid))) {
    await say(chatId, T.notOrganizer);
  } else if (/^\/new\b/.test(text)) {
    await newEvent(chatId, me.uid);
  } else if (/^\/admin\b/.test(text)) {
    await adminList(chatId, me.uid);
  } else if (/^\/report\b/.test(text)) {
    await say(chatId, T.rPick, [[{ text: T.rKinds.tw, callback_data: 'rep:tw' }, { text: T.rKinds.lw, callback_data: 'rep:lw' }], [{ text: T.rKinds.tm, callback_data: 'rep:tm' }, { text: T.rKinds.lm, callback_data: 'rep:lm' }]]);
  } else if (/^\/(start|help|menu)\b/.test(text)) {
    await home(chatId, me.uid, from.first_name || me.name);
  } else {
    // Anything else (hi, a sticker, an unknown command): a short line and the menu's buttons, not the whole welcome.
    await say(chatId, T.stray, await homeRows(me.uid));
  }
}

async function answerQuestion(chatId: number, uid: string, st: S.State, text: string) {
  if (st.step.startsWith('edit:') && st.eventId) {
    const field = st.step.slice(5) as EditField;
    if (field === 'branch') return say(chatId, T.aBranch); // a button
    return editAnswer(chatId, uid, st.eventId, field, text);
  }
  if (st.step === 'msg' && st.eventId) {
    const ev = await S.getEvent(st.eventId);
    if (!ev || !(await S.canManage(uid, ev))) { await S.clearState(uid); return say(chatId, T.notYours); }
    const msg = messageText(text);
    if (!msg) return say(chatId, T.mEmpty);
    await S.setState(uid, { step: 'msg:send', eventId: ev.id, data: { text: msg }, at: Date.now() });
    return say(chatId, T.mPreview(await S.reachOf(ev.id), T.orgMessage(ev.title, messageFrom(ev), msg)),
      [[{ text: T.mYes, callback_data: `my:${ev.id}` }, { text: T.mNo, callback_data: `ev:${ev.id}` }]]);
  }
  if (st.step === 'msg:send') return say(chatId, T.mEmpty);
  if (st.step.startsWith('new:')) {
    // Asked again of someone who is no longer an organizer (a leader removed meanwhile): stop.
    if (!(await S.isOrganizer(uid))) { await S.clearState(uid); return say(chatId, T.notOrganizer); }
    return draftAnswer(chatId, uid, st.step.slice(4) as NewStep, (st.data || {}) as Draft, text);
  }
  if (st.step === 'req:name') {
    const name = cleanText(text, 40);
    if (name.length < 2) return say(chatId, T.qName);
    const existing = await S.findClub(name);
    if (existing) { await S.clearState(uid); return say(chatId, T.qExists(existing.name)); }
    await S.setState(uid, { step: 'req:about', data: { name }, at: Date.now() });
    return say(chatId, T.qAbout(name));
  }
  if (st.step === 'req:about') {
    await S.clearState(uid);
    return sendRequest(chatId, uid, String(st.data?.name || ''), cleanText(text, 200));
  }
  if (!(await S.isAdmin(uid))) { await S.clearState(uid); return say(chatId, T.notOrganizer); }
  const name = cleanText(text, 40);
  if (name.length < 2) return say(chatId, st.step === 'club:name' ? T.cAskName : T.bAskName);
  await S.clearState(uid);
  if (st.step === 'club:name') {
    const existing = (await S.clubs()).find((c) => c.name.toLowerCase() === name.toLowerCase());
    if (existing) { await say(chatId, T.cExists(existing.name)); return clubCard(chatId, existing.id); }
    const club = await S.ensureClub(name, uid);
    return clubCard(chatId, club.id, club.reopened ? T.cReopened(club.name) : undefined);
  }
  if ((await S.changeBranch(uid, 'add', name)) === 'exists') await say(chatId, T.bExists(name));
  return branchList(chatId);
}

type Tap = { id: string; from: TgUser; data?: string; message?: { chat?: { id: number }; message_id?: number } };
export async function handleSuCallback(cb: Tap) {
  const chatId = cb.message?.chat?.id ?? cb.from.id;
  await tapped.run({ cbId: cb.id, chatId, messageId: cb.message?.message_id, used: false }, () => S.inOneRequest(async () => {
    await onTap(cb);
    await answerTap();
  }));
}
async function onTap(cb: Tap) {
  const chatId = cb.message?.chat?.id ?? cb.from.id;
  const d = cb.data || '';
  const me = await suAccount(cb.from);
  if (!me) { await say(chatId, T.blocked); return; }
  const uid = me.uid;
  let m: RegExpExecArray | null;

  // "I've joined": check again for real, then carry on with what they were doing.
  if (d === 'gate') {
    const st = await S.getState(uid);
    if (!st || st.step !== 'gate') { await home(chatId, uid, cb.from.first_name || me.name); return; }
    if (!(await S.isMember(uid, cb.from.id, true))) { pop(T.gateNotYet); await answerTap({ show_alert: true }); return; }
    if (st.kind === 'came') { await S.setState(uid, { step: 'scanned', eventId: st.eventId, at: st.at }); await cameChat(chatId, uid, cb.from.id, st.eventId, false); }
    else await signUpChat(chatId, uid, cb.from.id, st.eventId, false);
    return;
  }
  if ((m = /^came:([A-Za-z0-9]{20})$/.exec(d))) { await cameChat(chatId, uid, cb.from.id, m[1], false); return; }
  if (d === 'list') { await listEvents(chatId, uid); return; }
  if (d === 'mine') { await myEventsChat(chatId, uid); return; }
  if ((m = /^se:([A-Za-z0-9]{20})(:m)?$/.exec(d))) { await showEvent(chatId, uid, m[1], m[2] ? 'm' : 'l'); return; }
  if ((m = /^rg:([A-Za-z0-9]{20})$/.exec(d))) { await signUpChat(chatId, uid, cb.from.id, m[1], false); return; }
  if ((m = /^cx:([A-Za-z0-9]{20})$/.exec(d))) { await cancelAsk(chatId, uid, m[1]); return; }
  if ((m = /^cxy:([A-Za-z0-9]{20})$/.exec(d))) { await cancelChat(chatId, uid, m[1]); return; }

  if (d === 'rq') { await startRequest(chatId, uid); return; }

  // SU admins: clubs, leaders, club requests and branches
  if (/^(clubs|cl:|ca$|li:|ln:|lr:|lx:|br$|ba$|bx:|qa:|qd:|rql$)/.test(d)) {
    if (!(await S.isAdmin(uid))) { await say(chatId, T.notAdmin); return; }
    if (d === 'rql') { await requestList(chatId); return; }
    if ((m = /^q([ad]):([A-Za-z0-9]{20})$/.exec(d))) { await decideChat(chatId, uid, m[2], m[1] === 'a'); return; }
    if (d === 'clubs') { await clubList(chatId); return; }
    if ((m = /^cl:([A-Za-z0-9]{20})$/.exec(d))) { await clubCard(chatId, m[1]); return; }
    if (d === 'ca') { await S.setState(uid, { step: 'club:name', at: Date.now() }); await say(chatId, T.cAskName); return; }
    if ((m = /^l([in]):([A-Za-z0-9]{20})$/.exec(d))) { await inviteChat(chatId, uid, m[2], m[1] === 'n'); return; }
    // Removing a leader: lr: asks, lx: does it
    if ((m = /^l([rx]):([A-Za-z0-9]{20}):([A-Za-z0-9]{1,40})$/.exec(d))) {
      const [, step, clubId, leader] = m;
      const club = await S.getClub(clubId);
      const leaders = club ? await S.leadersOf(club.id) : [];
      const who = leaders.find((l) => l.uid === leader);
      if (club && who && step === 'r') {
        await say(chatId, T.cRemoveAsk(who.name, club.name, leaders.length === 1),
          [[{ text: T.cRemoveYes, callback_data: `lx:${club.id}:${who.uid}` }, { text: T.cRemoveNo, callback_data: `cl:${club.id}` }]]);
        return;
      }
      const removed = club && who && (await S.removeLeader(club.id, who.uid));
      await clubCard(chatId, clubId, removed ? T.cRemoved(who.name, club.name) : undefined);
      return;
    }
    if (d === 'br') { await branchList(chatId); return; }
    if (d === 'ba') { await S.setState(uid, { step: 'branch:name', at: Date.now() }); await say(chatId, T.bAskName); return; }
    if ((m = /^bx:(\d+):([a-z0-9]+)$/.exec(d))) {
      // The tag makes sure the list hasn't changed since the button was shown.
      const name = (await S.branches())[Number(m[1])];
      if (name && S.branchTag(name) === m[2]) await S.changeBranch(uid, 'retire', name);
      await branchList(chatId);
      return;
    }
  }

  // organizers below: SU admins, and club leaders for their clubs' events
  const organizerOnly = /^(org$|admin|new$|n[cbwdpsf]|ev:|mo:|sl:|csv:|ci:|rp:|cn:|cny:|dl:|dly:|ed:|ef:|ex:|rn:|mg:|my:|rep:|rc:)/.test(d);
  if (!organizerOnly) { await home(chatId, uid, cb.from.first_name || me.name); return; }
  if (!(await S.isOrganizer(uid))) { await say(chatId, T.notOrganizer); return; }
  if (d === 'org') { await organizerMenu(chatId, uid); return; }
  if (d === 'admin') { await adminList(chatId, uid); return; }
  if (d === 'new') { await newEvent(chatId, uid); return; }
  if ((m = /^rep:(tw|lw|tm|lm)(?::(internal|foreign|all))?$/.exec(d))) { await reportChat(chatId, uid, m[1] as S.ReportKind, m[2]); return; }
  if ((m = /^rc:(tw|lw|tm|lm)(?::(internal|foreign|all))?$/.exec(d))) {
    const scope = await S.scopeFor(uid, m[2]);
    if (scope) { pop(T.pCsv); await answerTap(); await sendReportCsv(chatId, scope, m[1] as S.ReportKind); }
    return;
  }
  if (/^n[cbwdpsf]/.test(d)) { await draftButton(chatId, uid, d); return; }
  const target = /^[a-z]+:([A-Za-z0-9]{20})/.exec(d)?.[1];
  if (target && !(await S.canManage(uid, await S.getEvent(target)))) { await say(chatId, T.notYours); return; }
  if ((m = /^(ev|mo):([A-Za-z0-9]{20})(:r)?$/.exec(d))) {
    if (m[3]) pop(T.pRefreshed);
    // Back on the card: a question left open (an edit, a message) is dropped, so a later message isn't taken as its answer.
    const st = await S.getState(uid);
    if (st && /^(edit:|msg)/.test(st.step)) await S.clearState(uid);
    await adminCard(chatId, uid, m[2], { more: m[1] === 'mo' });
    return;
  }
  if ((m = /^sl:([A-Za-z0-9]{20})$/.exec(d))) {
    const ev = await S.getEvent(m[1]);
    if (!ev || !(await S.canManage(uid, ev))) { await say(chatId, T.notYours); return; }
    pop(T.pLink);
    await linkChat(chatId, ev); return;
  }
  if ((m = /^csv:([A-Za-z0-9]{20})$/.exec(d))) { pop(T.pCsv); await answerTap(); await sendCsv(chatId, m[1]); return; }
  if ((m = /^ci:([A-Za-z0-9]{20}):(open|closed|auto)$/.exec(d))) {
    if (await S.getEvent(m[1])) { await S.setCheckin(m[1], m[2] as S.CheckinMode); pop(T.pCheckin[m[2]]); }
    await adminCard(chatId, uid, m[1], { more: true });
    return;
  }
  if ((m = /^rp:([A-Za-z0-9]{20})$/.exec(d))) {
    const ev = await S.getEvent(m[1]);
    if (ev) {
      const posted = await postToChannel(ev);
      pop(posted ? T.pPosted : T.pPostFailed);
      await adminCard(chatId, uid, ev.id, { more: true, note: posted ? T.aReposted : T.aPostFailed(S.SU_CHANNEL) });
    }
    return;
  }
  if ((m = /^cn:([A-Za-z0-9]{20})$/.exec(d))) {
    const ev = await S.getEvent(m[1]);
    if (ev) await say(chatId, T.aCancelAsk(ev.title), [[{ text: T.aCancelYes, callback_data: `cny:${ev.id}` }, { text: T.aCancelNo, callback_data: `mo:${ev.id}` }]]);
    return;
  }
  if ((m = /^cny:([A-Za-z0-9]{20})$/.exec(d))) { await cancelEventChat(chatId, uid, m[1]); return; }
  if ((m = /^dl:([A-Za-z0-9]{20})$/.exec(d))) {
    const ev = await S.getEvent(m[1]);
    if (!ev) { await say(chatId, T.notFound); return; }
    if (!(await S.canDelete(uid, ev))) { await say(chatId, T.aDeleteHasCheckins(ev.title)); return; }
    await say(chatId, T.aDeleteAsk(ev.title, ev.checked), [[{ text: T.aDeleteYes, callback_data: `dly:${ev.id}` }, { text: T.aCancelNo, callback_data: `mo:${ev.id}` }]]);
    return;
  }
  if ((m = /^dly:([A-Za-z0-9]{20})$/.exec(d))) { await deleteEventChat(chatId, uid, m[1]); return; }
  const ev = target ? await S.getEvent(target) : null;
  if (!ev) { await say(chatId, T.notFound); return; }
  if (/^ed:/.test(d)) { await S.clearState(uid); await editMenu(chatId, ev); return; }
  if ((m = /^ef:[A-Za-z0-9]{20}:(title|when|dur|branch|place|seats)$/.exec(d))) { await askEdit(chatId, uid, ev, m[1] as EditField); return; }
  if ((m = /^ex:[A-Za-z0-9]{20}:(dur|place|seats|branch):(.{0,4})$/.exec(d))) {
    let value = m[2];
    if (m[1] === 'branch') value = [...(await S.branches()), S.OTHER_BRANCH][Number(value)] ?? '';
    await editAnswer(chatId, uid, ev.id, m[1] as EditField, value);
    return;
  }
  if (/^rn:/.test(d)) { await repeatChat(chatId, uid, ev); return; }
  if (/^mg:/.test(d)) { await messageAsk(chatId, uid, ev); return; }
  if (/^my:/.test(d)) {
    const st = await S.getState(uid);
    const text = st?.step === 'msg:send' && st.eventId === ev.id ? String(st.data?.text || '') : '';
    await S.clearState(uid);
    if (!text) { await say(chatId, T.aStopped); return; }
    pop(T.pSent);
    const r = await sendEventMessage(ev, text);
    if ('error' in r) { pop(''); await say(chatId, r.error === 'limit' ? T.mLimit(S.MESSAGES_PER_EVENT) : r.error === 'cancelled' ? T.eCancelled : T.notFound); return; }
    await adminCard(chatId, uid, ev.id, { note: T.mSent(r.sent, r.left) });
    return;
  }
}

// ---- the scheduled job: reminders, and the reports when they're due ----
// Every 10 minutes (one small scheduled job).
export const suTick = fnWith({ secrets: TELEGRAM_BOT_SECRET, timeoutSeconds: 300 }).pubsub.schedule('every 10 minutes')
  .onRun(reported('suTick', async () => {
    const now = Date.now();
    await sendReminders(now);
    await sendReports(now);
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
  seats: ev.seats, status: ev.status, checkin: ev.checkin, checkinOpen: S.checkinOpen(ev, now), opensAt: S.opensAt(ev, now), kind: ev.kind,
});
const qrSvg = (link: string) => QRCode.toString(link, { type: 'svg', margin: 1, errorCorrectionLevel: 'H', color: { dark: '#1A1416', light: '#FFFFFF' } });
const STATUS: Record<string, string> = { Registered: 'going', Waitlisted: 'waitlist', CheckedIn: 'came' };

type Who = { uid: string; name: string; tg: TgUser };
type Route = (who: Who, body: Record<string, unknown>) => Promise<unknown>;
const organizer = async (uid: string) => need(await S.isOrganizer(uid), 403, 'Only SU admins and club leaders can do this');
async function managed(uid: string, id: unknown) {
  await organizer(uid);
  const ev = await S.getEvent(String(id ?? ''));
  need(ev, 404, 'Event not found');
  need(await S.canManage(uid, ev), 403, 'This event belongs to another club');
  return ev;
}

const routes: Record<string, Route> = {
  async me({ uid, name }) {
    const [role, led, stats] = await Promise.all([S.roleOf(uid), S.ledClubs(uid), S.statsFor(uid)]);
    return {
      user: { id: uid, name }, role, clubs: role === 'leader' ? led : [],
      tabs: role === 'student' ? ['checkin', 'me', 'events'] : role === 'leader' ? ['checkin', 'me', 'events', 'org', 'report'] : ['checkin', 'me', 'events', 'org', 'report', 'people'],
      stats, channel: S.SU_CHANNEL, channelUrl: S.channelUrl(),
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
    const [clubs, admin, branches, events] = await Promise.all([S.clubsFor(uid), S.isAdmin(uid), S.branches(), S.managedEvents(uid)]);
    return {
      clubs, canAddClub: admin, canSuEvent: admin, branches: [...branches, S.OTHER_BRANCH],
      // SU events and club meetings are on Sundays: the form suggests this one
      nextSunday: S.fmtStamp(S.nextSunday()),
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
    let club: S.Club | null | undefined;
    if (b.clubId === 'su') {
      need(await S.isAdmin(uid), 403, 'Only SU admins can make SU events');
      club = null;
    } else if (b.clubId) {
      club = (await S.clubsFor(uid)).find((c) => c.id === b.clubId);
      need(club, 400, 'Pick a club');
    } else {
      need(await S.isAdmin(uid), 403, 'Pick one of your clubs');
      const clubName = cleanText(b.clubName, 40);
      need(clubName.length >= 2, 400, 'Pick a club');
      club = await S.ensureClub(clubName, uid);
    }
    const ev = await S.createEvent(uid, { title, club: club ?? null, branch, place: cleanText(b.place, 100), startsAt, minutes, seats });
    const posted = b.post ? await postToChannel(ev) : null;
    return { event: pub(ev), posted, signUpLink: await S.signUpLink(ev.id) };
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
      // asked once when the screen opens, not on every second's refresh
      ...(b.first ? { canDelete: await S.canDelete(uid, ev), signUpLink: await S.signUpLink(ev.id) } : {}),
    };
  },
  /** An event's page: who made it, when, and who came (SU admins: any event; leaders: their clubs'). */
  async 'org/event'({ uid }, b) {
    const ev = await managed(uid, b.eventId);
    const [info, branches, left, admin] = await Promise.all([S.eventDetails(ev), S.branches(), S.messagesLeft(ev.id), S.isAdmin(uid)]);
    const minutes = Math.round((ev.endsAt - ev.startsAt) / 60000);
    return {
      event: pub(ev), counted: ev.checked, signedUp: ev.going, ...info,
      // for Edit, Same again next Sunday and Message signed-up
      edit: ev.status === 'cancelled' ? null : { starts: S.fmtStamp(ev.startsAt), minutes, branches: [...branches, S.OTHER_BRANCH] },
      repeat: ev.kind === 'event' && !admin ? null : {
        title: ev.title, clubId: ev.kind === 'event' ? 'su' : ev.clubId, branch: ev.branch || S.OTHER_BRANCH,
        minutes, place: ev.place, seats: ev.seats, when: S.fmtStamp(S.repeatAt(ev)),
      },
      message: ev.status === 'cancelled' ? null : { reach: info.people.length, left },
    };
  },
  async 'org/edit'({ uid }, b) {
    const ev = await managed(uid, b.eventId);
    need(ev.status !== 'cancelled', 400, T.eCancelled);
    const fields: [EditField, unknown][] = [['title', b.title], ['when', b.startsAt], ['dur', b.minutes], ['branch', b.branch], ['place', b.place], ['seats', b.seats]];
    const c: S.EventChanges = {};
    for (const [field, value] of fields) {
      if (value === undefined) continue;
      // the app sends the start as the form shows it ("2026-12-20T15:00")
      const r = await checkChange(ev, field, field === 'when' ? String(value).replace('T', ' ') : value);
      need(typeof r !== 'string', 400, String(r).replace(/<[^>]+>/g, ''));
      Object.assign(c, r);
    }
    const r = await changeEvent(ev.id, c);
    need(!('error' in r), 400, T.eCancelled);
    return { event: pub(r.event), told: r.tell.length, promoted: r.promoted.length, saved: changedText(r).replace(/<[^>]+>/g, '') };
  },
  async 'org/message'({ uid }, b) {
    const ev = await managed(uid, b.eventId);
    const text = messageText(b.text);
    need(text, 400, T.mEmpty);
    need(await S.reachOf(ev.id), 400, T.mNobody);
    const r = await sendEventMessage(ev, text);
    if ('error' in r) throw new HttpError(r.error === 'limit' ? 429 : 400, r.error === 'limit' ? T.mLimit(S.MESSAGES_PER_EVENT) : T.eCancelled);
    return r;
  },
  async 'org/delete'({ uid }, b) {
    const ev = await managed(uid, b.eventId);
    const r = await S.deleteEvent(uid, ev.id);
    if ('error' in r) {
      need(r.error !== 'hasCheckins', 403, 'People have checked in to this event, so only an SU admin can delete it. To call it off, cancel it in the bot.');
      throw new HttpError(404, 'Event not found');
    }
    await afterDelete(r.event, r.tell);
    return { deleted: true, told: r.tell.length };
  },
  async 'org/checkin'({ uid }, b) {
    const ev = await managed(uid, b.eventId);
    need(['open', 'closed', 'auto'].includes(String(b.mode)), 400, 'Bad mode');
    await S.setCheckin(ev.id, b.mode as S.CheckinMode);
    return { event: pub((await S.getEvent(ev.id))!) };
  },
  // SU admins: everyone who uses the bot, and making someone an SU admin
  async 'admin/people'({ uid }, b) {
    need(await S.isAdmin(uid), 403, 'Only SU admins can do this');
    return S.listPeople(cleanText(b.q, 60), typeof b.after === 'string' ? b.after : null);
  },
  async 'admin/person'({ uid }, b) {
    need(await S.isAdmin(uid), 403, 'Only SU admins can do this');
    const person = await S.personInfo(String(b.uid ?? '').slice(0, 128));
    need(person, 404, 'This person no longer uses SU');
    return { person, me: person.uid === uid };
  },
  async 'admin/set-admin'({ uid, name }, b) {
    need(await S.isAdmin(uid), 403, 'Only SU admins can do this');
    const target = String(b.uid ?? '').slice(0, 128);
    const on = b.admin === true;
    const r = await S.setSuAdmin(uid, target, on);
    if ('error' in r) {
      need(r.error !== 'self', 403, "You can't change your own role");
      need(r.error !== 'website', 403, 'Website admins are managed on the SUper website');
      need(r.error !== 'suspended', 403, 'This account is suspended');
      need(false, 404, 'This person no longer uses SU');
    }
    if ('changed' in r && r.changed) {
      const rows: Button[][] = [[{ text: T.btnApp, web_app: { url: appUrl() } }]];
      await tell([target], on ? T.nowAdmin(esc(name)) : T.noLongerAdmin(esc(name)), rows).catch(() => undefined);
    }
    return { person: await S.personInfo(target) };
  },
  async 'org/report'({ uid }, b) {
    const scope = await S.scopeFor(uid, b.dept);
    need(scope, 403, 'Only SU admins and club leaders can do this');
    const kind = S.REPORT_KINDS.includes(b.kind as S.ReportKind) ? b.kind as S.ReportKind : 'lw';
    return S.buildReport(scope, kind);
  },
  async 'org/report-csv'({ uid, tg }, b) {
    const scope = await S.scopeFor(uid, b.dept);
    need(scope, 403, 'Only SU admins and club leaders can do this');
    const kind = S.REPORT_KINDS.includes(b.kind as S.ReportKind) ? b.kind as S.ReportKind : 'lw';
    return { sent: !!(await sendReportCsv(tg.id, scope, kind)).ok };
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
// Never through the dev bot's public tunnel (Cloudflare marks those requests): there, Telegram's sign-in only.
const devUser = (req: functions.https.Request): TgUser | null => {
  if (process.env.FUNCTIONS_EMULATOR !== 'true' || req.get('cf-connecting-ip') || req.get('cf-ray')) return null;
  const id = Number(req.get('x-dev-user'));
  return Number.isInteger(id) && id > 0 ? { id, first_name: `Dev ${id}` } : null;
};
// The token that signs the Mini App's init data: the bot's (a dev bot's when testing locally with one).
const initDataToken = () => (process.env.FUNCTIONS_EMULATOR === 'true' && process.env.SU_DEV_BOT_TOKEN) || process.env.TELEGRAM_BOT_TOKEN || '';

// 512 MB: faster, as for the bot (telegramWebhook).
export const suApi = fnWith({ secrets: TELEGRAM_BOT_SECRET, memory: '512MB' }).https.onRequest(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const m = /^\/api\/([a-z/-]+)$/.exec(req.path);
  if (req.method !== 'POST' || !m) {
    await warmDb(); // the warm-up pings (warmEventFunctions) end here
    res.status(404).json({ error: 'Not found' });
    return;
  }
  const body = req.body && typeof req.body === 'object' ? req.body as Record<string, unknown> : {};
  try {
    if (m[1] === 'screen') { res.status(200).json(await screenData(body)); return; }
    const route = routes[m[1]];
    need(route, 404, 'Not found');
    const tg = verifyInitData(String(req.get('x-telegram-init-data') || ''), initDataToken()) || devUser(req);
    need(tg, 401, 'Open SU from Telegram');
    const me = await suAccount(tg);
    need(me, 403, T.blocked);
    res.status(200).json(await S.inOneRequest(() => route({ uid: me.uid, name: me.name, tg }, body)));
  } catch (e) {
    if (!(e instanceof HttpError)) {
      console.error('[su api]', e);
      await reportError(e, 'suApi'); // before the function may be frozen
    }
    res.status(e instanceof HttpError ? e.status : 500).json({ error: e instanceof HttpError ? e.message : 'Something went wrong' });
  }
});
