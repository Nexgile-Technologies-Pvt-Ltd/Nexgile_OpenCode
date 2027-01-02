/**
 * The connection with Studio while the program runs (STU-12). It asks what is new, does the orders that the settings take, and tells the
 * numbers of each day. It is never in the way of the work: nothing here is needed to start, end or stop a run, to ask for an approval, or
 * to be ready. When Studio is away, it tries again, and what it did not tell is told later.
 */
import { TOLD_REQUESTS_OF_A_DAY } from '@nexgile/agent-spec/content-rules'
import { startOf } from '@nexgile/agent-spec/cut'
import { digestOfDesigns, readOrder, STUDIO_LINK_DAY_NUMBERS, STUDIO_LINK_LIMITS as L, STUDIO_LINK_PROOF_DAYS, STUDIO_LINK_PROOFS_MOST, STUDIO_LINK_VERSION, StudioLinkArea, type StudioLinkAreaNow, StudioLinkAsk, type StudioLinkJudge, type StudioLinkAgent, type StudioLinkAgentDay, type StudioLinkAnswer, type StudioLinkAreaBudget, type StudioLinkCase, type StudioLinkCaseSet, type StudioLinkDay, type StudioLinkDayNumber, type StudioLinkNews, type StudioLinkNumber, type StudioLinkOrderKind, type StudioLinkProofDay, type StudioLinkProofs, type StudioLinkRelease, type StudioLinkTestsTaken, type StudioLinkTestsWanted, StudioLinkReleases, type StudioLinkContentRules, type StudioLinkLimitNow, StudioLinkModelFacts, type StudioLinkTakes, type SystemWithFields, takesOrder, type OrderProgress, type StudioLinkPrograms } from '@nexgile/agent-spec/studio-link'
import { AtOnce, pause } from '../clock/index.ts'
import type { Clock, Json } from '../contracts/index.ts'
import type { Fetch } from '../http/index.ts'
import type { MailDesigns, NotUsed } from '../mail-designs/index.ts'
import type { OrganizationRules } from '../organization-rules/index.ts'
import type { RuntimeKeys } from '../record/index.ts'
import type { StudioTrust } from '../studio-trust/index.ts'
import { addTrouble, countNewLowScores, endTroubleEverywhere, getStudioLink, getStudioReleases, keepBackFromStudio, listAgentSigns, listUntoldAgentDays, listUntoldDays, listUntoldProofDays, markAgentDaysTold, markDaysTold, markProofDaysTold, noteStudioAnswer, type ProofDay, putStudioContentRules, putStudioMailDesigns, putStudioReleases, putStudioRules, putStudioShares, readProofs, readStudioArea, readWaitingForPeople, sha256, type Store, type StudioAgentDay, type StudioDay, type StudioLinkRow } from '../store/index.ts'
import { StudioAway, type StudioClient, StudioRefused } from './client.ts'
import { acceptedOrder, answerWith, failure, HeardTalk, OrderFailed, type OrderInput, OrderLeft, type OrderRunners, takesOf } from './orders.ts'
import { clientOf } from './pairing.ts'
import { type AreaProofs, type FactsNow, type SetsHeld, typesAsked } from './proofs.ts'
import { type SourcesOfAreas, SourceTeller } from './sources.ts'
import { type UseOfArea, UseTeller } from './use.ts'

/** What the log says. No field has a text of Studio or of a run in it. */
export type StudioSaying =
  | { event: 'studio_connected'; runtime: string }
  | { event: 'studio_away'; code: string; awaySeconds: number; request?: string }
  | { event: 'studio_back'; awaySeconds: number }
  | { event: 'studio_refused'; code: string; request?: string }
  | { event: 'studio_clock_wrong'; behindSeconds: number }
  | { event: 'studio_releases'; releases: number }
  | { event: 'studio_rules'; sets: number; budgets: number; limits: number }
  /** The settings keep back the cost, and it goes to Studio all the same, for a budget of a unit alone. */
  | { event: 'studio_cost_counts' }
  | { event: 'studio_content_rules_not_taken'; number: number; why: string }
  | { event: 'studio_mail_design_not_taken'; design: string; number: number; why: string }
  | { event: 'studio_numbers_left_out'; lines: number; mostOfDay: number }
  | { event: 'studio_order_taken'; order: string; kind: string; area: string }
  | { event: 'studio_order_answered'; order: string; answer: string }
  | { event: 'studio_order_stopped'; order: string }
  | { event: 'studio_case_sent'; test: string }
  | { event: 'studio_case_waits'; test: string; why: string }
  | { event: 'studio_case_set_sent'; set: string }
  | { event: 'studio_case_set_waits'; set: string; why: string }

/** What an area for tests knows of its models by their role, and what one of another currency is in US dollars. */
export interface FactsOfModels {
  of: ReadonlyMap<string, StudioLinkModelFacts>
  rates: Readonly<Record<string, string>>
}

export interface StudioLinkOptions {
  store: Store
  clock: Clock
  keys: RuntimeKeys
  fetch: Fetch
  /** Of Studio, as the settings say. */
  address: string
  version: string
  /** The areas of the settings. */
  areas: ReadonlyArray<{ id: string; forTests: boolean; /** By their role, for areas for tests. */ models?: ReadonlyArray<{ role: string; model: string; writes?: false }>; /** It takes files. */ files?: boolean; /** People can talk with agents there. */ chat?: boolean; /** Its connections to databases for tests. */ databases?: readonly string[]; /** The areas with real work whose mistakes may be repaired in it. */ improves?: readonly string[]; /** Its ready connections that can say which fields the company has. */ systems?: readonly SystemWithFields[] }>
  /** Whether code of a package runs in an area now. */
  codeOf?(area: string): Promise<StudioLinkArea['code']>
  /** What Studio may know of the models of an area for tests, by their role (BLD-2). Empty: no administrator has turned that on. */
  factsOfModels?(area: string): Promise<FactsOfModels>
  /** The agents of the packages that are active in an area, with how people reach each beside the Console. */
  agentsOf(area: string): Promise<Array<{ package: string; agent: string; doors?: Array<'channel' | 'public'> }>>
  /** The budget of money of a whole area, as it is now. Null: it has none. */
  budgetOf?(area: string): Promise<StudioLinkAreaBudget | null>
  /** Where the limits of units stand that Studio divides between Runtimes. Left out: this program holds none, and Studio hears so. */
  limits?(): Promise<StudioLinkLimitNow[]>
  /** What an area lets Studio know of the use of its agents, as the settings say it now (SEE-4). Left out: no area tells anything of it. */
  useOf?(area: string): UseOfArea
  /** The databases of the areas that let Studio know them, as the settings say it now (CMP-3). Left out: no area tells of any. */
  sources?: SourcesOfAreas
  /** The numbers that the settings keep back from Studio. */
  keepsBack?: readonly StudioLinkNumber[]
  /** The address of the Console. Null: the settings do not let Studio know it. */
  console?: string | null
  /** What the settings let Studio order. */
  takes: readonly StudioLinkTakes[]
  runners?: OrderRunners
  /** The content rules of the whole organisation (SAF-1). */
  contentRules?: Pick<OrganizationRules, 'now' | 'notHeldIn' | 'take' | 'offer' | 'onChange'>
  /** The designs of the organisation for emails (STP-3). Null: no area here has the part that they belong to now, and Studio is not asked for them. */
  mailDesigns?: () => Pick<MailDesigns, 'lacking' | 'takeOfStudio' | 'keepOnly'> | null
  /** How the settings, the people and the keys of an area stand, and what its record held on each day (GRD-1). Left out: nothing of it is told. */
  proofs?: Pick<AreaProofs, 'isOn' | 'look' | 'forStudio' | 'countDays'>
  /** The models of an area that judge by rules in words: what they cost and how often they were right (GRD-4). Null: the area has no such rules. Left out: nothing of it is told. */
  judgesOf?(area: string, asked: { withCost: boolean }): Promise<StudioLinkJudge[] | null>
  /** What programs can use in an area (TLK-3). Null: it lacks the part `programs`. Asked only where `console` says where this Runtime is. Left out: nothing of it is told. */
  programsOf?(area: string): Promise<StudioLinkPrograms | null>
  /** Is told when people trust another key on a page (FIN-6): rules that were refused for their key are looked at again. */
  trust?: Pick<StudioTrust, 'onChange'>
  /** Tests out of real cases to which two people have agreed (QUA-3): each is given to Studio through `post`, until Studio has it. Left out: no area gives out any. */
  sendCases?(post: (one: StudioLinkCase) => Promise<string | null>): Promise<{ sent: string[]; waits: Array<{ id: string; problem: string }> }>
  /** The same for sets of them (EVA-6), part by part. */
  sendCaseSets?(post: (part: StudioLinkCaseSet) => Promise<string | null>): Promise<{ sent: string[]; waits: Array<{ id: string; problem: string }> }>
  /** The digests of packages that Studio's list calls taken back since this one. It is called before the list is kept, so again after a failure. */
  onTakenBack?(digests: string[]): Promise<void>
  /** Whether the program can work now, and which of its parts cannot. */
  health(): Promise<{ ready: boolean; parts: string[] }>
  say(saying: StudioSaying): void
  /** Something is wrong here and not in Studio, such as a database that is away. */
  onError(err: unknown): void
}

