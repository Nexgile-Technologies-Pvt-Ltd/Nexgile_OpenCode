/**
 * SRC-6.3 (#909): who may read a page of Confluence, and the files attached to it (docs/adr/0026).
 *
 * - **Layers.** Confluence lets a person read a page when the space does and so does every restriction from the page to the
 *   top: a restriction of a page holds for all pages below it. Each is a layer of its own, and a reader needs a place in
 *   every one. The way to the top is asked for, not taken from the last listing: a page may have been moved under a
 *   restricted one since. Where something is above a page that we cannot ask (a whiteboard), nobody reads the page.
 * - **People** have no address in a permission. Cloud tells the ones people show; what they hide, by default all, is told by
 *   the organisation to a key of it, when the connection has one. Data Center tells them in its list of active people. An
 *   account that was closed has no address any more.
 * - **Groups** with their people, and in Data Center with the groups in them. There only an administrator may read them, and
 *   the space's permissions.
 * - **Access without an account** (SRC-7, reader-rules.ts) is tried, not read: the space is opened once without signing in.
 *   Cloud's list of permissions does not name it, and a space can have the right while the site as a whole is closed. When
 *   nobody answers, what was open within the last 24 hours is asked for again later, and nothing is taken for open.
 * - **Cloud's classes of people** ("All Confluence users") are in the space's roles. Their people are what the search for users
 *   finds, for a token with `read:content-details:confluence`; it finds 10,000 at most, and more is a group that is too large.
 */
import { ATLASSIAN_API_HOST } from './hosts.ts'
import { BusyProblem, ConnectionProblem } from './problems.ts'
import type { SystemAnswer } from './session.ts'
import { listOf, recordOf, textOf, type ConnectionReader, type Json } from './calls.ts'
import { ConnectorError } from './connector.ts'
import { GROUP_PEOPLE_MAX, type ReaderRuleId } from './reader-rules.ts'
import { COMPANY, EVERYONE, letIn, Once, readersOfEach, readGroups, type FileReaders, type GroupProblem, type GroupRead, type ReadersAsked, type ReadersFound, type ReadersKnown, type SourceGroup, type SourcePerson, type SourcePrincipal } from './readers.ts'

/** Deeper than any space is; a tree without an end is none. */
const LEVELS_MAX = 100
const PEOPLE_PER_CALL = 250
const HIDDEN_PER_CALL = 100
/** What the search for users finds at most: with so many, some may be missing. */
const FOUND_USERS_MAX = 10_000
const OPEN_MS = 5_000
const ADMIN = `https://${ATLASSIAN_API_HOST}/admin`

/** What a permission is for: a person or a group with its id, or a class of people. `word`: the source's name of a kind we do not know. */
type Named = { kind: 'person'; id: string } | { kind: 'group'; id: string; name: string | null } | { kind: Exclude<ReaderRuleId, 'person' | 'group'>; word?: string }
/** Who is in a group: people by their ids, and groups. */
interface Members {
  people: string[]
  groups?: SourceGroup[]
}
type Address = Pick<SourcePerson, 'address'>
/** One thing on the way from a page to the top; `readers`: null when it has no restriction of its own. */
interface Level {
  readers: Named[] | null
  above: { id: string; kind: string } | null
}

/** What Cloud and Data Center do each in their own way. */
interface Product {
  /** The page a file is attached to; null when either is not there. */
  pageOf(fileId: string, signal: AbortSignal): Promise<string | null>
  /** The page, also one in the archive, and all above it. `unknown`: something above it cannot be asked. */
  levels(pageId: string, signal: AbortSignal): Promise<Named[][] | 'unknown'>
  /** Who may see the space; null: we may not ask. */
  space(signal: AbortSignal): Promise<Named[] | null>
  /** Whether the space opens for whom nobody knows. */
  opensUnsigned(signal: AbortSignal): Promise<boolean>
  /** The people of a group, or why they are not told. */
  members(groupId: string, signal: AbortSignal): Promise<Members | GroupProblem>
  /** The same for everybody with access to the site. */
  siteUsers(signal: AbortSignal): Promise<Members | GroupProblem>
  addresses(ids: readonly string[], signal: AbortSignal): Promise<Map<string, Address>>
}

const NO_ADDRESS: Address = { address: null }
/** People still open a page that was archived, under the same restrictions; one in the trash only its administrators. */
const isShown = (status: unknown) => status === 'current' || status === 'archived'

export class ConfluenceReaders {
  private readonly product: Product
  private readonly once = new Once<Named[] | null>()
  private readonly levels = new Once<Named[][] | 'unknown'>()
  private readonly groups = new Once<GroupRead>()
  private readonly open = new Once<boolean>()
  private readonly people = new Map<string, Promise<Address>>()

