/**
 * scripts/security/audit-deployables.ts and productionDependencies() of scripts/licenses/collect.ts
 * (OPS-05 step 2, the `dependencies` job): an advisory fails the job only when it is high or critical, has a
 * fixed version and affects an installed production dependency of a cloud deployable. Runs on a small
 * fixture workspace with its own node_modules; no registry is contacted.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { dirname, join } from 'path'
import { CLOUD_ENTRIES, productionDependencies } from '../../licenses/collect'
import { applyExceptions, ARTIFACT_KIT, artifactKitPackages, baselineKey, DEFAULT_ENTRIES, exceptionProblems, findDependencyFindings, GO_MODULES, parseBunAudit, parseOsv, rangeHasFix, run, severityOfScore, toFindings } from '../audit-deployables'

let root = ''
const NOW = new Date('2026-12-01T12:00:00Z')

function pkg(dir: string, manifest: Record<string, unknown>): void {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest))
}

/**
 * apps/platform-api -> prodlib 1.0.0, @nexgile/shared (workspace); devDependency devtool
 * packages/shared   -> sharedlib 2.0.0, optional optlib; devDependency devtool
 * apps/cloud-runner -> prodlib (a nested 0.9.0 copy under the runner)
 * apps/electron     -> desktoplib (not a cloud deployable)
 * prodlib 1.0.0     -> deeplib 3.0.0
 */
function fixture(): string {
  const dir = mkdtempSync(join(tmpdir(), 'audit-deployables-'))
  pkg(dir, { name: 'fixture-root', private: true, workspaces: ['apps/*', 'packages/*'], devDependencies: { roottool: '1.0.0' } })
  pkg(join(dir, 'apps/platform-api'), { name: '@nexgile/platform-api', dependencies: { prodlib: '1.0.0', '@nexgile/shared': 'workspace:*' }, devDependencies: { devtool: '1.0.0' } })
  pkg(join(dir, 'apps/cloud-runner'), { name: '@nexgile/cloud-runner', dependencies: { prodlib: '0.9.0' } })
  pkg(join(dir, 'apps/electron'), { name: '@nexgile/electron', dependencies: { desktoplib: '1.0.0' } })
  pkg(join(dir, 'packages/shared'), { name: '@nexgile/shared', dependencies: { sharedlib: '2.0.0' }, optionalDependencies: { optlib: '1.0.0' }, devDependencies: { devtool: '1.0.0' } })
  const nm = join(dir, 'node_modules')
  pkg(join(nm, 'prodlib'), { name: 'prodlib', version: '1.0.0', dependencies: { deeplib: '3.0.0' }, devDependencies: { devtool: '1.0.0' } })
  pkg(join(nm, 'deeplib'), { name: 'deeplib', version: '3.0.0' })
  pkg(join(nm, 'sharedlib'), { name: 'sharedlib', version: '2.0.0' })
  pkg(join(nm, 'optlib'), { name: 'optlib', version: '1.0.0' })
  pkg(join(nm, 'devtool'), { name: 'devtool', version: '1.0.0' })
  pkg(join(nm, 'roottool'), { name: 'roottool', version: '1.0.0' })
  pkg(join(nm, 'desktoplib'), { name: 'desktoplib', version: '1.0.0' })
  pkg(join(dir, 'apps/cloud-runner/node_modules/prodlib'), { name: 'prodlib', version: '0.9.0' })
  return dir
}

const ENTRIES = ['apps/platform-api', 'apps/cloud-runner', 'apps/web']

