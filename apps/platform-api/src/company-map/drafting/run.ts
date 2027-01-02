/**
 * DRF-1 (#2446): one draft of the company map, from the catalogues of its sources to drafts that a person decides on (docs/cloud/company-map-drafts.md).
 *
 * 1. Programs look into each source: tables, keys, links that hold, and what belongs in no map (`lookInside`). Where two tables of one source hold the same things, a person is asked.
 * 2. Programs compare the sources (`proposeThings`).
 * 3. With a model, an agent goes through what was found and writes it in groups, with its tools (agent.ts). Without one, or when its money is spent, the programs write the rest.
 * 4. What nobody could find out is written down. While a question is open the run waits; an answer brings it back to 2.
 *
 * Everything that took a question to a source or to the model is kept in `company_draft_work` until the end, so whoever goes on after a stop asks only for what is missing. What a step writes is
 * in one transaction with the note that it is done, and only the worker that holds the run writes: nothing stands twice, and nothing half.
 *
 * Each source is asked in the name of the person who started the run, the one way that every question goes (across/source.ts). What they may do is read again before each step.
 */
import { proposeThings, type Proposals } from '@nexgile/agent-ontology/across'
import { type Decisions, type Double, type DraftSource, type Inside, linksInstead, lookInside, noDecisions, objectsIn, type Outcome, type Part, partsOfRef, Pool, type Ref, refOf, type Selection, without } from '@nexgile/agent-ontology/drafting'
import type { Standing } from '@nexgile/agent-ontology/entry'
import { type DraftProgress, linkName, placeOf } from '@nexgile/agent-ontology/from-sql'
import { type OrgTx, throughOutage } from '@nexgile/db'
import { type CompanyMapDraftLeftOut, type CompanyMapDraftPoint, type CompanyMapDraftStep, type CompanyMapDraftWhy, MAP_DRAFT_LIMITS as L, MAP_DRAFT_UNKNOWN } from '@nexgile/platform-client'
import { askerOf, type Viewer } from '../access.ts'
import { namesOf, viewerNow } from '../across/propose.ts'
import { type PersonSource, sourceOfPerson } from '../across/source.ts'
import { type CompanyFind, mapSeenBy, putFinds } from '../drafts.ts'
import { memberNamed } from '../people.ts'
import { sourceByKey } from '../sources/store.ts'
import { waysTo } from '../sources/ways.ts'
import { lockMap } from '../store.ts'
import { unsaidClocks } from '../unsaid-clocks.ts'
import { type DraftEnv, enqueueDraft } from './env.ts'
import type { DraftNumbers } from './numbers/numbers.ts'
import { viewsThatCount } from './numbers/places.ts'
import type { DraftPapers } from './papers.ts'
import * as store from './store.ts'

/** The agent and the reader of documents (DRF-3), when a run has them, and whoever looks for numbers (DRF-2). */
export interface Helpers {
  numbers: (work: DraftWork) => DraftNumbers
  agent: ((work: DraftWork) => Promise<'again' | 'over'>) | null
  papers: DraftPapers | null
}
/** The agent, as the map names it beside what it wrote. */
export const DRAFTER = 'agent'
/** What stands in the record of questions of each source. */
export const DRAFT_TITLE = 'The agent drafts the company map'
/** Questions of one source side by side: a person may have three on their way, and has others to ask. */
const AT_ONCE = 2
/** The comparison of the sources asks nothing new after this time. */
const ACROSS_MS = 4 * 60_000
/** An answer that nobody gives is "I do not know" after this time. */
export const ANSWER_MS = 14 * 86_400_000
const OUTAGE_MS = 60_000
/** Tables of one source that are written in one go, without a model. */
const IN_A_GROUP = 40
const rowOf = (part: Part) => ({ part: part.id, title: [...part.title].slice(0, 200).join(''), place: part.place })
/** So long a worker has a run after it was last seen. */
export const HELD_MS = 60_000

/** The run ends, or its agent does, and the page says why. */
export class NoDraft extends Error {
  constructor(readonly why: CompanyMapDraftWhy, readonly source: string | null = null) { super(`The draft of the company map ends: ${why}`) }
}
/** Another worker has the run, or somebody stopped it. */
export class Lost extends Error { override name = 'Lost' }

