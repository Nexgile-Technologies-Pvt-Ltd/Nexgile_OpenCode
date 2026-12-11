/**
 * Check the signatures of a finished desktop build (issue #5).
 *
 *   bun run scripts/release/verify-signature.ts --platform darwin|win32|linux
 *       [--dir apps/electron/release] [--require-signed]
 *
 * macOS:   codesign --verify --deep --strict, the Developer ID authority and team,
 *          Gatekeeper (spctl) accepting it as a notarized Developer ID app, and a
 *          stapled notarization ticket. This is what makes the app open without
 *          the "unidentified developer" block. The same checks run on the app in
 *          release/mac*, on the app inside each .dmg (mounted read-only) and on
 *          the app inside each .zip (the file macOS updates download), DSK-01.
 * Windows: Get-AuthenticodeSignature on the installer and the app executable:
 *          status Valid, signer CN = NEXGILE_WIN_PUBLISHER_NAME (what Windows
 *          shows as the verified publisher), and a timestamp so the signature
 *          outlives the certificate.
 * Linux:   the AppImage is an executable ELF file, the .deb/.rpm/.pacman are there,
 *          and the .rpm carries an OpenPGP signature that verifies against the
 *          release key (NEXGILE_LINUX_GPG_PRIVATE_KEY, issue #88). The .deb, .pacman
 *          and AppImage are covered by the signed SHA256SUMS (release:publish).
 *
 * Without --require-signed an unsigned build passes (local builds, Release dry runs). On macOS
 * its app is then signed ad hoc in a scratch copy (`codesign --force --deep --sign -`), for the
 * app in release/mac*, in each .dmg and in each .zip: that copy must verify, the same copy with
 * one byte of its app.asar changed must not, and notarization is reported as skipped, since
 * it needs a Developer ID signature (DSK-01's check while the Apple secrets wait on #580).
 */

import { spawnSync } from 'child_process'
import { closeSync, existsSync, mkdtempSync, openSync, readdirSync, readFileSync, readSync, rmSync, statSync, writeFileSync, writeSync } from 'fs'
import { tmpdir } from 'os'
import { basename, join, relative, resolve, sep } from 'path'
import type { BuildPlatform } from './signing'
import { checkRpmSignature, exportPublicKey, hasLinuxSigningKey, openGpgSession } from './linux-signing'

const REPO_ROOT = resolve(import.meta.dir, '..', '..')

export interface CodesignDetails {
  authorities: string[]
  teamId: string | null
  runtime: boolean
  timestamped: boolean
  /** Signed ad hoc (`codesign --sign -`): no certificate, so no team, Gatekeeper or notarization */
  adhoc: boolean
}

/** Parse `codesign -dv --verbose=4` output (it prints to stderr). */
export function parseCodesignDetails(output: string): CodesignDetails {
  const authorities = [...output.matchAll(/^Authority=(.+)$/gm)].map(m => m[1]!.trim())
  const team = /^TeamIdentifier=(.+)$/m.exec(output)?.[1]?.trim() ?? null
  return {
    authorities,
    teamId: team && team !== 'not set' ? team : null,
    runtime: /flags=.*\bruntime\b/.test(output),
    timestamped: /^Timestamp=/m.test(output),
    adhoc: /^Signature=adhoc$/m.test(output) || /flags=0x[0-9a-f]+\([^)]*\badhoc\b/.test(output),
  }
}

/** True when `spctl --assess -vv` accepted the app as a notarized Developer ID app. */
export function spctlAcceptsNotarized(output: string): boolean {
  return /: accepted/.test(output) && /source=Notarized Developer ID/.test(output)
}

export interface AuthenticodeResult {
  Path: string
  Status: string
  StatusMessage?: string
  Subject?: string | null
  TimeStamper?: string | null
}

/** Common Name from an X.500 subject ("CN=Nexgile Technologies, O=..., C=IN"). */
export function subjectCommonName(subject: string | null | undefined): string | null {
  if (!subject) return null
  const match = /(?:^|,\s*)CN=("([^"]+)"|[^,]+)/.exec(subject)
  return match ? (match[2] ?? match[1]!).trim() : null
}

