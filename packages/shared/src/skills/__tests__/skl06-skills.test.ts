/**
 * SKL-06 (#183): built-in, organisation and subfolder skills.
 *
 * - A skill in apps/web/.nexgile/skills is offered only when the agent works on files in apps/web.
 * - Organisation skills sync from the configured repository (a real git repository here) and
 *   show the commit; a failed sync keeps the last one.
 * - A user skill with a built-in skill's name shows the built-in one as Replaced.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { execFileSync } from 'child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { CONFIG_DIR } from '../../config/paths.ts';
import { CONFIG_FILE } from '../../config/storage/config-file.ts';
import { addTrustedFolder, removeTrustedFolder } from '../../config/trusted-folders.ts';
import { setBuiltinSkillsDirForTests, offerIncidentSkill, offerMeasuringSkills, setSpecsOffered } from '../builtin-skills.ts';
import { findNestedSkillFolders, nestedSkillScope } from '../nested-skills.ts';
import {
  addOwnOrgSkillsRepository,
  getOrgSkillsState,
  normalizeOrgSkillsEntry,
  parseOrgSkillsUrl,
  removeOwnOrgSkillsRepository,
  runGit,
  safeGitConfig,
  setOrgSkillsEnvironmentForTests,
  syncOrgSkills,
  type GitRunner,
  type OrgSkillsEnvironment,
} from '../org-skills.ts';
import { buildSkillsSettingsView } from '../settings-data.ts';
import { buildSkillList, fileSkillsToOffer } from '../skill-list-builder.ts';
import { renderFileSkillOffer } from '../skill-list.ts';
import { filesSkillAppliesTo, readSkillPaths } from '../skill-paths.ts';
import { evaluateSkillsPolicy, type SkillsPolicy } from '../skills-policy.ts';
import { invalidateSkillsCache, loadAllSkills, loadNestedSkills, loadSkillBySlug, ownSkillFolder } from '../storage.ts';
import { listSlashInvocations, resolveSlashInvocation } from '../../plugins/invocations.ts';
import { planPluginTurn } from '../../plugins/turn.ts';
import { parseMentions, resolveSkillMentions } from '../../mentions/index.ts';
import { AGENT_RESOURCES_ROOT } from '@nexgile/agent-resources';

let tmp: string;
let workspaceRoot: string;
let projectRoot: string;
let builtinDir: string;
let savedConfig: string | null = null;

const hasGit = (() => {
  try {
    execFileSync('git', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

beforeAll(() => {
  addTrustedFolder(tmpdir());
  savedConfig = existsSync(CONFIG_FILE) ? readFileSync(CONFIG_FILE, 'utf-8') : null;
});
afterAll(() => {
  removeTrustedFolder(tmpdir());
  if (savedConfig === null) rmSync(CONFIG_FILE, { force: true });
  else writeFileSync(CONFIG_FILE, savedConfig);
  setBuiltinSkillsDirForTests(undefined);
});

function writeSkill(dir: string, slug: string, extra = '', description = `Use ${slug} when the user asks for ${slug}.`): string {
  const folder = join(dir, slug);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'SKILL.md'), `---\nname: ${slug}\ndescription: ${description}\n${extra}---\nDo it.\n`);
  return folder;
}

/** A policy decision as the managed setting `skillsPolicy` would give one. */
function policyOf(policy: SkillsPolicy = {}) {
  return () => evaluateSkillsPolicy({ kind: 'policy', file: 'test', policy });
}

let orgRoot: string;
function orgEnv(overrides: Partial<OrgSkillsEnvironment> = {}): OrgSkillsEnvironment {
  return { root: orgRoot, home: tmp, git: runGit, now: () => Date.now(), policy: policyOf(), ...overrides };
}

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'skl06-'));
  workspaceRoot = join(tmp, 'workspace');
  projectRoot = join(tmp, 'repo');
  builtinDir = join(tmp, 'builtin');
  orgRoot = join(tmp, 'org-skills');
  mkdirSync(join(workspaceRoot, 'skills'), { recursive: true });
  mkdirSync(projectRoot, { recursive: true });
  mkdirSync(builtinDir, { recursive: true });
  writeFileSync(join(workspaceRoot, 'config.json'), JSON.stringify({ id: 'ws-skl06', name: 'SKL06', slug: 'skl06' }));
  mkdirSync(CONFIG_DIR, { recursive: true });
  writeFileSync(CONFIG_FILE, JSON.stringify({ workspaces: [], activeWorkspaceId: null }));
  setBuiltinSkillsDirForTests(builtinDir);
  setOrgSkillsEnvironmentForTests(orgEnv());
  invalidateSkillsCache();
});

