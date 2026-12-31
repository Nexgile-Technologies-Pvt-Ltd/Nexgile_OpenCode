/**
 * What Google seldom answers, so the made-up one never does: a change that it refuses for another reason than a new state of the document, a part without its number, an answer without
 * what belongs in it, more documents than one start takes. Each `ask` gets what stands here.
 */
import { expect, test } from 'bun:test'
import type { Json, JsonObject } from '../../../json.ts'
import type { AppFunction, FunctionParts, Show } from '../../index.ts'
import { RUN as DOCS } from '../docs/index.ts'
import { RUN as TASKS, SHOW } from '../tasks.ts'

interface Asked { method: string; path: string; at?: string; body?: any; query?: JsonObject }
type Said = JsonObject | Json[] | { status: number; value: Json } | Error | null
const isWhole = (said: Said): said is { status: number; value: Json } => said !== null && !(said instanceof Error) && !Array.isArray(said) && 'status' in said && 'value' in said
/** Does it with these answers, and says what was asked. */
async function done(action: AppFunction, input: JsonObject, answer: (asked: Asked, nth: number) => Said, more: JsonObject = {}): Promise<{ output: any; error: any; asked: Asked[]; waited: number[] }> {
  const asked: Asked[] = []
  const waited: number[] = []
  const parts = {
    input, known: null, run: { uuid: 'u', since: '2027-03-22T08:00:00Z', until: '2027-03-22T09:00:00Z' }, limit: 100, now: () => new Date('2027-03-22T09:00:00Z'), isAgreed: false,
    turn: async () => {}, wait: async (ms: number) => void waited.push(ms), writeDown: async () => {}, note: () => {},
    ask: async ({ method, path, at, query }: Asked, values: JsonObject, { asFile }: { asFile?: number } = {}) => {
      const one: Asked = { method, path, ...(at && { at }), ...(query && { query }), body: values.body }
      asked.push(one)
      const said = answer(one, asked.filter((other) => other.method === method && other.at === at).length)
      if (said instanceof Error) throw said
      const { status, value } = isWhole(said) ? said : { status: 200, value: said }
      return { status, headers: {}, headerOf: () => null, ...(asFile !== undefined && status === 200 ? { file: { bytes: new TextEncoder().encode(JSON.stringify(value)) } } : { value }) }
    },
    ...more,
  } as unknown as FunctionParts
  try {
    return { output: await action(parts), error: null, asked, waited }
  } catch (error) {
    return { output: null, error, asked, waited }
  }
}
const line = (at: number, words: string): JsonObject => ({ startIndex: at, endIndex: at + words.length + 1, paragraph: { elements: [{ startIndex: at, endIndex: at + words.length + 1, textRun: { content: `${words}\n`, textStyle: {} } }], paragraphStyle: {} } })
const TEXT: JsonObject = { documentId: 'document', title: 'Offer', revisionId: 'r1', tabs: [{ tabProperties: { tabId: 't.0', title: 'Tab' }, documentTab: { body: { content: [{ endIndex: 1, sectionBreak: {} }, line(1, 'Offer'), line(7, 'Price')] } } }] }
const refused = (message: string) => ({ status: 400, value: { error: { code: 400, message, status: 'INVALID_ARGUMENT' } } })
const CHANGED: JsonObject = { replies: [], writeControl: { requiredRevisionId: 'r2' } }
const input = { document: 'document' }
const posts = (asked: Asked[]) => asked.filter(({ method }) => method === 'POST')

test('a change that Google refuses is asked for once, and its words come along', async () => {
  const mark = /\[(b2-\w+)\]/.exec((await done(DOCS['read-document']!, input, () => TEXT)).output.text)![1]!
  for (const [action, more] of [['replace-text', { find: 'Price', text: 'Cost' }], ['write-comment', { block: mark, text: 'Why?' }]] as const) {
    const { error, asked, waited } = await done(DOCS[action]!, { ...input, ...more }, ({ method }) => (method === 'GET' ? TEXT : refused('Invalid requests[0]: no such range.')))
    expect([action, error?.message, posts(asked).length, waited]).toEqual([action, expect.stringMatching(/Google has refused .*nothing in the document is different: Invalid requests\[0\]: no such range\./), 1, []])
  }
})

test('three times another state of the document: nothing is written, and the sentence says why', async () => {
  const mark = /\[(b2-\w+)\]/.exec((await done(DOCS['read-document']!, input, () => TEXT)).output.text)![1]!
  for (const [action, more] of [['replace-text', { find: 'Price', text: 'Cost' }], ['write-comment', { block: mark, text: 'Why?' }]] as const) {
    const { error, asked, waited } = await done(DOCS[action]!, { ...input, ...more }, ({ method }) => (method === 'GET' ? TEXT : refused('The required revision ID does not match the latest revision.')))
    expect([action, error?.message, posts(asked).length, waited.length]).toEqual([action, expect.stringMatching(/Somebody is writing in this document so fast.*Try it again in a minute/), 3, 2])
  }
})

