/**
 * The app's own check of a Windows update's publisher (DSK-05), used by electron-updater in place of its own.
 *
 * Before a downloaded installer may run, electron-updater asks PowerShell for its Authenticode signature and compares
 * the signer with `publisherName` in app-update.yml. Its PowerShell call has a 20-second limit; when that runs out it
 * tries a 10-second test call, and when that runs out too it logs "Ignoring signature validation" and accepts the
 * installer unchecked. On Windows on Arm runners the first PowerShell start takes longer than both limits, so an update
 * signed by another publisher was installed there (Windows signing run 48768355811). This check fails closed instead:
 * the installer is accepted only when PowerShell reports a valid signature by one of the publishers. A timeout, an
 * error or output it cannot read refuses the update, and the next update check tries again.
 *
 * The publisher comparison is electron-updater's: a name with `=` in it is a distinguished name whose every part must
 * match the signer's; any other name must equal the signer's common name (CN).
 */
import { execFile } from 'child_process'
import { win32 } from 'path'

/** PowerShell gets this long to start and read the signature; a cold start on Windows on Arm takes over 30 s. */
export const PUBLISHER_CHECK_TIMEOUT_MS = 180_000

/** The installer's path reaches PowerShell in this variable, so no file name is ever part of the script. */
const FILE_VARIABLE = 'NEXGILE_UPDATE_INSTALLER'

/**
 * Reads the signature and prints one line of JSON. Status is the number of System.Management.Automation.SignatureStatus
 * (0 is Valid); Subject is the signer certificate's subject, empty when there is none.
 */
const SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  "$ProgressPreference = 'SilentlyContinue'",
  '[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false',
  `$s = Get-AuthenticodeSignature -LiteralPath $env:${FILE_VARIABLE}`,
  '$subject = if ($s.SignerCertificate) { [string]$s.SignerCertificate.Subject } else { \'\' }',
  '[pscustomobject]@{ Status = [int]$s.Status; StatusMessage = [string]$s.StatusMessage; Path = [string]$s.Path; Subject = $subject } | ConvertTo-Json -Compress',
].join('; ')

export interface SignatureReport {
  Status: number
  StatusMessage?: string
  Path: string
  Subject: string
}

/** Runs the script with the installer's path in the environment; rejects on a timeout or a failed exit. */
export type RunPowerShell = (script: string, env: Record<string, string>, timeoutMs: number) => Promise<{ stdout: string; stderr: string }>

export interface PublisherCheckLogger {
  info(message: string): void
  warn(message: string): void
}

export interface PublisherCheckOptions {
  run?: RunPowerShell
  timeoutMs?: number
  logger?: PublisherCheckLogger
}

