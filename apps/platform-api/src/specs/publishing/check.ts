/**
 * SRC-17 (#920): what a check of a publishing target does: sign in, find the one place, see that the credential may write
 * there, and that it may write in no other place that it sees.
 *
 * - **Confluence Cloud** says for each space what the account may do in it (`/spaces/{id}/operations`). Anything besides
 *   reading counts, comments too.
 * - **Confluence Data Center** has no such answer. Each space is asked for a page without a title, as the check of a
 *   connection does it (knowledge/connections/check.ts): 400 of an account that may make pages, 403 of any other, and never
 *   a page. Through a relay only the one space that its file names is asked for: the relay refuses every other one, whatever its
 *   token may do.
 * - **SharePoint**: the app's own permissions are in its token. One that writes in every site is refused by its name. With
 *   `Sites.Selected` nobody but the tenant's administrators can list the sites an app was let into, so the ones that the
 *   organisation's connections to the same tenant know are tried (an upload that is asked for and cancelled at once).
 *
 * A credential that sees more spaces than are looked at is refused too: nothing could be said about the rest.
 */
import { PUBLISH_TARGET_RIGHTS, PUBLISHING_LIMITS, type PublishTargetKind, type PublishTargetProblem } from '@nexgile/platform-client'
import type { SafeResponse } from '../../http/safe-fetch.ts'
import { asJson, eachOf, inScope, listOf, objectOf, sitePath, spacesOf, text, writesToSite, writesToSpace } from '../../knowledge/connections/check.ts'
import { isCloud, spaceKeyOf, type ConnectionConfig, type CredentialKind } from '../../knowledge/connections/kinds.ts'
import type { ConnectionSession } from '../../knowledge/connections/session.ts'
import { addressOf, nextV1, nextV2 } from '../../knowledge/connectors/confluence.ts'

export interface SpacePlace {
  kind: 'space'
  id: string
  key: string
  name: string
  url: string
  /** The page that ours are put under; null: at the top of the space. */
  homepage: string | null
}
export interface FolderPlace {
  kind: 'folder'
  siteUrl: string
  driveId: string
  folderId: string
  name: string
  url: string
}
export type TargetPlace = SpacePlace | FolderPlace

/** What `publish_targets.config` holds: everything but the credential. */
export interface TargetConfig extends Pick<ConnectionConfig, 'tenant' | 'clientId' | 'address' | 'cloudId' | 'relay'> {
  /** The key of a Google account signs in nowhere that we publish to. */
  credential: Exclude<CredentialKind, 'key' | 'open' | 'people'>
  place: TargetPlace
}

/** Why a target does not work, or an input was refused. The message is ours, never the document system's. */
export class TargetProblem extends Error {
  override readonly name = 'TargetProblem'
  constructor(
    readonly code: PublishTargetProblem,
    message: string,
    /** Of `writes_elsewhere`: the places, or the app's permissions, by name; of `rights_missing`: the rights. */
    readonly names: readonly string[] = [],
  ) {
    super(message)
  }
}

/** The names that an answer and a sentence hold. */
const NAMES_MAX = 20
const elsewhere = (names: readonly string[]) => {
  const shown = names.slice(0, 5).join(', ')
  return new TargetProblem('writes_elsewhere', `The credential could write in other places too: ${shown}${names.length > 5 ? ` and ${names.length - 5} more` : ''}. It may write in the chosen place only.`, names.slice(0, NAMES_MAX))
}
const readOnly = () => new TargetProblem('place_read_only', 'The credential may read the chosen place, but not write in it.')
const closed = (what: string) => new TargetProblem('places_closed', `The credential does not see ${what}.`)

// ── Confluence ───────────────────────────────────────────────────────────────

