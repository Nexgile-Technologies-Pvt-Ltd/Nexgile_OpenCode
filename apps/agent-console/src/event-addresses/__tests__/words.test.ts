/** What the page says of an address and of what arrived there, in both languages, the places in a message, and what its address asks for (FLW-2, #2063). */
import { expect, test } from 'bun:test'
import { textsOf } from '../../i18n/all.ts'
import { askedOf, listQuery, NOTHING, pathTo } from '../asked.ts'
import { messageKey } from '../messages.ts'
import { lastOf, lineOfPlace, linesOf, messageIn, placesIn } from '../places.ts'
import { settingWords } from '../setting-words.ts'
import { answerWords, type Arrival, arrivedAt, eventWords, isBad, nameOf, ofWorkflow, shortEvent, toneOf, whyWords } from '../words.ts'

const [en, de] = [textsOf('en'), textsOf('de')]
const line = (part: Partial<Arrival>): Arrival => ({ outcome: 'started', status: 202, why: null, place: null, field: null, times: 1, event: null, eventId: null, cameAs: null, ...part }) as Arrival

test('what the other system was told, and what that means', () => {
  const cases: ReadonlyArray<readonly [Partial<Arrival>, string, string, string]> = [
    [{}, 'good', '202', '202'],
    [{ outcome: 'again' }, 'plain', '202, was here before', '202, war schon hier'],
    [{ outcome: 'joined' }, 'plain', '202, its case has a run already', '202, sein Fall hat schon einen Lauf'],
    [{ outcome: 'joined', cameAs: 2 }, 'plain', '202, its case has a run already, and this is new for it', '202, sein Fall hat schon einen Lauf, und das ist neu dazu'],
    [{ outcome: 'not_wanted' }, 'plain', '202, not wanted', '202, nicht gewünscht'],
    [{ outcome: 'hello' }, 'plain', '202, no event', '202, kein Ereignis'],
    [{ outcome: 'hello', status: 200, why: 'question' }, 'plain', '200, a question, answered', '200, eine Frage, beantwortet'],
    [{ outcome: 'hello', why: 'empty' }, 'plain', '202, no event in it', '202, kein Ereignis darin'],
    [{ outcome: 'not_proven', status: 401, why: 'wrong_signature' }, 'bad', '401, signature is wrong', '401, Unterschrift ist falsch'],
    [{ outcome: 'refused', status: 422, why: 'missing', place: 'body.customer.id', field: 'order' }, 'bad', '422, customer.id is missing', '422, customer.id fehlt'],
    // without a place in the message, the name of the value
    [{ outcome: 'refused', status: 422, why: 'missing', field: 'order' }, 'bad', '422, order is missing', '422, order fehlt'],
  ]
  for (const [part, tone, english, german] of cases) expect([toneOf(line(part)), answerWords(en, line(part)), answerWords(de, line(part))]).toEqual([tone as never, english, german])
  expect(answerWords(en, line({ outcome: 'not_proven', status: 401, why: 'wrong_signature', times: 12 }))).toBe('401, signature is wrong, 12 times in this minute')
})

test('every reason that nobody knows has words too, and only what was refused has one', () => {
  expect(whyWords(en, line({ outcome: 'refused', why: 'something_new' }))).not.toBeNull()
  // a word that every object has is none of ours
  expect(whyWords(en, line({ outcome: 'refused', why: 'constructor', place: 'body.a' }))).toContain('a ')
  expect(whyWords(en, line({ outcome: 'started', why: 'missing' }))).toBeNull()
  expect((['started', 'again', 'joined', 'not_wanted', 'hello', 'refused', 'not_proven', 'too_many'] as const).filter((outcome) => isBad({ outcome }))).toEqual(['refused', 'not_proven', 'too_many'])
})

test('the name of an event with its id, whole and in a list', () => {
  const both = (part: Partial<Arrival>) => [eventWords(en, line(part)), shortEvent(en, line(part))]
  expect(both({ event: 'order.returned', eventId: '88213' })).toEqual(['order.returned · 88213', 'order.returned · 88213'])
  expect(both({ event: 'issues.opened', eventId: '72d3162e-cc78-11e3-81ab-4c9367dc0958' })).toEqual(['issues.opened · 72d3162e-cc78-11e3-81ab-4c9367dc0958', 'issues.opened · 72d3162e-cc7…'])
  expect(both({ event: 'push' })).toEqual(['push', 'push'])
  expect(both({})).toEqual(['Without a name', 'Without a name'])
  expect(both({ outcome: 'not_proven' })).toEqual(['Unknown', 'Unknown'])
})

test('a time of today to the second, and of another day with the day', () => {
  const now = Date.parse('2026-12-28T10:00:00Z')
  expect(arrivedAt(en, '2026-12-28T08:41:07Z', now, 'Europe/Berlin')).toBe('09:41:07')
  expect(arrivedAt(en, '2026-12-27T08:41:07Z', now, 'Europe/Berlin')).toBe('Yesterday, 09:41')
  // it is another day already where this person is
  expect(arrivedAt(de, '2026-12-28T10:00:00Z', Date.parse('2026-12-28T16:00:00Z'), 'Asia/Tokyo')).toBe('Gestern, 19:00')
  // on the day on which the clocks change
  expect(arrivedAt(en, '2027-03-28T00:59:59Z', Date.parse('2027-03-28T01:00:00Z'), 'Europe/Berlin')).toBe('01:59:59')
})