/** bun audit's format: { name: [advisory] } with the npm advisory fields. */
const BUN_AUDIT = {
  prodlib: [
    { id: 1, url: 'https://github.com/advisories/GHSA-2222-3333-4444', title: 'prodlib RCE', severity: 'high', vulnerable_versions: '<1.0.1', cvss: { score: 8.1 } },
    { id: 2, url: 'https://github.com/advisories/GHSA-5555-6666-7777', title: 'prodlib info leak', severity: 'moderate', vulnerable_versions: '<2.0.0' },
  ],
  // Development only: never a finding.
  devtool: [{ id: 3, url: 'https://github.com/advisories/GHSA-8888-9999-cccc', severity: 'critical', vulnerable_versions: '<9.0.0' }],
  roottool: [{ id: 4, url: 'https://github.com/advisories/GHSA-ffff-gggg-hhhh', severity: 'critical', vulnerable_versions: '<9.0.0' }],
  // Not a cloud deployable: never a finding.
  desktoplib: [{ id: 5, url: 'https://github.com/advisories/GHSA-jjjj-mmmm-pppp', severity: 'critical', vulnerable_versions: '<9.0.0' }],
  // No fixed version yet: not a finding.
  sharedlib: [{ id: 6, url: 'https://github.com/advisories/GHSA-qqqq-rrrr-vvvv', severity: 'critical', vulnerable_versions: '>=0.0.0' }],
  // A version range the installed copy is outside of.
  deeplib: [{ id: 7, url: 'https://github.com/advisories/GHSA-wwww-xxxx-2345', severity: 'critical', vulnerable_versions: '<3.0.0' }],
}

/** OSV-Scanner's format: results[].packages[] with vulnerabilities and groups. */
const OSV = {
  results: [
    {
      source: { path: '/repo/bun.lock', type: 'lockfile' },
      packages: [
        {
          package: { name: 'deeplib', version: '3.0.0', ecosystem: 'npm' },
          vulnerabilities: [
            {
              id: 'GHSA-3456-789c-fghj',
              aliases: ['CVE-2026-0001'],
              affected: [{ package: { ecosystem: 'npm', name: 'deeplib' }, ranges: [{ type: 'SEMVER', events: [{ introduced: '0' }, { fixed: '3.0.2' }] }] }],
              database_specific: { severity: 'CRITICAL' },
            },
          ],
          groups: [{ ids: ['GHSA-3456-789c-fghj'], aliases: ['CVE-2026-0001'], max_severity: '9.8' }],
        },
        {
          package: { name: 'optlib', version: '1.0.0', ecosystem: 'npm' },
          vulnerabilities: [
            {
              id: 'CVE-2026-0002',
              aliases: ['GHSA-mpqr-vwx2-3456'],
              affected: [{ package: { ecosystem: 'npm', name: 'optlib' }, ranges: [{ type: 'SEMVER', events: [{ introduced: '0' }, { fixed: '1.2.0' }] }] }],
            },
          ],
          groups: [{ ids: ['CVE-2026-0002'], aliases: ['GHSA-mpqr-vwx2-3456'], max_severity: '7.5' }],
        },
        {
          // The same advisory bun audit reports: merged into one finding.
          package: { name: 'prodlib', version: '1.0.0', ecosystem: 'npm' },
          vulnerabilities: [
            { id: 'GHSA-2222-3333-4444', affected: [{ package: { name: 'prodlib' }, ranges: [{ events: [{ introduced: '0' }, { fixed: '1.0.1' }] }] }], database_specific: { severity: 'HIGH' } },
          ],
        },
        {
          package: { name: 'devtool', version: '1.0.0', ecosystem: 'npm' },
          vulnerabilities: [{ id: 'GHSA-8888-9999-cccc', affected: [{ ranges: [{ events: [{ introduced: '0' }, { fixed: '9.0.0' }] }] }], database_specific: { severity: 'CRITICAL' } }],
        },
      ],
    },
  ],
}

beforeAll(() => {
  root = fixture()
})
afterAll(() => {
  if (root) rmSync(root, { recursive: true, force: true })
})

function write(name: string, data: unknown): string {
  const path = join(root, name)
  writeFileSync(path, typeof data === 'string' ? data : JSON.stringify(data))
  return path
}

