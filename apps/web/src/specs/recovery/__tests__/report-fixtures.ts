/** WHL-5: the report of a made-up long run, and a service in memory that answers as the platform does. */
import type { PagesToTake, PageToTake, RecoveryReport, RecoveryReportGroup, RecoveryReportKind, RecoveryReportLine, RecoveryReportRun, RecoveryRunSummary } from '@nexgile/platform-client'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { refusedWith, treeId } from './tree-fixtures'

export const AT = '2026-12-30T10:00:00.000Z'
export const KIM = { id: treeId(0xb1), name: 'Kim Fulfilment' }
export const ADAM = { id: treeId(0xb2), name: 'Adam Orders' }
export const ME = { id: treeId(0xe1), name: 'Eddie Editor' }
export const RUN = treeId(0xc1)
export const EARLIER = treeId(0xc2)
export const ORDERS = { title: 'Cancel an order', documentId: treeId(0xd1), pageId: null }
export const BASKET = { title: 'Fill the basket', documentId: treeId(0xd2), pageId: null }
/** A page of the run that nobody took over yet. */
export const RETURNS = { title: 'Send something back', documentId: null, pageId: treeId(0xd3) }

/** A page that somebody took over, or one that waits. */
export const pageAt = (title: string, name: string, documentId: string | null = null): NonNullable<RecoveryReportLine['page']> => ({ title, kind: 'feature', documentId, name, isGone: false, proposal: documentId ? null : { messageId: treeId(0x710), proposalId: 'p2' } })

const groupOf = (kind: RecoveryReportKind): RecoveryReportGroup => (kind === 'missing' || kind === 'unclear' ? 'nobody' : 'differs')
type Made = Partial<RecoveryReportLine> & { n: number; kind: RecoveryReportKind; title: string; paper?: string; code?: string }
export function line({ n, kind, title, paper, code, ...over }: Made): RecoveryReportLine {
  return {
    id: `${groupOf(kind) === 'nobody' ? 'question' : 'promise'}:${treeId(0x100 + n)}`,
    seen: `${n}.0`,
    version: 0,
    group: groupOf(kind),
    kind,
    title,
    sides: [
      ...(paper ? [{ who: 'file' as const, name: 'handbook.md', says: paper, headings: ['Orders', 'Cancel'], file: { id: treeId(0x200 + n), version: 1, passage: treeId(0x300 + n) }, url: null }] : []),
      ...(code ? [{ who: 'code' as const, name: 'cancel-order.ts:48', says: code, headings: [], file: null, url: 'https://github.com/acme/shop/blob/main/cancel-order.ts#L48' }] : []),
    ],
    now: null,
    page: null,
    about: null,
    options: [],
    costs: [],
    reason: null,
    weighedBy: null,
    isMoved: false,
    isNew: false,
    sameAs: null,
    state: 'open',
    asked: null,
    decision: null,
    point: null,
    does: 'decide',
    threadId: null,
    mayKnow: null,
    pages: [],
    change: null,
    ...over,
  }
}

export const LINES: RecoveryReportLine[] = [
  line({ n: 1, kind: 'contradicts', title: 'May a paid order be cancelled?', paper: 'Until it is shipped', code: 'Refused once it is paid', page: pageAt(ORDERS.title, 'cancel-an-order', ORDERS.documentId), pages: [ORDERS], costs: ['money', 'often'], reason: 'Customers ask for their money back every day.', weighedBy: 'agent', now: 'Refused once it is paid' }),
  line({ n: 2, kind: 'contradicts', title: 'One item is missing: does the rest still go out?', paper: 'Yes', code: 'The whole order is cancelled', page: pageAt(BASKET.title, 'fill-the-basket') }),
  line({ n: 3, kind: 'contradicts', title: 'When is the card charged?', paper: 'When the parcel leaves', code: 'When stock is confirmed', pages: [ORDERS, BASKET], isNew: true }),
  line({ n: 4, kind: 'only_on_paper', title: 'Business customers pay by invoice', paper: 'Business customers pay by invoice' }),
  line({ n: 5, kind: 'only_in_code', title: 'An order is limited to 99 pieces', code: 'At most 99 pieces', about: 'Basket' }),
  line({ n: 6, kind: 'contradicts', title: 'How many search results stand on a page?', paper: '20', code: '24', about: 'Search' }),
  line({ n: 7, kind: 'twice', title: '"Return an order" and "Send something back" are the same', does: 'features' }),
  line({ n: 11, kind: 'missing', title: 'Who sets an order to "shipped"?', mayKnow: KIM, sides: [{ who: 'agent', name: null, says: 'The code has the call, no page uses it', headings: [], file: null, url: null }], options: [{ id: 'a', label: 'The warehouse', isRecommended: true }, { id: 'b', label: 'The carrier', isRecommended: false }] }),
  line({ n: 12, kind: 'unclear', title: 'Is there a longest time for a basket?', mayKnow: ADAM }),
  line({ n: 13, kind: 'missing', title: 'What happens to a gift card that nobody uses?' }),
]

