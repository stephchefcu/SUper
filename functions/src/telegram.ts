// Notifications through the SUper Telegram bot (linking, settings, quiet hours, the weekly digest)
// and signing in with Telegram. While SU runs on this bot (su.ts), SUper's own messages are
// switched off (SUPER_TELEGRAM_MESSAGES): students use the bot as SU and don't see SUper.
import * as functions from 'firebase-functions/v1';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import * as crypto from 'crypto';
import SERVER_TEXT from './server-text.json';
import TELEGRAM_TEXT from './telegram-text.json';
import {
  accountRef, DAY, db, emulatorSkipsAppCheck, enforceRateLimit, fillText, fn, fnWith, FUNCTIONS_REGION, HOUR,
  millis, MINUTE, NotificationPref, reported, reportError, requireActiveCaller, requireString, TextValues,
  userError, warmDb,
} from './core';
import { TELEGRAM_BOT_SECRET, telegramApi } from './telegram-api';
import { handleSuCallback, handleSuMessage, replyToFailedUpdate, SU_COMMANDS, suAccount, suMenuButton } from './su';
import { mergeBotAccount } from './su-core';

// SUper's own Telegram messages: notifications, held notifications and the weekly digest. Off while
// the bot is SU (students mustn't see SUper yet); set to true when SUper launches. Linking from
// SUper's Settings and signing in with Telegram keep working either way.
const SUPER_TELEGRAM_MESSAGES = false;

// Notification TTL: Firestore's TTL policy deletes on expireAt (set to createdAt + 90 days on create).
// Once read, a notification lives at most 30 more days. TTL deletion can lag; the UI never relies on it.
export const onNotificationRead = fn.firestore
  .document('notifications/{notifId}')
  .onUpdate(reported('onNotificationRead', async (change) => {
    if (change.before.data().isRead === true || change.after.data().isRead !== true) return null;
    const readCap = Date.now() + 30 * DAY;
    const current = change.after.data().expireAt?.toMillis?.() ?? Infinity;
    if (current <= readCap) return null;
    await change.after.ref.update({ expireAt: Timestamp.fromMillis(readCap) });
    return null;
  }));

// ---- Telegram: notifications through the SUper bot ----
// A student links their Telegram from Profile > Settings: createTelegramLink gives a one-time code in
// a t.me link, they press Start, and the bot's webhook ties that chat to their account
// (users/{uid}/private/account.telegram, plus telegramChats/{chatId} for the way back). From then on
// every notification is also sent to that chat, in the student's language, with a button to open it.
// /stop in the chat, or Disconnect in SUper, unlinks. Nothing is sent while running in the emulator.
export const SITE_URL = (process.env.SITE_URL || 'https://super-test--super-satashkent.us-central1.hosted.app').replace(/\/+$/, '');
const TELEGRAM_BOT_USERNAME = process.env.TELEGRAM_BOT_USERNAME || 'super_satashkent_bot';
const LINK_CODE_TTL_MS = 15 * MINUTE;
export type BotLanguage = keyof typeof TELEGRAM_TEXT;
type BotTextKey = keyof typeof TELEGRAM_TEXT.en.bot;

// Telegram sends this with every update (secret_token in setWebhook); derived from the bot token, so
// a new token also means a new secret, with nothing more to store.
const telegramWebhookSecret = () =>
  crypto.createHmac('sha256', process.env.TELEGRAM_BOT_TOKEN || '').update('super-telegram-webhook').digest('hex');
const telegramWebhookUrl = () => `https://${FUNCTIONS_REGION}-${process.env.GCLOUD_PROJECT}.cloudfunctions.net/telegramWebhook`;

