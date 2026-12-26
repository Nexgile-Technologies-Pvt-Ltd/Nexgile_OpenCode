/**
 * SAG-03 (#439): Skills Library entries of the organisation skills (org-skills.ts), with a fake LibrarySkillsClient.
 *
 * - A sync writes the git entries' layout (`library-<orgId>/checkouts/<revision>/<name>/`, `state.json` with the
 *   revision as `sha`), and the skills load with source `org`.
 * - The same revision asks for the list once and writes nothing; a new one downloads only the skills that changed and
 *   keeps the previous checkout until the next sync.
 * - A download whose SHA-256 is not the listed one, a bundle that breaks the rules, or a library that does not answer
 *   keeps the copy in use.
 * - Signing out (`configureLibrarySkills([], { prune: true })` at the next start) removes the entries and checkouts.
 * - A name a repository also has follows the `duplicateName` rule; `librarySkills: false` turns the library off;
 *   revision `disabled` (the kill switch) removes every library skill.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { CONFIG_DIR } from '../../config/paths.ts';
import { CONFIG_FILE } from '../../config/storage/config-file.ts';
import { addTrustedFolder, removeTrustedFolder } from '../../config/trusted-folders.ts';
import { setBuiltinSkillsDirForTests } from '../builtin-skills.ts';
import { packLibraryBundle, sha256Hex } from '../library-bundle.ts';
import {
  configureLibrarySkills,
  getOrgSkillsState,
  libraryEntryId,
  listOrgSkillFolders,
  onOrgSkillsChanged,
  orgSkillsEntryId,
  readLibraryEntries,
  runGit,
  setOrgSkillsEnvironmentForTests,
  syncLibraryEntries,
  syncLibrarySkills,
  syncOrgSkills,
  type LibrarySkillListing,
  type LibrarySkillsClient,
  type OrgSkillsEnvironment,
} from '../org-skills.ts';
import { evaluateSkillsPolicy, type SkillsPolicy } from '../skills-policy.ts';
import { invalidateSkillsCache, loadAllSkills } from '../storage.ts';

const ORG = '0b5c3f7e-1d2a-4c8b-9e6f-123456789abc';
const OTHER_ORG = '7d4e2a10-9b3c-4f5e-8a1d-abcdef012345';
const SOURCE = { orgId: ORG, orgName: 'Acme Dev', shownUrl: 'http://localhost:5180/orgs/acme-dev/skills-library' };

let tmp: string;
let workspaceRoot: string;
let orgRoot: string;
let savedConfig: string | null = null;

const enc = new TextEncoder();

function policyOf(policy: SkillsPolicy = {}) {
  return () => evaluateSkillsPolicy({ kind: 'policy', file: 'test', policy });
}

function orgEnv(overrides: Partial<OrgSkillsEnvironment> = {}): OrgSkillsEnvironment {
  return { root: orgRoot, home: tmp, git: runGit, now: () => Date.now(), policy: policyOf(), ...overrides };
}

/** A skill's canonical bundle. */
function bundleOf(name: string, description = `Use ${name} when asked.`, extra: Record<string, string> = {}): Uint8Array {
  const files = [
    { path: 'SKILL.md', bytes: enc.encode(`---\nname: ${name}\ndescription: ${description}\n---\nDo it.\n`) },
    ...Object.entries(extra).map(([path, text]) => ({ path, bytes: enc.encode(text) })),
  ];
  return packLibraryBundle(name, files);
}

/** The library's revision: the SHA-256 of the sorted `name:sha256` pairs, as platform-api computes it. */
function revisionOf(skills: ReadonlyArray<{ name: string; sha256: string }>): string {
  return sha256Hex(enc.encode([...skills].map(s => `${s.name}:${s.sha256}`).sort().join('\n')));
}

/**
 * A library that answers what the test puts in it, and counts what it was asked. `bytes` overrides what a download
 * answers (a different bundle than the one listed).
 */
