import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ENGINE_FOLDER_REFUSAL, engineFolderRefusal } from '../engine-folder-guard.ts';

describe('the folder of the running engine is closed to the agent (CLI-1)', () => {
  let root = '';
  let env: NodeJS.ProcessEnv = {};
  const asked = (tool: string, input: Record<string, unknown>, cwd = join(root, 'project')) => engineFolderRefusal(tool, input, cwd, env);

  beforeAll(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'engine-guard-')));
    mkdirSync(join(root, 'config', '.nexgile-engine'), { recursive: true });
    mkdirSync(join(root, 'project'));
    symlinkSync(join(root, 'config', '.nexgile-engine'), join(root, 'project', 'link'));
    symlinkSync(join(root, 'config'), join(root, 'project', 'config-link'));
    env = { HOME: root, NEXGILE_CONFIG_DIR: join(root, 'config') };
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it.each([
    ['its file', 'Read', () => ({ file_path: join(root, 'config/.nexgile-engine/here.json') })],
    ['the folder itself', 'Glob', () => ({ path: join(root, 'config/.nexgile-engine'), pattern: '*' })],
    ['a way through a link of the project', 'Read', () => ({ file_path: 'link/here.json' })],
    ['a way through a link to the config folder', 'Edit', () => ({ file_path: 'config-link/.nexgile-engine/here.json' })],
    ['a way with dots', 'Write', () => ({ file_path: '../project/../config/.nexgile-engine/here.json' })],
    ['a way from the home folder', 'Read', () => ({ file_path: '~/config/.nexgile-engine/here.json' })],
    ['a new file in it', 'Write', () => ({ file_path: join(root, 'config/.nexgile-engine/new.json') })],
    ['a pattern that goes into it', 'Glob', () => ({ path: join(root, 'config'), pattern: '.nexgile-engine/*.json' })],
    ['a command that names it', 'Bash', () => ({ command: 'cd ~/config && cat .nexgile-engine/here.json' })],
  ])('refuses %s', (_name, tool, input) => {
    expect(asked(tool, input())).toBe(ENGINE_FOLDER_REFUSAL);
  });

  it.each([
    ['a file beside it', 'Read', () => ({ file_path: join(root, 'config/config.json') })],
    ['a name that only begins the same', 'Read', () => ({ file_path: join(root, 'config/.nexgile-engine-notes.md') })],
    ['a folder of that name in a project', 'Read', () => ({ file_path: join(root, 'project/.nexgile-engine/notes.md') })],
    ['a usual command', 'Bash', () => ({ command: 'npm test' })],
    ['an empty path', 'Read', () => ({ file_path: ' ' })],
    ['a path that is no text', 'Read', () => ({ file_path: 5 })],
  ])('leaves %s to the rules', (_name, tool, input) => {
    expect(asked(tool, input())).toBeNull();
  });
});
