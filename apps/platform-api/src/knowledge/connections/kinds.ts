/**
 * SRC-2 (#893): the kinds of connection to a document system, to a tracker (Jira, JSY-1; Azure DevOps Boards, JSY-4; GitHub Issues; GitLab Issues; Linear, DOR-8), to Figma
 * (DSI-5), to Slack or Microsoft Teams (SRC-13), to where people have their meetings (KNW-6) or to any system with an MCP server, and what may be known of one without calling it: the hosts a connection may call, and how what a person types is read. Nothing here calls anything.
 *
 * What our code asks a customer's administrator for is `KNOWLEDGE_CONNECTION_RIGHTS` of the platform client, which the
 * form shows too; the guides under `docs/specs/` explain each entry.
 */
import { ATLASSIAN_API_HOST, GOOGLE_ADMIN_HOST, GRAPH_HOST } from '@nexgile/document-systems/hosts'
import { BusyProblem as AnyBusyProblem, ConnectionProblem as AnyProblem } from '@nexgile/document-systems/problems'
import { createPrivateKey, type KeyObject } from 'node:crypto'
import { KNOWLEDGE_CONNECTION_LIMITS, type KnowledgeConnectionKind, type KnowledgeConnectionPlace, type KnowledgeConnectionProblem, type ThroughRelay } from '@nexgile/platform-client'
import { z } from 'zod'
import { AZURE_DEVOPS_HOST, organisationOf } from '../../modules/git/azure-devops/names.ts'
import { normaliseBaseUrl } from '../../modules/git/url-normalise.ts'
import { LINEAR_HOST } from '../../trackers/linear/host.ts'
import type { SystemClient, SystemSignIn } from '../systems/oauth.ts'

export const MICROSOFT_LOGIN_HOST = 'login.microsoftonline.com'
export { ATLASSIAN_API_HOST, GOOGLE_ADMIN_HOST, GRAPH_HOST }
export const GRAPH_SCOPE = `https://${GRAPH_HOST}/.default`
/** Where Confluence Cloud sends a download to. */
export const ATLASSIAN_MEDIA_HOST = 'api.media.atlassian.com'
export const GOOGLE_LOGIN_HOST = 'oauth2.googleapis.com'
export const GOOGLE_API_HOST = 'www.googleapis.com'
export const FIGMA_API_HOST = 'api.figma.com'
export const NOTION_API_HOST = 'api.notion.com'
/** Every workspace of Linear is asked there; the credential says which one. */
export const LINEAR_API_HOST = 'api.linear.app'
/** Every workspace of Slack is asked there; the token says which one. */
export const SLACK_API_HOST = 'slack.com'
/** Microsoft's Bot Connector for Teams: what Teams sends us names an address on this host to ask at (`serviceUrl`). */
export const BOT_CONNECTOR_HOST = 'smba.trafficmanager.net'
export const BOT_CONNECTOR_SCOPE = 'https://api.botframework.com/.default'
/** KNW-6: a person's calendar (`GOOGLE_API_HOST`) and their meetings in Google Meet. */
export const GOOGLE_MEET_HOST = 'meet.googleapis.com'
export const ZOOM_LOGIN_HOST = 'zoom.us'
export const ZOOM_API_HOST = 'api.zoom.us'
/** Where Zoom has a recording (`us02web.zoom.us`): its answer names it. */
const ZOOM_HOST = /^(?:[a-z0-9-]+\.)*zoom\.us$/
/** Notion's answers for this version have every property of a row; the one after it gives only the title unless each is asked for. */
export const NOTION_VERSION = '2026-03-11'
/**
 * Where Figma's answer to `GET /v1/images/:key` says that the made pictures are: its own hosts, or its storage at Amazon.
 * Figma does not document the address, so each form that is known is let through; the token is never sent there.
 */
const FIGMA_PICTURE_HOST = /^(?:[a-z0-9-]+\.)+figma\.com$|^(?:figma[a-z0-9-]*\.)?s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com$/

/** The states of a connection's sources (`knowledge_sources.state`) besides `active`: none of them is synced. */
export const SOURCE_PAUSED_BY_CONNECTION = 'connection_paused'
export const SOURCE_DISCONNECTED = 'disconnected'
export const SOURCE_BEING_REMOVED = 'removing'

