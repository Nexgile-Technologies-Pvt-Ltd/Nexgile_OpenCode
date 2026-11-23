// bun test packages/shared/src/agent/auto-approve/__tests__/sensitive-files.test.ts

import { describe, expect, it } from 'bun:test';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { isFileMatchedByPatterns } from '../file-patterns.ts';
import {
  asksToReadSensitiveFile,
  isSecretsExempt,
  isSensitiveFile,
  namesSensitiveFile,
  readsSensitiveFile,
} from '../sensitive-files.ts';

/**
 * Read auto-approve and the files that may hold secrets (round 9, B4).
 *
 * With **Read** auto-approve on, `read_file` read `.env`, `.env.local` and
 * `src/.env.production` without a prompt (QA 362, P2): the dotenv guard ran
 * only once a permission rule had matched, and the toggle is no rule. Such a
 * read now asks, by the rule Send Problems, Auto-fix and `@problems` apply
 * (`isSensitivePath`, decision 3). A per-file grant that names the file still
 * approves it, and so does a permission rule that allows it.
 *
 * The source asserted most of this through `checkAutoApproval`, which is not
 * ported; the rows whose answer comes from the ported checks are asserted on
 * those checks directly.
 */

const cwd = path.resolve('/workspace/project');

describe('read_file of a file that may hold secrets', () => {
  it.each([
    '.env',
    '.env.local',
    'src/.env.production',
    'config/app.env',
    'deploy/server.key',
    'certs/ca.crt',
    'src/private/notes.ts',
    'keys/rotate.ts',
    'auth.json',
    'data/app.db',
  ])('counts %s', (filePath) => {
    expect(isSensitiveFile(filePath, cwd)).toBe(true);
    expect(readsSensitiveFile([filePath], cwd)).toBe(true);
  });

  it('counts a batch read that includes one', () => {
    expect(readsSensitiveFile(['src/a.ts', '.env', 'README.md'], cwd)).toBe(true);
  });

  it('counts one outside the workspace', () => {
    const outside = path.resolve('/home/someone/.ssh/id_ed25519');

    expect(readsSensitiveFile([outside], cwd)).toBe(true);
  });

  it('leaves ordinary files alone, as before', () => {
    expect(readsSensitiveFile(['src/a.ts'], cwd)).toBe(false);
    expect(readsSensitiveFile(['README.md'], cwd)).toBe(false);
    expect(readsSensitiveFile(['src/a.ts', 'README.md', 'docs/environment.md'], cwd)).toBe(false);
  });
});

/**
 * Round 9 review, MINOR-2: a per-file grant (`allowedReadFiles`, or
 * `allowedWriteFiles`, since write implies read) reads a file that may hold
 * secrets only when a pattern NAMES that file, the way a `read` rule must name
 * a dotenv file. `*`, `**` or a write-list `src/**`, typed to read or write a
 * project's code, covered `.env`, `src/.env.production` and `src/private/**`.
 *
 * The source's rows with one pattern, asked of `namesSensitiveFile` with that
 * pattern as `covers` (`isFileMatchedByPatterns`), as the source's grant check
 * asks it of each pattern.
 */
describe('namesSensitiveFile and a per-file grant', () => {
  const flavour = process.platform === 'win32' ? path.win32 : path.posix;
  const isSensitiveProbe = (probe: string) => isSensitiveFile(probe, cwd, { realpath: () => undefined });
  const names = (filePath: string, pattern: string) =>
    namesSensitiveFile(
      flavour.resolve(cwd, filePath),
      (candidate) => isFileMatchedByPatterns({ filePath: candidate, cwd, patterns: [pattern] }),
      isSensitiveProbe,
      flavour,
    );

  it.each([
    ['.env', '*'],
    ['.env', '**'],
    ['.env.local', '.*'],
    ['src/.env.production', 'src/**'],
    ['src/private/notes.ts', 'src/**'],
    ['certs/server.key', '**/*'],
    ['src/lexer/token.ts', '**/*.ts'],
  ])('does not name %s with %s, which only covers it', (filePath, pattern) => {
    expect(isFileMatchedByPatterns({ filePath, cwd, patterns: [pattern] })).toBe(true);
    expect(names(filePath, pattern)).toBe(false);
  });

  it.each([
    ['.env', '.env'],
    ['.env', '.env*'],
    ['.env', '*.env*'],
    ['.env.local', '.env*'],
    ['src/.env.production', 'src/.env.production'],
    ['src/private/notes.ts', 'src/private/**'],
    ['certs/server.key', 'certs/**'],
    ['certs/server.key', '*.key'],
    ['src/lexer/token.ts', 'src/lexer/token.ts'],
    ['src/lexer/token.ts', 'token.*'],
  ])('names %s with %s', (filePath, pattern) => {
    expect(names(filePath, pattern)).toBe(true);
  });

  it('does not name one outside the workspace with a grant of the home folder', () => {
    const outside = path.join(os.homedir(), '.ssh', 'id_ed25519');
    const namesOutside = (pattern: string) =>
      namesSensitiveFile(
        outside,
        (candidate) => isFileMatchedByPatterns({ filePath: candidate, cwd, patterns: [pattern] }),
        isSensitiveProbe,
        flavour,
      );

    expect(namesOutside('~/**')).toBe(false);
    expect(namesOutside('~/.ssh/**')).toBe(true);
  });
});

