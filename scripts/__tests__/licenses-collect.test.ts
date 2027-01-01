/**
 * DSK-14 (#441): the third-party licence list of the desktop app (scripts/licenses/collect.ts), its
 * licence policy (scripts/licenses/spdx.ts, policy.json) and the renderer's metafile plugin. Fixture
 * repositories are written to a temporary folder (scripts/__tests__/fixtures/licenses/tree.ts); no network.
 */
import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import * as yaml from 'js-yaml'
import {
  applyPolicy, artifactKitDir, artifactKitEntries, binaryEntries, builderPackageDirs, collectDesktopLicences, counted, dependencyChains, exceptionCovers,
  main, mergeEntries, metafileInputs, packageDirsFromMetafiles, packagePathOf, packagesFromMetafiles, parseCliArgs,
  parseThirdPartyList, readmeLicenceSection, readPackageLicence, readPolicy, renderThirdPartyList, staticPrefix, versionFrom,
  NOTICE_FILES, REPO_ROOT, type LicenceEntry,
} from '../licenses/collect'
import { evaluateLicence, licenceFromPackageJson, parseSpdx } from '../licenses/spdx'
import { bundledModules, moduleInputs } from '../../apps/electron/vite-plugins/bundled-modules'
import { MAIN_META, REPO, writeTree } from './fixtures/licenses/tree'

let root: string
let entryDir: string

function writeMeta(name: string, meta: object): string {
  const file = join(entryDir, 'dist', 'meta', name)
  mkdirSync(join(entryDir, 'dist', 'meta'), { recursive: true })
  writeFileSync(file, JSON.stringify(meta))
  return file
}

function setPolicy(patch: Record<string, unknown>): void {
  const file = join(root, 'scripts', 'licenses', 'policy.json')
  const policy = JSON.parse(readFileSync(file, 'utf8'))
  writeFileSync(file, JSON.stringify({ ...policy, ...patch }))
}

