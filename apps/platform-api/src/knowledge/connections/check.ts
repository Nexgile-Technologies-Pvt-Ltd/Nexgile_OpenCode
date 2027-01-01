/**
 * SRC-2 (#893): what a check of a connection does: sign in, then read each chosen place, with one item in it, and find
 * out what is missing and what is too much.
 *
 * - A sign-in that fails, a host that cannot be reached or a wait that is asked for ends the check with that problem.
 * - A place the app or the account may not read is no error of the check: its `access` is `none`, and the person sees
 *   which one. When not one of the chosen places can be read, the connection reads nothing: `places_closed`.
 * - A document system answers the same for a place that does not exist and for one it hides from us (404), and SharePoint
 *   403 for a site without the app's role: both are `none`.
 * - Google Drive has no list of chosen places: the shared drives that have the service account as a member are its places, and
 *   an account that is in none reads nothing.
 * - Notion neither: the pages and databases that were shared with the connection are its places, as far as the search leads
 *   to them. A token of a person is refused, because it reads whatever that person may.
 * - **Missing and too much, by name.** Microsoft's token lists the app's permissions, which are compared with
 *   `KNOWLEDGE_CONNECTION_RIGHTS`. Atlassian's tokens do not tell, so each scope is tried with one small call.
 * - **A write that must fail** shows an app or account that could do more than read, also through a role on one place:
 *   SharePoint is asked for an upload to a file, which it refuses with 403 when the app only reads; one it allows is
 *   cancelled at once, before a byte is sent. Confluence is asked for a page without a title, which it never makes: it
 *   refuses the scope or the account first (401, 403), and the missing title only of one that may write (400). Jira Cloud
 *   is asked for a ticket without a project in the same way; Jira Data Center tells what the account may do.
 *   Google Drive tells what the account may do in each drive: our sign-in can only read, but the key could be used for more.
 *   Azure DevOps is asked to look at a work item that it is told not to save. GitHub is asked for an issue without a title, and
 *   GitLab names the scopes of the token. Linear is asked for an issue in a team that does not exist, and looks at the scope first;
 *   an app of Linear asks for the right to read only when it signs in.
 *   Figma is asked for a comment without words in a file that does not exist: it looks at the scope first. Notion is asked
 *   for a page in a page that does not exist, and for a change of that one. Slack names the token's rights with each answer.
 *   Of an app in Teams each right that its token names is too much: those that are needed are given in each team.
 * - **Who may open files** (SRC-6.3): each place is asked for its permissions once, and what is missing for them is named apart
 *   (`missingReaderRights`, `readers` of a place). The connection works without them, so none of it is a problem or too much.
 *   Of Google Drive, whether the account is told who is in a group is tried with the first groups of its drives. Where no drive has
 *   a group, nothing can be said, and nothing is.
 */
import { isTrackerKind, KNOWLEDGE_COMPANY_RIGHTS, KNOWLEDGE_CONNECTION_LIMITS, KNOWLEDGE_CONNECTION_RIGHTS, KNOWLEDGE_READER_RIGHTS, type KnowledgeConnectionPlace, type KnowledgeConnectionProblem } from '@nexgile/platform-client'
import type { SafeResponse } from '../../http/safe-fetch.ts'
import { projectNamed, projectsOf } from '../../trackers/azure/client.ts'
import { AZURE_WRITER_SCOPE, azureWriter } from '../../trackers/azure/writer.ts'
import { githubClient, repositoriesOf, repositoryNamed } from '../../trackers/github/client.ts'
import { GITHUB_WRITER_PERMISSION, githubWriter } from '../../trackers/github/writer.ts'
import { gitlabClient, projectNamed as gitlabProjectNamed, projectsOf as gitlabProjectsOf } from '../../trackers/gitlab/client.ts'
import { linearClient, teamsOf, workspaceOf } from '../../trackers/linear/client.ts'
import { LINEAR_WRITER_SCOPE, mayWrite } from '../../trackers/linear/writer.ts'
import { TrackerError } from '../../trackers/errors.ts'
import { type FoundTool, toolsOf } from '../systems/client.ts'
import { PAGE_STATE } from '../connectors/confluence-reader.ts'
import { DRIVE_FIELDS, driveOf, membersAddress, permissionsAddress } from './google-drives.ts'
import { ATLASSIAN_API_HOST, ConnectionProblem, findsPlaces, linearAddressOf, SLACK_WORKSPACE_ADDRESS, type StoredPlace } from './kinds.ts'
import { answerOf, notionPost, sharedPlaces } from './notion-pages.ts'
import { isGoogleApiOff, type ConnectionSession, type SessionRequest } from './session.ts'

/** Places read at the same time. */
const AT_ONCE = 4
/** Spaces named in one request. */
const SPACES_PER_CALL = 25

export interface CheckResult {
  places: StoredPlace[]
  /** Null: the connection works for at least one of its places, or has none yet. */
  problem: KnowledgeConnectionProblem | null
  /** Of `KNOWLEDGE_CONNECTION_RIGHTS`, and besides them; a place that could be written to says so itself (`writable`). */
  missingRights: string[]
  excessRights: string[]
  /** SRC-9, Jira Data Center, a token of Azure DevOps and a key of Linear: the address of the account, which may be a person's here. Not stored. */
  accountAddress?: string
  /** SRC-6.3: of `KNOWLEDGE_READER_RIGHTS`; absent for a kind without copies of files. */
  missingReaderRights?: string[]
  /** REG-3, Confluence Cloud: `ConnectionConfig.readsStates`. */
  readsStates?: boolean
  /** DSI-5, Figma: `ConnectionConfig.makesWebhooks`. */
  makesWebhooks?: boolean
  /** An MCP server: what it can do. */
  tools?: FoundTool[]
}
type Found = Omit<CheckResult, 'problem'>

