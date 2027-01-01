/**
 * OPS-14 (#475): the cloud entries of the licence collector (scripts/licenses/collect.ts): the platform-api and
 * cloud-runner images (their production dependency trees) and the web app (its bundle), checked against policy.json.
 * DSK-14's desktop cases are in scripts/__tests__/licenses-collect.test.ts; both use the fixture repository of
 * scripts/__tests__/fixtures/licenses/tree.ts, written to a temporary folder. No network, no build.
 */
import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CLOUD_ENTRIES, CLOUD_NOTICE_FILES, collectCloudLicences, main, parseCliArgs, parseThirdPartyList, REPO_ROOT } from '../collect'
import { pythonKitProblems } from '../python-kit'
import { CLOUD, REPO, WEB_BUNDLE_FILES, writeTree } from '../../__tests__/fixtures/licenses/tree'

let root: string

function setPolicy(patch: Record<string, unknown>): void {
  const file = join(root, 'scripts', 'licenses', 'policy.json')
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), ...patch }))
}

/** The web bundle's metafile as apps/web/vite-plugins/third-party-licenses.ts writes it */
function writeWebBundle(files: string[] = WEB_BUNDLE_FILES): void {
  const file = join(root, CLOUD_ENTRIES['apps/web']!.bundleMeta!)
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, JSON.stringify({ inputs: Object.fromEntries(files.map(path => [path, {}])) }))
}

function run(argv: string[]): { code: number; out: string } {
  const lines: string[] = []
  const log = spyOn(console, 'log').mockImplementation((...args: unknown[]) => { lines.push(args.join(' ')) })
  const error = spyOn(console, 'error').mockImplementation((...args: unknown[]) => { lines.push(args.join(' ')) })
  try {
    return { code: main(argv, root), out: lines.join('\n') }
  } finally {
    log.mockRestore()
    error.mockRestore()
  }
}