// The webhook is registered the first time someone connects, and again whenever its URL, the bot
// token or the bot's setup (updates it receives, SU's menu button and commands) changes: no
// setup step. Checked with each copy's first update too (a deploy starts new copies), so a deploy that
// changes the setup applies it with the next message. serverState/* is not readable by clients.
const WEBHOOK_UPDATES = ['message', 'callback_query'];
let webhookChecked = false;
async function ensureTelegramWebhook() {
  if (webhookChecked) return;
  if (process.env.FUNCTIONS_EMULATOR === 'true' || !process.env.TELEGRAM_BOT_TOKEN) return;
  const ref = db.doc('serverState/telegramWebhook');
  const setup = JSON.stringify({ updates: WEBHOOK_UPDATES, menu: suMenuButton(), commands: SU_COMMANDS });
  const want = {
    url: telegramWebhookUrl(),
    secretId: crypto.createHash('sha256').update(telegramWebhookSecret()).digest('hex').slice(0, 16),
    setupId: crypto.createHash('sha256').update(setup).digest('hex').slice(0, 16),
  };
  const have = (await ref.get()).data();
  if (have?.url === want.url && have?.secretId === want.secretId && have?.setupId === want.setupId) { webhookChecked = true; return; }
  const res = await telegramApi('setWebhook', { url: want.url, secret_token: telegramWebhookSecret(), allowed_updates: WEBHOOK_UPDATES });
  if (!res.ok) throw new Error(`Telegram setWebhook failed: ${res.description}`);
  // SU's button next to the message box and its commands (failures here don't block the webhook).
  await telegramApi('setChatMenuButton', { menu_button: suMenuButton() });
  await telegramApi('setMyCommands', { commands: SU_COMMANDS });
  await ref.set({ ...want, setAt: FieldValue.serverTimestamp() });
  webhookChecked = true;
}

export const botLanguage = (language: unknown): BotLanguage =>
  language === 'uz' || language === 'ru' ? language : 'en';
// The language the bot writes in. Uzbek and Russian are hidden on the site for now (SHOWN_LOCALES in
// src/i18n/locales.ts), so it writes English; set this to true when they come back.
const OTHER_LANGUAGES_SHOWN = false;
const replyLanguage = (language: unknown): BotLanguage => (OTHER_LANGUAGES_SHOWN ? botLanguage(language) : 'en');
export const botText = (language: BotLanguage, key: BotTextKey, values: TextValues = {}) =>
  fillText(TELEGRAM_TEXT[language].bot[key] || TELEGRAM_TEXT.en.bot[key], values);

// A notification's sentence in the receiver's language (the stored English one when it has no key).
function notificationTextIn(language: BotLanguage, n: FirebaseFirestore.DocumentData): string {
  const key = n.messageKey as string | undefined;
  const template = key && (language === 'en'
    ? (SERVER_TEXT.notifications as Record<string, string>)[key]
    : (TELEGRAM_TEXT[language] as { notifications?: Record<string, string> }).notifications?.[key]);
  return template ? fillText(template, n.messageParams || {}) : String(n.message || '');
}

async function sendBotMessage(chatId: number, text: string, button?: { text: string; url: string }) {
  return telegramApi('sendMessage', {
    chat_id: chatId,
    text,
    link_preview_options: { is_disabled: true },
    ...(button ? { reply_markup: { inline_keyboard: [[button]] } } : {}),
  });
}

// Removes a chat's link from both sides (only if they still point at each other). A suspended account
// keeps its chat (returns false): otherwise that Telegram could start over with a new account.
async function unlinkTelegramChat(uid: string, chatId: number): Promise<boolean> {
  return db.runTransaction(async (t) => {
    const chatRef = db.collection('telegramChats').doc(String(chatId));
    const [chat, account, profile] = await Promise.all([t.get(chatRef), t.get(accountRef(uid)), t.get(db.collection('users').doc(uid))]);
    if (profile.data()?.isSuspended) return false;
    if (chat.data()?.uid === uid) t.delete(chatRef);
    if (account.data()?.telegram?.chatId === chatId) t.update(accountRef(uid), { telegram: FieldValue.delete() });
    return true;
  });
}

export const createTelegramLink = fnWith({ secrets: TELEGRAM_BOT_SECRET }).https.onCall(reported('createTelegramLink', async (_data, context) => {
  const uid = await requireActiveCaller(context);
  await enforceRateLimit(uid, 'telegramLink');
  await ensureTelegramWebhook();
  const code = crypto.randomBytes(18).toString('base64url'); // 24 characters, allowed in a start link
  const expiresAt = Timestamp.fromMillis(Date.now() + LINK_CODE_TTL_MS);
  await Promise.all([
    db.collection('telegramLinkCodes').doc(code).set({ uid, expiresAt, expireAt: expiresAt, createdAt: FieldValue.serverTimestamp() }),
    accountRef(uid).update({ telegramPending: FieldValue.delete() }), // a new link replaces an unconfirmed one
  ]);
  return { url: `https://t.me/${TELEGRAM_BOT_USERNAME}?start=${code}`, expiresAt: expiresAt.toMillis() };
}));

