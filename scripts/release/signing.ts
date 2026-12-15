/**
 * Code signing configuration for the desktop builds (issue #5).
 *
 * Reads the signing secrets from the environment and turns them into
 * electron-builder settings. Nothing is hardcoded in electron-builder.yml, so
 * local builds stay unsigned and need no certificates, while a release build
 * (scripts/build.ts --release) refuses to run unless signing is fully set up.
 *
 * macOS (Developer ID + notarization):
 *   CSC_LINK, CSC_KEY_PASSWORD     Developer ID Application certificate (.p12, base64 or path/URL) and its password
 *     or CSC_NAME                  name of a Developer ID identity already in the keychain
 *   and one notarization method:
 *     APPLE_API_KEY (.p8 contents or path), APPLE_API_KEY_ID, APPLE_API_ISSUER  (recommended; APPLE_TEAM_ID may also be set)
 *     APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD, APPLE_TEAM_ID  (chosen when APPLE_ID or the password is set)
 *     APPLE_KEYCHAIN_PROFILE (+ APPLE_KEYCHAIN)  notarytool profile stored on the machine
 *
 * Windows (Authenticode), one method:
 *   Artifact Signing (formerly Azure Trusted Signing): AZURE_TENANT_ID, AZURE_CLIENT_ID, AZURE_CLIENT_SECRET,
 *     NEXGILE_AZURE_SIGNING_ENDPOINT, NEXGILE_AZURE_SIGNING_ACCOUNT, NEXGILE_AZURE_SIGNING_PROFILE
 *   Certificate whose key is in Azure Key Vault Premium (a cloud HSM), signed with AzureSignTool through
 *     scripts/release/azure-key-vault-sign.cjs: NEXGILE_AZURE_KEY_VAULT_URL, NEXGILE_AZURE_KEY_VAULT_CERTIFICATE,
 *     AZURE_TENANT_ID, AZURE_CLIENT_ID, AZURE_CLIENT_SECRET
 *   Certificate file: WIN_CSC_LINK, WIN_CSC_KEY_PASSWORD (.pfx)
 *   Certificate in the Windows certificate store (hardware token on a self-hosted runner): NEXGILE_WIN_CERT_SHA1
 *   plus, for every method, NEXGILE_WIN_PUBLISHER_NAME: the certificate's subject CN, which is the
 *   company's legal name exactly as the identity validation shows it
 *   (the "Verified publisher" Windows shows, e.g. "Nexgile Technologies Private Limited").
 *   electron-updater also checks downloaded updates are signed by this publisher.
 *
 * Linux (issue #88): an OpenPGP key signs the .rpm and the release's SHA256SUMS
 *   (scripts/release/linux-signing.ts):
 *   NEXGILE_LINUX_GPG_PRIVATE_KEY  ASCII-armored secret key
 *   NEXGILE_LINUX_GPG_PASSPHRASE   its passphrase, if any
 */

import { existsSync, readdirSync } from 'node:fs'
import { arch as osArch } from 'node:os'
import { win32 } from 'node:path'
import { fileURLToPath } from 'node:url'

export type Env = Record<string, string | undefined>

/** electron-builder's sign hook for the Azure Key Vault method (an absolute path: electron-builder runs in apps/electron) */
export const AZURE_KEY_VAULT_SIGN_HOOK = fileURLToPath(new URL('./azure-key-vault-sign.cjs', import.meta.url))
export type BuildPlatform = 'darwin' | 'win32' | 'linux'

export interface SigningPlan {
  platform: BuildPlatform
  /** How the build is signed, or 'unsigned'. */
  method: string
  /** Notarization method (macOS only). */
  notarization?: string
  /** Name shown as the publisher / signing identity, when known. */
  publisher?: string
  /** Extra electron-builder CLI arguments. */
  builderArgs: string[]
  /** Environment variables to set (or override) for electron-builder. */
  env: Record<string, string>
  /** What is missing for a fully signed release build. Empty = complete. */
  missing: string[]
}

function has(env: Env, name: string): boolean {
  return Boolean(env[name]?.trim())
}

/** Names from `names` that are not set. */
function unset(env: Env, names: string[]): string[] {
  return names.filter(name => !has(env, name))
}

