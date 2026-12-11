// The three message files must have exactly the same keys, and every {placeholder} and <tag> in the
// English text must appear in the translations too (a missing one would drop a name, a number or a
// link from the sentence). Run: node --test tests/messages.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const load = (l) => JSON.parse(readFileSync(new URL(`../src/messages/${l}.json`, import.meta.url), "utf8"));
const flatten = (obj, prefix = "") => Object.entries(obj).flatMap(([k, v]) =>
  typeof v === "object" && v !== null ? flatten(v, `${prefix}${k}.`) : [[`${prefix}${k}`, v]]);

const en = Object.fromEntries(flatten(load("en")));
// Plain {name} placeholders (not the words inside an ICU plural like {# event}) and <tag>s.
const markers = (text) => new Set([
  ...[...text.matchAll(/\{(\w+)(?=[,}])/g)].map((m) => `{${m[1]}`),
  ...[...text.matchAll(/<(\w+)>/g)].map((m) => `<${m[1]}>`),
]);

for (const locale of ["uz", "ru"]) {
  const other = Object.fromEntries(flatten(load(locale)));
  test(`${locale}: same keys as English`, () => {
    assert.deepEqual(Object.keys(other).sort(), Object.keys(en).sort());
  });
  test(`${locale}: keeps every placeholder and tag`, () => {
    for (const [key, text] of Object.entries(en)) {
      if (typeof other[key] !== "string") continue;
      for (const m of markers(text)) assert.ok(other[key].includes(m), `${locale} ${key} is missing ${m}`);
    }
  });
}

// The server writes these sentences itself (functions/src/server-text.json); the app's English copy
// (server.* in en.json) must say exactly the same, so a key always reads the way the server sent it.
test("server texts: the app's English matches the server's", () => {
  const server = JSON.parse(readFileSync(new URL("../functions/src/server-text.json", import.meta.url), "utf8"));
  assert.deepEqual(load("en").server, server);
});

// The bot sends notifications itself, in Uzbek and Russian too (functions/src/telegram-text.json):
// the same sentences as the app's, filled in with plain {name} values (no plural or select forms).
test("Telegram texts: the bot's notifications match the app's", () => {
  const bot = JSON.parse(readFileSync(new URL("../functions/src/telegram-text.json", import.meta.url), "utf8"));
  for (const locale of ["uz", "ru"]) {
    assert.deepEqual(bot[locale].notifications, load(locale).server.notifications, `${locale} notifications`);
    for (const [key, text] of Object.entries(bot[locale].notifications)) {
      assert.doesNotMatch(text, /,\s*(plural|select)/, `${locale} ${key} must be a plain sentence`);
    }
    assert.deepEqual(Object.keys(bot[locale].bot).sort(), Object.keys(bot.en.bot).sort(), `${locale} bot replies`);
    const names = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    for (const [key, text] of Object.entries(bot.en.bot)) {
      assert.deepEqual(names(bot[locale].bot[key]), names(text), `${locale} bot.${key} keeps its placeholders`);
    }
  }
});
