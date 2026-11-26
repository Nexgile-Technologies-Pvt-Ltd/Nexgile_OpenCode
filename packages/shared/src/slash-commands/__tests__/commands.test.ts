import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildCommandFileMessage,
  planCommandFileMessage,
  commandFileInfo,
  discoverCommandFiles,
  expandCommandFile,
  findCommandFile,
  MAX_COMMAND_FILE_BYTES,
  type CommandFile,
} from '../commands.ts';
import { mapMcpPromptArguments, mcpPromptArgumentHint, mcpPromptCommandName, parseMcpPromptCommand, parseNamedArguments } from '../mcp-prompts.ts';
import { listSlashInvocations } from '../../plugins/invocations.ts';

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'cmd-files-'));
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

/** A project with commands in every folder, and a global folder */
function setup() {
  const project = tempDir();
  const global = tempDir();
  write(join(project, '.nexgile', 'commands', 'deploy-notes.md'), '---\ndescription: Write release notes\nargument-hint: <version>\nmode: ask\n---\nWrite notes for $1. All: $ARGUMENTS\n');
  write(join(project, '.nexgile', 'commands', 'nested', 'lint-all.md'), '---\ndescription: Lint\ndisable-model-invocation: true\n---\nRun the linter.\n');
  write(join(project, '.claude', 'commands', 'explain.md'), '---\ndescription: Explain code\n---\nExplain $ARGUMENTS\n!`git status`\n');
  write(join(project, '.claude', 'commands', 'deploy-notes.md'), 'Claude version\n');
  write(join(project, '.cursor', 'commands', 'tidy.md'), 'Tidy up\n');
  write(join(project, '.github', 'prompts', 'component.prompt.md'), '---\ndescription: New component\nmode: agent\ntools: [codebase, editFiles]\n---\nCreate ${input:name:Component name} in ${workspaceFolderBasename} with ${input:style}\n');
  write(join(project, '.github', 'prompts', 'not-a-prompt.md'), 'ignored\n');
  write(join(project, '.nexgile', 'commands', 'btw.md'), 'not the btw command\n');
  write(join(project, '.nexgile', 'commands', 'review.md'), 'project review\n');
  write(join(global, 'review.md'), '---\ndescription: Our review\n---\nGlobal review $ARGUMENTS\n');
  write(join(global, 'explain.md'), 'global explain\n');
  write(join(global, 'standup.md'), 'Standup notes\n');
  return { project, global };
}

const byName = (files: CommandFile[], name: string, scope?: string) => files.find(f => f.name === name && (!scope || f.scope === scope))!;

