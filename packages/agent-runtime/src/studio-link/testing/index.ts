/**
 * A Studio for tests (STU-12): it looks at each signature as platform-api does, holds a question until there is something new, and gives an
 * order again when nobody speaks of it. Names of headers and the signed text are written a second time here, from the words of the protocol.
 * The tests with the real Studio are beside it, in `apps/platform-api/src/studio/runtimes`.
 */
import { createHash, createPublicKey, verify } from 'node:crypto'
import type { GroupsProgress, ImproveProgress } from '@nexgile/agent-spec/improve'
import { readDesignFile } from '@nexgile/agent-spec/mail-designs'
import { packPackage } from '@nexgile/agent-spec/release'
import type { RoundProgress } from '@nexgile/agent-spec/simulate'
import { digestOfDesigns, STUDIO_LINK_LIMITS, StudioLinkSources, StudioLinkSourceTables, type StudioLinkSourceTable, StudioLinkUse, type StudioLinkUseDay, type StudioLinkMailDesign, type StudioLinkAgent, type StudioLinkAgentDay, type StudioLinkAgents, type StudioLinkAnswer, type StudioLinkAsk, type StudioLinkCase, StudioLinkCaseSet, type StudioLinkDay, type StudioLinkNow, type StudioLinkOrder, type StudioLinkProofDay, type StudioLinkProofDays, type StudioLinkTestsTaken, type StudioLinkTestsWanted, type StudioLinkReleases, type StudioLinkRules, type StudioLinkShare, takesOrder, TryProgress, type TrySaid } from '@nexgile/agent-spec/studio-link'
import type { Clock } from '../../contracts/index.ts'
import type { Fetch } from '../../http/index.ts'

const LINK = '/api/v1/studio-link'
const LEASE_MS = 90_000
const CLOCK_MS = 5 * 60_000
const WAIT_MS = 25_000

export interface SeenRequest {
  method: string
  url: string
  headers: Record<string, string>
  body: string
}

interface Waiting {
  order: StudioLinkOrder
  takenUntil: number | null
  tries: number
}

const refuse = (status: number, code: string, details?: unknown) => Response.json({ error: { code, message: 'x', ...(details !== undefined && { details }) } }, { status })
export const DRAFT = packPackage(new Map([['agent-package.yaml', new TextEncoder().encode('id: refunds\ntitle: Refunds\nversion: 0.1.0\n')]]))

