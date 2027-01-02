import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'fs';
import { execFileSync } from 'child_process';
import { createHash } from 'crypto';
import { tmpdir } from 'os';
import { join, relative } from 'path';
import {
  LEGACY_MIGRATION_MARKER_FILE,
  PREVIOUS_MIGRATION_MARKER_FILE,
  earlierConfigDir,
  holdsAppConfig,
  migrateLegacyConfigDir,
  rewriteLegacyConfigPaths,
  rewriteLegacyEnvReferences,
} from '../legacy-config-migration.ts';

/** Map of relative path -> sha256 for every file and symlink under `dir`. */
function snapshotTree(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (current: string) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = join(current, entry.name);
      const rel = relative(dir, full);
      if (entry.isDirectory()) {
        out[rel + '/'] = 'dir';
        walk(full);
      } else if (entry.isSymbolicLink()) {
        out[rel] = 'symlink:' + readlinkSync(full);
      } else {
        out[rel] = createHash('sha256').update(readFileSync(full)).digest('hex');
      }
    }
  };
  walk(dir);
  return out;
}

function write(path: string, content: string | Buffer): void {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, content);
}

describe('rewriteLegacyConfigPaths', () => {
  const legacy = '/Users/alice/.craft-agent';
  const target = '/Users/alice/.nexgile';

  it('rewrites absolute and home-relative paths', () => {
    expect(rewriteLegacyConfigPaths('{"rootPath":"~/.craft-agent/workspaces/a"}', legacy, target)).toBe(
      '{"rootPath":"~/.nexgile/workspaces/a"}',
    );
    expect(rewriteLegacyConfigPaths('/Users/alice/.craft-agent/sessions/x', legacy, target)).toBe(
      '/Users/alice/.nexgile/sessions/x',
    );
    expect(rewriteLegacyConfigPaths('cd $HOME/.craft-agent && ls ${HOME}/.craft-agent/docs', legacy, target)).toBe(
      'cd $HOME/.nexgile && ls ${HOME}/.nexgile/docs',
    );
    expect(rewriteLegacyConfigPaths('"/Users/alice/.craft-agent"', legacy, target)).toBe('"/Users/alice/.nexgile"');
  });

  it('leaves similarly named directories alone', () => {
    const text = '~/.craft-agent-1/config.json /Users/alice/.craft-agents /Users/bob/.craft-agentx';
    expect(rewriteLegacyConfigPaths(text, legacy, target)).toBe(text);
  });

  it('rewrites JSON-escaped Windows paths', () => {
    const winLegacy = 'C:\\Users\\alice\\.craft-agent';
    const winTarget = 'C:\\Users\\alice\\.nexgile';
    const json = JSON.stringify({ storedPath: 'C:\\Users\\alice\\.craft-agent\\sessions\\s1\\a.png' });
    const rewritten = rewriteLegacyConfigPaths(json, winLegacy, winTarget);
    expect(JSON.parse(rewritten).storedPath).toBe('C:\\Users\\alice\\.nexgile\\sessions\\s1\\a.png');
  });

  it('handles home directories containing regex characters', () => {
    const odd = '/home/a+b (c)/.craft-agent';
    expect(rewriteLegacyConfigPaths(`${odd}/x`, odd, '/home/a+b (c)/.nexgile')).toBe('/home/a+b (c)/.nexgile/x');
  });

  it("rewrites the previous default ~/.nexgile, never a folder's own .nexgile or a similar name", () => {
    const previous = '/Users/alice/.nexgile';
    const next = '/Users/alice/.nexgile-opencode';
    expect(rewriteLegacyConfigPaths('{"rootPath":"~/.nexgile/workspaces/w1/.nexgile"}', previous, next)).toBe(
      '{"rootPath":"~/.nexgile-opencode/workspaces/w1/.nexgile"}',
    );
    expect(rewriteLegacyConfigPaths('/Users/alice/.nexgile/docs/skills.md', previous, next)).toBe(
      '/Users/alice/.nexgile-opencode/docs/skills.md',
    );
    const untouched = '~/code/app/.nexgile/rules /Users/alice/code/.nexgile ~/.nexgile-code/x /Users/alice/.nexgile-opencode/y';
    expect(rewriteLegacyConfigPaths(untouched, previous, next)).toBe(untouched);
    const winJson = JSON.stringify({ p: 'C:\\Users\\alice\\.nexgile\\workspaces\\w1', q: '~\\.nexgile\\themes' });
    expect(JSON.parse(rewriteLegacyConfigPaths(winJson, 'C:\\Users\\alice\\.nexgile', 'C:\\Users\\alice\\.nexgile-opencode'))).toEqual({
      p: 'C:\\Users\\alice\\.nexgile-opencode\\workspaces\\w1',
      q: '~\\.nexgile-opencode\\themes',
    });
  });
});