const counted = (lines: readonly RecoveryReportLine[]): RecoveryReport['counts'] => {
  const of = (group: RecoveryReportGroup) => {
    const own = lines.filter((l) => l.group === group && l.sameAs === null)
    return { open: own.filter((l) => l.state === 'open').length, asked: own.filter((l) => l.state === 'asked').length, decided: own.filter((l) => l.state === 'decided').length }
  }
  return { differs: of('differs'), nobody: of('nobody') }
}
const RANK = { open: 0, asked: 1, decided: 2 } as const

export function report(over: Partial<RecoveryReport> = {}): RecoveryReport {
  const lines = [...(over.lines ?? LINES)]
  return {
    runId: RUN,
    projectId: treeId(0xa2),
    product: 'The shop',
    isPart: false,
    state: 'done',
    early: null,
    endedAt: AT,
    minutes: 52,
    costUsd: 7.8,
    written: { features: 23, designs: 19, products: 0, requirements: 161, criteria: 1284, edges: 402, parts: 12, taken: 0, waiting: 42, gone: 0 },
    checked: { all: 1284, open: 0, agree: 1250, writtenAgain: 0, toAccept: 0, decided: 12, person: 22, skipped: 0 },
    missing: [],
    leftOut: [{ why: 'plan_only', text: 'Gift cards', files: 3, names: ['docs/gift-cards.md'] }, { why: 'binary', text: null, files: 271, names: [] }, { why: 'plan_only', text: 'An app for the phone', files: 0, names: [] }],
    more: 0,
    closed: 0,
    before: null,
    order: { state: 'weighed', error: null },
    testsUsd: 3.1,
    allowed: ['decide', 'ask', 'order'],
    ...over,
    lines,
    counts: over.counts ?? counted(lines),
  }
}

/** WHL-7: of a product that nobody had built: only the documents can differ, and what was left out are wishes and no files. */
export const newReport = (): RecoveryReport => report({
  newProduct: true,
  lines: LINES.map((l) => ({ ...l, sides: l.sides.filter((s) => s.who !== 'code') })),
  written: { features: 23, designs: 0, products: 4, requirements: 161, criteria: 1284, edges: 402, parts: null, taken: 0, waiting: 27, gone: 0 },
  checked: null,
  missing: [{ what: 'flags', count: 2, names: ['Send an invoice', 'Remind a customer'] }],
  leftOut: [{ why: 'not_wanted', text: 'Paying invoices is not part of the product.', files: 0, names: [] }, { why: 'person', text: null, files: 0, names: ['Export as a table'] }],
  models: [{ step: 'compare', model: 'large-model', insteadOf: null, count: 5 }],
})

export const bigReport = (n: number): RecoveryReport =>
  report({ lines: Array.from({ length: n }, (_, i) => line({ n: i, kind: i % 3 === 2 ? 'missing' : 'contradicts', title: `Difference number ${i + 1}`, ...(i % 3 === 2 ? { mayKnow: KIM } : { paper: `The handbook says ${i}`, code: `The code does ${i + 1}` }) })) })

/** What somebody with a role on a part of the project gets of the same run. */
export const partReport = (): RecoveryReport =>
  report({
    isPart: true,
    minutes: null,
    costUsd: null,
    written: { features: 1, designs: 0, products: 0, requirements: 7, criteria: 41, edges: 12, parts: null, taken: 1, waiting: 0, gone: 0 },
    checked: null,
    leftOut: [],
    testsUsd: null,
    allowed: [],
    lines: LINES.filter((l) => l.page?.documentId === ORDERS.documentId).map((l) => ({ ...l, sides: l.sides.filter((s) => s.who !== 'code'), mayKnow: null, pages: [], isNew: false })),
  })

