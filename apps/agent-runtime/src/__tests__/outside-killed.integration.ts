/**
 * People outside the company who answer (#2070, #2171), in the real program as processes of their own: they are asked by email, two programs work at
 * once and are killed at random places, and people press twice. Each gets one email with a link, each answer counts once, and what follows happens once.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { exampleFiles } from '@nexgile/agent-runtime/releases/testing'
import { DOMAIN } from './asked-outside.ts'
import { type FallingWorld, fallingWorld, LINK } from './outside-falling.ts'
import { killProcess } from './own-process.ts'
import { ORDER, type PurchasingSystem, startPurchasing } from './purchasing-system.ts'
import { OFFER, startSales, type SalesSystem } from './sales-system.ts'

setDefaultTimeout(300_000)

describe('a customer who is asked alone', () => {
  const CUSTOMERS = 50
  const numbers = Array.from({ length: CUSTOMERS }, (_, n) => String(5_000 + n))
  /** For the test in which the database is away. */
  const later = ['6001', '6002', '6003']
  const addressOf = (number: string) => `customer-${number}@${DOMAIN}`
  let sales: SalesSystem
  let w: FallingWorld
  beforeAll(async () => {
    sales = startSales({ offers: [...numbers, ...later].map((number) => ({ ...OFFER, number, contact: addressOf(number), language: 'en' })) })
    w = await fallingWorld({ example: 'offer', change: { 'ontology/actions/accept-offer.yaml': ['max: 50', 'max: 100'] }, system: { name: 'sales', url: sales.url } })
  }, 60_000)
  afterAll(async () => {
    await w?.drop()
    await sales?.stop()
  })

  /** Opens the page and presses "Yes" in two tabs. */
  async function answers(number: string): Promise<string> {
    const runId = await w.begin(number)
    const page = await w.open(addressOf(number))
    if (page === null) throw new Error(`${number} was not needed any more`)
    const says = { form: { answer: 'yes', note: `Yes to ${number}` } }
    const twice = await Promise.all([1, 2].map(() => w.ask(page.browser, 'POST', `${page.path}/answer`, says)))
    for (const { body } of twice) expect(['taken', 'late']).toContain(body.outcome)
    await w.done(runId, number)
    return runId
  }

  test('two programs are killed at random places while 50 customers are asked, open their page and answer: nothing is lost, and nothing happens twice', async () => {
    const { result } = await w.whileFalling({ ms: 20_000, falls: 6 }, async () => {
      const runs = await Promise.all(numbers.map(async (number) => {
        await Bun.sleep(Math.random() * 10_000)
        return answers(number)
      }))
      // an email that a killed program has sent is written down as soon as somebody uses its link
      for (const last = Date.now() + 15_000; (await w.t.owner`select id from outside_mails where ended_at is null`).length > 0 && Date.now() < last;) await Bun.sleep(100)
      return await Promise.all(runs.map((runId, n) => w.done(runId, numbers[n]!)))
    })
    expect(sales.booked.toSorted()).toEqual(numbers.map((number) => `accepted ${number}`))
    for (const [n, events] of result.entries()) {
      const count = (type: string) => events.filter(({ event }) => event.type === type).length
      // looking at the offer changes nothing, so a run may do it again after its program was killed
      const planned = events.filter(({ event }) => event.type === 'action.asked' && (event.tool as { id: string }).id === 'accept-offer').map(({ event }) => event.requestKey)
      const done = events.filter(({ event }) => event.type === 'action.done' && event.requestKey === planned[0])
      expect([numbers[n], count('outside.asked'), count('outside.sent'), count('question.answered'), planned.length, done.length]).toEqual([numbers[n], 1, 1, 1, 1, 1])
      expect((await w.mailTo(addressOf(numbers[n]!), LINK)).length).toBe(1)
    }
    expect([...(await w.t.owner`select state, count(*)::int as n from outside_people group by state`)]).toEqual([{ state: 'answered', n: CUSTOMERS }])
    expect(w.secretsSaid()).toEqual([])
  })

  test('the database is away for ten seconds while three customers open their page: they go on where they were, and each delivery is planned once', async () => {
    const program = await w.start()
    const all = Promise.all(later.map(answers))
    await w.mailTo(addressOf(later[0]!), LINK)
    await w.line.fault('not_reachable')
    await Bun.sleep(10_000)
    expect(sales.booked).toHaveLength(CUSTOMERS)
    await w.line.fault('none')
    await all
    expect(sales.booked.slice(CUSTOMERS).toSorted()).toEqual(later.map((number) => `accepted ${number}`))
    await killProcess(program, 'SIGTERM')
  })
})