export class MadeUpStudio {
  /** The codes that work, each once, and the name of the organisation that comes with it. */
  readonly codes = new Map<string, string>([['AAAA-BBBB-CCCC-DDDD', 'Acme GmbH']])
  readonly keys = new Map<string, string>()
  readonly seen: SeenRequest[] = []
  readonly asked: StudioLinkAsk[] = []
  readonly answers = new Map<string, StudioLinkAnswer[]>()
  /** What came of tries while they ran, by order. */
  readonly progress = new Map<string, TryProgress[]>()
  /** What came of rounds of simulated users while they ran, by order. */
  readonly rounds = new Map<string, RoundProgress[]>()
  /** What the orders `groups` and `improve` told while they ran, by order. */
  readonly improving = new Map<string, Array<GroupsProgress | ImproveProgress>>()
  /** What somebody handed in for tries, by its number. */
  readonly handedIn = new Map<string, Uint8Array>()
  /** The drafts of orders; without one, `DRAFT`. */
  readonly drafts = new Map<string, Uint8Array>()
  private readonly saying = new Map<string, unknown[]>()
  /** The numbers, by day, area and package: the last ones hold. */
  readonly days = new Map<string, StudioLinkDay>()
  /** The same of agents, and the last list of each area. */
  readonly agentDays = new Map<string, StudioLinkAgentDay>()
  readonly agents = new Map<string, StudioLinkAgent[]>()
  /** What each Runtime told of its areas (OBS-5), the last word of each. */
  readonly areasNow = new Map<string, StudioLinkNow>()
  /** False: it is older than that message. */
  knowsNow = true
  /** What the record of each area held on a day (GRD-1), by day and area: the last ones hold. */
  readonly proofDays = new Map<string, StudioLinkProofDay>()
  /** False: it is older than that message. */
  knowsProofs = true
  /** The use of a day in an area (SEE-4), by day and area: the last ones hold. */
  readonly useDays = new Map<string, StudioLinkUseDay>()
  /** False: it is older than that message. */
  knowsUse = true
  /** The databases of each Runtime as it told them last (CMP-3), and the tables of each when all its pages were here. */
  readonly sources = new Map<string, StudioLinkSources>()
  readonly sourceTables = new Map<string, { digest: string; isCut: boolean; tables: StudioLinkSourceTable[] }>()
  knowsSources = true
  sourcesSecret = { id: 'first', key: Buffer.alloc(32, 7).toString('base64url') }
  /** Whose tables it asks for with the next message. */
  wantsTables: Array<{ area: string; connection: string }> = []
  private readonly pagesOfSources = new Map<string, StudioLinkSourceTable[]>()
  /** A budget of a unit counts what the models cost in every Runtime. */
  countsCost = false
  /** False: it is older than the message about agents. */
  knowsAgents = true
  /** Tests that somebody at a Runtime wants again, each time that one came. */
  readonly testsWanted: StudioLinkTestsWanted[] = []
  /** The newest version of the project of a package. It is ordered for whoever wants its tests. Without one no project has the package. */
  readonly projects = new Map<string, Uint8Array>()
  /** What it says to one in place of ordering them. `older`: it knows no such message. `lost`: it orders them, and its answer does not arrive. */
  saysToTests: StudioLinkTestsTaken | 'older' | 'lost' | null = null
  /** Tests out of real cases, each time that one came. */
  readonly cases: StudioLinkCase[] = []
  /** Parts of sets of them, each time that one came. */
  readonly caseSets: StudioLinkCaseSet[] = []
  /** What it says to one: null takes it, a word does not. `older`: it knows no such message. */
  saysToCases: string | null | 'older' = null
  /** So long after it has one, it says so: long enough to kill a program between the two. */
  casesTakeMs: () => number = () => 0
  releases: StudioLinkReleases = { digest: 'e'.repeat(64), releases: [] }
  /** What the units say. Null: it is older than they are, or nobody has said anything. */
  rules: StudioLinkRules | null = null
  /** The shares in the limits of units, for each Runtime that says how its limits stand. */
  shares: StudioLinkShare[] = []
  readonly files = new Map<string, Uint8Array>()
  /** The newest version of the organisation's content rules (SAF-1), and the files of all. */
  contentRules: { number: number; digest: string } | null = null
  readonly ruleFiles = new Map<string, Uint8Array>()
  /** The designs for emails that are in use (STP-3), with their files by the digests. Null: this Studio is older than they are. */
  mailDesigns: { digest: string; designs: StudioLinkMailDesign[] } | null = null
  readonly designFiles = new Map<string, Uint8Array>()
  /** What it does instead of its work: `away` cuts the line, a number is the status of an empty answer, a function answers itself. */
  does: 'work' | 'away' | number | ((request: SeenRequest) => Response | null) = 'work'
  /** Questions that stay open for longer than this are cut by something on the way. */
  cutsAfterMs = Number.POSITIVE_INFINITY
  /** False: a Studio from before orders that wait stood beside those that work. */
  takesWaiting = true
  /** How far its clock is ahead of the test's. */
  aheadMs = 0
  /** Lines of numbers that it has room for on one day. */
  linesOfDay = Number.POSITIVE_INFINITY
  /** Questions that are open now. */
  open = 0
  private readonly waiting = new Map<string, Waiting>()
  private readonly stopped = new Set<string>()
  private readonly nonces = new Set<string>()
  private news = new AbortController()

  constructor(private readonly clock: Clock) {}

  /** The way to it: hand it to the program as its `fetch`. */
  readonly fetch: Fetch = async (input, init) => {
    const request = new Request(input as string, init as RequestInit)
    if (init?.signal) init.signal.throwIfAborted()
    return this.answer(request, init?.signal ?? undefined)
  }

