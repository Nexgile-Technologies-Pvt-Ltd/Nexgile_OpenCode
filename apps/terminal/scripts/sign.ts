/**
 * Signs what macOS and Windows want signed before they start it, with the same certificates and settings as the desktop app
 * (scripts/release/signing.ts, docs/release.md). On Linux the list of checksums of the whole release is signed, not each file.
 *
 * macOS: every program and library in the folder, as notarization asks for, then the notarization of the whole folder. Windows: `nexgile.exe`; the
 * programs beside it bring the signatures of who makes them.
 */
import { closeSync, mkdtempSync, openSync, readdirSync, readSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { currentWindowsHost, findWindowsSdkSignTool, planMacSigning, planWindowsSigning, releaseSigningArgs, type Env, type SigningPlan } from '../../../scripts/release/signing.ts'

const ENTITLEMENTS = resolve(import.meta.dir, '..', '..', 'electron', 'build', 'entitlements.mac.plist')
const TIMESTAMPS = 'http://timestamp.digicert.com'
const AZURE_TIMESTAMPS = 'http://timestamp.acs.microsoft.com'

/** One command. `secrets` stand in its arguments and never in a message. */
export interface Step { command: string[]; what: string }

const MACH_O = new Set(['cffaedfe', 'cefaedfe', 'feedfacf', 'feedface', 'cafebabe', 'cafebabf'])

/** Each program and library of a Mac in the folder. The program itself comes last: its signature is made when all beside it have theirs. */
export function macFiles(folder: string): string[] {
  const found: string[] = []
  const start = Buffer.alloc(4)
  for (const entry of readdirSync(folder, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const file = join(entry.parentPath, entry.name)
    const opened = openSync(file, 'r')
    const read = readSync(opened, start, 0, 4, 0)
    closeSync(opened)
    if (read === 4 && MACH_O.has(start.toString('hex'))) found.push(file)
  }
  const last = join(folder, 'bin', 'nexgile')
  return [...found.filter((file) => file !== last).sort(), ...found.filter((file) => file === last)]
}

/** `keychain`: where the certificate lies, when it came as a file and not with the computer. */
export function macSteps(folder: string, files: readonly string[], identity: string, archive: string, env: Env, keychain?: string): Step[] {
  const { notarization } = planMacSigning(env)
  const account = notarization === 'app-store-connect-api-key'
    ? ['--key', env.APPLE_API_KEY!, '--key-id', env.APPLE_API_KEY_ID!, '--issuer', env.APPLE_API_ISSUER!]
    : notarization === 'apple-id'
      ? ['--apple-id', env.APPLE_ID!, '--password', env.APPLE_APP_SPECIFIC_PASSWORD!, '--team-id', env.APPLE_TEAM_ID!]
      : ['--keychain-profile', env.APPLE_KEYCHAIN_PROFILE!, ...(env.APPLE_KEYCHAIN ? ['--keychain', env.APPLE_KEYCHAIN] : [])]
  return [
    ...files.map((file) => ({
      what: `sign ${file.slice(folder.length + 1)}`,
      command: ['codesign', '--force', '--timestamp', '--options', 'runtime', '--entitlements', ENTITLEMENTS, ...(keychain ? ['--keychain', keychain] : []), '--sign', identity, file],
    })),
    { what: 'pack for the notarization', command: ['ditto', '-c', '-k', '--keepParent', folder, archive] },
    { what: 'have it notarized', command: ['xcrun', 'notarytool', 'submit', archive, '--wait', ...account] },
  ]
}

export function windowsStep(file: string, plan: SigningPlan, env: Env, { signTool, certificate }: { signTool: string; certificate?: string }): Step {
  const what = 'sign nexgile.exe'
  const times = ['/fd', 'SHA256', '/tr', TIMESTAMPS, '/td', 'SHA256', '/d', 'Nexgile Code']
  if (plan.method === 'azure-trusted-signing') {
    const quoted = (text: string) => `'${text.replaceAll('\'', '\'\'')}'`
    return {
      what,
      command: ['pwsh', '-NoProfile', '-NonInteractive', '-Command', [
        '$ErrorActionPreference = \'Stop\'',
        'if (-not (Get-Module -ListAvailable TrustedSigning)) { Install-Module TrustedSigning -Force -Scope CurrentUser }',
        `Invoke-TrustedSigning -Endpoint ${quoted(env.NEXGILE_AZURE_SIGNING_ENDPOINT!.trim())} -CodeSigningAccountName ${quoted(env.NEXGILE_AZURE_SIGNING_ACCOUNT!.trim())} `
          + `-CertificateProfileName ${quoted(env.NEXGILE_AZURE_SIGNING_PROFILE!.trim())} -Files ${quoted(file)} -FileDigest SHA256 -TimestampRfc3161 ${AZURE_TIMESTAMPS} -TimestampDigest SHA256`,
      ].join('; ')],
    }
  }
  if (plan.method === 'certificate-store') return { what, command: [signTool, 'sign', '/sha1', env.NEXGILE_WIN_CERT_SHA1!.trim(), ...times, file] }
  return { what, command: [signTool, 'sign', '/f', certificate!, '/p', env.WIN_CSC_KEY_PASSWORD!, ...times, file] }
}

async function run({ command, what }: Step): Promise<string> {
  const made = Bun.spawn(command, { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' })
  const [out, err, code] = await Promise.all([new Response(made.stdout).text(), new Response(made.stderr).text(), made.exited])
  // Never the command: a password can stand in it
  if (code !== 0) throw new Error(`Could not ${what} (${command[0]} ended with ${code})\n${`${out}${err}`.trim()}`)
  return out
}

/** A certificate, or a key, as the secrets of the repository hold it: base64, or the path of a file. */
function asFile(value: string, to: string, isText = false): string {
  if (/^(?:file:|\/|[A-Za-z]:\\|~)/.test(value.trim())) return value.trim().replace(/^file:(\/\/)?/, '')
  writeFileSync(to, isText ? value.replace(/\\n/g, '\n') : Buffer.from(value.replace(/^data:.*;base64,/, ''), 'base64'), { mode: 0o600 })
  return to
}

async function signMac(folder: string, env: Env): Promise<void> {
  const plan = planMacSigning(env)
  const own = mkdtempSync(join(tmpdir(), 'nexgile-sign-'))
  const keychain = join(own, 'signing.keychain-db')
  const isOwn = plan.method === 'developer-id-certificate'
  let before = ''
  try {
    if (isOwn) {
      const password = crypto.randomUUID()
      const certificate = asFile(env.CSC_LINK!, join(own, 'certificate.p12'))
      before = await run({ what: 'read the keychains', command: ['security', 'list-keychains', '-d', 'user'] })
      const known = [...before.matchAll(/"([^"]+)"/g)].map((match) => match[1]!)
      for (const command of [
        ['create-keychain', '-p', password, keychain],
        ['set-keychain-settings', '-lut', '21600', keychain],
        ['unlock-keychain', '-p', password, keychain],
        ['import', certificate, '-k', keychain, '-P', env.CSC_KEY_PASSWORD!, '-T', '/usr/bin/codesign'],
        ['set-key-partition-list', '-S', 'apple-tool:,apple:,codesign:', '-s', '-k', password, keychain],
        ['list-keychains', '-d', 'user', '-s', keychain, ...known],
      ]) await run({ what: `prepare the certificate (${command[0]})`, command: ['security', ...command] })
    }
    const identities = await run({ what: 'read the certificates', command: ['security', 'find-identity', '-v', '-p', 'codesigning', ...(isOwn ? [keychain] : [])] })
    const wanted = plan.publisher ? `Developer ID Application: ${plan.publisher}` : 'Developer ID Application: '
    const identity = /^\s*\d+\) ([0-9A-F]{40}) "(.*)"/gm
    const found = [...identities.matchAll(identity)].find((match) => match[2]!.startsWith(wanted))?.[1]
    if (!found) throw new Error('There is no certificate "Developer ID Application" to sign with (docs/release.md)')
    const withKey: Env = plan.notarization === 'app-store-connect-api-key' ? { ...env, APPLE_API_KEY: asFile(env.APPLE_API_KEY!, join(own, 'key.p8'), true) } : env
    for (const step of macSteps(folder, macFiles(folder), found, join(own, 'nexgile.zip'), withKey, isOwn ? keychain : undefined)) {
      const said = await run(step)
      if (step.command.includes('notarytool') && !/status: Accepted/.test(said)) throw new Error(`Apple did not accept the program:\n${said.trim()}`)
    }
  } finally {
    if (before) {
      const known = [...before.matchAll(/"([^"]+)"/g)].map((match) => match[1]!)
      await run({ what: 'put the keychains back', command: ['security', 'list-keychains', '-d', 'user', '-s', ...known] }).catch((error: unknown) => { console.warn(error) })
      await run({ what: 'take the certificate away', command: ['security', 'delete-keychain', keychain] }).catch((error: unknown) => { console.warn(error) })
    }
    rmSync(own, { recursive: true, force: true })
  }
}

async function signWindows(folder: string, env: Env): Promise<void> {
  const plan = planWindowsSigning(env)
  const file = join(folder, 'bin', 'nexgile.exe')
  if (plan.method === 'azure-key-vault') {
    const { sign } = createRequire(import.meta.url)('../../../scripts/release/azure-key-vault-sign.cjs') as { sign(what: { path: string; name: string }): Promise<void> }
    return sign({ path: file, name: 'Nexgile Code' })
  }
  const own = mkdtempSync(join(tmpdir(), 'nexgile-sign-'))
  try {
    const signTool = env.SIGNTOOL_PATH?.trim() || findWindowsSdkSignTool(currentWindowsHost(env)) || 'signtool.exe'
    await run(windowsStep(file, plan, env, { signTool, ...(plan.method === 'certificate-file' ? { certificate: asFile(env.WIN_CSC_LINK!, join(own, 'certificate.pfx')) } : {}) }))
  } finally {
    rmSync(own, { recursive: true, force: true })
  }
}

/** Throws, naming what is missing, when a file of a release cannot be signed: nothing unsigned goes out for these systems. */
export async function sign(platform: 'darwin' | 'win32' | 'linux', folder: string, env: Env = process.env): Promise<void> {
  if (platform === 'linux') return
  releaseSigningArgs(platform === 'darwin' ? planMacSigning(env) : planWindowsSigning(env))
  if (process.platform !== platform) throw new Error(`Only a computer with ${platform === 'darwin' ? 'macOS' : 'Windows'} can sign this file`)
  await (platform === 'darwin' ? signMac : signWindows)(folder, env)
}
