/**
 * SRC-10 (#913): the connector of sources that a customer's relay reads (../../relay/service.ts): a space of a Confluence Data
 * Center, a library of a SharePoint Server, or a folder on a file share. What those systems answer is read on the relay
 * (apps/relay), for Confluence with the code of confluence-reader.ts; here each call is an order, with the relay's own word for
 * the source, and never an address.
 *
 * - **What can be chosen** is what the relay's file names, and nothing is looked up here.
 * - **Readers**: the relay says who may open an original and names the groups in it. Whom a group holds is asked for apart, and only
 *   when it was not read lately, as with every other source (readers.ts).
 * - **Pages that we published** through the same relay in the space that it reads (../../relay/tracker.ts) are none of the source's: their
 *   text is ours already.
 * - What comes from the relay comes from outside: its shape was checked where it arrived, and the sync cleans names, addresses
 *   and ids as it does those of any source (sync-rules.ts).
 */
import { RELAY_LIMITS, RELAY_SOURCE_KINDS, type RelayItem, type RelayReaders, RelaySourceRef } from '@nexgile/platform-client'
import { z } from 'zod'
import { foundOf, relayOfConnection } from '../../relay/store.ts'
import type { RelayPort } from '../../relay/service.ts'
import { baseAddressOf, ConnectionProblem, type StoredPlace } from '../connections/kinds.ts'
import type { ConnectionDeps } from '../connections/service.ts'
import { pagesOfOurs, systemOf } from '../../specs/publishing/store.ts'
import { ownersOn } from '../owners/switch.ts'
import { ConnectorError, ITEM_ERRORS, type CallOptions, type ConnectorConnection, type ItemErrorCode, type KnowledgeConnector, type ListOptions, type SourceFile, type SourceItem, type SourceReader, type SyncedSource } from './connector.ts'
import type { ChosenPlace, FolderPlace, FolderPlaces, FolderPlacesConnector, PlaceRules } from './folder-picker.ts'
import { CLOSED_REASONS, EVERYONE, readGroups, type ClosedReason, type FileReaders, type GroupRead, type ReadersAsked, type ReadersFound, type ReadersKnown, type SourceGroup, type SourcePrincipal } from './readers.ts'

export const RELAY = 'relay'

/** `knowledge_sources.settings`: the relay's word for the source, and what kind of system it said it is in. */
const RelaySettings = z.object({ ref: RelaySourceRef, system: z.enum(RELAY_SOURCE_KINDS) })
const settingsOf = (settings: unknown) => {
  const read = RelaySettings.safeParse(settings)
  return read.success ? read.data : null
}

export const relayPlaces: PlaceRules = {
  kindOf: (id) => (RelaySourceRef.safeParse(id).success ? 'source' : null),
  keyOf: (settings) => JSON.stringify([settingsOf(settings)?.ref ?? null]),
  // pages have no type or size that a person could leave out; which folders are read is said in the relay's file
  hasFiles: (settings) => settingsOf(settings)?.system !== 'confluence',
  listedFolderOf: () => null,
  folderPlaceOf: () => null,
}

const momentOf = (value: string | null | undefined): Date | null => (value ? new Date(value) : null)
const leftOutOf = (word: string | undefined): ItemErrorCode | undefined => (word === undefined ? undefined : (ITEM_ERRORS as readonly string[]).includes(word) ? (word as ItemErrorCode) : 'blocked')

/** SRC-15: Confluence is the only system behind a relay whose labels a list tells. */
const labelsOf = (names: string[] | undefined): Pick<SourceItem, 'labels'> => (names === undefined ? {} : { labels: names.map((name) => ({ origin: 'confluence', name })) })

function sourceItemOf(item: RelayItem, owners: boolean): SourceItem {
  const { owner, leftOut, modifiedAt, attachedTo, stateWords, labels, modifiedBy, ...rest } = item
  const reason = leftOutOf(leftOut)
  return {
    ...rest,
    modifiedAt: momentOf(modifiedAt),
    ...(attachedTo === undefined ? {} : { attachedTo }),
    ...(modifiedBy === undefined ? {} : { modifiedBy }),
    ...(stateWords === undefined ? {} : { stateWords }),
    ...labelsOf(labels),
    // the relay knows accounts of its own network only: a name is all there is of an owner
    ...(owner === undefined || !owners ? {} : { owner: owner === null ? null : { ref: null, name: owner } }),
    ...(reason ? { leftOut: reason } : {}),
  }
}

