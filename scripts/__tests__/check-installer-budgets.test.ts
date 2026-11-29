import { afterEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import yaml from 'js-yaml'
import {
  checkInstallerBudgets,
  folderBytes,
  installerAnnotations,
  installerFileName,
  installerKey,
  MIB,
  parseCliArgs,
  parseInstallerBudgets,
  renderInstallerTable,
  unpackedAppPath,
  type InstallerBudgets,
} from '../check-installer-budgets'

const ROOT = join(import.meta.dir, '..', '..')
const SCRIPT = join(import.meta.dir, '..', 'check-installer-budgets.ts')

let dir: string | null = null
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = null })

/** A release folder with files of exact sizes (path → bytes). */
function makeRelease(files: Record<string, number>): string {
  dir = mkdtempSync(join(tmpdir(), 'installer-budgets-'))
  for (const [path, bytes] of Object.entries(files)) {
    mkdirSync(join(dir, path, '..'), { recursive: true })
    writeFileSync(join(dir, path), Buffer.alloc(bytes))
  }
  return dir
}

const ONE_MB: InstallerBudgets = { 'linux-x64': { maxDownloadMb: 1, maxInstalledMb: 2 } }

describe('installer names and keys', () => {
  it('maps each installer to its manifest key: the main format alone, the others with their format', () => {
    expect(installerKey('Nexgile-Code-arm64.dmg')).toEqual({ key: 'darwin-arm64', platform: 'darwin', arch: 'arm64' })
    expect(installerKey('Nexgile-Code-x64.zip')).toEqual({ key: 'darwin-x64-zip', platform: 'darwin', arch: 'x64' })
    expect(installerKey('Nexgile-Code-arm64.exe')).toEqual({ key: 'win32-arm64', platform: 'win32', arch: 'arm64' })
    expect(installerKey('Nexgile-Code-x64.AppImage')).toEqual({ key: 'linux-x64', platform: 'linux', arch: 'x64' })
    expect(installerKey('Nexgile-Code-arm64.deb')?.key).toBe('linux-arm64-deb')
    expect(installerKey('Nexgile-Code-x64.rpm')?.key).toBe('linux-x64-rpm')
    expect(installerKey('Nexgile-Code-x64.pacman')?.key).toBe('linux-x64-pacman')
  })

  it('is null for files that are not installers', () => {
    for (const name of ['Nexgile-Code-x64.exe.blockmap', 'latest-linux.yml', 'builder-debug.yml', 'Nexgile-Code-ia32.exe', 'nexgile-code-x64.deb', 'Nexgile-Code-x64.snap']) {
      expect(installerKey(name)).toBeNull()
    }
  })

  it('turns every key back into its file name', () => {
    expect(installerFileName('darwin-arm64')).toBe('Nexgile-Code-arm64.dmg')
    expect(installerFileName('darwin-x64-zip')).toBe('Nexgile-Code-x64.zip')
    expect(installerFileName('win32-x64')).toBe('Nexgile-Code-x64.exe')
    expect(installerFileName('linux-arm64')).toBe('Nexgile-Code-arm64.AppImage')
    expect(installerFileName('linux-arm64-pacman')).toBe('Nexgile-Code-arm64.pacman')
    for (const bad of ['linux', 'linux-ia32', 'win32-x64-msi', 'darwin-arm64-deb', 'linux-x64-AppImage']) expect(installerFileName(bad)).toBeNull()
  })

  it('names the unpacked app folder as electron-builder writes it', () => {
    expect(unpackedAppPath('darwin', 'arm64')).toBe(join('mac-arm64', 'Nexgile Code.app'))
    expect(unpackedAppPath('darwin', 'x64')).toBe(join('mac', 'Nexgile Code.app'))
    expect(unpackedAppPath('win32', 'x64')).toBe('win-unpacked')
    expect(unpackedAppPath('win32', 'arm64')).toBe('win-arm64-unpacked')
    expect(unpackedAppPath('linux', 'x64')).toBe('linux-unpacked')
    expect(unpackedAppPath('linux', 'arm64')).toBe('linux-arm64-unpacked')
    expect(() => unpackedAppPath('freebsd', 'x64')).toThrow('unknown platform freebsd')
  })
})

