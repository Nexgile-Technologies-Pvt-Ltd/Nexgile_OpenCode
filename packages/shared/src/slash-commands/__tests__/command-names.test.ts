/**
 * Settings → Slash Commands (MSH-11): names a new command file cannot take, the file it writes,
 * deleting one, and why a file is not used.
 */
import { afterEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  BUILT_IN_PROMPT_COMMANDS,
  EDITOR_SLASH_COMMANDS,
  buildCommandFileTemplate,
  commandFileName,
  normalizeCommandNameInput,
  reservedCommandName,
  validateNewCommandName,
} from '../command-names.ts';
import { createCommandFile, deleteCommandFile, discoverCommandFiles, findCommandFile } from '../commands.ts';
import { readPluginMarkdownFile } from '../../plugins/manifest.ts';
import { listSlashInvocations } from '../../plugins/invocations.ts';

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'cmd-names-'));
  dirs.push(dir);
  return dir;
}
function write(path: string, content: string): void {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, content);
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('reserved names (the Coding Agent reservedCommandName)', () => {
  it('refuses the app\'s own commands in either folder', () => {
    for (const name of ['btw', 'context', 'compact', 'memory', 'goal', 'import', 'spec', 'migrate-to-skills']) {
      expect(EDITOR_SLASH_COMMANDS).toContain(name);
      expect(reservedCommandName(name, 'project')).toBe('editor');
      expect(reservedCommandName(name, 'global')).toBe('editor');
    }
    // OpenCode's own built-ins (➕) are never replaced either
    expect(reservedCommandName('schedule', 'global')).toBe('editor');
    expect(reservedCommandName('/Workflow-Run', 'project')).toBe('editor');
    // /computer-use turns computer use on for the chat: no file replaces it, not even a global one
    expect(reservedCommandName('computer-use', 'global')).toBe('editor');
    expect(reservedCommandName('computer-use', 'project')).toBe('editor');
  });

  it('a folder file cannot replace a prompt command; a global one can (except /computer-use)', () => {
    expect(BUILT_IN_PROMPT_COMMANDS).toContain('batch');
    for (const name of BUILT_IN_PROMPT_COMMANDS.filter(name => name !== 'computer-use')) {
      expect(reservedCommandName(name, 'project')).toBe('built-in');
      expect(reservedCommandName(name, 'global')).toBeUndefined();
    }
    expect(reservedCommandName('deploy', 'project')).toBeUndefined();
  });
});

describe('validateNewCommandName (CreateSlashCommandDialog)', () => {
  it('checks required, length and characters', () => {
    expect(validateNewCommandName('', 'project')).toEqual({ code: 'required' });
    expect(validateNewCommandName('a'.repeat(65), 'project')).toEqual({ code: 'tooLong' });
    expect(validateNewCommandName('bad name', 'project')).toEqual({ code: 'invalid' });
    expect(validateNewCommandName('--', 'project')).toEqual({ code: 'invalid' });
    expect(validateNewCommandName('deploy-notes', 'project')).toBeNull();
  });

  it('refuses EDITOR_SLASH_COMMANDS with the reason, and built-ins in a folder', () => {
    expect(validateNewCommandName('btw', 'global')).toEqual({ code: 'reserved', name: 'btw' });
    expect(validateNewCommandName('goal', 'project')).toEqual({ code: 'reserved', name: 'goal' });
    expect(validateNewCommandName('review', 'project')).toEqual({ code: 'builtIn', name: 'review' });
    expect(validateNewCommandName('review', 'global')).toBeNull();
    // Dashes at the ends go, as in the file's name
    expect(validateNewCommandName('-btw-', 'project')).toEqual({ code: 'reserved', name: 'btw' });
    // A repository that holds con.md cannot be checked out on Windows
    for (const name of ['con', 'NUL', 'com1']) expect(validateNewCommandName(name, 'project')).toEqual({ code: 'device', name: name.toLowerCase() });
    expect(validateNewCommandName('console', 'project')).toBeNull();
    // An agent answers /name before a command does
    expect(validateNewCommandName('night-report', 'global', [], ['night-report'])).toEqual({ code: 'agent', name: 'night-report' });
  });

  it('refuses a name a .nexgile file in the chosen folder has, not another tool\'s file', () => {
    const existing = [
      { name: 'deploy', scope: 'project' as const, origin: 'nexgile' },
      { name: 'explain', scope: 'project' as const, origin: 'claude' },
    ];
    expect(validateNewCommandName('deploy', 'project', existing)).toEqual({ code: 'exists', name: 'deploy' });
    expect(validateNewCommandName('deploy', 'global', existing)).toBeNull();
    expect(validateNewCommandName('explain', 'project', existing)).toBeNull();
  });

  it('names the file as the host does', () => {
    expect(normalizeCommandNameInput('My Command!')).toBe('my-command');
    expect(normalizeCommandNameInput('Größe prüfen')).toBe('grosse-prufen');
    expect(commandFileName('/Größe prüfen.md')).toBe('grosse-prufen');
    expect(commandFileName('/Deploy--Notes.md')).toBe('deploy-notes');
    expect(commandFileName('-a-')).toBe('a');
  });
});

describe('buildCommandFileTemplate', () => {
  it('writes the reference template, with the dialog\'s front matter', () => {
    const plain = buildCommandFileTemplate();
    expect(plain).toBe('---\ndescription: "Brief description of what this command does"\n---\n\nThis is a new slash command. Edit this file to customize the command behavior.\n');
    const full = buildCommandFileTemplate({ description: 'Write: "release" notes', argumentHint: '<version>', mode: 'code' });
    const dir = tempDir();
    write(join(dir, 'x.md'), full);
    const parsed = readPluginMarkdownFile(join(dir, 'x.md'));
    expect(parsed?.frontmatter).toEqual({ description: 'Write: "release" notes', 'argument-hint': '<version>', mode: 'code' });
  });
});

