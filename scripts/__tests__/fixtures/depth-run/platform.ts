/**
 * A platform that lives in memory, for the tests of `bun run specs:depth` (MSR-2): it knows the routes that a run calls
 * and no other, keeps pages, suggestions and conversations, and gives the answers that a test wrote for the agent.
 */
import { PlatformApiError, ROUTES, type AgentChatMessage, type AgentChatQuestion, type DepthCheck } from '@nexgile/platform-client'
import type { Api, Money } from '../../../specs-depth/run/world.ts'
import type { Host } from '../../../specs-depth/run/run.ts'

export interface Page {
  id: string
  title: string
  kind: string
  /** The spec that it is a document of */
  spec?: string
  parent?: string
  folder?: string
  markdown: string
  revision: number
  createdAt: string
  /** What waits to be accepted */
  waiting: Array<{ id: string; text: string }>
  sources: Array<{ anchor: string; kind: string; name: string; quote: string }>
  threads: Array<{ id: string; kind: string | null; body: string; quote: string | null; byAgent: boolean; asks?: { says: string; answers: string[] } }>
  /** DPH-5: what the second agent does once something was suggested here */
  look?: Look
  /** What the list of cases says of its requirements */
  cases?: Array<{ title: string; cases: Array<{ caseId: string; state: string; reason: string | null; isOutdated?: boolean }> }>
}

/** DPH-5: how a second agent looks whether the pages are complete. `adds`: what it writes below each of them; `looks`: how often the run asks before it is over. */
export interface Look extends Partial<Pick<DepthCheck, 'reason' | 'added' | 'questions' | 'missing' | 'notLooked'>> {
  ends?: DepthCheck['state']
  adds?: string
  looks?: number
  seconds?: number
  usd?: number
}

export interface Answer extends Partial<Omit<AgentChatMessage, 'questions' | 'proposals'>> {
  questions?: AgentChatQuestion[]
  /** Pages that it proposes, as the text of a card */
  pages?: Array<{ title: string; kind: string; markdown: string; spec?: string; refuse?: string }>
  /** Pressing Create makes the page with its text (BIG-2), and not with a suggestion of it */
  withText?: boolean
  /** How often the run looks before the answer is over */
  looks?: number
  look?: Look
  /** The step of Get started that it saves */
  step?: string
  usd?: number
  seconds?: number
}

export interface Area {
  name: string
  pages?: Array<{ title: string; markdown: string; sameAs?: string; refuse?: string }>
  error?: string
  usd?: number
}

export const choice = (id: string, text: string, options: string[], recommended = 0): AgentChatQuestion =>
  ({ id, kind: 'choice', text, options: options.map((label, i) => ({ id: `${id}-${i + 1}`, label })), recommended: `${id}-${recommended + 1}`, other: true }) as AgentChatQuestion

/** What the platform answers when it refuses a request. */
export const refused = (status: number, code: string, message: string, more: { reason?: string; retryAfterSeconds?: number } = {}): PlatformApiError =>
  new PlatformApiError({ status, code: code as never, message, ...(more.reason ? { details: { reason: more.reason } } : {}), ...(more.retryAfterSeconds === undefined ? {} : { retryAfterSeconds: more.retryAfterSeconds }) })

const USER = 'user-1'