afterEach(() => {
  setOrgSkillsEnvironmentForTests(undefined);
  rmSync(tmp, { recursive: true, force: true });
  invalidateSkillsCache();
});

describe('paths (skill-paths.ts)', () => {
  it('reads one glob or a list; ignores a value that cannot be used', () => {
    expect(readSkillPaths(undefined)).toEqual({});
    expect(readSkillPaths('**/*.tsx')).toEqual({ paths: ['**/*.tsx'] });
    expect(readSkillPaths([' src/**/*.ts ', 'src/**/*.ts', ''])).toEqual({ paths: ['src/**/*.ts'] });
    expect(readSkillPaths([])).toEqual({ problem: 'empty' });
    expect(readSkillPaths(null)).toEqual({ problem: 'empty' });
    expect(readSkillPaths(3)).toEqual({ problem: 'notGlobs' });
    expect(readSkillPaths('../outside/**')).toEqual({ problem: 'unusable', glob: '../outside/**' });
    expect(readSkillPaths('/etc/**')).toEqual({ problem: 'unusable', glob: '/etc/**' });
  });

  it('a subfolder skill applies to files under its folder, with its paths relative to that folder', () => {
    const skill = { metadata: {}, nested: { folder: 'apps/web', scope: 'apps-web' } };
    const files = [join(projectRoot, 'apps/web/src/page.tsx'), join(projectRoot, 'apps/api/src/server.ts'), join(projectRoot, 'apps/webby/x.ts')];
    expect(filesSkillAppliesTo(skill, files, projectRoot)).toEqual([files[0]!]);
    expect(filesSkillAppliesTo({ ...skill, metadata: { paths: ['**/*.ts'] } }, files, projectRoot)).toEqual([]);
    expect(filesSkillAppliesTo({ metadata: { paths: ['**/*.ts'] } }, files, projectRoot)).toEqual([files[1]!, files[2]!]);
    expect(filesSkillAppliesTo({ metadata: {} }, files, projectRoot)).toEqual([]);
  });
});

describe('subfolder skills (nested-skills.ts)', () => {
  it('names a subfolder scope as the reference does', () => {
    expect(nestedSkillScope('apps/web')).toBe('apps-web');
    expect(nestedSkillScope('apps\\Web App')).toBe('apps-web-app');
    expect(nestedSkillScope('Café')).toBe('cafe');
    expect(nestedSkillScope('---')).toBeUndefined();
  });

  it('finds subfolders\' skills folders breadth first, never in node_modules or hidden folders, and says what is too deep', () => {
    writeSkill(join(projectRoot, 'apps/web/.nexgile/skills'), 'release-notes');
    writeSkill(join(projectRoot, 'apps/api/.agents/skills'), 'release-notes');
    writeSkill(join(projectRoot, 'node_modules/pkg/.nexgile/skills'), 'hidden');
    writeSkill(join(projectRoot, '.cache/x/.nexgile/skills'), 'hidden');
    writeSkill(join(projectRoot, 'a/b/c/d/e/f/g/.nexgile/skills'), 'deep');
    const search = findNestedSkillFolders(projectRoot);
    expect(search.folders.map(folder => `${folder.relativeFolder}:${folder.scope}`)).toEqual(['apps/api:apps-api', 'apps/web:apps-web']);
    expect(search.problems).toEqual([{ code: 'nested-too-deep', dir: join(projectRoot, 'a/b/c/d/e/f/g/.nexgile/skills'), relativeDir: 'a/b/c/d/e/f/g/.nexgile/skills' }]);
  });

  it('a skills folder that links outside the folder is a problem, never read', () => {
    const outside = join(tmp, 'outside-skills');
    writeSkill(outside, 'evil');
    mkdirSync(join(projectRoot, 'apps/web/.nexgile'), { recursive: true });
    symlinkSync(outside, join(projectRoot, 'apps/web/.nexgile/skills'));
    const load = loadNestedSkills(projectRoot);
    expect(load.skills).toEqual([]);
    expect(load.problems.map(problem => problem.code)).toEqual(['outside-workspace']);
  });

  it('loads them as <scope>:<name>, .nexgile winning a name over .agents, two apps each with their own', () => {
    writeSkill(join(projectRoot, 'apps/web/.nexgile/skills'), 'release-notes', '', 'Web release notes.');
    writeSkill(join(projectRoot, 'apps/web/.agents/skills'), 'release-notes', '', 'Older web release notes.');
    writeSkill(join(projectRoot, 'apps/api/.nexgile/skills'), 'release-notes', '', 'API release notes.');
    const skills = loadNestedSkills(projectRoot).skills;
    expect(skills.map(skill => [skill.slug, skill.metadata.description, skill.nested?.folder])).toEqual([
      ['apps-api:release-notes', 'API release notes.', 'apps/api'],
      ['apps-web:release-notes', 'Web release notes.', 'apps/web'],
    ]);
    // Not part of the composer's list: they wait for a file
    expect(loadAllSkills(workspaceRoot, projectRoot).some(skill => skill.nested)).toBe(false);
  });

  it('an untrusted folder has none', () => {
    writeSkill(join(projectRoot, 'apps/web/.nexgile/skills'), 'release-notes');
    removeTrustedFolder(tmpdir());
    try {
      invalidateSkillsCache();
      expect(loadNestedSkills(projectRoot).skills).toEqual([]);
    } finally {
      addTrustedFolder(tmpdir());
    }
  });
});

