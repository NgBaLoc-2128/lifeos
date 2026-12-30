import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';

export default [
  {
    ignores: [
      'dist/**/*',
      'node_modules/**/*',
      'vendor/**/*',
      'core/**/*',
      'widgets/**/*',
      'ai/**/*',
      'server.js',
      'sw.js',
      'eslint.config.js'
    ]
  },
  firebaseRulesPlugin.configs['flat/recommended']
];
