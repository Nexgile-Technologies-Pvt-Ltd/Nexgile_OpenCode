/**
 * WHL-4: a long run while it works (docs/specs/recovery-runs.md#while-it-works): how much is written, who writes what now, the pages that can be
 * read already, the steps that are done, and the questions that can wait. It is at most two seconds behind the run (run-work.ts), for everybody
 * who looks.
 *
 * For a screen reader nothing of what moves is live: one sentence a minute says how far it is.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Circle, CircleCheck, CircleX } from 'lucide-react'
import type { RecoveryHelper, RecoveryReportLine, RecoveryRun, RecoveryWork, RecoveryWorkPages, RecoveryWrittenPage, SpecProjectDetail } from '@nexgile/platform-client'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { formatDateTime, formatNumber, formatPercent } from '../../format'
import { Notice, PRIMARY_BUTTON_CLASS, SECONDARY_BUTTON_CLASS } from '../../pages/page-parts'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { useKeptMost } from '../../shell/kept-place'
import { GoesOn } from '../agent/chat/TodoCard'
import { KIND_LOOK } from '../components/KindChip'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SheetLink } from '../components/SideSheet'
import { useSheet } from '../components/sheet-address'
import { SPECS_LINK, SPECS_LINK_ACTION, SPECS_PANEL } from '../components/specs-styles'
import { isOutOfReach } from '../hooks/use-comes-back'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { ownDocPath, takeOverPath } from '../paths'
import type { RunParams } from './dialogs'
import { areaErrorKey, recoveryProblem, usd, withoutPrice, type RecoveryProblem } from './model'
import { usePersonName } from './parts'
import { money, todoKey } from './product-tree'
import { Card } from './ProductTreeCards'
import { isMoving, lineOf } from './run-report'
import { doingWords, helperName, leftBy, minutesOf, needsOf, PAUSED_WORK_REFRESH_MS, pressOf, readyRows, RunWorkStore, share, todoNow, waitingOf, WORK_REFRESH_MS, type ReadyRow } from './run-work'
import { LINE_SHEET, LineButton, LineChip, lineSheet, useStateWords, type LinePlace } from './RunReportLines'
import { LineSheet } from './RunReportSheet'
import { useAskLine, useReportStore, useSaid } from './use-report-store'
import { runWords } from './tree-words'

/** Rows of the list of pages, and questions, before somebody asks for more. */
const PAGES_SHOWN = 8
const PAGES_MORE = 50
const LINES_SHOWN = 3
const LINES_MORE = 20
/** How often a screen reader hears how far it is. */
const SAY_EVERY_MS = 60_000
const REPORT_MOVING_MS = 3_000

export interface WritingBoardProps {
  org: CurrentOrg
  project: SpecProjectDetail
  client: SpecsClient
  params: RunParams
  run: RecoveryRun
  userId: string
  /** Counts what happened in the project. */
  seq: number
  isUnpriced: boolean
  /** What the run waits for or stumbled over, and its buttons. */
  buttons: ReactNode
  notices: ReactNode
  /** Everything else that there is about the run, below. */
  children: ReactNode
  /** The run is in another state than the one that is shown. */
  onReadRun(): void
}

const percentOf = (n: number, all: number) => formatPercent(share(n, all))

/** A thin bar; its words stand beside it, so a screen reader hears them once. */
function Bar({ percent, className = '' }: { percent: number; className?: string }) {
  return (
    <span aria-hidden="true" className={`block h-1.5 w-full overflow-hidden rounded-full bg-foreground/10 ${className}`}>
      <span className="block h-full rounded-full bg-accent motion-safe:transition-[width] motion-safe:duration-500" style={{ width: `${percent}%` }} />
    </span>
  )
}