const SECOND = 1000
const MINUTE = 60 * SECOND
/** How often it looks whether somebody paired the Runtime, or paired it anew. */
const LOOK_MS = 5 * SECOND
const FIRST_WAIT_MS = SECOND
const LONGEST_WAIT_MS = MINUTE
/** Studio said no. It is asked again after a while, because a switch can be turned on again. */
const REFUSED_WAIT_MS = 5 * MINUTE
const SAY_AGAIN_MS = 60 * MINUTE
/** A version of the rules that did not come, or that was refused: somebody can have added the missing key in the settings of another program with this database. */
const RULES_AGAIN_MS = { away: MINUTE, refused: 10 * MINUTE }
/** Something on the way cuts questions that stay open. Then short ones go, with a pause, and after a while a long one is tried again. */
const CUTS = 2
const SHORT_FOR_MS = 10 * MINUTE
const SHORT_EVERY_MS = 10 * SECOND
/** So many answers may come at once, one after another, as with several orders. After that something is wrong there, and a second passes between two questions. */
const QUICK = 20
const TELL_EVERY_MS = 5 * MINUTE
/** Between two questions that begin because a share of a limit is not enough. */
const HURRY_MS = 2 * SECOND
/** What Studio has of the agents of an area is told again after this time, for a Studio that came back from a backup. */
const TELL_AGENTS_AGAIN_MS = 6 * 60 * MINUTE
/** How far back a look that Studio begins by itself reads. */
const LOOK_DAYS = 30
/** What proves the rules of a set is counted again after this time. */
const PROOFS_EVERY_MS = 60 * MINUTE
/** A setting that breaks a rule of a set stands in Studio within a minute: so often somebody looks. */
const FACTS_EVERY_MS = 15 * SECOND
/** So does a database that does not answer any more. */
const SOURCES_EVERY_MS = 15 * SECOND
/** They come without a package. */
const ABOUT_NO_DRAFT: ReadonlySet<string> = new Set(['judge', 'tables', 'fields', 'text', 'classify', 'groups'] satisfies StudioLinkOrderKind[])
/** What the messages take as the code of a trouble or the name of a part. */
const WORD = /^[a-z][a-z0-9._-]{0,99}$/
/** Packages that are active, in all areas of one question together: more would not fit into it. */
const MOST_ACTIVE = 5000

/** To see whether they are others. The clock of the database is a second or two away now and then: that alone is no news. */
const factsText = (facts: FactsNow): string => JSON.stringify({ ...facts, ...(typeof facts.clock_off_seconds === 'number' && { clock_off_seconds: Math.floor(facts.clock_off_seconds / 3) }) })
/** 0 when the clock was set back meanwhile. */
const secondsFrom = (since: Date, now: Date): number => Math.max(0, Math.round((now.getTime() - since.getTime()) / SECOND))
/** The order is not this program's any more: somebody ended it, it was given to another program, or the Runtime was disconnected. */
const isForNobody = (err: unknown): boolean => err instanceof StudioRefused && err.code !== 'bad_request'

export class StudioLink {
  private readonly over = new AbortController()
  private readonly givesCases = new AtOnce(1)
  private readonly closing = new AbortController()
  private readonly working = new Map<string, { stopped: AbortController; said: HeardTalk; done: Promise<void>; isWaiting: boolean }>()
  /** How many orders that wait Studio takes beside those that work. 0 until it has said so: an older one counts them all. */
  private mostWaiting = 0
  private loops: Promise<unknown> = Promise.resolve()
  /** Ends a question that is open, because this program can take an order again. */
  private wake = new AbortController()
  private known: { row: StudioLinkRow; client: StudioClient } | null = null
  /** What was said last, so that it is said once. */
  private said: { away: { since: Date; at: number } | null; refused: string | null; isClockWrong: boolean; connected: string | null } = { away: null, refused: null, isClockWrong: false, connected: null }

  constructor(private readonly options: StudioLinkOptions) {
    this.keptBack = new Set(options.keepsBack)
    this.keptOfDays = STUDIO_LINK_DAY_NUMBERS.filter((number) => this.keptBack.has(number))
    const { store, areas, useOf } = options
    this.sources = options.sources ? new SourceTeller({ sources: options.sources, clock: options.clock, onError: (err) => this.sourcesFailed(err) }) : null
    this.use = useOf ? new UseTeller({ store, areas: areas.slice(0, L.areas).map(({ id }) => id), useOf: (area) => useOf(area), keepsBack: this.keptBack }) : null
  }

  /** `teller`: of several programs, the one that counts also tells, so that no older number comes after a newer one. */
  start(teller: { readonly isTaken: boolean }): void {
    // another version holds, or an administrator decided whether versions come in: Studio hears it at once, and what was offered is looked at again
    const again = (): void => {
      this.triedRules = null
      this.triedDesigns.clear()
      this.wake.abort()
    }
    const heard = [this.options.contentRules?.onChange(again), this.options.trust?.onChange(again)]
    this.stopHearing = () => heard.forEach((stop) => stop?.())
    this.loops = Promise.all([this.askAgainAndAgain(), this.tellAgainAndAgain(teller), this.giveAgainAndAgain(teller), this.lookAgainAndAgain(teller), this.sourcesAgainAndAgain(teller)])
  }

  /** Takes no new order. What is at work may answer until `deadline`; after it, another program goes on with it. */
  async stop(deadline: Date): Promise<void> {
    const ended = new AbortController()
    const orders = Promise.allSettled([...this.working.values()].map(({ done }) => done)).then(() => ended.abort())
    this.isStopping = true
    this.stopHearing?.()
    this.closing.abort()
    // the question ends at once. An order that ends can still be answered, because that is another request
    this.wake.abort()
    await Promise.race([orders, this.options.clock.waitUntil(deadline, ended.signal).catch(() => {})])
    this.over.abort()
    await Promise.allSettled([this.loops, ...[...this.working.values()].map(({ done }) => done)])
  }
  private isStopping = false
  private stopHearing: (() => void) | undefined

