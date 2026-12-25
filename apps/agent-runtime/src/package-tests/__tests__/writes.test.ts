/** Which write changed what, with a system that does its work at once, later, or not at all. */
import { expect, test } from 'bun:test'
import type { Json, ToolOutcome } from '@nexgile/agent-runtime/contracts'
import type { TestSystem } from '@nexgile/agent-runtime/evals'
import { Writes } from '../writes.ts'

const DONE: ToolOutcome = { kind: 'done', output: null, at: '2027-01-04T08:00:00.000Z', version: null, more: false, notes: [] }
const LOST: ToolOutcome = { kind: 'not_known', code: 'no_answer', message: 'made up' }

function world({ isShown = true, names = ['books'] } = {}) {
  const rows: Record<string, Array<{ id: string }>> = {}
  const systems = new Map<string, TestSystem>(names.map((name) => [name, { state: async (): Promise<Json> => (isShown ? structuredClone({ rows: (rows[name] ??= []) }) : null), settle: async () => {}, fault: async () => {} }]))
  const add = (id: string, name = 'books') => void (rows[name] ??= []).push({ id })
  const writes = new Writes(systems, (connection) => (connection === 'books-too' ? 'books' : connection))
  const ids = (attempt: string) => writes.changesOf(attempt).map(({ connection, change }) => `${connection} ${change.record}`)
  return { add, writes, ids }
}

test('a change belongs to the write that was on its way, also with many at the same time', async () => {
  const { add, writes, ids } = world()
  add('before')
  await writes.begin()
  await Promise.all(
    ['1', '2', '3'].map((id) =>
      writes.around(id === '2' ? 'books-too' : 'books', `attempt-${id}`, async () => {
        await Bun.sleep(4 - Number(id))
        add(id)
        return DONE
      }),
    ),
  )
  await writes.end()
  expect(['1', '2', '3'].map((id) => ids(`attempt-${id}`))).toEqual([['books 1'], ['books 2'], ['books 3']])
  expect(ids('attempt-4')).toEqual([])
})

test('writes to two systems do not wait for each other', async () => {
  const { add, writes, ids } = world({ names: ['books', 'tickets'] })
  await writes.begin()
  const gate = Promise.withResolvers<ToolOutcome>()
  const first = writes.around('books', 'attempt-1', () => gate.promise)
  await writes.around('tickets', 'attempt-2', async () => (add('t', 'tickets'), DONE))
  gate.resolve(DONE)
  await first
  expect([ids('attempt-1'), ids('attempt-2')]).toEqual([[], ['tickets t']])
})

test('work that comes later belongs to the first write without an answer', async () => {
  const { add, writes, ids } = world()
  await writes.begin()
  await writes.around('books', 'lost', async () => LOST)
  await writes.around('books', 'broken', () => Promise.reject(new Error('made up'))).catch(() => {})
  add('late')
  await writes.around('books', 'next', async () => (add('own'), DONE))
  add('later')
  await writes.end()
  add('at the end')
  await writes.end()
  expect([ids('lost'), ids('broken'), ids('next')]).toEqual([['books late'], ['books later'], ['books own']])
})

test('a write without an answer that did its work already gets nothing more', async () => {
  const { add, writes, ids } = world()
  await writes.begin()
  await writes.around('books', 'lost', async () => (add('done'), LOST))
  add('by somebody else')
  await writes.end()
  expect(ids('lost')).toEqual(['books done'])
})

test('a system that shows nothing, and one that nobody watches, are called all the same', async () => {
  const { writes, ids } = world({ isShown: false })
  await writes.begin()
  expect(await writes.around('books', 'one', async () => DONE)).toBe(DONE)
  expect(await writes.around('else', 'two', async () => DONE)).toBe(DONE)
  await writes.end()
  expect([ids('one'), ids('two')]).toEqual([[], []])
})
