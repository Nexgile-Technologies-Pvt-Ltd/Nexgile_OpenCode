/**
 * Open VSX registry client (#67, KR-08). Works with open-vsx.org and any self-hosted Open VSX
 * compatible registry (the same REST API), which is what an organization sets by policy.
 *
 *   GET {registry}/api/-/search?query=&size=&offset=   search
 *   GET {registry}/api/{namespace}/{name}              latest version, with files.download (.vsix)
 */

export const DEFAULT_REGISTRY_URL = 'https://open-vsx.org'

export interface RegistryExtension {
  /** "namespace.name", lower case */
  id: string
  namespace: string
  name: string
  version: string
  displayName: string
  description: string
  downloadUrl?: string
  iconUrl?: string
  downloadCount?: number
  verified?: boolean
}

export interface RegistrySearchResult {
  extensions: RegistryExtension[]
  totalSize: number
}

export type Fetch = (url: string, init?: { signal?: AbortSignal; headers?: Record<string, string> }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown>; arrayBuffer(): Promise<ArrayBuffer> }>

const TIMEOUT_MS = 20_000
const MAX_VSIX_BYTES = 200 * 1024 * 1024

async function getJson(fetchImpl: Fetch, url: string): Promise<unknown> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    const response = await fetchImpl(url, { signal: controller.signal, headers: { Accept: 'application/json' } })
    if (response.status === 404) return null
    if (!response.ok) throw new Error(`The extension registry answered ${response.status}`)
    return await response.json()
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') throw new Error('The extension registry did not answer in time')
    throw error
  } finally {
    clearTimeout(timer)
  }
}

function toExtension(raw: unknown): RegistryExtension | null {
  if (!raw || typeof raw !== 'object') return null
  const item = raw as Record<string, unknown>
  const namespace = typeof item.namespace === 'string' ? item.namespace : ''
  const name = typeof item.name === 'string' ? item.name : ''
  const version = typeof item.version === 'string' ? item.version : ''
  if (!namespace || !name) return null
  const files = (item.files ?? {}) as Record<string, unknown>
  return {
    id: `${namespace}.${name}`.toLowerCase(),
    namespace,
    name,
    version,
    displayName: typeof item.displayName === 'string' && item.displayName ? item.displayName : name,
    description: typeof item.description === 'string' ? item.description : '',
    ...(typeof files.download === 'string' ? { downloadUrl: files.download } : {}),
    ...(typeof files.icon === 'string' ? { iconUrl: files.icon } : {}),
    ...(typeof item.downloadCount === 'number' ? { downloadCount: item.downloadCount } : {}),
    ...(typeof item.verified === 'boolean' ? { verified: item.verified } : {}),
  }
}

export async function searchRegistry(registryUrl: string, query: string, options: { size?: number; offset?: number; fetch?: Fetch } = {}): Promise<RegistrySearchResult> {
  const fetchImpl = options.fetch ?? (globalThis.fetch as unknown as Fetch)
  const params = new URLSearchParams({ query, size: String(options.size ?? 20), offset: String(options.offset ?? 0) })
  const data = await getJson(fetchImpl, `${registryUrl}/api/-/search?${params}`) as { extensions?: unknown[]; totalSize?: number } | null
  const extensions = (data?.extensions ?? []).map(toExtension).filter((item): item is RegistryExtension => item !== null)
  return { extensions, totalSize: typeof data?.totalSize === 'number' ? data.totalSize : extensions.length }
}

/** An extension's latest version (or `version`), or null when the registry doesn't have it. */
export async function getRegistryExtension(registryUrl: string, id: string, options: { version?: string; fetch?: Fetch } = {}): Promise<RegistryExtension | null> {
  const fetchImpl = options.fetch ?? (globalThis.fetch as unknown as Fetch)
  const [namespace, ...rest] = id.split('.')
  const name = rest.join('.')
  if (!namespace || !name) throw new Error(`"${id}" is not an extension id (publisher.name)`)
  const path = `${encodeURIComponent(namespace)}/${encodeURIComponent(name)}${options.version ? `/${encodeURIComponent(options.version)}` : ''}`
  const data = await getJson(fetchImpl, `${registryUrl}/api/${path}`)
  if (!data || (data as { error?: unknown }).error) return null
  return toExtension(data)
}

/** Whether a download link the registry gave may be fetched: from the registry's own origin, or over https. */
export function isAllowedDownloadUrl(url: string, registryUrl: string): boolean {
  try {
    const target = new URL(url)
    if (target.origin === new URL(registryUrl).origin) return true
    return target.protocol === 'https:'
  } catch {
    return false
  }
}

/** Downloads a .vsix the registry links to (see isAllowedDownloadUrl). */
export async function downloadVsix(url: string, options: { fetch?: Fetch; registryUrl?: string } = {}): Promise<Uint8Array> {
  const fetchImpl = options.fetch ?? (globalThis.fetch as unknown as Fetch)
  if (options.registryUrl && !isAllowedDownloadUrl(url, options.registryUrl)) throw new Error(`The registry linked to a download the app won't fetch: ${url}`)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 5 * TIMEOUT_MS)
  try {
    const response = await fetchImpl(url, { signal: controller.signal })
    if (!response.ok) throw new Error(`Downloading the extension failed (${response.status})`)
    const buffer = await response.arrayBuffer()
    if (buffer.byteLength > MAX_VSIX_BYTES) throw new Error('The extension package is too large')
    return new Uint8Array(buffer)
  } finally {
    clearTimeout(timer)
  }
}