  /** The pairing and its client, or null while there is none. A new pairing is seen at the next look. */
  async open(): Promise<{ row: StudioLinkRow; client: StudioClient } | null> {
    const row = await this.options.store.asAdministrator(getStudioLink, 'studio.link')
    if (!row) return (this.known = null)
    if (this.known?.row.publicKey !== row.publicKey) this.known = { row, client: clientOf(this.options, row) }
    else this.known.row = row
    return this.known
  }

  // ── asking ─────────────────────────────────────────────────────────────────

  private async askAgainAndAgain(): Promise<void> {
    let wait = FIRST_WAIT_MS
    let cuts = 0
    let quick = 0
    let shortSince = Number.NEGATIVE_INFINITY
    /** Whether the question before was answered. After one that was not, a short one says whether Studio is there. */
    let isThere = false
    while (!this.isStopping && !this.over.signal.aborted) {
      const now = () => this.options.clock.now().getTime()
      // not before either: then somebody set the clock back
      const isShort = () => now() >= shortSince && now() < shortSince + SHORT_FOR_MS
      const isLong = isThere && !isShort()
      let restMs = 0
      try {
        const link = await this.open()
        if (!link) {
          isThere = false
          restMs = LOOK_MS
          this.options.contentRules?.offer(null)
        } else {
          this.wake = new AbortController()
          if (this.isStopping) return
          await this.bringRules(link)
          await this.bringDesigns(link)
          if (this.wake.signal.aborted) continue
          const asked = now()
          const news = await link.client.ask(await this.question(isLong), AbortSignal.any([this.over.signal, this.wake.signal]))
          await this.isBack(link)
          this.mostWaiting = Math.min(news.waiting ?? 0, L.waiting)
          await this.take(link, news)
          isThere = true
          wait = FIRST_WAIT_MS
          if (isLong) cuts = 0
          else if (isShort()) restMs = SHORT_EVERY_MS
          quick = now() - asked < SECOND ? quick + 1 : 0
          if (quick > QUICK) restMs = Math.max(restMs, SECOND)
        }
      } catch (err) {
        if (this.isStopping || this.over.signal.aborted) return
        if (this.wake.signal.aborted) continue
        // the next question may reach an older one, which refuses more than it knows
        this.mostWaiting = 0
        if (err instanceof StudioRefused) {
          isThere = false
          restMs = REFUSED_WAIT_MS
          await this.isRefused(err)
        } else if (err instanceof StudioAway && isLong && ++cuts >= CUTS) {
          cuts = 0
          shortSince = now()
          isThere = false
        } else {
          isThere = false
          restMs = wait
          wait = Math.min(wait * 2, LONGEST_WAIT_MS)
          // the first time a long question can have been cut, and the short one after it says more
          if (err instanceof StudioAway) isLong || this.isAway(err)
          else this.options.onError(err)
        }
      }
      if (restMs > 0) await this.rest(restMs)
    }
  }

  /** Waits, and not longer than until somebody pairs the Runtime anew, or puts its clock right. */
  private async rest(ms: number): Promise<void> {
    const { clock, store } = this.options
    let now = clock.now().getTime()
    const until = now + ms
    const before = this.known?.row.publicKey
    while (now < until && !this.isStopping) {
      await pause(clock, Math.min(until - now, LOOK_MS), this.over.signal).catch(() => {})
      if (this.over.signal.aborted) return
      const row = await store.asAdministrator(getStudioLink, 'studio.link').catch(() => null)
      const last = now
      now = clock.now().getTime()
      if (now < last || (row && row.publicKey !== before)) return
    }
  }

  private async question(wait: boolean): Promise<StudioLinkAsk> {
    const { areas, store, takes, runners = {}, version, health, codeOf, limits } = this.options
    this.askedAt = this.options.clock.now().getTime()
    const { ready, parts } = await health()
    const troubles = new Map<string, number>()
    const said: StudioLinkAsk['areas'] = []
    let active = MOST_ACTIVE
    for (const { id, forTests, models, files, chat, databases, improves, systems } of areas.slice(0, L.areas)) {
      const state = await store.inArea(id, readStudioArea, 'studio.area')
      for (const [code, count] of Object.entries(state.troubles)) troubles.set(code, (troubles.get(code) ?? 0) + count)
      said.push({ id, isTest: forTests, open: state.open, active: state.active.slice(0, Math.min(L.packages, active)), ...(forTests && models && (await this.modelsWithFacts(id, models))), ...(forTests && files !== undefined && { files }), ...(forTests && chat !== undefined && { chat }), ...(forTests && codeOf && { code: await codeOf(id) }), ...(forTests && databases && takes.includes('tables') && { databases: databases.slice(0, L.databases) }), ...(forTests && improves && takes.includes('tests') && { improves: improves.slice(0, L.areas) }), ...(forTests && systems && takes.includes('fields') && { systems: systems.slice(0, L.systems) }) })
      active -= said.at(-1)!.active.length
    }
    const { row, client } = this.known!
    const contentRules = this.options.contentRules && this.saidOfRules(this.options.contentRules, row)
    return StudioLinkAsk.parse({
      link: STUDIO_LINK_VERSION, version, takes: takesOf({ takes, runners }),
      health: { ready, parts: parts.filter((part) => WORD.test(part)).slice(0, 50), troubles: [...troubles].filter(([code]) => WORD.test(code)).slice(0, 100).map(([code, count]) => ({ code, count })) },
      areas: said, releases: takes.includes('releases') && row.hasSigningKeys ? row.releasesDigest : null, ...(takes.includes('rules') && { rules: row.rulesDigest, ...(limits && { limits: await limits() }) }), clockBehindMs: client.clockBehindMs,
      ...this.places(), wait,
      ...(contentRules && { contentRules }),
      ...(this.options.mailDesigns?.() && { mailDesigns: { heard: row.mailDesigns?.digest ?? null } }),
      ...(runners.text && takesOrder(takes, 'text') && { textKey: (await client.textKeys()).publicKey }),
    } satisfies StudioLinkAsk)
  }

  private async modelsWithFacts(area: string, models: Readonly<StudioLinkArea['models'] & {}>): Promise<Pick<StudioLinkArea, 'models' | 'rates'>> {
    const told = await this.options.factsOfModels?.(area)
    // a price that somebody wrote with twenty digits is left out, and the connection goes on
    const [facts, rates] = [(role: string) => StudioLinkModelFacts.safeParse(told?.of.get(role)).data, StudioLinkArea.shape.rates.safeParse(told?.rates).data]
    return { models: models.slice(0, L.models).map((one) => ({ ...one, ...(facts(one.role) && { facts: facts(one.role)! }) })), ...(rates && Object.keys(rates).length > 0 && { rates }) }
  }

  /** A share of a limit will soon not be enough: a question that is open is asked again, with what is needed. Not more often than `HURRY_MS`. */
  hurry(): void {
    const waitMs = Math.max(0, this.askedAt + HURRY_MS - this.options.clock.now().getTime())
    if (this.isStopping || this.hurries) return
    this.hurries = true
    void pause(this.options.clock, Math.min(waitMs, HURRY_MS), this.over.signal).catch(() => {}).then(() => {
      this.hurries = false
      if (!this.isStopping) this.wake.abort()
    })
  }
  private hurries = false
  private askedAt = 0

