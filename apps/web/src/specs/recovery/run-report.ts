/**
 * WHL-5: the report at the end of a long run, as the page reads it (`RunReportPage.tsx`; service: `apps/platform-api/src/specs/recovery/report.ts`).
 *
 * `RunReportStore` holds the report. Each answer of a decision, a question or a new order is the whole report, so all of its numbers are of one
 * moment; an answer that was asked for before a press is no news after it. What was decided is written on a page by the agent only when the
 * person ticked that, one decision of a page after the other: those that have to wait for the one before wait here.
 */
import { createIdempotencyKey, type AskReportLinesBody, type ChangeReportPageBody, type DecideReportLineBody, type OrderReportLineBody, type RecoveryReport, type RecoveryReportChoice, type RecoveryReportGroup, type RecoveryReportLine, type RecoveryReportRefusal, type RecoveryRunSummary } from '@nexgile/platform-client'
import type { ReportSay } from '@nexgile/spec-model/run-report-words'
import { formatNumber } from '../../format'
import { codeOf, reasonOf } from '../../shell/errors'
import { featuresPath, knowledgeFilePath, ownDocPath, recoveryPath, takeOverPath, threadHref } from '../paths'
import { isCheckRun, recoveryProblem, type RecoveryProblem } from './model'
import { money } from './product-tree'

type T = (key: string, values?: Record<string, string | number>) => string

// ---- what the API refuses ----

const REFUSAL_KEYS = {
  report_not_ready: 'specs.recovery.report.refused.notReady',
  report_line_gone: 'specs.recovery.report.refused.gone',
  report_line_elsewhere: 'specs.recovery.report.refused.elsewhere',
  report_line_closed: 'specs.recovery.report.refused.closed',
  report_line_alone: 'specs.recovery.report.refused.changed',
  report_weighed: 'specs.recovery.report.refused.weighed',
  report_nothing_to_change: 'specs.recovery.report.refused.nothingToChange',
  report_changing: 'specs.recovery.report.refused.changing',
} as const satisfies Record<RecoveryReportRefusal, string>

/** Refusals of the report that the page shows. Each but two means that the report is another one by now. */
export function reportProblem(error: unknown): RecoveryProblem {
  const reason = reasonOf(error)
  if (reason && Object.hasOwn(REFUSAL_KEYS, reason)) return { key: REFUSAL_KEYS[reason as RecoveryReportRefusal], ...(reason === 'report_line_closed' || reason === 'report_changing' ? {} : { stale: true }) }
  const problem = recoveryProblem(error)
  return problem.key === 'specs.recovery.errors.changed' ? { ...problem, key: 'specs.recovery.report.refused.changed' } : problem
}

// ---- the report while somebody works on it ----

export interface RunReportApi {
  read(): Promise<RecoveryReport>
  decide(body: DecideReportLineBody, key: string): Promise<RecoveryReport>
  ask(body: AskReportLinesBody, key: string): Promise<RecoveryReport>
  order(body: OrderReportLineBody): Promise<RecoveryReport>
  change(body: ChangeReportPageBody, key: string): Promise<RecoveryReport>
  weigh(key: string): Promise<RecoveryReport>
}

export interface RunReportView {
  report: RecoveryReport | null
  /** Why it could not be read. */
  problem: RecoveryProblem | null
  /** Lines whose decision still has to be written on a page, after the one before it. */
  queued: ReadonlySet<string>
  /** Why the agent does not write a decision on the page, by line. */
  notChanged: ReadonlyMap<string, RecoveryProblem>
}

/** A page on which the agent can write what is decided: a document, or a page of the run that nobody took over yet. */
export type LinePage = RecoveryReportLine['pages'][number]
export const pageId = (p: Pick<LinePage, 'documentId' | 'pageId'>): string => (p.documentId ?? p.pageId)!
/** The page that a line belongs to; without one it may be about any page of its part, and only a single one is meant for sure. */
export const pageOfLine = (line: RecoveryReportLine): LinePage | null => {
  const { page, pages } = line
  if (!page) return pages.length === 1 ? pages[0]! : null
  return pages.find((p) => (page.documentId === null ? p.documentId === null && p.title === page.title : p.documentId === page.documentId)) ?? null
}

interface Queued {
  line: string
  page: Pick<LinePage, 'documentId' | 'pageId'>
  key: string
}

