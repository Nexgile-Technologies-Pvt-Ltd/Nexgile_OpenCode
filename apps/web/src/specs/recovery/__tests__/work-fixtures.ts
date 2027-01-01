/** WHL-4 test data: a long run of a made-up shop while it works, and a service in memory that goes on when it is told to. */
import type { RecoveryHelper, RecoveryRun, RecoveryWork, RecoveryWorkPages, RecoveryWrittenPage } from '@nexgile/platform-client'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { EDDIE, OLIVIA } from '../../parity/__tests__/fixtures'
import { LINES, pageAt, report, ReportService, RUN } from './report-fixtures'
import { run } from './fixtures'
import { refusedWith, treeId } from './tree-fixtures'

export const START = Date.parse('2026-12-31T09:00:00.000Z')
/** So many minutes after the run began. */
export const minute = (n: number): string => new Date(START + n * 60_000).toISOString()
export const areaId = (n: number): string => treeId(0x500 + n)

const NOW = 14
export const helper = (n: number, name: string | null, { startedAt = minute(3), endedAt = null, ...over }: Partial<RecoveryHelper> = {}): RecoveryHelper => ({
  id: areaId(n), areaId: areaId(n), version: 4, kind: 'features', name, state: 'running', doing: { what: 'think', name: null, since: minute(13) }, startedAt, endedAt, workedMs: startedAt ? Date.parse(endedAt ?? minute(NOW)) - Date.parse(startedAt) : 0, pages: 0, wanted: 4, done: 40, failed: 0, error: null, ...over,
})
export const HELPERS: RecoveryHelper[] = [
  helper(3, 'Checkout and orders', { doing: { what: 'write', name: 'Cancel an order', since: minute(13) }, done: 72, pages: 1 }),
  helper(4, 'Grace period, stock, payments and refunds of the shop', { doing: { what: 'file', name: 'interview.md', since: minute(13) }, startedAt: minute(6), done: 55 }),
  helper(5, 'Accounts and sign-in', { doing: { what: 'page', name: 'Sign in with a code', since: minute(13) }, startedAt: minute(9), done: 40 }),
  helper(6, null, { kind: 'map', areaId: null, version: null, doing: { what: 'look', name: null, since: minute(13) }, startedAt: minute(4), done: 64, wanted: null }),
  helper(1, 'Catalogue and search', { state: 'done', doing: null, startedAt: minute(0), endedAt: minute(9), pages: 3, done: 100 }),
  helper(2, 'Basket', { state: 'done', doing: null, startedAt: minute(0), endedAt: minute(6), pages: 1, done: 100 }),
]

export const written = (n: number, title: string, over: Partial<RecoveryWrittenPage> = {}): RecoveryWrittenPage => ({
  id: treeId(0x700 + n), areaId: areaId(1), kind: 'feature', title, documentId: null, name: title.toLowerCase().replace(/\W+/g, '-'), proposal: { messageId: treeId(0x800 + n), proposalId: 'p1' }, state: 'waits', mayRead: true, of: null,
  requirements: 8, criteria: 60, edges: 19, differs: 0, questions: 0, writtenAt: minute(9), ...over,
})
export const PAGES: RecoveryWrittenPage[] = [
  written(1, 'Basket', { areaId: areaId(2), requirements: 9, criteria: 74, edges: 26, differs: 2 }),
  written(2, 'Search by meaning', { requirements: 6, criteria: 41, edges: 17, differs: 1 }),
  written(3, 'Place an order', { areaId: areaId(3), requirements: 5, criteria: 38, edges: 12, questions: 1, state: 'writing' }),
  written(4, 'Browse and filter', { requirements: 8, criteria: 66, edges: 19 }),
  written(5, 'Product page', { requirements: 7, criteria: 52, edges: 14, state: 'taken', documentId: treeId(0x905), proposal: null }),
  written(6, 'How the basket is kept', { areaId: areaId(2), kind: 'system_design', of: treeId(0x701), requirements: 0, criteria: 0, edges: 0, questions: 1 }),
]

export const work = (over: Partial<RecoveryWork> = {}): RecoveryWork => ({
  at: minute(NOW), mark: 'm1', state: 'running', spentUsd: 4.1, rules: { checked: 704, all: 812 }, helpers: HELPERS, more: { waiting: 0, running: 0, done: 0, failed: 0 }, features: { written: 14, all: 23 }, ...over,
})
/** WHL-7: the same for a product that nobody built: its own pages are written first, by the first helper. */
export const newWork = (over: Partial<RecoveryWork> = {}): RecoveryWork =>
  work({
    helpers: [
      helper(1, 'The product itself', { kind: 'product', doing: { what: 'write', name: 'Limits and rules', since: minute(13) }, pages: 3, wanted: 4, done: 75 }),
      helper(2, 'Invoices', { state: 'waiting', doing: null, startedAt: null, done: 0 }),
      helper(9, null, { kind: 'check', areaId: null, version: null, doing: { what: 'check', name: null, since: minute(12) }, wanted: null, done: 0 }),
    ],
    features: { written: 0, all: 6 }, product: { written: 3, all: 4 }, rules: null, ...over,
  })
