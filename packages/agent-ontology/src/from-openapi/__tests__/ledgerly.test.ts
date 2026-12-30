/**
 * The drafts of Ledgerly, the made-up finance system. The questions below were written into issue #1389 before the code existed: a person
 * who knows the business would ask them, so the drafts have to ask them too.
 */
import { beforeAll, describe, expect, test } from 'bun:test'
import { createLedgerly } from '../../../../../infra/dev/fake-business/ledgerly.ts'
import { EMPTY_MAP, mergeDrafts } from '../../entry/index.ts'
import type { OpenApiDrafts } from '../index.ts'
import { action, at, BY, draftsOf, object, pointsOf, problemsOf, read, READ_AT } from './api.ts'

const file = createLedgerly().openApi('http://ledgerly.test')
let drafts: OpenApiDrafts
beforeAll(async () => { drafts = await draftsOf(JSON.stringify(file), { ref: 'ledgerly', connection: 'ledgerly' }) })

const ACTIONS = ['create-customer', 'create-invoice', 'refund-invoice', 'create-refund', 'cancel-refund', 'create-supplier', 'change-supplier']

test('finds every operation: the finance system has 18, of which 10 read, 7 change something and one is the sign-in', () => {
  const inFile = Object.entries(file['paths'] as Record<string, object>).flatMap(([path, methods]) => Object.keys(methods).map((method) => `${method.toUpperCase()} ${path}`))
  const found = drafts.finds.filter(({ kind }) => kind === 'read' || kind === 'action').map(({ content }) => (content['source'] as { place: string }).place)
  expect(inFile).toHaveLength(18)
  expect([...found, 'POST /oauth/token'].sort()).toEqual(inFile.sort())
  expect(drafts.leftOut).toEqual([{ place: 'POST /oauth/token', title: 'Gives an access token for client credentials', code: 'sign_in', text: 'This is the sign-in of the service. It belongs to the connection, and no agent needs it.' }])
  expect(drafts.counts).toEqual({ operations: 18, chosen: 18, objects: 4, links: 3, reads: 10, actions: 7 })
  expect(drafts.finds.filter(({ kind }) => kind === 'action').map(({ content }) => content['id'])).toEqual(ACTIONS)
  expect(drafts.finds.filter(({ kind }) => kind === 'object').map(({ content }) => content['id'])).toEqual(['customer', 'invoice', 'refund', 'supplier'])
})

test('the names of the fields say what belongs together: an invoice and a refund have a customer, and a refund has an invoice', () => {
  const links = drafts.finds.filter(({ kind }) => kind === 'link').map(({ content }) => [content['title'], content['from'], content['to']])
  expect(links).toEqual([
    ['Invoice → Customer', { object: 'invoice', fields: ['customerId'] }, { object: 'customer', fields: ['id'] }],
    ['Refund → Invoice', { object: 'refund', fields: ['invoiceId'] }, { object: 'invoice', fields: ['id'] }],
    ['Refund → Customer', { object: 'refund', fields: ['customerId'] }, { object: 'customer', fields: ['id'] }],
  ])
})

