/**
 * Organization policy for extensions (#67, KR-08): a custom extension registry, an allow-list and
 * a switch to turn installing off, set by an administrator rather than the user.
 *
 * Where policies come from (the first place that sets a key wins):
 * 1. NEXGILE_POLICY_FILE: a JSON file named by the environment (deployment scripts, tests)
 * 2. macOS: managed preferences pushed by MDM, /Library/Managed Preferences/com.nexgile.code.plist
 * 3. Windows: Group Policy, HKLM\SOFTWARE\Policies\Nexgile\NexgileCode (and HKCU)
 * 4. A machine-wide JSON file: /Library/Application Support/Nexgile Code/policies.json (macOS),
 *    %ProgramData%\Nexgile Code\policies.json (Windows), /etc/nexgile-code/policies.json (Linux)
 *
 * Keys (the same names in JSON, the plist and the registry):
 * - ExtensionRegistryUrl        Open VSX-compatible registry, e.g. "https://open-vsx.example.com"
 * - ExtensionsAllowed           list of "publisher.name", "publisher" or "*" (REG_MULTI_SZ, or a
 *                               comma-separated string)
 * - ExtensionsInstallDisabled   true / 1: no extension can be installed or updated
 */

import { execFileSync } from 'child_process'
import { existsSync, readFileSync } from 'fs'
import { join } from 'path'
import { programOnPath } from '@nexgile/session-tools-core/program-on-path'

export interface ExtensionPolicy {
  /** Registry set by the organization; users can't change it while set. */
  registryUrl?: string
  /** Only these extensions may be installed ("publisher.name", "publisher" or "*"). */
  allowed?: string[]
  /** Installing extensions is turned off. */
  installDisabled?: boolean
  /** Where the policy was read from, for Settings ("/etc/nexgile-code/policies.json", "Group Policy", ...). */
  sources: string[]
}

export const POLICY_KEYS = ['ExtensionRegistryUrl', 'ExtensionsAllowed', 'ExtensionsInstallDisabled'] as const

/** A registry URL as the app uses it: http(s), no trailing slash; undefined when invalid. */
export function normalizeRegistryUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined
  try {
    const url = new URL(value.trim())
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined
    return url.toString().replace(/\/+$/, '')
  } catch {
    return undefined
  }
}

function toList(value: unknown): string[] | undefined {
  if (Array.isArray(value)) return value.map(String).map(item => item.trim()).filter(Boolean)
  if (typeof value === 'string') return value.split(/[,\n\0]/).map(item => item.trim()).filter(Boolean)
  return undefined
}

function toBool(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return value !== 0
  if (typeof value === 'string') return ['1', 'true', 'yes'].includes(value.trim().toLowerCase())
  return undefined
}

/** Reads the extension keys of one policy source. */
export function policyFromValues(values: Record<string, unknown>): Omit<ExtensionPolicy, 'sources'> {
  const out: Omit<ExtensionPolicy, 'sources'> = {}
  const registryUrl = normalizeRegistryUrl(values.ExtensionRegistryUrl)
  if (registryUrl) out.registryUrl = registryUrl
  const allowed = toList(values.ExtensionsAllowed)
  if (allowed) out.allowed = allowed.map(item => item.toLowerCase())
  const installDisabled = toBool(values.ExtensionsInstallDisabled)
  if (installDisabled !== undefined) out.installDisabled = installDisabled
  return out
}

/** Merges sources in priority order: a key set by an earlier source wins. */
export function mergePolicies(sources: Array<{ name: string; values: Record<string, unknown> }>): ExtensionPolicy {
  const policy: ExtensionPolicy = { sources: [] }
  for (const source of sources) {
    const read = policyFromValues(source.values)
    if (Object.keys(read).length === 0) continue
    policy.sources.push(source.name)
    if (policy.registryUrl === undefined && read.registryUrl !== undefined) policy.registryUrl = read.registryUrl
    if (policy.allowed === undefined && read.allowed !== undefined) policy.allowed = read.allowed
    if (policy.installDisabled === undefined && read.installDisabled !== undefined) policy.installDisabled = read.installDisabled
  }
  return policy
}

