/**
 * The project event stream (SPC-02 step 11): `GET /api/v1/orgs/:orgId/spec-projects/:projectId/events`, Server-Sent
 * Events that tell open pages that comments, suggestions, approvals, work items or documents of a project changed.
 *
 * - One event per `spec_activity` row of the project: `{ id, type, verb, objectType, objectId, documentId?, specId?, at }`.
 *   `type` is the row's `event_type` when the change gave one, else `<object type>.changed`, the object type named
 *   as pages know it (`spec_document` → `document`, `user` → `member`, …). Never the row's data.
 * - Delivery: `recordSpecsEvent` notifies `spec_activity` with `<project_id>:<id>` in the change's transaction; each
 *   instance listens once and wakes the project's streams, which read the rows after their last id. Every stream
 *   also reads every 5 s (notifications are hints, PLT-02), so nothing is lost while the listener reconnects. In a crowd each one does that
 *   less often (`EVENTS_POLLS_IN_CROWD`), and only a few streams read at the same moment (`EVENTS_READS_AT_ONCE`).
 * - A knowledge file that was renamed, deleted, trusted, …: the streams send one `knowledge_file.changed` about the project, without
 *   the file's id, so that nobody hears of a file they cannot open. Some of these changes have an activity row (`audit/project-feed.ts`),
 *   and all of them notify `<project_id>:knowledge` (`tellKnowledgeChanged`). Of one without a row a stream that was away is not told
 *   later, because a page reads its list again when it connects. Somebody with a role on a part (SGN-7) is told of neither.
 *   Feedback that was sorted, and a theme that changed, are told the same way (`tellFeedbackChanged`, `feedback_item.changed`).
 * - Order: rows commit out of the order of their ids. An id is taken inside the change's transaction, so of two changes
 *   made at the same moment the one with the higher id may be there first. A stream therefore remembers which rows it
 *   read in the last minute (`EVENTS_LATE_MS`) and leaves out only those, never "every id below the last one": the
 *   other change is sent when its transaction commits.
 * - Resume: the SSE `id` is the highest id the stream sent; a reconnect with `Last-Event-ID` (or `?lastEventId=`) gets
 *   every row after it, and a new stream starts after the newest row. Rows below it that commit later are sent too.
 * - A page reads what it shows while its stream is being opened, and the page may be the earlier one. So a new stream says how long ago the page
 *   began to read (`?readMs=`), and starts with the rows since then: at worst the page reads once more than it had to. What has no row (the
 *   hints, and what agents do) is remembered here for a minute (`ToldLately`).
 * - A sign of life (`SPECS_STREAM_ALIVE_EVENT`) at once and every 25 s, from which a page knows that the stream reaches it and is not dead.
 * - A connection that died without a word (a train, another network, a computer that sleeps) stays open here until the system gives up on
 *   it, after a quarter of an hour. So a page names itself (`?window=`), and its new stream ends the one that it had.
 * - A page that no stream reaches asks what changed (`?once=`): the same events, then a sign of life, which says that this was all, and the end.
 * - At most 5 open streams per person and project on an instance (the 6th answers
 *   429 `limit_reached`); the route answers 401 signed out and 404 for a project of another organisation or one the
 *   person cannot see (the route's `specs.document.read`, which every role that views a project has). KB-3: the
 *   organisation's knowledge project streams too, to every member (they all read its notes).
 * - Each read checks the person's access again: a stream whose person lost the project ends, and events of documents
 *   they cannot read (a deleted spec's) are left out, apart from the delete of a project's own document (a feature,
 *   product or design document) or of an API contract of a spec that stays (DSI-1), which everyone who reads the
 *   project could read (DOC-2.2: open trees drop it; an open spec page drops the contract's tab).
 * - A crowd: when more than SPECS_EVENT_CROWD pages of the project are open here, an event says how many (`pages`), so that they do not
 *   all read again at the same moment (`packages/spec-editor/src/collab/crowd.ts`). It does not say so to the person who made the change,
 *   whose own page shows it at once, except of text that they type. For the same reason streams come back at different moments
 *   after a restart: each has a `retry` of its own.
 * - SHL-4: what agents do in the project changes without a row of the activity. The tables of their work notify `agents_at_work`
 *   themselves (migration 0466), with the project and, for a private chat, its person; the streams it is for get the named event
 *   `agents-at-work`, which holds nothing but `pages` and has no id. Whoever has a part of the project, or is a guest, never gets it. After the
 *   listener came back every stream gets one, because a notification may have been missed.
 * - SGN-7: somebody with a role on a part gets the events of their part only, so nothing tells them of the change that
 *   takes a feature or a spec out of it. Their stream remembers what the part holds, and says that their own access
 *   changed when that is something else: an open page reads its list again, and learns nothing about the rest.
 * - What somebody may do in the project also changes without a row of it: their role in the organisation decides too
 *   (`docs/specs/roles.md`), and so does a group of single sign-on. A stream remembers what its person may do and says that their own
 *   access changed when that is something else, so that an open page follows. `membership_changed` wakes the person's streams at once.
 *   What changed after the page read the project and before its stream was open is told at the opening: the page names the role it knows.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { AGENTS_AT_WORK_EVENT, SPECS_EVENT_CROWD, SPECS_EVENT_STREAMS_PER_PROJECT, SPECS_EVENTS_READ_MS_MAX, SPECS_STREAM_ALIVE_EVENT, type SpecsProjectEvent, type SpecsRole } from '@nexgile/platform-client'
import { VERBS_TOLD_IN_PROJECT } from '../../audit/project-feed.ts'
import { ApiError } from '../../http/errors.ts'
import { Turns } from '../../http/turns.ts'
import { MEMBERSHIP_CHANGED_CHANNEL, parseMembershipChange } from '../../modules/orgs/store.ts'
import type { Logger } from '../../observability/logger.ts'
import { FEEDBACK_CHANGED, KNOWLEDGE_CHANGED, SPECS_ACTIVITY_CHANNEL } from '../activity.ts'
import { allowedSpecsActions, documentAccess, findLiveDocumentProject } from '../authz.ts'

/** SHL-4: `<projectId>`, or `<projectId>:<userId>` for what is that person's alone. Sent by triggers of the database. */
export const AGENTS_AT_WORK_CHANNEL = 'agents_at_work'
/** Named, so that a page that listens for the project's changes does not take it for one. */
const agentsAtWorkMessage = (pages: number | undefined): string => `event: ${AGENTS_AT_WORK_EVENT}\ndata: ${JSON.stringify({ pages })}\n\n`
/** A name and a line of data, because a browser tells its page of nothing else. Without the space that stands before data that says something. */
const ALIVE = `event: ${SPECS_STREAM_ALIVE_EVENT}\ndata:1\n\n`

