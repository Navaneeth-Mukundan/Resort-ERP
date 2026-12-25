import { RuleTester } from 'eslint';
import { describe, it } from 'vitest';
import { noRawStyleValues } from '@resort/config/eslint-rules';

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const tester = new RuleTester({
  languageOptions: { ecmaVersion: 2024, sourceType: 'module', parserOptions: { ecmaFeatures: { jsx: true } } },
});

describe('design-tokens/no-raw-style-values', () => {
  tester.run('no-raw-style-values', noRawStyleValues, {
    valid: [
      { code: `const c = 'bg-surface text-muted border-default rounded-lg shadow-card p-card';` },
      { code: `const c = 'data-[state=open]:bg-surface-2 aria-[sort=ascending]:text-primary';` },
      { code: `const c = 'w-(--radix-popover-trigger-width) size-4.5 start-1.75';` },
      { code: `const c = 'bg-primary/90 hover:bg-primary/80 text-display-num';` },
      { code: 'const c = `flex ${x} text-body`;' },
      { code: `const href = '#feedback'; const re = 'color';` },
    ],
    invalid: [
      { code: `const c = 'bg-[#0F6B65]';`, errors: [{ messageId: 'hex' }] },
      { code: `const c = '#0f6b65';`, errors: [{ messageId: 'hex' }] },
      { code: `const c = '#fff';`, errors: [{ messageId: 'hex' }] },
      { code: `const c = 'text-[13px] font-medium';`, errors: [{ messageId: 'arbitrary' }] },
      { code: `const c = 'p-[18px]';`, errors: [{ messageId: 'arbitrary' }] },
      { code: `const c = 'hover:w-[calc(100%-2rem)]';`, errors: [{ messageId: 'arbitrary' }] },
      { code: `const c = '[mask-type:luminance]';`, errors: [{ messageId: 'arbitrary' }] },
      { code: `const c = '[&>svg]:size-4';`, errors: [{ messageId: 'arbitrary' }] },
      { code: `const c = 'bg-teal-700';`, errors: [{ messageId: 'palette' }] },
      { code: `const c = 'text-gray-500';`, errors: [{ messageId: 'palette' }] },
      { code: `const c = 'bg-white';`, errors: [{ messageId: 'palette' }] },
      { code: `const c = 'dark:border-slate-950';`, errors: [{ messageId: 'palette' }] },
      { code: 'const c = `flex ${x} bg-red-500`;', errors: [{ messageId: 'palette' }] },
    ],
  });
});
