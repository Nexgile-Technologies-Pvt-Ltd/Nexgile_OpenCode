/**
 * Invoices of suppliers in a whole program with the made-up SAP S/4HANA (CNX-9, #2017): each one is compared with its order and with what has arrived. One that
 * fits is posted. One that does not is posted with a block, so nobody pays it, and a person decides whether it stays or is taken back.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { ALL_FACTS } from '@nexgile/agent-connectors/all'
import { packageOf } from '@nexgile/agent-runtime/triggers/testing'
import { entryFromApp } from '@nexgile/agent-spec/apps'
import { deskToken } from '../../../../infra/dev/fake-apps/desk.ts'
import { DEV_SAP } from '../../../../infra/dev/fake-apps/sap.ts'
import { AccountsWorld } from './accounts-world.ts'
import type { TestBrowser } from './browser.ts'
import { FREE } from './google-office.ts'
import { installedRelease } from './installed-release.ts'
import { until } from './test-runs.ts'

const AREA = '/api/v1/areas/finance'
const DAY = '2026-01-01'
const OWNED = { state: 'approved', owner: 'role:finance-lead' }
const TODAY = new Date().toISOString().slice(0, 10)
const KEY = deskToken('sap', 'adam')

function entry(id: string, action: string, decides: Record<string, unknown> = {}): [path: string, text: string] {
  const { part, value } = entryFromApp(ALL_FACTS['sap-s4hana']!, 'sap-s4hana', action, { connection: 'erp', title: id, day: DAY, limit: 50 })!
  return [`ontology/${part}/${id}.yaml`, JSON.stringify({ id, object: 'invoice', ...(value as object), ...decides, ...OWNED })]
}
const decimal = { type: 'string', format: 'decimal' }
const text = (maxLength: number) => ({ type: 'string', maxLength })
const INPUT = { supplier: text(10), number: text(16), order: text(10), item: text(5), quantity: decimal, unit: text(3), amount: decimal, total: decimal, currency: text(3) }
const LINES = [{ order: '${input.order}', orderItem: '${input.item}', quantity: '${input.quantity}', unit: '${input.unit}', amount: '${input.amount}', taxCode: 'V1' }]
const INVOICE = { supplier: '${input.supplier}', company: '1010', number: '${input.number}', invoicedOn: TODAY, currency: '${input.currency}', total: '${input.total}', lines: LINES }
const listOf = (properties: Record<string, unknown>) => ({ type: 'array', items: { type: 'object', properties, required: Object.keys(properties) } })
/** Only what the comparison needs, of all that SAP has. */
const ITEMS = listOf({ item: { type: 'string' }, price: decimal, priceFor: decimal })
const ARRIVED = listOf({ orderItem: { type: 'string' }, type: { type: 'string' }, quantity: decimal, isCancelled: { type: 'boolean' } })
const IS_THERE = { read: 'invoices', expect: 'len(${output}) > 0' }
const mine = 'where(${input.items}, "item", "==", ${input.item})'
const FILES: Record<string, string> = Object.fromEntries([
  ['connections.yaml', JSON.stringify({ connections: { erp: { kind: 'app', app: 'sap-s4hana', title: 'The books', access: 'itself' } } })],
  ['ontology/objects/invoice.yaml', JSON.stringify({ id: 'invoice', title: 'Invoice', description: 'What a supplier wants to have.', key: ['invoice'], fields: { invoice: { type: 'string' } }, source: { kind: 'service', ref: 'SAP' }, valid: { from: DAY, until: null }, ...OWNED })],
  ['policies/finance.cedar', 'permit (principal is Workflow, action, resource);\n'],
  entry('order', 'read-purchase-order', { output: { type: 'object', properties: { currency: { type: 'string' }, items: ITEMS }, required: ['currency', 'items'] } }),
  entry('goods', 'find-goods-movements', { output: ARRIVED }),
  entry('invoices', 'find-supplier-invoices'),
  entry('one-invoice', 'read-supplier-invoice'),
  entry('post', 'post-supplier-invoice', { key: ['${input.supplier}', '${input.number}'], check: IS_THERE, effect: 'compensated', undo: 'take-back', ...FREE }),
  entry('take-back', 'cancel-supplier-invoice', { key: ['${input.invoice}', '${input.year}'], check: { read: 'one-invoice', expect: "${output.state} == 'cancelled'" }, limit: FREE.limit, approval: { when: 'always', by: 'role:administrator', deadline: '1h', stand_in: 'role:operator' } }),
  ['ontology/rules/fits.yaml', JSON.stringify({
    id: 'fits', title: 'Whether an invoice fits its order', input: {
      type: 'object',
      properties: {
        item: text(5), quantity: decimal, amount: decimal, currency: text(3), orderCurrency: text(3),
        items: ITEMS, arrived: ARRIVED,
      },
      required: ['item', 'quantity', 'amount', 'currency', 'orderCurrency', 'items', 'arrived'],
    },
    output: { type: 'object', properties: { yes: { type: 'boolean' } }, required: ['yes'] },
    expressions: {
      yes: `len(${mine}) == 1 and \${input.currency} == \${input.orderCurrency} and decimal(\${input.amount}) * max(pick(${mine}, "priceFor")) == decimal(\${input.quantity}) * max(pick(${mine}, "price")) and sum(where(where(where(\${input.arrived}, "orderItem", "==", \${input.item}), "isCancelled", "==", false), "type", "==", "101"), "quantity") >= decimal(\${input.quantity})`,
    },
    source: { kind: 'document', ref: 'invoices.pdf', quote: 'Price and quantity are those of the order, and the goods have arrived.' }, valid: { from: DAY, until: null }, ...OWNED,
  })],
  ['tests/comes-back.yaml', JSON.stringify({ id: 'comes-back', title: 'An invoice comes', workflow: 'invoice', input: { supplier: '1', number: 'RE-1', order: '1', item: '10', quantity: '1', unit: 'PC', amount: '1.00', total: '1.19', currency: 'EUR' }, must: true, expect: { actions: [{ action: 'post', times: 1 }] } })],
  ['workflows/invoice.yaml', JSON.stringify({
    id: 'invoice', title: 'An invoice of a supplier', time_zone: 'Europe/Berlin', case: { key: '${input.number}' }, triggers: [{ id: 'by-hand', kind: 'manual' }],
    input: { type: 'object', properties: INPUT, required: Object.keys(INPUT) },
    steps: [
      { id: 'order', title: 'Read the order', kind: 'read', read: 'order', with: { order: '${input.order}' } },
      { id: 'goods', title: 'What has arrived', kind: 'read', read: 'goods', with: { order: '${input.order}' } },
      { id: 'fits', title: 'Compare them', kind: 'rule', rule: 'fits', with: { item: '${input.item}', quantity: '${input.quantity}', amount: '${input.amount}', currency: '${input.currency}', orderCurrency: '${steps.order.output.currency}', items: '${steps.order.output.items}', arrived: '${steps.goods.output}' } },
      {
        id: 'which', title: 'Pay it or not', kind: 'choose',
        branches: [{ id: 'yes', title: 'It fits', when: '${steps.fits.output.yes}', steps: [{ id: 'post', title: 'Post it', kind: 'action', action: 'post', with: INVOICE, on_failure: 'stop' }, { id: 'posted', title: 'Posted', kind: 'end', result: 'posted' }] }],
        otherwise: {
          steps: [
            { id: 'block', title: 'Post it with a block', kind: 'action', action: 'post', with: { ...INVOICE, paymentBlock: 'A', text: 'Does not fit' }, on_failure: 'stop' },
            { id: 'ask', title: 'Somebody decides', kind: 'ask', to: 'role:operator', question: 'The invoice ${input.number} does not fit the order ${input.order}. Does it stay?', form: [{ id: 'answer', label: 'Does it stay?', kind: 'choice', required: true, options: [{ value: 'stay', label: 'It stays blocked' }, { value: 'back', label: 'Take it back' }] }], deadline: '1d', stand_in: 'role:administrator', on_failure: 'stop' },
            {
              id: 'then', title: 'What they said', kind: 'choose',
              branches: [{ id: 'back', title: 'Take it back', when: "${steps.ask.output.answer} == 'back'", steps: [{ id: 'take-back', title: 'Take it back', kind: 'action', action: 'take-back', with: { invoice: '${steps.block.output.invoice}', year: '${steps.block.output.year}' }, on_failure: 'stop' }, { id: 'taken-back', title: 'Taken back', kind: 'end', result: 'taken-back' }] }],
              otherwise: { steps: [{ id: 'blocked', title: 'It stays', kind: 'end', result: 'blocked' }] },
            },
          ],
        },
      },
    ],
    deadline: '2d',
  })],
])

