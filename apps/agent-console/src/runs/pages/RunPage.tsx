/** One run, in its depths: what happened in sentences, the steps, the agents, and everything. New steps show by themselves. */
import { serverNow } from '@nexgile/ui/server-clock'
import { type ReactNode, useEffect, useId, useMemo, useState } from 'react'
import type { StopButtonProps } from '../../agents/pages/StopButton.tsx'
import { maySetStops, StopsLeftOver, StopsThatHold, useStops } from '../../agents/pages/StopsThatHold.tsx'
import { coveredBy } from '../../agents/covered-by.ts'
import type { StopTarget } from '../../agents/words.ts'
import { addressOf, type Answer } from '../../api/client.ts'
import { LANGUAGE_NAMES, LANGUAGES, type TextKey, type Texts, withLateTexts } from '../../i18n/index.ts'
import { isHere, maySee, seesAllRuns, type AreaOfMe, type ConsolePageProps } from '../../pages/index.ts'
import type { RunClassProps } from '../../classes/RunClass.tsx'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useNow, usePlace, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { NoRealWork } from '../../ui/ForTests.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Failed, KnownPart, Page, Waiting } from '../../ui/Page.tsx'
import { agoIn, momentIn } from '../../ui/time.ts'
import { Said, useHeard } from '../../ui/Voice.tsx'
import { lengthIn } from '../lengths.ts'
import { endedInTheMiddle, OVER, type Followed } from '../follow.ts'
import { mayRepeat } from '../may-repeat.ts'
import { nameOfRun } from '../name.ts'
import { hasAcross } from '../has-across.ts'
import { hasFiles } from '../has-files.ts'
import { hasPapers } from '../has-papers.ts'
import { hasComputer } from '../has-computer.ts'
import { hasPlan } from '../has-plan.ts'
import { hasWorkbench } from '../has-workbench.ts'
import { isOfCall, scheduleOfRun } from '../of-call.ts'
import type { RunPictureProps } from '../picture/RunPicture.tsx'
import { indexRun } from '../run-index.ts'
import type { StepLine } from '../steps.ts'
import { lineAbout, storyOf } from '../story.ts'
import type { Times } from '../times.ts'
import type { RechecksOfRunProps } from '../../rechecks/RechecksOfRun.tsx'
import type { ListsOfRunProps } from '../../start-lists/ListsOfRun.tsx'
import { nameIn } from '../types.ts'
import { eachOnce } from '../used.ts'
import { beganAfterWait } from '../waited.ts'
import { waitSentences } from '../waits.ts'
import { LINE, runLinePath } from '../ways.ts'
import { placeOf } from '../words.ts'
import type { AcrossSourcesProps } from './AcrossSources.tsx'
import type { PapersFoundProps } from './PapersFound.tsx'
import { Cost } from './Cost.tsx'
import type { ComputerViewProps } from './ComputerView.tsx'
import type { KeptInBasesProps } from './KeptInBases.tsx'
import type { LeftBehindProps } from './LeftBehind.tsx'
import type { LetOutProps } from './LetOut.tsx'
import type { CameLaterProps } from '../../came/pages/CameLater.tsx'
import { CAME_LATER } from '../../came/opens.ts'
import type { PlanViewProps } from './PlanView.tsx'
import type { FileIsReadProps } from './FileIsRead.tsx'
import type { HeldByBudgetProps } from './HeldByBudget.tsx'
import type { NotBegunProps } from './NotBegun.tsx'
import type { ProofProps } from './Proof.tsx'
import { RunAgain, WhyNotAgain } from './RunAgain.tsx'
import type { RunTagsProps } from './RunTags.tsx'
import { StateMark } from './StateMark.tsx'
import { Story } from './Story.tsx'
import { useRunEvents } from './useRunEvents.ts'
import { useWords } from './useWords.ts'
import { useTimes } from './useTimes.ts'
import { Waits } from './Waits.tsx'
import type { WorkbenchViewProps } from './WorkbenchView.tsx'
import type { TriesOfRunProps } from '../../tries/pages/TriesOfRun.tsx'