export const unlinkTelegram = fnWith({ secrets: TELEGRAM_BOT_SECRET }).https.onCall(reported('unlinkTelegram', async (_data, context) => {
  const uid = await requireActiveCaller(context);
  const account = (await accountRef(uid).get()).data();
  if (account?.telegramPending) await accountRef(uid).update({ telegramPending: FieldValue.delete() });
  const chatId = account?.telegram?.chatId as number | undefined;
  if (!chatId) return { success: true };
  await unlinkTelegramChat(uid, chatId);
  await sendBotMessage(chatId, botText(replyLanguage(account?.language), 'disconnected'));
  return { success: true };
}));

// Linking is confirmed in SUper: a linked chat receives the account's notifications and can sign in
// to it (signInWithTelegram), so whoever presses Start with a link must also prove they are the
// account's owner. /start <code> sends that chat a 6-digit code; the student types it in SUper
// (confirmTelegramLink), and only then is the chat linked. Someone else who opens a student's link
// gets the digits in their own Telegram and can't enter them in the student's account; a student who
// opens someone else's link gets the digits, which that someone never sees. The digits are stored only
// as a hash in telegramLinkCodes (server-only), 5 tries per link.
const TELEGRAM_CONFIRM_TRIES = 5;
const telegramConfirmHash = (code: string, digits: string) =>
  crypto.createHash('sha256').update(`${code}:${digits}`).digest('hex');

async function startTelegramLink(code: string, chatId: number, from: { username?: string; first_name?: string } = {}) {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(code)) return null;
  return db.runTransaction(async (t) => {
    const codeRef = db.collection('telegramLinkCodes').doc(code);
    const link = (await t.get(codeRef)).data();
    if (!link || (link.expiresAt?.toMillis?.() ?? 0) < Date.now()) return null;
    const uid = link.uid as string;
    const [account, profile] = await Promise.all([t.get(accountRef(uid)), t.get(db.collection('users').doc(uid))]);
    const p = profile.data();
    if (!p || p.isSuspended || p.isDeleted || account.data()?.deletionScheduledFor) return null;
    const digits = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
    const who = { username: from.username || null, firstName: from.first_name || null };
    // The latest chat to press Start is the one the code goes to (an earlier code stops working).
    t.update(codeRef, { pending: { chatId, ...who, codeHash: telegramConfirmHash(code, digits), tries: 0, at: FieldValue.serverTimestamp() } });
    // What the app shows while it waits for the digits (no secret: the student made this link).
    t.update(accountRef(uid), { telegramPending: { codeId: code, ...who, expiresAt: link.expiresAt } });
    // Named in the message, so whoever gets the digits sees whose account they'd join.
    const accountName = p.username ? `@${p.username}` : String(p.fullName || '').trim() || '—';
    return { digits, accountName };
  });
}

