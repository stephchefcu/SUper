// Shared Sentry settings. SUper is used by minors: collect errors and timings only, never who the
// student is or what they sent (no user info, cookies, headers, bodies, query strings, AI prompts,
// or database query data). Everything is off unless a DSN is configured.
export const SENTRY_DATA_COLLECTION = {
  userInfo: false,
  cookies: false,
  httpHeaders: false,
  httpBodies: [],
  urlQueryParams: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  databaseQueryData: false,
};
