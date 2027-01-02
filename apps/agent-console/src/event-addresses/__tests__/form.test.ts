/** What somebody writes into the form of an address for events, and the setting that becomes of it, and back (FLW-2, #2063). */
import { describe, expect, test } from 'bun:test'
import type { ObjectData } from '@nexgile/agent-spec/schema'
import type { FormChoices } from '../../choices/chosen.ts'
import { type AddressDraft, type AddressValue, type ChoiceDraft, draftOf, emptyDraft, isSame, NO_FIELD, NO_WORD, type OneAddress, placeOf, read } from '../form.ts'

const input = {
  type: 'object',
  properties: { order: { type: 'string', maxLength: 80 }, pieces: { type: 'integer', minimum: 1 }, isUrgent: { type: 'boolean' }, at: { type: 'string', format: 'date-time' }, note: { type: 'string', maxLength: 1000 } },
  required: ['order'],
} as unknown as ObjectData
const place = (at: string) => ({ ...NO_FIELD, from: 'place' as const, place: at })
const BASE: AddressDraft = { ...emptyDraft('github'), workflow: 'shop/returns', title: 'Orders', fields: { order: place('body.id') } }
const wrong = (part: Partial<AddressDraft>, isOwn = true) => Object.fromEntries(read({ ...BASE, ...part }, input, isOwn).problems)
const value = (part: Partial<AddressDraft>, isOwn = true) => read({ ...BASE, ...part }, input, isOwn).value

describe('what the form keeps', () => {
  test('a system that is known needs nothing more', () => {
    for (const form of ['standard', 'github', 'gitlab', 'jira', 'graph', 'shopify', 'slack', 'stripe'] as const) expect(value({ form })).toEqual({ title: 'Orders', sign: { form }, input: { order: { from: 'body.id' } } })
  })
  test('any other says how it signs, and only what is not the usual', () => {
    expect(value({ form: 'hmac', header: ' X-Shop-Signature ' })!.sign).toEqual({ form: 'hmac', header: 'x-shop-signature' })
    expect(value({ form: 'hmac', header: 'x-a', hash: 'sha512', encoding: 'base64', before: 'v1=', signs: ' {headers.x-t}.{body} ', time: ' headers.x-t ' })!.sign).toEqual({ form: 'hmac', header: 'x-a', hash: 'sha512', encoding: 'base64', before: 'v1=', signs: '{headers.x-t}.{body}', time: 'headers.x-t' })
    // a space at its end belongs to it
    expect(value({ form: 'header', header: 'Authorization', before: 'Bearer ' })!.sign).toEqual({ form: 'header', header: 'authorization', before: 'Bearer ' })
    expect(value({ form: 'basic', user: ' shop ' })!.sign).toEqual({ form: 'basic', user: 'shop' })
    const one = '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----'
    expect(value({ form: 'certificate', certificates: `${one}\n\n${one}\n`, names: 'a.test, b.test\na.test' })!.sign).toEqual({ form: 'certificate', certificates: [one, one], names: ['a.test', 'b.test'] })
    expect(value({ form: 'salesforce', organization: '00D000000000001', byCertificate: true, certificates: one })!.sign).toEqual({ form: 'salesforce', organization: '00D000000000001', certificate: { certificates: [one] } })
  })
  test('what belongs to another way of signing is left out', () => {
    expect(value({ form: 'slack', header: 'x-a', user: 'shop', organization: '00D', certificates: 'x' })!.sign).toEqual({ form: 'slack' })
  })
  test('events, limits and the case', () => {
    expect(value({ isOnly: true, take: ' order.returned, order.* ,, order.returned', kilobytes: ' 64 ', perMinute: '60', keepDays: '0', eachEvent: true })).toMatchObject({ take: ['order.returned', 'order.*'], most: { kilobytes: 64, perMinute: 60 }, keepDays: 0, case: 'each_event' })
    // what somebody wrote before they chose "all" is not kept
    expect(value({ isOnly: false, take: 'order.returned' })).not.toHaveProperty('take')
    expect(value({ perMinute: '60' })!.most).toEqual({ perMinute: 60 })
    // it was one kilobyte once
    for (const kilobytes of ['1.000', '1,000', '1 000']) expect(value({ kilobytes })!.most).toEqual({ kilobytes: 1000 })
  })
  test('values of the run: a place, another value when nothing is there, a fixed one, and none', () => {
    const fields = {
      order: { ...place(' body.id '), hasOr: true, or: 'unknown' }, pieces: { ...NO_FIELD, from: 'value' as const, value: '3' }, isUrgent: { ...NO_FIELD, from: 'value' as const, value: 'yes' },
      note: { ...place('body.note'), hasOr: true, or: '' }, at: NO_FIELD,
    }
    expect(value({ fields })!.input).toEqual({ order: { from: 'body.id', or: 'unknown' }, pieces: { value: 3 }, isUrgent: { value: true }, note: { from: 'body.note', or: '' } })
    // the message itself is the input: nothing of the table is kept
    expect(value({ fields, isMapped: false })).not.toHaveProperty('input')
  })
  test('an address of a package keeps no title of its own, and nothing at all when it says what the package says', () => {
    expect(read({ ...BASE, form: 'standard', isMapped: false }, input, false)).toEqual({ value: null, problems: new Map() })
    expect(value({}, false)).toEqual({ sign: { form: 'github' }, input: { order: { from: 'body.id' } } })
    expect(value({ givenTitle: 'Of the file' }, false)).toMatchObject({ title: 'Of the file' })
    // with an access key the page changes nothing else
    expect(wrong({ form: 'access_key', isMapped: false }, false)).toEqual({})
    expect(wrong({ form: 'access_key', isMapped: false, isOnly: true, take: 'a' }, false)).toEqual({ 'sign.form': 'addresses.form.sign.notWithKey' })
  })
})