describe('rewriteLegacyEnvReferences', () => {
  it('rewrites $VAR, ${VAR} and %VAR% references', () => {
    expect(rewriteLegacyEnvReferences('echo $CRAFT_EVENT ${CRAFT_WH_URL} %CRAFT_LABEL%')).toBe(
      'echo $NEXGILE_EVENT ${NEXGILE_WH_URL} %NEXGILE_LABEL%',
    );
  });

  it('does not touch bare words', () => {
    expect(rewriteLegacyEnvReferences('MY_CRAFT_THING CRAFT_EVENT')).toBe('MY_CRAFT_THING CRAFT_EVENT');
  });
});

describe('migrateLegacyConfigDir', () => {
  let home: string;
  let legacy: string;
  let target: string;
  const env = {} as NodeJS.ProcessEnv;
  const credentialBytes = Buffer.from([0x43, 0x52, 0x41, 0x46, 0x54, 0x30, 0x31, 0x00, 0xff, 0xfe, 0x00, 0x10, 0x80]);

  function seedLegacy(): void {
    write(
      join(legacy, 'config.json'),
      JSON.stringify({ workspaces: [{ id: 'w1', name: 'Mine', rootPath: '~/.craft-agent/workspaces/w1' }] }, null, 2),
    );
    write(join(legacy, 'credentials.enc'), credentialBytes);
    write(join(legacy, 'preferences.json'), '{"name":"Alice"}');
    write(
      join(legacy, 'workspaces', 'w1', 'sessions', '260101-a', 'session.jsonl'),
      JSON.stringify({ id: '260101-a', workspaceRootPath: '~/.craft-agent/workspaces/w1' }) +
        '\n' +
        JSON.stringify({ type: 'user', content: `see ${join(legacy, 'docs', 'sources.md')}` }) +
        '\n',
    );
    write(join(legacy, 'workspaces', 'w1', 'sessions', '260101-a', 'attachments', 'img.png'), credentialBytes);
    write(join(legacy, 'workspaces', 'w1', 'sources', 'linear', 'config.json'), '{"slug":"linear"}');
    write(join(legacy, 'workspaces', 'w1', 'skills', 'commit', 'SKILL.md'), '---\nname: commit\n---\nBody $CRAFT_EVENT\n');
    write(
      join(legacy, 'workspaces', 'w1', 'automations.json'),
      JSON.stringify({
        automations: {
          LabelAdd: [{ actions: [{ type: 'command', command: 'echo $CRAFT_LABEL' }, { type: 'webhook', url: '${CRAFT_WH_URL}' }] }],
        },
      }),
    );
    write(join(legacy, 'workspaces', 'w1', 'projects', 'p1', 'config.json'), '{"workingDirectory":"~/code/p1"}');
    write(join(legacy, 'workspaces', 'w1', 'notes.txt'), 'no legacy references here');
    symlinkSync('sources', join(legacy, 'workspaces', 'w1', 'sources-link'));
  }

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'nexgile-migration-'));
    legacy = join(home, '.craft-agent');
    target = join(home, '.nexgile-opencode');
  });

  afterEach(() => {
    rmSync(home, { recursive: true, force: true });
  });

  it('copies every data category, rewrites paths, and leaves the legacy dir untouched', () => {
    seedLegacy();
    const before = snapshotTree(legacy);

    const result = migrateLegacyConfigDir({ env, home });

    expect(result.status).toBe('migrated');
    expect(result.from).toBe(legacy);
    expect(result.to).toBe(target);
    expect(snapshotTree(legacy)).toEqual(before);

    // Same set of entries (plus the marker file).
    const after = snapshotTree(target);
    expect(Object.keys(after).sort()).toEqual([...Object.keys(before), LEGACY_MIGRATION_MARKER_FILE].sort());

    // Binary files byte-identical.
    expect(readFileSync(join(target, 'credentials.enc')).equals(credentialBytes)).toBe(true);
    expect(after['workspaces/w1/sessions/260101-a/attachments/img.png']).toBe(
      before['workspaces/w1/sessions/260101-a/attachments/img.png'],
    );

    // Untouched text files byte-identical.
    for (const rel of ['preferences.json', 'workspaces/w1/notes.txt', 'workspaces/w1/sources/linear/config.json', 'workspaces/w1/projects/p1/config.json']) {
      expect(after[rel]).toBe(before[rel]);
    }

    // Paths now point at the new directory.
    const config = JSON.parse(readFileSync(join(target, 'config.json'), 'utf-8'));
    expect(config.workspaces[0].rootPath).toBe('~/.nexgile-opencode/workspaces/w1');
    const [header, message] = readFileSync(join(target, 'workspaces/w1/sessions/260101-a/session.jsonl'), 'utf-8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    expect(header.workspaceRootPath).toBe('~/.nexgile-opencode/workspaces/w1');
    expect(message.content).toBe(`see ${join(target, 'docs', 'sources.md')}`);

    // Automation variables renamed in automations.json only.
    const automations = readFileSync(join(target, 'workspaces/w1/automations.json'), 'utf-8');
    expect(automations).toContain('echo $NEXGILE_LABEL');
    expect(automations).toContain('${NEXGILE_WH_URL}');
    expect(automations).not.toContain('CRAFT_');
    expect(after['workspaces/w1/skills/commit/SKILL.md']).toBe(before['workspaces/w1/skills/commit/SKILL.md']);

    // Symlinks copied as symlinks.
    expect(lstatSync(join(target, 'workspaces/w1/sources-link')).isSymbolicLink()).toBe(true);
    expect(readlinkSync(join(target, 'workspaces/w1/sources-link'))).toBe('sources');

    // Marker records what happened; no staging directory left behind.
    const marker = JSON.parse(readFileSync(join(target, LEGACY_MIGRATION_MARKER_FILE), 'utf-8'));
    expect(marker.from).toBe(legacy);
    expect(marker.filesRewritten).toBe(3);
    expect(result.filesRewritten).toBe(3);
    expect(readdirSync(home).sort()).toEqual(['.craft-agent', '.nexgile-opencode']);
  });

  it('runs only once', () => {
    seedLegacy();
    expect(migrateLegacyConfigDir({ env, home }).status).toBe('migrated');
    writeFileSync(join(legacy, 'preferences.json'), '{"name":"Changed later"}');

    const second = migrateLegacyConfigDir({ env, home });
    expect(second).toMatchObject({ status: 'skipped', reason: 'already-migrated' });
    expect(readFileSync(join(target, 'preferences.json'), 'utf-8')).toBe('{"name":"Alice"}');
  });

  it('skips when there is no legacy directory', () => {
    expect(migrateLegacyConfigDir({ env, home })).toMatchObject({ status: 'skipped', reason: 'no-legacy-dir' });
    expect(existsSync(target)).toBe(false);
  });

  it('skips when the config dir is overridden', () => {
    seedLegacy();
    const custom = join(home, 'custom-dir');
    const result = migrateLegacyConfigDir({ env: { NEXGILE_CONFIG_DIR: custom }, home });
    expect(result).toMatchObject({ status: 'skipped', reason: 'config-dir-overridden', to: custom });
    expect(existsSync(custom)).toBe(false);
    expect(existsSync(target)).toBe(false);
  });

  it('never overwrites a new directory that is already in use', () => {
    seedLegacy();
    write(join(target, 'config.json'), '{"workspaces":[]}');
    expect(migrateLegacyConfigDir({ env, home })).toMatchObject({ status: 'skipped', reason: 'target-has-data' });
    expect(readFileSync(join(target, 'config.json'), 'utf-8')).toBe('{"workspaces":[]}');
    expect(existsSync(join(target, 'credentials.enc'))).toBe(false);
  });

  it('merges into a pre-created new directory without overwriting its files', () => {
    seedLegacy();
    write(join(target, 'logs', 'main.log'), 'early log line');
    write(join(target, 'preferences.json'), '{"name":"Already here"}');

    const result = migrateLegacyConfigDir({ env, home });

    expect(result.status).toBe('migrated');
    expect(readFileSync(join(target, 'logs', 'main.log'), 'utf-8')).toBe('early log line');
    expect(readFileSync(join(target, 'preferences.json'), 'utf-8')).toBe('{"name":"Already here"}');
    expect(JSON.parse(readFileSync(join(target, 'config.json'), 'utf-8')).workspaces[0].rootPath).toBe(
      '~/.nexgile-opencode/workspaces/w1',
    );
    expect(readFileSync(join(target, 'credentials.enc')).equals(credentialBytes)).toBe(true);
    expect(readdirSync(home).sort()).toEqual(['.craft-agent', '.nexgile-opencode']);
  });

  it('skips when the new directory is the legacy directory (symlinked)', () => {
    seedLegacy();
    symlinkSync(legacy, target);
    expect(migrateLegacyConfigDir({ env, home })).toMatchObject({ status: 'skipped', reason: 'same-directory' });
    expect(statSync(target).isDirectory()).toBe(true);
  });

  /** Nobody can open what stands in `closed`, as with a file of somebody else or one that another program holds. */
  const closedTo = (...closed: string[]) => (path: string) => {
    if (closed.some((place) => path === join(legacy, place))) throw Object.assign(new Error(`EACCES: permission denied, open '${path}'`), { code: 'EACCES' });
  };

  it('copies all the rest when something cannot be read, and names it', () => {
    seedLegacy();
    const closed = [join('workspaces', 'w1', 'sources'), join('workspaces', 'w1', 'notes.txt')];

    const result = migrateLegacyConfigDir({ env, home, tryToRead: closedTo(...closed) });

    expect(result.status).toBe('migrated');
    expect(result.leftBehind?.sort()).toEqual([...closed].sort());
    for (const place of closed) expect(existsSync(join(target, place))).toBe(false);
    expect(existsSync(join(target, 'workspaces', 'w1', 'sessions', '260101-a', 'session.jsonl'))).toBe(true);
    expect(JSON.parse(readFileSync(join(target, LEGACY_MIGRATION_MARKER_FILE), 'utf-8')).leftBehind).toEqual(result.leftBehind);
  });

  // Root opens every file
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('copies all the rest when the rights say no, and writes into folders that may not be written', () => {
    seedLegacy();
    const folder = join(legacy, 'workspaces', 'w1');
    write(join(folder, 'kept', 'note.json'), '{"at":"~/.craft-agent/workspaces/w1"}');
    write(join(folder, 'listed', 'a.txt'), 'a');
    chmodSync(join(folder, 'kept'), 0o500);
    chmodSync(join(folder, 'notes.txt'), 0o000);
    chmodSync(join(folder, 'sources'), 0o000);
    chmodSync(join(folder, 'listed'), 0o600);
    try {
      const result = migrateLegacyConfigDir({ env, home });
      expect(result.leftBehind?.sort()).toEqual(['listed/a.txt', 'notes.txt', 'sources'].map((place) => join('workspaces', 'w1', place)));
      expect(readFileSync(join(target, 'workspaces', 'w1', 'kept', 'note.json'), 'utf-8')).toBe('{"at":"~/.nexgile-opencode/workspaces/w1"}');
    } finally {
      for (const root of [legacy, target]) for (const name of ['kept', 'sources', 'listed']) if (existsSync(join(root, 'workspaces', 'w1', name))) chmodSync(join(root, 'workspaces', 'w1', name), 0o700);
    }
  });

  it('fails as a whole without the list of the workspaces, and leaves nothing that would count as used', () => {
    seedLegacy();
    const result = migrateLegacyConfigDir({ env, home, tryToRead: closedTo('config.json') });
    expect(result).toMatchObject({ status: 'failed', from: legacy, error: expect.stringContaining('config.json') });
    expect(readdirSync(home)).toEqual(['.craft-agent']);
    expect(migrateLegacyConfigDir({ env, home }).status).toBe('migrated');
  });

  it('takes away what a copy left that was cut off, and nothing of a program that runs', () => {
    seedLegacy();
    const ended = Bun.spawnSync([process.execPath, '-e', '']).pid;
    for (const name of [`.nexgile-opencode.migrating-${ended}-1`, `.nexgile-opencode.migrating-${process.pid}-1`, `.nexgile-opencode.migrating-${process.ppid}-1`, '.nexgile-opencode.migrating-mine', '.nexgile-opencode-1']) {
      write(join(home, name, 'workspaces', 'a.txt'), 'a');
    }
    expect(migrateLegacyConfigDir({ env, home }).status).toBe('migrated');
    expect(readdirSync(home).sort()).toEqual(['.craft-agent', '.nexgile-opencode', '.nexgile-opencode-1', '.nexgile-opencode.migrating-mine', `.nexgile-opencode.migrating-${process.ppid}-1`].sort());
  });

  it('says beforehand which directory it would copy', () => {
    expect(earlierConfigDir({ env, home })).toBeNull();
    seedLegacy();
    expect(earlierConfigDir({ env, home })).toBe(legacy);
    expect(earlierConfigDir({ env: { NEXGILE_CONFIG_DIR: join(home, 'custom') }, home })).toBeNull();
    migrateLegacyConfigDir({ env, home });
    expect(earlierConfigDir({ env, home })).toBeNull();
  });
});

