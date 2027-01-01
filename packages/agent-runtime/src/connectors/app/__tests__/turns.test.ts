/** A function that asks for the turn with a thing before it reads and changes it (ACT-1): nothing is changed without the turn, and it always ends. */
import { expect, test } from 'bun:test'
import type { AppFunction } from '@nexgile/agent-connectors/run'
import type { CallMemory } from '../../../contracts/index.ts'
import { StoreError } from '../../../store/index.ts'
import { CallFailure, SETTINGS_AWAY } from '../../failure.ts'
import { type Answered, byFunction } from '../by-function.ts'

const answer = (status = 200): Answered => ({ status, value: {}, at: new Date(0), headers: new Headers(), notes: [], file: null })
const change = { method: 'POST', path: '/x' } as const

/** `asks`: what is asked of the system, one after the other. `turn`: what the ledger says about the turn. */
function world({ kind = 'write', turn, asks = async () => answer() }: { kind?: 'read' | 'write'; turn?: CallMemory['turn']; asks?: (method: string) => Promise<Answered> } = {}) {
  const seen: string[] = []
  let isOurs = true
  const own: CallMemory['turn'] = async ({ name, isOfAccount }) => {
    seen.push(`turn ${name}${isOfAccount ? ' of the account' : ''}`)
    return { isOurs: () => isOurs, end: async (isSettled) => void seen.push(`end ${isSettled}`) }
  }
  const run = (named: AppFunction, memory: CallMemory | undefined = { known: null, write: async () => {}, turn: turn ?? own }) =>
    byFunction({
      kind, what: 'Excel', named, action: { code: 'test' }, limit: 1, call: { memory }, input: {}, run: {} as never, settings: {}, now: () => new Date(0), isProgram: false, own: [], note: () => {}, fields: (async () => []) as never,
      signal: new AbortController().signal, ask: async ({ method }: { method: string }) => (seen.push(method), asks(method)),
    } as never)
  return { run, seen, lose: () => (isOurs = false) }
}

test('the turn is there before the first question, and ends when all is done', async () => {
  const { run, seen } = world()
  await run(async ({ turn, ask }) => { await turn('book', true); await ask({ method: 'GET', path: '/x' }); await ask(change); return null })
  await run(async ({ turn }) => { await turn('list'); return null })
  expect(seen).toEqual(['turn Excel book of the account', 'GET', 'POST', 'end true', 'turn Excel list', 'end true'])
})

test('others have it all the time: nothing was asked of the system, and the case waits and tries it again', async () => {
  const { run, seen } = world({ turn: async () => null })
  await expect(run(async ({ turn, ask }) => { await turn('book'); await ask(change); return null })).rejects.toMatchObject({ kind: 'not_sent', code: 'too_many_calls', mayPass: true })
  const down = world({ turn: () => Promise.reject(new Error('the database is away: secret-of-it')) })
  const failure = await down.run(async ({ turn, ask }) => { await turn('book'); await ask(change); return null }).catch((error: unknown) => error as CallFailure)
  expect([failure instanceof CallFailure, (failure as CallFailure).kind, String(failure).includes('secret-of-it')]).toEqual([true, 'not_sent', false])
  expect([...seen, ...down.seen]).toEqual([])
})

test('while our own database is away nobody can say whose turn it is: the run waits for it, unless something was changed before', async () => {
  const away = () => Promise.reject(new StoreError('unreachable', 'away'))
  const before = world({ turn: away })
  await expect(before.run(async ({ turn, ask }) => { await turn('book'); await ask(change); return null })).rejects.toMatchObject({ kind: 'not_sent', code: SETTINGS_AWAY })
  await expect(before.run(async ({ inRun, ask }) => { await inRun(); await ask(change); return null }, { known: null, write: async () => {}, inRun: away })).rejects.toMatchObject({ kind: 'not_sent', code: SETTINGS_AWAY })
  expect(before.seen).toEqual([])
  await expect(world({ turn: away }).run(async ({ turn, ask }) => { await ask(change); await turn('book'); return null })).rejects.toMatchObject({ kind: 'not_known', code: 'not_written' })
})