function captureConsole(): { lines: () => string; restore: () => void } {
  const out: string[] = []
  const log = spyOn(console, 'log').mockImplementation((...args: unknown[]) => { out.push(args.join(' ')) })
  const error = spyOn(console, 'error').mockImplementation((...args: unknown[]) => { out.push(args.join(' ')) })
  return { lines: () => out.join('\n'), restore: () => { log.mockRestore(); error.mockRestore() } }
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'nexgile-licences-'))
  writeTree(root, REPO)
  entryDir = join(root, 'apps', 'electron')
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('metafiles', () => {
  it('lists every package whose files are in a metafile: plain, scoped and nested node_modules', () => {
    const meta = writeMeta('main.json', MAIN_META)
    expect([...packagesFromMetafiles([meta], root)].sort()).toEqual(['@scope/scoped', 'nested-pkg', 'plain-pkg'])
    // The nested copy is the one bundled: lib-a's own nested-pkg 2.0.0, not the hoisted 1.0.0
    const dirs = packageDirsFromMetafiles([meta], root)
    const nested = [...dirs].find(([, name]) => name === 'nested-pkg')![0]
    expect(readPackageLicence(nested).version).toBe('2.0.0')
    // The app's own files and the workspace package are Nexgile Code itself, not third-party
    expect([...dirs.values()]).not.toContain('@fixture/shared')
  })

  it('finds the package of any input path esbuild, Bun or Rollup writes', () => {
    expect(packagePathOf('node_modules/react/index.js')).toEqual({ prefix: 'node_modules/react', name: 'react' })
    expect(packagePathOf('node_modules/@scope/pkg/dist/a.js')).toEqual({ prefix: 'node_modules/@scope/pkg', name: '@scope/pkg' })
    expect(packagePathOf('node_modules/a/node_modules/@b/c/x.js')).toEqual({ prefix: 'node_modules/a/node_modules/@b/c', name: '@b/c' })
    expect(packagePathOf('../../node_modules/pi-ai/dist/index.js')).toEqual({ prefix: '../../node_modules/pi-ai', name: 'pi-ai' })
    expect(packagePathOf('C:\\repo\\node_modules\\@scope\\pkg\\a.js')).toEqual({ prefix: 'C:/repo/node_modules/@scope/pkg', name: '@scope/pkg' })
    expect(packagePathOf('node_modules/.bun/react@18.3.1/node_modules/react/index.js')?.name).toBe('react')
    expect(packagePathOf('\0/repo/node_modules/lodash/lodash.js?commonjs-proxy')).toEqual({ prefix: '/repo/node_modules/lodash', name: 'lodash' })
    expect(packagePathOf('/repo/node_modules/katex/dist/fonts/KaTeX_Main-Regular.woff2#hash')?.name).toBe('katex')
    expect(packagePathOf('node_modules/.vite/deps/react.js')).toBeNull()
    expect(packagePathOf('node_modules/@scope')).toBeNull()
    expect(packagePathOf('apps/electron/src/main/index.ts')).toBeNull()
    expect(packagePathOf('\0vite/preload-helper.js')).toBeNull()
    expect(packagePathOf('(disabled):fs')).toBeNull()
    expect(packagePathOf('my node_modules folder/x.js')).toBeNull()
  })

  it('resolves paths a build run from a package folder writes (../../node_modules/...)', () => {
    const meta = writeMeta('pi-agent-server.json', { inputs: { 'src/index.ts': {}, '../../node_modules/plain-pkg/index.js': {} } })
    expect([...packagesFromMetafiles([meta], root)]).toEqual(['plain-pkg'])
  })

  it('names the file when a metafile is malformed, has no inputs or names a package that is not installed', () => {
    const broken = writeMeta('broken.json', {})
    writeFileSync(broken, '{ "inputs": ')
    expect(() => metafileInputs(broken)).toThrow('broken.json is not a readable metafile')
    const empty = writeMeta('empty.json', { outputs: {} })
    expect(() => metafileInputs(empty)).toThrow('empty.json has no "inputs" object')
    const missing = writeMeta('missing.json', { inputs: { 'node_modules/gone-pkg/index.js': {} } })
    expect(() => packagesFromMetafiles([missing], root)).toThrow('missing.json names gone-pkg')
  })
})

describe('package licences', () => {
  it('reads the licence field and LICENSE*, LICENCE*, COPYING* and NOTICE* files', () => {
    const scoped = readPackageLicence(join(root, 'node_modules', '@scope', 'scoped'))
    expect(scoped).toMatchObject({ name: '@scope/scoped', version: '2.0.0', licence: 'Apache-2.0' })
    expect(scoped.texts.map(text => text.file)).toEqual(['LICENSE.txt', 'NOTICE'])
    expect(scoped.texts[1]!.text).toBe('Scoped NOTICE: includes software by Scope Inc.')
  })

  it('gives "SEE LICENSE IN <file>" that file\'s text, Unicode kept and line ends normalised', () => {
    const odd = readPackageLicence(join(root, 'node_modules', 'odd-licences'))
    expect(odd.licence).toBe('SEE LICENSE IN README.md')
    expect(odd.texts).toHaveLength(1)
    expect(odd.texts[0]!.file).toBe('README.md')
    expect(odd.texts[0]!.text).toContain('Use of this package is subject to the Odd Terms.')
    expect(odd.texts[0]!.text).toContain('Ünïcødé ✓ and right-to-left: שלום\nEnd.')
    expect(odd.texts[0]!.text).not.toContain('\r')
  })

  it('never reads a "SEE LICENSE IN" file outside the package', () => {
    const dir = join(root, 'node_modules', 'escape-pkg')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'escape-pkg', version: '1.0.0', license: 'SEE LICENSE IN ../../NOTICE' }))
    expect(readPackageLicence(dir).texts).toEqual([])
  })

  it('reads the legacy licence forms and falls back to the README\'s licence section', () => {
    expect(licenceFromPackageJson({ licenses: [{ type: 'MIT' }, { type: 'Apache-2.0' }] })).toBe('(MIT OR Apache-2.0)')
    expect(licenceFromPackageJson({ license: { type: 'ISC' } })).toBe('ISC')
    expect(licenceFromPackageJson({ license: ['BSD-2-Clause'] })).toBe('BSD-2-Clause')
    expect(licenceFromPackageJson({})).toBe('UNKNOWN')
    expect(licenceFromPackageJson({ license: '  ' })).toBe('UNKNOWN')
    const dir = join(root, 'node_modules', 'readme-only')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'readme-only', version: '0.0.1' }))
    writeFileSync(join(dir, 'Readme.md'), '# readme-only\n\nUsage.\n\n## License\n\n  The MIT License (MIT)\n\n  Copyright (c) 2014 Someone\n\n## Other\n\nmore\n')
    const entry = readPackageLicence(dir)
    expect(entry.licence).toBe('UNKNOWN')
    expect(entry.texts).toEqual([{ file: 'Readme.md (licence section)', text: '## License\n\n  The MIT License (MIT)\n\n  Copyright (c) 2014 Someone' }])
    expect(readmeLicenceSection('# x\n\n## License\n')).toBeNull()
    expect(readmeLicenceSection('no headings')).toBeNull()
  })
})

