/**
 * Examples of right answers (DAT-6) in the whole program. Its model knows nothing by itself: it takes the first pattern that it is told and changes the days, the
 * country and how many lines are asked for. Without a pattern it guesses, as a real one does. So a right answer here can only come from the example.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { exampleFiles } from '@nexgile/agent-runtime/releases/testing'
import { figureExampleFiles } from '@nexgile/agent-runtime/testing'
import type { Program } from '../program.ts'
import { asker, asks, figuresClock, figuresIn, FiguresWorld } from './figures-world.ts'
import type { Heard, Says, Talker } from './helpdesk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

setDefaultTimeout(60_000)

/** The most orders are not the most turnover. */
const GUESS = 'SELECT c.name, count(*) FROM order o JOIN customer c ON o.customer = c.customer_no GROUP BY c.name ORDER BY 2 DESC LIMIT 10'
const PATTERNS = '# Questions that were answered right before'
/** What an agent was told: each question of an example with its query. */
const patternsIn = (told: string): Array<{ question: string; query: string }> =>
  [...(told.split(PATTERNS)[1] ?? '').matchAll(/^- (.+)\n {2}(.+)$/gm)].map(([, question, query]) => ({ question: question!, query: query! }))

const DAYS: ReadonlyArray<readonly [RegExp, string]> = [[/last year|letzten Jahr/i, "'last year'"], [/last quarter/i, "'last quarter'"], [/this year|dieses Jahr/i, "'this year'"], [/\b2026\b/, "'2026'"], [/last month/i, "'last month'"]]
const COUNTRIES: ReadonlyArray<readonly [RegExp, string]> = [[/Austria|Österreich/i, 'AT'], [/Germany|Deutschland/i, 'DE']]
const LINES: ReadonlyArray<readonly [RegExp, number]> = [[/\bfive\b|\bfünf\b/i, 5], [/\bthree\b|\bdrei\b/i, 3]]
const of = <T>(all: ReadonlyArray<readonly [RegExp, T]>, words: string): T | undefined => all.find(([looks]) => looks.test(words))?.[1]

function follow({ told, asked, answers }: Heard): Says {
  if (answers.length > 0) return 'Here it is [source 1].'
  const words = asked.at(-1)!
  const [pattern] = patternsIn(told)
  if (!pattern) return { tool: 'ask-figures', input: { query: GUESS } }
  const [days, country, lines] = [of(DAYS, words), of(COUNTRIES, words), of(LINES, words)]
  const query = pattern.query
    .replace(/during\([^)]*\)/, days ? `during(${days})` : '$&').replace(/WHERE /, country ? `WHERE region = '${country}' AND ` : '$&').replace(/LIMIT \d+/, lines ? `LIMIT ${lines}` : '$&')
  return { tool: 'ask-figures', input: { query } }
}

let world: FiguresWorld
let t: TestInstallation
let program: Program
let lena: Talker
let dora: Talker
let carl: Talker
beforeAll(async () => {
  world = await FiguresWorld.open()
  t = await createInstallation(world.settings)
  program = await t.start({ fetch: world.desk.fetch, clock: figuresClock(), env: world.env })
  await figuresIn(program)
  const all = () => program
  ;[lena, dora, carl] = await Promise.all([asker(all, 'Lena', ['finance-lead']), asker(all, 'Dora', ['sales-de']), asker(all, 'Carl', ['care'])])
  world.desk.script = follow
})
afterAll(async () => {
  await t?.drop()
  await world?.stop()
})

/** Asks in a new conversation. `view`: what stands behind the answer, as its person sees it. */
async function ask(who: Talker, words: string) {
  world.desk.heard.length = 0
  const talk = await who.begin(words)
  const answer = await who.answer(talk)
  const tool = answer.parts.findLast(({ kind }: { kind: string }) => kind === 'tool')
  const view = tool?.id ? (await who.ask('GET', `/conversations/${talk.conversation}/tools/${tool.id}`)).body : null
  const [event] = (await t.owner`select details from run_events where type = 'database.asked' and run_id = ${answer.run}`) as Array<{ details: { example?: string } }>
  return { answer, view, event: event?.details, patterns: patternsIn(world.desk.heard[0]!.told).map(({ question }) => question) }
}
/** The customers with the highest turnover, counted without the program. */
function best(from: string, to: string, { lines = 10, region }: { lines?: number; region?: string } = {}): string[] {
  const sums = new Map<string, number>()
  for (const row of world.rows.order) {
    const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date(String(row.order_day)))
    if (row.state !== 'cancelled' && day >= from && day <= to && (region === undefined || row.region === region)) sums.set(String(row.customer), (sums.get(String(row.customer)) ?? 0) + Math.round(Number(row.net_amount) * 100))
  }
  const names = new Map(world.rows.customer.map(({ customer_no, name }) => [String(customer_no), String(name)]))
  return [...sums].sort(([, a], [, b]) => b - a).slice(0, lines).map(([customer]) => names.get(customer)!)
}
const FIRST = 'Who were our best customers in the first half of 2026?'
const names = (view: { data: { rows: string[][] } }): string[] => view.data.rows.map(([name]) => name!)