/** Problems with one Windows signature (empty = good). */
export function checkAuthenticode(result: AuthenticodeResult, publisher: string): string[] {
  const problems: string[] = []
  if (result.Status !== 'Valid') problems.push(`${result.Path}: signature status ${result.Status}${result.StatusMessage ? ` (${result.StatusMessage})` : ''}`)
  const cn = subjectCommonName(result.Subject)
  if (cn !== publisher) problems.push(`${result.Path}: signed by "${cn ?? 'nobody'}", expected "${publisher}"`)
  if (!result.TimeStamper) problems.push(`${result.Path}: signature has no timestamp`)
  return problems
}

/** Problems with one macOS app (empty = good). */
export function checkMacDetails(appPath: string, details: CodesignDetails, spctl: string, teamId: string | undefined): string[] {
  const problems: string[] = []
  if (!details.authorities[0]?.startsWith('Developer ID Application:')) {
    problems.push(`${appPath}: not signed with a Developer ID Application certificate (authority: ${details.authorities[0] ?? 'none'})`)
  }
  if (teamId && details.teamId !== teamId) problems.push(`${appPath}: team ${details.teamId ?? 'none'}, expected ${teamId}`)
  if (!details.runtime) problems.push(`${appPath}: hardened runtime is off (notarization requires it)`)
  if (!details.timestamped) problems.push(`${appPath}: signature has no secure timestamp`)
  if (!spctlAcceptsNotarized(spctl)) problems.push(`${appPath}: Gatekeeper does not accept it as notarized:\n${spctl.trim()}`)
  return problems
}

export interface CommandResult { ok: boolean; output: string }
/** Runs a command and returns whether it exited 0 and its stdout + stderr. */
export type CommandRunner = (cmd: string, args: string[]) => CommandResult

/** Run a command and capture stdout + stderr (codesign and spctl print their details on stderr). */
const run: CommandRunner = (cmd, args) => {
  const r = spawnSync(cmd, args, { encoding: 'utf-8' })
  if (r.error) return { ok: false, output: String(r.error) }
  return { ok: r.status === 0, output: `${r.stdout ?? ''}${r.stderr ?? ''}` }
}

function findApps(dir: string): string[] {
  const apps: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || !entry.name.startsWith('mac')) continue
    for (const inner of readdirSync(join(dir, entry.name))) {
      if (inner.endsWith('.app')) apps.push(join(dir, entry.name, inner))
    }
  }
  return apps
}

/** `.app` bundles at the top of a folder (a mounted DMG, an unpacked ZIP). */
function appsIn(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && entry.name.endsWith('.app'))
    .map(entry => join(dir, entry.name))
}

export interface MacCheckOptions {
  requireSigned: boolean
  teamId?: string
  runner?: CommandRunner
  /** Shown instead of the app's path, e.g. `Nexgile-Code-arm64.dmg › Nexgile Code.app`. */
  label?: string
  log?: (line: string) => void
  /** Where the ad hoc copy of an unsigned app is made (default: the system temp folder) */
  scratch?: string
}

/** The file of an app bundle whose byte the ad hoc check changes: app.asar, else the main executable. */
export function tamperTarget(app: string): string | undefined {
  const asar = join(app, 'Contents', 'Resources', 'app.asar')
  if (existsSync(asar)) return asar
  const macos = join(app, 'Contents', 'MacOS')
  if (!existsSync(macos)) return undefined
  const exe = readdirSync(macos).sort().find(name => statSync(join(macos, name)).isFile())
  return exe ? join(macos, exe) : undefined
}

const MH_MAGIC_64 = 0xfeedfacf
const FAT_MAGIC = 0xcafebabe
const LC_CODE_SIGNATURE = 0x1d

/**
 * The part of a Mach-O file its code signature hashes: from `start` (the slice) to `start + limit` (where
 * LC_CODE_SIGNATURE's data begins). A thin 64-bit file, or the first slice of a universal one; undefined for anything
 * else (app.asar, an unsigned file).
 */
export function machoSignedRange(fd: number, size: number): { start: number; limit: number } | undefined {
  const read = (at: number, length: number): Buffer => {
    const buf = Buffer.alloc(Math.max(0, Math.min(length, size - at)))
    if (buf.length) readSync(fd, buf, 0, buf.length, at)
    return buf
  }
  let start = 0
  let header = read(0, 32)
  if (header.length >= 28 && header.readUInt32BE(0) === FAT_MAGIC) {
    if (header.readUInt32BE(4) < 1) return undefined
    start = header.readUInt32BE(16) // the first fat_arch's offset
    header = read(start, 32)
  }
  if (header.length < 32 || header.readUInt32LE(0) !== MH_MAGIC_64) return undefined
  const ncmds = header.readUInt32LE(16)
  const commands = read(start + 32, header.readUInt32LE(20))
  for (let i = 0, at = 0; i < ncmds && at + 16 <= commands.length; i++) {
    const cmd = commands.readUInt32LE(at)
    const cmdsize = commands.readUInt32LE(at + 4)
    if (cmd === LC_CODE_SIGNATURE) {
      const limit = commands.readUInt32LE(at + 8)
      return limit > 0 && start + limit <= size ? { start, limit } : undefined
    }
    if (cmdsize < 8) return undefined
    at += cmdsize
  }
  return undefined
}

