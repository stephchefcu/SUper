// Try SU in real Telegram, Mini App included, against local emulators, through a separate dev bot
// (never the real one). One command runs everything:
//
//   npm run bot:dev                 (or: npm run bot:dev -- --alt-ports, when the usual emulators are running)
//
// First time: make a bot in @BotFather and put its token in functions/.env.demo-su-dev (not committed):
//
//   SU_DEV_BOT_TOKEN=123456:ABC...
//
// The script then:
// - starts the emulators as their own project, demo-su-dev, so the dev settings never reach
//   `npm run emulators` or the integration tests (those use demo-super);
// - opens a temporary public https address for the local Mini App (a Cloudflare quick tunnel, if
//   `cloudflared` is installed; Telegram opens Mini Apps only over https) and sets it as SU_APP_URL;
// - sets the dev bot's menu button and commands, then fetches its messages from Telegram (long
//   polling) and hands each one to the local bot webhook, which answers through the dev bot;
// - makes the first person who messages the dev bot an SU admin here (SU_DEV_ADMINS, Telegram ids);
// - when the dev bot is made an admin of a channel, uses that channel as SU_CHANNEL (restart to apply).
// Accounts and data stay in the emulators. Ctrl+C stops everything.
import { readFileSync, writeFileSync, existsSync, unlinkSync } from "node:fs";
import { createHmac } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const PROJECT = "demo-su-dev";
const ENV_FILE = join(root, "functions", `.env.${PROJECT}`);

// ---- the dev settings file ----
const readEnv = () => (existsSync(ENV_FILE) ? readFileSync(ENV_FILE, "utf8") : "");
const setting = (name) => (new RegExp(`^${name}=(.*)$`, "m").exec(readEnv()) || [])[1]?.trim() || "";
function saveSetting(name, value) {
  const text = readEnv();
  const line = `${name}=${value}`;
  const re = new RegExp(`^${name}=.*$`, "m");
  writeFileSync(ENV_FILE, re.test(text) ? text.replace(re, line) : `${text.replace(/\n?$/, "\n")}${line}\n`.replace(/^\n/, ""));
}

const token = setting("SU_DEV_BOT_TOKEN");
if (!token) {
  console.error(`Make a bot in @BotFather, then put its token in functions/.env.${PROJECT}:\n\n  SU_DEV_BOT_TOKEN=<the token>\n`);
  process.exit(1);
}
const tg = async (method, body = {}) => {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  return res.json();
};
const me = await tg("getMe");
if (!me.ok) { console.error("Telegram didn't accept the dev bot token:", me.description); process.exit(1); }

// ---- ports: firebase.json's, or another set (--alt-ports) beside emulators that are already running ----
const altPorts = process.argv.includes("--alt-ports");
const base = JSON.parse(readFileSync(join(root, "firebase.json"), "utf8"));
const CONFIG = altPorts ? join(root, "firebase.su-dev.json") : join(root, "firebase.json");
if (altPorts) {
  base.emulators = {
    auth: { port: 9899 }, functions: { port: 5101 }, firestore: { port: 8180 }, hosting: { port: 5150 },
    hub: { port: 4410 }, logging: { port: 4510 }, eventarc: { port: 9399 }, ui: { enabled: false }, singleProjectMode: true,
  };
  writeFileSync(CONFIG, JSON.stringify(base, null, 2));
}
const port = (name, fallback) => base.emulators?.[name]?.port || fallback;
const FUNCTIONS = `127.0.0.1:${port("functions", 5001)}`;
const HOSTING = `127.0.0.1:${port("hosting", 5050)}`;
const AUTH = `127.0.0.1:${port("auth", 9099)}`;

const children = [];
function stop(code = 0) {
  for (const c of children) { try { c.kill("SIGINT"); } catch { /* gone */ } }
  if (altPorts && existsSync(CONFIG)) unlinkSync(CONFIG);
  setTimeout(() => process.exit(code), 1500);
}
process.on("SIGINT", () => { console.log("\nStopping…"); stop(0); });

// ---- the Mini App's public address (a Cloudflare quick tunnel) ----
async function openTunnel() {
  const bin = [join(homedir(), ".local/bin/cloudflared"), "/opt/homebrew/bin/cloudflared", "/usr/local/bin/cloudflared"].find(existsSync)
    || (spawnSync("which", ["cloudflared"]).stdout?.toString().trim() || "");
  if (!bin) return null;
  const child = spawn(bin, ["tunnel", "--no-autoupdate", "--url", `http://${HOSTING}`], { stdio: ["ignore", "pipe", "pipe"] });
  children.push(child);
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), 30000);
    const look = (buf) => {
      const m = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/.exec(buf.toString());
      if (m) { clearTimeout(timer); resolve(m[0]); }
    };
    child.stdout.on("data", look);
    child.stderr.on("data", look);
    child.on("exit", () => { clearTimeout(timer); resolve(null); });
  });
}
const tunnel = await openTunnel();
if (tunnel) {
  saveSetting("SU_APP_URL", `${tunnel}/app/`);
  console.log(`Mini App: ${tunnel}/app/ (public while this runs; Telegram opens it from the dev bot's menu button)`);
} else {
  saveSetting("SU_APP_URL", "");
  console.log("No cloudflared found, so the Mini App opens only in a browser: " + `http://${HOSTING}/app/?dev=<a Telegram id>`);
}

