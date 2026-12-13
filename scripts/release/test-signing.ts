#!/usr/bin/env bun
/**
 * DSK-02's check of the Windows signing path while the company's certificate waits on the owner (#580): a
 * self-signed code signing certificate, made inside a GitHub-hosted Windows job and trusted on that runner only,
 * signs a build through the same electron-builder path a release uses (scripts/release/signing.ts, the
 * certificate-store method: NEXGILE_WIN_CERT_SHA1). .github/workflows/windows-signing.yml runs it.
 *
 *   NEXGILE_TEST_SIGNING=1 bun scripts/release/test-signing.ts cert [--github-env <file>]
 *   bun scripts/release/test-signing.ts check [--dir apps/electron/release] [--publisher <CN>]
 *   NEXGILE_TEST_SIGNING=1 bun scripts/release/test-signing.ts remove --thumbprint <SHA-1>
 *
 * `cert` makes the certificate in Cert:\CurrentUser\My (RSA 3072, two days, key not exportable) and adds its public
 * part to Cert:\LocalMachine\Root, so Windows trusts it on this machine. It writes NEXGILE_WIN_CERT_SHA1 and
 * NEXGILE_WIN_PUBLISHER_NAME to --github-env. It runs only with NEXGILE_TEST_SIGNING=1, on a GitHub-hosted Windows
 * runner (RUNNER_ENVIRONMENT=github-hosted: never on a developer's machine or the self-hosted signing runner) and
 * never in release.yml; scripts/build.ts refuses --release while NEXGILE_TEST_SIGNING=1 is set.
 *
 * `check` runs `signtool verify /pa` on each installer and on `Nexgile Code.exe` of each unpacked app: each must
 * pass. Then it changes one byte in a copy of each: each copy must fail, and release.yml's own check
 * (verify-signature.ts --require-signed) on a folder holding the changed installer must fail with HashMismatch,
 * Get-AuthenticodeSignature's word for it. It also checks that the app's app-update.yml names the publisher, which
 * electron-updater compares with an update's signer.
 *
 * `remove` takes the certificate out of both stores (the runner is thrown away after the job anyway).
 */
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { currentWindowsHost, findWindowsSdkSignTool, type Env, type WindowsHost } from './signing'
import { changeOneByte, verifyWindows, type CommandRunner, type WindowsCheckOptions } from './verify-signature'

const REPO_ROOT = resolve(import.meta.dir, '..', '..')

/** The certificate's subject CN, which becomes NEXGILE_WIN_PUBLISHER_NAME. Says what it is wherever Windows shows it. */
export const TEST_PUBLISHER = 'Nexgile Code Test Signing (not for release)'

/** Why `cert` and `remove` may not run here, or null. */
export function refusal(env: Env, platform: string = process.platform): string | null {
  if (env.NEXGILE_TEST_SIGNING !== '1') return 'NEXGILE_TEST_SIGNING=1 is not set'
  if (platform !== 'win32') return 'it runs on Windows only'
  if (env.GITHUB_ACTIONS !== 'true' || env.RUNNER_ENVIRONMENT !== 'github-hosted') {
    return 'it adds a root certificate, so it runs only on a GitHub-hosted runner, which is thrown away after the job'
  }
  if (/\/\.github\/workflows\/release\.ya?ml@/.test(env.GITHUB_WORKFLOW_REF ?? '')) return 'release.yml never uses the test certificate'
  return null
}

/** PowerShell's single-quoted string for `value`. */
const quoted = (value: string) => `'${value.replace(/'/g, "''")}'`

/** The PowerShell that makes the certificate and trusts it on this machine; prints {Thumbprint, Subject, NotAfter} as JSON. */
export function makeCertScript(publisher: string, scratch: string): string {
  const cer = join(scratch, 'test-signing.cer')
  return [
    '$ErrorActionPreference = "Stop"',
    `$cert = New-SelfSignedCertificate -Type CodeSigningCert -Subject ${quoted(`CN=${publisher}`)} -CertStoreLocation Cert:\\CurrentUser\\My -KeyAlgorithm RSA -KeyLength 3072 -HashAlgorithm SHA256 -KeyExportPolicy NonExportable -NotAfter (Get-Date).AddDays(2)`,
    `Export-Certificate -Cert $cert -FilePath ${quoted(cer)} | Out-Null`,
    `Import-Certificate -FilePath ${quoted(cer)} -CertStoreLocation Cert:\\LocalMachine\\Root | Out-Null`,
    `Remove-Item -LiteralPath ${quoted(cer)}`,
    "[pscustomobject]@{ Thumbprint = $cert.Thumbprint; Subject = $cert.Subject; NotAfter = $cert.NotAfter.ToUniversalTime().ToString('o') } | ConvertTo-Json -Compress",
  ].join('; ')
}