export class MadeUpPlatform {
  now = Date.parse('2026-12-30T12:00:00Z')
  /** When the project was made, with its pages of guidance */
  private readonly projectAt = new Date(this.now).toISOString()
  readonly calls: string[] = []
  readonly pages: Page[] = []
  readonly said: Array<{ chatId: string; body: Record<string, unknown> }> = []
  /** What the agent answers next */
  readonly answers: Answer[] = []
  areas: Area[] = []
  /** WHL-1: the features that a long run finds before it writes, for one approval; null: it is cut by folders */
  tree: string[] | null = null
  /** WHL-7: of a product without code: names of `tree` that only the agent has thought of, its questions, and what nobody wrote */
  ofNew: { ideas: string[]; questions: Array<{ id: string; text: string; options: Array<{ label: string }>; recommended: number }>; needs: string[] } | null = null
  readonly leftOut: string[] = []
  /** How often it is looked at while it reads, and whether its budget ends there */
  reads = 1
  pausesWhileReading = false
  /** The versions of the tree that were approved */
  readonly approved: number[] = []
  /** How a long run ends: `done`, or why it pauses */
  pause: string | null = null
  /** `needs` (SOU-4): what an agent finds that the decision needs, once it looked; `casesStop`: so many times it stops first. */
  meeting: { points: Array<{ id: string; text: string; ticked: boolean; page: string; needs?: { criteria: string[]; questions: string[] } }>; stops: number; casesStop?: number } = { points: [], stops: 0 }
  switches: string[] | null = null
  /** What the provider said, and when: a runner tells the same mistake once in ten minutes, so the time stays the first one */
  connectionError: string | null = null
  connectionErrorAt: number | null = null
  step: string | null = null
  usd = 0
  /** What the limit keeps free for the next request */
  nextUsd = 0
  /** Called before each request; a test throws a refusal here */
  before: (id: string, input: never) => void = () => {}
  private readonly chats = new Map<string, AgentChatMessage[]>()
  private readonly looks = new Map<string, number>()
  /** The newest look at each page */
  private readonly lookOf = new Map<string, string>()
  private run: { state: string; started: boolean; budgetUsd: number } | null = null
  private meetingState: 'none' | 'reading' | 'stopped' | 'done' = 'none'
  private casesState: 'waiting' | 'looking' | 'stopped' | 'done' = 'waiting'
  private readonly suggested = new Set<string>()
  private count = 0

  private id(what: string): string {
    return `${what}-${++this.count}`
  }

  page(p: Partial<Page> & { title: string }): Page {
    const made: Page = { id: this.id('page'), kind: 'feature', markdown: '', revision: 2, createdAt: new Date(this.now).toISOString(), waiting: [], sources: [], threads: [], ...p }
    this.pages.push(made)
    return made
  }

  /** The looks of the second agent, each with what it writes once it is over */
  private readonly checks = new Map<string, { check: DepthCheck; look: Look; left: number; writes: (text: string) => void }>()
  private begin(look: Look, writes: (text: string) => void): string {
    const id = this.id('check')
    const { added = look.adds ? 1 : 0, questions = 0, missing = 0, notLooked = 0 } = look
    this.checks.set(id, { look, left: look.looks ?? 2, writes, check: { id, state: 'working', reason: null, pages: 1, requirements: 1, added: 0, changed: 0, questions: 0, told: 0, missing: 0, notLooked: 0, costUsd: null, startedAt: new Date(this.now).toISOString(), endedAt: null } })
    this.checks.get(id)!.look = { ...look, added, questions, missing, notLooked }
    return id
  }
  private endCheck(id: string, state: DepthCheck['state']): DepthCheck {
    const one = this.checks.get(id)!
    if (one.check.endedAt) return one.check
    const { reason = null, added = 0, questions = 0, missing = 0, notLooked = 0, adds, usd = 0, seconds = 40 } = one.look
    this.usd += usd
    if (adds && state === 'done') one.writes(adds)
    one.check = { ...one.check, state, reason, ...(state === 'done' ? { added, questions, missing } : {}), notLooked, costUsd: usd, endedAt: new Date(Date.parse(one.check.startedAt) + seconds * 1_000).toISOString() }
    return one.check
  }

  private message(chatId: string, a: Answer): AgentChatMessage {
    this.usd += a.usd ?? 0
    const id = this.id('answer')
    const createdAt = new Date(this.now).toISOString()
    const finishedAt = new Date(this.now + (a.seconds ?? 30) * 1_000).toISOString()
    this.looks.set(id, a.looks ?? 1)
    if (a.step) this.step = a.step
    const { pages = [], withText = false, looks: _looks, step: _step, look, usd, seconds: _seconds, ...rest } = a
    const proposals = pages.map((p, i) => ({ id: `p${i + 1}`, kind: 'document', summary: p.title, title: p.title, markdown: p.markdown, documentType: p.kind === 'requirements' ? 'spec' : p.kind, applied: null, _: { ...p, withText } }))
    return { id, chatId, role: 'agent', text: 'Here it is.', status: 'done', errorCode: null, seq: 1, proposals, createdAt, finishedAt, stepCount: 1, costUsd: usd ?? 0, ...rest, ...(look ? { look: this.begin(look, (text) => proposals.forEach((p) => (p._.markdown += text))) } : {}) } as unknown as AgentChatMessage
  }

