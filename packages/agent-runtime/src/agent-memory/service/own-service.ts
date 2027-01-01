/**
 * A memory service of a company's own as the memory of an area (REM-2): anything that understands the seven calls of
 * `@nexgile/agent-spec/memory-service`. docs/agents/own-memory-service.md is for whoever writes one.
 *
 * Nobody here knows who has written it. So nothing that it says is quoted, a list without an end ends, and before anybody connects it, the same check
 * runs as with `nexgile-agents check-memory`. It can lack a call: then an administrator has said that this is fine, and the Runtime does that itself.
 */
import { CALLS_TO_DO_WITHOUT, type CallToDoWithout, checkMemory, INSTEAD_OF_CALL, isLeftOut, MEMORY_CHECKS, type MemoryAnswer, type MemoryAsk, memoryCalls, type MemoryRequest, type NewMemory, readFoundMemory, readMemoryEntry, readMemoryId, readMemoryPage, untilTidy } from '@nexgile/agent-spec/memory-service'
import { pause } from '../../clock/index.ts'
import type { Clock } from '../../contracts/index.ts'
import type { Fetch } from '../../http/index.ts'
import { forEachOf } from './forget.ts'
import { askService, noRoom, problemOf, type ServiceAnswer } from './http.ts'
import { nameOfOwner } from './owners.ts'
import { type MemoryService, type OutsideEntry, ServiceProblem, type StandingEntry, type Within } from './service.ts'
import type { Trial } from './trial.ts'

const SIDE_BY_SIDE = 16
/** One that no service has. */
export const WRONG_KEY = 'a-key-that-nobody-has-given'
/** So long one answer of a check has time, to say how slow it is. */
const PATIENCE_MS = 10_000

/**
 * What carries a call there and brings its answer: HTTP as the description says it, or the tools of an MCP server (`mcp/door.ts`). `as`: with the right
 * key, with one that no service has, or with none. `mayBeThere`: an entry with this key can stand there already.
 */
export type MemoryDoor = (request: MemoryRequest, signal: AbortSignal, how?: { as?: 'right' | 'wrong' | 'none'; mayBeThere?: boolean }) => Promise<ServiceAnswer>

export interface OwnServiceOptions {
  door: MemoryDoor
  /** The calls that it does not have. */
  without: readonly CallToDoWithout[]
  /** It finds within one owner alone. */
  findsWithinOwner?: boolean
}

/** `key`: read for each call, so that another one holds at once. Rejects when nobody can read it. */
export const overHttp = ({ address, key, fetch }: { address: string; key(): Promise<string>; fetch: Fetch }): MemoryDoor => async ({ method, path, body }, signal, { as = 'right' } = {}) => {
  const authorization = as === 'none' ? null : `Bearer ${as === 'right' ? await key() : WRONG_KEY}`
  return askService(fetch, { method, url: `${address}${path}`, ...(authorization !== null && { headers: { authorization } }), body }, signal)
}

export function ownService({ door, without }: OwnServiceOptions): MemoryService {
  const has = (call: CallToDoWithout): boolean => !without.includes(call)

  async function send(request: MemoryRequest, signal: AbortSignal, mayBeThere = false): Promise<ServiceAnswer> {
    const { call } = request
    const answer = await door(request, signal, { mayBeThere })
    const { status } = answer
    if (status >= 200 && status <= 299) return answer
    if (status === 402 || status === 507) throw noRoom(String(status))
    // for these three, 404 is about the entry or its owner
    if (isLeftOut(call, status) && !(call === 'forget' && status === 404)) throw new ServiceProblem('away', `It does not have the call "${call}" any more (${status}).`)
    if (status === 404 && call !== 'write') return answer
    // only what is wrong with one text keeps that one here: with every other answer the entries wait
    if (status >= 400 && status <= 499 && ![400, 401, 403, 413, 422, 429].includes(status)) throw new ServiceProblem('away', `It does not take the call "${call}" (${status}).`)
    throw problemOf(answer)
  }
  /** Null: 404. */
  async function ask<T>(request: MemoryRequest, read: (json: unknown) => { ok: true; value: T } | { ok: false; problem: string }, signal: AbortSignal, mayBeThere = false): Promise<T | null> {
    const answer = await send(request, signal, mayBeThere)
    if (answer.status === 404) return null
    const got = read(answer.json)
    if (!got.ok) throw new ServiceProblem('away', `Its answer to "${request.call}" is not as described. ${got.problem}`)
    return got.value
  }
  const within = ({ space, about, memory }: Within): { owner?: string; memory?: string } => ({ ...(about !== undefined && { owner: nameOfOwner(space, about) }), ...(memory !== undefined && { memory }) })

  const service: MemoryService = {
    // an entry that nobody has: 404, when the key is right
    check: async (signal) => void (await send(memoryCalls.read('nexgile-check', 'none'), signal)),
    async write(space, entry, signal) {
      return (await ask(memoryCalls.write(space, sentEntry(space, entry)), readMemoryId, signal))!
    },
    read: (space, id, signal) => ask(memoryCalls.read(space, id), readMemoryEntry, signal),
    async correct(space, id, { text, until }, signal) {
      return (await send(memoryCalls.change(space, id, { text, until: until.toISOString() }), signal)).status !== 404
    },
    async delete(space, ids, signal) {
      await forEachOf(ids, async (id) => void (await send(memoryCalls.delete(space, id), signal)), SIDE_BY_SIDE)
    },
    // the same key is the same entry, so nothing stands there twice
    idOf: async (space, entry, signal) => (await ask(memoryCalls.write(space, sentEntry(space, entry)), readMemoryId, signal, true))!,
  }
  if (has('find')) {
    service.find = async (where, question, most, signal) => (await ask(memoryCalls.find(where.space, question, most, within(where)), readFoundMemory, signal))!.slice(0, most)
  }
  if (has('forget')) service.forget = async (space, about, signal) => void (await send(memoryCalls.forget(space, nameOfOwner(space, about)), signal))
  if (has('list')) {
    service.list = async (where, after, signal) => {
      const place = after === null ? FIRST : (JSON.parse(after) as Place)
      const { entries, next } = (await ask(memoryCalls.list(where.space, within(where), place.next), readMemoryPage, signal))!
      return { entries, next: next === null ? null : JSON.stringify(nextPlace(place, next)) }
    }
  } else {
    service.standing = async ({ space }, ids, signal) => {
      const found: StandingEntry[] = []
      await forEachOf(ids, async (id) => {
        const one = await service.read(space, id, signal)
        if (one) found.push(one)
      }, SIDE_BY_SIDE)
      return found
    }
  }
  return service
}