/** Whether the policy allows an extension ("publisher.name"). */
export function isExtensionAllowed(policy: Pick<ExtensionPolicy, 'allowed'>, id: string): boolean {
  if (!policy.allowed) return true
  const lower = id.toLowerCase()
  const publisher = lower.split('.')[0]
  return policy.allowed.some(entry => entry === '*' || entry === lower || entry === publisher)
}

// ─────────────────────────────────────────────────────────────────────────────
// Reading the sources
// ─────────────────────────────────────────────────────────────────────────────

function readJsonFile(path: string): Record<string, unknown> | null {
  try {
    if (!existsSync(path)) return null
    const data = JSON.parse(readFileSync(path, 'utf-8'))
    return data && typeof data === 'object' && !Array.isArray(data) ? data as Record<string, unknown> : null
  } catch {
    return null
  }
}

/** macOS managed preferences (MDM configuration profile for com.nexgile.code). */
function readMacManagedPreferences(): Record<string, unknown> | null {
  const path = '/Library/Managed Preferences/com.nexgile.code.plist'
  if (!existsSync(path)) return null
  try {
    const json = execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', path], { encoding: 'utf-8', timeout: 5000 })
    const data = JSON.parse(json)
    return data && typeof data === 'object' ? data as Record<string, unknown> : null
  } catch {
    return null
  }
}

/** Parses `reg query` output into value name -> value. */
export function parseRegQuery(output: string): Record<string, unknown> {
  const values: Record<string, unknown> = {}
  for (const line of output.split(/\r?\n/)) {
    const match = /^\s+(\S+)\s+(REG_SZ|REG_EXPAND_SZ|REG_MULTI_SZ|REG_DWORD)\s+(.*)$/.exec(line)
    if (!match) continue
    const [, name, type, raw] = match as unknown as [string, string, string, string]
    if (type === 'REG_DWORD') values[name] = Number.parseInt(raw.trim(), 16)
    else if (type === 'REG_MULTI_SZ') values[name] = raw.split('\\0').map(item => item.trim()).filter(Boolean)
    else values[name] = raw.trim()
  }
  return values
}

/** Windows Group Policy (machine first, then user). */
function readWindowsGroupPolicy(): Array<{ name: string; values: Record<string, unknown> }> {
  const out: Array<{ name: string; values: Record<string, unknown> }> = []
  for (const hive of ['HKLM', 'HKCU']) {
    try {
      const output = execFileSync(programOnPath('reg'), ['query', `${hive}\\SOFTWARE\\Policies\\Nexgile\\NexgileCode`], { encoding: 'utf-8', timeout: 5000, windowsHide: true })
      out.push({ name: `Group Policy (${hive})`, values: parseRegQuery(output) })
    } catch {
      // Key not present
    }
  }
  return out
}

/** Machine-wide policies.json for the platform. */
export function machinePolicyFilePath(platform: NodeJS.Platform, env: Record<string, string | undefined>): string {
  if (platform === 'darwin') return '/Library/Application Support/Nexgile Code/policies.json'
  if (platform === 'win32') return join(env.ProgramData || env.PROGRAMDATA || 'C:\\ProgramData', 'Nexgile Code', 'policies.json')
  return '/etc/nexgile-code/policies.json'
}

/** The extension policy in effect on this machine. */
export function readExtensionPolicy(platform: NodeJS.Platform = process.platform, env: Record<string, string | undefined> = process.env): ExtensionPolicy {
  const sources: Array<{ name: string; values: Record<string, unknown> }> = []
  const envFile = env.NEXGILE_POLICY_FILE
  if (envFile) {
    const values = readJsonFile(envFile)
    if (values) sources.push({ name: envFile, values })
  }
  if (platform === 'darwin') {
    const values = readMacManagedPreferences()
    if (values) sources.push({ name: 'MDM configuration profile (com.nexgile.code)', values })
  }
  if (platform === 'win32') sources.push(...readWindowsGroupPolicy())
  const machineFile = machinePolicyFilePath(platform, env)
  const machine = readJsonFile(machineFile)
  if (machine) sources.push({ name: machineFile, values: machine })
  return mergePolicies(sources)
}