export type CredentialKind = 'secret' | 'certificate' | 'token' | 'key' | 'relay' | 'open' | 'people'
/** A Google service account: its address, and what of its key file is needed to sign in. */
export interface ServiceAccount {
  account: string
  keyId: string | null
  /** PEM. */
  privateKey: string
}
/** An app that writes in Azure DevOps (JSY-4) or in Linear may be another one than the connection's, so its credential names it. */
interface NamedApp {
  tenant?: string
  clientId?: string
}
export type ConnectionCredential =
  | ({ secret: string } & NamedApp)
  | ({ certificate: string; privateKey: string } & NamedApp)
  /** `organisationKey` (SRC-6.3, Confluence Cloud): a key of the Atlassian organisation, which tells the addresses that people hide. */
  | { token: string; email?: string; organisationKey?: string; /** SRC-13, Slack: what it signs with what it sends us. */ signingSecret?: string; /** MCP: the header that carries the token, where it is not `Authorization: Bearer`. */ header?: string }
  | ServiceAccount
  /** SRC-10: none. What signs in is in the relay's own file, and what signs its requests is its own key. */
  | { relay: true }
  /** MCP: none, for the server lets anybody read. */
  | { open: true }
  /** MCP and meetings: each person signs in there (../systems/people.ts), and this is how Nexgile is known at that place; nothing in it until it is. */
  | { people: Partial<SystemClient> }

/** A chosen site, space or project of a tracker: what the person gave, and what the last check found there. Of Google Drive a shared drive, and of Notion a page or a database, that the check found. */
export interface StoredPlace extends KnowledgeConnectionPlace {
  /** Its id there; null until it was read once. */
  id: string | null
}

/** What `knowledge_connections.config` holds: everything but the credential. */
export interface ConnectionConfig {
  /** SharePoint and Teams, also of its meetings, and Azure DevOps when an app reads there: the tenant as the person gave it (its id or a domain name), and the app's id. Linear: the id of the app that reads there. */
  tenant?: string
  clientId?: string
  /** Linear: the id of the app that writes there, while there is one. Linear ends the tokens of an app when it asks for other scopes, so one app that reads and writes always asks for the same. */
  writerClientId?: string
  /** Confluence, Jira, Azure DevOps, GitHub and GitLab: the base address (Confluence Cloud: `https://<site>.atlassian.net/wiki`; Azure DevOps: `https://dev.azure.com/<organisation>`; GitHub: `https://github.com/<owner>`), and Atlassian's id of the site. MCP: the whole address of the server. Linear: `https://linear.app/<workspace>`, which the first check found. */
  address?: string
  cloudId?: string
  /** Jira Data Center: it is reached through this relay, whose file says the address and has the token (relay/tracker.ts). */
  relay?: ThroughRelay
  /** SRC-13. Slack and Linear: its id of the workspace, which the check found with the address. Teams: the tenant's id, also where the person gave a domain name. What the chat sends us names it. */
  workspaceId?: string
  /** Google Drive: the service account's address, which a shared drive has as a member. */
  account?: string
  credential: CredentialKind
  places: StoredPlace[]
  /** By name, what the last check found missing and what is more than reading; absent before a check found any. */
  missingRights?: string[]
  excessRights?: string[]
  /** SRC-6.3: what is missing to read who may open files. */
  missingReaderRights?: string[]
  /** REG-3, Confluence Cloud: whether the token may read the status of a page, which it need not; absent before a check looked. */
  readsStates?: boolean
  /** DSI-5, Figma: whether the token may make webhooks, which it need not; absent before a check looked. */
  makesWebhooks?: boolean
  /** SRC-9: the credential belongs to a person's own account, and ends with it; absent when nobody can say. */
  ownAccount?: boolean
  /** MCP, where each person signs in: where they do, as the last check found it. */
  signIn?: SystemSignIn
}

/** Why a connection does not work, or an input was refused. Its message is ours, never the document system's. The class is the readers' own, with our words for `code`. */
export type ConnectionProblem = AnyProblem<KnowledgeConnectionProblem>
export const ConnectionProblem = AnyProblem as new (code: KnowledgeConnectionProblem, message: string, detail?: string, rights?: readonly string[]) => ConnectionProblem