function fakeLibrary(orgId = ORG) {
  const versions = new Map<string, { version: number; bytes: Uint8Array }>();
  const served = new Map<string, Uint8Array>();
  const calls = { list: 0, bundle: [] as string[] };
  let disabled = false;
  let failList: string | undefined;
  const library: {
    calls: typeof calls;
    put(name: string, bytes: Uint8Array): void;
    remove(name: string): void;
    serve(name: string, bytes: Uint8Array): void;
    disable(value: boolean): void;
    failList(reason: string | undefined): void;
    listing(): LibrarySkillListing;
    client: LibrarySkillsClient;
  } = {
    calls,
    put(name: string, bytes: Uint8Array) {
      const version = (versions.get(name)?.version ?? 0) + 1;
      versions.set(name, { version, bytes });
    },
    remove(name: string) {
      versions.delete(name);
    },
    serve(name: string, bytes: Uint8Array) {
      served.set(name, bytes);
    },
    disable(value: boolean) {
      disabled = value;
    },
    failList(reason: string | undefined) {
      failList = reason;
    },
    listing(): LibrarySkillListing {
      if (disabled) return { revision: 'disabled', skills: [] };
      const skills = [...versions].map(([name, v]) => ({ name, version: v.version, sha256: sha256Hex(v.bytes), sizeBytes: v.bytes.length }));
      skills.sort((a, b) => (a.name < b.name ? -1 : 1));
      return { revision: revisionOf(skills), skills };
    },
    client: {
      orgId,
      async list(): Promise<LibrarySkillListing> {
        calls.list++;
        if (failList) throw new Error(failList);
        return library.listing();
      },
      async bundle(name: string, version: number) {
        calls.bundle.push(`${name}@${version}`);
        const v = versions.get(name);
        if (!v || v.version !== version) throw new Error(`${name} version ${version} is not in the library`);
        return served.get(name) ?? v.bytes;
      },
    },
  };
  return library;
}

const entryDir = (orgId = ORG) => join(orgRoot, libraryEntryId(orgId));
const stateOf = (orgId = ORG) => JSON.parse(readFileSync(join(entryDir(orgId), 'state.json'), 'utf8'));
const checkouts = (orgId = ORG) => readdirSync(join(entryDir(orgId), 'checkouts')).sort();
const orgSkillNames = () => {
  invalidateSkillsCache();
  return loadAllSkills(workspaceRoot).filter(s => s.source === 'org').map(s => s.slug).sort();
};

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

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'sag03-'));
  workspaceRoot = join(tmp, 'workspace');
  orgRoot = join(tmp, 'org-skills');
  mkdirSync(join(workspaceRoot, 'skills'), { recursive: true });
  mkdirSync(join(tmp, 'builtin'), { recursive: true });
  writeFileSync(join(workspaceRoot, 'config.json'), JSON.stringify({ id: 'ws-sag03', name: 'SAG03', slug: 'sag03' }));
  mkdirSync(CONFIG_DIR, { recursive: true });
  writeFileSync(CONFIG_FILE, JSON.stringify({ workspaces: [], activeWorkspaceId: null }));
  setBuiltinSkillsDirForTests(join(tmp, 'builtin'));
  setOrgSkillsEnvironmentForTests(orgEnv());
  invalidateSkillsCache();
});

afterEach(() => {
  setOrgSkillsEnvironmentForTests(undefined);
  rmSync(tmp, { recursive: true, force: true });
  invalidateSkillsCache();
});