function runWith(options: Partial<Parameters<typeof run>[0]> = {}) {
  const lines: string[] = []
  const code = run({ root, entries: ENTRIES, now: NOW, print: line => lines.push(line), ...options })
  return { code, output: lines.join('\n') }
}

describe('productionDependencies (the collect.ts walk)', () => {
  it('follows dependencies, optional and workspace packages, never devDependencies, and keeps nested copies', () => {
    const found = productionDependencies(root, ENTRIES.slice(0, 2).map(e => join(root, e)))
    expect(found.map(p => `${p.name}@${p.version}`)).toEqual(['deeplib@3.0.0', 'optlib@1.0.0', 'prodlib@0.9.0', 'prodlib@1.0.0', 'sharedlib@2.0.0'])
    expect(found.find(p => p.name === 'deeplib')!.chain).toEqual(['@nexgile/platform-api', 'prodlib', 'deeplib'])
    expect(found.find(p => p.name === 'sharedlib')!.chain).toEqual(['@nexgile/platform-api', '@nexgile/shared', 'sharedlib'])
    expect(found.find(p => p.version === '0.9.0')!.chain).toEqual(['@nexgile/cloud-runner', 'prodlib'])
  })
})

it('looks at every program that somebody else runs: the same list as the licences', () => {
  expect([...DEFAULT_ENTRIES].sort()).toEqual(Object.keys(CLOUD_ENTRIES).sort())
})

describe('parsing', () => {
  it('bun audit: GHSA ids from the URL, severities, and whether a fixed version exists', () => {
    const advisories = parseBunAudit(BUN_AUDIT)
    expect(advisories.find(a => a.package === 'prodlib' && a.severity === 'high')).toMatchObject({ id: 'GHSA-2222-3333-4444', hasFix: true, vulnerableRange: '<1.0.1' })
    expect(advisories.find(a => a.package === 'sharedlib')!.hasFix).toBe(false)
    expect(() => parseBunAudit([])).toThrow('not a JSON object')
    expect(() => parseBunAudit({ x: 'y' })).toThrow('is not a list')
  })

  it('OSV-Scanner: the GHSA alias, the severity from the database or the CVSS score, and the first fixed version', () => {
    const advisories = parseOsv(OSV)
    expect(advisories.find(a => a.package === 'deeplib')).toMatchObject({ id: 'GHSA-3456-789c-fghj', severity: 'critical', version: '3.0.0', hasFix: true, fixedIn: '3.0.2' })
    expect(advisories.find(a => a.package === 'optlib')).toMatchObject({ id: 'GHSA-mpqr-vwx2-3456', severity: 'high', fixedIn: '1.2.0' })
    expect(() => parseOsv({})).toThrow('no results list')
  })

  it('a range is fixed when a very high version is outside it', () => {
    expect(rangeHasFix('<1.0.1')).toBe(true)
    expect(rangeHasFix('>=1.2.0 <1.3.5 || >=2.0.0 <2.0.3')).toBe(true)
    expect(rangeHasFix('>=0.0.0')).toBe(false)
    expect(rangeHasFix('*')).toBe(false)
    expect(rangeHasFix('<=99999999.0.0 ||| nonsense')).toBe(false)
    expect(severityOfScore(9.8)).toBe('critical')
    expect(severityOfScore(7)).toBe('high')
    expect(severityOfScore(6.9)).toBe('moderate')
    expect(severityOfScore(0)).toBe('unknown')
  })
})

