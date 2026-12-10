// SU Club: Student Union | SATashkent's attendance bot and Mini App, run on SUper's Telegram bot and
// stored in SUper's database. Before SUper launches, students use only this: they never see SUper's
// name, links or website. Ported from the standalone SU Club bot (SQLite on Railway); built step by
// step: accounts and the home menu first, then events and check-in, managing clubs, and reports.
//
// Accounts: the first message (or Mini App visit) from a Telegram user makes them a SUper account
// (uid "tg<telegram id>", no email), linked to their chat in telegramChats/{chatId} like a chat linked
// from SUper's Settings. A chat already linked to a SUper account uses that account.
// SU admins are SUper's SuperAdmins (their Telegram linked to their account).
import * as functions from 'firebase-functions/v1';
import { FieldValue } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import * as crypto from 'crypto';
import { accountRef, DAY, db, fnWith, millis, Sentry } from './core';
import { TELEGRAM_BOT_SECRET, telegramApi } from './telegram-api';

// The Mini App's address: a Firebase Hosting site of its own, so students never see SUper's.
export const SU_CLUB_APP_URL = (process.env.SU_CLUB_APP_URL || 'https://su-satashkent.web.app/app/').replace(/\/?$/, '/');
const TZ_OFFSET = 5 * 60 * 60 * 1000; // Tashkent is UTC+5 all year
const WEEK = 7 * DAY;

export const SU_CLUB_COMMANDS = [{ command: 'start', description: '🏠 Home' }];
export const suClubMenuButton = () => ({ type: 'web_app', text: 'SU Club', web_app: { url: SU_CLUB_APP_URL } });

// Every message the bot sends, in one place (English only, as the standalone bot).
const esc = (s: unknown) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);
const T = {
  welcome: (name: string) => `Hi ${esc(name)} 👋\n\nThis is the <b>SU Club</b> bot of Student Union | SATashkent.\n\nAt any SU event, scan the QR code the organizer shows and tap <b>✅ I came</b>. That's it, you're counted.`,
  btnApp: '📱 Open SU Club',
  blocked: 'This account can’t use SU Club right now. If you think this is a mistake, talk to the Student Union.',
};

export type TgUser = { id: number; is_bot?: boolean; first_name?: string; last_name?: string; username?: string; language_code?: string };
export type Role = 'admin' | 'leader' | 'student';

const cleanText = (s: unknown, max: number) => String(s ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const nameOf = (u: TgUser) => cleanText([u.first_name, u.last_name].filter(Boolean).join(' '), 60) || 'Student';

// ---- accounts ----
// Finds the SUper account for a Telegram user, making one the first time. Returns null when the
// account can't use SU Club (suspended or deleted).
export async function suClubAccount(from: TgUser): Promise<{ uid: string; name: string; created: boolean } | null> {
  const chatRef = db.collection('telegramChats').doc(String(from.id));
  const name = nameOf(from);
  const username = from.username ? cleanText(from.username, 64) : null;
  const linked = (await chatRef.get()).data()?.uid as string | undefined;
  if (linked) {
    const [profile, account] = await Promise.all([db.collection('users').doc(linked).get(), accountRef(linked).get()]);
    const p = profile.data();
    if (!p || p.isSuspended || p.isDeleted || account.data()?.deletionScheduledFor) return null;
    // Keep the Telegram name and username current (an SU Club account's name is its Telegram name).
    const a = account.data() || {};
    if (a.telegram?.username !== username || a.telegram?.firstName !== (from.first_name || null)) {
      await accountRef(linked).update({ 'telegram.username': username, 'telegram.firstName': from.first_name || null });
    }
    if (p.source === 'suClub' && p.fullName !== name) await profile.ref.update({ fullName: name });
    return { uid: linked, name: p.source === 'suClub' ? name : (p.fullName || name), created: false };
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
        source: 'suClub', createdAt: FieldValue.serverTimestamp(),
      });
    }
    if (!account.exists) {
      t.set(accountRef(uid), {
        email: null, role: 'Student', lastLogin: FieldValue.serverTimestamp(),
        notificationPrefs: { eventReminders: true, applicationUpdates: true, collabRequests: true, mentions: true, comments: true },
        dismissedAnnouncements: [],
        telegram: { chatId: from.id, username, firstName: from.first_name || null, linkedAt: FieldValue.serverTimestamp() },
        suClub: { joinedAt: FieldValue.serverTimestamp() },
      });
    }
    t.set(chatRef, { uid, linkedAt: FieldValue.serverTimestamp(), source: 'suClub' });
    return true;
  });
  if (!created) return suClubAccount(from);
  return { uid, name, created: true };
}

// SU admins are SUper's SuperAdmins. Club leaders come with managing clubs from Telegram.
export async function suClubRole(uid: string): Promise<Role> {
  const claims = (await getAuth().getUser(uid).catch(() => null))?.customClaims;
  return claims?.role === 'SuperAdmin' ? 'admin' : 'student';
}

// ---- the chat ----
const say = (chatId: number, text: string, rows?: unknown[][]) => telegramApi('sendMessage', {
  chat_id: chatId, text, parse_mode: 'HTML', link_preview_options: { is_disabled: true },
  ...(rows ? { reply_markup: { inline_keyboard: rows } } : {}),
});

async function home(chatId: number, name: string) {
  return say(chatId, T.welcome(name), [[{ text: T.btnApp, web_app: { url: SU_CLUB_APP_URL } }]]);
}

export async function handleSuClubMessage(chatId: number, from: TgUser, _text: string) {
  const me = await suClubAccount(from);
  if (!me) { await say(chatId, T.blocked); return; }
  // Everything else (events, check-in, organizing, reports) arrives in the next steps.
  await home(chatId, from.first_name || me.name);
}