function Numbers({ run, work, pages, isUnpriced }: { run: RecoveryRun; work: RecoveryWork; pages: RecoveryWorkPages | null; isUnpriced: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  const written = pages?.written ?? null
  const ofAll = (done: number, all: number) => t('specs.recovery.work.of', { done: formatNumber(done), all: formatNumber(all) })
  const { features, rules } = work
  const hasNoPrice = withoutPrice(run) || (isUnpriced && work.spentUsd === 0)
  const cells: { name: string; value: ReactNode; percent?: number }[] = [
    { name: 'features', value: features.all === null ? formatNumber(features.written) : ofAll(features.written, features.all), ...(features.all === null ? {} : { percent: share(features.written, features.all) }) },
    ...(written ? [{ name: 'requirements', value: formatNumber(written.requirements) }, { name: 'criteria', value: written.edges > 0 ? t('specs.recovery.work.criteria', { criteria: formatNumber(written.criteria), percent: percentOf(written.edges, written.criteria) }) : formatNumber(written.criteria) }] : []),
    ...(rules && rules.all > 0 ? [{ name: 'checked', value: ofAll(rules.checked, rules.all), percent: share(rules.checked, rules.all) }] : []),
    ...(written ? [{ name: 'differs', value: formatNumber(written.differs) }] : []),
    { name: 'cost', value: hasNoPrice ? t('specs.agent.price.notKnown') : run.budgetUsd === null ? usd(work.spentUsd) : t('specs.recovery.work.of', { done: usd(work.spentUsd), all: money(run.budgetUsd) }), ...(hasNoPrice || run.budgetUsd === null ? {} : { percent: share(work.spentUsd, run.budgetUsd) }) },
  ]
  // the last one takes what is left of its row: an empty field reads as a number that is missing
  const last = `${cells.length % 2 === 1 ? 'col-span-2' : ''} ${['@2xl:col-span-1', '@2xl:col-span-3', '@2xl:col-span-2'][cells.length % 3]} @5xl:col-auto`
  return (
    <section aria-labelledby={id} className={`${SPECS_PANEL} min-w-0`} data-work-numbers="">
      <h3 id={id} className="sr-only">{t('specs.recovery.work.numbers')}</h3>
      <dl className="grid min-w-0 grid-cols-2 gap-px overflow-hidden rounded-xl bg-border @2xl:grid-cols-3 @5xl:grid-flow-col @5xl:grid-cols-none @5xl:auto-cols-fr">
        {cells.map(({ name, value, percent }, i) => (
          <div key={name} className={`flex min-w-0 flex-col gap-1 bg-raised px-4 py-3 ${i === cells.length - 1 ? last : ''}`} data-work-number={name}>
            <dt className="text-label-sm text-foreground/70">{t(name === 'checked' && run.isNew ? 'specs.recovery.work.new.checked' : `specs.recovery.work.number.${name}`)}</dt>
            <dd className="flex min-w-0 flex-1 flex-col justify-between gap-2">
              <span className="text-label-lg font-semibold tabular-nums wrap-anywhere">{value}</span>
              {percent !== undefined && <Bar percent={percent} />}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

function HelperMark({ state }: { state: RecoveryHelper['state'] }) {
  if (state === 'running') return <GoesOn />
  const [Icon, look] = state === 'done' ? [CircleCheck, 'text-success'] as const : state === 'failed' ? [CircleX, 'text-destructive'] as const : [Circle, 'text-foreground/65'] as const
  return <Icon aria-hidden="true" className={`size-4 shrink-0 ${look}`} />
}

/** Stops one helper, or lets it go on. When its area changed since the last look, it is read again and the press counts once more. */
function useHelperPress(client: SpecsClient, params: RunParams, store: RunWorkStore, helpers: readonly RecoveryHelper[] | undefined, isNew: boolean, onSaid: (words: string) => void) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState<string | null>(null)
  const [problem, setProblem] = useState<RecoveryProblem | null>(null)
  const { orgId, projectId, runId } = params
  // "it is in the line again" holds until it is done
  const again = useRef<string | null>(null)
  useEffect(() => {
    const helper = again.current === null ? undefined : helpers?.find((h) => h.id === again.current)
    if (again.current === null || !helpers || helper?.state === 'waiting' || helper?.state === 'running') return
    again.current = null
    onSaid('')
  }, [helpers, onSaid])
  const onPress = async (helper: RecoveryHelper, what: 'stop' | 'goOn') => {
    if (busy) return
    let goesOn = what === 'goOn'
    again.current = null
    setBusy(helper.id)
    setProblem(null)
    const send = async (h: RecoveryHelper) =>
      void (await client.call('specs.recovery.updateArea', { params: { orgId, projectId, runId, areaId: h.areaId! }, body: { version: h.version!, ...(what === 'stop' ? { stopped: true as const } : { leftOut: false }) } }))
    try {
      await send(helper).catch(async (error: unknown) => {
        if (!recoveryProblem(error).stale) throw error
        await store.readAnew()
        const now = store.get().work?.helpers.find((h) => h.id === helper.id)
        if (!now || pressOf(now, true) !== what) throw error
        await send(now)
      })
      onSaid(t(what === 'stop' ? 'specs.recovery.work.stopped' : 'specs.recovery.work.goesOn', { name: helperName(t, helper, isNew) }))
    } catch (error) {
      setProblem(recoveryProblem(error))
      goesOn = false
    }
    await store.readAnew()
    again.current = goesOn ? helper.id : null
    setBusy(null)
  }
  return { busy, problem, onPress }
}
type HelperPress = Omit<ReturnType<typeof useHelperPress>, 'problem'> & { mayPlan: boolean }

/** One helper: what it writes, for how long, what it does now, and how far it is. */
function HelperCard({ helper, isNew, pages, press }: { helper: RecoveryHelper; isNew: boolean; pages: RecoveryWorkPages | null; press: HelperPress }) {
  const { t } = useTranslation()
  const { state, doing, failed, error } = helper
  const name = helperName(t, helper, isNew)
  const minutes = minutesOf(helper)
  const left = state === 'done' ? leftBy(helper, pages) : null
  const said = doing ? doingWords(doing, isNew) : null
  const may = pressOf(helper, press.mayPlan)
  const card = useRef<HTMLLIElement>(null)
  const onPress = async (what: 'stop' | 'goOn') => {
    await press.onPress(helper, what)
    // the button is gone when nothing can be pressed any more: the keyboard stays on the card
    requestAnimationFrame(() => {
      if (isFocusLost()) card.current?.focus({ preventScroll: true })
    })
  }
  const line = said
    ? t(said.key, { name: said.name })
    : state === 'done'
      ? left
        ? [t('specs.recovery.work.left.pages', { count: left.pages, number: formatNumber(left.pages) }), t('specs.recovery.work.left.requirements', { count: left.requirements, number: formatNumber(left.requirements) })].join(', ')
        : helper.pages > 0 ? t('specs.recovery.work.left.pages', { count: helper.pages, number: formatNumber(helper.pages) }) : t('specs.recovery.work.left.done')
      : state === 'failed'
        ? runWords(t, 'tree')(areaErrorKey(error ?? 'turn_failed', helper.kind !== 'features' ? 'page' : helper.wanted === null ? 'area' : 'branch'))
        : failed > 0 ? t('specs.recovery.work.again', { count: failed, number: formatNumber(failed) }) : t('specs.recovery.work.waiting')
  return (
    <li ref={card} tabIndex={-1} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-1.5 px-3.5 py-3 text-label-sm outline-none`} data-work-helper={helper.id} data-work-helper-state={state} data-work-doing={doing?.what}>
      <p className="flex min-w-0 items-center gap-2">
        <HelperMark state={state} />
        <span className="min-w-0 flex-1 truncate font-semibold" title={name}><bdi>{name}</bdi></span>
        <span className="sr-only">{t(`specs.recovery.work.state.${state}`)}</span>
        {minutes !== null && <span className="shrink-0 text-foreground/70 tabular-nums" data-work-minutes={minutes}>{minutes === 0 ? t('specs.recovery.work.underMinute') : t('specs.recovery.work.minutes', { count: minutes, number: formatNumber(minutes) })}</span>}
      </p>
      <p className={`${state === 'failed' ? 'wrap-anywhere' : 'truncate'} text-foreground/70`} title={line} data-work-line=""><bdi>{line}</bdi></p>
      <div className="mt-auto flex min-w-0 items-center gap-2">
        <div className="min-w-0 flex-1"><Bar percent={state === 'done' ? 100 : helper.done} /></div>
        {may && (
          <button type="button" className={`${SPECS_LINK_ACTION} shrink-0 text-foreground pointer-coarse:min-h-11 pointer-coarse:px-2`} aria-label={press.busy === helper.id ? undefined : t(may === 'stop' ? 'specs.recovery.work.stopOf' : 'specs.recovery.work.goOnOf', { name })} aria-disabled={press.busy !== null} onClick={() => void onPress(may)} data-work-press={may}>
            {press.busy === helper.id ? t('specs.recovery.work.sending') : t(may === 'stop' ? 'specs.recovery.work.stop' : 'specs.recovery.work.goOn')}
          </button>
        )}
      </div>
      <span className="sr-only">{t('specs.recovery.work.done', { percent: formatPercent(state === 'done' ? 100 : helper.done) })}</span>
    </li>
  )
}

function Helpers({ isNew, work, pages, press, onShowAreas }: { isNew: boolean; work: RecoveryWork; pages: RecoveryWorkPages | null; press: HelperPress; /** Opens the list of everything that is worked on; null: there is none. */ onShowAreas: (() => void) | null }) {
  const { t } = useTranslation()
  const id = useId()
  const { helpers, more } = work
  const running = helpers.filter((h) => h.state === 'running').length + more.running
  const others = (['running', 'waiting', 'done', 'failed'] as const).filter((state) => more[state] > 0)
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-2.5" data-work-helpers={running}>
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
        <h3 id={id} className="text-label-lg font-semibold">{running === 0 ? t('specs.recovery.work.helpers.none') : t('specs.recovery.work.helpers.title', { count: running, number: formatNumber(running) })}</h3>
        {helpers.length > 1 && <p className="text-label-sm text-foreground/70">{t('specs.recovery.work.helpers.know')}</p>}
      </div>
      {helpers.length > 0 && <ul className="grid min-w-0 gap-3 @md:grid-cols-2 @2xl:grid-cols-3">{helpers.map((h) => <HelperCard key={h.id} helper={h} isNew={isNew} pages={pages} press={press} />)}</ul>}
      {others.length > 0 && (
        <p className="text-label-sm text-foreground/70" data-work-more={others.reduce((n, state) => n + more[state], 0)}>
          {t('specs.recovery.work.more.lead')} {others.map((state) => t(`specs.recovery.work.more.${state}`, { count: more[state], number: formatNumber(more[state]) })).join(', ')}.
          {onShowAreas && <> <button type="button" className={`${SPECS_LINK_ACTION} text-foreground pointer-coarse:min-h-11`} onClick={onShowAreas} data-work-all="">{t('specs.recovery.work.more.show')}</button></>}
        </p>
      )}
    </section>
  )
}

const CHIP = 'inline-flex w-fit shrink-0 items-center whitespace-nowrap rounded-md px-1.5 py-0.5 text-label-sm font-medium'

function Flags({ row }: { row: ReadyRow }) {
  const { t } = useTranslation()
  const { differs, questions } = needsOf(row)
  if (row.page.state === 'gone') return <span className="text-foreground/70">{t('specs.recovery.work.ready.gone')}</span>
  return (
    <span className="flex min-w-0 flex-wrap gap-1" data-work-flags={`${differs}/${questions}`}>
      {differs > 0 && <span className={`${CHIP} ${KIND_LOOK.differs.box}`}>{t('specs.recovery.work.ready.differs', { count: differs, number: formatNumber(differs) })}</span>}
      {questions > 0 && <span className={`${CHIP} ${KIND_LOOK.unclear.box}`}>{t('specs.recovery.work.ready.questions', { count: questions, number: formatNumber(questions) })}</span>}
      {differs + questions === 0 && <span className={`${CHIP} bg-foreground/[0.06] text-foreground/80`}>{t('specs.recovery.work.ready.none')}</span>}
    </span>
  )
}

const pageHref = (page: RecoveryWrittenPage, place: LinePlace, runId: string): string | null =>
  !page.mayRead ? null : page.documentId ? ownDocPath(place.orgSlug, place.projectKey, page) : page.proposal ? takeOverPath(place.orgSlug, place.projectKey, { run: runId }, page.proposal) : null

function Ready({ run, pages, place }: { run: RecoveryRun; pages: RecoveryWorkPages; place: LinePlace }) {
  const { t } = useTranslation()
  const person = usePersonName()
  const id = useId()
  const [shown, setShown] = useKeptMost('writing-pages', PAGES_SHOWN)
  const rows = useMemo(() => readyRows(pages.pages), [pages])
  const body = useRef<HTMLTableSectionElement>(null)
  const goOn = useRef<number | null>(null)
  // the keyboard goes on at the first of the new rows
  useEffect(() => {
    if (goOn.current === null) return
    body.current?.children[goOn.current]?.querySelector<HTMLElement>('a[href]')?.focus()
    goOn.current = null
  }, [shown])
  const rest = rows.length - shown
  const isElses = rows.some(({ page }) => !page.mayRead && page.state !== 'gone')
  // every feature had a page: it only compares what is new with them (#2420)
  const writesNothing = run.treeVersion !== undefined && !run.pages && Object.values(run.areas).every((n) => n === 0)
  const NUMBER = 'hidden px-2 py-2.5 text-start tabular-nums @2xl:table-cell'
  return (
    <section aria-labelledby={id} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-2 p-4`} data-work-ready={rows.length + pages.more}>
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
        <h3 id={id} className="text-label-lg font-semibold">{t('specs.recovery.work.ready.title')}</h3>
        {rows.length > 1 && <p className="text-label-sm text-foreground/70">{t('specs.recovery.work.ready.sorted')}</p>}
      </div>
      {rows.length === 0 ? (
        <p className="text-label-sm text-foreground/70" data-work-ready-none="">{t(writesNothing ? 'specs.recovery.work.ready.compares' : 'specs.recovery.work.ready.empty')}</p>
      ) : (
        <table className="w-full min-w-0 table-auto text-label-sm" aria-labelledby={id}>
          <thead>
            <tr className="border-b border-border text-start text-foreground/70">
              <th scope="col" className="px-2 py-2 text-start font-medium">{t('specs.recovery.work.ready.page')}</th>
              <th scope="col" className={`${NUMBER} py-2 font-medium`}>{t('specs.recovery.work.number.requirements')}</th>
              <th scope="col" className={`${NUMBER} py-2 font-medium`}>{t('specs.recovery.work.number.criteria')}</th>
              <th scope="col" className={`${NUMBER} py-2 font-medium`}>{t('specs.recovery.work.ready.edges')}</th>
              <th scope="col" className="hidden px-2 py-2 text-start font-medium @md:table-cell">{t('specs.recovery.work.ready.flags')}</th>
              <th scope="col" className="px-2 py-2"><span className="sr-only">{t('specs.recovery.work.ready.read')}</span></th>
            </tr>
          </thead>
          <tbody ref={body}>
            {rows.slice(0, shown).map((row) => {
              const { page, designs } = row
              const href = pageHref(page, place, run.id)
              const isFeature = page.kind === 'feature'
              const counted = isFeature && page.state !== 'gone'
              return (
                <tr key={page.id} className="border-b border-border align-middle last:border-b-0" data-work-page={page.id} data-work-page-state={page.state}>
                  <th scope="row" className="min-w-0 px-2 py-2.5 text-start font-normal">
                    <span className="block font-semibold wrap-anywhere" title={page.title}><bdi>{page.title}</bdi></span>
                    {!isFeature && <span className="block text-foreground/70">{t(page.kind === 'product' ? 'specs.recovery.work.ready.product' : 'specs.recovery.work.ready.design')}</span>}
                    {page.state === 'writing' && <span className="block text-foreground/70">{t('specs.recovery.work.ready.writing')}</span>}
                    {page.state === 'taken' && <span className="block text-foreground/70">{t('specs.recovery.work.ready.taken')}</span>}
                    {/* on a narrow page the numbers stand below the name */}
                    {counted && <span className="block text-foreground/70 @2xl:hidden">{t('specs.recovery.work.ready.inWords', { requirements: t('specs.recovery.work.left.requirements', { count: page.requirements, number: formatNumber(page.requirements) }), criteria: formatNumber(page.criteria), edges: formatNumber(page.edges) })}</span>}
                    <span className="mt-1 block @md:hidden"><Flags row={row} /></span>
                    {designs.length > 0 && (
                      <span className="flex min-w-0 flex-wrap gap-x-2 text-foreground/70">
                        {designs.map((d) => {
                          const to = pageHref(d, place, run.id)
                          const words = t('specs.recovery.work.ready.itsDesign')
                          return to ? <ShellLink key={d.id} href={to} className={`${SPECS_LINK} pointer-coarse:py-2`} title={d.title} data-work-design={d.id}>{words}</ShellLink> : <span key={d.id}>{words}</span>
                        })}
                      </span>
                    )}
                  </th>
                  {[page.requirements, page.criteria, page.edges].map((n, i) => <td key={i} className={NUMBER}>{counted ? formatNumber(n) : ''}</td>)}
                  <td className="hidden px-2 py-2.5 @md:table-cell"><Flags row={row} /></td>
                  <td className="w-px px-2 py-1.5 text-end">
                    {href && <ShellLink href={href} className={`${SECONDARY_BUTTON_CLASS} min-h-8 px-2.5 py-1 text-label-sm pointer-coarse:min-h-11`} aria-label={t('specs.recovery.work.ready.readOf', { title: page.title })} data-work-read="">{t('specs.recovery.work.ready.read')}</ShellLink>}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
      {isElses && run.startedBy && <p className="text-label-sm text-foreground/70" data-work-elses="">{t('specs.recovery.work.ready.elses', { name: person(run.startedBy) })}</p>}
      {rest > 0 && (
        <button
          type="button"
          className={`${SPECS_LINK_ACTION} w-fit text-label-sm pointer-coarse:min-h-11`}
          onClick={() => {
            goOn.current = shown
            setShown(shown + PAGES_MORE)
          }}
          data-work-pages-more={rest}
        >
          {t('specs.recovery.work.ready.more', { count: rest, number: formatNumber(rest) })}
        </button>
      )}
      {rest <= 0 && pages.more > 0 && <p className="text-label-sm text-foreground/70" data-work-pages-left={pages.more}><ShellLink href={takeOverPath(place.orgSlug, place.projectKey, { run: run.id })} className={SPECS_LINK}>{t('specs.recovery.work.ready.left', { count: pages.more, number: formatNumber(pages.more) })}</ShellLink></p>}
    </section>
  )
}

function ToDo({ run, work, userId }: { run: RecoveryRun; work: RecoveryWork; userId: string }) {
  const { t } = useTranslation()
  const person = usePersonName()
  const steps = todoNow(run, work)
  return (
    <Card title={t('specs.recovery.tree.todo.title')} data-work-todo="">
      <ol className="flex min-w-0 flex-col gap-2 text-label-sm">
        {steps.map(({ step, state, of }) => {
          const side = of && of.all > 0 && !(state === 'done' && of.done === of.all) ? t(of.inFamilies ? 'specs.recovery.work.ofFamilies' : 'specs.recovery.work.of', { done: formatNumber(of.done), all: formatNumber(of.all), count: of.all }) : step === 'agree' && run.startedBy ? (run.startedBy.id === userId ? t('specs.recovery.tree.todo.you') : person(run.startedBy)) : null
          return (
            <li key={step} className="flex min-w-0 items-start gap-2" data-work-step={step} data-work-step-state={state}>
              <span className="flex h-[1.5em] shrink-0 items-center">{state === 'done' ? <CircleCheck aria-hidden="true" className="size-4 text-success" /> : state === 'now' ? run.state === 'paused' ? <Circle aria-hidden="true" className="size-4 text-accent" /> : <GoesOn /> : <Circle aria-hidden="true" className="size-4 text-foreground/50" />}</span>
              <span className={`min-w-0 flex-1 wrap-anywhere ${state === 'now' ? 'font-semibold' : 'text-secondary'}`}>{t(todoKey(step, run.isNew === true))}<span className="sr-only"> {t(state === 'done' ? 'specs.recovery.tree.todo.isDone' : state === 'now' ? 'specs.recovery.tree.todo.isNow' : 'specs.recovery.tree.todo.isOpen')}</span></span>
              {side && <span className="max-w-32 shrink-0 truncate text-foreground/70 tabular-nums"><bdi>{side}</bdi></span>}
            </li>
          )
        })}
      </ol>
    </Card>
  )
}

type LineButtonProps = Omit<Parameters<typeof LineButton>[0], 'line'>

/** Lines of the report that wait, or that somebody answered: the words, where it belongs, and one button. */
function Lines({ lines, isDiffers = false, isAnswered = false, ...button }: LineButtonProps & { lines: readonly RecoveryReportLine[]; isDiffers?: boolean; isAnswered?: boolean }) {
  const { t } = useTranslation()
  const stateWords = useStateWords()
  const [shown, setShown] = useKeptMost(`writing-${isAnswered ? 'answered' : isDiffers ? 'differs' : 'waits'}`, LINES_SHOWN)
  const rest = lines.length - shown
  return (
    <>
      <ul className="flex min-w-0 flex-col divide-y divide-border border-t border-border text-label-sm">
        {lines.slice(0, shown).map((line) => (
          <li key={line.id} className="flex min-w-0 flex-col gap-1.5 py-2.5" data-work-question={line.id} data-work-question-state={line.state}>
            {isDiffers && <LineChip kind={line.kind} />}
            <SheetLink sheet={lineSheet(line.id)} className="line-clamp-4 rounded-sm wrap-anywhere hover:text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"><bdi>{line.title}</bdi></SheetLink>
            {isAnswered && <p className="text-foreground/70 wrap-anywhere"><bdi>{stateWords(line)}</bdi></p>}
            <span className="flex min-w-0 items-center justify-between gap-2">
              <span className="min-w-0 truncate text-foreground/70" title={line.page?.title ?? line.about ?? undefined}><bdi>{line.page?.title ?? line.about}</bdi></span>
              <LineButton line={line} {...button} />
            </span>
          </li>
        ))}
      </ul>
      {rest > 0 && <button type="button" className={`${SPECS_LINK_ACTION} w-fit text-label-sm pointer-coarse:min-h-11`} onClick={() => setShown(shown + LINES_MORE)} data-work-lines-more={rest}>{t('specs.recovery.work.waits.more', { count: rest, number: formatNumber(rest) })}</button>}
    </>
  )
}

function Questions(props: LineButtonProps) {
  const { t } = useTranslation()
  const { questions, differs, answered } = useMemo(() => waitingOf(props.report), [props.report])
  const more = [{ of: 'differs', lines: differs }, { of: 'answered', lines: answered }] as const
  return (
    <Card title={t('specs.recovery.work.waits.title')} data-work-questions={questions.length}>
      {questions.length === 0 ? <p className="text-label-sm text-foreground/70" data-work-questions-none="">{t('specs.recovery.work.waits.none')}</p> : <Lines lines={questions} {...props} />}
      {more.map(({ of, lines }) => lines.length > 0 && (
        <details key={of} className="min-w-0" data-work-lines={of}>
          <summary className="cursor-pointer text-label-sm font-medium pointer-coarse:py-2.5">{t(`specs.recovery.work.waits.${of}`, { count: lines.length, number: formatNumber(lines.length) })}</summary>
          <div className="mt-2 flex min-w-0 flex-col gap-2"><Lines lines={lines} isDiffers={of === 'differs'} isAnswered={of === 'answered'} {...props} /></div>
        </details>
      ))}
      <p className="text-label-sm text-foreground/70 wrap-anywhere">{t('specs.recovery.work.waits.nobody')}</p>
    </Card>
  )
}

/** One sentence, at once when the page is there and then once a minute, for whoever does not see the page change. */
function SaidOnceAMinute({ words }: { words: string }) {
  const latest = useRef(words)
  latest.current = words
  const [said, setSaid] = useState('')
  useEffect(() => {
    const timer = setInterval(() => setSaid(latest.current), SAY_EVERY_MS)
    return () => clearInterval(timer)
  }, [])
  return <p role="status" className="sr-only" data-work-said="">{said}</p>
}

export function WritingBoard({ org, project, client, params, run, userId, seq, isUnpriced, buttons, notices, children, onReadRun }: WritingBoardProps) {
  const { t } = useTranslation()
  const person = usePersonName()
  const place = useMemo(() => ({ orgSlug: org.slug, projectKey: project.key }), [org.slug, project.key])
  const { orgId, projectId, runId } = params
  const { store: reports, view: lines } = useReportStore(client, params)
  const store = useMemo(() => {
    const at = { params: { orgId, projectId, runId } }
    return new RunWorkStore({ work: () => client.call('specs.recovery.work.get', at), pages: () => client.call('specs.recovery.work.pages', at) }, Date.now, () => void reports.read())
  }, [client, orgId, projectId, runId, reports])
  const { work, pages, goneSince, error } = useSyncExternalStore(store.subscribe, store.get, store.get)
  // a run that somebody may not read any more is another thing than a server that does not answer
  const lost = goneSince === null ? null : recoveryProblem(error)
  const readAgain = useCallback(() => void store.read(), [store])
  useEffect(readAgain, [readAgain, seq])
  usePeriodicRefresh(readAgain, run.state === 'running' || run.areas.running > 0 ? WORK_REFRESH_MS : PAUSED_WORK_REFRESH_MS)
  const { report } = lines
  usePeriodicRefresh(() => void (isMoving(lines) && reports.read()), REPORT_MOVING_MS)
  // it paused, or is over: the page of the run knows what comes then
  const isOther = work !== null && work.state !== run.state
  useEffect(() => {
    if (isOther) onReadRun()
  }, [isOther, work, onReadRun])

  const [said, onSaid] = useSaid()
  const { asking, problems, onAsk } = useAskLine(reports, onSaid)
  const { problem: refused, ...press } = useHelperPress(client, params, store, work?.helpers, run.isNew === true, onSaid)
  const sheet = useSheet()
  const shown = sheet?.kind === LINE_SHEET ? sheet : null
  const rest = useRef<HTMLDetailsElement>(null)
  const showAreas = useCallback(() => {
    if (!rest.current) return
    rest.current.open = true
    rest.current.querySelector<HTMLElement>('summary')?.focus({ preventScroll: true })
    rest.current.scrollIntoView({ block: 'start' })
  }, [])

  const isMine = run.startedBy?.id === userId
  const readable = pages?.pages.find((p) => p.mayRead && p.state === 'waits') ?? null
  const waits = report ? report.counts.nobody.open : 0
  const words = work
    ? [
        work.features.all === null ? t('specs.recovery.work.said.pages', { count: work.features.written, number: formatNumber(work.features.written) }) : t('specs.recovery.work.said.features', { count: work.features.all, done: formatNumber(work.features.written), all: formatNumber(work.features.all) }),
        ...(waits > 0 ? [t('specs.recovery.work.said.questions', { count: waits, number: formatNumber(waits) })] : []),
      ].join(' ')
    : ''
  return (
    <div className="@container flex min-w-0 flex-col gap-4" data-writing-board={run.id} data-work-at={work?.at}>
      <header className="flex min-w-0 flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <p className="min-w-0 flex-1 basis-72 text-label-sm text-foreground/70 wrap-anywhere" data-work-lead="">{run.state === 'paused' ? t('specs.recovery.work.lead.paused') : isMine ? t('specs.recovery.work.lead.mine') : t('specs.recovery.work.lead.other', { name: person(run.startedBy) })}</p>
        <div className="flex min-w-0 flex-wrap items-center gap-2 pointer-coarse:[&>*]:min-h-11">
          {buttons}
          {readable && <ShellLink href={takeOverPath(org.slug, project.key, { run: runId })} className={run.allowed.includes('continue') ? SECONDARY_BUTTON_CLASS : PRIMARY_BUTTON_CLASS} data-work-read-ready="">{t('specs.recovery.work.readReady')}</ShellLink>}
        </div>
      </header>
      {notices}
      {lost && !isOutOfReach(lost) && <SpecsProblemNotice problem={lost} onRetry={readAgain} />}
      {goneSince !== null && isOutOfReach(lost) && <Notice tone="info"><span data-work-gone="">{t('specs.recovery.work.gone', { time: formatDateTime(goneSince) })} <button type="button" className={SPECS_LINK_ACTION} onClick={readAgain}>{t('specs.recovery.work.goneAgain')}</button></span></Notice>}
      <p role="status" data-press-result="" className="rounded-md border border-border bg-accent-tint px-3 py-2 text-label-sm wrap-anywhere empty:sr-only" data-work-status="">{said}</p>
      <SaidOnceAMinute words={words} />
      {!work ? (
        error ? <SpecsProblemNotice problem={recoveryProblem(error)} onRetry={readAgain} /> : <SkeletonRows rows={8} label={t('specs.recovery.work.loading')} />
      ) : (
        <>
          <Numbers run={run} work={work} pages={pages} isUnpriced={isUnpriced} />
          <div className="grid min-w-0 items-start gap-4 @4xl:grid-cols-[minmax(0,1fr)_20rem]">
            <div className="@container flex min-w-0 flex-col gap-4">
              <Helpers isNew={run.isNew === true} work={work} pages={pages} press={{ ...press, mayPlan: run.allowed.includes('plan') }} onShowAreas={showAreas} />
              <SpecsProblemNotice problem={refused} sends />
              {pages && <Ready run={run} pages={pages} place={place} />}
            </div>
            <div className="flex min-w-0 flex-col gap-4">
              <ToDo run={run} work={work} userId={userId} />
              {report && <Questions report={report} place={place} asking={asking} onAsk={onAsk} />}
              {[...problems].map(([id, problem]) => <SpecsProblemNotice key={id} problem={problem} />)}
            </div>
          </div>
        </>
      )}
      <details ref={rest} className={`${SPECS_PANEL} min-w-0`} data-work-rest="">
        <summary className="cursor-pointer px-4 py-3 text-label font-medium">{t('specs.recovery.work.rest')}</summary>
        <div className="flex min-w-0 flex-col gap-4 border-t border-border p-4">{children}</div>
      </details>
      {shown && report && <LineSheet sheet={shown} line={lineOf(report, shown.id)} {...{ report, place, org, projectId, client, onSaid }} store={reports} isQueued={lines.queued.has(shown.id)} notChanged={lines.notChanged.get(shown.id) ?? null} />}
    </div>
  )
}
