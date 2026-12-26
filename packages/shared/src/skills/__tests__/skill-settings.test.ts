/**
 * Settings → Skills (SKL-05): what the agent's skill list holds for each choice, the skill list
 * size, the choices store, usage counts and problems.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { CONFIG_DIR } from '../../config/paths.ts';
import { CONFIG_FILE } from '../../config/storage/config-file.ts';
import { getSkillListBudget, setSkillListBudget } from '../../config/storage/preferences.ts';
import { addTrustedFolder, removeTrustedFolder } from '../../config/trusted-folders.ts';
import { effectiveSkillOverride, isSkillListedForModel, isSkillRunnable, readSkillOverrides, skillOverrideOf } from '../overrides.ts';
import { annotateSkillOverrides, getSkillOverridesView, readWorkspaceSkillOverrides, setSkillOverride, skillOverrideResolver } from '../override-store.ts';
import { checkSkillFileContent, findSkillProblems } from '../problems.ts';
import { buildSkillsSettingsView, createSkillStub, deleteSkillAt } from '../settings-data.ts';
import { sortSkillRows, unusedSkillsToNameOnly, validateNewSkill } from '../settings-view.ts';
import { buildSkillList } from '../skill-list-builder.ts';
import {
  SKILL_LIST_BUDGET_FLOOR,
  fitSkillList,
  isValidSkillListBudget,
  parseSkillListBudgetInput,
  renderAvailableSkills,
  renderSkillGuidance,
  resolveSkillListBudget,
  skillListBudgetChars,
  type SkillGuidanceEntry,
} from '../skill-list.ts';
import { invalidateSkillsCache } from '../storage.ts';
import { localDay, readSkillUsage, recordSkillUse, skillUsesInWindow, pruneSkillUsage } from '../usage.ts';

let tmp: string;
let workspaceRoot: string;
let projectRoot: string;
let savedConfig: string | null = null;

beforeAll(() => {
  addTrustedFolder(tmpdir());
  savedConfig = existsSync(CONFIG_FILE) ? readFileSync(CONFIG_FILE, 'utf-8') : null;
});
afterAll(() => {
  removeTrustedFolder(tmpdir());
  if (savedConfig === null) rmSync(CONFIG_FILE, { force: true });
  else writeFileSync(CONFIG_FILE, savedConfig);
});

function writeSkill(dir: string, slug: string, description = `Use ${slug} when the user asks for ${slug}.`, body = 'Do it.'): string {
  const folder = join(dir, slug);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'SKILL.md'), `---\nname: ${slug}\ndescription: ${description}\n---\n${body}\n`);
  return folder;
}

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'skl05-'));
  workspaceRoot = join(tmp, 'workspace');
  projectRoot = join(tmp, 'repo');
  mkdirSync(join(workspaceRoot, 'skills'), { recursive: true });
  mkdirSync(projectRoot, { recursive: true });
  writeFileSync(join(workspaceRoot, 'config.json'), JSON.stringify({ id: 'ws-skl05', name: 'SKL05', slug: 'skl05' }));
  // This machine's config.json: the machine scope's store
  mkdirSync(CONFIG_DIR, { recursive: true });
  writeFileSync(CONFIG_FILE, JSON.stringify({ workspaces: [], activeWorkspaceId: null }));
  rmSync(join(CONFIG_DIR, 'skill-usage.json'), { force: true });
  invalidateSkillsCache();
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
  invalidateSkillsCache();
});

describe('skill choices (overrides.ts)', () => {
  it('reads only known states; the workspace wins over this machine, else On', () => {
    expect(readSkillOverrides({ a: 'off', b: 'bogus', ' ': 'on', c: 'name-only' })).toEqual({ a: 'off', c: 'name-only' });
    expect(effectiveSkillOverride('a', { a: 'off' }, { a: 'slash-only' })).toBe('slash-only');
    expect(effectiveSkillOverride('a', { a: 'off' }, {})).toBe('off');
    expect(effectiveSkillOverride('a', undefined, undefined)).toBe('on');
    expect(skillOverrideOf({ machine: { a: 'off' }, workspace: { a: 'on' } }, 'a')).toEqual({ state: 'on', scope: 'workspace' });
    expect(isSkillRunnable('slash-only')).toBe(true);
    expect(isSkillRunnable('off')).toBe(false);
    expect(isSkillListedForModel('name-only')).toBe(true);
    expect(isSkillListedForModel('slash-only')).toBe(false);
  });
});

describe('the choices store', () => {
  it('keeps this machine\'s choices in config.json and this workspace\'s in the workspace config.json', () => {
    setSkillOverride('machine', 'deploy', 'off', workspaceRoot);
    setSkillOverride('workspace', 'review', 'name-only', workspaceRoot);
    expect(JSON.parse(readFileSync(CONFIG_FILE, 'utf-8')).skillOverrides).toEqual({ deploy: 'off' });
    expect(readWorkspaceSkillOverrides(workspaceRoot)).toEqual({ review: 'name-only' });
    const stateOf = skillOverrideResolver(workspaceRoot);
    expect(stateOf('deploy')).toBe('off');
    expect(stateOf('review')).toBe('name-only');
    expect(stateOf('other')).toBe('on');
  });

  it('stores On only where it must win over another choice, and forgets with null', () => {
    setSkillOverride('machine', 'deploy', 'off', workspaceRoot);
    setSkillOverride('workspace', 'deploy', 'on', workspaceRoot);
    expect(readWorkspaceSkillOverrides(workspaceRoot)).toEqual({ deploy: 'on' });
    expect(skillOverrideResolver(workspaceRoot)('deploy')).toBe('on');
    setSkillOverride('machine', 'deploy', 'on', workspaceRoot);
    expect(JSON.parse(readFileSync(CONFIG_FILE, 'utf-8')).skillOverrides).toBeUndefined();
    setSkillOverride('workspace', 'deploy', null, workspaceRoot);
    expect(readWorkspaceSkillOverrides(workspaceRoot)).toEqual({});
  });

  it('keeps a choice for a skill that is not installed for 90 days, then forgets it', () => {
    writeSkill(join(workspaceRoot, 'skills'), 'present');
    setSkillOverride('machine', 'gone', 'off', workspaceRoot);
    setSkillOverride('workspace', 'present', 'slash-only', workspaceRoot);
    const first = getSkillOverridesView(workspaceRoot, new Set(['present']), new Date(2026, 0, 10));
    expect(first.notInstalled).toEqual([{ name: 'gone', scope: 'machine', state: 'off', missingSince: '2026-01-10' }]);
    const later = getSkillOverridesView(workspaceRoot, new Set(['present']), new Date(2026, 2, 1));
    expect(later.notInstalled[0]!.missingSince).toBe('2026-01-10');
    const expired = getSkillOverridesView(workspaceRoot, new Set(['present']), new Date(2026, 4, 1));
    expect(expired.notInstalled).toEqual([]);
    expect(expired.machine).toEqual({});
    expect(expired.workspace).toEqual({ present: 'slash-only' });
  });

  it('annotates skills with their choice for the app', () => {
    setSkillOverride('machine', 'a', 'off', workspaceRoot);
    expect(annotateSkillOverrides([{ slug: 'a' }, { slug: 'b' }], workspaceRoot)).toEqual([
      { slug: 'a', overrideState: 'off' },
      { slug: 'b', overrideState: 'on' },
    ]);
  });
});

describe('the skill list the agent gets', () => {
  it('Name only removes the description and keeps the name; Slash only and Off are left out', () => {
    const dir = join(workspaceRoot, 'skills');
    writeSkill(dir, 'alpha', 'ALPHA-DESCRIPTION');
    writeSkill(dir, 'beta', 'BETA-DESCRIPTION');
    writeSkill(dir, 'gamma', 'GAMMA-DESCRIPTION');
    writeSkill(dir, 'delta', 'DELTA-DESCRIPTION');
    setSkillOverride('machine', 'beta', 'name-only', workspaceRoot);
    setSkillOverride('workspace', 'gamma', 'slash-only', workspaceRoot);
    setSkillOverride('machine', 'delta', 'off', workspaceRoot);

    const list = buildSkillList({ workspaceRoot, contextWindow: 200_000 });
    const text = renderSkillGuidance(list.entries, 'Code');
    expect(text).toContain('<name>alpha</name>');
    expect(text).toContain('ALPHA-DESCRIPTION');
    expect(text).toContain('<name>beta</name>');
    expect(text).not.toContain('BETA-DESCRIPTION');
    expect(text).toContain(join(dir, 'beta', 'SKILL.md').replace(/\\/g, '/'));
    expect(text).not.toContain('gamma');
    expect(text).not.toContain('delta');
    // A tag to confirm the check with was written into the answer that people read
    expect(text).not.toContain('skill_check_completed');
    expect(text).toContain('Do the check silently');
    // Slash only still counts as a skill the session can read (its uses are counted); Off does not
    expect([...list.skillFiles.values()].sort()).toEqual(['alpha', 'beta', 'gamma']);
    expect(list.summary).toMatchObject({ total: 2, full: 1, nameOnly: 1, notListed: 0 });
  });

  it('keeps a skill whose SKILL.md says disable-model-invocation out of the list, as Slash only', () => {
    const dir = join(workspaceRoot, 'skills');
    writeSkill(dir, 'alpha');
    mkdirSync(join(dir, 'migrated'), { recursive: true });
    writeFileSync(join(dir, 'migrated', 'SKILL.md'), '---\nname: migrated\ndescription: MIGRATED-DESCRIPTION\ndisable-model-invocation: true\n---\nRun it.\n');
    const list = buildSkillList({ workspaceRoot, contextWindow: 200_000 });
    expect(list.entries.map(e => e.name)).toEqual(['alpha']);
    // It still loads: /migrated runs it and a read of its SKILL.md counts as a use
    expect([...list.skillFiles.values()].sort()).toEqual(['alpha', 'migrated']);
  });

  it('leaves out skills switched off for the session\'s project', () => {
    writeSkill(join(workspaceRoot, 'skills'), 'alpha');
    writeSkill(join(workspaceRoot, 'skills'), 'beta');
    const list = buildSkillList({ workspaceRoot, isSkillAllowed: slug => slug !== 'beta' });
    expect(list.entries.map(e => e.name)).toEqual(['alpha']);
  });

  it('a skill list size of 2,000 keeps the block within 2,000 characters and gives the counts', () => {
    const dir = join(workspaceRoot, 'skills');
    for (let i = 0; i < 40; i++) writeSkill(dir, `skill-${String(i).padStart(2, '0')}`, `Use this skill for task number ${i}, ${'details '.repeat(10)}`);
    recordSkillUse(['skill-05', 'skill-05', 'skill-07']);
    recordSkillUse('skill-05');
    const list = buildSkillList({ workspaceRoot, budget: 2_000 });
    const block = renderAvailableSkills(list.entries);
    expect(block.length).toBeLessThanOrEqual(2_000);
    expect(list.summary.budget).toBe(2_000);
    expect(list.summary.total).toBe(40);
    expect(list.summary.full + list.summary.nameOnly + list.summary.notListed).toBe(40);
    expect(list.summary.notListed).toBeGreaterThan(0);
    expect(block).toContain(`<more_skills count="${list.summary.notListed}">`);
    // The most used skill keeps its description
    const used = list.entries.find(e => e.name === 'skill-05')!;
    expect(used.listing).toBeUndefined();
  });

  it('the size setting is 2,000–200,000 or automatic (about 1% of the window, at least 4,000)', () => {
    expect(getSkillListBudget()).toBeNull();
    setSkillListBudget(2_000);
    expect(getSkillListBudget()).toBe(2_000);
    expect(() => setSkillListBudget(1_999)).toThrow();
    expect(() => setSkillListBudget(200_001)).toThrow();
    setSkillListBudget(null);
    expect(getSkillListBudget()).toBeNull();
    expect(skillListBudgetChars(1_000_000)).toBe(40_000);
    expect(skillListBudgetChars(50_000)).toBe(SKILL_LIST_BUDGET_FLOOR);
    expect(resolveSkillListBudget(null, 200_000)).toBe(8_000);
    expect(resolveSkillListBudget(2_000, 1_000_000)).toBe(2_000);
  });

  it('a list that fits is unchanged; Name only entries are never given back their description', () => {
    const entries: SkillGuidanceEntry[] = [
      { name: 'a', description: 'x'.repeat(50), path: '/s/a/SKILL.md' },
      { name: 'b', description: 'y'.repeat(50), path: '/s/b/SKILL.md', nameOnly: true },
    ];
    const fitted = fitSkillList(entries, {}, 100_000);
    expect(fitted).toEqual(entries);
    expect(renderAvailableSkills(fitted)).not.toContain('yyyy');
  });
});

describe('Skill list size input', () => {
  it('SKL-05-19: reads the limits as each locale writes them', () => {
    expect(parseSkillListBudgetInput('')).toBeNull();
    expect(parseSkillListBudgetInput('  ')).toBeNull();
    expect(parseSkillListBudgetInput('2,000')).toBe(2000);
    expect(parseSkillListBudgetInput('200 000')).toBe(200000);
    // German writes 2.000 and 200.000: before, "2.000" was read as 2 and refused
    expect(parseSkillListBudgetInput('2.000', '.')).toBe(2000);
    expect(parseSkillListBudgetInput('200.000', '.')).toBe(200000);
    expect(isValidSkillListBudget(parseSkillListBudgetInput('2.000', '.'))).toBe(true);
    // French and Polish group with a (narrow) no-break space
    expect(parseSkillListBudgetInput('50\u202f000', '\u202f')).toBe(50000);
    expect(parseSkillListBudgetInput('50\u00a0000', '\u00a0')).toBe(50000);
    // With "," grouping a "." stays a decimal point: not a whole number, so refused
    expect(isValidSkillListBudget(parseSkillListBudgetInput('2000.5'))).toBe(false);
    expect(Number.isNaN(parseSkillListBudgetInput('lots'))).toBe(true);
  });
});

describe('usage', () => {
  it('counts uses by day and in a window, and keeps 90 days', () => {
    const now = new Date(2026, 5, 15);
    recordSkillUse(['a', 'b'], now);
    recordSkillUse('a', now);
    recordSkillUse('a', new Date(2026, 4, 1));
    const usage = readSkillUsage();
    expect(usage.a!.count).toBe(3);
    expect(usage.a!.lastUsed).toBe('2026-06-15');
    expect(skillUsesInWindow(usage.a, localDay(now), 30)).toBe(2);
    expect(skillUsesInWindow(usage.b, localDay(now), 30)).toBe(1);
    const pruned = pruneSkillUsage(usage, '2026-09-20');
    expect(pruned.a).toBeUndefined();
  });
});

describe('problems', () => {
  it('reports invalid YAML at its line in the file', () => {
    const problem = checkSkillFileContent('---\nname: broken\ndescription: [unclosed\nfoo: bar\n---\nbody');
    expect(problem).toMatchObject({ reason: 'invalidYaml', line: 4 });
    expect(problem!.details!.message).toBeTruthy();
  });

  it('reports a missing field, no front matter, an empty file', () => {
    expect(checkSkillFileContent('---\nname: x\n---\n')).toMatchObject({ reason: 'missingDescription' });
    expect(checkSkillFileContent('---\ndescription: y\n---\n')).toMatchObject({ reason: 'missingName' });
    expect(checkSkillFileContent('---\nname: 5\ndescription: y\n---\n')).toMatchObject({ reason: 'nameNotText', line: 2 });
    expect(checkSkillFileContent('# Just a title')).toMatchObject({ reason: 'noFrontMatter', line: 1 });
    expect(checkSkillFileContent('  \n')).toMatchObject({ reason: 'emptyFile' });
    expect(checkSkillFileContent('---\nname: ok\ndescription: fine\n---\nbody')).toBeNull();
  });

  it('lists every folder that did not load, and skills hidden by a higher folder', () => {
    const dir = join(workspaceRoot, 'skills');
    writeSkill(dir, 'good');
    writeSkill(dir, 'shared');
    mkdirSync(join(dir, 'broken'), { recursive: true });
    writeFileSync(join(dir, 'broken', 'SKILL.md'), '---\nname: broken\ndescription: "unterminated\n---\n');
    mkdirSync(join(dir, 'folder-skill', 'SKILL.md'), { recursive: true });
    writeSkill(join(projectRoot, '.agents', 'skills'), 'shared');

    const problems = findSkillProblems(workspaceRoot, projectRoot);
    const broken = problems.find(p => p.name === 'broken')!;
    expect(broken).toMatchObject({ severity: 'error', reason: 'invalidYaml', file: join(dir, 'broken', 'SKILL.md') });
    expect(broken.line).toBeGreaterThanOrEqual(2);
    expect(problems.find(p => p.name === 'folder-skill')).toMatchObject({ reason: 'isFolder' });
    expect(problems.find(p => p.name === 'shared')).toMatchObject({
      severity: 'warning',
      reason: 'hiddenBy',
      folder: join(dir, 'shared'),
      details: { winnerFolder: join(projectRoot, '.agents', 'skills', 'shared') },
    });
    expect(problems.find(p => p.name === 'good')).toBeUndefined();
  });
});

describe('Settings → Skills data', () => {
  it('gives each skill its choice, scope, place in the list and uses, and the counts line', () => {
    const dir = join(workspaceRoot, 'skills');
    writeSkill(dir, 'alpha');
    writeSkill(dir, 'beta');
    setSkillOverride('workspace', 'beta', 'slash-only', workspaceRoot);
    recordSkillUse('alpha');
    const view = buildSkillsSettingsView({ workspaceRoot, contextWindow: 200_000 });
    const alpha = view.skills.find(s => s.slug === 'alpha')!;
    const beta = view.skills.find(s => s.slug === 'beta')!;
    expect(alpha).toMatchObject({ state: 'on', scope: 'machine', placement: 'full', usesInWindow: 1, unused: false, source: 'workspace' });
    expect(beta).toMatchObject({ state: 'slash-only', scope: 'workspace', placement: 'not-in-list', usesInWindow: 0, unused: true });
    // Made a moment ago: "not used in 30 days" is true of it only 30 days from now
    expect(beta.addedLately).toBe(true);
    expect(alpha.addedLately).toBeUndefined();
    const later = buildSkillsSettingsView({ workspaceRoot, contextWindow: 200_000, now: new Date(Date.now() + 31 * 86_400_000) });
    expect(later.skills.map(s => [s.slug, s.unused, s.addedLately ?? false])).toEqual([['alpha', true, false], ['beta', true, false]]);
    expect(view.listSize).toEqual({ setting: null, summary: { total: 1, full: 1, nameOnly: 0, notListed: 0, budget: 8_000 } });
    expect(unusedSkillsToNameOnly(view.skills)).toEqual([]);
    expect(sortSkillRows(view.skills, 'least-used').map(s => s.slug)).toEqual(['beta', 'alpha']);
    expect(sortSkillRows(view.skills, 'most-used').map(s => s.slug)).toEqual(['alpha', 'beta']);
  });

  it('"Write it myself" creates a stub SKILL.md that loads, and Delete removes it', () => {
    expect(validateNewSkill('Bad Name', 'x')).toBe('nameInvalid');
    expect(validateNewSkill('ok-name', '')).toBe('descriptionRequired');
    const file = createSkillStub({ name: 'release-notes', description: 'Use when writing release notes: "keep it short"', location: 'workspace', workspaceRoot });
    expect(file).toBe(join(workspaceRoot, 'skills', 'release-notes', 'SKILL.md'));
    expect(checkSkillFileContent(readFileSync(file, 'utf-8'))).toBeNull();
    const view = buildSkillsSettingsView({ workspaceRoot });
    expect(view.skills.find(s => s.slug === 'release-notes')?.description).toBe('Use when writing release notes: "keep it short"');
    expect(() => createSkillStub({ name: 'release-notes', description: 'again', location: 'workspace', workspaceRoot })).toThrow('alreadyExists');
    const projectFile = createSkillStub({ name: 'repo-skill', description: 'd', location: 'project', workspaceRoot, projectRoot });
    expect(projectFile).toBe(join(projectRoot, '.nexgile', 'skills', 'repo-skill', 'SKILL.md'));
    expect(deleteSkillAt({ slug: 'release-notes', source: 'workspace', workspaceRoot })).toBe(true);
    expect(existsSync(join(workspaceRoot, 'skills', 'release-notes'))).toBe(false);
    expect(deleteSkillAt({ slug: '..', source: 'workspace', workspaceRoot })).toBe(false);
    expect(deleteSkillAt({ slug: 'repo-skill', source: 'plugin', workspaceRoot })).toBe(false);
  });
});
