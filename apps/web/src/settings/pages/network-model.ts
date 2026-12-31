/**
 * The Network access page's rules (WEB-16 step 7), apart from the page so they are unit-tested:
 *
 * - The organisation's extra allowed hosts are typed one per line; each line is checked against PLT-04's `EgressHost`
 *   (an exact lower-case host name, or `*.` and one), with its own words for the usual mistakes: a scheme or a path,
 *   a port, an IP address, a wildcard that is not `*.` at the front, more than 253 characters, a second copy, past 200.
 * - Presets add the sign-in and API hosts of the built-in Google, Microsoft and Slack sources, and the hosts that projects
 *   in a language download it and its packages from, where the starting list does not have them.
 * - The hosts every workspace reaches anyway: RUN-09's starting list and RUN-11's AI provider hosts (a test keeps
 *   them equal to the runner's own lists).
 * - Who may change the list: `org.update` (owners and admins); the server decides again (403 otherwise).
 * - A refused save (`validation_failed`) names each entry by `details[].path` (`body.allowedHosts.<n>`).
 */
import { EGRESS_MAX_HOSTS, EgressHost, memberAllows, type MemberStanding } from '@nexgile/platform-client'
import { PROVIDER_SIGN_IN_HOSTS } from '@/components/sources/provider-hosts'
import providerHostsFile from '../../../../../infra/runner/security/provider-hosts.json'

/**
 * RUN-09's starting list (`GATEWAY_START_ALLOW_LIST` in `apps/cloud-runner/src/egress-allow-list.ts`): package
 * registries, GitHub and the Anthropic API.
 */
export const BUILT_IN_START_HOSTS: readonly string[] = [
  'registry.npmjs.org',
  'registry.yarnpkg.com',
  'pypi.org',
  'files.pythonhosted.org',
  'crates.io',
  'static.crates.io',
  'index.crates.io',
  'proxy.golang.org',
  'sum.golang.org',
  'github.com',
  '*.githubusercontent.com',
  'api.github.com',
  'api.anthropic.com',
]

/** Every host a workspace reaches without the organisation's list: the starting list, then RUN-11's provider hosts. */
export const BUILT_IN_HOSTS: readonly string[] = [...new Set([...BUILT_IN_START_HOSTS, ...providerHostsFile.hosts])]

export interface NetworkPreset {
  id: 'google' | 'microsoft' | 'slack' | 'java' | 'dotnet' | 'go' | 'rust' | 'php' | 'ruby' | 'conda' | 'browsers'
    | 'docker-hub' | 'ghcr' | 'mcr' | 'debian' | 'editor' | 'android'
  labelKey: string
  hosts: readonly string[]
}

/**
 * The hosts the built-in Google, Microsoft and Slack sources sign in to and call (WEB-16, "What exists today"), the
 * same the Sources screens check before saving such a source (`PROVIDER_SIGN_IN_HOSTS`).
 */
export const NETWORK_PRESETS: readonly NetworkPreset[] = [
  { id: 'google', labelKey: 'web.settings.network.presetGoogle', hosts: PROVIDER_SIGN_IN_HOSTS.google },
  { id: 'microsoft', labelKey: 'web.settings.network.presetMicrosoft', hosts: PROVIDER_SIGN_IN_HOSTS.microsoft },
  { id: 'slack', labelKey: 'web.settings.network.presetSlack', hosts: PROVIDER_SIGN_IN_HOSTS.slack },
]

/**
 * What builds of a language ask for beside GitHub's releases, each host found by a real download: the language itself,
 * its build tools and its packages, with the hosts they redirect to (`plugins.gradle.org` to its artifacts' host, Go's
 * module proxy to Google's storage for a large module).
 */
