// ESLint 9 (flat config), as Next.js 16 expects: the same rules as before (Core Web Vitals and
// TypeScript). Cloud Functions have their own config in functions/.
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const config = [
  ...nextVitals,
  ...nextTs,
  {
    // New in eslint-config-next 16 (React Compiler checks). The app predates them: shown as warnings
    // (not build-breaking errors) until the flagged components are reworked one by one.
    rules: {
      "react-hooks/set-state-in-effect": "warn",
      "react-hooks/purity": "warn",
      "react-hooks/use-memo": "warn",
      "react-hooks/refs": "warn",
    },
  },
  {
    ignores: [".next/**", "node_modules/**", "functions/**", "public/**", "next-env.d.ts", "tests/**", "scripts/**"],
  },
];

export default config;