describe('parseInstallerBudgets', () => {
  it('reads the budgets and skips $comment keys', () => {
    expect(parseInstallerBudgets({ $comment: 'why', 'linux-x64': { maxDownloadMb: 300, maxInstalledMb: 900 } })).toEqual({ 'linux-x64': { maxDownloadMb: 300, maxInstalledMb: 900 } })
  })

  it('throws with the key that is wrong', () => {
    expect(() => parseInstallerBudgets(undefined)).toThrow('budgets.json has no installer section')
    expect(() => parseInstallerBudgets({ 'linux-x64-snap': { maxDownloadMb: 1, maxInstalledMb: 1 } })).toThrow('installer.linux-x64-snap: not a <platform>-<arch>[-<format>] key')
    expect(() => parseInstallerBudgets({ 'linux-x64': { maxDownloadMb: 0, maxInstalledMb: 1 } })).toThrow('installer.linux-x64.maxDownloadMb must be a positive number')
    expect(() => parseInstallerBudgets({ 'linux-x64': { maxDownloadMb: 1 } })).toThrow('installer.linux-x64.maxInstalledMb must be a positive number')
    expect(() => parseInstallerBudgets({ 'linux-x64': null })).toThrow('installer.linux-x64.maxDownloadMb must be a positive number')
  })
})

