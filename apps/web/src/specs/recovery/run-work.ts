/**
 * WHL-4: a long run while it works, as its page shows it (WritingBoard.tsx): what is read when, the words for what a helper does, how far the
 * run is, and what needs a person. Without a browser, so that it is tested alone.
 */
import type { RecoveryDoing, RecoveryHelper, RecoveryReport, RecoveryReportLine, RecoveryRun, RecoveryWork, RecoveryWorkPages, RecoveryWrittenPage } from '@nexgile/platform-client'
import { isCheckRun, pagesOf } from './model'
import type { TodoState, TodoStep } from './product-tree'
import { standing } from './run-report'

/** Two looks and an answer are less than the two seconds that the page may be behind. */
export const WORK_REFRESH_MS = 1_250
/** Nothing can be new while it is paused, but what people do with it. */
export const PAUSED_WORK_REFRESH_MS = 10_000
/** A look that fails now and then is nobody's concern; two in a row are said. */
const FAILS_BEFORE_SAID = 2

/** Whether the page shows the run as it is written: from its start until it is over. */
export const isBeingWritten = (run: (Pick<RecoveryRun, 'state' | 'kind' | 'startedAt'> & { reading?: RecoveryRun['reading'] }) | null): boolean =>
  run !== null && !isCheckRun(run) && run.startedAt !== null && run.reading === undefined && (run.state === 'running' || run.state === 'paused')

// ---- what is read ----

export interface RunWorkApi {
  work(): Promise<RecoveryWork>
  pages(): Promise<RecoveryWorkPages>
}
export interface RunWorkView {
  work: RecoveryWork | null
  pages: RecoveryWorkPages | null
  /** When it was last heard of (the clock of this computer), once it is not any more. */
  goneSince: number | null
  /** What the last look found in place of an answer: the first one, or one that `goneSince` counts from. */
  error: unknown
}

/**
 * Looks at the run, and reads its pages when they changed. One look at a time: a slow answer is waited for. Every look puts something new in the
 * place of the old, so an hour of it is as large as a minute.
 */
export class RunWorkStore {
  private view: RunWorkView = { work: null, pages: null, goneSince: null, error: null }
  private readonly listeners = new Set<() => void>()
  private reading: Promise<void> | null = null
  private fails = 0
  private heard: number | null = null

  constructor(
    private readonly api: RunWorkApi,
    private readonly now: () => number = Date.now,
    /** The pages or the lines of the report are others than before. */
    private readonly onChanged: () => void = () => {},
  ) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  readonly get = (): RunWorkView => this.view
  private set(next: Partial<RunWorkView>): void {
    this.view = { ...this.view, ...next }
    this.listeners.forEach((listener) => listener())
  }

  /** One look at a time: who asks while one is on its way waits for that one. */
  read(): Promise<void> {
    return (this.reading ??= this.look().finally(() => {
      this.reading = null
    }))
  }
  /** What a press changed: a look that is on its way can be from before it. */
  async readAnew(): Promise<void> {
    await this.reading
    await this.read()
  }
  private async look(): Promise<void> {
    try {
      const work = await this.api.work()
      const isNew = work.mark !== this.view.pages?.mark
      const wasGone = this.view.goneSince !== null
      this.set({ work, error: null })
      if (isNew) {
        const pages = await this.api.pages()
        // what changed between the two reads is seen with the next look
        this.set({ pages: { ...pages, mark: work.mark } })
      }
      this.fails = 0
      this.heard = this.now()
      if (wasGone) this.set({ goneSince: null })
      if (isNew || wasGone) this.onChanged()
    } catch (error) {
      this.fails += 1
      if (this.view.work === null) this.set({ error })
      else if (this.fails >= FAILS_BEFORE_SAID) this.set({ goneSince: this.view.goneSince ?? this.heard ?? this.now(), error })
    }
  }
}

// ---- what a helper does ----