type Run = Answer<'runs.get'>
const DEPTHS = [['', 'runs.depth.story'], ['steps', 'runs.depth.steps'], ['plan', 'runs.depth.plan'], ['computer', 'runs.depth.computer'], ['workbench', 'runs.depth.workbench'], ['files', 'runs.depth.files'], ['agents', 'runs.depth.agents'], ['events', 'runs.depth.events']] as const satisfies ReadonlyArray<readonly [string, TextKey]>
/** Loaded when somebody opens it: most areas have no files yet, and it draws pages. */
const FILES = { path: 'runs/files', load: async () => (await withLateTexts(import('./FilesView.tsx'), 'files', 'files.lock', 'inbox.files', 'inside', 'made', 'paper', 'written')).FilesView }
/** Not everybody goes down to these three, and the picture needs none of them. */
const STEPS = { path: 'runs/steps', load: async () => (await withLateTexts(import('./StepsView.tsx'), 'runs.asker', 'runs.depth', 'runs.fact', 'runs.problem', 'runs.steps')).StepsView }
/** Only in a run that has asked several sources with one question. */
const ACROSS = { path: 'runs/across', load: async () => (await withLateTexts(import('./AcrossSources.tsx'), 'figures', 'runs.across', 'runs.asker', 'runs.fact', 'runs.problem', 'runs.story', 'runs.values')).AcrossSources }
/** Only in a run whose search has found documents that name customers of the company map. */
const PAPERS = { path: 'runs/papers', load: async () => (await withLateTexts(import('./PapersFound.tsx'), 'runs.papers')).PapersFound }
/** Only in a run with a step that plans its own work. */
const PLAN = { path: 'runs/plan', load: async () => (await withLateTexts(import('./PlanView.tsx'), 'plans', 'runs.asker', 'runs.fact', 'runs.job', 'runs.problem', 'runs.scored', 'runs.steps')).PlanView }
/** Only in a run with an agent that works on a computer. */
const COMPUTER = { path: 'runs/computer', load: async () => (await withLateTexts(import('./ComputerView.tsx'), 'computers', 'plans', 'runs.asker', 'runs.fact', 'runs.problem', 'runs.story', 'runs.value')).ComputerView }
/** Only in a run with an agent that works at a shell. */
const WORKBENCH = { path: 'runs/workbench', load: async () => (await withLateTexts(import('./WorkbenchView.tsx'), 'plans', 'runs.fact', 'workbenches')).WorkbenchView }
const AGENTS = { path: 'runs/agents', load: async () => (await withLateTexts(import('./AgentsView.tsx'), 'runs.agents', 'runs.asker', 'runs.depth', 'runs.fact', 'runs.lists', 'runs.problem', 'runs.values', 'times')).AgentsView }
const EVENTS = { path: 'runs/events', load: async () => (await withLateTexts(import('./EventsView.tsx'), 'files', 'inbox.files', 'inside', 'otherwise.how', 'outside.why', 'runs.asker', 'runs.code', 'runs.content', 'runs.depth', 'runs.event', 'runs.fact', 'runs.fit', 'runs.job', 'runs.leaves', 'runs.leftOut', 'runs.memory', 'runs.problem', 'runs.proposed', 'runs.protect', 'runs.scored', 'runs.sentences', 'runs.sentences.source', 'runs.source', 'runs.story', 'runs.used', 'runs.value', 'runs.values', 'severity')).EventsView }
/** Only for a run that has put something into a knowledge base. */
const KEPT = { path: 'runs/kept', load: async () => (await withLateTexts(import('./KeptInBases.tsx'), 'runs.kept')).KeptInBases }
/** Only while a run is open, and only for who may stop it. It comes right after the page, and not when somebody presses. */
const STOP = { path: 'runs/stop', load: async () => (await withLateTexts(import('../../agents/pages/StopButton.tsx'), 'agents.stop')).StopButton }
/** Only while something waits for the morning. */
const LET_OUT = { path: 'runs/let-out', load: async () => (await withLateTexts(import('./LetOut.tsx'), 'runs.letOut')).LetOut }
/** Only while a run waits for the pages of a long scan. */
const READ = { path: 'runs/file-read', load: async () => (await import('./FileIsRead.tsx')).FileIsRead }
/** Only while a run waits for a budget. */
const NOT_BEGUN = { path: 'runs/not-begun', load: async () => (await withLateTexts(import('./NotBegun.tsx'), 'files', 'inbox.files', 'inbox.values', 'runs.brought')).NotBegun }
const HELD = { path: 'runs/held-by-budget', load: async () => (await withLateTexts(import('./HeldByBudget.tsx'), 'runs.budget', 'runs.head')).HeldByBudget }
/** Only where somebody has looked at it again, or is about to. */
const LISTS = { path: 'runs/start-lists', load: async () => (await withLateTexts(import('../../start-lists/ListsOfRun.tsx'), 'lists')).ListsOfRun }
const RECHECKS = { path: 'runs/rechecks/of-run', load: async () => (await withLateTexts(import('../../rechecks/RechecksOfRun.tsx'), 'rechecks')).RechecksOfRun }
/** Only those who may put words on a run, and it stands below what everybody reads first. */
const TAGS = { path: 'runs/tags', load: async () => (await withLateTexts(import('./RunTags.tsx'), 'runs.tags')).RunTags }
/** Only in an area where work is judged. */
const CLASS = { path: 'runs/class', load: async () => (await withLateTexts(import('../../classes/RunClass.tsx'), 'classes', 'shell.nobodyElse')).RunClass }
/** What judges and people say about it. */
const QUALITY = { path: 'runs/quality', load: async () => (await withLateTexts(import('../../quality/pages/RunQuality.tsx'), 'caseTests', 'quality', 'quality.problem', 'quality.result', 'severity', 'wrong')).RunQuality }
/** Only of a run that ended in the middle. */
const BEHIND = { path: 'runs/behind', load: async () => (await withLateTexts(import('./LeftBehind.tsx'), 'runs.actions', 'runs.behind', 'undo')).LeftBehind }
/** Only for a run that is tried again as a whole when it fails. */
const TRIES = { path: 'runs/tries', load: async () => (await withLateTexts(import('../../tries/pages/TriesOfRun.tsx'), 'tries', 'tries.why')).TriesOfRun }
/** It stands below all else. */
const PROOF = { path: 'runs/proof', load: async () => (await withLateTexts(import('./Proof.tsx'), 'runs.proof')).Proof }
/** Drawn only for whoever asks for it. */
const PICTURE = { path: 'runs/picture', load: async () => (await withLateTexts(import('../picture/RunPicture.tsx'), 'picture', 'runs.asker', 'runs.fact', 'runs.problem', 'runs.steps')).RunPicture }
const EVERY_MS = 3000
/** After so long without a new event, a run that should be at work says so. */
const QUIET_MS = 10 * 60_000