  private messageOf(chatId: string, id: string) {
    return this.chats.get(chatId)!.find((m) => m.id === id)!
  }

  private readonly does: Record<string, (i: { params: Record<string, string>; query: Record<string, unknown>; body: Record<string, any> }) => unknown> = {
    'ai.connections.list': () => ({ items: [{ slug: 'deepseek', lastError: this.connectionError ? { code: this.connectionError, at: new Date((this.connectionErrorAt ??= this.now)).toISOString() } : null }] }),
    'specs.skills.list': () => ({ items: [{ id: 'skill-1', source: 'builtin/get-started' }] }),
    'specs.workflows.get': () => ({ run: this.step ? { step: this.step, updatedAt: new Date(this.now).toISOString() } : null, offer: this.step === null }),
    'specs.agentChats.create': () => {
      const id = this.id('chat')
      this.chats.set(id, [])
      return { chat: { id } }
    },
    'specs.agentChats.get': ({ params }) => ({
      messages: this.chats.get(params.chatId!)!.map((m) => {
        const left = this.looks.get(m.id) ?? 0
        this.looks.set(m.id, left - 1)
        if (left > 0 && m.status !== 'canceled') return { ...m, status: 'streaming', proposals: [], questions: undefined, finishedAt: null, costUsd: null }
        const { look } = m as { look?: string }
        // it begins a moment after the answer
        return look && left < 0 ? { ...m, depth: this.checks.get(look)!.check } : m
      }),
    }),
    'specs.agentChats.send': ({ params, body }) => {
      this.said.push({ chatId: params.chatId!, body })
      const next = this.answers.shift()
      if (!next) throw new Error(`nobody wrote an answer for ${JSON.stringify(body)}`)
      const answer = this.message(params.chatId!, next)
      this.chats.get(params.chatId!)!.push(answer)
      return { messageId: answer.id }
    },
    'specs.agentChats.cancel': ({ params }) => {
      const last = this.chats.get(params.chatId!)!.at(-1)!
      Object.assign(last, { status: 'canceled', questions: undefined, proposals: [] })
      return { canceled: true, message: last }
    },
    'specs.depthCheck.get': ({ params }) => {
      const one = this.checks.get(params.checkId!)!
      return { check: one.left-- > 0 ? one.check : this.endCheck(params.checkId!, one.look.ends ?? 'done'), pages: [] }
    },
    'specs.depthCheck.stop': ({ params }) => this.endCheck(params.checkId!, 'stopped'),
    'specs.depthCheck.ofDocument': ({ params }) => {
      if (!this.hasDepth()) throw refused(403, 'feature_disabled', 'This feature is off.')
      const page = this.pages.find((p) => p.id === params.documentId)!
      if (page.look && page.waiting.length > 0) {
        this.lookOf.set(page.id, this.begin(page.look, (text) => page.waiting.push({ id: this.id('suggestion'), text })))
        delete page.look
      }
      const check = this.lookOf.get(page.id)
      return { check: check ? this.checks.get(check)!.check : null, cases: [], gaps: 0, requirements: 1, mayStart: true, mayStop: false }
    },
    'specs.caseStates.get': ({ params }) => ({ enabled: this.hasDepth(), revision: 1, cases: [], requirements: (this.hasDepth() ? this.pages.find((p) => p.id === params.documentId)!.cases : undefined) ?? [] }),
    'specs.agentChats.steps': () => ({ items: [{ position: 1, name: 'Read brief.md', kind: 'read', state: 'done' }], nextCursor: null }),
    'specs.agentChats.apply': ({ params, body }) => {
      const p = this.messageOf(params.chatId!, params.messageId!).proposals.find((x) => x.id === body.proposalId) as unknown as { applied: unknown; _: { title: string; kind: string; markdown: string; spec?: string; refuse?: string; withText: boolean } }
      if (p.applied) throw refused(409, 'proposal_applied', 'It was applied already.')
      if (p._.refuse) throw refused(409, p._.refuse, 'The name is in use.')
      const { title, kind, markdown, spec, withText } = p._
      const page = this.page({ title, kind, spec, revision: 1, markdown: withText ? markdown : '_What it is._' })
      if (!withText) page.waiting.push({ id: this.id('suggestion'), text: markdown })
      p.applied = { at: new Date(this.now).toISOString() }
      return { proposal: p }
    },
    'specs.suggestions.pendingDocuments': () => ({ documents: this.pages.filter((p) => p.waiting.length > 0).map((p) => ({ documentId: p.id, title: p.title, specName: p.spec ? p.title : null, pending: p.waiting.length, locked: false })) }),
    'specs.suggestions.decide': ({ params }) => {
      const page = this.pages.find((p) => p.id === params.documentId)!
      const decided = page.waiting.splice(0)
      page.markdown = decided.map((s) => s.text).join('\n\n')
      page.revision++
      return { decided, skipped: [] }
    },
    'specs.recovery.list': () => ({ items: this.run ? [{ id: 'run-1', state: this.run.state }] : [] }),
    'specs.recovery.create': ({ body }) => {
      this.run = { state: this.tree ? 'reading' : 'planned', started: false, budgetUsd: body.budgetUsd }
      return { id: 'run-1' }
    },
    'specs.recovery.tree.get': () => ({
      version: 3,
      features: [...this.tree!, 'Left out by somebody'].map((name, i) => ({ id: `f-${i}`, version: 1, parentId: null, approvedAt: null, name, state: i < this.tree!.length && !this.leftOut.includes(name) ? 'in' : 'out', ...(this.ofNew?.ideas.includes(name) ? { idea: 'People expect it.' } : {}) })),
      ...(this.ofNew ? { isNew: true, questions: this.ofNew.questions, needs: this.ofNew.needs } : {}),
    }),
    'specs.recovery.tree.change': ({ body }) => {
      this.leftOut.push(...body.changes.map((c: { id: string }) => this.tree![Number(c.id.slice(2))]!))
      return { version: 4 }
    },
    'specs.recovery.tree.approve': ({ body }) => {
      this.approved.push(body.version)
      this.run!.budgetUsd = body.budgetUsd
      this.startRun()
      return { version: body.version }
    },
    'specs.recovery.get': () => this.recoveryRun(),
    'specs.recovery.start': () => this.startRun(),
    'specs.recovery.continue': () => {
      const { spentUsd, budgetUsd } = this.recoveryRun()
      if (spentUsd >= budgetUsd) throw refused(409, 'recovery_budget_spent', 'The run has spent its budget.')
      if (!this.tree || this.run!.started) return this.startRun()
      this.run!.state = 'reading'
      return this.recoveryRun()
    },
    'specs.recovery.setBudget': ({ body }) => {
      this.run!.budgetUsd = body.budgetUsd
      this.pause = null
      return this.recoveryRun()
    },
    'specs.recovery.pause': () => {
      this.run!.state = 'paused'
      this.pause = 'person'
      return this.recoveryRun()
    },
    'specs.recovery.areas': () => ({ items: this.areas.map((a, i) => ({ ...this.area(a, i), ...(i === 0 ? this.firstArea.shift() : null) })), next: null }),
    'specs.recovery.documents': ({ params }) => {
      const i = Number(params.areaId!.split('-')[1]) - 1
      return { items: (this.areas[i]!.pages ?? []).map((p, n) => ({ kind: 'feature', name: p.title.toLowerCase(), title: p.title, parent: null, created: this.chats.get(`area-${i + 1}`)?.[0]?.proposals[n]?.applied != null, sameAs: p.sameAs ?? null, rulesOpen: 0, chatId: `area-${i + 1}`, chatOf: { id: USER, name: 'Olivia' }, messageId: `area-${i + 1}-m`, proposalId: `p${n + 1}` })) }
    },
    'specs.recovery.sources': () => {
      if (!this.hasDepth()) throw refused(404, 'not_found', 'Not found.')
      return { onPaper: [{ id: 'paper-1', says: 'Gift cards can be paid out', quote: 'paid out in cash', file: { name: '09-paying.md' }, ticket: null }] }
    },
    'specs.meetings.get': () => this.meetingPoints(),
    'specs.meetings.read': () => {
      this.meetingState = 'reading'
      return this.meetingPoints()
    },
    'specs.meetings.cases': () => {
      this.casesState = 'waiting'
      return this.meetingPoints()
    },
    'specs.meetings.suggest': ({ body }) => {
      for (const id of body.points) {
        const point = this.meeting.points.find((p) => p.id === id)!
        this.suggested.add(id)
        for (const text of [point.text, ...(this.hasDepth() ? (point.needs?.criteria ?? []) : [])]) this.pages.find((p) => p.title === point.page)!.waiting.push({ id: this.id('suggestion'), text })
      }
      return this.meetingPoints()
    },
    'specs.agentJobs.get': () => ({ costUsd: 0.02 }),
    'specs.agentJobs.list': () => ({ jobs: this.reading-- > 0 ? [{ kind: 'same_value' }] : [], next: null }),
    'specs.valueChanges.list': () => {
      if (!this.hasDepth()) throw refused(403, 'feature_disabled', 'This feature is off.')
      return { changes: this.pages.some((p) => p.waiting.length > 0) ? [] : this.valueChanges.filter((c) => this.suggested.size > 0 && c.notBefore-- <= 0).map((c) => ({ id: c.id, state: c.state === 'changing' ? this.wrote(c) : c.state })) }
    },
    'specs.valueChanges.get': ({ params }) => {
      const c = this.valueChanges.find((x) => x.id === params.changeId)!
      return { ...c, meaning: c.meaning.length > 1 ? c.meaning.shift() : c.meaning[0] }
    },
    'specs.valueChanges.change': ({ params, body }) => {
      const c = this.valueChanges.find((x) => x.id === params.changeId)!
      for (const id of body.placeIds) c.asked.push(id)
      c.state = 'changing'
      return c
    },
    'specs.contents.get': () => {
      const specs = [...new Set(this.pages.flatMap((p) => p.spec ?? []))]
      const document = (p: Page) => ({ id: p.id, kind: p.kind, title: p.title })
      const folders = [...new Set(this.pages.flatMap((p) => p.folder ?? []))]
      return {
        tree: { folders: folders.map((name) => ({ id: name, name, parentId: null })), places: this.pages.filter((p) => p.folder).map((p) => ({ kind: p.spec ? 'spec' : 'document', id: p.spec ?? p.id, folderId: p.folder! })) },
        documents: this.pages.filter((p) => !p.spec && p.kind !== 'feature').map(document),
        specs: specs.map((id) => ({ id, title: this.pages.find((p) => p.spec === id)!.title, documents: this.pages.filter((p) => p.spec === id).map(document) })),
      }
    },
    'specs.features.tree': () => ({ items: this.pages.filter((p) => p.kind === 'feature').map((p) => ({ id: p.id, title: p.title, parentId: p.parent ?? null })) }),
    'specs.projects.get': () => ({ createdAt: this.projectAt }),
    'specs.document.get': ({ params }) => this.pages.find((p) => p.id === params.documentId)!,
    'specs.sources.list': ({ params }) => ({ items: this.pages.find((p) => p.id === params.documentId)!.sources.map((s) => ({ ...s, anchorGone: false, code: null })), nextCursor: null }),
    'specs.comments.listThreads': ({ params }) => ({
      items: this.pages.find((p) => p.id === params.documentId)!.threads.map((t) => ({ id: t.id, kind: t.kind, byAgent: t.byAgent, ...(t.asks ? { flag: { says: t.asks.says, wrote: '', kept: false, question: t.asks.answers.length === 0 ? null : { answers: t.asks.answers.map((title) => ({ title })) } } } : {}), comments: [{ body: t.body, deletedAt: null }], anchor: t.quote ? { type: 'range', quote: { exact: t.quote } } : { type: 'document' } })),
      nextCursor: null,
    }),
    'specs.openPoints.list': () => ({ items: this.points, nextCursor: null }),
    'specs.designMap.get': () => ({ boxes: this.boxes, arrows: this.boxes.length > 1 ? [{ from: this.boxes[0]!.id, to: this.boxes[1]!.id, word: 'asks' }] : [] }),
    'specs.knowledge.project.list': () => ({ items: this.files.map((f) => ({ id: f.name, name: f.name, folderId: f.folder ?? null })), nextCursor: null }),
    'specs.knowledge.project.folders.list': () => ({ folders: [...new Set(this.files.flatMap((f) => f.folder ?? []))].map((name) => ({ id: name, name, parentId: null })) }),
    'specs.knowledge.text': ({ params, query }) => {
      const lines = this.files.find((f) => f.name === params.fileId)!.text.split('\n')
      const from = Number(query.from ?? 0)
      // two parts at once, as a long file has more than one answer
      return { total: lines.length, parts: lines.slice(from, from + 2).map((text, i) => ({ part: from + i, text })) }
    },
  }

