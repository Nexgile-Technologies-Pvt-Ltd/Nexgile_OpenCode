/**
 * Checks the installers `scripts/build.ts` wrote to apps/electron/release/ and the unpacked app
 * against the `installer` budgets in apps/electron/quality/budgets.json (DSK-10, docs/quality.md
 * "Installer and installed-size budgets"). Run after the build:
 *
 *   bun run scripts/check-installer-budgets.ts [--platform darwin|win32|linux] [--arch x64|arm64]
 *       [--release-dir apps/electron/release] [--budgets apps/electron/quality/budgets.json] [--json]
 *
 * Budgets are keyed like the release manifest and scripts/release/matrix.ts's required builds: `<platform>-<arch>`
 * for the main installer (.dmg, .exe, .AppImage) and `<platform>-<arch>-<format>` for the others
 * (darwin-arm64-zip, linux-x64-deb, ...). Each has `maxDownloadMb` (the file) and `maxInstalledMb`
 * (the unpacked app: `mac-arm64/` or `mac/` `Nexgile Code.app`, `win-unpacked/` or
 * `win-arm64-unpacked/`, `linux-unpacked/` or `linux-arm64-unpacked/`). MB here is MiB (1,048,576
 * bytes), and a size exactly at its budget passes.
 *
 * Prints a table (also to `$GITHUB_STEP_SUMMARY` when set) and exits 1 when anything is over its
 * budget; the first error line names the file, its size and its budget. Warnings, which never fail:
 * a size above 90% of its budget, an installer in the folder that has no budget, and a budgeted
 * installer of this platform and architecture that was not built.
 */
import { appendFileSync, existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export const MIB = 1024 * 1024
export const WARN_PERCENT = 90

export interface InstallerBudget {
  maxDownloadMb: number
  maxInstalledMb: number
}

export type InstallerBudgets = Record<string, InstallerBudget>

/** Installer extensions electron-builder writes, and the platform each belongs to. */
const EXTENSIONS: Record<string, 'darwin' | 'win32' | 'linux'> = {
  dmg: 'darwin',
  zip: 'darwin',
  exe: 'win32',
  AppImage: 'linux',
  deb: 'linux',
  rpm: 'linux',
  pacman: 'linux',
}

/** The format whose manifest key is just `<platform>-<arch>` (scripts/release/feed.ts MANIFEST_INSTALLERS). */
const MAIN_FORMAT: Record<string, string> = { darwin: 'dmg', win32: 'exe', linux: 'AppImage' }

/** `Nexgile-Code-<arch>.<ext>` → its budget key, or null for a file that is not an installer. */
export function installerKey(fileName: string): { key: string; platform: string; arch: string } | null {
  const match = /^Nexgile-Code-(x64|arm64)\.(dmg|zip|exe|AppImage|deb|rpm|pacman)$/.exec(fileName)
  if (!match) return null
  const [, arch, ext] = match as unknown as [string, string, string]
  const platform = EXTENSIONS[ext]!
  return { key: MAIN_FORMAT[platform] === ext ? `${platform}-${arch}` : `${platform}-${arch}-${ext.toLowerCase()}`, platform, arch }
}

/** The installer file name of a budget key (`linux-x64-deb` → `Nexgile-Code-x64.deb`). */
export function installerFileName(key: string): string | null {
  const match = /^(darwin|win32|linux)-(x64|arm64)(?:-(zip|deb|rpm|pacman))?$/.exec(key)
  if (!match) return null
  const [, platform, arch, format] = match as unknown as [string, string, string, string | undefined]
  // The extra formats belong to one platform each: a .zip is macOS's, a .deb is Linux's
  if (format && EXTENSIONS[format] !== platform) return null
  return `Nexgile-Code-${arch}.${format ?? MAIN_FORMAT[platform]}`
}

/** electron-builder's unpacked app for a platform and architecture, relative to the release folder. */
export function unpackedAppPath(platform: string, arch: string): string {
  switch (platform) {
    case 'darwin':
      return join(arch === 'arm64' ? 'mac-arm64' : 'mac', 'Nexgile Code.app')
    case 'win32':
      return arch === 'x64' ? 'win-unpacked' : `win-${arch}-unpacked`
    case 'linux':
      return arch === 'x64' ? 'linux-unpacked' : `linux-${arch}-unpacked`
    default:
      throw new Error(`unknown platform ${platform}`)
  }
}

/** Bytes of every file under `dir`; a symbolic link counts as the link itself (a .app's framework links). */
export function folderBytes(dir: string): number {
  let total = 0
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) total += folderBytes(path)
    else total += lstatSync(path).size
  }
  return total
}