/** `rest`: the parts of the address after the depth. */
export function RunPage({ area, me, run: id, depth, rest }: ConsolePageProps & { run: string; depth: string }) {
  const texts = useTexts()
  const { t, language } = texts
  const params = { area: area.id, run: id }
  const stops = useStops(area.id)
  const [isOver, setOver] = useState(false)
  const [byOthers, setByOthers] = useState(false)
  const known = useAnswer('runs.get', { params }, isOver ? {} : { every: EVERY_MS })
  const [followed, askEvents] = useRunEvents(area.id, id)
  const run = known.data
  // a run that failed goes on when its step runs again, and until then perhaps another run has to be done
  useEffect(() => setOver(run !== undefined && OVER.has(run.state) && run.isSettled && !run.goesOnFrom?.after), [run])
  const { refresh } = known
  // the events say first that it is over, or that it goes on again
  useEffect(() => {
    if (followed.state !== null) void refresh()
  }, [followed.state])
  // of a run that is over, new events are asked for seldom
  const lastEventAt = followed.events.at(-1)?.at
  useEffect(() => {
    if (run?.lastEventAt && lastEventAt !== undefined && run.lastEventAt > lastEventAt) void askEvents()
  }, [run?.lastEventAt])
  const isPrint = depth === 'print'
  const mayDraw = isHere({ feature: 'runs' }, area)
  const isPicture = depth === 'picture' && mayDraw
  const shownDepth = DEPTHS.find(([path]) => path !== '' && path === depth)
  /** How often it was played from its start. */
  const [starts, setStarts] = useState(0)
  const isOpen = run !== undefined && run.endedAt === null
  const names = new Map(run && [[`run:${run.id}`, nameOfRun(run)], [`workflow:${run.workflow}`, run.names.workflows[run.workflow] ?? run.workflow], ['area:null', area.name]])
  // those of its agents, tools, connections and models hold it only when it comes to them
  const waitsAt = new Set(run?.waitsFor.flatMap(({ about, id: at }) => (about === 'stop' ? [at] : [])))
  const holding = isOpen ? (stops.data?.stops ?? []).filter(({ stopId, covers, id: of }) => covers === 'runtime' || waitsAt.has(stopId) || names.has(`${covers}:${of}`)) : []
  // somebody took the stop away, and this run began with an older version: it waits until somebody says how it goes on
  const over = isOpen ? (stops.data?.over ?? []).filter(({ stopId }) => waitsAt.has(stopId)) : []
  const changed = (): void => {
    void stops.refresh()
    void refresh()
  }
  const times = useTimes(run?.createdAt, run?.lastEventAt ?? run?.endedAt ?? run?.createdAt)
  // it goes on by itself: a person who listens hears when somebody has to do something, and how it ended
  const forPeople = run?.waitsFor.filter(({ about }) => about === 'approval' || about === 'question') ?? []
  const heard = (): string => {
    if (run && OVER.has(run.state)) return t('runs.heard.over', { state: t(`runs.state.${run.state}`) })
    return waitSentences(texts, forPeople, times.moment).map(({ text }) => text).join(' ')
  }
  useHeard(() => (run ? heard() : null), { when: [run?.state, ...forPeople.map(({ id }) => id)].join(' '), isAside: true })
  const again = (
    <RunAgain
      area={area}
      known={known}
      times={times}
      onDone={(isByOthers) => {
        setByOthers(isByOthers)
        changed()
      }}
    />
  )
  const computers = run !== undefined && isHere({ feature: 'computers' }, area) && hasComputer(run.names.steps, followed.events)
  const stop = isOpen && maySetStops(area.roles) && <OpenPage<StopButtonProps> page={STOP} area={area} me={me} targets={targetsOf(texts, run, names)} stops={stops} onStopped={changed} isQuiet />
  const workbenches = run !== undefined && isHere({ feature: 'workbench' }, area) && hasWorkbench(run.names.steps, followed.events)
  // there it stands beside what the agent does
  const isAtWork = (depth === 'computer' && computers) || (depth === 'workbench' && workbenches)
  // beside the picture it stands with the other ways to go on
  const isAgainBeside = isPicture && run?.door === null && followed.isComplete && followed.events.length > 0 && mayRepeat(area)
  return (
    <Page
      title={run ? visible(nameOfRun(run)) : t('runs.one')}
      open={isPicture ? t('runs.show.picture') : shownDepth ? t(shownDepth[1]) : null}
      known={known}
      actions={
        !isPrint && (
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {mayDraw && run?.door === null && <ListOrPicture area={area.id} run={id} isPicture={isPicture} />}
            {isPicture && followed.isComplete && followed.events.length > 0 && run?.door === null && <Button onClick={() => setStarts(starts + 1)}>{t('runs.show.play')}</Button>}
            {!isAtWork && stop}
            {!isAgainBeside && again}
          </div>
        )
      }
    >
      {run && (
        <>
          <StopsLeftOver area={area.id} over={over} names={names} />
          {holding.length > 0 && (
            <section aria-label={t('runs.head.holds')} className="mb-6">
              <StopsThatHold area={area} stops={holding} names={names} at={stops.at} refresh={changed} />
            </section>
          )}
          <Said>{byOthers && <Notice>{t('runs.byOthers')}</Notice>}</Said>
          <Head area={area.id} me={me.id} run={run} seesCameBack={maySee({ needs: 'came_back.list' }, area.roles) && isHere({ feature: 'organization_rules' }, area)} schedule={scheduleOfRun(area, run)} times={times} began={beganAfterWait(run.createdAt, followed.events)} hasLength={mayDraw} isShort={isPicture} />
          {!isPrint && !isPicture && maySee({ needs: 'runs.let_out' }, area.roles) && run.waitsFor.map(({ id: step, key }) => key === 'not_at_this_hour' && (
            <OpenPage<LetOutProps> key={step} page={LET_OUT} area={area.id} run={run.id} step={step} at={known.at} lastEventAt={run.lastEventAt} refresh={changed} onDone={changed} isQuiet />
          ))}
          {(depth === '' || isPrint) && endedInTheMiddle(run) && <OpenPage<LeftBehindProps> page={BEHIND} area={area} run={run.id} times={times} isPrint={isPrint} refresh={changed} isQuiet />}
          {(depth === '' || isPrint) && run.cameAgain !== null && <OpenPage<CameLaterProps> page={CAME_LATER} area={area} run={run.id} stand={run.cameAgain} times={times} isPrint={isPrint} refresh={changed} isQuiet />}
          {!isPicture && area.classes && !run.recordDeleted && <OpenPage<RunClassProps> page={CLASS} area={area} run={run.id} times={times} onChanged={changed} />}
          {!isPicture && run.hasTries && <OpenPage<TriesOfRunProps> page={TRIES} area={area} run={run.id} timeZone={times.timeZone} state={run.state} onChanged={changed} />}
          {!isPrint && !isPicture && isHere({ feature: 'start_lists' }, area) && <OpenPage<ListsOfRunProps> page={LISTS} area={area.id} run={run.id} isQuiet />}
          {!isPrint && !isPicture && run.endedAt !== null && seesAllRuns(area.roles) && isHere({ feature: 'runs' }, area) && <OpenPage<RechecksOfRunProps> page={RECHECKS} area={area.id} run={run.id} moment={times.moment} isQuiet />}
          {!isPrint && !isPicture && run.facts?.tags && maySee({ needs: 'runs.tag' }, area.roles) && <OpenPage<RunTagsProps> page={TAGS} area={area} known={known} />}
          {isPrint && <NoRealWork />}
          {isPrint ? <p className="mt-4 text-label text-secondary">{t('runs.printed', { who: me.name, at: momentIn(language, serverNow()) })}</p> : !isPicture && <Depths area={area} run={id} depth={depth} plans={hasPlan(run.names.steps, followed.events)} computers={computers} workbenches={workbenches} />}
          {followed.error ? <Failed error={followed.error} refresh={askEvents} /> : <Told area={area} me={me} run={run} ask={askEvents} at={lastEventAt !== undefined && lastEventAt >= (run.lastEventAt ?? '') ? known.at : null} followed={followed} times={times} depth={depth === 'picture' && !isPicture ? '' : depth} rest={rest} starts={starts} again={isAgainBeside && again} atWork={isAtWork ? { stop, isHeld: holding.length > 0 } : null} />}
          {!isPrint && !isPicture && !run.recordDeleted && isHere({ feature: 'quality' }, area) && <OpenPage page={QUALITY} area={area} run={run.id} name={visible(nameOfRun(run))} isOver={run.endedAt !== null} isDeleted={run.values === 'deleted'} times={times} />}
          {!isPicture && <OpenPage<ProofProps> page={PROOF} area={area.id} run={id} isPrint={isPrint} />}
        </>
      )}
    </Page>
  )
}