  files: Array<{ name: string; folder?: string; text: string }> = [{ name: 'brief.md', text: '# Invoice approval\nOnly an approver approves.\nNobody approves their own invoice.' }]
  points: unknown[] = []
  boxes: Array<{ id: string; name: string; kind: string; parent: null; line: string | null; state: string }> = []

  private startRun() {
    this.run!.state = 'running'
    if (this.pause === 'person') this.pause = null
    this.run!.started = true
    return this.recoveryRun()
  }

  /** What each look at the areas says of the first one, in place of its end: a try that failed, and the next one at work */
  firstArea: Array<{ state: string; tries: number; startedAt: string | null; lastError?: string | null; finishedAt: string | null }> = []
  private hasDepth = (): boolean => this.switches?.includes('specs.full_depth') ?? false
  private areasDone = 0
  private recoveryRun() {
    const r = this.run!
    if (r.state === 'running') {
      const next = this.areas[this.areasDone]
      if (this.firstArea.length > 1) this.areasDone = 1
      else if (next) {
        this.areasDone++
        this.usd += next.usd ?? 0
        this.chats.set(`area-${this.areasDone}`, [{ ...this.message(`area-${this.areasDone}`, { pages: (next.pages ?? []).map((p) => ({ ...p, kind: 'feature' })) }), id: `area-${this.areasDone}-m` }])
      } else r.state = this.pause ? 'paused' : 'done'
    }
    if (r.state === 'reading' && this.reads-- <= 0) {
      r.state = this.pausesWhileReading ? 'paused' : 'planned'
      if (this.pausesWhileReading) this.pause = 'budget'
      this.pausesWhileReading = false
    }
    const left = r.started || !this.tree ? this.areas.length - this.areasDone : 0
    return {
      id: 'run-1', state: r.state, pause: r.state === 'paused' ? this.pause : null, error: null, areasMark: String(this.areasDone), budgetUsd: r.budgetUsd, spentUsd: this.areas.slice(0, this.areasDone).reduce((sum, a) => sum + (a.usd ?? 0), 0), files: 12, estimate: {},
      areas: { waiting: left, running: 0, done: this.areasDone, failed: 0, left_out: 0 }, allowed: r.state === 'running' ? ['pause', 'stop'] : ['start'],
      ...(this.hasDepth() ? { withSources: true as const } : {}),
      ...(this.tree && r.state !== 'reading' && !(r.state === 'paused' && !r.started) ? { treeVersion: 3 } : {}),
    }
  }