describe('what is missing is said at its field', () => {
  test('everything at once', () => {
    expect(wrong({ ...emptyDraft() })).toEqual({ workflow: 'addresses.form.workflow.missing', title: 'addresses.form.title.missing', 'sign.form': 'addresses.form.sign.missing', 'input.order': 'addresses.form.place.missing' })
  })
  test.each<[string, Partial<AddressDraft>, string]>([
    ['the header', { form: 'hmac', event: 'body.type' }, 'sign.header'], ['the key', { form: 'header' }, 'sign.header'], ['the user', { form: 'basic' }, 'sign.user'], ['the organisation', { form: 'salesforce' }, 'sign.organization'],
    ['the certificate', { form: 'certificate' }, 'sign.certificates'], ['the certificate of Salesforce', { form: 'salesforce', organization: '00D', byCertificate: true }, 'sign.certificate.certificates'],
    ['an event', { isOnly: true, take: ' , ' }, 'take'], ['the place of the name', { form: 'header', header: 'x-key', isOnly: true, take: 'a' }, 'event'],
    ['a whole number', { perMinute: '1.5' }, 'most.perMinute'], ['more than none', { kilobytes: '0' }, 'most.kilobytes'], ['a number', { keepDays: 'two' }, 'keepDays'], ['a value that every run needs', { fields: { order: NO_FIELD } }, 'input.order'],
    ['its place', { fields: { order: place('  ') } }, 'input.order'], ['the fixed value', { fields: { order: place('body.id'), pieces: { ...NO_FIELD, from: 'value' } } }, 'input.pieces'],
  ])('%s', (_, part, field) => expect(Object.keys(wrong(part))).toEqual([field]))
  test('the other value, when somebody wants one and writes none. A text can be empty', () => {
    const other = (name: string) => Object.keys(wrong({ fields: { order: place('body.id'), [name]: { ...place('body.n'), hasOr: true } } }))
    expect([other('pieces'), other('note')]).toEqual([['input.pieces'], []])
  })
})

test('what is saved comes back into the form as it was, for every way of signing', () => {
  const certificates = ['-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----']
  const all: AddressValue[] = [
    { title: 'Orders', sign: { form: 'hmac', header: 'x-a', hash: 'sha1', encoding: 'base64', before: 'v0=', signs: '{headers.x-t}:{body}', time: 'headers.x-t' }, event: 'body.type', id: 'headers.x-id', take: ['a', 'b.*'], input: { order: { from: 'body.id', or: 'none' }, pieces: { value: 2 }, isUrgent: { value: false } } },
    { title: 'Orders', sign: { form: 'salesforce', organization: '00D000000000001', certificate: { certificates, names: ['*.salesforce.com'] } }, most: { kilobytes: 10, perMinute: 5 }, keepDays: 3, case: 'each_event', input: { order: { from: 'id' } } },
    { title: 'Orders', sign: { form: 'certificate', certificates, names: ['shop.test'] } }, { title: 'Orders', sign: { form: 'basic', user: 'shop' } }, { title: 'Orders', sign: { form: 'header', header: 'authorization', before: 'Bearer ' } }, { title: 'Orders', sign: { form: 'github' } },
  ]
  for (const given of all) {
    const address = { package: 'shop', workflow: 'returns', title: 'Orders', isOwn: true, form: given.sign.form } as OneAddress['address']
    const draft = draftOf({ address, value: given as unknown as OneAddress['value'] }, input)
    expect(read(draft, input, true)).toEqual({ value: given, problems: new Map() })
    expect(isSame(draft, { ...draft, title: ' Orders ' }, input, true)).toBe(true)
    expect(isSame(draft, { ...draft, title: 'Others' }, input, true)).toBe(false)
  }
})

test('two drafts that are both wrong are the same only with the same words', () => {
  const draft = { ...BASE, perMinute: 'many' }
  expect(isSame(draft, { ...draft }, input, true)).toBe(true)
  expect(isSame(draft, { ...draft, perMinute: 'more' }, input, true)).toBe(false)
})