export interface RunOnPaperProps {
  area: AreaOfMe
  me: ConsolePageProps['me']
  run: string
  /** Which one of several it is. */
  place: string
  /** Everything of it is there, and its record was checked. */
  onReady(): void
}

/** One of several runs on a page for paper (`DrawnRuns.tsx`): what `print` shows of it, without the page around it. */
export function RunOnPaper({ area, me, run: id, place, onReady }: RunOnPaperProps) {
  const known = useAnswer('runs.get', { params: { area: area.id, run: id } })
  const [followed, askEvents] = useRunEvents(area.id, id)
  const run = known.data
  const times = useTimes(run?.createdAt, run?.lastEventAt ?? run?.endedAt ?? run?.createdAt)
  const [isChecked, setChecked] = useState(false)
  // a run that goes on is there with what it has until now, and one without an answer says so
  const [isBehindKnown, setBehindKnown] = useState(false)
  const [isCameKnown, setCameKnown] = useState(false)
  const isThere = known.error !== null || (run !== undefined && (isBehindKnown || !endedInTheMiddle(run)) && (isCameKnown || run.cameAgain === null) && (followed.isComplete || followed.error !== null || run.recordDeleted))
  useEffect(() => {
    if (isThere && isChecked) onReady()
  }, [isThere, isChecked])
  const title = useId()
  return (
    <section aria-labelledby={title} data-on-paper={id} className="mt-10 border-t pt-6 print:mt-0 print:break-before-page print:border-t-0 print:pt-0">
      <p className="text-label text-secondary">{place}</p>
      <h2 id={title} className="mb-4 text-title wrap-anywhere">{run ? visible(nameOfRun(run)) : id}</h2>
      <KnownPart known={known}>
        {run && (
          <>
            <Head area={area.id} me={me.id} run={run} seesCameBack={maySee({ needs: 'came_back.list' }, area.roles) && isHere({ feature: 'organization_rules' }, area)} schedule={null} times={times} began={beganAfterWait(run.createdAt, followed.events)} hasLength isShort={false} />
            {endedInTheMiddle(run) && <OpenPage<LeftBehindProps> page={BEHIND} area={area} run={run.id} times={times} isPrint onKnown={() => setBehindKnown(true)} />}
            {run.cameAgain !== null && <OpenPage<CameLaterProps> page={CAME_LATER} area={area} run={run.id} stand={run.cameAgain} times={times} isPrint onKnown={() => setCameKnown(true)} />}
            <NoRealWork />
            {followed.error ? <Failed error={followed.error} refresh={askEvents} /> : <Told area={area} me={me} run={run} ask={askEvents} at={null} followed={followed} times={times} depth="print" rest={[]} starts={0} again={null} atWork={null} />}
          </>
        )}
      </KnownPart>
      <OpenPage<ProofProps> page={PROOF} area={area.id} run={id} isPrint among={{ title, onChecked: () => setChecked(true) }} />
    </section>
  )
}

