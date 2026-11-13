import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { handleSkillValidate, skillMdCandidates } from './skill-validate.ts';

/**
 * /create-skill writes a project skill to `.nexgile/skills/<name>/SKILL.md` (a global one to the
 * app's config folder), and its last step checks the skill with skill_validate. The tool looked only
 * in `.agents/skills`, the workspace and `~/.agents/skills`, so it reported the new skill "not
 * found" and the agent wrote a second copy to `.agents/skills`.
 */

const SKILL = (name: string) => `---\nname: ${name}\ndescription: Runs the tests and reports which ones fail\n---\n\n# Steps\n\n1. Run npm test.\n`;

function createCtx(workspacePath: string, workingDirectory: string) {
  return {
    sessionId: 'test-session',
    workspacePath,
    workingDirectory,
    get sourcesPath() { return join(workspacePath, 'sources'); },
    get skillsPath() { return join(workspacePath, 'skills'); },
    plansFolderPath: join(workspacePath, 'plans'),
    callbacks: { onPlanSubmitted: () => {}, onAuthRequest: () => {} },
    fs: {
      exists: (path: string) => existsSync(path),
      readFile: (path: string) => readFileSync(path, 'utf-8'),
      readFileBuffer: (path: string) => readFileSync(path),
      writeFile: (path: string, content: string) => writeFileSync(path, content),
      isDirectory: (path: string) => existsSync(path) && statSync(path).isDirectory(),
      readdir: (path: string) => readdirSync(path),
      stat: (path: string) => { const s = statSync(path); return { size: s.size, isDirectory: () => s.isDirectory() }; },
    },
    validators: undefined,
    loadSourceConfig: () => null,
  } as never;
}

function writeSkill(dir: string, name: string): void {
  mkdirSync(join(dir, name), { recursive: true });
  writeFileSync(join(dir, name, 'SKILL.md'), SKILL(name));
}

describe('skill_validate finds skills where the skill loader looks', () => {
  let root: string;
  let workspace: string;
  let project: string;
  let configDir: string;
  const savedConfigDir = process.env.NEXGILE_CONFIG_DIR;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'skill-validate-'));
    workspace = join(root, 'workspace');
    project = join(root, 'project');
    configDir = join(root, 'config');
    mkdirSync(workspace, { recursive: true });
    mkdirSync(project, { recursive: true });
    process.env.NEXGILE_CONFIG_DIR = configDir;
  });

  afterEach(() => {
    if (savedConfigDir === undefined) delete process.env.NEXGILE_CONFIG_DIR;
    else process.env.NEXGILE_CONFIG_DIR = savedConfigDir;
    rmSync(root, { recursive: true, force: true });
  });

  it("validates a project skill in .nexgile/skills (where /create-skill writes it)", async () => {
    writeSkill(join(project, '.nexgile', 'skills'), 'run-todo-tests');
    const result = await handleSkillValidate(createCtx(workspace, project), { skillSlug: 'run-todo-tests' });
    expect(result.isError).toBeFalsy();
    expect(result.content[0]?.text).toContain(join(project, '.nexgile', 'skills', 'run-todo-tests', 'SKILL.md'));
  });

  it("validates a global skill in the app's config folder (/create-skill --global)", async () => {
    writeSkill(join(configDir, 'skills'), 'create-project-wiki');
    const result = await handleSkillValidate(createCtx(workspace, project), { skillSlug: 'create-project-wiki' });
    expect(result.isError).toBeFalsy();
    expect(result.content[0]?.text).toContain('global');
  });

  it('prefers .nexgile over .agents in a project, as the loader does', async () => {
    writeSkill(join(project, '.agents', 'skills'), 'both');
    writeSkill(join(project, '.nexgile', 'skills'), 'both');
    const result = await handleSkillValidate(createCtx(workspace, project), { skillSlug: 'both' });
    expect(result.content[0]?.text).toContain(join(project, '.nexgile', 'skills', 'both', 'SKILL.md'));
  });

  it('still finds .agents and workspace skills, and lists every folder it looked in when none has it', async () => {
    writeSkill(join(project, '.agents', 'skills'), 'old-style');
    expect((await handleSkillValidate(createCtx(workspace, project), { skillSlug: 'old-style' })).isError).toBeFalsy();
    writeSkill(join(workspace, 'skills'), 'ws-skill');
    expect((await handleSkillValidate(createCtx(workspace, project), { skillSlug: 'ws-skill' })).isError).toBeFalsy();
    const missing = await handleSkillValidate(createCtx(workspace, project), { skillSlug: 'missing' });
    expect(missing.isError).toBe(true);
    const text = missing.content[0]?.text ?? '';
    for (const candidate of skillMdCandidates('missing', { workingDirectory: project, workspacePath: workspace, configDir })) {
      expect(text).toContain(candidate.path);
    }
  });
});

// The session header keeps the chat's folder as `~/…`: skill_validate looked in `~\AppData\…` and
// found nothing even after the folders were right
describe('skill_validate reads the chat folder from the session header', () => {
  it('expands a ~/ folder from the header', async () => {
    const { expandStoredPath } = await import('../source-helpers.ts');
    expect(expandStoredPath('~/AppData/Local/x', 'C:\\Users\\me')).toBe(join('C:\\Users\\me', 'AppData/Local/x'));
    expect(expandStoredPath('~\\Desktop\\shop', '/home/me')).toBe(join('/home/me', 'Desktop\\shop'));
    expect(expandStoredPath('~', '/home/me')).toBe('/home/me');
    expect(expandStoredPath('/srv/app', '/home/me')).toBe('/srv/app');
    expect(expandStoredPath(undefined)).toBeUndefined();
  });

  it('finds a .nexgile skill of a chat whose header stores its folder as ~/…', async () => {
    const { homedir } = await import('node:os');
    const home = homedir();
    const root = mkdtempSync(join(home, '.skill-validate-home-'));
    try {
      const workspace = join(root, 'workspace');
      const project = join(root, 'project');
      mkdirSync(join(workspace, 'sessions', 's-1'), { recursive: true });
      writeSkill(join(project, '.nexgile', 'skills'), 'run-todo-tests');
      const stored = '~/' + project.slice(home.length + 1).split(sep).join('/');
      writeFileSync(join(workspace, 'sessions', 's-1', 'session.jsonl'), JSON.stringify({ id: 's-1', workingDirectory: stored }) + '\n');
      const ctx = { ...(createCtx(workspace, project) as object), workingDirectory: undefined, sessionId: 's-1' } as never;
      const result = await handleSkillValidate(ctx, { skillSlug: 'run-todo-tests' });
      expect(result.isError).toBeFalsy();
      expect(result.content[0]?.text).toContain(join(project, '.nexgile', 'skills', 'run-todo-tests', 'SKILL.md'));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