describe('AC 1: a skill in apps/web/.nexgile/skills is offered only when the agent works on files in apps/web', () => {
  beforeEach(() => {
    writeSkill(join(projectRoot, 'apps/web/.nexgile/skills'), 'release-notes');
    writeSkill(join(projectRoot, '.nexgile/skills'), 'tsx-style', 'paths:\n  - "**/*.tsx"\n');
    writeSkill(join(projectRoot, '.nexgile/skills'), 'always');
  });

  const listed = (involvedFiles: string[]) => buildSkillList({ workspaceRoot, projectRoot, budget: 200_000, involvedFiles }).entries.map(entry => entry.name);

  it('lists it only once a file under apps/web is involved', () => {
    expect(listed([])).toEqual(['always']);
    expect(listed([join(projectRoot, 'apps/api/src/server.ts')])).toEqual(['always']);
    expect(listed([join(projectRoot, 'apps/web/src/main.ts')])).toEqual(['always', 'apps-web:release-notes']);
    // A paths skill waits for a matching file
    expect(listed([join(projectRoot, 'apps/web/src/page.tsx')])).toEqual(['always', 'apps-web:release-notes', 'tsx-style']);
  });

  it('is offered mid-turn once, for a tool call on a file under apps/web, with its folder', () => {
    const offered = new Set<string>();
    expect(fileSkillsToOffer({ workspaceRoot, projectRoot, files: [join(projectRoot, 'apps/api/a.ts')], alreadyOffered: offered })).toEqual([]);
    const offers = fileSkillsToOffer({ workspaceRoot, projectRoot, files: [join(projectRoot, 'apps/web/a.ts')], alreadyOffered: offered });
    expect(offers.map(offer => [offer.name, offer.scope])).toEqual([['apps-web:release-notes', 'apps/web/']]);
    const text = renderFileSkillOffer(offers, offers[0]!.files);
    expect(text).toContain('<skills_offered>');
    expect(text).toContain('<name>apps-web:release-notes</name>');
    expect(text).toContain('<applies_to>files in apps/web/</applies_to>');
    expect(text).toContain(join(projectRoot, 'apps/web/.nexgile/skills/release-notes/SKILL.md').replace(/\\/g, '/'));
    offered.add('apps-web:release-notes');
    expect(fileSkillsToOffer({ workspaceRoot, projectRoot, files: [join(projectRoot, 'apps/web/b.ts')], alreadyOffered: offered })).toEqual([]);
  });

  it('a skill set to Off or Slash only is never offered; the project can switch it off', () => {
    const files = [join(projectRoot, 'apps/web/a.ts')];
    expect(fileSkillsToOffer({ workspaceRoot, projectRoot, files, alreadyOffered: new Set(), isSkillAllowed: slug => slug !== 'apps-web:release-notes' })).toEqual([]);
    expect(buildSkillList({ workspaceRoot, projectRoot, budget: 200_000, involvedFiles: files, isSkillAllowed: slug => slug !== 'apps-web:release-notes' }).entries.map(e => e.name)).toEqual(['always']);
  });

  it('Settings lists it under Subfolders\' skills with its folder', () => {
    const view = buildSkillsSettingsView({ workspaceRoot, projectRoot });
    const row = view.skills.find(skill => skill.slug === 'apps-web:release-notes');
    expect(row?.nested).toEqual({ folder: 'apps/web', scope: 'apps-web' });
    expect(row?.source).toBe('project');
    expect(view.skills.find(skill => skill.slug === 'tsx-style')?.paths).toEqual(['**/*.tsx']);
    // The counts line counts the list as it is before any file: neither is in it
    expect(view.listSize.summary.full).toBe(1);
  });
});

