/**
 * KNW-6 (#1945): the connector of the sources that a project's meetings come from, one for each place where people have them. What it has are
 * the meetings that people's choices brought to the project (`knowledge_meetings`, look.ts); nothing else is ever read.
 *
 * **With whose account.** That of the person whose choice brought the meeting; once they are signed out, that of another one whose choice
 * brought it too. While nobody is signed in, the file stays as it is.
 *
 * **A place that asks for time** gets it: neither a look nor a sync asks with that account before.
 *
 * **In whose folders.** They stand among those of the people (../tree/store.ts), who may give them other names and places: a meeting goes to
 * where the last one of its series is.
 *
 * **As it is there.** A meeting is followed for 25 days: another stretch makes a new version of the file, and a transcript that was deleted
 * there goes here too, as with every other source (../sync-withdrawal.ts). Afterwards the copy stays. Google itself keeps the lines for
 * 30 days, and that they went is then nobody's decision.
 *
 * **One that the place does not give** stays as it is and is asked for with the next run; the others go on (SWI-3, #2273).
 *
 * Names of meetings and people, and what was said, are in no log line, no audit row and no error.
 */
import type { OrgTx } from '@nexgile/db'
import { type MeetingConnectionKind } from '@nexgile/platform-client'
import { eachAtOnce } from '../at-once.ts'
import { BusyProblem, ConnectionProblem } from '../connections/kinds.ts'
import type { ConnectionDeps } from '../connections/service.ts'
import { openSourceConnection, type SourceConnection } from '../connectors/connection-reader.ts'
import { type CallOptions, ConnectorError, type KnowledgeConnector, type ListOptions, type SourceChange, type SourceFile, type SourceItem, type SourcePage, type SourceReader, type SyncedSource, type WentAway } from '../connectors/connector.ts'
import { SignInNeeded } from '../systems/people.ts'
import { againAt } from './look.ts'
import type { TranscriptThere } from './place.ts'
import { withMeetingsOf } from './places.ts'
import { fileNameOf, folderOf, TRANSCRIPT_TYPE, transcriptOf, versionOf } from './render.ts'
import { accountsFor, anyMeetingDue, askedForTime, foldersNow, forgetMeetingsWithoutFile, type MeetingToRead, meetingsRead, meetingsToRead, meetingToRead } from './store.ts'
import { TranscriptsOff } from './teams.ts'

const PER_PAGE = 10
const AT_ONCE = 3
/** So many meetings that the place does not give, and none that it does: it is away. */
const AWAY = 3
/** A run that came for a new meeting reads the others only when they were not looked at for so long. */
const WHOLE_EVERY_MS = 55 * 60_000

interface Marker {
  lookedAt: number | null
  run?: { after: string; whole: boolean; began: number }
}
type Read = Exclude<TranscriptThere, 'closed' | 'off'> | 'nobody'

export class MeetingReader implements SourceReader {
  constructor(
    private readonly at: { kind: MeetingConnectionKind; connection: SourceConnection; source: SyncedSource; deps: ConnectionDeps },
  ) {}

  private stored<T>(what: string, work: (tx: OrgTx) => Promise<T>): Promise<T> {
    return this.at.deps.db.withOrg(this.at.source.orgId, work, { name: `knowledge.meetings.${what}` })
  }

  /** `work` with the transcript as the first account finds it that may read it; `nobody`: none of them can now. */
  private async with<T>(meeting: MeetingToRead, signal: AbortSignal, work: (found: Read) => Promise<T>): Promise<T> {
    const { kind, connection, source, deps } = this.at
    for (const { userId, waitsUntil } of await this.stored('accounts', (tx) => accountsFor(tx, source.sourceId, meeting))) {
      const wait = (waitsUntil?.getTime() ?? 0) - deps.now()
      if (wait > 0) throw new ConnectorError('throttled', { retryAfter: String(Math.ceil(wait / 1000)) })
      try {
        const done = await withMeetingsOf(deps, { orgId: source.orgId, connectionId: connection.connectionId, userId, kind }, signal, async (meetings) => {
          const found = await meetings.transcript(meeting)
          return found === 'closed' || found === 'off' ? null : { result: await work(found) }
        })
        if (done) return done.result
      } catch (err) {
        if (err instanceof SignInNeeded || err instanceof TranscriptsOff) continue
        if (err instanceof BusyProblem) {
          if (err.code === 'too_many_requests') await this.stored('asked_for_time', (tx) => askedForTime(tx, connection.connectionId, userId, againAt(err.retryAfter, new Date(deps.now()))))
          throw new ConnectorError('throttled', { retryAfter: err.retryAfter })
        }
        // one that has to do with this person's account is no end of the source
        if (err instanceof ConnectionProblem) throw new ConnectorError('unavailable')
        throw err
      }
    }
    return work('nobody')
  }

