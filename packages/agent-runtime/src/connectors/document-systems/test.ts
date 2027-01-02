/**
 * The test of a connection to a document system (KBS-8), question by question as for each other kind: does it answer, does it take the account, and what can
 * be read there. What keeps the rights of documents from being known, and what the account could do beside reading, comes as a warning: without the first
 * the documents of such a source are closed, and the second is a right that nobody needs.
 */
import { listOf, recordOf, textOf } from '@nexgile/document-systems/calls'
import { DRIVE_FIELDS, driveOf, googleReasonOf, membersAddress, permissionsAddress } from '@nexgile/document-systems/google-drives'
import { ATLASSIAN_API_HOST } from '@nexgile/document-systems/hosts'
import { answerOf, notionPost, sharedPlaces } from '@nexgile/document-systems/notion-pages'
import { ConnectionProblem } from '@nexgile/document-systems/problems'
import type { SystemAnswer, SystemPlace, SystemRequest, SystemSession } from '@nexgile/document-systems/session'
import { type ConnectionTest, notTested, type OldOne, saidNo, saidYes, TestSheet, withOldOne } from '../../contracts/index.ts'
import { SystemProblem, SYSTEMS } from '../../knowledge-sources/document-system.ts'
import { type DocumentSystemSettings, wayIntoSystem } from './settings.ts'
import { GRAPH } from './sign-in.ts'
import type { SystemCalls } from './systems.ts'

/** Nobody is there who speaks for the system, or it is not the one that the settings name. */
const NO_WAY_THERE: ReadonlySet<string> = new Set(['unreachable', 'address_unknown', 'address_invalid', 'too_many_requests', 'not_confluence', 'version_too_old'])
const NO_TO_THE_SIGN_IN: ReadonlySet<string> = new Set(['credential_refused', 'no_secret', 'personal_token'])
const ONLY_READ = 'The Runtime only reads there, and no agent can call this connection. A test changes nothing.'

/** What can be read, and what somebody should know about the rights of the account. */
interface Seen {
  count: number
  message: string
  warnings: string[]
}
const plural = (count: number, one: string): string => `${count} ${one}${count === 1 ? '' : 's'}`
const list = (names: readonly string[]): string => names.map((name) => `"${name}"`).join(', ')
/** The first `most` of them, and how many more there are. */
const listSome = (names: readonly string[], most: number): string => list(names.slice(0, most)) + (names.length > most ? ` and ${names.length - most} more` : '')
const closed = (message: string): SystemProblem => new SystemProblem('places_closed', message)

export async function testOfSystem(settings: DocumentSystemSettings, calls: SystemCalls, old?: { until: Date | null; calls: SystemCalls } | null): Promise<ConnectionTest> {
  const sheet = new TestSheet()
  const { title } = SYSTEMS[settings.system]
  sheet.set('no_write', notTested(ONLY_READ))
  const begun = performance.now()
  let ms: number | null = null
  // the first answer says how far away it is, whatever it says
  const counting: SystemCalls = {
    ...calls,
    session: { ...calls.session, request: (path, init) => calls.session.request(path, init).finally(() => (ms ??= Math.max(1, Math.round(performance.now() - begun)))) },
  }
  const answers = (): void => {
    ms ??= Math.max(1, Math.round(performance.now() - begun))
    sheet.set('reached', saidYes(`${title} answers in ${ms} ms.`, { ms }))
  }
  const encrypted = (): void => sheet.set('certificate', settings.url?.startsWith('http:') ? notTested('The connection is not encrypted, so there is no certificate.') : saidYes('The certificate is right.'))
  let warnings: string[] = []
  let before: OldOne | null = null
  try {
    const seen = await look(settings, counting)
    answers()
    encrypted()
    sheet.set('sign_in', saidYes(`${title} takes the account.`))
    sheet.set('can_read', saidYes(seen.message, { count: seen.count }))
    warnings = seen.warnings
  } catch (error) {
    if (!(error instanceof ConnectionProblem)) throw error
    if (NO_WAY_THERE.has(error.code)) sheet.set('reached', saidNo(error))
    else {
      answers()
      if (error.code === 'not_trusted') sheet.set('certificate', saidNo(error))
      else {
        encrypted()
        if (NO_TO_THE_SIGN_IN.has(error.code)) {
          if (old) before = { works: await takes(settings, old.calls), until: old.until }
          sheet.set('sign_in', before ? withOldOne(saidNo(error), before) : saidNo(error))
        } else {
          sheet.set('sign_in', saidYes(`${title} takes the account.`))
          sheet.set('can_read', saidNo(error))
        }
      }
    }
  }
  return sheet.result({ warnings, old: before })
}

