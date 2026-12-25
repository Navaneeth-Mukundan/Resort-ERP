import base, { designTokenRules } from '@resort/config/eslint';

// The design-token rule applies only to apps/web/app and apps/web/components.

// Section 3.3: the API client is the only place that calls fetch.
export const noDirectFetch = [
  {
    files: ['**/*.{ts,tsx,mts}'],
    ignores: ['lib/api/client.ts', 'tests/**', '**/*.test.ts'],
    rules: {
      'no-restricted-globals': ['error', { name: 'fetch', message: 'Use the API client in lib/api/client.ts.' }],
      'no-restricted-properties': ['error', { object: 'window', property: 'fetch', message: 'Use the API client in lib/api/client.ts.' }],
    },
  },
];

export default [...base, ...designTokenRules, ...noDirectFetch];