test('when the turn was lost in the middle, nothing more is changed. Reading goes on', async () => {
  const before = world()
  await expect(before.run(async ({ turn, ask }) => { await turn('book'); before.lose(); await ask({ method: 'GET', path: '/x' }); await ask(change); return null })).rejects.toMatchObject({ kind: 'not_sent', code: 'too_many_calls' })
  expect(before.seen).toEqual(['turn Excel book', 'GET', 'end true'])
  const after = world()
  await expect(after.run(async ({ turn, ask }) => { await turn('book'); await ask(change); after.lose(); await ask(change); return null })).rejects.toMatchObject({ kind: 'not_known', code: 'too_many_calls' })
  expect(after.seen).toEqual(['turn Excel book', 'POST', 'end false'])
})

test('after a no the next one may begin at once, and after an answer that never came it waits', async () => {
  const no = world({ asks: () => Promise.reject(new CallFailure('refused', 'http_409', 'No.')) })
  await expect(no.run(async ({ turn, ask }) => { await turn('book'); await ask(change); return null })).rejects.toMatchObject({ kind: 'refused' })
  expect(no.seen.at(-1)).toBe('end true')
  const lost = world({ asks: () => Promise.reject(new CallFailure('not_known', 'connection_lost', 'Gone.')) })
  await expect(lost.run(async ({ turn, ask }) => { await turn('book'); await ask(change); return null })).rejects.toMatchObject({ kind: 'not_known' })
  expect(lost.seen.at(-1)).toBe('end false')
})

test('what others have written down in the run comes with a turn that holds them off, and without the turn nothing goes out', async () => {
  const { run, seen } = world()
  const inRun = (got: Awaited<ReturnType<NonNullable<CallMemory['inRun']>>>): CallMemory => ({ known: null, write: async () => {}, inRun: async () => (seen.push('in run'), got) })
  let isOurs = true
  const turn = { isOurs: () => isOurs, end: async (isSettled: boolean) => void seen.push(`end ${isSettled}`) }
  expect((await run(async ({ inRun: others, ask }) => { const all = await others(); await ask(change); return all as never }, inRun({ turn, written: [{ paid: ['Kim'] }] }))).value).toEqual([{ paid: ['Kim'] }])
  expect(seen.splice(0)).toEqual(['in run', 'POST', 'end true'])
  await expect(run(async ({ inRun: others, ask }) => { await others(); isOurs = false; await ask(change); return null }, inRun({ turn, written: [] }))).rejects.toMatchObject({ kind: 'not_sent', code: 'too_many_calls' })
  await expect(run(async ({ inRun: others, ask }) => { await others(); await ask(change); return null }, inRun(null))).rejects.toMatchObject({ kind: 'not_sent', code: 'too_many_calls', mayPass: true })
  expect(seen).toEqual(['in run', 'end true', 'in run'])
  // a read, and a call without a ledger, have nobody beside them
  for (const [kind, memory] of [['read', inRun({ turn, written: [{ paid: ['Kim'] }] })], ['write', { known: null, write: async () => {} }]] as const) expect((await world({ kind }).run(async ({ inRun: others }) => (await others()) as never, memory)).value).toEqual([])
})

test('an answer that costs money goes once, also when it is a GET, and when it is lost nobody knows', async () => {
  const get = { method: 'GET', path: '/x' } as const
  const sent: Array<[boolean, boolean]> = []
  const asking = (kind: 'read' | 'write', isLost = false) => byFunction({
    kind, what: 'Apollo', named: async ({ ask }: Parameters<AppFunction>[0]) => { await ask(get, {}, { costs: true }); return null }, action: { code: 'test' }, limit: 1, call: {}, input: {}, run: {}, settings: {}, now: () => new Date(0), signal: new AbortController().signal,
    ask: async (_: unknown, __: unknown, how: { costs?: true }, isRead: boolean) => { sent.push([isRead, how.costs === true]); if (isLost) throw new CallFailure('not_known', 'connection_lost', 'Gone.'); return answer() },
  } as never)
  await asking('write')
  expect(sent).toEqual([[false, true]])
  await expect(asking('write', true)).rejects.toMatchObject({ kind: 'not_known' })
  // a read is asked again whenever somebody likes, so it may cost nothing
  await expect(asking('read')).rejects.toThrow('costs money')
  expect(sent).toHaveLength(2)
})

test('a read, and a call without a ledger, wait for nobody', async () => {
  const read = world({ kind: 'read' })
  await read.run(async ({ turn, ask }) => { await turn('book'); await ask({ method: 'GET', path: '/x' }); return null })
  expect(read.seen).toEqual(['GET'])
  const { run, seen } = world()
  await run(async ({ turn, ask }) => { await turn('book'); await ask(change); return null }, { known: null, write: async () => {} })
  expect(seen).toEqual(['POST'])
})
