/**
 * SKL-09: mode availability of skills. Front matter `modeSlugs` / `modes` / `mode`, the check, and
 * Mode availability's write, which changes only the mode keys.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  isSkillAvailableInMode,
  setSkillModesInFrontMatter,
  skillModeSlugsFromFrontMatter,
  skillNotInModeReason,
} from '../mode-availability.ts';
import { buildSkillList } from '../skill-list-builder.ts';
import { invalidateSkillsCache, loadAllSkills, loadSkillBySlug, withModeSkillsDirs } from '../storage.ts';
import { addTrustedFolder, removeTrustedFolder } from '../../config/trusted-folders.ts';
import { findSkillProblems } from '../problems.ts';
import { updateSkillModes } from '../settings-data.ts';
import { listSlashInvocations } from '../../plugins/invocations.ts';

describe('skillModeSlugsFromFrontMatter', () => {
  it('reads modeSlugs, then modes, then mode', () => {
    expect(skillModeSlugsFromFrontMatter({ modeSlugs: ['debug', 'code'] })).toEqual(['debug', 'code']);
    expect(skillModeSlugsFromFrontMatter({ modes: ['debug'] })).toEqual(['debug']);
    expect(skillModeSlugsFromFrontMatter({ modes: 'debug, test' })).toEqual(['debug', 'test']);
    expect(skillModeSlugsFromFrontMatter({ mode: 'debug' })).toEqual(['debug']);
    expect(skillModeSlugsFromFrontMatter({ modeSlugs: ['plan'], mode: 'debug' })).toEqual(['plan']);
  });

  it('is Any mode for no key, an empty list or no usable slug', () => {
    expect(skillModeSlugsFromFrontMatter({})).toBeUndefined();
    expect(skillModeSlugsFromFrontMatter({ modeSlugs: [] })).toBeUndefined();
    expect(skillModeSlugsFromFrontMatter({ modes: ['', 3] })).toBeUndefined();
  });

  it('reads an old mode slug as its current one and drops repeats', () => {
    expect(skillModeSlugsFromFrontMatter({ modeSlugs: ['architect', 'plan'] })).toEqual(['plan']);
  });
});

describe('isSkillAvailableInMode', () => {
  it('offers an Any mode skill everywhere and a limited one only in its modes', () => {
    expect(isSkillAvailableInMode(undefined, 'code')).toBe(true);
    expect(isSkillAvailableInMode([], 'code')).toBe(true);
    // AC: a skill limited to Debug is not offered in Code
    expect(isSkillAvailableInMode(['debug'], 'code')).toBe(false);
    expect(isSkillAvailableInMode(['debug'], 'debug')).toBe(true);
    expect(isSkillAvailableInMode(['plan'], 'architect')).toBe(true);
  });

  it('says why the agent may not use it', () => {
    expect(skillNotInModeReason('trace-bug', 'code', ['debug'])).toBe(
      'The skill "trace-bug" is not available in the code mode: it is limited to debug. Its mode availability can be changed in Settings → Skills.',
    );
  });
});

describe('setSkillModesInFrontMatter', () => {
  const file = [
    '---',
    'name: Trace bug',
    '# keep this comment',
    'description: "Find the cause: step by step"',
    'mode: code',
    'modes:',
    '  - test',
    'icon: 🐞',
    '---',
    '',
    '# Body',
    '---',
    'A rule that stays.',
    '',
  ].join('\n');

  it('writes modeSlugs and takes out the other mode keys, keeping the rest as written', () => {
    expect(setSkillModesInFrontMatter(file, ['debug', 'architect'])).toBe([
      '---',
      'name: Trace bug',
      '# keep this comment',
      'description: "Find the cause: step by step"',
      'icon: 🐞',
      'modeSlugs:',
      '  - debug',
      '  - plan',
      '---',
      '',
      '# Body',
      '---',
      'A rule that stays.',
      '',
    ].join('\n'));
  });

  it('removes every mode key for Any mode', () => {
    const limited = setSkillModesInFrontMatter(file, ['debug'])!;
    const any = setSkillModesInFrontMatter(limited, undefined)!;
    expect(any).not.toContain('modeSlugs');
    expect(any).not.toContain('mode:');
    expect(any).toContain('icon: 🐞\n---\n');
    expect(setSkillModesInFrontMatter(limited, [])).toBe(any);
  });

  it('keeps CRLF line ends and refuses a file without front matter', () => {
    const crlf = '---\r\nname: A\r\ndescription: B\r\n---\r\nBody\r\n';
    expect(setSkillModesInFrontMatter(crlf, ['debug'])).toBe('---\r\nname: A\r\ndescription: B\r\nmodeSlugs:\r\n  - debug\r\n---\r\nBody\r\n');
    expect(setSkillModesInFrontMatter('# No front matter\n', ['debug'])).toBeNull();
  });
});

describe('skills limited to a mode (files)', () => {
  let root: string;
  let workspaceRoot: string;
  let project: string;

  const writeSkill = (slug: string, extra: string) => {
    const dir = join(workspaceRoot, 'skills', slug);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'SKILL.md'), `---\nname: ${slug}\ndescription: The ${slug} skill\n${extra}---\n\nBody of ${slug}\n`);
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'skl09-'));
    workspaceRoot = join(root, 'workspace');
    project = join(root, 'project');
    mkdirSync(project, { recursive: true });
    writeSkill('trace-bug', 'modeSlugs:\n  - debug\n');
    writeSkill('everywhere', '');
    invalidateSkillsCache();
  });

  afterEach(() => {
    invalidateSkillsCache();
    rmSync(root, { recursive: true, force: true });
  });

  it('loads the modes and carries them to the / menu', () => {
    const skills = loadAllSkills(workspaceRoot);
    expect(skills.find(s => s.slug === 'trace-bug')?.metadata.modeSlugs).toEqual(['debug']);
    expect(skills.find(s => s.slug === 'everywhere')?.metadata.modeSlugs).toBeUndefined();
    const invocations = listSlashInvocations([], skills);
    expect(invocations.find(i => i.name === 'trace-bug')?.modeSlugs).toEqual(['debug']);
    expect(invocations.find(i => i.name === 'everywhere')).not.toHaveProperty('modeSlugs');
  });

  it('keeps a Debug-only skill out of the skill list in Code (the session check)', () => {
    const skills = loadAllSkills(workspaceRoot);
    const inMode = (mode: string) => (slug: string) => isSkillAvailableInMode(skills.find(s => s.slug === slug)?.metadata.modeSlugs, mode);
    const names = (mode: string) => buildSkillList({ workspaceRoot, skills, isSkillAllowed: inMode(mode), budget: 50_000, usage: {} }).entries.map(e => e.name);
    expect(names('code')).toEqual(['everywhere']);
    expect(names('debug')).toEqual(['everywhere', 'trace-bug']);
  });

  it('Mode availability writes the SKILL.md and the skill loads with its new modes', () => {
    expect(updateSkillModes({ slug: 'everywhere', source: 'workspace', workspaceRoot, modeSlugs: ['debug', 'test'] })).toBe(true);
    expect(readFileSync(join(workspaceRoot, 'skills', 'everywhere', 'SKILL.md'), 'utf-8')).toContain('modeSlugs:\n  - debug\n  - test\n---\n\nBody of everywhere\n');
    expect(loadAllSkills(workspaceRoot).find(s => s.slug === 'everywhere')?.metadata.modeSlugs).toEqual(['debug', 'test']);

    expect(updateSkillModes({ slug: 'trace-bug', source: 'workspace', workspaceRoot })).toBe(true);
    expect(loadAllSkills(workspaceRoot).find(s => s.slug === 'trace-bug')?.metadata.modeSlugs).toBeUndefined();
  });

  it('refuses a plugin skill, a missing one and the wrong location', () => {
    expect(updateSkillModes({ slug: 'trace-bug', source: 'plugin', workspaceRoot, modeSlugs: ['code'] })).toBe(false);
    expect(updateSkillModes({ slug: 'nope', source: 'workspace', workspaceRoot, modeSlugs: ['code'] })).toBe(false);
    expect(updateSkillModes({ slug: 'trace-bug', source: 'global', workspaceRoot, modeSlugs: ['code'] })).toBe(false);
  });
});

describe('a mode\'s own skill folders, skills-<mode> (as in the Coding Agent)', () => {
  let root: string;
  let workspaceRoot: string;
  let project: string;

  const writeSkill = (dir: string, slug: string, extra = '') => {
    mkdirSync(join(dir, slug), { recursive: true });
    writeFileSync(join(dir, slug, 'SKILL.md'), `---\nname: ${slug}\ndescription: The ${slug} skill\n${extra}---\n\nBody of ${slug}\n`);
    return join(dir, slug, 'SKILL.md');
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'skl09-dirs-'));
    workspaceRoot = join(root, 'workspace');
    project = join(root, 'project');
    mkdirSync(join(workspaceRoot, 'skills'), { recursive: true });
    mkdirSync(project, { recursive: true });
    addTrustedFolder(project);
    invalidateSkillsCache();
  });

  afterEach(() => {
    removeTrustedFolder(project);
    invalidateSkillsCache();
    rmSync(root, { recursive: true, force: true });
  });

  it('reads .nexgile/skills-<mode> and .agents/skills-<mode> as that mode\'s skills; an old slug counts for the renamed mode', () => {
    writeSkill(join(project, '.nexgile', 'skills-debug'), 'trace-bug');
    writeSkill(join(project, '.agents', 'skills-architect'), 'draw-plan');
    writeSkill(join(project, '.nexgile', 'skills'), 'everywhere');
    const skills = loadAllSkills(workspaceRoot, project);
    const modesOf = (slug: string) => skills.find(s => s.slug === slug)?.metadata.modeSlugs;
    expect(modesOf('trace-bug')).toEqual(['debug']);
    expect(modesOf('draw-plan')).toEqual(['plan']);
    expect(modesOf('everywhere')).toBeUndefined();
    expect(isSkillAvailableInMode(modesOf('trace-bug'), 'code')).toBe(false);
    expect(isSkillAvailableInMode(modesOf('trace-bug'), 'debug')).toBe(true);
    expect(loadSkillBySlug(workspaceRoot, 'trace-bug', project)?.metadata.modeSlugs).toEqual(['debug']);
    expect(withModeSkillsDirs([join(project, '.agents', 'skills'), join(project, '.nexgile', 'skills')]).map(entry => entry.mode ?? '-'))
      .toEqual(['-', 'architect', '-', 'debug']);
  });

  it('front matter names the modes over the folder; Any mode on such a skill writes modeSlugs: []', () => {
    const file = writeSkill(join(project, '.nexgile', 'skills-debug'), 'trace-bug', 'modeSlugs:\n  - test\n');
    expect(loadAllSkills(workspaceRoot, project).find(s => s.slug === 'trace-bug')?.metadata.modeSlugs).toEqual(['test']);
    expect(updateSkillModes({ slug: 'trace-bug', source: 'project', workspaceRoot, projectRoot: project })).toBe(true);
    expect(readFileSync(file, 'utf-8')).toContain('modeSlugs: []\n---');
    expect(loadAllSkills(workspaceRoot, project).find(s => s.slug === 'trace-bug')?.metadata.modeSlugs).toBeUndefined();
  });

  it('a mode folder\'s skill wins a name over the plain folder beside it, which Problems reports as hidden', () => {
    writeSkill(join(project, '.nexgile', 'skills'), 'review');
    writeSkill(join(project, '.nexgile', 'skills-debug'), 'review');
    expect(loadAllSkills(workspaceRoot, project).find(s => s.slug === 'review')?.path).toBe(join(project, '.nexgile', 'skills-debug', 'review'));
    const hidden = findSkillProblems(workspaceRoot, project).find(problem => problem.reason === 'hiddenBy' && problem.name === 'review');
    expect(hidden?.folder).toBe(join(project, '.nexgile', 'skills', 'review'));
  });
});

