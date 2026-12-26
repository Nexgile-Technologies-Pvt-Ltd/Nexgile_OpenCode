/**
 * SKL-02 (#179): skill detail preview before install.
 *
 * - a preview downloads the skill to a temporary folder only; skills folders are unchanged;
 * - it shows SKILL.md as-is, the file list with sizes, the license, the pinned commit;
 * - a skill with scripts says so ("Includes scripts"), an unverified one is flagged;
 * - the app names a skill by key only; unknown keys, non-GitHub sources, a folder
 *   without SKILL.md, a bad name, unsafe paths and a tampered download are refused;
 * - GitHub's rate limit comes back with its reset time.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  GITHUB_API_URL_ENV,
  GITHUB_RAW_URL_ENV,
  getPinnedPreview,
  parseGitHubUrl,
  rememberMarketplaceSkills,
  resetMarketplacePreviews,
  resolveSkillDetail,
  type MarketplaceSkill,
} from '../index.ts';
import { isScriptPath, unsafePathReason, validateFolderListing } from '../validate.ts';
import { startFakeGitHub, type FakeGitHub } from './fake-github.ts';

const PDF_MD = '---\nname: pdf\ndescription: Read, merge and fill PDF files\nlicense: Apache-2.0\n---\n\n# PDF\n\nUse pypdf.\n';

let gh: FakeGitHub;
let previewRoot: string;
let skillsHome: string;
const savedEnv: Record<string, string | undefined> = {};

function skill(partial: Partial<MarketplaceSkill> & { key: string; location: string }): MarketplaceSkill {
  return {
    id: partial.key,
    sourceId: 'anthropic',
    sourceName: 'Anthropic',
    tier: 'official',
    kind: 'skill',
    name: partial.key.split('/').pop()!,
    displayName: partial.key,
    description: 'A skill',
    locationKey: partial.location.toLowerCase(),
    ...partial,
  };
}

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
  gh.tokenRefused = false;
  gh.requests = [];
  gh.tamper.clear();
  gh.repos = {
    'anthropics/skills': {
      'skills/pdf/SKILL.md': PDF_MD,
      'skills/pdf/reference.md': '# Reference\n'.repeat(100),
      'skills/pdf/scripts/fill.py': 'print("fill")\n',
      'skills/docx/SKILL.md': '---\nname: docx\ndescription: Word documents\n---\n# docx\n',
      'skills/renamed/SKILL.md': '---\nname: other-name\ndescription: Folder and name differ\n---\n',
      'skills/bad-name/SKILL.md': '---\nname: Bad Name\ndescription: Not a valid name\n---\n',
      'skills/no-skill/README.md': 'not a skill',
      'skills/marker/SKILL.md': '---\nname: marker\ndescription: Ships a marker\n---\n',
      'skills/marker/.nexgile-skill.json': '{}',
    },
    'someone/notes': {
      'SKILL.md': '---\nname: notes\ndescription: Takes notes\n---\n',
    },
  };
  previewRoot = mkdtempSync(join(tmpdir(), 'skill-previews-'));
  skillsHome = mkdtempSync(join(tmpdir(), 'skills-home-'));
  resetMarketplacePreviews();
});

afterEach(() => {
  resetMarketplacePreviews();
  rmSync(previewRoot, { recursive: true, force: true });
  rmSync(skillsHome, { recursive: true, force: true });
});

const PDF = skill({ key: 'anthropic/skills/pdf', location: 'https://github.com/anthropics/skills/tree/HEAD/skills/pdf', name: 'pdf', displayName: 'Pdf', author: 'Anthropic' }); // gitleaks:allow: a test value, not a secret (OPS-05)

describe('resolveSkillDetail', () => {
  it('pins the skill to a commit and downloads it to a temp folder only', async () => {
    rememberMarketplaceSkills([PDF]);
    const result = await resolveSkillDetail(PDF.key, { previewRoot });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { detail } = result;
    expect(detail.skillMd).toBe(PDF_MD);
    expect(detail.skill.license).toBe('Apache-2.0');
    expect(detail.skill.name).toBe('pdf');
    expect(detail.commitSha).toMatch(/^[0-9a-f]{40}$/);
    expect(detail.installKey).toBe('github:anthropics/skills/skills/pdf');
    expect(detail.files.map(f => f.path).sort()).toEqual(['SKILL.md', 'reference.md', 'scripts/fill.py']);
    expect(detail.files.find(f => f.path === 'reference.md')?.size).toBe('# Reference\n'.length * 100);
    expect(detail.totalBytes).toBe(detail.files.reduce((sum, f) => sum + f.size, 0));

    // Downloaded to the preview folder, byte for byte
    const pin = getPinnedPreview(PDF.key)!;
    expect(pin.dir.startsWith(previewRoot)).toBe(true);
    expect(readFileSync(join(pin.dir, 'scripts/fill.py'), 'utf-8')).toBe('print("fill")\n');
    expect(readFileSync(join(pin.dir, 'SKILL.md'), 'utf-8')).toBe(PDF_MD);
    // Nothing else was written: the skills folders (none here) stay as they were
    expect(readdirSync(skillsHome)).toEqual([]);
    expect(readdirSync(previewRoot)).toHaveLength(1);
  });

  it('says "Includes scripts" for a skill with scripts and not for one without', async () => {
    const docx = skill({ key: 'anthropic/skills/docx', location: 'https://github.com/anthropics/skills/tree/HEAD/skills/docx' }); // gitleaks:allow: a test value, not a secret (OPS-05)
    rememberMarketplaceSkills([PDF, docx]);
    const withScripts = await resolveSkillDetail(PDF.key, { previewRoot });
    const without = await resolveSkillDetail(docx.key, { previewRoot });
    expect(withScripts.ok && withScripts.detail.hasScripts).toBe(true);
    expect(withScripts.ok && withScripts.detail.warnings).toEqual([{ code: 'scripts' }]);
    expect(without.ok && without.detail.hasScripts).toBe(false);
    expect(without.ok && without.detail.warnings).toEqual([]);
  });

  it('flags an unverified community skill and a folder whose name differs from SKILL.md', async () => {
    const notes = skill({ key: 'smithery/someone/notes', location: 'https://github.com/someone/notes', sourceId: 'smithery', sourceName: 'Smithery', tier: 'community' });
    const renamed = skill({ key: 'anthropic/skills/renamed', location: 'https://github.com/anthropics/skills/tree/HEAD/skills/renamed' });
    rememberMarketplaceSkills([notes, renamed]);
    const a = await resolveSkillDetail(notes.key, { previewRoot });
    expect(a.ok && a.detail.warnings).toEqual([{ code: 'unverified' }]);
    const b = await resolveSkillDetail(renamed.key, { previewRoot });
    expect(b.ok && b.detail.warnings).toEqual([{ code: 'nameMismatch', folder: 'renamed', name: 'other-name' }]);
    expect(b.ok && b.detail.skill.name).toBe('other-name');
  });

  it('reuses the pinned download for the same commit and replaces it after a change', async () => {
    rememberMarketplaceSkills([PDF]);
    await resolveSkillDetail(PDF.key, { previewRoot });
    const first = getPinnedPreview(PDF.key)!;
    const raws = gh.requests.filter(r => r.path.startsWith('/raw/')).length;
    await resolveSkillDetail(PDF.key, { previewRoot });
    expect(getPinnedPreview(PDF.key)!.dir).toBe(first.dir);
    expect(gh.requests.filter(r => r.path.startsWith('/raw/')).length).toBe(raws);

    gh.repos['anthropics/skills']!['skills/pdf/SKILL.md'] = PDF_MD.replace('Use pypdf.', 'Use pdfplumber.');
    const changed = await resolveSkillDetail(PDF.key, { previewRoot });
    expect(changed.ok && changed.detail.skillMd).toContain('pdfplumber');
    expect(changed.ok && changed.detail.commitSha).not.toBe(first.commitSha);
    expect(existsSync(first.dir)).toBe(false);
  });

  it('only previews skills a catalog page handed out', async () => {
    const result = await resolveSkillDetail('anthropic/skills/pdf', { previewRoot });
    expect(result).toEqual({ ok: false, key: 'anthropic/skills/pdf', error: { code: 'not_found', message: expect.any(String) } }); // gitleaks:allow: a test value, not a secret (OPS-05)
    expect(gh.requests).toHaveLength(0);
  });

  it('refuses a source that is not a GitHub folder', async () => {
    const smithery = skill({ key: 'smithery/x/y', location: 'https://smithery.ai/skills/x/y', tier: 'community' });
    rememberMarketplaceSkills([smithery]);
    const result = await resolveSkillDetail(smithery.key, { previewRoot });
    expect(!result.ok && result.error.code).toBe('unsupported');
  });

  it('refuses folders that are not valid skills, and leaves no download behind', async () => {
    const cases: Array<[string, string]> = [
      ['no-skill', 'no SKILL.md'],
      ['bad-name', 'not a valid skill name'],
      ['marker', 'reserved'],
    ];
    for (const [folder, message] of cases) {
      const s = skill({ key: `anthropic/skills/${folder}`, location: `https://github.com/anthropics/skills/tree/HEAD/skills/${folder}` });
      rememberMarketplaceSkills([s]);
      const result = await resolveSkillDetail(s.key, { previewRoot });
      expect(!result.ok && result.error.code).toBe('validation');
      expect(!result.ok && result.error.message).toContain(message);
    }
    expect(readdirSync(previewRoot)).toEqual([]);
  });

  it('stops a download that does not match the file GitHub listed', async () => {
    rememberMarketplaceSkills([PDF]);
    gh.tamper.add('anthropics/skills/skills/pdf/reference.md');
    const result = await resolveSkillDetail(PDF.key, { previewRoot });
    expect(!result.ok && result.error.code).toBe('validation');
    expect(!result.ok && result.error.message).toContain('did not match');
    expect(readdirSync(previewRoot)).toEqual([]);
  });

  it("reports GitHub's rate limit with its reset time, and a missing repository as not found", async () => {
    rememberMarketplaceSkills([PDF]);
    gh.rateLimited = true;
    const limited = await resolveSkillDetail(PDF.key, { previewRoot });
    expect(!limited.ok && limited.error.code).toBe('rate_limited');
    expect(!limited.ok && limited.error.details?.resetAt).toBe(new Date(1_900_000_000 * 1000).toISOString());

    gh.rateLimited = false;
    const gone = skill({ key: 'github/gone/repo', location: 'https://github.com/gone/repo' });
    rememberMarketplaceSkills([gone]);
    const missing = await resolveSkillDetail(gone.key, { previewRoot });
    expect(!missing.ok && missing.error.code).toBe('not_found');
  });

  it('says that GitHub does not accept the saved token, not that GitHub cannot be reached', async () => {
    rememberMarketplaceSkills([PDF]);
    gh.tokenRefused = true;
    const refused = await resolveSkillDetail(PDF.key, { previewRoot, token: 'ghp_wrong' });
    expect(!refused.ok && refused.error).toEqual({ code: 'token_refused', message: '' });
    // Without the token the skill is asked for as before
    gh.requests.length = 0;
    await resolveSkillDetail(PDF.key, { previewRoot });
    expect(gh.requests.some(r => r.path.startsWith('/raw/'))).toBe(true);
  });

  it('sends the GitHub token to the API only', async () => {
    rememberMarketplaceSkills([PDF]);
    await resolveSkillDetail(PDF.key, { previewRoot, token: 'ghp_secret' });
    const api = gh.requests.filter(r => r.path.startsWith('/api/'));
    const raw = gh.requests.filter(r => r.path.startsWith('/raw/'));
    expect(api.length).toBeGreaterThan(0);
    expect(api.every(r => r.authorization === 'Bearer ghp_secret')).toBe(true);
    expect(raw.length).toBe(3);
    expect(raw.every(r => r.authorization === undefined)).toBe(true);
  });
});

describe('parseGitHubUrl', () => {
  it('reads repository, tree and blob links', () => {
    expect(parseGitHubUrl('https://github.com/acme/skills')).toEqual({ owner: 'acme', repo: 'skills', path: '' });
    expect(parseGitHubUrl('https://github.com/owner/repo/tree/main/skills/my-skill')).toEqual({ owner: 'owner', repo: 'repo', path: 'skills/my-skill', ref: 'main' });
    expect(parseGitHubUrl('https://github.com/owner/repo/blob/v1/skills/x/SKILL.md')).toEqual({ owner: 'owner', repo: 'repo', path: 'skills/x', ref: 'v1' });
    expect(parseGitHubUrl('https://github.com/owner/repo.git/')).toEqual({ owner: 'owner', repo: 'repo', path: '' });
  });

  it('refuses other hosts, http, traversal and odd shapes', () => {
    for (const url of [
      'http://github.com/a/b',
      'https://gitlab.com/a/b',
      'https://github.com.evil.com/a/b',
      'https://github.com/a/b/tree/main/../x',
      'https://github.com/a/b/tree/main/%2e%2e/x',
      'https://github.com/a/b/issues/1',
      'https://github.com/a',
      'not a url',
    ]) {
      expect(parseGitHubUrl(url)).toBeUndefined();
    }
  });
});

describe('listing checks', () => {
  it('finds scripts and refuses unsafe paths', () => {
    expect(isScriptPath('scripts/run.txt')).toBe(true);
    expect(isScriptPath('tool.py')).toBe(true);
    expect(isScriptPath('README.md')).toBe(false);
    expect(unsafePathReason('../x')).toBeDefined();
    expect(unsafePathReason('a/CON.txt')).toBeDefined();
    expect(unsafePathReason('a\\b')).toBeDefined();
    expect(unsafePathReason('docs/guide.md')).toBeUndefined();
    const file = (path: string, size = 1, type: 'file' | 'symlink' = 'file') => ({ path, repoPath: path, size, sha: 'x', type });
    expect(validateFolderListing([file('SKILL.md'), file('link', 1, 'symlink')]).ok).toBe(false);
    expect(validateFolderListing([file('SKILL.md'), file('a.md'), file('A.md')]).ok).toBe(false);
    expect(validateFolderListing([file('SKILL.md'), file('big.bin', 11 * 1024 * 1024)]).ok).toBe(false);
    expect(validateFolderListing([file('SKILL.md'), file('run.sh')])).toEqual({ ok: true, totalBytes: 2, hasScripts: true });
  });
});