describe('licence policy', () => {
  const policy = { allow: ['MIT', 'ISC', 'Apache-2.0', 'BSD-3-Clause', 'LGPL-2.1-or-later'], deny: ['AGPL-*', 'SSPL-*'] }

  it('allows, denies or calls unknown each kind of licence value', () => {
    expect(evaluateLicence('MIT', policy)).toBe('allowed')
    expect(evaluateLicence('mit', policy)).toBe('allowed')
    expect(evaluateLicence('AGPL-3.0', policy)).toBe('denied')
    expect(evaluateLicence('AGPL-3.0-or-later', policy)).toBe('denied')
    expect(evaluateLicence('SSPL-1.0', policy)).toBe('denied')
    expect(evaluateLicence('(MIT OR AGPL-3.0)', policy)).toBe('allowed')
    expect(evaluateLicence('MIT AND AGPL-3.0', policy)).toBe('denied')
    expect(evaluateLicence('(MIT AND (ISC OR GPL-3.0))', policy)).toBe('allowed')
    expect(evaluateLicence('MIT AND GPL-3.0', policy)).toBe('unknown')
    expect(evaluateLicence('GPL-3.0 OR AGPL-3.0', policy)).toBe('unknown')
    expect(evaluateLicence('LGPL-2.1+', policy)).toBe('allowed')
    expect(evaluateLicence('AGPL-3.0 WITH Some-exception', policy)).toBe('denied')
    expect(evaluateLicence('Apache-2.0 WITH LLVM-exception', policy)).toBe('unknown')
    for (const value of ['', 'UNKNOWN', 'UNLICENSED', 'SEE LICENSE IN README.md', 'public domain', 'MIT OR', '(MIT', 'MIT)', 'OR MIT']) {
      expect(evaluateLicence(value, policy)).toBe('unknown')
    }
    expect(parseSpdx('(MIT OR Apache-2.0) AND BSD-3-Clause')).not.toBeNull()
  })

  it('matches an exception by package (or prefix-*) and the exact licence it was reviewed for', () => {
    const exception = { package: '@anthropic-ai/claude-agent-sdk-*', licence: 'SEE LICENSE IN LICENSE.md', reason: 'r', approvedBy: '' }
    expect(exceptionCovers(exception, { name: '@anthropic-ai/claude-agent-sdk-linux-x64', licence: 'SEE LICENSE IN LICENSE.md' })).toBe(true)
    expect(exceptionCovers(exception, { name: '@anthropic-ai/claude-agent-sdk-linux-x64', licence: 'SEE LICENSE IN README.md' })).toBe(false)
    expect(exceptionCovers(exception, { name: '@anthropic-ai/other', licence: 'SEE LICENSE IN LICENSE.md' })).toBe(false)
  })

  it('refuses a policy exception without a reason', () => {
    setPolicy({ exceptions: [{ package: 'agpl-pkg', licence: 'AGPL-3.0', reason: ' ', approvedBy: '' }] })
    expect(() => readPolicy(join(root, 'scripts', 'licenses', 'policy.json'))).toThrow('needs "package", "licence" and a "reason"')
  })

  it('fails --check on an AGPL package and prints it with the chain that pulls it in', () => {
    writeMeta('main.json', { inputs: { ...MAIN_META.inputs, 'node_modules/agpl-pkg/index.js': {} } })
    const output = captureConsole()
    let code: number
    try {
      code = main(['--entry', 'apps/electron', '--check'], root)
    } finally {
      output.restore()
    }
    expect(code).toBe(1)
    expect(output.lines()).toContain('agpl-pkg 1.0.0: denied licence "AGPL-3.0" (pulled in by @fixture/electron > lib-a > agpl-pkg)')
  })

  it('passes with an exception that has a reason, and fails it on a release until the owner approves it', () => {
    writeMeta('main.json', { inputs: { ...MAIN_META.inputs, 'node_modules/agpl-pkg/index.js': {}, 'node_modules/odd-licences/README.md': {} } })
    setPolicy({
      exceptions: [
        { package: 'agpl-pkg', licence: 'AGPL-3.0', reason: 'used only to test', approvedBy: '' },
        { package: 'odd-licences', licence: 'SEE LICENSE IN README.md', reason: 'Odd Terms reviewed', approvedBy: 'Aryan, #441 comment' },
      ],
    })
    const pending = collectDesktopLicences({ root, entryDir, check: true })
    expect(pending.policy!.failures).toEqual([])
    expect(pending.policy!.pending.map(finding => finding.name)).toEqual(['agpl-pkg'])
    expect(pending.policy!.excepted.map(finding => finding.name)).toEqual(['odd-licences'])
    const release = collectDesktopLicences({ root, entryDir, check: true, requireApproved: true })
    expect(release.policy!.failures.map(finding => finding.name)).toEqual(['agpl-pkg'])
    const output = captureConsole()
    let code: number
    try {
      code = main(['--entry', 'apps/electron', '--require-approved'], root)
    } finally {
      output.restore()
    }
    expect(code).toBe(1)
    expect(output.lines()).toContain('(the exception is not approved yet)')
  })

  it('treats "SEE LICENSE IN" as unknown: it needs an exception', () => {
    writeMeta('main.json', { inputs: { 'node_modules/odd-licences/README.md': {} } })
    const result = collectDesktopLicences({ root, entryDir, check: true })
    expect(result.policy!.failures.map(finding => `${finding.name}: ${finding.verdict}`)).toEqual(['odd-licences: unknown'])
    expect(result.policy!.failures[0]!.chain).toEqual(['@fixture/shared', 'odd-licences'])
  })

  it('finds a shortest dependency chain from a workspace package', () => {
    const target = join(root, 'node_modules', 'lib-a', 'node_modules', 'nested-pkg')
    expect(dependencyChains(root, new Set([target])).get(target)).toEqual(['@fixture/electron', 'lib-a', 'nested-pkg'])
  })

  it('applies to programs too', () => {
    const entries: LicenceEntry[] = [{ name: 'tool', version: '1', licence: 'GPL-2.0-only', texts: [], source: 'binary' }]
    const result = applyPolicy(entries, { status: 'x', allow: ['MIT'], deny: [], exceptions: [] })
    expect(result.failures[0]).toMatchObject({ name: 'tool', verdict: 'unknown', chain: ['tool'] })
  })
})