describe('createCommandFile / deleteCommandFile', () => {
  it('writes .nexgile/commands/<name>.md in the folder, and /name finds it at once', () => {
    const project = tempDir();
    const global = tempDir();
    const result = createCommandFile({ name: 'Deploy Notes', scope: 'project', projectRoot: project, globalDir: global, description: 'Write release notes', argumentHint: '<version>' });
    expect(result).toEqual({ ok: true, name: 'deploy-notes', path: join(project, '.nexgile', 'commands', 'deploy-notes.md') });
    const files = discoverCommandFiles({ projectRoot: project, projectTrusted: true, globalDir: global });
    const file = findCommandFile(files, 'deploy-notes');
    expect(file).toMatchObject({ scope: 'project', origin: 'nexgile', description: 'Write release notes', argumentHint: '<version>' });
    // The `/` menu lists it
    expect(listSlashInvocations([], [], files).map(item => item.name)).toContain('deploy-notes');
  });

  it('writes a global command into the global folder', () => {
    const global = tempDir();
    const result = createCommandFile({ name: 'review', scope: 'global', globalDir: global });
    expect(result.ok).toBe(true);
    expect(existsSync(join(global, 'review.md'))).toBe(true);
    // A global file replaces the built-in /review
    expect(findCommandFile(discoverCommandFiles({ globalDir: global }), 'review')?.scope).toBe('global');
  });

  it('refuses reserved names, existing files and a folder command without a folder; never overwrites', () => {
    const project = tempDir();
    const global = tempDir();
    expect(createCommandFile({ name: 'btw', scope: 'global', globalDir: global })).toEqual({ ok: false, error: { code: 'reserved', name: 'btw' } });
    expect(createCommandFile({ name: 'init', scope: 'project', projectRoot: project, globalDir: global })).toEqual({ ok: false, error: { code: 'builtIn', name: 'init' } });
    expect(createCommandFile({ name: 'x', scope: 'project', projectRoot: null, globalDir: global })).toEqual({ ok: false, error: { code: 'noFolder' } });
    write(join(project, '.nexgile', 'commands', 'lint.md'), 'mine\n');
    expect(createCommandFile({ name: 'lint', scope: 'project', projectRoot: project, globalDir: global })).toEqual({ ok: false, error: { code: 'exists', name: 'lint' } });
    expect(readFileSync(join(project, '.nexgile', 'commands', 'lint.md'), 'utf8')).toBe('mine\n');
  });

  it('deletes a listed .nexgile file, never another tool\'s file', () => {
    const project = tempDir();
    const global = tempDir();
    write(join(project, '.nexgile', 'commands', 'lint.md'), 'Lint\n');
    write(join(project, '.claude', 'commands', 'explain.md'), 'Explain\n');
    write(join(global, 'g.md'), 'Global\n');
    expect(deleteCommandFile({ path: join(project, '.claude', 'commands', 'explain.md'), projectRoot: project, globalDir: global })).toEqual({ ok: false, error: 'readOnly' });
    expect(existsSync(join(project, '.claude', 'commands', 'explain.md'))).toBe(true);
    expect(deleteCommandFile({ path: join(project, '.nexgile', 'commands', 'lint.md'), projectRoot: project, globalDir: global })).toEqual({ ok: true });
    expect(existsSync(join(project, '.nexgile', 'commands', 'lint.md'))).toBe(false);
    expect(deleteCommandFile({ path: join(global, 'g.md'), projectRoot: project, globalDir: global })).toEqual({ ok: true });
    // A path that is not a listed command file is refused
    write(join(project, 'notes.md'), 'x\n');
    expect(deleteCommandFile({ path: join(project, 'notes.md'), projectRoot: project, globalDir: global })).toEqual({ ok: false, error: 'notFound' });
    expect(existsSync(join(project, 'notes.md'))).toBe(true);
  });
});

describe('why a file is not used', () => {
  it('lists a file whose name cannot be typed, with the reason, and /name never reaches it', () => {
    const project = tempDir();
    const global = tempDir();
    write(join(project, '.nexgile', 'commands', 'my command.md'), 'x\n');
    write(join(project, '.nexgile', 'commands', 'btw.md'), 'x\n');
    write(join(project, '.nexgile', 'commands', 'review.md'), 'x\n');
    write(join(project, '.nexgile', 'commands', 'deploy.md'), 'folder\n');
    write(join(global, 'deploy.md'), 'global\n');
    const files = discoverCommandFiles({ projectRoot: project, projectTrusted: true, globalDir: global });
    const unused = Object.fromEntries(files.map(file => [`${file.scope}:${file.name}`, file.unused?.code ?? null]));
    expect(unused).toEqual({
      'project:btw': 'reserved',
      'project:deploy': null,
      'project:my command': 'name',
      'project:review': 'builtin',
      'global:deploy': 'shadowed',
    });
    expect(findCommandFile(files, 'my command')).toBeUndefined();
    // Untrusted: every folder file says so, the name reason stays
    const untrusted = discoverCommandFiles({ projectRoot: project, projectTrusted: false, globalDir: global });
    expect(untrusted.find(file => file.name === 'my command')?.unused).toEqual({ code: 'name' });
    expect(untrusted.find(file => file.name === 'deploy' && file.scope === 'project')?.unused).toEqual({ code: 'untrusted' });
  });
});