export const EVENTS_POLL_MS = 5000
/** In a crowd a stream lets up to so many of its own looks pass, less one. */
export const EVENTS_POLLS_IN_CROWD = 6
/** How long after a row was read a row with a lower id is still waited for (its transaction had not committed yet). */
export const EVENTS_LATE_MS = 60_000
/** The rows a stream remembers having read; with more in a minute, the lowest ids are taken as complete. */
export const EVENTS_READ_MEMORY = 2_000
/** The activity verbs of a document's delete, which pass although the document can no longer be read. */
const DOCUMENT_DELETES: ReadonlySet<string> = new Set(['specs.project_document.deleted', 'specs.design_document.deleted', 'specs.contract.deleted'])
export const EVENTS_HEARTBEAT_MS = 25_000
/** How long a page waits before it comes back after a drop: longer by up to so much for each stream that is open here. */
export const EVENTS_RETRY_MS = 3000
const RETRY_SPREAD_MS = 80
const RETRY_SPREAD_MAX_MS = 5000
/** Comes again and again while somebody types, and says nothing that their own page must know at once. */
const TYPED = 'specs.document.changed'
const BATCH = 200
const utf8 = new TextEncoder()

/** The stored object type of an activity row → the object type pages listen for. */
const OBJECT_TYPES: Readonly<Record<string, string>> = {
  spec_project: 'project',
  user: 'member',
  spec_project_repository: 'repository',
  spec: 'spec',
  spec_document: 'document',
  spec_suggestion: 'suggestion',
  spec_comment_thread: 'comment',
  spec_comment: 'comment',
  spec_approval: 'approval',
  spec_document_version: 'version',
  work_item: 'work_item',
  spec_phase: 'phase',
  spec_attachment: 'attachment',
}

export function streamObjectType(stored: string): string {
  return OBJECT_TYPES[stored] ?? stored.replace(/^spec_/, '')
}

interface ActivityEventRow {
  id: string
  verb: string
  objectType: string
  objectId: string
  documentId: string | null
  specId?: string | null
  eventType: string | null
  at: Date
  /** The stream's own person made the change. */
  own?: boolean
}