describe('migrateLegacyConfigDir from the previous default ~/.nexgile', () => {
  let home: string;
  let previous: string;
  let legacy: string;
  let target: string;
  const env = {} as NodeJS.ProcessEnv;

  /** The app's own state, as a build with the default ~/.nexgile left it. */
  function seedPrevious(): void {
    write(
      join(previous, 'config.json'),
      JSON.stringify(
        {
          workspaces: [
            { id: 'w1', name: 'Mine', rootPath: '~/.nexgile/workspaces/w1/.nexgile' },
            { id: 'w2', name: 'Folder', rootPath: '~/code/app/.nexgile' },
          ],
        },
        null,
        2,
      ),
    );
    write(join(previous, 'credentials.enc'), Buffer.from([0x01, 0x02, 0xff]));
    write(
      join(previous, 'workspaces', 'w1', '.nexgile', 'sessions', '261101-a', 'session.jsonl'),
      JSON.stringify({ id: '261101-a', sdkCwd: join(previous, 'workspaces', 'w1', '.nexgile', 'sessions', '261101-a') }) + '\n',
    );
    write(join(previous, '.server.lock'), '{"pid":1}');
  }

  /** What the Nexgile Code editor extension keeps in ~/.nexgile: no config.json with workspaces. */
  function seedExtensionOnly(): void {
    write(join(previous, 'license.json'), '{"key":"x"}');
    write(join(previous, 'skills', 'review', 'SKILL.md'), '---\nname: review\n---\n');
  }

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'nexgile-previous-'));
    previous = join(home, '.nexgile');
    legacy = join(home, '.craft-agent');
    target = join(home, '.nexgile-opencode');
  });

  afterEach(() => {
    rmSync(home, { recursive: true, force: true });
  });

  it("copies the app's state from ~/.nexgile, rewrites its paths and leaves ~/.nexgile untouched", () => {
    seedPrevious();
    const before = snapshotTree(previous);

    const result = migrateLegacyConfigDir({ env, home });

    expect(result).toMatchObject({ status: 'migrated', from: previous, to: target, filesRewritten: 2, worktreesRepaired: 0 });
    expect(snapshotTree(previous)).toEqual(before);
    const config = JSON.parse(readFileSync(join(target, 'config.json'), 'utf-8'));
    expect(config.workspaces.map((w: { rootPath: string }) => w.rootPath)).toEqual([
      '~/.nexgile-opencode/workspaces/w1/.nexgile',
      '~/code/app/.nexgile',
    ]);
    const header = JSON.parse(
      readFileSync(join(target, 'workspaces', 'w1', '.nexgile', 'sessions', '261101-a', 'session.jsonl'), 'utf-8').trim(),
    );
    expect(header.sdkCwd).toBe(join(target, 'workspaces', 'w1', '.nexgile', 'sessions', '261101-a'));
    expect(readFileSync(join(target, 'credentials.enc')).equals(Buffer.from([0x01, 0x02, 0xff]))).toBe(true);
    expect(existsSync(join(target, '.server.lock'))).toBe(false);
    expect(JSON.parse(readFileSync(join(target, PREVIOUS_MIGRATION_MARKER_FILE), 'utf-8')).from).toBe(previous);
    expect(migrateLegacyConfigDir({ env, home })).toMatchObject({ status: 'skipped', reason: 'already-migrated' });
  });

  it('prefers ~/.nexgile over ~/.craft-agent when both hold the app', () => {
    seedPrevious();
    write(join(legacy, 'config.json'), JSON.stringify({ workspaces: [{ id: 'old', rootPath: '~/.craft-agent/workspaces/old' }] }));

    expect(migrateLegacyConfigDir({ env, home })).toMatchObject({ status: 'migrated', from: previous });
    expect(JSON.parse(readFileSync(join(target, 'config.json'), 'utf-8')).workspaces[0].id).toBe('w1');
  });

  it("leaves a ~/.nexgile that holds only another tool's files alone", () => {
    seedExtensionOnly();
    expect(holdsAppConfig(previous)).toBe(false);

    expect(migrateLegacyConfigDir({ env, home })).toMatchObject({ status: 'skipped', reason: 'not-app-data' });
    expect(existsSync(target)).toBe(false);
  });

  it("copies ~/.craft-agent when ~/.nexgile is another tool's", () => {
    seedExtensionOnly();
    write(join(legacy, 'config.json'), JSON.stringify({ workspaces: [{ id: 'old', rootPath: '~/.craft-agent/workspaces/old' }] }));

    expect(migrateLegacyConfigDir({ env, home })).toMatchObject({ status: 'migrated', from: legacy });
    expect(JSON.parse(readFileSync(join(target, 'config.json'), 'utf-8')).workspaces[0].rootPath).toBe(
      '~/.nexgile-opencode/workspaces/old',
    );
    expect(existsSync(join(target, 'license.json'))).toBe(false);
    expect(existsSync(join(target, LEGACY_MIGRATION_MARKER_FILE))).toBe(true);
  });

  it("points a copied thread worktree's repository at the copy", () => {
    seedPrevious();
    const repo = join(home, 'repo');
    const git = (cwd: string, ...args: string[]) =>
      execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=T', ...args], { cwd, encoding: 'utf-8' });
    mkdirSync(repo);
    git(repo, 'init', '-q');
    writeFileSync(join(repo, 'a.txt'), 'a');
    git(repo, 'add', 'a.txt');
    git(repo, 'commit', '-q', '-m', 'a');
    const oldWorktree = join(previous, 'worktrees', 'thread-repo-01234567');
    git(repo, 'worktree', 'add', '-q', '-b', 'nexgile/thread-x', oldWorktree);

    const result = migrateLegacyConfigDir({ env, home });

    expect(result).toMatchObject({ status: 'migrated', worktreesRepaired: 1 });
    const listed = git(repo, 'worktree', 'list', '--porcelain')
      .split('\n')
      .filter((line) => line.startsWith('worktree '))
      .map((line) => line.slice('worktree '.length).replaceAll('\\', '/'));
    // Compared by the end: on Windows git may spell the temp folder in its long or short form.
    expect(listed.some((path) => path.endsWith('/.nexgile-opencode/worktrees/thread-repo-01234567'))).toBe(true);
    expect(listed.some((path) => path.endsWith('/.nexgile/worktrees/thread-repo-01234567'))).toBe(false);
    const newWorktree = join(target, 'worktrees', 'thread-repo-01234567');
    expect(git(newWorktree, 'rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe('nexgile/thread-x');
  });
});

