/**
 * The made-up part of Vertex AI that keeps conversations (REM-1), as strict as the real one. Read on 30 December 2026 in the description of its interface,
 * https://aiplatform.googleapis.com/$discovery/rest?version=v1 (projects.locations.reasoningEngines.sessions).
 */
type Json = Record<string, unknown>
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)

export class Refused extends Error {
  constructor(readonly status: number, readonly word: string, message: string) {
    super(message)
  }
}
export const refuseUnless = (is: boolean, status: number, word: string, message: string): void => {
  if (!is) throw new Refused(status, word, message)
}
const invalid = (is: boolean, message: string): void => refuseUnless(is, 400, 'INVALID_ARGUMENT', message)
const onlyWith = (body: Json, ...names: string[]): void => {
  const other = Object.keys(body).find((name) => !names.includes(name))
  invalid(other === undefined, `Invalid JSON payload received. Unknown name "${other}": Cannot find field.`)
}

const DAY_MS = 86_400_000
const ID = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/
const LABEL = /^[a-z0-9_-]{0,63}$/
/** RFC 3339, with up to nine places behind the second. */
const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,9})?(Z|[+-]\d\d:\d\d)$/

export interface MadeUpEvent {
  id: string
  author: string
  invocationId: string
  /** When it was said, as whoever wrote it says. */
  at: number
  /** The parts of its content. */
  parts: Json[]
  eventMetadata?: Json
  /** From then on somebody sees it. */
  shownAt: number
}
export interface MadeUpSession {
  id: string
  userId: string
  labels: Record<string, string>
  state: Json
  endsAt: number
  madeAt: number
  goneAt: number | null
  events: MadeUpEvent[]
}

/** What it does otherwise than somebody would wish. */
export interface MadeUpSessionFaults {
  /** The account has no right to it. */
  forbidden: boolean
  /** It does the next so many changes, and its answer to them is lost. */
  losesAnswers: number
  /** So long nobody sees a new event. */
  showsLateMs: number
  /** So long it still shows a session that was deleted. Infinity: it only says that it has deleted it. */
  deletesLateMs: number
  /** It writes this in place of a text. */
  changes: ((text: string) => string) | null
  /** It does not take a text for which this is true. */
  refuses: ((text: string) => boolean) | null
  /** So many events or sessions stand in a page at most. */
  pageSize: number
}

export interface MadeUpSessions {
  does: MadeUpSessionFaults
  all: Map<string, MadeUpSession>
  answer(method: string, path: string, query: URLSearchParams, body: Json): Json
  /** Those that somebody sees. */
  shown(): MadeUpSession[]
  /** What somebody reads in a session, in the order of the times: `author: text`. */
  read(id: string): string[]
  /** Another agent goes on with the conversation there. */
  say(id: string, said: { author: string; text: string; at?: number; mark?: string } & Partial<Pick<MadeUpEvent, 'parts' | 'eventMetadata'>>): string
}