describe('the list', () => {
  it('writes the six files and desktop-packages.json, one section per package and program', () => {
    writeMeta('main.json', MAIN_META)
    writeMeta('copied-assets.json', { inputs: { 'node_modules/@scope/scoped/dist/index.js': {} } })
    const outDir = join(entryDir, 'dist', 'licenses')
    const result = collectDesktopLicences({ root, entryDir, outDir, target: 'linux-x64' })
    expect(result.errors).toEqual([])
    for (const file of NOTICE_FILES) expect(existsSync(join(outDir, file))).toBe(true)
    expect(readFileSync(join(outDir, 'NOTICE'), 'utf8')).toBe('Fixture NOTICE\n')
    expect(readFileSync(join(outDir, 'LICENSES.chromium.html'), 'utf8')).toContain('Chromium credits')

    const list = readFileSync(join(outDir, 'THIRD_PARTY_LICENSES.txt'), 'utf8')
    const sections = parseThirdPartyList(list)
    const packages = JSON.parse(readFileSync(join(entryDir, 'dist', 'meta', 'desktop-packages.json'), 'utf8')) as Array<{ name: string; version: string; source: string }>
    expect(sections.length).toBe(packages.length)
    expect(packages.map(pkg => `${pkg.name}@${pkg.version} ${pkg.source}`)).toEqual([
      '@scope/scoped@2.0.0 bundle',
      '@tools/tool-core@1.0.0 resource',
      '@tools/tool-linux-x64@1.0.0 resource',
      'bun@1.3.10 binary',
      'electron@39.2.7 binary',
      'helper-dep@0.1.0 resource',
      'nested-pkg@2.0.0 bundle',
      'plain-pkg@1.2.3 bundle',
      'resource-pkg@3.0.0 resource',
      'uv@0.10.6 binary',
    ])
    expect(sections.map(section => section.name)).toEqual(packages.map(pkg => pkg.name))
    expect(list).toContain('10 packages and programs (linux-x64).')
    expect(list).toContain('Copyright (c) Nested Two')
    expect(list).not.toContain('Copyright (c) Nested One')
    expect(list).toContain('Scoped NOTICE: includes software by Scope Inc.')
    expect(list).toContain('Source: https://github.com/astral-sh/uv')
    expect(list).toContain('Licence: (MIT OR Apache-2.0)')
    expect(list).not.toContain('@fixture/shared')
  })

  it('renders sorted sections that parse back', () => {
    const entries: LicenceEntry[] = [
      { name: 'zeta', version: '1.0.0', licence: 'MIT', texts: [{ file: 'LICENSE', text: 'Z' }], source: 'bundle' },
      { name: '@a/b', version: '2.0.0', licence: 'ISC', texts: [], source: 'resource', note: 'A note.' },
      { name: 'Alpha', version: '0.1.0', licence: 'MIT', texts: [{ file: 'LICENSE', text: 'Package: fake\nVersion: 9' }], source: 'binary', origin: 'https://example.com' },
    ]
    const text = renderThirdPartyList(entries)
    expect(parseThirdPartyList(text)).toEqual([
      { name: '@a/b', version: '2.0.0', licence: 'ISC' },
      { name: 'Alpha', version: '0.1.0', licence: 'MIT' },
      { name: 'zeta', version: '1.0.0', licence: 'MIT' },
    ])
    expect(text).toContain('The package ships no licence file; it declares the licence "ISC".')
    expect(text).toContain('Note: A note.')
    expect(parseThirdPartyList(text.replace(/\n/g, '\r\n'))).toHaveLength(3)
  })

  it('keeps one entry per package version, bundled before shipped as files', () => {
    const merged = mergeEntries([
      { name: 'react', version: '18.3.1', licence: 'MIT', texts: [], source: 'resource', note: 'kit' },
      { name: 'react', version: '18.3.1', licence: 'MIT', texts: [{ file: 'LICENSE', text: 'x' }], source: 'bundle' },
      { name: 'react', version: '19.0.0', licence: 'MIT', texts: [], source: 'bundle' },
    ])
    expect(merged.map(entry => `${entry.version} ${entry.source} ${entry.texts.length} ${entry.note ?? ''}`)).toEqual(['18.3.1 bundle 1 kit', '19.0.0 bundle 0 '])
  })

  it('stops without metafiles, and warns about an extraResources package that is not staged yet', () => {
    expect(collectDesktopLicences({ root, entryDir }).errors[0]).toContain('no metafiles in apps/electron/dist/meta')
    writeMeta('main.json', MAIN_META)
    rmSync(join(root, 'node_modules', 'resource-pkg'), { recursive: true })
    const dev = collectDesktopLicences({ root, entryDir })
    expect(dev.errors).toEqual([])
    expect(dev.warnings[0]).toContain('ships node_modules/resource-pkg, which is not staged')
    expect(collectDesktopLicences({ root, entryDir, staged: true }).errors[0]).toContain('ships node_modules/resource-pkg, which is not staged')
  })

  it('prefers the staged copy of an extraResources package to the installed one', () => {
    writeTree(entryDir, { 'node_modules/resource-pkg/package.json': { name: 'resource-pkg', version: '3.1.0', license: 'MIT' } })
    const { dirs } = builderPackageDirs(entryDir, root)
    expect(dirs.map(dir => readPackageLicence(dir).version + ' ' + readPackageLicence(dir).name)).toContain('3.1.0 resource-pkg')
    expect(staticPrefix('resources/bin/darwin-${arch}/**/*')).toBe('resources/bin')
    expect(staticPrefix('node_modules/@lydell')).toBe('node_modules/@lydell')
  })

  it('fails when node_modules/electron is not the Electron that electron-builder packages', () => {
    writeMeta('main.json', MAIN_META)
    writeTree(root, { 'node_modules/electron/package.json': { name: 'electron', version: '40.0.0', license: 'MIT' } })
    expect(collectDesktopLicences({ root, entryDir }).errors.join('\n')).toContain('packages Electron 39.2.7 but node_modules/electron is 40.0.0')
  })

  it('reads the downloaded programs\' versions from the build and needs their licence texts', () => {
    expect(versionFrom(root, 'scripts/build/common.ts#BUN_VERSION')).toBe('1.3.10')
    expect(() => versionFrom(root, 'scripts/build/common.ts#NOPE')).toThrow('NOPE is not set')
    expect(() => versionFrom(root, 'scripts/build/common.ts')).toThrow('<file>#<CONSTANT>')
    rmSync(join(root, 'scripts', 'licenses', 'texts', 'uv-APACHE'))
    expect(() => binaryEntries(root, join(root, 'scripts', 'licenses', 'binaries.json'))).toThrow('uv-APACHE of uv is missing')
  })

  it('lists the artifact kit\'s npm components and the packages its app modules contain', () => {
    const kit = artifactKitDir(root)
    writeTree(kit, {
      'manifest.json': { files: [
        { file: 'chart.js', name: 'Chart.js', version: '4.5.1', license: 'MIT', licenseFile: 'licenses/chart.js.txt', source: 'npm:chart.js@4.5.1/dist/chart.umd.min.js' },
        { file: 'kit.css', name: 'Kit', version: '1.0.0', license: 'Apache-2.0', source: 'nexgile-code (written for this kit)' },
        { file: 'app/recharts.mjs', name: 'Recharts', version: '3.10.1', license: 'MIT', licenseFile: 'licenses/recharts.txt', source: 'npm:recharts@3.10.1/package.json', contains: ['plain-pkg 1.2.3 (MIT)', 'not-installed 9.9.9 (ISC)'] },
      ] },
      'licenses/chart.js.txt': 'Chart.js MIT\n',
      'licenses/recharts.txt': 'Recharts MIT\n',
    })
    const entries = artifactKitEntries(kit, root)
    expect(entries.map(entry => `${entry.name}@${entry.version} ${entry.licence}`)).toEqual(['chart.js@4.5.1 MIT', 'recharts@3.10.1 MIT', 'plain-pkg@1.2.3 MIT', 'not-installed@9.9.9 ISC'])
    expect(entries[2]!.texts[0]!.text).toContain('Plain Author')
    expect(entries[3]!.texts[0]!.text).toBe('Recharts MIT')
  })

  it('says "1 package" and "2 packages"', () => {
    expect(counted(1, 'problem')).toBe('1 problem')
    expect(counted(0, 'problem')).toBe('0 problems')
    expect(counted(2, 'licence exception waits', 'licence exceptions wait')).toBe('2 licence exceptions wait')
  })

  it('parses its command line', () => {
    expect(parseCliArgs(['--entry', 'apps/electron', '--check'])).toMatchObject({ entries: ['apps/electron'], check: true, requireApproved: false })
    expect(parseCliArgs(['--entry=apps/electron', '--out=x', '--require-approved'])).toMatchObject({ out: 'x', check: true, requireApproved: true })
    expect(() => parseCliArgs([])).toThrow('Name the app with --entry (apps/electron, ')
    expect(() => parseCliArgs(['--entry'])).toThrow('--entry needs a value')
    expect(() => parseCliArgs(['--entry', 'apps/electron', '--nope'])).toThrow('Unknown option --nope')
    const output = captureConsole()
    try {
      expect(main(['--entry', 'apps/test-client'], root)).toBe(1)
    } finally {
      output.restore()
    }
    // The cloud entries (OPS-14) are scripts/licenses/__tests__/collect.test.ts's
    expect(output.lines()).toContain('--entry apps/test-client: not an app this script lists (apps/electron, apps/platform-api, apps/cloud-runner, apps/relay, apps/own-machine, apps/terminal, apps/agent-runtime, apps/agent-console, apps/web, sdks/python)')
  })
})

