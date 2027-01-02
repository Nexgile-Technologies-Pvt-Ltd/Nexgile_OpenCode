/** A system that takes a change with a good status and says in the answer that it did nothing (`NotDone`). */
import { expect, test } from 'bun:test'
import { type AppFunction, NotAllowed, NotDone, NotReady, NotYet } from '@nexgile/agent-connectors/run'
import type { Answered } from '../by-function.ts'
import { byFunction, saidByQuestion } from '../by-function.ts'
import type { ToolCall } from '../../../contracts/index.ts'
import { StoreError } from '../../../store/index.ts'
import { outcomeOf, SETTINGS_AWAY } from '../../failure.ts'

const run = (named: AppFunction, statuses: number[] = [], signal = new AbortController().signal, memory?: ToolCall['memory']) => {
  const answers = [...statuses]
  return byFunction({
    kind: 'write', what: 'a test', named, action: { code: 'test' }, limit: 1, call: { memory }, input: {}, run: {} as never, settings: {}, now: () => new Date(0), isProgram: false, own: [], note: () => {}, fields: (async () => []) as never, signal,
    ask: async (): Promise<Answered> => ({ status: answers.shift() ?? 200, value: { done: false }, at: new Date(0), headers: new Headers(), notes: [], file: null }),
  } as never)
}
const change = { method: 'POST', path: '/x' } as const

test('the only change was not made, so it is a clear no, and a question before it changes nothing about that', async () => {
  await expect(run(async ({ ask }) => { await ask({ method: 'GET', path: '/x' }); await ask(change); throw new NotDone('It did nothing.') })).rejects.toMatchObject({ kind: 'refused', code: 'server_refused', message: 'It did nothing.' })
  await expect(run(async ({ ask }) => { await ask(change, {}, { prepares: true }); await ask(change); throw new NotDone('It did nothing.') })).rejects.toMatchObject({ kind: 'refused' })
})

test('what was changed before it stays changed, so nobody knows how the whole stands', async () => {
  await expect(run(async ({ ask }) => { await ask(change); await ask(change); throw new NotDone('It did nothing.') })).rejects.toMatchObject({ kind: 'not_known', code: 'server_refused' })
})

test('a file that the system still reads is no change, so the whole begins once more, and after a change it does not', async () => {
  await expect(run(async ({ ask }) => { await ask(change, {}, { prepares: true }); throw new NotReady('It reads the file.') })).rejects.toMatchObject({ kind: 'not_sent', code: 'too_many_calls', message: 'It reads the file.' })
  await expect(run(async ({ ask }) => { await ask(change); throw new NotReady('It reads the file.') })).rejects.toMatchObject({ kind: 'not_known' })
})

test('a system that is still at it when nobody waits any longer has not said no: the change is asked again later', async () => {
  await expect(run(async ({ ask }) => { await ask(change, {}, { prepares: true }); throw new NotYet('It is still at it.') })).rejects.toMatchObject({ kind: 'not_known', code: 'timeout', message: 'It is still at it.' })
  // and where the function knows when it can say more, nobody asks before
  await expect(run(async () => { throw new NotYet('Its answer was lost.', 40_000) }).catch((error) => outcomeOf(error, 'write'))).resolves.toEqual({ kind: 'not_known', code: 'timeout', message: 'Its answer was lost.', clearInMs: 40_000 })
  // the time of the call can be over while a function waits
  const over = () => AbortSignal.timeout(20)
  await expect(run(async ({ ask, wait }) => { await ask(change); await wait(5_000); return null }, [], over())).rejects.toMatchObject({ kind: 'not_known', code: 'timeout' })
  // nothing was changed yet, so it is the end of the time and no more
  await expect(run(async ({ wait }) => { await wait(5_000); return null }, [], over())).rejects.not.toMatchObject({ kind: 'not_known' })
  await expect(run(async ({ ask, wait }) => { await ask(change); await wait(5); return 'done' })).resolves.toMatchObject({ value: 'done' })
})