type RelayPrincipal = RelayReaders['groups'][number]['members'][number]
const principalOf = (p: RelayPrincipal): SourcePrincipal => (p.kind === 'everyone' ? EVERYONE : p)
const reasonOf = (word: string): ClosedReason => ((CLOSED_REASONS as readonly string[]).includes(word) ? (word as ClosedReason) : 'no_right')
const stoppedBy = (word: string | null): ConnectorError | null => (word === null ? null : new ConnectorError(word === 'unauthorized' || word === 'throttled' ? word : 'unavailable'))

/** Where the pages of ours at this address are filed; null: nothing is published at one like that. */
function systemAt(address: string): string | null {
  try {
    return systemOf.confluence(baseAddressOf('confluence_datacenter', address))
  } catch {
    return null
  }
}

const groupsOf = (files: Iterable<FileReaders>): SourceGroup[] => [...files].flatMap((f) => ('layers' in f ? f.layers.flat().filter((p): p is SourceGroup => p.kind === 'group') : []))

export class RelayConnector implements KnowledgeConnector, FolderPlacesConnector {
  readonly kind = RELAY

  constructor(private readonly deps: ConnectionDeps) {}

  private relays(orgId: string): RelayPort {
    const { relays } = this.deps
    if (!relays?.enabled(orgId) || !this.deps.enabled(orgId)) throw new ConnectorError('unavailable')
    return relays
  }

  async open({ orgId, sourceId }: SyncedSource): Promise<SourceReader> {
    const relays = this.relays(orgId)
    const [row] = await this.deps.db.withOrg(
      orgId,
      (tx) => tx.named('knowledge.connections.of_source')<{ connectionId: string; settings: unknown; state: string }>`
        select c.id as "connectionId", s.settings, c.state from knowledge_sources s join knowledge_connections c on c.id = s.connection_id and c.org_id = s.org_id where s.id = ${sourceId} and s.org_id = ${orgId}`,
      { name: 'knowledge.connections.of_source' },
    )
    const settings = settingsOf(row?.settings)
    if (!row || row.state === 'paused') throw new ConnectorError('unauthorized')
    if (!settings) throw new ConnectorError('place_gone')
    const at = { orgId, connectionId: row.connectionId, source: settings.ref }
    const owners = ownersOn(orgId)
    const publishedAmong = async (items: readonly RelayItem[]) => (settings.system === 'confluence' ? this.publishedAmong(at, items) : new Set<string>())
    return {
      async changes(marker, { runId, signal }: ListOptions) {
        const listed = await relays.ask<'list'>(orgId, at.connectionId, { do: 'list', source: at.source, marker, runId }, { signal })
        if (listed.more && listed.marker === null) throw new ConnectorError('unavailable')
        const ours = await publishedAmong(listed.items)
        const items = listed.items.map((item) => (ours.has(item.attachedTo ?? item.externalId) ? { externalId: item.externalId, gone: true as const } : sourceItemOf(item, owners)))
        return { items, marker: listed.marker, more: listed.more }
      },

      async read(item, { signal }): Promise<SourceFile> {
        const read = await relays.ask<'read'>(orgId, at.connectionId, { do: 'read', source: at.source, item: { externalId: item.externalId, version: item.version }, maxBytes: RELAY_LIMITS.fileBytes }, { signal })
        const { body, version, modifiedAt, modifiedBy, contentType, stateWords, labels } = read
        return {
          body,
          ...(version === undefined ? {} : { version }),
          ...(modifiedAt === undefined ? {} : { modifiedAt: momentOf(modifiedAt) }),
          ...(modifiedBy === undefined ? {} : { modifiedBy }),
          ...(contentType === undefined ? {} : { contentType }),
          ...(stateWords === undefined ? {} : { stateWords }),
          ...labelsOf(labels),
        }
      },

      readers: (items, opts) => readersFrom(relays, { ...at, now: () => new Date(this.deps.now()) }, items, opts),
    }
  }

  /** The pages of ours among these, by their numbers. The relay says which of the spaces that it publishes to this source reads. */
  private publishedAmong({ orgId, connectionId, source }: { orgId: string; connectionId: string; source: string }, items: readonly RelayItem[]): Promise<Set<string>> {
    const pages = [...new Set(items.map((item) => item.attachedTo ?? item.externalId))]
    return this.deps.db.withOrg(
      orgId,
      async (tx) => {
        const spaces = (await relayOfConnection(tx, connectionId))?.trackers.filter((t) => t.kind === 'confluence' && t.sources?.includes(source)) ?? []
        const systems = new Set(spaces.flatMap((s) => systemAt(s.address) ?? []))
        const found = new Set<string>()
        for (const system of systems) for (const id of await pagesOfOurs(tx, system, pages)) found.add(id)
        return found
      },
      { name: 'knowledge.relay.ours' },
    )
  }

