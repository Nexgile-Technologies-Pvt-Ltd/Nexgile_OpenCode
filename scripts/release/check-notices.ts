/**
 * Checks the licences and notices inside a packaged desktop app (DSK-14, #441). Run after the build:
 *
 *   bun run scripts/release/check-notices.ts [--platform darwin|win32|linux] [--arch x64|arm64] [--release-dir <dir>]
 *
 * It finds the unpacked app electron-builder left in apps/electron/release (`mac-arm64/` or `mac/`
 * `Nexgile Code.app`, `win-unpacked`, `win-arm64-unpacked`, `linux-unpacked`, `linux-arm64-unpacked`)
 * and fails when its `licenses` folder is missing one of the six files or one is empty, when
 * THIRD_PARTY_LICENSES.txt does not name Electron, the Agent SDK, React and every program of
 * scripts/licenses/binaries.json, or when it lacks a package that this build's metafiles
 * (apps/electron/dist/meta) or desktop-packages.json name, so a list left over from an older build
 * cannot pass. With --platform and --arch it checks that build only; without, every unpacked app found.
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import {
  DESKTOP_PACKAGES_FILE, META_DIR, NOTICE_FILES, REPO_ROOT, THIRD_PARTY_FILE,
  counted, metafilesIn, packageDirsFromMetafiles, packageIdentity, parseThirdPartyList, type BinaryProgram, type DesktopPackage,
} from '../licenses/collect'

export const REQUIRED_NAMES = ['electron', '@anthropic-ai/claude-agent-sdk', 'react'] as const

export interface UnpackedApp {
  platform: 'darwin' | 'win32' | 'linux'
  arch: 'x64' | 'arm64'
  /** The unpacked app (the .app bundle on macOS), relative to the release folder */
  app: string
  /** Its licenses folder, relative to the release folder */
  licenses: string
}

/** Where electron-builder leaves each platform's and architecture's unpacked app. */
export const UNPACKED_APPS: UnpackedApp[] = [
  { platform: 'darwin', arch: 'arm64', app: 'mac-arm64/Nexgile Code.app', licenses: 'mac-arm64/Nexgile Code.app/Contents/Resources/licenses' },
  { platform: 'darwin', arch: 'x64', app: 'mac/Nexgile Code.app', licenses: 'mac/Nexgile Code.app/Contents/Resources/licenses' },
  { platform: 'win32', arch: 'x64', app: 'win-unpacked', licenses: 'win-unpacked/resources/licenses' },
  { platform: 'win32', arch: 'arm64', app: 'win-arm64-unpacked', licenses: 'win-arm64-unpacked/resources/licenses' },
  { platform: 'linux', arch: 'x64', app: 'linux-unpacked', licenses: 'linux-unpacked/resources/licenses' },
  { platform: 'linux', arch: 'arm64', app: 'linux-arm64-unpacked', licenses: 'linux-arm64-unpacked/resources/licenses' },
]

export interface CheckNoticesOptions {
  releaseDir: string
  /** The app folder whose dist/meta describes this build (apps/electron) */
  entryDir: string
  root?: string
  binariesFile?: string
  platform?: string
  arch?: string
}

export interface CheckNoticesResult {
  checked: string[]
  problems: string[]
}

function label(app: UnpackedApp): string {
  return `${app.platform}-${app.arch}`
}

