/**
 * RPO-7.3: one long recovery run: where it is, what it cost and will cost, how long it takes, the buttons of who edits the
 * project, its areas with what each proposed, and once it ended a report. The run is read again every few seconds while
 * the agent works, the areas only when one of them changed (`areasMark`).
 *
 * SOU-1: what it read of what people wrote, and what is only on paper (SourcesRead.tsx).
 *
 * DGN-2: the pages of the system's design, which it writes after the areas, and the pages about parts whose code is gone.
 *
 * OLD-3: its rules beside their code (RulesChecked.tsx). A run of the kind `check` has nothing but these: no areas, no documents.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { RecoveryArea, RecoveryRepository, RecoveryRun, SpecProjectDetail } from '@nexgile/platform-client'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { formatDateTime, formatNumber } from '../../format'
import { DangerButton, Notice, PRIMARY_BUTTON_CLASS, PrimaryButton, SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { ProjectWorkInLine } from '../../cloud/line/JobInLine'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { useFlag, useSetFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { JobTrouble } from '../agent/JobTrouble'
import { ownersAtWork, ownersOfRun, peopleByOwner } from '../code-owners/model'
import { RunOwners } from '../code-owners/RunOwners'
import { useCodeOwners } from '../code-owners/useCodeOwners'
import { USES_LINK } from '../code-uses/UsesResult'
import { useWhoCan } from '../components/only-read'
import { mayChooseModel } from '../model-words/model-words'
import { useModelWords } from '../model-words/use-model-words'
import { useWithoutPrice, WithoutPrice } from '../agent/without-price'
import { FirstWeekSaid, type FirstWeekAnswer } from '../automations/FirstWeek'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { isOutOfReach, useComesBack } from '../hooks/use-comes-back'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { askPath, designDocPath, designPath, featuresPath, runReportPath, takeOverPath, unusedCodePath } from '../paths'
import { projectAllows } from '../permissions'
import { ProgressBar } from '../rule-checks/ProgressBar'
import { AreaList, areaRowId, type AreaAsk } from './AreaList'
import { CreateAreaDialog } from './CreateArea'
import { AreaDialog, BudgetDialog, ModelDialog, StepDialog, type RunParams, type RunStep } from './dialogs'
import { areasOf, endedWithoutReason, FEWER_KEYS, fewerAtOnce, isCheckingRules, isAsPressed, isBeforePlan, isCheckRun, isComparing, isDrawingMap, isOver, isTimeOfPages, isWritingPages, kept, moneyOfPause, leftOutWords, mapLines, pagesOf, PAUSE_KEYS, readProgress, recoveryProblem, REPOSITORY_ERROR_KEYS, stopWords, timeWords, tookWords, usd, wasDiscarded, withoutPrice, wroteNothing, type RecoveryProblem, type RecoveryQuery } from './model'
import { Boxed, RunBadge, usePersonName, useRunName, useSend } from './parts'
import { asksForTree } from './product-tree'
import { RulesChecked } from './RulesChecked'
import { withReport } from './run-report'
import { isBeingWritten } from './run-work'
import { RunSources } from './SourcesRead'
import { TreeApproval } from './TreeApproval'
import { ModelFact, ModelsAway, ModelsDid } from './WorkModel'
import { WritingBoard } from './WritingBoard'
import { runWords, useRunWords } from './tree-words'

/** How often a run is read again while the agent works, and otherwise. */
export const WORKING_REFRESH_MS = 5_000
export const RESTING_REFRESH_MS = 60_000

/** A paused run lets its areas end, and a stopped one ends them within half a minute: that is still to be shown. */
export const refreshEvery = (run: Pick<RecoveryRun, 'state' | 'areas' | 'pages'> | null): number =>
  run && (run.state === 'planning' || run.state === 'reading' || run.state === 'running' || run.areas.running > 0 || (run.pages?.running ?? 0) > 0) ? WORKING_REFRESH_MS : RESTING_REFRESH_MS

/** Every area of a run, in its order. */
export async function readAreas(client: SpecsClient, params: RunParams): Promise<RecoveryArea[]> {
  const all: RecoveryArea[] = []
  for (let after: number | undefined; ; ) {
    const { items, next } = await client.call('specs.recovery.areas', { params, query: after === undefined ? {} : { after } })
    all.push(...items)
    if (next === null || (after !== undefined && next <= after)) return all
    after = next
  }
}

/** The run as it is now, and its areas; `read` reads them again, `show` takes an answer that a button got. */
export function useRun(client: SpecsClient, { orgId, projectId, runId }: RunParams) {
  const [run, setRun] = useState<RecoveryRun | null>(null)
  const [areas, setAreas] = useState<readonly RecoveryArea[] | null>(null)
  const [problem, setProblem] = useState<RecoveryProblem | null>(null)
  const round = useRef(0)
  const reading = useRef(false)
  /** The mark of the areas that are shown. */
  const mark = useRef<string | null>(null)

  const take = useCallback(
    async (mine: number, now: RecoveryRun) => {
      setRun(now)
      if (now.areasMark === mark.current) return
      const list = await readAreas(client, { orgId, projectId, runId })
      if (mine !== round.current) return
      mark.current = now.areasMark
      setAreas((before) => kept(before, list))
    },
    [client, orgId, projectId, runId],
  )
  const work = useCallback(
    async (get: () => Promise<RecoveryRun>) => {
      const mine = ++round.current
      reading.current = true
      try {
        const now = await get()
        if (mine !== round.current) return
        await take(mine, now)
        if (mine === round.current) setProblem(null)
      } catch (error) {
        if (mine === round.current) setProblem(recoveryProblem(error))
      } finally {
        if (mine === round.current) reading.current = false
      }
    },
    [take],
  )
  const read = useCallback(() => work(() => client.call('specs.recovery.get', { params: { orgId, projectId, runId } })), [work, client, orgId, projectId, runId])
  const show = useCallback((now: RecoveryRun) => void work(() => Promise.resolve(now)), [work])
  useEffect(() => {
    void read()
    return () => {
      // an answer after the page is left is nobody's
      round.current += 1
    }
  }, [read])
  // a slow answer is waited for, not asked for again
  usePeriodicRefresh(() => void (reading.current || read()), refreshEvery(run))
  return { run, areas, problem, read, show }
}

