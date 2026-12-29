/** A system that takes a change with a good status and says in the answer that it did nothing (`NotDone`). */
import { expect, test } from 'bun:test'
import { type AppFunction, NotDone } from '@nexgile/agent-connectors/run'
import type { Answered } from '../by-function.ts'
import { byFunction } from '../by-function.ts'

const run = (named: AppFunction, statuses: number[] = []) => {
  const answers = [...statuses]
  return byFunction({
    kind: 'write', what: 'a test', named, action: { code: 'test' }, limit: 1, call: {}, input: {}, run: {} as never, settings: {}, now: () => new Date(0), isProgram: false, own: [], note: () => {}, fields: (async () => []) as never, signal: new AbortController().signal,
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