export const pageToTake = (n: number, over: Partial<PageToTake> = {}): PageToTake => ({ chatId: treeId(0x700), messageId: treeId(0x710), proposalId: `p${n}`, documentType: 'feature', title: `Page ${n}`, summary: '', change: null, under: null, state: 'waits', of: null, sent: null, oneByOne: false, created: null, suggestionIds: [], requirements: 4, criteria: 20, sources: 2, code: 3, checking: 0, isLookedAt: false, flag: null, flags: 0, ...over })
export const runSummary = (id: string, over: Partial<RecoveryRunSummary> = {}): RecoveryRunSummary => ({ id, kind: 'write', state: 'done', createdAt: AT, startedAt: AT, endedAt: AT, ...over }) as RecoveryRunSummary

let next = 0
export class ReportService {
  now: RecoveryReport
  pages: PagesToTake = { projectId: treeId(0xa2), title: null, items: [pageToTake(1), pageToTake(2), pageToTake(3, { flag: { kind: 'contradicts', reason: 'said', anchor: null, text: 'x' } as PageToTake['flag'], flags: 1 })], more: 0, mayTake: true, whoMay: [], take: null }
  runs: RecoveryReportRun[] = [{ runId: RUN, createdAt: AT, endedAt: AT }, { runId: EARLIER, createdAt: '2026-12-12T09:00:00.000Z', endedAt: '2026-12-12T10:00:00.000Z' }]
  /** The finished work of the past (PAS-2): never read, and whether this person may let it be read. */
  past: { reading: { state: string; pause: string | null } | null; repositories: Array<{ fullName: string }>; items: { all: number; takenOver: number }; allowed: string[] } = { reading: null, repositories: [{ fullName: 'acme/shop' }], items: { all: 0, takenOver: 0 }, allowed: ['start'] }
  /** Why the rules are as they are (SOU-5): how many were not compared yet, and whether this person may let them be. */
  reasons: { waiting: number; allowed: string[]; state?: string } = { waiting: 161, allowed: ['compare', 'decide'] }
  readonly calls: Array<{ name: string; body?: unknown }> = []
  before: (name: string) => Promise<'lost' | void> | 'lost' | void = () => {}
  private readonly answered = new Map<string, unknown>()

  constructor(first: RecoveryReport = report()) {
    this.now = first
  }

  put(over: Partial<RecoveryReport>): void {
    const lines = [...(over.lines ?? this.now.lines)].sort((a, b) => RANK[a.state] - RANK[b.state])
    this.now = { ...this.now, ...over, lines, counts: counted(lines) }
  }
  /** What somebody does to a line, here or elsewhere. */
  set(id: string, over: Partial<RecoveryReportLine>): void {
    this.put({ lines: this.now.lines.map((l) => (l.id === id ? { ...l, ...over, seen: `${l.id.slice(-4)}.${++next}` } : l)) })
  }
  /** The agent ends what it writes on the pages. */
  /** The agent is ready; `isWritten`: into the text of a page that nobody took over. */
  written(suggested = 1, isWritten = false): void {
    this.put({ lines: this.now.lines.map((l) => (l.change?.state === 'working' ? { ...l, change: { state: 'done', isWritten, suggested, waiting: isWritten ? 0 : suggested, error: null } } : l)) })
  }

  private seen(id: string, seen: string): RecoveryReportLine {
    const one = this.now.lines.find((l) => l.id === id)
    if (!one) throw refusedWith('conflict', 'report_line_gone')
    if (one.seen !== seen) throw refusedWith('version_conflict')
    return one
  }