  /** Which orders are at work here, and for how many more there is room. Those that wait take no place, as far as Studio takes them beside the others. */
  private places(): Pick<StudioLinkAsk, 'busy' | 'waiting' | 'free' | 'heard'> {
    const [waiting, atWork] = [true, false].map((which) => [...this.working].filter(([, { isWaiting }]) => isWaiting === which).map(([id]) => id)) as [string[], string[]]
    const inPlaces = [...atWork, ...waiting.slice(this.mostWaiting)]
    // some that waited may go on when all places are taken. They work, and are named beside the others
    const [busy, beside] = [inPlaces.slice(0, L.atOnce), [...waiting.slice(0, this.mostWaiting), ...inPlaces.slice(L.atOnce)].slice(0, L.waiting)]
    const named = this.mostWaiting === 0 ? busy : [...busy, ...beside]
    return {
      busy, waiting: beside, free: Math.max(0, L.atOnce - inPlaces.length),
      heard: named.flatMap((order) => (this.working.get(order)!.said.heard > 0 ? [{ order, number: this.working.get(order)!.said.heard }] : [])),
    }
  }
  /** Something ended, or waits now. A question that is open and says that there is no room is asked again. */
  private changed(change: () => void): void {
    const wasFull = this.places().free === 0
    change()
    if (wasFull && this.places().free > 0) this.wake.abort()
  }

  private async take({ row, client }: { row: StudioLinkRow; client: StudioClient }, { orders, stopped, said = [], releases, rules, shares, contentRules, mailDesigns }: StudioLinkNews): Promise<void> {
    for (const id of stopped) {
      if (this.working.has(id)) this.options.say({ event: 'studio_order_stopped', order: id })
      this.working.get(id)?.stopped.abort()
    }
    for (const value of orders) this.begin(client, value)
    for (const { order, number, what } of said.toSorted((a, b) => a.number - b.number)) this.working.get(order)?.said.hear(number, what)
    if (contentRules && this.options.contentRules) await this.options.store.asAdministrator((tx) => putStudioContentRules(tx, row.publicKey, contentRules), 'studio.content_rules')
    if (mailDesigns && this.options.mailDesigns?.()) {
      const digest = await digestOfDesigns(mailDesigns)
      await this.options.store.asAdministrator((tx) => putStudioMailDesigns(tx, row.publicKey, { digest, designs: mailDesigns }), 'studio.mail_designs')
    }
    if (releases) {
      const known = new Set((await this.releases()).filter(({ state }) => state === 'taken_back').map(({ digest }) => digest))
      const since = releases.releases.filter(({ state, digest }) => state === 'taken_back' && !known.has(digest)).map(({ digest }) => digest)
      if (since.length > 0) await this.options.onTakenBack?.(since)
      await this.options.store.asAdministrator((tx) => putStudioReleases(tx, row.publicKey, { digest: releases.digest, releases: releases.releases as unknown as Json, keys: (releases.keys ?? []) as unknown as Json }), 'studio.releases')
      this.options.say({ event: 'studio_releases', releases: releases.releases.length })
    }
    // whoever takes no rules has not asked for them
    if ((rules || shares) && this.options.takes.includes('rules')) {
      // both in one: a limit never stands there without the share by which it holds
      await this.options.store.asAdministrator(async (tx) => {
        if (rules) await putStudioRules(tx, row.publicKey, rules)
        if (shares) await putStudioShares(tx, row.publicKey, shares)
      }, 'studio.rules')
      if (rules) this.options.say({ event: 'studio_rules', sets: rules.sets.length, budgets: rules.budgets.length, limits: rules.limits?.length ?? 0 })
    }
  }

  // ── releases ───────────────────────────────────────────────────────────────

  /** The releases of the organisation, as Studio said last. Empty as long as there is no connection. */
  async releases(): Promise<StudioLinkRelease[]> {
    const kept = await this.options.store.asAdministrator(getStudioReleases, 'studio.releases')
    // kept by an older program perhaps, which knew less
    return kept ? StudioLinkReleases.parse(kept).releases : []
  }

  /** The file of a release that stands in the list, for whoever installs it: this looks at its bytes, and not at its signature. */
  async fileOf({ digest, file }: Pick<StudioLinkRelease, 'digest' | 'file'>, signal?: AbortSignal): Promise<Uint8Array> {
    const link = await this.open()
    if (!link) throw new StudioRefused('runtime_unknown')
    const bytes = await link.client.release(digest, signal ? AbortSignal.any([signal, this.over.signal]) : this.over.signal)
    if (sha256(bytes) !== file.digest) throw new StudioAway('file_damaged')
    return bytes
  }
  /** The same for an order: as long as Studio is away, it is asked again. */
  fileForOrder(release: Pick<StudioLinkRelease, 'digest' | 'file'>, signal: AbortSignal): Promise<Uint8Array> {
    return this.untilThere((until) => this.fileOf(release, until), signal)
  }

  // ── the content rules of the organisation ──────────────────────────────────

  private saidOfRules(rules: NonNullable<StudioLinkOptions['contentRules']>, row: StudioLinkRow): StudioLinkContentRules {
    const { held, takes, offered } = rules.now
    const everywhere = held?.notHeld ?? []
    const here = this.options.areas.slice(0, L.areas).flatMap(({ id }) => rules.notHeldIn(id).filter(({ area }) => area !== undefined))
    return {
      holds: held && { number: held.version.number, digest: held.version.digest },
      heard: row.contentRules?.digest ?? null, takes, problem: offered?.problem ?? null,
      notHeld: [...everywhere, ...here].slice(0, 100).map(({ what, why, area }) => ({ what: startOf(what, 300), why, ...(area !== undefined && { area }) })),
    }
  }

  /** Fetches the version that Studio has told of and takes it, where versions come in by themselves. Its signature is looked at like that of every other file. */
  private async bringRules({ row: { contentRules: told }, client }: { row: StudioLinkRow; client: StudioClient }): Promise<void> {
    const { contentRules: rules, clock, say } = this.options
    if (!rules) return
    const { held, takes } = rules.now
    if (told === null || told.digest === held?.version.digest) return rules.offer(null)
    if (takes !== true) return rules.offer({ number: told.number, problem: takes === null ? 'undecided' : 'not_wanted' })
    const now = clock.now().getTime()
    if (this.triedRules?.digest === told.digest && Math.abs(now - this.triedRules.at) < this.triedRules.waitMs) return
    let problem: string | null
    let waitMs = RULES_AGAIN_MS.refused
    try {
      const result = await rules.take(await client.contentRules(told.digest, this.over.signal), { kind: 'studio' })
      problem = result.kind === 'refused' ? result.reason : null
    } catch (err) {
      if (err instanceof StudioRefused && err.code === 'not_found') problem = 'not_found'
      else if (err instanceof StudioAway) [problem, waitMs] = ['away', RULES_AGAIN_MS.away]
      else throw err
    }
    this.triedRules = { digest: told.digest, at: now, waitMs }
    // somebody brought a newer one by hand
    if (problem === 'older_number') problem = null
    if (problem !== null) say({ event: 'studio_content_rules_not_taken', number: told.number, why: problem })
    rules.offer(problem === null ? null : { number: told.number, problem })
  }
  private triedRules: { digest: string; at: number; waitMs: number } | null = null

  // ── the designs of emails ──────────────────────────────────────────────────

  /** Fetches the designs of which Studio has told and that are not here as it has them, and lets go of those that it does not name any more. */
  private async bringDesigns({ row: { mailDesigns: told }, client }: { row: StudioLinkRow; client: StudioClient }): Promise<void> {
    const { clock, say } = this.options
    const designs = this.options.mailDesigns?.() ?? null
    if (designs === null || told === null || this.broughtDesigns === told.digest) return
    const now = clock.now().getTime()
    let isAll = true
    for (const one of await designs.lacking(told.designs)) {
      const before = this.triedDesigns.get(one.digest)
      if (before && Math.abs(now - before.at) < before.waitMs) {
        isAll = false
        continue
      }
      let why: NotUsed | 'away' | 'not_found' | null
      try {
        why = await designs.takeOfStudio(one, await client.mailDesign(one.digest, this.over.signal))
      } catch (err) {
        if (err instanceof StudioRefused && err.code === 'not_found') why = 'not_found'
        else if (err instanceof StudioAway) why = 'away'
        else throw err
      }
      if (why === null) continue
      isAll = false
      this.triedDesigns.set(one.digest, { at: now, waitMs: why === 'away' ? RULES_AGAIN_MS.away : RULES_AGAIN_MS.refused })
      say({ event: 'studio_mail_design_not_taken', design: one.id, number: one.number, why })
      // the others would not come either, and what waits for this question is more
      if (why === 'away') break
    }
    await designs.keepOnly(told.designs)
    if (isAll) this.broughtDesigns = told.digest
  }
  private readonly triedDesigns = new Map<string, { at: number; waitMs: number }>()
  /** The list of which everything is here. */
  private broughtDesigns: string | null = null