  /** The same Studio on a port, for a program of its own process. */
  serve(port = 0): { url: string; stop(): Promise<void> } {
    const server = Bun.serve({ port, hostname: '127.0.0.1', idleTimeout: 60, fetch: (request) => this.answer(request, request.signal).catch(() => new Response(null, { status: 502 })) })
    return { url: `http://127.0.0.1:${server.port}`, stop: () => server.stop(true) }
  }

  /** What a person says to an order at work. Gives its number. */
  say(order: string, what: TrySaid | object): number {
    const all = this.saying.get(order) ?? []
    all.push(what)
    this.saying.set(order, all)
    this.tell()
    return all.length
  }

  order(order: StudioLinkOrder, draft?: Uint8Array): string {
    if (draft) this.drafts.set(order.id, draft)
    this.waiting.set(order.id, { order, takenUntil: null, tries: 0 })
    this.tell()
    return order.id
  }

  /** An order that another program has had: with what that one told, as `goingOn` of the real Studio (apps/platform-api/src/studio/rounds/told.ts, and improve/told.ts). */
  private goingOn(order: StudioLinkOrder): StudioLinkOrder {
    if (order.do === 'groups' || order.do === 'improve') {
      const last = this.improving.get(order.id)?.at(-1)
      if (order.do === 'groups') return last && 'groups' in last ? { ...order, groups: { ...order.groups, spentUsd: last.spentUsd } } : order
      return last && 'improve' in last ? { ...order, improve: { ...order.improve, state: last.improve } } : order
    }
    if (order.do !== 'simulate') return order
    const told = this.rounds.get(order.id) ?? []
    const done = [...new Map(told.flatMap(({ talks }) => talks).map((talk) => [talk.place, talk])).values()].map(({ place, result, failures }) => ({ place, wrong: result === 'not_good' ? (failures[0]?.message ?? null) : null }))
    const spentUsd = told.map(({ spentUsd }) => spentUsd).toSorted((a, b) => Number(b) - Number(a))[0] ?? '0'
    return { ...order, round: { ...order.round, done, spentUsd } }
  }

  /** Nobody waits for it any more. */
  stopOrder(id: string): void {
    if (this.waiting.get(id)?.takenUntil) this.stopped.add(id)
    this.waiting.delete(id)
    this.tell()
  }

  /** The time of every program with an order is over: the next question gets it. */
  endLeases(): void {
    for (const one of this.waiting.values()) if (one.takenUntil !== null) one.takenUntil = 0
    this.tell()
  }

  /** The units say something else now. */
  rule(sets: StudioLinkRules['sets'], budgets: StudioLinkRules['budgets'] = [], limits?: StudioLinkRules['limits']): void {
    this.rules = { digest: createHash('sha256').update(JSON.stringify([sets, budgets, limits])).digest('hex'), sets, budgets, ...(limits && { limits }) }
    this.tell()
  }

  /** A Runtime may use so much of the limits of units now. The first number of a share is 1, and another share has a higher one. */
  share(shares: StudioLinkShare[]): void {
    this.shares = shares
    this.tell()
  }

  /** `keys`: with which the organisation signs. Left out: this Studio is older than that. */
  publish(releases: StudioLinkReleases['releases'], keys?: StudioLinkReleases['keys']): void {
    this.releases = { digest: createHash('sha256').update(JSON.stringify([releases, keys])).digest('hex'), releases, ...(keys && { keys }) }
    this.tell()
  }

  offerRules(number: number, digest: string, file: Uint8Array): void {
    this.contentRules = { number, digest }
    this.ruleFiles.set(digest, file)
    this.tell()
  }

  /** What stands in use from now on: a design that is not among them was deleted. */
  async offerDesigns(...files: Uint8Array[]): Promise<void> {
    const designs = await Promise.all(files.map(async (file) => {
      const { id, title, number, digest } = (await readDesignFile(file))!
      this.designFiles.set(digest, file)
      return { id, title, number, digest }
    }))
    this.mailDesigns = { digest: await digestOfDesigns(designs), designs }
    this.tell()
  }

  takeKeyBack(runtimeId: string): void {
    this.keys.delete(runtimeId)
    this.tell()
  }

  private tell(): void {
    this.news.abort()
    this.news = new AbortController()
  }
  private now(): number {
    return this.clock.now().getTime() + this.aheadMs
  }