export const NEW_PAGES: RecoveryWrittenPage[] = [
  written(1, 'Invoices', { requirements: 6, criteria: 51, edges: 20 }),
  written(2, 'Problem', { kind: 'product', name: 'problem', requirements: 0, criteria: 0, edges: 0 }),
  written(3, 'Users', { kind: 'product', name: 'users', requirements: 0, criteria: 0, edges: 0, state: 'taken', documentId: treeId(0x906), proposal: null }),
]
export const pages = (over: Partial<RecoveryWorkPages> = {}): RecoveryWorkPages => ({ mark: 'm1', written: { features: 14, designs: 1, requirements: 97, criteria: 812, edges: 252, differs: 9 }, pages: PAGES, more: 0, ...over })
export const writing = (over: Partial<RecoveryRun> = {}): RecoveryRun =>
  run({ id: RUN, way: 'tree', treeVersion: 3, state: 'running', startedAt: minute(0), budgetUsd: 25, spentUsd: 4.1, areas: { waiting: 0, running: 3, done: 2, failed: 0, left_out: 0 }, pages: { waiting: 6, running: 1, done: 4, failed: 0, left_out: 0 }, allowed: ['plan', 'pause', 'budget', 'stop'], ...over } as Partial<RecoveryRun>)

/** The lines of the report while it works: the questions and the differences of the pages until now. */
export const linesNow = () => LINES.map((l) => (l.page || l.group === 'differs' ? l : { ...l, page: pageAt('Place an order', 'place-an-order') }))

export class WorkService {
  readonly report: ReportService
  /** What was asked for, the newest last; `at`: when it was answered. */
  readonly calls: { name: string; at: number }[] = []
  /** Runs before each answer: throws for a line that is gone, waits for a slow one. */
  before: (name: string) => void | Promise<void> = () => {}

  constructor(
    public work: RecoveryWork,
    public pages: RecoveryWorkPages,
  ) {
    this.report = new ReportService(report({ state: 'running', early: null, missing: [], order: { state: 'guessed', error: null }, lines: linesNow() }))
  }

  /** The run goes on: another value of its mark when a page is new. */
  step(next: Partial<RecoveryWork>, newPages?: Partial<RecoveryWorkPages>): number {
    const mark = newPages ? `m${Number(this.work.mark.slice(1)) + 1}` : this.work.mark
    this.work = { ...this.work, ...next, mark }
    if (newPages) this.pages = { ...this.pages, ...newPages, mark }
    return performance.now()
  }

  /** One helper is stopped, or put into the line again. */
  readonly presses: { areaId: string; body: { version: number; stopped?: true; leftOut?: false } }[] = []
  private async press({ params, body }: { params: { areaId: string }; body: { version: number; stopped?: true; leftOut?: false } }) {
    this.presses.push({ areaId: params.areaId, body })
    await this.before('specs.recovery.updateArea')
    const now = this.work.helpers.find((h) => h.areaId === params.areaId)
    if (!now) throw refusedWith('not_found', undefined, 404)
    if (now.version !== body.version) throw refusedWith('version_conflict')
    const next = body.stopped ? { state: 'failed' as const, error: 'canceled', failed: 1, doing: null, endedAt: this.work.at } : { state: 'waiting' as const, error: null, failed: 0, doing: null, endedAt: null }
    this.step({ helpers: this.work.helpers.map((h) => (h === now ? { ...h, ...next, version: now.version! + 1 } : h)) })
    return {}
  }

  readonly client = {
    call: async (name: string, input: { body?: unknown }, options?: { idempotencyKey?: string }) => {
      if (name === 'specs.recovery.updateArea') return this.press(input as never)
      if (!name.startsWith('specs.recovery.work.')) return (this.report.client as unknown as { call(n: string, i: unknown, o?: unknown): Promise<unknown> }).call(name, input, options)
      await this.before(name)
      this.calls.push({ name, at: performance.now() })
      // an hour of looks is no reason to keep all of them
      if (this.calls.length > 500) this.calls.splice(0, 250)
      if (name === 'specs.recovery.work.get') return structuredClone(this.work)
      if (name === 'specs.recovery.work.pages') return structuredClone(this.pages)
      throw refusedWith('not_found', undefined, 404)
    },
  } as unknown as SpecsClient
}

/** A run of so many families: six have a card, the others are counted. */
export function manyBranches(n: number): RecoveryWork {
  const running = Math.min(6, n)
  return work({ helpers: HELPERS.slice(0, Math.min(6, n)).map((h, i) => (i < running && h.state === 'done' ? { ...h, state: 'running' as const, endedAt: null, doing: { what: 'code' as const, name: 'src/search', since: minute(13) } } : h)), more: { waiting: Math.max(0, n - 26), running: 0, done: Math.min(20, Math.max(0, n - 6)), failed: 0 } })
}
export const manyPages = (n: number): RecoveryWrittenPage[] => Array.from({ length: n }, (_, i) => written(0x100 + i, `Page ${i + 1} of the shop`, { differs: i < 40 ? 1 : 0 }))
export { EDDIE, OLIVIA, RUN }
