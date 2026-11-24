import { parseCommand } from './parse-command.ts';

/**
 * Playwright's command line, however it is reached: `playwright`, a path to
 * it, `playwright-core`, `@playwright/test`, a pinned version
 * (`playwright@1.48.0`) or a Windows launcher (`playwright.cmd`).
 */
const PLAYWRIGHT_CLI =
  /^(?:.*[\\/])?(?:playwright|playwright-core)(?:@[^\\/\s]*)?(?:\.(?:cmd|exe|ps1))?$|^@playwright\/test(?:@\S*)?$/i;

/** Playwright's subcommands that download a browser or install the libraries it needs. */
const INSTALL_SUBCOMMANDS = new Set(['install', 'install-deps']);

/**
 * Whether a shell command installs a browser or the system libraries a
 * browser needs (#990, BRW-ENGINE-016): `npx playwright install firefox`,
 * `python -m playwright install chromium`, `pnpm exec playwright install-deps`,
 * `npx playwright install --with-deps`. Installing a browser is the person's
 * call, never an agent's ("Never downloaded by Nexgile"), so such a command
 * is never approved automatically, whatever the allowed commands, a
 * permission rule or auto mode would say: it always asks, and a
 * person who wants the browser installed approves it with one click.
 * `--dry-run`, which only prints what would be installed, is left alone.
 *
 * Reads the command's words as written, each part of a chain on its own, and
 * errs towards matching: a false match costs one question.
 */
export function installsBrowser(command: string): boolean {
  if (!command || !/playwright/i.test(command)) {
    return false;
  }

  const parts = parseCommand(command);

  return (parts.length > 0 ? parts : [command]).some((part) => {
    const words = part
      .split(/\s+/)
      .map((word) => word.replace(/^["'`(]+|["'`);]+$/g, ''))
      .filter(Boolean);

    if (words.some((word) => word.toLowerCase() === '--dry-run')) {
      return false;
    }

    return words.some((word, index) => {
      if (!PLAYWRIGHT_CLI.test(word)) {
        return false;
      }

      const after = words.slice(index + 1);
      const subcommand = after.find((arg) => !arg.startsWith('-'))?.toLowerCase();

      return (
        (subcommand !== undefined && INSTALL_SUBCOMMANDS.has(subcommand)) ||
        after.some((arg) => arg.toLowerCase() === '--with-deps')
      );
    });
  });
}
