import tseslint from "typescript-eslint";
import fuyu from "fuyu-plugin/eslint";

export default tseslint.config(
  { ignores: ["build/**", "dist/**", "node_modules/**"] },
  { files: ["**/*.{ts,tsx,mts,js,jsx,mjs}"], extends: [tseslint.configs.recommended] },
  ...fuyu.configs.recommended,
);