let world: AccountsWorld
let olivia: TestBrowser
let otto: TestBrowser
let mia: TestBrowser
const sap = (command: string, input: Record<string, unknown> = {}) => world.apps.do('sap', command, input as never)
const invoices = (number: string): any[] => (world.apps.state('sap') as any).invoices.filter((one: any) => one.SupplierInvoiceIDByInvcgParty === number)

beforeAll(async () => {
  world = await AccountsWorld.open((_, { url }) => `      erp: { kind: app, settings: { app: sap-s4hana, sign_in: key, fields: { host: ${DEV_SAP.host}, client: "${DEV_SAP.client}", user: ${DEV_SAP.user} }, made_up: "${url}" }, secret: { env: SAP_KEY }, test: true }\n`, { SAP_KEY: KEY }, '', 'features: [connections]')
  olivia = (await world.openAs('olivia', '/sign-in')).browser
  otto = (await world.openAs('otto', '/sign-in')).browser
  mia = (await world.openAs('mia', '/sign-in')).browser
  const release = await installedRelease(world.program, { files: packageOf(FILES) })
  expect((await world.ask(otto, 'POST', `${AREA}/releases/${release}/activate`, { reason: 'For a test' })).status).toBe(200)
  const { id: sponsor } = (await world.ask(olivia, 'GET', '/api/v1/me')).body
  const last = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  expect((await world.ask(olivia, 'PUT', `${AREA}/identities/workflow/orders/invoice`, { sponsor, until: last, connections: { erp: 'erp' } })).status).toBe(200)
}, 60_000)
afterAll(() => world?.drop())

