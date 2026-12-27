/**
 * A package that does real work in the area `try-out` of the Runtime "Scenarios" (prepare.ts): it books refunds in the made-up finance system,
 * counts, waits, asks people and comes to its deadline. Every booking has a reference of its own, so that scenarios can look for theirs.
 */
import { must, short } from './scenario.ts'
import { areaPath, eventsOf, newVersion, operator, releaseTo, runToEnd, visitor, type RunPage, type Visitor } from './runtime.ts'
import { agentsPorts } from '../../scripts/agents-dev.ts'
import type { TextFile } from './studio.ts'

const ENTRY = 'state: approved\nsource: { kind: document, ref: scenarios.pdf, quote: Written for the scenarios. }\nowner: role:finance-head\nvalid: { from: 2026-01-01, until: null }\n'
const REFUND = `{ type: object, properties: { id: { type: string }, amount: { type: string, format: decimal, currency: EUR }, status: { type: string, enum: [booked, cancelled] }, reason: { type: string } }, required: [id, amount, status, reason] }`
const FORM = 'input: { type: object, properties: { ref: { type: string, minLength: 1, maxLength: 80 }'
const workflow = (id: string, title: string, input: string, steps: string, more = ''): TextFile => ({
  path: `workflows/${id}.yaml`,
  content: `id: ${id}\ntitle: ${title}\ntime_zone: Europe/Berlin\ncase: { key: "\${input.ref}" }\ntriggers: [{ id: by-hand, kind: manual }, { id: by-program, kind: api }]\n${FORM}${input}\nsteps:\n${steps}${more.includes('deadline:') ? '' : 'deadline: 1h\n'}${more}`,
})

