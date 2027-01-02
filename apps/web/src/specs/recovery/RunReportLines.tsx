/**
 * WHL-5: the lines of the report of a long run: where the documents and the code do not say the same, and what nobody could say, the most
 * costly first. Each has one button: decide, ask who may know, or open where it is decided. A line opens beside the list (RunReportSheet.tsx).
 */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { LoaderCircle } from 'lucide-react'
import type { RecoveryReport, RecoveryReportCost, RecoveryReportKind, RecoveryReportLine } from '@nexgile/platform-client'
import { decidedWords, groupWords, kindWords, sideWords } from '@nexgile/spec-model/run-report-words'
import { formatDate, formatList, formatNumber } from '../../format'
import { SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { usePrinting, useWhole } from '../../printing'
import { useKeptMost } from '../../shell/kept-place'
import { useKnownSession } from '../../shell/session'
import { KIND_LOOK, type FindingKind } from '../components/KindChip'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import { SheetLink } from '../components/SideSheet'
import { openSheet, type SheetRef } from '../components/sheet-address'
import { SPECS_LINK } from '../components/specs-styles'
import type { RecoveryProblem } from './model'
import { usePersonName } from './parts'
import { TREE_CARD } from './ProductTreeCards'
import { aboutOf, askedOf, elsewhereHref, linesOf, othersOf, SHOWN_AT_FIRST, SHOWN_MORE } from './run-report'

/** What is decided somewhere else, and the way there. */
type Elsewhere = Exclude<RecoveryReportLine['does'], 'decide' | 'waiting'>
export const ELSEWHERE: Record<Elsewhere, { says: string; to: string }> = {
  flag: { says: 'specs.recovery.report.elsewhere.flag', to: 'specs.recovery.report.act.toFlag' },
  rules: { says: 'specs.recovery.report.elsewhere.rules', to: 'specs.recovery.report.act.toRules' },
  features: { says: 'specs.recovery.report.elsewhere.features', to: 'specs.recovery.report.act.toFeatures' },
}

export const LINE_SHEET = 'line'
export const lineSheet = (id: string): SheetRef => ({ kind: LINE_SHEET, id })

const LOOKS: Record<RecoveryReportKind, FindingKind> = { contradicts: 'contradicts', differs: 'differs', only_on_paper: 'differs', only_in_code: 'differs', twice: 'twice', missing: 'missing', unclear: 'unclear' }

export function LineChip({ kind }: { kind: RecoveryReportKind }) {
  const { t } = useTranslation()
  const { icon: Icon, box } = KIND_LOOK[LOOKS[kind]]
  return (
    <span data-kind={kind} className={`inline-flex w-fit shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-transparent px-1.5 py-0.5 text-label-sm font-medium ${box}`}>
      <Icon aria-hidden="true" className="size-3.5 shrink-0" />
      {kindWords(kind, { t: (key, values) => t(key, values) })}
    </span>
  )
}

const COSTS: Record<RecoveryReportCost, string> = { safety: 'specs.recovery.report.cost.safety', law: 'specs.recovery.report.cost.law', money: 'specs.recovery.report.cost.money', often: 'specs.recovery.report.cost.often' }
export function useCostWords(): (line: Pick<RecoveryReportLine, 'costs' | 'reason'>) => string | null {
  const { t } = useTranslation()
  return ({ costs, reason }) => {
    const words = formatList(costs.map((c) => t(COSTS[c])))
    if (words === '') return reason
    const first = words.charAt(0).toUpperCase() + words.slice(1)
    return reason ? `${first}: ${reason}` : first
  }
}

/** What was decided of a line, by whom and when; or whom somebody asked. */
export function useStateWords(): (line: RecoveryReportLine) => string | null {
  const { t } = useTranslation()
  const person = usePersonName()
  return ({ asked, decision: d }) => {
    if (asked) return t('specs.recovery.report.asked', { name: person(asked.person), day: formatDate(asked.at) })
    if (!d) return null
    const what = decidedWords(d, { t: (key, values) => t(key, values) })
    return d.at ? `${what} ${t('specs.recovery.report.decided.byOn', { name: person(d.by), day: formatDate(d.at) })}` : what
  }
}

export interface LinePlace {
  orgSlug: string
  projectKey: string
}

export interface LinesProps {
  report: RecoveryReport
  /** Who reads it: what they were asked stands before everything else. */
  userId: string | null
  place: LinePlace
  /** Lines whose question is on its way. */
  asking: ReadonlySet<string>
  /** Why a question was not sent, at its line. */
  problems: ReadonlyMap<string, RecoveryProblem>
  onAsk(line: RecoveryReportLine): void
}

const ROW_BUTTON = 'min-h-8 max-w-full px-2.5 py-1 text-label-sm pointer-coarse:min-h-11'

/** The one button of a line. */
export function LineButton({ line, report, place, asking, onAsk }: Omit<LinesProps, 'problems' | 'userId'> & { line: RecoveryReportLine }) {
  const { t } = useTranslation()
  const { session } = useKnownSession()
  const may = (what: RecoveryReport['allowed'][number]) => report.allowed.includes(what)
  const of = (action: string) => t('specs.recovery.report.actionOf', { action, title: line.title.slice(0, 120) })
  const open = (words: string, does: string) => <SecondaryButton className={ROW_BUTTON} onClick={() => openSheet(lineSheet(line.id))} aria-label={of(words)} data-report-does={does}>{words}</SecondaryButton>
  if (line.does !== 'decide' && line.does !== 'waiting' && line.state !== 'decided') {
    // a flag has its answers at its sentence, one press away
    const words = t(line.does === 'flag' ? (may('decide') ? 'specs.recovery.report.act.decide' : 'specs.recovery.report.act.open') : ELSEWHERE[line.does].to)
    return <ShellLink href={elsewhereHref(line, place, report.runId)} className={`${SECONDARY_BUTTON_CLASS} ${ROW_BUTTON}`} aria-label={of(words)} data-report-does={line.does}>{words}</ShellLink>
  }
  if (line.state === 'decided' || !may('decide')) return open(t('specs.recovery.report.act.open'), 'open')
  if (line.group === 'differs' || line.state === 'asked') return open(t('specs.recovery.report.act.decide'), 'decide')
  // nobody has to ask themselves
  if (!line.mayKnow || line.mayKnow.id === session?.user.id || !may('ask')) return open(t('specs.recovery.report.act.answer'), 'answer')
  const isAsking = asking.has(line.id)
  const words = t('specs.recovery.report.act.ask', { name: line.mayKnow.name ?? t('specs.members.unnamed') })
  return (
    <SecondaryButton className={`${ROW_BUTTON} gap-1.5`} aria-disabled={isAsking || undefined} onClick={() => !isAsking && onAsk(line)} aria-label={of(words)} title={words} data-report-does="ask">
      {isAsking && <LoaderCircle aria-hidden="true" className="size-3.5 shrink-0 motion-safe:animate-spin" />}
      <span className="max-w-36 truncate">{words}</span>
    </SecondaryButton>
  )
}

function LineRow({ line, ...props }: LinesProps & { line: RecoveryReportLine }) {
  const { t } = useTranslation()
  const costWords = useCostWords()
  const stateWords = useStateWords()
  const [why, state] = [line.state === 'open' ? costWords(line) : null, stateWords(line)]
  const elsewhere = [...new Set(othersOf(props.report.lines, line).flatMap((l) => (l.page && l.page.title !== line.page?.title ? [l.page.title] : [])))]
  return (
    <li className="grid min-w-0 grid-cols-1 gap-x-3 gap-y-2 py-3 pointer-coarse:gap-y-3.5 @lg:grid-cols-[8.5rem_minmax(0,1fr)_auto] @lg:items-center" data-report-line={line.id} data-report-kind={line.kind} data-report-state={line.state}>
      <div className="flex flex-wrap items-center gap-1.5"><LineChip kind={line.kind} />{line.isNew && line.state === 'open' && <span className="rounded-md bg-accent-tint px-1.5 py-0.5 text-caption font-medium text-accent" data-report-new="">{t('specs.recovery.report.isNew')}</span>}</div>
      <div className="flex min-w-0 flex-col gap-0.5 text-label-sm">
        <h4 className="font-semibold wrap-anywhere"><SheetLink sheet={lineSheet(line.id)} className="rounded-sm hover:text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:relative pointer-coarse:-mt-4.5 pointer-coarse:-mb-2 pointer-coarse:block pointer-coarse:pt-4.5 pointer-coarse:pb-2"><span dir="auto">{line.title}</span></SheetLink></h4>
        {line.sides.length > 0 && (
          <p className="line-clamp-3 text-foreground/70 wrap-anywhere print:line-clamp-none" data-report-sides={line.sides.length}>
            {line.sides.map((side, i) => <span key={i}>{i > 0 && ' '}<bdi>{sideWords(side, { t: (key, values) => t(key, values) })}</bdi>: <bdi>{side.says ?? t('specs.recovery.report.saysNothing')}</bdi>{/[.!?…]$/.test(side.says ?? '') ? '' : '.'}</span>)}
          </p>
        )}
        {elsewhere.length > 0 && <p className="text-foreground/70 wrap-anywhere" data-report-also={elsewhere.length}>{t('specs.recovery.report.same.pages', { pages: formatList(elsewhere) })}</p>}
        {why && <p className="text-foreground/70 wrap-anywhere" data-report-why=""><bdi>{why}</bdi></p>}
        {state && <p className="font-medium wrap-anywhere" data-report-said=""><bdi>{state}</bdi></p>}
        {line.change && <ChangeState line={line} />}
      </div>
      <div className="flex min-w-0 justify-start @lg:justify-end" data-print-hide=""><LineButton line={line} {...props} /></div>
      {props.problems.get(line.id) && <div className="min-w-0 @lg:col-span-full"><SpecsProblemNotice problem={props.problems.get(line.id)!} /></div>}
    </li>
  )
}

/** What the agent did with the decision on the page. */
export function ChangeState({ line, isQueued = false }: { line: RecoveryReportLine; isQueued?: boolean }) {
  const { t } = useTranslation()
  const { change } = line
  const words = change?.state === 'working' || isQueued
    ? t(line.pages.length > 0 && line.pages.every((p) => p.documentId === null) ? 'specs.recovery.report.change.writes' : 'specs.recovery.report.change.working')
    : !change
      ? null
      : change.state === 'failed'
        ? t('specs.recovery.report.change.failed')
        : change.suggested === 0
          ? t('specs.recovery.report.change.there')
          : change.isWritten
            ? t('specs.recovery.report.change.written')
            : change.waiting > 0
              ? t('specs.recovery.report.change.waits', { count: change.waiting, formatted: formatNumber(change.waiting) })
              : t('specs.recovery.report.change.answered')
  return words && <p className="flex items-center gap-1.5 text-foreground/70" data-report-change={isQueued ? 'working' : change?.state}>{(change?.state === 'working' || isQueued) && <LoaderCircle aria-hidden="true" className="size-3.5 shrink-0 motion-safe:animate-spin" />}{words}</p>
}

/** The rows of a part of a group: at first the most costly ones, and on paper and for the browser's own search all of them. */
function Rows({ lines, first, ...props }: LinesProps & { lines: readonly RecoveryReportLine[]; first: number }) {
  const { t } = useTranslation()
  const [shown, setShown] = useKeptMost(`report.${lines[0]?.id ?? ''}`, first)
  const isWhole = useWhole()
  const list = useRef<HTMLUListElement>(null)
  const goOn = useRef<number | null>(null)
  // the keyboard goes on at the first of the new ones, not behind them
  useEffect(() => {
    if (goOn.current === null) return
    list.current?.children[goOn.current]?.querySelector<HTMLElement>('a[href], button')?.focus()
    goOn.current = null
  }, [shown])
  const rest = lines.slice(shown)
  const about = aboutOf(rest)
  const count = { count: rest.length, formatted: formatNumber(rest.length) }
  return (
    <ul ref={list} role="list" className="flex min-w-0 flex-col divide-y divide-border">
      {(isWhole ? lines : lines.slice(0, shown)).map((line) => <LineRow key={line.id} line={line} {...props} />)}
      {rest.length > 0 && !isWhole && (
        <li className="py-2 text-label-sm">
          <button type="button" className={`${SPECS_LINK} max-w-full text-start text-foreground/80 wrap-anywhere hover:text-accent pointer-coarse:min-h-11`} onClick={() => { goOn.current = shown; setShown(shown + SHOWN_MORE) }} data-report-more={rest.length}>
            {about.length > 0 ? t('specs.recovery.report.moreAbout', { ...count, about: formatList(about) }) : t('specs.recovery.report.moreHere', count)}
          </button>
        </li>
      )}
    </ul>
  )
}

/** Lines that need nobody now, folded. */
function Folded({ words, name, ...props }: LinesProps & { lines: readonly RecoveryReportLine[]; words: string; name: string }) {
  const isPrinting = usePrinting()
  // the browser opens the fold by itself when its search finds something in it
  const isWhole = useWhole()
  const [isOpen, setOpen] = useState(false)
  if (props.lines.length === 0) return null
  return (
    <details className="min-w-0 border-t border-border text-label-sm" open={isOpen || isPrinting} onToggle={(e) => !isPrinting && setOpen(e.currentTarget.open)} data-report-folded={name} data-count={props.lines.length}>
      <summary className="cursor-pointer py-2.5 font-medium">{words}</summary>
      {(isOpen || isWhole) && <Rows {...props} first={SHOWN_MORE} />}
    </details>
  )
}

function Group({ group, beside, children, ...props }: LinesProps & { group: 'differs' | 'nobody'; beside?: ReactNode; children?: ReactNode }) {
  const { t } = useTranslation()
  const id = useId()
  const n = props.report.counts[group]
  const { open, asked, decided } = linesOf(props.report.lines, group)
  const others = asked.filter((l) => l.asked?.person.id !== props.userId)
  const all = n.open + n.asked + n.decided
  const words = (key: string, count: number) => t(`specs.recovery.report.${key}`, { count, formatted: formatNumber(count) })
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col" data-report-group={group} data-open={n.open} data-all={all}>
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b border-border pb-2">
        <h3 id={id} className="text-label-lg font-semibold">{groupWords(group, { newProduct: props.report.newProduct, all, count: n.open }, { t: (key, values) => t(key, values), number: formatNumber })}</h3>
        {open.length > 1 && beside}
      </div>
      {all > 0 && n.open === 0 && <p className="py-2.5 text-label-sm text-foreground/70" data-report-all-done="">{t('specs.recovery.report.group.allDone')}</p>}
      {open.length > 0 && <Rows {...props} lines={open} first={SHOWN_AT_FIRST} />}
      {children}
      <Folded {...props} name="asked" lines={others} words={words('group.asked', n.asked - (asked.length - others.length))} />
      <Folded {...props} name="decided" lines={decided} words={words('group.decided', n.decided)} />
    </section>
  )
}