  // ── choosing ───────────────────────────────────────────────────────────────

  /** The sources of the relay as it named them last; throws when it does not ask for work now. */
  private async sources({ orgId, connectionId }: ConnectorConnection): Promise<StoredPlace[]> {
    this.relays(orgId)
    const relay = await this.deps.db.withOrg(orgId, (tx) => relayOfConnection(tx, connectionId), { name: 'knowledge.places.relay' })
    if (!relay) throw new ConnectionProblem('relay_unpaired', 'No relay was paired with this connection yet.')
    const { places, problem } = foundOf(relay, this.deps.now())
    if (problem === 'relay_unpaired' || problem === 'relay_away' || problem === 'relay_outdated') throw new ConnectionProblem(problem, 'The relay does not answer.')
    return places
  }

  async places(connection: ConnectorConnection, within: string | null, _page: string | null, _opts: CallOptions): Promise<FolderPlaces> {
    const sources = await this.sources(connection)
    // a source is chosen whole: what is in one is not looked at from here
    if (within !== null) return { places: [], next: null }
    return { places: sources.map((s): FolderPlace => ({ id: s.ref, kind: 'source', name: s.name ?? s.ref, url: null, access: s.access === 'read' ? 'read' : 'none' })), next: null }
  }

  async choose(connection: ConnectorConnection, id: string, _opts: CallOptions): Promise<ChosenPlace> {
    const source = (await this.sources(connection)).find((s) => s.ref === id)
    if (!source?.system) throw new ConnectorError('not_found')
    if (source.access !== 'read') throw new ConnectorError('blocked')
    return { settings: { ref: source.ref, system: source.system }, topFolder: null, names: [source.name ?? source.ref], url: null }
  }
}

/** Who may open each of these, as the relay says, with the people of the groups that were not read lately. */
async function readersFrom(
  relays: RelayPort,
  at: { orgId: string; connectionId: string; source: string; now(): Date },
  items: readonly ReadersAsked[],
  { signal, known, wide }: CallOptions & { known: ReadersKnown; wide: boolean },
): Promise<ReadersFound> {
  const files = new Map<string, FileReaders>()
  const groups = new Map<string, GroupRead>()
  const unknownKinds = new Set<string>()
  let stopped: ConnectorError | null = null
  const asked = (of: { items?: ReadersAsked[]; groups?: SourceGroup[] }) =>
    relays.ask<'readers'>(
      at.orgId,
      at.connectionId,
      {
        do: 'readers',
        source: at.source,
        items: (of.items ?? []).map(({ externalId, attachedTo }) => ({ externalId, attachedTo })),
        groups: (of.groups ?? []).map(({ externalId, name }) => ({ externalId, name })),
        wide,
      },
      { signal },
    )
  try {
    for (let i = 0; i < items.length && !stopped; i += RELAY_LIMITS.itemsPerReaders) {
      const found = await asked({ items: items.slice(i, i + RELAY_LIMITS.itemsPerReaders) })
      for (const kind of found.unknownKinds) unknownKinds.add(kind)
      for (const file of found.files) {
        files.set(file.externalId, 'reason' in file ? { reason: reasonOf(file.reason) } : { layers: file.layers.map((layer) => layer.map(principalOf)), ...(file.anyoneLink ? { anyoneLink: true } : {}) })
      }
      stopped = stoppedBy(found.stopped)
    }
    await readGroups(groupsOf(files.values()), known, groups, async (group) => {
      const found = await asked({ groups: [group] })
      const read = found.groups.find((g) => g.externalId === group.externalId)
      // one that the relay says nothing of lets nobody in
      if (!read) return { name: group.name, readAt: at.now(), members: [], problem: 'unread' }
      if (read.word) unknownKinds.add(read.word)
      return { name: read.name ?? group.name, readAt: at.now(), members: read.members.map(principalOf), ...(read.problem ? { problem: read.problem } : {}), ...(read.word ? { word: read.word } : {}) }
    })
  } catch (err) {
    if (!(err instanceof ConnectorError)) throw err
    // an original whose groups could not be read counts as not read: what is known of it stays
    for (const [id, file] of files) if ('layers' in file && groupsOf([file]).some((g) => !groups.has(g.externalId))) files.delete(id)
    stopped = err
  }
  return { files, groups, unknownKinds, stopped }
}