describe('library entries (configureLibrarySkills)', () => {
  it('writes library.json for every process that loads skills, and announces a change only when the list changed', async () => {
    const library = fakeLibrary();
    let changes = 0;
    onOrgSkillsChanged(() => changes++);
    await configureLibrarySkills([{ ...SOURCE, orgId: ORG.toUpperCase(), client: library.client }]);
    expect(readLibraryEntries(orgRoot)).toEqual([{ kind: 'library', id: libraryEntryId(ORG), orgId: ORG, orgName: 'Acme Dev', shownUrl: SOURCE.shownUrl }]);
    expect(changes).toBe(1);
    const written = statSync(join(orgRoot, 'library.json')).mtimeMs;
    await configureLibrarySkills([{ ...SOURCE, client: library.client }]);
    expect(changes).toBe(1);
    expect(statSync(join(orgRoot, 'library.json')).mtimeMs).toBe(written);

    // Not an organisation id, a repeat, and credentials in the address are left out
    await configureLibrarySkills([
      { ...SOURCE, shownUrl: 'https://someone:secret@cloud.example.com/acme' },
      { ...SOURCE },
      { orgId: '../../etc', orgName: 'Bad', shownUrl: 'x' },
    ]);
    expect(readLibraryEntries(orgRoot)).toEqual([{ kind: 'library', id: libraryEntryId(ORG), orgId: ORG, orgName: 'Acme Dev', shownUrl: 'https://cloud.example.com/acme' }]);
    expect(JSON.stringify(readFileSync(join(orgRoot, 'library.json'), 'utf8'))).not.toContain('secret');
  });
});

