'use strict';
// ESLint 9+ "flat" configuration. Kept dependency-free on purpose: the rules that matter are listed here.

const browser = {
  window: 'readonly', document: 'readonly', navigator: 'readonly', location: 'readonly', localStorage: 'readonly',
  self: 'readonly', globalThis: 'readonly', console: 'readonly', fetch: 'readonly', caches: 'readonly',
  setTimeout: 'readonly', clearTimeout: 'readonly', setInterval: 'readonly', clearInterval: 'readonly',
  matchMedia: 'readonly', URL: 'readonly', URLSearchParams: 'readonly', Blob: 'readonly', Request: 'readonly',
  Response: 'readonly', AbortController: 'readonly', EventSource: 'readonly', Promise: 'readonly', Set: 'readonly', Map: 'readonly',
  WeakMap: 'readonly', Event: 'readonly', CustomEvent: 'readonly', InputEvent: 'readonly', Node: 'readonly',
  HTMLElement: 'readonly', MutationObserver: 'readonly', getComputedStyle: 'readonly', requestAnimationFrame: 'readonly',
  DOMException: 'readonly', performance: 'readonly', queueMicrotask: 'readonly', CSSStyleSheet: 'readonly',
  HTMLInputElement: 'readonly', HTMLTextAreaElement: 'readonly', sessionStorage: 'readonly', Storage: 'readonly',
  EventTarget: 'readonly', KeyboardEvent: 'readonly', StaticRange: 'readonly', MessageChannel: 'readonly',
};
const shared = { AmirusText: 'readonly', AmirusSpeech: 'readonly', AmirusLive: 'readonly' };
const node = {
  require: 'readonly', module: 'writable', exports: 'writable', process: 'readonly', __dirname: 'readonly',
  __filename: 'readonly', Buffer: 'readonly', console: 'readonly', URL: 'readonly', fetch: 'readonly',
  setTimeout: 'readonly', clearTimeout: 'readonly', setInterval: 'readonly', clearInterval: 'readonly',
  setImmediate: 'readonly', globalThis: 'readonly', AbortController: 'readonly', TextDecoder: 'readonly',
};

const rules = {
  // mistakes
  'no-undef': 'error',
  'no-unused-vars': ['error', { args: 'after-used', caughtErrors: 'none' }],
  'no-redeclare': 'error',
  'no-dupe-keys': 'error',
  'no-dupe-args': 'error',
  'no-dupe-else-if': 'error',
  'no-duplicate-case': 'error',
  'no-unreachable': 'error',
  'no-fallthrough': 'error',
  'no-cond-assign': ['error', 'except-parens'],
  'no-constant-condition': ['error', { checkLoops: false }],
  'no-self-assign': 'error',
  'no-self-compare': 'error',
  'no-unsafe-finally': 'error',
  'no-unsafe-negation': 'error',
  'no-loss-of-precision': 'error',
  'no-misleading-character-class': 'off',   // Bengali letters with combining marks are matched on purpose
  'no-invalid-regexp': 'error',
  'no-empty-character-class': 'error',
  'no-sparse-arrays': 'error',
  'no-const-assign': 'error',
  'no-func-assign': 'error',
  'no-import-assign': 'error',
  'no-unused-private-class-members': 'error',
  'no-useless-backreference': 'error',
  'use-isnan': 'error',
  'valid-typeof': 'error',
  'getter-return': 'error',
  'no-async-promise-executor': 'error',
  'no-prototype-builtins': 'error',
  // habits that hide mistakes
  'eqeqeq': ['error', 'always', { null: 'ignore' }],
  'no-var': 'off',                           // core/*.js keeps to old syntax for old Safari
  'no-eval': 'error',
  'no-implied-eval': 'error',
  'no-new-func': 'error',
  'no-caller': 'error',
  'no-extend-native': 'error',
  'no-throw-literal': 'error',
  'no-unused-expressions': ['error', { allowShortCircuit: true, allowTernary: true }],
  'no-shadow-restricted-names': 'error',
  'no-with': 'error',
  'strict': ['error', 'safe'],
};

module.exports = [
  { ignores: ['node_modules/**', 'dist/**', 'android/**', 'helper/**', 'tests/fixtures/legacy-text.js'] },
  {
    files: ['core/*.js'],
    languageOptions: { ecmaVersion: 2018, sourceType: 'script', globals: { ...browser, ...shared, module: 'readonly', require: 'readonly' } },
    rules,
  },
  {
    files: ['app.js', 'boot.js'],
    languageOptions: { ecmaVersion: 2019, sourceType: 'script', globals: { ...browser, ...shared } },
    rules,
  },
  {
    files: ['sw.js'],
    languageOptions: { ecmaVersion: 2020, sourceType: 'script', globals: { ...browser } },
    rules: { ...rules, strict: 'off' },
  },
  {
    files: ['extension/**/*.js'],
    languageOptions: { ecmaVersion: 2022, sourceType: 'script', globals: { ...browser, ...shared, AmirusExt: 'readonly', chrome: 'readonly', importScripts: 'readonly' } },
    rules,
  },
  {
    // The service worker is one file with no wrapper function, so its 'use strict' stands at the top.
    files: ['extension/background.js'],
    rules: { strict: ['error', 'global'] },
  },
  {
    files: ['scripts/**/*.js', 'tests/**/*.js', 'eslint.config.js'],
    languageOptions: { ecmaVersion: 2023, sourceType: 'commonjs', globals: { ...node } },
    rules,
  },
  {
    // Code inside page.evaluate() and the like runs in the browser.
    files: ['tests/e2e/**/*.js'],
    languageOptions: { ecmaVersion: 2023, sourceType: 'commonjs', globals: { ...node, ...browser, ...shared, AmirusExt: 'readonly', chrome: 'readonly' } },
    rules,
  },
  {
    // Loaded into the page under test as plain scripts.
    files: ['tests/e2e/helpers/fake-speech.js', 'tests/e2e/pages/*.js'],
    languageOptions: { ecmaVersion: 2018, sourceType: 'script', globals: { ...browser } },
    rules,
  },
  {
    // Code inside page.evaluate() runs in the browser here as well.
    files: ['tests/editors/*.js'],
    languageOptions: { ecmaVersion: 2023, sourceType: 'commonjs', globals: { ...node, ...browser } },
    rules,
  },
  {
    // Bundled with the editor each one sets up (tests/editors/build.js).
    files: ['tests/editors/engines/*.js'],
    languageOptions: { ecmaVersion: 2023, sourceType: 'module', globals: { ...browser } },
    rules,
  },
];