export interface AgentTalk {
  /** The agent asked for something that is not done yet: nobody says something between. */
  isOpen: boolean
  /** Keeps what somebody tells it, and gives what to do when that is written. */
  tell(tx: OrgTx, text: string): Promise<() => void>
}
export interface AgentState {
  rounds: number
  /** `finished`: it said so itself. `ended`: it may not go on. */
  state: 'works' | 'finished' | 'ended'
  /** Why it may not go on. */
  why?: CompanyMapDraftWhy
  /** Tables with its words. */
  named: number
  /** Questions that it asked a person. */
  asked: number
  /** Answers in a row with which nothing could be done. */
  odd: number
}
interface Comparison { without: Ref[]; proposals: Proposals }
type StepOf<D extends CompanyMapDraftStep['do']> = Extract<CompanyMapDraftStep, { do: D }>

export class DraftWork {
  readonly steps: CompanyMapDraftStep[]
  decisions: Decisions = noDecisions()
  agent: AgentState = { rounds: 0, state: 'works', named: 0, asked: 0, odd: 0 }
  pool!: Pool
  questions: store.QuestionRow[] = []
  sources: Array<DraftSource & Pick<PersonSource, 'ownRows' | 'connectionId' | 'counts'>> = []
  readonly signal: AbortSignal
  /** What the questions to the model that are on their way cost at most. */
  onTheWay = 0
  private readonly stop = new AbortController()
  private readonly insides = new Map<string, Inside>()
  private known: Record<string, string[]> = {}
  private comparison: Comparison | null = null
  private since = performance.now()
  private asked = 0
  private readonly beat: NodeJS.Timeout

  constructor(readonly env: DraftEnv, readonly orgId: string, readonly run: store.DraftRun, readonly userId: string, readonly holder: string, outside: AbortSignal) {
    this.steps = run.steps.map((step) => ({ ...step }))
    this.signal = AbortSignal.any([outside, this.stop.signal])
    this.beat = setInterval(() => void this.tellAlive(), env.seenMs ?? 10_000)
  }
  close(): void { clearInterval(this.beat) }
  get isLost(): boolean { return this.stop.signal.reason instanceof Lost }
  /** The source that gave no answer last, and whether that is for today. */
  awayOf: { source: string; why: 'source' | 'day' } | null = null

  // ── what it holds ──────────────────────────────────────────────────────────

  /** Questions to a source that went another way than through `sources`. */
  counts(questions: number): void { this.asked += questions }
  /** What was worked and asked since the last time. */
  private counted(): { ms: number; sources: number } {
    const now = performance.now()
    const counted = { ms: Math.round(now - this.since), sources: this.asked }
    this.since = now
    this.asked = 0
    return counted
  }
  private async tellAlive(): Promise<void> {
    const until = new Date(this.env.now() + (this.env.heldMs ?? HELD_MS))
    try {
      const counted = this.counted()
      if (!(await this.env.db.withOrg(this.orgId, (tx) => store.goesOn(tx, this.run.id, this.holder, until, counted, this.steps), { name: 'company_map.draft_seen' }))) this.stop.abort(new Lost())
    } catch { /* the database of the platform is away for a moment: the work goes on */ }
  }
  /** The source of this run with this connection, by its key. */
  keyOf(connectionId: string | null): string | null { return this.sources.find((source) => source.connectionId === connectionId)?.connection ?? null }
  /** A step that is done: what it wrote, and that it is done. Nothing of it is there when another worker has the run. */
  async save<T>(name: string, write: (tx: OrgTx) => Promise<T>, counted: Partial<store.Counted> | (() => Partial<store.Counted>) = {}): Promise<T> {
    this.signal.throwIfAborted()
    const own = this.counted()
    return throughOutage(() => this.env.db.withOrg(this.orgId, async (tx) => {
      if (!(await store.isHeldBy(tx, this.run.id, this.holder))) { this.stop.abort(new Lost()); throw new Lost() }
      const written = await write(tx)
      await store.change(tx, this.run.id, { steps: this.steps, counted: { ...own, ...(typeof counted === 'function' ? counted() : counted) } })
      return written
    }, { name: `company_map.draft_${name}` }), { forMs: OUTAGE_MS })
  }
  read<T>(name: string, run: (tx: OrgTx) => Promise<T>): Promise<T> {
    this.signal.throwIfAborted()
    return throughOutage(() => this.env.db.withOrg(this.orgId, run, { name: `company_map.draft_${name}` }), { forMs: OUTAGE_MS })
  }