export const BUILD_PRESETS: readonly NetworkPreset[] = [
  {
    id: 'java',
    labelKey: 'web.settings.network.presetJava',
    hosts: ['repo.maven.apache.org', 'repo1.maven.org', 'plugins.gradle.org', 'plugins-artifacts.gradle.org', 'services.gradle.org', 'api.adoptium.net', 'api.foojay.io'],
  },
  { id: 'dotnet', labelKey: 'web.settings.network.presetDotnet', hosts: ['api.nuget.org', 'dot.net', 'builds.dotnet.microsoft.com'] },
  { id: 'go', labelKey: 'web.settings.network.presetGo', hosts: ['go.dev', 'dl.google.com', 'storage.googleapis.com'] },
  { id: 'rust', labelKey: 'web.settings.network.presetRust', hosts: ['sh.rustup.rs', 'static.rust-lang.org'] },
  { id: 'php', labelKey: 'web.settings.network.presetPhp', hosts: ['repo.packagist.org', 'packagist.org', 'getcomposer.org'] },
  { id: 'ruby', labelKey: 'web.settings.network.presetRuby', hosts: ['rubygems.org', 'index.rubygems.org'] },
  { id: 'conda', labelKey: 'web.settings.network.presetConda', hosts: ['conda.anaconda.org'] },
  {
    id: 'browsers',
    labelKey: 'web.settings.network.presetBrowsers',
    hosts: ['cdn.playwright.dev', 'playwright.download.prss.microsoft.com', 'storage.googleapis.com', 'googlechromelabs.github.io', 'download.cypress.io', 'cdn.cypress.io'],
  },
]

/**
 * MCH-5: where Docker and `apt-get` in a workspace fetch from, shown while the organisation has them (docs/cloud/docker-in-a-workspace.md).
 * Docker Hub names its hosts in its allowlist, and `production.cloudfront.docker.com` is where a pull was sent to on 31 December 2026.
 */
export const CONTAINER_PRESETS: readonly NetworkPreset[] = [
  {
    id: 'docker-hub',
    labelKey: 'web.settings.network.presetDockerHub',
    hosts: ['registry-1.docker.io', 'auth.docker.io', 'production.cloudfront.docker.com', 'production.cloudflare.docker.com', 'docker-images-prod.6aa30f8b08e16409b46e0173d6de2f56.r2.cloudflarestorage.com'],
  },
  { id: 'ghcr', labelKey: 'web.settings.network.presetGhcr', hosts: ['ghcr.io', 'pkg-containers.githubusercontent.com'] },
  { id: 'mcr', labelKey: 'web.settings.network.presetMcr', hosts: ['mcr.microsoft.com', '*.data.mcr.microsoft.com'] },
  { id: 'debian', labelKey: 'web.settings.network.presetDebian', hosts: ['deb.debian.org'] },
]

/** Where VS Code in the browser takes its extensions from (SHW-6): Open VSX, and the place that it sends a download on to. */
export const EDITOR_PRESET: NetworkPreset = { id: 'editor', labelKey: 'web.settings.network.presetEditor', hosts: ['open-vsx.org', 'openvsx.eclipsecontent.org'] }

/** MCH-8: where Gradle fetches the platform, the build tools and the libraries of an Android app, and a workspace the tools for its phones (docs/cloud/phone-apps.md). */
export const ANDROID_PRESET: NetworkPreset = { id: 'android', labelKey: 'web.settings.network.presetAndroid', hosts: ['dl.google.com', 'maven.google.com'] }

/** Those of a preset that a list of allowed hosts does not let through. */
export const missingHosts = ({ hosts }: Pick<NetworkPreset, 'hosts'>, allowed: readonly string[]): string[] =>
  hosts.filter((host) => !allowed.some((one) => one === host || (one.startsWith('*.') && host.endsWith(one.slice(1)))))

export type HostFault = 'scheme' | 'port' | 'address' | 'wildcard' | 'tooLong' | 'invalid' | 'duplicate' | 'tooMany'

export const HOST_FAULT_KEYS: Readonly<Record<HostFault, string>> = {
  scheme: 'web.settings.network.faultScheme',
  port: 'web.settings.network.faultPort',
  address: 'web.settings.network.faultAddress',
  wildcard: 'web.settings.network.faultWildcard',
  tooLong: 'web.settings.network.faultTooLong',
  invalid: 'web.settings.network.faultInvalid',
  duplicate: 'web.settings.network.faultDuplicate',
  tooMany: 'web.settings.network.faultTooMany',
}

/** One non-empty line of the list: its line number (from 1), the host as it will be sent, and what is wrong with it. */
export interface HostEntry {
  line: number
  host: string
  fault?: HostFault
}

export const HOST_MAX_CHARS = 253

const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/
const IPV6 = /^\[?[0-9a-f]*:[0-9a-f:.]*\]?$/

