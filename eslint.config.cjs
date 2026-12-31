const js = require('@eslint/js')
const { configs } = require('@electron-toolkit/eslint-config-ts')

module.exports = import('@eslint-react/eslint-plugin').then(({ default: react }) => [
  {
    ignores: ['**/node_modules/**', '**/dist/**', '**/out/**', '**/extra/**', '.local-archive/**', 'scratch/**', 'releases/**', 'github-release/**', 'resources/**', 'cloudflare/**/.wrangler/**']
  },

  js.configs.recommended,
  ...configs.recommended,

  {
    ...react.configs.recommended,
    files: ['**/*.jsx']
  },
  {
    ...react.configs['recommended-typescript'],
    files: ['**/*.tsx']
  },

  {
    files: ['**/*.cjs', '**/*.mjs', '**/tailwind.config.js', '**/postcss.config.js'],
    rules: {
      '@typescript-eslint/no-require-imports': 'off'
    }
  },

  {
    files: ['**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-unused-vars': 0,
      '@typescript-eslint/explicit-function-return-type': 'off',
      '@typescript-eslint/no-explicit-any': 'warn'
    }
  }
])