const names = (entries: Array<{ name: string; version: string }>) => entries.map(entry => `${entry.name}@${entry.version}`)

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'nexgile-cloud-licences-'))
  writeTree(root, REPO)
  writeTree(root, CLOUD)
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('the image lists', () => {
  it('lists what a package carries inside beside the package, with its text and its version, and only where the package is', () => {
    const programs = join(root, 'scripts', 'licenses', 'binaries.json')
    writeFileSync(join(root, 'scripts', 'licenses', 'inside.txt'), 'The text of the libraries inside')
    const inside = (name: string, pkg: string, licence: string) => ({ name, inside: pkg, licence, textFile: 'scripts/licenses/inside.txt', sourceUrl: 'https://example.test' })
    writeFileSync(programs, JSON.stringify([inside('libraries in plain-pkg', 'plain-pkg', 'Zlib'), inside('libraries of another', 'not-here', 'Zlib')]))
    const result = collectCloudLicences({ root, entry: 'apps/platform-api', check: true, outDir: join(root, 'out') })
    expect(result.errors).toEqual([])
    expect(names(result.entries)).toContain('libraries in plain-pkg@1.2.3')
    expect(names(result.entries).join()).not.toContain('libraries of another')
    expect(readFileSync(join(root, 'out', 'THIRD_PARTY_LICENSES.txt'), 'utf8')).toContain('The text of the libraries inside')
    // its licence is checked like a package's
    writeFileSync(programs, JSON.stringify([inside('libraries in plain-pkg', 'plain-pkg', 'AGPL-3.0')]))
    expect(collectCloudLicences({ root, entry: 'apps/platform-api', check: true }).policy?.failures.map(f => f.name)).toContain('libraries in plain-pkg')
  })

  it("lists the platform-api's production tree, through workspace packages, never devDependencies", () => {
    const result = collectCloudLicences({ root, entry: 'apps/platform-api' })
    expect(result.errors).toEqual([])
    expect(result.label).toBe('the platform-api image')
    expect(names(result.entries)).toEqual(['@scope/scoped@2.0.0', 'odd-licences@1.0.0', 'plain-pkg@1.2.3'])
    expect(result.entries.every(entry => entry.source === 'resource')).toBe(true)
  })

  it("lists the runner's tree: cloud-runner, pi-agent-server and the root package, as its Dockerfile installs them", () => {
    const result = collectCloudLicences({ root, entry: 'apps/cloud-runner' })
    expect(result.errors).toEqual([])
    expect(names(result.entries)).toEqual(['no-licence@0.0.1', 'plain-pkg@1.2.3', 'sdk-pkg@0.3.0'])
  })

  it('writes LICENSE, NOTICE, TRADEMARK.md and the list: MIT, Apache with its NOTICE, "SEE LICENSE IN" and a missing licence', () => {
    const out = join(root, 'out', 'api')
    const api = collectCloudLicences({ root, entry: 'apps/platform-api', outDir: out })
    expect(Object.keys(api.written)).toEqual([...CLOUD_NOTICE_FILES])
    for (const file of ['LICENSE', 'NOTICE', 'TRADEMARK.md']) expect(readFileSync(join(out, file), 'utf8')).toBe(readFileSync(join(root, file), 'utf8'))
    const text = readFileSync(join(out, 'THIRD_PARTY_LICENSES.txt'), 'utf8')
    expect(text).toContain('based on Craft Agents')
    expect(text).toContain('The platform-api image includes the open-source packages listed below')
    expect(text).not.toContain('Electron')
    const parsed = parseThirdPartyList(text)
    expect(parsed.map(entry => `${entry.name}@${entry.version} ${entry.licence}`)).toEqual(['@scope/scoped@2.0.0 Apache-2.0', 'odd-licences@1.0.0 SEE LICENSE IN README.md', 'plain-pkg@1.2.3 MIT'])
    expect(text).toContain('Copyright (c) Plain Author')
    expect(text).toContain('Scoped NOTICE: includes software by Scope Inc.')
    expect(text).toContain('Use of this package is subject to the Odd Terms.')

    const runnerOut = join(root, 'out', 'runner')
    collectCloudLicences({ root, entry: 'apps/cloud-runner', outDir: runnerOut })
    const runner = readFileSync(join(runnerOut, 'THIRD_PARTY_LICENSES.txt'), 'utf8')
    // The Claude Agent SDK's case: its "SEE LICENSE IN LICENSE.md" text is in the runner image's list
    expect(runner).toContain('Use of this SDK is governed by the Commercial Terms of Service.')
    expect(parseThirdPartyList(runner).find(entry => entry.name === 'no-licence')).toMatchObject({ licence: 'UNKNOWN' })
  })

  it('fails --check on a missing licence and on "SEE LICENSE IN" without an exception, naming each with its chain', () => {
    const result = collectCloudLicences({ root, entry: 'apps/cloud-runner', check: true })
    expect(result.policy!.failures.map(finding => `${finding.name} ${finding.licence} ${finding.chain.join(' > ')}`)).toEqual([
      'no-licence UNKNOWN @fixture/pi-agent-server > no-licence',
      'sdk-pkg SEE LICENSE IN LICENSE.md fixture-root > sdk-pkg',
    ])
    setPolicy({ exceptions: [
      { package: 'no-licence', licence: 'UNKNOWN', reason: 'fixture: checked by hand', approvedBy: 'owner' },
      { package: 'sdk-pkg', licence: 'SEE LICENSE IN LICENSE.md', reason: 'fixture: commercial terms', approvedBy: '' },
    ] })
    const excepted = collectCloudLicences({ root, entry: 'apps/cloud-runner', check: true })
    expect(excepted.policy!.failures).toEqual([])
    expect(excepted.policy!.pending.map(finding => finding.name)).toEqual(['sdk-pkg'])
    expect(collectCloudLicences({ root, entry: 'apps/cloud-runner', check: true, requireApproved: true }).policy!.failures.map(finding => finding.name)).toEqual(['sdk-pkg'])
  })

  it('names a walked folder that is missing', () => {
    rmSync(join(root, 'packages', 'pi-agent-server'), { recursive: true })
    expect(collectCloudLicences({ root, entry: 'apps/cloud-runner' }).errors).toEqual(["packages/pi-agent-server/package.json is missing: apps/cloud-runner's list walks it"])
  })
})