/** The stream event of an activity row. */
export function toProjectEvent(row: ActivityEventRow, pages?: number): SpecsProjectEvent {
  const objectType = streamObjectType(row.objectType)
  return {
    id: row.id,
    type: row.eventType ?? `${objectType}.changed`,
    verb: row.verb,
    objectType,
    objectId: row.objectId,
    ...(row.documentId ? { documentId: row.documentId } : {}),
    ...(row.specId ? { specId: row.specId } : {}),
    at: row.at.toISOString(),
    ...(pages !== undefined && (!row.own || row.verb === TYPED) ? { pages } : {}),
  }
}

/** The `retry` of a new stream: with many open streams, those that a restart ended do not all come back at the same moment. */
export const retryMs = (openHere: number, random: () => number = Math.random): number =>
  openHere <= SPECS_EVENT_CROWD ? EVENTS_RETRY_MS : EVENTS_RETRY_MS + Math.round(random() * Math.min(openHere * RETRY_SPREAD_MS, RETRY_SPREAD_MAX_MS))

/** One SSE message: `id:` (the event's own, or the one a reconnect goes on from) and the event as JSON on one `data:` line. */
export function sseMessage(e: SpecsProjectEvent, resumeFrom: string = e.id): string {
  return `id: ${resumeFrom}\ndata: ${JSON.stringify(e)}\n\n`
}

/**
 * Which rows of a project a stream has read: every id up to `floor`, and those of `read` above it. An id leaves `read`,
 * and raises the floor, `lateMs` after it was read.
 */
export class ReadRows {
  private readonly read = new Map<bigint, number>()

  constructor(
    private floorId: bigint,
    ids: readonly bigint[] = [],
    private readonly lateMs = EVENTS_LATE_MS,
    private readonly max = EVENTS_READ_MEMORY,
    private readonly now: () => number = Date.now,
  ) {
    this.add(ids)
  }

  get floor(): bigint {
    return this.floorId
  }

  /** The ids above the floor that were read, as an array of PostgreSQL. */
  get above(): string {
    return `{${[...this.read.keys()].join(',')}}`
  }

  has(id: bigint): boolean {
    return id <= this.floorId || this.read.has(id)
  }

  add(ids: readonly bigint[]): void {
    const at = this.now()
    for (const id of ids) if (id > this.floorId) this.read.set(id, at)
    let settled = this.floorId
    for (const [id, readAt] of this.read) if (at - readAt >= this.lateMs && id > settled) settled = id
    if (this.read.size > this.max) {
      const over = [...this.read.keys()].sort((a, b) => (a < b ? -1 : 1))[this.read.size - this.max - 1] as bigint
      if (over > settled) settled = over
    }
    if (settled === this.floorId) return
    this.floorId = settled
    for (const id of [...this.read.keys()]) if (id <= settled) this.read.delete(id)
  }
}

/** What changes without an activity row, by what stands in place of the row's id. */
const HINTS = {
  [KNOWLEDGE_CHANGED]: { type: 'knowledge_file.changed', verb: 'specs.knowledge.changed', objectType: 'knowledge_file' },
  [FEEDBACK_CHANGED]: { type: 'feedback_item.changed', verb: 'specs.feedback.changed', objectType: 'feedback_item' },
} as const
type Hint = keyof typeof HINTS
const isHint = (what: string): what is Hint => Object.hasOwn(HINTS, what)

const TOLD: ReadonlySet<string> = new Set(VERBS_TOLD_IN_PROJECT)
const HINT_OF: Readonly<Record<string, Hint>> = { knowledge_file: KNOWLEDGE_CHANGED, feedback_item: FEEDBACK_CHANGED, feedback_theme: FEEDBACK_CHANGED }
/** The hint that a row of the activity is told as, without the id: a file, a message or a theme that somebody changed by hand. */
const hintOf = (row: { verb: string; objectType: string }): Hint | undefined => (TOLD.has(row.verb) && Object.hasOwn(HINT_OF, row.objectType) ? HINT_OF[row.objectType] : undefined)

/** The event that says that something of the kind changed in the project; `last` is the highest id the stream sent. */
function hintEvent(hint: Hint, projectId: string, last: bigint, at: Date, pages: number | undefined): SpecsProjectEvent {
  // a project without any activity has no id to name: 1 is the lowest one there is
  return { id: (last > 0n ? last : 1n).toString(), ...HINTS[hint], objectId: projectId, at: at.toISOString(), ...(pages !== undefined ? { pages } : {}) }
}

