/**
 * SOU-5: a big project on PostgreSQL: 1,000 rules, 2,000 tickets and 600 pieces of merged work, with an agent that answers at once. What the
 * comparison itself takes, how long the lists take, how many agent jobs there are, and that a second time costs next to nothing.
 * With a real model a job of 20 rules takes 10 to 30 seconds, and six of them are at work at the same time.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { inPrompt, ruleReasonsWorld, SHOP, workOf, type RuleReasonsWorld } from './rule-reasons-world.ts'

setDefaultTimeout(240_000)
const RULES = 1_000
const TICKETS = 2_000
let r: RuleReasonsWorld

beforeAll(async () => {
  r = await ruleReasonsWorld('rule-reasons-size')
}, 120_000)
afterAll(() => r?.close(), 60_000)

const THINGS = ['order', 'invoice', 'voucher', 'basket', 'delivery', 'return', 'customer', 'price', 'stock', 'payment']
const DOES = ['waits for a person', 'is refused', 'ends', 'is sent again', 'is written down', 'costs more', 'is rounded', 'is held back', 'asks for a reason', 'is shown first']
const WHEN = ['after %n days', 'over %n euros', 'under %n pieces', 'at %n percent', 'with more than %n lines']
const sentence = (i: number) => `The ${THINGS[i % 10]} ${DOES[Math.floor(i / 10) % 10]} ${WHEN[i % 5]!.replace('%n', String(100 + i))}, whoever asked.`

test('1,000 rules and 2,000 tickets: compared in parts while nobody waits, listed fast, and the second time only what is new', async () => {
  // every second rule was asked for in a ticket, and the other tickets are about something else
  const rules = Array.from({ length: RULES }, (_, i) => ({ text: sentence(i), ...(i % 10 === 0 ? { code: { path: `src/part-${i}.ts`, from: 1, to: 5 } } : {}) }))
  const s = await r.scene(rules)
  await r.tickets(
    s,
    Array.from({ length: TICKETS }, (_, i) => ({ key: `SHP-${i + 1}`, title: i % 2 === 0 ? `Wish ${i}` : `Colour ${i} of the page`, body: i % 2 === 0 && i < RULES ? `Accounting says: ${sentence(i)}` : `The ${THINGS[i % 10]} page number ${7000 + i} needs another colour.` })),
  )
  r.works[SHOP] = Array.from({ length: 600 }, (_, i) => workOf(i % 3 === 0 ? 'fix' : `SHP-${i + 1} Part ${i}`, [`src/part-${i}.ts`]))
  r.x.fits = (rule, wish) => (wish.text.includes(rule.text) ? { fit: 92, words: rule.text.match(/\d+/g) ?? [] } : null)
  r.limit.orgConcurrentJobs = 7

  const took: Record<string, number> = {}
  const timed = async <T>(name: string, fn: () => Promise<T>): Promise<T> => {
    const from = performance.now()
    const out = await fn()
    took[name] = Math.round(performance.now() - from)
    return out
  }
  const now = await timed('all', () => r.whole(s, { budgetUsd: 20 }))
  expect(now.rules).toMatchObject({ all: RULES, reason: RULES / 2, none: RULES / 2, waiting: 0 })
  expect(now.wishes.tickets).toBe(TICKETS)
  // each rule was asked about once at most, twenty at a time
  const asked = r.requests.flatMap((q) => inPrompt(q.prompt).rules)
  expect(asked.length).toBeLessThanOrEqual(RULES)
  expect(new Set(asked.map((o) => o.text)).size).toBe(asked.length)
  expect(r.requests.length).toBeLessThanOrEqual(100)
  const chars = r.requests.reduce((n, q) => n + q.prompt.length, 0)

  await timed('page', () => r.get(s))
  const first = await timed('rules', () => r.app.call(r.P.viewer, 'GET', `${s.url}/rules`))
  expect(first.status).toBe(200)
  await timed('wishes', () => r.app.call(r.P.viewer, 'GET', `${s.url}/wishes`))
  await timed('report', async () => (await r.raw(r.P.viewer, `${s.url}/report.xlsx`)).arrayBuffer())
  // one page of the list after the other, to its end
  expect(await timed('all rules', () => r.rules(s))).toHaveLength(RULES)

  const before = r.requests.length
  await r.tickets(s, [{ key: 'SHP-9001', title: 'Another one', body: `Sales says: ${sentence(1)}` }])
  await timed('second', () => r.whole(s, { budgetUsd: 20 }))
  expect(r.requests.length - before).toBeLessThanOrEqual(3)
  expect((await r.get(s)).rules.reason).toBe(RULES / 2 + 1)

  console.log(`1,000 rules and 2,000 tickets: ${JSON.stringify({ ...took, jobs: before, asked: asked.length, chars })}`)
  // a slow machine gets a lot more time than it takes here
  expect(took.all!).toBeLessThan(180_000)
  for (const name of ['page', 'rules', 'wishes']) expect([name, took[name]! < 3_000]).toEqual([name, true])
})