/** The run itself first, then what else goes the same way. */
function targetsOf(texts: Texts, { id, workflow }: Run, names: ReadonlyMap<string, string>): [StopTarget, StopTarget, StopTarget] {
  const target = (covers: StopTarget['covers'], of: string | null): StopTarget => ({ covers, id: of, name: coveredBy(texts, { covers, id: of }, names), openRuns: null })
  return [target('run', id), target('workflow', workflow), target('area', null)]
}

const titleOfStep = ({ names }: Run, key: string): string => names.steps[placeOf(key).id]?.title ?? key

/** What it is, how it stands and whom it waits for. */
function Head({ area, me, run, seesCameBack, schedule, times, began, hasLength, isShort }: { /** When it began, for one that had to wait first. */ began: string | null; area: string; /** Of the person who reads it. */ me: string; run: Run; /** Whether the list of mails that came back is for them. */ seesCameBack: boolean; /** The way to it, for a call that a schedule makes by itself. */ schedule: string | null; times: Times; /** How long it was there, beside its end: in an area with the numbers of the runs. */ hasLength: boolean; /** One line: the picture below says the rest. */ isShort: boolean }) {
  const texts = useTexts()
  const { t, language } = texts
  const { address } = useConsole()
  const now = useNow()
  const { startedBy, release, names } = run
  /** Which of several connections of the area it works with. */
  const chosen = run.connections ?? []
  const { parentRunId } = run
  const { uses = [], calledBy = null } = run.others ?? {}
  const titleOf = (name: string): string => visible(nameIn(names.others ?? {}, name)?.title ?? name)
  const starter =
    parentRunId === null ? (
      `${startedBy.name ?? (isOfCall(run) && startedBy.kind === 'schedule' ? t('runs.head.clock') : startedBy.id)}${run.throughKey ? ` ${t('runs.head.throughKey', { key: visible(run.throughKey.name ?? run.throughKey.id) })}` : ''}`
    ) : (
      <>
        <Link to={areaPath(area, 'runs', parentRunId)} className="underline underline-offset-2">{t('runs.head.otherRun')}</Link>
        {calledBy && ` ${t('runs.head.ofPackage', { package: titleOf(calledBy.package), version: visible(calledBy.version) })}`}
      </>
    )
  // a run of the open door is quiet whenever its agent outside does not ask: that is no sign of trouble
  const isQuiet = run.state === 'running' && !run.door && run.lastEventAt !== null && now - Date.parse(run.lastEventAt) > QUIET_MS
  const workflowOf = ({ package: name, workflow }: Run['children'][number]): string => {
    if (name === run.package) return visible(names.workflows[workflow] ?? workflow)
    const other = nameIn(names.others ?? {}, name)
    return t('runs.head.inPackage', { name: visible(nameIn(other?.workflows ?? {}, workflow) ?? workflow), package: titleOf(name) })
  }
  const agentName = run.door ? visible(names.agents[run.door.agent] ?? run.door.agent) : ''
  const facts: Array<[TextKey, React.ReactNode] | null> = [
    ['runs.head.state', <StateMark state={run.state} />],
    run.subject === null ? null : ['runs.head.case', <bdi>{visible(run.caseKey)}</bdi>],
    ['runs.head.workflow', isOfCall(run) ? <>{visible(names.workflows[run.workflow] ?? '')}{schedule !== null && <> · <Link to={schedule} className="underline underline-offset-2">{t('runs.head.schedule')}</Link></>}</> : `${visible(names.workflows[run.workflow] ?? run.workflow)} (${run.package} ${release.version})`],
    ['runs.head.startedBy', starter],
    uses.length === 0
      ? null
      : [
          'runs.head.uses',
          <ul className="space-y-1">
            {eachOnce(uses).map((one) => (
              <li key={`${one.package} ${one.range}`} data-uses={one.package}>{one.version === null ? t('runs.head.uses.none', { package: titleOf(one.package), range: visible(one.range) }) : `${titleOf(one.package)} ${visible(one.version)}`}</li>
            ))}
          </ul>,
        ],
    run.repeats === null
      ? null
      : [
          'runs.head.repeats',
          <>
            <Link to={areaPath(area, 'runs', run.repeats.run)} className="underline underline-offset-2">{t('runs.head.before')}</Link>
            {run.repeats.from && ` ${t('runs.head.from', { step: t('runs.quoted', { text: visible(titleOfStep(run, run.repeats.from[0]!)) }) })}`}
          </>,
        ],
    run.repeatedBy.length === 0
      ? null
      : [
          'runs.head.repeatedBy',
          <ul className="space-y-1">
            {run.repeatedBy.map((one) => (
              <li key={one.id} className="flex flex-wrap items-center gap-x-2">
                <Link to={areaPath(area, 'runs', one.id)} className="underline underline-offset-2">{times.moment(one.createdAt)}</Link>
                <StateMark state={one.state} />
              </li>
            ))}
          </ul>,
        ],
    [run.state === 'queued' || began !== null ? 'runs.head.startedAt' : 'runs.head.began', times.moment(run.createdAt)],
    began === null ? null : ['runs.head.began', times.moment(began)],
    run.endedAt === null ? (run.deadlineAt === null ? null : ['runs.head.deadline', times.moment(run.deadlineAt)]) : ['runs.head.ended', hasLength ? t('runs.head.ended.after', { at: times.moment(run.endedAt), time: lengthIn(language, Date.parse(run.endedAt) - Date.parse(began ?? run.createdAt)) }) : times.moment(run.endedAt)],
    Number(run.costUsd) === 0 ? null : ['runs.head.cost', <Cost usd={run.costUsd} />],
    !run.hasDecisionRecord
      ? null
      : [
          'runs.head.decision',
          <span className="flex flex-wrap gap-x-3">
            {LANGUAGES.map((one) => (
              <a key={one} href={address.base + addressOf('runs.decision_page', { area, run: run.id }, { language: one })} lang={one} className="underline underline-offset-2">
                {LANGUAGE_NAMES[one]}
              </a>
            ))}
          </span>,
        ],
    (run.knowledge ?? []).length === 0 ? null : ['runs.head.knowledge', <OpenPage<KeptInBasesProps> page={KEPT} area={area} kept={run.knowledge!} />],
    run.children.length === 0
      ? null
      : [
          'runs.head.children',
          <ul className="space-y-1">
            {run.children.map((child) => (
              <li key={child.id} className="flex flex-wrap items-center gap-x-2">
                <Link to={areaPath(area, 'runs', child.id)} className="underline underline-offset-2">
                  {child.subject === null ? workflowOf(child) : <bdi>{visible(child.subject)}</bdi>}
                </Link>
                {child.subject !== null && <span className="text-secondary">{workflowOf(child)}</span>}
                <StateMark state={child.state} />
              </li>
            ))}
            {(run.moreChildren ?? 0) > 0 && <li className="text-secondary" data-more-runs>{t('runs.head.children.more', { count: run.moreChildren! })}</li>}
          </ul>,
        ],
  ]
  return (
    <>
      {isShort ? (
        <p className="-mt-3 text-label break-words text-secondary sm:-mt-5">{[shortly(texts, run), ...chosen.map(({ name, nameTitle, key, title }) => t('runs.head.choice', { name: visible(nameTitle ?? name), choice: visible(title ?? key) }))].join(' · ')}</p>
      ) : (
        <dl className="grid max-w-3xl gap-x-6 gap-y-2 text-label sm:grid-cols-2">
          {facts.map(
            (fact) =>
              fact && (
                <div key={fact[0]} className="flex min-w-0 gap-2">
                  <dt className="shrink-0 text-secondary">{t(fact[0])}</dt>
                  <dd className="min-w-0 break-words">{fact[1]}</dd>
                </div>
              ),
          )}
          {chosen.map(({ name, nameTitle, key, title }) => (
            <div key={name} data-choice={`${name}:${key}`} className="flex min-w-0 gap-2">
              <dt className="shrink-0 text-secondary wrap-anywhere">{visible(nameTitle ?? name)}</dt>
              <dd className="min-w-0 break-words">{visible(title ?? key)}</dd>
            </div>
          ))}
        </dl>
      )}
      <div className={`mt-3 max-w-3xl space-y-3 ${isShort ? 'mb-4' : ''}`}>
        <Waits waitsFor={run.waitsFor.filter(({ about }) => about !== 'file')} moment={times.moment} />
        {run.waitsFor.map(({ id: file, name, pages }) => pages && <OpenPage<FileIsReadProps> key={file} page={READ} name={name} pages={pages} then="run" />)}
        {run.budget && <OpenPage<HeldByBudgetProps> page={HELD} budget={run.budget} isTheirs={run.startedBy.kind === 'person' && run.startedBy.id === me} times={times} isQuiet />}
        {run.cameBack !== undefined && (
          <Notice kind="bad" title={t('runs.head.cameBack', { count: run.cameBack })} data-came-back="">
            {t('runs.head.cameBack.more')}{seesCameBack && <> <Link to={areaPath(area, 'came-back')} className="underline underline-offset-2">{t('runs.head.cameBack.to')}</Link></>}
          </Notice>
        )}
        {run.letterBefore && (
          <p data-letter-before className="flex flex-wrap items-center gap-x-2 text-label">
            {t('runs.head.letterBefore', { at: times.moment(run.letterBefore.at) })}
            {run.letterBefore.run !== null && run.letterBefore.state !== null && (
              <>
                <Link to={areaPath(area, 'runs', run.letterBefore.run)} className="underline underline-offset-2">{t('runs.head.letterBefore.run')}</Link>
                <StateMark state={run.letterBefore.state} />
              </>
            )}
          </p>
        )}
        {run.isTest && <Notice>{t('runs.head.test')}</Notice>}
        {run.door && <Notice title={t(run.door.namedCase ? 'runs.head.door' : 'runs.head.door.noCase')}>{t(run.door.namedCase ? 'runs.head.door.more' : 'runs.head.door.noCase.more', { agent: agentName })}</Notice>}
        {isQuiet && <Notice title={t('runs.head.quiet', { at: times.moment(run.lastEventAt!), ago: agoIn(language, now - Date.parse(run.lastEventAt!)) })}>{t('runs.head.quiet.more')}</Notice>}
        {run.values !== 'shown' && !run.recordDeleted && <Notice>{t(`runs.head.${run.values}`)}</Notice>}
        <Said isAside>
          <WhyNotAgain area={area} run={run} now={now} times={times} />
        </Said>
        {release.state === 'revoked' && <Notice>{t('runs.head.revoked')}</Notice>}
        {run.recordDeleted && <Notice>{t('runs.head.recordDeleted', { count: run.events })}</Notice>}
        {!isShort && <p className="text-label text-secondary">{t('runs.head.zone', { zone: times.timeZone })}</p>}
      </div>
    </>
  )
}