describe('migrateLegacyConfigDir end-to-end with the real storage code', () => {
  let home: string;

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'nexgile-migration-e2e-'));
  });

  afterEach(() => {
    rmSync(home, { recursive: true, force: true });
  });

  function run(mode: 'seed' | 'verify', extraEnv: Record<string, string>) {
    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(process.env)) {
      if (value !== undefined && !key.startsWith('NEXGILE_')) env[key] = value;
    }
    Object.assign(env, { HOME: home, USERPROFILE: home }, extraEnv);
    const proc = Bun.spawnSync(['bun', join(import.meta.dir, 'fixtures', 'legacy-migration-e2e.ts'), mode], {
      env,
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const stdout = proc.stdout.toString();
    if (proc.exitCode !== 0) {
      throw new Error(`${mode} failed (${proc.exitCode}): ${proc.stderr.toString()}\n${stdout}`);
    }
    const lastLine = stdout.trim().split('\n').filter((line) => line.startsWith('{')).pop();
    return JSON.parse(lastLine ?? 'null');
  }

  it('workspaces, sessions and credentials written under ~/.craft-agent are readable from ~/.nexgile-opencode', () => {
    const legacy = join(home, '.craft-agent');
    const seeded = run('seed', { NEXGILE_CONFIG_DIR: legacy });
    expect(seeded.configDir).toBe(legacy);
    expect(seeded.workspaceRootPath).toBe(join(legacy, 'workspaces', 'e2e-ws', '.nexgile'));
    // Stored home-relative; toPortablePath keeps the native separators after `~/` (`\` on Windows)
    expect(JSON.parse(readFileSync(join(legacy, 'config.json'), 'utf-8')).workspaces[0].rootPath.replaceAll('\\', '/')).toBe(
      '~/.craft-agent/workspaces/e2e-ws/.nexgile',
    );
    const legacyBefore = snapshotTree(legacy);

    const verified = run('verify', {});

    expect(verified.configDir).toBe(join(home, '.nexgile-opencode'));
    expect(verified.migration.status).toBe('migrated');
    expect(verified.workspaceRootPath).toBe(join(home, '.nexgile-opencode', 'workspaces', 'e2e-ws', '.nexgile'));
    expect(verified.sessionIds).toEqual([seeded.sessionId]);
    expect(verified.credentialValue).toBe('sk-e2e-secret');
    expect(snapshotTree(legacy)).toEqual(legacyBefore);
  }, 60_000);
});
