/** A system that takes a change with a good status and says in the answer that it did nothing (`NotDone`). */
import { expect, test } from 'bun:test'
import { type AppFunction, NotAllowed, NotDone, NotYet } from '@nexgile/agent-connectors/run'
import type { Answered } from '../by-function.ts'
import { byFunction } from '../by-function.ts'

const run = (named: AppFunction, statuses: number[] = [], signal = new AbortController().signal) => {
  const answers = [...statuses]
  return byFunction({
    kind: 'write', what: 'a test', named, action: { code: 'test' }, limit: 1, call: {}, input: {}, run: {} as never, settings: {}, now: () => new Date(0), isProgram: false, own: [], note: () => {}, fields: (async () => []) as never, signal,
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

test('a system that is still at it when nobody waits any longer has not said no: the change is asked again later', async () => {
  await expect(run(async ({ ask }) => { await ask(change, {}, { prepares: true }); throw new NotYet('It is still at it.') })).rejects.toMatchObject({ kind: 'not_known', code: 'timeout', message: 'It is still at it.' })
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