/** Without the name of the thing, and with it. Never the name of a tool. */
export const DOING_KEYS: Readonly<Record<RecoveryDoing, { plain: string; named: string }>> = {
  line: { plain: 'specs.recovery.work.doing.line', named: 'specs.recovery.work.doing.line' },
  starts: { plain: 'specs.recovery.work.doing.starts', named: 'specs.recovery.work.doing.starts' },
  code: { plain: 'specs.recovery.work.doing.code', named: 'specs.recovery.work.doing.named.reads' },
  look: { plain: 'specs.recovery.work.doing.look', named: 'specs.recovery.work.doing.look' },
  history: { plain: 'specs.recovery.work.doing.history', named: 'specs.recovery.work.doing.named.history' },
  file: { plain: 'specs.recovery.work.doing.file', named: 'specs.recovery.work.doing.named.reads' },
  find: { plain: 'specs.recovery.work.doing.find', named: 'specs.recovery.work.doing.find' },
  tickets: { plain: 'specs.recovery.work.doing.tickets', named: 'specs.recovery.work.doing.named.reads' },
  page: { plain: 'specs.recovery.work.doing.page', named: 'specs.recovery.work.doing.named.page' },
  rules: { plain: 'specs.recovery.work.doing.rules', named: 'specs.recovery.work.doing.rules' },
  think: { plain: 'specs.recovery.work.doing.think', named: 'specs.recovery.work.doing.think' },
  write: { plain: 'specs.recovery.work.doing.write', named: 'specs.recovery.work.doing.named.write' },
  note: { plain: 'specs.recovery.work.doing.note', named: 'specs.recovery.work.doing.note' },
  ask: { plain: 'specs.recovery.work.doing.ask', named: 'specs.recovery.work.doing.ask' },
  compare: { plain: 'specs.recovery.work.doing.compare', named: 'specs.recovery.work.doing.compare' },
  check: { plain: 'specs.recovery.work.doing.check', named: 'specs.recovery.work.doing.check' },
  other: { plain: 'specs.recovery.work.doing.other', named: 'specs.recovery.work.doing.other' },
}
/** Of a product without code no helper reads or looks into any: a command that it ran there is work like another (WLK-1). */
const NEW_DOING_KEYS: Partial<Record<RecoveryDoing, string>> = { check: 'specs.recovery.work.new.doing.check', look: DOING_KEYS.other.plain, code: DOING_KEYS.other.plain, history: DOING_KEYS.other.plain }
export const doingWords = ({ what, name }: Pick<NonNullable<RecoveryHelper['doing']>, 'what' | 'name'>, isNew = false): { key: string; name: string | null } =>
  isNew && NEW_DOING_KEYS[what] ? { key: NEW_DOING_KEYS[what], name: null } : name === null || DOING_KEYS[what].named === DOING_KEYS[what].plain ? { key: DOING_KEYS[what].plain, name: null } : { key: DOING_KEYS[what].named, name }

/** The name of a card without a family of its own. */
export const HELPER_KEYS: Readonly<Record<RecoveryHelper['kind'], string>> = {
  features: 'specs.recovery.work.helper.features',
  product: 'specs.recovery.work.helper.product',
  overview: 'specs.recovery.work.helper.overview',
  part: 'specs.recovery.work.helper.part',
  piece: 'specs.recovery.work.helper.piece',
  designs: 'specs.recovery.work.helper.designs',
  map: 'specs.recovery.work.helper.map',
  merge: 'specs.recovery.work.helper.merge',
  rest: 'specs.recovery.work.helper.rest',
  check: 'specs.recovery.work.helper.check',
}
/** Nobody compares anything with code that is not there (WHL-7). */
export const helperKey = (kind: RecoveryHelper['kind'], isNew: boolean): string => (isNew && kind === 'check' ? 'specs.recovery.work.new.helper.check' : HELPER_KEYS[kind])

/** What its card is called: by its family or page, or by what it does. A family can have two cards, one for its features and one for their designs. */
export function helperName(t: (key: string, values?: Record<string, unknown>) => string, { name, kind }: Pick<RecoveryHelper, 'name' | 'kind'>, isNew: boolean): string {
  if (name === null) return t(helperKey(kind, isNew))
  return kind === 'designs' ? t('specs.recovery.work.helper.designsOf', { name }) : name
}

/** Whole minutes that it worked, null before it began; under a minute is 0. An hour of pause is no hour of work. */
export const minutesOf = ({ startedAt, workedMs }: Pick<RecoveryHelper, 'startedAt' | 'workedMs'>): number | null => (startedAt === null ? null : Math.floor(workedMs / 60_000))

/** What an ended helper left, from the finished pages; null: the list does not have all of them, and a part is not told as the whole. */
export function leftBy(helper: Pick<RecoveryHelper, 'areaId' | 'pages'>, pages: RecoveryWorkPages | null): { pages: number; requirements: number } | null {
  const own = pages?.pages.filter((p) => p.areaId === helper.areaId && p.kind === 'feature') ?? []
  return own.length === 0 || own.length < helper.pages ? null : { pages: own.length, requirements: own.reduce((n, p) => n + p.requirements, 0) }
}

// ---- how far it is ----

export interface TodoLine {
  step: TodoStep
  state: TodoState
  /** So many of so many, for a step that is counted; `inFamilies`: one helper does the step for a whole family of features. */
  of?: { done: number; all: number; inFamilies?: true }
}

/**
 * The list of the run, which ticks itself. A step that this run does not have is not in it: no tree was asked about, it writes no page of the design,
 * nobody compares its rules, and the pages about the product are written only for a product without code, before all others.
 */
