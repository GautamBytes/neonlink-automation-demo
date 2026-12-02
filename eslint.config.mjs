const globals = Object.fromEntries(
  [
    'console',
    'process',
    'Buffer',
    'fetch',
    'URL',
    'AbortSignal',
    'setTimeout',
    'clearTimeout',
    'setInterval',
    'document',
    'window',
    'innerWidth',
    'confirm',
    'crypto',
    'FormData',
  ].map((name) => [name, 'readonly']),
);
export default [
  {
    ignores: [
      'node_modules/**',
      '.local/**',
      'playwright-report/**',
      'test-results/**',
      'evidence/**',
    ],
  },
  {
    files: ['**/*.mjs', 'web/*.js'],
    languageOptions: { ecmaVersion: 2024, sourceType: 'module', globals },
    rules: {
      'no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
      'no-undef': 'error',
      'no-constant-condition': 'error',
    },
  },
];