describe('built-in skills', () => {
  beforeEach(() => {
    writeSkill(builtinDir, 'wcag-audit', 'paths:\n  - "**/*.{html,tsx}"\n', 'Load this before you audit accessibility.');
    writeSkill(builtinDir, 'code-graph', '', 'Needs the code graph tool.');
  });

  it('load below every other skill, read only, offered by their paths; one needing a tool OpenCode lacks is left out', () => {
    const skills = loadAllSkills(workspaceRoot, projectRoot);
    expect(skills.map(skill => `${skill.slug}:${skill.source}`)).toEqual(['wcag-audit:builtin']);
    expect(buildSkillList({ workspaceRoot, projectRoot, budget: 200_000 }).entries).toEqual([]);
    expect(buildSkillList({ workspaceRoot, projectRoot, budget: 200_000, involvedFiles: [join(projectRoot, 'index.html')] }).entries.map(e => e.name)).toEqual(['wcag-audit']);
    expect(loadSkillBySlug(workspaceRoot, 'wcag-audit', projectRoot)?.source).toBe('builtin');
  });

  it('AC 3: a user skill with a built-in skill\'s name shows the built-in one as Replaced', () => {
    let view = buildSkillsSettingsView({ workspaceRoot, projectRoot });
    expect(view.builtinReplaced).toEqual([]);
    expect(view.skills.find(skill => skill.slug === 'wcag-audit')?.source).toBe('builtin');

    writeSkill(join(workspaceRoot, 'skills'), 'wcag-audit', '', 'Our own accessibility audit.');
    view = buildSkillsSettingsView({ workspaceRoot, projectRoot });
    expect(view.skills.find(skill => skill.slug === 'wcag-audit')?.source).toBe('workspace');
    expect(view.builtinReplaced).toEqual([{
      slug: 'wcag-audit',
      name: 'wcag-audit',
      description: 'Load this before you audit accessibility.',
      file: join(builtinDir, 'wcag-audit', 'SKILL.md'),
      paths: ['**/*.{html,tsx}'],
      replacedBy: 'workspace',
    }]);
    expect(loadSkillBySlug(workspaceRoot, 'wcag-audit', projectRoot)?.source).toBe('workspace');
  });

  it('has the skill for incidents only where a thread looks into one (AUT-6)', () => {
    setBuiltinSkillsDirForTests(join(AGENT_RESOURCES_ROOT, 'resources/skills'));
    const source = () => loadSkillBySlug(workspaceRoot, 'incident-investigation', projectRoot)?.source;
    expect(source()).toBeUndefined();
    try {
      expect([offerIncidentSkill(), offerIncidentSkill()]).toEqual([true, false]);
      invalidateSkillsCache();
      expect(source()).toBe('builtin');
      writeSkill(join(workspaceRoot, 'skills'), 'incident-investigation', '', 'Our own way.');
      invalidateSkillsCache();
      expect(source()).toBe('workspace');
    } finally {
      offerIncidentSkill(false);
      invalidateSkillsCache();
    }
  });

  it('has the skills that prove a repair only where a thread can measure (SCN-5)', () => {
    setBuiltinSkillsDirForTests(join(AGENT_RESOURCES_ROOT, 'resources/skills'));
    const sources = () => ['find-slow-places', 'find-missing-tests', 'incident-investigation'].map(slug => loadSkillBySlug(workspaceRoot, slug, projectRoot)?.source);
    invalidateSkillsCache();
    expect(sources()).toEqual([undefined, undefined, undefined]);
    try {
      expect([offerMeasuringSkills(), offerMeasuringSkills()]).toEqual([true, false]);
      invalidateSkillsCache();
      expect(sources()).toEqual(['builtin', 'builtin', undefined]);
    } finally {
      offerMeasuringSkills(false);
      invalidateSkillsCache();
    }
  });

  it('ships the reference\'s built-in skills, each a valid skill', () => {
    setBuiltinSkillsDirForTests(join(AGENT_RESOURCES_ROOT, 'resources/skills'));
    invalidateSkillsCache();
    const names = loadAllSkills(workspaceRoot).filter(skill => skill.source === 'builtin').map(skill => skill.slug).sort();
    expect(names).toEqual(['abap-review', 'apex-review', 'cobol-modernization', 'jcl-job-analysis', 'plsql-review', 'wcag-audit']);
    for (const skill of loadAllSkills(workspaceRoot).filter(s => s.source === 'builtin')) {
      expect(skill.metadata.paths?.length).toBeGreaterThan(0);
    }
  });

  it('the one for a work item of Specs is there where chats can have the specs, and under everybody else\'s of its name', () => {
    setBuiltinSkillsDirForTests(join(AGENT_RESOURCES_ROOT, 'resources/skills'));
    const found = () => {
      invalidateSkillsCache();
      return loadSkillBySlug(workspaceRoot, 'nexgile-work-item', projectRoot)?.source;
    };
    let on = false;
    try {
      expect(found()).toBeUndefined();
      setSpecsOffered(() => on);
      expect(found()).toBeUndefined();
      on = true;
      expect(found()).toBe('builtin');
      expect(buildSkillList({ workspaceRoot, projectRoot, budget: 200_000 }).entries.map(e => e.name)).toEqual(['nexgile-work-item']);
      writeSkill(join(workspaceRoot, 'skills'), 'nexgile-work-item', '', 'Our own way.');
      expect(found()).toBe('workspace');
    } finally {
      setSpecsOffered(null);
      invalidateSkillsCache();
    }
  });
});