  // ── orders ─────────────────────────────────────────────────────────────────

  private begin(client: StudioClient, value: unknown): void {
    const { id } = readOrder(value)
    // one without an id cannot be answered. One that is at work here came again, because this program was away for too long
    if (id === null || this.working.has(id)) return
    const stopped = new AbortController()
    const said = new HeardTalk()
    const waits = (isWaiting: boolean): void => {
      const own = this.working.get(id)
      if (own && own.isWaiting !== isWaiting) this.changed(() => (own.isWaiting = isWaiting))
    }
    const done = this.work(client, id, value, { stopped: stopped.signal, said, waits })
      .catch((err: unknown) => this.over.signal.aborted || this.options.onError(err))
      .then(() => this.changed(() => this.working.delete(id)))
    this.working.set(id, { stopped, said, done, isWaiting: false })
  }

  private async work(client: StudioClient, id: string, value: unknown, { stopped, said, waits }: Pick<OrderInput, 'waits' | 'stopped'> & { said: HeardTalk }): Promise<void> {
    const { takes, areas, runners = {}, say, onError } = this.options
    const leaving = this.over.signal
    let answer: StudioLinkAnswer
    try {
      const { order, run } = acceptedOrder(value, { takes, areas, runners })
      say({ event: 'studio_order_taken', order: id, kind: order.do, area: order.area })
      const ended = AbortSignal.any([stopped, leaving])
      const archive = ABOUT_NO_DRAFT.has(order.do) ? new Uint8Array() : await this.untilThere((signal) => client.package(id, signal), ended)
      const tell = (progress: OrderProgress) => this.untilThere((signal) => client.progress(id, progress, signal), ended)
      const file = (fileId: string) => this.untilThere((signal) => client.file(id, fileId, signal), ended).catch((err: unknown) => {
        if (err instanceof StudioRefused && err.code === 'not_found') return null
        throw err
      })
      const tellLast = (progress: OrderProgress) => client.progress(id, progress, leaving).catch(() => {})
      answer = answerWith(await run({ order, archive, file, textKeys: () => client.textKeys(), said, waits, tell, tellLast, stopped, closing: this.closing.signal, leaving }))
    } catch (err) {
      // nobody waits for it, or the next program goes on with it
      if (stopped.aborted || leaving.aborted || isForNobody(err) || (err instanceof OrderLeft && this.isStopping)) return
      if (!(err instanceof OrderFailed)) onError(err)
      answer = failure(err instanceof OrderFailed ? err : new OrderFailed('could_not_run', 'The Runtime could not do it. The log of the Runtime names the order and the kind of the error.'))
    }
    if (stopped.aborted) return
    await this.untilThere((signal) => client.answer(id, answer, signal), AbortSignal.any([stopped, leaving])).catch((err: unknown) => {
      if (!isForNobody(err)) throw err
    })
    say({ event: 'studio_order_answered', order: id, answer: 'failed' in answer ? answer.failed : 'done' })
  }

  /** Does a request again until Studio answers it. The order stays with this program meanwhile, as far as Studio hears of it. */
  private async untilThere<T>(request: (signal: AbortSignal) => Promise<T>, signal: AbortSignal): Promise<T> {
    for (let wait = FIRST_WAIT_MS; ; wait = Math.min(wait * 2, LONGEST_WAIT_MS)) {
      try {
        return await request(signal)
      } catch (err) {
        signal.throwIfAborted()
        if (!(err instanceof StudioAway)) throw err
        const { clock } = this.options
        await pause(clock, wait, signal)
      }
    }
  }

  // ── numbers ────────────────────────────────────────────────────────────────

  private readonly keptBack: ReadonlySet<StudioLinkNumber>
  /** The lines of a day hold all of them together. */
  private readonly keptOfDays: readonly StudioLinkDayNumber[]

  private lineOf({ version: _, judged, scoreSum, ...day }: StudioDay): StudioLinkDay {
    const keptBack = this.keptOfDays
    const without = (number: StudioLinkDayNumber) => keptBack.includes(number)
    return {
      ...day,
      ...(without('runs') && { started: 0, done: 0, canceled: 0, overdue: 0 }), ...(without('failed') && { failed: 0 }), ...(without('cost') && !this.now.costCounts && { costUsd: '0' }),
      quality: without('quality') ? null : { judged, sum: scoreSum }, ...(keptBack.length > 0 && { keptBack: [...keptBack] }),
    }
  }

  private agentLineOf({ version: _, judged, scoreSum, ...day }: StudioAgentDay): StudioLinkAgentDay {
    return { ...day, quality: this.keptOfDays.includes('quality') ? null : { judged, sum: scoreSum } }
  }

  /** Tells every day that changed since Studio heard of it. */
  async tellDays(): Promise<void> {
    const { store } = this.options
    for (;;) {
      this.over.signal.throwIfAborted()
      const link = await this.open()
      if (!link || link.row.refused !== null) return
      // when the settings keep back others than before, every day goes out again: what is kept back now goes in Studio, and what is not comes there
      const kept = [...this.keptBack].map((number) => (number === 'cost' && this.now.costCounts ? 'cost_counts' : number))
      await store.asAdministrator((tx) => keepBackFromStudio(tx, link.row.publicKey, kept), 'studio.keeps_back')
      const days = await store.asAdministrator((tx) => listUntoldDays(tx, L.numbers), 'studio.days')
      if (days.length === 0) return
      const leftOut = await link.client.tell(days.map((day) => this.lineOf(day)), this.over.signal)
      if (leftOut > 0) this.isLeftOut(leftOut, L.linesOfDay)
      await store.asAdministrator(async (tx) => {
        // paired anew in the meantime: the other place has none of them yet
        if ((await getStudioLink(tx))?.publicKey === link.row.publicKey) await markDaysTold(tx, days)
      }, 'studio.told')
    }
  }

  /**
   * Tells of every area what waits there for people, what is left of its budget and how its settings stand, and what the settings keep back. A Studio that is
   * older than this message is asked again after an hour. One after the other: two of its callers would tell what was before after what is now.
   */
  async tellNow(): Promise<void> {
    const turn = this.now.turn.then(() => this.tellHowItIs())
    this.now.turn = turn.catch(() => {})
    await turn
  }