/** `Refund a customer · refund 1.8.0 · Failed after 31 s`. The time is the one on the clock, also while it waited for a person, as at each step below it. */
function shortly({ t, language }: Texts, { names, workflow, package: name, release, state, createdAt, endedAt }: Run): string {
  const stands = t(`runs.state.${state}`)
  return [names.workflows[workflow] ?? workflow, ...(isOfCall({ package: name }) ? [] : [`${name} ${release.version}`]), endedAt === null ? stands : t('runs.show.after', { state: stands, time: lengthIn(language, Date.parse(endedAt) - Date.parse(createdAt)) })].join(' · ')
}

/** The same run in words and tables, or on the picture of its workflow. */
function ListOrPicture({ area, run, isPicture }: { area: string; run: string; isPicture: boolean }) {
  const { t } = useTexts()
  return (
    <nav aria-label={t('runs.show.how')} className="inline-flex overflow-hidden rounded-lg border border-control text-label">
      {([['runs.show.list', false], ['runs.show.picture', true]] as const).map(([name, one]) => (
        <Link key={name} to={areaPath(area, 'runs', run, ...(one ? ['picture'] : []))} aria-current={isPicture === one ? 'true' : undefined} className={`inline-flex min-h-9 items-center px-3 pointer-coarse:min-h-11 ${isPicture === one ? 'bg-accent-tint font-semibold text-accent' : 'bg-paper hover:bg-fill-hover'}`}>
          {t(name)}
        </Link>
      ))}
    </nav>
  )
}