describe('eight suppliers of whom three have to say yes', () => {
  const ORDERS = Array.from({ length: 12 }, (_, n) => String(7_000 + n))
  const FALLS = 50
  /** Five say yes and three no, whoever is faster: so it always ends with the third yes. */
  const WORDS = ['yes', 'yes', 'no', 'yes', 'no', 'yes', 'no', 'yes'] as const
  const addressOf = (order: string, at: number) => `supplier-${at + 1}-${order}@${DOMAIN}`
  let purchasing: PurchasingSystem
  let w: FallingWorld
  beforeAll(async () => {
    purchasing = startPurchasing(ORDERS.map((number) => ({ ...ORDER, number })))
    const path = 'workflows/price-check.yaml'
    const [before] = /people:\n(?: {8}- .*\n)+/.exec(new TextDecoder().decode(exampleFiles('price-check').get(path)))!
    const people = WORDS.map((_, at) => `        - { email: "supplier-${at + 1}-\${steps.order.output.number}@${DOMAIN}" }\n`)
    w = await fallingWorld({ example: 'price-check', change: { [path]: [before, `people:\n${people.join('')}`] }, design: 'suppliers', system: { name: 'purchasing', url: purchasing.url } })
  }, 60_000)
  afterAll(async () => {
    await w?.drop()
    await purchasing?.stop()
  })

  /** Whoever comes too late hears that no answer is needed any more. */
  async function answers(runId: string, order: string, at: number): Promise<'yes' | 'no' | 'late'> {
    const page = await w.open(addressOf(order, at), async () => (await w.t.owner`select 1 from outside_people p join questions q on q.area_id = p.area_id and q.id = p.question_id where q.run_id = ${runId} and p.place = ${at} and p.state = 'not_needed'`).length > 0, runId)
    if (page === null) return 'late'
    const twice = await Promise.all([1, 2].map(() => w.ask(page.browser, 'POST', `${page.path}/answer`, { form: { answer: WORDS[at], note: `From ${at + 1}` } })))
    // their page closes when the others have settled it, and says so
    for (const { body, status } of twice) expect(status === 401 ? 'closed' : body.outcome).toBeOneOf(['taken', 'late', 'closed'])
    return twice.some(({ body }) => body?.outcome === 'taken') || (await w.t.owner`select said from outside_people where id = ${page.path.split('/').at(-1)!}`)[0].said !== null ? WORDS[at]! : 'late'
  }

  test(`two programs are killed ${FALLS} times while the suppliers of ${ORDERS.length} orders answer: no word is lost, none counts twice, and each price is put in once`, async () => {
    const { result, falls } = await w.whileFalling({ ms: 0, falls: FALLS }, async (fallen) =>
      Promise.all(ORDERS.map(async (order, n) => {
        // so that there is an open question at each fall
        while (fallen() < (n * FALLS) / ORDERS.length) await Bun.sleep(100)
        const runId = await w.begin(order)
        const words = await Promise.all(WORDS.map((_, at) => answers(runId, order, at)))
        return { runId, words, events: await w.done(runId, order) }
      })),
    )
    expect(falls).toBeGreaterThanOrEqual(FALLS)
    expect(purchasing.booked.toSorted()).toEqual(ORDERS.map((order) => `priced ${order}`))
    for (const [n, { runId, words, events }] of result.entries()) {
      const of = (type: string) => events.filter(({ event }) => event.type === type)
      const rows = [...(await w.t.owner`select p.state, p.said from outside_people p join questions q on q.area_id = p.area_id and q.id = p.question_id where q.run_id = ${runId} order by p.place`)] as Array<{ state: string; said: string | null }>
      // whichever program sends an email, it has the design of the area
      expect(new Set(of('outside.sent').map(({ event }) => JSON.stringify(event.design)))).toEqual(new Set(['{"name":"suppliers","number":1}']))
      // the third yes settles it, and nobody is counted after it
      expect([ORDERS[n], rows.filter(({ said }) => said === 'yes').length]).toEqual([ORDERS[n], 3])
      expect(rows.map(({ state, said }) => (state === 'answered' ? said : state === 'not_needed' ? 'late' : state))).toEqual(words)
      expect([of('outside.asked').length, of('outside.answered').length, of('question.answered').length]).toEqual([8, words.filter((word) => word !== 'late').length, 1])
      expect(of('action.asked').filter(({ event }) => (event.tool as { id: string }).id === 'set-price')).toHaveLength(1)
      // whose email was still waiting in a program that fell, when the third yes came, gets none any more
      for (const [at, word] of words.entries()) expect((await w.mailTo(addressOf(ORDERS[n]!, at), LINK, 0, 1)).length).toBeOneOf(word === 'late' ? [0, 1] : [1])
    }
    expect(w.secretsSaid()).toEqual([])
  })
})