const NO_PAGE = '/rest/api/content/1/child/attachment'
/** One small call for each scope of the token: the gateway looks at the scope before anything else. */
const CLOUD_CALLS: Readonly<Record<(typeof PUBLISH_TARGET_RIGHTS.confluence_cloud)[number], (session: ConnectionSession) => Promise<boolean>>> = {
  'read:space:confluence': (s) => inScope(s, '/api/v2/spaces?limit=1'),
  'read:page:confluence': (s) => inScope(s, '/api/v2/pages?limit=1'),
  'write:page:confluence': (s) => inScope(s, '/api/v2/pages', asJson({})),
  // attaching a file needs both, and the answer does not say which one is missing
  'read:content-details:confluence': (s) => inScope(s, NO_PAGE, { method: 'PUT', headers: { 'x-atlassian-token': 'nocheck' } }),
  'write:attachment:confluence': (s) => inScope(s, NO_PAGE, { method: 'PUT', headers: { 'x-atlassian-token': 'nocheck' } }),
}

interface Space {
  id: string
  key: string
  name: string
  url: string | null
  homepage: string | null
}

const idOf = (value: unknown): string | null => (typeof value === 'number' ? String(value) : text(value, 100))

function spaceOf(session: ConnectionSession, s: Record<string, unknown>): Space | null {
  const id = idOf(s.id)
  const key = text(s.key, 255)
  if (!id || !key) return null
  const homepage = isCloud(session.kind) ? idOf(s.homepageId) : idOf(((s.homepage ?? {}) as Record<string, unknown>).id)
  return { id, key, name: text(s.name, 255) ?? key, url: addressOf(session.config.address!, ((s._links ?? {}) as Record<string, unknown>).webui), homepage }
}

/** Every space that the account sees, at most `spacesLookedAt` and one. */
async function spacesSeen(session: ConnectionSession): Promise<Space[]> {
  const cloud = isCloud(session.kind)
  const seen: Space[] = []
  for (let next: string | null = cloud ? '/api/v2/spaces?limit=250' : '/rest/api/space?limit=200&expand=homepage'; next !== null && seen.length <= PUBLISHING_LIMITS.spacesLookedAt; ) {
    const res: SafeResponse = await session.request(next)
    seen.push(...spacesOf(res).flatMap((s) => spaceOf(session, s) ?? []))
    const answer = objectOf(res)!
    next = cloud ? nextV2(answer) : nextV1(answer)
  }
  return seen
}

/** What a person does who only reads a space. */
const READS = new Set(['read', 'use', 'export'])

/** `make`: the account may make pages in the space; `change`: it may do anything besides reading there. */
async function mayIn(session: ConnectionSession, space: Space): Promise<{ make: boolean; change: boolean }> {
  if (!isCloud(session.kind)) {
    const make = await writesToSpace(session, space.key)
    return { make, change: make }
  }
  const res = await session.request(`/api/v2/spaces/${encodeURIComponent(space.id)}/operations`)
  // a space that went away since it was listed
  if (res.status === 404) return { make: false, change: false }
  const answer = res.status === 200 ? objectOf(res) : null
  if (!Array.isArray(answer?.operations)) throw new TargetProblem('unreachable', 'Confluence did not say what the credential may do in its spaces.')
  const operations = listOf(answer.operations)
  return { make: operations.some((o) => o.operation === 'create' && o.targetType === 'page'), change: operations.some((o) => !READS.has(String(o.operation))) }
}

