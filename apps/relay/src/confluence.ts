/**
 * SRC-10 (#913): a space of a Confluence Data Center, listed and read with the code that platform-api uses for one it can reach
 * (`ConfluenceReader`). What is different here:
 *
 * - The tree of a listing is in memory (nodes.ts), one for each that is under way: a source can be copied to several places at once. After a
 *   restart it is gone, and the listing begins again: it answers with an empty page whose marker says so (`AGAIN`).
 * - An order names a page or a file by its id. One that the last list does not have is looked up, and read only when it is in
 *   the space of this source: the account may read more than that.
 * - Addresses are not told, unless the file of the relay allows it, also not in the text of a page: its links name the other page by its title.
 */
import { connectionReader, listOf, recordOf, textOf, type ConnectionReader } from '../../platform-api/src/knowledge/connectors/calls.ts'
import { ConfluenceReader } from '../../platform-api/src/knowledge/connectors/confluence-reader.ts'
import { ConnectorError, type SourceItem } from '../../platform-api/src/knowledge/connectors/connector.ts'
import type { GroupRead, ReadersKnown } from '../../platform-api/src/knowledge/connectors/readers.ts'
import { ConnectionProblem } from '../../platform-api/src/knowledge/connections/kinds.ts'
import type { SourceNode } from '../../platform-api/src/knowledge/connectors/source-tree.ts'
import { secretOf, type SourceOf } from './config.ts'
import { itemJson, labelsJson } from './items.ts'
import type { Network } from './network.ts'
import { MemoryNodes } from './nodes.ts'
import { sessionOf } from './session.ts'
import { readersJson, type Source, type SourceState } from './sources.ts'

const NONE: ReadonlySet<string> = new Set()
/** The groups of a page are named and not read: platform-api asks for those it does not know. */
const GROUPS_LATER: ReadersKnown = { groups: async (ids) => new Set(ids), people: async () => NONE }
const NOTHING: ReadersKnown = { groups: async () => NONE, people: async () => NONE }

type Found = { kind: SourceNode['kind']; parentId: string | null }

/** What an order names: in the last complete tree, or looked up. */
class Nodes extends MemoryNodes {
  constructor(
    private readonly last: () => MemoryNodes | null,
    private readonly find: (id: string) => Promise<Found | null>,
  ) {
    super()
  }

  override async one(id: string) {
    const tree = this.last()
    return tree?.isChosen(id) ? tree.one(id) : this.find(id)
  }
}

/** The marker of a listing that begins again, with a word that makes each another one: a page that led to itself would be one for ever. */
const AGAIN = 'again:'
/** The tree of a listing that nobody asked about for this long is let go. */
const TREE_KEPT_MS = 2 * 3_600_000

