import base, { designTokenRules } from '@resort/config/eslint';

// The design-token rule applies only to apps/web/app and apps/web/components.
export default [...base, ...designTokenRules];
