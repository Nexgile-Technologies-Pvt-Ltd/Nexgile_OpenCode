/**
 * SKL-04 (#181): the organisation's skills policy.
 *
 * - The managed setting `skillsPolicy` takes the Coding Agent's `skills-policy.json`
 *   object, strictly: an unknown key or a wrong type fails closed;
 * - "no project skills" keeps every skill a repository brings out of the list
 *   (`.agents/skills` today, `.nexgile/skills` once SKL-10 reads it) and lists them as blocked;
 * - forbidden names never load; required skills stay On; a forbidden name is never created.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { addTrustedFolder, removeTrustedFolder } from '../../config/trusted-folders.ts';
import { parseManagedSettings } from '../../managed-settings/parse.ts';
import { setManagedSettingsProvider } from '../../managed-settings/runtime.ts';
import type { ManagedSettings } from '../../managed-settings/types.ts';
import { invalidateSkillsCache, loadAllSkills, loadSkillBySlug } from '../storage.ts';
import { buildSkillsPolicySummary, listSkillsBlockedByPolicy, missingRequiredSkills } from '../policy-blocked.ts';
import { currentSkillsPolicy } from '../policy-state.ts';
import { skillOverrideResolver } from '../override-store.ts';
import { createSkillStub } from '../settings-data.ts';
import {
  evaluateSkillsPolicy,
  parseSkillsPolicy,
  policyRestricts,
  scanLevelOf,
  skillNameMatchesPattern,
  summarizeSkillsPolicy,
  withoutUserInfo,
  type SkillsPolicy,
} from '../skills-policy.ts';

function setPolicy(policy: SkillsPolicy | { failedClosed: string } | undefined): void {
  const settings: ManagedSettings = policy === undefined ? {} : 'failedClosed' in policy ? { skillsPolicy: policy } : { skillsPolicy: { policy } };
  setManagedSettingsProvider(() => settings);
  invalidateSkillsCache();
}

function writeSkill(dir: string, slug: string, name = slug): void {
  mkdirSync(join(dir, slug), { recursive: true });
  writeFileSync(join(dir, slug, 'SKILL.md'), `---\nname: ${name}\ndescription: The ${name} skill\n---\n\nDo ${name}.\n`);
}

describe('parseSkillsPolicy', () => {
  it('accepts every reference key', () => {
    const parsed = parseSkillsPolicy({
      version: 1,
      catalogs: { official: false, community: true },
      installFromUrl: false,
      allowedSources: [{ githubOwner: 'acme' }, { githubRepo: 'anthropics/skills' }, { gitUrl: 'https://git.acme.dev/*' }],
      forbiddenSkills: ['evil-*'],
      requiredSkills: ['house-style'],
      allowProjectSkills: false,
      allowSkillShell: false,
      scanBeforeInstall: 'block-high',
      allowSkillMcp: false,
      skillsRepositories: [{ url: 'https://git.acme.dev/skills.git', ref: 'main', path: 'skills', requireSignedCommits: true }],
    });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.policy.scanBeforeInstall).toBe('block-high');
  });

  it('fails closed on an unknown key, naming it', () => {
    const parsed = parseSkillsPolicy({ forbidenSkills: ['x'] });
    expect(parsed).toEqual({ ok: false, reason: 'unknown key "forbidenSkills"' });
    expect(parseSkillsPolicy({ catalogs: { offical: false } })).toEqual({ ok: false, reason: 'catalogs: unknown key "offical"' });
  });

  it('fails closed on a wrong type or value', () => {
    expect(parseSkillsPolicy({ scanBeforeInstall: 'strict' }).ok).toBe(false);
    expect(parseSkillsPolicy({ allowProjectSkills: 'no' }).ok).toBe(false);
    expect(parseSkillsPolicy({ version: 2 })).toEqual({ ok: false, reason: 'version: unsupported version' });
    expect(parseSkillsPolicy({ allowedSources: [{ githubRepo: 'not-a-repo' }] }).ok).toBe(false);
    expect(parseSkillsPolicy('{ not json').ok).toBe(false);
  });

  it('takes a JSON string and registry values (DWORD booleans, numbered lists)', () => {
    expect(parseSkillsPolicy('{"allowProjectSkills": false}')).toEqual({ ok: true, policy: { allowProjectSkills: false } });
    expect(parseSkillsPolicy({ allowProjectSkills: 0, forbiddenSkills: { 1: 'a', 0: 'b' } })).toEqual({ ok: true, policy: { allowProjectSkills: false, forbiddenSkills: ['b', 'a'] } });
  });
});

describe('managed settings key skillsPolicy', () => {
  it('keeps a valid policy', () => {
    const { settings, problems } = parseManagedSettings({ SkillsPolicy: { allowProjectSkills: false } }, '/etc/nexgile/managed-settings.json');
    expect(settings.skillsPolicy).toEqual({ policy: { allowProjectSkills: false } });
    expect(problems).toEqual([]);
  });

  it('keeps an invalid one as failed closed and reports it', () => {
    const { settings, problems } = parseManagedSettings({ skillsPolicy: { allowProjectSkill: false } }, 'policy.json');
    expect(settings.skillsPolicy).toEqual({ failedClosed: 'unknown key "allowProjectSkill"' });
    expect(problems[0]!.message).toContain('Installing skills is off');
  });
});

describe('evaluateSkillsPolicy', () => {
  it('allows everything without a policy, scanning with warn', () => {
    const decision = evaluateSkillsPolicy({ kind: 'none' });
    expect(decision.installAllowed && decision.allowProjectSkills && decision.catalogs.official).toBe(true);
    expect(scanLevelOf(decision)).toBe('warn');
  });

  it('refuses everything when it failed closed, and blocks High findings', () => {
    const decision = evaluateSkillsPolicy({ kind: 'failedClosed', file: 'x', reason: 'bad' });
    expect(decision.installAllowed || decision.catalogs.official || decision.installFromUrl || decision.allowSkillShell || decision.allowSkillMcp).toBe(false);
    expect(decision.isSourceAllowed({ githubRepo: 'a/b' })).toBe(false);
    expect(scanLevelOf(decision)).toBe('block-high');
    // Skills already on disk keep loading
    expect(decision.allowProjectSkills).toBe(true);
  });

  it('matches names, sources and git URLs', () => {
    const decision = evaluateSkillsPolicy({ kind: 'policy', file: 'x', policy: {
      forbiddenSkills: ['evil-*', 'b?d'],
      requiredSkills: ['house-style'],
      allowedSources: [{ githubOwner: 'Acme' }, { githubRepo: 'anthropics/skills' }, { gitUrl: 'https://git.corp/*' }],
    } });
    expect(decision.isForbidden('evil-one') && decision.isForbidden('bad') && !decision.isForbidden('good')).toBe(true);
    expect(decision.isRequired('house-style')).toBe(true);
    expect(decision.isSourceAllowed({ githubRepo: 'acme/tools' })).toBe(true);
    expect(decision.isSourceAllowed({ githubRepo: 'Anthropics/Skills' })).toBe(true);
    expect(decision.isSourceAllowed({ githubRepo: 'vercel-labs/agent-skills' })).toBe(false);
    expect(decision.isGitUrlAllowed('https://token@git.corp/team/skills.git')).toBe(true);
    expect(decision.isGitUrlAllowed('git@github.com:acme/skills.git')).toBe(true);
    expect(decision.isGitUrlAllowed('https://evil.dev/x.git')).toBe(false);
    expect(skillNameMatchesPattern('a*', 'abc')).toBe(true);
    expect(withoutUserInfo('https://user:secret@host/x')).toBe('https://host/x');
  });

  it('summarises what it restricts', () => {
    const summary = summarizeSkillsPolicy({ kind: 'policy', file: 'p', policy: { allowProjectSkills: false } });
    expect(summary).toMatchObject({ file: 'p', allowProjectSkills: false, blocked: [], forbiddenSkills: [] });
    expect(policyRestricts(summary)).toBe(true);
    expect(policyRestricts(summarizeSkillsPolicy({ kind: 'none' }))).toBe(false);
  });
});

describe('skill loading under the policy', () => {
  let temp: string;
  let workspaceRoot: string;
  let projectRoot: string;

  beforeEach(() => {
    temp = mkdtempSync(join(tmpdir(), 'skills-policy-'));
    workspaceRoot = join(temp, 'workspace');
    projectRoot = join(temp, 'repo');
    mkdirSync(join(workspaceRoot, 'skills'), { recursive: true });
    writeSkill(join(workspaceRoot, 'skills'), 'notes');
    writeSkill(join(workspaceRoot, 'skills'), 'evil-tool');
    writeSkill(join(projectRoot, '.agents/skills'), 'repo-helper');
    writeSkill(join(projectRoot, '.nexgile/skills'), 'deploy');
    addTrustedFolder(projectRoot);
    setPolicy(undefined);
  });

  afterEach(() => {
    setPolicy(undefined);
    removeTrustedFolder(projectRoot);
    rmSync(temp, { recursive: true, force: true });
  });

  const slugs = () => loadAllSkills(workspaceRoot, projectRoot).map(skill => skill.slug).sort();

  it('loads a repository\'s skills without a policy', () => {
    expect(slugs()).toContain('repo-helper');
  });

  it('"no project skills" stops a repository\'s skills from loading and lists them as blocked', () => {
    setPolicy({ allowProjectSkills: false });
    expect(slugs()).not.toContain('repo-helper');
    expect(slugs()).not.toContain('deploy');
    expect(slugs()).toContain('notes');
    expect(loadSkillBySlug(workspaceRoot, 'repo-helper', projectRoot)).toBeNull();
    const blocked = listSkillsBlockedByPolicy({ workspaceRoot, projectRoot }, currentSkillsPolicy());
    expect(blocked).toEqual(expect.arrayContaining([
      { name: 'deploy', path: join(projectRoot, '.nexgile/skills/deploy'), reason: 'projectSkills' },
      { name: 'repo-helper', path: join(projectRoot, '.agents/skills/repo-helper'), reason: 'projectSkills' },
    ]));
    const summary = buildSkillsPolicySummary({ workspaceRoot, projectRoot, location: '/etc/nexgile/managed-settings.json', loaded: loadAllSkills(workspaceRoot, projectRoot) });
    expect(summary.file).toBe('/etc/nexgile/managed-settings.json');
    expect(summary.blocked.map(entry => entry.name).sort()).toEqual(['deploy', 'repo-helper']);
  });

  it('never loads a forbidden name, and lists it', () => {
    setPolicy({ forbiddenSkills: ['evil-*'] });
    expect(slugs()).not.toContain('evil-tool');
    expect(loadSkillBySlug(workspaceRoot, 'evil-tool', projectRoot)).toBeNull();
    expect(listSkillsBlockedByPolicy({ workspaceRoot, projectRoot }, currentSkillsPolicy())).toEqual([
      { name: 'evil-tool', path: join(workspaceRoot, 'skills/evil-tool'), reason: 'forbidden' },
    ]);
  });

  it('a changed policy changes the cached list at once', () => {
    expect(slugs()).toContain('repo-helper');
    setManagedSettingsProvider(() => ({ skillsPolicy: { policy: { allowProjectSkills: false } } }));
    expect(slugs()).not.toContain('repo-helper');
  });

  it('keeps a required skill On and names the missing ones', () => {
    setPolicy({ requiredSkills: ['notes', 'house-style', 'team-*'] });
    expect(skillOverrideResolver(workspaceRoot)('notes')).toBe('on');
    expect(missingRequiredSkills({ requiredSkills: ['notes', 'house-style', 'team-*'] }, loadAllSkills(workspaceRoot, projectRoot))).toEqual(['house-style']);
  });

  it('refuses to create a forbidden name, and anything when the policy failed closed', () => {
    setPolicy({ forbiddenSkills: ['evil-*'] });
    expect(() => createSkillStub({ name: 'evil-two', description: 'x', location: 'workspace', workspaceRoot })).toThrow('forbiddenByPolicy');
    setPolicy({ failedClosed: 'bad' });
    expect(() => createSkillStub({ name: 'fine', description: 'x', location: 'workspace', workspaceRoot })).toThrow('policyFailedClosed');
    // Skills already on disk keep loading
    expect(slugs()).toContain('repo-helper');
  });
});