  private async tellHowItIs(): Promise<void> {
    const { clock, areas, store, budgetOf, console, say } = this.options
    const now = clock.now().getTime()
    if (Math.abs(now - this.now.unknownAt) < SAY_AGAIN_MS) return
    const link = await this.open()
    if (!link || link.row.refused !== null) return
    const told: StudioLinkAreaNow[] = []
    const held = this.setsToProve()
    const facts = new Map<string, FactsNow>()
    const programs = new Map<string, string>()
    for (const { id } of areas.slice(0, L.areas)) {
      this.over.signal.throwIfAborted()
      const forPrograms = await this.programsOf(id)
      programs.set(id, JSON.stringify(forPrograms))
      const waiting = this.keptBack.has('waiting') ? null : await store.inArea(id, readWaitingForPeople, 'studio.waiting')
      told.push({
        id, waiting: waiting && { runs: waiting.runs, since: waiting.since?.toISOString() ?? null }, budget: (!this.keptBack.has('budget') && (await budgetOf?.(id))) || null,
        ...(await this.judgesOf(id)), ...forPrograms,
        ...(this.use && { use: this.use.tells(id) }), ...(this.sources && { sources: this.sources.tells(id) }),
        ...(held && { proofs: await this.proofsOf(id, typesAsked(held.sets), now) }), ...(held && (await this.factsOf(id, held, facts))),
      })
    }
    const text = JSON.stringify([link.row.publicKey, told, console])
    // a budget of a unit can come at any time, and then it counts the cost that is kept back
    if (this.now.told?.text === text && Math.abs(now - this.now.told.at) < (this.keptBack.has('cost') ? TELL_EVERY_MS : TELL_AGENTS_AGAIN_MS)) return void (this.now.facts = facts)
    try {
      const { costCounts = false } = await link.client.tellNow({ keepsBack: [...this.keptBack], areas: told, ...(console && { console }) }, this.over.signal)
      this.now.told = { text, at: now }
      this.now.facts = facts
      this.now.programs = programs
      const counts = this.keptBack.has('cost') && costCounts
      if (counts && !this.now.costCounts) say({ event: 'studio_cost_counts' })
      this.now.costCounts = counts
    } catch (err) {
      if (!(err instanceof StudioRefused && err.code === 'not_found')) throw err
      this.now.unknownAt = now
    }
  }

  private async judgesOf(area: string): Promise<Pick<StudioLinkAreaNow, 'judges'>> {
    const judges = this.keptBack.has('quality') ? null : await this.options.judgesOf?.(area, { withCost: !this.keptBack.has('cost') })
    return judges ? { judges } : {}
  }

  /** Without the address of this Runtime there is no code to show, so nothing of it is told. */
  private async programsOf(area: string): Promise<Pick<StudioLinkAreaNow, 'programs'>> {
    const programs = this.options.console ? await this.options.programsOf?.(area) : null
    return programs ? { programs } : {}
  }

  /** Somebody opens a workflow for programs or turns a part on, and whoever has its code open in Studio sees it soon. */
  async lookAtPrograms(): Promise<void> {
    const { areas, clock, console, programsOf } = this.options
    if (!console || !programsOf || Math.abs(clock.now().getTime() - this.now.unknownAt) < SAY_AGAIN_MS || !(await this.open())) return
    for (const { id } of areas.slice(0, L.areas)) {
      this.over.signal.throwIfAborted()
      if (JSON.stringify(await this.programsOf(id)) !== (this.now.programs.get(id) ?? '{}')) return await this.tellNow()
    }
  }

  /** The ready sets for laws in the version that holds here. Null: it has none, or the settings keep back what proves them. */
  private setsToProve(): SetsHeld | null {
    const { number = 0, sets = [] } = (!this.keptBack.has('proofs') && this.options.contentRules?.now.held?.version) || {}
    return sets.length === 0 ? null : { number, sets }
  }
  /** The areas that have the part `organization_rules`. */
  private get areasToProve(): ReadonlyArray<{ id: string }> {
    const { areas, proofs } = this.options
    return areas.slice(0, L.areas).filter(({ id }) => proofs?.isOn(id))
  }

  private async factsOf(area: string, held: SetsHeld, all: Map<string, FactsNow>): Promise<Pick<StudioLinkAreaNow, 'facts'>> {
    const { proofs } = this.options
    if (!proofs?.isOn(area)) return {}
    const facts = await proofs.look(area, held)
    all.set(area, facts)
    return { facts: await proofs.forStudio(area, facts) }
  }

  /** Looks at the numbers of the settings, the people and the keys, and tells them at once when one is another than Studio has. */
  async lookAtFacts(): Promise<void> {
    const { proofs, clock } = this.options
    const held = this.setsToProve()
    // a Studio that does not know the message hears nothing sooner than in `tellNow`, but the days are noted all the same
    if (!held || !proofs || !(await this.open())) return
    let isOther = false
    for (const { id } of this.areasToProve) {
      this.over.signal.throwIfAborted()
      const facts = await proofs.look(id, held)
      isOther ||= factsText(facts) !== factsText(this.now.facts.get(id) ?? {})
    }
    if (isOther && Math.abs(clock.now().getTime() - this.now.unknownAt) >= SAY_AGAIN_MS) await this.tellNow()
  }

  private async lookAgainAndAgain(teller: { readonly isTaken: boolean }): Promise<void> {
    const { clock, onError, proofs, console, programsOf } = this.options
    const { signal } = this.over
    while ((proofs || (console && programsOf)) && !signal.aborted) {
      try {
        if (teller.isTaken) {
          await this.lookAtFacts()
          await this.lookAtPrograms()
        }
      } catch (err) {
        if (signal.aborted) return
        if (!(err instanceof StudioAway || (err instanceof StudioRefused && err.code !== 'bad_request'))) onError(err)
      }
      await pause(clock, FACTS_EVERY_MS, signal).catch(() => {})
    }
  }

  /**
   * Counts what the record of each area held on the days that are not over for good, once an hour, and tells every day that changed. A Studio that is older
   * than this message is asked again after an hour, and gets the days then.
   */
  async tellProofs(): Promise<void> {
    const { store, clock, proofs } = this.options
    if (!proofs || !this.setsToProve() || !(await this.open())) return
    const now = clock.now().getTime()
    if (Math.abs(now - this.proven.countedAt) >= PROOFS_EVERY_MS) {
      // after a long time away an area has many days, and they come in pieces, each in a transaction of its own
      for (const { id } of this.areasToProve) do this.over.signal.throwIfAborted()
      while (await proofs.countDays(id))
      this.proven.countedAt = now
    }
    if (Math.abs(now - this.proven.unknownAt) < SAY_AGAIN_MS) return
    try {
      for (;;) {
        this.over.signal.throwIfAborted()
        const link = await this.open()
        if (!link || link.row.refused !== null) return
        const days = inOneRequest(await store.asAdministrator((tx) => listUntoldProofDays(tx, STUDIO_LINK_PROOF_DAYS), 'studio.proof_days'))
        if (days.length === 0) return
        await link.client.tellProofs(days.map(({ isWhole, version: _, ...day }) => ({ ...day, counts: day.counts as StudioLinkProofDay['counts'], facts: day.facts as StudioLinkProofDay['facts'], requests: day.requests as StudioLinkProofDay['requests'], whole: isWhole })), this.over.signal)
        await store.asAdministrator(async (tx) => {
          if ((await getStudioLink(tx))?.publicKey === link.row.publicKey) await markProofDaysTold(tx, days)
        }, 'studio.told')
      }
    } catch (err) {
      if (!(err instanceof StudioRefused && err.code === 'not_found')) throw err
      this.proven.unknownAt = now
    }
  }
  private readonly proven = { countedAt: Number.NEGATIVE_INFINITY, unknownAt: Number.NEGATIVE_INFINITY }

  /** Counted once an hour, or when another version asks for others. */
  private async proofsOf(area: string, types: string[], now: number): Promise<StudioLinkProofs> {
    const [had, of] = [this.counted.get(area), types.join()]
    if (had?.of === of && Math.abs(now - had.at) < PROOFS_EVERY_MS) return had.proofs
    const { events, list, deletedRuns, keepsDays } = await this.options.store.inArea(area, (tx) => readProofs(tx, types, STUDIO_LINK_PROOFS_MOST), 'studio.proofs')
    const proofs: StudioLinkProofs = {
      at: new Date(now).toISOString(), events: events.map((one) => ({ ...one, first: one.first.toISOString(), last: one.last.toISOString() })),
      deletedRuns: Math.min(deletedRuns, 1_000_000_000), keepsDays, list: list && { ...list, at: list.at.toISOString() },
    }
    this.counted.set(area, { of, at: now, proofs })
    return proofs
  }
  private readonly counted = new Map<string, { of: string; at: number; proofs: StudioLinkProofs }>()

