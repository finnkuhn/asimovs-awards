import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist', 'node_modules'] },
  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: { parserOptions: { project: ['tools/tsconfig.client.json', 'tools/tsconfig.server.json', 'tools/tsconfig.shared.json'], tsconfigRootDir: import.meta.dirname } },
    linterOptions: { reportUnusedDisableDirectives: true },
  },
  { files: ['src/client/**/*.{ts,tsx}'], ...reactHooks.configs.flat.recommended }
);