function Fact({ label, children, ...data }: { label: string; children: ReactNode; [data: `data-${string}`]: string | number | undefined }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-label-sm font-medium">{label}</dt>
      <dd className="min-w-0 text-label-sm text-foreground/80 wrap-anywhere" {...data}>{children}</dd>
    </div>
  )
}

/** OLD-3: the same of a run that only checks rules. */
function useCheckText(userId: string) {
  const { t } = useTranslation()
  const who = useWhoCan()
  return (run: RecoveryRun): string => {
    const { state, allowed, rules } = run
    const n = (count = 0) => ({ count, number: formatNumber(count) })
    if (state === 'planned') return [t('specs.recovery.check.now.planned', n(rules?.open)), who(run.budgetUsd !== null ? (allowed.includes('start') ? 'specs.recovery.check.now.start' : 'specs.recovery.now.notStarted') : allowed.includes('budget') ? 'specs.recovery.check.now.needsBudget' : 'specs.recovery.check.now.waitsForBudget')].join(' ')
    if (state === 'paused') return t(run.pause === 'budget' ? 'specs.recovery.check.now.budget' : PAUSE_KEYS[run.pause ?? 'person'])
    if (state === 'running') return [t('specs.recovery.now.checking', n(rules?.open)), ...(run.startedBy?.id === userId ? [t('specs.recovery.check.now.yours')] : [])].join(' ')
    if (state === 'done') return [t('specs.recovery.check.now.done'), ...(rules && rules.person > 0 ? [t('specs.recovery.rules.person', n(rules.person))] : [])].join(' ')
    if (state === 'stopped') return t(wasDiscarded(run) ? 'specs.recovery.check.now.discarded' : 'specs.recovery.check.now.stopped')
    return t(REPOSITORY_ERROR_KEYS[run.error ?? 'internal'])
  }
}

/**
 * What the run is doing, or waits for, in a sentence or two; the person it works for is told what it is ready with. `hasReport`: false where the
 * switch is off by now, so that nobody is sent to a report that does not open.
 */
export function useStateText(userId: string, hasReport = true) {
  const { t: words } = useTranslation()
  const who = useWhoCan()
  const checkText = useCheckText(userId)
  const pauseText = (run: RecoveryRun): string => {
    const t = runWords(words, run.way)
    const money = moneyOfPause(run)
    if (money === 'raised') return t('specs.recovery.pause.budgetRaised')
    if (money === 'lacks' && run.allowed.includes('budget')) return t('specs.recovery.pause.budgetYours', { least: usd(run.leastBudgetUsd!) })
    return t(PAUSE_KEYS[run.pause ?? 'person'])
  }
  return (run: RecoveryRun): string => {
    if (isCheckRun(run)) return checkText(run)
    const t = runWords(words, run.way)
    const { state, areas, allowed, pages } = run
    // WHL-7: a product without code
    const isNew = run.isNew === true
    if (state === 'planning') return t(run.way !== 'tree' ? 'specs.recovery.now.planning' : isNew ? 'specs.recovery.now.planningNew' : 'specs.recovery.now.planningTree')
    // nobody reads, because the last tries failed or no machine is free: that comes before what is being done
    if (state === 'reading' && run.restsUntil) return t('specs.recovery.now.rests', { time: formatDateTime(run.restsUntil) })
    if (state === 'reading' && run.noMachine) return t('specs.recovery.now.noMachine')
    if (state === 'reading') return [t(run.reading?.compared ? (isNew ? 'specs.recovery.now.comparingTreeNew' : 'specs.recovery.now.comparingTree') : run.reading?.step === 'tree' ? 'specs.recovery.now.makingTree' : isNew ? 'specs.recovery.now.readingNew' : 'specs.recovery.now.reading'), ...(run.startedBy?.id === userId ? [t('specs.recovery.now.readingYours')] : [])].join(' ')
    if (state === 'paused' && run.reading && run.pause === 'budget' && run.budgetUsd === null) return who('specs.recovery.pause.readingBudget')
    if (state === 'planned') return who(run.budgetUsd !== null ? (allowed.includes('start') ? 'specs.recovery.now.planned' : 'specs.recovery.now.plannedReader') : allowed.includes('budget') ? 'specs.recovery.now.needsBudget' : 'specs.recovery.now.waitsForBudget')
    if (state === 'paused') return [pauseText(run), ...(pages && pages.running > 0 ? [t('specs.recovery.pages.finishing', { count: pages.running, number: formatNumber(pages.running) })] : []), ...(areas.running > 0 ? [t(run.way === 'tree' ? 'specs.recovery.now.finishingTree' : 'specs.recovery.now.finishing', { count: areas.running, areas: formatNumber(areas.running) })] : [])].join(' ')
    if (run.restsUntil) return [t('specs.recovery.now.rests', { time: formatDateTime(run.restsUntil) }), ...(areas.failed > 0 && allowed.includes('plan') ? [t('specs.recovery.now.restsAgain')] : [])].join(' ')
    if (isDrawingMap(run) && !run.noMachine) return [t(run.map!.state === 'drawing' ? 'specs.recovery.map.drawing' : 'specs.recovery.map.looking'), ...(run.startedBy?.id === userId ? [t('specs.recovery.now.yours')] : [])].join(' ')
    if (isWritingPages(run) && pages!.running > 0) return [t('specs.recovery.now.areasOver'), t('specs.recovery.pages.writing', { count: pages!.running, number: formatNumber(pages!.running) }), ...(run.startedBy?.id === userId ? [t('specs.recovery.now.yours')] : [])].join(' ')
    if (isCheckingRules(run)) return [t('specs.recovery.now.areasOver'), t('specs.recovery.now.checking', { count: run.rules!.open, number: formatNumber(run.rules!.open) })].join(' ')
    if (state === 'running') return isComparing(run) && !run.noMachine ? t(run.readsRest ? 'specs.recovery.now.readsRest' : 'specs.recovery.now.comparing') : [areas.running > 0 ? t('specs.recovery.now.running', { count: areas.running, areas: formatNumber(areas.running) }) : t(run.noMachine ? 'specs.recovery.now.noMachine' : isWritingPages(run) ? 'specs.recovery.pages.next' : 'specs.recovery.now.next'), ...(run.startedBy?.id === userId ? [t('specs.recovery.now.yours')] : [])].join(' ')
    if (state === 'done') return t(wroteNothing(run) ? 'specs.recovery.now.doneNothing' : run.way === 'tree' && hasReport ? 'specs.recovery.now.doneTree' : 'specs.recovery.now.done')
    if (state === 'stopped') return t(wasDiscarded(run) ? 'specs.recovery.now.discarded' : 'specs.recovery.now.stopped')
    return t(REPOSITORY_ERROR_KEYS[run.error ?? 'internal'])
  }
}

