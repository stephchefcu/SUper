// Stands in for the re2js package in browser builds (see next.config.mjs, turbopack.resolveAlias).
// The Firestore SDK imports re2js (about 144 kB) only to evaluate regex and LIKE expressions in its
// Pipelines API, which this app doesn't use. If that code ever ran, it catches this error and
// treats the expression as invalid.
export const RE2JS = {
  compile(): never {
    throw new Error("re2js is not bundled in this app (Firestore Pipelines regex isn't used)");
  },
};