// Links the confirmed chat to the account: one chat per account and one account per chat.
export const confirmTelegramLink = fnWith({ secrets: TELEGRAM_BOT_SECRET }).https.onCall(reported('confirmTelegramLink', async (data, context) => {
  const uid = await requireActiveCaller(context);
  await enforceRateLimit(uid, 'telegramLink');
  const cancel = data?.cancel === true;
  const digits = cancel ? '' : requireString(data?.code, 'code', 20).replace(/\s+/g, '');
  const pendingCode = (await accountRef(uid).get()).data()?.telegramPending?.codeId;
  if (typeof pendingCode !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(pendingCode)) {
    throw userError('failed-precondition', 'telegramNothingToConfirm');
  }
  const codeRef = db.collection('telegramLinkCodes').doc(pendingCode);

  const outcome = await db.runTransaction(async (t) => {
    const link = (await t.get(codeRef)).data();
    const pending = link?.pending;
    const live = !!link && link.uid === uid && !!pending && (link.expiresAt?.toMillis?.() ?? 0) >= Date.now();
    if (!live || cancel) {
      t.update(accountRef(uid), { telegramPending: FieldValue.delete() });
      if (link) t.delete(codeRef);
      return { result: live ? 'cancelled' as const : 'none' as const };
    }
    if (!/^\d{6}$/.test(digits) || telegramConfirmHash(pendingCode, digits) !== pending.codeHash) {
      const tries = (pending.tries || 0) + 1;
      if (tries >= TELEGRAM_CONFIRM_TRIES) {
        t.delete(codeRef);
        t.update(accountRef(uid), { telegramPending: FieldValue.delete() });
        return { result: 'tooMany' as const };
      }
      t.update(codeRef, { 'pending.tries': tries });
      return { result: 'wrong' as const, left: TELEGRAM_CONFIRM_TRIES - tries };
    }
    const chatId = pending.chatId as number;
    const chatRef = db.collection('telegramChats').doc(String(chatId));
    const [account, chat, profile] = await Promise.all([t.get(accountRef(uid)), t.get(chatRef), t.get(db.collection('users').doc(uid))]);
    const previousChat = account.data()?.telegram?.chatId;
    const previousUid = chat.data()?.uid;
    // A Telegram whose account is suspended (the one it's linked to, or the one the bot made for it)
    // can't move to another account: that would lift the suspension.
    const others = [...new Set([previousUid, `tg${chatId}`])].filter((u): u is string => typeof u === 'string' && u !== uid);
    if ((await Promise.all(others.map((u) => t.get(db.collection('users').doc(u))))).some((u) => u.data()?.isSuspended)) {
      t.delete(codeRef);
      t.update(accountRef(uid), { telegramPending: FieldValue.delete() });
      return { result: 'suspended' as const };
    }
    if (previousChat && previousChat !== chatId) t.delete(db.collection('telegramChats').doc(String(previousChat)));
    if (previousUid && previousUid !== uid) t.update(accountRef(previousUid), { telegram: FieldValue.delete() });
    t.set(chatRef, { uid, linkedAt: FieldValue.serverTimestamp() });
    t.update(accountRef(uid), {
      telegram: { chatId, username: pending.username || null, firstName: pending.firstName || null, linkedAt: FieldValue.serverTimestamp() },
      telegramPending: FieldValue.delete(),
      // The bot account this chat had, to merge into this one (mergeBotAccount clears it once done).
      ...(previousUid && previousUid !== uid ? { telegramMergeFrom: String(previousUid) } : {}),
    });
    t.delete(codeRef);
    const p = profile.data() || {};
    return { result: 'linked' as const, chatId, previousUid: previousUid && previousUid !== uid ? String(previousUid) : null, language: replyLanguage(account.data()?.language), name: p.fullName || p.username || pending.firstName || '' };
  });

  if (outcome.result === 'wrong') throw userError('invalid-argument', 'telegramCodeWrong', { n: outcome.left });
  if (outcome.result === 'tooMany') throw userError('failed-precondition', 'telegramCodeTooMany');
  if (outcome.result === 'none') throw userError('failed-precondition', 'telegramNothingToConfirm');
  if (outcome.result === 'suspended') throw userError('permission-denied', 'telegramSuspended');
  if (outcome.result === 'linked') {
    // The account the bot made for this Telegram, if any, joins this one (SU's history moves over).
    // If this fails, the next time they use SU finishes it (telegramMergeFrom, see su-core.ts).
    if (outcome.previousUid) {
      try {
        await mergeBotAccount(outcome.previousUid, uid);
      } catch (e) {
        console.error(`Could not merge bot account ${outcome.previousUid} into ${uid} yet`, e);
        await reportError(e, 'mergeBotAccount');
      }
    }
    await sendBotMessage(outcome.chatId, botText(outcome.language, 'connected', { name: outcome.name }), { text: botText(outcome.language, 'open'), url: SITE_URL });
  }
  return { success: true, linked: outcome.result === 'linked' };
}));

type TelegramUpdate = {
  message?: { chat?: { id: number; type: string }; from?: TelegramFrom; text?: string };
  callback_query?: { id: string; from: TelegramFrom; data?: string; message?: { chat?: { id: number; type: string }; message_id?: number } };
};
type TelegramFrom = { id: number; is_bot?: boolean; username?: string; first_name?: string; last_name?: string; language_code?: string };