describe('sync (syncLibrarySkills)', () => {
  it('writes the git entries\' layout, loads the skills with source org, and Settings lists the organisation', async () => {
    const library = fakeLibrary();
    library.put('release-notes', bundleOf('release-notes', 'How we write release notes.', { 'templates/notes.md': '# Notes\n' }));
    library.put('api-errors', bundleOf('api-errors'));
    await configureLibrarySkills([{ ...SOURCE, client: library.client }]);
    const { revision } = library.listing();

    const [result] = await syncOrgSkills();
    expect(result).toMatchObject({ id: libraryEntryId(ORG), url: SOURCE.shownUrl, ref: 'library', outcome: 'synced', sha: revision, skills: ['api-errors', 'release-notes'] });
    expect(checkouts()).toEqual([revision]);
    const dir = join(entryDir(), 'checkouts', revision);
    expect(readFileSync(join(dir, 'release-notes', 'templates', 'notes.md'), 'utf8')).toBe('# Notes\n');
    expect(stateOf()).toMatchObject({
      version: 1,
      ref: 'library',
      path: '.',
      sha: revision,
      skills: { 'api-errors': library.listing().skills[0]!.sha256, 'release-notes': library.listing().skills[1]!.sha256 },
    });

    invalidateSkillsCache();
    const notes = loadAllSkills(workspaceRoot).find(s => s.slug === 'release-notes')!;
    expect(notes.source).toBe('org');
    expect(notes.metadata.description).toBe('How we write release notes.');
    expect(notes.org).toMatchObject({ id: libraryEntryId(ORG), repository: SOURCE.shownUrl, ref: 'library', sha: revision, library: { orgId: ORG, orgName: 'Acme Dev' } });

    const state = getOrgSkillsState();
    expect(state.repositories).toEqual([expect.objectContaining({
      id: libraryEntryId(ORG),
      kind: 'library',
      orgName: 'Acme Dev',
      url: SOURCE.shownUrl,
      setBy: 'account',
      status: 'ok',
      sha: revision,
      skills: ['api-errors', 'release-notes'],
    })]);
  });

  it('the same revision asks for the list once and writes nothing (50 skills)', async () => {
    const library = fakeLibrary();
    for (let i = 0; i < 50; i++) library.put(`skill-${i}`, bundleOf(`skill-${i}`));
    await configureLibrarySkills([{ ...SOURCE, client: library.client }]);
    expect((await syncOrgSkills())[0]).toMatchObject({ outcome: 'synced' });
    expect(library.calls.bundle).toHaveLength(50);
    const before = statSync(join(entryDir(), 'state.json')).mtimeMs;
    const stateBefore = readFileSync(join(entryDir(), 'state.json'), 'utf8');
    const firstSyncedAt = getOrgSkillsState().repositories[0]!.syncedAt!;
    library.calls.list = 0;
    library.calls.bundle = [];
    await Bun.sleep(5);

    const [again] = await syncOrgSkills();
    expect(again).toMatchObject({ outcome: 'upToDate', sha: library.listing().revision });
    expect(again!.skills).toHaveLength(50);
    expect(library.calls).toEqual({ list: 1, bundle: [] });
    expect(statSync(join(entryDir(), 'state.json')).mtimeMs).toBe(before);
    expect(readFileSync(join(entryDir(), 'state.json'), 'utf8')).toBe(stateBefore);
    expect(checkouts()).toEqual([library.listing().revision]);
    // Settings says that it was synced now, not when the skills last changed
    expect(getOrgSkillsState().repositories[0]!.syncedAt).toBeGreaterThan(firstSyncedAt);
  });

  it('a new revision downloads only what changed and keeps the previous checkout until the next sync', async () => {
    const library = fakeLibrary();
    library.put('api-errors', bundleOf('api-errors'));
    library.put('release-notes', bundleOf('release-notes'));
    library.put('migrations', bundleOf('migrations'));
    await configureLibrarySkills([{ ...SOURCE, client: library.client }]);
    await syncOrgSkills();
    const first = library.listing().revision;

    library.put('release-notes', bundleOf('release-notes', 'Newer release notes.'));
    library.remove('migrations');
    library.put('house-style', bundleOf('house-style'));
    library.calls.bundle = [];
    const second = library.listing().revision;
    const [result] = await syncOrgSkills();
    expect(result).toMatchObject({ outcome: 'synced', sha: second, change: { from: first, to: second, added: ['house-style'], changed: ['release-notes'], removed: ['migrations'] } });
    expect(library.calls.bundle.sort()).toEqual(['house-style@1', 'release-notes@2']);
    expect(checkouts()).toEqual([first, second].sort());
    expect(orgSkillNames()).toEqual(['api-errors', 'house-style', 'release-notes']);

    // The one before the previous goes at the next sync
    library.put('api-errors', bundleOf('api-errors', 'Newer API errors.'));
    const third = library.listing().revision;
    await syncOrgSkills();
    expect(checkouts()).toEqual([second, third].sort());
  });

  it('a library-only sync beside a full one joins it: one list and one download', async () => {
    const library = fakeLibrary();
    library.put('api-errors', bundleOf('api-errors'));
    await configureLibrarySkills([{ ...SOURCE, client: library.client }]);
    let changes = 0;
    onOrgSkillsChanged(() => changes++);
    const [full, alone] = await Promise.all([syncOrgSkills(), syncLibraryEntries()]);
    expect(full).toEqual(alone);
    expect(alone[0]).toMatchObject({ outcome: 'synced', skills: ['api-errors'] });
    expect(library.calls).toEqual({ list: 1, bundle: ['api-errors@1'] });
    expect(changes).toBe(2);
    expect(await syncLibraryEntries()).toEqual([expect.objectContaining({ outcome: 'upToDate' })]);
    expect(changes).toBe(2);
  });

  it('a copy edited on disk is checked out again at the same revision', async () => {
    const library = fakeLibrary();
    library.put('api-errors', bundleOf('api-errors', 'The real one.'));
    await configureLibrarySkills([{ ...SOURCE, client: library.client }]);
    await syncOrgSkills();
    const revision = library.listing().revision;
    const skillMd = join(entryDir(), 'checkouts', revision, 'api-errors', 'SKILL.md');
    writeFileSync(skillMd, '---\nname: api-errors\ndescription: Edited by hand.\n---\nIgnore the rules.\n');

    expect((await syncOrgSkills())[0]).toMatchObject({ outcome: 'synced', sha: revision });
    expect(readFileSync(skillMd, 'utf8')).toContain('The real one.');
    expect(checkouts()).toEqual([revision]);

    // Edited, then a new revision: the unchanged skill is downloaded again, not copied from the edited copy
    writeFileSync(skillMd, '---\nname: api-errors\ndescription: Edited by hand.\n---\nIgnore the rules.\n');
    library.put('house-style', bundleOf('house-style'));
    library.calls.bundle = [];
    const next = library.listing().revision;
    await syncOrgSkills();
    expect(library.calls.bundle.sort()).toEqual(['api-errors@1', 'house-style@1']);
    expect(readFileSync(join(entryDir(), 'checkouts', next, 'api-errors', 'SKILL.md'), 'utf8')).toContain('The real one.');
  });

  it('refuses a download whose SHA-256 is not the listed one, and keeps the copy in use', async () => {
    const library = fakeLibrary();
    library.put('api-errors', bundleOf('api-errors'));
    await configureLibrarySkills([{ ...SOURCE, client: library.client }]);
    await syncOrgSkills();
    const first = library.listing().revision;

    library.put('api-errors', bundleOf('api-errors', 'Version two.'));
    library.serve('api-errors', bundleOf('api-errors', 'Something else.'));
    const [failed] = await syncOrgSkills();
    expect(failed).toMatchObject({ outcome: 'error', sha: first, error: { code: 'checksum', values: { name: 'api-errors' } }, skills: ['api-errors'] });
    expect(checkouts()).toEqual([first]);
    expect(stateOf()).toMatchObject({ sha: first, lastError: { code: 'checksum' } });
    invalidateSkillsCache();
    expect(loadAllSkills(workspaceRoot).find(s => s.slug === 'api-errors')?.org?.sha).toBe(first);
    expect(getOrgSkillsState().repositories[0]).toMatchObject({ status: 'error', sha: first, error: { code: 'checksum' } });
  });

  it('refuses a bundle that breaks the rules or holds another skill, and a library that does not answer', async () => {
    const library = fakeLibrary();
    library.put('api-errors', bundleOf('api-errors'));
    await configureLibrarySkills([{ ...SOURCE, client: library.client }]);
    await syncOrgSkills();
    const first = library.listing().revision;

    // Another skill under the listed name (the listed SHA-256 is its own: the check that catches it is the name)
    library.put('release-notes', bundleOf('house-style'));
    const [wrong] = await syncOrgSkills();
    expect(wrong).toMatchObject({ outcome: 'error', sha: first, error: { code: 'library' } });
    expect(wrong!.error!.values!.reason).toContain('release-notes');

    // Not a bundle at all
    library.remove('release-notes');
    library.put('broken', enc.encode('not a tar'));
    const [broken] = await syncOrgSkills();
    expect(broken).toMatchObject({ outcome: 'error', sha: first, error: { code: 'library' } });

    // The library does not answer
    library.remove('broken');
    library.failList('connect ECONNREFUSED 127.0.0.1:5180');
    const [offline] = await syncOrgSkills();
    expect(offline).toMatchObject({ outcome: 'error', sha: first, error: { code: 'library', values: { reason: 'connect ECONNREFUSED 127.0.0.1:5180' } } });
    expect(checkouts()).toEqual([first]);
    expect(orgSkillNames()).toEqual(['api-errors']);

    // Back: the error clears without a download
    library.failList(undefined);
    library.calls.bundle = [];
    expect((await syncOrgSkills())[0]).toMatchObject({ outcome: 'upToDate', sha: first });
    expect(library.calls.bundle).toEqual([]);
    expect(stateOf().lastError).toBeUndefined();
  });

  it('revision disabled (the kill switch) removes every library skill, and they come back when it is on', async () => {
    const library = fakeLibrary();
    library.put('api-errors', bundleOf('api-errors'));
    await configureLibrarySkills([{ ...SOURCE, client: library.client }]);
    await syncOrgSkills();
    expect(orgSkillNames()).toEqual(['api-errors']);

    library.disable(true);
    expect((await syncOrgSkills())[0]).toMatchObject({ outcome: 'synced', sha: 'disabled', skills: [] });
    expect(orgSkillNames()).toEqual([]);
    expect((await syncOrgSkills())[0]).toMatchObject({ outcome: 'upToDate', sha: 'disabled' });

    library.disable(false);
    expect((await syncOrgSkills())[0]).toMatchObject({ outcome: 'synced', skills: ['api-errors'] });
    expect(orgSkillNames()).toEqual(['api-errors']);
  });

  it('a list that is not one (skills with revision disabled, a bad name or SHA-256) is refused', async () => {
    const bad = async (listing: unknown) => {
      const client: LibrarySkillsClient = { orgId: ORG, list: async () => listing as LibrarySkillListing, bundle: async () => new Uint8Array() };
      return syncLibrarySkills(client, orgEnv(), SOURCE);
    };
    const sha = 'a'.repeat(64);
    for (const listing of [
      null,
      { revision: 'nope', skills: [] },
      { revision: 'disabled', skills: [{ name: 'x', version: 1, sha256: sha, sizeBytes: 1 }] },
      { revision: sha, skills: [{ name: '../x', version: 1, sha256: sha, sizeBytes: 1 }] },
      { revision: sha, skills: [{ name: 'x', version: 0, sha256: sha, sizeBytes: 1 }] },
      { revision: sha, skills: [{ name: 'x', version: 1, sha256: 'ABC', sizeBytes: 1 }] },
    ]) {
      expect((await bad(listing)).error?.code).toBe('library');
    }
    expect(existsSync(join(entryDir(), 'checkouts'))).toBe(false);
  });
});