export function RunFacts({ run, isUnpriced = false, areas, mapHref = null, pagesHref = null, hasReport = true, model = null, onReview }: { /** False where the switch is off by now: the questions are not looked for in a report that does not open. */ hasReport?: boolean;  /** TIM-3: how strong its models are. */ model?: ReactNode;  run: RecoveryRun; /** The map of the system. */ mapHref?: string | null; /** BIG-2: where the pages that it wrote are read and taken over. */ pagesHref?: string | null; /** Nobody entered a price for the agent's model. */ isUnpriced?: boolean; areas: readonly RecoveryArea[] | null; /** Shows the areas with documents that nobody created. */ onReview(): void }) {
  const t = useRunWords(run.way)
  const person = usePersonName()
  const { estimate, timeLeft, toReview } = run
  const hasNoPrice = withoutPrice(run) || (isUnpriced && run.spentUsd === 0)
  const over = isOver(run)
  // WLK-1: before there is a tree nothing is left to guess from: "$0.01 to $0.01" of a run without files is what it cost so far, said twice
  const knowsNothing = !over && estimate?.basis === 'assumed' && estimate.lowUsd === estimate.highUsd
  const isCheck = isCheckRun(run)
  const worked = run.startedAt !== null
  const took = run.startedAt && run.endedAt ? tookWords(run.startedAt, run.endedAt) : null
  const left = timeLeft && timeWords(timeLeft)
  const changed = over ? (areas ?? []).reduce((n, a) => n + (a.changedFiles ?? 0), 0) : 0
  return (
    <dl className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-3" data-recovery-facts="">
      <Fact label={t(over ? 'specs.recovery.facts.cost' : 'specs.recovery.facts.costNow')} data-recovery-spent={run.spentUsd}>
        {withoutPrice(run) ? t('specs.agent.price.notKnown') : run.budgetUsd === null ? t('specs.recovery.facts.spent', { spent: usd(run.spentUsd) }) : t('specs.recovery.facts.spentOf', { spent: usd(run.spentUsd), budget: usd(run.budgetUsd) })}
        {hasNoPrice && <span className="block" data-recovery-no-price=""><WithoutPrice of="run" /></span>}
      </Fact>
      {estimate && !hasNoPrice && !knowsNothing && (
        <Fact label={t('specs.recovery.facts.estimate')} data-recovery-estimate={estimate.basis}>
          {t('specs.recovery.facts.range', { low: usd(estimate.lowUsd), high: usd(estimate.highUsd) })}
          <span className="block">{isCheck ? t(estimate.basis === 'measured' ? 'specs.recovery.check.measured' : 'specs.recovery.check.assumed') : estimate.basis === 'measured' ? t('specs.recovery.facts.measured', { count: estimate.areas, areas: formatNumber(estimate.areas) }) : t('specs.recovery.facts.assumed')}</span>
          {/* WHL-3: why fewer are worked on than may be, before the run pauses */}
          {!isCheck && worked && !over && estimate.basis === 'measured' && run.budgetUsd !== null && estimate.lowUsd > run.budgetUsd && <span className="block" data-recovery-short="">{t('specs.recovery.facts.short', { budget: usd(run.budgetUsd) })}</span>}
        </Fact>
      )}
      {model && <Fact label={t('specs.recovery.models.label')} data-recovery-how="">{model}</Fact>}
      {left && timeLeft && (
        <Fact label={t('specs.recovery.facts.timeLeft')} data-recovery-time-left={`${timeLeft.lowMinutes}-${timeLeft.highMinutes}`}>
          {t(left.key, { count: left.high, low: formatNumber(left.low), high: formatNumber(left.high) })}
          <span className="block">{[t(isTimeOfPages(run) ? 'specs.recovery.pages.measured' : 'specs.recovery.facts.measured', { count: timeLeft.areas, areas: formatNumber(timeLeft.areas) }), ...(run.state === 'paused' ? [t('specs.recovery.facts.fromContinue')] : []), ...(timeLeft.dailyLimitUsd !== null ? [t('specs.recovery.facts.dailyLimit', { limit: usd(timeLeft.dailyLimitUsd) })] : [])].join(' ')}</span>
        </Fact>
      )}
      {took && <Fact label={t('specs.recovery.facts.took')} data-recovery-took="">{t(took.key, { count: took.count, high: formatNumber(took.count) })}</Fact>}
      {worked && <Fact label={t(over ? 'specs.recovery.facts.workedFor' : 'specs.recovery.facts.worksFor')} data-recovery-works-for="">{person(run.startedBy)}</Fact>}
      {worked && !isCheck && (
        <Fact label={t('specs.recovery.facts.documents')} data-recovery-documents-of={`${run.created}/${run.documents}`}>
          {t('specs.recovery.facts.proposed', { count: run.documents, documents: formatNumber(run.documents), created: formatNumber(run.created) })}
          {toReview.areas > 0 && <button type="button" className="block min-h-6 text-start underline underline-offset-2 hover:text-accent" onClick={onReview} data-recovery-review={toReview.areas}>{t(run.pages ? 'specs.recovery.pages.toReview' : 'specs.recovery.facts.toReview', { count: toReview.areas, areas: formatNumber(toReview.areas) })}</button>}
          {pagesHref && run.documents > 0 && <ShellLink href={pagesHref} className="block min-h-6 w-fit content-center underline underline-offset-2 hover:text-accent" data-recovery-pages={run.documents}>{t('specs.recovery.facts.readPages')}</ShellLink>}
        </Fact>
      )}
      {run.map && (
        <Fact label={t('specs.recovery.map.label')} data-recovery-map={run.map.state}>
          {mapLines(run, run.map).map(({ key, values }) => <span key={key} className="block" data-recovery-map-line={key.split('.').at(-1)}>{t(key, values)}</span>)}
          {mapHref !== null && ((run.map.state === 'drawn' && run.map.parts > 0) || run.map.state === 'failed') && <ShellLink href={mapHref} className="underline underline-offset-2 hover:text-accent" data-recovery-map-open="">{t('specs.recovery.map.open')}</ShellLink>}
        </Fact>
      )}
      {run.questions > 0 && <Fact label={t('specs.recovery.facts.questions')} data-recovery-questions={run.questions}>{t(run.way === 'tree' && hasReport ? 'specs.recovery.facts.askedTree' : 'specs.recovery.facts.asked', { count: run.questions, questions: formatNumber(run.questions) })}</Fact>}
      {changed > 0 && <Fact label={t('specs.recovery.facts.changed')} data-recovery-changed={changed}>{t('specs.recovery.facts.changedFiles', { count: changed, files: formatNumber(changed) })}</Fact>}
    </dl>
  )
}