export async function handleSuClubCallback(cb: { id: string; from: TgUser; data?: string; message?: { chat?: { id: number } } }) {
  await telegramApi('answerCallbackQuery', { callback_query_id: cb.id });
  const chatId = cb.message?.chat?.id ?? cb.from.id;
  const me = await suClubAccount(cb.from);
  if (!me) { await say(chatId, T.blocked); return; }
  await home(chatId, cb.from.first_name || me.name);
}

// ---- attendance numbers (the "Me" screen) ----
// Tashkent calendar helpers: the start of the day, Monday-based week and month, in UTC millis.
const local = (ms: number) => { const d = new Date(ms + TZ_OFFSET); return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate(), dow: d.getUTCDay() }; };
const dayStart = (y: number, m: number, d: number) => Date.UTC(y, m, d) - TZ_OFFSET;
export const weekStart = (ms: number) => { const p = local(ms); return dayStart(p.y, p.m, p.d - ((p.dow + 6) % 7)); };
export const monthStart = (ms: number) => { const p = local(ms); return dayStart(p.y, p.m, 1); };

type Attended = { id: string; title: string; club: string; branch: string; startsAt: number };

/** Events this month, weeks in a row, this week's days and history, from the SU Club events a student checked in to. */
export function attendanceStats(history: Attended[], now: number, memberSince: number | null) {
  const sorted = [...history].sort((a, b) => b.startsAt - a.startsAt);
  const month = sorted.filter((h) => h.startsAt >= monthStart(now)).length;
  // Weeks in a row with at least one event, counting back from this week (or last week, if none yet this week).
  const weeks = new Set(sorted.map((h) => weekStart(h.startsAt)));
  let w = weekStart(now);
  if (!weeks.has(w)) w -= WEEK;
  let streak = 0;
  while (weeks.has(w)) { streak++; w -= WEEK; }
  const thisWeek = sorted.filter((h) => weekStart(h.startsAt) === weekStart(now)).map((h) => (local(h.startsAt).dow + 6) % 7);
  return { total: sorted.length, month, streak, thisWeekDays: [...new Set(thisWeek)], history: sorted.slice(0, 30), memberSince };
}

async function statsFor(uid: string, now: number) {
  const [attended, profile] = await Promise.all([
    db.collectionGroup('attendees').where('userId', '==', uid).get(), // filtered below: no extra index needed
    db.collection('users').doc(uid).get(),
  ]);
  const eventRefs = attended.docs.filter((a) => a.data().status === 'CheckedIn').map((a) => a.ref.parent.parent).filter((r): r is FirebaseFirestore.DocumentReference => !!r);
  const events = eventRefs.length ? await db.getAll(...eventRefs) : [];
  const history = events
    .filter((e) => e.exists && e.data()?.suClub === true && e.data()?.status !== 'Cancelled')
    .map((e) => {
      const d = e.data()!;
      return { id: e.id, title: String(d.title || ''), club: String(d.projectName || ''), branch: String(d.branch || ''), startsAt: millis(d.startDateTime) ?? 0 };
    });
  return attendanceStats(history, now, millis(profile.data()?.createdAt) ?? null);
}

// ---- the Mini App's backend ----
// The app (hosting/su-club, served at SU_CLUB_APP_URL) calls /api/<route>, which the Hosting site
// sends here. Every request carries Telegram's signed init data, which proves who is asking.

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

type Route = (who: { uid: string; name: string; tg: TgUser }, body: Record<string, unknown>) => Promise<unknown>;
const routes: Record<string, Route> = {
  async me({ uid, name }) {
    const role = await suClubRole(uid);
    return {
      user: { id: uid, name }, role, clubs: [],
      // The parts of the app that are ready (the rest arrive with the next steps).
      tabs: ['checkin', 'me'],
      stats: await statsFor(uid, Date.now()),
    };
  },
};

// Only in the emulator: the app opened in a normal browser can say who it is (x-dev-user: a Telegram id).
const devUser = (req: functions.https.Request): TgUser | null => {
  if (process.env.FUNCTIONS_EMULATOR !== 'true') return null;
  const id = Number(req.get('x-dev-user'));
  return Number.isInteger(id) && id > 0 ? { id, first_name: `Dev ${id}` } : null;
};

export const suClubApi = fnWith({ secrets: TELEGRAM_BOT_SECRET }).https.onRequest(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const m = /^\/api\/([a-z/-]+)$/.exec(req.path);
  const route = m ? routes[m[1]] : undefined;
  if (req.method !== 'POST' || !m) { res.status(404).json({ error: 'Not found' }); return; }
  try {
    if (!route) throw new HttpError(404, 'This part of SU Club isn’t ready yet.');
    const tg = verifyInitData(String(req.get('x-telegram-init-data') || ''), process.env.TELEGRAM_BOT_TOKEN || '') || devUser(req);
    if (!tg) throw new HttpError(401, 'Open SU Club from Telegram');
    const me = await suClubAccount(tg);
    if (!me) throw new HttpError(403, T.blocked);
    const body = req.body && typeof req.body === 'object' ? req.body as Record<string, unknown> : {};
    res.status(200).json(await route({ uid: me.uid, name: me.name, tg }, body));
  } catch (e) {
    if (!(e instanceof HttpError)) {
      console.error('[su-club api]', e);
      Sentry?.captureException(e, { tags: { function: 'suClubApi' } });
    }
    res.status(e instanceof HttpError ? e.status : 500).json({ error: e instanceof HttpError ? e.message : 'Something went wrong' });
  }
});