/** Checks budgets.json's `installer` section; throws with the key that is wrong. */
export function parseInstallerBudgets(section: unknown): InstallerBudgets {
  if (typeof section !== 'object' || section === null || Array.isArray(section)) throw new Error('budgets.json has no installer section')
  const out: InstallerBudgets = {}
  for (const [key, value] of Object.entries(section)) {
    if (key.startsWith('$')) continue
    if (!installerFileName(key)) throw new Error(`budgets.json installer.${key}: not a <platform>-<arch>[-<format>] key`)
    const v = value as Partial<InstallerBudget> | null
    for (const field of ['maxDownloadMb', 'maxInstalledMb'] as const) {
      const n = v?.[field]
      if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0) throw new Error(`budgets.json installer.${key}.${field} must be a positive number`)
    }
    out[key] = { maxDownloadMb: v!.maxDownloadMb!, maxInstalledMb: v!.maxInstalledMb! }
  }
  return out
}

export interface InstallerCheck {
  key: string | null
  /** What was measured: the installer file, or `installed (<unpacked folder>)`. */
  what: string
  kind: 'download' | 'installed'
  bytes: number | null
  budgetMb: number | null
  status: 'ok' | 'warn' | 'over' | 'no-budget' | 'missing'
  message: string
}

const mb = (bytes: number) => (bytes / MIB).toFixed(1)

function judge(key: string, what: string, kind: InstallerCheck['kind'], bytes: number, budgetMb: number, field: string): InstallerCheck {
  const limit = budgetMb * MIB
  const percent = (bytes / limit) * 100
  if (bytes > limit) {
    return { key, what, kind, bytes, budgetMb, status: 'over', message: `${what} is ${mb(bytes)} MB (${bytes} bytes), over its budget of ${budgetMb} MB (installer.${key}.${field} in apps/electron/quality/budgets.json)` }
  }
  if (percent > WARN_PERCENT) {
    return { key, what, kind, bytes, budgetMb, status: 'warn', message: `${what} is ${mb(bytes)} MB, ${Math.round(percent)}% of its budget of ${budgetMb} MB (installer.${key}.${field})` }
  }
  return { key, what, kind, bytes, budgetMb, status: 'ok', message: '' }
}

/**
 * Measures `releaseDir` for one platform and architecture. Installers of other platforms or
 * architectures in the folder are ignored (a build job only builds its own).
 */
export function checkInstallerBudgets(releaseDir: string, platform: string, arch: string, budgets: InstallerBudgets): InstallerCheck[] {
  if (!existsSync(releaseDir)) throw new Error(`${releaseDir} does not exist. Run scripts/build.ts first.`)
  const checks: InstallerCheck[] = []
  const seen = new Set<string>()
  for (const entry of readdirSync(releaseDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isFile()) continue
    const parsed = installerKey(entry.name)
    const looksLikeInstaller = /\.(dmg|zip|exe|AppImage|deb|rpm|pacman)$/.test(entry.name)
    if (!parsed && !looksLikeInstaller) continue
    if (parsed && (parsed.platform !== platform || parsed.arch !== arch)) continue
    const bytes = lstatSync(join(releaseDir, entry.name)).size
    const budget = parsed ? budgets[parsed.key] : undefined
    if (!parsed || !budget) {
      checks.push({ key: parsed?.key ?? null, what: entry.name, kind: 'download', bytes, budgetMb: null, status: 'no-budget', message: `${entry.name} (${mb(bytes)} MB) has no budget in apps/electron/quality/budgets.json installer${parsed ? ` (add installer.${parsed.key})` : ''}` })
      continue
    }
    seen.add(parsed.key)
    checks.push(judge(parsed.key, entry.name, 'download', bytes, budget.maxDownloadMb, 'maxDownloadMb'))
  }

  const mine = Object.keys(budgets).filter(key => key === `${platform}-${arch}` || key.startsWith(`${platform}-${arch}-`))
  for (const key of mine) {
    if (seen.has(key)) continue
    checks.push({ key, what: installerFileName(key)!, kind: 'download', bytes: null, budgetMb: budgets[key]!.maxDownloadMb, status: 'missing', message: `${installerFileName(key)} has a budget (installer.${key}) but was not built` })
  }

  const unpacked = unpackedAppPath(platform, arch)
  const unpackedDir = join(releaseDir, unpacked)
  const budgeted = [...seen]
  if (!existsSync(unpackedDir)) {
    if (budgeted.length > 0) {
      checks.push({ key: null, what: `installed (${unpacked})`, kind: 'installed', bytes: null, budgetMb: null, status: 'over', message: `the unpacked app ${unpackedDir} was not found, so the installed size cannot be checked` })
    }
    return checks
  }
  const installedBytes = folderBytes(unpackedDir)
  for (const key of budgeted) {
    checks.push(judge(key, `installed (${unpacked}) for ${installerFileName(key)}`, 'installed', installedBytes, budgets[key]!.maxInstalledMb, 'maxInstalledMb'))
  }
  return checks
}