  /** `costCounts`: the settings keep back the cost, and a budget of a unit counts it all the same (`StudioLinkNowTold`). */
  private readonly now: { unknownAt: number; told: { text: string; at: number } | null; costCounts: boolean; /** Of each area, as Studio has them. */ facts: Map<string, FactsNow>; /** Of each area what programs can use there, in the same way. */ programs: Map<string, string>; /** The one that tells now. */ turn: Promise<void> } =
    { unknownAt: Number.NEGATIVE_INFINITY, told: null, costCounts: false, facts: new Map(), programs: new Map(), turn: Promise.resolve() }

  /**
   * Tells what each agent did and whether it answers. A Studio that is older than this message is asked again after an hour. The numbers of one
   * agent would say what those of its area keep back, so they go only together with them.
   */
  async tellAgents(): Promise<void> {
    if (this.keptBack.has('agents')) return
    const { store, clock, areas } = this.options
    const { signal } = this.over
    const now = clock.now().getTime()
    if (Math.abs(now - this.agents.unknownAt) < SAY_AGAIN_MS) return
    try {
      for (;;) {
        signal.throwIfAborted()
        const link = await this.open()
        if (!link || link.row.refused !== null) return
        const days = this.keptOfDays.some((number) => number !== 'quality') ? [] : await store.asAdministrator((tx) => listUntoldAgentDays(tx, L.numbers), 'studio.agent_days')
        if (days.length === 0) break
        const leftOut = await link.client.tellAgents({ days: days.map((day) => this.agentLineOf(day)), areas: [] }, signal)
        if (leftOut > 0) this.isLeftOut(leftOut, L.agentLinesOfDay)
        await store.asAdministrator(async (tx) => {
          if ((await getStudioLink(tx))?.publicKey === link.row.publicKey) await markAgentDaysTold(tx, days)
        }, 'studio.told')
      }
      const link = await this.open()
      if (!link || link.row.refused !== null) return
      let several: Array<{ id: string; agents: StudioLinkAgent[]; text: string }> = []
      const tell = async () => {
        if (several.length === 0) return
        await link.client.tellAgents({ days: [], areas: several.map(({ id, agents }) => ({ id, agents })) }, signal)
        for (const { id, text } of several) this.agents.told.set(id, { text, at: now })
        several = []
      }
      for (const { id } of areas.slice(0, L.areas)) {
        signal.throwIfAborted()
        const agents = await this.agentsIn(id)
        const text = JSON.stringify([link.row.publicKey, agents])
        const told = this.agents.told.get(id)
        if (told?.text === text && Math.abs(now - told.at) < TELL_AGENTS_AGAIN_MS) continue
        // as many as one request has room for
        if (several.reduce((all, area) => all + area.agents.length, agents.length) > L.agents) await tell()
        several.push({ id, agents, text })
      }
      await tell()
    } catch (err) {
      if (!(err instanceof StudioRefused && err.code === 'not_found')) throw err
      this.agents.unknownAt = now
    }
  }
  private readonly agents = { unknownAt: Number.NEGATIVE_INFINITY, told: new Map<string, { text: string; at: number }>() }

  private async agentsIn(area: string): Promise<StudioLinkAgent[]> {
    const active = await this.options.agentsOf(area)
    if (active.length === 0) return []
    const { store, areas, clock } = this.options
    const signs = new Map((await store.inArea(area, listAgentSigns, 'studio.agents')).map((sign) => [`${sign.package} ${sign.agent}`, sign]))
    // only where Studio may look at the work at all, and where nobody keeps the marks back
    const isLookedAt = areas.some(({ improves }) => improves?.includes(area)) && !this.keptOfDays.includes('quality')
    const since = new Date(clock.now().getTime() - LOOK_DAYS * 86_400_000)
    const low = isLookedAt ? new Map((await store.inArea(area, (tx) => countNewLowScores(tx, since), 'studio.low_scores')).map((one) => [`${one.package} ${one.agent}`, one.low])) : null
    return active.slice(0, L.agents).map(({ package: name, agent, doors }) => {
      const sign = signs.get(`${name} ${agent}`)
      return {
        package: name, agent, lastUsedAt: sign?.lastUsedAt?.toISOString() ?? null, problem: sign?.problem ?? null,
        asked: sign?.askedAt ? { at: sign.askedAt.toISOString(), answers: sign.answers!, since: sign.since!.toISOString(), tookMs: sign.tookMs! } : null,
        ...(low && { lowWaiting: low.get(`${name} ${agent}`) ?? 0 }), ...(doors && { doors }),
      }
    })
  }

  /** Tells how much agents were used, of the areas that let Studio know it. A Studio that is older than this message is asked again after an hour. */
  async tellUse(): Promise<void> {
    const now = this.options.clock.now().getTime()
    const link = this.use && Math.abs(now - this.useUnknownAt) >= SAY_AGAIN_MS ? await this.open() : null
    if (!this.use || !link || link.row.refused !== null) return
    try {
      await this.use.tell(link.client, link.row.publicKey, this.over.signal)
    } catch (err) {
      if (!(err instanceof StudioRefused && err.code === 'not_found')) throw err
      this.useUnknownAt = now
    }
  }
  private readonly use: UseTeller | null
  private useUnknownAt = Number.NEGATIVE_INFINITY

  /** Tells of the databases of the areas that let Studio know them. A Studio that is older than this message is asked again after an hour. */
  async tellSources(): Promise<void> {
    const now = this.options.clock.now().getTime()
    const link = this.sources && Math.abs(now - this.sourcesUnknownAt) >= SAY_AGAIN_MS ? await this.open() : null
    if (!this.sources || !link || link.row.refused !== null) return
    try {
      await this.sources.tell(link.client, link.row.publicKey, this.over.signal)
    } catch (err) {
      if (!(err instanceof StudioRefused && err.code === 'not_found')) throw err
      this.sourcesUnknownAt = now
    }
  }
  private readonly sources: SourceTeller | null
  private sourcesUnknownAt = Number.NEGATIVE_INFINITY

  /** That a database went away stands in Studio within a minute, and one that is slow to say what is in it holds nobody up. */
  private async sourcesAgainAndAgain(teller: { readonly isTaken: boolean }): Promise<void> {
    if (!this.sources) return
    const { clock } = this.options
    const { signal } = this.over
    while (!signal.aborted) {
      try {
        if (teller.isTaken) await this.tellSources()
      } catch (err) {
        this.sourcesFailed(err)
      }
      await pause(clock, SOURCES_EVERY_MS, signal).catch(() => {})
    }
    await this.sources.settled()
  }
  /** The questions say whether Studio is there, and what it does not want. */
  private sourcesFailed(err: unknown): void {
    if (this.over.signal.aborted || err instanceof StudioAway || (err instanceof StudioRefused && err.code !== 'bad_request')) return
    this.options.onError(err)
  }

  private async tellAgainAndAgain(teller: { readonly isTaken: boolean }): Promise<void> {
    const { clock, onError } = this.options
    const { signal } = this.over
    while (!signal.aborted) {
      let wait = TELL_EVERY_MS
      try {
        // the one that counts has nothing for a moment after the start; and what waits here stands in Studio soon after the pairing
        if (teller.isTaken && (await this.open())) {
          // first, because its answer says whether the cost of the days may stay here
          await this.tellNow()
          await this.tellDays()
          await this.tellProofs()
          await this.tellAgents()
          await this.tellUse()
        } else wait = LOOK_MS
      } catch (err) {
        if (signal.aborted) return
        wait = MINUTE
        // the questions say whether Studio is there, and what it does not want
        if (!(err instanceof StudioAway || (err instanceof StudioRefused && err.code !== 'bad_request'))) onError(err)
      }
      await pause(clock, wait, signal).catch(() => {})
    }
  }

