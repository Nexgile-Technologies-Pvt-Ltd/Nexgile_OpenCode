/** An action works with the first record that a search has found: where the check warns, and where it has to be quiet. */
import { describe, expect, test } from 'bun:test'
import type { Change } from '../examples/index.ts'
import { swap, write } from '../examples/example.ts'
import { codes, found } from './helpers.ts'

const COMPLAINT = 'workflows/complaint.yaml'
const MARK_ALL = '    kind: each\n    items: ${steps.read-it.output.invoiceIds}\n    at_once: 1\n    max: 20\n    steps:\n      - id: mark\n'
const READ = 'ontology/reads/find-clients.yaml'
const reads = (call = '{ method: GET, path: /clients, query: { name: "${input.name}", limit: "${input.limit}", sort: "${input.sort}", email: "${input.email}" } }'): Change =>
  write(READ, `id: find-clients
title: Find clients by their name
object: invoice
connection: ledgerly
call: ${call}
input:
  type: object
  properties:
    name: { type: string, maxLength: 200 }
    limit: { type: integer, minimum: 1, maximum: 50 }
    sort: { type: string, maxLength: 20 }
    email: { type: string, maxLength: 200 }
output:
  type: object
  properties:
    clients:
      type: array
      items:
        type: object
        properties:
          id: { type: string }
          email: { type: string }
          created: { type: string, format: date-time }
        required: [id, email, created]
  required: [clients]
state: approved
source: { kind: service, ref: ledgerly, place: "GET /clients" }
owner: role:finance-head
valid: { from: 2027-01-01, until: null }
`)

interface Loop {
  items?: string
  /** What is asked with. */
  asks?: string
  /** Steps before the loop. */
  before?: string
  /** Lines of the loop, and of the action in it. */
  loop?: string
  action?: string
  takes?: string
  call?: string
}
const CLIENTS = '${steps.find.output.clients}'
/** The complaint marks what the search has found. */
const marks = ({ items = `first(${CLIENTS}, 1)`, asks = 'name: "${input.customerId}"', before = '', loop = '', action = '', takes = '${item.id}', call }: Loop = {}): Change[] => [
  reads(call),
  swap(COMPLAINT, MARK_ALL, `    kind: each\n${loop}    items: ${JSON.stringify(items)}\n    at_once: 1\n    max: 20\n    steps:\n      - id: mark\n${action}`),
  swap(COMPLAINT, 'action: mark-invoice\n        with: { invoiceId: "${item}" }', `action: mark-invoice\n        with: { invoiceId: "${takes}" }`),
  swap(COMPLAINT, '  - id: mark-all\n', `  - { id: find, title: Find them, kind: read, read: find-clients, with: { ${asks} } }\n${before}\n  - id: mark-all\n`),
  swap('policies/service.cedar', 'action in [Action::"mark-invoice", Action::"unmark-invoice"]', 'action in [Action::"find-clients", Action::"mark-invoice", Action::"unmark-invoice"]'),
]
const data = (...results: string[]): string => `  - id: pick\n    title: Pick them\n    kind: data\n    results:\n${results.map((one) => `      ${one}\n`).join('')}`
/** Other findings than these are a mistake of the package here. */
const of = (loop?: Loop): string[] => codes('complaints', ...marks(loop))
const at = (path: string, file = COMPLAINT): string[] => [`FIRST_OF_FOUND ${file} ${path}`]

describe('warns', () => {
  test('the first of what was found goes into an action', () => {
    expect(of()).toEqual(at('steps[2].items'))
    expect(found('complaints', ...marks())[0]).toMatchObject({
      severity: 'warning',
      message: '"mark-invoice" works with the first record that the step "find" has found, and nothing here looks at how many there are. Three customers can have one name, and then it is one of them by chance.',
      fix: expect.stringMatching(/^Go on only when there is one: when: len\(\$\{steps\.find\.output\.clients\}\) == 1\. Otherwise a person chooses, in a step of the kind "ask"\. If the newest or the largest is meant, put them in order in line \d+ of workflows\/complaint\.yaml, such as with first\(sort\(\$\{steps\.find\.output\.clients\}, "created", "down"\), 1\)\.$/),
    })
  })
  test('of those that fit', () => expect(of({ items: `first(where(${CLIENTS}, "created", ">", 2027-01-01T00:00:00Z), 1)` })).toEqual(at('steps[2].items')))
  test('over a step that reshapes data', () => {
    expect(of({ before: data(`one: 'first(${CLIENTS}, 1)'`), items: '${steps.pick.output.one}' })).toEqual(at('steps[2].results.one'))
    expect(of({ before: data(`all: '${CLIENTS}'`, 'one: "first(${steps.pick.output.all}, 1)"'), items: '${steps.pick.output.one}' })).toEqual(at('steps[2].results.one'))
    expect(of({ before: data(`id: 'join(pick(first(${CLIENTS}, 1), "id"), "")'`), items: '${steps.read-it.output.invoiceIds}', takes: '${steps.pick.output.id}' })).toEqual(at('steps[2].results.id'))
  })
  test('only the first round of a loop does something', () => {
    expect(of({ items: CLIENTS, action: '        when: ${index} == 0\n' })).toEqual(at('steps[2].steps[0].when'))
    expect(of({ items: CLIENTS, action: '        when: ${index} < 1 and ${item.email} != ""\n' })).toEqual(at('steps[2].steps[0].when'))
  })
  test('to ask whether there is any says nothing of two', () => {
    for (const when of ['> 0', '!= 0', '>= 1']) expect(of({ loop: `    when: len(${CLIENTS}) ${when}\n` })).toEqual(at('steps[2].items'))
    expect(of({ loop: `    when: 0 < len(${CLIENTS})\n` })).toEqual(at('steps[2].items'))
  })
  test('the search asks for one only, in the step or for good', () => {
    const one = at('steps[1].with.limit')
    expect(found('complaints', ...marks({ items: CLIENTS, asks: 'name: "${input.customerId}", limit: 1' }))[0]).toMatchObject({
      message: 'The step "find" asks for one record only, and "mark-invoice" works with it. Three customers can have one name, and nobody hears that there are others.',
      fix: expect.stringMatching(/^Ask for two or more in line \d+ of workflows\/complaint\.yaml, and go on only when there is one: when: len/),
    })
    expect(of({ items: CLIENTS, asks: 'name: "${input.customerId}", limit: 1' })).toEqual(one)
    // whoever counts them finds one
    expect(of({ items: CLIENTS, asks: 'name: "${input.customerId}", limit: 1', loop: `    when: len(${CLIENTS}) == 1\n` })).toEqual(one)
    expect(of({ items: CLIENTS, call: '{ method: GET, path: /clients, query: { name: "${input.name}", max_results: "1", s: "${input.sort}", e: "${input.email}", l: "${input.limit}" } }' })).toEqual(at('call.query.max_results', READ))
  })
})

