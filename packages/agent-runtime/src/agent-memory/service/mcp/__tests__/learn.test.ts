/** What the two made-up entries of a trial find out about the answers of a server, and what they do not take for right (REM-2). */
import { describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { fastClock } from '../../__tests__/world.ts'
import type { Join } from '../join.ts'
import { learn } from '../learn.ts'
import { ToolError } from '../server.ts'
import { Scripted, tool, type Tools } from './scripted.ts'

const clock = fastClock({ from: Date.now(), times: 50 })
type Kept = { id: string; text: string; memory: string }
const JOIN: Join = { write: tool('add', { text: '{text}', memory: '{memory}' }), list: tool('list', { user: '{owner}' }), delete: tool('delete', { id: '{id}' }) }

/** A server that shows its entries as `shows` says. `deletes`: which ones go with an id, or the one that has it. */
function world({ shows, answers = (items) => ({ items }), deletes, tools = () => ({}) }: { shows(one: Kept, at: number): JsonObject; answers?(items: JsonObject[]): unknown; deletes?(one: Kept, id: unknown): boolean; tools?(kept: Kept[]): Tools }) {
  const kept: Kept[] = []
  const asked: unknown[] = []
  const server = new Scripted({
    add: ({ text, memory }) => { kept.push({ id: `t-${kept.length + 7}`, text: text as string, memory: memory as string }); return { ok: true } },
    list: () => answers(kept.map(shows)),
    delete: ({ id }) => {
      asked.push(id)
      const go = kept.filter((one) => (deletes ? deletes(one, id) : one.id === id))
      if (go.length === 0) throw new ToolError('delete', 'There is no such entry.')
      for (const one of go) kept.splice(kept.indexOf(one), 1)
      return { ok: true }
    },
    ...tools(kept),
  })
  return { kept, asked, learned: (more: Partial<Join> = {}, list: Partial<Join['list']> = {}, signal = new AbortController().signal) => learn(server, { ...JOIN, ...more, list: { ...JOIN.list, ...list } }, { clock, signal }) }
}

describe('the list', () => {
  test('that shows all entries in one text cannot be used, and nothing is left there', async () => {
    const { learned, kept } = world({ shows: ({ id, text }) => ({ id, text }), answers: (items) => ({ report: items.map(({ text }) => text).join('\n---\n') }), tools: (all) => ({ forget: () => all.splice(0) }) })
    expect(await learned({ forget: tool('forget', { user: '{owner}' }) })).toEqual({ ok: false, call: 'list', path: 'entries', problem: 'list: both made-up entries stand in one text. The list has to show each one by itself' })
    expect(kept).toEqual([])
  })
  test('a place of the text that somebody has said and that is not right is named', async () => {
    const { learned } = world({ shows: ({ id, text }) => ({ id, text }) })
    expect(await learned({}, { text: 'body' })).toMatchObject({ ok: false, call: 'list', path: 'text', problem: expect.stringContaining('list: the text of an entry does not stand at "items.0.body"') })
  })
})

describe('the id', () => {
  test('is not that of the memory, although each of the two entries goes away with it: in a memory there are more', async () => {
    const { learned, asked } = world({ shows: ({ id, text, memory }) => ({ memory_id: memory, text, ref: id }), deletes: (one, id) => one.memory === id || one.id === id })
    expect(await learned()).toMatchObject({ ok: true, join: { list: { id: 'ref' } } })
    expect(asked).toEqual(['t-7', 't-8'])
  })
  test('is looked for only in fields that are called like one: nobody tries to delete what another number names', async () => {
    const { learned, asked } = world({ shows: ({ id, text }, at) => ({ size: 100 + at, rank: at, text, meta: { uuid: id } }) })
    expect(await learned()).toMatchObject({ ok: true, join: { list: { id: 'meta.uuid' } } })
    expect(asked).toEqual(['t-7', 't-8'])
    const without = world({ shows: ({ text }, at) => ({ size: 100 + at, text }) })
    expect(await without.learned()).toMatchObject({ ok: false, call: 'list', path: 'id', problem: expect.stringContaining('list: no field of an entry looks like its id, and "delete" asks for one') })
    // `toEqual([])` takes a list of `undefined` for an empty one
    expect(without.asked).toHaveLength(0)
  })
  test('that is not known is not left out: some tools then delete everything that they have, also what others keep there', async () => {
    const all = ['of somebody else']
    const { learned } = world({ shows: ({ text }) => ({ text }), tools: () => ({ delete: ({ id }) => { if (id === undefined) all.length = 0; return { ok: true } } }) })
    expect(await learned()).toMatchObject({ ok: false, call: 'list', path: 'id', problem: expect.stringContaining('Two made-up entries of this trial may still stand there') })
    expect(all).toEqual(['of somebody else'])
  })
})

describe('the calls that can be left out', () => {
  const usual = ({ id, text }: Kept): JsonObject => ({ id, text })
  test('a tool that reads something else than the text is not taken for reading', async () => {
    const { learned, kept } = world({ shows: usual, tools: () => ({ read: () => ({ title: 'An entry' }) }) })
    expect(await learned({ read: tool('read', { id: '{id}' }) })).toEqual({ ok: false, call: 'read', path: 'text', problem: 'read: its answer does not have the text of the entry that it was asked for. Leave this call out: the Runtime then reads the list' })
    expect(kept).toEqual([])
  })
  test('nor one that finds nothing for finding', async () => {
    const { learned, kept } = world({ shows: usual, tools: () => ({ find: () => ({ items: [] }) }) })
    expect(await learned({ find: tool('find', { user: '{owner}', query: '{question}' }) })).toEqual({ ok: false, call: 'find', path: 'entries', problem: 'find: it does not find a made-up entry by a question about it. Leave this call out: the Runtime then compares by itself' })
    expect(kept).toEqual([])
  })
})

test('a trial whose time is up takes away what it has written', async () => {
  const ends = new AbortController()
  const { learned, kept } = world({ shows: ({ id, text }) => ({ id, text }), tools: () => ({ read: () => { ends.abort(); throw new DOMException('Its time is up.', 'TimeoutError') } }) })
  await expect(learned({ read: tool('read', { id: '{id}' }) }, {}, ends.signal)).rejects.toThrow('Its time is up.')
  expect(kept).toEqual([])
})