describe('the renderer metafile (vite-plugins/bundled-modules.ts)', () => {
  it('keeps real files relative to the repository root and drops virtual modules', () => {
    expect(moduleInputs(['/repo/node_modules/react/index.js', '\0/repo/node_modules/lodash/lodash.js?commonjs-proxy', '\0vite/preload-helper.js', 'vite/modulepreload-polyfill.js', '/repo/packages/app-ui/src/main.tsx', '/repo/node_modules/react/index.js'], '/repo')).toEqual([
      'node_modules/lodash/lodash.js',
      'node_modules/react/index.js',
      'packages/app-ui/src/main.tsx',
    ])
  })

  it('collects chunks and assets of the main build and its workers into one metafile', () => {
    const outFile = join(root, 'apps', 'electron', 'dist', 'meta', 'renderer.json')
    const { plugin, workerPlugin } = bundledModules({ root, outFile })
    const main = plugin() as any
    const worker = workerPlugin() as any
    main.configResolved({ root: join(root, 'packages', 'app-ui', 'src', 'renderer') })
    worker.configResolved({ root: join(root, 'packages', 'app-ui', 'src', 'renderer') })
    worker.generateBundle({}, { 'worker.js': { type: 'chunk', moduleIds: [join(root, 'node_modules', 'nested-pkg', 'index.js')] } })
    main.generateBundle({}, {
      'index.js': { type: 'chunk', moduleIds: [join(root, 'node_modules', 'plain-pkg', 'index.js'), '\0vite/preload-helper.js'] },
      'font.woff2': { type: 'asset', originalFileNames: ['../../../../node_modules/@scope/scoped/dist/index.js'] },
      'style.css': { type: 'asset' },
    })
    main.closeBundle()
    const written = JSON.parse(readFileSync(outFile, 'utf8')) as { inputs: Record<string, object> }
    expect(Object.keys(written.inputs)).toEqual(['node_modules/@scope/scoped/dist/index.js', 'node_modules/nested-pkg/index.js', 'node_modules/plain-pkg/index.js'])
    expect([...packagesFromMetafiles([outFile], root)].sort()).toEqual(['@scope/scoped', 'nested-pkg', 'plain-pkg'])
  })
})

