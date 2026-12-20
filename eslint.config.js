import tseslint from 'typescript-eslint';
export default [
  { ignores: ['**/dist/**', '**/coverage/**', '**/.cache/**','**/playwright-report/**','**/test-results/**'] },
  ...tseslint.configs.recommended,
  { rules: { '@typescript-eslint/consistent-type-imports': 'error' } },
];
