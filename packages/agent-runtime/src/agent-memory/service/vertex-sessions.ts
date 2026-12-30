/**
 * Vertex AI Sessions as a second place of the conversations of an area (REM-1), over its HTTP interface. Read on 30 December 2026 in the description of the
 * interface itself, https://aiplatform.googleapis.com/$discovery/rest?version=v1 (projects.locations.reasoningEngines.sessions), and
 * https://docs.cloud.google.com/agent-builder/agent-engine/sessions/overview.
 *
 * - A conversation is a session, and each message and each answer is an event of it. An event has an author, `user` or the name of an agent, and the
 *   time at which it was said. A list has them in the order of these times, whenever they came.
 * - The id of a session is ours, so one whose answer was lost is not there twice. An event has none that we can choose. What we write is known again by
 *   its `invocationId`.
 * - An event stays as it is until its session goes. The service forgets a session by itself at a time that we say, and not within its first day.
 */
import { isObject, type Json, notAsDescribed, objectsIn } from './http.ts'
import { nameOfOwner } from './owners.ts'
import type { StandingMessage, TalkService } from './talks.ts'
import { engineOf, noEngine, vertexApi, type VertexOptions } from './vertex-api.ts'

const PAGE = 100
const DAY_MS = 86_400_000
/** This Runtime deletes it when its time is over. The service does it by itself only when that was not possible for two days. */
const GRACE_MS = 2 * DAY_MS
/** The service takes no time that is nearer than a day. */
const LEAST_MS = DAY_MS + 3_600_000
const FORBIDDEN = 'It does not let the Runtime read and write conversations: its account needs the second role that the guide names, in this project'

export function vertexSessions({ address, signIn, fetch, ...engine }: VertexOptions, now: () => number = Date.now): TalkService {
  const parent = engineOf(engine)
  const nameOf = (id: string): string => `${parent}/sessions/${encodeURIComponent(id)}`
  const { send, ask, done, problem } = vertexApi({ address, signIn, fetch, forbidden: FORBIDDEN })
  const end = (until: Date): string => new Date(Math.max(until.getTime() + GRACE_MS, now() + LEAST_MS)).toISOString()
  /** A session of another area is not ours to see. */
  const isOurs = (space: string, { labels }: Json): boolean => isObject(labels) && labels.area === space

  return {
    async check(signal) {
      if ((await ask('GET', `${parent}/sessions?pageSize=1`, null, signal)) === null) throw noEngine()
    },
    async begin(space, { id, person, package: name, agent, until }, signal) {
      const answer = await send('POST', `${parent}/sessions?sessionId=${encodeURIComponent(id)}`, {
        userId: nameOfOwner(space, person), labels: { area: space, from: 'nexgile-runtime' }, sessionState: { 'nexgile:package': name, 'nexgile:agent': agent }, expireTime: end(until),
      }, signal)
      if (answer.status === 409) return false
      if (answer.status === 404) throw noEngine()
      if (answer.status < 200 || answer.status > 299) throw problem(answer)
      await done(answer.json ?? {}, signal)
      return true
    },
    async add(_space, id, { author, mark, text, at }, signal) {
      const event = { author, invocationId: mark, timestamp: at.toISOString(), content: { role: author === 'user' ? 'user' : 'model', parts: [{ text }] } }
      return (await ask('POST', `${nameOf(id)}:appendEvent`, event, signal)) !== null
    },
    async keepUntil(_space, id, until, signal) {
      return (await ask('PATCH', `${nameOf(id)}?updateMask=expireTime`, { expireTime: end(until) }, signal)) !== null
    },
    async messages(_space, id, after, signal) {
      const query = new URLSearchParams({ pageSize: String(PAGE), orderBy: 'timestamp desc', ...(after !== null && { pageToken: after }) })
      const answer = await ask('GET', `${nameOf(id)}/events?${query}`, null, signal)
      if (answer === null) return null
      const events = answer.sessionEvents === undefined ? [] : objectsIn(answer.sessionEvents)
      if (!events) throw notAsDescribed('Its list of events')
      return { messages: events.flatMap((event) => standing(id, event) ?? []), next: tokenIn(answer) }
    },
    isThere: async (_space, id, signal) => (await ask('GET', nameOf(id), null, signal)) !== null,
    async delete(_space, id, signal) {
      const answer = await ask('DELETE', nameOf(id), null, signal)
      if (answer !== null) await done(answer, signal)
    },
    async list(space, after, signal) {
      const query = new URLSearchParams({ pageSize: String(PAGE), filter: `labels.area="${space}"`, ...(after !== null && { pageToken: after }) })
      const answer = await ask('GET', `${parent}/sessions?${query}`, null, signal)
      if (answer === null) throw noEngine()
      const sessions = answer.sessions === undefined ? [] : objectsIn(answer.sessions)
      if (!sessions) throw notAsDescribed('Its list of sessions')
      return { ids: sessions.filter((session) => isOurs(space, session)).map(({ name }) => lastOf(name)), next: tokenIn(answer) }
    },
    whereIs: (space, id, person) => ({ address: nameOf(id), person: nameOfOwner(space, person) }),
  }
}

const tokenIn = ({ nextPageToken }: Json): string | null => (typeof nextPageToken === 'string' && nextPageToken !== '' ? nextPageToken : null)

function lastOf(name: unknown): string {
  const id = typeof name === 'string' ? name.split('/').at(-1) : undefined
  if (!id) throw notAsDescribed('The name of a session')
  return id
}

/** Null: nobody has said anything with it. It is a call of a tool, a thought, a piece of an answer that comes whole later, or a sound. */
function standing(session: string, { name, author, invocationId, timestamp, content, eventMetadata }: Json): StandingMessage | null {
  if (isObject(eventMetadata) && eventMetadata.partial === true) return null
  const parts = isObject(content) ? objectsIn(content.parts) ?? [] : []
  const text = parts.filter(({ thought }) => thought !== true).flatMap((part) => (typeof part.text === 'string' ? [part.text] : [])).join('')
  const at = new Date(typeof timestamp === 'string' ? timestamp : Number.NaN)
  if (text === '' || Number.isNaN(at.getTime())) return null
  return { id: `${session}/${lastOf(name)}`, author: typeof author === 'string' && author !== '' ? author : 'unknown', mark: typeof invocationId === 'string' ? invocationId : '', text, at }
}