export const lineOf = (report: RecoveryReport | null, id: string): RecoveryReportLine | null => report?.lines.find((l) => l.id === id) ?? null
/** The agent is at work on something of the report: it is read again soon. */
export const isMoving = (view: RunReportView): boolean => view.queued.size > 0 || view.report?.order.state === 'working' || view.report?.lines.some((l) => l.change?.state === 'working') === true

export class RunReportStore {
  private view: RunReportView = { report: null, problem: null, queued: new Set(), notChanged: new Map() }
  private readonly listeners = new Set<() => void>()
  private queue: Queued[] = []
  private isChanging = false
  /** Answers that are asked for later count, whatever comes first. */
  private asked = 0
  private answered = 0
  private sending = 0

  constructor(private readonly api: RunReportApi) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  readonly get = (): RunReportView => this.view

  private set(next: Partial<RunReportView>): void {
    this.view = { ...this.view, ...next }
    this.listeners.forEach((listener) => listener())
  }
  private take(turn: number, report: RecoveryReport): void {
    if (turn < this.answered) return
    this.answered = turn
    this.set({ report, problem: null })
  }

  /** Reads it again; while something is sent its answer is the news. */
  async read(): Promise<void> {
    if (this.sending > 0) return
    const turn = ++this.asked
    try {
      this.take(turn, await this.api.read())
    } catch (error) {
      if (turn >= this.answered) this.set({ problem: reportProblem(error) })
    }
    void this.changeNext()
  }

  private async send(call: () => Promise<RecoveryReport>): Promise<RecoveryReport> {
    this.sending += 1
    try {
      const report = await call()
      // what was asked for before this was sent does not have it
      this.take(++this.asked, report)
      return report
    } finally {
      this.sending -= 1
    }
  }

  decide = (body: DecideReportLineBody, key: string): Promise<RecoveryReport> => this.send(() => this.api.decide(body, key))
  ask = (body: AskReportLinesBody, key: string): Promise<RecoveryReport> => this.send(() => this.api.ask(body, key))
  order = (body: OrderReportLineBody): Promise<RecoveryReport> => this.send(() => this.api.order(body))
  weigh = (key: string): Promise<RecoveryReport> => this.send(() => this.api.weigh(key))

  /** Has the agent write what was decided of the line on the page: as suggestions, or into a page that nobody took over yet. After those of the page that it writes now. */
  change(line: string, page: Queued['page']): void {
    this.queue = [...this.queue.filter((q) => q.line !== line), { line, page, key: createIdempotencyKey() }]
    this.say(line, null)
    void this.changeNext()
  }

  private say(line: string, problem: RecoveryProblem | null): void {
    const notChanged = new Map(this.view.notChanged)
    if (problem) notChanged.set(line, problem)
    else notChanged.delete(line)
    this.set({ notChanged, queued: new Set(this.queue.map((q) => q.line)) })
  }

  private async changeNext(): Promise<void> {
    const { report } = this.view
    if (this.isChanging || !report) return
    const isBusy = (id: string) => report.lines.some((l) => l.change?.state === 'working' && l.pages.some((p) => pageId(p) === id))
    const next = this.queue.find((q) => !isBusy(pageId(q.page)))
    if (!next) return
    const line = lineOf(report, next.line)
    const done = (problem: RecoveryProblem | null) => {
      this.queue = this.queue.filter((q) => q !== next)
      this.say(next.line, problem)
    }
    // taken back meanwhile, by this person or by another
    if (line?.state !== 'decided') return done(null)
    this.isChanging = true
    let isLater = false
    try {
      await this.send(() => this.api.change({ line: line.id, seen: line.seen, ...(next.page.documentId === null ? { pageId: pageId(next.page) } : { documentId: next.page.documentId }) }, next.key))
      done(null)
    } catch (error) {
      // somebody else has the agent write on that page: it is asked again with the next look
      isLater = reasonOf(error) === 'report_changing' || codeOf(error) === undefined
      if (!isLater) done(reportProblem(error))
    } finally {
      this.isChanging = false
    }
    if (!isLater) void this.changeNext()
  }
}

// ---- the lines ----

