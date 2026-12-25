import base from '@resort/config/eslint';

// Raw driver access (`Model.collection.*`, `db.collection()`) skips the tenancy plugin's hooks, so it is only
// allowed inside the tenancy layer.
const noRawCollection = {
  files: ['src/**/*.ts'],
  ignores: ['src/tenancy/**'],
  rules: {
    'no-restricted-syntax': [
      'error',
      {
        selector: "MemberExpression[property.name='collection']",
        message: 'Raw collection access bypasses tenant scoping. Use the Mongoose model, or move this into src/tenancy.',
      },
    ],
  },
};

export default [...base, noRawCollection];
