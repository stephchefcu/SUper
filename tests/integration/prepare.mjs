// Runs before the integration tests: gives the Functions emulator placeholder values for the secrets
// the functions declare, so it never tries to read the real Google Secret Manager. Placeholders are
// harmless: the functions never send Telegram messages while running in the emulator.
// (functions/.secret.local is git-ignored.)
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const path = fileURLToPath(new URL("../../functions/.secret.local", import.meta.url));
const needed = ["TELEGRAM_BOT_TOKEN", "TELEGRAM_ADMIN_CHAT_ID"];
const current = existsSync(path) ? readFileSync(path, "utf-8") : "";
const missing = needed.filter((name) => !new RegExp(`^${name}=.+`, "m").test(current));
if (missing.length) {
  const kept = current.split(/\r?\n/).filter((line) => line && !missing.some((name) => line.startsWith(`${name}=`)));
  writeFileSync(path, [...kept, ...missing.map((name) => `${name}=emulator-placeholder`)].join("\n") + "\n");
  console.log(`functions/.secret.local: added emulator placeholders for ${missing.join(", ")}`);
}
