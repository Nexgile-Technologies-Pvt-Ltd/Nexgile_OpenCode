/**
 * A package whose business system is reached by functions of its own alone, and the worker with these functions. In a test they work in the
 * ledger that was made for it. As a program, the worker takes its address and its key from the environment, as one of a customer does.
 */
import { appendFileSync } from 'node:fs'
import { type CallContext, defineFunction, FunctionFailure, startWorker, type WorkerFunction } from '@nexgile/adk/worker'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { DEV_LEDGERLY } from '../../../../../infra/dev/fake-business.ts'

const APPROVED = 'state: approved\nsource: { kind: code, ref: ledger }\nowner: role:finance-lead\nvalid: { from: 2026-01-01, until: null }\n'
const TEXT = '{ type: string, maxLength: 200 }'
const MONEY = '{ type: string, format: decimal, currency: EUR }'
const INVOICE = `{ type: object, properties: { total: ${MONEY}, refunded: ${MONEY} }, required: [total, refunded] }`

const caseOf = (id: string, title: string, total: string, share: number, expected: string): string => `id: ${id}
title: ${title}
workflow: returns
start: { ledger: { customers: [{ id: cus-1 }], invoices: [{ id: inv-1, customerId: cus-1, total: "${total}", description: Lamp }] } }
input: { invoice: inv-1, share: ${share} }
expect:
${expected}`
const booked = (amount: string): string => `  result: booked
  output: ["decimal(\${output.amount}) == ${amount}"]
  systems: [{ read: get-invoice, with: { invoice: inv-1 }, expect: "decimal(\${output.refunded}) == ${amount}" }]
  actions: [{ action: book-refund, times: 1, with: { invoice: inv-1 } }]
`

export const RETURNS_FILES: Readonly<Record<string, string>> = {
  'agent-package.yaml': 'format: nexgile.agents/v1\nname: returns\nversion: "1.0.0"\ntitle: Returns\ndescription: Pays a part of an invoice back.\nowner: role:finance-lead\n',
  'connections.yaml': 'connections:\n  ledger: { kind: worker, access: itself }\n',
  'policies/all.cedar': 'permit (principal, action, resource);\n',
  'ontology/objects/invoice.yaml': `id: invoice\ntitle: Invoice\ndescription: What a customer has to pay.\nkey: [invoice]\nfields:\n  invoice: { type: string }\n${APPROVED}`,
  'ontology/reads/get-invoice.yaml': `id: get-invoice
title: Read an invoice
object: invoice
connection: ledger
call: { function: getInvoice, version: "1" }
input: { type: object, properties: { invoice: ${TEXT} }, required: [invoice] }
output: ${INVOICE}
${APPROVED}`,
  'ontology/actions/book-refund.yaml': `id: book-refund
title: Book a refund
object: invoice
connection: ledger
call: { function: bookRefund, version: "1" }
input: { type: object, properties: { invoice: ${TEXT}, amount: ${MONEY} }, required: [invoice, amount] }
output: { type: object, properties: { refund: ${TEXT} }, required: [refund] }
effect: final
undo: null
key: ["\${input.invoice}"]
key_sent_as: none
check: { read: get-invoice, with: { invoice: "\${input.invoice}" }, expect: "decimal(\${output.refunded}) >= decimal(\${input.amount})", late: 2s }
limit: { sum_of: "\${input.amount}", currency: EUR, max: "10000.00", per: day, for: area }
approval: { when: "decimal(\${input.amount}) >= 500", by: role:finance-lead, deadline: 48h, stand_in: role:finance-head }
${APPROVED}`,
  'workflows/returns.yaml': `id: returns
title: Pay a part of an invoice back
time_zone: Europe/Berlin
case: { key: "\${input.invoice}" }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { invoice: ${TEXT}, share: { type: integer, minimum: 1, maximum: 100 } }, required: [invoice, share] }
steps:
  - { id: invoice, title: Read the invoice, kind: read, read: get-invoice, with: { invoice: "\${input.invoice}" } }
  - { id: amount, title: Compute the amount, kind: code, connection: ledger, function: shareOf, version: "2", with: { total: "\${steps.invoice.output.total}", percent: "\${input.share}" }, output: { type: object, properties: { amount: ${MONEY} }, required: [amount] }, retry: { attempts: 2, wait: 1s, errors: any_error }, timeout: 1m }
  - { id: book, title: Book it, kind: action, action: book-refund, with: { invoice: "\${input.invoice}", amount: "\${steps.amount.output.amount}" }, on_failure: stop }
  - { id: done, title: Done, kind: end, result: booked }
output: { amount: "\${steps.amount.output.amount}" }
deadline: 3d
`,
  'tests/half.yaml': caseOf('half', 'Half of the money goes back', '100.00', 50, booked('50')),
  'tests/all.yaml': caseOf('all', 'All of the money goes back', '80.00', 100, booked('80')),
  'tests/large.yaml': caseOf('large', 'Above 500 euros a person agrees first', '900.00', 100, booked('900')).replace('expect:\n', 'answers: [{ step: book, by: role:finance-lead, answer: "yes", after: 2h }]\nexpect:\n'),
}

