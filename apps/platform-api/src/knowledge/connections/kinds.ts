/**
 * SRC-2 (#893): the kinds of connection to a document system, and what may be known of one without calling it: the hosts
 * a connection may call, the rights our code asks for, and how the addresses a person types are read.
 *
 * Nothing here calls anything. `KNOWLEDGE_CONNECTION_RIGHTS` is the one list of what the code asks a customer's
 * administrator for; the guides under `docs/specs/` explain each entry.
 */
import type { KnowledgeConnectionKind, KnowledgeConnectionPlace, KnowledgeConnectionProblem } from '@nexgile/platform-client'
import { normaliseBaseUrl } from '../../modules/git/url-normalise.ts'

export const MICROSOFT_LOGIN_HOST = 'login.microsoftonline.com'
export const GRAPH_HOST = 'graph.microsoft.com'
export const GRAPH_SCOPE = `https://${GRAPH_HOST}/.default`
export const ATLASSIAN_API_HOST = 'api.atlassian.com'
/** Where Confluence Cloud sends a download to. */
export const ATLASSIAN_MEDIA_HOST = 'api.media.atlassian.com'

/** What an administrator gives the app or the service account: enough to read the chosen places, and nothing that writes. */
export const KNOWLEDGE_CONNECTION_RIGHTS = {
  /** An application permission in Entra ID. It opens no site by itself: `SHAREPOINT_SITE_ROLE` is given on each. */
  sharepoint: ['Sites.Selected'],
  /** Scopes of the service account's API token. */
  confluence_cloud: [
    'read:space:confluence',
    'read:page:confluence',
    'read:hierarchical-content:confluence',
    'read:content-details:confluence',
    'read:label:confluence',
    'read:attachment:confluence',
    'read:space.permission:confluence',
    'read:group:confluence',
    'read:user:confluence',
  ],
  /** A personal access token has no scopes: it may do what its account may, so the account only reads. */
  confluence_datacenter: [],
} as const satisfies Record<KnowledgeConnectionKind, readonly string[]>
/** The app's role on each chosen site. */
export const SHAREPOINT_SITE_ROLE = 'read'

export type CredentialKind = 'secret' | 'certificate' | 'token'
export type ConnectionCredential = { secret: string } | { certificate: string; privateKey: string } | { token: string; email?: string }

/** A chosen site or space: what the person gave, and what the last check found there. */
export interface StoredPlace extends KnowledgeConnectionPlace {
  /** Its id there; null until it was read once. */
  id: string | null
}

/** What `knowledge_connections.config` holds: everything but the credential. */
export interface ConnectionConfig {
  /** SharePoint: the tenant as the person gave it (its id or a domain name), and the app's id. */
  tenant?: string
  clientId?: string
  /** Confluence: the base address (Cloud: `https://<site>.atlassian.net/wiki`), and Cloud's id of the site. */
  address?: string
  cloudId?: string
  credential: CredentialKind
  places: StoredPlace[]
}

/** Why a connection does not work, or an input was refused. Its message is ours, never the document system's. */
export class ConnectionProblem extends Error {
  override readonly name = 'ConnectionProblem'
  constructor(
    readonly code: KnowledgeConnectionProblem,
    message: string,
    /** The blocked range (`address_private`), a right that is missing (`rights_missing`), the place (`place_invalid`). */
    readonly detail?: string,
  ) {
    super(message)
  }
}

export const credentialKindOf = (credential: ConnectionCredential): CredentialKind => ('secret' in credential ? 'secret' : 'token' in credential ? 'token' : 'certificate')

// ── addresses ────────────────────────────────────────────────────────────────

const SHAREPOINT_HOST = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.sharepoint\.com$/
const CONFLUENCE_CLOUD_HOST = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.atlassian\.net$/
/** Path parts that belong to what is in a site, not to the site's own address. */
const IN_A_SITE = new Set(['sitepages', 'shared documents', 'lists', 'siteassets', '_layouts', '_api'])
/** The same for Confluence's base address. */
const IN_CONFLUENCE = new Set(['spaces', 'display', 'pages', 'dashboard.action', 'index.action', 'login.action', 'rest', 'x', 'plugins', 'admin'])