export const PACKAGE = 'runtime-scenarios'
export const bench = (): TextFile[] => [
  { path: 'agent-package.yaml', content: `format: nexgile.agents/v1\nname: ${PACKAGE}\nversion: "0.1.0"\ntitle: Work for the scenarios\ndescription: Books, counts, waits and asks.\nowner: role:finance-head\n` },
  { path: 'connections.yaml', content: 'connections:\n  ledgerly: { kind: http, title: "Ledgerly, the finance system", access: itself }\n' },
  { path: 'ontology/objects/invoice.yaml', content: `id: invoice\ntitle: Invoice\nkey: [id]\nfields:\n  id: { type: string }\n  status: { type: string, enum: [open, paid, cancelled] }\n${ENTRY}` },
  { path: 'ontology/reads/get-invoice.yaml', content: `id: get-invoice\ntitle: Read an invoice\nobject: invoice\nconnection: ledgerly\ncall: { method: GET, path: "/invoices/{invoiceId}" }\ninput: { type: object, properties: { invoiceId: { type: string, minLength: 1, maxLength: 80 } }, required: [invoiceId] }\noutput: { type: object, properties: { id: { type: string }, status: { type: string, enum: [open, paid, cancelled] } }, required: [id, status] }\n${ENTRY}` },
  { path: 'ontology/reads/list-refunds.yaml', content: `id: list-refunds\ntitle: List the refunds of an invoice\nconnection: ledgerly\ncall: { method: GET, path: /refunds, query: { invoiceId: "\${input.invoiceId}" } }\ninput: { type: object, properties: { invoiceId: { type: string, minLength: 1, maxLength: 80 } }, required: [invoiceId] }\noutput: { type: object, properties: { items: { type: array, items: ${REFUND} } }, required: [items] }\n${ENTRY}` },
  { path: 'ontology/reads/get-refund.yaml', content: `id: get-refund\ntitle: Read a refund\nconnection: ledgerly\ncall: { method: GET, path: "/refunds/{id}" }\ninput: { type: object, properties: { id: { type: string, minLength: 1, maxLength: 80 } }, required: [id] }\noutput: ${REFUND}\n${ENTRY}` },
  { path: 'ontology/actions/book-refund.yaml', content: `id: book-refund
title: Book a refund
object: invoice
connection: ledgerly
call: { method: POST, path: /refunds, body: { invoiceId: "\${input.invoiceId}", amount: "\${input.amount}", currency: EUR, reason: "\${input.ref}" } }
input: { type: object, properties: { ref: { type: string, minLength: 1, maxLength: 80 }, invoiceId: { type: string, minLength: 1, maxLength: 80 }, amount: { type: string, format: decimal, currency: EUR, minimum: "0.01" } }, required: [ref, invoiceId, amount] }
output: { type: object, properties: { id: { type: string } }, required: [id] }
effect: reversible
undo: cancel-refund
key: ["\${input.ref}"]
key_sent_as: { header: Idempotency-Key }
check: { read: list-refunds, expect: "len(where(\${output.items}, 'reason', '==', \${input.ref})) > 0" }
limit: { max: none, reason: Each scenario books what it needs. }
approval: { when: "\${input.amount} > 500", by: role:finance-lead, deadline: 1h, stand_in: role:finance-head }
${ENTRY}` },
  // the old way into the same system: it takes no key, and what it refuses comes with a good status
  { path: 'ontology/actions/book-old.yaml', content: `id: book-old
title: Book a refund the old way
object: invoice
connection: ledgerly
call: { method: POST, path: "/invoices/{invoiceId}/refund", body: { amount: "\${input.amount}", reason: "\${input.ref}" }, is_error: "\${output.ok} == false" }
input: { type: object, properties: { ref: { type: string, minLength: 1, maxLength: 80 }, invoiceId: { type: string, minLength: 1, maxLength: 80 }, amount: { type: string, format: decimal, currency: EUR, minimum: "0.01" } }, required: [ref, invoiceId, amount] }
output: { type: object, properties: { ok: { type: boolean } }, required: [ok] }
effect: final
undo: null
key: ["\${input.ref}"]
key_sent_as: none
check: { read: list-refunds, expect: "len(where(\${output.items}, 'reason', '==', \${input.ref})) > 0", times: "len(where(\${output.items}, 'reason', '==', \${input.ref}))", late: 8s }
limit: { max: none, reason: Each scenario books what it needs. }
approval: { when: never, reason: The scenarios are about the calls. }
${ENTRY}` },
  { path: 'ontology/actions/cancel-refund.yaml', content: `id: cancel-refund
title: Cancel a refund
object: invoice
connection: ledgerly
call: { method: POST, path: "/refunds/{id}/cancel", body: {} }
input: { type: object, properties: { id: { type: string, minLength: 1, maxLength: 80 } }, required: [id] }
output: { type: object, properties: { status: { type: string } }, required: [status] }
effect: final
undo: null
key: ["\${input.id}"]
key_sent_as: none
check: { read: get-refund, expect: "\${output.status} == 'cancelled'" }
limit: { max: none, reason: Each scenario takes back what it needs. }
approval: { when: never, reason: An operator asks for it. }
${ENTRY}` },
  { path: 'policies/scenarios.cedar', content: 'permit (principal == Workflow::"book", action == Action::"book-refund", resource);\npermit (principal == Workflow::"old", action == Action::"book-old", resource);\npermit (principal, action == Action::"cancel-refund", resource) when { principal is Person };\npermit (principal == Workflow::"quiet", action == Action::"get-invoice", resource);\npermit (principal == Workflow::"look", action == Action::"get-invoice", resource);\n' },
  { path: 'ontology/rules/size.yaml', content: `id: size\ntitle: How large a number is\ninput: { type: object, properties: { n: { type: integer } }, required: [n] }\noutput: { type: object, properties: { size: { type: string, enum: [small, large] } }, required: [size] }\ntable:\n  fits: first\n  rows:\n    - { id: small, when: { n: { expr: "\${input.n} < 10" } }, then: { size: small } }\n  otherwise: { size: large }\n${ENTRY}` },
  workflow('book', 'Book one refund', ', invoiceId: { type: string, maxLength: 80 }, amount: { type: string, format: decimal, currency: EUR } }, required: [ref, invoiceId, amount] }', '  - { id: book, title: Book it, kind: action, action: book-refund, with: { ref: "${input.ref}", invoiceId: "${input.invoiceId}", amount: "${input.amount}" }, retry: { attempts: 3, wait: 1s, errors: before_effect }, on_failure: stop }\n', 'output: { refundId: "${steps.book.output.id}" }\n'),
  workflow('old', 'Book one refund the old way', ', invoiceId: { type: string, maxLength: 80 }, amount: { type: string, format: decimal, currency: EUR } }, required: [ref, invoiceId, amount] }', '  - { id: book, title: Book it, kind: action, action: book-old, with: { ref: "${input.ref}", invoiceId: "${input.invoiceId}", amount: "${input.amount}" }, retry: { attempts: 3, wait: 1s, errors: before_effect }, on_failure: stop }\n', 'output: { ok: "${steps.book.output.ok}" }\n'),
  workflow('many', 'Look at many numbers', ', numbers: { type: array, maxItems: 5000, items: { type: integer } } }, required: [ref, numbers] }', '  - id: all\n    title: Each number\n    kind: each\n    items: ${input.numbers}\n    at_once: 20\n    max: 1000\n    steps: [{ id: look, title: Look at it, kind: rule, rule: size, with: { n: "${item}" } }]\n    output: { n: "${item}", at: "${index}", size: "${steps.look.output.size}" }\n', 'output: { items: "${steps.all.output}" }\n'),
  workflow('waiter', 'Wait for a payment', ' }, required: [ref] }', '  - { id: money, title: The payment, kind: wait, event: invoice-paid, key: "${input.ref}", deadline: 30m, output: { type: object, properties: { amount: { type: integer } }, required: [amount] } }\n', 'output: { amount: "${steps.money.output.amount}" }\n'),
  workflow('asker', 'Ask a person', ' }, required: [ref] }', '  - id: ask\n    title: Ask finance\n    kind: ask\n    to: role:finance-lead\n    question: What happens with ${input.ref}?\n    form:\n      - { id: note, label: A note, kind: text, required: true, max_length: 20 }\n      - { id: way, label: Which way, kind: choice, required: true, options: [{ value: post, label: By post }, { value: email, label: By email }] }\n    deadline: 1h\n', 'output: { note: "${steps.ask.output.note}", way: "${steps.ask.output.way}" }\n'),
  workflow('late', 'Come to the deadline', ' }, required: [ref] }', '  - { id: sleep, title: Sleep, kind: wait, for: 1h }\n', 'deadline: 3s\n'),
  workflow('quiet', 'Read an invoice, unless somebody stops it', ', invoiceId: { type: string, maxLength: 80 } }, required: [ref, invoiceId] }', '  - { id: invoice, title: Read it, kind: read, read: get-invoice, with: { invoiceId: "${input.invoiceId}" } }\n', 'output: { status: "${steps.invoice.output.status}" }\n'),
  workflow('look', 'Read an invoice', ', invoiceId: { type: string, maxLength: 80 } }, required: [ref, invoiceId] }', '  - { id: invoice, title: Read it, kind: read, read: get-invoice, with: { invoiceId: "${input.invoiceId}" } }\n', 'output: { status: "${steps.invoice.output.status}" }\n'),
]