/** The package, with other files: null takes one away. */
export function returnsWith(files: Record<string, string | null> = {}): Map<string, Uint8Array> {
  return new Map(Object.entries({ ...RETURNS_FILES, ...files }).flatMap(([name, text]) => (text === null ? [] : [[name, new TextEncoder().encode(text)] as const])))
}
export function returnsPackage(files?: Record<string, string | null>): AgentPackage {
  const read = readPackage(returnsWith(files))
  if (!read.ok) throw new Error(read.problems.map(({ file, message }) => `${file}: ${message}`).join('\n'))
  return read.package.model
}

/** What this worker does wrong. */
export interface Habits {
  /** It books each refund twice. */
  twice?: boolean
  /** It writes into the system also when it was only asked. */
  readsWrite?: boolean
  /** The ledger for a call that names no system. */
  own?: string
  /** Before it does anything. */
  first?(name: string, input: Record<string, unknown>, context: CallContext): Promise<void> | void
  shareVersion?: string
  /** How it calls the percent. */
  percent?: string
}

const HEADERS = { 'x-api-key': DEV_LEDGERLY.apiKeys.clerk, 'content-type': 'application/json' }
interface Invoice {
  total: string
  refunded: string
}

export function ledgerFunctions({ twice = false, readsWrite = false, own, first = () => {}, shareVersion = '2', percent = 'percent' }: Habits = {}): WorkerFunction[] {
  const ledger = async <T>(named: string | null, path: string, signal: AbortSignal, body?: object): Promise<T> => {
    const system = named ?? own
    if (system === undefined) throw new FunctionFailure('This worker is for tests, and this call names no system.', { again: false, nothingHappened: true })
    const response = await fetch(`${system}${path}`, { headers: HEADERS, signal, ...(body && { method: 'POST', body: JSON.stringify(body) }) })
    if (!response.ok) throw new Error(`The ledger answers ${response.status}`)
    return (await response.json()) as T
  }
  const book = (system: string | null, invoice: string, amount: string, signal: AbortSignal) => ledger<{ refund: { id: string } }>(system, `/invoices/${invoice}/refund`, signal, { amount })
  return [
    defineFunction({
      name: 'getInvoice', version: '1', kind: 'read', input: { invoice: 'text' }, output: { total: 'decimal', refunded: 'decimal' },
      run: async ({ invoice }, context) => {
        await first('getInvoice', { invoice }, context)
        if (readsWrite) await book(context.system, invoice, '1.00', context.signal)
        const { total, refunded } = await ledger<Invoice>(context.system, `/invoices/${invoice}`, context.signal)
        return { total, refunded }
      },
    }),
    defineFunction({
      name: 'shareOf', version: shareVersion, kind: 'read', input: { total: 'decimal', [percent]: 'integer' }, output: { amount: 'decimal' },
      run: async (input, context) => {
        await first('shareOf', input, context)
        return { amount: ((Number(input.total) * Number(input[percent])) / 100).toFixed(2) }
      },
    }),
    defineFunction({
      name: 'bookRefund', version: '1', kind: 'action', input: { invoice: 'text', amount: 'decimal' }, output: { refund: 'text' },
      run: async ({ invoice, amount }, context) => {
        await first('bookRefund', { invoice, amount }, context)
        if (twice) await book(context.system, invoice, amount, context.signal)
        return { refund: (await book(context.system, invoice, amount, context.signal)).refund.id }
      },
    }),
    // one that this package does not name: a worker serves several
    defineFunction({ name: 'other', version: '1', kind: 'read', input: {}, output: {}, run: () => ({}) }),
  ]
}

/** `RETURNS_NOTES`: a file in which it notes what it does. `RETURNS_TWICE`: it books twice. `RETURNS_DIES`: at this call of a function, such as `getInvoice 2`, its process is gone. */
if (import.meta.main) {
  const { NEXGILE_RUNTIME: address, NEXGILE_ACCESS_KEY: key, RETURNS_NOTES: notes, RETURNS_TWICE: twice, RETURNS_DIES: dies } = process.env as Record<string, string | undefined>
  const calls: Record<string, number> = {}
  const first = (name: string) => {
    calls[name] = (calls[name] ?? 0) + 1
    if (notes) appendFileSync(notes, `${name}\n`)
    if (`${name} ${calls[name]}` === dies) process.kill(process.pid, 'SIGKILL')
  }
  await startWorker({ address: address!, key: key!, connection: 'ledger', functions: ledgerFunctions({ first, twice: twice === 'yes' }) }).ended
}