// Everything students send is SU's (su.ts). The one exception is /start with a code from
// SUper's Settings (linking a SUper account to this chat), which still works for SUper's own users.
async function handleTelegramUpdate(update: TelegramUpdate) {
  if (update.callback_query) {
    const cb = update.callback_query;
    if (cb.message?.chat?.type && cb.message.chat.type !== 'private') return;
    if (!Number.isInteger(cb.from?.id)) return;
    await handleSuCallback(cb);
    return;
  }
  const message = update.message;
  if (!message?.chat || message.chat.type !== 'private' || !message.from || message.from.is_bot) return; // groups and channels are ignored
  const chatId = message.chat.id;
  const text = (message.text || '').trim();
  const [command, argument] = text.split(/\s+/, 2);
  if (command === '/start' && argument && /^[A-Za-z0-9_-]{24}$/.test(argument)
    && (await db.collection('telegramLinkCodes').doc(argument).get()).exists) {
    const linkedUid = (await db.collection('telegramChats').doc(String(chatId)).get()).data()?.uid as string | undefined;
    const linkedLanguage = linkedUid ? replyLanguage((await accountRef(linkedUid).get()).data()?.language) : null;
    const language = linkedLanguage || replyLanguage((message.from.language_code || '').slice(0, 2));
    const started = await startTelegramLink(argument, chatId, message.from);
    if (!started) {
      await sendBotMessage(chatId, botText(language, 'codeInvalid'), { text: botText(language, 'openSettings'), url: `${SITE_URL}/profile` });
      return;
    }
    await sendBotMessage(chatId, botText(language, 'confirmCode', { code: started.digits, account: started.accountName }), { text: botText(language, 'openSettings'), url: `${SITE_URL}/profile` });
    return;
  }
  // /stop unties a chat linked from SUper's Settings (SU accounts live on their chat, so not those).
  if (command === '/stop') {
    const chat = (await db.collection('telegramChats').doc(String(chatId)).get()).data();
    if (chat?.uid && chat.source !== 'su' && (await unlinkTelegramChat(chat.uid, chatId))) {
      await sendBotMessage(chatId, botText(replyLanguage((await accountRef(chat.uid).get()).data()?.language), 'disconnected'));
      return;
    }
  }
  // In a private chat the chat id is the person's Telegram id.
  await handleSuMessage(chatId, { ...message.from, id: chatId }, text);
}

// Telegram calls this for every message to the bot. Anything without the secret is refused; a
// handled update always answers 200, so Telegram doesn't send it again.
// The warm-up pings (warmEventFunctions) are refused here too, once the database connection is open.
// 512 MB also means twice the processor of the default 256 MB: it starts and answers faster.
export const telegramWebhook = fnWith({ secrets: TELEGRAM_BOT_SECRET, memory: '512MB' }).https.onRequest(async (req, res) => {
  if (req.method !== 'POST' || !process.env.TELEGRAM_BOT_TOKEN
    || req.get('X-Telegram-Bot-Api-Secret-Token') !== telegramWebhookSecret()) {
    await warmDb();
    res.status(403).send('Forbidden');
    return;
  }
  try {
    await ensureTelegramWebhook();
    await handleTelegramUpdate(req.body || {});
  } catch (e) {
    console.error('Telegram update failed', e);
    // They still get an answer, so the bot never just goes quiet.
    await replyToFailedUpdate(req.body || {}).catch((err) => console.error('Telegram failure reply failed', err));
    await reportError(e, 'telegramWebhook'); // before the function may be frozen
  }
  res.status(200).send('ok');
});

// Which setting a notification type belongs to (Settings → Notifications). Types not listed (feedback
// replies, announcements) always come.
const PREF_OF_TYPE: [RegExp, NotificationPref][] = [
  [/^(EventReminder|EventUpdate|EventCancelled|WaitlistPromoted|RateEvent|EventReportDue|Team[A-Za-z]+)$/, 'eventReminders'],
  [/^(Application|EventApplication|Join|Role|Project|Official|Budget|EventRejected|EventApproved|EventChangesRequested|CoHost|Edit)/, 'applicationUpdates'],
  [/^Collab/, 'collabRequests'],
  [/^Mention$/, 'mentions'],
  [/^Comment$/, 'comments'],
  [/^Contact/, 'contacts'],
  [/^NewClubEvent$/, 'clubNews'],
  [/^EventInvite$/, 'invites'],
];
function notificationPrefOf(type: string): NotificationPref | null {
  return PREF_OF_TYPE.find(([re]) => re.test(type))?.[1] ?? null;
}

// Quiet hours, in Tashkent time: { enabled, from: '22:00', to: '08:00' } (may wrap past midnight).
function inQuietHours(q: { enabled?: boolean; from?: string; to?: string } | undefined, ms = Date.now()) {
  if (!q?.enabled || !/^\d\d:\d\d$/.test(q.from || '') || !/^\d\d:\d\d$/.test(q.to || '')) return false;
  const local = new Date(ms + 5 * HOUR);
  const now = local.getUTCHours() * 60 + local.getUTCMinutes();
  const mins = (v: string) => +v.slice(0, 2) * 60 + +v.slice(3);
  const from = mins(q.from!);
  const to = mins(q.to!);
  return from === to ? false : from < to ? now >= from && now < to : now >= from || now < to;
}