/** The document system asks for time (429, or 503): a sync sends nothing before it is over. */
export type BusyProblem = AnyBusyProblem<KnowledgeConnectionProblem>
export const BusyProblem = AnyBusyProblem as new (code: 'too_many_requests' | 'unreachable', message: string, retryAfter: string | null) => BusyProblem

export const credentialKindOf = (credential: ConnectionCredential): CredentialKind => ('relay' in credential ? 'relay' : 'open' in credential ? 'open' : 'people' in credential ? 'people' : 'secret' in credential ? 'secret' : 'token' in credential ? 'token' : 'account' in credential ? 'key' : 'certificate')

/** The kinds whose places nobody types: a check finds the ones the account was let into, or the relay names, and they replace the ones before. */
export const findsPlaces = (kind: KnowledgeConnectionKind): boolean => kind === 'google_drive' || kind === 'notion' || kind === 'relay'

// ── keys ─────────────────────────────────────────────────────────────────────

/** The private key in a PEM text: readable, without a password, and RSA. */
export function rsaKeyOf(pem: string): KeyObject {
  let key: KeyObject
  try {
    key = createPrivateKey(pem)
  } catch {
    throw new ConnectionProblem('key_invalid', /ENCRYPTED/.test(pem) ? 'The private key has a password. Give it without one.' : 'The private key cannot be read. Give it as text that starts with -----BEGIN PRIVATE KEY-----.')
  }
  if (key.asymmetricKeyType !== 'rsa') throw new ConnectionProblem('key_invalid', 'The private key is not an RSA key.')
  return key
}

/** The fields of a key file that are used. Its addresses (`token_uri`) are not: ours are fixed. */
const KeyFile = z.object({
  type: z.literal('service_account'),
  client_email: z.email().max(254).regex(/\.gserviceaccount\.com$/i),
  private_key: z.string().min(1).max(8192),
  private_key_id: z.string().regex(/^[\w-]{1,200}$/).optional(),
})

/** The service account from the text of the JSON file that Google Cloud made for its key. */
export function serviceAccountOf(text: string): ServiceAccount {
  let file: z.infer<typeof KeyFile>
  try {
    file = KeyFile.parse(JSON.parse(text))
  } catch {
    throw new ConnectionProblem('key_invalid', 'This is not the key file of a service account. Google Cloud makes it as a JSON file, and its whole text is needed.')
  }
  rsaKeyOf(file.private_key)
  return { account: file.client_email.toLowerCase(), keyId: file.private_key_id ?? null, privateKey: file.private_key }
}

// ── addresses ────────────────────────────────────────────────────────────────

const SHAREPOINT_HOST = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.sharepoint\.com$/
const ATLASSIAN_CLOUD_HOST = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.atlassian\.net$/
/** Of a workspace, also of one in Slack's Enterprise organisation. */
export const SLACK_WORKSPACE_ADDRESS = /^https:\/\/[a-z0-9-]{1,80}(?:\.enterprise)?\.slack\.com$/
/** Path parts that belong to what is in a site, not to the site's own address. */
const IN_A_SITE = new Set(['sitepages', 'shared documents', 'lists', 'siteassets', '_layouts', '_api'])
/** The same for the base address of a Confluence or a Jira of the customer's own. `/jira` is a usual base path. */
const INSIDE = {
  confluence: new Set(['spaces', 'display', 'pages', 'dashboard.action', 'index.action', 'login.action', 'rest', 'x', 'plugins', 'admin']),
  jira: new Set(['browse', 'projects', 'issues', 'secure', 'login.jsp', 'rest', 'plugins', 'servicedesk']),
}