export function todoNow(run: Pick<RecoveryRun, 'way' | 'pages' | 'map' | 'areas' | 'isNew'>, work: RecoveryWork | null): TodoLine[] {
  const { features, rules } = work ?? { features: { written: 0, all: null }, rules: null }
  const design = pagesOf(run)
  const product = work?.product
  const isLookedAt = work?.helpers.some((h) => h.kind === 'check') ?? false
  const isAtWork = run.areas.waiting + run.areas.running > 0
  // a family that failed for good leaves features without a page; the numbers say so, and the step is over
  const isWritten = work !== null && !isAtWork
  const mapOpen = run.map?.state === 'found' || run.map?.state === 'drawing'
  const designs: TodoLine[] =
    design.total > 0
      ? [{ step: 'design', state: design.ended >= design.total && !mapOpen ? 'done' : (run.pages?.running ?? 0) > 0 || design.ended > 0 || mapOpen ? 'now' : 'open', of: { done: design.ended, all: design.total, ...(run.isNew ? { inFamilies: true as const } : {}) } }]
      : []
  const list: TodoLine[] = [
    { step: 'read', state: 'done' },
    ...(run.way === 'tree' ? ([{ step: 'find', state: 'done' }, { step: 'agree', state: 'done' }] as const) : []),
    ...(run.isNew ? [] : designs),
    ...(product ? [{ step: 'overview', state: isWritten || product.written >= product.all ? 'done' : 'now', of: { done: product.written, all: product.all } } as const] : []),
    { step: 'features', state: isWritten ? 'done' : product && product.written < product.all && features.written === 0 ? 'open' : 'now', ...(features.all === null ? {} : { of: { done: features.written, all: features.all } }) },
    // how a feature could work is thought of once it is written
    ...(run.isNew ? designs : []),
    ...(rules ? [{ step: 'check', state: rules.all === 0 ? 'open' : isWritten && rules.checked >= rules.all ? 'done' : 'now', of: { done: rules.checked, all: rules.all } } as const]
      // no rule of it is compared with code: each names its source when it is written, and another agent looks at the pages once more
      : run.isNew ? [{ step: 'check', state: !isWritten ? 'open' : isLookedAt ? 'now' : 'done' } as const] : []),
    { step: 'report', state: 'open' },
  ]
  return list
}

/** Of 100, for a bar; nothing of nothing is nothing. */
export const share = (done: number, all: number): number => (all > 0 ? Math.min(100, Math.round((done / all) * 100)) : 0)

// ---- what can be read ----

export interface ReadyRow {
  page: RecoveryWrittenPage
  /** The pages of the design of this feature. */
  designs: RecoveryWrittenPage[]
}
/** A row for each page, in the order of the server (what needs somebody first); the design of a feature stands in the row of the feature. */
export function readyRows(pages: readonly RecoveryWrittenPage[]): ReadyRow[] {
  const ids = new Set(pages.map((p) => p.id))
  const isOwn = (p: RecoveryWrittenPage) => p.of === null || !ids.has(p.of)
  return pages.filter(isOwn).map((page) => ({ page, designs: pages.filter((d) => d.of === page.id) }))
}
/** Flags and questions of a row, its design with it. */
export const needsOf = ({ page, designs }: ReadyRow): { differs: number; questions: number } =>
  [page, ...designs].reduce((sum, p) => ({ differs: sum.differs + p.differs, questions: sum.questions + p.questions }), { differs: 0, questions: 0 })

// ---- what waits for a person ----

export interface Waiting {
  /** What nobody could say, and what does not agree; both the most costly first. */
  questions: RecoveryReportLine[]
  differs: RecoveryReportLine[]
  /** Somebody was asked, or it is decided. */
  answered: RecoveryReportLine[]
}
export function waitingOf(report: Pick<RecoveryReport, 'lines'> | null): Waiting {
  const lines = standing(report?.lines ?? [])
  const open = lines.filter((l) => l.state === 'open')
  return { questions: open.filter((l) => l.group === 'nobody'), differs: open.filter((l) => l.group === 'differs'), answered: lines.filter((l) => l.state !== 'open') }
}

/**
 * What one press on the card of a helper does: it stops a family of features while the others go on, or lets one that ended go on. A page
 * of the design, and a part of the code without a tree, are not stopped alone; one that spent its own limit needs another limit first.
 */
export function pressOf(helper: RecoveryHelper, mayPlan: boolean): 'stop' | 'goOn' | null {
  if (!mayPlan || helper.version === null || helper.areaId === null) return null
  if (helper.state === 'running') return helper.kind === 'features' && helper.wanted !== null ? 'stop' : null
  return helper.state === 'failed' && helper.error !== 'branch_budget' ? 'goOn' : null
}