/** When the current quiet hours end (the next `to` time, Tashkent). */
function quietHoursEnd(q: { to?: string } | undefined, ms = Date.now()) {
  const to = /^\d\d:\d\d$/.test(q?.to || '') ? q!.to! : '08:00';
  const local = new Date(ms + 5 * HOUR);
  let end = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), +to.slice(0, 2), +to.slice(3)) - 5 * HOUR;
  if (end <= ms) end += DAY;
  return end;
}

// Every 15 minutes: Telegram messages held during someone's quiet hours. Ones already read in SUper
// are dropped; more than three for one person become a single "you have N new notifications".
export const sendQueuedTelegram = fnWith({ secrets: TELEGRAM_BOT_SECRET }).pubsub.schedule('every 15 minutes')
  .onRun(reported('sendQueuedTelegram', async () => {
    if (!SUPER_TELEGRAM_MESSAGES) return null;
    const due = await db.collection('telegramQueue').where('sendAfter', '<=', Timestamp.now()).limit(500).get();
    const byUser = new Map<string, FirebaseFirestore.QueryDocumentSnapshot[]>();
    due.docs.forEach((d) => byUser.set(d.data().uid, [...(byUser.get(d.data().uid) || []), d]));
    for (const [uid, items] of byUser) {
      try {
        const account = (await accountRef(uid).get()).data();
        const chatId = account?.telegram?.chatId as number | undefined;
        const notes = (await db.getAll(...items.map((i) => db.collection('notifications').doc(String(i.data().notifId)))))
          .filter((n) => n.exists && n.data()?.isRead !== true);
        if (chatId && !account?.deletionScheduledFor && notes.length && !inQuietHours(account?.quietHours)) {
          const language = replyLanguage(account?.language);
          const res = notes.length > 3
            ? await sendBotMessage(chatId, botText(language, 'heldSummary').replace('{n}', String(notes.length)), { text: botText(language, 'open'), url: `${SITE_URL}/notifications` })
            : null;
          if (!res) {
            for (const n of notes) {
              const d = n.data()!;
              await sendBotMessage(chatId, notificationTextIn(language, d),
                { text: botText(language, 'open'), url: `${SITE_URL}${typeof d.linkUrl === 'string' && d.linkUrl.startsWith('/') ? d.linkUrl : ''}` });
            }
          }
        } else if (chatId && inQuietHours(account?.quietHours)) {
          // Quiet hours changed since: wait for the new end.
          const later = Timestamp.fromMillis(quietHoursEnd(account?.quietHours));
          await Promise.all(items.map((i) => i.ref.update({ sendAfter: later })));
          continue;
        }
        await Promise.all(items.map((i) => i.ref.delete()));
      } catch (e) {
        console.warn('Queued Telegram not sent', uid, e);
      }
    }
    return null;
  }));

const NOTIFICATION_PREFS: NotificationPref[] = ['eventReminders', 'applicationUpdates', 'collabRequests', 'mentions', 'comments', 'contacts', 'clubNews', 'invites'];

// Settings → Notifications: per kind in SUper and in Telegram, quiet hours and the weekly digest.
export const updateNotificationSettings = fn.https.onCall(reported('updateNotificationSettings', async (data, context) => {
  const uid = await requireActiveCaller(context);
  await enforceRateLimit(uid, 'updateProfile');
  const flags = (v: unknown, field: string) => {
    const o = (v || {}) as Record<string, unknown>;
    if (typeof o !== 'object' || Object.keys(o).some((k) => !NOTIFICATION_PREFS.includes(k as NotificationPref) || typeof o[k] !== 'boolean')) {
      throw new functions.https.HttpsError('invalid-argument', `Invalid ${field}.`);
    }
    return Object.fromEntries(NOTIFICATION_PREFS.map((k) => [k, o[k] !== false]));
  };
  const time = (v: unknown) => {
    const t = String(v || '');
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) throw new functions.https.HttpsError('invalid-argument', 'Invalid time.');
    return t;
  };
  const q = (data?.quietHours || {}) as { enabled?: unknown; from?: unknown; to?: unknown };
  await accountRef(uid).set({
    notificationPrefs: flags(data?.inApp, 'inApp'),
    telegramPrefs: flags(data?.telegram, 'telegram'),
    quietHours: { enabled: q.enabled === true, from: time(q.from ?? '22:00'), to: time(q.to ?? '08:00') },
    weeklyDigest: data?.weeklyDigest !== false,
  }, { merge: true });
  return { success: true };
}));

