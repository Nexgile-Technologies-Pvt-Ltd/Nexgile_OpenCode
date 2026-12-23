/**
 * Microsoft Teams (SRC-13, #916): the connector of sources of the kind `teams`, over the app of a bot in the customer's tenant.
 * ../reader.ts says what such a source has, and how it is listed.
 *
 * **Gone.** A thread without a message, one of a channel that was deleted, and one of a channel that the app was taken away from.
 */
import { KNOWLEDGE_THREAD_LIMITS } from '@nexgile/platform-client'
import type { ConnectionDeps } from '../../connections/service.ts'
import { openSourceConnection, textOf } from '../../connectors/connection-reader.ts'
import { ConnectorError, type CallOptions, type KnowledgeConnector, type SourceReader, type SyncedSource } from '../../connectors/connector.ts'
import { GROUP_PEOPLE_MAX } from '../../connectors/reader-rules.ts'
import { Once, type ReadersAsked, type ReadersFound, type ReadersKnown } from '../../connectors/readers.ts'
import { ThreadReader, type ThreadGone, type ThreadSource } from '../reader.ts'
import { writeThread, type WrittenThread } from '../render.ts'
import { channelMembers, channelNamePath, isClosed, isGone, readThreadKey, TEAMS, teamsAsk, TeamsNo, threadMessages, type TeamsAsk, type TeamsThreadId } from './calls.ts'
import { TeamsReaders } from './readers.ts'
import { asThread, namelessIn } from './text.ts'

/** 50 messages with all that Graph says of each. */
const ANSWER_MAX_BYTES = 16 * 1024 * 1024
export const TEAMS_FOLDER = 'Teams threads'
type Channel = Pick<TeamsThreadId, 'team' | 'channel'>
const NOBODY: ReadonlyMap<string, string> = new Map()

class TeamsReader extends ThreadReader {
  protected readonly folder = TEAMS_FOLDER
  private readonly channels = new Once<string | null>()
  private readonly names = new Once<ReadonlyMap<string, string>>()
  private readonly people: TeamsReaders

  constructor(at: ThreadSource) {
    super(at)
    this.people = new TeamsReaders({ ask: (signal) => this.ask(signal), tenantId: this.tenantId, channelName: (channel, signal) => this.channelName(channel, signal), now: at.now })
  }

  private get tenantId(): string {
    return this.at.connection.session.config.workspaceId ?? ''
  }

  private ask(signal: AbortSignal): TeamsAsk {
    return teamsAsk(this.at.connection.request, signal, { maxBytes: ANSWER_MAX_BYTES })
  }

  private channelName(at: Channel, signal: AbortSignal): Promise<string | null> {
    return this.channels.get(`${at.team}/${at.channel}`, async () => textOf((await this.at.connection.getIfAllowed(channelNamePath(at), { signal }))?.displayName))
  }

  /** What the people of the channel are called, for the messages that Graph gives without names. */
  private namesIn(at: Channel, signal: AbortSignal): Promise<ReadonlyMap<string, string>> {
    return this.names.get(`${at.team}/${at.channel}`, async () => new Map((await channelMembers(this.ask(signal), at, this.tenantId, GROUP_PEOPLE_MAX))?.map((m) => [m.id, m.name])))
  }

  protected async thread(externalId: string, url: string | null, signal: AbortSignal): Promise<WrittenThread | ThreadGone> {
    const id = readThreadKey(externalId)
    if (!id) return 'deleted'
    try {
      const read = await threadMessages(this.ask(signal), id, KNOWLEDGE_THREAD_LIMITS.messages)
      if (read.messages.length === 0) return 'deleted'
      const [named, channel] = await Promise.all([namelessIn(read.messages) ? this.namesIn(id, signal) : NOBODY, this.channelName(id, signal)])
      return writeThread(asThread({ url, channel }, read, named)) ?? 'deleted'
    } catch (err) {
      if (isGone(err)) return 'deleted'
      if (isClosed(err)) return 'no_access'
      throw err instanceof TeamsNo ? new ConnectorError('unavailable') : err
    }
  }

  readers(items: readonly ReadersAsked[], { signal, known, wide }: CallOptions & { known: ReadersKnown; wide: boolean }): Promise<ReadersFound> {
    return this.people.of(items, known, signal, wide)
  }
}

export class TeamsConnector implements KnowledgeConnector {
  readonly kind = TEAMS

  constructor(private readonly connections: ConnectionDeps) {}

  async open(source: SyncedSource, { db }: { db: ConnectionDeps['db']; signal: AbortSignal }): Promise<SourceReader> {
    return new TeamsReader({ connection: await openSourceConnection(this.connections, source, TEAMS), source, db, now: this.connections.now })
  }
}