  /** What the person may do now. Ends the run when they may not write the map, ask databases, or ask one of its sources any more. */
  async rights(tx: OrgTx): Promise<Viewer> {
    let viewer: Viewer
    try { viewer = await viewerNow(this.env, tx, { orgId: this.orgId, userId: this.userId }) } catch { throw new NoDraft(this.env.isOn(this.orgId) && this.env.mapIsOn(this.orgId) ? 'no_right' : 'off') }
    for (const { key } of this.run.sources) if (!(await sourceByKey(tx, key, askerOf(viewer)))) throw new NoDraft('no_right')
    return viewer
  }

  step<D extends CompanyMapDraftStep['do']>(what: D, numbers: Omit<StepOf<D>, 'do'>): void {
    const at = this.steps.findIndex((step) => step.do === what)
    const step = { do: what, ...numbers } as unknown as CompanyMapDraftStep
    if (at === -1) this.steps.push(step); else this.steps[at] = step
  }

  // ── the way ────────────────────────────────────────────────────────────────

  async go({ agent, papers, numbers: numbersOf }: Helpers): Promise<'asking' | 'done'> {
    await this.open()
    await papers?.read()
    const numbers = numbersOf(this)
    if (this.sources.length > 0) {
      await this.draftSources(agent, papers)
      await numbers.propose()
    }
    // while nobody has said which one of two tables or numbers counts, the thing or the number is not there, and a sentence about it would become a word beside it
    this.withoutEntry = (await papers?.place({ isLast: this.waiting.size === 0 && !numbers.isAsking, belongs: numbers.belongs })) ?? 0
    return this.end()
  }
  /** Sentences of documents about tables that the map does not have. */
  private withoutEntry = 0
  /** What was kept of this part when the worker took the run. */
  kept(part: string): unknown { return this.works.get(part) }

  private async draftSources(agent: Helpers['agent'], papers: Helpers['papers']): Promise<void> {
    await this.lookInside()
    await this.askAboutDoubles(papers)
    for (;;) {
      await this.takeAnswers()
      await this.compare()
      if (!agent || this.agent.state !== 'works') break
      // after each step of the agent the answers of people are looked at again
      if ((await agent(this)) === 'over') break
    }
    await this.writeTheRest()
  }

  private async open(): Promise<void> {
    const { env, orgId, userId, run } = this
    const found = await this.read('open', async (tx) => {
      const viewer = await this.rights(tx)
      const asker = askerOf(viewer)
      const sources: { key: string; name: string; about: string; connectionId: string }[] = []
      for (const { key, connectionId } of run.sources) {
        const way = await waysTo({ isDataOn: env.isOn, now: env.now }, tx, key, asker)
        const row = await sourceByKey(tx, key, asker)
        if (!way || !row) throw new NoDraft('no_right')
        const ways = way.ways.flatMap((one) => (one.kind === 'cowork' && one.connectionId !== null ? [one.connectionId] : []))
        // the one with which it began, as long as it is there: both ask the same database
        sources.push({ key, name: way.source.name, about: row.about, connectionId: ways.find((one) => one === connectionId) ?? ways[0] ?? connectionId })
      }
      const [works, questions] = [await store.worksOf<unknown>(tx, run.id, ''), await store.questionsOf(tx, run.id)]
      return { manages: asker.manages, sources, works: new Map(works.filter(({ part }) => !part.startsWith(store.TALK)).map(({ part, data }) => [part, data])), questions, map: await mapSeenBy(tx, viewer) }
    })
    this.questions = found.questions
    this.decisions = (found.works.get('decisions') as Decisions | undefined) ?? this.decisions
    this.agent = (found.works.get('agent') as AgentState | undefined) ?? this.agent
    this.comparison = (found.works.get('comparison') as Comparison | undefined) ?? null
    this.works = found.works
    const names = namesOf(found.sources)
    const title = DRAFT_TITLE
    for (const { key, about, connectionId } of found.sources) {
      const source: PersonSource = await sourceOfPerson(env, { orgId, userId, manages: found.manages, isProgram: true }, connectionId, {
        title, signal: this.signal, onAsked: () => { this.asked++ }, onRefused: (why, isAway) => { if (why === 'day' || isAway) this.awayOf = { source: key, why: why === 'day' ? 'day' : 'source' }; if (why === 'day') this.stop.abort(new NoDraft('day', key)) },
      })
      this.sources.push({ ...source, name: names.get(key)!, connection: key, ...(about && { about }) })
      this.sources.at(-1)!.counting = await viewsThatCount(this.sources.at(-1)!)
    }
    const tables = this.sources.flatMap((source) => source.tables)
    const partly = this.sources.reduce((sum, { ownRows }) => sum + ownRows, 0)
    if (tables.length + this.sources.length > 0) this.step('read', { isDone: true, sources: this.sources.length, tables: tables.length, columns: tables.reduce((sum, { columns }) => sum + columns.length, 0), ...(partly > 0 && { partly }) })
    const known = this.works.get('known') as Record<string, string[]> | undefined
    this.known = known ?? Object.fromEntries(this.sources.map(({ connection, tables: all }) => [connection, [...objectsIn(found.map, connection, all).keys()]]))
    this.map = found.map
    if (known) return
    await this.save('begin', async (tx) => {
      await store.putWork(tx, run.id, 'known', this.known)
      // what an agent or a person left out before stays out, as long as nobody brings it in
      const before = await store.leftOutBefore(tx, run.sources.map(({ key }) => key), run.id)
      for (const { source, table, why, instead, said } of before) {
        if (!this.sources.some(({ connection, tables: all }) => connection === source && all.some((one) => placeOf(one) === table)) || this.known[source]?.includes(table)) continue
        this.decisions.out[refOf(source, table)] = { why: why === 'agent' ? 'agent' : 'same_as', ...(instead !== null && { instead }), ...(said !== null && { said }) }
      }
      await store.putWork(tx, run.id, 'decisions', this.decisions)
    })
  }
  private works = new Map<string, unknown>()
  private map!: Awaited<ReturnType<typeof mapSeenBy>>