/** BIG-1: not all that the run proposes fits into the project; said before somebody starts it, and while it works. */
export function NoRoom({ room, featuresHref }: { room: NonNullable<RecoveryRun['room']>; featuresHref: string }) {
  const { t } = useTranslation()
  // each area to come proposes one feature or more
  const features = room.areas + room.waitingFeatures
  const words = [
    ...(features > room.features ? [t('specs.recovery.room.features', { count: room.features, left: formatNumber(room.features), wanted: formatNumber(features) })] : []),
    ...(room.waitingDesigns > room.designs ? [t('specs.recovery.room.designs', { count: room.designs, left: formatNumber(room.designs), wanted: formatNumber(room.waitingDesigns) })] : []),
  ].join(' ')
  return (
    <Notice tone="info">
      <span data-recovery-no-room={`${room.features}/${room.designs}`}>{words} {t('specs.recovery.room.stays')}</span>{' '}
      <ShellLink href={featuresHref} className="underline underline-offset-2 hover:text-accent">{t('specs.recovery.room.open')}</ShellLink>
    </Notice>
  )
}

/** DGN-2: how many steps of the design are done (an overview, one part, or the designs of all features of a family); before the run starts, how many it will write. */
export function PagesProgress({ pages, isStarted, way }: { pages: NonNullable<RecoveryRun['pages']>; isStarted: boolean; way?: RecoveryRun['way'] }) {
  const t = useRunWords(way)
  const { total, ended } = pagesOf({ pages })
  if (!isStarted) return <p className="text-label-sm" data-recovery-pages-progress={`0/${total}`}>{t('specs.recovery.pages.planned', { count: total, number: formatNumber(total) })}</p>
  const text = t('specs.recovery.pages.progress', { count: total, done: formatNumber(ended), number: formatNumber(total) })
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <p className="text-label-sm" data-recovery-pages-progress={`${ended}/${total}`}>{[text, ...(pages.failed > 0 ? [t('specs.recovery.pages.failed', { count: pages.failed, number: formatNumber(pages.failed) })] : [])].join(' ')}</p>
      <ProgressBar done={ended} of={total} label={t('specs.recovery.pages.progressLabel')} text={text} />
    </div>
  )
}

/** DGN-2: the pages about parts whose code is gone. A person decides whether one is still needed. */
export function GonePages({ pages, href }: { pages: NonNullable<RecoveryRun['map']>['gone']; /** The address of a design by its file name. */ href(name: string): string }) {
  const { t } = useTranslation()
  return (
    <Notice tone="info">
      <div className="flex min-w-0 flex-col gap-1" data-recovery-gone={pages.length}>
        <p>{t('specs.recovery.pages.gone', { count: pages.length, number: formatNumber(pages.length) })}</p>
        <ul className="list-disc ps-5">
          {pages.map((p) => <li key={p.id} className="wrap-anywhere">{p.name === null ? p.title : <ShellLink href={href(p.name)} className="underline underline-offset-2 hover:text-accent">{p.title}</ShellLink>}</li>)}
        </ul>
        <p>{t('specs.recovery.pages.goneWhat')}</p>
      </div>
    </Notice>
  )
}

/**
 * For each repository: the files of its areas, and why the others are in none. Those that are probably never used (DBR-8) are
 * named, with the page on which a person puts them back (`unusedHref`; null while that is turned off).
 */