test('the field that the Runtime names', () => {
  const places = {
    '': 'workflow', value: 'workflow', 'value.sign': 'sign.form', 'value.sign.header': 'sign.header', 'value.sign.certificates.0': 'sign.certificates', 'value.sign.certificate.names.1': 'sign.certificate.names', 'take.1': 'take', 'value.event': 'event',
    'input.order': 'input.order', 'value.input.order.from': 'input.order', 'input.order.or': 'input.order', 'input.papers.value.0': 'input.papers.0', input: 'input', 'value.most.perMinute': 'most.perMinute', keepDays: 'keepDays',
    'connections.supplier': 'connections.supplier', 'value.connections.supplier.key': 'connections.supplier', 'value.connections.supplier.from': 'connections.supplier.from', 'value.connections.supplier.keys.berlin': 'connections.supplier.keys',
  }
  for (const [field, at] of Object.entries(places)) expect([field, placeOf(field)]).toEqual([field, at])
})

test('a secret of the area stays when something else is saved, and only where the way of signing has one', () => {
  expect(value({ named: 'shop-key' })).toMatchObject({ secret: { named: 'shop-key' } })
  expect(value({})).not.toHaveProperty('secret')
  for (const form of ['access_key', 'certificate'] as const) expect(read({ ...BASE, form, named: 'shop-key', certificates: '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----', names: 'a.test' }, input, true).value).not.toHaveProperty('secret')
  const address = { package: 'shop', workflow: 'returns', title: 'Orders', isOwn: true, form: 'github' } as OneAddress['address']
  const draft = draftOf({ address, value: value({ named: 'shop-key' }) as unknown as OneAddress['value'] }, input)
  expect(draft.named).toBe('shop-key')
  expect(isSame(draft, { ...draft, named: '' }, input, true)).toBe(false)
})

describe('which of several connections the run of an event works with', () => {
  const choice = (key: string) => ({ key, title: null, leadsTo: null, for: null, isForYou: true })
  const choices = [{ name: 'supplier', title: null, usual: null, choices: [choice('north'), choice('south')] }, { name: 'ledger', title: null, usual: 'de', choices: [choice('de'), choice('at')] }] as unknown as FormChoices[]
  const byWord = (part: Partial<ChoiceDraft> = {}): ChoiceDraft => ({ by: 'word', key: '', place: ' body.branch ', words: [{ word: ' berlin ', key: 'south' }, { word: 'oslo', key: 'north' }, NO_WORD], ...part })
  const written = (connections: AddressDraft['connections']) => read({ ...BASE, connections }, input, true, choices)
  const wrongOf = (supplier: ChoiceDraft) => Object.fromEntries([...written({ supplier }).problems].filter(([at]) => at.startsWith('connections')))

  test('always the same one, or the one that belongs to a word of the message', () => {
    expect(written({ supplier: { by: 'key', key: 'south', place: '', words: [NO_WORD] } }).value!.connections).toEqual({ supplier: { key: 'south' } })
    const value = written({ supplier: byWord() }).value!
    expect(value.connections).toEqual({ supplier: { from: 'body.branch', keys: { berlin: 'south', oslo: 'north' } } })
    // and it comes back into the form as it was kept
    const address = { package: 'shop', workflow: 'returns', title: 'Orders', isOwn: true, form: 'github' } as OneAddress['address']
    const draft = draftOf({ address, value: value as unknown as OneAddress['value'] }, input)
    expect(read(draft, input, true, choices).value!.connections).toEqual(value.connections)
    expect(isSame(draft, { ...draft, connections: { supplier: byWord() } }, input, true, choices)).toBe(true)
    expect(isSame(draft, { ...draft, connections: { supplier: byWord({ place: 'body.town' }) } }, input, true, choices)).toBe(false)
  })
  test('without a usual one somebody has to choose, because nobody is there when the event comes', () => {
    expect([...written({}).problems]).toEqual([['connections.supplier', 'starts.form.choice.missing']])
    expect(read(BASE, input, true).value).not.toHaveProperty('connections')
  })
  test('what is half written says so at its place', () => {
    expect(wrongOf({ by: 'key', key: '', place: '', words: [] })).toEqual({ 'connections.supplier': 'starts.form.choice.missing' })
    expect(wrongOf({ by: 'key', key: 'gone', place: '', words: [] })).toEqual({ 'connections.supplier': 'starts.form.choice.wrong' })
    expect(wrongOf(byWord({ place: ' ', words: [NO_WORD] }))).toEqual({ 'connections.supplier.from': 'addresses.form.place.missing', 'connections.supplier.keys': 'addresses.choice.words.missing' })
    expect(wrongOf(byWord({ words: [{ word: 'berlin', key: 'south' }, { word: 'berlin ', key: 'north' }] }))).toEqual({ 'connections.supplier.keys': 'addresses.choice.words.twice' })
    for (const half of [{ word: 'berlin', key: '' }, { word: '', key: 'south' }, { word: 'berlin', key: 'gone' }]) expect(wrongOf(byWord({ words: [half] }))).toEqual({ 'connections.supplier.keys': 'addresses.choice.words.half' })
  })
  test('a name that the workflow has no more stays until somebody takes it out', () => {
    const gone = read({ ...BASE, connections: { old: { by: 'key', key: 'south', place: '', words: [NO_WORD] } } }, input, true, [])
    expect(gone.value!.connections).toEqual({ old: { key: 'south' } })
  })
})