test('a read that gives one record and was asked with a name', () => {
  const gives = (...more: Change[]) => codes('complaints', ...marks({ items: '${steps.read-it.output.invoiceIds}', takes: '${steps.find.output.id}', call: '{ method: GET, path: /clients, query: { name: "${input.name}", limit: "1", s: "${input.sort}", e: "${input.email}", l: "${input.limit}" } }' }),
    swap(READ, '    clients:\n      type: array\n      items:\n        type: object\n        properties:\n          id: { type: string }\n          email: { type: string }\n          created: { type: string, format: date-time }\n        required: [id, email, created]\n  required: [clients]', '    id: { type: string }\n  required: [id]'), ...more)
  expect(gives()).toEqual(at('call.query.limit', READ))
  // everything there is told apart by it, or it is one page of many
  expect(gives(swap(READ, 'limit: "1"', 'limit: "20"'))).toEqual([])
  expect(gives(swap(COMPLAINT, 'with: { name: "${input.customerId}" }', 'with: { email: "${input.customerId}" }'))).toEqual([])
  // a title that stands in the answer is no name that was asked for: a ticket was read by its number
  const byNumber = swap(COMPLAINT, 'with: { name: "${input.customerId}" }', 'with: { limit: 20 }')
  expect(gives(byNumber, swap(READ, 'name: "${input.name}"', 'number: "${input.name}", fields: title'))).toEqual([])
  expect(gives(byNumber, swap(READ, 'name: "${input.name}"', 'number: "${input.name}", by: title'))).toEqual(at('call.query.limit', READ))
})

describe('is quiet', () => {
  test('all of them', () => expect(of({ items: CLIENTS })).toEqual([]))
  test('somebody has looked at how many there are', () => {
    for (const when of [`len(${CLIENTS}) == 1`, `len(${CLIENTS}) < 2`, `not (len(${CLIENTS}) > 1)`, `1 == len(where(${CLIENTS}, "id"))`]) expect(of({ loop: `    when: ${JSON.stringify(when)}\n` })).toEqual([])
    expect(of({ before: data(`many: 'len(${CLIENTS})'`) })).toEqual([])
  })
  test('they were put in order', () => {
    expect(of({ items: `first(sort(${CLIENTS}, "created", "down"), 1)` })).toEqual([])
    expect(of({ before: data(`sorted: 'sort(${CLIENTS}, "created")'`), items: 'first(${steps.pick.output.sorted}, 1)' })).toEqual([])
    expect(of({ asks: 'name: "${input.customerId}", sort: created' })).toEqual([])
  })
  test('it was looked for by something that belongs to one', () => {
    expect(of({ asks: 'email: "${input.customerId}", limit: 1' })).toEqual([])
    expect(of({ items: `first(where(${CLIENTS}, "email", "==", "a@b.test"), 1)` })).toEqual([])
  })
  test('the first ten, and another round of a loop', () => {
    expect(of({ items: `first(${CLIENTS}, 10)` })).toEqual([])
    expect(of({ items: CLIENTS, action: '        when: ${index} == 3\n' })).toEqual([])
  })
  test('nothing of it goes into an action', () => expect(of({ before: data(`one: 'first(${CLIENTS}, 1)'`), items: '${steps.read-it.output.invoiceIds}', takes: '${item}' })).toEqual([]))
  test('results that need each other, and themselves', () => expect(of({ before: data('a: "${steps.pick.output.b}"', 'b: "${steps.pick.output.a}"'), items: '${steps.pick.output.a}' }).filter((code) => code.startsWith('FIRST_OF_FOUND'))).toEqual([]))
})