/** The event that says that the stream's own person may do something else in the project now, for a change that has no row of it. */
export function ownAccessEvent(userId: string, last: bigint, verb: 'specs.area_member.changed' | 'specs.member.access_changed', at: Date): SpecsProjectEvent {
  return { id: (last > 0n ? last : 1n).toString(), type: 'member.changed', verb, objectType: 'member', objectId: userId, at: at.toISOString() }
}

/** 429 `limit_reached`: the person has SPECS_EVENT_STREAMS_PER_PROJECT streams of this project open here. */
export class TooManyEventStreams extends ApiError {
  constructor() {
    super('limit_reached', 'Too many open event streams for this project.', { details: { limit: 'event_streams_per_project', max: SPECS_EVENT_STREAMS_PER_PROJECT } })
    ;(this as { status: number }).status = 429
  }
}

interface Stream {
  orgId: string
  projectId: string
  userId: string
  /** The page that it belongs to, when the page named itself. */
  window: string | undefined
  /** SGN-7: whether it was opened as one that a role on a part of the project is enough for. */
  areas: boolean
  /** What that part held at the last read (`partOf`); empty when it is not known, and for every other stream. */
  part: string
  /** What the person might do in the project at the last read: its actions, in order; empty when their page knows something else. */
  allowed: string
  /** The highest id it sent, or started after: where a reconnect goes on. */
  last: bigint
  rows: ReadRows
  /** What agents do in the project changed since the last read: for everybody who sees the project, or in this person's own chat. */
  agentsAtWork: 'all' | 'own' | null
  /** What changed since the last read and is told as a hint (`tellKnowledgeChanged`, `tellFeedbackChanged`, and the rows of `hintOf`). */
  hints: Set<Hint>
  send(text: string): void
  end(): void
  closed: boolean
  reading: Promise<void> | null
  again: boolean
  timers: Array<ReturnType<typeof setInterval>>
}

export interface ProjectEventStreamsDeps {
  db: Db
  logger: Logger
  pollMs?: number
  heartbeatMs?: number
  maxPerPerson?: number
  lateMs?: number
}

/**
 * The features and specs that a person with a part of the project sees in it, as one short text (SGN-7: `tx` shows them their
 * part only); empty for everybody else, who hears of each change by its own event.
 */
async function partOf(tx: OrgTx, projectId: string, userId: string): Promise<string> {
  const [row] = await tx.named('specs.events.part')<{ part: string }>`
    select md5(coalesce(string_agg(t.id::text, ',' order by t.id), '')) as part from (
      select id from spec_documents where org_id = ${tx.orgId} and project_id = ${projectId} and kind = 'feature' and deleted_at is null
      union all
      select id from specs where org_id = ${tx.orgId} and project_id = ${projectId} and deleted_at is null) t
    having exists (select 1 from spec_project_area_features f where f.org_id = ${tx.orgId} and f.project_id = ${projectId} and f.user_id = ${userId})`
  return row?.part ?? ''
}

/**
 * So many streams read at the same moment (WLK-4). A change wakes every page of the project. With forty of them all connections of the
 * instance were busy telling the pages, and whoever opened a page waited behind that. What comes while a stream waits for its turn is read with it.
 */
export const EVENTS_READS_AT_ONCE = 4

/** What the person may do in the project now, as one text to compare; null when they cannot read it any more. */
async function accessTo(tx: OrgTx, projectId: string, userId: string) {
  // the route's own check (`document.read`, which on a project of people is everyone who can view it), so the
  // organisation's knowledge project of KB-3 streams to everyone who reads its notes
  const project = await findLiveDocumentProject(tx, projectId)
  const access = project ? await allowedSpecsActions(tx, { userId }, project) : null
  return access?.allowed.includes('document.read') ? { role: access.role, wholeProject: !access.areas && !access.guest, allowed: access.allowed.join(' ') } : null
}

/** Whose the news is: everybody's who sees the project, or one person's. */
const EVERYBODY = ''

/**
 * What was told of the projects in the last `keepMs` and has no row to read it from again, for a stream that opens a moment later: the kind of
 * news, whose it is, and when it came last. As many entries as there are kinds of news of the projects that somebody worked in lately.
 */
export class ToldLately {
  /** By `<project> <kind> <person or nobody>`, the oldest first. */
  private readonly at = new Map<string, number>()

  constructor(
    private readonly keepMs = SPECS_EVENTS_READ_MS_MAX,
    private readonly now: () => number = Date.now,
  ) {}

  get size(): number {
    return this.at.size
  }

