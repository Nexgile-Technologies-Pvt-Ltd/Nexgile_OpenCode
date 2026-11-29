/**
 * DSK-14 (#441): scripts/release/check-notices.ts, the release check of the licences and notices inside
 * a packaged desktop app. A fixture repository is built into a temporary folder
 * (fixtures/licenses/tree.ts), its list is written by collect.ts and copied where electron-builder leaves
 * each platform's unpacked app. No network.
 */
import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { collectDesktopLicences, NOTICE_FILES, THIRD_PARTY_FILE } from '../licenses/collect'
import { checkNotices, main, parseArgs, UNPACKED_APPS } from '../release/check-notices'
import { MAIN_META, REPO, writeTree, type FixtureTree } from './fixtures/licenses/tree'

const LINUX = 'linux-unpacked/resources/licenses'

/** The three packages the check always asks for, bundled into the fixture's main process. */
const REQUIRED: FixtureTree = {
  'node_modules/react/package.json': { name: 'react', version: '18.3.1', license: 'MIT' },
  'node_modules/react/LICENSE': 'MIT License\nCopyright (c) Meta Platforms, Inc. and affiliates.\n',
  'node_modules/react/index.js': 'module.exports = {}\n',
  'node_modules/@anthropic-ai/claude-agent-sdk/package.json': { name: '@anthropic-ai/claude-agent-sdk', version: '0.2.0', license: 'SEE LICENSE IN README.md' },
  'node_modules/@anthropic-ai/claude-agent-sdk/README.md': '# Agent SDK\n\nUse is subject to the SDK terms.\n',
  'node_modules/@anthropic-ai/claude-agent-sdk/sdk.mjs': 'export {}\n',
}

const META = {
  inputs: {
    ...MAIN_META.inputs,
    'node_modules/react/index.js': { bytes: 10, imports: [] },
    'node_modules/@anthropic-ai/claude-agent-sdk/sdk.mjs': { bytes: 10, imports: [] },
  },
  outputs: {},
}

let root: string
let entryDir: string
let releaseDir: string

function writeMeta(meta: object, name = 'main.json'): void {
  mkdirSync(join(entryDir, 'dist', 'meta'), { recursive: true })
  writeFileSync(join(entryDir, 'dist', 'meta', name), JSON.stringify(meta))
}

/** Writes the list as the build does and copies the folder into an unpacked app's resources. */
function pack(...layouts: string[]): void {
  const outDir = join(entryDir, 'dist', 'licenses')
  rmSync(outDir, { recursive: true, force: true })
  const result = collectDesktopLicences({ root, entryDir, outDir, target: 'linux-x64' })
  expect(result.errors).toEqual([])
  for (const layout of layouts.length ? layouts : [LINUX]) {
    rmSync(join(releaseDir, layout), { recursive: true, force: true })
    cpSync(outDir, join(releaseDir, layout), { recursive: true })
  }
}

function check(options: { platform?: string; arch?: string } = {}) {
  return checkNotices({ releaseDir, entryDir, root, ...options })
}