/**
 * Changes one byte in the middle of `file` in place (without reading the whole file); returns its offset. In a signed
 * Mach-O file it is the middle of what the signature hashes: the middle of the whole file can fall in the signature's
 * own padding, which codesign does not check (Release dry run 48638796089: the x64 main executable, 31 KB, still
 * verified with byte 15744 changed).
 */
export function changeOneByte(file: string): number {
  const size = statSync(file).size
  if (size === 0) throw new Error(`${file} is empty: no byte to change`)
  const fd = openSync(file, 'r+')
  let offset: number
  try {
    const signed = machoSignedRange(fd, size)
    offset = signed ? signed.start + Math.floor(signed.limit / 2) : Math.floor(size / 2)
    const byte = Buffer.alloc(1)
    readSync(fd, byte, 0, 1, offset)
    byte[0] = byte[0]! ^ 0xff
    writeSync(fd, byte, 0, 1, offset)
  } finally {
    closeSync(fd)
  }
  return offset
}

/** First line of a command's output, for a log line. */
function firstLine(output: string): string {
  return output.trim().split('\n').map(line => line.trim()).find(Boolean) ?? ''
}

/**
 * DSK-01, an unsigned build (a dry run without the Developer ID certificate): a scratch copy of the app is signed ad
 * hoc with `codesign --force --deep --sign -`. The copy must verify (`codesign --verify --deep --strict`), and the same
 * copy with one byte of its app.asar (else its main executable) changed must not. Notarization needs a Developer ID
 * signature, so it is reported as skipped, never as passed. The release's own files are never changed.
 */