const withScheme = (text: string) => (/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`)

const decoded = (part: string): string => {
  try {
    return decodeURIComponent(part)
  } catch {
    return part
  }
}

/**
 * The site's address from what a person gives: the site's own, or the one of a page or library in it, which the browser
 * shows. `https://contoso.sharepoint.com` is the root site.
 */
export function siteOf(text: string): string | null {
  let url: URL
  try {
    url = new URL(withScheme(text))
  } catch {
    return null
  }
  const host = url.hostname.toLowerCase()
  // a person's OneDrive (`contoso-my`) is not a site of the organisation
  if (url.protocol !== 'https:' || url.port || url.username || url.password || !SHAREPOINT_HOST.test(host) || /-my\.sharepoint\.com$/.test(host)) return null
  const parts = url.pathname.split('/').filter(Boolean).map(decoded)
  // an address of a shared file (`/:w:/r/sites/…`) says its site after the first two parts
  if (/^:[a-z]:$/i.test(parts[0] ?? '')) parts.splice(0, 2)
  if (parts.some((p) => p === '..' || p === '.' || p.includes('/') || p.includes(':'))) return null
  const own = ['sites', 'teams'].includes(parts[0]?.toLowerCase() ?? '') ? 2 : 0
  if (own > parts.length) return null
  let end = parts.length
  for (let i = own; i < end; i++) {
    const part = parts[i]!.toLowerCase()
    // `…/<library>/Forms/AllItems.aspx`: the part before `Forms` is the library's
    if (part === 'forms') end = Math.max(own, i - 1)
    else if (IN_A_SITE.has(part) || part.endsWith('.aspx')) end = i
  }
  return `https://${host}${parts.slice(0, end).map((p) => `/${encodeURIComponent(p)}`).join('')}`
}

/** The space's key from what a person gives: the key, or the address of the space or of a page in it. */
export function spaceKeyOf(text: string): string | null {
  const key = /^https?:\/\//i.test(text) ? /\/(?:spaces|display)\/(?:viewspace\.action\?key=)?([^/?#&]+)/i.exec(text)?.[1] : text
  const plain = key === undefined ? null : decoded(key)
  return plain && /^~?[\p{L}\p{N}._@:-]{1,255}$/u.test(plain) ? plain : null
}

/** The base address our calls start from, or why it is none. */
export function confluenceAddressOf(kind: 'confluence_cloud' | 'confluence_datacenter', text: string): string {
  const refused = (message: string) => new ConnectionProblem('address_invalid', message)
  let url: URL
  try {
    url = new URL(withScheme(text.trim()))
  } catch {
    throw refused('The address is not a web address.')
  }
  url.search = ''
  url.hash = ''
  const parts = url.pathname.split('/').filter(Boolean)
  const inside = parts.findIndex((p) => IN_CONFLUENCE.has(p.toLowerCase()))
  url.pathname = (inside === -1 ? parts : parts.slice(0, inside)).join('/')
  const base = normaliseBaseUrl(url.href)
  if ('problem' in base) throw refused(`The address ${base.problem}.`)
  if (kind === 'confluence_cloud') {
    if (!CONFLUENCE_CLOUD_HOST.test(base.host)) throw refused('The address of a Confluence Cloud site ends in .atlassian.net.')
    return `https://${base.host}/wiki`
  }
  if (CONFLUENCE_CLOUD_HOST.test(base.host)) throw refused('This is the address of a Confluence Cloud site, not of a Confluence of your own.')
  return base.baseUrl
}

/** The chosen places as they are stored, each once; `place_invalid` names the one that is no site or space. */
export function placesOf(kind: KnowledgeConnectionKind, given: readonly string[]): StoredPlace[] {
  const out = new Map<string, StoredPlace>()
  for (const text of given) {
    const ref = kind === 'sharepoint' ? siteOf(text) : spaceKeyOf(text)
    if (!ref) {
      const message = kind === 'sharepoint' ? 'This is not the address of a SharePoint site, such as https://contoso.sharepoint.com/sites/handbook.' : 'This is not the key of a space, such as HANDBOOK.'
      throw new ConnectionProblem('place_invalid', message, String(given.indexOf(text)))
    }
    const key = ref.toLowerCase()
    if (!out.has(key)) out.set(key, { ref, id: null, name: null, access: 'unknown' })
  }
  return [...out.values()]
}

/** Whether a call of the connection may go to `host` (lower case, no port, an IPv6 address without its brackets). */
export function mayCall(kind: KnowledgeConnectionKind, config: Pick<ConnectionConfig, 'address' | 'places'>, host: string): boolean {
  if (kind === 'sharepoint') return host === MICROSOFT_LOGIN_HOST || host === GRAPH_HOST || config.places.some((p) => new URL(p.ref).hostname === host)
  const own = new URL(config.address!).hostname.replace(/^\[|\]$/g, '')
  return host === own || (kind === 'confluence_cloud' && (host === ATLASSIAN_API_HOST || host === ATLASSIAN_MEDIA_HOST))
}