/** Whether the secret of before is still taken. */
async function takes(settings: DocumentSystemSettings, calls: SystemCalls): Promise<boolean> {
  try {
    await look(settings, calls)
    return true
  } catch (error) {
    if (error instanceof ConnectionProblem) return !NO_TO_THE_SIGN_IN.has(error.code) && !NO_WAY_THERE.has(error.code)
    throw error
  }
}

const look = (settings: DocumentSystemSettings, calls: SystemCalls): Promise<Seen> => {
  const { system } = settings
  return system === 'sharepoint' ? sharePoint(settings, calls) : system === 'google_drive' ? googleDrive(calls) : system === 'notion' ? notion(calls) : confluence(settings, calls)
}

/** The answer; null when the credential has not the right to ask. */
async function ifAllowed(session: SystemSession, path: string, init?: SystemRequest): Promise<SystemAnswer | null> {
  try {
    return await session.request(path, init)
  } catch (error) {
    if (error instanceof ConnectionProblem && error.code === 'rights_missing') return null
    throw error
  }
}
const jsonOf = (answer: SystemAnswer): Record<string, unknown> => answerOf(answer) ?? {}

// --- SharePoint ----------------------------------------------------------------------------------------------------------------

/** What Microsoft Graph calls the permissions, and the stronger ones that hold them. https://learn.microsoft.com/graph/permissions-reference */
const READS_SITES = ['Sites.Selected', 'Sites.Read.All', 'Sites.ReadWrite.All', 'Sites.Manage.All', 'Sites.FullControl.All']
const FOR_RIGHTS = {
  'GroupMember.ReadBasic.All': ['GroupMember.Read.All', 'Group.Read.All', 'Directory.Read.All'],
  'User.ReadBasic.All': ['User.Read.All', 'Directory.Read.All'],
}
const CHANGES = /\.(ReadWrite|Manage|FullControl)\b/

/** The permissions that Microsoft writes into the token of an app. Null: the token cannot be read, and nothing is said about them. */
function permissionsIn(header: string): string[] | null {
  try {
    const { roles } = JSON.parse(Buffer.from(header.split('.')[1]!, 'base64url').toString()) as { roles?: unknown }
    return Array.isArray(roles) ? roles.filter((one) => typeof one === 'string') : []
  } catch {
    return null
  }
}

async function sharePoint(settings: DocumentSystemSettings, { session, signIn, look: sites }: SystemCalls): Promise<Seen> {
  const granted = permissionsIn(await signIn.header(GRAPH))
  if (granted?.length === 0 || (granted && !granted.some((one) => READS_SITES.includes(one)))) throw new SystemProblem('rights_missing', 'The app has no permission to read a site. Give it "Sites.Selected" in Microsoft Entra, and then each site.', undefined, ['Sites.Selected'])
  const places = await sites(true)
  const open = places.filter((place) => place.access === 'read')
  if (open.length === 0) throw closed('The app may read none of the sites that the settings name. Give it access to each of them.')
  const warnings: string[] = []
  const shut = places.filter((place) => place.access !== 'read')
  if (shut.length > 0) warnings.push(`The app may not read ${shut.map(({ ref }) => ref).join(', ')}.`)
  const missing = Object.entries(FOR_RIGHTS).flatMap(([right, stronger]) => (granted && ![right, ...stronger].some((one) => granted.includes(one)) ? [right] : []))
  if (missing.length > 0) warnings.push(`The app has not ${list(missing)}, so nobody knows who is in a group. Documents that only a group may open stay closed.`)
  const strong = (granted ?? []).filter((one) => CHANGES.test(one))
  if (strong.length > 0) warnings.push(`The app has ${list(strong)} and could change something with it. Reading does not need it.`)
  if (wayIntoSystem(settings.sign_in) === 'secret') warnings.push('SharePoint names the members of its own groups only to an app with a certificate. Documents that such a group may open stay closed for its members.')
  const untold = (await Promise.all(open.map(async (place) => ((await tellsReaders(session, place)) ? [] : [place])))).flat()
  if (untold.length > 0) warnings.push(`SharePoint does not say who may open the documents of ${untold.map(({ ref }) => ref).join(', ')}, so they stay closed. The app needs "fullcontrol" of the site for it.`)
  return { count: open.length, message: `${plural(open.length, 'site')} can be read.`, warnings }
}