  note(projectId: string, what: string, userId = EVERYBODY): void {
    const now = this.now()
    const key = `${projectId} ${what} ${userId}`
    this.at.delete(key)
    this.at.set(key, now)
    for (const [old, at] of this.at) {
      if (now - at <= this.keepMs) break
      this.at.delete(old)
    }
  }

  within(ms: number, projectId: string, what: string, userId = EVERYBODY): boolean {
    const at = this.at.get(`${projectId} ${what} ${userId}`)
    return at !== undefined && this.now() - at <= ms
  }
}

/** The open event streams of this instance, and the one listener that wakes them. */
export class ProjectEventStreams {
  private readonly lately = new ToldLately()
  private readonly turns = new Turns(EVENTS_READS_AT_ONCE)
  /** Since when nothing was missed of what `lately` holds; null while nobody listens. */
  private listeningSince: number | null = null
  private readonly byProject = new Map<string, Set<Stream>>()
  private readonly perPerson = new Map<string, number>()
  private listening: Promise<void> | null = null
  private unlisten: (() => Promise<void>) | null = null
  private closed = false

  constructor(private readonly deps: ProjectEventStreamsDeps) {}

  /** Open streams of a project. */
  openStreams(projectId: string): number {
    return this.byProject.get(projectId)?.size ?? 0
  }

  /** What an event says of how many pages hear it: nothing while they are few. */
  private crowdOf(projectId: string): number | undefined {
    const pages = this.openStreams(projectId)
    return pages > SPECS_EVENT_CROWD ? pages : undefined
  }

  /** The more pages, the less often each of them looks by itself: together they look about as often as a few do, and each one every half minute at least. */
  private pollsToWait(projectId: string): number {
    return Math.min(EVENTS_POLLS_IN_CROWD, Math.max(1, Math.ceil(this.openStreams(projectId) / SPECS_EVENT_CROWD)))
  }

