/**
 * Refunds in a whole program with the made-up Stripe and the made-up Shopify (CNX-9, #2017): a small one goes out by itself, a larger one waits for a person,
 * and one that is more than what is left goes nowhere, also when the money went back while somebody was still thinking.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { ALL_FACTS } from '@nexgile/agent-connectors/all'
import { packageOf } from '@nexgile/agent-runtime/triggers/testing'
import { entryFromApp } from '@nexgile/agent-spec/apps'
import { DEV_SHOPIFY, DEV_STRIPE, shopifyToken, stripeKey } from '../../../../infra/dev/fake-apps.ts'
import { AccountsWorld } from './accounts-world.ts'
import type { TestBrowser } from './browser.ts'
import { installedRelease } from './installed-release.ts'
import { until } from './test-runs.ts'

const AREA = '/api/v1/areas/finance'
const DAY = '2026-01-01'
const OWNED = { state: 'approved', owner: 'role:finance-lead' }
const SECRETS = { stripe: stripeKey('adam'), shopify: shopifyToken('adam') }
type System = keyof typeof SECRETS
/** What differs: how the payment is called, and where the words of the case stand. */
const OF: Record<System, { of: string; read: string; note(words: string): object; noted: string }> = {
  stripe: { of: 'payment', read: 'read-payment', note: (words) => ({ fields: [{ name: 'case', value: words }] }), noted: 'len(${output}) > 0' },
  shopify: { of: 'order', read: 'read-order', note: (words) => ({ note: words }), noted: 'len(where(${output}, "note", "==", ${input.case})) > 0' },
}

/** The first name is the one that every made-up package has. */
const NAMES: Record<System, string> = { stripe: 'comes-back', shopify: 'order-comes-back' }

function entry(system: System, id: string, action: string, decides: Record<string, unknown> = {}): [path: string, text: string] {
  const { part, value } = entryFromApp(ALL_FACTS[system]!, system, action, { connection: system, title: id, day: DAY, limit: 50 })!
  return [`ontology/${part}/${id}.yaml`, JSON.stringify({ id, object: 'refund', ...(value as object), ...decides, ...OWNED })]
}
const text = (maxLength: number) => ({ type: 'string', maxLength })
const INPUT = { type: 'object', properties: { case: text(100), of: text(60), amount: { type: 'string', format: 'decimal' }, currency: text(3) }, required: ['case', 'of', 'amount', 'currency'] }
function filesOf(system: System): Array<[path: string, text: string]> {
  const { of, read, note, noted } = OF[system]
  const { part, value } = entryFromApp(ALL_FACTS[system]!, system, 'make-refund', { connection: system, title: 'Refund', day: DAY, limit: 50 })!
  const { call, ...rest } = value as { call: object }
  const look = entryFromApp(ALL_FACTS[system]!, system, 'find-refunds', { connection: system, title: 'Refunds', day: DAY, limit: 50 })!.value as { call: object }
  const lookFor = { [of]: '${input.of}', ...(system === 'stripe' && note('${input.case}')) }
  return [
    entry(system, `${system}-paid`, read),
    [`ontology/reads/${system}-refunds.yaml`, JSON.stringify({ id: `${system}-refunds`, object: 'refund', ...look, call: { ...look.call, values: lookFor }, input: INPUT, ...OWNED })],
    [`ontology/${part}/${system}-refund.yaml`, JSON.stringify({
      id: `${system}-refund`, object: 'refund', ...rest, call: { ...call, values: { [of]: '${input.of}', amount: '${input.amount}', currency: '${input.currency}', ...note('${input.case}') } }, input: INPUT,
      key: ['${input.case}'], check: { read: `${system}-refunds`, expect: noted, late: '3s' }, effect: 'final', undo: null, limit: { max: 'none', reason: 'The team counts them itself' },
      approval: { when: 'decimal(${input.amount}) > 50', by: 'role:administrator', deadline: '1h', stand_in: 'role:operator' }, ...OWNED,
    })],
    [`workflows/${system}.yaml`, JSON.stringify({
      id: system, title: `A refund at ${system}`, time_zone: 'Europe/Berlin', case: { key: '${input.case}' }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: INPUT,
      steps: [
        { id: 'paid', title: 'Read what was paid', kind: 'read', read: `${system}-paid`, with: { [of]: '${input.of}' } },
        { id: 'refund', title: 'Refund it', kind: 'action', action: `${system}-refund`, with: { case: '${input.case}', of: '${input.of}', amount: '${input.amount}', currency: '${input.currency}' }, on_failure: 'stop' },
      ],
      deadline: '2d',
    })],
    [`tests/${NAMES[system]}.yaml`, JSON.stringify({ id: NAMES[system], title: 'A refund comes', workflow: system, input: { case: 'C-1', of: '1', amount: '1.00', currency: 'EUR' }, must: true, expect: { actions: [{ action: `${system}-refund`, times: 1 }] } })],
  ]
}
const FILES: Record<string, string> = Object.fromEntries([
  ['connections.yaml', JSON.stringify({ connections: Object.fromEntries(Object.keys(OF).map((system) => [system, { kind: 'app', app: system, title: system, access: 'itself' }])) })],
  ['ontology/objects/refund.yaml', JSON.stringify({ id: 'refund', title: 'Refund', description: 'Money that goes back.', key: ['case'], fields: { case: { type: 'string' } }, source: { kind: 'service', ref: 'The shop' }, valid: { from: DAY, until: null }, ...OWNED })],
  ['policies/finance.cedar', 'permit (principal is Workflow, action, resource);\n'],
  ...(Object.keys(OF) as System[]).flatMap(filesOf),
])