/** Windows PowerShell from the system folder, not whichever powershell.exe comes first on PATH. */
export function powershellPath(env: NodeJS.ProcessEnv = process.env): string {
  return win32.join(env.SystemRoot ?? env.windir ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
}

/** Runs a script in this PowerShell, without a shell in between; the script goes in encoded, so nothing is quoted. */
export function powershellRunner(executable: string = powershellPath()): RunPowerShell {
  return (script, extraEnv, timeoutMs) => new Promise((resolve, reject) => {
    // PowerShell uses its default module path, as electron-updater's call does (electron-builder issue 7127)
    const env: NodeJS.ProcessEnv = {}
    for (const [key, value] of Object.entries(process.env)) if (key.toLowerCase() !== 'psmodulepath') env[key] = value
    execFile(
      executable,
      ['-NoProfile', '-NonInteractive', '-InputFormat', 'None', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
      { env: { ...env, ...extraEnv }, timeout: timeoutMs, windowsHide: true, maxBuffer: 1024 * 1024, encoding: 'utf8' },
      (error, stdout, stderr) => {
        if (!error) return resolve({ stdout, stderr })
        // The message names the reason only: execFile's own repeats the whole (encoded) command line
        reject(new Error(error.killed
          ? `PowerShell did not answer within ${Math.round(timeoutMs / 1000)} s`
          : `PowerShell exited with code ${String(error.code)}: ${powershellErrorText(stderr)}`))
      },
    )
  })
}

/** The text of PowerShell's error output, which it writes as CLIXML when its output is redirected. */
export function powershellErrorText(stderr: string): string {
  return stderr
    .replace(/^#< CLIXML/m, '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/_x[0-9A-Fa-f]{4}_/g, ' ')
    .replace(/\[[0-9;]*m/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300) || 'no error output'
}

/**
 * Reads an RFC 2253 / Windows X.500 distinguished name into its attributes, as electron-updater does: `,` `;` and `+`
 * separate them, a value may be quoted (with `""` for a quote, as Windows writes it) or backslash-escaped, and spaces
 * around keys and unquoted values are dropped.
 */
export function parseDn(dn: string): Map<string, string> {
  const result = new Map<string, string>()
  let key: string | null = null
  let token = ''
  let quoted = false
  const flush = () => {
    if (key !== null) result.set(key, token.trim())
    key = null
    token = ''
  }
  for (let i = 0; i < dn.length; i++) {
    const ch = dn[i]!
    if (quoted) {
      if (ch === '"' && dn[i + 1] === '"') {
        token += '"'
        i++
      } else if (ch === '"') {
        quoted = false
      } else {
        token += ch
      }
    } else if (ch === '"') {
      quoted = true
    } else if (ch === '\\' && i + 1 < dn.length) {
      const hex = dn.slice(i + 1, i + 3)
      if (/^[0-9a-fA-F]{2}$/.test(hex)) {
        token += String.fromCharCode(parseInt(hex, 16))
        i += 2
      } else {
        token += dn[++i]
      }
    } else if (key === null && ch === '=') {
      key = token.trim()
      token = ''
    } else if (ch === ',' || ch === ';' || ch === '+') {
      flush()
    } else {
      token += ch
    }
  }
  flush()
  return result
}

/** Whether the signer's subject is one of the publishers (electron-updater's rule, see the top of this file). */
export function matchesPublisher(publisherNames: readonly string[], subject: string): boolean {
  const signer = parseDn(subject)
  return publisherNames.some((name) => {
    const wanted = parseDn(name)
    if (wanted.size === 0) return name === signer.get('CN')
    return [...wanted].every(([key, value]) => signer.get(key) === value)
  })
}

function samePath(a: string, b: string): boolean {
  return win32.normalize(a).toLowerCase() === win32.normalize(b).toLowerCase()
}

/** Why the report does not show a valid signature by a publisher on this file, or null when it does. */
export function judgeSignature(publisherNames: readonly string[], file: string, report: SignatureReport): string | null {
  const shown = `publisherNames: ${publisherNames.join(' | ')}, status: ${report.Status} (${report.StatusMessage ?? ''}), signer: ${report.Subject || 'none'}`
  if (typeof report.Status !== 'number' || report.Status !== 0) return `the installer has no valid signature: ${shown}`
  if (typeof report.Path !== 'string' || !samePath(report.Path, file)) return `PowerShell read ${String(report.Path)}, not ${file}`
  if (typeof report.Subject !== 'string' || !matchesPublisher(publisherNames, report.Subject)) {
    return `the installer is signed by another publisher: ${shown}`
  }
  return null
}

/**
 * electron-updater's `verifyUpdateCodeSignature`: resolves null when the installer is signed by one of the publishers,
 * otherwise a reason, which electron-updater reports as "New version X is not signed by the application owner: reason"
 * and deletes the download. Never rejects and never accepts an installer it could not check.
 */
export async function verifyUpdatePublisher(publisherNames: string[], file: string, options: PublisherCheckOptions = {}): Promise<string | null> {
  const { run = powershellRunner(), timeoutMs = PUBLISHER_CHECK_TIMEOUT_MS, logger } = options
  // Kept from electron-updater's message: the end-to-end tests look for it in the log
  logger?.info(`Verifying signature ${file}`)
  const started = Date.now()
  let stdout: string
  try {
    ;({ stdout } = await run(SCRIPT, { [FILE_VARIABLE]: file }, timeoutMs))
  } catch (error) {
    const reason = `could not read the installer's signature (${Date.now() - started} ms): ${error instanceof Error ? error.message : String(error)}`
    logger?.warn(`[update-publisher] ${reason}`)
    return reason
  }
  let report: SignatureReport
  try {
    report = JSON.parse(stdout.replace(/^\uFEFF/, '').trim()) as SignatureReport
  } catch {
    const reason = `could not read PowerShell's answer: ${stdout.slice(0, 200)}`
    logger?.warn(`[update-publisher] ${reason}`)
    return reason
  }
  const reason = judgeSignature(publisherNames, file, report ?? ({} as SignatureReport))
  if (reason) logger?.warn(`[update-publisher] ${reason}`)
  else logger?.info(`[update-publisher] ${file} is signed by ${report.Subject} (${Date.now() - started} ms)`)
  return reason
}