const GOOD = { supplier: '17300001', order: '4500000001', item: '10', quantity: '8', unit: 'PC', amount: '100.00', total: '119.00', currency: 'EUR' }
async function start(input: Record<string, unknown>): Promise<string> {
  const { status, body } = await world.ask(otto, 'POST', `${AREA}/workflows/invoice/runs`, { input: { ...GOOD, ...input } })
  expect([status, body.error]).toEqual([201, undefined])
  return body.runId
}
const page = async (id: string): Promise<any> => (await world.ask(otto, 'GET', `${AREA}/runs/${id}`)).body
const ENDS = ['posted', 'blocked', 'taken-back']
/** How it ended: at which end of the workflow, or with which sentence. */
async function over(id: string): Promise<string> {
  let run: any
  await until('the run is over', async () => ['done', 'failed'].includes((run = await page(id)).state), 60_000)
  if (run.state === 'failed') return ((await world.t.owner`select error ->> 'message' as wrong from runs where id = ${id}`)[0] as { wrong: string }).wrong
  return ((await world.t.owner`select e.details ->> 'step' as step from run_events e where e.run_id = ${id} and e.details ->> 'step' = any(${ENDS}) order by e.number desc limit 1`)[0] as { step: string }).step
}
async function waits(who: TestBrowser, kind: 'question' | 'approval'): Promise<any> {
  let found: any
  await until(`a ${kind} waits`, async () => (found = (await world.ask(who, 'GET', `${AREA}/inbox`)).body.entries.find((one: any) => one.kind === kind)) !== undefined, 20_000)
  return found
}
const answer = async (who: TestBrowser, says: string) => world.ask(who, 'POST', `${AREA}/questions/${(await waits(otto, 'question')).id}/answer`, { answer: { answer: says } })

/** Everything that has to happen for the item 10 of the order: ten were ordered at 12.50. */
const arrive = async (quantity: string, note: string) => sap('receive', { order: '4500000001', item: '10', quantity, note })

test('what has not arrived is not paid: the invoice is posted with a block, a person says that it stays, and somebody without the role cannot', async () => {
  const id = await start({ number: 'RE-1' })
  const { id: question } = await waits(otto, 'question')
  expect(invoices('RE-1')).toMatchObject([{ PaymentBlockingReason: 'A', InvoiceGrossAmount: '119.00', IsReversed: false }])
  expect((await world.ask(mia, 'POST', `${AREA}/questions/${question}/answer`, { answer: { answer: 'back' } })).status).toBeGreaterThanOrEqual(403)
  expect((await answer(otto, 'stay')).body.outcome).toBe('taken')
  expect(await over(id)).toBe('blocked')
  expect(invoices('RE-1')).toHaveLength(1)
}, 60_000)