describe('checkInstallerBudgets', () => {
  it('passes a file exactly at its budget', () => {
    const release = makeRelease({ 'Nexgile-Code-x64.AppImage': MIB, 'linux-unpacked/nexgile-code': MIB })
    const checks = checkInstallerBudgets(release, 'linux', 'x64', ONE_MB)
    expect(checks.find(c => c.kind === 'download')).toMatchObject({ key: 'linux-x64', bytes: MIB, budgetMb: 1, status: 'warn' })
    expect(checks.every(c => c.status !== 'over')).toBe(true)
  })

  it('fails a file 1 byte over its budget and names the file, its size and its budget', () => {
    const release = makeRelease({ 'Nexgile-Code-x64.AppImage': MIB + 1, 'linux-unpacked/nexgile-code': MIB })
    const download = checkInstallerBudgets(release, 'linux', 'x64', ONE_MB).find(c => c.kind === 'download')!
    expect(download.status).toBe('over')
    expect(download.message).toBe('Nexgile-Code-x64.AppImage is 1.0 MB (1048577 bytes), over its budget of 1 MB (installer.linux-x64.maxDownloadMb in apps/electron/quality/budgets.json)')
  })

  it('checks the unpacked app against maxInstalledMb, at the budget and 1 byte over', () => {
    const at = checkInstallerBudgets(makeRelease({ 'Nexgile-Code-x64.AppImage': 10, 'linux-unpacked/a': MIB, 'linux-unpacked/resources/b': MIB }), 'linux', 'x64', ONE_MB)
    expect(at.find(c => c.kind === 'installed')).toMatchObject({ key: 'linux-x64', bytes: 2 * MIB, budgetMb: 2, status: 'warn', what: 'installed (linux-unpacked) for Nexgile-Code-x64.AppImage' })
    rmSync(dir!, { recursive: true, force: true })
    const over = checkInstallerBudgets(makeRelease({ 'Nexgile-Code-x64.AppImage': 10, 'linux-unpacked/a': MIB, 'linux-unpacked/resources/b': MIB + 1 }), 'linux', 'x64', ONE_MB)
    expect(over.find(c => c.kind === 'installed')).toMatchObject({ status: 'over' })
    expect(over.find(c => c.kind === 'installed')!.message).toContain('over its budget of 2 MB (installer.linux-x64.maxInstalledMb')
  })

  it('is ok well under the budget and warns above 90%', () => {
    const budgets: InstallerBudgets = { 'linux-x64': { maxDownloadMb: 10, maxInstalledMb: 10 } }
    const checks = checkInstallerBudgets(makeRelease({ 'Nexgile-Code-x64.AppImage': 9 * MIB, 'linux-unpacked/a': 9.5 * MIB }), 'linux', 'x64', budgets)
    expect(checks.map(c => c.status)).toEqual(['ok', 'warn'])
    expect(checks[1]!.message).toBe('installed (linux-unpacked) for Nexgile-Code-x64.AppImage is 9.5 MB, 95% of its budget of 10 MB (installer.linux-x64.maxInstalledMb)')
  })

  it('lists an unexpected extra installer with no budget, as a warning', () => {
    const release = makeRelease({ 'Nexgile-Code-x64.AppImage': 10, 'Nexgile-Code-x64.deb': 20, 'Nexgile-Code-x64-portable.exe': 30, 'linux-unpacked/a': 10 })
    const checks = checkInstallerBudgets(release, 'linux', 'x64', ONE_MB)
    const extra = checks.filter(c => c.status === 'no-budget')
    expect(extra.map(c => [c.what, c.key])).toEqual([['Nexgile-Code-x64-portable.exe', null], ['Nexgile-Code-x64.deb', 'linux-x64-deb']])
    expect(extra[1]!.message).toBe('Nexgile-Code-x64.deb (0.0 MB) has no budget in apps/electron/quality/budgets.json installer (add installer.linux-x64-deb)')
    expect(installerAnnotations(checks)).toEqual(extra.map(c => `::warning title=Installer budget::${c.message}`))
  })

  it('ignores other platforms and architectures, and the blockmaps and update files', () => {
    const release = makeRelease({ 'Nexgile-Code-x64.AppImage': 10, 'Nexgile-Code-arm64.AppImage': 2 * MIB, 'Nexgile-Code-x64.dmg': 2 * MIB, 'Nexgile-Code-x64.AppImage.blockmap': 5, 'latest-linux.yml': 5, 'linux-unpacked/a': 10 })
    expect(checkInstallerBudgets(release, 'linux', 'x64', ONE_MB).map(c => c.what)).toEqual(['Nexgile-Code-x64.AppImage', 'installed (linux-unpacked) for Nexgile-Code-x64.AppImage'])
  })

  it('warns when a budgeted installer of this platform was not built', () => {
    const budgets: InstallerBudgets = { ...ONE_MB, 'linux-x64-rpm': { maxDownloadMb: 1, maxInstalledMb: 2 }, 'linux-arm64-rpm': { maxDownloadMb: 1, maxInstalledMb: 2 } }
    const checks = checkInstallerBudgets(makeRelease({ 'Nexgile-Code-x64.AppImage': 10, 'linux-unpacked/a': 10 }), 'linux', 'x64', budgets)
    expect(checks.find(c => c.status === 'missing')).toMatchObject({ key: 'linux-x64-rpm', message: 'Nexgile-Code-x64.rpm has a budget (installer.linux-x64-rpm) but was not built' })
    expect(checks.filter(c => c.status === 'missing')).toHaveLength(1)
  })

  it('fails when the unpacked app is missing, since its size cannot be checked', () => {
    const checks = checkInstallerBudgets(makeRelease({ 'Nexgile-Code-x64.AppImage': 10 }), 'linux', 'x64', ONE_MB)
    expect(checks.find(c => c.kind === 'installed')).toMatchObject({ status: 'over' })
    expect(installerAnnotations(checks)[0]).toStartWith('::error title=Installer budget::the unpacked app ')
  })

  it('checks the installed size once per installer that has a budget (macOS .dmg and .zip)', () => {
    const budgets: InstallerBudgets = { 'darwin-arm64': { maxDownloadMb: 1, maxInstalledMb: 1 }, 'darwin-arm64-zip': { maxDownloadMb: 1, maxInstalledMb: 1 } }
    const app = join('mac-arm64', 'Nexgile Code.app', 'Contents', 'MacOS', 'Nexgile Code')
    const checks = checkInstallerBudgets(makeRelease({ 'Nexgile-Code-arm64.dmg': 10, 'Nexgile-Code-arm64.zip': 10, [app]: 100 }), 'darwin', 'arm64', budgets)
    expect(checks.filter(c => c.kind === 'installed').map(c => c.key)).toEqual(['darwin-arm64', 'darwin-arm64-zip'])
  })

  it('throws when the release folder does not exist', () => {
    expect(() => checkInstallerBudgets('/no/such/release', 'linux', 'x64', ONE_MB)).toThrow('/no/such/release does not exist. Run scripts/build.ts first.')
  })

  it('puts errors before warnings in the annotations', () => {
    const budgets: InstallerBudgets = { 'linux-x64': { maxDownloadMb: 1, maxInstalledMb: 1 } }
    const checks = checkInstallerBudgets(makeRelease({ 'Nexgile-Code-x64.AppImage': 0.95 * MIB, 'Nexgile-Code-x64.deb': 1, 'linux-unpacked/a': 2 * MIB }), 'linux', 'x64', budgets)
    const annotations = installerAnnotations(checks)
    expect(annotations[0]).toStartWith('::error title=Installer budget::installed (linux-unpacked)')
    expect(annotations.slice(1).every(a => a.startsWith('::warning'))).toBe(true)
  })
})