  private async answer(request: Request, signal?: AbortSignal): Promise<Response> {
    const body = await request.text()
    const seen: SeenRequest = { method: request.method, url: request.url, headers: Object.fromEntries(request.headers), body }
    this.seen.push(seen)
    if (this.does === 'away') throw Object.assign(new Error('made-up: no line'), { code: 'ConnectionRefused' })
    if (typeof this.does === 'number') return new Response(null, { status: this.does, ...(this.does >= 300 && this.does < 400 && { headers: { location: 'https://elsewhere.example.com/' } }) })
    if (typeof this.does === 'function') {
      const own = this.does(seen)
      if (own) return own
    }
    const path = new URL(request.url).pathname
    if (path === `${LINK}/pair`) return this.pair(body)
    const id = request.headers.get('x-nexgile-runtime') ?? ''
    const [time, nonce, digest, signature] = ['time', 'nonce', 'digest', 'signature'].map((name) => request.headers.get(`x-nexgile-${name}`) ?? '')
    const publicKey = this.keys.get(id)
    if (!publicKey) return refuse(401, 'unauthenticated', { reason: 'runtime_unknown' })
    const text = ['nexgile-studio-link-1', request.method, path, time, nonce, digest].join('\n')
    const isRight = verify(null, Buffer.from(text), createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: publicKey }, format: 'jwk' }), Buffer.from(signature!, 'base64url'))
    if (!isRight || digest !== createHash('sha256').update(body).digest('hex')) return refuse(401, 'unauthenticated', { reason: 'signature_invalid' })
    if (Math.abs(this.now() - Number(time)) > CLOCK_MS) return refuse(401, 'unauthenticated', { reason: 'clock', time: this.now() })
    if (this.nonces.has(nonce!)) return refuse(401, 'unauthenticated', { reason: 'replayed' })
    this.nonces.add(nonce!)
    if (path === `${LINK}/ask`) return this.ask(JSON.parse(body) as StudioLinkAsk, id, signal)
    if (path === `${LINK}/numbers`) {
      let leftOut = 0
      for (const line of (JSON.parse(body) as { days: StudioLinkDay[] }).days) {
        const key = `${line.day} ${line.area} ${line.package}`
        if (this.days.has(key) || [...this.days.values()].filter(({ day }) => day === line.day).length < this.linesOfDay) this.days.set(key, line)
        else leftOut++
      }
      return leftOut > 0 ? Response.json({ leftOut }) : new Response(null, { status: 204 })
    }
    if (path === `${LINK}/now` && this.knowsNow) {
      this.areasNow.set(id, JSON.parse(body) as StudioLinkNow)
      return Response.json(this.countsCost ? { costCounts: true } : {})
    }
    if (path === `${LINK}/agents` && this.knowsAgents) {
      const { days, areas } = JSON.parse(body) as StudioLinkAgents
      for (const line of days) this.agentDays.set(`${line.day} ${line.area} ${line.package} ${line.agent}`, line)
      for (const { id, agents } of areas) this.agents.set(id, agents)
      return new Response(null, { status: 204 })
    }
    if (path === `${LINK}/proofs`) {
      if (!this.knowsProofs) return refuse(404, 'not_found')
      for (const line of (JSON.parse(body) as StudioLinkProofDays).days) this.proofDays.set(`${line.day} ${line.area}`, line)
      return new Response(null, { status: 204 })
    }
    if (path === `${LINK}/use`) {
      if (!this.knowsUse) return refuse(404, 'not_found')
      const said = StudioLinkUse.safeParse(JSON.parse(body))
      if (!said.success) return refuse(400, 'validation_failed')
      for (const day of said.data.days) this.useDays.set(`${day.day} ${day.area}`, day)
      return new Response(null, { status: 204 })
    }
    if (path === `${LINK}/sources` && this.knowsSources) {
      const said = StudioLinkSources.parse(JSON.parse(body))
      if (said.areas.length > 0 && said.secret !== this.sourcesSecret.id) return Response.json({ secret: this.sourcesSecret })
      this.sources.set(id, said)
      return Response.json(this.wantsTables.length > 0 ? { wants: this.wantsTables } : {})
    }
    if (path === `${LINK}/source-tables` && this.knowsSources) {
      const { area, connection, digest, from, of, isCut, tables } = StudioLinkSourceTables.parse(JSON.parse(body))
      const key = `${area} ${connection}`
      if (this.sourceTables.get(key)?.digest === digest) return Response.json({ goOn: false })
      const all = [...(from === 0 ? [] : (this.pagesOfSources.get(key) ?? [])), ...tables]
      this.pagesOfSources.set(key, all)
      if (from + tables.length < of) return Response.json({ goOn: true })
      if (all.length === of) this.sourceTables.set(key, { digest, isCut, tables: all })
      return Response.json({ goOn: false })
    }
    if (path === `${LINK}/cases` && this.saysToCases !== 'older') {
      this.cases.push(JSON.parse(body) as StudioLinkCase)
      await Bun.sleep(this.casesTakeMs())
      return Response.json({ problem: this.saysToCases })
    }
    if (path === `${LINK}/case-sets` && this.saysToCases !== 'older') {
      this.caseSets.push(StudioLinkCaseSet.parse(JSON.parse(body)))
      await Bun.sleep(this.casesTakeMs())
      return Response.json({ problem: this.saysToCases })
    }
    if (path === `${LINK}/tests` && this.saysToTests !== 'older') {
      const wanted = JSON.parse(body) as StudioLinkTestsWanted
      this.testsWanted.push(wanted)
      if (this.saysToTests !== null && this.saysToTests !== 'lost') return Response.json(this.saysToTests)
      const draft = this.projects.get(wanted.package)
      if (!draft) return Response.json({ problem: 'package_unknown' })
      if (!this.waiting.has(wanted.id)) this.order({ do: 'tests', id: wanted.id, link: 1, area: wanted.area, tests: null, times: 1 }, draft)
      return this.saysToTests === 'lost' ? new Response(null, { status: 502 }) : Response.json({ problem: null })
    }
    const [, kind, name, what] = /^\/api\/v1\/studio-link\/(releases|orders|content-rules|mail-designs)\/([^/]+)(?:\/(package|answer|progress|files\/[^/]+))?$/.exec(path) ?? []
    if (kind === 'releases') return this.files.has(name!) ? new Response(this.files.get(name!)) : refuse(404, 'not_found')
    if (kind === 'content-rules') return this.ruleFiles.has(name!) ? new Response(this.ruleFiles.get(name!)) : refuse(404, 'not_found')
    if (kind === 'mail-designs') return this.designFiles.has(name!) ? new Response(this.designFiles.get(name!)) : refuse(404, 'not_found')
    const order = this.waiting.get(name ?? '')
    const handedIn = /\/files\/([^/]+)$/.exec(path)?.[1]
    if (handedIn !== undefined) return order?.takenUntil && this.handedIn.has(handedIn) ? new Response(this.handedIn.get(handedIn)) : refuse(404, 'not_found')
    // an order for a judge, or about marked cases, is about no draft
    if (what === 'package') return order?.takenUntil && order.order.do !== 'judge' && order.order.do !== 'classify' ? new Response(this.drafts.get(name!) ?? (DRAFT.ok ? DRAFT.archive : null)) : refuse(404, 'not_found')
    if (what === 'progress') {
      // of an order that was stopped it hears how it ended
      const isTaken = order?.takenUntil || this.stopped.has(name!)
      const told = JSON.parse(body) as TryProgress | RoundProgress | GroupsProgress | ImproveProgress
      if (isTaken && 'talks' in told) this.rounds.set(name!, [...(this.rounds.get(name!) ?? []), told])
      else if (isTaken && ('groups' in told || 'improve' in told)) this.improving.set(name!, [...(this.improving.get(name!) ?? []), told])
      // the real one refuses what it cannot read, and then the whole try is over
      else if (!TryProgress.safeParse(told).success) return refuse(400, 'validation_failed')
      else if (isTaken) this.progress.set(name!, [...(this.progress.get(name!) ?? []), told as TryProgress])
      return new Response(null, { status: 204 })
    }
    if (what === 'answer') {
      if (order?.takenUntil) {
        this.answers.set(name!, [...(this.answers.get(name!) ?? []), JSON.parse(body) as StudioLinkAnswer])
        this.waiting.delete(name!)
      }
      return new Response(null, { status: 204 })
    }
    return refuse(404, 'not_found')
  }

  private pair(body: string): Response {
    const { code, publicKey } = JSON.parse(body) as { code: string; publicKey: string }
    const organization = this.codes.get(code)
    if (!organization) return refuse(400, 'validation_failed', [{ path: 'code', message: 'x', reason: 'code_invalid' }])
    this.codes.delete(code)
    const runtimeId = crypto.randomUUID()
    this.keys.set(runtimeId, publicKey)
    return Response.json({ runtimeId, name: 'Plant Nürnberg', organization })
  }

  private async ask(ask: StudioLinkAsk, runtimeId: string, signal?: AbortSignal): Promise<Response> {
    this.asked.push(ask)
    this.open++
    const line = AbortSignal.any([...(signal ? [signal] : [])])
    const since = this.clock.now().getTime()
    const cutAt = since + this.cutsAfterMs
    // one from before `waiting` reads past it
    const named = [...ask.busy, ...(this.takesWaiting ? (ask.waiting ?? []) : [])]
    try {
      for (const id of named) {
        const order = this.waiting.get(id)
        if (order?.takenUntil) order.takenUntil = this.clock.now().getTime() + LEASE_MS
      }
      for (;;) {
        if (!this.keys.has(runtimeId)) return refuse(401, 'unauthenticated', { reason: 'runtime_unknown' })
        const now = this.clock.now().getTime()
        const stopped = named.filter((id) => !this.waiting.get(id)?.takenUntil)
        const orders: StudioLinkOrder[] = []
        for (const one of this.waiting.values()) {
          if (orders.length >= ask.free || named.includes(one.order.id) || !takesOrder(ask.takes, one.order.do)) continue
          if (one.takenUntil !== null && one.takenUntil >= now) continue
          Object.assign(one, { takenUntil: now + LEASE_MS, tries: one.tries + 1 })
          orders.push(one.tries > 1 ? this.goingOn(one.order) : one.order)
        }
        const releases = ask.takes.includes('releases') && ask.releases !== this.releases.digest && !(ask.releases === null && this.releases.releases.length === 0 && !this.releases.keys?.length) ? this.releases : null
        const rules = ask.takes.includes('rules') && this.rules !== null && ask.rules !== this.rules.digest ? this.rules : null
        const said = named.flatMap((order) => (this.saying.get(order) ?? []).flatMap((what, index) => (index + 1 > (ask.heard?.find((one) => one.order === order)?.number ?? 0) ? [{ order, number: index + 1, what }] : [])))
        const contentRules = ask.contentRules && this.contentRules && ask.contentRules.heard !== this.contentRules.digest ? this.contentRules : null
        const mailDesigns = ask.mailDesigns && this.mailDesigns && ask.mailDesigns.heard !== this.mailDesigns.digest ? this.mailDesigns.designs : null
        const shares = ask.limits && (rules || this.shares.some(({ id, number }) => ask.limits!.find((one) => one.id === id)?.number !== number)) ? this.shares : null
        if (orders.length + stopped.length + said.length > 0 || releases || rules || shares || contentRules || mailDesigns || !ask.wait || now >= since + WAIT_MS) return Response.json({ orders, ...(this.takesWaiting && ask.waiting && { waiting: STUDIO_LINK_LIMITS.waiting }), stopped, said, releases, ...(rules && { rules }), ...(shares && { shares }), ...(contentRules && { contentRules }), ...(mailDesigns && { mailDesigns }) })
        const until = new Date(Math.min(since + WAIT_MS, cutAt))
        await this.clock.waitUntil(until, AbortSignal.any([this.news.signal, line])).catch(() => {})
        line.throwIfAborted()
        if (this.clock.now().getTime() >= cutAt) throw Object.assign(new Error('made-up: cut'), { code: 'ECONNRESET' })
      }
    } finally {
      this.open--
    }
  }
}