  private answer(name: string, body: never): unknown {
    switch (name) {
      case 'specs.recovery.report.runs':
        return { items: this.runs }
      case 'specs.pagesToTake.ofRun':
        return this.pages
      case 'specs.members.list':
        return { items: [KIM, ADAM, ME].map((p) => ({ userId: p.id, displayName: p.name, role: 'editor', addedBy: null, addedAt: AT, updatedAt: AT })), nextCursor: null }
      case 'specs.automations.overview':
        return { lines: [{ id: 'compare', on: false, missing: null, adminsOnly: false, plan: { firstCheck: null }, month: { cost: { each: 0.2, runs: 20, usd: 4, basis: 'usual', mostUsd: 20, withoutPrice: false } } }], canManage: true, canSetRisky: true }
      case 'specs.pastWork.get':
        return this.past
      case 'specs.ruleReasons.get': {
        const { waiting, allowed, state } = this.reasons
        return { check: state ? { state, budgetUsd: 2 } : null, rules: { all: 161, kept: 0, reason: 0, maybe: 0, none: 0, waiting }, wishes: { tickets: 0, requests: 0, changes: 0, fitNone: 0 }, estimate: { lowUsd: 0.4, highUsd: 2.41, measured: false }, enabled: true, allowed }
      }
      case 'specs.automations.switchLine':
        return {}
      case 'specs.recovery.report.get':
        return this.now
      case 'specs.recovery.report.decide': {
        const { line: id, seen, choice, text, optionId, why } = body as { line: string; seen: string; choice: string; text?: string; optionId?: string; why?: string }
        const one = this.seen(id, seen)
        if (choice === 'open') this.set(id, { state: 'open', decision: null, asked: null, change: null })
        else {
          const said = text ?? one.options.find((o) => o.id === optionId)?.label ?? (choice === 'nothing' ? null : (one.sides.find((s) => s.who === (choice === 'code' ? 'code' : 'file'))?.says ?? one.title))
          this.set(id, { state: 'decided', asked: null, point: 7, change: null, decision: { choice: choice as 'paper', text: said, why: why ?? null, by: ME, at: AT, where: 'here' } })
        }
        // those that ask the same and are decided nowhere else follow
        const now = this.now.lines.find((l) => l.id === id)!
        for (const l of this.now.lines.filter((x) => x.sameAs === id && x.does === 'decide')) this.set(l.id, { state: now.state, asked: now.asked, decision: now.decision })
        return this.now
      }
      case 'specs.recovery.report.ask':
        for (const { line: id, seen, personId } of (body as { asks: { line: string; seen: string; personId: string }[] }).asks) {
          this.seen(id, seen)
          this.set(id, { state: 'asked', point: 8, asked: { person: [KIM, ADAM, ME].find((p) => p.id === personId)!, at: AT } })
        }
        return this.now
      case 'specs.recovery.report.order': {
        const { line: id, version, after, costs, reason, apart } = body as { line: string; version: number; apart?: true; after?: string | null; costs?: RecoveryReportLine['costs']; reason?: string | null }
        const one = this.now.lines.find((l) => l.id === id)!
        if (one.version !== version) throw refusedWith('version_conflict')
        if (apart) {
          const rest = this.now.lines.filter((l) => l.id !== id && (l.sameAs === id || l.id === one.sameAs || (one.sameAs !== null && l.sameAs === one.sameAs)))
          if (rest.length === 0) throw refusedWith('conflict', 'report_line_alone')
          const main = rest.find((l) => l.sameAs === null) ?? rest[0]!
          this.put({ lines: this.now.lines.map((l) => (l.id === id ? { ...l, sameAs: null, version: version + 1 } : rest.includes(l) ? { ...l, sameAs: l === main ? null : main.id } : l)) })
          return this.now
        }
        const changed = { ...one, version: version + 1, ...(costs ? { costs, weighedBy: 'person' as const } : {}), ...(reason === undefined ? {} : { reason }), ...(after === undefined ? {} : { isMoved: true }) }
        if (after === undefined) this.put({ lines: this.now.lines.map((l) => (l.id === id ? changed : l)) })
        else {
          const others = this.now.lines.filter((l) => l.id !== id)
          const at = after === null ? others.findIndex((l) => l.group === one.group) : others.findIndex((l) => l.id === after) + 1
          this.put({ lines: [...others.slice(0, at), changed, ...others.slice(at)] })
        }
        return this.now
      }
      case 'specs.recovery.report.change': {
        const { line: id, seen, documentId, pageId } = body as { line: string; seen: string; documentId?: string; pageId?: string }
        this.seen(id, seen)
        if (this.now.lines.some((l) => l.change?.state === 'working' && l.pages.some((p) => (documentId ? p.documentId === documentId : p.pageId === pageId)))) throw refusedWith('conflict', 'report_changing')
        this.put({ lines: this.now.lines.map((l) => (l.id === id ? { ...l, change: { state: 'working', isWritten: false, suggested: 0, waiting: 0, error: null } } : l)) })
        return this.now
      }
      case 'specs.recovery.report.weigh':
        this.put({ order: { state: 'working', error: null } })
        return this.now
      default:
        throw refusedWith('not_found', undefined, 404)
    }
  }

  readonly client = {
    call: async (name: string, input: { body?: unknown }, options?: { idempotencyKey?: string }) => {
      this.calls.push({ name, ...(input.body ? { body: input.body } : {}) })
      const key = options?.idempotencyKey && `${name} ${options.idempotencyKey}`
      const how = await this.before(name)
      const answer = key && this.answered.has(key) ? this.answered.get(key) : this.answer(name, input.body as never)
      if (key) this.answered.set(key, structuredClone(answer))
      if (how === 'lost') throw Object.assign(new Error('the line is gone'), { code: 'network', status: 0 })
      return structuredClone(answer)
    },
  } as unknown as SpecsClient
}