describe('isSensitiveFile', () => {
  const plain = (file: string) => file;

  it('judges the path from the workspace, and the folders on the way out of it', () => {
    expect(isSensitiveFile('.env', cwd, { realpath: plain })).toBe(true);
    expect(isSensitiveFile(path.join(cwd, 'src', '.env.production'), cwd, { realpath: plain })).toBe(true);
    expect(isSensitiveFile('../other/.aws/config', cwd, { realpath: plain })).toBe(true);
    expect(isSensitiveFile('src/environment.ts', cwd, { realpath: plain })).toBe(false);
  });

  // `stripFileStream` strips only on Windows, where `.env::$DATA` opens `.env`.
  it.if(process.platform === 'win32')('reads an NTFS stream as the file it opens', () => {
    expect(isSensitiveFile('.env::$DATA', 'C:\\repo', { realpath: () => undefined })).toBe(true);
  });

  it('counts a read that names files it does not list', () => {
    expect(readsSensitiveFile([], cwd, { additionalFileCount: 2 })).toBe(true);
  });

  // Creating a symbolic link needs a privilege Windows does not grant by default.
  it.skipIf(process.platform === 'win32')('follows a symbolic link to where it leads', () => {
    const workspace = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'read-sensitive-')));

    try {
      fs.writeFileSync(path.join(workspace, '.env'), 'SECRET_TOKEN=qa-1\n');
      fs.writeFileSync(path.join(workspace, 'notes.txt'), 'plain\n');
      fs.symlinkSync(path.join(workspace, '.env'), path.join(workspace, 'settings.txt'));

      expect(isSensitiveFile('settings.txt', workspace)).toBe(true);
      expect(isSensitiveFile('notes.txt', workspace)).toBe(false);
      expect(readsSensitiveFile(['settings.txt'], workspace)).toBe(true);
      expect(readsSensitiveFile(['notes.txt'], workspace)).toBe(false);
    } finally {
      fs.rmSync(workspace, { recursive: true, force: true });
    }
  });
});

/**
 * One answer for `.env.example` from the read rules and from the readers that
 * cannot ask (round 9 re-review): `isSecretsExempt`, judged on the file's own
 * name and never under a folder the rules treat as secret. The source's table,
 * asked of the exemption itself.
 */
describe('isSecretsExempt', () => {
  const plain = (file: string) => file;

  it.each([
    ['.env.example', true],
    ['config/.env.example', true],
    ['.env', false],
    ['.env.local', false],
    ['app/.env.production', false],
    ['certs/server.key', false],
    // A placeholder file in a folder the rules treat as secret is that folder's
    // (round 9 re-review, R2-NIT-1).
    ['secrets/prod.env.example', false],
    ['.ssh/id.env.example', false],
    ['src/private/x.env.example', false],
  ])('%s: exempt = %s', (filePath, exempt) => {
    expect(isSecretsExempt(filePath)).toBe(exempt);
  });

  it('is applied to each reading on its own', () => {
    const toEnv = (file: string) => (file.endsWith('.env.example') ? path.join(cwd, '.env') : file);

    expect(isSensitiveFile('.env.example', cwd, { realpath: plain, exempt: isSecretsExempt })).toBe(false);
    expect(isSensitiveFile('.env.example', cwd, { realpath: toEnv, exempt: isSecretsExempt })).toBe(true);
  });
});

/** The ported variant: a `readFile` ask's text, judged by its paths. */
describe('asksToReadSensitiveFile', () => {
  const ask = (payload: object) => JSON.stringify({ tool: 'readFile', ...payload });

  it('judges the ask by the paths it names', () => {
    expect(asksToReadSensitiveFile(ask({ path: '.env' }), cwd)).toBe(true);
    expect(asksToReadSensitiveFile(ask({ batchFiles: [{ path: 'a.ts' }, { path: 'certs/ca.crt' }] }), cwd)).toBe(true);
    expect(asksToReadSensitiveFile(ask({ additionalFileCount: 1 }), cwd)).toBe(true);
    expect(asksToReadSensitiveFile(ask({ path: 'notes.txt' }), cwd)).toBe(false);
  });

  it('is false for text that is not a read', () => {
    expect(asksToReadSensitiveFile('not json', cwd)).toBe(false);
    expect(asksToReadSensitiveFile(undefined, cwd)).toBe(false);
    expect(asksToReadSensitiveFile(JSON.stringify({ tool: 'listFilesTopLevel', path: 'secrets' }), cwd)).toBe(false);
  });
});
