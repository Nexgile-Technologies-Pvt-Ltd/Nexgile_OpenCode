/**
 * What the machine of a hosted Runtime answers, from its first second on (RDY-6). Every request has to show the key of the door, which only the platform and this machine know. What comes
 * through goes on to the Runtime in the same machine, which signs people and programs in by itself and has no other way in.
 *
 * Below `/.nexgile` is what the platform says and asks: `spec` (what the Runtime shall be), `state` (how far it is), `exports` (everything that the customer takes along), `copies` (a whole copy for the second place), `since` (what was done outside after a moment),
 * `check` (whether it works) and `help` (who of the support an administrator let in, help.ts).
 */
import { createHash, timingSafeEqual } from 'node:crypto'
import type { CheckAnswer } from './check.ts'
import type { DoorSaid } from '../help-doors.ts'
import type { HelpAnswer } from './help.ts'
import type { State, Told } from './machine.ts'

export const DOOR_KEY_HEADER = 'x-nexgile-door'
export const OWN_PATHS = '/.nexgile'
/** While the Runtime starts once more with other settings, whoever comes waits for it, and is not refused. */
export const HOLD_MS = 60_000
const MOST_SPEC_BYTES = 4 * 1024 * 1024

export interface GateOf {
  doorKey: string
  state(): Promise<State>
  /** `isOnlyChecked`: nothing changes. */
  tell(spec: unknown, isOnlyChecked: boolean): Promise<Told>
  /** Begins to make the export of this id. False: another one is being made, or there is nothing yet. */
  makeExport(id: string): boolean
  /** Begins to make the whole copy of this id. False: another one is being made, or there is no place for it. */
  makeCopy(id: string): boolean
  /** Writes down what was done outside after this moment, for the copy that takes the place of this Runtime. How much it is; null: not now. */
  writeDone(id: string, after: Date): Promise<number | null>
  /** People only look here (RDY-7): nothing can be changed. */
  isLook(): boolean
  /** The file of one that lies on the volume. */
  readExport(id: string): string | null
  /** One small run, to see whether the Runtime works. Null: it does not run now. */
  check(): Promise<CheckAnswer> | null
  /** Who of the support asks to look inside: the whole list. Null: it cannot be read. */
  hearHelp(list: unknown): Promise<{ doors: DoorSaid[] } | null>
  /** One look through a door that is open. Null: the Runtime does not run now, and this needs it. */
  help(door: string, asked: URLSearchParams): Promise<HelpAnswer | null>
  /** Where the Runtime answers. Null: it does not within the time that somebody waits. */
  runtime(signal: AbortSignal): Promise<string | null>
  /** Hears of what nobody expected. Whoever asked learns only that it did not work now. */
  onProblem(err: unknown): void
}

/** Those of one connection, which end at each program on the way, and those that `fetch` writes itself. */
const NOT_ON = ['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'host', 'content-length', DOOR_KEY_HEADER]
const NOT_BACK = ['connection', 'keep-alive', 'transfer-encoding']

const ONLY_LOOK = 'This is a copy of the Runtime from before, to look at. Nothing in it can be changed.'

const digest = (text: string): Buffer => createHash('sha256').update(text).digest()
const notReady = (): Response => new Response('Not ready', { status: 503, headers: { 'retry-after': '1' } })

export function createGate({ doorKey, state, tell, makeExport, makeCopy, writeDone, isLook, readExport, check, hearHelp, help, runtime, onProblem }: GateOf): (request: Request) => Promise<Response> {
  const key = digest(doorKey)
  const own = async (request: Request, url: URL): Promise<Response> => {
    const what = `${request.method} ${url.pathname.slice(OWN_PATHS.length)}`
    if (what === 'GET /state') return Response.json(await state())
    if (what === 'GET /check') {
      if ((await runtime(request.signal)) === null) return notReady()
      const answer = await check()
      return answer ? Response.json(answer, { headers: { 'cache-control': 'no-store' } }) : notReady()
    }
    if (what === 'PUT /spec') {
      if (Number(request.headers.get('content-length') ?? 0) > MOST_SPEC_BYTES) return new Response('Too large', { status: 413 })
      const told = await tell(await request.json().catch(() => null), url.searchParams.get('check') === '1')
      return Response.json(told, { status: told.problems.length > 0 ? 422 : 200 })
    }
    if (what === 'PUT /help') {
      if (Number(request.headers.get('content-length') ?? 0) > MOST_SPEC_BYTES) return new Response('Too large', { status: 413 })
      const heard = await hearHelp(await request.json().catch(() => null))
      return heard ? Response.json(heard) : new Response('Cannot be read', { status: 422 })
    }
    const [, door] = /^GET \/help\/([\w-]{1,100})$/.exec(what) ?? []
    if (door !== undefined) {
      const seen = await help(door, url.searchParams)
      if (!seen) return notReady()
      return Response.json(seen, { status: 'refused' in seen ? (seen.refused === 'not_found' ? 404 : 403) : 200, headers: { 'cache-control': 'no-store' } })
    }
    const [, copy] = /^POST \/copies\/([\da-f-]{36})$/.exec(what) ?? []
    if (copy !== undefined) return new Response(null, { status: makeCopy(copy) ? 202 : 409 })
    const [, since] = /^POST \/since\/([\da-f-]{36})$/.exec(what) ?? []
    if (since !== undefined) {
      const after = new Date(url.searchParams.get('after') ?? '')
      if (Number.isNaN(after.getTime())) return new Response('Cannot be read', { status: 422 })
      const count = await writeDone(since, after)
      return count === null ? new Response(null, { status: 409 }) : Response.json({ count })
    }
    const [, id = ''] = /^(?:POST|GET) \/exports\/([\w-]{1,100})$/.exec(what) ?? []
    if (id !== '' && request.method === 'POST') return new Response(null, { status: makeExport(id) ? 202 : 409 })
    const file = id === '' ? null : readExport(id)
    if (file) return new Response(Bun.file(file), { headers: { 'content-type': 'application/x-tar', 'cache-control': 'no-store' } })
    return new Response('Not found', { status: 404 })
  }
  return async (request) => {
    if (!timingSafeEqual(digest(request.headers.get(DOOR_KEY_HEADER) ?? ''), key)) return new Response('Forbidden', { status: 403 })
    const url = new URL(request.url)
    if (url.pathname === OWN_PATHS || url.pathname.startsWith(`${OWN_PATHS}/`))
      return own(request, url).catch((err: unknown) => {
        // Bun would print it whole, and answer with it
        onProblem(err)
        return notReady()
      })
    if (isLook() && !['GET', 'HEAD'].includes(request.method) && url.pathname !== '/sign-out') return Response.json({ error: { code: 'forbidden', message: ONLY_LOOK, reason: 'only_look' } }, { status: 403 })
    const to = await runtime(request.signal)
    if (to === null) return notReady()
    const headers = new Headers(request.headers)
    for (const name of NOT_ON) headers.delete(name)
    try {
      const answer = await fetch(`${to}${url.pathname}${url.search}`, { method: request.method, headers, body: request.body, redirect: 'manual', decompress: false, signal: request.signal } as RequestInit)
      const back = new Headers(answer.headers)
      for (const name of NOT_BACK) back.delete(name)
      return new Response(answer.body, { status: answer.status, headers: back })
    } catch {
      return notReady()
    }
  }
}
