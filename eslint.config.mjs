import js from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "dist",
      "node_modules",
      "artifacts",
      "cache",
      "typechain-types",
      "coverage",
      "playwright-report",
      "test-results",
    ],
  },
  {
    extends: [
      js.configs.recommended,
      ...tseslint.configs.recommended,
    ],
    files: [
      "src/**/*.{ts,tsx}",
      "tests/**/*.ts",
      "scripts/**/*.mjs",
    ],
    plugins: {
      "react-hooks": reactHooks,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "max-lines": [
        "error",
        {
          max: 300,
          skipBlankLines: false,
          skipComments: false,
        },
      ],
      "no-console": [
        "warn",
        {
          allow: [
            "warn",
            "error",
            "info",
          ],
        },
      ],
      "@typescript-eslint/no-explicit-any": "error",
    },
  },
);