test('who has changed the document last is only good to know', async () => {
  const mark = /\[b2-(\w+)\]/.exec((await done(DOCS['read-document']!, input, () => TEXT)).output.text)![1]!
  const change = (drive: Said) => done(DOCS['replace-text']!, { ...input, block: `b7-${mark}`, text: 'Cost' }, ({ method, at }) => (at === 'drive' ? drive : method === 'GET' ? TEXT : CHANGED))
  const no = Object.assign(new Error('no'), { kind: 'refused', code: 'server_refused' })
  const answers: Said[] = [{ status: 403, value: { error: {} } }, { status: 404, value: { lastModifyingUser: { displayName: 'Kim' } } }, { status: 200, value: null }, { status: 200, value: [] }, { lastModifyingUser: 'x' }, { lastModifyingUser: { me: true, displayName: 'Me' }, modifiedTime: '2027-03-22T08:59:00Z' }, no]
  for (const drive of answers) {
    const { output, error } = await change(drive)
    expect([drive, error, output?.moved?.length, output?.changedBy, output?.changedAt]).toEqual([drive, null, 1, undefined, undefined])
  }
  expect((await change({ lastModifyingUser: { displayName: 'Eddie' }, modifiedTime: '2027-03-22T08:59:00Z' })).output).toMatchObject({ changedBy: 'Eddie', changedAt: '2027-03-22T08:59:00Z' })
  // nobody knows what this is, so nobody goes on as if nothing were
  const lost = new Error('The line is gone.')
  expect((await change(lost)).error).toBe(lost)
})

test('the number of a new part comes from the answer, and from the document when the answer has none', async () => {
  const withHeader = structuredClone(TEXT) as any
  withHeader.tabs[0].documentTab.headers = { h1: { headerId: 'h1', content: [{ startIndex: 0, endIndex: 1, paragraph: { elements: [{ startIndex: 0, endIndex: 1, textRun: { content: '\n', textStyle: {} } }], paragraphStyle: {} } }] } }
  withHeader.tabs[0].documentTab.documentStyle = { defaultHeaderId: 'h1' }
  for (const [replies, reads] of [[[{}, { createHeader: { headerId: 'h1' } }], 1], [[null, { createHeader: { headerId: 'h1' } }], 1], [[{}, { createHeader: {} }], 2], [[{ createHeader: null }], 2], [undefined, 2]] as Array<[Json[] | undefined, number]>) {
    const { error, asked } = await done(DOCS['write-header']!, { ...input, text: 'Acme' }, ({ method }, nth) => (method === 'GET' ? (nth === 1 ? TEXT : withHeader) : nth === 1 ? { ...CHANGED, ...(replies && { replies }) } : CHANGED))
    const [, second] = posts(asked)
    expect([replies, error, asked.filter(({ method }) => method === 'GET').length, second?.body.requests[0].insertText]).toEqual([replies, null, reads, { location: { index: 0, segmentId: 'h1', tabId: 't.0' }, text: 'Acme' }])
  }
})

test('a comment: an answer with gaps is read, and an address that is none is refused before Google hears of it', async () => {
  const block = /\[(b2-\w+)\]/.exec((await done(DOCS['read-document']!, input, () => TEXT)).output.text)![1]!
  const said = await done(DOCS['write-comment']!, { ...input, block, text: 'Why?' }, ({ method }) => (method === 'GET' ? TEXT : { ...CHANGED, replies: [null, 'x', { insertComment: { commentThread: { commentId: 'c1' } } }] }))
  expect([said.error, said.output?.comment]).toEqual([null, 'c1'])
  for (const wrong of ['kim', 'kim@', '@acme.test', 'kim@acme.test, adam@acme.test']) {
    const { error, asked } = await done(DOCS['write-comment']!, { ...input, block, text: 'Why?', for: wrong }, () => TEXT)
    expect([wrong, error?.message, asked]).toEqual([wrong, `"${wrong}" is no mail address.`, []])
  }
})