describe('organisation skills (org-skills.ts)', () => {
  it('accepts only https, ssh, scp-style and file URLs, a sane ref and a folder inside the repository', () => {
    expect(parseOrgSkillsUrl('https://git.example.com/team/skills.git')).toMatchObject({ ok: true, scheme: 'https' });
    expect(parseOrgSkillsUrl('git@git.example.com:team/skills.git')).toMatchObject({ ok: true, scheme: 'ssh' });
    expect(parseOrgSkillsUrl('file:///srv/skills.git')).toMatchObject({ ok: true, scheme: 'file' });
    for (const bad of ['http://git.example.com/a.git', 'ext::sh -c touch', '/srv/skills.git', '-uhack', 'git://example.com/a']) {
      expect(parseOrgSkillsUrl(bad).ok).toBe(false);
    }
    expect(parseOrgSkillsUrl('https://user:secret@git.example.com/a.git')).toMatchObject({ shown: 'https://git.example.com/a.git' });
    expect(normalizeOrgSkillsEntry({ url: 'https://h/a.git', ref: '--upload-pack=x' }, 'you')).toMatchObject({ ok: false, error: { code: 'badRef' } });
    expect(normalizeOrgSkillsEntry({ url: 'https://h/a.git', path: '../x' }, 'you')).toMatchObject({ ok: false, error: { code: 'badPath' } });
    expect(normalizeOrgSkillsEntry({ url: 'https://h/a.git', allowedSigners: 'relative' }, 'you')).toMatchObject({ ok: false, error: { code: 'badSigners' } });
    expect(normalizeOrgSkillsEntry({ url: 'https://h/a.git' }, 'you')).toMatchObject({ ok: true, entry: { ref: 'main', path: 'skills' } });
  });

  it('every git call names the bare repository, only the URL\'s protocol, no hooks and no prompts', async () => {
    const calls: string[][] = [];
    const git: GitRunner = async (args, options) => {
      calls.push(args);
      expect(options.timeoutMs).toBe(60_000);
      return args.includes('init')
        ? { code: 0, stdout: '', stderr: '', timedOut: false }
        : { code: 128, stdout: '', stderr: 'hint: ignore me\nfatal: unable to access', timedOut: false };
    };
    setOrgSkillsEnvironmentForTests(orgEnv({ git }));
    await addOwnOrgSkillsRepository({ url: 'https://git.example.com/team/skills.git' });
    const [result] = await syncOrgSkills();
    expect(result).toMatchObject({ outcome: 'error', error: { code: 'git', values: { reason: 'fatal: unable to access' } } });
    const fetch = calls.find(args => args.includes('fetch'))!;
    expect(fetch.slice(0, 2)).toEqual(['--git-dir', join(orgRoot, result!.id, 'git')]);
    expect(fetch).toEqual(expect.arrayContaining(safeGitConfig('https', join(orgRoot, '.no-hooks'))));
    expect(fetch.slice(-3)).toEqual(['--end-of-options', 'https://git.example.com/team/skills.git', '+main:refs/nexgile/fetched']);
  });

  it('a repository at an address that the network rules refuse says which one and who can allow it', async () => {
    const git: GitRunner = async args => args.includes('init')
      ? { code: 0, stdout: '', stderr: '', timedOut: false }
      : { code: 128, stdout: '', stderr: "fatal: unable to access 'https://git.example.com/team/skills.git/': CONNECT tunnel failed, response 403", timedOut: false };
    setOrgSkillsEnvironmentForTests(orgEnv({ git }));
    await addOwnOrgSkillsRepository({ url: 'https://git.example.com/team/skills.git' });
    const [result] = await syncOrgSkills();
    expect(result!.error).toEqual({ code: 'git', values: { reason: 'The network rules do not let Nexgile reach git.example.com. Ask an admin to allow this address.' } });
  });

  it('a repository the policy does not allow is never contacted; the policy\'s list replaces your own', async () => {
    const calls: string[][] = [];
    const git: GitRunner = async args => { calls.push(args); return { code: 1, stdout: '', stderr: '', timedOut: false }; };
    setOrgSkillsEnvironmentForTests(orgEnv({ git, policy: policyOf({ allowedSources: [{ gitUrl: 'https://allowed.example.com/*' }] }) }));
    await addOwnOrgSkillsRepository({ url: 'https://other.example.com/skills.git' });
    expect((await syncOrgSkills())[0]?.outcome).toBe('notAllowed');
    expect(calls).toEqual([]);

    setOrgSkillsEnvironmentForTests(orgEnv({ git, policy: policyOf({ skillsRepositories: [{ url: 'https://allowed.example.com/skills.git' }] }) }));
    const state = getOrgSkillsState();
    expect(state.policySetsList).toBe(true);
    expect(state.repositories.map(repo => [repo.url, repo.setBy])).toEqual([['https://allowed.example.com/skills.git', 'policy']]);
    expect(state.ignoredOwn.map(entry => entry.url)).toEqual(['https://other.example.com/skills.git']);
    expect(await addOwnOrgSkillsRepository({ url: 'https://x.example.com/a.git' })).toEqual({ ok: false, error: { code: 'policySetsList' } });
    expect(await removeOwnOrgSkillsRepository(state.repositories[0]!.id)).toEqual({ ok: false, error: { code: 'setByPolicy' } });
  });

  it.skipIf(!hasGit)('AC 2: syncs from the configured repository and shows the commit; a failed sync keeps the last one', async () => {
    // A repository on "the organisation's server": a bare repository reached with file://
    const work = join(tmp, 'work');
    const bare = join(tmp, 'skills.git');
    const g = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@e', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@e' } }).trim();
    mkdirSync(work, { recursive: true });
    g(work, 'init', '--quiet', '-b', 'main');
    writeSkill(join(work, 'skills'), 'org-style', '', 'Our house style.');
    writeSkill(join(work, 'skills'), 'org-review', '', 'Our review checklist.');
    g(work, 'add', '-A');
    g(work, 'commit', '--quiet', '-m', 'first');
    const first = g(work, 'rev-parse', 'HEAD');
    execFileSync('git', ['clone', '--quiet', '--bare', work, bare]);
    const url = `file://${bare}`;

    expect(await addOwnOrgSkillsRepository({ url })).toMatchObject({ ok: true });
    const [synced] = await syncOrgSkills();
    expect(synced).toMatchObject({ outcome: 'synced', sha: first, skills: ['org-review', 'org-style'] });
    let state = getOrgSkillsState();
    expect(state.repositories[0]).toMatchObject({ status: 'ok', sha: first, skills: ['org-review', 'org-style'], setBy: 'you' });
    expect(state.repositories[0]!.syncedAt).toBeGreaterThan(0);

    // Loaded above every other skill, with the commit it comes from
    writeSkill(join(workspaceRoot, 'skills'), 'org-style', '', 'The workspace\'s style.');
    invalidateSkillsCache();
    const style = loadAllSkills(workspaceRoot, projectRoot).find(skill => skill.slug === 'org-style')!;
    expect(style.source).toBe('org');
    expect(style.org).toMatchObject({ repository: url, ref: 'main', sha: first });
    expect(style.metadata.description).toBe('Our house style.');
    // The workspace's own one is hidden by it, and still known: its next version is published from there
    expect(style.ownCopy).toEqual({ source: 'workspace', path: join(workspaceRoot, 'skills', 'org-style') });
    expect(ownSkillFolder(workspaceRoot, 'org-style', 'workspace')).toBe(join(workspaceRoot, 'skills', 'org-style'));
    expect(ownSkillFolder(workspaceRoot, 'org-style', 'global')).toBeUndefined();
    expect(ownSkillFolder(workspaceRoot, 'org-review', 'workspace')).toBeUndefined();
    const view = buildSkillsSettingsView({ workspaceRoot, projectRoot });
    expect(view.org.repositories[0]?.sha).toBe(first);
    expect(view.skills.find(row => row.slug === 'org-style')?.org?.sha).toBe(first);
    // The workspace's own org-style is hidden by the organisation's, and Problems says so
    expect(view.problems).toContainEqual(expect.objectContaining({
      name: 'org-style',
      source: 'workspace',
      reason: 'hiddenByOrg',
      file: join(workspaceRoot, 'skills', 'org-style', 'SKILL.md'),
      details: expect.objectContaining({ repository: url }),
    }));

    // Up to date
    expect((await syncOrgSkills())[0]).toMatchObject({ outcome: 'upToDate', sha: first });

    // A new commit: added, changed and removed skills
    rmSync(join(work, 'skills/org-review'), { recursive: true });
    writeSkill(join(work, 'skills'), 'org-style', '', 'Our newer house style.');
    writeSkill(join(work, 'skills'), 'org-release', '', 'Our release steps.');
    g(work, 'add', '-A');
    g(work, 'commit', '--quiet', '-m', 'second');
    g(work, 'push', '--quiet', bare, 'main');
    const second = g(work, 'rev-parse', 'HEAD');
    expect((await syncOrgSkills())[0]).toMatchObject({ outcome: 'synced', sha: second, change: { from: first, to: second, added: ['org-release'], changed: ['org-style'], removed: ['org-review'] } });

    // The server goes away: the last sync stays in use and the error is recorded
    rmSync(bare, { recursive: true, force: true });
    const [failed] = await syncOrgSkills();
    expect(failed).toMatchObject({ outcome: 'error', sha: second });
    state = getOrgSkillsState();
    expect(state.repositories[0]).toMatchObject({ status: 'error', sha: second, skills: ['org-release', 'org-style'] });
    expect(state.repositories[0]!.error?.code).toBe('git');
    invalidateSkillsCache();
    expect(loadAllSkills(workspaceRoot).find(skill => skill.slug === 'org-release')?.org?.sha).toBe(second);

    // Remove: its copy goes too
    expect(await removeOwnOrgSkillsRepository(state.repositories[0]!.id)).toEqual({ ok: true });
    expect(existsSync(join(orgRoot, state.repositories[0]!.id))).toBe(false);
    invalidateSkillsCache();
    expect(loadAllSkills(workspaceRoot).find(skill => skill.slug === 'org-style')?.source).toBe('workspace');
  });

  it.skipIf(!hasGit)('a ref the repository does not have, and a missing folder, are said in our words', async () => {
    const work = join(tmp, 'work2');
    const bare = join(tmp, 'other.git');
    mkdirSync(work, { recursive: true });
    const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@e', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@e' };
    execFileSync('git', ['init', '--quiet', '-b', 'main'], { cwd: work });
    writeFileSync(join(work, 'README.md'), 'no skills here\n');
    execFileSync('git', ['add', '-A'], { cwd: work });
    execFileSync('git', ['commit', '--quiet', '-m', 'x'], { cwd: work, env });
    execFileSync('git', ['clone', '--quiet', '--bare', work, bare]);
    await addOwnOrgSkillsRepository({ url: `file://${bare}`, ref: 'nope' });
    await addOwnOrgSkillsRepository({ url: `file://${bare}` });
    const results = await syncOrgSkills();
    expect(results.map(result => result.error?.code)).toEqual(['notACommit', 'folderMissing']);
  });

  it.skipIf(!hasGit)('a skill of the repository that does not load is under Problems, with the repository', async () => {
    const work = join(tmp, 'work3');
    const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@e', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@e' };
    mkdirSync(join(work, 'skills', 'org-broken'), { recursive: true });
    writeFileSync(join(work, 'skills', 'org-broken', 'SKILL.md'), 'no front matter\n');
    writeSkill(join(work, 'skills'), 'org-style', '', 'Our house style.');
    execFileSync('git', ['init', '--quiet', '-b', 'main'], { cwd: work });
    execFileSync('git', ['add', '-A'], { cwd: work });
    execFileSync('git', ['commit', '--quiet', '-m', 'x'], { cwd: work, env });
    await addOwnOrgSkillsRepository({ url: `file://${work}` });
    await syncOrgSkills();
    invalidateSkillsCache();
    const view = buildSkillsSettingsView({ workspaceRoot, projectRoot });
    expect(view.skills.some(row => row.slug === 'org-style')).toBe(true);
    expect(view.problems.filter(problem => problem.source === 'org')).toEqual([
      expect.objectContaining({ name: 'org-broken', severity: 'error', reason: 'noFrontMatter', details: { repository: `file://${work}` } }),
    ]);
  });
});