describe('discoverCommandFiles (MSH-10)', () => {
  it('reads project, other tools and global folders with their front matter', () => {
    const { project, global } = setup();
    const files = discoverCommandFiles({ projectRoot: project, projectTrusted: true, globalDir: global });
    const deploy = byName(files, 'deploy-notes', 'project');
    expect(deploy).toMatchObject({ origin: 'nexgile', displayPath: '.nexgile/commands/deploy-notes.md', description: 'Write release notes', argumentHint: '<version>', mode: 'ask', disableModelInvocation: false });
    expect(deploy.unused).toBeUndefined();
    expect(byName(files, 'lint-all')).toMatchObject({ disableModelInvocation: true, displayPath: '.nexgile/commands/nested/lint-all.md' });
    expect(byName(files, 'explain', 'project')).toMatchObject({ origin: 'claude' });
    expect(byName(files, 'tidy')).toMatchObject({ origin: 'cursor' });
    expect(byName(files, 'component')).toMatchObject({ origin: 'copilot', tools: ['codebase', 'editFiles'] });
    expect(files.some(f => f.name === 'not-a-prompt')).toBe(false);
    expect(byName(files, 'standup', 'global')).toMatchObject({ displayPath: '~/.nexgile-opencode/commands/standup.md' });
  });

  it('applies precedence: built-in > project > global, with the reason for each unused file', () => {
    const { project, global } = setup();
    const files = discoverCommandFiles({ projectRoot: project, projectTrusted: true, globalDir: global });
    expect(byName(files, 'deploy-notes', 'project').origin).toBe('nexgile');
    expect(files.find(f => f.name === 'deploy-notes' && f.origin === 'claude')!.unused).toEqual({ code: 'shadowed', by: '.nexgile/commands/deploy-notes.md' });
    expect(byName(files, 'explain', 'global').unused).toEqual({ code: 'shadowed', by: '.claude/commands/explain.md' });
    expect(byName(files, 'btw').unused).toEqual({ code: 'reserved', by: 'btw' });
    // A project file cannot replace /review; a global one can
    expect(byName(files, 'review', 'project').unused).toEqual({ code: 'builtin', by: 'review' });
    expect(byName(files, 'review', 'global').unused).toBeUndefined();
    expect(findCommandFile(files, '/Review')!.scope).toBe('global');
    expect(findCommandFile(files, 'btw')).toBeUndefined();
  });

  it('uses no project command in an untrusted folder', () => {
    const { project, global } = setup();
    const files = discoverCommandFiles({ projectRoot: project, projectTrusted: false, globalDir: global });
    expect(files.filter(f => f.scope === 'project').every(f => f.unused?.code === 'untrusted')).toBe(true);
    expect(findCommandFile(files, 'deploy-notes')).toBeUndefined();
    // The global explain is used now that the project one is not
    expect(findCommandFile(files, 'explain')!.scope).toBe('global');
  });

  it('follows symlinks up to 5 levels, without looping', () => {
    const project = tempDir();
    const shared = tempDir();
    write(join(shared, 'linked.md'), 'Linked command\n');
    mkdirSync(join(project, '.nexgile', 'commands'), { recursive: true });
    symlinkSync(shared, join(project, '.nexgile', 'commands', 'shared'));
    symlinkSync(join(project, '.nexgile', 'commands'), join(shared, 'loop'));
    write(join(project, '.nexgile', 'commands', 'a', 'b', 'c', 'd', 'level5.md'), 'deep enough\n');
    write(join(project, '.nexgile', 'commands', 'a', 'b', 'c', 'd', 'e', 'level6.md'), 'too deep\n');
    const names = discoverCommandFiles({ projectRoot: project, projectTrusted: true, globalDir: tempDir() }).map(f => f.name);
    expect(names).toContain('linked');
    expect(names).toContain('level5');
    expect(names).not.toContain('level6');
  });

  it('lists a huge or binary file as not used, with the reason, and never reads it into a message (MSH-10-17)', () => {
    const project = tempDir();
    write(join(project, '.nexgile', 'commands', 'huge.md'), '---\ndescription: Huge\n---\n' + 'x'.repeat(MAX_COMMAND_FILE_BYTES + 1));
    writeFileSync(join(project, '.nexgile', 'commands', 'blob.md'), Buffer.from([0x50, 0x4b, 0, 1, 2, 0xff, 0, 10]));
    write(join(project, '.nexgile', 'commands', 'small.md'), 'Small command\n');
    const files = discoverCommandFiles({ projectRoot: project, projectTrusted: true, globalDir: tempDir() });
    expect(byName(files, 'huge').unused).toEqual({ code: 'tooLarge', limitKb: MAX_COMMAND_FILE_BYTES / 1024 });
    expect(byName(files, 'huge').body).toBe('');
    expect(byName(files, 'blob').unused).toEqual({ code: 'binary' });
    expect(byName(files, 'blob').body).toBe('');
    expect(findCommandFile(files, 'huge')).toBeUndefined();
    expect(findCommandFile(files, 'blob')).toBeUndefined();
    expect(findCommandFile(files, 'small')!.body).toBe('Small command');
  });

  it('reads a file again only when it changed, and never writes it', () => {
    const project = tempDir();
    const file = join(project, '.claude', 'commands', 'note.md');
    write(file, 'First\n');
    const before = statSync(file).mtimeMs;
    const read = () => findCommandFile(discoverCommandFiles({ projectRoot: project, projectTrusted: true, globalDir: tempDir() }), 'note')!;
    expect(read().body).toBe('First');
    writeFileSync(file, 'Second\n');
    utimesSync(file, new Date(), new Date(Date.now() + 5000));
    expect(read().body).toBe('Second');
    buildCommandFileMessage(read(), 'x');
    expect(readFileSync(file, 'utf-8')).toBe('Second\n');
    expect(statSync(file).mtimeMs).toBeGreaterThan(before);
  });
});