test('a start about documents: a file without a time is no answer, too many are said, and no more than wanted come', async () => {
  const start = DOCS['document-changed']!
  const file = (id: string, more: JsonObject = {}): JsonObject => ({ id, name: `Offer ${id}`, mimeType: 'application/vnd.google-apps.document', parents: ['folder'], modifiedTime: '2027-03-22T08:30:00Z', lastModifyingUser: { displayName: 'Eddie', me: false }, ...more })
  for (const modifiedTime of [undefined, '', 'yesterday']) expect((await done(start, { document: 'document' }, () => file('a', { modifiedTime: modifiedTime ?? null }))).error).toMatchObject({ name: 'TypeError', message: 'This file has no time.' })
  const files = Array.from({ length: 1000 }, (_, nth) => file(`f${nth}`))
  expect((await done(start, { folder: 'folder' }, () => ({ files, nextPageToken: 'more' }))).error?.message).toMatch(/More than 1,000 documents of this folder/)
  const whole = await done(start, { folder: 'folder' }, () => ({ files }))
  // one more than wanted says that there are others
  expect([whole.error, whole.output.documents.length]).toEqual([null, 101])
})

test('tasks: an account without a list, a task without a number, more than wanted, and one that is gone', async () => {
  const lists = { kind: 'tasks#taskLists', items: [{ id: 'l1', title: 'Mine' }, { id: 'l2', title: 'Offers' }] }
  const task = (id: string): JsonObject => ({ id, title: id, status: 'needsAction', position: id })
  const none = await done(TASKS['make-task']!, { title: 'Call Kim' }, () => ({ kind: 'tasks#taskLists' }))
  expect([none.error?.message, posts(none.asked)]).toEqual(['This account has no list of tasks.', []])
  expect((await done(TASKS['find-tasks']!, {}, ({ path }) => (path.endsWith('/lists') ? lists : { kind: 'tasks#tasks', items: [{ title: 'x' }] }))).error).toMatchObject({ name: 'TypeError', message: 'This is no task.' })
  const many = await done(TASKS['find-tasks']!, {}, ({ path }) => (path.endsWith('/lists') ? lists : { kind: 'tasks#tasks', items: ['a', 'b', 'c'].map(task) }), { limit: 2 })
  // the second list is not asked any more
  expect([many.error, many.output.tasks.length, many.asked.length]).toEqual([null, 3, 2])
  const gone = await done(TASKS['move-task']!, { task: 'l1/a', behind: 'l1/b' }, ({ path }) => (path.endsWith('/lists') ? lists : { kind: 'tasks#tasks', items: [task('b')] }))
  expect(gone.error?.message).toBe('This task is not there any more.')
})

test('what goes with a task is shown while it is there, and not again behind a call that was heard', async () => {
  const items: JsonObject[] = [{ id: 'a', title: 'Offer', due: '2027-03-26T00:00:00.000Z' }, { id: 'b', title: 'Prices', parent: 'a', notes: 'Soon' }, { id: 'c', title: 'Other' }]
  const shown = async (task: Said, more: JsonObject = {}) => (await done(SHOW['tasks-that-go']! as Show as unknown as AppFunction, { task: 'l1/a' }, ({ path }) => (path.endsWith('/{task}') ? task : path.endsWith('/tasks') ? { kind: 'tasks#tasks', items } : { id: 'l1', title: 'Offers' }), more)).output
  expect(await shown(items[0]!)).toEqual({ parts: [{ title: 'Offer', text: '2027-03-26' }, { title: 'Prices', text: 'Soon' }], records: 2, facts: [{ kind: 'stands_in', value: 'Offers' }] })
  expect(await shown({ status: 404, value: { error: {} } })).toEqual({ parts: [] })
  expect(await shown({ ...items[0]!, deleted: true })).toEqual({ parts: [] })
  expect(await shown(items[0]!, { known: {} })).toEqual({ parts: [] })
})

test('a list that is not there any more is deleted already', async () => {
  const { output, error, asked } = await done(TASKS['delete-task-list']!, { list: 'l1' }, () => ({ status: 404, value: { error: {} } }))
  expect([error, output, asked.map(({ method }) => method)]).toEqual([null, { list: 'l1' }, ['GET']])
})

test('what is done, and what has no day, is due on no day', async () => {
  const items: JsonObject[] = [{ id: 'a', title: 'A', due: '2027-03-22T00:00:00.000Z' }, { id: 'b', title: 'B', due: '2027-03-22T00:00:00.000Z', status: 'completed' }, { id: 'c', title: 'C' }, { id: 'd', title: 'D', due: '2027-03-23T00:00:00.000Z' }, { id: 'e', title: 'E', due: '2027-03-21T00:00:00.000Z', updated: '2027-03-22T08:30:00Z' }]
  const { output, error } = await done(TASKS['task-due']!, { from: '08:30' }, ({ path }) => (path.endsWith('/lists') ? { kind: 'tasks#taskLists', items: [{ id: 'l1', title: 'Mine' }] } : { kind: 'tasks#tasks', items }))
  expect([error, output?.tasks.map(({ title, at }: { title: string; at: string }) => [title, at])]).toEqual([null, [['A', '2027-03-22T08:30:00Z']]])
})