  /** One source, with what was found there before. */
  private async inside(source: DraftSource, tried: (links: number) => void): Promise<Inside> {
    const { connection } = source
    const compared = this.works.get(`doubles ${connection}`) as Double[] | undefined
    let isSaid = 0
    let kept = Bun.hash(JSON.stringify(this.works.get(`progress ${connection}`) ?? null))
    const inside = await lookInside(source, {
      today: this.today, known: new Set(this.known[connection]), also: new Set(this.decisions.brought.flatMap((ref) => { const one = partsOfRef(ref); return one.connection === connection ? [one.place] : [] })), atOnce: AT_ONCE, signal: this.signal,
      ...(this.works.has(`progress ${connection}`) && { progress: this.works.get(`progress ${connection}`) as DraftProgress }), ...(compared && { compared }),
      save: async (progress) => {
        // what was there before is no step forward: a source that stays away would be tried for ever
        const text = Bun.hash(JSON.stringify(progress))
        if (text === kept) return
        kept = text
        await this.save('progress', (tx) => store.putWork(tx, this.run.id, `progress ${connection}`, progress))
        this.works.set(`progress ${connection}`, progress)
      },
      report: (what, done) => { if (what === 'matches') tried(isSaid = Math.max(isSaid, done)) },
    })
    if (!compared) {
      this.works.set(`doubles ${connection}`, inside.compared)
      await this.save('doubles', (tx) => store.putWork(tx, this.run.id, `doubles ${connection}`, inside.compared))
    }
    return inside
  }
  get today(): string { return new Date(this.run.createdAt).toISOString().slice(0, 10) }

  private async lookInside(): Promise<void> {
    const tried = new Map<string, number>()
    const says = () => { if (!this.steps.some((step) => step.do === 'tried' && step.isDone)) this.step('tried', { isDone: false, links: [...tried.values()].reduce((sum, n) => sum + n, 0), hold: 0, dropped: 0 }) }
    if (!this.steps.some((step) => step.do === 'found')) this.step('found', { isDone: false, things: 0, several: 0 })
    const results = await Promise.allSettled(this.sources.map(async (source) => { this.insides.set(source.connection, await this.inside(source, (links) => { tried.set(source.connection, links); says() })) }))
    for (const result of results) if (result.status === 'rejected') throw result.reason
    // in the order of the sources, whichever answered first, so that the same draft reads the same each time
    const found = new Map(this.insides)
    this.insides.clear()
    for (const { connection } of this.sources) this.insides.set(connection, found.get(connection)!)
    this.signal.throwIfAborted()
  }

