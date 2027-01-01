/**
 * What somebody of the support sees through an open door (RDY-8, docs/agents/hosted-runtime.md#support). `HelpDoors` says whether, and writes it into the record of the area, before anything is read here.
 *
 * - `numbers`: how the machine is, and how many runs of which state there were within a day.
 * - `log`: the whole log of the Runtime, which names routes, parts and ids and has no text of a case.
 * - Runs and conversations of one area, only with texts: exactly what an operator of the area gets from the same addresses, through the same rules. So what the area hides stays hidden, and a conversation is there only
 *   when the area lets its operators read those of others. No file is ever given out.
 */
import { countRunsSince } from '@nexgile/agent-runtime/store'
import { startOf } from '@nexgile/agent-spec/cut'
import { HELP_LOOKS, type HelpDoors, type HelpLook } from '../help-doors.ts'
import type { Caller } from '../http/caller.ts'
import { requestHandler } from '../http/handler.ts'
import { RouteTable } from '../http/routes.ts'
import type { Program } from '../program.ts'
import { ROUTES } from '../routes/index.ts'
import type { HostedLog } from './logs.ts'

export type HelpAnswer = { text: string; next: string | null } | { refused: 'closed' | 'no_texts' | 'no_area' | 'not_found' }

export interface HelpOf {
  doors: HelpDoors
  log: Pick<HostedLog, 'read'> | null
  /** As the platform reads it. */
  state(): Promise<unknown>
  program(): Program | null
}

const DAY = 86_400_000
const LOG_BYTES = 500_000
/** An answer that leaves the machine has at most so many letters. */
const MOST = 1_900_000
const ID = /^[\w-]{1,100}$/
const AREA = /^[a-z0-9][a-z0-9-]{0,62}$/
const CURSOR = /^[\w~.:-]{1,190}$/

/** Null: the Runtime does not run now, and this needs it. */
export function helpLooks({ doors, log, state, program }: HelpOf): (id: string, asked: URLSearchParams) => Promise<HelpAnswer | null> {
  const handlers = new WeakMap<Program, (request: Request, caller: Caller) => Promise<Response>>()
  /** The same routes, rules and schemas as for everybody. Nothing but a GET with an address that is made here comes to them. */
  const answerOf = (one: Program) => {
    const known = handlers.get(one)
    if (known) return known
    const callers = new WeakMap<Request, Caller>()
    const handle = requestHandler(one.runtime, new RouteTable(ROUTES), async (request) => callers.get(request) ?? { kind: 'nobody' })
    const made = (request: Request, caller: Caller) => {
      callers.set(request, caller)
      return handle(request)
    }
    handlers.set(one, made)
    return made
  }

  return async (doorId, asked) => {
    const what = HELP_LOOKS.find((one) => one === asked.get('what'))
    const [area, id, after] = [asked.get('area'), asked.get('id'), asked.get('after')]
    if (!what || !ID.test(doorId) || (area !== null && !AREA.test(area)) || (id !== null && !ID.test(id)) || (after !== null && !CURSOR.test(after)) || ((what === 'run' || what === 'conversation') && id === null)) return { refused: 'not_found' }
    const running = program()
    if (!running && what !== 'numbers' && what !== 'log') return null
    const door = await doors.look(doorId, { what, area, id })
    if (typeof door === 'string') return { refused: door }
    if (what === 'log') return log?.read(after, LOG_BYTES) ?? { refused: 'not_found' }
    if (what === 'numbers') return { text: JSON.stringify({ machine: await state(), runsWithinADay: running ? await runsOf(running, door.yes) : null }, null, 2), next: null }
    if (!running || area === null) return { refused: 'closed' }
    const caller: Caller = { kind: 'person', id: door.id, name: `${door.person} (Nexgile)`, email: null, groups: [], signInId: door.id, signedInAt: new Date(door.openedAt!), areas: new Map([[area, new Set(['operator'])]]) }
    const get = async (path: string, query: Record<string, string | null>): Promise<Record<string, unknown> | null> => {
      const url = new URL(`${running.runtime.settings.address.path}/api/v1/areas/${area}${path}`, 'http://help.invalid')
      for (const [name, value] of Object.entries(query)) if (value !== null) url.searchParams.set(name, value)
      const res = await answerOf(running)(new Request(url.href), caller)
      const body = (await res.json().catch(() => null)) as Record<string, unknown> | null
      if (res.ok) return body
      if (res.status === 403) throw new Refused('no_texts')
      if (res.status === 400 || res.status === 404) return null
      throw new Error(`A look of the support got ${res.status}`)
    }
    const found = await READS[what](get, id ?? '', after).catch((err: unknown) => {
      if (err instanceof Refused) return err
      throw err
    })
    if (found instanceof Refused) return { refused: found.why }
    if (!found) return { refused: 'not_found' }
    const text = JSON.stringify(found.shown, null, 2)
    return { text: text.length > MOST ? `${startOf(text, MOST)}\n… (longer than one look shows)` : text, next: found.next }
  }
}

class Refused extends Error {
  constructor(readonly why: 'no_texts') {
    super(why)
  }
}

type Get = (path: string, query: Record<string, string | null>) => Promise<Record<string, unknown> | null>
type Found = { shown: unknown; next: string | null } | null
const page = (body: Record<string, unknown> | null): Found => body && { shown: body, next: typeof body.next === 'string' ? body.next : null }

const READS: Record<Exclude<HelpLook, 'numbers' | 'log'>, (get: Get, id: string, after: string | null) => Promise<Found>> = {
  runs: async (get, _, before) => page(await get('/runs', { before, limit: '50' })),
  async run(get, id, after) {
    const run = await get(`/runs/${id}`, {})
    const events = run && (await get(`/runs/${id}/events`, { after: after ?? '0', limit: '200' }))
    if (!events) return null
    const last = (events.events as Array<{ number?: unknown }>).at(-1)?.number
    return { shown: { ...(after === null && { run }), ...events }, next: events.more === true && typeof last === 'number' ? String(last) : null }
  },
  conversations: async (get, _, before) => page(await get('/all-conversations', { before, limit: '50' })),
  async conversation(get, id, before) {
    const talk = await get(`/all-conversations/${id}/messages`, { before, limit: '50' })
    if (!talk) return null
    const first = (talk.messages as Array<{ turn?: unknown }>)[0]?.turn
    return { shown: talk, next: talk.hasEarlier === true && typeof first === 'number' ? String(first) : null }
  },
}

async function runsOf({ runtime: { store } }: Program, areas: readonly string[]): Promise<Record<string, Record<string, number>>> {
  const since = new Date(Date.now() - DAY)
  return Object.fromEntries(await Promise.all(areas.map(async (area) => [area, await store.inArea(area, (tx) => countRunsSince(tx, since), 'help.runs')] as const)))
}