export function renderInstallerTable(platform: string, arch: string, checks: InstallerCheck[]): string {
  const out = [`### Installer and installed-size budgets (${platform}-${arch})`, '', '| Key | Measured | Size | Budget | Used | Result |', '|---|---|---:|---:|---:|---|']
  for (const c of checks) {
    const size = c.bytes === null ? '–' : `${mb(c.bytes)} MB`
    const budget = c.budgetMb === null ? 'no budget' : `${c.budgetMb} MB`
    const used = c.bytes !== null && c.budgetMb !== null ? `${Math.round((c.bytes / (c.budgetMb * MIB)) * 100)}%` : '–'
    const result = { ok: 'ok', warn: '⚠ above 90%', over: '**over budget**', 'no-budget': '⚠ no budget', missing: '⚠ not built' }[c.status]
    out.push(`| ${c.key ?? '–'} | ${c.what.replace(/\|/g, '\\|')} | ${size} | ${budget} | ${used} | ${result} |`)
  }
  out.push('', 'MB = MiB (1,048,576 bytes). Budgets: `installer` in `apps/electron/quality/budgets.json` (docs/quality.md).', '')
  return out.join('\n')
}

/** GitHub annotations: errors first (so the first error line is the cause), then warnings. */
export function installerAnnotations(checks: InstallerCheck[]): string[] {
  const errors = checks.filter(c => c.status === 'over').map(c => `::error title=Installer budget::${c.message}`)
  const warnings = checks.filter(c => c.status === 'warn' || c.status === 'no-budget' || c.status === 'missing').map(c => `::warning title=Installer budget::${c.message}`)
  return [...errors, ...warnings]
}

export interface InstallerCliArgs {
  platform: string
  arch: string
  releaseDir: string | null
  budgetsFile: string | null
  json: boolean
}

export function parseCliArgs(argv: string[], host: { platform: string; arch: string } = process): InstallerCliArgs {
  const out: InstallerCliArgs = { platform: host.platform, arch: host.arch, releaseDir: null, budgetsFile: null, json: false }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!
    const [flag, inline] = arg.includes('=') ? [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)] : [arg, undefined]
    const value = (): string => {
      const v = inline ?? argv[++i]
      if (v === undefined) throw new Error(`${flag} needs a value`)
      return v
    }
    switch (flag) {
      case '--platform': out.platform = value(); break
      case '--arch': out.arch = value(); break
      case '--release-dir': out.releaseDir = value(); break
      case '--budgets': out.budgetsFile = value(); break
      case '--json': out.json = true; break
      default: throw new Error(`unknown argument ${arg}`)
    }
  }
  if (!['darwin', 'win32', 'linux'].includes(out.platform)) throw new Error(`--platform must be darwin, win32 or linux (got ${out.platform})`)
  if (!['x64', 'arm64'].includes(out.arch)) throw new Error(`--arch must be x64 or arm64 (got ${out.arch})`)
  return out
}

function main(): void {
  const root = join(import.meta.dir, '..')
  let args: InstallerCliArgs
  let checks: InstallerCheck[]
  try {
    args = parseCliArgs(process.argv.slice(2))
    const budgetsFile = args.budgetsFile ?? join(root, 'apps/electron/quality/budgets.json')
    const budgets = parseInstallerBudgets(JSON.parse(readFileSync(budgetsFile, 'utf-8')).installer)
    checks = checkInstallerBudgets(args.releaseDir ?? join(root, 'apps/electron/release'), args.platform, args.arch, budgets)
  } catch (error) {
    console.log(`::error title=Installer budget::${(error as Error).message}`)
    process.exit(2)
  }
  for (const line of installerAnnotations(checks)) console.log(line)
  if (args.json) console.log(JSON.stringify(checks, null, 2))
  else console.log(renderInstallerTable(args.platform, args.arch, checks))
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${renderInstallerTable(args.platform, args.arch, checks)}\n`)
  const over = checks.filter(c => c.status === 'over').length
  if (over > 0) {
    console.error(`${over} installer budget(s) exceeded. See docs/quality.md "Installer and installed-size budgets".`)
    process.exit(1)
  }
}

if (import.meta.main) main()