describe('folderBytes', () => {
  it('counts a symbolic link as the link, not what it points to', () => {
    const release = makeRelease({ 'app/Frameworks/Big.framework/Versions/A/Big': 4096 })
    symlinkSync('Versions/A/Big', join(release, 'app/Frameworks/Big.framework/Big'))
    expect(folderBytes(join(release, 'app'))).toBe(4096 + 'Versions/A/Big'.length)
  })
})

describe('folderBytes and loops', () => {
  it('does not follow a symbolic link that points back up the tree', () => {
    const release = makeRelease({ 'app/Contents/file': 100 })
    symlinkSync('..', join(release, 'app/Contents/loop'))
    expect(folderBytes(join(release, 'app'))).toBe(100 + 2)
  })
})

describe('renderInstallerTable', () => {
  it('has a row per check with size, budget, % used and result', () => {
    const checks = checkInstallerBudgets(makeRelease({ 'Nexgile-Code-x64.AppImage': MIB / 2, 'linux-unpacked/a': 3 * MIB }), 'linux', 'x64', ONE_MB)
    const table = renderInstallerTable('linux', 'x64', checks)
    expect(table).toContain('### Installer and installed-size budgets (linux-x64)')
    expect(table).toContain('| linux-x64 | Nexgile-Code-x64.AppImage | 0.5 MB | 1 MB | 50% | ok |')
    expect(table).toContain('| linux-x64 | installed (linux-unpacked) for Nexgile-Code-x64.AppImage | 3.0 MB | 2 MB | 150% | **over budget** |')
  })
})

describe('parseCliArgs', () => {
  it('defaults to this machine and takes = and space forms', () => {
    expect(parseCliArgs([], { platform: 'linux', arch: 'arm64' })).toEqual({ platform: 'linux', arch: 'arm64', releaseDir: null, budgetsFile: null, json: false })
    expect(parseCliArgs(['--platform=win32', '--arch', 'x64', '--release-dir', 'r', '--budgets=b.json', '--json'], { platform: 'linux', arch: 'x64' })).toEqual({ platform: 'win32', arch: 'x64', releaseDir: 'r', budgetsFile: 'b.json', json: true })
  })

  it('rejects other platforms, architectures and flags', () => {
    expect(() => parseCliArgs(['--platform', 'freebsd'])).toThrow('--platform must be darwin, win32 or linux (got freebsd)')
    expect(() => parseCliArgs(['--platform', 'linux', '--arch', 'ia32'])).toThrow('--arch must be x64 or arm64 (got ia32)')
    expect(() => parseCliArgs(['--size'])).toThrow('unknown argument --size')
  })
})