describe('the best customers', () => {
  test('without an example the model guesses, and nothing in the record says that it followed one', async () => {
    const { view, event, patterns } = await ask(lena, 'Which customers bought the most last year?')
    expect(patterns).toEqual([])
    expect(names(view)).not.toEqual(best('2026-01-01', '2026-12-31'))
    expect(event).not.toHaveProperty('example')
    expect(view.query).not.toHaveProperty('example')
  })

  test('after its approval five questions in other words follow the example, with their own values', async () => {
    await figuresIn(program, { change: { version: '1.1.0', add: figureExampleFiles() } })
    const asked: Array<[words: string, right: string[]]> = [
      ['Which customers bought the most last year?', best('2026-01-01', '2026-12-31')],
      ['Our five biggest customers in Austria this year?', best('2027-01-01', '2027-06-01', { lines: 5, region: 'AT' })],
      ['Show me the three customers with the highest sales last quarter', best('2027-01-01', '2027-03-31', { lines: 3 })],
      ['customers by turnover in 2026, the best first', best('2026-01-01', '2026-12-31')],
      ['Who bought the most in Germany last year? The five best customers, please.', best('2026-01-01', '2026-12-31', { lines: 5, region: 'DE' })],
    ]
    for (const [words, right] of asked) {
      const { answer, view, event, patterns } = await ask(lena, words)
      expect([words, answer.state, patterns[0]]).toEqual([words, 'answered', FIRST])
      expect([words, names(view)]).toEqual([words, right])
      // the example is about the whole company. With a country beside it, it is another question
      const follows = words.includes('Austria') || words.includes('Germany') ? undefined : 'best-customers'
      expect([words, event!.example]).toEqual([words, follows])
      expect(view.query.example).toEqual(follows ? { id: 'best-customers', title: 'The best customers' } : undefined)
    }
  })

  test('the example gives nobody more rows: who sees Germany gets the best customers of Germany, and who sees no order gets none', async () => {
    const german = await ask(dora, 'Which customers bought the most last year?')
    expect(names(german.view)).toEqual(best('2026-01-01', '2026-12-31', { region: 'DE' }))
    expect(german.event!.example).toBe('best-customers')
    const care = await ask(carl, 'Which customers bought the most last year?')
    expect([care.view, care.event]).toEqual([null, undefined])
  })

  test('nobody sees the query of an example in the answer or in a message, only that it was followed', async () => {
    const { answer, view } = await ask(lena, 'Which customers bought the most last year?')
    expect(JSON.stringify(answer)).not.toContain('SELECT c.name')
    expect(Object.keys(view.query.example)).toEqual(['id', 'title'])
  })
})

describe('an example that no longer fits', () => {
  test('falls silent when its column may not be asked any more, and the others are still told', async () => {
    const customer = new TextDecoder().decode(exampleFiles('figures').get('ontology/objects/customer.yaml')).replace(/(name: \{[^}]*agents_may: )\[[^\]]*\]/, '$1never')
    expect(customer).toContain('agents_may: never')
    await figuresIn(program, { change: { version: '1.2.0', add: { ...figureExampleFiles(), 'ontology/objects/customer.yaml': customer } } })
    const { patterns, event } = await ask(lena, 'Which customers bought the most last year?')
    expect(patterns).not.toContain(FIRST)
    expect(world.desk.heard[0]!.told).not.toContain('SELECT c.name')
    expect(event?.example).not.toBe('best-customers')
    expect((await ask(lena, 'In which countries did we have the most turnover last year?')).event!.example).toBe('turnover-by-country')
  })

  test('and so it is when its approval is gone, its last day is over or it was never approved', async () => {
    let version = 3
    for (const change of [{ state: 'draft' }, { state: 'outdated' }, { valid: { from: '2027-01-01', until: '2027-05-31' } }, { valid: { from: '2027-06-02', until: null } }]) {
      const files = figureExampleFiles()
      const path = 'ontology/examples/best-customers.yaml'
      const changed = { ...(JSON.parse(files[path]!) as object), ...change }
      await figuresIn(program, { change: { version: `1.${version++}.0`, add: { ...files, [path]: JSON.stringify(changed) } } })
      const { patterns } = await ask(lena, 'Which customers bought the most last year?')
      expect([JSON.stringify(change), patterns.includes(FIRST)]).toEqual([JSON.stringify(change), false])
      // the same query without the example follows nothing that is in use, and nobody is told that it did
      const { query } = JSON.parse(files[path]!) as { query: string }
      world.desk.script = asks(query)
      const { event, view } = await ask(lena, 'And now with a query of your own')
      world.desk.script = follow
      expect([JSON.stringify(change), names(view).length, event!.example, view.query.example]).toEqual([JSON.stringify(change), 10, undefined, undefined])
    }
  })
})