  /**
   * A new stream for `userId` (the route checked `specs.document.read`). `after` is `Last-Event-ID` or `?lastEventId=`;
   * without it the stream starts after the project's newest row, or with those of the last `readMs` milliseconds. `role`: the one that the page
   * knows. `window`: the page, whose stream before this one is over. `once`: no stream, only what changed until now. Throws `TooManyEventStreams`.
   */
  async open(tx: OrgTx, input: { projectId: string; userId: string; after: string | null; role?: SpecsRole; readMs?: number; window?: string; once?: boolean }): Promise<ReadableStream<Uint8Array>> {
    if (this.closed) throw new ApiError('unavailable', 'The server is shutting down.')
    const key = `${input.userId}:${input.projectId}`
    const max = this.deps.maxPerPerson ?? SPECS_EVENT_STREAMS_PER_PROJECT
    this.endBefore(input)
    if (!input.once && (this.perPerson.get(key) ?? 0) >= max) throw new TooManyEventStreams()
    // an open stream hears every notification from now on (a failed listen leaves the 5 s reads)
    await this.listen()
    // the rows of the last minute that are there now, without those that the page may not have read. A row below
    // them that is not there yet belongs to a change that has not committed, and is sent when it has
    const after = input.after !== null ? BigInt(input.after) : null
    const readMs = after === null || input.once ? (input.readMs ?? 0) : 0
    const lateMs = this.deps.lateMs ?? EVENTS_LATE_MS
    const [there] = await tx.named('specs.events.newest')<{ floor: string; ids: string }>`
      select f.id::text as floor, coalesce((select string_agg(x.id::text, ',' order by x.id) from (
        select a.id from spec_activity a where a.org_id = ${tx.orgId} and a.project_id = ${input.projectId} and a.id > f.id
          and (${input.after}::bigint is null or a.id <= ${input.after}::bigint)
          and (${readMs} = 0 or a.at <= now() - make_interval(secs => ${readMs / 1000}))
        order by a.id desc limit ${EVENTS_READ_MEMORY}) x), '') as ids
      from (select coalesce((
        select b.id from spec_activity b where b.org_id = ${tx.orgId} and b.project_id = ${input.projectId}
          and b.at <= now() - make_interval(secs => ${lateMs / 1000}) and (${input.after}::bigint is null or b.id <= ${input.after}::bigint)
        order by b.id desc limit 1), 0) as id) f`
    const ids = (there?.ids ?? '').split(',').filter(Boolean).map(BigInt)
    const floor = ids.length === EVENTS_READ_MEMORY ? (ids[0] as bigint) : BigInt(there?.floor ?? '0')
    const rows = new ReadRows(floor, ids, lateMs)
    const last = after ?? ids.at(-1) ?? floor
    const areas = tx.areasOf === input.userId
    // a resumed stream does not know what the part held before, so its first read says that it changed
    const access = await accessTo(tx, input.projectId, input.userId)
    const part = areas && input.after === null && !input.once && !access?.wholeProject ? await partOf(tx, input.projectId, input.userId) : ''
    const lately = this.newsOf(input.projectId, input.userId, readMs)
    const isKnown = input.role === undefined || input.role === access?.role
    let controller: ReadableStreamDefaultController<Uint8Array> | null = null
    const stream: Stream = {
      orgId: tx.orgId,
      projectId: input.projectId,
      userId: input.userId,
      window: input.window,
      areas,
      part,
      allowed: isKnown ? access?.allowed ?? '' : '',
      last,
      rows,
      agentsAtWork: lately.agentsAtWork,
      hints: lately.hints,
      closed: false,
      reading: null,
      again: false,
      timers: [],
      send: (text) => {
        if (stream.closed || !controller) return
        try {
          controller.enqueue(utf8.encode(text))
        } catch {
          this.drop(stream)
        }
      },
      end: () => {
        if (stream.closed) return
        try {
          controller?.close()
        } catch {
          // already closed by the client
        }
        this.drop(stream)
      },
    }
    const begins = `retry: ${retryMs([...this.byProject.values()].reduce((n, of) => n + of.size, input.once ? 0 : 1))}\n: connected\n\n`
    if (input.once) {
      return new ReadableStream<Uint8Array>({
        start: (c) => {
          controller = c
          c.enqueue(utf8.encode(begins))
          void this.readAll(stream)
        },
        cancel: () => this.drop(stream),
      })
    }
    // the same page may have asked twice at the same moment
    this.endBefore(input)
    this.perPerson.set(key, (this.perPerson.get(key) ?? 0) + 1)
    const set = this.byProject.get(input.projectId) ?? new Set<Stream>()
    set.add(stream)
    this.byProject.set(input.projectId, set)
    let passed = 0
    stream.timers.push(
      setInterval(() => {
        if (++passed < this.pollsToWait(stream.projectId)) return
        passed = 0
        void this.read(stream)
      }, this.deps.pollMs ?? EVENTS_POLL_MS),
    )
    stream.timers.push(setInterval(() => stream.send(ALIVE), this.deps.heartbeatMs ?? EVENTS_HEARTBEAT_MS))
    return new ReadableStream<Uint8Array>({
      start: (c) => {
        controller = c
        c.enqueue(utf8.encode(begins + ALIVE))
        // a resumed stream sends what it missed at once, and a page that knows another role hears that it is over
        if (input.after !== null || !isKnown || readMs > 0) void this.read(stream)
      },
      cancel: () => this.drop(stream),
    })
  }

  /** The stream that this page had: its connection has ended, or died without a word. */
  private endBefore({ projectId, userId, window, once }: { projectId: string; userId: string; window?: string; once?: boolean }): void {
    if (window === undefined || once) return
    for (const stream of [...(this.byProject.get(projectId) ?? [])]) if (stream.userId === userId && stream.window === window) stream.end()
  }

  /** What came without a row in the last `readMs`; everything that may have come, when nobody listened for a part of that time. */
  private newsOf(projectId: string, userId: string, readMs: number): Pick<Stream, 'agentsAtWork' | 'hints'> {
    const hints = Object.keys(HINTS) as Hint[]
    if (readMs === 0) return { agentsAtWork: null, hints: new Set<Hint>() }
    if (this.listeningSince === null || Date.now() - this.listeningSince < readMs) return { agentsAtWork: 'all', hints: new Set(hints) }
    const isOwn = this.lately.within(readMs, projectId, AGENTS_AT_WORK_CHANNEL, userId)
    return {
      agentsAtWork: isOwn ? 'own' : this.lately.within(readMs, projectId, AGENTS_AT_WORK_CHANNEL) ? 'all' : null,
      hints: new Set(hints.filter((hint) => this.lately.within(readMs, projectId, hint))),
    }
  }

  private drop(stream: Stream): void {
    if (stream.closed) return
    stream.closed = true
    for (const t of stream.timers) clearInterval(t)
    const set = this.byProject.get(stream.projectId)
    // an answer that is no stream was never counted
    if (!set?.delete(stream)) return
    if (set.size === 0) this.byProject.delete(stream.projectId)
    const key = `${stream.userId}:${stream.projectId}`
    const n = (this.perPerson.get(key) ?? 1) - 1
    if (n <= 0) this.perPerson.delete(key)
    else this.perPerson.set(key, n)
  }

