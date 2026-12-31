import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";

export default defineConfig(
  globalIgnores([
    ".claude/",
    ".emsdk/",
    "build/",
    "dist/",
    "libdivecomputer/",
    "src/wasm/*.js",
    // Has its own dependencies, which are only installed for the test.
    "test/package/angular-app/",
  ]),
  js.configs.recommended,
  {
    files: ["scripts/**/*.mjs", "test/scripts/*.mjs"],
    languageOptions: {
      globals: {
        Buffer: "readonly",
        URL: "readonly",
        clearTimeout: "readonly",
        console: "readonly",
        fetch: "readonly",
        setTimeout: "readonly",
      },
    },
  },
  {
    files: ["wasm/imports.js"],
    languageOptions: {
      globals: { addToLibrary: "readonly", Module: "readonly" },
    },
  },
  {
    files: ["**/*.ts"],
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: { parserOptions: { projectService: true } },
  },
);