export function LeftOut({ repositories, unusedHref = null, tree = false }: { repositories: readonly RecoveryRepository[]; unusedHref?: ((repositoryId: string) => string) | null; tree?: boolean }) {
  const t = useRunWords(tree ? 'tree' : undefined)
  if (repositories.length === 0) return null
  return (
    <details className="min-w-0 text-label-sm" data-recovery-left-out="">
      <summary className="cursor-pointer py-2.5 font-medium">{t(tree ? 'specs.recovery.leftOut.titleTree' : 'specs.recovery.leftOut.title')}</summary>
      <ul className="flex min-w-0 flex-col gap-3">
        {repositories.map((r) => (
          <li key={r.id} className="flex min-w-0 flex-col gap-1" data-recovery-repository-of={r.fullName}>
            <p id={`left-out-${r.id}`} className="break-all font-mono">{r.fullName}</p>
            {r.error ? <p>{t(REPOSITORY_ERROR_KEYS[r.error])}</p> : r.files !== null && r.planned !== null && <p className="text-foreground/80">{t('specs.recovery.leftOut.planned', { count: r.files, files: formatNumber(r.files), planned: formatNumber(r.planned) })}</p>}
            {r.truncated && <p>{t('specs.recovery.leftOut.truncated')}</p>}
            {r.leftOut.length > 0 && (
              <ul className="list-disc ps-5 text-foreground/80">
                {r.leftOut.map((l) => {
                  const { key, values } = leftOutWords(l)
                  return (
                    <li key={l.reason} className="wrap-anywhere" data-recovery-left-reason={l.reason}>
                      {t(key, values)}
                      {l.named && l.named.length > 0 ? (
                        <>
                          {': '}<span className="break-all font-mono" data-recovery-left-named={l.named.length}>{l.named.join(', ')}</span>
                          {l.files > l.named.length && <> {t('specs.recovery.leftOut.more', { count: l.files - l.named.length, files: formatNumber(l.files - l.named.length) })}</>}
                        </>
                      ) : (
                        l.folders.length > 0 && <>{': '}<span className="break-all font-mono">{l.folders.map((folder) => (folder === '/' ? t('specs.designDocs.coverage.rootFiles') : folder)).join(', ')}</span></>
                      )}
                      {l.reason === 'unused' && unusedHref && <> <ShellLink href={unusedHref(r.id)} aria-describedby={`left-out-${r.id}`} className={USES_LINK} data-recovery-unused-link="">{t('specs.recovery.leftOut.unusedOpen')}</ShellLink></>}
                    </li>
                  )
                })}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </details>
  )
}

/** The features that are the same under two names, as the last answer of the run found: a person puts them together. */
export function Merges({ merges, featuresHref }: { merges: RecoveryRun['merges']; featuresHref: string }) {
  const { t } = useTranslation()
  const id = useId()
  if (merges.length === 0) return null
  return (
    <section aria-labelledby={id} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-2 px-4 py-3`} data-recovery-merges={merges.length}>
      <h2 id={id} className="text-xl font-semibold tracking-tight">{t('specs.recovery.merges.title')}</h2>
      <p className="max-w-3xl text-label-sm text-foreground/80">{t('specs.recovery.merges.text')} <ShellLink href={featuresHref} className="underline underline-offset-2 hover:text-accent">{t('specs.recovery.merges.open')}</ShellLink></p>
      <ul className="flex min-w-0 flex-col divide-y divide-border">
        {merges.map((m) => (
          <li key={`${m.keep.name}:${m.drop.name}`} className="flex min-w-0 flex-col gap-0.5 py-2 text-label-sm" data-recovery-merge={m.drop.name}>
            <p className="font-medium wrap-anywhere">{t('specs.recovery.merges.pair', { keep: m.keep.title, drop: m.drop.title })}</p>
            <p className="text-foreground/80 wrap-anywhere">{m.reason}</p>
            <p className="text-foreground/70">{t(m.drop.created ? (m.keep.created ? 'specs.recovery.merges.both' : 'specs.recovery.merges.onlyDrop') : 'specs.recovery.merges.notCreated')}</p>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** WHL-2: the tree that somebody approved, read once it is opened. */
function ApprovedTree(props: Pick<Parameters<typeof TreeApproval>[0], 'org' | 'project' | 'client' | 'params' | 'userId' | 'seq'> & { run: RecoveryRun }) {
  const { t } = useTranslation()
  // where nothing was written, the tree is all that the run found
  const isAll = wroteNothing(props.run)
  const [isOpen, setOpen] = useState(isAll)
  return (
    <details open={isAll} className="min-w-0" onToggle={(event) => setOpen(event.currentTarget.open)} data-recovery-tree="">
      <summary className="cursor-pointer py-2.5 text-label font-medium">{t('specs.recovery.tree.show')}</summary>
      {isOpen && <TreeApproval {...props} isReading />}
    </details>
  )
}

type Open = { dialog: RunStep | 'budget' | 'model' } | { dialog: 'area'; what: Exclude<AreaAsk, 'take_back' | 'stop'>; area: RecoveryArea }

export function RunView({ org, project, client, runId, userId, seq, query, isStarting = false, onStarted, onQuery, onChanged }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; runId: string; userId: string; /** Counts what happened in the project. */ seq: number; query: RecoveryQuery; /** A button above the run asked for its start: the question stands open once the run is there, and `onStarted` says that it was asked. */ isStarting?: boolean; onStarted?(): void; onQuery(next: Partial<RecoveryQuery>): void; /** The run is in another state: the list of runs is read again. */ onChanged(): void }) {
  const { t } = useTranslation()
  const unusedOn = useFlag('specs.unused_code', org.orgId)
  const treeOn = useSetFlag('specs.full_depth', org.orgId)
  const params: RunParams = useMemo(() => ({ orgId: org.orgId, projectId: project.id, runId }), [org.orgId, project.id, runId])
  const isUnpriced = useWithoutPrice(project.id)
  // TIM-3: how strong the models are
  const words = useModelWords(client, org.orgId, treeOn ? project.id : null, 'agent')
  const { run, areas, problem, read, show } = useRun(client, params)
  const readAgain = useCallback(() => void read(), [read])
  // while it is written the page says itself that nobody answers, and since when: one thing is said once
  const isSaidBelow = treeOn && isBeingWritten(run) && isOutOfReach(problem)
  useComesBack(isSaidBelow ? problem : null, read)
  const { busy, problem: refused, send } = useSend(readAgain)
  const [open, setOpen] = useState<Open | null>(null)
  /** SWI-1: what came of the automations that were ticked when the run was approved. */
  const [firstWeek, setFirstWeek] = useState<{ of: string; answers: readonly FirstWeekAnswer[] } | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const stateText = useStateText(userId, treeOn)
  const runName = useRunName()
  const state = run?.state

  const seen = useRef(seq)
  useEffect(() => {
    if (seen.current !== seq) readAgain()
    seen.current = seq
  }, [seq, readAgain])
  const was = useRef(state)
  useEffect(() => {
    if (was.current !== undefined && was.current !== state) {
      onChanged()
      // the button that was pressed went with the state it was for
      if (isFocusLost()) heading.current?.focus({ preventScroll: true })
    }
    was.current = state
  }, [state, onChanged])

  // Pause and Continue take turns in one place: whoever pressed one with a key stands on the other
  const turned = useRef(false)
  useEffect(() => {
    if (!turned.current || busy) return
    turned.current = false
    if (isFocusLost() || document.activeElement === heading.current) document.querySelector<HTMLElement>('[data-recovery-press="pause"], [data-recovery-press="continue"], [data-recovery-press="raise"]')?.focus({ preventScroll: true })
  }, [busy, state])

  // A button of an area can be gone with what it did: then the caret goes on from the area, or from the list without it
  const pressed = useRef<string | null>(null)
  useEffect(() => {
    if (open || pressed.current === null) return
    if (isFocusLost()) (document.getElementById(areaRowId(pressed.current)) ?? list.current)?.focus({ preventScroll: true })
    else if (!list.current?.contains(document.activeElement)) pressed.current = null
  }, [open, areas])

  // who may start it, and say or know what it may cost
  const mayStart = run !== null && run.allowed.includes('start') && (run.budgetUsd !== null || run.allowed.includes('budget'))
  useEffect(() => {
    // a plan that was just asked for is ready in a moment
    if (!isStarting || !run || isBeforePlan(run)) return
    onStarted?.()
    if (mayStart) setOpen({ dialog: 'start' })
  }, [isStarting, run, mayStart, onStarted])

  const { orgId, projectId } = params
  const owned = useMemo(() => ownersOfRun(areas ?? []), [areas])
  const atWork = useMemo(() => ownersAtWork(areas ?? []), [areas])
  // without an answer the areas still say whose code they are
  const owners = useCodeOwners(client, orgId, projectId, owned.size > 0)
  const peopleOf = useMemo(() => peopleByOwner(owners.view), [owners.view])
  const onAsk = useCallback(
    (area: RecoveryArea, what: AreaAsk) => {
      pressed.current = area.id
      if (what !== 'take_back' && what !== 'stop') return setOpen({ dialog: 'area', what, area })
      void send(async () => {
        await client.call('specs.recovery.updateArea', { params: { orgId, projectId, runId, areaId: area.id }, body: { version: area.version, ...(what === 'stop' ? { stopped: true } : { leftOut: false }) } })
        await read()
      })
    },
    [send, client, orgId, projectId, runId, read],
  )

  if (!run) return problem ? <SpecsProblemNotice problem={problem} onRetry={readAgain} /> : <SkeletonRows rows={4} label={t('specs.recovery.loading')} />
  const may = (action: RecoveryRun['allowed'][number]) => run.allowed.includes(action)
  const saved = (now: RecoveryRun) => {
    setOpen(null)
    show(now)
  }
  const press = (route: 'specs.recovery.pause' | 'specs.recovery.continue') => {
    turned.current = true
    void send(async () => {
      try {
        show(await client.call(route, { params }))
      } catch (error) {
        // somebody else pressed the same a moment before: it is as this person wants it, so there is nothing to say
        const now = recoveryProblem(error).stale ? await client.call('specs.recovery.get', { params }).catch(() => null) : null
        if (now === null || !isAsPressed(now, route === 'specs.recovery.pause' ? 'pause' : 'goOn')) throw error
        show(now)
      }
    })
  }
  const isCheck = isCheckRun(run)
  const { rules, pages } = run
  const changesModel = run.model !== undefined && may('model') && mayChooseModel(words)
  const total = areasOf(run)
  const design = pagesOf(run)
  const ended = run.areas.done + run.areas.failed
  const say = runWords(t, run.way)
  const progress = say('specs.recovery.progress', { count: total, done: formatNumber(ended), areas: formatNumber(total) })
  const reading = run.reading ? readProgress(run.reading) : null
  const readText = reading ? t(reading.text, { count: reading.of, read: formatNumber(reading.done), parts: formatNumber(reading.of) }) : ''
  const common = { client, params, run, onClose: () => setOpen(null), onStale: readAgain, onSaved: saved }
  const stopped = endedWithoutReason(run, areas ?? [])
  // the dialog has the area as it is now: after somebody else changed it, the next press sends the new version
  const asked = open?.dialog === 'area' ? (areas?.find((a) => a.id === open.area.id) ?? open.area) : null
  // WHL-2: the tree of the product comes before everything else that a run has
  const hasTree = treeOn && run.treeVersion !== undefined
  const asksTree = treeOn && asksForTree(run)
  const tree = { org, project, client, params, run, userId, seq }
  const approval = asksTree && <TreeApproval {...tree} onApproved={(now, answers) => { saved(now); if (answers.length > 0) setFirstWeek({ of: runId, answers }) }} onReadRun={read} onDiscard={may('stop') && run.state === 'planned' ? () => setOpen({ dialog: 'stop' }) : null} />
  if (approval && run.state === 'planned') return (
    <>
      <SpecsProblemNotice problem={problem} onRetry={readAgain} />
      {run.room && <NoRoom room={run.room} featuresHref={featuresPath(org.slug, project.key)} />}
      {approval}
      {open?.dialog === 'stop' && <StepDialog {...common} step="stop" />}
    </>
  )
  // to go on without more money would only pause it again
  const lacksMoney = moneyOfPause(run) === 'lacks'
  const buttons = (
    <>
      {treeOn && withReport([run]).length > 0 && <ShellLink href={runReportPath(org.slug, project.key, runId)} className={isOver(run) ? PRIMARY_BUTTON_CLASS : SECONDARY_BUTTON_CLASS} data-recovery-report="">{t('specs.recovery.report.open')}</ShellLink>}
      {mayStart && <PrimaryButton onClick={() => setOpen({ dialog: 'start' })} disabled={busy} data-recovery-press="start">{t('specs.recovery.start.save')}</PrimaryButton>}
      {lacksMoney && may('budget') && <PrimaryButton onClick={() => setOpen({ dialog: 'budget' })} disabled={busy} data-recovery-press="raise">{t('specs.recovery.budget.raise')}</PrimaryButton>}
      {may('continue') && !lacksMoney && <PrimaryButton onClick={() => (run.startedBy?.id === userId ? press('specs.recovery.continue') : setOpen({ dialog: 'continue' }))} disabled={busy} data-recovery-press="continue">{t('specs.recovery.continue.save')}</PrimaryButton>}
      {may('budget') && run.state !== 'planning' && !lacksMoney && <SecondaryButton onClick={() => setOpen({ dialog: 'budget' })} disabled={busy} data-recovery-press="budget">{t(run.budgetUsd === null ? 'specs.recovery.budget.button' : 'specs.recovery.budget.change')}</SecondaryButton>}
      {may('pause') && <SecondaryButton onClick={() => press('specs.recovery.pause')} disabled={busy} data-recovery-press="pause">{t('specs.recovery.pauseButton')}</SecondaryButton>}
      {may('stop') && <DangerButton onClick={() => setOpen({ dialog: 'stop' })} disabled={busy} data-recovery-press="stop">{t(stopWords(run).save)}</DangerButton>}
    </>
  )
  const why = fewerAtOnce(run)
  const fewer = why && run.atOnce && <p className="max-w-3xl text-label-sm text-foreground/80 wrap-anywhere" data-recovery-at-once={`${run.atOnce.now}/${run.atOnce.most}`}>{t(FEWER_KEYS[why], { count: run.atOnce.now, number: formatNumber(run.atOnce.now), most: formatNumber(run.atOnce.most) })}</p>
  // TIM-4: Pause stands above
  const inLine = run.state === 'running' && <ProjectWorkInLine client={client} projectId={projectId} work={{ type: 'recovery', projectId, runId, messageId: runId }} often="seldom" canStop={false} />
  const trouble = (
    <>
      {run.model && <ModelsAway model={run.model} state={run.state} />}
      {stopped && <JobTrouble client={client} projectId={projectId} errorCode={stopped.errorCode} at={stopped.at} />}
      <SpecsProblemNotice problem={refused ?? (isSaidBelow ? null : problem)} onRetry={refused ? undefined : readAgain} />
    </>
  )
  const room = run.room && !isOver(run) && <NoRoom room={run.room} featuresHref={featuresPath(org.slug, project.key)} />
  const facts = (
    <>
      {run.state !== 'planning' && total > 0 && (
        <div className="flex min-w-0 flex-col gap-1">
          <p className="text-label-sm" data-recovery-progress={`${ended}/${total}`}>{[progress, ...(run.files > 0 ? [t('specs.recovery.progressFiles', { count: run.files, done: formatNumber(run.filesDone), files: formatNumber(run.files) })] : []), ...(run.areas.failed > 0 ? [say('specs.recovery.progressFailed', { count: run.areas.failed, areas: formatNumber(run.areas.failed) })] : [])].join(' ')}</p>
          <ProgressBar done={ended} of={total} label={say('specs.recovery.progressLabel')} text={progress} />
        </div>
      )}
      {pages && design.total > 0 && !isBeforePlan(run) && <PagesProgress pages={pages} isStarted={run.startedAt !== null} way={run.way} />}
      {run.map && run.map.gone.length > 0 && <GonePages pages={run.map.gone} href={(name) => designDocPath(org.slug, project.key, name)} />}
      {run.state !== 'planning' && (run.state !== 'failed' || run.spentUsd > 0) && (
        <RunFacts
          run={run}
          isUnpriced={isUnpriced}
          areas={areas}
          model={run.model && (run.model.word !== null || changesModel) && (mayChooseModel(words) || run.model.did.length > 0) ? <ModelFact model={run.model} onChange={changesModel ? () => setOpen({ dialog: 'model' }) : null} /> : null}
          mapHref={designPath(org.slug, project.key)}
          pagesHref={treeOn ? takeOverPath(org.slug, project.key, { run: runId }) : null}
          hasReport={treeOn}
          onReview={() => {
            onQuery({ show: 'review' })
            list.current?.focus({ preventScroll: true })
            list.current?.scrollIntoView({ block: 'start' })
          }}
        />
      )}
      {run.model && <ModelsDid did={run.model.did} newProduct={run.isNew} />}
      {run.state !== 'planning' && !isCheck && <LeftOut tree={run.way === 'tree'} repositories={run.repositories} unusedHref={unusedOn ? (repository) => unusedCodePath(org.slug, project.key, { repository }) : null} />}
    </>
  )
  const rest = (
    <>
      {rules && !wasDiscarded(run) && (
        <RulesChecked client={client} params={params} run={{ state: run.state, rules }} place={{ orgSlug: org.slug, projectKey: project.key }} seq={seq} shown={query.rules} onShow={(shown) => onQuery({ rules: shown })} onDecided={readAgain} />
      )}
      {!wasDiscarded(run) && !isCheck && run.state !== 'planning' && run.state !== 'failed' && <RunSources client={client} params={params} run={run} areas={areas ?? []} at={{ orgSlug: org.slug, projectKey: project.key }} mayAdd={projectAllows(project, 'document.edit')} />}
      {hasTree && !asksTree && <ApprovedTree {...tree} />}
      <Merges merges={run.merges} featuresHref={featuresPath(org.slug, project.key)} />
      <RunOwners state={owners} run={atWork} />
      {!isBeforePlan(run) && run.state !== 'failed' && !isCheck && (run.way !== 'tree' || total + design.total > 0) && (
        <div ref={list} tabIndex={-1} className="min-w-0 outline-none">
          {areas ? (
            <AreaList run={run} areas={areas} owners={owned} peopleOf={peopleOf} query={query} userId={userId} mayCreate={projectAllows(project, 'document.edit')} chatHref={(chatId) => askPath(org.slug, project.key, chatId)} designHref={(name) => designDocPath(org.slug, project.key, name)} onQuery={onQuery} onAsk={onAsk} />
          ) : (
            !problem && <SkeletonRows rows={4} label={say('specs.recovery.areas.loading')} />
          )}
        </div>
      )}
    </>
  )
  const dialogs = (
    <>
      {open?.dialog === 'budget' && (
        <BudgetDialog
          {...common}
          goesOn={lacksMoney && may('continue') && run.startedBy?.id === userId}
          onSaved={(now) => {
            saved(now)
            // who raises it for the run of somebody else is told first that it works for them from now on
            if (lacksMoney && moneyOfPause(now) === 'raised' && now.allowed.includes('continue') && now.startedBy?.id !== userId) setOpen({ dialog: 'continue' })
          }}
        />
      )}
      {open?.dialog === 'model' && run.model && mayChooseModel(words) && <ModelDialog {...common} run={{ spentUsd: run.spentUsd, model: run.model }} words={words} isUnpriced={isUnpriced} />}
      {(open?.dialog === 'start' || open?.dialog === 'continue' || open?.dialog === 'stop') && <StepDialog {...common} step={open.dialog} onFirstWeek={(answers) => setFirstWeek({ of: runId, answers })} />}
      {open?.dialog === 'area' && asked && open.what === 'create' && <CreateAreaDialog client={client} params={params} area={asked} userId={userId} seq={seq} readHref={treeOn ? (page) => takeOverPath(org.slug, project.key, { run: runId }, page) : null} onClose={() => setOpen(null)} onChanged={readAgain} />}
      {open?.dialog === 'area' && asked && open.what !== 'create' && (
        <AreaDialog
          change={open.what}
          client={client}
          params={params}
          area={asked}
          areas={areas ?? []}
          onClose={() => setOpen(null)}
          onStale={readAgain}
          onSaved={() => {
            setOpen(null)
            readAgain()
          }}
        />
      )}
    </>
  )
  // WHL-4: while it writes the page shows who writes what; everything else about the run stands below, folded
  const notices = (
    <>
      {!run.enabled && <Boxed data-recovery-off="">{t('specs.recovery.off')}</Boxed>}
      {(run.state === 'paused' || run.noMachine || run.restsUntil) && <p role="status" className="max-w-3xl text-label wrap-anywhere" data-recovery-now="">{stateText(run)}</p>}
      {fewer}
      {inLine}
      {trouble}
      {room}
    </>
  )
  if (treeOn && isBeingWritten(run)) return (
    <>
      {firstWeek?.of === runId && <FirstWeekSaid answers={firstWeek.answers} orgSlug={org.slug} projectKey={project.key} />}
      {approval}
      <h2 ref={heading} tabIndex={-1} className="sr-only" data-recovery-run={run.id} data-recovery-run-state={run.state}>{runName(run)}</h2>
      <WritingBoard {...{ org, project, client, params, run, userId, seq, buttons }} isUnpriced={isUnpriced} notices={notices} onReadRun={readAgain}>
        {facts}
        {rest}
      </WritingBoard>
      {dialogs}
    </>
  )
  return (
    <>
      {firstWeek?.of === runId && <FirstWeekSaid answers={firstWeek.answers} orgSlug={org.slug} projectKey={project.key} />}
      {approval}
      <section aria-labelledby="recovery-run-title" className={`${SPECS_PANEL} flex min-w-0 flex-col gap-4 px-4 py-4 sm:px-5`} data-recovery-run={run.id} data-recovery-run-state={run.state}>
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h2 ref={heading} id="recovery-run-title" tabIndex={-1} className="text-xl font-semibold tracking-tight outline-none">{runName(run)}</h2>
            <RunBadge run={run} />
          </div>
          <div className="flex min-w-0 flex-wrap gap-2">
            {buttons}
          </div>
        </div>
        {!run.enabled && <Boxed data-recovery-off="">{t('specs.recovery.off')}</Boxed>}
        <p role="status" className="max-w-3xl text-label wrap-anywhere" data-recovery-now="">{stateText(run)}</p>
        {fewer}
        {inLine}
        {trouble}
        {reading && reading.of > 0 && (
          <div className="flex min-w-0 flex-col gap-1">
            <p className="text-label-sm" data-recovery-read={`${reading.done}/${reading.of}`}>{readText}</p>
            <ProgressBar done={reading.done} of={reading.of} label={t(reading.label)} text={readText} />
          </div>
        )}
        {run.state === 'failed' && run.error === 'no_code' && (
          <p className="text-label-sm" data-recovery-no-code=""><ShellLink href={askPath(org.slug, project.key)} className="underline underline-offset-2 hover:text-accent">{t('specs.recovery.noCode.ask')}</ShellLink></p>
        )}
        {room}
        {facts}
      </section>
      {rest}
      {dialogs}
    </>
  )
}
