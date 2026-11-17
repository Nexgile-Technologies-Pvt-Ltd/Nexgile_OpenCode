import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import {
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
import { createHash } from 'crypto';
import { tmpdir } from 'os';
import { join, relative } from 'path';
import {
  LEGACY_MIGRATION_MARKER_FILE,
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
    target = join(home, '.nexgile');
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
    expect(config.workspaces[0].rootPath).toBe('~/.nexgile/workspaces/w1');
    const [header, message] = readFileSync(join(target, 'workspaces/w1/sessions/260101-a/session.jsonl'), 'utf-8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    expect(header.workspaceRootPath).toBe('~/.nexgile/workspaces/w1');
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
    expect(readdirSync(home).sort()).toEqual(['.craft-agent', '.nexgile']);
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
      '~/.nexgile/workspaces/w1',
    );
    expect(readFileSync(join(target, 'credentials.enc')).equals(credentialBytes)).toBe(true);
    expect(readdirSync(home).sort()).toEqual(['.craft-agent', '.nexgile']);
  });

  it('skips when the new directory is the legacy directory (symlinked)', () => {
    seedLegacy();
    symlinkSync(legacy, target);
    expect(migrateLegacyConfigDir({ env, home })).toMatchObject({ status: 'skipped', reason: 'same-directory' });
    expect(statSync(target).isDirectory()).toBe(true);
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

  it('workspaces, sessions and credentials written under ~/.craft-agent are readable from ~/.nexgile', () => {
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

    expect(verified.configDir).toBe(join(home, '.nexgile'));
    expect(verified.migration.status).toBe('migrated');
    expect(verified.workspaceRootPath).toBe(join(home, '.nexgile', 'workspaces', 'e2e-ws', '.nexgile'));
    expect(verified.sessionIds).toEqual([seeded.sessionId]);
    expect(verified.credentialValue).toBe('sk-e2e-secret');
    expect(snapshotTree(legacy)).toEqual(legacyBefore);
  }, 60_000);
});