describe('findings', () => {
  it('a production advisory is a finding; a development-only, desktop-only, unfixed, out-of-range or moderate one is not', () => {
    const packages = productionDependencies(root, ENTRIES.slice(0, 2).map(e => join(root, e)))
    const findings = findDependencyFindings([...parseBunAudit(BUN_AUDIT), ...parseOsv(OSV)], packages)
    expect(findings.map(f => `${f.package}@${f.version} ${f.id} ${f.severity} ${f.sources.join('+')}`)).toEqual([
      'deeplib@3.0.0 GHSA-3456-789c-fghj critical osv-scanner',
      'optlib@1.0.0 GHSA-mpqr-vwx2-3456 high osv-scanner',
      'prodlib@0.9.0 GHSA-2222-3333-4444 high bun audit',
      'prodlib@1.0.0 GHSA-2222-3333-4444 high bun audit+osv-scanner',
    ])
    expect(findings.find(f => f.package === 'prodlib' && f.version === '1.0.0')!.fixedIn).toBe('1.0.1')
  })

  it('the command exits 1 with the table, and writes job, advisory and file only', () => {
    const out = join(root, 'findings.json')
    const { code, output } = runWith({ bunAudit: write('bun-audit.json', BUN_AUDIT), osv: write('osv.json', OSV), findingsOut: out })
    expect(code).toBe(1)
    expect(output).toContain('### dependencies: 4 findings')
    expect(output).toContain('| `deeplib@3.0.0` | GHSA-3456-789c-fghj | critical | 3.0.2 | osv-scanner | @nexgile/platform-api > prodlib > deeplib |')
    expect(output).toContain('apps/web does not exist yet; nothing of it was checked.')
    expect(JSON.parse(readFileSync(out, 'utf-8'))).toContainEqual({ job: 'dependencies', rule: 'GHSA-3456-789c-fghj', file: 'bun.lock (deeplib@3.0.0)' })
  })

  it('exits 0 when nothing affects a deployable', () => {
    const { code, output } = runWith({ bunAudit: write('only-dev.json', { devtool: BUN_AUDIT.devtool, desktoplib: BUN_AUDIT.desktoplib }) })
    expect(code).toBe(0)
    expect(output).toContain('### dependencies: 0 findings')
  })

  it('with a baseline (the base branch) only new findings fail; another version of a known one is not new', () => {
    const known = write('baseline.json', [
      { job: 'dependencies', rule: 'GHSA-2222-3333-4444', file: 'bun.lock (prodlib@0.8.0)' },
      { job: 'dependencies', rule: 'GHSA-3456-789c-fghj', file: 'bun.lock (deeplib@3.0.0)' },
      { job: 'dependencies', rule: 'GHSA-mpqr-vwx2-3456', file: 'bun.lock (optlib@1.0.0)' },
    ])
    const { code, output } = runWith({ bunAudit: write('bun-audit.json', BUN_AUDIT), osv: write('osv.json', OSV), baseline: known })
    expect(code).toBe(0)
    expect(output).toContain('4 more on the base branch already')
    expect(baselineKey({ job: 'dependencies', rule: 'G', file: 'bun.lock (@scope/name@1.2.3)' })).toBe('G|bun.lock (@scope/name)')

    const partial = write('baseline-partial.json', [{ job: 'dependencies', rule: 'GHSA-2222-3333-4444', file: 'bun.lock (prodlib@1.0.0)' }])
    const second = runWith({ bunAudit: write('bun-audit.json', BUN_AUDIT), osv: write('osv.json', OSV), baseline: partial })
    expect(second.code).toBe(1)
    expect(second.output).toContain('### dependencies: 2 findings')
  })

  it('a tool that did not run fails with 2: missing report, text instead of JSON, no report given', () => {
    expect(runWith({ bunAudit: join(root, 'missing.json') }).code).toBe(2)
    const text = runWith({ bunAudit: write('error.txt', 'error: GET https://registry.npmjs.org/-/npm/v1/security/advisories/bulk - 503') })
    expect(text.code).toBe(2)
    expect(text.output).toContain('is not JSON')
    expect(runWith({}).code).toBe(2)
    expect(runWith({ osv: write('osv-bad.json', { results: 'x' }) }).code).toBe(2)
  })
})

