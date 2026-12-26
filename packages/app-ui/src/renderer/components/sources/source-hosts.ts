/**
 * The rules behind WEB-16's shared Sources screens, apart from the components so they are unit-tested: which sources
 * sign in with OAuth, the hosts a source reaches from the runner, the "Continue sign-in" link's address (http(s)
 * only), and the runner's egress check (`cloud-workspace:check-egress`, offered only by a cloud runner).
 */
import { isApiOAuthProvider } from '@nexgile/shared/sources/types'
import type { LoadedSource } from '../../../shared/types'
import { PROVIDER_SIGN_IN_HOSTS } from './provider-hosts'

/** The runner channel that answers which hosts the allow-list lets through. */
export const CHECK_EGRESS_CHANNEL = 'cloud-workspace:check-egress'
/** The runner answers at most this many hosts a call. */
export const CHECK_EGRESS_MAX_HOSTS = 20

type SourceConfig = LoadedSource['config']

/**
 * Whether the source signs in with OAuth, which the Sources page can start: an MCP server with OAuth, the built-in
 * Google, Microsoft and Slack sources, or an API with OAuth (the shared rule of `isOAuthSource` in `sources/types`).
 */
export function isOAuthSource(config: Pick<SourceConfig, 'type' | 'provider' | 'mcp' | 'api'>): boolean {
  if (config.type === 'mcp') return config.mcp?.authType === 'oauth'
  if (config.type === 'api') return isApiOAuthProvider(config.provider) || config.api?.authType === 'oauth'
  return false
}

/** The provider's address as a link target: http(s) only, anything else (a `javascript:` address) none. */
export function signInLinkHref(url: string | null | undefined): string | null {
  if (!url) return null
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : null
  } catch {
    return null
  }
}

/** The host of an http(s) address, lower case, with the port it names (`mcp.example.com:8443`); null for anything else. */
export function hostOf(url: string | null | undefined): string | null {
  const href = signInLinkHref(url)
  return href ? new URL(href).host.toLowerCase() || null : null
}

/**
 * The hosts a source reaches from the runner: its MCP server's or API's own host, and for the built-in Google,
 * Microsoft and Slack sources the provider's sign-in and API hosts (Settings > Network access offers them as presets).
 * An MCP server's own OAuth hosts are found only by its discovery, which the runner does when it signs in.
 */
export function sourceHosts(config: Pick<SourceConfig, 'type' | 'provider' | 'mcp' | 'api'>): string[] {
  const hosts = new Set<string>()
  if (config.type === 'mcp' && config.mcp?.transport !== 'stdio') {
    const host = hostOf(config.mcp?.url)
    if (host) hosts.add(host)
  }
  if (config.type === 'api') {
    const host = hostOf(config.api?.baseUrl)
    if (host) hosts.add(host)
    if (isApiOAuthProvider(config.provider)) for (const providerHost of PROVIDER_SIGN_IN_HOSTS[config.provider]) hosts.add(providerHost)
  }
  return [...hosts]
}

/**
 * A host the workspace's network refuses. `host`: an organisation admin can allow it (`name` is then without a port, as
 * Settings > Network access takes it). `port` and `address` (an IP address): nobody can, the source needs another
 * address. `workspace` (`localhost`): the workspace itself, whose server a source starts by its command.
 */
export interface RefusedHost {
  name: string
  why: 'host' | 'port' | 'address' | 'workspace'
}

/**
 * Asks the runner which of `hosts` the workspace's allow-list refuses, before something is saved; [] where there is no
 * such check (the desktop, a development runner) or it failed. Never stops the save.
 */
export async function refusedHosts(hosts: readonly (string | null | undefined)[]): Promise<RefusedHost[]> {
  const unique = [...new Set(hosts.filter((host): host is string => !!host).map(host => host.toLowerCase()))].slice(0, CHECK_EGRESS_MAX_HOSTS)
  const api = typeof window === 'undefined' ? undefined : window.electronAPI
  if (unique.length === 0 || typeof api?.isChannelAvailable !== 'function' || !api.isChannelAvailable(CHECK_EGRESS_CHANNEL)) return []
  try {
    const { refused, never = [] } = await api.checkEgress({ hosts: unique })
    const found = new Map<string, RefusedHost>()
    for (const host of refused) {
      const why = never.find(entry => entry.host === host)?.why ?? 'host'
      const name = why === 'host' ? host.replace(/:\d+$/, '') : host
      found.set(name, { name, why })
    }
    return [...found.values()]
  } catch {
    return []
  }
}

/**
 * `refusedHosts` for a page that stays open: asks now, and again each time the window came back to its runner, since a
 * workspace gets a changed allow-list when it starts again. Returns what ends it.
 */
export function watchRefusedHosts(hosts: readonly string[], answered: (refused: RefusedHost[]) => void): () => void {
  let asked = 0
  const ask = () => {
    const mine = ++asked
    void refusedHosts(hosts).then(refused => { if (mine === asked) answered(refused) })
  }
  ask()
  const off = window.electronAPI?.onReconnected?.(ask)
  return () => {
    asked = -1
    off?.()
  }
}

/** The sentence for each reason a host is refused: who can allow it, or that no setting can. */
export const REFUSED_HOST_KEYS = {
  host: 'cloud.sources.hostRefused',
  port: 'cloud.sources.portRefused',
  address: 'cloud.sources.addressRefused',
  workspace: 'cloud.sources.workspaceRefused',
} as const

/** Of the registries that did not answer, those whose host is among the hosts the workspace's allow-list refuses. */
export function sourcesNotAllowed<T extends { host?: string }>(failed: readonly T[], refused: readonly RefusedHost[]): T[] {
  const names = new Set(refused.map(host => host.name))
  return failed.filter(source => !!source.host && [source.host, source.host.replace(/:\d+$/, '')].some(host => names.has(host.toLowerCase())))
}