test('what an address is called, and where it comes from', () => {
  const of = (part: object) => ({ title: 'Orders', workflowTitle: 'Take back an order', workflow: 'returns', packageTitle: 'Returns', package: 'shop', version: '1.8.0', ...part }) as never
  expect([nameOf(of({})), nameOf(of({ title: null })), nameOf(of({ title: null, workflowTitle: null }))]).toEqual(['Orders', 'Take back an order', 'returns'])
  expect([ofWorkflow(of({})), ofWorkflow(of({ title: null })), ofWorkflow(of({ version: null, packageTitle: null }))]).toEqual(['Take back an order · Returns 1.8.0', 'Returns 1.8.0', 'Take back an order · shop'])
})

test('a setting in one line, for whoever agrees to it', () => {
  expect(settingWords(en, { title: 'Orders', sign: { form: 'github' }, take: ['order.returned', 'order.*'], input: { order: { from: 'body.id' }, note: { value: 'x' } } })).toBe('Orders: GitHub: X-Hub-Signature-256; takes only order.returned, order.*; sets order, note')
  expect(settingWords(de, { sign: { form: 'basic', user: 'shop' }, input: {} })).toBe('Name und Passwort')
  for (const other of [null, {}, { sign: {} }, { sign: { form: 'md5' } }]) expect(settingWords(en, other)).toBeNull()
})

test('each sentence of the Runtime about a field has words of the page, and another one stays as it is', () => {
  expect(messageKey('is no place in a message: "customer id"')).toBe('addresses.wrong.place')
  expect(messageKey('is missing: to take only some events, say where their name stands')).toBe('addresses.form.event.missing')
  expect(messageKey('is missing')).toBe('starts.field.missing')
  expect(messageKey('is something new')).toBeNull()
})

const BODY = { type: 'order.returned', customer: { id: 'C-1', 'first name': 'Ada' }, lines: [{ n: 1 }, { n: 2, extra: true }], none: null, empty: {}, list: [] }
test('the places of a message', () => {
  expect(placesIn(BODY)).toEqual(['body.type', 'body.customer', 'body.customer.id', 'body.customer["first name"]', 'body.lines', 'body.lines[0]', 'body.lines[0].n', 'body.none', 'body.empty', 'body.list'])
  for (const none of [null, 'text', 3, {}, []]) expect(placesIn(none)).toEqual([])
  // a message that is large or deep makes no endless list
  expect(placesIn(Object.fromEntries(Array.from({ length: 1000 }, (_, at) => [`n${at}`, at])))).toHaveLength(300)
  let deep: object = {}
  for (let at = 0; at < 100; at++) deep = { deep }
  expect(placesIn(deep)).toHaveLength(8)
})

test('a message line by line is the message, and the line of a place is found', () => {
  const lines = linesOf(BODY)
  expect(JSON.parse(lines.map(({ text }) => text).join('\n'))).toEqual(BODY)
  const at = (place: string) => {
    const found = lineOfPlace(lines, place)
    return found && [lines[found.at]!.text.trim(), found.isThere]
  }
  expect(at('body.customer.id')).toEqual(['"id": "C-1",', true])
  expect(at('body.lines[1].n')).toEqual(['"n": 2,', true])
  // what is missing is shown at the group in which it should be
  expect(at('body.customer.number')).toEqual(['"customer": {', false])
  expect(at('body.empty.id')).toEqual(['"empty": {},', false])
  expect(at('body.nothing.at.all')).toEqual(['{', false])
  // "customers" is not a part of "customer"
  expect(at('body.customers.id')).toEqual(['{', false])
  expect(at('body')).toEqual(['{', true])
  for (const other of ['headers.x-id', 'id', 'bodyguard']) expect(at(other)).toBeNull()
  expect(['body.customer.id', 'body.customer["first name"]', 'body.lines[0]', 'body', 'id'].map(lastOf)).toEqual(['id', 'first name', '0', 'body', 'id'])
})

test('a message that somebody writes', () => {
  expect(messageIn('null')).toEqual({ body: null })
  for (const none of ['', '{', '<a/>', "{'a': 1}"]) expect(messageIn(none)).toBeNull()
})

test('the address of the page and what it asks for', () => {
  const again = (path: string) => askedOf(new URL(path, 'https://console.test').searchParams)
  const all = [NOTHING, { ...NOTHING, open: { kind: 'new' } }, { search: 'shop & co', state: 'no_secret', after: 'a|b', open: { kind: 'address', address: 'shop.returns.shop', event: '01a' } }, { ...NOTHING, open: { kind: 'address', address: 'shop.returns._k3f9a2xy', event: '' } }] as const
  for (const asked of all) expect(again(pathTo('finance', asked))).toEqual(asked)
  expect(pathTo('finance')).toBe('areas/finance/starts/systems')
  // what nobody knows counts as nothing
  expect(again('?state=<b>&search=%20%20&event=01a')).toEqual(NOTHING)
  expect(again(`?search=${'x'.repeat(500)}`).search).toHaveLength(200)
  expect(listQuery({ ...NOTHING, state: 'gone', search: 'a' })).toEqual({ state: 'gone', search: 'a', limit: 50 })
})