test('a request with many parts whose every part was refused inside of a good answer has changed nothing, and one with a part that was done has', async () => {
  const none = { hasDone: () => false }
  await expect(run(async ({ ask }) => { await ask(change, {}, none); throw new NotAllowed('You may not.') })).rejects.toMatchObject({ kind: 'refused', code: 'not_allowed' })
  await expect(run(async ({ ask }) => { await ask(change, {}, none); await ask(change, {}, none); throw new NotDone('It did nothing.') })).rejects.toMatchObject({ kind: 'refused', code: 'server_refused' })
  await expect(run(async ({ ask }) => { await ask(change, {}, { hasDone: () => true }); throw new NotAllowed('You may not.') })).rejects.toMatchObject({ kind: 'not_known', code: 'not_allowed' })
  // what was done before it stays done
  await expect(run(async ({ ask }) => { await ask(change); await ask(change, {}, none); throw new NotAllowed('You may not.') })).rejects.toMatchObject({ kind: 'not_known', code: 'not_allowed' })
})

test('while our own database is away, a function waits with what it has to write down, and never asks the system for more before that', async () => {
  const away = (times: number, error: Error = new StoreError('unreachable', 'away')) => ({ known: null, write: async () => { if (times-- > 0) throw error } })
  const writes: AppFunction = async ({ ask, writeDown }) => { await writeDown({ step: 1 }); await ask(change); return 'done' }
  await expect(run(writes, [], undefined, away(2))).resolves.toMatchObject({ value: 'done' })
  // away for longer than the call may take. Nothing was changed, so the run waits for the database and begins this once more
  await expect(run(writes, [], AbortSignal.timeout(700), away(1_000))).rejects.toMatchObject({ kind: 'not_sent', code: SETTINGS_AWAY })
  // a part was changed: that is looked up first
  await expect(run(async ({ ask, writeDown }) => { await ask(change); await writeDown({ step: 2 }); return null }, [], AbortSignal.timeout(700), away(1_000))).rejects.toMatchObject({ kind: 'not_known', code: 'not_written' })
  // it is there and says no: that is no better the next time
  await expect(run(writes, [], undefined, away(1, new Error('no')))).rejects.toMatchObject({ kind: 'not_sent', code: 'not_written' })
})

test('what is prepared and written down belongs to this attempt: when our database goes away then, nobody says that nothing happened, because the next attempt would prepare it once more', async () => {
  const draft = { prepares: true } as const
  // the first note is kept, and for the second one the database is away
  const away = () => { let notes = 0; return { known: null, write: async () => { if (++notes > 1) throw new StoreError('unreachable', 'away') } } }
  const makes = (how: object): AppFunction => async ({ ask, writeDown }) => { await writeDown({ begun: 1 }); await ask(change, {}, how); await writeDown({ draft: 1 }); return null }
  await expect(run(makes(draft), [], AbortSignal.timeout(700), away())).rejects.toMatchObject({ kind: 'not_known', code: 'timeout' })
  // it has asked for its turn after that
  const waits: AppFunction = async ({ ask, writeDown, turn }) => { await writeDown({ begun: 1 }); await ask(change, {}, draft); await turn('book'); return null }
  const noTurn = { ...away(), turn: () => Promise.reject(new StoreError('unreachable', 'away')) }
  await expect(run(waits, [], undefined, noTurn as never)).rejects.toMatchObject({ kind: 'not_known' })
  // where nothing is left behind, or was never made, it begins once more
  await expect(run(makes({ ...draft, mayRepeat: true }), [], AbortSignal.timeout(700), away())).rejects.toMatchObject({ kind: 'not_sent', code: SETTINGS_AWAY })
  await expect(run(async ({ writeDown }) => { await writeDown({ begun: 1 }); await writeDown({ draft: 1 }); return null }, [], AbortSignal.timeout(700), away())).rejects.toMatchObject({ kind: 'not_sent', code: SETTINGS_AWAY })
})

test('what shows a change to a person or prepares it only asks, so nothing was changed, whatever it says', () => {
  expect(saidByQuestion(new NotYet('Its answer was lost.', 40_000))).toMatchObject({ kind: 'not_sent', code: 'timeout', message: 'Its answer was lost.', mayPass: true, waitMs: 40_000 })
  expect(saidByQuestion(new NotReady('It reads the file.'))).toMatchObject({ kind: 'not_sent', code: 'too_many_calls' })
  expect(saidByQuestion(new NotDone('It does not want to.'))).toMatchObject({ kind: 'refused', code: 'server_refused' })
  const other = new Error('something else')
  expect(saidByQuestion(other)).toBe(other)
})