async function checkSpace(session: ConnectionSession, given: string): Promise<SpacePlace> {
  const key = spaceKeyOf(given)
  if (!key) throw new TargetProblem('place_invalid', 'This is not the key of a space, such as HANDBOOK.')
  if (isCloud(session.kind)) {
    await session.signIn()
    const missing = await eachOf(Object.entries(CLOUD_CALLS), async ([right, has]) => ((await has(session)) ? [] : [right]))
    if (missing.flat().length > 0) throw new TargetProblem('rights_missing', `The token lacks a right that is needed: ${missing.flat().join(', ')}.`, missing.flat())
  } else {
    // a Data Center that lets anybody in answers a listing without an account too
    const me = await session.request('/rest/api/user/current')
    const who = me.status === 200 ? objectOf(me) : null
    if (typeof who?.type !== 'string') throw new TargetProblem(me.status === 403 ? 'credential_refused' : 'not_confluence', me.status === 403 ? 'Confluence refused the token.' : 'What answers at this address is not Confluence.')
    if (who.type === 'anonymous') throw new TargetProblem('credential_refused', 'Confluence refused the token.')
  }
  const placeOf = (space: Space): SpacePlace => ({ kind: 'space', id: space.id, key: space.key, name: space.name, url: space.url ?? session.config.address!, homepage: space.homepage })
  if (session.config.relay) {
    const res = await session.request(`/rest/api/space/${encodeURIComponent(key)}?expand=homepage`)
    const only = res.status === 200 ? spaceOf(session, objectOf(res) ?? {}) : null
    if (!only) throw closed('this space')
    if (!(await mayIn(session, only)).make) throw readOnly()
    return placeOf(only)
  }
  const spaces = await spacesSeen(session)
  const ours = spaces.find((s) => s.key === key) ?? spaces.find((s) => s.key.toLowerCase() === key.toLowerCase())
  if (spaces.length > PUBLISHING_LIMITS.spacesLookedAt) {
    throw new TargetProblem('too_many_places', `The credential sees more than ${PUBLISHING_LIMITS.spacesLookedAt} spaces, so we cannot find out whether it could write in one of them. Use an account that sees the chosen space only.`)
  }
  if (!ours) throw closed('this space')
  if (!(await mayIn(session, ours)).make) throw readOnly()
  const others = await eachOf(spaces.filter((s) => s !== ours), async (s) => ((await mayIn(session, s)).change ? [s.name] : []))
  if (others.flat().length > 0) throw elsewhere(others.flat())
  return placeOf(ours)
}

// ── SharePoint ───────────────────────────────────────────────────────────────

/** Permissions with which an app may do in a place only what the place's administrators let it do. */
const SELECTED: ReadonlySet<string> = new Set(['Sites.Selected', 'Lists.SelectedOperations.Selected', 'ListItems.SelectedOperations.Selected', 'Files.SelectedOperations.Selected'])
/** The names of permissions that only read. */
const ONLY_READS = /\.(?:Read|ReadBasic)(?:\.[A-Za-z]+)*$/

/** Sites in sites that are tried for one address. */
const SITE_TRIES = 8

const decoded = (path: string): string => {
  try {
    return decodeURIComponent(path)
  } catch {
    return path
  }
}

/**
 * The path of a folder in its site's host from the address that the browser shows: of the folder itself, or of the list
 * that shows it (`…/Forms/AllItems.aspx?id=/sites/…/Specs`). Null: a sharing link, or an address that names no folder.
 */
