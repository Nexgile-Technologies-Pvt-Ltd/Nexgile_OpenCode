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
 * - **Groups:** the members of a group of Entra ID, people and groups; those of a group that only the site knows, which
 *   SharePoint's own service tells an app with a certificate. A group that cannot be read has nobody.
 * - **Which kind a permission is** (SRC-7): `kindOf` tells it by the parts of the answer and, for what SharePoint knows by a
 *   name of its own (a claim, such as "Everyone except external users"), by that name. What each kind does here is
 *   reader-rules.ts. A role, a link or a claim we do not know closes the file.
 * - **The company** (a link for the organisation, "Everyone …") is the people of the tenant whom Entra ID calls members and
 *   whose account is on, guests left out. Only an app with `User.Read.All` may ask for them.
 */
import { GRAPH_HOST } from '../connections/kinds.ts'
import { listOf, momentOf, recordOf, textOf, type ConnectionReader, type Json } from './connection-reader.ts'
import { ConnectorError } from './connector.ts'
import { GROUP_PEOPLE_MAX, type ReaderRuleId } from './reader-rules.ts'
import { COMPANY, letIn, Once, readersOfEach, readGroups, UnknownKind, type ClosedReason, type FileReaders, type GroupRead, type ReadersAsked, type ReadersFound, type ReadersKnown, type SourceGroup, type SourcePerson, type SourcePrincipal } from './readers.ts'

const GRAPH = `https://${GRAPH_HOST}/v1.0`
/** The roles that let somebody read. */
const READS = new Set(['read', 'write', 'owner', 'fullcontrol'])
/** What SharePoint gives by itself on the way to something that was shared: it opens nothing. Graph's page of roles does not name them. */
const READS_NOT = new Set(['sp.limited access', 'sp.web-only limited access'])
/** A longer list of permissions is cut there: who is not read has no access. */
const PERMISSION_PAGES = 20
const PEOPLE_PER_PAGE = 999
const COMPANY_PEOPLE = `/users?$filter=${encodeURIComponent("userType eq 'Member' and accountEnabled eq true")}&$select=id,mail,userPrincipalName&$top=${PEOPLE_PER_PAGE}`

const GUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
/** The names SharePoint gives people and groups of Entra ID (claims). */
const PERSON_LOGIN = /^i:0[^|]*\|membership\|(.+)$/i
const GROUP_LOGIN = /^c:0(?:o\.c\|federateddirectoryclaimprovider|t\.c\|tenant)\|([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(_o)?$/i
/** Those it gives classes of people, and what is nobody. */
const CLAIMS: ReadonlyArray<readonly [RegExp, ReaderRuleId]> = [
  [/^c:0-\.f\|rolemanager\|spo-grid-all-users\//i, 'everyone_but_guests'],
  [/^c:0(?:\(\.s\|true|!\.s\|windows)$/i, 'everyone'],
  [/^i:0i\.t\|/i, 'app'],
  [/^sharepoint\\system$/i, 'app'],
]
const LINKS: Readonly<Record<string, ReaderRuleId>> = { users: 'link_people', organization: 'link_company', anonymous: 'link_anyone', existingaccess: 'link_existing' }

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
/** Somebody from outside whom the source knows by the address alone. */
const byAddress = (address: string): SourcePerson => ({ kind: 'person', externalId: `address:${address.toLowerCase()}`, address, signIn: null })

/** What a claim says: a class of people, a group, a person, or a kind we do not know. Null: it is no claim, but a plain name. */
function claimOf(login: string): { kind: ReaderRuleId; groupId?: string } | null {
  const known = CLAIMS.find(([claim]) => claim.test(login))
  if (known) return { kind: known[1] }
  const group = GROUP_LOGIN.exec(login)
  if (group) return group[2] ? { kind: 'group_owners' } : { kind: 'group', groupId: group[1]! }
  if (/^i:0/i.test(login)) return { kind: 'person' }
  return /^c:/i.test(login) ? { kind: 'unknown' } : null
}
/** The kind of a claim, without whom it is about. */
const wordOf = (login: string) => `claim ${login.split('|')[0]}`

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

  of(items: readonly ReadersAsked[], known: ReadersKnown, signal: AbortSignal, wide = true): Promise<ReadersFound> {
    return readersOfEach(items, signal, async (item, groups): Promise<FileReaders> => {
      if (!(await this.seesAll(signal))) return { reason: 'no_right' }
      const places = await this.places.of(item.externalId, signal)
      if (typeof places === 'string') return { reason: places }
      const found = await Promise.all(places.map((place) => this.layer(place, known, signal, wide)))
      const layers = found.map((layer) => layer.readers)
      await readGroups(layers.flat().filter((p) => p.kind === 'group'), known, groups, (group) => this.groupOf(group, signal, wide))
      return { layers, anyoneLink: found.some((layer) => layer.anyoneLink) }
    })
  }

  private async layer(place: string, known: ReadersKnown, signal: AbortSignal, wide: boolean): Promise<{ readers: SourcePrincipal[]; anyoneLink: boolean }> {
    const readers = new Map<string, SourcePrincipal>()
    let anyoneLink = false
    for (const permission of await this.permissions(place, signal)) {
      const { kind, them } = await this.namedIn(permission, known, signal, wide)
      if (kind === 'link_anyone') anyoneLink = true
      for (const principal of them) readers.set(principal.externalId, principal)
    }
    return { readers: [...readers.values()], anyoneLink }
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

  /** The people and groups a permission lets in; `kind`: of a link, which one. */
  private async namedIn(permission: Json, known: ReadersKnown, signal: AbortSignal, wide: boolean): Promise<{ kind: ReaderRuleId | null; them: readonly SourcePrincipal[] }> {
    const until = momentOf(permission.expirationDateTime)
    // year 1 stands for none
    if (until && until.getUTCFullYear() > 1 && until.getTime() <= this.calls.now()) return { kind: null, them: [] }
    const roles = rolesOf(permission)
    if (!roles.some((role) => READS.has(role))) {
      const strange = roles.find((role) => !READS_NOT.has(role))
      if (strange !== undefined) throw new UnknownKind(`role ${strange}`)
      return { kind: null, them: [] }
    }
    const each = async (sets: readonly Json[]) => (await Promise.all(sets.map((set) => this.principalsOf(set, known, signal, wide)))).flat()
    if (permission.link !== undefined && permission.link !== null) {
      const scope = textOf(recordOf(permission.link).scope) ?? 'none'
      const kind = LINKS[scope.toLowerCase()] ?? 'unknown'
      return { kind, them: letIn(kind, kind === 'link_people' ? await each(listOf(permission.grantedToIdentitiesV2)) : [], wide, `link ${scope}`) }
    }
    const invited = recordOf(permission.invitation)
    const address = textOf(invited.email)
    // who was invited and has not come yet: a link that asks for no sign-in is anybody's
    if (permission.grantedToV2 === undefined && permission.invitation) return { kind: 'guest', them: address && invited.signInRequired === true ? letIn('guest', [byAddress(address)], wide) : [] }
    return { kind: null, them: await each([recordOf(permission.grantedToV2)]) }
  }

  /** The one that a permission is for. */
  private async principalsOf(set: Json, known: ReadersKnown, signal: AbortSignal, wide: boolean): Promise<readonly SourcePrincipal[]> {
    const [siteGroup, group, user, siteUser] = [recordOf(set.siteGroup), recordOf(set.group), recordOf(set.user), recordOf(set.siteUser)]
    const siteGroupId = textOf(siteGroup.id)
    if (siteGroupId) return letIn('group', /^\d{1,10}$/.test(siteGroupId) ? [{ kind: 'group', externalId: `site-group:${siteGroupId}`, name: textOf(siteGroup.displayName) }] : [], wide)
    const login = [siteUser.loginName, group.loginName, user.loginName, user.id, group.id].map(textOf).find((name) => name !== null && claimOf(name) !== null) ?? null
    const claim = login ? claimOf(login) : null
    if (login && claim && claim.kind !== 'person') return letIn(claim.kind, claim.groupId ? [groupOf(claim.groupId, group.displayName ?? siteUser.displayName)] : [], wide, wordOf(login))
    const groupId = textOf(group.id)
    if (groupId && GUID.test(groupId)) return letIn('group', [groupOf(groupId, group.displayName)], wide)
    if (set.group && !set.user && !set.siteUser) throw new UnknownKind('group without an id')
    if (!set.user && !set.siteUser) {
      if (set.application || set.device) return letIn('app', [], wide)
      // the word is the name of the part, such as `agent`
      throw new UnknownKind(`identity ${Object.keys(set).find((key) => !key.startsWith('@')) ?? 'none'}`)
    }
    const person = await this.person(textOf(user.id), login, textOf(user.email) ?? textOf(siteUser.email), known, signal)
    return letIn('person', person ? [person] : [], wide)
  }

  private async person(id: string | null, login: string | null, address: string | null, known: ReadersKnown, signal: AbortSignal): Promise<SourcePerson | null> {
    const signIn = PERSON_LOGIN.exec(login ?? '')?.[1] ?? null
    if (!id || !GUID.test(id)) return signIn ? { kind: 'person', externalId: `login:${signIn.toLowerCase()}`, address, signIn } : address ? byAddress(address) : null
    const externalId = `user:${id.toLowerCase()}`
    if (address) return { kind: 'person', externalId, address, signIn }
    if ((await known.people([externalId])).has(externalId)) return { kind: 'person', externalId, address: undefined, signIn: signIn ?? undefined }
    return this.people.get(externalId, async () => {
      const found = recordOf(await this.calls.getIfAllowed(`/users/${encodeURIComponent(id)}?$select=id,mail,userPrincipalName`, signal))
      return { kind: 'person', externalId, address: textOf(found.mail), signIn: textOf(found.userPrincipalName) ?? signIn }
    })
  }

  /** The members of a group, people and groups. */
  private groupOf(group: SourceGroup, signal: AbortSignal, wide: boolean): Promise<GroupRead> {
    return this.groups.get(group.externalId, async () => {
      const [kind, id] = group.externalId.split(':') as [string, string]
      const found = await (group.externalId === COMPANY.externalId ? this.members(COMPANY_PEOPLE, signal) : kind === 'group' ? this.members(`/groups/${encodeURIComponent(id)}/members?$select=id,mail,userPrincipalName&$top=${PEOPLE_PER_PAGE}`, signal) : this.siteGroupMembers(id, signal, wide))
      return { name: group.name, readAt: new Date(this.calls.now()), members: [], ...found }
    })
  }

  private async members(first: string, signal: AbortSignal): Promise<Pick<GroupRead, 'problem'> & { members?: SourcePrincipal[] }> {
    const members: SourcePrincipal[] = []
    let withoutNames = 0
    let address: string | null = first
    while (address) {
      const answer = await this.calls.getIfAllowed(address, signal)
      if (!answer) return { problem: 'unread' }
      for (const member of listOf(answer.value)) {
        const id = textOf(member.id)
        const type = (textOf(member['@odata.type']) ?? '#microsoft.graph.user').toLowerCase()
        if (!id || !GUID.test(id)) continue
        if (type === '#microsoft.graph.group') members.push(groupOf(id, null))
        const [mail, signIn] = [textOf(member.mail), textOf(member.userPrincipalName)]
        if (type !== '#microsoft.graph.user') continue
        if (mail || signIn) members.push({ kind: 'person', externalId: `user:${id.toLowerCase()}`, address: mail, signIn })
        else withoutNames++
      }
      if (members.length > GROUP_PEOPLE_MAX) return { problem: 'group_too_large' }
      address = nextOf(answer)
    }
    // an app that may not read people gets their ids only, which match nobody
    return members.length === 0 && withoutNames > 0 ? { problem: 'unread' } : { members }
  }

  private async siteGroupMembers(groupId: string, signal: AbortSignal, wide: boolean): Promise<Pick<GroupRead, 'problem' | 'word'> & { members?: SourcePrincipal[] }> {
    const answer = await this.calls.getFromSite(`/_api/web/sitegroups/getbyid(${groupId})/users`, signal)
    if (!answer) return { problem: 'unread' }
    const members = new Map<string, SourcePrincipal>()
    for (const row of listOf(answer.value)) {
      const login = textOf(row.LoginName) ?? ''
      const claim = claimOf(login)
      const [signIn, address] = [PERSON_LOGIN.exec(login)?.[1] ?? null, textOf(row.Email)]
      const them: SourcePrincipal[] = claim?.groupId ? [groupOf(claim.groupId, row.Title)] : signIn ? [{ kind: 'person', externalId: `login:${signIn.toLowerCase()}`, address, signIn }] : []
      try {
        for (const member of letIn(claim?.kind ?? 'person', them, wide, wordOf(login))) members.set(member.externalId, member)
      } catch (err) {
        if (err instanceof UnknownKind) return { problem: 'unknown_kind', word: err.word }
        throw err
      }
    }
    return members.size > GROUP_PEOPLE_MAX ? { problem: 'group_too_large' } : { members: [...members.values()] }
  }
}

const rolesOf = (permission: Json): string[] => (Array.isArray(permission.roles) ? permission.roles.filter((r): r is string => typeof r === 'string').map((r) => r.toLowerCase()) : [])

function nextOf(answer: Json): string | null {
  const next = textOf(answer['@odata.nextLink'])
  if (next && !next.startsWith(`${GRAPH}/`)) throw new ConnectorError('unavailable')
  return next
}