const withScheme = (text: string) => (/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`)

/** Signs outside of ASCII take up to nine in a stored address, so that one that was short enough as it was typed may not be any more. */
const isTooLong = (address: string): boolean => address.length > KNOWLEDGE_CONNECTION_LIMITS.addressChars

function storable(address: string): string {
  if (isTooLong(address)) throw new ConnectionProblem('address_invalid', 'The address is too long.')
  return address
}

const decoded = (part: string): string => {
  try {
    return decodeURIComponent(part)
  } catch {
    return part
  }
}

/**
 * The site's address from what a person gives: the site's own, or the one of a page or library in it, which the browser
 * shows. `https://contoso.sharepoint.com` is the root site. A person's OneDrive for work counts as a site (SRC-3).
 */
export function siteOf(text: string): string | null {
  let url: URL
  try {
    url = new URL(withScheme(text))
  } catch {
    return null
  }
  const host = url.hostname.toLowerCase()
  if (url.protocol !== 'https:' || url.port || url.username || url.password || !SHAREPOINT_HOST.test(host)) return null
  const parts = url.pathname.split('/').filter(Boolean).map(decoded)
  // an address of a shared file (`/:w:/r/sites/…`) says its site after the first two parts
  if (/^:[a-z]:$/i.test(parts[0] ?? '')) parts.splice(0, 2)
  if (parts.some((p) => p === '..' || p === '.' || p.includes('/') || p.includes(':'))) return null
  // a person's OneDrive for work is a site of its own: `contoso-my.sharepoint.com/personal/mia_contoso_com`
  if (/-my\.sharepoint\.com$/.test(host)) return parts[0]?.toLowerCase() === 'personal' && parts[1] ? siteAt(host, ['personal', parts[1]]) : null
  const own = ['sites', 'teams'].includes(parts[0]?.toLowerCase() ?? '') ? 2 : 0
  if (own > parts.length) return null
  let end = parts.length
  for (let i = own; i < end; i++) {
    const part = parts[i]!.toLowerCase()
    // `…/<library>/Forms/AllItems.aspx`: the part before `Forms` is the library's
    if (part === 'forms') end = Math.max(own, i - 1)
    else if (IN_A_SITE.has(part) || part.endsWith('.aspx')) end = i
  }
  return siteAt(host, parts.slice(0, end))
}

function siteAt(host: string, parts: readonly string[]): string | null {
  const site = `https://${host}${parts.map((p) => `/${encodeURIComponent(p)}`).join('')}`
  return isTooLong(site) ? null : site
}

/** The space's key from what a person gives: the key, or the address of the space or of a page in it. */
export function spaceKeyOf(text: string): string | null {
  const key = /^https?:\/\//i.test(text) ? /\/(?:spaces|display)\/(?:viewspace\.action\?key=)?([^/?#&]+)/i.exec(text)?.[1] : text
  const plain = key === undefined ? null : decoded(key)
  return plain && /^~?[\p{L}\p{N}._@:-]{1,255}$/u.test(plain) ? plain : null
}

/** The project's key from what a person gives: the key, or the address of the project, of a board or of a ticket in it. */
export function projectKeyOf(text: string): string | null {
  const key = /^https?:\/\//i.test(text) ? (/\/projects\/([^/?#&]+)/i.exec(text)?.[1] ?? /\/browse\/([^/?#&]+?)(?:-\d+)?(?=[/?#&]|$)/i.exec(text)?.[1]) : text
  const plain = key === undefined ? null : decoded(key).toUpperCase()
  return plain && /^\p{L}[\p{L}\p{N}_]{0,254}$/u.test(plain) ? plain : null
}

/** What Azure DevOps lets nobody have in a project's name (https://learn.microsoft.com/en-us/azure/devops/organizations/settings/naming-restrictions). */
const NOT_IN_A_PROJECT = /[\\/:*?"<>|;#${},+=[\]\p{Cc}]|^[_.]|\.$/u

/** The project's name from what a person gives: the name, or an address of something in the project. */
export function azureProjectOf(text: string): string | null {
  const url = /^https?:\/\//i.test(text) ? URL.parse(text) : null
  // `dev.azure.com/<organisation>/<project>/…`, or the older `<organisation>.visualstudio.com/<project>/…`
  const parts = url?.pathname.split('/').filter(Boolean)
  const name = parts ? decoded(parts[url!.hostname.toLowerCase() === AZURE_DEVOPS_HOST ? 1 : parts[0]?.toLowerCase() === 'defaultcollection' ? 1 : 0] ?? '') : text
  return name.trim() !== '' && name.length <= 64 && !NOT_IN_A_PROJECT.test(name) ? name.trim() : null
}

/** `https://dev.azure.com/<organisation>`, in small letters: Azure DevOps reads the name in any case. */
export function organisationAddressOf(text: string): string {
  const found = organisationOf(text)
  if ('problem' in found) throw new ConnectionProblem('address_invalid', `The address ${found.problem}.`)
  return found.baseUrl.toLowerCase()
}

// ── GitHub and GitLab ────────────────────────────────────────────────────────

export const GITHUB_HOST = 'github.com'
export const GITHUB_API_HOST = 'api.github.com'
/** A company's own GitHub in the cloud (data residency): `https://contoso.ghe.com`, asked at `api.contoso.ghe.com`. */
const GITHUB_COMPANY_HOST = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.ghe\.com$/
/** The name of an account or an organisation; a person whom a company manages has `_<company>` behind it. */
const GITHUB_OWNER = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?(?:_[a-z0-9]{1,8})?$/i
const GITHUB_REPOSITORY = /^(?!\.{1,2}$)[\w.-]{1,100}$/
/** First parts of a path there that are no owner. */
const NO_OWNER = new Set(['settings', 'login', 'marketplace', 'explore', 'features', 'notifications', 'about', 'enterprises', 'apps', 'users', 'search', 'pulls', 'issues'])

/** Where the interface of a GitHub is: REST below `rest`, GraphQL at `graphql`. */
export function githubApi(address: string): { rest: string; graphql: string } {
  const { origin, hostname } = new URL(address)
  if (hostname === GITHUB_HOST || GITHUB_COMPANY_HOST.test(hostname)) return { rest: `https://api.${hostname}`, graphql: `https://api.${hostname}/graphql` }
  return { rest: `${origin}/api/v3`, graphql: `${origin}/api/graphql` }
}

/** `https://github.com/<owner>`, from the owner's name or an address of the owner or of something they have. */
export function githubOwnerAddressOf(text: string): string {
  const refused = (message: string) => new ConnectionProblem('address_invalid', message)
  const given = text.trim()
  if (GITHUB_OWNER.test(given)) return `https://${GITHUB_HOST}/${given}`
  const url = URL.parse(withScheme(given))
  if (!url) throw refused('The address is not a web address.')
  // a name and a password in the address are refused, as for every other kind
  const base = normaliseBaseUrl(url.username || url.password ? url.href : url.origin)
  if ('problem' in base) throw refused(`The address ${base.problem}.`)
  const parts = url.pathname.split('/').filter(Boolean)
  const owner = parts[0]?.toLowerCase() === 'orgs' ? parts[1] : parts[0]
  if (!owner || !GITHUB_OWNER.test(owner) || NO_OWNER.has(owner.toLowerCase())) throw refused('The address names no organisation or account, such as https://github.com/contoso.')
  return `${base.baseUrl}/${owner}`
}

/** The repository's name from what a person gives: the name, `owner/name`, or an address of something in it. */
export function githubRepositoryOf(text: string): string | null {
  const path = /^https?:\/\//i.test(text) ? URL.parse(text)?.pathname : text
  const parts = path?.split('/').filter(Boolean) ?? []
  const name = (parts.length === 1 && path === text ? parts[0] : parts[1])?.replace(/\.git$/i, '')
  return name && GITHUB_REPOSITORY.test(name) ? name : null
}

/** The base address of a GitLab: what comes before a project's path cannot be told, so a person gives it without one. */
export function gitlabAddressOf(text: string): string {
  const refused = (message: string) => new ConnectionProblem('address_invalid', message)
  const url = URL.parse(withScheme(text.trim()))
  if (!url) throw refused('The address is not a web address.')
  url.search = ''
  url.hash = ''
  // GitLab's own cloud is at the top of its host; whatever follows there is a project
  if (url.hostname.toLowerCase() === 'gitlab.com') url.pathname = '/'
  const base = normaliseBaseUrl(url.href)
  if ('problem' in base) throw refused(`The address ${base.problem}.`)
  return storable(base.baseUrl)
}

/** The path of a project from what a person gives: `group/shop`, or an address of something in it. */
export function gitlabProjectOf(text: string): string | null {
  const path = (/^https?:\/\//i.test(text) ? URL.parse(text)?.pathname : text)?.split('/-/')[0]
  const parts = path?.split('/').filter(Boolean).map(decoded) ?? []
  const last = parts.length - 1
  const names = parts.map((p, i) => (i === last ? p.replace(/\.git$/i, '') : p))
  return names.length >= 2 && names.length <= 21 && names.every((p) => /^[\p{L}\p{N}_][\p{L}\p{N}_.-]{0,254}$/u.test(p)) ? names.join('/') : null
}

// ── Linear ───────────────────────────────────────────────────────────────────

export const linearAddressOf = (workspace: string): string | null => (/^[a-z0-9][a-z0-9_-]{0,99}$/i.test(workspace) ? `https://${LINEAR_HOST}/${workspace.toLowerCase()}` : null)

/** The team's key from what a person gives: `ENG`, or an address of the team or of an issue of it. Keys are read in any case. */
export function linearTeamOf(text: string): string | null {
  const url = /^https?:\/\//i.test(text) ? URL.parse(text) : null
  // `linear.app/<workspace>/team/ENG/active`, `linear.app/<workspace>/issue/ENG-12/its-title`
  const [, place, of] = url && url.hostname.toLowerCase() === LINEAR_HOST ? url.pathname.split('/').filter(Boolean).map(decoded) : []
  const key = url ? (place === 'team' ? of : place === 'issue' ? of?.replace(/-\d+$/, '') : undefined) : text.trim()
  return key && /^[\p{L}\p{N}]{1,20}$/u.test(key) ? key.toUpperCase() : null
}

// ── MCP ──────────────────────────────────────────────────────────────────────

/** Names of parameters that carry a secret: an address is shown to every Admin. */
const SECRET_PARAMETER = /(?:^|[_-])(?:api)?(?:key|token|secret|password|sig|signature|auth|code)$/i

/** The whole address of an MCP server. Its path is kept to the letter, and so is what follows it. */
export function mcpAddressOf(text: string): string {
  const refused = (message: string) => new ConnectionProblem('address_invalid', message)
  const url = URL.parse(withScheme(text.trim()))
  if (!url) throw refused('The address is not a web address.')
  const base = normaliseBaseUrl(url.username || url.password ? url.href : url.origin)
  if ('problem' in base) throw refused(`The address ${base.problem}.`)
  if ([...url.searchParams.keys()].some((name) => SECRET_PARAMETER.test(name))) throw refused('The address holds a secret. Give the address without it, and the secret as the token.')
  return storable(`${base.baseUrl}${url.pathname === '/' ? '' : url.pathname}${url.search}`)
}

// ── Atlassian ────────────────────────────────────────────────────────────────

export type AtlassianKind = Extract<KnowledgeConnectionKind, `confluence_${string}` | `jira_${string}`>
export const isAtlassian = (kind: KnowledgeConnectionKind): kind is AtlassianKind => kind.startsWith('confluence_') || kind.startsWith('jira_')
export const isCloud = (kind: KnowledgeConnectionKind): kind is 'confluence_cloud' | 'jira_cloud' => kind === 'confluence_cloud' || kind === 'jira_cloud'
export const productOf = (kind: AtlassianKind): 'Confluence' | 'Jira' => (kind.startsWith('jira_') ? 'Jira' : 'Confluence')

/** The base address our calls start from, or why it is none. */
export function baseAddressOf(kind: AtlassianKind, text: string): string {
  const product = productOf(kind)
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
  const inside = parts.findIndex((p) => INSIDE[product === 'Jira' ? 'jira' : 'confluence'].has(p.toLowerCase()))
  url.pathname = (inside === -1 ? parts : parts.slice(0, inside)).join('/')
  const base = normaliseBaseUrl(url.href)
  if ('problem' in base) throw refused(`The address ${base.problem}.`)
  if (isCloud(kind)) {
    if (!ATLASSIAN_CLOUD_HOST.test(base.host)) throw refused(`The address of a ${product} Cloud site ends in .atlassian.net.`)
    return `https://${base.host}${kind === 'confluence_cloud' ? '/wiki' : ''}`
  }
  if (ATLASSIAN_CLOUD_HOST.test(base.host)) throw refused(`This is the address of a ${product} Cloud site, not of a ${product} of your own.`)
  return storable(base.baseUrl)
}

const PLACE: Readonly<Record<Exclude<KnowledgeConnectionKind, AtlassianKind> | 'Confluence' | 'Jira', { read: (text: string) => string | null; refused: string }>> = {
  sharepoint: { read: siteOf, refused: 'This is not the address of a SharePoint site, such as https://contoso.sharepoint.com/sites/handbook.' },
  google_drive: { read: () => null, refused: 'The shared drives are those that have the service account as a member.' },
  notion: { read: () => null, refused: 'The pages are those that were shared with the connection in Notion.' },
  relay: { read: () => null, refused: "The sources are those that the relay's own file names." },
  figma: { read: () => null, refused: 'The files in Figma are chosen in each project.' },
  slack: { read: () => null, refused: 'The threads are those that people save in Slack.' },
  teams: { read: () => null, refused: 'The threads are those that people save in Teams.' },
  mcp: { read: () => null, refused: 'An MCP server has tools, and no places.' },
  teams_meetings: { read: () => null, refused: 'Each person chooses their own meetings, in a project.' },
  zoom_meetings: { read: () => null, refused: 'Each person chooses their own meetings, in a project.' },
  google_meet: { read: () => null, refused: 'Each person chooses their own meetings, in a project.' },
  azure_devops: { read: azureProjectOf, refused: 'This is not the name of a project in Azure DevOps, such as Shop, or an address in it.' },
  github_issues: { read: githubRepositoryOf, refused: 'This is not the name of a repository in GitHub, such as shop, or an address in it.' },
  linear: { read: linearTeamOf, refused: 'This is not the key of a team in Linear, such as ENG, or an address in it.' },
  gitlab_issues: { read: gitlabProjectOf, refused: 'This is not the path of a project in GitLab, such as contoso/shop, or an address in it.' },
  Confluence: { read: spaceKeyOf, refused: 'This is not the key of a space, such as HANDBOOK.' },
  Jira: { read: projectKeyOf, refused: 'This is not the key of a Jira project, such as SHOP.' },
}

/** The chosen places as they are stored, each once; `place_invalid` names the one that is none. */
export function placesOf(kind: KnowledgeConnectionKind, given: readonly string[]): StoredPlace[] {
  const out = new Map<string, StoredPlace>()
  const place = PLACE[isAtlassian(kind) ? productOf(kind) : kind]
  for (const text of given) {
    const ref = place.read(text)
    if (!ref) throw new ConnectionProblem('place_invalid', place.refused, String(given.indexOf(text)))
    const key = ref.toLowerCase()
    if (!out.has(key)) out.set(key, { ref, id: null, name: null, access: 'unknown', writable: false })
  }
  return [...out.values()]
}

/** Whether a call of the connection may go to `host` (lower case, no port, an IPv6 address without its brackets). */
export function mayCall(kind: KnowledgeConnectionKind, config: Pick<ConnectionConfig, 'address' | 'places'>, host: string): boolean {
  if (kind === 'sharepoint') return host === MICROSOFT_LOGIN_HOST || host === GRAPH_HOST || config.places.some((p) => new URL(p.ref).hostname === host)
  if (kind === 'google_drive') return host === GOOGLE_LOGIN_HOST || host === GOOGLE_API_HOST || host === GOOGLE_ADMIN_HOST
  if (kind === 'notion') return host === NOTION_API_HOST
  // SRC-10: the relay calls, and we nothing
  if (kind === 'relay') return false
  if (kind === 'azure_devops') return host === MICROSOFT_LOGIN_HOST || host === AZURE_DEVOPS_HOST
  if (kind === 'slack') return host === SLACK_API_HOST
  if (kind === 'linear') return host === LINEAR_API_HOST
  if (kind === 'teams') return host === MICROSOFT_LOGIN_HOST || host === GRAPH_HOST || host === BOT_CONNECTOR_HOST
  if (kind === 'teams_meetings') return host === MICROSOFT_LOGIN_HOST || host === GRAPH_HOST
  if (kind === 'zoom_meetings') return ZOOM_HOST.test(host)
  if (kind === 'google_meet') return host === GOOGLE_LOGIN_HOST || host === GOOGLE_API_HOST || host === GOOGLE_MEET_HOST
  if (kind === 'figma') return host === FIGMA_API_HOST || FIGMA_PICTURE_HOST.test(host)
  if (kind === 'github_issues') return host === new URL(githubApi(config.address!).rest).hostname.replace(/^\[|\]$/g, '')
  const own = new URL(config.address!).hostname.replace(/^\[|\]$/g, '')
  return host === own || (isCloud(kind) && (host === ATLASSIAN_API_HOST || (kind === 'confluence_cloud' && host === ATLASSIAN_MEDIA_HOST)))
}