export const AREA = 'try-out'
let installed: Promise<string> | undefined
/** The release of this run of the scenarios, active in the area. */
export const release = (): Promise<string> => (installed ??= releaseTo(AREA, newVersion(bench())))
let count = 0
export const ref = (word = 'r'): string => `${word}-${Date.now().toString(36)}-${++count}`

export const colleague = () => visitor('admin@acme.test')
export async function start(name: string, input: { ref: string; [more: string]: unknown }, who: Visitor | Promise<Visitor> = colleague(), headers: Record<string, string> = {}) {
  await release()
  return (await who).ask<{ runId: string; [more: string]: unknown }>(areaPath(AREA, `/workflows/${name}/runs`), { method: 'POST', body: { input, package: PACKAGE }, headers })
}
export async function begun(name: string, input: { ref: string; [more: string]: unknown }, who?: Visitor | Promise<Visitor>): Promise<string> {
  const { status, body, text } = await start(name, input, who)
  must(status === 200 || status === 201, `starting ${name} answered ${status} ${short(text)}`)
  return body.runId
}
export const ran = async (name: string, input: { ref: string; [more: string]: unknown }, limitMs?: number): Promise<RunPage> => runToEnd(AREA, await begun(name, input), limitMs)
export const outputOf = async (id: string): Promise<any> => (await eventsOf(AREA, id)).findLast(({ event }) => event.type === 'run.finished')?.event.output
export const runNow = async (id: string): Promise<RunPage> => (await operator()).take<RunPage>(areaPath(AREA, `/runs/${id}`))
export async function until<T>(what: string, look: () => Promise<T | null | undefined | false>, limitMs = 60_000): Promise<T> {
  for (const end = Date.now() + limitMs; ;) {
    const found = await look()
    if (found) return found
    must(Date.now() < end, `not after ${limitMs / 1000} seconds: ${what}`)
    await Bun.sleep(300)
  }
}

