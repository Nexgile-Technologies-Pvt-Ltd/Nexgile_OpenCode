/**
 * PRV-6 (#2481): the same question in every place of the product where a number of the company map can be asked for. Each place is asked the way its people or programs ask it, over the same made-up
 * company, and gives back what stands there in the end: one number, or one for each name, and what it says beside them.
 *
 * A place that is built later gets its function here, and `__tests__/places.integration.ts` holds it against all others.
 */
import { MapAnswer } from '@nexgile/platform-client'
import { RunnerDataAcrossLine } from '@nexgile/platform-client/internal'
import { lampsAsker, lampsClock, lampsIn, lampsSay, LampsWorld } from '../../apps/agent-runtime/src/__tests__/lamps-world.ts'
import { createInstallation } from '../../apps/agent-runtime/src/__tests__/test-program.ts'
import { chatWorld } from '../../apps/platform-api/test/helpers/chat-world.ts'
import { slackChat } from '../../apps/platform-api/test/helpers/slack-chat.ts'
import { ASKERS, readQuestions } from '../../infra/dev/company/questions.ts'
import { type MeasuredWorld, readOverTheMap } from './world.ts'

/** What a person asks: a number of the map, of some days, as a whole or for each name. */
export interface PlaceQuestion {
  /** The question of `infra/dev/company/questions.yaml` whose answer is known. */
  id: string
  /** In words, for a model. */
  text: string
  /** With the names of the map, for whoever writes queries. */
  query: string
  /** The column that holds the names. */
  label?: string
  /** For a program that asks for a number by its name. */
  number: string
  days?: readonly [from: string, until: string]
  by?: string
}
const MONTH = { november: ['2026-11-01', '2026-11-30'], december: ['2026-12-01', '2026-12-31'] } as const
const QUARTER = { 1: ['2026-01-01', '2026-03-31'], 3: ['2026-07-01', '2026-09-30'], 4: ['2026-10-01', '2026-12-31'] } as const
const YEAR = ['2026-01-01', '2026-12-31'] as const
type Wanted = Pick<PlaceQuestion, 'number' | 'days' | 'by'>
/** Twenty questions of the company whose answer is known, and how a program asks for the same. Between them they need each of the five systems, two and three at once. */
const QUESTIONS: Record<string, Wanted> = {
  'turnover-november': { number: 'turnover', days: MONTH.november }, 'turnover-this-year-so-far': { number: 'turnover', days: YEAR }, 'turnover-2026-by-country': { number: 'turnover', days: YEAR, by: 'customer.country' },
  'orders-december': { number: 'orders', days: MONTH.december }, 'orders-third-quarter': { number: 'orders', days: QUARTER[3] }, 'average-order-december': { number: 'average-order', days: MONTH.december },
  'active-customers': { number: 'active-customers', days: ['2026-10-03', '2026-12-31'] }, 'orders-on-time-december': { number: 'orders-on-time', days: MONTH.december },
  'margin-third-quarter': { number: 'margin', days: QUARTER[3] }, 'invoices-paid-late-fourth-quarter': { number: 'paid-late', days: QUARTER[4] }, 'days-to-pay-third-quarter': { number: 'days-to-pay', days: QUARTER[3] },
  'cancelled-share-by-channel': { number: 'cancelled-orders', days: YEAR, by: 'order.channel' }, 'returns-paid-on-time-third-quarter': { number: 'returns-paid-back-on-time', days: QUARTER[3] },
  'returns-arrived-first-quarter': { number: 'returns', days: QUARTER[1] }, 'open-claims': { number: 'open-claims' }, 'open-opportunities': { number: 'open-opportunities' },
  'returns-2026-by-country': { number: 'returns', days: YEAR, by: 'customer.country' }, 'claims-2026-by-reason': { number: 'claims', days: YEAR, by: 'claim.reason' },
  'claims-by-branch-fourth-quarter': { number: 'claims', days: QUARTER[4], by: 'customer.branch' }, 'parcels-fourth-quarter-by-carrier': { number: 'parcels', days: QUARTER[4], by: 'parcel.carrier' },
}
export function placeQuestions(): PlaceQuestion[] {
  const [texts, queries] = [new Map(readQuestions().map((one) => [one.id, one.question])), new Map(readOverTheMap().map((one) => [one.id, one]))]
  return Object.entries(QUESTIONS).map(([id, wanted]) => {
    const [text, over] = [texts.get(id), queries.get(id)]
    if (!text || !over) throw new Error(`There is no question “${id}”`)
    return { id, text, query: over.query, ...(over.label && { label: over.label }), ...wanted }
  })
}