  constructor(
    cloud: boolean,
    connection: ConnectionReader,
    space: { id: string; key: string },
    private readonly now: () => number,
  ) {
    this.product = cloud ? confluenceCloud(connection, space.id) : confluenceDataCenter(connection, space.key)
  }

  /** Null: we may not ask who sees the space. */
  space(signal: AbortSignal): Promise<Named[] | null> {
    return this.once.get('space', () => this.product.space(signal))
  }

  of(items: readonly ReadersAsked[], known: ReadersKnown, signal: AbortSignal, wide = true): Promise<ReadersFound> {
    return readersOfEach(items, signal, async (item, groups): Promise<FileReaders> => {
      const space = await this.space(signal)
      if (!space) return { reason: 'no_right' }
      const isFile = item.externalId.startsWith('att')
      const page = item.attachedTo ?? (isFile ? await this.product.pageOf(item.externalId, signal) : item.externalId)
      if (!page) throw new ConnectorError('not_found')
      const levels = await this.levels.get(page, () => this.product.levels(page, signal))
      if (levels === 'unknown') return { reason: 'above_unknown' }
      const open: Named[] = wide && (await this.opens(known, signal)) ? [{ kind: 'anonymous' }] : []
      const layers = await Promise.all([[...space, ...open], ...levels].map((named) => this.principals(named, known, signal, wide)))
      await readGroups(layers.flat().filter((p) => p.kind === 'group'), known, groups, (group) => this.groupOf(group, known, signal))
      return { layers }
    })
  }

  /** Whether the space is open without an account. Unknown when nobody answered: then what was open lately is asked about again later. */
  private opens(known: ReadersKnown, signal: AbortSignal): Promise<boolean> {
    return this.open.get('space', async () => {
      try {
        return await this.product.opensUnsigned(signal)
      } catch (err) {
        if (!(err instanceof ConnectionProblem)) throw err
        const passes = err instanceof BusyProblem || err.code === 'unreachable' || err.code === 'address_unknown'
        if (passes && (await known.people([EVERYONE.externalId])).has(EVERYONE.externalId)) throw new ConnectorError('unavailable')
        return false
      }
    })
  }

  private async principals(named: readonly Named[], known: ReadersKnown, signal: AbortSignal, wide: boolean): Promise<SourcePrincipal[]> {
    const people = await this.persons(named.flatMap((n) => (n.kind === 'person' ? [n.id] : [])), known, signal)
    return [...people, ...named.flatMap((n) => (n.kind === 'person' ? [] : n.kind === 'group' ? letIn('group', [{ kind: 'group', externalId: `group:${n.id}`, name: n.name }], wide) : letIn(n.kind, [], wide, n.word)))]
  }

  /** A group with its people, and the groups in it without theirs. */
  groupOf(group: SourceGroup, known: ReadersKnown, signal: AbortSignal): Promise<GroupRead> {
    return this.groups.get(group.externalId, async () => {
      const found = await (group.externalId === COMPANY.externalId ? this.product.siteUsers(signal) : this.product.members(group.externalId.slice('group:'.length), signal))
      const at = { name: group.name, readAt: new Date(this.now()) }
      return typeof found === 'string' ? { ...at, members: [], problem: found } : { ...at, members: [...(await this.persons(found.people, known, signal)), ...(found.groups ?? [])] }
    })
  }

  private async persons(ids: readonly string[], known: ReadersKnown, signal: AbortSignal): Promise<SourcePerson[]> {
    const wanted = [...new Set(ids)]
    const there = wanted.length === 0 ? new Set<string>() : await known.people(wanted.map((id) => `user:${id}`))
    const isKnown = (id: string) => there.has(`user:${id}`)
    const missing = wanted.filter((id) => !isKnown(id) && !this.people.has(id))
    if (missing.length > 0) {
      const read = this.product.addresses(missing, signal)
      for (const id of missing) this.people.set(id, read.then((found) => found.get(id) ?? NO_ADDRESS))
      for (const id of missing) this.people.get(id)!.catch(() => this.people.delete(id))
    }
    return Promise.all(wanted.map(async (id): Promise<SourcePerson> => ({ kind: 'person', externalId: `user:${id}`, address: isKnown(id) ? undefined : (await this.people.get(id)!).address, signIn: null })))
  }
}