export interface LinesOfGroup {
  open: RecoveryReportLine[]
  asked: RecoveryReportLine[]
  decided: RecoveryReportLine[]
}
/** Without those that ask the same as another one: they are shown there. */
export const standing = (lines: readonly RecoveryReportLine[]): RecoveryReportLine[] => lines.filter((l) => l.sameAs === null)
/** The others that ask the same as this one. */
export const othersOf = (lines: readonly RecoveryReportLine[], line: RecoveryReportLine): RecoveryReportLine[] => lines.filter((l) => l.sameAs === line.id)

export function linesOf(lines: readonly RecoveryReportLine[], group: RecoveryReportGroup): LinesOfGroup {
  const own = standing(lines).filter((l) => l.group === group)
  return { open: own.filter((l) => l.state === 'open'), asked: own.filter((l) => l.state === 'asked'), decided: own.filter((l) => l.state === 'decided') }
}

/** What this person was asked and nobody answered yet: it needs them, so it is not folded with what others were asked. */
export const askedOf = (lines: readonly RecoveryReportLine[], userId: string | null): RecoveryReportLine[] =>
  userId === null ? [] : standing(lines).filter((l) => l.state === 'asked' && l.asked?.person.id === userId)

/** Lines that a group shows before somebody asks for more: whoever comes sees the most costly ones of both groups at once. */
export const SHOWN_AT_FIRST = 5
/** So many more with each press: a thousand are not drawn at once. */
export const SHOWN_MORE = 100

/** What the lines that are not shown are about: up to three parts or pages, those with the most lines first. */
export function aboutOf(lines: readonly RecoveryReportLine[]): string[] {
  const times = new Map<string, number>()
  for (const { page, about } of lines) {
    const name = page?.title ?? about
    if (name) times.set(name, (times.get(name) ?? 0) + 1)
  }
  return [...times].sort(([, a], [, b]) => b - a).slice(0, 3).map(([name]) => name)
}

/** Whether a line is decided in the report: nowhere else, or in the text of a page that nobody accepted yet. */
export const isDecidedHere = (line: Pick<RecoveryReportLine, 'does'>): boolean => line.does === 'decide' || line.does === 'waiting'

/** The next line that waits for a decision, in the order of the page; the first one again after the last. */
export function nextOpen(report: RecoveryReport, id: string): RecoveryReportLine | null {
  const own = lineOf(report, id)?.sameAs ?? id
  const waits = (l: RecoveryReportLine) => l.id !== own && l.state === 'open' && isDecidedHere(l)
  const inOrder = (['differs', 'nobody'] as const).flatMap((g) => standing(report.lines).filter((l) => l.group === g))
  const from = Math.max(0, inOrder.findIndex((l) => l.id === own))
  return inOrder.slice(from).find(waits) ?? inOrder.find(waits) ?? null
}

/** An answer that a person can give to a line. */
export interface Answer {
  id: string
  choice: RecoveryReportChoice
  optionId?: string
  label: string
  /** What it means in the words of who says it; null: it says it all itself. */
  says: string | null
  isRecommended?: boolean
  /** The page says it with the decision: no agent has to write anything. */
  isInPage?: boolean
}

const K = 'specs.recovery.report'
/** What holds when nobody has to write it: the document's words, the code's, or an answer of the agent; then words of one's own, and nothing to decide. */
export function answersOf(line: RecoveryReportLine, t: T): Answer[] {
  const said = (...who: string[]) => line.sides.find((s) => who.includes(s.who) && s.says !== null)?.says ?? null
  const isPaper = line.kind === 'only_on_paper'
  // of a flag the agent offers what its page can say; without that, what each side says
  const [paper, code] = line.does === 'waiting' ? [null, null] : [said('file', 'ticket', 'page'), said('code')]
  const options = line.options.map((o): Answer => {
    const says = o.text === undefined ? null : o.text.is === 'keeps' ? t(`${K}.answer.keeps`) : t(`${K}.answer.writes`, { line: o.text.line })
    return { id: `option:${o.id}`, choice: 'other', optionId: o.id, label: o.label, says, isRecommended: o.isRecommended, ...(o.text ? { isInPage: true } : {}) }
  })
  const offered = [
    ...options,
    ...(isPaper || paper !== null ? [{ id: 'paper', choice: 'paper' as const, label: t(`${K}.answer.${isPaper ? 'shouldDo' : 'paper'}`), says: isPaper ? null : paper }] : []),
    ...(isPaper || code !== null ? [{ id: 'code', choice: 'code' as const, label: t(`${K}.answer.${isPaper ? 'outOfDate' : 'code'}`), says: isPaper ? null : code }] : []),
  ]
  return [
    ...offered,
    { id: 'other', choice: 'other', label: t(`${K}.answer.${offered.length > 0 ? 'other' : 'words'}`), says: null },
    { id: 'nothing', choice: 'nothing', label: t(`${K}.answer.nothing`), says: null, isInPage: true },
  ]
}

