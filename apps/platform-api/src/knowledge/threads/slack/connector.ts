/**
 * Slack (SRC-13, #916): the connector of sources of the kind `slack`, over the bot token of an app in the customer's workspace.
 * ../reader.ts says what such a source has, and how it is listed.
 *
 * **Gone.** A thread without a message, and one of a channel that the app is not in (any more): Slack says the same of a channel
 * that was deleted. Whoever takes the app out of a channel takes its threads out of Specs with it.
 */
import { KNOWLEDGE_THREAD_LIMITS } from '@nexgile/platform-client'
import type { ConnectionDeps } from '../../connections/service.ts'
import { openSourceConnection } from '../../connectors/connection-reader.ts'
import { ConnectorError, type CallOptions, type KnowledgeConnector, type SourceReader, type SyncedSource } from '../../connectors/connector.ts'
import type { ReadersAsked, ReadersFound, ReadersKnown } from '../../connectors/readers.ts'
import { ThreadReader, type ThreadGone, type ThreadSource } from '../reader.ts'
import { writeThread, type WrittenThread } from '../render.ts'
import { asThread, isClosed, isGone, namesOf, peopleIn, readThreadKey, SLACK, slackAsk, slackChannel, SlackNo, threadMessages, type SlackAsk } from './calls.ts'
import { SlackReaders } from './readers.ts'

/** 200 messages with all that Slack says of each. */
const ANSWER_MAX_BYTES = 16 * 1024 * 1024
export const SLACK_FOLDER = 'Slack threads'

/** What Slack does not answer for a reason of its own is a wait; what is about the thread is the caller's. */
const orWait = (err: unknown): never => {
  throw err instanceof SlackNo ? new ConnectorError('unavailable') : err
}

class SlackReader extends ThreadReader {
  protected readonly folder = SLACK_FOLDER
  private readonly channels = new Map<string, Promise<string | null>>()
  private readonly people: SlackReaders

  constructor(at: ThreadSource) {
    super(at)
    this.people = new SlackReaders({ ask: (signal) => this.ask(signal), workspaceId: this.workspaceId, now: at.now })
  }

  private get workspaceId(): string {
    return this.at.connection.session.config.workspaceId ?? ''
  }

  private ask(signal: AbortSignal): SlackAsk {
    return slackAsk(this.at.connection.request, signal, { maxBytes: ANSWER_MAX_BYTES })
  }

  /** What the channel is called now; null when the app may not ask. */
  private channelName(id: string, signal: AbortSignal): Promise<string | null> {
    let name = this.channels.get(id)
    if (!name) {
      name = this.at.connection
        .getIfAllowed(`/conversations.info?channel=${encodeURIComponent(id)}`, { signal })
        .then(async (answer) => (answer?.ok === true ? ((await slackChannel(async () => answer, id))?.name ?? null) : null))
      this.channels.set(id, name)
      name.catch(() => this.channels.delete(id))
    }
    return name
  }

  protected async thread(externalId: string, url: string | null, signal: AbortSignal): Promise<WrittenThread | ThreadGone> {
    const id = readThreadKey(externalId)
    if (!id) return 'deleted'
    const ask = this.ask(signal)
    try {
      const read = await threadMessages(ask, id, KNOWLEDGE_THREAD_LIMITS.messages)
      if (read.messages.length === 0) return 'deleted'
      const [people, channel] = await Promise.all([
        namesOf(ask, { connectionId: this.at.connection.connectionId, workspaceId: this.workspaceId, now: this.at.now() }, peopleIn(read.messages)),
        this.channelName(id.channel, signal),
      ])
      return writeThread(asThread({ url, channel }, read, people)) ?? 'deleted'
    } catch (err) {
      if (isGone(err)) return 'deleted'
      if (isClosed(err)) return 'no_access'
      return orWait(err)
    }
  }

  readers(items: readonly ReadersAsked[], { signal, known, wide }: CallOptions & { known: ReadersKnown; wide: boolean }): Promise<ReadersFound> {
    return this.people.of(items, known, signal, wide)
  }
}

export class SlackConnector implements KnowledgeConnector {
  readonly kind = SLACK

  constructor(private readonly connections: ConnectionDeps) {}

  async open(source: SyncedSource, { db }: { db: ConnectionDeps['db']; signal: AbortSignal }): Promise<SourceReader> {
    return new SlackReader({ connection: await openSourceConnection(this.connections, source, SLACK), source, db, now: this.connections.now })
  }
}