/** A question that anybody may ask, without the token. */
const UNSIGNED = { unsigned: true, maxRedirects: 0, timeoutMs: OPEN_MS } as const
/** Whether it is what was asked for: a page to sign in at answers 200, too. */
function isAnswer(res: SystemAnswer, is: (answer: Json) => boolean): boolean {
  if (res.status !== 200) return false
  try {
    return is(recordOf(res.json()))
  } catch {
    return false
  }
}

const chunksOf = <T>(items: readonly T[], size: number): T[][] => Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size))

// ── Confluence Cloud ─────────────────────────────────────────────────────────

/** Cloud's classes of people in the roles of a space. Anonymous access is tried (`opensUnsigned`): the role alone does not open the site. */
const CLASSES: Readonly<Record<string, Named[]>> = {
  'anonymous-users': [],
  'authenticated-users': [{ kind: 'site_users' }],
  'all-licensed-users': [{ kind: 'site_users' }],
  'all-product-admins': [{ kind: 'site_admins' }],
  'jsm-project-admins': [{ kind: 'site_admins' }],
}

const named = (kind: unknown, id: unknown): Named[] => {
  const of = textOf(id)
  const is = typeof kind === 'string' ? kind.toLowerCase() : 'none'
  if (is === 'user') return of ? [{ kind: 'person', id: of }] : []
  if (is === 'group') return of ? [{ kind: 'group', id: of, name: null }] : []
  // who has a role is in the list of the space's roles
  if (is === 'role') return []
  if (is === 'access_class') return CLASSES[of ?? ''] ?? [{ kind: 'unknown', word: `class ${of ?? 'none'}` }]
  return [{ kind: 'unknown', word: `principal ${is}` }]
}

function confluenceCloud(connection: ConnectionReader, spaceId: string): Product {
  const levels = new Once<Level | null>()

  /** Every row of a list of version 2; null when the list is not there, or not for us. */
  async function rows(path: string, signal: AbortSignal): Promise<Json[] | null> {
    const found: Json[] = []
    for (let next: string | null = path; next; ) {
      const answer: Json | null | undefined = await connection.getIfAllowed(next, { signal })
      if (!answer) return null
      if (!Array.isArray(answer.results)) throw new ConnectorError('unavailable')
      found.push(...listOf(answer.results))
      const more = textOf(recordOf(answer._links).next)?.replace(/^\/wiki(?=\/)/, '')
      next = more?.startsWith('/api/v2/') ? more : null
    }
    return found
  }

  /** A page or a folder with its own restriction; null: it is not there, or closed to us. */
  const levelOf = (kind: 'page' | 'folder', id: string, signal: AbortSignal) =>
    levels.get(id, async () => {
      const at = `/api/v2/${kind}s/${encodeURIComponent(id)}`
      const [content, permissions] = await Promise.all([connection.getIfAllowed(at, { signal }), rows(`${at}/permissions?operation=read&limit=250`, signal)])
      if (!content || !isShown(content.status) || !permissions) return null
      const above = textOf(content.parentId)
      return {
        // without a row everybody who sees what is above reads it; with rows of people we do not know, nobody new does
        readers: permissions.length === 0 ? null : permissions.flatMap((p) => named(recordOf(p.principal).principalType, recordOf(p.principal).principalId)),
        above: above ? { id: above, kind: textOf(content.parentType) ?? '' } : null,
      }
    })

  async function peopleOf(path: string, most: number, personOf: (row: Json) => Json, signal: AbortSignal): Promise<Members | GroupProblem> {
    const people: string[] = []
    for (let next: string | null = path; next; ) {
      const answer: Json | null | undefined = await connection.getIfAllowed(next, { signal })
      if (!answer) return 'unread'
      people.push(...listOf(answer.results).map((row) => textOf(personOf(row).accountId)).filter((id) => id !== null))
      if (people.length > most) return 'group_too_large'
      next = restOf(answer)
    }
    return { people }
  }

  return {
    pageOf: async (fileId, signal) => textOf((await connection.getIfAllowed(`/api/v2/attachments/${encodeURIComponent(fileId)}`, { signal }))?.pageId),
    async levels(pageId, signal) {
      const found: Named[][] = []
      let at: Level['above'] = { id: pageId, kind: 'page' }
      for (let depth = 0; at; depth++) {
        if (depth === LEVELS_MAX || (at.kind !== 'page' && at.kind !== 'folder')) return 'unknown'
        const level: Level | null = await levelOf(at.kind, at.id, signal)
        if (!level) {
          if (depth === 0) throw new ConnectorError('not_found')
          return 'unknown'
        }
        if (level.readers) found.push(level.readers)
        at = level.above
      }
      return found
    },
    async space(signal) {
      const at = `/api/v2/spaces/${encodeURIComponent(spaceId)}`
      // sites with roles say who has one; without the right to ask that, and on sites without roles, there are none
      const [permissions, roles] = await Promise.all([rows(`${at}/permissions?limit=250`, signal), rows(`${at}/role-assignments?limit=250`, signal)])
      if (!permissions) return null
      return [
        ...permissions.filter((p) => recordOf(p.operation).key === 'read' && recordOf(p.operation).targetType === 'space').flatMap((p) => named(recordOf(p.principal).type, recordOf(p.principal).id)),
        // each role lets its people see the space
        ...(roles ?? []).flatMap((r) => named(recordOf(r.principal).principalType, recordOf(r.principal).principalId)),
      ]
    },
    async opensUnsigned(signal) {
      const res = await connection.session.request(`${new URL(connection.session.config.address!).origin}/wiki/api/v2/spaces/${encodeURIComponent(spaceId)}`, { ...UNSIGNED, signal })
      return isAnswer(res, (space) => textOf(space.id) === spaceId)
    },
    members: (groupId, signal) => peopleOf(`/rest/api/group/${encodeURIComponent(groupId)}/membersByGroupId?limit=200`, GROUP_PEOPLE_MAX, (p) => p, signal),
    // people with access to Confluence are what is found when nothing else is asked for
    siteUsers: (signal) => peopleOf(`/rest/api/search/user?cql=${encodeURIComponent('type=user')}&limit=200`, FOUND_USERS_MAX - 1, (row) => recordOf(row.user), signal),
    async addresses(ids, signal) {
      const found = new Map<string, Address>()
      const hidden: string[] = []
      for (const accountIds of chunksOf(ids, PEOPLE_PER_CALL)) {
        const answer = await connection.getIfAllowed('/api/v2/users-bulk', { signal, method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ accountIds }) })
        for (const p of listOf(answer?.results)) {
          const id = textOf(p.accountId)
          // an account that was closed, and one of an app, is nobody's
          if (!id || p.accountStatus === 'inactive' || p.accountStatus === 'closed' || p.accountType === 'app') continue
          const address = textOf(p.email)
          if (address) found.set(id, { address })
          else hidden.push(id)
        }
      }
      if (hidden.length > 0 && connection.session.organisationKey) for (const [id, address] of await hiddenAddresses(connection, hidden, signal)) found.set(id, { address })
      return found
    },
  }
}