export function planMacSigning(env: Env): SigningPlan {
  const plan: SigningPlan = { platform: 'darwin', method: 'unsigned', builderArgs: [], env: {}, missing: [] }

  if (has(env, 'CSC_LINK')) {
    plan.method = 'developer-id-certificate'
    if (!has(env, 'CSC_KEY_PASSWORD')) plan.missing.push('CSC_KEY_PASSWORD')
  } else if (has(env, 'CSC_NAME') || has(env, 'APPLE_SIGNING_IDENTITY')) {
    plan.method = 'developer-id-keychain'
    // electron-builder adds the "Developer ID Application: " prefix itself
    const name = (env.CSC_NAME || env.APPLE_SIGNING_IDENTITY)!.replace(/^Developer ID Application:\s*/, '')
    plan.env.CSC_NAME = name
    plan.publisher = name
  } else {
    plan.missing.push('CSC_LINK + CSC_KEY_PASSWORD (Developer ID Application certificate)')
    // Never pick up a random identity from the keychain for an unsigned build
    plan.env.CSC_IDENTITY_AUTO_DISCOVERY = 'false'
    plan.builderArgs.push('-c.mac.identity=null')
  }

  // The method is chosen the way electron-builder chooses it (app-builder-lib getNotarizeOptions):
  // APPLE_ID or APPLE_APP_SPECIFIC_PASSWORD selects the Apple ID method, then the API key trio, then
  // a keychain profile. APPLE_TEAM_ID alone selects nothing: release.yml passes it to every macOS
  // build because the signature check needs it, and the API key method ignores it (DSK-01).
  const appleIdVars = ['APPLE_ID', 'APPLE_APP_SPECIFIC_PASSWORD', 'APPLE_TEAM_ID']
  const apiKeyVars = ['APPLE_API_KEY', 'APPLE_API_KEY_ID', 'APPLE_API_ISSUER']
  if (has(env, 'APPLE_ID') || has(env, 'APPLE_APP_SPECIFIC_PASSWORD')) {
    plan.notarization = 'apple-id'
    plan.missing.push(...unset(env, appleIdVars))
  } else if (apiKeyVars.some(name => has(env, name))) {
    plan.notarization = 'app-store-connect-api-key'
    plan.missing.push(...unset(env, apiKeyVars))
  } else if (has(env, 'APPLE_KEYCHAIN_PROFILE')) {
    plan.notarization = 'keychain-profile'
  } else {
    plan.missing.push('APPLE_API_KEY + APPLE_API_KEY_ID + APPLE_API_ISSUER (recommended), or APPLE_ID + APPLE_APP_SPECIFIC_PASSWORD + APPLE_TEAM_ID, for notarization')
  }
  if (plan.method === 'unsigned' && plan.notarization) {
    // Notarizing needs a signed app; don't let electron-builder try
    plan.builderArgs.push('-c.mac.notarize=false')
  }
  return plan
}