const BUSINESS = `http://127.0.0.1:${agentsPorts(process.env, null).business}`
const ledgerly = async (path: string, body: unknown): Promise<any> => {
  const answer = await fetch(`${BUSINESS}/ledgerly${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': 'made-up-ledgerly-key', 'idempotency-key': crypto.randomUUID() }, body: JSON.stringify(body) })
  must(answer.ok, `${path} answered ${answer.status} ${short(await answer.clone().text())}`)
  return answer.json()
}
/** A new customer. The system lists 50 invoices of one at a time, so whoever reads such a list gets a customer of their own. */
export const customer = async (name = 'Vera Lamp'): Promise<string> => ((await ledgerly('/customers', { name, email: 'vera@lamp.test', country: 'DE' })) as { id: string }).id
/** A new paid invoice, for one scenario alone. */
export const invoice = async (total = '10000.00', customerId = 'cus-1006'): Promise<string> => ((await ledgerly('/invoices', { customerId, total, currency: 'EUR' })) as { id: string }).id
export interface Booked { id: string; invoiceId: string; amount: string; status: string; reason: string }
/** What the finance system really has, looked at past the Runtime. */
export const refunds = async (): Promise<Booked[]> => ((await (await fetch(`${BUSINESS}/_dev/state`)).json()) as { ledgerly: { refunds: Booked[] } }).ledgerly.refunds
export const booked = async (reference: string): Promise<Booked[]> => (await refunds()).filter(({ reason }) => reason === reference)
/** The refunds of an invoice, whoever booked them. */
export const refundsOf = async (invoice: string): Promise<Booked[]> => (await refunds()).filter(({ invoiceId }) => invoiceId === invoice)
/** The calls that the finance system got about this reference or address, with the fault that was played. */
export async function callsWith(word: string): Promise<Array<{ method: string; path: string; fault: string | null; status: number; work: number }>> {
  const { calls } = (await (await fetch(`${BUSINESS}/_dev/calls`)).json()) as { calls: any[] }
  return calls.filter((call) => JSON.stringify(call).includes(word))
}
export async function fault(order: Record<string, unknown>): Promise<void> {
  const answer = await fetch(`${BUSINESS}/_dev/faults`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ system: 'ledgerly', ...order }) })
  must(answer.ok, `the fault was not ordered: ${answer.status} ${await answer.text()}`)
}
