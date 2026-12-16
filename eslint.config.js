import js from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist", "node_modules", ".vercel", ".api-check", "scripts/*.mjs", "scripts/*.py", "media-import", ".migration-cache", "*.html"] },
  {
    files: ["**/*.{ts,tsx}"],
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    languageOptions: {
      ecmaVersion: 2023,
      globals: globals.browser,
    },
    plugins: { "react-hooks": reactHooks },
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
    },
  },
  {
    // Server code (Vercel Function, storage client, credentials) runs on Node only.
    files: ["api/**/*.ts", "server/**/*.ts", "tests/**/*.ts", "scripts/**/*.ts"],
    languageOptions: { globals: globals.node },
  },
  {
    // The browser bundle must never import server-only modules (R2 client, secrets).
    files: ["src/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            { group: ["**/server/*", "**/server"], message: "Server-only module: the browser must not import it." },
            { group: ["@aws-sdk/*"], message: "The R2/S3 client is server-only (server/r2.ts)." },
          ],
        },
      ],
    },
  },
  {
    files: ["*.config.{js,ts}"],
    languageOptions: { globals: globals.node },
  },
);
