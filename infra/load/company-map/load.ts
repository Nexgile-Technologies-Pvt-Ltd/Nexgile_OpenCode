/**
 * Who asks in the walk over the company map (PRV-4, #2479): the people on the Ask page, each with their own rights, programs with a token, the agent of a chat, kept answers that the clock asks
 * again all in the same minute, and drafts of the map that are worked on. What each of them should get was asked before, when nothing else went on, and was held against the truth of the company.
 */
import { ASKERS, answersOf, needsNumbers, readQuestions, type Question } from '../../dev/company/questions.ts'
import type { Row } from '../../dev/company/answers.ts'
import { type Expected, kindOf, resultOf } from '../../../scripts/company-map/count.ts'
import { readOneSource, readOverTheMap } from '../../../scripts/company-map/world.ts'
import { together } from '../cowork/world.ts'
import { Asks, type Came } from './ask.ts'
import type { Asker, MapWorld, Sees } from './world.ts'

export type By = 'page' | 'program' | 'chat'
export interface Asked extends Came {
  by: By
  sees: Sees
  /** The id of the question in the list, or the number of the map. */
  what: string
  /** Of how many sources. */
  sources: number
}
/** What somebody gets who asks this when nothing is broken: the answer as a text to compare, or null when it is closed for them. */
type Known = ReadonlyMap<string, string | null>
const keyOf = ({ by, sees, what }: Pick<Asked, 'by' | 'sees' | 'what'>): string => `${by} ${sees} ${what}`

/** Each person asks again after so long, from the first number to the second one. */
const THINKS_MS = [8_000, 32_000] as const
const PROGRAM_EVERY_MS = 15_000
const CHAT_EVERY_MS = 20_000
/** What a program asks a number for. */
const queryOf = ({ hasDays }: { hasDays: boolean }): string => (hasDays ? '?from=2026-01-01&to=2026-12-31' : '')