describe('what no list of packages shows', () => {
  const go = (path: string) => ({
    source: { path, type: 'lockfile' },
    packages: [
      {
        package: { name: 'golang.org/x/net', version: '0.52.0', ecosystem: 'Go' },
        vulnerabilities: [
          { id: 'GO-2026-0001', affected: [{ package: { ecosystem: 'Go', name: 'golang.org/x/net' }, ranges: [{ type: 'SEMVER', events: [{ introduced: '0' }, { fixed: '0.55.0' }] }] }] },
          { id: 'GO-2026-0002', affected: [{ package: { ecosystem: 'Go', name: 'golang.org/x/net' }, ranges: [{ type: 'SEMVER', events: [{ introduced: '0' }] }] }] },
        ],
        groups: [{ ids: ['GO-2026-0001'], max_severity: '' }, { ids: ['GO-2026-0002'], max_severity: '9.1' }],
      },
      {
        package: { name: 'google.golang.org/grpc', version: '1.79.3', ecosystem: 'Go' },
        vulnerabilities: [
          { id: 'GO-2026-0003', aliases: ['GHSA-2345-6789-cfgh'], affected: [{ ranges: [{ events: [{ introduced: '0' }, { fixed: '1.82.1' }] }] }] },
          { id: 'GO-2026-0004', affected: [{ ranges: [{ events: [{ introduced: '0' }, { fixed: '1.83.1' }] }] }] },
        ],
        groups: [{ ids: ['GO-2026-0003'], aliases: ['GHSA-2345-6789-cfgh'], max_severity: '8.8' }, { ids: ['GO-2026-0004'], max_severity: '5.3' }],
      },
    ],
  })

  it('a Go program: high, or without a severity, and repaired in a later version; named by its go.mod', () => {
    const report = { results: [...OSV.results, go('/repo/integrations/terraform-provider-nexgile/go.mod'), go('/repo/scripts/review-eval/repository/go/go.mod')] }
    const { code, output } = runWith({ osv: write('osv-go.json', report), entries: [], findingsOut: join(root, 'go-findings.json') })
    expect(code).toBe(1)
    expect(JSON.parse(readFileSync(join(root, 'go-findings.json'), 'utf-8'))).toEqual([
      { job: 'dependencies', rule: 'GHSA-2345-6789-cfgh', file: 'integrations/terraform-provider-nexgile/go.mod (google.golang.org/grpc@1.79.3)' },
      { job: 'dependencies', rule: 'GO-2026-0001', file: 'integrations/terraform-provider-nexgile/go.mod (golang.org/x/net@0.52.0)' },
    ])
    expect(output).toContain('| `golang.org/x/net@0.52.0` | GO-2026-0001 | unknown | 0.55.0 | osv-scanner | integrations/terraform-provider-nexgile > golang.org/x/net |')
  })

  it('the artifact kit: its packages count, although bun.lock has them for development alone', () => {
    const manifest = join(root, ARTIFACT_KIT)
    mkdirSync(dirname(manifest), { recursive: true })
    writeFileSync(manifest, JSON.stringify({ files: [{ source: 'npm:roottool@1.0.0/dist/a.js' }, { source: 'npm:@scope/font@5.3.0/files/b.woff2' }, { source: 'npm:roottool@1.0.0/dist/c.css' }, { source: 'nexgile-code (written for this kit)' }, {}] }))
    try {
      expect(artifactKitPackages(root).map(one => `${one.name}@${one.version}`)).toEqual(['@scope/font@5.3.0', 'roottool@1.0.0'])
      const { code, output } = runWith({ bunAudit: write('kit-audit.json', { roottool: BUN_AUDIT.roottool }) })
      expect(code).toBe(1)
      expect(output).toContain('| `roottool@1.0.0` | GHSA-ffff-gggg-hhhh | critical | a later version | bun audit | the artifact kit > roottool |')
    } finally {
      rmSync(manifest)
    }
  })

  it('this repository: every Go program that we build is in the list, in the command that scans, and the kit names its packages', () => {
    const repo = join(import.meta.dir, '..', '..', '..')
    const found = [...new Bun.Glob('{apps,integrations,packages,sdks}/**/go.mod').scanSync({ cwd: repo, onlyFiles: true })].map(path => path.replaceAll('\\', '/')).filter(path => !/node_modules|__tests__|\/dist\//.test(path))
    expect(found.map(path => path.replace(/\/go\.mod$/, '')).sort()).toEqual([...GO_MODULES].sort())
    expect(readFileSync(join(repo, 'scripts/security/scan-dependencies.sh'), 'utf-8')).toContain(`for module in ${GO_MODULES.join(' ')}; do`)
    const kit = artifactKitPackages(repo).map(one => one.name)
    for (const name of ['mermaid', 'chart.js', 'katex', 'react', 'recharts']) expect(kit).toContain(name)
  })
})

describe('exceptions (security/dependency-exceptions.json)', () => {
  const valid = { advisory: 'GHSA-3456-789c-fghj', package: 'deeplib', owner: 'A Person', reason: 'not reachable: the parser is never given input', approved_by: 'Aryan', expires: '2027-01-15' }

  it('every field and an expiry at most 90 days ahead', () => {
    expect(exceptionProblems([valid], NOW)).toEqual([])
    expect(exceptionProblems({}, NOW)).toEqual(['security/dependency-exceptions.json must be a JSON list'])
    expect(exceptionProblems([{ ...valid, owner: '' }], NOW)).toEqual(['security/dependency-exceptions.json entry 1 has no owner'])
    expect(exceptionProblems([{ ...valid, approved_by: undefined }], NOW)[0]).toContain('has no approved_by')
    expect(exceptionProblems([{ ...valid, expires: '2027-06-01' }], NOW)[0]).toContain('more than 90 days ahead')
    expect(exceptionProblems([{ ...valid, expires: 'soon' }], NOW)[0]).toContain('expires must be a date')
  })

  it('an unexpired exception covers its advisory and package only; an expired one covers nothing and is reported', () => {
    const packages = productionDependencies(root, ENTRIES.slice(0, 2).map(e => join(root, e)))
    const findings = findDependencyFindings([...parseBunAudit(BUN_AUDIT), ...parseOsv(OSV)], packages)
    const covered = applyExceptions(findings, [valid], NOW)
    expect(covered.excepted.map(f => f.package)).toEqual(['deeplib'])
    expect(covered.open).toHaveLength(3)
    const expired = applyExceptions(findings, [{ ...valid, expires: '2026-11-30' }], NOW)
    expect(expired.excepted).toHaveLength(0)
    expect(expired.expired).toEqual(['GHSA-3456-789c-fghj (deeplib) expired on 2026-11-30'])
    expect(toFindings(covered.open).every(f => f.job === 'dependencies')).toBe(true)
  })

  it('the command reads the exceptions file of the checkout and refuses an invalid one', () => {
    mkdirSync(join(root, 'security'), { recursive: true })
    writeFileSync(join(root, 'security/dependency-exceptions.json'), JSON.stringify([valid]))
    const ok = runWith({ bunAudit: write('bun-audit.json', BUN_AUDIT), osv: write('osv.json', OSV) })
    expect(ok.code).toBe(1)
    expect(ok.output).toContain('### dependencies: 3 findings')
    expect(ok.output).toContain('1 covered by an exception')
    writeFileSync(join(root, 'security/dependency-exceptions.json'), JSON.stringify([{ ...valid, expires: '2028-01-01' }]))
    const bad = runWith({ bunAudit: write('bun-audit.json', BUN_AUDIT) })
    expect(bad.code).toBe(2)
    expect(bad.output).toContain('more than 90 days ahead')
    rmSync(join(root, 'security'), { recursive: true })
  })
})
