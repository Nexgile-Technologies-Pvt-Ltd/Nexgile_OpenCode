/**
 * SRC-6.3 (#909): who may read a file, a list or a page of SharePoint, from Graph's `…/permissions` of each (docs/adr/0026 has
 * the documentation it rests on).
 *
 * - **The list is believed only when it is whole.** An app that does not own the item gets the permissions that apply to
 *   itself, and nothing says that others are missing. So the whole is asked first, the library's top folder or the list: an
 *   app with full control gets the site's owners back. Without an entry with the role `owner` nothing in it has readers.
 * - **Several places** may close one file: a list and its rows with permissions of their own (sharepoint-lists.ts). Each is a
 *   layer, so a reader of the file may open every row in it.
 * - **People** are in a permission with their id, an address and a sign-in name. An address that is missing is looked up,
 *   when the app may read people.
 * - **Groups:** the people of a group of Entra ID with those of the groups in it; the people and groups of a group that only
 *   the site knows, which SharePoint's own service tells an app with a certificate. A group that cannot be read has nobody.
 * - **Links** let the people in that they name. A link for the organisation or for anybody lets nobody in yet, and neither
 *   does "Everyone except external users" (SRC-7, #910). The owners of a group are not its members, and we do not ask.
 */
import { GRAPH_HOST } from '../connections/kinds.ts'
import { listOf, momentOf, recordOf, textOf, type ConnectionReader, type Json } from './connection-reader.ts'
import { ConnectorError } from './connector.ts'
import { Once, readersOfEach, type ClosedReason, type FileReaders, type GroupRead, type ReadersAsked, type ReadersFound, type ReadersKnown, type SourceGroup, type SourcePerson, type SourcePrincipal } from './readers.ts'

const GRAPH = `https://${GRAPH_HOST}/v1.0`
/** The roles that let somebody read; another word is one we do not know. */
const READS = new Set(['read', 'write', 'owner', 'fullcontrol'])
/** A longer list of permissions, or a larger group, is cut there: who is not read has no access. */
const PERMISSION_PAGES = 20
const GROUP_PEOPLE_MAX = 50_000
const PEOPLE_PER_PAGE = 999

const GUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
/** The names SharePoint gives people and groups of Entra ID (claims). */
const PERSON_LOGIN = /^i:0[^|]*\|membership\|(.+)$/i
const GROUP_LOGIN = /^c:0(?:o\.c\|federateddirectoryclaimprovider|t\.c\|tenant)\|([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i

/** The calls of the library that is read: what went wrong with one is a `ConnectorError`. */
export interface PermissionCalls {
  get(address: string, signal: AbortSignal): Promise<Json>
  /** The same for what an app need not have the right to: null when it has not, or when it is not there. */
  getIfAllowed(address: string, signal: AbortSignal): Promise<Json | null>
  /** An answer of SharePoint's own service at the site; null when the app may not ask it. */
  getFromSite(path: string, signal: AbortSignal): Promise<Json | null>
  now(): number
}

/** Where the permissions of the files of a source are. */
export interface PermissionPlaces {
  /** The address of the whole's; null when it is not found. */
  whole(signal: AbortSignal): Promise<string | null>
  /** The addresses that an original is closed by, or why nobody can say. */
  of(externalId: string, signal: AbortSignal): Promise<readonly string[] | ClosedReason>
}

export const libraryPlaces = (driveId: string): PermissionPlaces => {
  const drive = `/drives/${encodeURIComponent(driveId)}`
  return { whole: async () => `${drive}/root/permissions`, of: async (externalId) => [`${drive}/items/${encodeURIComponent(externalId)}/permissions`] }
}

/** Those calls through a connection. `get`: the library's own, which says what a 403 is about; `site`: the address of its site. */
export const permissionCalls = (connection: ConnectionReader, site: string | undefined, get: PermissionCalls['get'], now: () => number): PermissionCalls => ({
  get,
  getIfAllowed: async (address, signal) => (await connection.getIfAllowed(address, { signal })) ?? null,
  // SharePoint's own service takes no token that was got with a secret
  getFromSite: async (path, signal) =>
    site !== undefined && connection.session.config.credential === 'certificate' ? ((await connection.getIfAllowed(`${site}${path}`, { signal, signedFor: 'site', headers: { accept: 'application/json;odata=nometadata' } })) ?? null) : null,
  now,
})

const groupOf = (id: string, name: unknown): SourceGroup => ({ kind: 'group', externalId: `group:${id.toLowerCase()}`, name: textOf(name) })

export class SharePointReaders {
  private readonly whole = new Once<boolean>()
  private readonly groups = new Once<GroupRead>()
  private readonly people = new Once<SourcePerson>()

  constructor(
    private readonly calls: PermissionCalls,
    private readonly places: PermissionPlaces,
  ) {}

  /** Whether the app is shown every permission: see the top of this file. */
  seesAll(signal: AbortSignal): Promise<boolean> {
    return this.whole.get('whole', async () => {
      try {
        const whole = await this.places.whole(signal)
        return whole !== null && (await this.permissions(whole, signal)).some((p) => rolesOf(p).includes('owner'))
      } catch (err) {
        if (err instanceof ConnectorError && err.code === 'blocked') return false
        throw err
      }
    })
  }

  of(items: readonly ReadersAsked[], known: ReadersKnown, signal: AbortSignal): Promise<ReadersFound> {
    return readersOfEach(items, signal, async (item, groups): Promise<FileReaders> => {
      if (!(await this.seesAll(signal))) return { reason: 'no_right' }
      const places = await this.places.of(item.externalId, signal)
      if (typeof places === 'string') return { reason: places }
      return { layers: await Promise.all(places.map((place) => this.layer(place, known, groups, signal))) }
    })
  }

  private async layer(place: string, known: ReadersKnown, groups: Map<string, GroupRead>, signal: AbortSignal): Promise<SourcePrincipal[]> {
    const readers = new Map<string, SourcePrincipal>()
    for (const permission of await this.permissions(place, signal)) {
      for (const principal of await this.named(permission, known, signal)) readers.set(principal.externalId, principal)
    }
    await Promise.all([...readers.values()].filter((p) => p.kind === 'group').map((group) => this.withPeople(group, known, groups, signal)))
    return [...readers.values()]
  }

  private async permissions(place: string, signal: AbortSignal): Promise<Json[]> {
    const found: Json[] = []
    let address: string | null = place
    for (let page = 0; address && page < PERMISSION_PAGES; page++) {
      const answer = await this.calls.get(address, signal)
      if (!Array.isArray(answer.value)) throw new ConnectorError('unavailable')
      found.push(...listOf(answer.value))
      address = nextOf(answer)
    }
    return found
  }

  /** The people and groups a permission lets in. */
  private async named(permission: Json, known: ReadersKnown, signal: AbortSignal): Promise<SourcePrincipal[]> {
    if (!rolesOf(permission).some((role) => READS.has(role))) return []
    const until = momentOf(permission.expirationDateTime)
    // year 1 stands for none
    if (until && until.getUTCFullYear() > 1 && until.getTime() <= this.calls.now()) return []
    const sets = permission.link === undefined ? [recordOf(permission.grantedToV2)] : recordOf(permission.link).scope === 'users' ? listOf(permission.grantedToIdentitiesV2) : []
    return (await Promise.all(sets.map((set) => this.principalOf(set, known, signal)))).filter((p) => p !== null)
  }

  private async principalOf(set: Json, known: ReadersKnown, signal: AbortSignal): Promise<SourcePrincipal | null> {
    const [siteGroup, group, user, siteUser] = [recordOf(set.siteGroup), recordOf(set.group), recordOf(set.user), recordOf(set.siteUser)]
    const siteGroupId = textOf(siteGroup.id)
    if (siteGroupId) return /^\d{1,10}$/.test(siteGroupId) ? { kind: 'group', externalId: `site-group:${siteGroupId}`, name: textOf(siteGroup.displayName) } : null
    const login = textOf(siteUser.loginName)
    if (group.id !== undefined || (login && /^c:/i.test(login))) {
      const id = login ? GROUP_LOGIN.exec(login)?.[1] : textOf(group.id)
      return id && GUID.test(id) ? groupOf(id, group.displayName ?? siteUser.displayName) : null
    }
    return this.person(textOf(user.id), login, textOf(user.email) ?? textOf(siteUser.email), known, signal)
  }

  private async person(id: string | null, login: string | null, address: string | null, known: ReadersKnown, signal: AbortSignal): Promise<SourcePerson | null> {
    const signIn = PERSON_LOGIN.exec(login ?? '')?.[1] ?? null
    if (!id || !GUID.test(id)) return signIn ? { kind: 'person', externalId: `login:${signIn.toLowerCase()}`, address, signIn } : null
    const externalId = `user:${id.toLowerCase()}`
    if (address) return { kind: 'person', externalId, address, signIn }
    if ((await known.people([externalId])).has(externalId)) return { kind: 'person', externalId, address: undefined, signIn: signIn ?? undefined }
    return this.people.get(externalId, async () => {
      const found = recordOf(await this.calls.getIfAllowed(`/users/${encodeURIComponent(id)}?$select=id,mail,userPrincipalName`, signal))
      return { kind: 'person', externalId, address: textOf(found.mail), signIn: textOf(found.userPrincipalName) ?? signIn }
    })
  }

  /** Reads the group's people, and those of the groups in it, into `into`. */
  private async withPeople(group: SourceGroup, known: ReadersKnown, into: Map<string, GroupRead>, signal: AbortSignal): Promise<void> {
    if (into.has(group.externalId) || (await known.groups([group.externalId])).has(group.externalId)) return
    const [kind, id] = group.externalId.split(':') as [string, string]
    const read = await this.groups.get(group.externalId, async () => ({ name: group.name, readAt: new Date(this.calls.now()), members: kind === 'group' ? await this.membersOf(id, signal) : await this.siteGroupMembers(id, signal) }))
    into.set(group.externalId, read)
    // only a group of the site names groups: the people of an Entra group come with those of the groups in it
    await Promise.all(read.members.filter((m) => m.kind === 'group').map((m) => this.withPeople(m, known, into, signal)))
  }

  private async membersOf(groupId: string, signal: AbortSignal): Promise<SourcePerson[]> {
    const found: SourcePerson[] = []
    let address: string | null = `/groups/${encodeURIComponent(groupId)}/transitiveMembers?$select=id,mail,userPrincipalName&$top=${PEOPLE_PER_PAGE}`
    while (address) {
      const answer = await this.calls.getIfAllowed(address, signal)
      if (!answer) return []
      for (const member of listOf(answer.value)) {
        const id = textOf(member.id)
        const [mail, signIn] = [textOf(member.mail), textOf(member.userPrincipalName)]
        // an app that may not read people gets their ids only, which match nobody
        if (id && GUID.test(id) && (mail || signIn) && (member['@odata.type'] ?? '#microsoft.graph.user') === '#microsoft.graph.user') found.push({ kind: 'person', externalId: `user:${id.toLowerCase()}`, address: mail, signIn })
      }
      if (found.length > GROUP_PEOPLE_MAX) return []
      address = nextOf(answer)
    }
    return found
  }

  private async siteGroupMembers(groupId: string, signal: AbortSignal): Promise<SourcePrincipal[]> {
    const answer = await this.calls.getFromSite(`/_api/web/sitegroups/getbyid(${groupId})/users`, signal)
    const found: SourcePrincipal[] = []
    for (const row of listOf(answer?.value)) {
      const login = textOf(row.LoginName) ?? ''
      const signIn = PERSON_LOGIN.exec(login)?.[1]
      const group = GROUP_LOGIN.exec(login)?.[1]
      if (signIn) found.push({ kind: 'person', externalId: `login:${signIn.toLowerCase()}`, address: textOf(row.Email), signIn })
      else if (group) found.push(groupOf(group, row.Title))
    }
    return found.length > GROUP_PEOPLE_MAX ? [] : found
  }
}

const rolesOf = (permission: Json): string[] => (Array.isArray(permission.roles) ? permission.roles.filter((r): r is string => typeof r === 'string').map((r) => r.toLowerCase()) : [])

function nextOf(answer: Json): string | null {
  const next = textOf(answer['@odata.nextLink'])
  if (next && !next.startsWith(`${GRAPH}/`)) throw new ConnectorError('unavailable')
  return next
}