  private area(a: Area, i: number) {
    const isOver = i < this.areasDone
    const made = (this.chats.get(`area-${i + 1}`)?.[0]?.proposals ?? []).filter((p) => p.applied).length
    return {
      id: `area-${i + 1}`, name: a.name, state: !isOver ? 'waiting' : a.error ? 'failed' : 'done', tries: isOver ? 1 : 0, lastError: isOver ? (a.error ?? null) : null, documents: isOver ? (a.pages ?? []).length : 0, created: made, costUsd: isOver ? (a.usd ?? 0) : 0,
      startedAt: isOver ? '2026-12-30T12:00:00Z' : null, finishedAt: isOver ? '2026-12-30T12:03:00Z' : null,
    }
  }

  private meetingPoints() {
    if (this.meetingState === 'reading') {
      this.meetingState = this.meeting.stops > 0 ? 'stopped' : 'done'
      this.meeting.stops--
    } else if (this.meetingState === 'done' && this.casesState !== 'done' && this.casesState !== 'stopped') {
      const stops = this.meeting.casesStop ?? 0
      this.casesState = this.casesState === 'waiting' ? 'looking' : stops > 0 ? 'stopped' : 'done'
      if (this.casesState === 'stopped') this.meeting.casesStop = stops - 1
    }
    const isFound = this.casesState === 'done'
    const needsOf = ({ id, page, needs }: (typeof this.meeting.points)[number]) => ({
      cases: needs && this.hasDepth() ? { state: this.casesState, problem: this.casesState === 'stopped' ? { code: 'turn_failed', reason: null } : null } : null,
      criteria: isFound ? (needs?.criteria ?? []).map((text, i) => ({ id: `${id}-c${i}`, text, problem: null })) : [],
      questions: isFound ? (needs?.questions ?? []).map((text, i) => ({ id: `${id}-q${i}`, text, state: 'open' })) : [],
      place: { type: 'page', documentId: this.pages.find((p) => p.title === page)?.id ?? null },
    })
    return {
      reading: this.meetingState === 'none' ? null : { state: this.meetingState, jobId: 'job-1', problem: this.meetingState === 'stopped' ? { code: 'turn_failed', reason: null } : null },
      points: this.meetingState === 'done' ? this.meeting.points.map((p) => ({ id: p.id, kind: 'change', text: p.text, short: p.text, ticked: p.ticked, maySuggest: p.ticked, result: this.suggested.has(p.id) ? { type: 'suggestion' } : null, problem: null, ...needsOf(p) })) : [],
    }
  }

