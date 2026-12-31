/** What the Runtime makes of the answers of a service that somebody else has written (REM-2). What a usual one does: `clouds.integration.ts`. */
import { describe, expect, test } from 'bun:test'
import type { MemoryCall, MemoryRequest } from '@nexgile/agent-spec/memory-service'
import type { ServiceAnswer } from '../http.ts'
import { ownService, tryOwnService } from '../own-service.ts'
import { ServiceProblem } from '../service.ts'
import { fastClock } from './world.ts'

const SPACE = 'nexgile-0199aaaa-bbbb-7ccc-8ddd-eeeeffff0000'
const never = new AbortController().signal
const ENTRY = { key: 'memory-0199aaaa-bbbb-7ccc-8ddd-eeeeffff0000/1', about: 'customer:C-1', memory: 'memory-0199aaaa-bbbb-7ccc-8ddd-eeeeffff0000', package: 'letters', agent: 'writer', version: 1, text: 'Wants letters in German.', at: new Date('2027-03-01'), until: new Date('2027-06-01'), kind: null }
type Says = { status: number; json?: unknown }
const answer = ({ status, json = {} }: Says): ServiceAnswer => ({ status, json: json as ServiceAnswer['json'], headers: new Headers(), isEmpty: false })
/** One that says this to every call, or what `says` makes of it. */
const service = (says: Says | ((request: MemoryRequest) => Says)) => ownService({ door: async (request) => answer(typeof says === 'function' ? says(request) : says), without: [] })
const EVERY: Record<MemoryCall, (one: ReturnType<typeof service>) => Promise<unknown>> = {
  write: (one) => one.write(SPACE, ENTRY, never),
  read: (one) => one.read(SPACE, 'e-1', never),
  change: (one) => one.correct(SPACE, 'e-1', ENTRY, never),
  delete: (one) => one.delete(SPACE, ['e-1'], never),
  list: (one) => one.list!({ space: SPACE }, null, never),
  find: (one) => one.find!({ space: SPACE }, 'Which language?', 3, never),
  forget: (one) => one.forget!(SPACE, 'customer:C-1', never),
}
const CALLS = Object.keys(EVERY) as MemoryCall[]
/** What comes, or the problem as "code: message". */
const got = async (call: MemoryCall, says: Says): Promise<unknown> => EVERY[call](service(says)).catch((error: unknown) => (error instanceof ServiceProblem ? `${error.code}: ${error.message}` : error))

describe('an answer of a service of a company\'s own', () => {
  test('404 is about the entry or its owner, and where it cannot be, the call is not there any more', async () => {
    expect(Object.fromEntries(await Promise.all(CALLS.map(async (call) => [call, await got(call, { status: 404 })])))).toEqual({
      write: 'away: It does not take the call "write" (404).',
      read: null,
      change: false,
      delete: undefined,
      list: 'away: It does not have the call "list" any more (404).',
      find: 'away: It does not have the call "find" any more (404).',
      forget: undefined,
    })
  })
  test('501 is a call that is not there, for each of the seven', async () => {
    for (const call of CALLS) expect(await got(call, { status: 501 })).toBe(`away: It does not have the call "${call}" any more (501).`)
  })
  test('one that nobody expects keeps the entries waiting and gives none of them up, and so does one without room', async () => {
    for (const status of [404, 409, 410, 418]) expect(await got('write', { status })).toBe(`away: It does not take the call "write" (${status}).`)
    for (const status of [402, 507]) expect(await got('write', { status })).toBe(`busy: Its quota is used up, so it takes no new entries (${status}).`)
    // only these are about one text
    for (const status of [400, 413, 422]) expect([status, await got('write', { status })]).toEqual([status, expect.stringMatching(/^refused: /)])
    expect(await got('write', { status: 401 })).toMatch(/^key: /)
    expect(await got('write', { status: 429 })).toMatch(/^busy: /)
    const full = await EVERY.write(service({ status: 507 })).catch((error: unknown) => error as ServiceProblem)
    expect((full as ServiceProblem).waitMs).toBeGreaterThan(60_000)
  })
  test('in another form it is named with the call, and nothing of it is quoted', async () => {
    for (const call of ['write', 'read', 'list', 'find'] as const) expect(await got(call, { status: 200, json: { secret: 'Wants letters in German.' } })).toMatch(new RegExp(`^away: Its answer to "${call}" is not as described\\. (?!.*German)`))
  })
  test('more than were asked for are not taken', async () => {
    const found = Array.from({ length: 9 }, (_, at) => ({ id: `e-${at}`, likeness: 1 - at / 10 }))
    expect(await service({ status: 200, json: { entries: found } }).find!({ space: SPACE }, 'Which language?', 3, never)).toHaveLength(3)
  })
  test.each([[['a', 'b', 'c', 'a']], [['a', 'a']], [['x', 'y', 'a', 'b', 'c', 'd', 'e', 'a']]])('a list whose pages go round ends: %j', async (names) => {
    // from its last name on it begins again where this name stood first
    const start = names.indexOf(names.at(-1)!)
    let asked = 0
    const at = (turn: number): string => (turn < names.length ? names[turn]! : names[start + ((turn - start) % (names.length - 1 - start))]!)
    const one = service(() => ({ status: 200, json: { entries: [], next: at(asked++) } }))
    const all = async (): Promise<void> => {
      for (let next: string | null = null, page = 0; page < 40 && (page === 0 || next !== null); page++) next = (await one.list!({ space: SPACE }, next, never)).next
    }
    await expect(all()).rejects.toThrow('Its list has no end')
    expect(asked).toBeLessThan(30)
  })
})

test('what stops the check is a sentence, whether it begins with what the service does or with the way there', async () => {
  const clock = fastClock({ from: Date.now(), times: 20 })
  const said = async (says: () => ServiceAnswer) => (await tryOwnService({ door: async () => says(), without: [] }, { waitMs: 2_000, clock, signal: never })) as { message?: string }
  expect((await said(() => answer({ status: 401 }))).message).toBe('It does not take the key (401).')
  expect((await said(() => { throw new ServiceProblem('away', 'Nobody has the name of this address.') })).message).toMatch(/^Nobody has the name of this address\.$/)
})
