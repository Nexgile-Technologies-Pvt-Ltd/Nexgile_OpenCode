/**
 * PAS-2: the work that is already done, `/o/:orgSlug/specs/:projectKey/items/past`: what the history of a project's code tells, as phases with
 * finished items, for everyone who reads the project. Whoever may write its work items corrects them here, and takes all of them over with one
 * press: they are work items then, done and with the mark "From the past". One more press takes them back.
 *
 * The phases are folded, and the items of one are read when it is opened: a project with thousands of them opens as fast as one with ten.
 * `?show=` shows the items of one kind in their place: those that only a ticket tells of, those without a feature, those that somebody took out.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, RotateCw, Undo2 } from 'lucide-react'
import { focusSoon } from '@nexgile/ui/focus-soon'
import type { PastWork, PastWorkItem, PastWorkPhase, PastWorkTaken, SpecProjectDetail } from '@nexgile/platform-client'
import { browserTimeZone, formatList, formatNumber } from '../../../format'
import { Notice, SecondaryButton } from '../../../pages/page-parts'
import { useLoaded } from '../../../settings/components/use-loaded'
import type { CurrentOrg } from '../../../shell/OrgRoute'
import { useKeptTurned } from '../../../shell/kept-place'
import { platform } from '../../../shell/platform'
import { AtFoot, ChosenBar, CLEAR_OF_FOOT, LetGoButton, RefusedAtFoot, SaidAtFoot } from '../../components/AtFoot'
import type { OwnInBar } from '../../components/FrameBar'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../../components/parts'
import { ProjectFrame } from '../../components/ProjectFrame'
import { keepSheet, useSheet } from '../../components/sheet-address'
import { SPECS_LINK, SPECS_PANEL } from '../../components/specs-styles'
import { readChoices, useInAddress, writeChoices } from '../../hooks/useInAddress'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { WithProject } from '../../pages/WithProject'
import { workItemsPath } from '../../paths'
import { someOf } from '../../some-of'
import { KindsNav } from '../../views/KindsNav'
import { DivideDialog, FeatureDialog, JoinDialog, JoinPhasesDialog, MakeItemsDialog, MoveDialog, RenameDialog, StartDialog, TakeBackDialog } from './dialogs'
import { isAtWork, ITEM_SHEET, LEFT_OUT_SHEET, mayCorrect, mayStartFirst, PAST_SHOWS, pastWorkProblem, seenOf, SHOW_KEYS, toTakeOver, type PastProblem, type PastShow } from './model'
import { PastItems, type ItemsPlace, type ItemTask } from './PastItems'
import { LeftOutSheet, PastItemSheet } from './PastSheets'
import { PhaseSection } from './PhaseSection'
import { ReadingState } from './ReadingState'
import { SidePanels } from './SidePanels'
import { useCorrections, useFeatureChoices, usePastWork } from './use-past-work'
import './past-work.css'

type Open =
  | { kind: ItemTask; items: readonly PastWorkItem[] }
  | { kind: 'join'; items: readonly PastWorkItem[] }
  | { kind: 'renamePhase' | 'joinPhases'; phase: PastWorkPhase }
  | { kind: 'start' | 'takeBack' | 'makeItems' }

const NO_CHOICE: { show: PastShow; start: '' | '1' } = { show: '', start: '' }
const readAddress = (search: string) => readChoices(search, NO_CHOICE, { show: PAST_SHOWS, start: ['', '1'] })

interface ViewProps {
  org: CurrentOrg
  project: SpecProjectDetail
  client: SpecsClient
}

function PastWorkView({ org, project, client }: ViewProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const params = useMemo(() => ({ orgId: org.orgId, projectId: project.id }), [org.orgId, project.id])
  const store = usePastWork(client, params)
  const { state, round } = store
  const past = state.status === 'ready' ? state.data : null
  const may = (action: PastWork['allowed'][number]) => past?.allowed.includes(action) ?? false
  const left = useLoaded(`past-left:${project.id}`, () => client.call('specs.pastWork.leftToBuild', { params }))
  const hasItems = past !== null && past.items.all + past.items.takenOut > 0
  // Before the first reading there are no years, and the service would answer that the past work is not there
  const years = useLoaded(`past-years:${project.id}:${hasItems}`, async () => (hasItems ? client.call('specs.pastWork.years', { params, query: { tz: browserTimeZone() ?? 'UTC' } }) : { years: [] }))
  const { features, ask } = useFeatureChoices(client, params)
  const [{ show, start }, setAddress] = useInAddress(readAddress, (value, search) => keepSheet(writeChoices(search, NO_CHOICE, value)))
  const setShow = (next: PastShow) => setAddress({ show: next, start: '' })
  const sheet = useSheet()

  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set())
  const known = useRef(new Map<string, PastWorkItem>())
  const [open, setOpen] = useState<Open | null>(null)
  const [said, setSaid] = useState<{ words: string; back?: boolean } | null>(null)
  const [refused, setRefused] = useState<PastProblem | null>(null)
  const [busy, setBusy] = useState<'takeOver' | 'takeBack' | 'stop' | 'correct' | null>(null)
  const running = useRef(false)
  const heading = useRef<HTMLHeadingElement>(null)

  // An address that asks to begin opens the question once, for whoever may
  useEffect(() => {
    if (start !== '1' || !past) return
    setAddress((now) => ({ ...now, start: '' }))
    if (past.reading === null ? mayStartFirst(past) : past.allowed.includes('start')) setOpen({ kind: 'start' })
  }, [start, past, setAddress])

  // ── the phases that are open ────────────────────────────────────────────────
  const [folds, setFolds] = useKeptTurned('phases')
  const phases = past?.phases ?? []
  const last = phases.at(-1)?.id
  const isOpen = (phaseId: string) => folds.get(phaseId) ?? phaseId === last
  const toggle = (phaseId: string) => setFolds((now) => new Map(now).set(phaseId, !(now.get(phaseId) ?? phaseId === last)))

  const say = useCallback((words: string) => {
    setRefused(null)
    setSaid({ words })
  }, [])
  const refuse = useCallback((problem: PastProblem) => {
    setSaid(null)
    setRefused(problem)
  }, [])
  const send = useCorrections(client, params, store, locale)
  const { refresh: readLeft } = left
  const { refresh: readYears } = years
  useEffect(() => {
    if (round === 0) return
    readLeft()
    readYears()
  }, [round, readLeft, readYears])

  /** One request at a time of the buttons of the page itself. */
  const run = async (what: NonNullable<typeof busy>, action: () => Promise<void>) => {
    if (running.current) return
    running.current = true
    setBusy(what)
    setSaid(null)
    setRefused(null)
    try {
      await action()
    } catch (error) {
      const problem = pastWorkProblem(error, locale)
      refuse(problem)
      if (problem.stale) store.refresh()
    } finally {
      running.current = false
      setBusy(null)
    }
  }
  const takeOver = () => run('takeOver', async () => {
    const taken = await client.call('specs.pastWork.takeOver', { params, body: { tz: browserTimeZone() ?? 'UTC' } })
    store.set(taken.pastWork)
    setChosen(new Set())
    // in another tab, or by somebody else, it was done just before
    setSaid({ words: taken.items === 0 ? t('specs.pastWork.said.takenOverBefore') : t('specs.pastWork.said.takenOver', { count: taken.items, number: formatNumber(taken.items, { locale }) }), back: true })
  })
  const takenBack = (taken: PastWorkTaken) => {
    store.set(taken.pastWork)
    const words = [
      ...(taken.items > 0 ? [t('specs.pastWork.said.takenBack', { count: taken.items, number: formatNumber(taken.items, { locale }) })] : []),
      ...(taken.kept > 0 ? [t('specs.pastWork.said.kept', { count: taken.kept })] : []),
    ]
    say(words.join(' ') || t('specs.pastWork.said.takenBackBefore'))
  }
  const takeBack = () => {
    // what somebody changed since is asked about
    if (past && past.changedSince > 0) return setOpen({ kind: 'takeBack' })
    void run('takeBack', async () => takenBack(await client.call('specs.pastWork.takeBack', { params, body: {} })))
  }
  const stop = () => run('stop', async () => store.set(await client.call('specs.pastWork.stop', { params })))

  // ── what is chosen ──────────────────────────────────────────────────────────
  const canCorrect = may('correct')
  const all = [...chosen].flatMap((id) => known.current.get(id) ?? [])
  const items = all.filter(mayCorrect)
  const canChange = canCorrect && items.length > 0
  const done = (words: string) => {
    setOpen(null)
    setChosen(new Set())
    say(words)
  }
  const takeOut = () => run('correct', async () => {
    const problem = await send({ change: 'take_out', items: items.map(seenOf) })
    if (problem) return refuse(problem)
    done(t('specs.pastWork.said.takenOut', { count: items.length }))
  })

  const place: ItemsPlace = {
    orgSlug: org.slug,
    projectKey: project.key,
    client,
    params,
    round,
    canCorrect,
    features,
    askFeatures: ask,
    chosen,
    onChosen: setChosen,
    known,
    send,
    onTask: (kind, of) => setOpen({ kind, items: of }),
    onSaid: say,
    onRefused: refuse,
  }
  const closing = { onClose: () => setOpen(null) }
  const dialog = { ...closing, send, onDone: done }
  const stale = { ...closing, onStale: store.refresh }

  const waiting = past ? toTakeOver(past) : 0
  const hasRead = past !== null && past.reading !== null
  const own: OwnInBar = {
    waits: state.status === 'loading',
    fact: hasRead && past.works.all > 0 ? t('specs.pastWork.fact', { count: past.works.all, number: formatNumber(past.works.all, { locale }) }) : null,
    action: waiting > 0 && may('takeOver') && {
      id: 'take-over',
      label: busy === 'takeOver' ? t('specs.pastWork.takeOver.busy') : t('specs.pastWork.takeOver.button', { count: waiting, number: formatNumber(waiting, { locale }) }),
      icon: Check,
      busy: busy !== null,
      data: { 'data-past-take-over': String(waiting) },
      onSelect: () => void takeOver(),
    },
    entries: [
      past !== null && past.items.takenOver > 0 && may('takeBack') && { id: 'take-back', label: t('specs.pastWork.takeBack.button'), icon: Undo2, busy: busy !== null, data: { 'data-past-take-back': '' }, onSelect: takeBack },
      hasRead && past.reading?.state === 'done' && may('start') && { id: 'read-new', label: t('specs.pastWork.start.new'), icon: RotateCw, data: { 'data-past-read-new': '' }, onSelect: () => setOpen({ kind: 'start' }) },
    ],
  }

  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="items" title={t('specs.pastWork.title')} own={own}>
      <section aria-labelledby="past-work-heading" className={`past-page ${CLEAR_OF_FOOT}`} data-past-work={past?.reading?.state ?? state.status}>
        <KindsNav orgSlug={org.slug} projectKey={project.key} current={null} />
        {state.status === 'loading' && <SkeletonRows rows={6} label={t('specs.pastWork.loading')} />}
        {state.status === 'error' && <SpecsProblemNotice problem={pastWorkProblem(state.error, locale)} onRetry={store.reload} />}
        {past && (
          <>
            {!past.enabled && <div data-past-off=""><Notice tone="info">{t('specs.pastWork.off')}</Notice></div>}
            <ReadingState past={past} projectId={project.id} orgSlug={org.slug} projectKey={project.key} busy={busy !== null} onStart={() => setOpen({ kind: 'start' })} onStop={() => void stop()} />
            {hasItems && (
              <div className="past-columns">
                <div className={`${SPECS_PANEL} flex min-w-0 flex-col gap-2 p-4`}>
                  <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                    <h2 ref={heading} id="past-work-heading" tabIndex={-1} className="text-label-lg font-semibold outline-none" data-past-heading="">
                      {show ? t(SHOW_KEYS[show]) : t('specs.pastWork.heading', { phases: t('specs.pastWork.phases', { count: phases.length }), items: t('specs.pastWork.phase.items', { count: past.items.all }) })}
                    </h2>
                    {show ? (
                      <SecondaryButton onClick={() => {
                        setShow('')
                        focusSoon(() => heading.current)
                      }} data-past-show-all="">{t('specs.pastWork.show.all')}</SecondaryButton>
                    ) : <span className="past-badge" data-past-badge="">{t('specs.pastWork.badge')}</span>}
                  </div>
                  <TakenOver past={past} orgSlug={org.slug} projectKey={project.key} waiting={waiting} canTakeOver={may('takeOver')} />
                  {show ? (
                    <PastItems key={show} place={place} which={{ show }} labelledBy="past-work-heading" />
                  ) : (
                    <ul className="past-phases">
                      {phases.map((phase, n) => (
                        <PhaseSection key={phase.id} phase={phase} index={n + 1} isOpen={isOpen(phase.id)} onToggle={() => toggle(phase.id)} canJoin={phases.some((p) => p.id !== phase.id && p.phaseId === null)} onRename={() => setOpen({ kind: 'renamePhase', phase })} onJoin={() => setOpen({ kind: 'joinPhases', phase })} place={place} />
                      ))}
                      {past.items.withoutPhase > 0 && (
                        <PhaseSection
                          key="none"
                          phase={null}
                          count={past.items.withoutPhase}
                          isOpen={folds.get('none') ?? phases.length === 0}
                          onToggle={() => setFolds((now) => new Map(now).set('none', !(now.get('none') ?? phases.length === 0)))}
                          place={place}
                        />
                      )}
                    </ul>
                  )}
                </div>
                <SidePanels past={past} show={show} onShow={setShow} years={years.state} left={left.state} canMake={may('takeOver')} onMake={() => setOpen({ kind: 'makeItems' })} />
              </div>
            )}
            {!hasItems && <h2 id="past-work-heading" className="sr-only">{t('specs.pastWork.title')}</h2>}
          </>
        )}
        <AtFoot>
          {canChange && (
            <ChosenBar label={t('specs.pastWork.chosen.label')} title={<p className="font-medium" data-past-chosen={items.length}>{t('specs.rows.chosen', { count: items.length })}</p>} className="flex flex-wrap items-center gap-2">
              {items.length < all.length && <p className="basis-full text-muted-foreground">{t('specs.pastWork.chosen.workItems', { count: all.length - items.length })}</p>}
              {items.length > 1 && <SecondaryButton onClick={() => setOpen({ kind: 'join', items })} data-past-bulk="join">{t('specs.pastWork.chosen.join')}</SecondaryButton>}
              <SecondaryButton onClick={() => setOpen({ kind: 'move', items })} data-past-bulk="move">{t('specs.pastWork.item.move')}</SecondaryButton>
              <SecondaryButton onClick={() => setOpen({ kind: 'feature', items })} data-past-bulk="feature">{t('specs.pastWork.item.feature')}</SecondaryButton>
              <SecondaryButton disabled={busy !== null} onClick={() => void takeOut()} data-past-bulk="take-out">{t('specs.pastWork.item.takeOut')}</SecondaryButton>
              <LetGoButton onClear={() => setChosen(new Set())} backTo="[data-past-work] [data-row-stop][tabindex='0']" />
            </ChosenBar>
          )}
          <SaidAtFoot
            takesFocus
            onDismiss={() => setSaid(null)}
            actions={said?.back && may('takeBack') && <SecondaryButton className="h-8 px-3" disabled={busy !== null} onClick={takeBack} data-past-undo="">{t('specs.pastWork.takeBack.button')}</SecondaryButton>}
            data-past-said=""
          >
            {said?.words}
          </SaidAtFoot>
          {refused && <RefusedAtFoot onDismiss={() => setRefused(null)}><SpecsProblemNotice problem={refused} /></RefusedAtFoot>}
        </AtFoot>
      </section>

      {past && sheet?.kind === ITEM_SHEET && <PastItemSheet orgSlug={org.slug} projectKey={project.key} client={client} params={params} sheet={sheet} past={past} round={round} canCorrect={canCorrect} onTask={(kind, of) => setOpen({ kind, items: of })} />}
      {sheet?.kind === LEFT_OUT_SHEET && <LeftOutSheet orgSlug={org.slug} projectKey={project.key} client={client} params={params} sheet={sheet} />}

      {open?.kind === 'rename' && <RenameDialog {...dialog} of={{ item: open.items[0]! }} />}
      {open?.kind === 'renamePhase' && <RenameDialog {...dialog} of={{ phase: open.phase }} />}
      {open?.kind === 'joinPhases' && <JoinPhasesDialog {...dialog} phase={open.phase} phases={phases} />}
      {open?.kind === 'join' && <JoinDialog {...dialog} items={open.items} />}
      {open?.kind === 'move' && <MoveDialog {...dialog} items={open.items} phases={phases} />}
      {open?.kind === 'feature' && <FeatureDialog {...dialog} items={open.items} features={features} onAsk={ask} />}
      {open?.kind === 'divide' && <DivideDialog {...dialog} item={open.items[0]!} client={client} params={params} />}
      {open?.kind === 'start' && past && (
        <StartDialog {...stale} client={client} params={params} past={past} onStarted={(next) => {
          setOpen(null)
          store.set(next)
        }} />
      )}
      {open?.kind === 'takeBack' && past && (
        <TakeBackDialog {...stale} client={client} params={params} past={past} onTaken={(taken) => {
          setOpen(null)
          takenBack(taken)
        }} />
      )}
      {open?.kind === 'makeItems' && left.state.status === 'ready' && (
        <MakeItemsDialog {...closing} onStale={readLeft} client={client} params={params} left={left.state.data} onMade={(keys) => {
          setOpen(null)
          readLeft()
          say(t('specs.pastWork.said.made', { count: keys.length, keys: someOf(keys, t) }))
        }} />
      )}
    </ProjectFrame>
  )
}

