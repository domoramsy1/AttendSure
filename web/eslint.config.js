// AttendSure Web - Code Linter Configuration
// File: D:\AttendSure\web\eslint.config.js

import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  globalIgnores(['dist', 'release', 'build', '_archived_legacy']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      globals: globals.browser,
    },
    rules: {
      // Allow intentional control-character sanitizers (e.g. stripping \x00-\x1f in user/CSV inputs)
      'no-control-regex': 'off',
      // React 19 compiler rule flags standard async data-fetch effects; keep classic hook checks active
      'react-hooks/set-state-in-effect': 'off',
      // Context providers intentionally co-export provider components and custom use* hooks
      'react-refresh/only-export-components': 'warn',
      '@typescript-eslint/no-explicit-any': 'warn',
    },
  },
])