describe('the command', () => {
  const run = (release: string, budgets: object) => {
    const budgetsFile = join(release, 'budgets.json')
    writeFileSync(budgetsFile, JSON.stringify({ installer: budgets }))
    const proc = Bun.spawnSync([process.execPath, SCRIPT, '--platform=linux', '--arch=x64', `--release-dir=${release}`, `--budgets=${budgetsFile}`], { env: { ...process.env, GITHUB_STEP_SUMMARY: '' } })
    return { code: proc.exitCode, stdout: proc.stdout.toString(), stderr: proc.stderr.toString() }
  }

  it('exits 0 at the budget and 1 one byte over, with the cause on the first line', () => {
    expect(run(makeRelease({ 'Nexgile-Code-x64.AppImage': MIB, 'linux-unpacked/a': MIB }), ONE_MB).code).toBe(0)
    rmSync(dir!, { recursive: true, force: true })
    const over = run(makeRelease({ 'Nexgile-Code-x64.AppImage': MIB + 1, 'linux-unpacked/a': MIB }), ONE_MB)
    expect(over.code).toBe(1)
    expect(over.stdout.split('\n')[0]).toBe('::error title=Installer budget::Nexgile-Code-x64.AppImage is 1.0 MB (1048577 bytes), over its budget of 1 MB (installer.linux-x64.maxDownloadMb in apps/electron/quality/budgets.json)')
    expect(over.stderr).toContain('1 installer budget(s) exceeded')
  })

  it('exits 0 with a warning for an extra installer that has no budget', () => {
    const result = run(makeRelease({ 'Nexgile-Code-x64.AppImage': 10, 'Nexgile-Code-x64.deb': 10, 'linux-unpacked/a': 10 }), ONE_MB)
    expect(result.code).toBe(0)
    expect(result.stdout).toContain('::warning title=Installer budget::Nexgile-Code-x64.deb')
    expect(result.stdout).toContain('| linux-x64-deb | Nexgile-Code-x64.deb | 0.0 MB | no budget | – | ⚠ no budget |')
  })

  it('exits 2 on a broken budgets file', () => {
    const result = run(makeRelease({ 'Nexgile-Code-x64.AppImage': 10 }), { 'linux-x64': { maxDownloadMb: -1, maxInstalledMb: 1 } })
    expect(result.code).toBe(2)
    expect(result.stdout).toContain('::error title=Installer budget::budgets.json installer.linux-x64.maxDownloadMb must be a positive number')
  })
})

describe('budgets.json', () => {
  const realBudgets = () => parseInstallerBudgets(JSON.parse(readFileSync(join(ROOT, 'apps/electron/quality/budgets.json'), 'utf-8')).installer)

  it("has a budget for every REQUIRED_BUILDS key of release.yml and for the macOS .zip", () => {
    const release = yaml.load(readFileSync(join(ROOT, '.github/workflows/release.yml'), 'utf-8')) as { jobs: { publish: { steps: { env?: Record<string, string> }[] } } }
    const required = release.jobs.publish.steps.map(s => s.env?.REQUIRED_BUILDS).find(Boolean)
    expect(required).toBeTruthy()
    const keys = required!.split(',').map(k => k.trim())
    expect(keys).toHaveLength(12)
    expect(Object.keys(realBudgets()).sort()).toEqual([...keys, 'darwin-arm64-zip', 'darwin-x64-zip'].sort())
  })

  it('has a release build job for every platform and architecture it budgets', () => {
    const release = yaml.load(readFileSync(join(ROOT, '.github/workflows/release.yml'), 'utf-8')) as { jobs: { build: { strategy: { matrix: { include: { platform: string; arch: string }[] } }; steps: { name?: string; run?: string }[] } } }
    const built = new Set(release.jobs.build.strategy.matrix.include.map(m => `${m.platform}-${m.arch}`))
    for (const key of Object.keys(realBudgets())) expect(built.has(key.split('-').slice(0, 2).join('-'))).toBe(true)
    const names = release.jobs.build.steps.map(s => s.name)
    expect(names.indexOf('Check installer sizes')).toBeGreaterThan(names.indexOf('Check signatures'))
    expect(release.jobs.build.steps.find(s => s.name === 'Check installer sizes')!.run).toContain('scripts/check-installer-budgets.ts --platform=${{ matrix.platform }} --arch=${{ matrix.arch }}')
  })
})