// ---- the emulators (project demo-su-dev) ----
const build = spawnSync("npm", ["--prefix", "functions", "run", "build"], { stdio: "inherit", shell: true, cwd: root });
if (build.status !== 0) stop(1);
const emu = spawn("npx", ["firebase", "emulators:start", "--only", "auth,firestore,functions,hosting", "--project", PROJECT, "--config", CONFIG],
  { stdio: ["ignore", "pipe", "pipe"], shell: true, cwd: root, env: { ...process.env, FUNCTIONS_DISCOVERY_TIMEOUT: process.env.FUNCTIONS_DISCOVERY_TIMEOUT || "90" } });
children.push(emu);
// Only the emulators' problems and the bot's own log lines, so the terminal stays readable.
const relay = (buf) => {
  for (const line of buf.toString().split("\n")) {
    if (/\[telegram\]|\[su|Error|error:|⚠|failed/i.test(line) && !/Loaded environment/.test(line)) console.log("  emulator │ " + line.trim().slice(0, 300));
  }
};
emu.stdout.on("data", relay);
emu.stderr.on("data", relay);
emu.on("exit", (code) => { console.error(`The emulators stopped (${code}).`); stop(1); });

const webhook = `http://${FUNCTIONS}/${PROJECT}/us-central1/telegramWebhook`;
process.stdout.write("Starting the emulators");
for (let i = 0; ; i++) {
  const status = await fetch(webhook, { method: "POST", body: "{}", headers: { "Content-Type": "application/json" } }).then((r) => r.status).catch(() => 0);
  if (status && status !== 404) break;
  if (i > 120) { console.error("\nThe emulators didn't start in time."); stop(1); }
  process.stdout.write(".");
  await new Promise((r) => setTimeout(r, 2000));
}
console.log(" ready.");

// ---- the dev bot: menu button, commands, then its messages ----
await tg("deleteWebhook"); // a bot with a webhook can't be polled
await tg("setMyCommands", { commands: [
  { command: "start", description: "🏠 Home" }, { command: "events", description: "📅 Upcoming events" }, { command: "my", description: "🎟 My events" },
] });
await tg("setChatMenuButton", { menu_button: tunnel ? { type: "web_app", text: "SU", web_app: { url: `${tunnel}/app/` } } : { type: "commands" } });

// The local webhook checks the secret Telegram would send, made from the emulator's bot token.
const emulatorToken = (/^TELEGRAM_BOT_TOKEN=(.+)$/m.exec(existsSync(join(root, "functions/.secret.local")) ? readFileSync(join(root, "functions/.secret.local"), "utf8") : "") || [])[1]?.trim() || "emulator-placeholder";
const secret = createHmac("sha256", emulatorToken).update("super-telegram-webhook").digest("hex");

// SU admins here: SU_DEV_ADMINS (Telegram ids), or else the first person who messages the dev bot.
async function makeAdmin(telegramId) {
  const res = await fetch(`http://${AUTH}/identitytoolkit.googleapis.com/v1/projects/${PROJECT}/accounts:update`, {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer owner" },
    body: JSON.stringify({ localId: `tg${telegramId}`, customAttributes: JSON.stringify({ role: "SuperAdmin" }) }),
  });
  return res.ok;
}
const admins = new Set(setting("SU_DEV_ADMINS").split(",").map((s) => s.trim()).filter(Boolean));
const madeAdmin = new Set();

console.log(`\nMessage @${me.result.username} in Telegram. Ctrl+C to stop.`);
if (!setting("SU_CHANNEL")) console.log("Channel check: add the dev bot to a test channel as an admin (with \"Post messages\") to use it.");
else console.log(`Channel: ${setting("SU_CHANNEL")}`);

let offset = 0;
for (;;) {
  let updates;
  try {
    updates = await tg("getUpdates", { offset, timeout: 30, allowed_updates: ["message", "callback_query", "my_chat_member"] });
  } catch (e) {
    console.error("Telegram unreachable, retrying:", e.message);
    await new Promise((r) => setTimeout(r, 3000));
    continue;
  }
  for (const update of updates.result || []) {
    offset = update.update_id + 1;

    // The dev bot was added to a channel as an admin: use it as the test channel.
    const mcm = update.my_chat_member;
    if (mcm) {
      if (mcm.chat.type === "channel" && mcm.new_chat_member?.status === "administrator") {
        const link = mcm.chat.username ? `https://t.me/${mcm.chat.username}` : (await tg("exportChatInviteLink", { chat_id: mcm.chat.id })).result || "";
        saveSetting("SU_CHANNEL", mcm.chat.username ? `@${mcm.chat.username}` : String(mcm.chat.id));
        saveSetting("SU_CHANNEL_URL", link);
        console.log(`Test channel set: "${mcm.chat.title}". Stop (Ctrl+C) and run npm run bot:dev again to use it.`);
      }
      continue;
    }

    const from = update.message?.from || update.callback_query?.from;
    if (from && !admins.size) { admins.add(String(from.id)); saveSetting("SU_DEV_ADMINS", String(from.id)); }
    const what = update.message?.text ?? (update.callback_query ? `[button] ${update.callback_query.data}` : "[other]");
    try {
      const res = await fetch(webhook, {
        method: "POST", headers: { "Content-Type": "application/json", "X-Telegram-Bot-Api-Secret-Token": secret }, body: JSON.stringify(update),
      });
      console.log(`${res.status} ← ${from?.first_name || "?"}: ${what}`);
    } catch (e) {
      console.error(`Is the emulator running? (${e.message})`);
    }
    // After their first message their account exists: make them an SU admin (if listed), then show the menu again.
    if (from && admins.has(String(from.id)) && !madeAdmin.has(from.id) && (await makeAdmin(from.id))) {
      madeAdmin.add(from.id);
      console.log(`${from.first_name} is an SU admin here. Send /start to see the admin menu.`);
    }
  }
}