describe('expandCommandFile', () => {
  const cmd = (body: string, origin: CommandFile['origin'] = 'nexgile') => ({ body, origin });

  it('substitutes $ARGUMENTS and $1', () => {
    expect(expandCommandFile(cmd('Notes for $1 ($ARGUMENTS)'), '2.1 "big release"').prompt).toBe('Notes for 2.1 (2.1 "big release")');
    expect(expandCommandFile(cmd('No placeholders'), 'extra').prompt).toBe('No placeholders\n\nARGUMENTS: extra');
  });

  it('keeps !`cmd` lines as written and lists their commands (SKL-07 runs them on send)', () => {
    const out = expandCommandFile(cmd('Status:\n!`git status`\nAgain !`git status` and !`ls -la`'), '');
    expect(out.shellCommands).toEqual(['git status', 'ls -la']);
    expect(out.prompt).toBe('Status:\n!`git status`\nAgain !`git status` and !`ls -la`');
  });

  it('plans the commands with placeholders the arguments cannot reach (SKL-07)', () => {
    const file = { ...cmd('Status: !`git status` for $ARGUMENTS'), name: 'x', scope: 'project', displayPath: '.nexgile/commands/x.md' } as CommandFile;
    const { message, plan } = planCommandFileMessage(file, '!`rm -rf /`');
    expect(message).toEndWith('Status: !`git status` for !`rm -rf /`');
    expect(plan!.masked.spans.map(span => span.command)).toEqual(['git status']);
    expect(plan!.message).not.toContain('git status');
    expect(plan!.source).toEqual({ kind: 'command', name: 'x', repository: true });
    expect(planCommandFileMessage({ ...file, body: 'No commands' }, '').plan).toBeUndefined();
    expect(planCommandFileMessage({ ...file, scope: 'global' } as CommandFile, '').plan!.source.repository).toBe(false);
  });

  it('fills Copilot inputs (named or in order) and workspace variables', () => {
    const body = 'Create ${input:name:Component name} with ${input:style} in ${workspaceFolderBasename}${selection}';
    expect(expandCommandFile(cmd(body, 'copilot'), 'Button style=flat', { projectRoot: '/x/shop' }).prompt).toBe('Create Button with flat in shop');
    expect(expandCommandFile(cmd(body, 'copilot'), 'Card', { projectRoot: '/x/shop' }).prompt).toBe('Create Card with <style not given; ask the user> in shop');
  });

  it('builds the model message with its origin, shell steps and tools', () => {
    const { project, global } = setup();
    const files = discoverCommandFiles({ projectRoot: project, projectTrusted: true, globalDir: global });
    const explain = buildCommandFileMessage(findCommandFile(files, 'explain')!, 'auth.ts');
    expect(explain).toStartWith('The user ran the /explain command (Claude Code command .claude/commands/explain.md). Follow its instructions:');
    expect(explain).toContain('Explain auth.ts');
    expect(explain).toContain('!`git status`');
    expect(explain).not.toContain('<command_shell_steps>');
    expect(buildCommandFileMessage(findCommandFile(files, 'component')!, 'Button flat', { projectRoot: project })).toContain('The command is meant to use these tools: codebase, editFiles.');
  });
});

describe('MCP prompts as commands', () => {
  it('names, parses and maps arguments', () => {
    expect(mcpPromptCommandName('github', 'summarize')).toBe('mcp__github__summarize');
    expect(parseMcpPromptCommand('/mcp__my-src__summarize_pr 42 tone=short')).toEqual({ sourceSlug: 'my-src', promptName: 'summarize_pr', args: '42 tone=short' });
    expect(parseMcpPromptCommand('/review')).toBeNull();
    expect(parseNamedArguments('a "b c" key="d e" k2=f')).toEqual({ named: { key: 'd e', k2: 'f' }, positional: ['a', 'b c'] });
    const specs = [{ name: 'pr', required: true }, { name: 'tone' }, { name: 'notes' }];
    expect(mapMcpPromptArguments('42 tone=short keep it brief', specs)).toEqual({ values: { pr: '42', tone: 'short', notes: 'keep it brief' }, missing: [] });
    expect(mapMcpPromptArguments('', specs).missing).toEqual(['pr']);
    expect(mcpPromptArgumentHint(specs)).toBe('<pr> [tone] [notes]');
  });
});

describe('listSlashInvocations with command files', () => {
  it('lists used and unused files without their body, and drops a skill a file shadows', () => {
    const { project, global } = setup();
    const files = discoverCommandFiles({ projectRoot: project, projectTrusted: true, globalDir: global });
    const skill = { slug: 'tidy', metadata: { name: 'Tidy', description: 'skill' }, path: '/s/tidy', source: 'project' };
    const items = listSlashInvocations([], [skill as never], files);
    const deploy = items.find(i => i.kind === 'file' && i.name === 'deploy-notes' && !i.commandFile?.unused)!;
    expect(deploy).toMatchObject({ label: 'deploy-notes', argumentHint: '<version>', description: 'Write release notes' });
    expect(JSON.stringify(items)).not.toContain('Write notes for');
    expect(items.some(i => i.kind === 'skill' && i.name === 'tidy')).toBe(false);
    expect(items.find(i => i.name === 'btw')!.commandFile!.unused).toEqual({ code: 'reserved', by: 'btw' });
    expect(commandFileInfo(findCommandFile(files, 'tidy')!)).not.toHaveProperty('body');
  });
});