/** An app that is no owner gets the permissions of a file without the owners. */
async function tellsReaders(session: SystemSession, { id }: SystemPlace): Promise<boolean> {
  const answer = await session.request(`/sites/${encodeURIComponent(id!)}/drive/root/permissions`)
  // a site without a library has no file that could be closed
  return answer.status === 404 || (answer.status === 200 && listOf(jsonOf(answer).value).some(({ roles }) => Array.isArray(roles) && roles.includes('owner')))
}

// --- Google Drive --------------------------------------------------------------------------------------------------------------

/** Groups that are tried: Google tells nobody who is in one of another company. */
const GROUPS_TRIED = 3
/** Shared drives whose readers a test asks for. */
const DRIVES_TRIED = 10

async function googleDrive({ session }: SystemCalls): Promise<Seen> {
  const answer = await session.request(`/drives?pageSize=100&fields=${encodeURIComponent(`nextPageToken,drives(${DRIVE_FIELDS})`)}`)
  if (answer.status !== 200) throw new SystemProblem('unreachable', 'Google Drive did not answer as expected.')
  const drives = listOf(jsonOf(answer).drives).flatMap((drive) => driveOf(drive) ?? [])
  const open = drives.filter(({ access }) => access === 'read')
  if (open.length === 0) throw closed('The service account is in no shared drive that it may read. Add its address to a shared drive as "Contributor".')
  const warnings: string[] = []
  const strong = open.filter(({ tooStrong }) => tooStrong)
  if (strong.length > 0) warnings.push(`The service account could delete or manage something in ${listSome(strong.map(({ name, ref }) => name ?? ref), 5)}. "Contributor" is enough.`)
  const groups = new Set<string>()
  const untold: string[] = []
  for (const drive of open.slice(0, DRIVES_TRIED)) {
    const permissions = await session.request(permissionsAddress(drive.id!, 'type,emailAddress,deleted'))
    if (permissions.status !== 200) untold.push(drive.name ?? drive.ref)
    else for (const one of listOf(jsonOf(permissions).permissions)) if (one.type === 'group' && one.deleted !== true && typeof one.emailAddress === 'string') groups.add(one.emailAddress)
  }
  if (untold.length > 0) warnings.push(`Google does not say who may open the documents of ${list(untold)}, so they stay closed. The service account has to be "Contributor" there.`)
  if (groups.size > 0) {
    const tried = await Promise.all([...groups].slice(0, GROUPS_TRIED).map((group) => ifAllowed(session, membersAddress(group, 1), { signedFor: 'members' })))
    if (!tried.some((one) => one?.status === 200)) {
      const isOff = tried.some((one) => one !== null && ['accessNotConfigured', 'SERVICE_DISABLED'].includes(googleReasonOf(one) ?? ''))
      warnings.push(`Nobody knows who is in a group: ${isOff ? 'the Admin SDK API is not turned on in the project of the service account' : 'the service account has not the role "Groups Reader" in Google Workspace'}. Documents that only a group may open stay closed.`)
    }
  }
  // whoever reads that nothing is wrong has to know of how many that was said
  const tried = open.length > DRIVES_TRIED ? ` Who may open their documents was looked at in the first ${DRIVES_TRIED}.` : ''
  return { count: open.length, message: `${plural(open.length, 'shared drive')} can be read${textOf(jsonOf(answer).nextPageToken) ? ', and there are more' : ''}.${tried}`, warnings }
}

// --- Confluence ----------------------------------------------------------------------------------------------------------------

/** One small call for each scope of a token. The gateway of Atlassian looks at the scope first, so it does not matter whether the thing is there. */
const TO_READ: Readonly<Record<string, string>> = {
  'read:space:confluence': '/api/v2/spaces?limit=1',
  'read:page:confluence': '/api/v2/pages?limit=1',
  'read:folder:confluence': '/api/v2/folders/1',
  'read:label:confluence': '/api/v2/labels?limit=1',
  'read:attachment:confluence': '/api/v2/attachments?limit=1',
}
const TO_KNOW_READERS: Readonly<Record<string, [string, SystemRequest?]>> = {
  'read:space.permission:confluence': ['/api/v2/spaces/1/role-assignments?limit=1'],
  'read:group:confluence': ['/rest/api/group?limit=1'],
  'read:user:confluence': ['/api/v2/users-bulk', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ accountIds: [] }) }],
}
const lacking = async (session: SystemSession, calls: ReadonlyArray<readonly [string, string, SystemRequest?]>): Promise<string[]> =>
  (await Promise.all(calls.map(async ([right, path, init]) => ((await ifAllowed(session, path, init)) === null ? [right] : [])))).flat()

