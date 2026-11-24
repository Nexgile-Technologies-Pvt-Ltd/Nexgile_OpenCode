// bun test packages/shared/src/agent/auto-approve/__tests__/wildcard.test.ts

import { afterEach, describe, expect, it } from 'bun:test';

import { match, PERMISSION_MAX_PATTERN_LENGTH } from '../wildcard.ts';

// One matcher serves permission names, file paths, shell commands and mode
// slugs. Every property asserted below is load-bearing for at least one of
// those callers, so a change that looks harmless for paths ("anchor the end
// less strictly", "stop crossing `/`") silently rewrites what a shell rule
// covers. These are the guard rails on that shared grammar.
describe('match', () => {
  const originalPlatform = process.platform;

  afterEach(() => {
    Object.defineProperty(process, 'platform', { value: originalPlatform });
  });

  describe('wildcards', () => {
    it('crosses a slash with a single star', () => {
      expect(match('src/deep/nested/app.ts', 'src/*')).toBe(true);
    });

    // `*` is a shell-command wildcard as much as a path one: `bash` rules are
    // written `git *`, and a matcher that stopped at a space would make them
    // match nothing.
    it('crosses spaces with a single star', () => {
      expect(match('git commit -m wip', 'git *')).toBe(true);
    });

    it('matches an empty remainder with a trailing star', () => {
      expect(match('src/', 'src/*')).toBe(true);
    });

    it('matches exactly one character with a question mark', () => {
      expect(match('a.ts', '?.ts')).toBe(true);
    });

    it('does not match two characters with a question mark', () => {
      expect(match('ab.ts', '?.ts')).toBe(false);
    });

    it('does not match zero characters with a question mark', () => {
      expect(match('.ts', '?.ts')).toBe(false);
    });
  });

  // A pattern is user-authored text, not a regex. If a metacharacter leaked
  // through, a rule denying `secrets.env` would also deny `secretsXenv`, and a
  // rule denying `(prod|stage)/*` would deny neither.
  describe('regex metacharacters', () => {
    it('treats a dot as a literal', () => {
      expect(match('a.b', 'a.b')).toBe(true);
      expect(match('axb', 'a.b')).toBe(false);
    });

    it('treats a plus as a literal', () => {
      expect(match('a+b', 'a+b')).toBe(true);
      expect(match('aab', 'a+b')).toBe(false);
    });

    it('treats anchors as literals', () => {
      expect(match('^a$', '^a$')).toBe(true);
      expect(match('a', '^a$')).toBe(false);
    });

    it('treats braces as literals', () => {
      expect(match('a{2}', 'a{2}')).toBe(true);
      expect(match('aa', 'a{2}')).toBe(false);
    });

    it('treats parentheses and pipes as literals', () => {
      expect(match('(a|b)', '(a|b)')).toBe(true);
      expect(match('a', '(a|b)')).toBe(false);
    });

    it('treats brackets as literals', () => {
      expect(match('[ab]', '[ab]')).toBe(true);
      expect(match('a', '[ab]')).toBe(false);
    });
  });

  // A user writing `git status *` means "git status, with or without
  // arguments". Without this the obvious rule fails on the obvious command,
  // and users learn to write `git *` instead — which is far wider than they
  // wanted.
  describe('a trailing space star', () => {
    it('matches the bare command', () => {
      expect(match('git status', 'git status *')).toBe(true);
    });

    it('matches the argument form', () => {
      expect(match('git status --short', 'git status *')).toBe(true);
    });

    it('does not match a longer command word', () => {
      expect(match('git statusx', 'git status *')).toBe(false);
    });
  });

  // A rule written on macOS as `src/*` has to cover the same file when the
  // tool hands back a Windows path, and a rule a Windows user wrote as `src\*`
  // has to keep working when the repo is cloned on Linux. Both sides normalise.
  describe('backslashes', () => {
    it('normalises backslashes on the input side', () => {
      expect(match('src\\app.ts', 'src/app.ts')).toBe(true);
    });

    it('normalises backslashes on the pattern side', () => {
      expect(match('src/app.ts', 'src\\*')).toBe(true);
    });

    it('normalises both sides at once', () => {
      expect(match('src\\deep\\app.ts', 'src\\deep\\*')).toBe(true);
    });
  });

  describe('anchoring', () => {
    it('does not match when the pattern only covers a suffix of the input', () => {
      expect(match('other/src/app.ts', 'src/*')).toBe(false);
    });

    it('does not match when the input continues past the pattern', () => {
      expect(match('src/app.ts.bak', 'src/app.ts')).toBe(false);
    });
  });

  // Be as case-sensitive as the filesystem whose files the pattern names. On
  // Windows `Src\App.ts` and `src/app.ts` are the same file, and on macOS's
  // default APFS so are `src/Secrets.ts` and `src/secrets.ts`, so a deny rule
  // must not be dodged by retyping the case. On Linux they are two files and
  // folding case would silently widen every rule.
  describe('case sensitivity', () => {
    it('ignores case on win32', () => {
      Object.defineProperty(process, 'platform', { value: 'win32' });

      expect(match('SRC/App.ts', 'src/app.ts')).toBe(true);
    });

    // The same pattern as the win32 case above, which also proves the
    // compiled-regex cache is keyed on the platform rather than the pattern
    // alone — a pattern-only key would hand this assertion the `i` regex.
    it('respects case on linux', () => {
      Object.defineProperty(process, 'platform', { value: 'linux' });

      expect(match('SRC/App.ts', 'src/app.ts')).toBe(false);
    });

    it('still matches an exact spelling on linux', () => {
      Object.defineProperty(process, 'platform', { value: 'linux' });

      expect(match('src/app.ts', 'src/app.ts')).toBe(true);
    });

    /**
     * macOS formats APFS case-insensitive by default, so these were the same
     * file while the matcher called them two — `edit src/secrets.ts deny` was
     * dodgeable by asking for `src/Secrets.ts`, and `hardenRead`'s dotenv
     * guard went the same way. A volume CAN be formatted case-sensitive and
     * Node cannot ask synchronously which it is, so this errs toward matching:
     * a deny that is slightly broader than written, never narrower.
     */
    it('ignores case on darwin, where the default filesystem does', () => {
      Object.defineProperty(process, 'platform', { value: 'darwin' });

      expect(match('SRC/App.ts', 'src/app.ts')).toBe(true);
      expect(match('src/Secrets.ts', 'src/secrets.ts')).toBe(true);
      expect(match('SRC/generated/x.ts', 'src/**')).toBe(true);
    });

    it('still matches an exact spelling on darwin', () => {
      Object.defineProperty(process, 'platform', { value: 'darwin' });

      expect(match('src/app.ts', 'src/app.ts')).toBe(true);
    });
  });

  // The length cap is the ReDoS bound: it limits what can be handed to the
  // RegExp compiler. Failing closed (never matching) rather than throwing
  // keeps an oversized rule in a config file from taking the engine down.
  describe('the pattern length cap', () => {
    it('caps patterns at 1024 characters', () => {
      expect(PERMISSION_MAX_PATTERN_LENGTH).toBe(1_024);
    });

    it('matches a pattern exactly at the cap', () => {
      const pattern = 'a'.repeat(1_024);

      expect(match(pattern, pattern)).toBe(true);
    });

    it('never matches a pattern past the cap', () => {
      const pattern = 'a'.repeat(1_025);

      expect(match(pattern, pattern)).toBe(false);
    });

    it('never matches an over-long pattern that is all wildcard', () => {
      expect(match('anything', '*'.repeat(1_025))).toBe(false);
    });
  });
});

/**
 * `**` and `*` are the same claim typed two ways.
 *
 * The star collapse used to run AFTER the trailing-" *" shortcut, and the last
 * two characters of `git status **` are `**` rather than `" *"` — so the
 * shortcut never saw it. `git status *` covered a bare `git status` and
 * `git status **` silently did not, which is a rule that reads as in force and
 * is not.
 */
describe('the two spellings of a trailing star agree', () => {
  it.each([
    ['git status', true],
    ['git status --short', true],
    ['git statusx', false],
  ])('matches %s the same way with one star and with two', (input, expected) => {
    expect(match(input, 'git status *')).toBe(expected);
    expect(match(input, 'git status **')).toBe(expected);
  });

  // The collapse must not invent a bare form where there was none: only a star
  // preceded by a SPACE is the shortcut.
  it('does not give a path pattern a bare form', () => {
    expect(match('src', 'src/**')).toBe(false);
    expect(match('src/app.ts', 'src/**')).toBe(true);
  });
});