/** Both groups, and what is not in them. `orderState`: how far the agent is with the order. */
export function ReportLines({ orderState, ...props }: LinesProps & { orderState: ReactNode }) {
  const { t } = useTranslation()
  const { report } = props
  const id = useId()
  const mine = askedOf(report.lines, props.userId)
  return (
    <div className={`${TREE_CARD} @container gap-5 px-4 sm:px-5`} data-report-lines={report.lines.length}>
      {mine.length > 0 && (
        <section aria-labelledby={id} className="flex min-w-0 flex-col" data-report-mine={mine.length}>
          <h3 id={id} className="border-b border-border pb-2 text-label-lg font-semibold">{t('specs.recovery.report.group.mine', { count: mine.length, formatted: formatNumber(mine.length) })}</h3>
          <Rows {...props} lines={mine} first={SHOWN_AT_FIRST} />
        </section>
      )}
      <Group {...props} group="differs" beside={<span className="text-label-sm text-foreground/70">{t('specs.recovery.report.costlyFirst')}</span>} />
      <Group {...props} group="nobody" />
      {report.more > 0 && <p className="text-label-sm text-foreground/70" data-report-not-listed={report.more}>{t('specs.recovery.report.more', { count: report.more, formatted: formatNumber(report.more) })}</p>}
      {report.closed > 0 && <p className="text-label-sm text-foreground/70" data-report-closed={report.closed}>{t('specs.recovery.report.closed', { count: report.closed, formatted: formatNumber(report.closed) })}</p>}
      {orderState}
    </div>
  )
}
