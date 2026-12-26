/** `~` in the paths the agent gives a file tool. */
import { afterEach, describe, expect, it } from 'bun:test';
import { homedir } from 'node:os';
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
});