/** The addresses that people hide, by the key of the organisation; none when the key may not tell them (any more). */
async function hiddenAddresses(connection: ConnectionReader, ids: readonly string[], signal: AbortSignal): Promise<Map<string, string>> {
  const found = new Map<string, string>()
  const asOrganisation = { signal, signedFor: 'organisation' } as const
  const orgs = listOf((await connection.getIfAllowed(`${ADMIN}/v1/orgs`, asOrganisation))?.data).map((o) => textOf(o.id)).filter((id) => id !== null)
  for (const org of orgs) {
    for (const accountIds of chunksOf(ids.filter((id) => !found.has(id)), HIDDEN_PER_CALL)) {
      let cursor: string | null = null
      do {
        const answer: Json | null | undefined = await connection.getIfAllowed(`${ADMIN}/v2/orgs/${encodeURIComponent(org)}/directories/-/users/search`, {
          ...asOrganisation, method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ accountIds, limit: HIDDEN_PER_CALL, ...(cursor ? { cursor } : {}) }),
        })
        for (const p of listOf(answer?.data)) {
          const [id, address] = [textOf(p.accountId), textOf(p.email)]
          // an address that nobody proved to be theirs is none, and an account that was closed has none
          if (id && address && p.emailVerified === true && (p.accountStatus ?? 'active') === 'active') found.set(id, address)
        }
        cursor = textOf(recordOf(answer?.links).next)
      } while (cursor)
    }
  }
  return found
}

/** The next page of a list of version 1: a path below the base address. */
function restOf(answer: Json): string | null {
  const next = textOf(recordOf(answer._links).next)?.replace(/^\/wiki(?=\/)/, '')
  return next?.startsWith('/rest/api/') ? next : null
}

// ── Confluence Data Center ───────────────────────────────────────────────────