  /** SOU-3: what the meeting changed, with the other places of it. `meaning`: what each look at it says; `inTheWay`: how often another suggestion beside a place keeps it open. */
  valueChanges: Array<{ id: string; was: string; now: string | null; state: string; notBefore: number; meaning: string[]; asked: string[]; places: Array<{ id: string; name: string; state: string; means: string; way: string | null; reason: string | null; refuses?: string; inTheWay?: number }> }> = []
  /** How often an agent still reads which sentences tell an old rule. */
  reading = 0
  private wrote(c: MadeUpPlatform['valueChanges'][number]): string {
    for (const p of c.places) {
      if (!c.asked.includes(p.id) || p.state !== 'open') continue
      if (p.inTheWay) {
        p.inTheWay--
        continue
      }
      Object.assign(p, p.refuses ? { reason: p.refuses } : { state: p.way === 'suggest' ? 'suggested' : 'changed' })
      if (p.state === 'suggested') this.pages[0]!.waiting.push({ id: this.id('suggestion'), text: `${c.now} (${p.name})` })
    }
    c.state = c.places.some((p) => p.inTheWay !== undefined && p.state === 'open') ? 'open' : 'changed'
    return 'changing'
  }

  readonly api: Api = {
    call: (async (id: string, input: { params?: Record<string, string>; query?: Record<string, unknown>; body?: Record<string, unknown> }) => {
      if (!Object.hasOwn(ROUTES, id)) throw new Error(`the platform has no route ${id}`)
      this.calls.push(id)
      this.now += 100
      this.before(id, input as never)
      const does = this.does[id]
      if (!does) throw new Error(`the made-up platform does not know ${id}`)
      return structuredClone(await does({ params: input.params ?? {}, query: input.query ?? {}, body: input.body ?? {} }))
    }) as unknown as Api['call'],
    download: (async () => new Response('')) as unknown as Api['download'],
  }