describe('the web list', () => {
  it("is the bundle's packages exactly when written: not the rest of the tree", () => {
    writeWebBundle()
    const out = join(root, 'apps', 'web', 'dist')
    const result = collectCloudLicences({ root, entry: 'apps/web', outDir: out, check: true })
    expect(result.errors).toEqual([])
    // The bundle holds plain-pkg and lib-a's own nested-pkg 2.0.0; lib-a and agpl-pkg are in the tree only
    expect(names(result.entries)).toEqual(['nested-pkg@2.0.0', 'plain-pkg@1.2.3'])
    expect(result.entries.every(entry => entry.source === 'bundle')).toBe(true)
    expect(result.policy!.failures).toEqual([])
    const text = readFileSync(join(out, 'THIRD_PARTY_LICENSES.txt'), 'utf8')
    expect(text).toContain('The web app includes the open-source packages listed below')
    expect(text).toContain('Copyright (c) Nested Two')
  })

  it('stops when the bundle has not been built', () => {
    const result = collectCloudLicences({ root, entry: 'apps/web', outDir: join(root, 'out') })
    expect(result.errors).toEqual(['apps/web/dist/meta/web-bundle.json is missing: build the web app first (bun run --cwd apps/web build)'])
    expect(result.written).toEqual({})
  })

  it('checks the whole tree without a build, so a denied package fails before anything bundles it', () => {
    const result = collectCloudLicences({ root, entry: 'apps/web', check: true })
    expect(result.metaFiles).toEqual([])
    expect(names(result.entries)).toEqual(['@scope/scoped@2.0.0', 'agpl-pkg@1.0.0', 'lib-a@1.0.0', 'nested-pkg@2.0.0', 'plain-pkg@1.2.3'])
    expect(result.policy!.failures.map(finding => `${finding.name} ${finding.licence} ${finding.verdict} ${finding.chain.join(' > ')}`)).toEqual(['agpl-pkg AGPL-3.0 denied @fixture/web > lib-a > agpl-pkg'])
  })

  it('a denied package in the bundle fails the written list too', () => {
    writeWebBundle([...WEB_BUNDLE_FILES, 'node_modules/agpl-pkg/index.js'])
    const result = collectCloudLicences({ root, entry: 'apps/web', fromBundle: true, check: true })
    expect(result.policy!.failures.map(finding => `${finding.name} ${finding.chain.join(' > ')}`)).toEqual(['agpl-pkg @fixture/web > lib-a > agpl-pkg'])
  })
})

describe('the command line (bun run licenses:check)', () => {
  it('checks the three entries and exits 1 on a denied licence, printing its name and licence', () => {
    const { code, out } = run(['--entry', 'apps/web', '--entry', 'apps/platform-api', '--entry', 'apps/cloud-runner', '--check'])
    expect(code).toBe(1)
    expect(out).toContain('the web app: 5 packages')
    expect(out).toContain('the platform-api image: 3 packages')
    expect(out).toContain('the cloud-runner image: 3 packages')
    expect(out).toContain('agpl-pkg 1.0.0: denied licence "AGPL-3.0" (pulled in by @fixture/web > lib-a > agpl-pkg)')
    expect(out).toContain('odd-licences 1.0.0: unknown licence "SEE LICENSE IN README.md"')
  })

  it('passes once every licence is allowed or excepted, and writes nothing without --out', () => {
    setPolicy({ exceptions: [
      { package: 'agpl-pkg', licence: 'AGPL-3.0', reason: 'fixture', approvedBy: 'owner' },
      { package: 'odd-licences', licence: 'SEE LICENSE IN README.md', reason: 'fixture', approvedBy: 'owner' },
      { package: 'no-licence', licence: 'UNKNOWN', reason: 'fixture', approvedBy: 'owner' },
      { package: 'sdk-pkg', licence: 'SEE LICENSE IN LICENSE.md', reason: 'fixture', approvedBy: '' },
    ] })
    const { code, out } = run(['--entry', 'apps/web', '--entry', 'apps/platform-api', '--entry', 'apps/cloud-runner', '--check'])
    expect(code).toBe(0)
    expect(out).toContain('1 licence exception waits')
    expect(out).not.toContain('written')
  })

  it('writes one entry with --out (the Dockerfiles), refuses --out with several and names an unknown entry', () => {
    const { code, out } = run(['--entry', 'apps/platform-api', '--out', 'out/licenses'])
    expect(code).toBe(0)
    expect(out).toContain('✓ THIRD_PARTY_LICENSES.txt and 3 notice files written')
    expect(readFileSync(join(root, 'out', 'licenses', 'NOTICE'), 'utf8')).toBe('Fixture NOTICE\n')
    expect(() => parseCliArgs(['--entry', 'apps/web', '--entry', 'apps/platform-api', '--out', 'x'])).toThrow('--out takes one --entry')
    expect(() => parseCliArgs([])).toThrow('Name the app with --entry (apps/electron, apps/platform-api, apps/cloud-runner, apps/relay, apps/own-machine, apps/terminal, apps/agent-runtime, apps/agent-console, apps/web, sdks/python)')
    const unknown = run(['--entry', 'apps/test-client'])
    expect(unknown.code).toBe(1)
    expect(unknown.out).toContain('--entry apps/test-client: not an app this script lists')
  })
})