describe('the list of questions of issue #1389', () => {
  test.each(ACTIONS)('%s: is it taken back and how, who says yes, how much, what is the same order, and how does one see it', (id) => {
    const back = [...pointsOf(drafts, id, 'effect'), ...pointsOf(drafts, id, 'way_back')]
    expect(back).toHaveLength(1)
    expect(back[0]!.kind).toBe('guess')
    expect(back[0]!.text).toMatch(/^Can ".+" be taken back/)
    const asked = (code: string) => pointsOf(drafts, id, code).map(({ kind, text }) => `${kind}: ${text}`)
    const one = (code: string, wanted: RegExp) => { expect(asked(code)).toHaveLength(1); expect(asked(code)[0]).toMatch(wanted) }
    one('who_approves', /^question: Who says yes before .+, within what time, and who is asked when nobody answers\?/)
    one('limit', /^question: How (?:much, and how often,|often) may .+ happen\?/)
    one('same_order', /^guess: When are two calls of .+ the same order/)
    one('check', /^(?:question|guess): How does one see afterwards that .+ happened\?/)
  })

  test('asks whether a repeated call is noticed for the six actions without a key header, and not for the one that has it', () => {
    expect(ACTIONS.filter((id) => pointsOf(drafts, id, 'repeat').length === 1)).toEqual(ACTIONS.filter((id) => id !== 'create-refund'))
    expect(action(drafts, 'POST /refunds').key_sent_as).toEqual({ header: 'Idempotency-Key' })
    expect(action(drafts, 'POST /invoices').key_sent_as).toBe('none')
  })

  test('a refund: does cancelling take back everything?', () => {
    const [point] = pointsOf(drafts, 'create-refund', 'way_back')
    expect(point).toMatchObject({ kind: 'guess', field: 'undo', risk: 'high', value: 'cancel-refund' })
    expect(point!.text).toContain('Does it take back everything ("reversible"), or does it only make up for it ("compensated")?')
    // The guess stays beside the draft: nothing in it says yet that a refund can be taken back.
    expect(action(drafts, 'POST /refunds')).toMatchObject({ effect: 'final', undo: null })
  })

  test('the old route of a refund: does "ok: false" with a good code mean that it failed?', () => {
    expect(pointsOf(drafts, 'refund-invoice', 'failed_answer')).toMatchObject([{ kind: 'guess', field: 'call.is_error', value: '${output.ok} == false' }])
    expect(action(drafts, 'POST /invoices/{invoiceId}/refund').call).toMatchObject({ is_error: '${output.ok} == false' })
  })

  test('two ways to refund: which one should agents use?', () => {
    expect(pointsOf(drafts, 'create-refund', 'two_ways')[0]!.text).toContain('`POST /invoices/{invoiceId}/refund`')
    expect(pointsOf(drafts, 'refund-invoice', 'two_ways')[0]!.text).toContain('`POST /refunds`')
    expect(ACTIONS.flatMap((id) => pointsOf(drafts, id, 'two_ways'))).toHaveLength(2)
  })

  test('a supplier: may an agent touch the bank account at all?', () => {
    for (const id of ['create-supplier', 'change-supplier']) {
      const [point] = pointsOf(drafts, id, 'bank_account')
      expect(point).toMatchObject({ kind: 'warning', risk: 'high' })
      expect(point!.text).toStartWith('`iban` says where money goes.')
    }
    expect(ACTIONS.flatMap((id) => pointsOf(drafts, id, 'bank_account'))).toHaveLength(2)
  })

  test('the four objects: is "id" the key, and which fields are about a person?', () => {
    for (const id of ['customer', 'invoice', 'refund', 'supplier']) {
      expect(object(drafts, id)!['key']).toEqual(['id'])
      expect(pointsOf(drafts, id, 'object_key')).toMatchObject([{ kind: 'guess', value: ['id'] }])
    }
    expect(pointsOf(drafts, 'customer', 'personal')).toMatchObject([{ value: ['name', 'email'] }])
    expect(pointsOf(drafts, 'supplier', 'personal')).toMatchObject([{ value: ['name', 'iban', 'email'] }])
    expect(object(drafts, 'supplier')).toMatchObject({ fields: { iban: { personal: true }, email: { personal: true } } })
    expect((object(drafts, 'supplier')!['fields'] as Record<string, object>)['status']).not.toHaveProperty('personal')
  })

  test('the number of the journal has 19 digits, so it is a text wherever it comes back, and no draft takes it as a whole number', () => {
    const found: unknown[] = []
    JSON.stringify(drafts.finds.map(({ content }) => content), (name, value: unknown) => { if (name === 'journalNumber') found.push(value); return value })
    expect(found.length).toBeGreaterThan(1)
    for (const one of found) expect(one).toMatchObject({ type: 'string' })
    expect(pointsOf(drafts, 'refund', 'longest_number')).toEqual([])
  })

  test('once for the whole service: who is responsible, and from which day', () => {
    expect(pointsOf(drafts, null).map(({ code, kind }) => [code, kind])).toEqual([['owner', 'question'], ['valid', 'question']])
  })
})