export function madeUpSessions({ parent, now, operation }: { parent: string; now: () => number; operation(id: string, response: Json): Json }): MadeUpSessions {
  const does: MadeUpSessionFaults = { forbidden: false, losesAnswers: 0, showsLateMs: 0, deletesLateMs: 0, changes: null, refuses: null, pageSize: 100 }
  const all = new Map<string, MadeUpSession>()
  let last = 0
  const isShown = ({ goneAt, endsAt }: MadeUpSession): boolean => (goneAt === null || goneAt > now()) && endsAt > now()
  const time = (at: number): string => new Date(at).toISOString()
  const shape = (one: MadeUpSession): Json => ({ name: `${parent}/sessions/${one.id}`, createTime: time(one.madeAt), updateTime: time(one.events.at(-1)?.at ?? one.madeAt), userId: one.userId, labels: one.labels, sessionState: one.state, expireTime: time(one.endsAt) })
  const shapeOf = (session: string, { id, author, invocationId, at, parts, eventMetadata }: MadeUpEvent): Json => ({ name: `${parent}/sessions/${session}/events/${id}`, author, invocationId, timestamp: time(at), content: { role: author === 'user' ? 'user' : 'model', parts }, ...(eventMetadata && { eventMetadata }) })
  const seen = ({ events }: MadeUpSession): MadeUpEvent[] => events.filter(({ shownAt }) => shownAt <= now()).toSorted((one, other) => one.at - other.at)
  /** The work is done, and nobody hears of it. */
  const done = (answer: Json): Json => {
    if (does.losesAnswers > 0) {
      does.losesAnswers--
      throw new Refused(503, 'UNAVAILABLE', 'The service is currently unavailable.')
    }
    return answer
  }
  function endIn({ expireTime }: Json): number {
    const endsAt = typeof expireTime === 'string' && TIME.test(expireTime) ? Date.parse(expireTime) : Number.NaN
    invalid(endsAt >= now() + DAY_MS, 'expire_time must be at least 24 hours in the future.')
    return endsAt
  }
  function pageOf<T>(some: readonly T[], query: URLSearchParams): { some: T[]; next: Json } {
    const [size, from] = [Number(query.get('pageSize') ?? 100), Number(query.get('pageToken') ?? 0)]
    invalid(Number.isInteger(size) && size >= 1 && size <= 100, 'page_size must be between 1 and 100.')
    invalid(Number.isInteger(from) && from >= 0, 'Invalid page_token.')
    const to = from + Math.min(size, does.pageSize)
    return { some: some.slice(from, to), next: to < some.length ? { nextPageToken: String(to) } : {} }
  }

  function begin(query: URLSearchParams, body: Json): Json {
    onlyWith(body, 'name', 'userId', 'displayName', 'labels', 'sessionState', 'expireTime', 'ttl')
    const id = query.get('sessionId') ?? String(++last)
    invalid(ID.test(id), 'session_id')
    const { userId, labels = {}, sessionState = {} } = body
    invalid(typeof userId === 'string' && userId !== '' && userId.length <= 128, 'user_id is required.')
    invalid(isObject(labels) && Object.keys(labels).length <= 64 && Object.entries(labels).every(([name, value]) => /^[a-z]/.test(name) && LABEL.test(name) && typeof value === 'string' && LABEL.test(value)), 'labels')
    invalid(isObject(sessionState), 'session_state')
    const endsAt = endIn(body)
    const before = all.get(id)
    refuseUnless(!before || !isShown(before), 409, 'ALREADY_EXISTS', `Session ${id} already exists.`)
    const one: MadeUpSession = { id, userId: userId as string, labels: labels as Record<string, string>, state: sessionState as Json, endsAt, madeAt: now(), goneAt: null, events: [] }
    all.set(id, one)
    return done(operation(id, shape(one)))
  }
  function append(one: MadeUpSession, body: Json): Json {
    onlyWith(body, 'name', 'author', 'invocationId', 'timestamp', 'content', 'eventMetadata', 'actions', 'errorCode', 'errorMessage', 'rawEvent')
    const { author, invocationId, timestamp, content, eventMetadata } = body
    invalid(typeof author === 'string' && author !== '', 'author is required.')
    invalid(typeof invocationId === 'string' && invocationId !== '', 'invocation_id is required.')
    invalid(typeof timestamp === 'string' && TIME.test(timestamp), 'timestamp is required.')
    invalid(isObject(content) && (content.role === 'user' || content.role === 'model') && Array.isArray(content.parts) && content.parts.length > 0, 'content')
    const parts = ((content as Json).parts as Json[]).map((part) => {
      invalid(isObject(part) && typeof part.text === 'string' && part.text !== '', 'content.parts')
      invalid(does.refuses?.(part.text as string) !== true, 'The content is not allowed.')
      return { ...part, text: does.changes?.(part.text as string) ?? part.text }
    })
    one.events.push({ id: String(7_000_000 + ++last), author: author as string, invocationId: invocationId as string, at: Date.parse(timestamp as string), parts, ...(isObject(eventMetadata) && { eventMetadata }), shownAt: now() + does.showsLateMs })
    return done({})
  }

  return {
    does, all,
    shown: () => [...all.values()].filter(isShown),
    read: (id) => seen(all.get(id) ?? ({ events: [] } as unknown as MadeUpSession)).map(({ author, parts }) => `${author}: ${parts.map(({ text }) => String(text)).join('')}`),
    say(id, { author, text, at = now(), mark = `turn-${++last}`, parts = [{ text }], eventMetadata }) {
      const event: MadeUpEvent = { id: String(7_000_000 + ++last), author, invocationId: mark, at, parts, ...(eventMetadata && { eventMetadata }), shownAt: now() }
      all.get(id)!.events.push(event)
      return event.id
    },
    answer(method, path, query, body) {
      refuseUnless(!does.forbidden, 403, 'PERMISSION_DENIED', "Permission 'aiplatform.sessions.create' denied on resource (or it may not exist).")
      if (path === '/sessions') {
        if (method === 'POST') return begin(query, body)
        const [, area] = /^labels\.area="([a-z0-9_-]+)"$/.exec(query.get('filter') ?? '') ?? []
        invalid(method === 'GET' && (area !== undefined || !query.has('filter')), 'filter')
        const { some, next } = pageOf([...all.values()].filter((one) => isShown(one) && (area === undefined || one.labels.area === area)), query)
        return some.length === 0 ? {} : { sessions: some.map(shape), ...next }
      }
      const [, id, more = ''] = /^\/sessions\/([^/:]+)(\/events|:appendEvent)?$/.exec(path) ?? []
      const one = id === undefined ? undefined : all.get(decodeURIComponent(id))
      refuseUnless(one !== undefined && isShown(one), 404, 'NOT_FOUND', `Session ${id} not found.`)
      const what = `${method} ${more}`
      if (what === 'POST :appendEvent') return append(one!, body)
      if (what === 'GET /events') {
        const order = query.get('orderBy')
        invalid(order === null || order === 'timestamp' || order === 'timestamp desc', 'order_by')
        const events = order === 'timestamp desc' ? seen(one!).toReversed() : seen(one!)
        const { some, next } = pageOf(events, query)
        return some.length === 0 ? {} : { sessionEvents: some.map((event) => shapeOf(one!.id, event)), ...next }
      }
      if (what === 'GET ') return shape(one!)
      if (what === 'DELETE ') {
        one!.goneAt ??= now() + does.deletesLateMs
        return done(operation(one!.id, {}))
      }
      invalid(what === 'PATCH ' && query.get('updateMask') === 'expireTime', 'update_mask')
      onlyWith(body, 'expireTime')
      one!.endsAt = endIn(body)
      return done(shape(one!))
    },
  }
}