function run(argv: string[]): { code: number; output: string } {
  const lines: string[] = []
  const log = spyOn(console, 'log').mockImplementation((...args: unknown[]) => { lines.push(args.join(' ')) })
  const error = spyOn(console, 'error').mockImplementation((...args: unknown[]) => { lines.push(args.join(' ')) })
  try {
    return { code: main(argv, root), output: lines.join('\n') }
  } finally {
    log.mockRestore()
    error.mockRestore()
  }
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'nexgile-notices-'))
  writeTree(root, REPO)
  writeTree(root, REQUIRED)
  entryDir = join(root, 'apps', 'electron')
  releaseDir = join(entryDir, 'release')
  writeMeta(META)
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('check-notices', () => {
  it('passes a packaged app whose licences folder is complete and is this build\'s', () => {
    pack()
    expect(check()).toEqual({ checked: ['linux-x64'], problems: [] })
    const { code, output } = run(['--platform', 'linux', '--arch', 'x64'])
    expect(code).toBe(0)
    expect(output).toContain(`✓ Licences and notices complete in linux-x64: ${NOTICE_FILES.join(', ')}`)
  })

  it('fails when a metafile names a package the packaged list lacks, and passes once the list has it', () => {
    pack()
    // A package bundled after the list was written: the list in the app is an older build's
    writeTree(root, {
      'node_modules/late-pkg/package.json': { name: 'late-pkg', version: '4.5.6', license: 'MIT' },
      'node_modules/late-pkg/LICENSE': 'MIT License\nCopyright (c) Late\n',
      'node_modules/late-pkg/index.js': 'module.exports = 4\n',
    })
    writeMeta({ inputs: { 'node_modules/late-pkg/index.js': { bytes: 1, imports: [] } } }, 'interceptor.json')
    const failed = run(['--release-dir', releaseDir])
    expect(failed.code).toBe(1)
    expect(failed.output).toContain(`linux-x64: ${THIRD_PARTY_FILE} lacks late-pkg 4.5.6, but its files are in this build's bundles (meta/)`)
    expect(failed.output).toContain('(docs/release.md, "Licences and notices")')

    pack()
    expect(run(['--release-dir', releaseDir]).code).toBe(0)
  })

  it('fails when the packaged list has another version of a bundled package', () => {
    pack()
    writeTree(root, { 'node_modules/plain-pkg/package.json': { name: 'plain-pkg', version: '1.2.4', license: 'MIT' } })
    expect(check().problems).toContain(`linux-x64: ${THIRD_PARTY_FILE} lacks plain-pkg 1.2.4, but its files are in this build's bundles (meta/)`)
  })

  for (const file of NOTICE_FILES) {
    it(`fails when ${file} is missing or empty`, () => {
      pack()
      const path = join(releaseDir, LINUX, file)
      rmSync(path)
      expect(check().problems).toContain(`linux-x64: ${LINUX}/${file} is missing`)
      const { code, output } = run([])
      expect(code).toBe(1)
      expect(output).toContain('Licences and notices: 1 problem (docs/release.md, "Licences and notices")')
      writeFileSync(path, '')
      expect(check().problems).toContain(`linux-x64: ${LINUX}/${file} is empty`)
      rmSync(path)
      mkdirSync(path)
      expect(check().problems).toContain(`linux-x64: ${LINUX}/${file} is empty`)
    })
  }

  it('fails when the list does not name Electron, the Agent SDK, React or a downloaded program', () => {
    pack()
    const listPath = join(releaseDir, LINUX, THIRD_PARTY_FILE)
    const list = readFileSync(listPath, 'utf8')
    // Drop the uv and react sections, as a hand-edited or truncated list would
    const sections = list.split(/(?=^={80}$)/m)
    const kept = sections.filter(section => !/^Package: (uv|react)$/m.test(section))
    expect(kept.length).toBe(sections.length - 2)
    writeFileSync(listPath, kept.join(''))
    const problems = check().problems
    expect(problems).toContain(`linux-x64: ${THIRD_PARTY_FILE} does not name react`)
    expect(problems).toContain(`linux-x64: ${THIRD_PARTY_FILE} does not name uv`)
    expect(problems).not.toContain(`linux-x64: ${THIRD_PARTY_FILE} does not name electron`)
    expect(problems).toContain(`linux-x64: ${THIRD_PARTY_FILE} lacks react 18.3.1, but its files are in this build's bundles (meta/)`)
    expect(problems).toContain(`linux-x64: ${THIRD_PARTY_FILE} lacks uv 0.10.6, but desktop-packages.json lists it`)
    expect(problems).toContain(`linux-x64: ${THIRD_PARTY_FILE} has 10 sections but desktop-packages.json lists 12 packages: the list is not this build's`)

    // A build without the Agent SDK in its bundles still has to name it
    writeMeta({ inputs: Object.fromEntries(Object.entries(META.inputs).filter(([path]) => !path.includes('claude-agent-sdk'))) })
    pack()
    expect(check().problems).toContain(`linux-x64: ${THIRD_PARTY_FILE} does not name @anthropic-ai/claude-agent-sdk`)
  })

  it('fails when the list has more sections than this build has packages', () => {
    pack()
    const listPath = join(releaseDir, LINUX, THIRD_PARTY_FILE)
    writeFileSync(listPath, readFileSync(listPath, 'utf8') + `${'='.repeat(80)}\nPackage: zz-left-over\nVersion: 0.0.1\nLicence: MIT\nIncluded as: bundled code\n\n`)
    expect(check().problems).toEqual([`linux-x64: ${THIRD_PARTY_FILE} has 13 sections but desktop-packages.json lists 12 packages: the list is not this build's`])
  })

  it('fails when the build wrote no metafiles or no desktop-packages.json', () => {
    pack()
    rmSync(join(entryDir, 'dist', 'meta', 'desktop-packages.json'))
    expect(check().problems).toEqual([`${join(entryDir, 'dist', 'meta', 'desktop-packages.json')} is missing: run bun run electron:build`])
    rmSync(join(entryDir, 'dist', 'meta'), { recursive: true })
    expect(check().problems[0]).toBe(`no metafiles in ${join(entryDir, 'dist', 'meta')}: the build did not write them`)
  })

  it('names the metafile when it names a package that is not installed', () => {
    pack()
    writeMeta({ inputs: { 'node_modules/gone-pkg/index.js': {} } }, 'extension-host.json')
    expect(check().problems.join('\n')).toContain('extension-host.json names gone-pkg')
  })

  it('fails when no unpacked app is there, or the platform has no known layout', () => {
    expect(check().problems[0]).toStartWith('no unpacked app found (looked for ')
    expect(check().problems[0]).toContain(join(releaseDir, 'linux-unpacked'))
    expect(check().problems[0]).toEndWith(': build it first (bun run scripts/build.ts)')
    expect(check({ platform: 'freebsd' }).problems).toEqual(['no known unpacked app layout for freebsd-*'])
    expect(check({ platform: 'linux', arch: 'ia32' }).problems).toEqual(['no known unpacked app layout for linux-ia32'])
    const { code, output } = run(['--release-dir', join(root, 'nowhere')])
    expect(code).toBe(1)
    expect(output).toContain('no unpacked app found')
  })

  it('checks the macOS and Windows layouts, every app found or only the one asked for', () => {
    const mac = UNPACKED_APPS.find(app => app.platform === 'darwin' && app.arch === 'arm64')!
    const win = UNPACKED_APPS.find(app => app.platform === 'win32' && app.arch === 'x64')!
    expect(mac.licenses).toBe('mac-arm64/Nexgile Code.app/Contents/Resources/licenses')
    expect(win.licenses).toBe('win-unpacked/resources/licenses')
    pack(mac.licenses, win.licenses)
    expect(check()).toEqual({ checked: ['darwin-arm64', 'win32-x64'], problems: [] })
    expect(check({ platform: 'win32', arch: 'x64' })).toEqual({ checked: ['win32-x64'], problems: [] })
    // The Intel Mac build lands in mac/, which is not there
    expect(check({ platform: 'darwin', arch: 'x64' }).problems[0]).toContain(join(releaseDir, 'mac', 'Nexgile Code.app'))

    rmSync(join(releaseDir, mac.licenses, 'LICENSES.chromium.html'))
    expect(check().problems).toEqual([`darwin-arm64: ${mac.licenses}/LICENSES.chromium.html is missing`])
  })

  it('has one layout per platform and architecture the release workflow builds', () => {
    expect(UNPACKED_APPS.map(app => `${app.platform}-${app.arch}`).sort()).toEqual(
      ['darwin-arm64', 'darwin-x64', 'linux-arm64', 'linux-x64', 'win32-arm64', 'win32-x64'],
    )
    for (const app of UNPACKED_APPS) expect(app.licenses.startsWith(`${app.app}/`)).toBe(true)
  })

  it('parses its command line', () => {
    expect(parseArgs(['--platform=darwin', '--arch', 'arm64', '--release-dir', 'out'])).toEqual({ platform: 'darwin', arch: 'arm64', releaseDir: 'out' })
    expect(parseArgs([])).toEqual({})
    expect(() => parseArgs(['--target', 'linux'])).toThrow('Unknown option --target')
    const { code, output } = run(['--nope'])
    expect(code).toBe(1)
    expect(output).toContain('Unknown option --nope')
  })
})
