/**
 * SKL-03 (#180): install, update, uninstall and Add from GitHub URL.
 *
 * - Install writes exactly the previewed files into Global or Project, with a marker;
 * - Project needs an open, trusted folder;
 * - a same-named skill that did not come from the marketplace is never overwritten;
 * - an edited install is Modified locally, and Update/Uninstall then need `force`;
 * - Check for updates compares the folder's tree sha upstream;
 * - a GitHub folder link resolves to one skill and installs only that folder.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  GITHUB_API_URL_ENV,
  GITHUB_RAW_URL_ENV,
  annotateMarketplaceInstalls,
  findMarketplaceSkill,
  installMarketplaceSkill,
  listMarketplaceInstalls,
  readMarker,
  rememberMarketplaceSkills,
  resetMarketplacePreviews,
  resolveGitHubSkillUrl,
  resolveSkillDetail,
  uninstallMarketplaceSkill,
  updateMarketplaceSkill,
  type InstallerContext,
  type MarketplaceSkill,
} from '../index.ts';
import { startFakeGitHub, type FakeGitHub } from './fake-github.ts';

const PDF_MD = '---\nname: pdf\ndescription: Read, merge and fill PDF files\nlicense: Apache-2.0\n---\n\n# PDF\n\nUse pypdf.\n';

let gh: FakeGitHub;
let root: string;
let ctx: InstallerContext;
let globalDir: string;
let project: string;
const savedEnv: Record<string, string | undefined> = {};

const PDF: MarketplaceSkill = {
  key: 'anthropic/skills/pdf', // gitleaks:allow: a test value, not a secret (OPS-05)
  id: 'skills/pdf',
  sourceId: 'anthropic',
  sourceName: 'Anthropic',
  tier: 'official',
  kind: 'skill',
  name: 'pdf',
  displayName: 'Pdf',
  description: 'PDF files',
  location: 'https://github.com/anthropics/skills/tree/HEAD/skills/pdf',
  locationKey: 'github.com/anthropics/skills/skills/pdf',
};

const listDir = (dir: string) => (existsSync(dir) ? readdirSync(dir).sort() : []);

beforeAll(async () => {
  for (const key of [GITHUB_API_URL_ENV, GITHUB_RAW_URL_ENV]) savedEnv[key] = process.env[key];
  gh = await startFakeGitHub({});
});

afterAll(async () => {
  await gh.close();
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

beforeEach(() => {
  gh.useEnv();
  gh.rateLimited = false;
  gh.requests = [];
  gh.tamper.clear();
  gh.repos = {
    'anthropics/skills': {
      'skills/pdf/SKILL.md': PDF_MD,
      'skills/pdf/scripts/fill.py': 'print("fill")\n',
      'skills/docx/SKILL.md': '---\nname: docx\ndescription: Word documents\n---\n',
    },
    'someone/toolbox': {
      'README.md': 'A repo with several skills',
      'skills/notes/SKILL.md': '---\nname: notes\ndescription: Takes notes\n---\n# Notes\n',
      'skills/notes/template.md': '- [ ] item\n',
      'skills/other/SKILL.md': '---\nname: other\ndescription: Not this one\n---\n',
      'empty/README.md': 'no skill here',
    },
  };
  root = mkdtempSync(join(tmpdir(), 'skill-install-'));
  globalDir = join(root, 'home/.nexgile/skills');
  project = join(root, 'project');
  mkdirSync(project, { recursive: true });
  ctx = {
    previewRoot: join(root, 'previews'),
    skillsDirs: { global: globalDir },
    projectRoot: project,
    trustAllFolders: true,
  };
  resetMarketplacePreviews();
  rememberMarketplaceSkills([PDF]);
});

afterEach(() => {
  resetMarketplacePreviews();
  rmSync(root, { recursive: true, force: true });
});

describe('installMarketplaceSkill', () => {
  it('installs exactly the previewed files into Global, with a marker', async () => {
    const preview = await resolveSkillDetail(PDF.key, ctx);
    expect(preview.ok).toBe(true);
    const result = await installMarketplaceSkill({ key: PDF.key, scope: 'global' }, ctx);
    expect(result).toMatchObject({ ok: true, name: 'pdf', scope: 'global', skillPath: join(globalDir, 'pdf'), installKey: 'github:anthropics/skills/skills/pdf' });
    expect(listDir(join(globalDir, 'pdf'))).toEqual(['.nexgile-skill.json', 'SKILL.md', 'scripts']);
    expect(readFileSync(join(globalDir, 'pdf/SKILL.md'), 'utf-8')).toBe(PDF_MD);
    expect(readFileSync(join(globalDir, 'pdf/scripts/fill.py'), 'utf-8')).toBe('print("fill")\n');
    const marker = readMarker(join(globalDir, 'pdf'))!;
    expect(marker).toMatchObject({ version: 1, key: PDF.key, name: 'pdf', sourceId: 'anthropic', repo: 'anthropics/skills', path: 'skills/pdf' });
    expect(marker.commitSha).toBe(preview.ok ? preview.detail.commitSha : '');
    expect(Object.keys(marker.files).sort()).toEqual(['SKILL.md', 'scripts/fill.py']);
    // The staging folder beside the skills folder is gone
    expect(listDir(join(root, 'home/.nexgile'))).toEqual(['skills']);
  });

  it('installs the previewed version even if the source changed after the preview', async () => {
    await resolveSkillDetail(PDF.key, ctx);
    gh.repos['anthropics/skills']!['skills/pdf/SKILL.md'] = PDF_MD.replace('pypdf', 'pdfplumber');
    const raws = gh.requests.filter(r => r.path.startsWith('/raw/')).length;
    expect((await installMarketplaceSkill({ key: PDF.key, scope: 'global' }, ctx)).ok).toBe(true);
    expect(readFileSync(join(globalDir, 'pdf/SKILL.md'), 'utf-8')).toContain('pypdf');
    expect(gh.requests.filter(r => r.path.startsWith('/raw/')).length).toBe(raws);
  });

  it('installs into the project folder and lists it as Project', async () => {
    const result = await installMarketplaceSkill({ key: PDF.key, scope: 'project' }, ctx);
    expect(result).toMatchObject({ ok: true, scope: 'project', skillPath: join(project, '.nexgile/skills/pdf') });
    expect(existsSync(join(project, '.nexgile/skills/pdf/SKILL.md'))).toBe(true);
    expect(listDir(globalDir)).toEqual([]);
    const states = await listMarketplaceInstalls(ctx);
    expect(states.map(s => [s.name, s.scope, s.modifiedLocally])).toEqual([['pdf', 'project', false]]);
    const [annotated] = annotateMarketplaceInstalls([PDF], states);
    expect(annotated!.installed).toEqual(['project']);
  });

  it('keeps working with installs in the older .agents/skills folders (NAM-06)', async () => {
    const legacyGlobal = join(root, 'home/.agents/skills');
    const legacyCtx: InstallerContext = { ...ctx, skillsDirs: { global: globalDir, legacyGlobal, project: p => join(p, '.nexgile/skills'), legacyProject: p => join(p, '.agents/skills') } };
    // An install made before NAM-06, in ~/.agents/skills
    const old = await installMarketplaceSkill({ key: PDF.key, scope: 'global' }, { ...ctx, skillsDirs: { global: legacyGlobal } });
    expect(old.ok && old.skillPath).toBe(join(legacyGlobal, 'pdf'));
    // Listed where it is, not installed a second time, uninstalled from there
    const states = await listMarketplaceInstalls(legacyCtx);
    expect(states.map(s => [s.name, s.scope, s.skillPath])).toEqual([['pdf', 'global', join(legacyGlobal, 'pdf')]]);
    const again = await installMarketplaceSkill({ key: PDF.key, scope: 'global' }, legacyCtx);
    expect(!again.ok && again.error.code).toBe('conflict');
    expect(existsSync(join(globalDir, 'pdf'))).toBe(false);
    const installKey = states[0]!.installKey;
    expect((await uninstallMarketplaceSkill({ installKey, scope: 'global' }, legacyCtx)).ok).toBe(true);
    expect(existsSync(join(legacyGlobal, 'pdf'))).toBe(false);
    // A new install goes to the .nexgile folder; a folder install too
    expect((await installMarketplaceSkill({ key: PDF.key, scope: 'global' }, legacyCtx)).ok && existsSync(join(globalDir, 'pdf/SKILL.md'))).toBe(true);
    expect((await installMarketplaceSkill({ key: PDF.key, scope: 'project' }, legacyCtx)).ok && existsSync(join(project, '.nexgile/skills/pdf/SKILL.md'))).toBe(true);
  });

  it('refuses Project without an open, trusted folder', async () => {
    const none = await installMarketplaceSkill({ key: PDF.key, scope: 'project' }, { ...ctx, projectRoot: undefined });
    expect(!none.ok && none.error.code).toBe('unsupported');
    const untrusted = await installMarketplaceSkill({ key: PDF.key, scope: 'project' }, { ...ctx, trustAllFolders: false });
    expect(!untrusted.ok && untrusted.error.code).toBe('unsupported');
    expect(existsSync(join(project, '.nexgile'))).toBe(false);
  });

  it('never overwrites a same-named skill that did not come from the marketplace', async () => {
    mkdirSync(join(globalDir, 'pdf'), { recursive: true });
    writeFileSync(join(globalDir, 'pdf/SKILL.md'), '---\nname: pdf\ndescription: Mine\n---\n');
    const result = await installMarketplaceSkill({ key: PDF.key, scope: 'global' }, ctx);
    expect(!result.ok && result.error.code).toBe('conflict');
    expect(!result.ok && result.error.message).toContain('was not installed from the marketplace');
    expect(readFileSync(join(globalDir, 'pdf/SKILL.md'), 'utf-8')).toContain('Mine');
    expect(listDir(join(globalDir, 'pdf'))).toEqual(['SKILL.md']);
  });

  it('refuses a second install of the same skill (Use Update)', async () => {
    expect((await installMarketplaceSkill({ key: PDF.key, scope: 'global' }, ctx)).ok).toBe(true);
    const again = await installMarketplaceSkill({ key: PDF.key, scope: 'global' }, ctx);
    expect(!again.ok && again.error.code).toBe('conflict');
    expect(!again.ok && again.error.message).toContain('Use Update');
  });

  it('refuses unknown keys and scopes', async () => {
    const unknown = await installMarketplaceSkill({ key: 'anthropic/skills/nope', scope: 'global' }, ctx); // gitleaks:allow: a test value, not a secret (OPS-05)
    expect(!unknown.ok && unknown.error.code).toBe('not_found');
    const scope = await installMarketplaceSkill({ key: PDF.key, scope: 'workspace' as never }, ctx);
    expect(!scope.ok && scope.error.code).toBe('validation');
    expect(listDir(globalDir)).toEqual([]);
  });

  it('stops on a tampered download and installs nothing', async () => {
    gh.tamper.add('anthropics/skills/skills/pdf/scripts/fill.py');
    const result = await installMarketplaceSkill({ key: PDF.key, scope: 'global' }, ctx);
    expect(!result.ok && result.error.code).toBe('validation');
    expect(listDir(globalDir)).toEqual([]);
  });
});

describe('Modified locally, Update and Uninstall', () => {
  const installKey = 'github:anthropics/skills/skills/pdf';

  it('marks an edited install Modified locally, and Update asks before discarding it', async () => {
    await installMarketplaceSkill({ key: PDF.key, scope: 'global' }, ctx);
    writeFileSync(join(globalDir, 'pdf/SKILL.md'), `${PDF_MD}\nMy note.\n`);
    const [state] = await listMarketplaceInstalls(ctx);
    expect(state!.modifiedLocally).toBe(true);
    expect(annotateMarketplaceInstalls([PDF], [state!])[0]!.modifiedLocally).toBe(true);

    const refused = await updateMarketplaceSkill({ installKey, scope: 'global' }, ctx);
    expect(!refused.ok && refused.error.code).toBe('modified_locally');
    expect(readFileSync(join(globalDir, 'pdf/SKILL.md'), 'utf-8')).toContain('My note.');

    const forced = await updateMarketplaceSkill({ installKey, scope: 'global', force: true }, ctx);
    expect(forced.ok).toBe(true);
    expect(readFileSync(join(globalDir, 'pdf/SKILL.md'), 'utf-8')).toBe(PDF_MD);
    expect((await listMarketplaceInstalls(ctx))[0]!.modifiedLocally).toBe(false);
  });

  it('a new file counts as a local change too', async () => {
    await installMarketplaceSkill({ key: PDF.key, scope: 'global' }, ctx);
    writeFileSync(join(globalDir, 'pdf/extra.md'), 'added');
    expect((await listMarketplaceInstalls(ctx))[0]!.modifiedLocally).toBe(true);
  });

  it('Check for updates says why it could not ask GitHub, not that nothing is new', async () => {
    await installMarketplaceSkill({ key: PDF.key, scope: 'global' }, ctx);
    gh.rateLimited = true;
    const [limited] = await listMarketplaceInstalls({ ...ctx, checkRemote: true });
    expect(limited!.updateAvailable).toBeUndefined();
    expect(limited!.updateError).toMatchObject({ code: 'rate_limited', details: { resetAt: new Date(1_900_000_000 * 1000).toISOString() } });
    // Listing them without a check asks nobody
    expect((await listMarketplaceInstalls(ctx))[0]!.updateError).toBeUndefined();

    gh.rateLimited = false;
    delete gh.repos['anthropics/skills'];
    const [gone] = await listMarketplaceInstalls({ ...ctx, checkRemote: true });
    expect(gone!.updateAvailable).toBeUndefined();
    expect(gone!.updateError!.code).toBe('not_found');
  });

  it('Check for updates finds a new upstream version and Update installs it', async () => {
    await installMarketplaceSkill({ key: PDF.key, scope: 'global' }, ctx);
    expect((await listMarketplaceInstalls({ ...ctx, checkRemote: true }))[0]!.updateAvailable).toBe(false);
    // A change elsewhere in the repository is not an update of this skill
    gh.repos['anthropics/skills']!['skills/docx/SKILL.md'] += '\nMore.\n';
    expect((await listMarketplaceInstalls({ ...ctx, checkRemote: true }))[0]!.updateAvailable).toBe(false);

    gh.repos['anthropics/skills']!['skills/pdf/SKILL.md'] = PDF_MD.replace('pypdf', 'pdfplumber');
    gh.repos['anthropics/skills']!['skills/pdf/new.md'] = 'new file';
    const [state] = await listMarketplaceInstalls({ ...ctx, checkRemote: true });
    expect(state!.updateAvailable).toBe(true);

    const updated = await updateMarketplaceSkill({ installKey, scope: 'global' }, ctx);
    expect(updated).toMatchObject({ ok: true, action: 'update', name: 'pdf' });
    expect(readFileSync(join(globalDir, 'pdf/SKILL.md'), 'utf-8')).toContain('pdfplumber');
    expect(listDir(join(globalDir, 'pdf'))).toEqual(['.nexgile-skill.json', 'SKILL.md', 'new.md', 'scripts']);
    const after = (await listMarketplaceInstalls({ ...ctx, checkRemote: true }))[0]!;
    expect(after.updateAvailable).toBe(false);
    expect(after.modifiedLocally).toBe(false);
    expect(listDir(join(root, 'home/.nexgile'))).toEqual(['skills']);
  });

  it('refuses an update that renames the skill upstream', async () => {
    await installMarketplaceSkill({ key: PDF.key, scope: 'global' }, ctx);
    gh.repos['anthropics/skills']!['skills/pdf/SKILL.md'] = PDF_MD.replace('name: pdf', 'name: pdf-tools');
    const result = await updateMarketplaceSkill({ installKey, scope: 'global' }, ctx);
    expect(!result.ok && result.error.code).toBe('validation');
    expect(readFileSync(join(globalDir, 'pdf/SKILL.md'), 'utf-8')).toBe(PDF_MD);
  });

  it('uninstalls only its own install, asking first when it was edited', async () => {
    await installMarketplaceSkill({ key: PDF.key, scope: 'global' }, ctx);
    await installMarketplaceSkill({ key: PDF.key, scope: 'project' }, ctx);
    writeFileSync(join(globalDir, 'pdf/SKILL.md'), 'edited');
    const refused = await uninstallMarketplaceSkill({ installKey, scope: 'global' }, ctx);
    expect(!refused.ok && refused.error.code).toBe('modified_locally');
    expect(existsSync(join(globalDir, 'pdf'))).toBe(true);

    expect((await uninstallMarketplaceSkill({ installKey, scope: 'global', force: true }, ctx)).ok).toBe(true);
    expect(existsSync(join(globalDir, 'pdf'))).toBe(false);
    // The Project copy is a separate install and stays
    expect(existsSync(join(project, '.nexgile/skills/pdf/SKILL.md'))).toBe(true);
    const missing = await uninstallMarketplaceSkill({ installKey, scope: 'global' }, ctx);
    expect(!missing.ok && missing.error.code).toBe('not_found');
  });

  it('never touches a skill without a marker, even with its installKey asked for', async () => {
    mkdirSync(join(globalDir, 'pdf'), { recursive: true });
    writeFileSync(join(globalDir, 'pdf/SKILL.md'), 'mine');
    const result = await uninstallMarketplaceSkill({ installKey, scope: 'global', force: true }, ctx);
    expect(!result.ok && result.error.code).toBe('not_found');
    expect(readFileSync(join(globalDir, 'pdf/SKILL.md'), 'utf-8')).toBe('mine');
    expect(await listMarketplaceInstalls(ctx)).toEqual([]);
  });

  it('finds an installed skill by key after the catalog is forgotten (preview from Installed)', async () => {
    await installMarketplaceSkill({ key: PDF.key, scope: 'global' }, ctx);
    resetMarketplacePreviews();
    const found = findMarketplaceSkill(PDF.key, ctx);
    expect(found).toMatchObject({ key: PDF.key, name: 'pdf', sourceId: 'anthropic', tier: 'official', location: PDF.location });
    const detail = await resolveSkillDetail(PDF.key, ctx);
    expect(detail.ok).toBe(true);
  });
});

describe('Add from GitHub URL', () => {
  it('SKL-03-16: finds the folder behind a branch with a slash, a tag, a commit and a trailing slash', async () => {
    gh.refs["someone/toolbox"] = ['main', 'feature/new-notes', 'v1.0'];
    try {
      const slashed = await resolveGitHubSkillUrl('https://github.com/someone/toolbox/tree/feature/new-notes/skills/notes');
      expect(slashed.ok && slashed.skill.key).toBe('github-url/someone/toolbox/skills/notes');
      expect(slashed.ok && slashed.skill.location).toBe('https://github.com/someone/toolbox/tree/feature%2Fnew-notes/skills/notes');
      if (slashed.ok) {
        const detail = await resolveSkillDetail(slashed.skill.key, ctx);
        expect(detail.ok && detail.detail.files.map(f => f.path).sort()).toEqual(['SKILL.md', 'template.md']);
      }
      for (const url of [
        'https://github.com/someone/toolbox/tree/v1.0/skills/notes',
        `https://github.com/someone/toolbox/tree/${'a'.repeat(40)}/skills/notes`,
        'https://github.com/someone/toolbox/tree/main/skills/notes/',
        'https://github.com/someone/toolbox/tree/main/skills/notes?tab=readme-ov-file',
      ]) {
        const result = await resolveGitHubSkillUrl(url);
        expect(result.ok && result.skill.key).toBe('github-url/someone/toolbox/skills/notes');
      }
      // A branch that does not exist is "not found", not a network failure
      const missing = await resolveGitHubSkillUrl('https://github.com/someone/toolbox/tree/no-such-branch/skills/notes');
      expect(!missing.ok && missing.error.code).toBe('not_found');
    } finally {
      delete gh.refs["someone/toolbox"];
    }
  });

  it('resolves a folder link, previews it and installs only that folder', async () => {
    const resolved = await resolveGitHubSkillUrl('https://github.com/someone/toolbox/tree/main/skills/notes');
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;
    expect(resolved.skill).toMatchObject({ key: 'github-url/someone/toolbox/skills/notes', sourceId: 'github-url', tier: 'community', name: 'notes', description: 'Takes notes', author: 'someone' });

    const detail = await resolveSkillDetail(resolved.skill.key, ctx);
    expect(detail.ok && detail.detail.files.map(f => f.path).sort()).toEqual(['SKILL.md', 'template.md']);
    expect(detail.ok && detail.detail.warnings).toEqual([{ code: 'unverified' }]);

    const result = await installMarketplaceSkill({ key: resolved.skill.key, scope: 'global' }, ctx);
    expect(result.ok).toBe(true);
    expect(listDir(globalDir)).toEqual(['notes']);
    expect(listDir(join(globalDir, 'notes'))).toEqual(['.nexgile-skill.json', 'SKILL.md', 'template.md']);
    expect(readMarker(join(globalDir, 'notes'))).toMatchObject({ sourceId: 'github-url', repo: 'someone/toolbox', path: 'skills/notes', ref: 'main' });
  });

  it('refuses links that are not GitHub folders, and folders without SKILL.md', async () => {
    for (const url of ['http://github.com/someone/toolbox', 'https://gitlab.com/someone/toolbox', 'https://github.com/someone/toolbox/issues/1', 'https://github.com/someone/../x', 'not a url']) {
      const result = await resolveGitHubSkillUrl(url);
      expect(!result.ok && result.error.code).toBe('unsupported');
    }
    // A link to the SKILL.md file itself means its folder
    const blob = await resolveGitHubSkillUrl('https://github.com/someone/toolbox/blob/main/skills/notes/SKILL.md');
    expect(blob.ok && blob.skill.key).toBe('github-url/someone/toolbox/skills/notes');
    const empty = await resolveGitHubSkillUrl('https://github.com/someone/toolbox/tree/main/empty');
    expect(!empty.ok && empty.error).toMatchObject({ code: 'not_found', message: 'No SKILL.md found at that location.' });
    const missing = await resolveGitHubSkillUrl('https://github.com/nobody/nothing');
    expect(!missing.ok && missing.error.code).toBe('not_found');
  });
});