/** What became of the items: how many are work items, with the way to them, or who can make them that. */
function TakenOver({ past, orgSlug, projectKey, waiting, canTakeOver }: { past: PastWork; orgSlug: string; projectKey: string; waiting: number; canTakeOver: boolean }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const { takenOver } = past.items
  const n = (count: number) => ({ count, number: formatNumber(count, { locale }) })
  const isAsleep = isAtWork(past.reading)
  return (
    <div className="flex min-w-0 flex-col gap-1 text-label-sm empty:hidden">
      {takenOver > 0 && (
        <p data-past-taken-over={takenOver}>
          {t('specs.pastWork.takenOver.some', n(takenOver))} <ShellLink href={`${workItemsPath(orgSlug, projectKey)}?fromPast=only`} className={SPECS_LINK}>{t('specs.pastWork.takenOver.open')}</ShellLink>
        </p>
      )}
      {waiting > 0 && !isAsleep && !canTakeOver && past.enabled && (
        <p className="text-muted-foreground" data-past-approvers={past.approvers.length}>
          {past.approvers.length > 0 ? t('specs.pastWork.approvers.some', { names: formatList(past.approvers, { locale, type: 'disjunction' }) }) : t('specs.pastWork.approvers.none')}
        </p>
      )}
    </div>
  )
}

export default function PastWorkPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <PastWorkView key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}