  async changes(marker: string | null, { signal, runId }: ListOptions): Promise<SourcePage> {
    const { source, deps } = this.at
    const at: Marker = marker === null ? { lookedAt: null } : JSON.parse(marker)
    const began = deps.now()
    const run = at.run ?? { whole: at.lookedAt === null || began - at.lookedAt >= WHOLE_EVERY_MS || !(await this.stored('any_due', (tx) => anyMeetingDue(tx, source.sourceId))), began }
    const meetings = await this.stored('to_read', (tx) => meetingsToRead(tx, source.sourceId, { runId, after: at.run?.after ?? null, whole: run.whole, now: new Date(began), limit: PER_PAGE }))
    const folders = await this.stored('folders', (tx) => foldersNow(tx, source.sourceId, meetings.map((m) => m.id)))
    const failed = new Set<string>()
    const items = await eachAtOnce(meetings, AT_ONCE, async (meeting) => {
      try {
        return await this.with(meeting, signal, async (found) => itemOf(meeting, found, folders.get(meeting.id)))
      } catch (err) {
        if (!(err instanceof ConnectorError) || err.code !== 'unavailable') throw err
        failed.add(meeting.id)
        if (failed.size >= AWAY && failed.size === meetings.length) throw err
        return null
      }
    })
    const changes = items.filter((item) => item !== null)
    await this.stored('read', async (tx) => {
      await meetingsRead(tx, source.sourceId, runId, meetings.flatMap((m) => (failed.has(m.id) ? [] : [m.id])))
      await forgetMeetingsWithoutFile(tx, source.sourceId, changes.flatMap((c) => ('gone' in c ? [c.externalId] : [])))
    })
    const last = meetings.at(-1)
    if (last && meetings.length === PER_PAGE) return { items: changes, marker: JSON.stringify({ lookedAt: at.lookedAt, run: { ...run, after: last.id } } satisfies Marker), more: true }
    return { items: changes, marker: JSON.stringify({ lookedAt: run.whole ? run.began : at.lookedAt } satisfies Marker), more: false }
  }

  async read(item: SourceItem, { signal }: CallOptions): Promise<SourceFile> {
    const meeting = await this.stored('one', (tx) => meetingToRead(tx, this.at.source.sourceId, item.externalId))
    if (!meeting) throw new ConnectorError('not_found')
    return this.with(meeting, signal, async (found) => {
      if (found === 'nobody') throw new ConnectorError('blocked')
      if (typeof found === 'string') throw new ConnectorError('not_found')
      const { vtt } = await transcriptOf(found.parts)
      return { body: new Blob([vtt]).stream(), version: versionOf(found.parts), modifiedAt: meeting.endedAt }
    })
  }

  async whyGone({ externalId }: { externalId: string }, { signal }: CallOptions): Promise<WentAway | null> {
    const meeting = await this.stored('one', (tx) => meetingToRead(tx, this.at.source.sourceId, externalId))
    return meeting && this.with(meeting, signal, async (found) => (found === 'gone' || found === 'none' ? 'deleted' : null))
  }
}

/** Null: as it is here, nobody can say more now. */
function itemOf(meeting: MeetingToRead, found: Read, folder: string[] = folderOf(meeting.series)): SourceChange | null {
  const { externalId } = meeting
  if (found === 'gone' || found === 'none') return { externalId, gone: true }
  if (typeof found === 'string') return null
  return { externalId, name: fileNameOf(meeting), folderPath: folder, url: found.url ?? meeting.url, version: versionOf(found.parts), modifiedAt: meeting.endedAt, contentType: TRANSCRIPT_TYPE, sizeBytes: null }
}

export class MeetingsConnector implements KnowledgeConnector {
  constructor(
    readonly kind: MeetingConnectionKind,
    private readonly connections: ConnectionDeps,
  ) {}

  async open(source: SyncedSource, { db }: { db: ConnectionDeps['db']; signal: AbortSignal }): Promise<SourceReader> {
    return new MeetingReader({ kind: this.kind, connection: await openSourceConnection(this.connections, source, this.kind), source, deps: { ...this.connections, db } })
  }
}