export function folderPathOf(address: string): string | null {
  if (!URL.canParse(address)) return null
  const url = new URL(address)
  const path = decoded(url.pathname)
  if (/^\/:[a-z]:\//i.test(path)) return null
  const listed = /\/[^/]+\.aspx$/i.test(path)
  const shown = listed ? (url.searchParams.get('id') ?? url.searchParams.get('RootFolder')) : path
  // the list without a folder shows the library
  const at = shown ?? path.replace(/(?:\/Forms)?\/[^/]+\.aspx$/i, '')
  return at.startsWith('/') && !at.split('/').some((p) => p === '..' || p === '.') ? at.replace(/\/+$/, '') : null
}

/** The addresses that can be the folder's site, the longest first: nothing in an address says where the site ends and its library begins. */
function sitesOf(address: string, path: string): string[] {
  const { hostname } = new URL(address)
  if (!/^[a-z0-9-]+\.sharepoint\.com$/.test(hostname)) return []
  const parts = path.split('/').filter(Boolean)
  const least = ['sites', 'teams', 'personal'].includes(parts[0]?.toLowerCase() ?? '') ? 2 : 0
  const ends = Array.from({ length: Math.max(0, parts.length - least) }, (_, i) => parts.length - 1 - i)
  return ends.map((end) => `https://${hostname}${parts.slice(0, end).map((p) => `/${encodeURIComponent(p)}`).join('')}`)
}

const within = (path: string, folder: string) => path.toLowerCase() === folder.toLowerCase() || path.toLowerCase().startsWith(`${folder.toLowerCase()}/`)

async function checkFolder(session: ConnectionSession, given: string, otherSites: readonly string[]): Promise<FolderPlace> {
  const address = /^[a-z][a-z0-9+.-]*:/i.test(given) ? given : `https://${given}`
  const path = folderPathOf(address)
  const candidates = path ? sitesOf(address, path) : []
  if (!path || candidates.length === 0) throw new TargetProblem('place_invalid', 'This is not the address of a folder in SharePoint. Open the folder in the browser and copy the address from there.')
  await session.signIn()
  const granted = session.granted() ?? []
  const wide = granted.filter((right) => !SELECTED.has(right) && !ONLY_READS.test(right))
  if (wide.length > 0) throw elsewhere(wide)
  if (!granted.some((right) => SELECTED.has(right))) throw new TargetProblem('rights_missing', `The app lacks a permission that is needed: ${PUBLISH_TARGET_RIGHTS.sharepoint.join(', ')}.`, PUBLISH_TARGET_RIGHTS.sharepoint)

  const siteIdOf = async (ref: string) => {
    const res = await session.request(`${sitePath(ref)}?$select=id`)
    return res.status === 200 ? text(objectOf(res)?.id, 200) : null
  }
  let site: { ref: string; id: string } | null = null
  for (const ref of candidates.slice(-SITE_TRIES)) {
    const id = await siteIdOf(ref)
    if (id) site = { ref, id }
    if (site) break
  }
  if (!site) throw closed('this site')
  const siteId = site.id
  const drives = await session.request(`/sites/${encodeURIComponent(siteId)}/drives?$select=id,name,webUrl`)
  const library = listOf(drives.status === 200 ? objectOf(drives)?.value : [])
    .flatMap((d) => {
      const id = text(d.id, 300)
      const url = text(d.webUrl, 2000)
      return id && url && URL.canParse(url) ? [{ id, path: decoded(new URL(url).pathname).replace(/\/+$/, '') }] : []
    })
    .filter((d) => within(path, d.path))
    // a library can be below another one's address
    .sort((a, b) => b.path.length - a.path.length)[0]
  if (!library) throw closed('a library at this address')
  const inside = path.slice(library.path.length).split('/').filter(Boolean).map(encodeURIComponent).join('/')
  const drive = `/drives/${encodeURIComponent(library.id)}`
  const res = await session.request(`${drive}/root${inside ? `:/${inside}` : ''}?$select=id,name,webUrl,folder,root`)
  const folder = res.status === 200 ? objectOf(res) : null
  const folderId = text(folder?.id, 300)
  if (!folder || !folderId || (folder.folder === undefined && folder.root === undefined)) throw closed('this folder')
  if (!(await writesToFolder(session, `${drive}/items/${encodeURIComponent(folderId)}`))) throw readOnly()

  const others = await eachOf(otherSites.filter((s) => s.toLowerCase() !== site.ref.toLowerCase()), async (ref) => {
    const id = await siteIdOf(ref)
    return id && id !== siteId && (await writesToSite(session, id)) ? [ref] : []
  })
  if (others.flat().length > 0) throw elsewhere(others.flat())
  const name = decoded(path).split('/').filter(Boolean).at(-1) ?? 'SharePoint'
  return { kind: 'folder', siteUrl: site.ref, driveId: library.id, folderId, name, url: text(folder.webUrl, 2000) ?? given }
}

/** Asks for an upload, which SharePoint refuses with 403 where the app only reads, and cancels it before a byte is sent. */
async function writesToFolder(session: ConnectionSession, folder: string): Promise<boolean> {
  const res = await session.request(`${folder}:/nexgile-check-${crypto.randomUUID()}.txt:/createUploadSession`, asJson({}))
  if (res.status !== 200) return false
  const upload = objectOf(res)?.uploadUrl
  if (typeof upload === 'string') await session.request(upload, { method: 'DELETE', unsigned: true }).catch(() => undefined)
  return true
}

/** Finds the place and looks at what the credential may do; throws a `TargetProblem`, or the session's `ConnectionProblem`. */
export function checkTarget(session: ConnectionSession & { kind: PublishTargetKind }, given: string, otherSites: readonly string[]): Promise<TargetPlace> {
  return session.kind === 'sharepoint' ? checkFolder(session, given, otherSites) : checkSpace(session, given)
}