/** An answer's text, cleaned; null when there is none. SRC-17 checks where it may publish with these too (specs/publishing/check.ts). */
export const text = (value: unknown, max: number): string | null => (typeof value === 'string' && value.trim() ? value.replace(/\p{Cc}/gu, ' ').trim().slice(0, max) : null)

export function objectOf(res: SafeResponse): Record<string, unknown> | null {
  try {
    const value = res.json()
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}
export const listOf = (value: unknown): Array<Record<string, unknown>> => (Array.isArray(value) ? value.filter((v) => v && typeof v === 'object') : [])

export async function eachOf<T, R>(items: readonly T[], run: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(AT_ONCE, items.length) }, async () => {
      while (next < items.length) {
        const i = next++
        out[i] = await run(items[i]!)
      }
    }),
  )
  return out
}

const closed = ({ readers: _, ...place }: StoredPlace): StoredPlace => ({ ...place, access: 'none', writable: false })
type Readers = Pick<KnowledgeConnectionPlace, 'readers'>
export const asJson = (body: object) => ({ method: 'POST' as const, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

// ── SharePoint ───────────────────────────────────────────────────────────────

/** `GET /sites/{host}:/{path}`, the documented way to a site by its address. */
export function sitePath(ref: string): string {
  const url = new URL(ref)
  return url.pathname === '/' ? `/sites/${url.hostname}` : `/sites/${url.hostname}:${url.pathname}`
}

async function readSite(session: ConnectionSession, place: StoredPlace): Promise<StoredPlace> {
  const res = await session.request(`${sitePath(place.ref)}?$select=id,displayName,name,webUrl`)
  const site = res.status === 200 ? objectOf(res) : null
  const id = text(site?.id, 200)
  if (!site || !id) return closed(place)
  const found = { ...place, id, name: text(site.displayName, 255) ?? text(site.name, 255) }
  // one item of its first library; a site without one is read all the same
  const item = await session.request(`/sites/${encodeURIComponent(id)}/drive/root/children?$top=1&$select=id`)
  return item.status === 200 || item.status === 404 ? { ...found, access: 'read', writable: await writesToSite(session, id), ...(await readersOfSite(session, id, place.ref)) } : closed(found)
}

export async function writesToSite(session: ConnectionSession, siteId: string): Promise<boolean> {
  const res = await session.request(`/sites/${encodeURIComponent(siteId)}/drive/root:/nexgile-check-${crypto.randomUUID()}.txt:/createUploadSession`, asJson({}))
  if (res.status !== 200) return false
  const upload = objectOf(res)?.uploadUrl
  // one that is not cancelled ends by itself after some days; its address takes no token
  if (typeof upload === 'string') await session.request(upload, { method: 'DELETE', unsigned: true }).catch(() => undefined)
  return true
}

/** Whether we are told who may open the library: an app that is no owner gets a list without one. */
async function readersOfSite(session: ConnectionSession, siteId: string, address: string): Promise<Readers> {
  const res = await session.request(`/sites/${encodeURIComponent(siteId)}/drive/root/permissions`)
  if (res.status === 404) return {}
  const permissions = res.status === 200 ? listOf(objectOf(res)?.value) : []
  if (!permissions.some((p) => Array.isArray(p.roles) && p.roles.includes('owner'))) return { readers: 'none' }
  const group = permissions.map((p) => text((p.grantedToV2 as { siteGroup?: { id?: unknown } } | undefined)?.siteGroup?.id, 20)).find((id) => id && /^\d{1,10}$/.test(id))
  if (!group) return { readers: 'all' }
  if (session.config.credential !== 'certificate') return { readers: 'people' }
  const members = await ifAllowed(session, `${address}/_api/web/sitegroups/getbyid(${group})/users`, { signedFor: 'site', headers: { accept: 'application/json;odata=nometadata' } })
  return { readers: members?.status === 200 ? 'all' : 'people' }
}

/** Stronger permissions of Microsoft Graph that hold a weaker one. */
const HOLDS: Readonly<Record<string, readonly string[]>> = {
  'GroupMember.ReadBasic.All': ['GroupMember.Read.All', 'Group.Read.All', 'Directory.Read.All'],
  'User.ReadBasic.All': ['User.Read.All', 'Directory.Read.All'],
}

async function checkSharePoint(session: ConnectionSession): Promise<Found> {
  await session.signIn()
  const needed: readonly string[] = KNOWLEDGE_CONNECTION_RIGHTS.sharepoint
  const forReaders: readonly string[] = KNOWLEDGE_READER_RIGHTS.sharepoint
  const asked: readonly string[] = [...needed, ...forReaders, ...KNOWLEDGE_COMPANY_RIGHTS.sharepoint]
  const granted = session.granted()
  return {
    // an app without any permission opens no site: nothing to ask for
    places: granted?.length === 0 ? session.config.places.map(closed) : await eachOf(session.config.places, (place) => readSite(session, place)),
    missingRights: granted ? needed.filter((right) => !granted.includes(right)) : [],
    excessRights: granted ? granted.filter((right) => !asked.includes(right)) : [],
    ...(granted ? { missingReaderRights: forReaders.filter((right) => ![right, ...(HOLDS[right] ?? [])].some((r) => granted.includes(r))) } : {}),
  }
}

// ── Google Drive ─────────────────────────────────────────────────────────────

/** The first drives by their names; the dialog that chooses one reads them all (`connectors/google-drive.ts`). */
async function checkGoogleDrive(session: ConnectionSession): Promise<Found> {
  await session.signIn()
  const res = await session.request(`/drives?pageSize=${KNOWLEDGE_CONNECTION_LIMITS.places}&fields=${encodeURIComponent(`drives(${DRIVE_FIELDS})`)}`)
  const answer = res.status === 200 ? objectOf(res) : null
  if (!answer) throw new ConnectionProblem('unreachable', 'Google Drive did not answer as expected.')
  const drives = listOf(answer.drives).flatMap((drive) => driveOf(drive) ?? [])
  return { ...(await readersOfDrives(session, drives.slice(0, KNOWLEDGE_CONNECTION_LIMITS.places))), missingRights: [], excessRights: [] }
}

/** Groups of one drive that are tried: Google tells nobody who is in one of another company. */
const GROUPS_TRIED = 3

/** Whether we are told who may open the files of each drive, and who is in the groups among them. */
async function readersOfDrives(session: ConnectionSession, drives: readonly StoredPlace[]): Promise<Required<Pick<Found, 'places' | 'missingReaderRights'>>> {
  const tried = new Map<string, Promise<true | (typeof KNOWLEDGE_READER_RIGHTS.google_drive)[number]>>()
  const tells = (group: string) => {
    const asked = tried.get(group) ?? ifAllowed(session, membersAddress(group, 1), { signedFor: 'members' }).then((res) => res?.status === 200 || (res && isGoogleApiOff(res) ? 'Admin SDK API' : 'Groups Reader'))
    tried.set(group, asked)
    return asked
  }
  const places = await eachOf(drives, async (drive): Promise<StoredPlace> => {
    if (drive.access !== 'read' || !drive.id) return drive
    const res = await session.request(permissionsAddress(drive.id, 'type,emailAddress,deleted'))
    if (res.status !== 200) return { ...drive, readers: 'none' }
    const groups = listOf(objectOf(res)?.permissions).flatMap((p) => (p.type === 'group' && p.deleted !== true ? (text(p.emailAddress, 320) ?? []) : [])).slice(0, GROUPS_TRIED)
    const told = await Promise.all(groups.map(tells))
    return { ...drive, readers: groups.length === 0 || told.includes(true) ? 'all' : 'people' }
  })
  const answers = await Promise.all(tried.values())
  const missing = answers.filter((a) => a !== true)
  return { places, missingReaderRights: missing.length === answers.length ? missing.slice(0, 1) : [] }
}

/** Of these drives, the ones the session does not open. */
export async function closedDrivesOf<T extends { id: string }>(session: ConnectionSession, drives: readonly T[]): Promise<T[]> {
  const open = await eachOf(drives, async ({ id }) => {
    const res = await session.request(`/drives/${encodeURIComponent(id)}?fields=${encodeURIComponent(DRIVE_FIELDS)}`)
    return res.status === 200 && driveOf(objectOf(res) ?? {})?.access === 'read'
  })
  return drives.filter((_, i) => !open[i])
}

// ── Confluence ───────────────────────────────────────────────────────────────

/** The answer of a listing, or the problem: another program answers at the address, or the account may not list spaces at all. */
export function spacesOf(res: SafeResponse): Array<Record<string, unknown>> {
  if (res.status === 403) throw new ConnectionProblem('rights_missing', 'The account may not read spaces.')
  const answer = res.status === 200 ? objectOf(res) : null
  if (!answer || !Array.isArray(answer.results)) throw new ConnectionProblem('not_confluence', 'What answers at this address is not Confluence.')
  return listOf(answer.results)
}

/**
 * One small call for each scope of the token; a right that is added without one does not compile. The gateway looks at the
 * scope before anything else, so it does not matter whether the folder is there.
 */
const CLOUD_CALLS: Readonly<Record<(typeof KNOWLEDGE_CONNECTION_RIGHTS.confluence_cloud)[number], string>> = {
  'read:space:confluence': '/api/v2/spaces?limit=1',
  'read:page:confluence': '/api/v2/pages?limit=1',
  'read:folder:confluence': '/api/v2/folders/1',
  'read:label:confluence': '/api/v2/labels?limit=1',
  'read:attachment:confluence': '/api/v2/attachments?limit=1',
}

/** The same for those that tell who may open a page. */
const CLOUD_READER_CALLS: Readonly<Record<(typeof KNOWLEDGE_READER_RIGHTS.confluence_cloud)[number], [string, SessionRequest?]>> = {
  'read:space.permission:confluence': ['/api/v2/spaces/1/role-assignments?limit=1'],
  'read:group:confluence': ['/rest/api/group?limit=1'],
  'read:user:confluence': ['/api/v2/users-bulk', asJson({ accountIds: [] })],
}

/** What a key of the organisation needs, when there is one. */
const ORGANISATION_KEY_RIGHT = 'read:directories:admin'

/** The answer; null when the credential has not the right to ask. */
async function ifAllowed(session: ConnectionSession, path: string, init?: SessionRequest): Promise<SafeResponse | null> {
  try {
    return await session.request(path, init)
  } catch (err) {
    if (err instanceof ConnectionProblem && err.code === 'rights_missing') return null
    throw err
  }
}
export const inScope = async (session: ConnectionSession, path: string, init?: SessionRequest): Promise<boolean> => (await ifAllowed(session, path, init)) !== null

async function cloudRights(session: ConnectionSession): Promise<Pick<Found, 'missingRights' | 'excessRights' | 'missingReaderRights' | 'readsStates'>> {
  const missingRights = await eachOf(Object.entries(CLOUD_CALLS), async ([right, path]) => ((await inScope(session, path)) ? [] : [right]))
  const missingReaderRights = await eachOf(Object.entries(CLOUD_READER_CALLS), async ([right, [path, init]]) => ((await inScope(session, path, init)) ? [] : [right]))
  if (session.organisationKey && (await ifAllowed(session, `https://${ATLASSIAN_API_HOST}/admin/v1/orgs`, { signedFor: 'organisation' }))?.status !== 200) missingReaderRights.push([ORGANISATION_KEY_RIGHT])
  return { missingRights: missingRights.flat(), missingReaderRights: missingReaderRights.flat(), excessRights: (await inScope(session, '/api/v2/pages', asJson({}))) ? ['write:page:confluence'] : [], readsStates: await inScope(session, PAGE_STATE('1')) }
}

/** Data Center: whether the account may make pages in the space. */
export async function writesToSpace(session: ConnectionSession, key: string): Promise<boolean> {
  const res = await session.request('/rest/api/content', asJson({ type: 'page', space: { key } }))
  return res.status === 400 || res.status === 200
}

/** Whether we are told who sees the space, which a Data Center says to its administrators only. */
async function readersOfSpace(session: ConnectionSession, space: { id: string; key: string }): Promise<Readers> {
  const res = await ifAllowed(session, session.kind === 'confluence_cloud' ? `/api/v2/spaces/${encodeURIComponent(space.id)}/permissions?limit=1` : `/rest/api/space/${encodeURIComponent(space.key)}/permissions`)
  return { readers: res?.status === 200 ? 'all' : 'none' }
}

async function checkConfluence(session: ConnectionSession): Promise<Found> {
  const { places } = session.config
  const cloud = session.kind === 'confluence_cloud'
  let rights: Omit<Found, 'places'> = { missingRights: [], excessRights: [], missingReaderRights: [] }
  if (cloud) {
    await session.signIn()
    rights = await cloudRights(session)
    // the spaces cannot be looked at without these two: nothing is said about them
    if (rights.missingRights.some((right) => right === 'read:space:confluence' || right === 'read:page:confluence')) return { places, ...rights }
  } else {
    // a Data Center that lets anybody in answers a listing without an account too: ask who we are first
    const me = await session.request('/rest/api/user/current')
    const who = me.status === 200 ? objectOf(me) : null
    if (!who || typeof who.type !== 'string') throw new ConnectionProblem(me.status === 403 ? 'credential_refused' : 'not_confluence', me.status === 403 ? 'Confluence refused the token.' : 'What answers at this address is not Confluence.')
    if (who.type === 'anonymous') throw new ConnectionProblem('credential_refused', 'Confluence refused the token.')
    // the list our copies are made from came with version 7.18; before that, `scan` was read as the id of a page
    if ([400, 404].includes((await session.request('/rest/api/content/scan?type=page&limit=1')).status)) throw new ConnectionProblem('version_too_old', 'This Confluence is older than version 7.18.')
  }
  // people write a key in small letters; the document system may not read `shop` as `SHOP`, so both are asked for
  const found = new Map<string, { id: string; name: string | null; key: string }>()
  // without a place, one listing still shows that the token works
  for (let i = 0; i === 0 || i < places.length; i += SPACES_PER_CALL) {
    const keys = [...new Set(places.slice(i, i + SPACES_PER_CALL).flatMap((p) => (p.ref.startsWith('~') ? [p.ref] : [p.ref, p.ref.toUpperCase()])))].map(encodeURIComponent)
    const path = cloud
      ? `/api/v2/spaces?limit=${keys.length || 1}${keys.length ? `&keys=${keys.join(',')}` : ''}`
      : `/rest/api/space?limit=${keys.length || 1}${keys.map((k) => `&spaceKey=${k}`).join('')}`
    for (const space of spacesOf(await session.request(path))) {
      const key = text(space.key, 255)
      const id = typeof space.id === 'number' ? String(space.id) : text(space.id, 100)
      if (!key || !id) continue
      const known = { id, name: text(space.name, 255), key }
      found.set(key, known)
      if (!found.has(key.toLowerCase())) found.set(key.toLowerCase(), known)
    }
  }
  const read = await eachOf(places, async (place) => {
    const space = found.get(place.ref) ?? found.get(place.ref.toLowerCase())
    if (!space) return closed(place)
    const known = { ...place, ref: space.key, id: space.id, name: space.name }
    const pages = await session.request(cloud ? `/api/v2/spaces/${encodeURIComponent(space.id)}/pages?limit=1` : `/rest/api/content?type=page&limit=1&spaceKey=${encodeURIComponent(space.key)}`)
    return pages.status === 200 ? { ...known, access: 'read' as const, writable: !cloud && (await writesToSpace(session, space.key)), ...(await readersOfSpace(session, space)) } : closed(known)
  })
  return { places: read, ...rights }
}

// ── Jira ─────────────────────────────────────────────────────────────────────

const JIRA_SCOPE_CALLS: Readonly<Record<(typeof KNOWLEDGE_CONNECTION_RIGHTS.jira_cloud)[number], string>> = {
  'read:jira-work': '/rest/api/3/project/search?maxResults=1',
  'read:jira-user': '/rest/api/3/myself',
}
/** The permissions of a project with which an account changes something in it, by the names that Jira's permission schemes show. */
const JIRA_WRITES = {
  CREATE_ISSUES: 'Create Issues',
  EDIT_ISSUES: 'Edit Issues',
  TRANSITION_ISSUES: 'Transition Issues',
  ADD_COMMENTS: 'Add Comments',
  DELETE_ISSUES: 'Delete Issues',
  ADMINISTER_PROJECTS: 'Administer Projects',
} as const

/** Which of them the account of a Data Center has in the project of this key; without a key, in any project that it sees. */
async function jiraWrites(session: ConnectionSession, projectKey?: string): Promise<string[]> {
  const may = await session.request(`/rest/api/2/mypermissions${projectKey === undefined ? '' : `?projectKey=${encodeURIComponent(projectKey)}`}`)
  const permissions = (may.status === 200 ? objectOf(may)?.permissions : null) as Record<string, { havePermission?: unknown }> | null | undefined
  return Object.entries(JIRA_WRITES).flatMap(([key, name]) => (permissions?.[key]?.havePermission === true ? [name] : []))
}

/** What the account of a relay may do is not asked: the relay's file says what of it is used. */
async function checkJira(session: ConnectionSession): Promise<Found> {
  const { places } = session.config
  const cloud = session.kind === 'jira_cloud'
  const base = `/rest/api/${cloud ? 3 : 2}`
  let rights: Pick<Found, 'missingRights' | 'excessRights'> = { missingRights: [], excessRights: [] }
  if (cloud) {
    await session.signIn()
    const missing = await eachOf(Object.entries(JIRA_SCOPE_CALLS), async ([right, path]) => ((await inScope(session, path)) ? [] : [right]))
    rights = { missingRights: missing.flat(), excessRights: (await inScope(session, `${base}/issue`, asJson({ fields: {} }))) ? ['write:jira-work'] : [] }
    if (rights.missingRights.includes('read:jira-work')) return { places, ...rights }
  }
  // a Data Center that lets anybody in answers a listing without an account too: ask who we are
  const me = rights.missingRights.length === 0 ? await session.request(`${base}/myself`) : null
  if (me && typeof (me.status === 200 ? objectOf(me) : null)?.displayName !== 'string') throw new ConnectionProblem(me.status === 403 ? 'credential_refused' : 'not_jira', me.status === 403 ? 'Jira refused the token.' : 'What answers at this address is not Jira.')
  if (places.length === 0) {
    const all = await session.request(cloud ? `${base}/project/search?maxResults=1` : `${base}/project`)
    const some = all.status === 200 && listOf(cloud ? objectOf(all)?.values : all.json()).length > 0
    if (!some && rights.missingRights.length === 0) throw new ConnectionProblem('places_closed', 'The account sees no project of this Jira.')
    // no project is named that could say it of itself, so the rights of the whole account are told
    if (!cloud && !session.config.relay) rights = { ...rights, excessRights: await jiraWrites(session) }
  }
  const read = await eachOf(places, async (place) => {
    const res = await session.request(`${base}/project/${encodeURIComponent(place.ref)}`)
    const project = res.status === 200 ? objectOf(res) : null
    const id = text(project?.id, 100)
    const key = text(project?.key, 255)
    if (!id || !key) return closed(place)
    return { ...place, ref: key, id, name: text(project?.name, 255), access: 'read' as const, writable: !cloud && !session.config.relay && (await jiraWrites(session, key)).length > 0 }
  })
  const address = cloud || me?.status !== 200 ? null : text(objectOf(me)?.emailAddress, 320)
  return { places: read, ...rights, ...(address ? { accountAddress: address } : {}) }
}

// ── Notion ───────────────────────────────────────────────────────────────────

/** What a connection of Notion may be able to do besides reading, by the names of its capabilities in the Developer portal. */
async function notionWrites(session: ConnectionSession): Promise<string[]> {
  // a page that nobody has: a connection with the capability hears that it is not there (404)
  const nobody = crypto.randomUUID()
  const page = notionPost({ parent: { type: 'page_id', page_id: nobody }, properties: { title: { title: [{ type: 'text', text: { content: 'Nexgile check' } }] } } })
  const tried = await Promise.all([inScope(session, '/v1/pages', page), inScope(session, `/v1/pages/${nobody}`, { ...notionPost({ properties: {} }), method: 'PATCH' })])
  return ['Insert content', 'Update content'].filter((_, i) => tried[i])
}

async function checkNotion(session: ConnectionSession): Promise<Found> {
  const missing = { places: session.config.places, missingRights: [...KNOWLEDGE_CONNECTION_RIGHTS.notion], excessRights: [] }
  // refused only when the connection may neither read nor write
  if (!(await inScope(session, '/v1/users/me'))) return missing
  const me = objectOf(await session.request('/v1/users/me'))
  const bot = me?.bot as { owner?: { type?: unknown } } | undefined
  if (me?.object !== 'user' || !bot) throw new ConnectionProblem('unreachable', 'Notion did not answer as expected.')
  if (bot.owner?.type !== 'workspace') throw new ConnectionProblem('personal_token', 'This is the token of a person. The token of an internal connection of the workspace is needed.')
  const excessRights = await notionWrites(session)
  if (!(await inScope(session, '/v1/search', notionPost({ page_size: 1 })))) return { ...missing, excessRights }
  const { places } = await sharedPlaces(async (path, init) => {
    const answer = answerOf(await session.request(path, init))
    if (answer === undefined) throw new ConnectionProblem('unreachable', 'Notion did not answer as expected.')
    return answer
  })
  return { places: places.slice(0, KNOWLEDGE_CONNECTION_LIMITS.places).map((p) => ({ ref: p.url ?? p.id, id: `${p.kind}/${p.id}`, name: text(p.title, 255), access: 'read', writable: false })), missingRights: [], excessRights }
}

// ── Azure DevOps ─────────────────────────────────────────────────────────────

/** One small call of the organisation for each right of a token. */
const AZURE_SCOPE_CALLS: Readonly<Record<(typeof KNOWLEDGE_CONNECTION_RIGHTS.azure_devops)[number], string>> = {
  'vso.project': '/_apis/projects?$top=1&api-version=7.1',
  'vso.work': '/_apis/wit/workitemrelationtypes?api-version=7.1',
}

/** Azure DevOps refuses a token that lacks a scope with the words for one that is not good (401): it is good when one of its calls worked. */
async function answers(session: ConnectionSession, path: string): Promise<boolean> {
  try {
    const { status } = await session.request(path)
    if (status === 404) throw new ConnectionProblem('address_unknown', 'Azure DevOps has no organisation with this name.')
    if (status === 403) throw new ConnectionProblem('credential_refused', 'The account is no user of this organisation in Azure DevOps.')
    return status === 200
  } catch (err) {
    if (err instanceof ConnectionProblem && err.code === 'credential_refused' && session.config.credential === 'token') return false
    throw err
  }
}

/** The address that the account of a token signs in with; null when it is not said, for nothing else depends on it. */
async function accountAddress(session: ConnectionSession): Promise<string | null> {
  try {
    const res = await session.request('/_apis/connectionData?connectOptions=none&api-version=7.1-preview.1')
    const user = res.status === 200 ? objectOf(res)?.authenticatedUser : null
    const account = (user as { properties?: { Account?: { $value?: unknown } } } | null | undefined)?.properties?.Account
    return text(account?.$value, 320)
  } catch (err) {
    if (err instanceof ConnectionProblem) return null
    throw err
  }
}

/** An app has no scopes: what it may do is its access in each project. A token has both, and the scope says it for every project. */
async function checkAzureDevOps(session: ConnectionSession): Promise<Found> {
  await session.signIn()
  const { places, credential } = session.config
  const token = credential === 'token'
  const missingRights = (await eachOf(Object.entries(AZURE_SCOPE_CALLS), async ([right, path]) => ((await answers(session, path)) ? [] : [right]))).flat()
  if (missingRights.length === Object.keys(AZURE_SCOPE_CALLS).length) throw new ConnectionProblem('credential_refused', 'Azure DevOps refused the token.')
  if (missingRights.length > 0) return { places, missingRights, excessRights: [] }
  const writer = azureWriter(session)
  const all = places.length === 0 ? await projectsOf(session) : []
  if (places.length === 0 && all.length === 0) throw new ConnectionProblem('places_closed', 'The account sees no project of this organisation.')
  let writes = false
  const read = await eachOf(places, async (place) => {
    const project = await projectNamed(session, place.ref)
    if (!project) return closed(place)
    const types = await session.request(`/${encodeURIComponent(project.externalId)}/_apis/wit/workitemtypes?api-version=7.1`)
    const found = { ...place, ref: project.name, id: project.externalId, name: project.name }
    if (types.status !== 200) return closed(found)
    const missing = await writer.missing(project.externalId)
    if (!missing.includes(AZURE_WRITER_SCOPE)) writes = true
    return { ...found, access: 'read' as const, writable: !token && missing.length === 0 }
  })
  if (token && all[0]) writes = !(await writer.missing(all[0].externalId)).includes(AZURE_WRITER_SCOPE)
  const address = token ? await accountAddress(session) : null
  return { places: read, missingRights, excessRights: token && writes ? [AZURE_WRITER_SCOPE] : [], ...(address ? { accountAddress: address } : {}) }
}

// ── GitHub Issues and GitLab Issues ──────────────────────────────────────────

/** Whether the account may read the issues of a project: they are counted. */
async function readsIssues(count: Promise<number | null>): Promise<boolean> {
  try {
    await count
    return true
  } catch (err) {
    if (err instanceof TrackerError || (err instanceof ConnectionProblem && err.code === 'places_closed')) return false
    throw err
  }
}

/** The address of the account; null when it is not said, for nothing else depends on it. */
async function emailOf(session: ConnectionSession, path: string): Promise<string | null> {
  try {
    const res = await session.request(path)
    const user = res.status === 200 ? objectOf(res) : null
    return user && user.bot !== true ? text(user.email, 320) : null
  } catch (err) {
    if (err instanceof ConnectionProblem) return null
    throw err
  }
}

/**
 * A fine-grained token has one list of rights for all its repositories, and does not tell it: each repository's issues are
 * counted, and one is asked for a new issue without a title. A token of the older kind names its scopes with each answer;
 * none of them only reads issues, so each is more than is needed.
 */
async function checkGitHub(session: ConnectionSession): Promise<Found> {
  const [client, { places }] = [githubClient(session), session.config]
  const owner = await repositoriesOf(session)
  if (!owner) throw new ConnectionProblem('address_unknown', 'GitHub has no organisation or account with this name.')
  if (places.length === 0 && owner.repositories.length === 0) throw new ConnectionProblem('places_closed', 'The account sees no repository with issues of this owner.')
  let hidden = false
  const read = await eachOf(places, async (place) => {
    const repository = await repositoryNamed(session, place.ref)
    if (!repository) return closed(place)
    const found = { ...place, ref: repository.key, id: repository.externalId, name: repository.name }
    if (await readsIssues(client.count(repository.externalId))) return { ...found, access: 'read' as const, writable: false }
    hidden = true
    return closed(found)
  })
  const open = read.find((p) => p.access === 'read')
  const first = open ? { externalId: open.id!, key: open.ref } : owner.repositories[0]
  if (places.length === 0 && first && !(await readsIssues(client.count(first.externalId)))) hidden = true
  const scopes = (await session.request('/rate_limit')).headers.get('x-oauth-scopes')
  const older = scopes === null ? [] : scopes.split(',').map((s) => s.trim()).filter((s) => /^[\w:-]{1,60}$/.test(s)).slice(0, 50)
  const writes = older.length === 0 && first !== undefined && !hidden && !(await githubWriter(session, first).missing(first.key)).includes(GITHUB_WRITER_PERMISSION)
  const address = await emailOf(session, '/user')
  return { places: read, missingRights: hidden && !open ? ['Issues: Read-only'] : [], excessRights: writes ? [GITHUB_WRITER_PERMISSION] : older, ...(address ? { accountAddress: address } : {}) }
}

/** Scopes with which a token reads what it says of itself and of its account. */
const GITLAB_HARMLESS = new Set(['read_api', 'read_user', 'self_rotate'])

/** GitLab names the scopes of a token. The wide one (`api`) reads too, and is more than is needed. */
async function checkGitLab(session: ConnectionSession): Promise<Found> {
  const [client, { places }] = [gitlabClient(session), session.config]
  const res = await session.request('/api/v4/personal_access_tokens/self')
  const said = res.status === 200 ? objectOf(res)?.scopes : null
  // a server without this page, or something that is no GitLab: the questions below tell them apart
  const scopes = Array.isArray(said) ? said.filter((s): s is string => typeof s === 'string' && /^[\w:]{1,60}$/.test(s)).slice(0, 50) : null
  const missingRights = scopes && !scopes.includes('read_api') && !scopes.includes('api') ? [...KNOWLEDGE_CONNECTION_RIGHTS.gitlab_issues] : []
  const excessRights = (scopes ?? []).filter((s) => !GITLAB_HARMLESS.has(s))
  if (missingRights.length > 0) return { places, missingRights, excessRights }
  if (places.length === 0 && (await gitlabProjectsOf(session)).length === 0) throw new ConnectionProblem('places_closed', 'The account is a member of no project with issues.')
  const read = await eachOf(places, async (place) => {
    const project = await gitlabProjectNamed(session, place.ref)
    if (!project) return closed(place)
    const found = { ...place, ref: project.key, id: project.externalId, name: project.name }
    return (await readsIssues(client.count(project.externalId))) ? { ...found, access: 'read' as const, writable: false } : closed(found)
  })
  const address = await emailOf(session, '/api/v4/user')
  return { places: read, missingRights, excessRights, ...(address ? { accountAddress: address } : {}) }
}

// ── Linear ───────────────────────────────────────────────────────────────────

/** DOR-8: the credential says itself of which workspace it is, so the check finds the address, which every link to an issue begins with. */
async function checkLinear(session: ConnectionSession): Promise<Found> {
  const [client, { config }] = [linearClient(session), session]
  const { id, urlKey, account } = await workspaceOf(session)
  if (config.workspaceId && config.workspaceId !== id) throw new ConnectionProblem('other_workspace', 'This is of another workspace. Make a new connection for it.')
  config.workspaceId = id
  // a workspace that gets another address keeps the one before, which is in the links of work items: Linear leads on from there
  config.address ??= linearAddressOf(urlKey) ?? undefined
  if (!config.address) throw new ConnectionProblem('unreachable', 'Linear did not say where the workspace is.')
  const teams = await teamsOf(session)
  if (teams.length === 0) throw new ConnectionProblem('places_closed', 'The account sees no team of this workspace.')
  const read = await eachOf(config.places, async (place) => {
    const team = teams.find((t) => t.externalId === place.id) ?? teams.find((t) => t.key.toLowerCase() === place.ref.toLowerCase())
    if (!team) return closed(place)
    const found = { ...place, ref: team.key, id: team.externalId, name: team.name }
    return (await readsIssues(client.count(team.externalId))) ? { ...found, access: 'read' as const, writable: false } : closed(found)
  })
  const own = config.clientId === undefined
  return { places: read, missingRights: [], excessRights: own && (await mayWrite(session)) ? [LINEAR_WRITER_SCOPE] : [], ...(own && !account.app && account.email ? { accountAddress: account.email } : {}) }
}

// ── Figma ────────────────────────────────────────────────────────────────────

/** A file that nobody has: Figma looks at the token's scopes before it looks for the file. */
const NO_FILE = '/v1/files/nexgile-check'
/** Calls that Figma counts in its wider limits, unlike the reading of a frame. */
const FIGMA_SCOPE_CALLS: Readonly<Record<(typeof KNOWLEDGE_CONNECTION_RIGHTS.figma)[number], string>> = {
  'file_content:read': `${NO_FILE}/images`,
  'file_metadata:read': `${NO_FILE}/meta`,
}
const FIGMA_WRITES: Readonly<Record<string, string>> = {
  'file_comments:write': `${NO_FILE}/comments`,
  'file_dev_resources:write': '/v1/dev_resources',
}

/** The files are chosen in each project, so only the token is looked at. A webhook changes nothing in a file, so the right to make one is not too much. */
async function checkFigma(session: ConnectionSession): Promise<Found> {
  const missing = await eachOf(Object.entries(FIGMA_SCOPE_CALLS), async ([right, path]) => ((await inScope(session, path)) ? [] : [right]))
  const excess = await eachOf(Object.entries(FIGMA_WRITES), async ([right, path]) => ((await inScope(session, path, asJson({}))) ? [right] : []))
  return { places: [], missingRights: missing.flat(), excessRights: excess.flat(), makesWebhooks: await inScope(session, '/v2/webhooks', asJson({})) }
}

// ── Slack ────────────────────────────────────────────────────────────────────

const SLACK_RIGHTS: readonly string[] = [...KNOWLEDGE_CONNECTION_RIGHTS.slack, ...KNOWLEDGE_READER_RIGHTS.slack]

/**
 * People choose the threads in Slack, so only the token is looked at: that it is an app's, of which workspace it is, and its rights,
 * which Slack names in a header of each answer (https://docs.slack.dev/authentication/installing-with-oauth). Every other right is
 * more than is needed, reading people's private messages above all.
 */
async function checkSlack(session: ConnectionSession): Promise<Found> {
  const res = await session.request('/auth.test', { method: 'POST' })
  const me = res.status === 200 ? objectOf(res) : null
  const workspace = me?.ok === true ? text(me.team_id, 50) : null
  if (!me || !workspace) throw new ConnectionProblem('unreachable', 'Slack did not say which workspace the token is for.')
  if (!text(me.bot_id, 50)) throw new ConnectionProblem('personal_token', "This is a person's token. Give the bot token of the app, which starts with xoxb-.")
  const { config } = session
  if (config.workspaceId && config.workspaceId !== workspace) throw new ConnectionProblem('other_workspace', 'This token is of another workspace. Make a new connection for it.')
  config.workspaceId = workspace
  const address = text(me.url, 300)?.replace(/\/+$/, '').toLowerCase()
  if (address && SLACK_WORKSPACE_ADDRESS.test(address)) config.address = address
  const header = res.headers.get('x-oauth-scopes')
  const has = header === null ? null : new Set(header.split(',').map((s) => s.trim()).filter((s) => /^[\w.:-]{1,60}$/.test(s)).slice(0, 100))
  const missing = (rights: readonly string[]) => (has ? rights.filter((r) => !has.has(r)) : [])
  return { places: [], missingRights: missing(KNOWLEDGE_CONNECTION_RIGHTS.slack), excessRights: has ? [...has].filter((r) => !SLACK_RIGHTS.includes(r)) : [], missingReaderRights: missing(KNOWLEDGE_READER_RIGHTS.slack) }
}

// ── Microsoft Teams ──────────────────────────────────────────────────────────

/**
 * People choose the threads in Teams, and each team gives the app its rights when somebody adds it there, so no token names them
 * (https://learn.microsoft.com/en-us/microsoftteams/platform/graph-api/rsc/resource-specific-consent). What can be looked at is that the
 * app signs in, and of which tenant it is, which every message from Teams names. A right that the token does name is one for
 * the whole tenant, and more than is needed.
 */
async function checkTeams(session: ConnectionSession): Promise<Found> {
  await session.signIn()
  const tenant = session.tenantId()
  if (!tenant) throw new ConnectionProblem('unreachable', 'Microsoft did not say which tenant the app is of.')
  session.config.workspaceId = tenant
  return { places: [], missingRights: [], excessRights: session.granted() ?? [] }
}

// ── MCP ──────────────────────────────────────────────────────────────────────

const MCP_CHECK_MS = 20_000

/** Whether it speaks MCP, lets the account in and says what it can do. Which of that the agent may use is an Admin's to say. */
const checkMcp = async (session: ConnectionSession): Promise<Found> => ({ places: [], missingRights: [], excessRights: [], tools: await toolsOf(session, AbortSignal.timeout(MCP_CHECK_MS)) })

function foundBy(session: ConnectionSession): Promise<Found> {
  if (session.kind === 'sharepoint') return checkSharePoint(session)
  if (session.kind === 'google_drive') return checkGoogleDrive(session)
  if (session.kind === 'notion') return checkNotion(session)
  // SRC-10: nobody can look from here; what the relay said is its row's (service.ts, `look`)
  if (session.kind === 'relay') throw new ConnectionProblem('relay_away', 'A relay says by itself how it does.')
  if (session.kind === 'figma') return checkFigma(session)
  if (session.kind === 'slack') return checkSlack(session)
  if (session.kind === 'teams') return checkTeams(session)
  if (session.kind === 'azure_devops') return checkAzureDevOps(session)
  if (session.kind === 'github_issues') return checkGitHub(session)
  if (session.kind === 'gitlab_issues') return checkGitLab(session)
  if (session.kind === 'linear') return checkLinear(session)
  if (session.kind === 'mcp') return checkMcp(session)
  return isTrackerKind(session.kind) ? checkJira(session) : checkConfluence(session)
}

/** Signs in and reads the chosen places; throws the `ConnectionProblem` when the connection itself does not work. */
export async function checkConnection(session: ConnectionSession): Promise<CheckResult> {
  const found = await foundBy(session)
  const nothingRead = (found.places.length > 0 || findsPlaces(session.kind)) && found.places.every((p) => p.access !== 'read')
  // an app that reads its sites with a stronger permission than ours works; a token of Atlassian without a scope does not copy everything
  if (found.missingRights.length > 0 && (nothingRead || found.places.length === 0 || session.kind !== 'sharepoint')) return { ...found, problem: 'rights_missing' }
  return { ...found, problem: nothingRead ? 'places_closed' : null }
}