describe('the repository', () => {
  it('ships the notices folder on every platform and keeps build data out of the app', () => {
    const config = yaml.load(readFileSync(join(REPO_ROOT, 'apps', 'electron', 'electron-builder.yml'), 'utf8')) as Record<string, any>
    for (const platform of ['mac', 'win', 'linux']) {
      expect(config[platform].extraResources).toContainEqual({ from: 'dist/licenses', to: 'licenses' })
    }
    // electron-builder applies the root files list, then the platform's: an exclusion only holds when no
    // later dist/**/* adds the folder back
    for (const platform of ['mac', 'win', 'linux']) {
      const patterns = [...config.files, ...(config[platform].files ?? [])] as string[]
      const lastInclude = patterns.lastIndexOf('dist/**/*')
      for (const excluded of ['!dist/meta/**', '!dist/licenses/**']) {
        expect(patterns.lastIndexOf(excluded), `${platform}: ${excluded} after dist/**/*`).toBeGreaterThan(lastInclude)
      }
    }
  })

  it('NOTICE names THIRD_PARTY_LICENSES.txt and the root script runs the policy check', () => {
    expect(readFileSync(join(REPO_ROOT, 'NOTICE'), 'utf8')).toContain('THIRD_PARTY_LICENSES.txt')
    const scripts = (JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string> }).scripts
    expect(scripts['licenses:desktop']).toBe('bun scripts/licenses/collect.ts --entry apps/electron --check')
  })

  it('has a valid policy and a licence text for every downloaded program', () => {
    const policy = readPolicy(join(REPO_ROOT, 'scripts', 'licenses', 'policy.json'))
    expect(policy.deny).toEqual(['AGPL-*', 'SSPL-*'])
    for (const exception of policy.exceptions) expect(exception.reason.length).toBeGreaterThan(20)
    // sharp has a package for each system, and only a computer of that system has it installed: on Windows libvips lies inside it
    const libvips = [['@img/sharp-win32-x64', 'Apache-2.0 AND LGPL-3.0-or-later'], ['@img/sharp-win32-arm64', 'Apache-2.0 AND LGPL-3.0-or-later'], ['@img/sharp-libvips-darwin-arm64', 'LGPL-3.0-or-later'], ['@img/sharp-libvips-linux-x64', 'LGPL-3.0-or-later']] as const
    for (const [name, licence] of libvips) expect(policy.exceptions.filter((one) => exceptionCovers(one, { name, licence }))).toHaveLength(1)
    const programs = binaryEntries(REPO_ROOT, join(REPO_ROOT, 'scripts', 'licenses', 'binaries.json'))
    expect(programs.map(program => program.name)).toEqual(['bun', 'uv', 'ripgrep'])
    for (const program of programs) {
      expect(program.version).toMatch(/^\d+\.\d+\.\d+/)
      expect(program.texts.length).toBeGreaterThan(0)
      expect(program.origin).toMatch(/^https:\/\/github\.com\//)
    }
    // The build pins these versions: the checked-in texts are those versions' (scripts/build/common.ts)
    expect(programs.find(program => program.name === 'bun')!.version).toBe('1.4.4')
  })

  it('resolves the release scripts from the repository root', () => {
    expect(resolve(import.meta.dir, '..', '..')).toBe(REPO_ROOT)
  })

  it('reads the artifact kit where it is, so its components are listed (FND-05)', () => {
    expect(existsSync(join(artifactKitDir(REPO_ROOT), 'manifest.json'))).toBe(true)
    expect(artifactKitEntries(artifactKitDir(REPO_ROOT), REPO_ROOT).map(entry => entry.name)).toContain('katex')
  })
})