let world: AccountsWorld
let olivia: TestBrowser
let otto: TestBrowser
let mia: TestBrowser
beforeAll(async () => {
  const settings: Record<System, string> = { stripe: `account: ${DEV_STRIPE.account}`, shopify: `shop: ${DEV_SHOPIFY.shop}` }
  world = await AccountsWorld.open(
    (_, { url }) => (Object.keys(OF) as System[]).map((system) => `      ${system}: { kind: app, settings: { app: ${system}, sign_in: key, fields: { ${settings[system]} }, made_up: "${url}" }, secret: { env: KEY_${system.toUpperCase()} }, test: true }\n`).join(''),
    { KEY_STRIPE: SECRETS.stripe, KEY_SHOPIFY: SECRETS.shopify }, '', 'features: [connections]',
  )
  olivia = (await world.openAs('olivia', '/sign-in')).browser
  otto = (await world.openAs('otto', '/sign-in')).browser
  mia = (await world.openAs('mia', '/sign-in')).browser
  const release = await installedRelease(world.program, { files: packageOf(FILES) })
  expect((await world.ask(otto, 'POST', `${AREA}/releases/${release}/activate`, { reason: 'For a test' })).status).toBe(200)
  const { id: sponsor } = (await world.ask(olivia, 'GET', '/api/v1/me')).body
  const last = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  for (const system of Object.keys(OF)) expect((await world.ask(olivia, 'PUT', `${AREA}/identities/workflow/orders/${system}`, { sponsor, until: last, connections: { [system]: system } })).status).toBe(200)
}, 60_000)
afterAll(() => world?.drop())

const page = async (id: string): Promise<any> => (await world.ask(otto, 'GET', `${AREA}/runs/${id}`)).body
/** How it ended: "done", or with which sentence. */
async function over(id: string): Promise<string> {
  let run: any
  await until('the run is over', async () => ['done', 'failed'].includes((run = await page(id)).state), 60_000)
  return run.state === 'done' ? 'done' : ((await world.t.owner`select error ->> 'message' as wrong from runs where id = ${id}`)[0] as { wrong: string }).wrong
}
const approvals = async (id: string): Promise<any[]> => (await world.ask(olivia, 'GET', `${AREA}/inbox`)).body.entries.filter((one: any) => one.kind === 'approval' && one.run === id)
async function waits(id: string, not?: string): Promise<string> {
  let found: any
  await until('an approval waits', async () => (found = (await approvals(id)).find((one) => one.id !== not)) !== undefined, 20_000)
  return found.id
}
const decide = (who: TestBrowser, approval: string, says: 'yes' | 'no') => world.ask(who, 'POST', `${AREA}/approvals/${approval}/decide`, { answer: says, ...(says === 'no' && { reason: 'Not this one' }) })

/** A payment of 120 euros in one system, or an order of 124.90 in the other, and how much of it went back. */
const AT: Record<System, { pay(): Promise<{ id: string; paid: number }>; back(id: string): number[]; colleague(id: string, cents: number): Promise<unknown> }> = {
  stripe: {
    pay: async () => ({ id: ((await world.apps.do('stripe', 'pay', { customer: 'kim', coins: 12_000 })) as { payment: string }).payment, paid: 12_000 }),
    back: (id) => (world.apps.state('stripe') as any).refunds.filter((one: any) => one.payment === id).map(({ amount }: any) => amount),
    colleague: (id, cents) => world.apps.do('stripe', 'refund', { payment: id, coins: cents }),
  },
  shopify: {
    pay: async () => ({ id: ((await world.apps.do('shopify', 'order', { customer: 'kim', items: { 'LAMP-1': 3 } })) as { order: string }).order, paid: 12_490 }),
    back: (id) => (world.apps.state('shopify') as any).orders.find((one: any) => String(one.id) === id).refunds.flatMap(({ payments }: any) => payments).map(({ amount }: any) => amount),
    colleague: (id, cents) => world.apps.do('shopify', 'refund', { order: (world.apps.state('shopify') as any).orders.find((one: any) => String(one.id) === id).name, cents }),
  },
}
let cases = 0
async function start(system: System, of: string, amount: string, currency = 'EUR'): Promise<string> {
  const { status, body } = await world.ask(otto, 'POST', `${AREA}/workflows/${system}/runs`, { input: { case: `C-${++cases}.`, of, amount, currency } })
  expect([status, body.error]).toEqual([201, undefined])
  return body.runId
}
const CHANGE: Record<System, object> = { stripe: { method: 'POST', path: '/v1/refunds' }, shopify: { says: 'refundCreate' } }