const ENDED: ReadonlySet<StepLine['state']> = new Set(['done', 'failed', 'skipped', 'taken'])
/** What a helper of an agent did is a part of the step of the agent, and the run is repeated from there. */
const repeatFrom = (area: string, run: string, { key, state }: StepLine): string | null => (ENDED.has(state) && placeOf(key).callerKey === null ? `${areaPath(area, 'runs', run, 'repeat')}?step=${encodeURIComponent(key)}` : null)

/** What only some runs have. `plans`: one of its steps plans its own work. `computers`, `workbenches`: one of its agents works on one. */
interface Has { plans: boolean; computers: boolean; workbenches: boolean }
const depthsOf = (area: AreaOfMe, { plans, computers, workbenches }: Has) => DEPTHS.filter(([path]) => (path === 'files' ? hasFiles(area) : path === 'plan' ? plans : path === 'computer' ? computers : path !== 'workbench' || workbenches))

function Depths({ area, run, depth, ...has }: Has & { area: AreaOfMe; run: string; depth: string }) {
  const { t } = useTexts()
  const depths = depthsOf(area, has)
  // the focus stays on the link, and what it shows stands below
  const shown = depths.find(([path]) => path === depth)
  useHeard(() => (shown ? t('runs.depth.shown', { view: t(shown[1]) }) : null), { when: depth })
  return (
    <nav aria-label={t('runs.depth.title')} className="mt-6 mb-4 border-b print:hidden">
      <ul className="flex flex-wrap gap-x-1">
        {depths.map(([path, name]) => (
          <li key={path}>
            <Link
              to={areaPath(area.id, 'runs', run, ...(path ? [path] : []))}
              aria-current={path === depth ? 'page' : undefined}
              className="-mb-px flex min-h-9 pointer-coarse:min-h-11 items-center border-b-2 border-transparent px-3 text-label hover:bg-fill-hover aria-[current=page]:border-accent aria-[current=page]:font-semibold"
            >
              {t(name)}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  )
}

function Told({ area, me, run, ask, at, followed, times, depth, rest, starts, again, atWork }: { area: AreaOfMe; me: { id: string; name: string }; run: Run; ask(): Promise<void>; at: number | null; followed: Followed; times: Times; depth: string; rest: readonly string[]; starts: number; again: ReactNode; /** On the page about its computer or its workbench, with the button that stops it. */ atWork: Pick<ComputerViewProps, 'stop' | 'isHeld'> | null }) {
  const { texts, address } = useConsole()
  const now = useNow()
  const { events } = followed
  const words = useWords(area.id, run, followed, times)
  usePlace()
  /** The event that somebody was sent to, such as the call that a judge names. */
  const asked = Number(address.query().get(LINE)) || undefined
  const story = useMemo(() => (depth === '' ? storyOf(events, words) : []), [depth, events, words])
  const judged = useAnswer('quality.run', { params: { area: area.id, run: run.id } }, { waits: depth !== '' || run.endedAt === null || run.recordDeleted || !isHere({ feature: 'quality' }, area) || !seesAllRuns(area.roles) })
  const calls = depth === '' ? judged.data?.calls : undefined
  const scores = useMemo(() => new Map((calls ?? []).flatMap((one) => (lineAbout(story, events, one.call!.event) ? [[lineAbout(story, events, one.call!.event)!.line, one] as const] : []))), [calls, story, events])
  const wanted = useMemo(() => (asked === undefined || depth !== '' ? null : lineAbout(story, events, asked)), [asked, depth, story, events])
  // the story tells what matters, and what it leaves out stands among all events
  const isAmongEvents = depth === '' && wanted === null && followed.isComplete && events.some(({ number }) => number === asked)
  useEffect(() => {
    if (isAmongEvents) address.go(runLinePath(area.id, run.id, asked!, 'events'), { replace: true, isByPerson: true })
  }, [isAmongEvents])
  const shown = useMemo(() => {
    if (depth === 'steps') return <OpenPage page={STEPS} events={events} words={words} times={times} now={now} repeat={run.endedAt !== null && !run.door && mayRepeat(area) ? (step) => repeatFrom(area.id, run.id, step) : undefined} />
    if (depth === 'picture' || depth === 'plan' || depth === 'computer' || depth === 'workbench') return null
    if (depth === 'agents') return <OpenPage page={AGENTS} area={area} run={run} events={events} words={words} />
    if (depth === 'files' && hasFiles(area)) return <OpenPage page={FILES} area={area} run={run.id} rest={rest} events={events} words={words} times={times} />
    if (depth === 'events') return <OpenPage page={EVENTS} events={events} run={run.id} index={indexRun(events, words.names)} words={words} wanted={asked} fileOf={(number) => address.base + addressOf('runs.events', { area: area.id, run: run.id }, { after: number - 1, limit: 1 })} />
    return <Story items={depth === '' ? story : storyOf(events, words)} times={times} isWhole={depth === 'print'} {...(wanted && { wanted })} {...(scores.size > 0 && { scores: { area: area.id, of: scores } })} eventsPath={areaPath(area.id, 'runs', run.id, 'events')} {...(hasFiles(area) && { filePath: (file: string) => areaPath(area.id, 'runs', run.id, 'files', file) })} {...(isHere({ feature: 'sealed_box' }, area) && { runsAgain: { area: area.id, run: run.id } })} {...(maySee({ needs: 'actions.get' }, area.roles) && { actionPath: (receipt: string) => areaPath(area.id, 'runs', run.id, 'actions', receipt) })} />
    // the time goes on for steps that are open only
  }, [area, rest.join('/'), depth === 'agents' ? run : run.id, events, words, times, depth, depth === 'steps' && !OVER.has(run.state) ? now : 0, asked, wanted, story, scores])
  if (run.recordDeleted) return null
  if (depth === 'plan') return <div className="mt-4"><OpenPage<PlanViewProps> page={PLAN} area={area} me={me.id} run={run.id} isGoing={run.endedAt === null} events={events} words={words} times={times} ask={ask} at={at} /></div>
  if (atWork && depth === 'workbench') return <div className="mt-4"><OpenPage<WorkbenchViewProps> page={WORKBENCH} area={area} me={me} run={run.id} isGoing={run.endedAt === null} times={times} ask={ask} {...atWork} /></div>
  if (atWork) return <div className="mt-4"><OpenPage<ComputerViewProps> page={COMPUTER} area={area} me={me.id} run={run.id} isGoing={run.endedAt === null} events={events} words={words} times={times} ask={ask} {...atWork} /></div>
  if (depth === 'picture') return <OpenPage<RunPictureProps> page={PICTURE} area={area} run={run} followed={followed} words={words} times={times} starts={starts} again={again} />
  // the files are there before the first step
  if (depth === 'files') return <div className="mt-4">{shown}</div>
  if (!followed.isComplete && events.length === 0) return <Waiting />
  if (events.length === 0)
    return (
      <>
        {run.heldAt === undefined && <Notice>{texts.t('runs.noEvents')}</Notice>}
        {run.state === 'queued' && <OpenPage<NotBegunProps> page={NOT_BEGUN} area={area.id} run={run.id} heldAt={run.heldAt} times={times} isQuiet />}
      </>
    )
  return (
    <div className="mt-4">
      {(depth === '' || depth === 'print') && hasAcross(events) && <OpenPage<AcrossSourcesProps> page={ACROSS} area={area.id} run={run.id} events={events} isGoing={run.endedAt === null} words={words} times={times} isPrint={depth === 'print'} />}
      {(depth === '' || depth === 'print') && hasPapers(events) && <OpenPage<PapersFoundProps> page={PAPERS} area={area.id} run={run.id} events={events} words={words} times={times} isPrint={depth === 'print'} />}
      {shown}
    </div>
  )
}