async function confluence({ system }: DocumentSystemSettings, { session }: SystemCalls): Promise<Seen> {
  const inCloud = system === 'confluence'
  const warnings: string[] = []
  if (inCloud) {
    const missing = await lacking(session, Object.entries(TO_READ))
    if (missing.length > 0) throw new SystemProblem('rights_missing', `The token lacks ${list(missing)}.`, undefined, missing)
    const forReaders = await lacking(session, Object.entries(TO_KNOW_READERS).map(([right, [path, init]]) => [right, path, init] as const))
    if (forReaders.length > 0) warnings.push(`The token lacks ${list(forReaders)}, so nobody knows who may open a page. Its documents stay closed.`)
    if (session.organisationKey && (await ifAllowed(session, `https://${ATLASSIAN_API_HOST}/admin/v1/orgs`, { signedFor: 'organisation' }))?.status !== 200)
      warnings.push('Atlassian does not take the key of the organisation. People whose address is hidden in their profile are not found.')
  } else {
    // one that lets anybody in answers a listing without an account, too: ask who we are first
    const me = await session.request('/rest/api/user/current')
    const who = jsonOf(me)
    if (me.status === 403 || who.type === 'anonymous') throw new SystemProblem('credential_refused', 'Confluence does not take the token of the connection.')
    if (typeof who.type !== 'string') throw new SystemProblem('not_confluence', 'What answers at this address is not Confluence.')
    // the list that is read came with version 7.18. Before that, `scan` was read as the id of a page
    if ([400, 404].includes((await session.request('/rest/api/content/scan?type=page&limit=1')).status)) throw new SystemProblem('version_too_old', 'This Confluence is older than version 7.18.')
  }
  const answer = await session.request(inCloud ? '/api/v2/spaces?limit=250' : '/rest/api/space?limit=200&type=global&status=current')
  if (answer.status === 403) throw new SystemProblem('rights_missing', 'The account may not read spaces.')
  const { results, _links: links } = jsonOf(answer)
  if (!Array.isArray(results)) throw new SystemProblem('not_confluence', 'What answers at this address is not Confluence.')
  const spaces = listOf(results).filter(({ type, status }) => type !== 'personal' && (status === undefined || status === 'current'))
  if (spaces.length === 0) throw closed('The account of the token may see no space of this Confluence.')
  if (!inCloud) {
    const [first] = spaces
    const permissions = await ifAllowed(session, `/rest/api/space/${encodeURIComponent(textOf(first!.key) ?? '')}/permissions`)
    if (permissions?.status !== 200) warnings.push('Confluence says who may open a page only to an account that administers it. Until then its documents stay closed.')
  }
  return { count: spaces.length, message: `${plural(spaces.length, 'space')} can be read${textOf(recordOf(links).next) ? ', and there are more' : ''}.`, warnings }
}

// --- Notion --------------------------------------------------------------------------------------------------------------------

async function notion({ session }: SystemCalls): Promise<Seen> {
  const me = jsonOf(await session.request('/v1/users/me'))
  if (me.object !== 'user') throw new SystemProblem('unreachable', 'Notion did not answer as expected.')
  if (recordOf(recordOf(me.bot).owner).type !== 'workspace') throw new SystemProblem('personal_token', 'This is the token of a person, which reads whatever that person may. The one of an internal connection of the workspace is needed.')
  const { places, more } = await sharedPlaces(async (path, init) => {
    const answer = answerOf(await session.request(path, init))
    if (answer === undefined) throw new SystemProblem('unreachable', 'Notion did not answer as expected.')
    return answer
  })
  if (places.length === 0) throw closed('Nothing in Notion was shared with the connection. Open a page there, and add the connection under "Connections".')
  return { count: places.length, message: `${plural(places.length, 'page')} with what is below can be read${more ? ', and there may be more' : ''}.`, warnings: [] }
}