describe.each(['stripe', 'shopify'] as const)('at %s', (system) => {
  const { pay, back, colleague } = AT[system]

  test('a small one goes out by itself, once, also when the answer is lost and when each answer takes five seconds', async () => {
    const { id } = await pay()
    world.apps.fault({ fault: 'lost_answer', service: system, ...CHANGE[system] })
    expect(await over(await start(system, id, '20.00'))).toBe('done')
    world.apps.fault({ fault: 'slow', ms: 5_000, service: system, ...CHANGE[system] })
    expect(await over(await start(system, id, '50.00'))).toBe('done')
    expect(back(id)).toEqual([2_000, 5_000])
  }, 90_000)

  test('a larger one waits for a person who may decide, and with a no nothing goes back', async () => {
    const { id } = await pay()
    const [yes, no] = [await start(system, id, '50.01'), await start(system, id, '60.00')]
    const approval = await waits(yes)
    expect((await decide(mia, approval, 'yes')).status).toBeGreaterThanOrEqual(403)
    expect(back(id)).toEqual([])
    expect((await decide(olivia, await waits(no), 'no')).body.outcome).toBe('taken')
    expect(await over(no)).not.toBe('done')
    expect(back(id)).toEqual([])
    expect((await decide(olivia, approval, 'yes')).body.outcome).toBe('taken')
    expect(await over(yes)).toBe('done')
    expect(back(id)).toEqual([5_001])
  }, 90_000)

  test('more than what is left, and another currency, go nowhere, and the run says why', async () => {
    const { id, paid } = await pay()
    await colleague(id, paid - 3_000)
    expect(await over(await start(system, id, '30.01'))).toContain('Only 30.00 EUR can still be refunded')
    expect(await over(await start(system, id, '30.00', 'USD'))).toMatch(/in EUR, and the refund is in USD/)
    expect(await over(await start(system, id, '30.00'))).toBe('done')
    expect(await over(await start(system, id, '0.01'))).toContain('Nothing can still be refunded')
    expect(back(id)).toEqual([paid - 3_000, 3_000])
  }, 90_000)

  test('when the money went back while somebody was still thinking, their yes refunds nothing by itself', async () => {
    const { id, paid } = await pay()
    const run = await start(system, id, '100.00')
    const approval = await waits(run)
    await colleague(id, 9_000)
    await decide(olivia, approval, 'yes')
    // it is asked once more, with what is there now, or it ends: in no case does it go out as it was
    let run2: any
    await until('it asks again or ends', async () => ['done', 'failed'].includes((run2 = await page(run)).state) || (await approvals(run)).some((one) => one.id !== approval), 30_000)
    expect(back(id)).toEqual([9_000])
    if (!['done', 'failed'].includes(run2.state)) {
      await decide(olivia, await waits(run, approval), 'yes')
      expect(await over(run)).toMatch(/can still be refunded/)
    } else expect(run2.state).toBe('failed')
    expect(back(id)).toEqual([9_000])
    expect(paid).toBeGreaterThan(9_000)
  }, 90_000)

  test('two at the same moment that are too much together: one of them goes out', async () => {
    const { id, paid } = await pay()
    await colleague(id, paid - 5_000)
    world.apps.fault({ fault: 'slow', ms: 400, service: system, times: 6 })
    const ends = await Promise.all((await Promise.all([start(system, id, '30.00'), start(system, id, '30.00')])).map(over))
    expect(ends.filter((one) => one === 'done')).toHaveLength(1)
    expect(back(id)).toEqual([paid - 5_000, 3_000])
  }, 90_000)

  test('after Stop a yes that comes late refunds nothing', async () => {
    const { id } = await pay()
    const run = await start(system, id, '80.00')
    const approval = await waits(run)
    expect((await world.ask(otto, 'POST', `${AREA}/stops`, { covers: 'run', id: run, form: 'end', reason: 'The wrong customer' })).status).toBeLessThan(300)
    await decide(olivia, approval, 'yes')
    await until('it has ended', async () => !['queued', 'running', 'waiting'].includes((await page(run)).state), 30_000)
    expect(back(id)).toEqual([])
  }, 60_000)
})

test('no key of a shop is where it does not belong', async () => {
  const tables = (await world.t.owner`select table_schema as s, table_name as n from information_schema.tables where table_schema not in ('pg_catalog', 'information_schema') and table_type = 'BASE TABLE'`) as Array<{ s: string; n: string }>
  const log = JSON.stringify(world.t.lines)
  for (const word of Object.values(SECRETS)) {
    for (const { s, n } of tables) expect([n, (await world.t.owner.unsafe(`select count(*)::int as n from "${s}"."${n}" x where x::text like $1`, [`%${word}%`]))[0].n]).toEqual([n, 0])
    expect(log).not.toContain(word)
  }
}, 60_000)