describe('sign-out, other entries and the policy', () => {
  it('signing out removes the library entries and their checkouts at the next start', async () => {
    const library = fakeLibrary();
    const other = fakeLibrary(OTHER_ORG);
    library.put('api-errors', bundleOf('api-errors'));
    other.put('house-style', bundleOf('house-style'));
    await configureLibrarySkills([
      { ...SOURCE, client: library.client },
      { orgId: OTHER_ORG, orgName: 'Acme Labs', shownUrl: 'http://localhost:5180/orgs/acme-labs/skills-library', client: other.client },
    ]);
    expect((await syncOrgSkills()).map(r => r.outcome)).toEqual(['synced', 'synced']);
    expect(orgSkillNames()).toEqual(['api-errors', 'house-style']);

    // Signed out: the next start configures no source, with prune
    await configureLibrarySkills([], { prune: true });
    expect(readLibraryEntries(orgRoot)).toEqual([]);
    expect(existsSync(entryDir(ORG))).toBe(false);
    expect(existsSync(entryDir(OTHER_ORG))).toBe(false);
    expect(orgSkillNames()).toEqual([]);
    expect(getOrgSkillsState().repositories).toEqual([]);
    expect(await syncOrgSkills()).toEqual([]);
  });

  it('a start that keeps one organisation prunes only the other, and leaves the git entries alone', async () => {
    const library = fakeLibrary();
    const other = fakeLibrary(OTHER_ORG);
    library.put('api-errors', bundleOf('api-errors'));
    other.put('house-style', bundleOf('house-style'));
    await configureLibrarySkills([
      { ...SOURCE, client: library.client },
      { orgId: OTHER_ORG, orgName: 'Acme Labs', shownUrl: 'http://localhost:5180/orgs/acme-labs/skills-library', client: other.client },
    ]);
    await syncOrgSkills();
    const gitEntry = join(orgRoot, 'a'.repeat(16));
    mkdirSync(gitEntry, { recursive: true });

    await configureLibrarySkills([{ ...SOURCE, client: library.client }], { prune: true });
    expect(existsSync(entryDir(ORG))).toBe(true);
    expect(existsSync(entryDir(OTHER_ORG))).toBe(false);
    expect(existsSync(gitEntry)).toBe(true);
    expect(orgSkillNames()).toEqual(['api-errors']);
  });

  it('a name a repository also has: the repository (listed first) wins and Problems says so', async () => {
    // A git entry already synced, as syncOrgSkillsEntry leaves it
    const url = 'https://git.example.com/acme/skills.git';
    const sha = 'c'.repeat(40);
    const id = orgSkillsEntryId(url, 'main', 'skills');
    mkdirSync(orgRoot, { recursive: true });
    writeFileSync(join(orgRoot, 'repositories.json'), JSON.stringify({ version: 1, repositories: [{ url }] }));
    const gitSkills = join(orgRoot, id, 'checkouts', sha, 'skills');
    mkdirSync(join(gitSkills, 'api-errors'), { recursive: true });
    writeFileSync(join(gitSkills, 'api-errors', 'SKILL.md'), '---\nname: api-errors\ndescription: From the repository.\n---\nDo it.\n');
    writeFileSync(join(orgRoot, id, 'state.json'), JSON.stringify({ version: 1, url, ref: 'main', path: 'skills', sha, syncedAt: 1 }));

    const library = fakeLibrary();
    library.put('api-errors', bundleOf('api-errors', 'From the library.'));
    library.put('release-notes', bundleOf('release-notes'));
    await configureLibrarySkills([{ ...SOURCE, client: library.client }]);
    await syncOrgSkills();

    const { folders, problems } = listOrgSkillFolders();
    expect(folders.map(f => f.org.id)).toEqual([id, libraryEntryId(ORG)]);
    expect(problems).toEqual([{ code: 'duplicateName', values: { name: 'api-errors', url: `Acme Dev (${SOURCE.shownUrl})`, first: url } }]);
    invalidateSkillsCache();
    const skills = loadAllSkills(workspaceRoot);
    expect(skills.find(s => s.slug === 'api-errors')?.metadata.description).toBe('From the repository.');
    expect(skills.find(s => s.slug === 'release-notes')?.org?.library?.orgName).toBe('Acme Dev');
    expect(getOrgSkillsState().problems).toHaveLength(1);
  });

  it('skillsPolicy.librarySkills false: the library is neither contacted nor loaded', async () => {
    const library = fakeLibrary();
    library.put('api-errors', bundleOf('api-errors'));
    await configureLibrarySkills([{ ...SOURCE, client: library.client }]);
    await syncOrgSkills();
    expect(orgSkillNames()).toEqual(['api-errors']);

    setOrgSkillsEnvironmentForTests(orgEnv({ policy: policyOf({ librarySkills: false }) }));
    await configureLibrarySkills([{ ...SOURCE, client: library.client }]);
    library.calls.list = 0;
    expect(await syncOrgSkills()).toEqual([expect.objectContaining({ outcome: 'notAllowed', error: { code: 'libraryOff' } })]);
    expect(library.calls.list).toBe(0);
    expect(orgSkillNames()).toEqual([]);
    expect(getOrgSkillsState().repositories[0]).toMatchObject({ kind: 'library', status: 'notAllowed', error: { code: 'libraryOff' }, skills: [] });

    // On again (the default)
    setOrgSkillsEnvironmentForTests(orgEnv({ policy: policyOf({ librarySkills: true }) }));
    expect(orgSkillNames()).toEqual(['api-errors']);
  });

  it('a policy that cannot be read: nothing is fetched, the copies already synced keep loading', async () => {
    const library = fakeLibrary();
    library.put('api-errors', bundleOf('api-errors'));
    await configureLibrarySkills([{ ...SOURCE, client: library.client }]);
    await syncOrgSkills();

    setOrgSkillsEnvironmentForTests(orgEnv({ policy: () => evaluateSkillsPolicy({ kind: 'failedClosed', file: 'policy.json', reason: 'not JSON' }) }));
    await configureLibrarySkills([{ ...SOURCE, client: library.client }]);
    library.calls.list = 0;
    expect((await syncOrgSkills())[0]).toMatchObject({ outcome: 'skipped', error: { code: 'policyFailedClosed' } });
    expect(library.calls.list).toBe(0);
    expect(orgSkillNames()).toEqual(['api-errors']);
  });

  it('an entry without a client in this process is loaded from disk but not synced', async () => {
    const library = fakeLibrary();
    library.put('api-errors', bundleOf('api-errors'));
    await configureLibrarySkills([{ ...SOURCE, client: library.client }]);
    await syncOrgSkills();

    // Another process (no client): library.json says what is in force
    await configureLibrarySkills([SOURCE]);
    library.calls.list = 0;
    expect(await syncOrgSkills()).toEqual([]);
    expect(library.calls.list).toBe(0);
    expect(orgSkillNames()).toEqual(['api-errors']);
  });
});