  private async askAboutDoubles(papers: Helpers['papers']): Promise<void> {
    const doubles = [...this.insides].flatMap(([connection, { doubles: open }]) => open.map((double) => ({ connection, double })))
    const isAsked = (source: string, first: string, other: string) => this.questions.some(({ question }) => question.source === source && question.first === first && question.other === other)
    const news = (await Promise.all(doubles.map(async ({ connection, double: { first, other, leads } }) => {
      const [one, two] = [placeOf(first), placeOf(other)]
      if (isAsked(connection, one, two) || refOf(connection, one) in this.decisions.out || refOf(connection, two) in this.decisions.out) return []
      const name = this.sources.find((source) => source.connection === connection)!.name
      const question: store.AskedQuestion = {
        text: `${name} has two tables of the same things, ${first.name} and ${other.name}. Which one counts?`, because: '', options: [{ id: '1', text: first.schema === other.schema ? first.name : one }, { id: '2', text: first.schema === other.schema ? other.name : two }],
        source: connection, first: one, other: two, reasons: leads, ...(papers && { papers: await papers.quotesAbout([one, two, first.name, other.name]) }),
      }
      return [{ id: Bun.randomUUIDv7(), asks: 'which_table' as const, question, at: new Date(this.env.now()) }]
    }))).flat()
    if (news.length === 0) return
    this.questions = await this.save('ask', async (tx) => {
      for (const one of news.slice(0, L.questions - this.questions.length)) await store.putQuestion(tx, this.run.id, one)
      return store.questionsOf(tx, this.run.id)
    })
  }

  /** Somebody has answered, and nobody has read it yet. */
  async hasAnswers(): Promise<boolean> {
    return (await this.read('answers', (tx) => store.questionsOf(tx, this.run.id))).some(({ isUsed, answer }) => !isUsed && answer !== null)
  }
  /** What people have said since the last look. An answer of nobody is "I do not know" after two weeks. */
  private async takeAnswers(): Promise<void> {
    if (this.agent.state === 'works' && this.talk?.isOpen) return
    const questions = await this.read('answers', (tx) => store.questionsOf(tx, this.run.id))
    this.questions = questions
    const late = (question: store.QuestionRow) => question.answer === null && question.askedAt.getTime() < this.env.now() - ANSWER_MS
    const news = questions.filter((question) => !question.isUsed && (question.answer !== null || late(question)))
    if (news.length === 0) return
    const told: string[] = []
    for (const { asks, question, answer } of news) {
      const said = answer ?? MAP_DRAFT_UNKNOWN
      if (asks === 'which_table') {
        const [first, other] = [question.first!, question.other!]
        const [counts, not] = said === '2' ? [other, first] : [first, other]
        this.decisions.out[refOf(question.source!, not)] = { why: 'same_as', instead: counts }
        const inside = this.insides.get(question.source!)!
        const moved = await linksInstead(this.sources.find(({ connection }) => connection === question.source)!, inside.drafts, not, counts)
        this.signal.throwIfAborted()
        const own = (this.decisions.inside[question.source!] ??= [])
        own.push(...moved.filter((link) => !own.some((one) => linkName(one) === linkName(link))))
        told.push(said === MAP_DRAFT_UNKNOWN
          ? `Nobody knows which one of ${first} and ${other} in ${question.source} counts. ${first} looks better, so write it now with write_tables, and ${other} stays out.`
          : `A person said that in ${question.source} the table ${counts} counts. Write it now with write_tables, and ${not} stays out.`)
      } else if (asks === 'agent') told.push(said === MAP_DRAFT_UNKNOWN ? `To your question "${question.text}" a person said that they do not know. Write with note what stays open.` : `To your question "${question.text}" a person answered: "${question.options.find(({ id }) => id === said)?.text ?? said}".`)
    }
    // somebody has to write what was waiting
    if (this.agent.state === 'finished' && told.length > 0) this.agent.state = 'works'
    await this.save('answered', async (tx) => {
      await store.answersAreUsed(tx, this.run.id, news.map(({ id }) => id))
      await store.putWork(tx, this.run.id, 'decisions', this.decisions)
      await store.putWork(tx, this.run.id, 'agent', this.agent)
      return this.talk !== null && this.agent.state === 'works' && told.length > 0 ? this.talk.tell(tx, told.join('\n')) : null
    }).then((isTold) => isTold?.())
    for (const one of news) one.isUsed = true
  }
  /** What the agent and its tools say to each other. Null: no model works here. */
  talk: AgentTalk | null = null