test('the highest risk comes first', () => {
  const order = ['high', 'middle', 'low']
  const ranks = drafts.open.map(({ risk }) => order.indexOf(risk))
  expect(ranks).toEqual(ranks.toSorted((a, b) => a - b))
  expect(new Set(drafts.open.filter(({ risk }) => risk === 'high').map(({ entry }) => entry?.id)).has('create-customer')).toBe(false)
})

test('a draft of an action is as careful as it can be', () => {
  const actions = drafts.finds.filter(({ kind }) => kind === 'action')
  expect(actions).toHaveLength(7)
  for (const { content } of actions) {
    expect(content).toMatchObject({ effect: 'final', undo: null, limit: { count_of: 'actions', max: 1, per: 'month', for: 'area' }, approval: { when: 'always' } })
    expect(content['approval']).toEqual({ when: 'always' })
  }
})

test('the refund: its inputs, its key, the money and the read that sees it', () => {
  const refund = action(drafts, 'POST /refunds')
  expect(refund).toMatchObject({
    id: 'create-refund', object: 'refund', connection: 'ledgerly', call: { method: 'POST', path: '/refunds' },
    input: { properties: { invoiceId: { type: 'string' }, amount: { type: 'string', format: 'decimal', currency_field: 'currency' } } },
    key: ['${run.caseId}', '${input.invoiceId}'],
    check: { read: 'list-refunds', with: { invoiceId: '${input.invoiceId}' } },
  })
  // An older refund of the same invoice looks the same, so what has to be true is asked and not guessed.
  expect(refund.check).not.toHaveProperty('expect')
  expect(pointsOf(drafts, 'create-refund', 'check')[0]!.text).toContain('an older entry can look the same')
})

test('what the names prove is filled in: a cancelled refund shows it, and a changed supplier has the new values', () => {
  expect(action(drafts, 'POST /refunds/{refundId}/cancel').check).toEqual({ read: 'get-refund', with: { refundId: '${input.refundId}' }, expect: '${output.status} == "cancelled"' })
  const { check } = action(drafts, 'PATCH /suppliers/{supplierId}')
  expect(check).toMatchObject({ read: 'get-supplier', with: { supplierId: '${input.supplierId}' } })
  expect(check.expect).toContain('is_missing(${input.iban}) or ${output.iban} == ${input.iban}')
})

test('reads say what they give, and where it was found', () => {
  expect(read(drafts, 'GET /invoices/{invoiceId}')).toMatchObject({ id: 'get-invoice', title: 'Reads one invoice', object: 'invoice', call: { method: 'GET', path: '/invoices/{invoiceId}' }, input: { required: ['invoiceId'] } })
  const { digest, ...source } = at(drafts, 'GET /invoices/{invoiceId}')['source'] as { digest: string }
  expect(source).toEqual({ kind: 'service', ref: 'ledgerly', place: 'GET /invoices/{invoiceId}', quote: 'Reads one invoice', read_at: READ_AT, found_by: { method: 'description' } } as object)
  expect(digest).toMatch(/^sha256:[0-9a-f]{64}$/)
  // A usual value that the description names already is not said twice.
  expect(JSON.stringify(read(drafts, 'GET /customers').input)).not.toContain('When it is not given')
})

test('every draft is a valid entry once a person filled what is open', () => { expect(problemsOf(drafts.finds)).toEqual([]) })

test('the same file gives the same drafts, and the map takes them only once', async () => {
  const again = await draftsOf(JSON.stringify(file), { ref: 'ledgerly', connection: 'ledgerly' })
  expect(again).toEqual(drafts)
  const first = await mergeDrafts(EMPTY_MAP, drafts.finds, BY, READ_AT)
  expect(first.map.entries).toHaveLength(24)
  const second = await mergeDrafts(first.map, again.finds, BY, '2027-01-11T09:00:00Z')
  expect(second.map).toEqual(first.map)
  // What is open came along with each entry.
  const refund = first.map.entries.find(({ kind, content }) => kind === 'action' && content.id === 'create-refund')!
  expect(refund.open!.map(({ code }) => code)).toEqual(expect.arrayContaining(['way_back', 'who_approves', 'limit', 'same_order', 'check', 'two_ways']))
})
