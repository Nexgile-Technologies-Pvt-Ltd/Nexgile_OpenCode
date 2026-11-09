/**
 * Check the signatures of a finished desktop build (issue #5).
 *
 *   bun run scripts/release/verify-signature.ts --platform darwin|win32|linux
 *       [--dir apps/electron/release] [--require-signed]
 *
 * macOS:   codesign --verify --deep --strict, the Developer ID authority and team,
 *          Gatekeeper (spctl) accepting it as a notarized Developer ID app, and a
 *          stapled notarization ticket. This is what makes the app open without
 *          the "unidentified developer" block.
 * Windows: Get-AuthenticodeSignature on the installer and the app executable:
 *          status Valid, signer CN = NEXGILE_WIN_PUBLISHER_NAME (what Windows
 *          shows as the verified publisher), and a timestamp so the signature
 *          outlives the certificate.
 * Linux:   the AppImage is an executable ELF file, the .deb/.rpm/.pacman are there,
 *          and the .rpm carries an OpenPGP signature that verifies against the
 *          release key (NEXGILE_LINUX_GPG_PRIVATE_KEY, issue #88). The .deb, .pacman
 *          and AppImage are covered by the signed SHA256SUMS (release:publish).
 *
 * Without --require-signed an unsigned build is reported and passes (local builds).
 */

import { spawnSync } from 'child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'fs'
import { join, resolve } from 'path'
import type { BuildPlatform } from './signing'
import { checkRpmSignature, exportPublicKey, hasLinuxSigningKey, openGpgSession } from './linux-signing'

const REPO_ROOT = resolve(import.meta.dir, '..', '..')

export interface CodesignDetails {
  authorities: string[]
  teamId: string | null
  runtime: boolean
  timestamped: boolean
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

/** Run a command and capture stdout + stderr (codesign and spctl print their details on stderr). */
function run(cmd: string, args: string[]): { ok: boolean; output: string } {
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

function verifyMac(dir: string, requireSigned: boolean): string[] {
  const apps = findApps(dir)
  if (apps.length === 0) return [`No .app found under ${dir}/mac*`]
  const problems: string[] = []
  for (const app of apps) {
    const details = parseCodesignDetails(run('codesign', ['-dv', '--verbose=4', app]).output)
    if (details.authorities.length === 0 && !requireSigned) {
      console.log(`${app}: unsigned (local build)`)
      continue
    }
    const verify = run('codesign', ['--verify', '--deep', '--strict', '--verbose=2', app])
    if (!verify.ok) problems.push(`${app}: codesign --verify failed:\n${verify.output.trim()}`)
    const spctl = run('spctl', ['--assess', '--type', 'execute', '-vv', app]).output
    problems.push(...checkMacDetails(app, details, spctl, process.env.APPLE_TEAM_ID?.trim() || undefined))
    const staple = run('xcrun', ['stapler', 'validate', app])
    if (!staple.ok) problems.push(`${app}: no stapled notarization ticket:\n${staple.output.trim()}`)
    if (problems.length === 0) console.log(`${app}: signed by ${details.authorities[0]}, notarized, ticket stapled`)
  }
  return problems
}

function verifyWindows(dir: string, requireSigned: boolean): string[] {
  const targets = readdirSync(dir).filter(name => name.endsWith('.exe') && !name.includes('__uninstaller')).map(name => join(dir, name))
  for (const unpacked of ['win-unpacked', 'win-arm64-unpacked']) {
    const unpackedExe = join(dir, unpacked, 'Nexgile Code.exe')
    if (existsSync(unpackedExe)) targets.push(unpackedExe)
  }
  if (targets.length === 0) return [`No .exe found in ${dir}`]
  const publisher = process.env.NEXGILE_WIN_PUBLISHER_NAME?.trim()
  const script = [
    '$ErrorActionPreference = "Stop"',
    `$files = @(${targets.map(t => `'${t.replace(/'/g, "''")}'`).join(', ')})`,
    '$out = foreach ($f in $files) { $s = Get-AuthenticodeSignature -FilePath $f; [pscustomobject]@{ Path = $f; Status = [string]$s.Status; StatusMessage = $s.StatusMessage; Subject = $s.SignerCertificate.Subject; TimeStamper = $s.TimeStamperCertificate.Subject } }',
    'ConvertTo-Json -InputObject @($out) -Compress',
  ].join('; ')
  const result = run('powershell', ['-NoProfile', '-NonInteractive', '-Command', script])
  if (!result.ok) return [`Get-AuthenticodeSignature failed:\n${result.output}`]
  const results = JSON.parse(result.output) as AuthenticodeResult[]
  const problems: string[] = []
  for (const r of results) {
    if (r.Status === 'NotSigned' && !requireSigned) {
      console.log(`${r.Path}: unsigned (local build)`)
      continue
    }
    if (!publisher) {
      problems.push('NEXGILE_WIN_PUBLISHER_NAME is not set, so the publisher cannot be checked')
      break
    }
    const issues = checkAuthenticode(r, publisher)
    problems.push(...issues)
    if (issues.length === 0) console.log(`${r.Path}: signed by "${publisher}", timestamped`)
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
    case 'win32': return verifyWindows(dir, requireSigned)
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