const sentEntry = (space: string, { key, about, memory, package: name, agent, text, at, until }: OutsideEntry): NewMemory => ({ key, owner: nameOfOwner(space, about), memory, agent: name === '' ? '' : `${name}/${agent}`, text, at: at.toISOString(), until: until.toISOString() })

/** Where somebody is in a list, with a page that was seen before: a list that comes back to it has no end (Brent's way to find a circle, which keeps one page alone). */
interface Place {
  next: string | null
  seen: string | null
  /** So many pages since then, and after how many another one is kept. */
  steps: number
  most: number
}
const FIRST: Place = { next: null, seen: null, steps: 0, most: 1 }
function nextPlace({ next: before, seen, steps, most }: Place, next: string): Place {
  if (next === seen || next === before) throw new ServiceProblem('away', 'Its list has no end: "next" names a page that was there before.')
  return steps + 1 === most ? { next, seen: next, steps: 0, most: most * 2 } : { next, seen, steps: steps + 1, most }
}

/** What an answer means for the check, with the right key, another one or none. When the time of the trial is up, what it has written is deleted all the same. */
const askerOf = (door: MemoryDoor, ending: () => AbortSignal): MemoryAsk =>
  async (request, as): Promise<MemoryAnswer> => {
    const began = performance.now()
    const took = (): number => performance.now() - began
    const until = ending()
    try {
      const { status, json } = await door(request, AbortSignal.any([until, AbortSignal.timeout(PATIENCE_MS)]), { as, mayBeThere: true })
      return { status, json, ms: took() }
    } catch (error) {
      if (!(error instanceof ServiceProblem)) throw error
      until.throwIfAborted()
      return { status: null, why: error.message.replace(/^It /, '').replace(/\.$/, ''), ms: took() }
    }
  }
/** The words of the check begin with what it does. Those about the way there can be a sentence already. */
const sentence = (words: string): string => `${/^[a-z]/.test(words) ? 'It ' : ''}${words.replace(/\.$/, '')}.`

/** The check, before an administrator connects it and when somebody asks for it again. `waitMs`: so long a step of the area waits. */
export async function tryOwnService(options: OwnServiceOptions, { waitMs, clock, signal }: { waitMs: number; clock: Clock; signal: AbortSignal }): Promise<Trial> {
  const ending = untilTidy(signal)
  try {
    const { lines, stopped, slowestMs } = await checkMemory(askerOf(options.door, ending), { waitMs, signal, findsWithinOwner: options.findsWithinOwner === true, isLongAlways: options.findsWithinOwner === true, now: () => clock.now().getTime(), pause: (ms) => pause(clock, ms, ending()) })
    if (stopped) return { ok: false, problem: stopped.because, message: sentence(stopped.problem) }
    const checked = lines.map(({ id, is, problem }) => ({ id, is, problem }))
    const wrong = lines.filter(({ is }) => is === 'wrong')
    if (wrong.length > 0) return { ok: false, problem: 'wrong', message: wrong.map(({ id, problem }) => `${MEMORY_CHECKS[id]}: ${problem}`).join('. ').concat('.'), checked }
    const lacks = CALLS_TO_DO_WITHOUT.filter((call) => !options.without.includes(call) && lines.some(({ id, is }) => id === call && is === 'missing'))
    if (lacks.length > 0) return { ok: false, problem: 'lacks', message: lacks.map((call) => `It does not have the call "${call}". ${INSTEAD_OF_CALL[call]}`).join(' '), lacks, checked }
    return { ok: true, foundAfterMs: null, slowestMs: Math.round(slowestMs), checked }
  } catch (error) {
    if (signal.aborted) return { ok: false, problem: 'away', message: 'It did not answer in time.' }
    if (error instanceof ServiceProblem) return { ok: false, problem: error.code, message: error.message }
    throw error
  }
}