describe('the kit for Python (sdks/python, ADK-5)', () => {
  /** The project file of the kit, with changes, in the fixture's tree. */
  const writeKit = (change: (text: string) => string = (text) => text): void => {
    const kit = join(root, 'sdks', 'python')
    mkdirSync(kit, { recursive: true })
    writeFileSync(join(kit, 'pyproject.toml'), change(readFileSync(join(REPO_ROOT, 'sdks/python/pyproject.toml'), 'utf8')))
    for (const name of ['LICENSE', 'NOTICE']) writeFileSync(join(kit, name), readFileSync(join(root, name)))
  }
  const check = () => run(['--entry', 'sdks/python', '--check'])

  it('passes with no dependency, our licence and its texts', () => {
    writeKit()
    expect(check()).toEqual({ code: 0, out: 'the kit for Python: our own files alone\n✓ Licence policy: Apache-2.0, with its texts' })
    expect(pythonKitProblems(REPO_ROOT)).toEqual([])
  })

  it.each([
    ['a dependency', 'dependencies = []', 'dependencies = ["httpx>=0.28"]', 'needs "httpx>=0.28" at run time'],
    ['an optional one', 'dependencies = []', 'dependencies = []\noptional-dependencies = { fast = ["orjson"] }', 'needs "orjson" at run time'],
    ['one that the build decides', 'dependencies = []', 'dynamic = ["dependencies"]', 'lets the build decide "dependencies"'],
    ['another licence', 'license = "Apache-2.0"', 'license = "MIT"', 'names the licence "MIT"'],
    ['no licence', 'license = "Apache-2.0"\n', '', 'names the licence "none"'],
    ['a licence text that is not named', '"LICENSE", "NOTICE"', '"LICENSE"', 'does not name NOTICE'],
  ])('fails with %s', (_, from, to, said) => {
    writeKit((text) => {
      expect(text).toContain(from)
      return text.replace(from, to)
    })
    const { code, out } = check()
    expect(code).toBe(1)
    expect(out).toContain(said)
    expect(out.split('\n')).toHaveLength(1)
  })

  it('fails when a copy of a licence text is old or missing, and when the kit is not there', () => {
    writeKit()
    writeFileSync(join(root, 'sdks/python/NOTICE'), 'an older one')
    rmSync(join(root, 'sdks/python/LICENSE'))
    expect(check()).toEqual({ code: 1, out: '✗ sdks/python/LICENSE is not the one of the repository: copy LICENSE there\n✗ sdks/python/NOTICE is not the one of the repository: copy NOTICE there' })
    rmSync(join(root, 'sdks'), { recursive: true })
    expect(check()).toEqual({ code: 1, out: '✗ sdks/python/pyproject.toml is missing' })
  })

  it('has no list to write', () => {
    writeKit()
    expect(run(['--entry', 'sdks/python', '--out', 'x'])).toEqual({ code: 1, out: '✗ --entry sdks/python has no list to write: the kit includes no other package' })
  })
})