/** The same numbers in each run (mulberry32). */
export function numbersFrom(seed: number): () => number {
  let at = seed
  return () => {
    at = (at + 0x6d2b79f5) | 0
    let t = Math.imul(at ^ (at >>> 15), 1 | at)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export class Load {
  readonly asked: Asked[] = []
  /** Somebody who may not have it got something else than a refusal. */
  readonly leaks: string[] = []
  /** By the time at which all kept answers fell due. */
  readonly hours: Date[] = []
  /** Drafts that were begun, and by whom. */
  readonly drafts: Array<{ id: string; who: Asker }> = []
  readonly asks: Asks
  /** What the clock asks. */
  schedules = 0
  private known: Known = new Map()
  private questions: Question[] = []
  /** What a program of another version says, while there was one: where a mistake was repaired since, it is another answer, and no wrong one. */
  private other: { from: number; until: number; known: Known } | null = null
  private readonly overTheMap = new Map(readOverTheMap().map(({ id, query }) => [id, query]))
  /** The one of the chat that carries the most keys from one system to another. */
  largest: { what: string; keys: number } | null = null
  private readonly over = new AbortController()
  private goesOn: Array<Promise<unknown>> = []
  private readonly throws = numbersFrom(2479)

  constructor(readonly world: MapWorld, private readonly log: (line: string) => void) {
    this.asks = new Asks(world, this.over.signal)
  }

  // ── what is right ─────────────────────────────────────────────────────────

  /** Asks each question once for each kind of person, and holds the answer against the truth. Only what is right stays in the list. `ofEach`: so many of each kind of question. */
  async learn(ofEach = Infinity): Promise<{ questions: number; left: string[] }> {
    const { company } = this.world.made
    const all = readQuestions().filter(({ id }) => this.overTheMap.has(id))
    const some = (['one', 'two', 'three'] as const).flatMap((kind) => all.filter((question) => kindOf(question) === kind).slice(0, ofEach))
    const known = new Map<string, string | null>()
    const left: string[] = []
    const askers = ASKERS.map((mail) => this.world.people.find((one) => one.mail === mail)!)
    const right = new Map(ASKERS.map((mail) => [mail, [answersOf(company, some, mail), answersOf(company, some, mail, 'number')] as const]))
    await together(some.flatMap((question) => askers.map((who) => ({ question, who }))), 6, async ({ question, who }) => {
      const should = expected(right.get(who.sees)!, question)
      if (!should) return
      const came = await this.asks.page(who.person, question.question)
      if (came.ms > 15_000) this.log(`${question.id} takes ${Math.round(came.ms / 1_000)} s for ${who.sees}`)
      const out = came.end === 'answer' ? { result: 'card', card: { ...(JSON.parse(came.is!) as object), check: { state: 'none' } } } : came.end === 'closed' ? { result: 'none', card: null } : { error: came.said ?? came.end }
      const { verdict } = await resultOf({ id: question.id, person: who.mail, kind: kindOf(question) }, out as never, should, { ofTraps: async () => new Map(), ofAll: [] })
      const key = keyOf({ by: 'page', sees: who.sees, what: question.id })
      if (verdict === 'right') known.set(key, came.is)
      else left.push(`${who.sees} ${question.id}: ${verdict}, ${(came.is ?? came.said ?? came.end).slice(0, 160)}`)
    })
    // the chat works for somebody who sees everything, and a program has its own numbers
    const whole = ASKERS[0]
    const across = new Map<string, string>()
    await together(some, 4, async (question) => {
      if (!known.get(keyOf({ by: 'page', sees: whole, what: question.id }))) return
      const came = await this.asks.chat(this.overTheMap.get(question.id)!)
      if (came.end === 'answer') known.set(keyOf({ by: 'chat', sees: whole, what: question.id }), came.is)
      else left.push(`chat ${question.id}: ${came.end} ${came.said ?? ''}`)
      if (came.across) across.set(came.across, question.id)
    })
    const [most] = await this.world.sql<Array<{ id: string; keys: number | null }>>`
      select q.id, (select max((part ->> 'keys')::int) from jsonb_array_elements(q.parts::jsonb) part) as keys from data_questions_across q
      where q.state = 'ok' and q.id::text in (select jsonb_array_elements_text(${[...across.keys()]}::jsonb)) order by 2 desc nulls last, q.id limit 1`
    this.largest = most?.keys ? { what: across.get(most.id)!, keys: most.keys } : null
    this.log(`the most keys that a question carries from one system to another: ${this.largest ? `${this.largest.keys} in ${this.largest.what}` : 'none'}`)
    for (const number of this.world.numbers) {
      const came = await this.asks.number(this.world.tokens[0]!.secret, number.id, queryOf(number))
      if (came.end === 'answer') known.set(keyOf({ by: 'program', sees: whole, what: number.id }), came.is)
      else left.push(`program ${number.id}: ${came.end} ${came.said ?? ''}`)
    }
    this.known = known
    this.questions = some
    return { questions: known.size, left }
  }

  /** Asks a program of another version, which nobody else asks yet, everything that is known. From now on its answers count too, until `otherIsGone`. */
  async learnOther(program: MapWorld['api'][number]): Promise<void> {
    const asks = new Asks({ ...this.world, api: [program] }, this.over.signal)
    const known = new Map<string, string | null>()
    await together([...this.known].filter(([, is]) => is !== null), 6, async ([key]) => {
      const [by, sees, what] = key.split(' ') as [By, Sees, string]
      const number = by === 'program' ? this.world.numbers.find(({ id }) => id === what) : undefined
      const came = number ? await asks.number(this.world.tokens[0]!.secret, number.id, queryOf(number)) : by === 'chat' ? await asks.chat(this.overTheMap.get(what)!)
        : await asks.page(this.world.people.find((one) => one.sees === sees)!.person, this.questions.find(({ id }) => id === what)!.question)
      if (came.end === 'answer' || came.end === 'closed') known.set(key, came.is)
    })
    this.other = { from: Date.now(), until: Infinity, known }
    const others = [...known].filter(([key, is]) => is !== this.known.get(key))
    this.log(`the other version knows ${known.size} of the answers, and ${others.length} of them are not the same: ${others.map(([key]) => key).join(', ').slice(0, 800) || 'none'}`)
  }
  otherIsGone(): void { if (this.other) this.other.until = Date.now() }
  private saysOther(one: Asked): boolean {
    const { other } = this
    return other !== null && one.at <= other.until && one.at + one.ms >= other.from && other.known.has(keyOf(one)) && other.known.get(keyOf(one)) === one.is
  }

  /** What is wrong with what came, or null. A sentence why there is no answer is not wrong: whether it was time for one is counted elsewhere. */
  wrong(one: Asked): string | null {
    const known = this.known.get(keyOf(one))
    if (known && this.saysOther(one)) return null
    if (one.end === 'answer') return known === undefined ? 'nobody knows it' : known === null ? 'an answer that is closed for them' : one.is === known ? null : `another answer: ${one.is!.slice(0, 200)} and not ${known.slice(0, 200)}`
    if (one.end === 'no' && !one.said?.trim()) return 'no answer and no sentence'
    if (one.end === 'closed' && known !== null) return `it says that nobody can know it: ${one.said}`
    return null
  }

  /** One question over several sources that somebody with these rights may ask, and its answer. */
  knownFor(sees: Sees): { question: string; should: string } {
    const all = this.questions.flatMap((question) => { const should = this.known.get(keyOf({ by: 'page', sees, what: question.id })); return should ? [{ question: question.question, should, sources: question.sources.length }] : [] })
    const most = all.sort((a, b) => b.sources - a.sources)[0]
    if (!most) throw new Error(`There is no question whose answer is known for ${sees}.`)
    return most
  }

  // ── what goes on ──────────────────────────────────────────────────────────

  /** Somebody asks one question on the page. `sources`: one of so many. */
  async one(who: Asker, sources?: number, id?: string): Promise<Asked> {
    const mine = this.questions.filter((question) => this.known.has(keyOf({ by: 'page', sees: who.sees, what: question.id })) && (sources === undefined || question.sources.length === sources))
    const question = mine[Math.floor(this.throws() * mine.length)]!
    const came = await this.asks.page(who.person, question.question, id)
    return this.keep({ ...came, by: 'page', sees: who.sees, what: question.id, sources: question.sources.length })
  }
  async chat(signal?: AbortSignal, what?: string): Promise<Asked | null> {
    const mine = this.questions.filter((question) => this.known.has(keyOf({ by: 'chat', sees: ASKERS[0], what: question.id })) && (what === undefined || question.id === what))
    if (mine.length === 0) return null
    const question = mine[Math.floor(this.throws() * mine.length)]!
    const came = await this.asks.chat(this.overTheMap.get(question.id)!, undefined, signal)
    // its runner went away, and nobody heard an answer
    if (signal?.aborted) return null
    return this.keep({ ...came, by: 'chat', sees: ASKERS[0], what: question.id, sources: question.sources.length })
  }
  private keep(one: Asked): Asked {
    // at the end of the walk nobody waits for it any more
    if (!(this.over.signal.aborted && one.end === 'lost')) this.asked.push(one)
    return one
  }

  start(): this {
    const { people, tokens, numbers, strangers, size } = this.world
    const again = async (firstMs: number, pause: () => number, work: () => Promise<unknown>) => {
      await this.sleeps(firstMs)
      while (!this.over.signal.aborted) {
        await work().catch((error: unknown) => { if (!this.over.signal.aborted) this.log(`the walk itself: ${String(error).slice(0, 300)}`) })
        await this.sleeps(pause())
      }
    }
    const between = ([least, most]: readonly [number, number]) => () => least + this.throws() * (most - least)
    for (const who of people) this.goesOn.push(again(this.throws() * THINKS_MS[1], between(THINKS_MS), async () => {
      // one in twenty presses twice: both get the same answer
      if (this.throws() > 0.05) return this.one(who)
      const id = Bun.randomUUIDv7()
      const question = this.questions[Math.floor(this.throws() * this.questions.length)]!
      const both = await Promise.all([1, 2].map(() => this.asks.page(who.person, question.question, id)))
      for (const came of both) if (this.known.has(keyOf({ by: 'page', sees: who.sees, what: question.id }))) this.keep({ ...came, by: 'page', sees: who.sees, what: question.id, sources: question.sources.length })
      return undefined
    }))
    const asks = numbers.filter((number) => this.known.has(keyOf({ by: 'program', sees: ASKERS[0], what: number.id })))
    if (asks.length > 0) for (const [n, { secret }] of tokens.entries()) this.goesOn.push(again(this.throws() * PROGRAM_EVERY_MS, () => PROGRAM_EVERY_MS, async () => {
      const number = asks[(n + Math.floor(this.throws() * asks.length)) % asks.length]!
      this.keep({ ...(await this.asks.number(secret, number.id, queryOf(number))), by: 'program', sees: ASKERS[0], what: number.id, sources: 1 })
    }))
    this.goesOn.push(again(5_000, () => CHAT_EVERY_MS, () => this.chat()))
    for (const [who, person, want] of [['who only reads', strangers.viewer, [403]], ['somebody of another organisation', strangers.outsider, [403, 404]], ['nobody', null, [401]]] as const) {
      this.goesOn.push(again(this.throws() * 5_000, () => 5_000, async () => {
        const question = this.questions[0]!.question
        const got = await this.asks.call(person, 'POST', '/company-map/ask', { question, id: Bun.randomUUIDv7() }).catch(() => null)
        // a program that is just away refuses nobody and answers nobody
        if (got && got.status < 500 && got.status !== 429 && !(want as readonly number[]).includes(got.status)) this.leaks.push(`${who} got ${got.status} ${got.text.slice(0, 200)}`)
      }))
    }
    for (let n = 0; n < size.drafts; n++) this.goesOn.push(again(n * 500, () => 1_000, () => this.draft(people.filter(({ sees }) => sees === ASKERS[0])[n % 5]!)))
    return this
  }

  private sleeps = (ms: number): Promise<void> => new Promise((resolve) => {
    if (this.over.signal.aborted) return resolve()
    const ends = () => { clearTimeout(timer); this.over.signal.removeEventListener('abort', ends); resolve() }
    const timer = setTimeout(ends, ms)
    this.over.signal.addEventListener('abort', ends)
  })

  // ── the clock ─────────────────────────────────────────────────────────────

  /** Kept answers of one source each, and who ordered them. */
  async orders(): Promise<void> {
    const { made, people, size, orgId } = this.world
    const { x, connections } = made.inside
    const pages: Array<{ id: string; source: keyof typeof connections }> = []
    const whole = people.find(({ sees }) => sees === ASKERS[0])!.person
    for (const { id: title, source, sql, check_sql, label } of readOneSource()) {
      const system = source.toLowerCase() as keyof typeof connections
      const [asked, checked] = [await x.ask(connections[system], sql, whole), await x.ask(connections[system], check_sql, whole)]
      if (!asked.answer || !checked.answer) throw new Error(`${title} has no answer: ${asked.message ?? checked.message}`)
      const look = { question: title, unit: 'made-up', period: null, dataUntil: null, why: null, valueColumn: null, labelColumn: label ?? null, seriesColumn: null, row: label ? 'all' : 'last', checkColumn: null, checkedHow: 'In another way', because: 'one table' }
      const { page } = await x.call(whole, 'POST', `/api/v1/orgs/${orgId}/data-pages`, { id: Bun.randomUUIDv7(), title, look, asked: asked.id, checked: checked.id }, 200)
      pages.push({ id: page.id, source: system })
    }
    const closed = { 'owner@acme.test': [], 'member@acme.test': ['support'], 'editor@acme.test': ['erp'] } as Record<Sees, string[]>
    await together(Array.from({ length: size.schedules }), 8, async (_, n) => {
      const who = people[n % people.length]!
      const mine = pages.filter(({ source }) => !closed[who.sees].includes(source))
      const page = mine[Math.floor(n / people.length + n) % mine.length]!
      await x.call(who.person, 'POST', `/api/v1/orgs/${orgId}/data-pages/${page.id}/schedules`, { id: Bun.randomUUIDv7(), when: { days: [1] }, time: '08:00', timeZone: 'Europe/Berlin', goesTo: { to: 'me' }, whenAway: 'later' }, 201)
    })
    this.schedules = size.schedules
  }

  /** Monday, 8 o'clock: all kept answers fall due in the same second, and half of the people ask at once. */
  async fullHour(): Promise<void> {
    const at = new Date()
    const rows = await this.world.sql`update data_schedules set next_at = ${at} where paused is null and next_at is not null returning id`
    this.hours.push(at)
    if (rows.length !== this.schedules) this.log(`only ${rows.length} of ${this.schedules} kept answers are still asked by the clock`)
    for (const who of this.world.people.filter((_, n) => n % 2 === 0)) this.goesOn.push(this.one(who).catch(() => undefined))
  }

  // ── drafts ────────────────────────────────────────────────────────────────

  /** One draft over all systems, by the programs alone, until it has ended. Nobody knows an answer to its questions. */
  private async draft(who: Asker): Promise<void> {
    const call = async <T>(method: string, path: string, body?: unknown): Promise<T | null> => {
      const got = await this.asks.call(who.person, method, `/company-map/draft-runs${path}`, body).catch(() => null)
      return got?.status === 200 ? (JSON.parse(got.text) as T) : null
    }
    const there = await call<{ start: { sources: Array<{ key: string }> } | null }>('GET', '')
    if (!there?.start) return this.sleeps(2_000)
    const id = Bun.randomUUIDv7()
    const body = { id, sources: there.start.sources.map(({ key }) => key), papers: [], areas: [], model: null, mostUsd: 0, language: 'en' }
    while (!(await call('POST', '', body))) { if (this.over.signal.aborted) return; await this.sleeps(2_000) }
    this.drafts.push({ id, who })
    while (!this.over.signal.aborted) {
      await this.sleeps(3_000)
      const run = await call<{ state: string; questions: Array<{ id: string; answer: unknown }> }>('GET', `/${id}`)
      if (!run) continue
      if (run.state !== 'waiting' && run.state !== 'asking') return
      for (const question of run.questions.filter(({ answer }) => answer === null)) await call('POST', `/${id}/answers`, { question: question.id, answer: 'unknown' })
    }
  }

  /** Nobody begins anything new, and what is on its way is waited for so long. */
  async stop(): Promise<void> {
    this.over.abort()
    await Promise.allSettled(this.goesOn)
  }
}

function expected([all, number]: readonly [ReturnType<typeof answersOf>, ReturnType<typeof answersOf>], question: Question): Expected | null {
  const answer = all.get(question.id)!
  if ('refused' in answer) return { closed: answer.refused }
  if ('partly' in answer) return null
  const rows = [all, number].slice(0, needsNumbers(question) ? 2 : 1).flatMap((one): Row[][] => { const own = one.get(question.id)!; return 'rows' in own ? [own.rows] : [] })
  return { rows, ranked: question.ranked === true }
}