export function planWindowsSigning(env: Env): SigningPlan {
  const plan: SigningPlan = { platform: 'win32', method: 'unsigned', builderArgs: [], env: {}, missing: [] }
  const publisher = env.NEXGILE_WIN_PUBLISHER_NAME?.trim()
  const azureVars = ['NEXGILE_AZURE_SIGNING_ENDPOINT', 'NEXGILE_AZURE_SIGNING_ACCOUNT', 'NEXGILE_AZURE_SIGNING_PROFILE']
  const keyVaultVars = ['NEXGILE_AZURE_KEY_VAULT_URL', 'NEXGILE_AZURE_KEY_VAULT_CERTIFICATE']

  if (azureVars.some(name => has(env, name))) {
    plan.method = 'azure-trusted-signing'
    plan.missing.push(...unset(env, [...azureVars, 'AZURE_TENANT_ID', 'AZURE_CLIENT_ID']))
    if (!has(env, 'AZURE_CLIENT_SECRET') && !has(env, 'AZURE_CLIENT_CERTIFICATE_PATH')) {
      plan.missing.push('AZURE_CLIENT_SECRET')
    }
    plan.builderArgs.push(
      `-c.win.azureSignOptions.endpoint=${env.NEXGILE_AZURE_SIGNING_ENDPOINT?.trim() ?? ''}`,
      `-c.win.azureSignOptions.codeSigningAccountName=${env.NEXGILE_AZURE_SIGNING_ACCOUNT?.trim() ?? ''}`,
      `-c.win.azureSignOptions.certificateProfileName=${env.NEXGILE_AZURE_SIGNING_PROFILE?.trim() ?? ''}`,
    )
    if (publisher) plan.builderArgs.push(`-c.win.azureSignOptions.publisherName=${publisher}`)
  } else if (keyVaultVars.some(name => has(env, name))) {
    // The key never leaves the HSM: AzureSignTool sends Key Vault the file's digest to sign. electron-builder
    // calls the hook once per file, with SHA-256 only (electron-builder.yml's win.signtoolOptions: a SHA-1
    // signature would be a second Key Vault call that Windows no longer needs).
    plan.method = 'azure-key-vault'
    plan.missing.push(...unset(env, [...keyVaultVars, 'AZURE_TENANT_ID', 'AZURE_CLIENT_ID', 'AZURE_CLIENT_SECRET']))
    plan.builderArgs.push(`-c.win.signtoolOptions.sign=${AZURE_KEY_VAULT_SIGN_HOOK}`)
    if (publisher) plan.builderArgs.push(`-c.win.signtoolOptions.publisherName=${publisher}`)
  } else if (has(env, 'WIN_CSC_LINK')) {
    // SHA-256 only, as every method (electron-builder.yml's win.signtoolOptions)
    plan.method = 'certificate-file'
    if (!has(env, 'WIN_CSC_KEY_PASSWORD')) plan.missing.push('WIN_CSC_KEY_PASSWORD')
    if (publisher) plan.builderArgs.push(`-c.win.signtoolOptions.publisherName=${publisher}`)
  } else if (has(env, 'NEXGILE_WIN_CERT_SHA1')) {
    plan.method = 'certificate-store'
    plan.builderArgs.push(`-c.win.signtoolOptions.certificateSha1=${env.NEXGILE_WIN_CERT_SHA1!.trim()}`)
    if (publisher) plan.builderArgs.push(`-c.win.signtoolOptions.publisherName=${publisher}`)
  } else {
    plan.missing.push('a Windows signing method: Artifact Signing, formerly Azure Trusted Signing (NEXGILE_AZURE_SIGNING_*), a certificate in Azure Key Vault (NEXGILE_AZURE_KEY_VAULT_*), WIN_CSC_LINK + WIN_CSC_KEY_PASSWORD, or NEXGILE_WIN_CERT_SHA1')
  }

  if (publisher) plan.publisher = publisher
  else plan.missing.push('NEXGILE_WIN_PUBLISHER_NAME (the signing certificate\'s subject CN: the company\'s legal name as the identity validation shows it)')
  return plan
}

export function planLinuxSigning(env: Env = {}): SigningPlan {
  if (has(env, 'NEXGILE_LINUX_GPG_PRIVATE_KEY')) {
    return { platform: 'linux', method: 'gpg', builderArgs: [], env: {}, missing: [] }
  }
  return {
    platform: 'linux',
    method: 'unsigned',
    builderArgs: [],
    env: {},
    missing: ['NEXGILE_LINUX_GPG_PRIVATE_KEY (OpenPGP key that signs the .rpm and SHA256SUMS)'],
  }
}

export function planSigning(platform: BuildPlatform, env: Env): SigningPlan {
  switch (platform) {
    case 'darwin': return planMacSigning(env)
    case 'win32': return planWindowsSigning(env)
    case 'linux': return planLinuxSigning(env)
  }
}

/**
 * What a build that is not a release says about the settings it goes on without (DSK-01, DSK-02): each one a release
 * build would stop on, so a dry run's log names what is still to be set. Empty when signing is complete.
 */
export function missingSigningNote(plan: SigningPlan): string[] {
  if (!plan.missing.length) return []
  return [
    `  Not a release build, so it goes on without these (a ${plan.platform} release build stops until they are set):`,
    ...plan.missing.map(name => `    - ${name}`),
  ]
}

/**
 * Settings for a release build: signing must be complete, and electron-builder
 * is told to fail rather than ever produce an unsigned macOS or Windows build.
 */