/** `''` is the one number of a question that has no names. Each value with two decimals, and each name, as a person reads it. */
export type Given = { values: Record<string, string>; says: string[] } | { no: string }
export interface Place { name: string; ask(question: PlaceQuestion): Promise<Given>; close?(): Promise<unknown> }

const two = (value: string | null): string => (value === null ? 'nothing' : Number(value).toFixed(2))
const NOBODY = 'belongs to none'
/** Of rows whose first column holds the names, when there are any. */
const valuesOf = (rows: ReadonlyArray<ReadonlyArray<string | null>>, isNamed: boolean): Record<string, string> => Object.fromEntries(rows.map((row) => (isNamed ? [row[0] ?? NOBODY, two(row[1] ?? null)] : ['', two(row[0] ?? null)])))

/** "Channel: 10 is web, 20 is shop.": what an agent or another program is told beside the codes of a system, for whoever it answers. */
function asPeopleSay({ values, says }: { values: Record<string, string>; says: string[] }, facts: readonly string[]): Given {
  const words = new Map(facts.flatMap((fact) => /^[^":]+: (.+ is .+)\.$/.exec(fact)?.[1]!.split(', ').map((one) => one.split(' is ') as [string, string]) ?? []))
  return { values: Object.fromEntries(Object.entries(values).map(([name, value]) => [words.get(name) ?? name, value])), says }
}

const WHO = ASKERS[0]

/** The page Ask, Home and the chat of Cowork without a workspace: one route for all of them. */
const ask = (world: MeasuredWorld): Place => ({
  name: 'Ask',
  async ask({ text, label }) {
    const { answer, out } = await world.ask(WHO, text)
    return ofAnswer(answer, label !== undefined) ?? { no: JSON.stringify(out) }
  },
})
function ofAnswer(answer: MapAnswer | null, isNamed: boolean): Given | null {
  const card = answer?.card
  if (!card) return answer?.no ? { no: answer.no.message } : null
  const values = isNamed ? Object.fromEntries(card.points!.labels.map((name, at) => [name || NOBODY, two(card.points!.series[0]!.values[at]!)])) : { '': two(card.value) }
  return { values, says: card.notes.map(({ note }) => note) }
}

/** An agent of Cowork in a workspace, through the runner. */
async function cowork({ inside: { x, people } }: MeasuredWorld): Promise<Place> {
  const me = people.get(WHO)!
  const runner = x.runner(await x.workspace(me))
  return {
    name: 'Cowork',
    async ask({ text, query, label }) {
      const res = await runner('data/ask-across', { personId: me.userId, id: Bun.randomUUIDv7(), sessionId: 'places', title: text, question: query })
      const last = RunnerDataAcrossLine.parse(JSON.parse((await res.text()).trimEnd().split('\n').at(-1)!))
      if (last.line !== 'answer') return { no: JSON.stringify(last) }
      const { rows, message } = last.answer
      return rows ? asPeopleSay({ values: valuesOf(rows.rows, label !== undefined), says: rows.notes }, rows.facts) : { no: message ?? 'nothing' }
    },
  }
}

/** The bot of Slack, asked by somebody alone. It answers with a card that people read. */
async function slack({ inside: { x, people } }: MeasuredWorld): Promise<Place> {
  const W = await chatWorld('places', slackChat, { w: x.w, c: x.c })
  await W.link(W.who.dana, people.get(WHO)!)
  return {
    name: 'Slack',
    async ask({ text, label }) {
      const at = W.fake.own(W.who.dana)
      // its jobs are due by the clock of the database
      x.w.clock.now = Math.max(Date.now(), x.w.clock.now + 1_000)
      await W.hear(W.fake.write({ by: W.who.dana, in: at, text }))
      const { text: said } = W.fake.shown(at).at(-1)!
      const blocks = said.split('\n\n').map((block) => block.split('\n'))
      // the rows of a number that much is missing in stand below the sentence that says so
      const lines = label === undefined ? blocks[0]! : (blocks.find(([first]) => first!.startsWith('- ')) ?? [])
      const number = (shown: string): string => two(shown.replaceAll(/[^0-9.-]/g, ''))
      return { values: label === undefined ? { '': number(lines[0]!) } : Object.fromEntries(lines.map((line) => { const [, name, value] = /^- (.*): (.*)$/.exec(line)!; return [name || NOBODY, number(value!)] })), says: [said] }
    },
    close: () => W.close(),
  }
}

/** Another AI tool that somebody connected, over MCP. */
async function otherTool(world: MeasuredWorld): Promise<Place> {
  const call = await world.otherTool(WHO)
  return {
    name: 'MCP',
    async ask({ text, query, label }) {
      const { structuredContent: said, isError, content } = await call('tools/call', { name: 'data_ask', arguments: { title: text, question: query, rows: 200 } })
      return isError ? { no: content[0].text } : asPeopleSay({ values: valuesOf(said.rows, label !== undefined), says: said.say }, said.facts)
    },
  }
}

/** A program with a token that may ask numbers by their names. */
async function api({ inside: { x, app, people } }: MeasuredWorld, numbers: readonly PlaceQuestion[]): Promise<Place> {
  const made = await app.call(people.get(WHO)!, 'POST', `/api/v1/orgs/${x.A}/me/api-tokens`, { name: 'places', scopes: ['company_map:ask'], numbers: [...new Set(numbers.map(({ number }) => number))].map((id) => ({ id, by: numbers.flatMap((one) => (one.number === id && one.by ? [one.by] : [])) })) })
  if (made.status !== 201) throw new Error(`The token was not made: ${made.status} ${made.text.slice(0, 500)}`)
  const authorization = `Bearer ${made.body.token}`
  return {
    name: 'API',
    async ask({ number, days, by }) {
      const query = new URLSearchParams([...(days ? [['from', days[0]], ['to', days[1]]] : []), ...(by ? [['by', by]] : [])] as string[][])
      const { status, body, text } = await app.call(null, 'GET', `/api/v1/orgs/${x.A}/company-map/numbers/${number}/value?${query}`, undefined, { authorization })
      if (status !== 200) return { no: body?.error?.message ?? text }
      return asPeopleSay({ values: body.lines ? Object.fromEntries(body.lines.map((one: { of: string[]; value: string | null }) => [one.of[0] ?? NOBODY, two(one.value)])) : { '': two(body.value) }, says: body.notes }, body.notes)
    },
  }
}

/** An agent of the company in a Runtime of its own, with the map in its package: another program, over the same rows. */
async function runtime(): Promise<Place> {
  const world = await LampsWorld.open()
  const t = await createInstallation(world.settings)
  const program = await t.start({ fetch: world.desk.fetch, clock: lampsClock(), env: world.env })
  const { activated } = await lampsIn(program)
  if (activated.kind !== 'active') throw new Error(`The agent was not installed: ${JSON.stringify(activated)}`)
  world.desk.script = lampsSay
  const ina = await lampsAsker(() => program, 'Ina')
  return {
    name: 'Runtime',
    async ask({ query, label }) {
      const talk = await ina.begin(`Ask exactly: ${query}`)
      const { parts } = await ina.answer(talk, undefined, 40_000)
      const tool = parts.findLast(({ kind, id }: { kind: string; id: string | null }) => kind === 'tool' && id !== null)
      const { body } = await ina.ask('GET', `/conversations/${talk.conversation}/tools/${tool.id}`)
      return body.data?.rows ? asPeopleSay({ values: valuesOf(body.data.rows, label !== undefined), says: body.data.notes ?? [] }, body.data.facts ?? []) : { no: JSON.stringify(body).slice(0, 500) }
    },
    async close() { await t.drop(); await world.stop() },
  }
}

export async function openPlaces(world: MeasuredWorld, questions: readonly PlaceQuestion[]): Promise<Place[]> {
  return [ask(world), await cowork(world), await otherTool(world), await api(world, questions), await slack(world), await runtime()]
}
