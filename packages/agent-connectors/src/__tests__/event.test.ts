/** What a system tells by itself, with the shapes of several systems and with what somebody would try. */
import { describe, expect, test } from 'bun:test'
import { accountIn, entryInEvent, eventsIn, isAboutTelling, isChosen, isMeant, nameOfEntry, saidUnder, secretsIn, signedBytes, startIn, timeOfEntry } from '../index.ts'
import type { Json } from '../json.ts'
import type { AppDescription, StartDescription } from '../schema/index.ts'

const text = (bytes: Uint8Array | null) => bytes && new TextDecoder().decode(bytes)
const body = new TextEncoder().encode('{"a":1}')
const OURS = 'https://agents.acme.test/api/v1/connection-events/office.mine'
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
    expect(text(signedBytes({ header: 'x-mark', of: '{body}' }, at, body, OURS))).toBe('{"a":1}')
    expect(text(signedBytes({ header: 'x-mark', of: 'v0:{header:X-Time}:{body}' }, at, body, OURS))).toBe('v0:1700000000:{"a":1}')
    expect(text(signedBytes({ header: 'x-mark', of: '{body}' }, at, new Uint8Array(), OURS))).toBe('')
    // a system that signs where it goes
    expect(text(signedBytes({ header: 'x-mark', of: 'POST{address}{body}{header:X-Time}' }, at, body, OURS))).toBe(`POST${OURS}{"a":1}1700000000`)
  })
  test('is nothing when a header is missing, and a body keeps its bytes', () => {
    expect(signedBytes({ header: 'x-mark', of: '{header:x-other}.{body}' }, at, body, OURS)).toBeNull()
    // no text in UTF-8, and words that look like a place
    const odd = new Uint8Array([0xff, 0x00, ...new TextEncoder().encode('{header:x-time}')])
    expect(signedBytes({ header: 'x-mark', of: '{body}' }, at, odd, OURS)).toEqual(odd)
  })
  test('can stand in the header of the signature, beside it', () => {
    const says = (header: string | null) => (name: string) => (name === 'x-mark' ? header : null)
    const of = { header: 'x-mark', of: '{part:t}.{body}' }
    expect(text(signedBytes(of, says('t=1700000000,v1=aa,v1=bb,v0=cc,note=x=y'), body, OURS))).toBe('1700000000.{"a":1}')
    // the first one counts, here and where the time is read
    expect(text(signedBytes(of, says('v1=aa, t=1700000000 ,t=1800000000'), body, OURS))).toBe('1700000000.{"a":1}')
    for (const header of [null, '', 'v1=aa', 'T=1700000000,v1=aa', 'xt=1700000000', 't']) expect(signedBytes(of, says(header), body, OURS)).toBeNull()
    expect(saidUnder('t=1700000000,v1=aa,v1=bb,v0=cc,note=x=y', 'v1')).toEqual(['aa', 'bb'])
    expect([saidUnder('t=1,note=x=y', 'note'), saidUnder('t=1', 'v1'), saidUnder(null, 'v1')]).toEqual([['x=y'], [], []])
  })
})

describe('an event', () => {
  test('is the body, or each one of a list that a system sends at once', () => {
    expect(eventsIn({}, { a: 1 })).toEqual([{ a: 1 }])
    expect(eventsIn({}, [{ a: 1 }])).toEqual([[{ a: 1 }]])
    expect(eventsIn({ list: true }, [{ a: 1 }, 7])).toEqual([{ a: 1 }, 7])
    for (const odd of [{ a: 1 }, null, 'text']) expect(eventsIn({ list: true }, odd)).toEqual([])
  })
  test('is each one of a list that lies deeper, and brings a secret only when all of them do', () => {
    const about = { list: 'value', secret_in: 'clientState' }
    const two = { value: [{ clientState: 'a', id: 1 }, { clientState: 'b', id: 2 }] }
    expect([eventsIn(about, two), secretsIn(about, two)]).toEqual([two.value, ['a', 'b']])
    for (const odd of [{ value: { clientState: 'a' } }, {}, [], null, 'text'] as Json[]) expect([eventsIn(about, odd), secretsIn(about, odd)]).toEqual([[], null])
    for (const one of [{}, { clientState: '' }, { clientState: 7 }, { clientState: ['a'] }, null, 'a'] as Json[]) expect(secretsIn(about, { value: [...two.value, one] })).toBeNull()
    expect(secretsIn({ secret_in: ['in', 'secret'] }, { in: { secret: 'a' } })).toEqual(['a'])
    expect(secretsIn({ list: 'value' }, two)).toBeNull()
  })
  test('is about the telling itself when something stands at that place', () => {
    const about = { renew: { every: '1h', code: 'tell', when: 'lifecycleEvent' } }
    expect([{ lifecycleEvent: 'missed' }, { lifecycleEvent: '' }, { lifecycleEvent: null }, {}, null, 'x'].map((event) => isAboutTelling(about, event as Json))).toEqual([true, false, false, false, false, false])
    expect(isAboutTelling({ renew: { every: '1h', code: 'tell' } }, { lifecycleEvent: 'missed' })).toBeFalse()
    expect(isAboutTelling({}, { lifecycleEvent: 'missed' })).toBeFalse()
  })
  test('means the start, whether its name is a text or a number', () => {
    expect(isMeant(start.event!, { event_name: 'item:completed' })).toBeTrue()
    expect(isMeant({ is: { at: 'kind', one_of: ['7'] } }, { kind: 7 })).toBeTrue()
    const refunds = { is: { at: 'number', begins_with: 'gid://shop/Refund/' } }
    expect([isMeant(refunds, { number: 'gid://shop/Refund/7' }), isMeant(refunds, { number: 'gid://shop/Order/7' }), isMeant(refunds, { number: 7 }), isMeant(refunds, {})]).toEqual([true, false, false, false])
    for (const other of [{ event_name: 'item:added' }, { event_name: ['item:completed'] }, { event_name: null }, {}, [], null, 'item:completed', 7] as Json[]) expect(isMeant(start.event!, other)).toBeFalse()
  })
  test('means the start without a name, when the system tells only this', () => {
    for (const any of [{}, [], null, 'x'] as Json[]) expect(isMeant({}, any)).toBeTrue()
  })
  test('lies in the message of another service as JSON in Base64, in both of its alphabets', () => {
    const event = { mailbox: 'mia@acme.test', text: 'Grüße ??>>' }
    const coded = Buffer.from(JSON.stringify(event))
    for (const data of [coded.toString('base64'), coded.toString('base64url')]) expect(eventsIn({ inside: 'message.data' }, { message: { data } })).toEqual([event])
    expect(eventsIn({}, event)).toEqual([event])
    for (const data of ['', '%', 'bm8gSlNPTg==', '/w==', 7, null, {}] as Json[]) expect(eventsIn({ inside: 'message.data' }, { message: { data } })).toEqual([])
    for (const other of [null, [], 'x', {}] as Json[]) expect(eventsIn({ inside: 'message.data' }, other)).toEqual([])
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