  private listen(): Promise<void> {
    this.listening ??= Promise.all([
      this.deps.db.listen(SPECS_ACTIVITY_CHANNEL, (payload) => this.notified(payload)),
      this.deps.db.listen(AGENTS_AT_WORK_CHANNEL, (payload) => this.agentsAtWork(payload), { onListen: () => this.agentsAtWorkEverywhere() }),
      this.deps.db.listen(MEMBERSHIP_CHANGED_CHANNEL, (payload) => this.membershipChanged(payload)),
    ])
      .then((subs) => {
        this.listeningSince = Date.now()
        this.unlisten = async () => {
          for (const sub of subs) await sub.unlisten()
        }
      })
      .catch((err: unknown) => {
        this.deps.logger.warn('Event streams cannot listen for activity; they read every 5 s', {
          event: 'specs.events.listen_failed',
          error_message: err instanceof Error ? err.message.slice(0, 300) : 'error',
        })
        // try again with the next stream
        this.listening = null
      })
    return this.listening
  }

  private notified(payload: string): void {
    const m = /^([0-9a-f-]{36}):([1-9][0-9]{0,18}|[a-z]+)$/i.exec(payload)
    if (!m) return
    const what = m[2] as string
    const projectId = (m[1] as string).toLowerCase()
    const streams = this.byProject.get(projectId) ?? []
    if (/^[1-9]/.test(what)) {
      const id = BigInt(what)
      for (const stream of streams) if (!stream.rows.has(id)) void this.read(stream)
    } else if (isHint(what)) {
      this.lately.note(projectId, what)
      for (const stream of streams) {
        stream.hints.add(what)
        void this.read(stream)
      }
    }
  }

  /** The next read finds out what it means for the project. */
  private membershipChanged(payload: string): void {
    const of = parseMembershipChange(payload)
    if (!of) return
    for (const set of this.byProject.values()) {
      for (const stream of set) if (stream.orgId === of.orgId && (of.userId === null || stream.userId === of.userId)) void this.read(stream)
    }
  }

  private agentsAtWork(payload: string): void {
    const [projectId = '', userId] = payload.split(':')
    this.lately.note(projectId, AGENTS_AT_WORK_CHANNEL, userId)
    for (const stream of this.byProject.get(projectId) ?? []) if (userId === undefined || stream.userId === userId) this.tellAgentsAtWork(stream, userId === undefined ? 'all' : 'own')
  }

  /** The listener is there again: what came while it was away nobody knows. */
  private agentsAtWorkEverywhere(): void {
    if (this.listeningSince !== null) this.listeningSince = Date.now()
    for (const set of this.byProject.values()) for (const stream of set) this.tellAgentsAtWork(stream, 'all')
  }

  /** With the next read, which checks whether the person may still see the project. */
  private tellAgentsAtWork(stream: Stream, whose: 'all' | 'own'): void {
    if (stream.agentsAtWork !== 'own') stream.agentsAtWork = whose
    void this.read(stream)
  }

  /** Reads and sends the rows the stream has not read (one read at a time; a call during a read reads once more). */
  private read(stream: Stream): Promise<void> {
    if (stream.closed) return Promise.resolve()
    if (stream.reading) {
      stream.again = true
      return stream.reading
    }
    stream.reading = (async () => {
      try {
        do {
          const more = await this.turns.run(async () => {
            // all that was told until now is in this read
            stream.again = false
            return stream.closed ? false : this.readOnce(stream)
          })
          if (more) stream.again = true
        } while (stream.again && !stream.closed)
      } catch (err) {
        this.deps.logger.warn('Event stream read failed (read again in 5 s)', { event: 'specs.events.read_failed', project_id: stream.projectId, err })
      } finally {
        stream.reading = null
      }
    })()
    return stream.reading
  }

  /** For an answer that is no stream: all that there is, and then the end. Without the sign of life the page knows that it has not heard all. */
  private async readAll(stream: Stream): Promise<void> {
    try {
      while (await this.turns.run(async () => !stream.closed && this.readOnce(stream)));
      stream.send(ALIVE)
    } catch (err) {
      this.deps.logger.warn('What changed in a project could not be read (the page asks again)', { event: 'specs.events.read_failed', project_id: stream.projectId, err })
    }
    stream.end()
  }