function confluenceDataCenter(connection: ConnectionReader, spaceKey: string): Product {
  const restrictions = new Once<Named[] | null>()
  const active = new Once<Map<string, Address>>()

  const personOf = (p: Json): Named[] => named('user', p.userKey)
  const groupOf = (g: Json): Named[] => {
    const name = textOf(g.name)
    return name ? [{ kind: 'group', id: name, name }] : []
  }
  /** Who a permission of the space is for. One without a subject is for people without an account, which is tried. */
  const subjectOf = (row: Json): Named[] => {
    if (row.subject === null || row.subject === undefined) return []
    const subject = recordOf(row.subject)
    if (subject.userKey !== undefined) return personOf(subject)
    return subject.name !== undefined ? groupOf(subject) : [{ kind: 'unknown', word: `subject ${textOf(subject.type) ?? 'none'}` }]
  }
  const restrictionOf = (id: string, signal: AbortSignal) =>
    restrictions.get(id, async () => {
      const answer = await connection.get(`/rest/api/content/${encodeURIComponent(id)}/restriction/byOperation/read`, { signal })
      if (!answer) throw new ConnectorError('not_found')
      const { user, group } = recordOf(answer.restrictions)
      const [people, groups] = [recordOf(user).results, recordOf(group).results]
      // an answer without the two lists says nothing, and must not pass for "no restriction"
      if (!Array.isArray(people) || !Array.isArray(groups)) throw new ConnectorError('unavailable')
      return people.length + groups.length === 0 ? null : [...listOf(people).flatMap(personOf), ...listOf(groups).flatMap(groupOf)]
    })

  return {
    pageOf: async (fileId, signal) => textOf(recordOf((await connection.get(`/rest/api/content/${encodeURIComponent(fileId)}?expand=container`, { signal }))?.container).id),
    async levels(pageId, signal) {
      const page = await connection.get(`/rest/api/content/${encodeURIComponent(pageId)}?status=current&status=archived&expand=ancestors`, { signal })
      if (!page || !isShown(page.status)) throw new ConnectorError('not_found')
      if (!Array.isArray(page.ancestors)) throw new ConnectorError('unavailable')
      const above = listOf(page.ancestors).map((a) => textOf(a.id))
      if (above.length > LEVELS_MAX || above.some((id) => id === null)) return 'unknown'
      const each = await Promise.all([pageId, ...(above as string[])].map((id) => restrictionOf(id, signal)))
      return each.filter((readers) => readers !== null)
    },
    async space(signal) {
      const res = await connection.request(`/rest/api/space/${encodeURIComponent(spaceKey)}/permissions`, { signal })
      if (res.status === 401 || res.status === 403 || res.status === 404) return null
      let rows: unknown
      try {
        rows = res.status === 200 ? res.json() : null
      } catch {
        rows = null
      }
      if (!Array.isArray(rows)) throw new ConnectorError('unavailable')
      return listOf(rows)
        .filter((r) => recordOf(r.operation).targetType === 'space' && recordOf(r.operation).operationKey === 'read')
        .flatMap(subjectOf)
    },
    async opensUnsigned(signal) {
      return isAnswer(await connection.session.request(`/rest/api/space/${encodeURIComponent(spaceKey)}`, { ...UNSIGNED, signal }), (space) => textOf(space.key)?.toLowerCase() === spaceKey.toLowerCase())
    },
    async members(groupId, signal) {
      const at = `/rest/api/group/${encodeURIComponent(groupId)}`
      const list = async (path: string): Promise<Json[] | GroupProblem> => {
        const found: Json[] = []
        for (let next: string | null = path; next; ) {
          const answer: Json | null = await connection.get(next, { signal })
          if (!answer) return 'unread'
          found.push(...listOf(answer.results))
          if (found.length > GROUP_PEOPLE_MAX) return 'group_too_large'
          next = restOf(answer)
        }
        return found
      }
      const [people, groups] = await Promise.all([list(`${at}/member?limit=200`), list(`${at}/groupmember?limit=200`)])
      if (typeof people === 'string') return people
      if (groups === 'group_too_large') return groups
      return {
        people: people.map((p) => textOf(p.userKey)).filter((id) => id !== null),
        // an older version does not tell which groups are in it: nobody comes in by them
        groups: (typeof groups === 'string' ? [] : groups).flatMap((g) => (textOf(g.name) ? [{ kind: 'group' as const, externalId: `group:${textOf(g.name)}`, name: textOf(g.name) }] : [])),
      }
    },
    // Data Center has no such class: everybody with an account is in a group
    siteUsers: async () => 'unread',
    addresses: (_ids, signal) =>
      active.get('all', async () => {
        const found = new Map<string, Address>()
        for (let next: string | null = '/rest/api/admin/users/list/active?limit=200'; next; ) {
          const answer: Json | null = await connection.get(next, { signal })
          if (!answer) break
          for (const p of listOf(answer.results)) {
            const [key, address] = [textOf(p.userKey), textOf(p.email)]
            if (key && address) found.set(key, { address })
          }
          next = restOf(answer)
        }
        return found
      }),
  }
}