export function checkNotices(options: CheckNoticesOptions): CheckNoticesResult {
  const root = options.root ?? REPO_ROOT
  const binariesFile = options.binariesFile ?? join(root, 'scripts', 'licenses', 'binaries.json')
  const problems: string[] = []
  const checked: string[] = []

  const wanted = UNPACKED_APPS.filter(app => (!options.platform || app.platform === options.platform) && (!options.arch || app.arch === options.arch))
  if (!wanted.length) return { checked, problems: [`no known unpacked app layout for ${options.platform ?? '*'}-${options.arch ?? '*'}`] }
  const found = wanted.filter(app => existsSync(join(options.releaseDir, app.app)))
  if (!found.length) {
    const where = wanted.map(app => join(options.releaseDir, app.app)).join(', ')
    return { checked, problems: [`no unpacked app found (looked for ${where}): build it first (bun run scripts/build.ts)`] }
  }

  // What this build includes: its metafiles' packages and the list collect.ts wrote for it
  const metaDir = join(options.entryDir, META_DIR)
  const metaFiles = metafilesIn(metaDir)
  const expected = new Map<string, string>()
  if (!metaFiles.length) problems.push(`no metafiles in ${metaDir}: the build did not write them`)
  try {
    for (const dir of packageDirsFromMetafiles(metaFiles, root, [options.entryDir]).keys()) {
      const pkg = packageIdentity(dir)
      expected.set(`${pkg.name}@${pkg.version}`, `its files are in this build's bundles (${basename(metaDir)}/)`)
    }
  } catch (error) {
    problems.push((error as Error).message)
  }
  const packagesFile = join(metaDir, DESKTOP_PACKAGES_FILE)
  let packages: DesktopPackage[] = []
  if (!existsSync(packagesFile)) problems.push(`${packagesFile} is missing: run bun run electron:build`)
  else {
    packages = JSON.parse(readFileSync(packagesFile, 'utf8')) as DesktopPackage[]
    for (const pkg of packages) if (!expected.has(`${pkg.name}@${pkg.version}`)) expected.set(`${pkg.name}@${pkg.version}`, `${DESKTOP_PACKAGES_FILE} lists it`)
  }
  const programs = existsSync(binariesFile) ? (JSON.parse(readFileSync(binariesFile, 'utf8')) as BinaryProgram[]).filter(program => !program.inside).map(program => program.name) : []

  for (const app of found) {
    checked.push(label(app))
    const dir = join(options.releaseDir, app.licenses)
    for (const file of NOTICE_FILES) {
      const path = join(dir, file)
      if (!existsSync(path)) problems.push(`${label(app)}: ${app.licenses}/${file} is missing`)
      else if (!statSync(path).isFile() || statSync(path).size === 0) problems.push(`${label(app)}: ${app.licenses}/${file} is empty`)
    }
    const listPath = join(dir, THIRD_PARTY_FILE)
    if (!existsSync(listPath) || !statSync(listPath).isFile()) continue
    const sections = parseThirdPartyList(readFileSync(listPath, 'utf8'))
    const names = new Set(sections.map(section => section.name))
    const versions = new Set(sections.map(section => `${section.name}@${section.version}`))
    for (const name of [...REQUIRED_NAMES, ...programs]) {
      if (!names.has(name)) problems.push(`${label(app)}: ${THIRD_PARTY_FILE} does not name ${name}`)
    }
    for (const [key, why] of [...expected].sort(([a], [b]) => (a < b ? -1 : 1))) {
      if (!versions.has(key)) problems.push(`${label(app)}: ${THIRD_PARTY_FILE} lacks ${key.replace(/@(?=[^@]+$)/, ' ')}, but ${why}`)
    }
    if (packages.length && sections.length !== packages.length) {
      problems.push(`${label(app)}: ${THIRD_PARTY_FILE} has ${sections.length} sections but ${DESKTOP_PACKAGES_FILE} lists ${packages.length} packages: the list is not this build's`)
    }
  }
  return { checked, problems }
}

export function parseArgs(argv: string[]): { platform?: string; arch?: string; releaseDir?: string } {
  const args: { platform?: string; arch?: string; releaseDir?: string } = {}
  for (let i = 0; i < argv.length; i++) {
    const raw = argv[i]!
    const [flag, inline] = raw.includes('=') ? [raw.slice(0, raw.indexOf('=')), raw.slice(raw.indexOf('=') + 1)] : [raw, undefined]
    const value = () => inline ?? argv[++i] ?? ''
    switch (flag) {
      case '--platform': args.platform = value(); break
      case '--arch': args.arch = value(); break
      case '--release-dir': args.releaseDir = value(); break
      default: throw new Error(`Unknown option ${raw}`)
    }
  }
  return args
}

/** The command line: prints every problem and returns the exit code (1 when there is one). */
export function main(argv: string[], root = REPO_ROOT): number {
  let args: ReturnType<typeof parseArgs>
  try {
    args = parseArgs(argv)
  } catch (error) {
    console.error(`✗ ${(error as Error).message}`)
    return 1
  }
  const entryDir = join(root, 'apps', 'electron')
  const result = checkNotices({
    releaseDir: args.releaseDir ? resolve(args.releaseDir) : join(entryDir, 'release'),
    entryDir,
    root,
    platform: args.platform,
    arch: args.arch,
  })
  for (const problem of result.problems) console.error(`✗ ${problem}`)
  if (result.problems.length) {
    console.error(`Licences and notices: ${counted(result.problems.length, 'problem')} (docs/release.md, "Licences and notices")`)
    return 1
  }
  console.log(`✓ Licences and notices complete in ${result.checked.join(', ')}: ${NOTICE_FILES.join(', ')}`)
  return 0
}

if (import.meta.main) process.exit(main(process.argv.slice(2)))
