// Try SU Club in real Telegram against the local emulators, through a separate dev bot (never the
// real one). Make a bot in @BotFather, then put its token in functions/.env.local:
//
//   SU_CLUB_DEV_BOT_TOKEN=123456:ABC...
//
// and run `npm run emulators` (it reads that file) and, in another terminal, this script. It fetches
// the dev bot's messages from Telegram (long polling: no public address needed) and hands each one to
// the local bot webhook, which answers through the dev bot. Accounts and data stay in the emulator.
// The Mini App itself is tried in a browser at http://127.0.0.1:5050/app/?dev=<a Telegram id>.
import { readFileSync } from "node:fs";
import { createHmac } from "node:crypto";

const read = (path) => { try { return readFileSync(new URL(path, import.meta.url), "utf8"); } catch { return ""; } };
const setting = (text, name) => (new RegExp(`^${name}=(.+)$`, "m").exec(text) || [])[1]?.trim();
const devToken = process.env.SU_CLUB_DEV_BOT_TOKEN || setting(read("../functions/.env.local"), "SU_CLUB_DEV_BOT_TOKEN");
if (!devToken) {
  console.error("Put SU_CLUB_DEV_BOT_TOKEN=<your dev bot's token> in functions/.env.local first (see the top of this file).");
  process.exit(1);
}
// The local webhook checks the secret Telegram would send, made from the emulator's bot token.
const emulatorToken = setting(read("../functions/.secret.local"), "TELEGRAM_BOT_TOKEN") || "emulator-placeholder";
const secret = createHmac("sha256", emulatorToken).update("super-telegram-webhook").digest("hex");
const webhook = `http://${process.env.FUNCTIONS_EMULATOR_HOST || "127.0.0.1:5001"}/demo-super/us-central1/telegramWebhook`;

const tg = async (method, body = {}) => {
  const res = await fetch(`https://api.telegram.org/bot${devToken}/${method}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  return res.json();
};

const me = await tg("getMe");
if (!me.ok) { console.error("Telegram didn't accept the dev bot token:", me.description); process.exit(1); }
await tg("deleteWebhook"); // a dev bot with a webhook can't be polled
console.log(`Listening as @${me.result.username}. Message it in Telegram. Ctrl+C to stop.`);

let offset = 0;
for (;;) {
  let updates;
  try {
    updates = await tg("getUpdates", { offset, timeout: 30, allowed_updates: ["message", "callback_query"] });
  } catch (e) {
    console.error("Telegram unreachable, retrying:", e.message);
    await new Promise((r) => setTimeout(r, 3000));
    continue;
  }
  for (const update of updates.result || []) {
    offset = update.update_id + 1;
    const what = update.message?.text ?? (update.callback_query ? `[button] ${update.callback_query.data}` : "[other]");
    try {
      const res = await fetch(webhook, {
        method: "POST", headers: { "Content-Type": "application/json", "X-Telegram-Bot-Api-Secret-Token": secret }, body: JSON.stringify(update),
      });
      console.log(`${res.status} ← ${what}`);
    } catch (e) {
      console.error(`Is the emulator running? (${e.message})`);
    }
  }
}
