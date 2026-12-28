/** The package `orders` whose business system is an action worker: a read, a step of the kind `code`, an agent with a tool, and an action. */
import { defineFunction, type WorkerFunction } from '@nexgile/adk/worker'
import { openConnections } from '@nexgile/agent-runtime/store/testing'
import { getRelease } from '@nexgile/agent-runtime/store'
import type { Program } from '../program.ts'
import { activate } from './orders.ts'

/** What the settings of the area need. */
export const SHOP_SETTINGS = '    connections:\n      shop: { kind: worker }\n'

const APPROVED = `state: approved
source: { kind: code, ref: shop }
owner: role:shop-lead
valid: { from: 2026-01-01, until: null }
`
const TEXT = '{ type: string, maxLength: 200 }'
const MONEY = '{ type: string, format: decimal, currency: EUR }'

export const FILES: Record<string, string> = {
  'connections.yaml': 'connections:\n  shop: { kind: worker, access: itself }\n',
  'models.yaml': 'models:\n  main: { description: Reads and answers. }\n',
  'policies/all.cedar': 'permit (principal, action, resource);\n',
  'ontology/objects/order.yaml': `id: order\ntitle: Order\ndescription: What a customer has bought.\nkey: [order]\nfields:\n  order: { type: string }\n${APPROVED}`,
  'ontology/reads/get-order.yaml': `id: get-order
title: Read an order
object: order
connection: shop
call: { function: getOrder, version: "1" }
input: { type: object, properties: { order: ${TEXT} }, required: [order] }
output: { type: object, properties: { order: ${TEXT}, amount: ${MONEY} }, required: [order, amount] }
${APPROVED}`,
  'ontology/reads/get-refund.yaml': `id: get-refund
title: Read the refund of an order
connection: shop
call: { function: getRefund, version: "1" }
input: { type: object, properties: { order: ${TEXT} }, required: [order] }
output: { type: object, properties: { state: { type: string, enum: [none, booked] } }, required: [state] }
${APPROVED}`,
  'ontology/actions/book-refund.yaml': `id: book-refund
title: Book a refund
object: order
connection: shop
call: { function: bookRefund, version: "1" }
input: { type: object, properties: { order: ${TEXT}, amount: ${MONEY} }, required: [order, amount] }
output: { type: object, properties: { refundId: ${TEXT} }, required: [refundId] }
effect: final
undo: null
key: ["\${input.order}"]
key_sent_as: none
check: { read: get-refund, with: { order: "\${input.order}" }, expect: "\${output.state} == 'booked'", late: 2s }
limit: { sum_of: "\${input.amount}", currency: EUR, max: "100000.00", per: day, for: area }
approval: { when: "decimal(\${input.amount}) >= 500", by: role:finance-lead, deadline: 48h, stand_in: role:finance-head }
${APPROVED}`,
  'agents/clerk.yaml': `id: clerk
title: Writes the reason
role: You work in a shop.
instructions: Read the order, and say in one word why it comes back.
model: main
mode: read
tools: [read:get-order]
input: { type: object, properties: { order: ${TEXT} }, required: [order] }
output: { type: object, properties: { reason: ${TEXT} }, required: [reason] }
budget: { money: { amount: "0.20", currency: EUR } }
max_model_calls: 4
timeout: 5m
`,
}

const STEPS = {
  read: '- { id: order, title: Read the order, kind: read, read: get-order, with: { order: "${input.order}" } }',
  code: `- { id: tax, title: Compute the tax, kind: code, connection: shop, function: computeTax, version: "1.2", with: { amount: "\${steps.order.output.amount}" }, output: { type: object, properties: { tax: ${MONEY} }, required: [tax] }, retry: { attempts: 2, wait: 1s, errors: any_error }, timeout: 1m }`,
  /** The same without a step before it. */
  alone: `- { id: tax, title: Compute the tax, kind: code, connection: shop, function: computeTax, version: "1.2", with: { amount: "50.00" }, output: { type: object, properties: { tax: ${MONEY} }, required: [tax] }, retry: { attempts: 2, wait: 1s, errors: any_error }, timeout: 1m }`,
  agent: '- { id: why, title: Say why, kind: agent, agent: clerk, with: { order: "${input.order}" } }',
  action: '- { id: book, title: Pay it back, kind: action, action: book-refund, with: { order: "${input.order}", amount: "${steps.order.output.amount}" }, on_failure: stop }',
}