  /** A machine on which this platform runs. `limitUsd` works as the recorder's own does. */
  host(runsDir: string, more: Partial<Host> = {}): Host & { said: string[] } {
    const said: string[] = []
    const money = (budgetUsd: number, spentBefore: number): Money & { done(): void } => {
      const first = this.usd
      const spentUsd = () => spentBefore + this.usd - first
      return { spentUsd, over: () => (spentUsd() + this.nextUsd >= budgetUsd ? `The budget of $${budgetUsd.toFixed(2)} is used up` : null), trouble: () => [], done: () => {} }
    }
    return {
      runsDir,
      check: async () => {},
      meterUsd: () => this.usd,
      commit: () => 'abc1234',
      defaultModel: 'deepseek-flash',
      signIn: async () => ({ api: this.api, userId: USER, dispose: async () => {} }),
      makeOrg: async (_api, _model, switches) => {
        this.switches = [...switches]
        return { id: 'org-1', slug: 'depth-1' }
      },
      load: async (_part, _org, without) => {
        if (without.length === 0 && !this.files.some((f) => f.name.endsWith('.vtt'))) this.files.push({ name: 'meeting-10-december.vtt', text: 'From January 5,000 euros.' })
        return { id: 'project-1', key: 'INV', url: 'http://localhost:5180/o/depth-1/specs/INV' }
      },
      money,
      isInterrupted: () => false,
      say: (line) => said.push(line),
      sleep: async (ms) => {
        this.now += ms
      },
      now: () => this.now,
      said,
      ...more,
    }
  }
}
