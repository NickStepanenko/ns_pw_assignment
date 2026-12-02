import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import projectRules from "./eslint.config.ts";
import prettier from "eslint-config-prettier";
import globals from "globals";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  ...projectRules,
  {
    files: [
      "scripts/**/*.mjs",
      "*.config.{mjs,cjs,ts}",
      ".dependency-cruiser.cjs",
    ],
    languageOptions: { globals: globals.node },
  },
  prettier,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "src/generated/prisma/**",
  ]),
]);

export default eslintConfig;