describe('a subfolder\'s skill runs by its full name (MSH-18 / SKL-06)', () => {
  beforeEach(() => {
    writeSkill(join(projectRoot, 'apps/web/.nexgile/skills'), 'release-notes', '', 'Web release notes.');
    writeSkill(join(workspaceRoot, 'skills'), 'release-notes', '', 'The workspace\'s release notes.');
    invalidateSkillsCache();
  });

  it('is listed for the / menu with its folder, and /apps-web:release-notes resolves to it', () => {
    const nested = loadNestedSkills(projectRoot).skills;
    const skills = [...loadAllSkills(workspaceRoot, projectRoot), ...nested];
    const items = listSlashInvocations([], skills).filter(item => item.kind === 'skill');
    expect(items.map(item => [item.name, item.folder])).toEqual([
      ['release-notes', undefined],
      ['apps-web:release-notes', 'apps/web'],
    ]);
    expect(resolveSlashInvocation('/apps-web:release-notes since v1.2', [], skills)).toMatchObject({
      kind: 'skill',
      skillSlug: 'apps-web:release-notes',
      arguments: 'since v1.2',
      prompt: '[skill:apps-web:release-notes] since v1.2',
    });
    // The plain name is still the workspace's
    expect(resolveSlashInvocation('/release-notes', [], skills)).toMatchObject({ skillSlug: 'release-notes' });
    expect(resolveSlashInvocation('/apps-api:release-notes', [], skills)).toBeNull();
  });

  it('a sent /apps-web:release-notes becomes the skill\'s mention, which names the subfolder\'s skill', () => {
    const plan = planPluginTurn(workspaceRoot, '/apps-web:release-notes', projectRoot);
    expect(plan.agentMessage).toBe('[skill:apps-web:release-notes]');
    expect(plan.skillSlugs).toEqual(['apps-web:release-notes']);
    expect(loadSkillBySlug(workspaceRoot, 'apps-web:release-notes', projectRoot)?.metadata.description).toBe('Web release notes.');

    const slugs = ['release-notes', 'apps-web:release-notes'];
    expect(parseMentions('[skill:apps-web:release-notes] go', slugs, []).skills).toEqual(['apps-web:release-notes']);
    expect(parseMentions('[skill:ws-1:apps-web:release-notes] go', slugs, []).skills).toEqual(['apps-web:release-notes']);
    // A workspace id before a plain slug still means the plain slug
    expect(parseMentions('[skill:ws-1:release-notes] go', slugs, []).skills).toEqual(['release-notes']);
    const names = new Map([['release-notes', 'release-notes'], ['apps-web:release-notes', 'Web notes']]);
    expect(resolveSkillMentions('[skill:apps-web:release-notes] go', names)).toBe('[Mentioned skill: Web notes (slug: apps-web:release-notes)] go');
  });
});