/** Where what a side says stands: the file at its words, the ticket, the code at the Git host. Null: nowhere that opens. */
export function sideHref(side: Pick<RecoveryReportLine['sides'][number], 'file' | 'url'>, place: { orgSlug: string; projectKey: string }): { href: string; isOutside: boolean } | null {
  if (side.file) return { href: knowledgeFilePath(place.orgSlug, place.projectKey, side.file.id, { version: side.file.version, passage: side.file.passage }), isOutside: false }
  return side.url && /^https?:\/\//i.test(side.url) ? { href: side.url, isOutside: true } : null
}
/** The page that a line is about, or where it waits to be taken over: there open to be read, if the agent wrote it. Null: it is gone. */
export function pageHref({ page }: RecoveryReportLine, { orgSlug, projectKey }: { orgSlug: string; projectKey: string }, runId: string): string | null {
  if (!page || page.isGone) return null
  return page.documentId && page.name ? ownDocPath(orgSlug, projectKey, { kind: page.kind, name: page.name }) : takeOverPath(orgSlug, projectKey, { run: runId }, page.proposal)
}

/** Where a line is decided that is not decided in the report: at its sentence on the page, in the run's rules, or in the list of features. */
export function elsewhereHref(line: RecoveryReportLine, place: { orgSlug: string; projectKey: string }, runId: string): string {
  if (line.does === 'rules') return recoveryPath(place.orgSlug, place.projectKey, runId)
  const page = line.does === 'flag' ? pageHref(line, place, runId) : null
  if (!page) return featuresPath(place.orgSlug, place.projectKey)
  return line.threadId ? threadHref(page, line.threadId) : page
}

/** The body that moves a line among those of its group that wait; null: it stands there already. */
export function moved(open: readonly RecoveryReportLine[], line: RecoveryReportLine, to: 'first' | 'up' | 'down'): OrderReportLineBody | null {
  const at = open.findIndex((l) => l.id === line.id)
  if (at < 0) return null
  const others = open.filter((l) => l.id !== line.id)
  const place = to === 'first' ? 0 : to === 'up' ? at - 1 : at + 1
  if (place < 0 || place > others.length || place === at) return null
  return { line: line.id, version: line.version, after: others[place - 1]?.id ?? null }
}

/** Those that can be asked, each with whom: who may know it, or whom the person chose. */
export const askable = (lines: readonly RecoveryReportLine[]): RecoveryReportLine[] => standing(lines).filter((l) => l.group === 'nobody' && l.state === 'open' && isDecidedHere(l))

// ---- words ----

/** How the sentences that the page and the file share are written here. */
export const sayOf = (t: T): ReportSay => ({ t, number: formatNumber, money })

/** The first sentences: what the run left, why it ended early, and how much needs a person. */
export function headline(report: RecoveryReport, t: T, userId: string | null = null): string {
  const { written, early, counts, product } = report
  const [pages, open] = [written.features + written.designs + written.products, counts.differs.open + counts.nobody.open + askedOf(report.lines, userId).length]
  // every feature had its page already: the run only compared what is new with them (#2420)
  const hadAll = pages === 0 && written.gone === 0 && !early && report.state === 'done' && report.missing.length === 0
  const what = t(hadAll ? `${K}.title.nothingNew` : pages === 0 ? `${K}.title.nothing` : early ? `${K}.title.${early}` : report.state === 'paused' ? `${K}.title.paused` : `${K}.title.done`, { product })
  const needs = t(open === 0 ? `${K}.title.free` : report.allowed.includes('decide') ? `${K}.title.needs` : `${K}.title.open`, { count: open, formatted: formatNumber(open) })
  return `${what} ${needs}`
}

/** The runs that have a report, the newest first (`hasReport` of the service). */
export const withReport = (runs: readonly RecoveryRunSummary[]): RecoveryRunSummary[] => runs.filter((r) => !isCheckRun(r) && r.startedAt !== null && ['done', 'stopped', 'paused', 'failed'].includes(r.state))