  /** Both tables of a question that is open. */
  private get waiting(): Set<Ref> {
    return new Set(this.questions.filter((one) => one.asks === 'which_table' && !one.isUsed).flatMap(({ question }) => [refOf(question.source!, question.first!), refOf(question.source!, question.other!)]))
  }
  /** The comparison of the sources with each other. As long as nobody has said which one of two tables counts, the one that looks better is taken. */
  private async compare(): Promise<void> {
    const waiting = this.questions.filter((one) => one.asks === 'which_table' && !one.isUsed).map(({ question }) => refOf(question.source!, question.other!))
    const out = [...new Set([...waiting, ...Object.entries(this.decisions.out).filter(([, { why }]) => why === 'same_as').map(([ref]) => ref), ...[...this.insides].flatMap(([connection, { leftOut }]) => leftOut.filter(({ why }) => why === 'same_as').map(({ table }) => refOf(connection, table)))])].sort()
    if (this.comparison && Bun.deepEquals(this.comparison.without, out)) {
      if (!(this.pool as Pool | undefined) || this.pool.waits.size !== this.waiting.size) this.newPool()
      return
    }
    const gone = new Set(out)
    const own = this.sources.map((source) => without(source, this.insides.get(source.connection)!, new Set([...gone].flatMap((ref) => { const one = partsOfRef(ref); return one.connection === source.connection ? [one.place] : [] }))))
    const proposals = own.length < 2 ? { things: [], links: [], not: [], notLooked: [], unheard: [], tried: { tables: 0, looked: 0, pairs: 0, links: 0, questions: 0, milliseconds: 0, inTime: true } } : await proposeThings(own, { today: this.today, atOnce: AT_ONCE, time: ACROSS_MS })
    this.signal.throwIfAborted()
    this.comparison = { without: out, proposals }
    this.newPool()
    this.count()
    await this.save('compared', (tx) => store.putWork(tx, this.run.id, 'comparison', this.comparison))
  }
  private newPool(): void { this.pool = new Pool(this.sources, this.insides, this.comparison!.proposals, this.decisions, this.waiting, this.map, this.run.about.language) }
  /** For the agent, which takes in tables that were left out. */
  async bringIn(connection: string): Promise<Pool> {
    const source = this.sources.find((one) => one.connection === connection)!
    this.insides.set(connection, await this.inside(source, () => undefined))
    this.newPool()
    return this.pool
  }

  /** The numbers of the steps, out of what is there. */
  count(): void {
    const { pool, decisions } = this
    const out = new Set(pool.leftOut.map(({ connection, table }) => refOf(connection, table)))
    const tables = [...this.insides].flatMap(([connection, { drafts }]) => drafts.tables.map((table) => refOf(connection, placeOf(table)))).filter((ref) => !out.has(ref) && !(this.waiting.has(ref) && !pool.thingWith(ref) && this.questions.some(({ question, isUsed }) => !isUsed && question.source && refOf(question.source, question.other!) === ref)))
    const things = pool.things
    // a comparison that was kept before there was this list has none
    const unheard = (this.comparison!.proposals as Partial<Proposals>).unheard?.length ?? 0
    this.step('found', { isDone: true, things: tables.length - things.reduce((sum, { parts }) => sum + parts.length - 1, 0), several: things.length, ...(unheard > 0 && { unheard }) })
    const drafts = [...this.insides.values()].map((inside) => inside.drafts)
    const hold = drafts.reduce((sum, { links }) => sum + links.length, 0) + this.comparison!.proposals.links.length + Object.values(decisions.inside).reduce((sum, links) => sum + links.length, 0) + decisions.across.length
    const dropped = drafts.reduce((sum, one) => sum + one.dropped.length, 0) + Math.max(0, this.comparison!.proposals.tried.links - this.comparison!.proposals.links.length) + Math.max(0, decisions.tried - Object.values(decisions.inside).flat().length - decisions.across.length)
    this.step('tried', { isDone: true, links: hold + dropped, hold, dropped })
  }

  // ── what it writes ─────────────────────────────────────────────────────────

  /** Puts drafts into the map, in the transaction of a step. */
  async put(tx: OrgTx, selection: Selection): Promise<Outcome> {
    const { env, run } = this
    const viewer = await this.rights(tx)
    await lockMap(tx)
    this.map = await mapSeenBy(tx, viewer)
    this.pool.knows(this.map)
    const at = new Date(env.now())
    const { finds, opened } = this.pool.finds(selection, at.toISOString())
    if (finds.length === 0) return { tables: 0, links: 0, things: 0 }
    const act = { audit: { type: 'system' as const, id: null }, meta: { requestId: null, ip: null, userAgent: null } }
    const standing = await this.standing(tx)
    const { placed, news } = await putFinds(env, tx, act, viewer, { from: DRAFTER, finds: finds.map(({ find }) => find as CompanyFind), standing, writer: null })
    // these say all of a table that the map has: a draft gets it at once, and beside a table that somebody has approved it waits for them
    if (opened.length > 0) await putFinds(env, tx, act, viewer, { from: DRAFTER, finds: opened as CompanyFind[], writer: null, named: true })
    const written = finds.flatMap(({ part }, index) => { const key = placed[index]; return key && news.has(key) ? [{ kind: key.slice(0, key.indexOf('/')) as store.WrittenEntry['kind'], id: key.slice(key.indexOf('/') + 1), ...rowOf(part) }] : [] })
    await store.putEntries(tx, run.id, written, at)
    this.map = await mapSeenBy(tx, viewer)
    this.pool.knows(this.map)
    const of = (kind: string) => written.filter((one) => one.kind === kind).length
    return { tables: of('object'), links: of('link'), things: of('thing') }
  }