test('one that fits its order and what has arrived is posted without a word, once, also when the answer of SAP is lost', async () => {
  await arrive('8', 'LS-1')
  world.apps.fault({ fault: 'lost_answer', service: 'sap', method: 'POST' })
  expect(await over(await start({ number: 'RE-2' }))).toBe('posted')
  expect(invoices('RE-2')).toMatchObject([{ PaymentBlockingReason: '', InvoiceGrossAmount: '119.00', DocumentDate: TODAY }])
}, 60_000)

test('a cent too much, one piece too much and another currency do not fit, and with two yeses the invoice is taken back', async () => {
  for (const [number, more] of [['RE-3', { amount: '100.01', total: '119.01' }], ['RE-4', { quantity: '9', amount: '112.50', total: '133.88' }]] as const) {
    const id = await start({ number, ...more })
    expect((await answer(otto, 'back')).body.outcome).toBe('taken')
    const { id: approval } = await waits(olivia, 'approval')
    expect((await world.ask(mia, 'POST', `${AREA}/approvals/${approval}/decide`, { answer: 'yes' })).status).toBeGreaterThanOrEqual(403)
    expect(invoices(number)).toMatchObject([{ IsReversed: false }])
    expect((await world.ask(olivia, 'POST', `${AREA}/approvals/${approval}/decide`, { answer: 'yes' })).body.outcome).toBe('taken')
    expect(await over(id)).toBe('taken-back')
    // both stay in the books
    expect(invoices(number)).toMatchObject([{ IsReversed: true }, { IsReversal: true, SupplierInvoiceIsCreditMemo: 'X' }])
  }
  // SAP posts nothing in another currency than the one of the order, so there is nothing to decide about
  expect(await over(await start({ number: 'RE-5', currency: 'USD' }))).toContain('currency')
  expect(invoices('RE-5')).toEqual([])
}, 90_000)

test('an invoice that somebody has entered in SAP already is not posted a second time, and the run says which one it is', async () => {
  await sap('invoice', { invoice: '5105600101', text: 'By hand' })
  expect(await over(await start({ number: 'RE-2027-0042' }))).toContain('5105600101 of 2027 (posted)')
  expect(invoices('RE-2027-0042')).toHaveLength(1)
}, 60_000)

test('a token that ends between the read and the change, and answers that take five seconds, change nothing about it', async () => {
  await arrive('1', 'LS-2')
  await over(await start({ number: 'RE-6' }))
  await sap('end_sessions')
  world.apps.fault({ fault: 'slow', ms: 5_000, service: 'sap', method: 'POST' })
  expect(await over(await start({ number: 'RE-7' }))).toBe('posted')
  expect(invoices('RE-7')).toHaveLength(1)
}, 90_000)

test('after Stop nothing is posted any more', async () => {
  world.apps.fault({ fault: 'slow', ms: 3_000, service: 'sap', times: 4 })
  const id = await start({ number: 'RE-8' })
  await until('it reads', async () => (await page(id)).state === 'running', 10_000)
  expect((await world.ask(otto, 'POST', `${AREA}/stops`, { covers: 'run', id, form: 'end', reason: 'The wrong supplier' })).status).toBeLessThan(300)
  await until('it has ended', async () => !['queued', 'running', 'waiting'].includes((await page(id)).state), 30_000)
  expect(invoices('RE-8')).toEqual([])
}, 60_000)

test('no password, no token of SAP and no session is where it does not belong', async () => {
  const words = [KEY, Buffer.from(`${DEV_SAP.user}:${KEY}`).toString('base64'), 'SAP_SESSIONID']
  const tables = (await world.t.owner`select table_schema as s, table_name as n from information_schema.tables where table_schema not in ('pg_catalog', 'information_schema') and table_type = 'BASE TABLE'`) as Array<{ s: string; n: string }>
  for (const word of words) for (const { s, n } of tables) expect([n, (await world.t.owner.unsafe(`select count(*)::int as n from "${s}"."${n}" x where x::text like $1`, [`%${word}%`]))[0].n]).toEqual([n, 0])
  const log = JSON.stringify(world.t.lines)
  for (const word of words) expect(log).not.toContain(word)
}, 60_000)