export function checkMacAdhoc(app: string, options: MacCheckOptions): string[] {
  const exec = options.runner ?? run
  const log = options.log ?? console.log
  const name = options.label ?? app
  const dir = mkdtempSync(join(options.scratch ?? tmpdir(), 'nexgile-adhoc-'))
  const copy = join(dir, basename(app))
  try {
    const copied = exec('ditto', [app, copy])
    if (!copied.ok) return [`${name}: could not be copied for the ad hoc signature:\n${copied.output.trim()}`]
    // codesign refuses extended attributes such as Finder info ("detritus not allowed"); the copy needs none
    exec('xattr', ['-cr', copy])
    const signed = exec('codesign', ['--force', '--deep', '--sign', '-', copy])
    if (!signed.ok) return [`${name}: codesign --force --deep --sign - failed on a copy:\n${signed.output.trim()}`]
    const details = parseCodesignDetails(exec('codesign', ['-dv', '--verbose=4', copy]).output)
    if (!details.adhoc || details.authorities.length > 0) return [`${name}: the copy signed with --sign - is not signed ad hoc`]
    const verify = exec('codesign', ['--verify', '--deep', '--strict', '--verbose=2', copy])
    if (!verify.ok) return [`${name}: the copy signed ad hoc fails codesign --verify:\n${verify.output.trim()}`]
    const target = tamperTarget(copy)
    if (!target) return [`${name}: neither Contents/Resources/app.asar nor a main executable to change a byte of`]
    // The path inside the bundle, written as macOS writes it
    const where = relative(copy, target).split(sep).join('/')
    const offset = changeOneByte(target)
    const tampered = exec('codesign', ['--verify', '--deep', '--strict', '--verbose=2', copy])
    if (tampered.ok) return [`${name}: the copy signed ad hoc still verifies with byte ${offset} of ${where} changed`]
    log(`${name}: unsigned. A copy signed ad hoc (codesign --force --deep --sign -) verifies; with byte ${offset} of ${where} changed it is refused (${firstLine(tampered.output)}). Notarization: skipped, it needs a Developer ID signature`)
    return []
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/**
 * The signature, notarization and staple checks of one `.app` (empty = good, or
 * unsigned and not required). The label names where the app came from.
 */
export function checkMacApp(app: string, options: MacCheckOptions): string[] {
  const exec = options.runner ?? run
  const log = options.log ?? console.log
  const name = options.label ?? app
  const details = parseCodesignDetails(exec('codesign', ['-dv', '--verbose=4', app]).output)
  // Unsigned, or ad hoc as the linker leaves an arm64 executable: the copy signed ad hoc stands in (DSK-01)
  if (details.authorities.length === 0 && !options.requireSigned) return checkMacAdhoc(app, options)
  const problems: string[] = []
  const verify = exec('codesign', ['--verify', '--deep', '--strict', '--verbose=2', app])
  if (!verify.ok) problems.push(`${name}: codesign --verify failed:\n${verify.output.trim()}`)
  const spctl = exec('spctl', ['--assess', '--type', 'execute', '-vv', app]).output
  problems.push(...checkMacDetails(name, details, spctl, options.teamId))
  const staple = exec('xcrun', ['stapler', 'validate', app])
  if (!staple.ok) problems.push(`${name}: no stapled notarization ticket:\n${staple.output.trim()}`)
  if (problems.length === 0) log(`${name}: signed by ${details.authorities[0]}, notarized, ticket stapled`)
  return problems
}

/** Mount each .dmg read-only and check the app inside, then detach (also after a failure). */
export function checkMacDmg(dmg: string, options: MacCheckOptions): string[] {
  const exec = options.runner ?? run
  const mountPoint = mkdtempSync(join(options.scratch ?? tmpdir(), 'nexgile-dmg-'))
  const name = basename(dmg)
  const attach = exec('hdiutil', ['attach', '-nobrowse', '-readonly', '-noautoopen', '-mountpoint', mountPoint, dmg])
  if (!attach.ok) {
    rmSync(mountPoint, { recursive: true, force: true })
    return [`${name}: could not be mounted:\n${attach.output.trim()}`]
  }
  const problems: string[] = []
  try {
    const apps = appsIn(mountPoint)
    if (apps.length === 0) problems.push(`${name}: no .app inside the disk image`)
    for (const app of apps) problems.push(...checkMacApp(app, { ...options, label: `${name} › ${basename(app)}` }))
  } finally {
    const detached = exec('hdiutil', ['detach', mountPoint]).ok || exec('hdiutil', ['detach', '-force', mountPoint]).ok
    // Never delete through a mount that is still attached (it is read-only, and it is the release's DMG)
    if (detached) rmSync(mountPoint, { recursive: true, force: true })
    else problems.push(`${name}: could not be detached from ${mountPoint}`)
  }
  return problems
}

/**
 * Unpack each .zip with ditto (as macOS updates do; it keeps the bundle's
 * symlinks and extended attributes) and check the app inside. A ZIP cannot carry
 * a stapled ticket itself, so the ticket checked is the app's (Apple TN3147).
 */
export function checkMacZip(zip: string, options: MacCheckOptions): string[] {
  const exec = options.runner ?? run
  const target = mkdtempSync(join(options.scratch ?? tmpdir(), 'nexgile-zip-'))
  const name = basename(zip)
  try {
    const unpack = exec('ditto', ['-x', '-k', zip, target])
    if (!unpack.ok) return [`${name}: could not be unpacked:\n${unpack.output.trim()}`]
    const apps = appsIn(target)
    if (apps.length === 0) return [`${name}: no .app inside the archive`]
    return apps.flatMap(app => checkMacApp(app, { ...options, label: `${name} › ${basename(app)}` }))
  } finally {
    rmSync(target, { recursive: true, force: true })
  }
}

/** The app in each release/mac* folder, and the app inside every .dmg and .zip in `dir`. */
export function verifyMac(dir: string, requireSigned: boolean, runner: CommandRunner = run, scratch?: string): string[] {
  const apps = findApps(dir)
  if (apps.length === 0) return [`No .app found under ${dir}/mac*`]
  const options: MacCheckOptions = { requireSigned, runner, scratch, teamId: process.env.APPLE_TEAM_ID?.trim() || undefined }
  const problems = apps.flatMap(app => checkMacApp(app, options))
  const files = readdirSync(dir).sort()
  const dmgs = files.filter(name => name.endsWith('.dmg'))
  const zips = files.filter(name => name.endsWith('.zip'))
  if (requireSigned && dmgs.length === 0) problems.push(`No .dmg found in ${dir}`)
  if (requireSigned && zips.length === 0) problems.push(`No .zip found in ${dir} (macOS updates download it)`)
  for (const dmg of dmgs) problems.push(...checkMacDmg(join(dir, dmg), options))
  for (const zip of zips) problems.push(...checkMacZip(join(dir, zip), options))
  return problems
}

/**
 * Programs inside the unpacked app that the app starts itself (DSK-02), by their
 * path under `win-unpacked/` (paths from `extraResources` in electron-builder.yml).
 * Each must carry a valid, timestamped signature from the Nexgile publisher or
 * from its own vendor. `Nexgile Code.exe` itself must be the publisher's.
 */
export function startedWindowsHelpers(arch: 'x64' | 'arm64'): string[] {
  return [
    'resources/vendor/bun/bun.exe',
    `resources/app/resources/bin/win32-${arch}/uv.exe`,
    'resources/app/node_modules/@vscode/ripgrep/bin/rg.exe',
    'resources/app/node_modules/@anthropic-ai/claude-agent-sdk-binary/claude.exe',
  ]
}

/** The unpacked app folders electron-builder writes, with their architecture. */
const WINDOWS_UNPACKED = [
  { folder: 'win-unpacked', arch: 'x64' },
  { folder: 'win-arm64-unpacked', arch: 'arm64' },
] as const

/** Every .exe and .dll under `dir`, as paths relative to it with / separators, sorted. */
export function listWindowsBinaries(dir: string): string[] {
  const found: string[] = []
  const walk = (rel: string) => {
    for (const entry of readdirSync(join(dir, rel), { withFileTypes: true })) {
      const child = rel ? `${rel}/${entry.name}` : entry.name
      if (entry.isDirectory()) walk(child)
      else if (/\.(exe|dll)$/i.test(entry.name)) found.push(child)
    }
  }
  walk('')
  return found.sort()
}

/** Where 7-Zip may be: NEXGILE_7Z, then PATH, then its default folder (GitHub's Windows images have it). */
function find7Zip(exec: CommandRunner): string | undefined {
  const candidates = [process.env.NEXGILE_7Z?.trim(), '7z', 'C:\\Program Files\\7-Zip\\7z.exe'].filter((c): c is string => !!c)
  return candidates.find(candidate => exec(candidate, ['i']).ok)
}

/** `Get-AuthenticodeSignature` for each file, through one PowerShell process (the list goes in a file, not the command line). */
export function readAuthenticode(files: string[], exec: CommandRunner, scratch: string): AuthenticodeResult[] | string {
  const listDir = mkdtempSync(join(scratch, 'nexgile-authenticode-'))
  try {
    const listFile = join(listDir, 'files.json')
    writeFileSync(listFile, JSON.stringify(files))
    const script = [
      '$ErrorActionPreference = "Stop"',
      // No @( ) around the pipeline: Windows PowerShell 5.1's ConvertFrom-Json sends a JSON array as
      // one object, so @( ) would make a one-item list that holds the whole array (7 enumerates it).
      `$files = Get-Content -Raw -LiteralPath '${listFile.replace(/'/g, "''")}' | ConvertFrom-Json`,
      '$out = foreach ($f in $files) { $s = Get-AuthenticodeSignature -LiteralPath $f; [pscustomobject]@{ Path = $f; Status = [string]$s.Status; StatusMessage = $s.StatusMessage; Subject = $s.SignerCertificate.Subject; TimeStamper = $s.TimeStamperCertificate.Subject } }',
      'ConvertTo-Json -InputObject @($out) -Compress',
    ].join('; ')
    const result = exec('powershell', ['-NoProfile', '-NonInteractive', '-Command', script])
    if (!result.ok) return `Get-AuthenticodeSignature failed:\n${result.output.trim()}`
    try {
      return JSON.parse(result.output) as AuthenticodeResult[]
    } catch {
      return `Get-AuthenticodeSignature printed something that is not JSON:\n${result.output.trim()}`
    }
  } finally {
    rmSync(listDir, { recursive: true, force: true })
  }
}

export interface WindowsCheckOptions {
  requireSigned: boolean
  /** NEXGILE_WIN_PUBLISHER_NAME: the signer CN Windows shows and electron-updater checks */
  publisher?: string
  runner?: CommandRunner
  scratch?: string
  log?: (line: string) => void
}

/**
 * The Windows checks (DSK-02): the installers, the uninstaller inside each
 * installer (electron-builder signs it, embeds it and deletes its copy, so it is
 * unpacked with 7-Zip) and `Nexgile Code.exe` are signed by the publisher with a
 * timestamp; the helpers the app starts (`startedWindowsHelpers`) by the publisher
 * or by their vendor; every other .exe and .dll in the unpacked app is listed, and
 * fails only when its signature is broken (anything but Valid or NotSigned).
 */
export function verifyWindows(dir: string, options: WindowsCheckOptions): string[] {
  const exec = options.runner ?? run
  const log = options.log ?? console.log
  const scratch = options.scratch ?? tmpdir()
  const { requireSigned } = options
  const publisher = options.publisher?.trim() || undefined
  const problems: string[] = []

  const installers = readdirSync(dir).filter(name => /\.exe$/i.test(name) && !name.includes('__uninstaller')).sort()
  const unpacked = WINDOWS_UNPACKED.filter(u => existsSync(join(dir, u.folder, 'Nexgile Code.exe')))
  if (installers.length === 0 && unpacked.length === 0) return [`No .exe found in ${dir}`]
  if (requireSigned && installers.length === 0) problems.push(`No installer .exe found in ${dir}`)
  if (requireSigned && unpacked.length === 0) problems.push(`No win-unpacked/Nexgile Code.exe found in ${dir}`)

  // label → [kind, path on disk]
  type Kind = 'publisher' | 'helper' | 'other'
  const targets: { label: string; path: string; kind: Kind }[] = installers.map(name => ({ label: name, path: join(dir, name), kind: 'publisher' as Kind }))

  const extracted = mkdtempSync(join(scratch, 'nexgile-uninstaller-'))
  try {
    if (installers.length) {
      const sevenZip = find7Zip(exec)
      if (!sevenZip) {
        if (requireSigned) problems.push('7-Zip (7z.exe) was not found, so the uninstaller inside the installer cannot be checked (set NEXGILE_7Z to its path)')
        else log('Uninstaller: not checked (7-Zip not found)')
      }
      for (const [i, installer] of installers.entries()) {
        if (!sevenZip) break
        const out = join(extracted, String(i))
        const unpack = exec(sevenZip, ['e', '-y', `-o${out}`, join(dir, installer), 'Uninstall *.exe', '-r'])
        const uninstallers = existsSync(out) ? readdirSync(out).filter(name => /^Uninstall .*\.exe$/i.test(name)) : []
        if (!unpack.ok) problems.push(`${installer}: could not be unpacked to check its uninstaller:\n${unpack.output.trim()}`)
        else if (uninstallers.length === 0) problems.push(`${installer}: no uninstaller ("Uninstall *.exe") inside`)
        for (const name of uninstallers) targets.push({ label: `${installer} › ${name}`, path: join(out, name), kind: 'publisher' })
      }
    }

    for (const { folder, arch } of unpacked) {
      const root = join(dir, folder)
      const helpers = startedWindowsHelpers(arch)
      for (const helper of helpers) {
        if (!existsSync(join(root, helper))) problems.push(`${folder}/${helper}: missing (the app starts it)`)
      }
      for (const rel of listWindowsBinaries(root)) {
        const kind: Kind = rel === 'Nexgile Code.exe' ? 'publisher' : helpers.includes(rel) ? 'helper' : 'other'
        targets.push({ label: `${folder}/${rel}`, path: join(root, rel), kind })
      }
    }

    const results = readAuthenticode(targets.map(t => t.path), exec, scratch)
    if (typeof results === 'string') return [...problems, results]
    const byPath = new Map(results.map(r => [r.Path, r]))
    let publisherMissing = false
    for (const target of targets) {
      const r = byPath.get(target.path)
      if (!r) {
        problems.push(`${target.label}: no signature result`)
        continue
      }
      const result = { ...r, Path: target.label }
      const signer = subjectCommonName(r.Subject)
      if (target.kind === 'other') {
        if (r.Status === 'Valid' || r.Status === 'NotSigned') log(`${target.label}: ${r.Status === 'Valid' ? `signed by "${signer ?? 'unknown'}"` : 'not signed'} (not started by the app)`)
        else problems.push(`${target.label}: signature status ${r.Status}${r.StatusMessage ? ` (${r.StatusMessage})` : ''}`)
        continue
      }
      if (r.Status === 'NotSigned' && !requireSigned) {
        log(`${target.label}: unsigned (local build)`)
        continue
      }
      if (target.kind === 'helper' && r.Status === 'Valid' && signer && signer !== publisher) {
        // Signed by its own vendor (Oven for Bun, Astral for uv, ...): accepted when timestamped
        if (r.TimeStamper) log(`${target.label}: signed by its vendor "${signer}", timestamped`)
        else problems.push(`${target.label}: signed by "${signer}" without a timestamp (sign it in the build instead)`)
        continue
      }
      if (!publisher) {
        publisherMissing = true
        continue
      }
      const issues = checkAuthenticode(result, publisher)
      problems.push(...issues)
      if (issues.length === 0) log(`${target.label}: signed by "${publisher}", timestamped`)
    }
    if (publisherMissing) problems.push('NEXGILE_WIN_PUBLISHER_NAME is not set, so the publisher cannot be checked')
  } finally {
    rmSync(extracted, { recursive: true, force: true })
  }
  return problems
}

/** The Linux packages that must sit next to each AppImage (same architecture). */
export const LINUX_COMPANION_FORMATS = ['deb', 'rpm', 'pacman']

function verifyLinux(dir: string, requireSigned: boolean): string[] {
  const names = readdirSync(dir)
  const images = names.filter(name => name.endsWith('.AppImage'))
  if (images.length === 0) return [`No .AppImage found in ${dir}`]
  const problems: string[] = []
  for (const name of images) {
    const path = join(dir, name)
    const head = readFileSync(path).subarray(0, 4)
    if (head.toString('latin1') !== '\x7fELF') problems.push(`${path}: not an ELF executable`)
    if ((statSync(path).mode & 0o111) === 0) problems.push(`${path}: not executable`)
    const base = name.slice(0, -'.AppImage'.length)
    for (const format of LINUX_COMPANION_FORMATS) {
      if (!names.includes(`${base}.${format}`)) problems.push(`${base}.${format} is missing next to ${name}`)
    }
  }

  const rpms = names.filter(name => name.endsWith('.rpm'))
  const signed = hasLinuxSigningKey(process.env)
  if (!signed && !requireSigned) {
    console.log(`${rpms.join(', ') || 'Linux packages'}: unsigned (local build)`)
  } else if (!signed) {
    problems.push('NEXGILE_LINUX_GPG_PRIVATE_KEY is not set, so the .rpm signature cannot be checked')
  } else {
    const session = openGpgSession(process.env)
    try {
      const publicKey = exportPublicKey(session)
      for (const rpm of rpms) {
        const issues = checkRpmSignature(join(dir, rpm), publicKey)
        problems.push(...issues)
        if (issues.length === 0) console.log(`${join(dir, rpm)}: signed with key ${session.fingerprint}`)
      }
    } finally {
      session.close()
    }
  }
  if (!problems.length) console.log(`${images.join(', ')}: AppImage, .deb, .rpm and .pacman present`)
  return problems
}

export function verifyBuild(platform: BuildPlatform, dir: string, requireSigned: boolean): string[] {
  if (!existsSync(dir)) return [`${dir} does not exist`]
  switch (platform) {
    case 'darwin': return verifyMac(dir, requireSigned)
    case 'win32': return verifyWindows(dir, { requireSigned, publisher: process.env.NEXGILE_WIN_PUBLISHER_NAME })
    case 'linux': return verifyLinux(dir, requireSigned)
  }
}

if (import.meta.main) {
  const argv = process.argv.slice(2)
  const valueOf = (flag: string) => {
    const i = argv.findIndex(a => a === flag || a.startsWith(`${flag}=`))
    if (i < 0) return undefined
    return argv[i]!.includes('=') ? argv[i]!.split('=').slice(1).join('=') : argv[i + 1]
  }
  const platform = (valueOf('--platform') ?? process.platform) as BuildPlatform
  if (!['darwin', 'win32', 'linux'].includes(platform)) {
    console.error(`Unknown platform ${platform}`)
    process.exit(2)
  }
  const dir = resolve(valueOf('--dir') ?? join(REPO_ROOT, 'apps', 'electron', 'release'))
  const problems = verifyBuild(platform, dir, argv.includes('--require-signed'))
  if (problems.length) {
    console.error(`Signature check failed:\n  - ${problems.join('\n  - ')}`)
    process.exit(1)
  }
  console.log('Signature check passed')
}