  /** Who is responsible for what it writes, and from when on that holds. Whoever was responsible may have left since the start: then it is the person in whose name the sources are asked. */
  async standing(tx: OrgTx): Promise<Standing> {
    const { standing: { owner, valid }, timeZone } = this.run.about
    return { owner: owner.startsWith('person:') && !(await memberNamed(tx, owner)) ? `person:${this.userId}` : owner, valid, ...(timeZone !== undefined && { time_zone: timeZone }) }
  }

  /** Tables are written before anybody says what the things are called, or that two of them are no thing together. */
  private async regroup(tx: OrgTx): Promise<void> {
    const entries = await store.entriesOfRun(tx, this.run.id)
    const now = this.pool.partsNow(entries.map(({ kind, id }) => `${kind}/${id}`))
    await store.regroup(tx, this.run.id, entries.flatMap((entry) => { const part = now.get(`${entry.kind}/${entry.id}`); return part && (part.id !== entry.part || rowOf(part).title !== entry.title) ? [{ ...entry, ...rowOf(part) }] : [] }))
  }

  /** What no agent wrote and nobody left out, in the order in which a person decides: first what several sources know. */
  private async writeTheRest(): Promise<void> {
    const { pool, decisions, run: { about } } = this
    // the agent went through everything and wrote what belongs to the areas that somebody named
    const isChosen = about.areas.length > 0 && this.agent.state === 'finished'
    const isCutShort = about.areas.length > 0 && this.run.model !== null && this.agent.state === 'ended'
    if (!isChosen && !isCutShort) {
      const [area] = about.areas.length === 1 ? about.areas : []
      if (area !== undefined) for (const ref of pool.free) decisions.areas[ref] ??= area
      for (const thing of pool.openThings) await this.save('write', (tx) => this.put(tx, { tables: [], things: [pool.leadOf(thing)] }))
      for (const connection of this.insides.keys()) {
        for (;;) {
          const tables = pool.free.filter((ref) => partsOfRef(ref).connection === connection).slice(0, IN_A_GROUP)
          if (tables.length === 0 || (await this.save('write', (tx) => this.put(tx, { tables }))).tables === 0) break
        }
      }
    }
    // what several sources know and the map has all tables of, and links whose other end came later
    await this.save('write', (tx) => this.put(tx, { tables: [], things: pool.openThings.filter(({ parts }) => parts.every((part) => pool.stateOf(pool.refIn(part)) === 'in_map')).map(pool.leadOf) }))
  }

