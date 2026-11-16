// ESLint 9 (flat config), as Next.js 16 expects: Core Web Vitals and TypeScript, including the React
// Compiler checks (no setState straight inside effects, no Date.now() while rendering, …) as errors.
// Helpers that keep code within them: lib/use-load.ts (data for a key) and lib/use-now.ts (the time).
// Cloud Functions have their own config in functions/.
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const config = [
  ...nextVitals,
  ...nextTs,
  {
    ignores: [".next/**", "node_modules/**", "functions/**", "public/**", "next-env.d.ts", "tests/**", "scripts/**"],
  },
];

export default config;
