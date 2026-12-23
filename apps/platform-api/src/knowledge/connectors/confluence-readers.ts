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
 * - **Groups** with their people. In Data Center only an administrator may read them, and the space's permissions.
 * - Access without an account, and for everyone with a licence, lets nobody in yet (SRC-7, #910).
 */
import { ATLASSIAN_API_HOST } from '../connections/kinds.ts'
import { listOf, recordOf, textOf, type ConnectionReader, type Json } from './connection-reader.ts'
import { ConnectorError } from './connector.ts'
import { Once, readersOfEach, type FileReaders, type GroupRead, type ReadersAsked, type ReadersFound, type ReadersKnown, type SourceGroup, type SourcePerson, type SourcePrincipal } from './readers.ts'

/** Deeper than any space is; a tree without an end is none. */
const LEVELS_MAX = 100
/** A larger group is not read: nobody has access by it. */
const GROUP_PEOPLE_MAX = 50_000
const PEOPLE_PER_CALL = 250
const HIDDEN_PER_CALL = 100
const ADMIN = `https://${ATLASSIAN_API_HOST}/admin`

/** A person or a group as a permission names it. */
type Named = { kind: 'person'; id: string } | { kind: 'group'; id: string; name: string | null }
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
  /** The people of a group; null: we may not ask, or there are too many. */
  members(groupId: string, signal: AbortSignal): Promise<string[] | null>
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

  of(items: readonly ReadersAsked[], known: ReadersKnown, signal: AbortSignal): Promise<ReadersFound> {
    return readersOfEach(items, signal, async (item, groups): Promise<FileReaders> => {
      const space = await this.space(signal)
      if (!space) return { reason: 'no_right' }
      const isFile = item.externalId.startsWith('att')
      const page = item.attachedTo ?? (isFile ? await this.product.pageOf(item.externalId, signal) : item.externalId)
      if (!page) throw new ConnectorError('not_found')
      const levels = await this.levels.get(page, () => this.product.levels(page, signal))
      if (levels === 'unknown') return { reason: 'above_unknown' }
      return { layers: await Promise.all([space, ...levels].map((named) => this.principals(named, known, groups, signal))) }
    })
  }

  private async principals(named: readonly Named[], known: ReadersKnown, groups: Map<string, GroupRead>, signal: AbortSignal): Promise<SourcePrincipal[]> {
    const its = named.filter((n) => n.kind === 'group').map((n): SourceGroup => ({ kind: 'group', externalId: `group:${n.id}`, name: n.name }))
    const [people] = await Promise.all([
      this.persons(named.filter((n) => n.kind === 'person').map((n) => n.id), known, signal),
      ...its.map(async (group) => {
        if ((await known.groups([group.externalId])).has(group.externalId)) return
        const read = await this.groups.get(group.externalId, async () => ({ name: group.name, readAt: new Date(this.now()), members: await this.persons((await this.product.members(group.externalId.slice('group:'.length), signal)) ?? [], known, signal) }))
        groups.set(group.externalId, read)
      }),
    ])
    return [...people, ...its]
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

const chunksOf = <T>(items: readonly T[], size: number): T[][] => Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size))

// ── Confluence Cloud ─────────────────────────────────────────────────────────

const named = (kind: unknown, id: unknown): Named[] => {
  const of = textOf(id)
  const is = typeof kind === 'string' ? kind.toLowerCase() : ''
  return !of ? [] : is === 'user' ? [{ kind: 'person', id: of }] : is === 'group' ? [{ kind: 'group', id: of, name: null }] : []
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
        // each role lets its people see the space; a class of people (`ACCESS_CLASS`) is SRC-7's
        ...(roles ?? []).flatMap((r) => named(recordOf(r.principal).principalType, recordOf(r.principal).principalId)),
      ]
    },
    async members(groupId, signal) {
      const found: string[] = []
      for (let next: string | null = `/rest/api/group/${encodeURIComponent(groupId)}/membersByGroupId?limit=200`; next; ) {
        const answer: Json | null | undefined = await connection.getIfAllowed(next, { signal })
        if (!answer) return null
        found.push(...listOf(answer.results).map((p) => textOf(p.accountId)).filter((id) => id !== null))
        if (found.length > GROUP_PEOPLE_MAX) return null
        next = restOf(answer)
      }
      return found
    },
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
      // a row without a subject is for people without an account
      return listOf(rows)
        .filter((r) => recordOf(r.operation).targetType === 'space' && recordOf(r.operation).operationKey === 'read')
        .flatMap((r) => (recordOf(r.subject).userKey === undefined ? groupOf(recordOf(r.subject)) : personOf(recordOf(r.subject))))
    },
    async members(groupId, signal) {
      const found: string[] = []
      for (let next: string | null = `/rest/api/group/${encodeURIComponent(groupId)}/member?limit=200`; next; ) {
        const answer: Json | null = await connection.get(next, { signal })
        if (!answer) return null
        found.push(...listOf(answer.results).map((p) => textOf(p.userKey)).filter((id) => id !== null))
        if (found.length > GROUP_PEOPLE_MAX) return null
        next = restOf(answer)
      }
      return found
    },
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