describe('the repository', () => {
  it('has the root script licenses:check for the eight cloud entries and the kit for Python', () => {
    const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string> }
    expect(pkg.scripts['licenses:check']).toBe('bun scripts/licenses/collect.ts --entry apps/web --entry apps/platform-api --entry apps/cloud-runner --entry apps/relay --entry apps/own-machine --entry apps/terminal --entry apps/agent-runtime --entry apps/agent-console --entry sdks/python --check')
  })

  it("walks the folders each image's Dockerfile installs", () => {
    const api = readFileSync(join(REPO_ROOT, 'infra', 'Dockerfile.api'), 'utf8')
    const runner = readFileSync(join(REPO_ROOT, 'infra', 'Dockerfile.runner'), 'utf8')
    const filterOf = (folder: string) => (JSON.parse(readFileSync(join(REPO_ROOT, folder, 'package.json'), 'utf8')) as { name: string }).name
    // a stage of its own can install a package once more: the API's does for the speech model (DRD-14)
    const filters = (text: string) => [...new Set([...text.matchAll(/--filter '?([@\w/.-]+)'?/g)].map(match => match[1]))].sort()
    // ACR-2: and it installs a package of ours once more for the native library that the first install leaves out. The list has it, since platform-api depends on it
    const own = JSON.parse(readFileSync(join(REPO_ROOT, 'apps', 'platform-api', 'package.json'), 'utf8')) as { dependencies: Record<string, string> }
    expect(filters(api).filter(name => name !== '@nexgile/data-across')).toEqual(CLOUD_ENTRIES['apps/platform-api']!.walk.map(filterOf).sort())
    expect(own.dependencies).toHaveProperty(['@nexgile/data-across'])
    expect(filters(runner)).toEqual(CLOUD_ENTRIES['apps/cloud-runner']!.walk.map(filterOf).sort())
    expect(filters(readFileSync(join(REPO_ROOT, 'infra', 'Dockerfile.relay'), 'utf8'))).toEqual(CLOUD_ENTRIES['apps/relay']!.walk.map(filterOf).sort())
    // SHP-1: with the packages of the Console's pages, which this image serves. 'nexgile-code' is only installed where they are built
    const runtime = readFileSync(join(REPO_ROOT, 'infra', 'Dockerfile.agent-runtime'), 'utf8')
    expect(filters(runtime.slice(runtime.indexOf('AS notices')))).toEqual(CLOUD_ENTRIES['apps/agent-runtime']!.walk.map(filterOf).sort())
  })

  it('passes the policy for the eight cloud entries (bun run licenses:check), quickly', () => {
    // The images are Linux. A Windows checkout installs sharp's Windows build, @img/sharp-win32-*, which carries
    // libvips inside it (Apache-2.0 AND LGPL-3.0-or-later); no image installs it, and the Linux build loads libvips
    // from @img/sharp-libvips-*, which policy.json covers (DSK-06).
    const inAnImage = (failure: { name: string }) => !(process.platform === 'win32' && failure.name.startsWith('@img/sharp-win32-'))
    const started = performance.now()
    for (const entry of Object.keys(CLOUD_ENTRIES)) {
      const result = collectCloudLicences({ entry, check: true })
      expect({ entry, errors: result.errors, failures: result.policy!.failures.filter(inAnImage) }).toEqual({ entry, errors: [], failures: [] })
      // the relay (SRC-10) and the two agent programs (AFD-2) have few packages of their own and what those need, the program for own machines (MCH-9) one
      expect(result.entries.length).toBeGreaterThan(['apps/platform-api', 'apps/cloud-runner', 'apps/web', 'apps/terminal'].includes(entry) ? 100 : entry === 'apps/own-machine' ? 0 : 1)
    }
    // The issue's budget is 30 s for the script; the test gets the same, not the default 5 s (a full local run took 6.5 s)
    expect(performance.now() - started).toBeLessThan(30_000)
  }, 30_000)
})