// Saturday 20:00 in Tashkent: a short Telegram note to everyone with Telegram linked (unless they
// turned it off) with their events next week and what the clubs they follow have coming up.
export const sendWeeklyDigest = fnWith({ secrets: TELEGRAM_BOT_SECRET, timeoutSeconds: 540 }).pubsub
  .schedule('0 20 * * 6').timeZone('Asia/Tashkent')
  .onRun(reported('sendWeeklyDigest', async () => {
    if (!SUPER_TELEGRAM_MESSAGES) return null;
    const now = Date.now();
    const [chats, upcoming] = await Promise.all([
      db.collection('telegramChats').get(),
      db.collection('events').where('approvalStatus', '==', 'Approved')
        .where('startDateTime', '>=', Timestamp.fromMillis(now)).where('startDateTime', '<', Timestamp.fromMillis(now + 7 * DAY)).get(),
    ]);
    const events = upcoming.docs.filter((d) => d.data().status !== 'Cancelled');
    for (const chat of chats.docs) {
      const uid = chat.data().uid as string | undefined;
      if (!uid) continue;
      try {
        await sendDigestTo(uid, Number(chat.id), events);
      } catch (e) {
        console.warn('Weekly digest not sent', uid, e);
      }
    }
    return null;
  }));

async function sendDigestTo(uid: string, chatId: number, events: FirebaseFirestore.QueryDocumentSnapshot[]) {
  const account = (await accountRef(uid).get()).data();
  if (!account || account.weeklyDigest === false || account.deletionScheduledFor || account.telegram?.chatId !== chatId) return;
  const [mine, following] = await Promise.all([
    db.collectionGroup('attendees').where('userId', '==', uid).get(),
    db.collection(`users/${uid}/following`).get(),
  ]);
  const going = new Set(mine.docs.filter((a) => ['Registered', 'Waitlisted'].includes(a.data().status)).map((a) => a.ref.parent.parent?.id));
  const followed = new Set(following.docs.map((f) => f.id.replace(/^project_/, '')));
  const yours = events.filter((e) => going.has(e.id));
  const fromClubs = events.filter((e) => !going.has(e.id) && followed.has(e.data().projectId)).slice(0, 5);
  if (!yours.length && !fromClubs.length) return;
  const language = replyLanguage(account.language);
  const locale = ({ en: 'en-GB', uz: 'uz-UZ', ru: 'ru-RU' } as Record<string, string>)[language] || 'en-GB';
  const line = (e: FirebaseFirestore.QueryDocumentSnapshot) => `• ${new Date(millis(e.data().startDateTime) ?? 0).toLocaleString(locale, {
    timeZone: 'Asia/Tashkent', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
  })} · ${e.data().title}`;
  const text = [
    botText(language, 'digestTitle'),
    ...(yours.length ? ['', botText(language, 'digestYours'), ...yours.map(line)] : []),
    ...(fromClubs.length ? ['', botText(language, 'digestClubs'), ...fromClubs.map(line)] : []),
    '', botText(language, 'digestFooter'),
  ].join('\n');
  const res = await sendBotMessage(chatId, text, { text: botText(language, 'allEvents'), url: `${SITE_URL}/events` });
  if (!res.ok && res.error_code === 403) await unlinkTelegramChat(uid, chatId);
}

// Every new notification also goes to the receiver's linked Telegram chat. A chat that blocked the
// bot (403) is unlinked, so it isn't tried again.
export const onNotificationCreated = fnWith({ secrets: TELEGRAM_BOT_SECRET }).firestore
  .document('notifications/{notifId}')
  .onCreate(reported('onNotificationCreated', async (snap) => {
    const n = snap.data();
    if (!SUPER_TELEGRAM_MESSAGES || !n?.receiverId) return null;
    const account = (await accountRef(n.receiverId).get()).data();
    const chatId = account?.telegram?.chatId as number | undefined;
    if (!chatId || account?.deletionScheduledFor) return null;
    // Settings: this kind turned off for Telegram, or quiet hours (it still shows in SUper).
    const pref = notificationPrefOf(String(n.type || ''));
    if (pref && account?.telegramPrefs?.[pref] === false) return null;
    // Quiet hours: held, then sent when they end (sendQueuedTelegram), unless read in SUper by then.
    if (inQuietHours(account?.quietHours)) {
      await db.collection('telegramQueue').add({ uid: n.receiverId, notifId: snap.id, sendAfter: Timestamp.fromMillis(quietHoursEnd(account?.quietHours)) });
      return null;
    }
    const language = replyLanguage(account?.language);
    const res = await sendBotMessage(chatId, notificationTextIn(language, n),
      { text: botText(language, 'open'), url: `${SITE_URL}${typeof n.linkUrl === 'string' && n.linkUrl.startsWith('/') ? n.linkUrl : ''}` });
    if (!res.ok && res.error_code === 403) await unlinkTelegramChat(n.receiverId, chatId);
    else if (!res.ok) console.warn('Telegram notification not sent', res.description);
    return null;
  }));