  // ── tests out of real cases ────────────────────────────────────────────────

  /** Gives Studio what two people have agreed to, one after the other: whoever asks while it is at it has their turn afterwards, so no part goes twice. */
  async giveCases(): Promise<void> {
    const end = await this.givesCases.turn()
    try {
      await this.giveAllCases()
    } finally {
      end()
    }
  }

  private async giveAllCases(): Promise<void> {
    const { sendCases, sendCaseSets, say } = this.options
    const link = (sendCases ?? sendCaseSets) && (await this.open())
    if (!link || link.row.refused !== null) return
    // a Studio that is older than this message, or whose switch is off there
    const orWord = (err: unknown): string => {
      if (err instanceof StudioRefused) return err.code === 'not_found' ? 'studio_too_old' : err.code
      throw err
    }
    const { sent, waits } = (await sendCases?.((one) => link.client.giveCase(one, this.over.signal).catch(orWord))) ?? { sent: [], waits: [] }
    for (const test of sent) say({ event: 'studio_case_sent', test })
    for (const { id, problem } of waits) say({ event: 'studio_case_waits', test: id, why: problem })
    const sets = await sendCaseSets?.((part) => link.client.giveCaseSet(part, this.over.signal).catch(orWord))
    for (const set of sets?.sent ?? []) say({ event: 'studio_case_set_sent', set })
    for (const { id, problem } of sets?.waits ?? []) say({ event: 'studio_case_set_waits', set: id, why: problem })
  }

  private async giveAgainAndAgain(teller: { readonly isTaken: boolean }): Promise<void> {
    const { clock, onError, sendCases, sendCaseSets } = this.options
    const { signal } = this.over
    while ((sendCases ?? sendCaseSets) && !signal.aborted) {
      // whoever takes the work over from a program that is gone does not wait first
      let wait = teller.isTaken ? LOOK_MS : SECOND
      try {
        if (teller.isTaken) await this.giveCases()
      } catch (err) {
        if (signal.aborted) return
        wait = MINUTE
        if (!(err instanceof StudioAway)) onError(err)
      }
      await pause(clock, wait, signal).catch(() => {})
    }
  }

  /** Asks for the tests of a package. Null: this Runtime is not connected, or Studio does not know it any more. */
  async askTests(wanted: StudioLinkTestsWanted): Promise<StudioLinkTestsTaken | null> {
    const link = await this.open()
    return link && link.row.refused === null ? link.client.askTests(wanted, this.over.signal) : null
  }

  /** Whether this Runtime has a Studio that listens to it. */
  async isConnected(): Promise<boolean> {
    const link = await this.open()
    return link !== null && link.row.refused === null
  }

  // ── what people hear of it ─────────────────────────────────────────────────

  /** The numbers of a day come every five minutes, and once an hour is enough to say it. */
  private isLeftOut(lines: number, mostOfDay: number): void {
    const now = this.options.clock.now().getTime()
    if (Math.abs(now - this.leftOutAt) < SAY_AGAIN_MS) return
    this.leftOutAt = now
    this.options.say({ event: 'studio_numbers_left_out', lines, mostOfDay })
  }
  private leftOutAt = Number.NEGATIVE_INFINITY

  private isAway({ code, request }: StudioAway): void {
    const now = this.options.clock.now()
    const away = (this.said.away ??= { since: now, at: Number.NEGATIVE_INFINITY })
    if (Math.abs(now.getTime() - away.at) < SAY_AGAIN_MS) return
    away.at = now.getTime()
    this.options.say({ event: 'studio_away', code, awaySeconds: secondsFrom(away.since, now), ...(request !== null && { request }) })
  }

  private async isBack({ row, client }: { row: StudioLinkRow; client: StudioClient }): Promise<void> {
    const { clock, say, store } = this.options
    const now = clock.now()
    if (this.said.away) say({ event: 'studio_back', awaySeconds: secondsFrom(this.said.away.since, now) })
    if (this.said.connected !== row.publicKey) say({ event: 'studio_connected', runtime: row.runtimeId })
    const isFirst = this.said.connected !== row.publicKey
    if (isFirst || this.said.refused !== null) await this.isOver('studio.refused')
    Object.assign(this.said, { away: null, refused: null, connected: row.publicKey })
    await store.asAdministrator((tx) => noteStudioAnswer(tx, row.publicKey, { refused: null, clockBehindMs: client.clockBehindMs }), 'studio.heard')
    const isClockWrong = client.clockBehindMs !== 0
    if (isClockWrong && !this.said.isClockWrong) {
      say({ event: 'studio_clock_wrong', behindSeconds: Math.round(client.clockBehindMs / SECOND) })
      await this.trouble('studio.clock', `${clockWords(client.clockBehindMs)} Times in the record, deadlines and schedules follow the clock of the database, which says about the same. Put both right, for example with NTP. The connection with Studio works all the same.`)
    }
    if (!isClockWrong && (isFirst || this.said.isClockWrong)) await this.isOver('studio.clock')
    this.said.isClockWrong = isClockWrong
  }

  private async isRefused({ code, request }: StudioRefused): Promise<void> {
    const { say, store } = this.options
    const link = this.known
    if (link) await store.asAdministrator((tx) => noteStudioAnswer(tx, link.row.publicKey, { refused: code, clockBehindMs: link.client.clockBehindMs }), 'studio.refused').catch(this.options.onError)
    this.said.away = null
    if (this.said.refused === code) return
    this.said.refused = code
    say({ event: 'studio_refused', code, ...(request !== null && { request }) })
    // Studio is turned off there: nobody here can do anything about it
    if (code !== 'studio_off') await this.trouble('studio.refused', `Studio does not hear this Runtime any more (${code}). ${code === 'runtime_unknown' ? 'Its key was taken back there, or it was removed. Agents work on. To connect it again, make a new code in Studio and run "studio pair".' : 'Agents work on. Run "studio status" on the server.'}`)
  }

  private async isOver(code: string): Promise<void> {
    await this.options.store.asAdministrator((tx) => endTroubleEverywhere(tx, { code, about: {} }), 'studio.over').catch(this.options.onError)
  }

  private async trouble(code: string, message: string): Promise<void> {
    const { areas, store, clock, onError } = this.options
    for (const { id } of areas) await store.inArea(id, (tx) => addTrouble(tx, { code, about: {}, message, at: clock.now() }), 'studio.trouble').catch(onError)
  }
}

/** `The clock of this server is 10 minutes behind the clock of Studio.` */
export function clockWords(behindMs: number): string {
  const minutes = Math.max(1, Math.round(Math.abs(behindMs) / MINUTE))
  return `The clock of this server is ${minutes.toLocaleString('en')} ${minutes === 1 ? 'minute' : 'minutes'} ${behindMs > 0 ? 'behind' : 'ahead of'} the clock of Studio.`
}

/** So many requests of people go in one message, about 1 MB. Studio takes 4. */
const REQUESTS_AT_ONCE = 5 * TOLD_REQUESTS_OF_A_DAY
/** The first of these days that fit into one message, one at least. The others come with the next one. */
function inOneRequest<Day extends Pick<ProofDay, 'requests'>>(days: readonly Day[]): Day[] {
  let requests = 0
  return days.filter((day, i) => (requests += day.requests?.list.length ?? 0) <= REQUESTS_AT_ONCE || i === 0)
}