export function confluenceSource(config: SourceOf<'confluence'>, network: Network, opts: { links: boolean; now(): number }): Source {
  const session = sessionOf(network, 'confluence_datacenter', config.address, () => `Bearer ${secretOf(config.token)}`)
  const connection = (): Promise<ConnectionReader> => connectionReader(async () => session, async () => undefined, 'confluence_datacenter')
  let space: { id: string; key: string } | null = null

  async function spaceOf(signal: AbortSignal): Promise<{ id: string; key: string }> {
    if (space) return space
    // people write a key in small letters; the server need not read `shop` as `SHOP`
    const keys = config.space.startsWith('~') ? [config.space] : [...new Set([config.space, config.space.toUpperCase()])]
    const answer = await (await connection()).get(`/rest/api/space?limit=${keys.length}${keys.map((k) => `&spaceKey=${encodeURIComponent(k)}`).join('')}`, { signal })
    const [found] = listOf(answer?.results)
    const [id, key] = [textOf(found?.id), textOf(found?.key)]
    if (!id || !key) throw new ConnectorError('place_gone')
    return (space = { id, key })
  }

  const trees = new Map<string, { nodes: MemoryNodes; usedAt: number }>()
  let complete: MemoryNodes | null = null
  /** The tree of this listing; null: it is gone. */
  function treeOf(runId: string, begins: boolean): MemoryNodes | null {
    for (const [id, { usedAt }] of trees) if (opts.now() - usedAt > TREE_KEPT_MS) trees.delete(id)
    if (begins) trees.set(runId, { nodes: new MemoryNodes(), usedAt: opts.now() })
    const tree = trees.get(runId)
    if (tree) tree.usedAt = opts.now()
    return tree?.nodes ?? null
  }

  const asked = new Nodes(() => complete, async (id) => {
    if (!/^(?:att)?\d{1,30}$/.test(id)) return null
    const answer = await (await connection()).get(`/rest/api/content/${id}?expand=space,container`, { signal: AbortSignal.timeout(60_000) })
    // Confluence says of a file which page it is attached to, and its space
    if (!answer || textOf(recordOf(answer.space).key) !== (await spaceOf(AbortSignal.timeout(60_000))).key) return null
    return id.startsWith('att') ? { kind: 'attachment', parentId: textOf(recordOf(answer.container).id) } : { kind: 'page', parentId: null }
  })

  const reader = async (signal: AbortSignal, nodes: MemoryNodes = asked) => new ConfluenceReader('confluence_datacenter', await connection(), { space: await spaceOf(signal) }, { nodes, owners: true, counts: async () => () => true, now: opts.now })

  return {
    async check(signal): Promise<SourceState> {
      space = null
      const problem = (word: SourceState['problem']): SourceState => ({ problem: word, readers: 'none' })
      try {
        const me = await session.request('/rest/api/user/current', { signal })
        let who: string | null = null
        try {
          who = me.status === 200 ? textOf(recordOf(me.json()).type) : null
        } catch {
          who = null
        }
        // a server that lets anybody in answers without an account, too
        if (me.status === 403 || who === 'anonymous') return problem('credential_refused')
        if (who === null) return problem('not_confluence')
        if ([400, 404].includes((await session.request('/rest/api/content/scan?type=page&limit=1', { signal })).status)) return problem('version_too_old')
        const { key } = await spaceOf(signal)
        const permissions = await session.request(`/rest/api/space/${encodeURIComponent(key)}/permissions`, { signal })
        return { problem: null, readers: permissions.status === 200 ? 'all' : 'none' }
      } catch (err) {
        if (err instanceof ConnectionProblem) return problem(err.code)
        if (err instanceof ConnectorError) return problem(err.code === 'place_gone' ? 'places_closed' : 'unreachable')
        throw err
      }
    },

    async list(marker, runId, signal) {
      const begins = marker === null || marker.startsWith(AGAIN)
      const tree = treeOf(runId, begins)
      if (!tree) return { items: [], marker: `${AGAIN}${crypto.randomUUID()}`, more: true }
      const page = await (await reader(signal, tree)).changes(begins ? null : marker, { runId, signal })
      if (!page.more) {
        complete = tree
        trees.delete(runId)
      }
      return { items: page.items.flatMap((item) => ('version' in item ? [itemJson(item, opts.links)] : [])), marker: page.marker, more: page.more }
    },

    async read({ externalId, version }, signal) {
      const item: SourceItem = { externalId, version, name: '', contentType: '', sizeBytes: null }
      const { body, ...told } = await (await reader(signal)).read(item, { signal })
      return {
        body,
        ...(told.version === undefined ? {} : { version: told.version }),
        ...(told.modifiedAt === undefined ? {} : { modifiedAt: told.modifiedAt?.toISOString() ?? null }),
        ...(told.stateWords ? { stateWords: told.stateWords.slice(0, 50).map((w) => w.slice(0, 500)) } : {}),
        ...labelsJson(told.labels),
      }
    },

    async readers({ items, groups, wide }, signal) {
      const from = await reader(signal)
      // one that is not in the space has no readers that anybody here is told of
      const [ours, others] = [[] as typeof items, new Map<string, { reason: 'not_found' }>()]
      for (const item of items) ((await asked.one(item.externalId)) ? ours.push(item) : others.set(item.externalId, { reason: 'not_found' }))
      const found = await from.readers(ours, { signal, known: GROUPS_LATER, wide })
      const read = new Map<string, GroupRead>()
      for (const group of groups) read.set(group.externalId, await from.who.groupOf({ kind: 'group', ...group }, NOTHING, signal))
      return readersJson({ ...found, files: new Map([...found.files, ...others]) }, read)
    },
  }
}
