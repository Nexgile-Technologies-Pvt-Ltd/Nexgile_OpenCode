// bun test packages/shared/src/agent/auto-approve/__tests__/browser-install.test.ts

import { describe, expect, it } from 'bun:test';

import { installsBrowser } from '../browser-install.ts';

/**
 * A command that installs a browser, or the libraries one needs, is never
 * approved automatically (#990, BRW-ENGINE-016): agents asked to run
 * `npx playwright install firefox` when a browser was missing, and with `npx`
 * allowed the approval passed it without asking. It now always asks, under
 * the allowed commands, a permission rule and auto mode alike.
 */

const INSTALLS = [
  'npx playwright install firefox',
  'npx playwright install',
  'npx -y playwright@1.48.0 install webkit',
  'npx playwright install --with-deps chromium',
  'npx playwright install-deps',
  'pnpm exec playwright install chromium',
  'pnpm dlx playwright install firefox',
  'yarn playwright install',
  'bunx playwright install webkit',
  'python -m playwright install chromium',
  'python3 -m playwright install --with-deps',
  './node_modules/.bin/playwright install firefox',
  'npx playwright-core install chromium',
  'npx @playwright/test install firefox',
  'cd app && npx playwright install firefox',
  'bash -c "npx playwright install firefox"',
  'npx playwright install firefox 2>&1 | tail -5',
];

const LEFT_ALONE = [
  'npx playwright test',
  'npx playwright test --project firefox',
  'npx playwright --version',
  'npx playwright show-report',
  'npx playwright install --dry-run firefox',
  'npm install -D @playwright/test',
  'pnpm add -D playwright',
  'npm install',
  'npm test',
  'echo installing',
];

describe('installsBrowser', () => {
  it.each(INSTALLS)('matches %s', (command) => {
    expect(installsBrowser(command)).toBe(true);
  });

  it.each(LEFT_ALONE)('leaves %s alone', (command) => {
    expect(installsBrowser(command)).toBe(false);
  });
});
