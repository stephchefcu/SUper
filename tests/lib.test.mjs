// Front-end helpers that decide what students see: which links are safe to open, how scores and
// game days work, Uzbek dates. Run: node --experimental-strip-types --test tests/lib.test.mjs
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { externalHref, profileLinkHref } from "../src/lib/links.ts";
import { isShownImage, profilePhoto } from "../src/lib/images.ts";
import { formatUzbekDate } from "../src/i18n/uz-dates.ts";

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

describe("functions are declared in the configured region", () => {
  // The functions are split by area (functions/src/*.ts); every file is checked.
  const functionSources = async () => {
    const { readFileSync, readdirSync } = await import("node:fs");
    const dir = new URL("../functions/src/", import.meta.url);
    return readdirSync(dir).filter((f) => f.endsWith(".ts")).map((f) => [f, readFileSync(new URL(f, dir), "utf8")]);
  };
  test("every trigger and callable goes through fn (functions.region(FUNCTIONS_REGION))", async () => {
    for (const [file, source] of await functionSources()) {
      const direct = source.match(/\bfunctions\s*\.\s*(runWith|https\.onCall|https\.onRequest|firestore|pubsub|storage|auth\.user)\b/g) || [];
      assert.deepEqual(direct, [], `${file}: use fn.… instead of functions.… so production runs next to its database`);
      assert.doesNotMatch(source, /export const \w+ = functions\s*\n/, `${file}: multi-line declarations too`);
    }
  });
  test("options go through fnWith(…), never fn.runWith(…), which would pass them on to later functions", async () => {
    for (const [file, source] of await functionSources()) {
      assert.doesNotMatch(source, /\bfn\s*\.\s*runWith\b/, file);
    }
  });
});

describe("images", () => {
  process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET = "super-test.firebasestorage.app";
  const upload = "https://firebasestorage.googleapis.com/v0/b/super-test.firebasestorage.app/o/uploads%2Fu1%2Fa.jpg?alt=media";
  test("a profile's photo: the uploaded one, else an older account's photoURL, else none (initials)", () => {
    assert.equal(profilePhoto({ avatarUrl: upload, photoURL: "https://lh3.googleusercontent.com/a/x" }), upload);
    assert.equal(profilePhoto({ avatarUrl: "", photoURL: "https://lh3.googleusercontent.com/a/x" }), "https://lh3.googleusercontent.com/a/x");
    assert.equal(profilePhoto({ avatarUrl: "" }), null);
    assert.equal(profilePhoto(undefined), null);
  });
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

describe("Uzbek dates", () => {
  // Every set of options the app formats dates with. Node carries full Uzbek date data, so its output is
  // the standard to match; browsers without that data get the hand-written version.
  const options = [
    { day: "numeric", month: "short", year: "numeric" }, { day: "numeric", month: "long", year: "numeric" },
    { weekday: "long", day: "numeric", month: "long" }, { weekday: "short", day: "numeric", month: "short" },
    { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" },
    { month: "short", day: "numeric" }, { day: "numeric", month: "long" }, { month: "short" }, { month: "long" },
    { weekday: "short" }, { weekday: "long" }, { hour: "numeric", minute: "2-digit" }, { hour: "2-digit", minute: "2-digit" },
    { dateStyle: "medium" }, { dateStyle: "long" }, { dateStyle: "medium", timeStyle: "short" },
    { month: "long", year: "numeric", timeZone: "UTC" },
  ];
  test("match the standard Uzbek forms for every month, weekday and hour", () => {
    for (let m = 0; m < 12; m++) {
      for (const [day, hour] of [[1, 0], [9, 7], [23, 23]]) {
        const d = new Date(2026, m, day, hour, 5);
        for (const o of options) assert.equal(formatUzbekDate(d, o), d.toLocaleString("uz-Latn", o), JSON.stringify([d, o]));
      }
    }
  });
});