/** A workflow with these steps, in this order, on `/workflows/<id>`. */
export const shopWorkflow = (id: string, steps: ReadonlyArray<keyof typeof STEPS>, output: string): Record<string, string> => ({
  [`workflows/${id}.yaml`]: `id: ${id}
title: Take back an order
time_zone: Europe/Berlin
case: { key: "\${input.order}" }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { order: ${TEXT} }, required: [order] }
steps:
${steps.map((step) => `  ${STEPS[step]}\n`).join('')}  - { id: done, title: Done, kind: end, result: taken }
output: ${output}
deadline: 1d
`,
})

/** Brings the package into the area, and gives its workflows and agents the connection. */
export const openShopIn = (areaId: string, program: Program, ...workflows: Array<Record<string, string>>): Promise<void> => openFilesIn(areaId, program, FILES, workflows)
/** The same with other files, such as for a shop that is no worker. */
export async function openFilesIn(areaId: string, program: Program, files: Record<string, string>, workflows: Array<Record<string, string>>): Promise<void> {
  const { store, releases } = program.runtime
  const releaseId = await activate(program, { ...Object.assign({}, ...workflows), ...files }, areaId)
  const release = (await store.inArea(areaId, (tx) => getRelease(tx, releaseId)))!
  await openConnections(store, areaId, (await releases.load(areaId, release.digest))!)
}
export const openShop = (program: Program, ...workflows: Array<Record<string, string>>): Promise<void> => openShopIn('finance', program, ...workflows)

/** What the functions of the shop did, and the shop itself. */
export interface Shop {
  /** `getOrder A-1`, in their order. */
  did: string[]
  /** The refunds, by the key that the function got. */
  booked: Map<string, string>
  functions: WorkerFunction[]
}

/** The functions of the shop. `before` runs in front of each of them. An order costs what its number says: `A-120` 120.00 euros. */
export function shopFunctions(before: (name: string, order: string) => unknown = () => {}): Shop {
  const did: string[] = []
  const booked: Shop['booked'] = new Map()
  const amountOf = (order: string) => `${/\d+/.exec(order)?.[0] ?? '10'}.00`
  const begins = async (name: string, order: string) => {
    did.push(`${name} ${order}`)
    await before(name, order)
  }
  const functions = [
    defineFunction({ name: 'getOrder', version: '1', kind: 'read', input: { order: 'text' }, output: { order: 'text', amount: 'decimal' }, run: async ({ order }) => (await begins('getOrder', order), { order, amount: amountOf(order) }) }),
    defineFunction({ name: 'computeTax', version: '1.2', kind: 'read', input: { amount: 'decimal' }, output: { tax: 'decimal' }, run: async ({ amount }) => (await begins('computeTax', amount), { tax: (Number(amount) / 5).toFixed(2) }) }),
    defineFunction({ name: 'getRefund', version: '1', kind: 'read', input: { order: 'text' }, output: { state: 'text' }, run: async ({ order }) => (await begins('getRefund', order), { state: [...booked.values()].includes(order) ? 'booked' : 'none' }) }),
    defineFunction({
      name: 'bookRefund', version: '1', kind: 'action', input: { order: 'text', amount: 'decimal' }, output: { refundId: 'text' },
      run: async ({ order }, { key }) => {
        did.push(`bookRefund ${order}`)
        booked.set(key, order)
        await before('bookRefund', order)
        return { refundId: `R-${order}` }
      },
    }),
  ]
  return { did, booked, functions }
}
