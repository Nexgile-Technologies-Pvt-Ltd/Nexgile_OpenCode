/** `~` in the paths the agent gives a file tool. */
import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { expandToolPaths } from '../pre-tool-use.ts';

const before = process.env.NEXGILE_CONFIG_DIR;
afterEach(() => {
  if (before === undefined) delete process.env.NEXGILE_CONFIG_DIR;
  else process.env.NEXGILE_CONFIG_DIR = before;
});

describe('expandToolPaths', () => {
  // Found on the desktop: "Read ~/.nexgile-opencode/docs/automations.md" failed, and the agent searched the whole disk for it
  it("finds the app's docs where the app keeps its state", () => {
    process.env.NEXGILE_CONFIG_DIR = join('/srv', 'nexgile');
    expect(expandToolPaths('Read', { file_path: '~/.nexgile-opencode/docs/automations.md' }).input).toEqual({ file_path: join('/srv', 'nexgile', 'docs', 'automations.md') });
    expect(expandToolPaths('Grep', { path: '~/.nexgile-opencode/docs', pattern: 'cron' }).input).toEqual({ path: join('/srv', 'nexgile', 'docs'), pattern: 'cron' });
    // Only the docs: everything else means the home folder, also a folder that begins with the same letters
    expect(expandToolPaths('Read', { file_path: '~/.nexgile-opencode/docs-old/a.md' }).input).toEqual({ file_path: join(homedir(), '.nexgile-opencode', 'docs-old', 'a.md') });
    expect(expandToolPaths('Read', { file_path: '~/notes.md' }).input).toEqual({ file_path: join(homedir(), 'notes.md') });
  });

  it('means the home folder where nothing else is set', () => {
    delete process.env.NEXGILE_CONFIG_DIR;
    expect(expandToolPaths('Read', { file_path: '~/.nexgile-opencode/docs/automations.md' }).input).toEqual({ file_path: join(homedir(), '.nexgile-opencode', 'docs', 'automations.md') });
  });

  // Found in a cloud workspace: the model wrote `~` out as /data/config and as /root, and searched the disk for its guide
  it("finds the app's docs under a home folder that the model made up, for reading only", () => {
    const config = mkdtempSync(join(tmpdir(), 'app-docs-'));
    try {
      mkdirSync(join(config, 'docs', 'artifact-types'), { recursive: true });
      writeFileSync(join(config, 'docs', 'sources.md'), '# Sources');
      writeFileSync(join(config, 'credentials.enc'), 'x');
      process.env.NEXGILE_CONFIG_DIR = config;
      const read = (file_path: string) => expandToolPaths('Read', { file_path }).input.file_path;
      expect(read('/no-such-home/.nexgile-opencode/docs/sources.md')).toBe(join(config, 'docs', 'sources.md'));
      expect(read(`${config}/.nexgile-opencode/docs/sources.md`)).toBe(join(config, 'docs', 'sources.md'));
      expect(expandToolPaths('Glob', { path: '/no-such-home/.nexgile-opencode/docs', pattern: '*.md' })).toEqual({ modified: true, input: { path: join(config, 'docs'), pattern: '*.md' } });
      // A guide that does not exist, a way out of the docs, another folder: as written
      for (const other of ['/no-such-home/.nexgile-opencode/docs/nothing.md', '/no-such-home/.nexgile-opencode/docs/../credentials.enc', '/no-such-home/.nexgile-opencode/docs-old/sources.md', '/no-such-home/.nexgile-opencode/credentials.enc']) expect(read(other)).toBe(other);
      expect(expandToolPaths('Write', { file_path: '/no-such-home/.nexgile-opencode/docs/sources.md' }).modified).toBe(false);
      // A file that is there is meant
      const own = join(config, 'home', '.nexgile-opencode', 'docs');
      mkdirSync(own, { recursive: true });
      writeFileSync(join(own, 'sources.md'), 'of somebody else');
      expect(read(join(own, 'sources.md'))).toBe(join(own, 'sources.md'));
    } finally {
      rmSync(config, { recursive: true, force: true });
    }
  });
});
