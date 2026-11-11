// Front-end helpers that decide what students see: which links are safe to open, how scores and
// game days work. Run: node --experimental-strip-types --test tests/lib.test.mjs
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { externalHref, profileLinkHref } from "../src/lib/links.ts";
import { isShownImage } from "../src/lib/images.ts";
import { isBetterScore, lowerIsBetter, msUntilTashkentMidnight, tashkentDayKey, tashkentWeekKey } from "../src/lib/games.ts";

describe("links", () => {
  test("only http(s) links are ever used as an href", () => {
    for (const bad of ["javascript:alert(1)", "JavaScript:alert(1)", "data:text/html,<b>x</b>", "vbscript:x", "mailto:a@b.c", "file:///etc/passwd"]) {
      assert.equal(externalHref(bad), null, bad);
      assert.equal(profileLinkHref("github", bad), null, bad);
    }
  });
  test("a link without https:// gets it", () => {
    assert.equal(externalHref("t.me/robotics"), "https://t.me/robotics");
    assert.equal(externalHref("  www.site.uz  "), "https://www.site.uz/");
    assert.equal(externalHref("https://example.com/a?b=1"), "https://example.com/a?b=1");
    assert.equal(externalHref(""), null);
  });
  test("a bare profile handle becomes a link to that network, never a page on SUper", () => {
    assert.equal(profileLinkHref("telegram", "@alice"), "https://t.me/alice");
    assert.equal(profileLinkHref("github", "alice-k"), "https://github.com/alice-k");
    assert.equal(profileLinkHref("instagram", "a b/../x"), "https://instagram.com/a%20b%2F..%2Fx");
    assert.equal(profileLinkHref("linkedin", "https://www.linkedin.com/in/alice"), "https://www.linkedin.com/in/alice");
    assert.equal(profileLinkHref("myspace", "alice"), null, "unknown networks are dropped");
  });
});

describe("game scores", () => {
  test("higher is better, except Reflex Tester's reaction time", () => {
    assert.equal(isBetterScore("snake", 500, 400), true);
    assert.equal(isBetterScore("snake", 300, 400), false);
    assert.equal(isBetterScore("reflextester", 240, 260), true);
    assert.equal(isBetterScore("reflextester", 280, 260), false);
    assert.equal(isBetterScore("snake", 10, 0), true, "any score beats no score");
    assert.equal(isBetterScore("snake", 0, 0), false, "a zero is not a score");
  });
  // How scores read (ms, thousands separators, the gap to a best) is translated: game-text.ts.
  test("only Reflex Tester is scored as a time", () => {
    assert.equal(lowerIsBetter("reflextester"), true);
    assert.equal(lowerIsBetter("snake"), false);
    assert.equal(lowerIsBetter("grid2048"), false);
  });
});

describe("Tashkent days and weeks (daily word, weekly boards)", () => {
  const utc = (iso) => Date.parse(iso);
  test("the day turns at midnight in Tashkent (UTC+5), not UTC", () => {
    assert.equal(tashkentDayKey(utc("2026-10-13T18:59:59Z")), "2026-10-13");
    assert.equal(tashkentDayKey(utc("2026-10-13T19:00:00Z")), "2026-10-14");
  });
  test("weeks start on Monday 00:00 in Tashkent", () => {
    // Monday 12 Oct 2026, 00:00 in Tashkent = Sunday 11 Oct, 19:00 UTC
    assert.equal(tashkentWeekKey(utc("2026-10-11T18:59:59Z")), "2026-10-05");
    assert.equal(tashkentWeekKey(utc("2026-10-11T19:00:00Z")), "2026-10-12");
    assert.equal(tashkentWeekKey(utc("2026-10-18T18:59:59Z")), "2026-10-12", "Sunday night is still the same week");
  });
  test("the countdown runs to the next Tashkent midnight", () => {
    assert.equal(msUntilTashkentMidnight(utc("2026-10-13T18:00:00Z")), 60 * 60 * 1000);
    assert.equal(msUntilTashkentMidnight(utc("2026-10-13T19:00:00Z")), 24 * 60 * 60 * 1000);
  });
});

describe("functions are declared in the configured region", () => {
  test("every trigger and callable goes through fn (functions.region(FUNCTIONS_REGION))", async () => {
    const { readFileSync } = await import("node:fs");
    const source = readFileSync(new URL("../functions/src/index.ts", import.meta.url), "utf8");
    const direct = source.match(/\bfunctions\s*\.\s*(runWith|https\.onCall|https\.onRequest|firestore|pubsub|storage|auth\.user)\b/g) || [];
    assert.deepEqual(direct, [], "use fn.… instead of functions.… so production runs next to its database");
    assert.doesNotMatch(source, /export const \w+ = functions\s*\n/, "multi-line declarations too");
  });
});

describe("images", () => {
  process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET = "super-test.firebasestorage.app";
  const upload = "https://firebasestorage.googleapis.com/v0/b/super-test.firebasestorage.app/o/uploads%2Fu1%2Fa.jpg?alt=media";
  test("SUper's own uploads and Google profile photos are shown", () => {
    assert.ok(isShownImage(upload));
    assert.ok(isShownImage("https://lh3.googleusercontent.com/a/ACg8ocK=s96-c"));
  });
  test("anything else is never loaded, including a link dressed up as an upload", () => {
    for (const bad of [
      "https://evil.example/x.png?/o/uploads%2Fu1%2F",
      "https://evil.example/v0/b/super-test.firebasestorage.app/o/uploads%2Fu1%2Fa.jpg",
      "https://firebasestorage.googleapis.com/v0/b/other-bucket/o/uploads%2Fu1%2Fa.jpg",
      "http://firebasestorage.googleapis.com/v0/b/super-test.firebasestorage.app/o/uploads%2Fu1%2Fa.jpg",
      "https://lh3.googleusercontent.com/proxy/abc",
      "http://127.0.0.1:9199/v0/b/super-test.firebasestorage.app/o/uploads%2Fu1%2Fa.jpg",
      "javascript:alert(1)", "", null, undefined,
    ]) assert.equal(isShownImage(bad), false, String(bad));
  });
  test("the local Storage emulator is shown only in emulator runs", () => {
    process.env.NEXT_PUBLIC_USE_EMULATORS = "true";
    try {
      assert.ok(isShownImage("http://127.0.0.1:9199/v0/b/demo/o/uploads%2Fu1%2Fa.jpg"));
    } finally {
      delete process.env.NEXT_PUBLIC_USE_EMULATORS;
    }
  });
});