/** The PowerShell that removes the certificate from both stores. */
export function removeCertScript(thumbprint: string): string {
  if (!/^[0-9A-Fa-f]{40}$/.test(thumbprint)) throw new Error(`Not a SHA-1 thumbprint: ${thumbprint}`)
  return [
    '$ErrorActionPreference = "Stop"',
    ...['Cert:\\CurrentUser\\My', 'Cert:\\LocalMachine\\Root'].map(store => `Get-ChildItem ${store} | Where-Object Thumbprint -eq '${thumbprint.toUpperCase()}' | Remove-Item`),
  ].join('; ')
}

export interface MadeCert { thumbprint: string; subject: string; notAfter: string }

export function makeCert(exec: CommandRunner, publisher: string = TEST_PUBLISHER, scratch: string = tmpdir()): MadeCert {
  const dir = mkdtempSync(join(scratch, 'nexgile-test-signing-'))
  try {
    const result = exec('powershell', ['-NoProfile', '-NonInteractive', '-Command', makeCertScript(publisher, dir)])
    if (!result.ok) throw new Error(`Could not make the test certificate:\n${result.output.trim()}`)
    const lines = result.output.trim().split(/\r?\n/)
    let parsed: { Thumbprint?: string; Subject?: string; NotAfter?: string }
    try {
      parsed = JSON.parse(lines[lines.length - 1] ?? '')
    } catch {
      throw new Error(`New-SelfSignedCertificate printed something that is not JSON:\n${result.output.trim()}`)
    }
    if (!parsed.Thumbprint || !/^[0-9A-F]{40}$/i.test(parsed.Thumbprint)) throw new Error(`No thumbprint in:\n${result.output.trim()}`)
    return { thumbprint: parsed.Thumbprint.toUpperCase(), subject: parsed.Subject ?? '', notAfter: parsed.NotAfter ?? '' }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** The installers and the unpacked apps' main executables in `dir`. */
export function windowsSignedTargets(dir: string): { installers: string[]; apps: string[] } {
  const installers = readdirSync(dir).filter(name => /\.exe$/i.test(name) && !name.includes('__uninstaller')).sort().map(name => join(dir, name))
  const apps = ['win-unpacked', 'win-arm64-unpacked'].map(folder => join(dir, folder, 'Nexgile Code.exe')).filter(file => existsSync(file))
  return { installers, apps }
}

/** First line of signtool's output that says why, for the log. */
function reason(output: string): string {
  const lines = output.split(/\r?\n/).map(l => l.trim()).filter(Boolean)
  return lines.find(l => /^SignTool Error:/i.test(l)) ?? lines.find(l => /error|fail/i.test(l)) ?? lines[0] ?? 'no output'
}

/** The `publisherName` list of an app-update.yml (electron-builder writes it when signing names a publisher). */
export function publisherNames(appUpdateYml: string): string[] {
  const parsed = (appUpdateYml.trim() ? Bun.YAML.parse(appUpdateYml) : null) as { publisherName?: unknown } | null
  const names = parsed?.publisherName
  return Array.isArray(names) ? names.map(String) : typeof names === 'string' ? [names] : []
}

export interface CheckOptions {
  signtool: string
  publisher: string
  runner?: CommandRunner
  scratch?: string
  log?: (line: string) => void
  /** release.yml's check (verify-signature.ts), run on a folder holding a changed installer */
  verify?: (dir: string, options: WindowsCheckOptions) => string[]
}

/**
 * `signtool verify /pa` passes on each installer and app executable, fails on a copy of each with one byte changed,
 * verify-signature reports HashMismatch for a changed installer, and app-update.yml names the publisher. Returns the
 * problems (empty = good).
 */
export function checkSigned(dir: string, options: CheckOptions): string[] {
  const exec = options.runner ?? run
  const log = options.log ?? console.log
  const problems: string[] = []
  const { installers, apps } = windowsSignedTargets(dir)
  if (installers.length === 0) problems.push(`No installer .exe in ${dir}`)
  if (apps.length === 0) problems.push(`No win-unpacked/Nexgile Code.exe in ${dir}`)
  const scratch = mkdtempSync(join(options.scratch ?? tmpdir(), 'nexgile-tamper-'))
  try {
    for (const [i, file] of [...installers, ...apps].entries()) {
      const label = file.slice(dir.length + 1).replace(/\\/g, '/')
      const verified = exec(options.signtool, ['verify', '/pa', '/v', file])
      if (!verified.ok) {
        problems.push(`${label}: signtool verify /pa failed: ${reason(verified.output)}`)
        continue
      }
      // Each copy in a folder of its own, under its own name: verify-signature reads a folder as release.yml does
      const copyDir = join(scratch, String(i))
      mkdirSync(copyDir)
      const copy = join(copyDir, basename(file))
      copyFileSync(file, copy)
      const offset = changeOneByte(copy)
      const tampered = exec(options.signtool, ['verify', '/pa', copy])
      if (tampered.ok) {
        problems.push(`${label}: a copy with byte ${offset} changed still verifies`)
        continue
      }
      log(`${label}: signtool verify /pa passes; a copy with byte ${offset} changed is refused (${reason(tampered.output)})`)
      if (!installers.includes(file)) continue
      const verify = options.verify ?? verifyWindows
      const found = verify(copyDir, { requireSigned: true, publisher: options.publisher, scratch, log: () => {} })
      const mismatch = found.find(problem => problem.startsWith(`${basename(file)}: signature status HashMismatch`))
      if (mismatch) log(`${label}: verify-signature --require-signed fails on that copy: ${mismatch}`)
      else problems.push(`${label}: verify-signature did not report HashMismatch for the copy with byte ${offset} changed (${found.length ? `it reported: ${found.join('; ')}` : 'it passed'})`)
    }
    for (const app of apps) {
      const updateConfig = join(app, '..', 'resources', 'app-update.yml')
      const label = updateConfig.slice(dir.length + 1).replace(/\\/g, '/')
      const names = publisherNames(existsSync(updateConfig) ? readFileSync(updateConfig, 'utf8') : '')
      if (!names.includes(options.publisher)) problems.push(`${label}: publisherName does not list "${options.publisher}" (electron-updater would not check an update's signer)`)
      else log(`${label}: electron-updater checks updates are signed by "${options.publisher}"`)
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
  return problems
}

const run: CommandRunner = (cmd, args) => {
  const r = spawnSync(cmd, args, { encoding: 'utf-8' })
  if (r.error) return { ok: false, output: String(r.error) }
  return { ok: r.status === 0, output: `${r.stdout ?? ''}${r.stderr ?? ''}` }
}

/** The signtool for `check`: SIGNTOOL_PATH, else the newest Windows SDK's for this machine. */
export function signToolFor(host: WindowsHost): string {
  const fromEnv = host.env.SIGNTOOL_PATH?.trim()
  if (fromEnv) return fromEnv
  const preferred = host.arch === 'arm64' ? ['arm64', 'x64', 'x86'] : ['x64', 'x86', 'arm64']
  const tool = findWindowsSdkSignTool(host, preferred)
  if (!tool) throw new Error('No signtool.exe: install the Windows SDK or set SIGNTOOL_PATH')
  return tool
}

export function main(argv: string[], env: Env = process.env, out: (line: string) => void = console.log): number {
  const [command, ...rest] = argv
  const valueOf = (flag: string) => {
    const i = rest.indexOf(flag)
    return i >= 0 ? rest[i + 1] : undefined
  }
  try {
    // TEMPORARY (#595 diagnosis, branch only): the update job (it sets ARCH) is not needed here, so it stops at once
    if (command === 'cert' && env.ARCH) { console.error('diag branch: the update job is skipped'); return 3 }
    if (command === 'cert' || command === 'remove') {
      const why = refusal(env)
      if (why) throw new Error(`test-signing.ts ${command} refused: ${why}`)
      if (command === 'remove') {
        const thumbprint = valueOf('--thumbprint') ?? env.NEXGILE_WIN_CERT_SHA1 ?? ''
        const result = run('powershell', ['-NoProfile', '-NonInteractive', '-Command', removeCertScript(thumbprint)])
        if (!result.ok) throw new Error(`Could not remove the test certificate:\n${result.output.trim()}`)
        out(`Removed the test certificate ${thumbprint.toUpperCase()} from CurrentUser\\My and LocalMachine\\Root`)
        return 0
      }
      const cert = makeCert(run)
      out(`Test certificate ${cert.thumbprint}: ${cert.subject}, valid until ${cert.notAfter}, trusted on this runner only (LocalMachine\\Root)`)
      const githubEnv = valueOf('--github-env')
      if (githubEnv) appendFileSync(githubEnv, `NEXGILE_WIN_CERT_SHA1=${cert.thumbprint}\nNEXGILE_WIN_PUBLISHER_NAME=${TEST_PUBLISHER}\n`)
      return 0
    }
    if (command === 'check') {
      const dir = resolve(valueOf('--dir') ?? join(REPO_ROOT, 'apps', 'electron', 'release'))
      const publisher = valueOf('--publisher') ?? env.NEXGILE_WIN_PUBLISHER_NAME?.trim() ?? TEST_PUBLISHER
      const signtool = signToolFor(currentWindowsHost(env))
      out(`signtool: ${signtool}`)
      const problems = checkSigned(dir, { signtool, publisher, log: out })
      if (problems.length) {
        console.error(`Test signing check failed:\n  - ${problems.join('\n  - ')}`)
        return 1
      }
      out('Test signing check passed')
      // TEMPORARY (#595 diagnosis, branch only): silent per-user installs in a loop
      const installer = windowsSignedTargets(dir).installers[0]
      if (installer) spawnSync('pwsh', ['-NoProfile', '-File', join(REPO_ROOT, 'scripts', 'release', 'diag-install.ps1'), '-Installer', installer, '-Count', env.DIAG_INSTALLS ?? '8'], { stdio: 'inherit' })
      return 0
    }
    throw new Error('Usage: bun scripts/release/test-signing.ts cert [--github-env <file>] | check [--dir <release folder>] [--publisher <CN>] | remove [--thumbprint <SHA-1>]')
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    return 2
  }
}

if (import.meta.main) process.exit(main(process.argv.slice(2)))