export function releaseSigningArgs(plan: SigningPlan): string[] {
  if (plan.missing.length) {
    throw new Error(
      `Signing is not set up for a ${plan.platform} release build. Missing:\n  - ${plan.missing.join('\n  - ')}\n` +
      'See docs/release.md for the secrets each platform needs.',
    )
  }
  return plan.platform === 'linux' ? [] : ['-c.forceCodeSigning=true']
}

/** The Windows methods electron-builder signs with signtool.exe (Artifact Signing and Key Vault bring their own tools). */
const SIGNTOOL_METHODS = ['certificate-file', 'certificate-store']

export interface WindowsHost {
  /** process.platform */
  platform: string
  env: Env
  /** os.arch() of the process asking */
  arch: string
  exists?: (path: string) => boolean
  list?: (dir: string) => string[]
}

/** True on an Arm Windows machine, also from an x64 process emulated on it (which sees PROCESSOR_ARCHITEW6432). */
export function isArmWindows(host: WindowsHost): boolean {
  if (host.platform !== 'win32') return false
  return host.arch === 'arm64' || [host.env.PROCESSOR_ARCHITECTURE, host.env.PROCESSOR_ARCHITEW6432].some(a => a?.toUpperCase() === 'ARM64')
}

/**
 * signtool.exe from the newest Windows SDK under `Windows Kits\10\bin`, for `preferred` first (arm64, x64, x86),
 * or null. An x64 signtool runs emulated on Arm Windows.
 */
export function findWindowsSdkSignTool(host: WindowsHost, preferred: string[] = ['arm64', 'x64', 'x86']): string | null {
  const exists = host.exists ?? existsSync
  const list = host.list ?? ((dir: string) => readdirSync(dir))
  const programFiles = host.env['ProgramFiles(x86)']?.trim() || 'C:\\Program Files (x86)'
  const bin = win32.join(programFiles, 'Windows Kits', '10', 'bin')
  let versions: string[]
  try {
    versions = list(bin).filter(v => /^\d+(\.\d+)+$/.test(v))
  } catch {
    return null
  }
  const newestFirst = versions.sort((a, b) => {
    const x = a.split('.').map(Number), y = b.split('.').map(Number)
    for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (y[i] ?? 0) - (x[i] ?? 0)
    return 0
  })
  for (const arch of preferred) {
    for (const version of newestFirst) {
      const tool = win32.join(bin, version, arch, 'signtool.exe')
      if (exists(tool)) return tool
    }
  }
  return null
}

/**
 * SIGNTOOL_PATH for electron-builder where it needs one (DSK-02). electron-builder signs with the signtool.exe of its
 * winCodeSign 2.6.0 download, `windows-10/<process.arch>/signtool.exe`, and that download has no arm64 build: on an
 * Arm Windows machine (GitHub's windows-11-arm) a .pfx or a certificate in the store would fail to sign. There the
 * Windows SDK's signtool is used. Nothing changes elsewhere, or when SIGNTOOL_PATH is already set.
 */
export function windowsSignToolEnv(plan: SigningPlan, host: WindowsHost): Record<string, string> {
  if (plan.platform !== 'win32' || !SIGNTOOL_METHODS.includes(plan.method)) return {}
  if (host.env.SIGNTOOL_PATH?.trim() || !isArmWindows(host)) return {}
  const tool = findWindowsSdkSignTool(host)
  if (!tool) {
    throw new Error(
      'This is an Arm Windows machine and electron-builder has no arm64 signtool.exe, but no Windows SDK signtool.exe was found ' +
      'under Windows Kits\\10\\bin. Install the Windows SDK or set SIGNTOOL_PATH (docs/release.md, "Windows: Authenticode").',
    )
  }
  return { SIGNTOOL_PATH: tool }
}

/** The host build.ts runs on. */
export function currentWindowsHost(env: Env = process.env): WindowsHost {
  return { platform: process.platform, arch: osArch(), env }
}

/** One-line description for build logs (never prints secret values). */
export function describePlan(plan: SigningPlan): string {
  const parts = [`${plan.platform}: ${plan.method}`]
  if (plan.notarization) parts.push(`notarization ${plan.notarization}`)
  if (plan.publisher) parts.push(`publisher "${plan.publisher}"`)
  return parts.join(', ')
}