// ---- Sign in (and sign up) with Telegram ----
// The sign-in page sends the student to Telegram's own login page (oauth.telegram.org, for the bot's
// domain), which sends them back to /telegram-login with their Telegram id, signed with the bot
// token. signInWithTelegram checks that signature and how fresh it is, finds the account linked to
// that Telegram (telegramChats/{id}: a private chat's id is the user's id) and returns a custom token.
// A Telegram with no account gets one, the same kind SU's bot makes (suAccount), so one Telegram is
// always one account whether it first came through the website or the bot. It has no username yet,
// so the app asks for one next (/claim), as after a first Google sign-in.
const TELEGRAM_LOGIN_MAX_AGE_S = 10 * 60;

function requireAppCheck(context: functions.https.CallableContext) {
  if (!context.app && !emulatorSkipsAppCheck) {
    throw new functions.https.HttpsError('failed-precondition', 'The function must be called from an App Check verified app.');
  }
}

export const getTelegramLoginUrl = fnWith({ secrets: TELEGRAM_BOT_SECRET }).https.onCall(reported('getTelegramLoginUrl', async (_data, context) => {
  requireAppCheck(context);
  const botId = (process.env.TELEGRAM_BOT_TOKEN || '').split(':')[0];
  if (!/^\d+$/.test(botId)) throw userError('unavailable', 'telegramLoginUnavailable');
  const params = new URLSearchParams({ bot_id: botId, origin: SITE_URL, return_to: `${SITE_URL}/telegram-login`, request_access: 'write' });
  return { url: `https://oauth.telegram.org/auth?${params}` };
}));

// Telegram's check: HMAC-SHA256 of the sorted "key=value" lines, keyed with SHA256(bot token).
function telegramLoginHashOk(fields: Record<string, string>, hash: string): boolean {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token || !/^[0-9a-f]{64}$/.test(hash)) return false;
  const checkString = Object.keys(fields).sort().map((k) => `${k}=${fields[k]}`).join('\n');
  const secret = crypto.createHash('sha256').update(token).digest();
  const expected = crypto.createHmac('sha256', secret).update(checkString).digest('hex');
  return crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(hash, 'hex'));
}

export const signInWithTelegram = fnWith({ secrets: TELEGRAM_BOT_SECRET }).https.onCall(reported('signInWithTelegram', async (data, context) => {
  requireAppCheck(context);
  const raw = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const hash = typeof raw.hash === 'string' ? raw.hash : '';
  // Exactly the fields Telegram signed (it leaves out the empty ones).
  const fields: Record<string, string> = {};
  for (const key of ['id', 'first_name', 'last_name', 'username', 'photo_url', 'auth_date']) {
    const v = raw[key];
    if (v === undefined || v === null || v === '') continue;
    if (typeof v !== 'string' && typeof v !== 'number') throw userError('invalid-argument', 'telegramLoginInvalid');
    fields[key] = String(v).slice(0, 512);
  }
  if (!/^\d{1,20}$/.test(fields.id || '') || !/^\d{1,12}$/.test(fields.auth_date || '') || !telegramLoginHashOk(fields, hash)) {
    throw userError('permission-denied', 'telegramLoginInvalid');
  }
  const age = Date.now() / 1000 - Number(fields.auth_date);
  if (age > TELEGRAM_LOGIN_MAX_AGE_S || age < -300) throw userError('deadline-exceeded', 'telegramLoginExpired');

  let uid = (await db.collection('telegramChats').doc(fields.id).get()).data()?.uid as string | undefined;
  if (!uid) {
    const made = await suAccount({ id: Number(fields.id), first_name: fields.first_name, last_name: fields.last_name, username: fields.username });
    if (!made) throw userError('not-found', 'telegramNotLinked');
    uid = made.uid;
  }
  const p = (await db.collection('users').doc(uid).get()).data();
  if (!p || p.isDeleted) throw userError('not-found', 'telegramNotLinked');
  if (p.isSuspended) throw userError('permission-denied', 'suspended');
  // An account waiting for deletion can still sign in: signing in is how it's restored.
  return { token: await getAuth().createCustomToken(uid) };
}));
