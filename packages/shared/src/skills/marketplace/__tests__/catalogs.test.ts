/**
 * Skills Marketplace (SKL-01, #178): the Anthropic and Vercel collections (GitHub),
 * Smithery and GitHub search, dedupe by location, paging, caching, the GitHub rate
 * limit with its reset time, the optional token and the offline state.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'fs';
import { createServer, type IncomingHttpHeaders, type Server } from 'http';
import type { AddressInfo } from 'net';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  GITHUB_API_URL_ENV,
  GITHUB_RAW_URL_ENV,
  SKILLS_PAGE_SIZE,
  invalidateSkillsCatalogCache,
  markInstalledSkills,
  normalizeSmitherySkill,
  overallStatus,
  rateLimitReset,
  searchSkillsMarketplace,
  skillLocationKey,
} from '../index.ts';
import { SMITHERY_REGISTRY_URL_ENV } from '../../../catalog/live.ts';

const RESET_SECONDS = 1_900_000_000;

function skillMd(name: string, description: string, extra = ''): string {
  return `---\nname: ${name}\ndescription: ${description}\n${extra}---\n\n# ${name}\n`;
}

const COLLECTIONS: Record<string, Record<string, string>> = {
  'anthropics/skills': {
    'skills/pdf/SKILL.md': skillMd('pdf', 'Work with PDF files', 'license: Complete terms in LICENSE.txt\n'),
    'skills/docx/SKILL.md': skillMd('docx', 'Work with Word documents'),
    'skills/broken/SKILL.md': 'no front matter at all',
    // Not a skill folder: ignored
    'README.md': '# Skills',
    ...Object.fromEntries(Array.from({ length: 22 }, (_, i) => [`skills/bulk-${String(i).padStart(2, '0')}/SKILL.md`, skillMd(`bulk-${String(i).padStart(2, '0')}`, 'Bulk skill')])),
  },
  'vercel-labs/agent-skills': {
    'skills/react-best-practices/SKILL.md': skillMd('vercel-react-best-practices', 'React performance rules', 'license: MIT\nmetadata:\n  author: vercel\n'),
  },
};

const SMITHERY = [
  // The same skill as the Anthropic collection's pdf: left out of Community
  { namespace: 'anthropics', slug: 'pdf', displayName: 'pdf', description: 'PDF tools', gitUrl: 'https://github.com/anthropics/skills/tree/main/skills/pdf', verified: true, externalStars: 900 },
  { namespace: 'acme', slug: 'deploy-helper', displayName: 'Deploy Helper', description: 'Deploys things', gitUrl: 'https://github.com/acme/skills/tree/main/deploy-helper', verified: true, externalStars: 12 },
  { namespace: 'someone', slug: 'notes', displayName: 'someone-notes', description: 'Takes notes', gitUrl: 'https://github.com/someone/notes-skill', verified: false },
  { namespace: 'hidden', slug: 'gone', description: 'Unlisted', listed: false },
];

const GITHUB_REPOS = [
  // The Anthropic collection's own repository: left out of Community
  { full_name: 'anthropics/skills', html_url: 'https://github.com/anthropics/skills', description: 'Anthropic skills', stargazers_count: 60000, owner: { login: 'anthropics' } },
  // Same location as a Smithery entry: shown once
  { full_name: 'someone/notes-skill', html_url: 'https://github.com/someone/notes-skill', description: 'Notes', stargazers_count: 5, owner: { login: 'someone' } },
  { full_name: 'octo/agent-kit', html_url: 'https://github.com/octo/agent-kit', description: 'A set of agent skills', stargazers_count: 40, owner: { login: 'octo' }, license: { spdx_id: 'MIT' } },
];

interface Fake {
  url: string;
  paged?: boolean;
  mode: 'ok' | 'rate_limited' | 'rate_limited_no_reset' | 'bad_token' | 'bad_token' | 'smithery_down' | 'smithery_search_down' | 'unfiltered';
  requests: Array<{ path: string; headers: IncomingHttpHeaders }>;
}

const fake: Fake = { url: '', mode: 'ok', requests: [] };
let server: Server;
let configDir: string;
const savedEnv: Record<string, string | undefined> = {};

beforeAll(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    fake.requests.push({ path: url.pathname + url.search, headers: req.headers });
    const json = (status: number, body: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
      res.end(JSON.stringify(body));
    };
    const api = url.pathname.startsWith('/api/');
    if (api && fake.mode === 'rate_limited') {
      return json(403, { message: 'API rate limit exceeded' }, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(RESET_SECONDS) });
    }
    if (api && fake.mode === 'bad_token') return json(401, { message: 'Bad credentials' });
    if (api && fake.mode === 'rate_limited_no_reset') return json(403, { message: 'API rate limit exceeded' }, { 'x-ratelimit-remaining': '0' });
    let m = url.pathname.match(/^\/api\/repos\/([^/]+)\/([^/]+)\/commits\/HEAD$/);
    if (m) return COLLECTIONS[`${m[1]}/${m[2]}`] ? json(200, { sha: `sha-${m[2]}` }) : json(404, {});
    m = url.pathname.match(/^\/api\/repos\/([^/]+)\/([^/]+)\/git\/trees\/([^/]+)$/);
    if (m) {
      const files = COLLECTIONS[`${m[1]}/${m[2]}`] ?? {};
      return json(200, { sha: m[3], tree: Object.keys(files).map(path => ({ path, type: 'blob' })) });
    }
    if (url.pathname === '/api/search/repositories') {
      const q = url.searchParams.get('q') ?? '';
      const words = q.split(' ').filter(w => !w.startsWith('topic:'));
      const items = GITHUB_REPOS.filter(r => words.every(w => `${r.full_name} ${r.description}`.toLowerCase().includes(w.toLowerCase())));
      return json(200, { total_count: items.length, items });
    }
    m = url.pathname.match(/^\/raw\/([^/]+)\/([^/]+)\/([^/]+)\/(.+)$/);
    if (m) {
      const text = COLLECTIONS[`${m[1]}/${m[2]}`]?.[decodeURIComponent(m[4]!)];
      res.writeHead(text === undefined ? 404 : 200, { 'Content-Type': 'text/plain' });
      return res.end(text ?? 'not found');
    }
    if (url.pathname === '/smithery/skills') {
      if (fake.mode === 'smithery_down') return json(500, { error: 'An unexpected error occurred' });
      const q = (url.searchParams.get('q') ?? '').toLowerCase();
      if (q && fake.mode === 'smithery_search_down') return json(500, { error: 'Search index is down' });
      const catalog = fake.paged ? [...SMITHERY, { ...SMITHERY[1]!, slug: 'target-helper', displayName: 'Target Helper', gitUrl: 'https://github.com/acme/target-helper' }] : SMITHERY;
      const items = catalog.filter(s => fake.mode === 'unfiltered' || !q || `${s.slug} ${s.description}`.toLowerCase().includes(q));
      const size = fake.paged ? 1 : 20;
      const page = Number(url.searchParams.get('page') ?? '1');
      return json(200, { skills: items.slice((page - 1) * size, page * size), pagination: { currentPage: page, pageSize: size, totalPages: Math.max(1, Math.ceil(items.length / size)), totalCount: items.length } });
    }
    json(404, {});
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  fake.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const key of [GITHUB_API_URL_ENV, GITHUB_RAW_URL_ENV, SMITHERY_REGISTRY_URL_ENV, 'SMITHERY_API_KEY']) savedEnv[key] = process.env[key];
});

afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

beforeEach(() => {
  process.env[GITHUB_API_URL_ENV] = `${fake.url}/api`;
  process.env[GITHUB_RAW_URL_ENV] = `${fake.url}/raw`;
  process.env[SMITHERY_REGISTRY_URL_ENV] = `${fake.url}/smithery`;
  delete process.env.SMITHERY_API_KEY;
  fake.mode = 'ok';
  fake.paged = false;
  fake.requests = [];
  configDir = mkdtempSync(join(tmpdir(), 'skills-marketplace-'));
  invalidateSkillsCatalogCache();
});

afterEach(() => {
  rmSync(configDir, { recursive: true, force: true });
});

describe('Official tab', () => {
  it('lists the Anthropic and Vercel collections as official skills, with authors, licenses and locations', async () => {
    const result = await searchSkillsMarketplace({ tab: 'official', query: 'work with', configDir });
    expect(result.status).toBe('ok');
    expect(result.sources.map(s => [s.id, s.tier, s.state])).toEqual([['anthropic', 'official', 'ok'], ['vercel', 'official', 'ok']]);
    expect(result.skills.map(s => s.name)).toEqual(['docx', 'pdf']);
    const pdf = result.skills.find(s => s.name === 'pdf')!;
    expect(pdf).toMatchObject({
      sourceId: 'anthropic',
      sourceName: 'Anthropic',
      tier: 'official',
      kind: 'skill',
      displayName: 'Pdf',
      author: 'Anthropic',
      license: 'Complete terms in LICENSE.txt',
      location: 'https://github.com/anthropics/skills/tree/HEAD/skills/pdf',
      locationKey: 'github.com/anthropics/skills/skills/pdf',
    });

    const react = await searchSkillsMarketplace({ tab: 'official', query: 'react', configDir });
    expect(react.skills).toHaveLength(1);
    expect(react.skills[0]).toMatchObject({ sourceId: 'vercel', tier: 'official', name: 'vercel-react-best-practices', author: 'vercel', license: 'MIT' });
  });

  it('skips files without front matter and pages 20 at a time', async () => {
    const first = await searchSkillsMarketplace({ tab: 'official', configDir });
    // 24 Anthropic skills with front matter (broken is skipped) + 1 Vercel
    expect(first.skills).toHaveLength(SKILLS_PAGE_SIZE);
    expect(first.skills.some(s => s.name === 'broken')).toBe(false);
    expect(first.nextCursor).toBeTruthy();
    const second = await searchSkillsMarketplace({ tab: 'official', cursor: first.nextCursor, configDir });
    expect(second.skills).toHaveLength(25 - SKILLS_PAGE_SIZE);
    expect(second.nextCursor).toBeUndefined();
    expect(new Set([...first.skills, ...second.skills].map(s => s.key)).size).toBe(25);
  });

  it('reads each collection once and keeps it (two GitHub API requests per collection)', async () => {
    await searchSkillsMarketplace({ tab: 'official', configDir });
    await searchSkillsMarketplace({ tab: 'official', query: 'pdf', configDir });
    const apiRequests = fake.requests.filter(r => r.path.startsWith('/api/'));
    expect(apiRequests).toHaveLength(4);
    await searchSkillsMarketplace({ tab: 'official', refresh: true, configDir });
    expect(fake.requests.filter(r => r.path.startsWith('/api/'))).toHaveLength(8);
  });

  it('says when GitHub is rate-limited, with the reset time, and shows the saved copy', async () => {
    fake.mode = 'rate_limited';
    const limited = await searchSkillsMarketplace({ tab: 'official', configDir });
    expect(limited.skills).toHaveLength(0);
    expect(limited.sources.every(s => s.state === 'rate_limited' && s.resetAt === RESET_SECONDS * 1000)).toBe(true);
    expect(limited.status).toBe('unavailable');

    // Once read, the collection is saved on disk; a later rate limit shows that copy
    fake.mode = 'ok';
    await searchSkillsMarketplace({ tab: 'official', configDir });
    invalidateSkillsCatalogCache();
    fake.mode = 'rate_limited';
    const fromDisk = await searchSkillsMarketplace({ tab: 'official', query: 'pdf', configDir });
    expect(fromDisk.skills.map(s => s.name)).toEqual(['pdf']);
    expect(fromDisk.sources[0]).toMatchObject({ state: 'rate_limited', fromCache: true, resetAt: RESET_SECONDS * 1000 });
  });

  it('SKL-01-16: a rate limit without a reset time is rate_limited with no resetAt', async () => {
    fake.mode = 'rate_limited_no_reset';
    const limited = await searchSkillsMarketplace({ tab: 'official', configDir });
    expect(limited.sources.map(s => s.state)).toEqual(['rate_limited', 'rate_limited']);
    expect(limited.sources.every(s => s.resetAt === undefined)).toBe(true);
  });

  it('sends the GitHub token to the GitHub API only', async () => {
    await searchSkillsMarketplace({ tab: 'official', githubToken: 'ghp_secret', configDir });
    await searchSkillsMarketplace({ tab: 'community', githubToken: 'ghp_secret', configDir });
    const withToken = fake.requests.filter(r => r.headers.authorization === 'Bearer ghp_secret').map(r => r.path);
    expect(withToken.length).toBeGreaterThan(0);
    expect(withToken.every(path => path.startsWith('/api/'))).toBe(true);
    expect(fake.requests.filter(r => !r.path.startsWith('/api/')).every(r => !r.headers.authorization)).toBe(true);
  });

  it('names the saved token when GitHub does not accept it (#1113)', async () => {
    fake.mode = 'bad_token';
    const result = await searchSkillsMarketplace({ tab: 'official', githubToken: 'ghp_wrong', configDir });
    expect(result.sources.map(s => s.error)).toEqual(['GitHub does not accept the saved token', 'GitHub does not accept the saved token']);
    expect(JSON.stringify(result)).not.toContain('ghp_wrong');
  });

  it('reports no network as offline', async () => {
    process.env[GITHUB_API_URL_ENV] = 'http://127.0.0.1:1';
    process.env[GITHUB_RAW_URL_ENV] = 'http://127.0.0.1:1';
    const result = await searchSkillsMarketplace({ tab: 'official', configDir });
    expect(result.status).toBe('offline');
    expect(result.sources.every(s => s.state === 'unreachable')).toBe(true);
    expect(result.sources.every(s => !!s.host)).toBe(true);
  });
});

describe('Community tab', () => {
  it('finds a hyphenated skill name using multiple words in either order', async () => {
    for (const query of ['deploy helper', 'helper deploy', ' DEPLOY  HELPER ']) {
      const result = await searchSkillsMarketplace({ tab: 'community', query, configDir });
      expect(result.skills.map(s => s.displayName)).toEqual(['Deploy Helper']);
      expect(result.skills[0]?.verified).toBe(true);
    }
  });

  it('keeps a cursor across empty filtered browse pages and finds later matches', async () => {
    fake.mode = 'smithery_search_down';
    fake.paged = true;
    const first = await searchSkillsMarketplace({ tab: 'community', query: 'target', configDir });
    expect(first.skills).toHaveLength(0);
    expect(first.nextCursor).toBeTruthy();
    const second = await searchSkillsMarketplace({ tab: 'community', query: 'target', cursor: first.nextCursor, configDir });
    expect(second.skills.map(s => s.name)).toEqual(['target-helper']);
    expect(second.nextCursor).toBeUndefined();
    expect(second.status).toBe('degraded');
  });

  it('finds verified skills when Smithery search fails but browsing works', async () => {
    fake.mode = 'smithery_search_down';
    const result = await searchSkillsMarketplace({ tab: 'community', query: '  DEPLOY   helper ', configDir });
    expect(result.skills.map(s => s.key)).toEqual(['smithery/acme/deploy-helper']);
    expect(result.skills[0]?.verified).toBe(true);
    expect(result.status).toBe('degraded');
    expect(result.sources.find(s => s.id === 'smithery')?.error).toContain('Search is unavailable');
    const cached = await searchSkillsMarketplace({ tab: 'community', query: 'deploy helper', configDir });
    expect(cached.status).toBe('degraded');
    expect(cached.skills.map(s => s.key)).toEqual(result.skills.map(s => s.key));
  });

  it('filters unrelated remote results and treats punctuation literally', async () => {
    fake.mode = 'unfiltered';
    const result = await searchSkillsMarketplace({ tab: 'community', query: 'deploy helper', configDir });
    expect(result.skills.map(s => s.key)).toEqual(['smithery/acme/deploy-helper']);
    const empty = await searchSkillsMarketplace({ tab: 'community', query: '[', configDir });
    expect(empty.skills).toHaveLength(0);
    const providerOnly = await searchSkillsMarketplace({ tab: 'community', query: 'smithery', configDir });
    expect(providerOnly.skills).toHaveLength(0);
  });

  it('merges Smithery and GitHub, leaving out official skills and showing each location once', async () => {
    await searchSkillsMarketplace({ tab: 'official', configDir });
    const result = await searchSkillsMarketplace({ tab: 'community', configDir });
    expect(result.status).toBe('ok');
    expect(result.sources.map(s => [s.id, s.tier])).toEqual([['smithery', 'community'], ['github', 'community']]);
    const keys = result.skills.map(s => s.key);
    expect(keys).not.toContain('smithery/anthropics/pdf');
    expect(keys).not.toContain('github/anthropics/skills');
    expect(keys).not.toContain('smithery/hidden/gone');
    // someone/notes-skill is listed by Smithery and found by GitHub search: it shows once
    expect(keys.filter(k => k.includes('notes'))).toHaveLength(1);
    expect(result.skills.every(s => s.tier === 'community')).toBe(true);
    const deploy = result.skills.find(s => s.key === 'smithery/acme/deploy-helper')!;
    expect(deploy).toMatchObject({ verified: true, author: 'acme', stars: 12, displayName: 'Deploy Helper' });
    const repo = result.skills.find(s => s.key === 'github/octo/agent-kit')!;
    expect(repo).toMatchObject({ kind: 'collection', author: 'octo', stars: 40, license: 'MIT', sourceName: 'GitHub' });
    // The GitHub search asks for the agent-skills topic
    expect(fake.requests.some(r => r.path.startsWith('/api/search/repositories') && decodeURIComponent(r.path).includes('topic:agent-skills'))).toBe(true);
  });

  it('keeps listing the other source when one is down (degraded)', async () => {
    fake.mode = 'smithery_down';
    const result = await searchSkillsMarketplace({ tab: 'community', configDir });
    expect(result.status).toBe('degraded');
    expect(result.sources.find(s => s.id === 'smithery')).toMatchObject({ state: 'error' });
    expect(result.skills.map(s => s.sourceId)).toContain('github');
  });

  it('marks a GitHub search rate limit with its reset time', async () => {
    fake.mode = 'rate_limited';
    const result = await searchSkillsMarketplace({ tab: 'community', configDir });
    expect(result.sources.find(s => s.id === 'github')).toMatchObject({ state: 'rate_limited', resetAt: RESET_SECONDS * 1000 });
    expect(result.status).toBe('degraded');
  });
});

describe('helpers', () => {
  it('normalizes GitHub locations so the same skill matches across sources', () => {
    expect(skillLocationKey('https://github.com/Anthropics/skills/tree/main/skills/pdf')).toBe('github.com/anthropics/skills/skills/pdf');
    expect(skillLocationKey('https://github.com/anthropics/skills/blob/abc123/skills/pdf/SKILL.md')).toBe('github.com/anthropics/skills/skills/pdf');
    expect(skillLocationKey('https://www.github.com/anthropics/skills.git')).toBe('github.com/anthropics/skills');
    expect(skillLocationKey('https://smithery.ai/skills/acme/x/')).toBe('smithery.ai/skills/acme/x');
  });

  it('reads GitHub rate-limit answers', () => {
    const headers = (h: Record<string, string>) => new Headers(h);
    expect(rateLimitReset(403, headers({ 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '100' }))).toBe(100_000);
    expect(rateLimitReset(429, headers({ 'retry-after': '30' }), 1_000)).toBe(31_000);
    expect(rateLimitReset(403, headers({ 'x-ratelimit-remaining': '10' }))).toBeNull();
    expect(rateLimitReset(500, headers({ 'x-ratelimit-remaining': '0' }))).toBeNull();
    // SKL-01-16: spent with no reset time is 0 ("Try again later"), never a made-up time
    expect(rateLimitReset(403, headers({ 'x-ratelimit-remaining': '0' }), 1_000)).toBe(0);
    expect(rateLimitReset(429, headers({}), 1_000)).toBe(0);
  });

  it('marks installed skills by name with their scopes', () => {
    const skill = normalizeSmitherySkill(SMITHERY[1])!;
    const [marked] = markInstalledSkills([skill], [
      { slug: 'deploy-helper', name: 'Deploy helper', source: 'workspace' },
      { slug: 'other', name: 'deploy-helper', source: 'global' },
    ]);
    expect(marked!.installed?.sort()).toEqual(['global', 'workspace']);
    expect(markInstalledSkills([skill], [])[0]!.installed).toBeUndefined();
  });

  it('computes the overall status', () => {
    const s = (state: 'ok' | 'error' | 'unreachable' | 'rate_limited') => ({ id: 'smithery' as const, name: 'Smithery', tier: 'community' as const, state });
    expect(overallStatus([s('ok'), s('ok')])).toBe('ok');
    expect(overallStatus([s('ok'), s('error')])).toBe('degraded');
    expect(overallStatus([s('unreachable'), s('unreachable')])).toBe('offline');
    expect(overallStatus([s('unreachable'), s('rate_limited')])).toBe('unavailable');
  });
});
