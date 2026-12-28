/** What a system tells by itself, with the shapes of several systems and with what somebody would try. */
import { describe, expect, test } from 'bun:test'
import { accountIn, entryInEvent, isChosen, isMeant, nameOfEntry, signedBytes, startIn, timeOfEntry } from '../index.ts'
import type { Json } from '../json.ts'
import type { AppDescription, StartDescription } from '../schema/index.ts'

const text = (bytes: Uint8Array | null) => bytes && new TextDecoder().decode(bytes)
const body = new TextEncoder().encode('{"a":1}')
const at = (name: string) => ({ 'x-time': '1700000000' })[name.toLowerCase()] ?? null

const start = {
  output: { type: 'object', properties: { task: { type: 'string' }, number: { type: 'integer' }, finishedAt: { type: 'string', format: 'date-time' }, project: { type: 'string' }, day: { type: 'string', format: 'date' } }, required: ['task', 'finishedAt'] },
  fields: { task: 'id', finishedAt: 'completed_at' },
  only: { project: 'project' },
  ask: { id: '{task}/{finishedAt}', time: 'finishedAt' },
  event: { is: { at: 'event_name', one_of: ['item:completed'] }, account: 'user_id', value: 'event_data' },
} as unknown as StartDescription

describe('what is signed', () => {
  test('is the body, or the body behind what the headers say', () => {
    expect(text(signedBytes({ of: '{body}' }, at, body))).toBe('{"a":1}')
    expect(text(signedBytes({ of: 'v0:{header:X-Time}:{body}' }, at, body))).toBe('v0:1700000000:{"a":1}')
    expect(text(signedBytes({ of: '{body}' }, at, new Uint8Array()))).toBe('')
  })
  test('is nothing when a header is missing, and a body keeps its bytes', () => {
    expect(signedBytes({ of: '{header:x-other}.{body}' }, at, body)).toBeNull()
    // no text in UTF-8, and words that look like a place
    const odd = new Uint8Array([0xff, 0x00, ...new TextEncoder().encode('{header:x-time}')])
    expect(signedBytes({ of: '{body}' }, at, odd)).toEqual(odd)
  })
})

describe('an event', () => {
  test('means the start, whether its name is a text or a number', () => {
    expect(isMeant(start.event!, { event_name: 'item:completed' })).toBeTrue()
    expect(isMeant({ is: { at: 'kind', one_of: ['7'] } }, { kind: 7 })).toBeTrue()
    for (const other of [{ event_name: 'item:added' }, { event_name: ['item:completed'] }, { event_name: null }, {}, [], null, 'item:completed', 7] as Json[]) expect(isMeant(start.event!, other)).toBeFalse()
  })
  test('says whose it is, or that it does not say it', () => {
    expect([accountIn(start.event!, { user_id: 5 }), accountIn(start.event!, { user_id: 'u' })]).toEqual(['5', 'u'])
    for (const other of [{}, { user_id: '' }, { user_id: null }, { user_id: { id: 'u' } }, null] as Json[]) expect(accountIn(start.event!, other)).toBeNull()
    expect(accountIn({}, { user_id: 5 })).toBeUndefined()
  })
  test('holds the entry, or the system has to be asked', () => {
    expect(entryInEvent(start, { event_data: { id: 't', completed_at: '2027-03-30T10:39:38Z', secret: 'x' } })).toEqual({ task: 't', finishedAt: '2027-03-30T10:39:38Z' })
    for (const other of [{}, { event_data: null }, { event_data: 't' }, { event_data: [{ id: 't' }] }, null] as Json[]) expect(entryInEvent(start, other)).toBeNull()
    expect(entryInEvent({ ...start, event: { ...start.event!, tells_only: true } }, { event_data: { id: 't' } })).toBeNull()
    expect(entryInEvent({ ...start, event: { ...start.event!, value: undefined } }, { id: 't' })).toEqual({ task: 't' })
  })
})

describe('an entry', () => {
  const entry = { task: 'a', finishedAt: '2027-03-30T10:39:38.000000Z' }
  test('has the same name each time, however the time is written', () => {
    const name = nameOfEntry(start, entry)
    expect(name).toBe('a/2027-03-30T10%3A39%3A38.000Z')
    for (const finishedAt of ['2027-03-30T10:39:38Z', '2027-03-30T12:39:38+02:00', '2027-03-30T10:39:38.000Z']) expect(nameOfEntry(start, { ...entry, finishedAt })).toBe(name)
    expect(nameOfEntry(start, { ...entry, finishedAt: '2027-03-30T10:39:39Z' })).not.toBe(name)
  })
  test('cannot take the name of another one', () => {
    const two = { ...start, ask: { ...start.ask, id: '{task}/{project}' } }
    expect(nameOfEntry(two, { task: 'a/b', project: 'c' })).not.toBe(nameOfEntry(two, { task: 'a', project: 'b/c' }))
  })
  test('has none when a part of it is missing', () => {
    for (const other of [{ finishedAt: entry.finishedAt }, { ...entry, task: '' }, { ...entry, task: null }, { ...entry, task: ['a'] }]) expect(nameOfEntry(start, other)).toBeNull()
  })
  test('says when it happened, or that is no time', () => {
    expect(timeOfEntry(start, entry)).toEqual(new Date('2027-03-30T10:39:38Z'))
    for (const finishedAt of ['yesterday', '', 5, null]) expect(timeOfEntry(start, { ...entry, finishedAt })).toBeNull()
    expect(timeOfEntry(start, {})).toBeNull()
  })
  test('is one that somebody chose', () => {
    expect(isChosen(start, {}, entry)).toBeTrue()
    expect(isChosen(start, { project: 'p' }, { ...entry, project: 'p' })).toBeTrue()
    expect(isChosen(start, { project: ['q', 'p'] }, { ...entry, project: 'p' })).toBeTrue()
    // what is not there is not the one that somebody chose
    for (const [chosen, project] of [['p', 'q'], ['p', undefined], ['p', null], [['q'], 'p'], [[], 'p']] as const) expect(isChosen(start, { project: chosen as never }, { ...entry, ...(project !== undefined && { project }) })).toBeFalse()
    expect(isChosen({}, { project: 'p' }, entry)).toBeTrue()
  })
})

test('a start is found in the version that a package was tested with', () => {
  const ask = { answer: {} }
  const app = { starts: { done: { version: '2', fields: { link: { text: 'https://${settings.site}.made-up.test/{id}' } }, ask } }, older_starts: { done: [{ version: '1', ask }], gone: [{ version: '1', ask }] } } as unknown as AppDescription
  expect([startIn(app, { start: 'done', version: '2' })?.version, startIn(app, { start: 'done', version: '1' })?.version]).toEqual(['2', '1'])
  for (const other of [{ start: 'done', version: '3' }, { start: 'constructor', version: '1' }, { start: 'gone', version: '1' }]) expect(startIn(app, other)).toBeNull()
  expect(startIn({}, { start: 'done', version: '1' })).toBeNull()
  // a link names the site of the company, and so does the page where the address for events is written down
  const told = { starts: { done: { version: '1', event: { page: 'https://${settings.site}.made-up.test/hooks', signature: { of: '{body}' } }, ask } } } as unknown as AppDescription
  expect(startIn(told, { start: 'done', version: '1' }, { site: 'acme' })?.event).toEqual({ page: 'https://acme.made-up.test/hooks', signature: { of: '{body}' } } as never)
  expect(startIn(app, { start: 'done', version: '2' }, { site: 'acme' })?.fields).toEqual({ link: { text: 'https://acme.made-up.test/{id}' } })
})