  private leftOut(): CompanyMapDraftLeftOut[] {
    const isChosen = this.run.about.areas.length > 0 && this.agent.state === 'finished'
    const all = this.pool.leftOut.map(({ connection, table, why, instead = null, said = null }): CompanyMapDraftLeftOut => ({ source: connection, table, why, instead, said }))
    const areas = isChosen ? this.pool.free.map((ref): CompanyMapDraftLeftOut => ({ source: partsOfRef(ref).connection, table: partsOfRef(ref).place, why: 'area', instead: null, said: null })) : []
    return [...all, ...areas].slice(0, L.leftOut)
  }
  private openPoints(): CompanyMapDraftPoint[] {
    // which of two tables counts is decided by now, so what the model wondered about the other one is over
    const decided = Object.entries(this.decisions.out).filter(([, { why }]) => why === 'same_as').map(([ref]) => partsOfRef(ref).place)
    const points: CompanyMapDraftPoint[] = this.decisions.notes.filter(({ text, of }) => !decided.some((place) => place === of || text.includes(place.slice(place.lastIndexOf('.') + 1)))).map(({ text, source, of }) => ({ why: 'said', source, of, count: null, said: text }))
    // which tables a document names is for who may open it, so only their number is said
    if (this.withoutEntry > 0) points.push({ why: 'no_entry', source: null, of: null, count: this.withoutEntry, said: null })
    if (this.run.about.morePapers) points.push({ why: 'later', source: null, of: null, count: this.run.about.morePapers, said: null })
    const isLate = this.agent.state === 'ended' && this.run.about.areas.length > 0
    // what the draft found in such a table it found in a part of it
    for (const [source, { drafts }] of this.insides) {
      const inMap = drafts.tables.filter((table) => this.pool.stateOf(refOf(source, placeOf(table))) === 'in_map')
      const columns = (is: (masked: string) => boolean): string[] => inMap.flatMap((table) => table.columns.flatMap(({ name, masked }) => (masked !== undefined && is(masked) ? [`${placeOf(table)}.${name}`] : [])))
      const all = { some_rows: inMap.flatMap((table) => (table.someRowsOnly ? [placeOf(table)] : [])), masked: columns((masked) => masked !== 'maybe'), maybe_masked: columns((masked) => masked === 'maybe') }
      for (const why of ['some_rows', 'masked', 'maybe_masked'] as const) points.push(...(all[why].length > 3 ? [{ why, source, of: null, count: all[why].length, said: null }] : all[why].map((of) => ({ why, source, of, count: null, said: null }))))
    }
    for (const [connection, { drafts, later }] of this.insides) {
      const isHere = (table: { schema: string; name: string }) => ['in_map', 'free'].includes(this.pool.stateOf(refOf(connection, placeOf(table))))
      // one that an answer of a person decides is no open point
      for (const { question: { table, place }, links } of this.pool.doubts(connection)) if (links.length > 1 && isHere(table) && !links.every(({ to }) => this.waiting.has(refOf(connection, placeOf(to))))) points.push({ why: 'two_targets', source: connection, of: place, count: null, said: null })
      for (const { code, table, place } of drafts.questions) if (code === 'not_unique' && isHere(table)) points.push({ why: 'not_unique', source: connection, of: place, count: null, said: null })
      for (const table of drafts.tables) if (this.pool.stateOf(refOf(connection, placeOf(table))) === 'in_map' && !this.known[connection]?.includes(placeOf(table)) && drafts.keys.get(JSON.stringify([table.schema, table.name])) === null) points.push({ why: 'no_key', source: connection, of: placeOf(table), count: null, said: null })
      const more = later.length + (isLate ? this.pool.free.filter((ref) => partsOfRef(ref).connection === connection).length : 0)
      if (more > 0) points.push({ why: 'later', source: connection, of: null, count: more, said: null })
      if (drafts.notCompared > 0) points.push({ why: 'no_answer', source: connection, of: null, count: drafts.notCompared, said: null })
    }
    return points.slice(0, L.openPoints)
  }

  /** PRV-8: of each source the tables in this draft that have times without a time zone, while nobody has said by which clock the source writes them. They come first: with one answer all of them are right. */
  private async unsaidClocks(): Promise<CompanyMapDraftPoint[]> {
    const tables = [...this.insides].flatMap(([source, { drafts }]) => drafts.tables.flatMap((table) => (this.pool.stateOf(refOf(source, placeOf(table))) === 'in_map' ? [{ source, table: placeOf(table) }] : [])))
    const found = Map.groupBy(await this.read('clocks', (tx) => unsaidClocks(tx, tables)), ({ source }) => source)
    return [...found].map(([source, all]) => ({ why: 'clock_unsaid', source, of: null, count: all.length, said: null }))
  }

  private async end(): Promise<'asking' | 'done'> {
    const hasSources = this.sources.length > 0
    if (hasSources) this.count()
    const [leftOut, openPoints] = [hasSources ? this.leftOut() : [], [...(hasSources ? await this.unsaidClocks() : []), ...this.openPoints()].slice(0, L.openPoints)]
    this.step('rest', { isDone: true, points: openPoints.length })
    return this.save('end', async (tx) => {
      if (hasSources) await this.regroup(tx)
      // somebody may have answered since
      const questions = await store.questionsOf(tx, this.run.id)
      const at = new Date(this.env.now())
      await store.change(tx, this.run.id, { leftOut, openPoints, steps: this.steps })
      const late = questions.find((one) => one.answer !== null && !one.isUsed)
      if (late) { await store.waits(tx, this.run.id, at); await enqueueDraft(this.env, tx, this.run.id, `late:${late.id}`); return 'asking' }
      if (questions.some((one) => one.answer === null && !one.isUsed)) { await store.asks(tx, this.run.id); return 'asking' }
      await store.ends(tx, this.run.id, { state: 'done', why: null }, at)
      return 'done'
    })
  }
}