/** What is wrong with one host on its own (not counting copies or the limit), or nothing. */
export function hostFault(host: string): HostFault | undefined {
  if (/^[a-z][a-z0-9+.-]*:\/\//.test(host) || host.includes('/')) return 'scheme'
  if (IPV4.test(host.replace(/:\d*$/, '')) || IPV6.test(host)) return 'address'
  if (/^[^:]+:\d*$/.test(host)) return 'port'
  if (host.includes('*') && !(host.startsWith('*.') && host.indexOf('*', 1) === -1)) return 'wildcard'
  if (host.length > HOST_MAX_CHARS) return 'tooLong'
  return EgressHost.safeParse(host).success ? undefined : 'invalid'
}

/** The lines typed, checked: blank lines are skipped, each host trimmed and in lower case. */
export function checkHostLines(text: string): HostEntry[] {
  const seen = new Set<string>()
  const entries: HostEntry[] = []
  text.split(/\r?\n/).forEach((raw, index) => {
    const host = raw.trim().toLowerCase()
    if (!host) return
    const fault = hostFault(host) ?? (seen.has(host) ? 'duplicate' : entries.length >= EGRESS_MAX_HOSTS ? 'tooMany' : undefined)
    seen.add(host)
    entries.push({ line: index + 1, host, ...(fault ? { fault } : {}) })
  })
  return entries
}

/** The hosts to send (`orgs.egress.set`). */
export function hostsOf(entries: readonly HostEntry[]): string[] {
  return entries.map(entry => entry.host)
}

/** The list as the text area shows it. */
export function hostsText(hosts: readonly string[]): string {
  return hosts.join('\n')
}

/** Whether two lists hold the same hosts in the same order (Save stays off while nothing changed). */
export function sameHosts(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((host, index) => host === b[index])
}

export { mergeLists as mergeHosts } from '../keep-edits'

/** The stored list a 409 `list_changed` names: somebody else saved it since the page read it. Null for any other error. */
export function changedList(error: unknown): string[] | null {
  const { code, details } = error && typeof error === 'object' ? (error as { code?: unknown; details?: { reason?: unknown; allowedHosts?: unknown } }) : {}
  if (code !== 'conflict' || details?.reason !== 'list_changed' || !Array.isArray(details.allowedHosts)) return null
  return details.allowedHosts.filter((host): host is string => typeof host === 'string')
}

/** The text with a preset's hosts added at the end, leaving out those listed already. */
export function addPreset(text: string, preset: Pick<NetworkPreset, 'hosts'>): string {
  const listed = new Set(checkHostLines(text).map(entry => entry.host))
  const added = preset.hosts.filter(host => !listed.has(host))
  if (added.length === 0) return text
  const base = text.replace(/\s+$/, '')
  return base ? `${base}\n${added.join('\n')}` : added.join('\n')
}

/** Whether every host of a preset is listed already. */
export function presetListed(text: string, preset: Pick<NetworkPreset, 'hosts'>): boolean {
  const listed = new Set(checkHostLines(text).map(entry => entry.host))
  return preset.hosts.every(host => listed.has(host))
}

export function networkControls(who: MemberStanding): { canEdit: boolean } {
  return { canEdit: memberAllows(who, 'org.update') }
}

/**
 * The entries the server's `validation_failed` names (`details[].path` `body.allowedHosts.<n>`, the n-th host sent),
 * by their index in `entries`; `list` when it names the whole list (more than 200).
 */
export function refusedEntries(error: unknown): { indexes: number[]; list: boolean } {
  const details = error && typeof error === 'object' ? (error as { code?: unknown; details?: unknown }) : {}
  if (details.code !== 'validation_failed' || !Array.isArray(details.details)) return { indexes: [], list: false }
  const indexes = new Set<number>()
  let list = false
  for (const issue of details.details) {
    const path = issue && typeof issue === 'object' ? (issue as { path?: unknown }).path : undefined
    if (typeof path !== 'string') continue
    const match = /^body\.allowedHosts(?:\.(\d+))?$/.exec(path)
    if (!match) continue
    if (match[1] === undefined) list = true
    else indexes.add(Number(match[1]))
  }
  return { indexes: [...indexes].sort((a, b) => a - b), list }
}
