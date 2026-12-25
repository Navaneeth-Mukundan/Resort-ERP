import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import designTokens from './eslint-rules/no-raw-style-values.mjs';

export const designTokenRules = [
  {
    files: ['app/**/*.{ts,tsx}', 'components/**/*.{ts,tsx}'],
    plugins: { 'design-tokens': designTokens },
    rules: { 'design-tokens/no-raw-style-values': 'error' },
  },
];

export default tseslint.config(
  { ignores: ['**/dist/**', '**/.next/**', '**/node_modules/**', '**/next-env.d.ts'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-imports': 'error',
    },
  },
);