  /** One batch; true when there may be more. */
  private async readOnce(stream: Stream): Promise<boolean> {
    const { agentsAtWork } = stream
    stream.agentsAtWork = null
    const out = await this.deps.db.withOrg(
      stream.orgId,
      async (tx) => {
        const access = await accessTo(tx, stream.projectId, stream.userId)
        if (!access) return null
        const rows = await tx.named('specs.events.read')<ActivityEventRow>`
          select id::text as id, verb, object_type as "objectType", object_id as "objectId", document_id as "documentId", spec_id as "specId", event_type as "eventType", at,
            actor_user_id is not distinct from ${stream.userId}::uuid as own
          from spec_activity a
          where org_id = ${tx.orgId} and project_id = ${stream.projectId} and id > ${stream.rows.floor.toString()}::bigint
            and id not in (select unnest(${stream.rows.above}::bigint[]))
          order by a.id limit ${BATCH}`
        const readable = new Map<string, boolean>()
        for (const r of rows) {
          if (r.documentId && !readable.has(r.documentId)) readable.set(r.documentId, (await documentAccess(tx, { userId: stream.userId }, r.documentId)) !== 'none')
        }
        // DOC-2.2: the delete of a project's own document (a feature, product or design document, read by everyone
        // who reads the project) still reaches its pages, so an open feature tree drops it at once, and so does an API
        // contract's (DSI-1) while its spec is there; that document's other rows stay left out
        const deletes = new Set<string>()
        for (const r of rows) {
          if (!r.documentId || readable.get(r.documentId) || !DOCUMENT_DELETES.has(r.verb)) continue
          const [gone] = await tx.named('specs.events.project_document_deleted')<{ id: string }>`
            select d.id from spec_documents d left join specs s on s.id = d.spec_id
            where d.org_id = ${tx.orgId} and d.id = ${r.documentId} and d.project_id = ${stream.projectId} and d.deleted_at is not null
              and (d.spec_id is null or (d.kind = 'contract' and s.deleted_at is null))`
          if (gone) deletes.add(r.id)
        }
        return { rows, readable, deletes, ...access, part: stream.areas && !access.wholeProject ? await partOf(tx, stream.projectId, stream.userId) : '' }
      },
      { userId: stream.userId, areas: stream.areas, name: 'specs.events.read' },
    )
    if (stream.closed) return false
    if (!out) {
      // the person lost the project (removed, archived): the stream ends; a reconnect answers 404
      stream.end()
      return false
    }
    stream.rows.add(out.rows.map((r) => BigInt(r.id)))
    const pages = this.crowdOf(stream.projectId)
    const ownHints = new Set<Hint>()
    for (const r of out.rows) {
      const id = BigInt(r.id)
      if (id > stream.last) stream.last = id
      if (r.documentId && !out.readable.get(r.documentId) && !out.deletes.has(r.id)) continue
      const hint = hintOf(r)
      if (hint) {
        stream.hints.add(hint)
        if (r.own) ownHints.add(hint)
        continue
      }
      stream.send(sseMessage(toProjectEvent(r, pages), stream.last.toString()))
    }
    const hints = [...stream.hints]
    stream.hints.clear()
    // SGN-7: somebody with a part of the project is not told that something changed outside of it
    if (out.part === '') for (const hint of hints) stream.send(sseMessage(hintEvent(hint, stream.projectId, stream.last, new Date(), ownHints.has(hint) ? undefined : pages), stream.last.toString()))
    const tellOwnAccess = (verb: Parameters<typeof ownAccessEvent>[2]) => stream.send(sseMessage(ownAccessEvent(stream.userId, stream.last, verb, new Date()), stream.last.toString()))
    if (stream.part !== out.part) {
      stream.part = out.part
      tellOwnAccess('specs.area_member.changed')
    }
    if (stream.allowed !== out.allowed) {
      stream.allowed = out.allowed
      // a role that was given in the project has said so itself
      if (!out.rows.some((r) => r.objectType === 'user' && r.objectId === stream.userId)) tellOwnAccess('specs.member.access_changed')
    }
    if (agentsAtWork && out.wholeProject) stream.send(agentsAtWorkMessage(agentsAtWork === 'own' ? undefined : pages))
    return out.rows.length === BATCH
  }

  /** Ends every stream (shutdown). */
  async close(): Promise<void> {
    this.closed = true
    for (const set of [...this.byProject.values()]) for (const s of [...set]) s.end()
    await this.unlisten?.().catch(() => undefined)
  }
}
