/**
 * One run on the picture of its workflow (#2048): how each step stands, how long it took and its values, and the way through the run from its
 * start. What is chosen stands in the address, so a link shows the same step at the same moment.
 */
import { moveFrom, nameOfStep, type Picture, type PictureStep, runCardSize, RunOnPicture, startZoom, pixel } from '@nexgile/agent-picture'
import { PictureRoom, START_ICON, StartBox } from '@nexgile/agent-picture/page'
import { type ReactNode, startTransition, useEffect, useMemo, useRef, useState } from 'react'
import type { Answer } from '../../api/client.ts'
import { withLateTexts } from '../../i18n/index.ts'
import { type AreaOfMe, isHere } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { useAnswer, useConsole, useNow, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import type { Followed } from '../follow.ts'
import { OVER } from '../follow.ts'
import { nameOfRun } from '../name.ts'
import type { Times } from '../times.ts'
import { placeOf, type Words } from '../words.ts'
import { mayRepeat } from '../may-repeat.ts'
import { fromStep } from '../repeat/from.ts'
import type { RepeatCardProps } from '../repeat/RepeatCard.tsx'
import type { ArrangedProps } from './Arranged.tsx'
import { ARRANGED } from './arranged.ts'
import type { BesideRunsProps } from './BesideRuns.tsx'
import { pictureOfRun } from './picture-of-run.ts'
import { SPEEDS } from './play.ts'
import { PictureTools, searchedIn } from './PictureTools.tsx'
import type { PlayBarProps } from './PlayBar.tsx'
import { runSoFar, type RunTime } from './run-times.ts'
import { slowStep, StepsOnPicture } from './StepsOnPicture.tsx'
import type { StepSideProps } from './StepSide.tsx'
import { usePlay } from './use-play.ts'
import { laneWords } from './words.ts'

type Run = Answer<'runs.get'>
/** What a step did, with the story of its call: only whoever chooses a step needs it. */
const SIDE = { path: 'runs/step-side', load: async () => (await withLateTexts(import('./StepSide.tsx'), 'files', 'inside', 'otherwise.how', 'outside.why', 'picture', 'runs.asker', 'runs.code', 'runs.content', 'runs.fact', 'runs.fit', 'runs.job', 'runs.leaves', 'runs.leftOut', 'runs.memory', 'runs.problem', 'runs.proposed', 'runs.protect', 'runs.scored', 'runs.sentences', 'runs.sentences.source', 'runs.source', 'runs.steps', 'runs.story', 'runs.used', 'runs.value', 'runs.values', 'severity')).StepSide }
/** Only for operators where the part `flows` is on. */
const REPEAT = { path: 'runs/repeat-card', load: async () => (await withLateTexts(import('../repeat/RepeatCard.tsx'), 'picture', 'repeat', 'runs.asker', 'runs.fact', 'runs.problem', 'runs.steps')).RepeatCard }
/** What happened at each moment, in sentences: only whoever goes through the run needs it. */
const PLAY = { path: 'runs/play-bar', load: async () => (await withLateTexts(import('./PlayBar.tsx'), 'files', 'inside', 'otherwise.how', 'outside.why', 'picture', 'runs.asker', 'runs.code', 'runs.content', 'runs.fact', 'runs.fit', 'runs.job', 'runs.leaves', 'runs.leftOut', 'runs.memory', 'runs.problem', 'runs.proposed', 'runs.protect', 'runs.scored', 'runs.sentences', 'runs.sentences.source', 'runs.source', 'runs.story', 'runs.used', 'runs.value', 'severity')).PlayBar }
/** The runs to put beside this one: only whoever asks for them needs the list. */
const BESIDE = { path: 'runs/beside-runs', load: async () => (await withLateTexts(import('./BesideRuns.tsx'), 'picture', 'runs.list')).BesideRuns }
const LOOK = { path: 'runs/look-now', load: async () => (await withLateTexts(import('../repeat/LookNow.tsx'), 'repeat')).LookNow }

export interface RunPictureProps {
  area: AreaOfMe
  run: Run
  followed: Followed
  words: Words
  times: Times
  /** How often somebody has pressed "Play from the start". */
  starts: number
  /** The button that lets the failed step go again, for whoever may press it. It stands beside the picture when the run can be repeated here too. */
  again: ReactNode
}

export function RunPicture(props: RunPictureProps) {
  const { t } = useTexts()
  const { area, run, followed } = props
  const known = useAnswer('runs.picture', { params: { area: area.id, run: run.id } }, { every: OVER.has(run.state) ? 60_000 : 5_000 })
  if (run.door) return <Notice>{t('picture.door')}</Notice>
  // a run is shown from its start: a part of its events would be another run
  const isHere = followed.isComplete && followed.events.length > 0
  return (
    <OpenPage<ArrangedProps> page={ARRANGED}>
      {(arrange) => <KnownPart known={known}>{known.data && isHere && <Drawn {...props} answer={known.data} arrange={arrange} />}</KnownPart>}
    </OpenPage>
  )
}

/** `items.3`: the round 3 of the loop `items`. */
function roundsIn(picture: Picture, asked: readonly string[]): Map<string, number> {
  return new Map(asked.flatMap((one) => {
    const [, id, number] = /^(.+)\.(\d{1,9})$/.exec(one) ?? []
    const loop = picture.steps.find((step) => step.id === id)
    return loop ? [[loop.key, Number(number)] as const] : []
  }))
}

/** What somebody wants to see first: what went wrong, what the run waits for, where the time went, or else its beginning. */
function firstToSee(on: RunOnPicture<RunTime>, picture: Picture): { step: PictureStep | null; rounds: Map<string, number> } {
  const standing = (step: PictureStep) => on.standing(step)
  const leaves = picture.steps.filter(({ lanes }) => lanes.length === 0)
  const found = leaves.find((step) => standing(step).state === 'failed') ?? leaves.find((step) => standing(step).state === 'waiting')
  const time = found && standing(found).times.find(({ state }) => state === 'failed' || state === 'waiting')
  const slow = slowStep(on, picture)
  return { step: found ?? picture.steps.find(({ key }) => key === slow) ?? picture.steps[0] ?? null, rounds: new Map(found && time ? on.loopsOf(found).map(({ key }, depth) => [key, time.rounds[depth]!]) : []) }
}

function Drawn({ area, run, followed: { events }, words, times, starts, again, answer, arrange }: RunPictureProps & { answer: Answer<'runs.picture'>; arrange: Parameters<ArrangedProps['children']>[0] }) {
  const { t } = useTexts()
  const { address } = useConsole()
  const now = useNow()
  const room = useRef<HTMLDivElement>(null)
  const asked = useRef(address.query()).current
  const askedAt = events.findIndex(({ number }) => String(number) === asked.get('at'))
  const play = usePlay(events, starts, askedAt < 0 ? null : askedAt)

  // the picture is that of the whole run, so it stands still while the run is played
  const whole = useMemo(() => runSoFar(events, words.names), [events, words])
  // a run that goes on is asked for again and again: its picture is drawn anew only when it is another one
  const picture = useMemo(() => pictureOfRun(answer.workflow, run.workflow, whole.index, words), [run.workflow, ...(answer.workflow === null ? [whole, words] : [JSON.stringify(answer.workflow)])])
  const arrangement = useMemo(() => arrange(picture, runCardSize), [picture])
  const shown = useMemo(() => (play.at === null ? events : events.slice(0, play.at + 1)), [events, play.at])
  const soFar = useMemo(() => (play.at === null ? whole : runSoFar(shown, words.names)), [whole, shown, words])
  const until = soFar.overAt !== null ? null : play.at === null ? now : Date.parse(shown.at(-1)!.at)
  const on = useMemo(() => new RunOnPicture(picture, soFar.times, until), [picture, soFar, until])
  const first = useMemo(() => firstToSee(new RunOnPicture(picture, whole.times, null), picture), [picture])

  const [chosen, setChosen] = useState<{ step: string; rounds: ReadonlyMap<string, number> } | null>(() => {
    const step = picture.steps.find((one) => nameOfStep(picture, one) === asked.get('step'))
    const rounds = roundsIn(picture, asked.getAll('round'))
    return step || rounds.size > 0 ? { step: (step ?? first.step)?.key ?? '', rounds } : null
  })
  const open = picture.steps.find(({ key }) => key === chosen?.step) ?? first.step
  const rounds = chosen?.rounds ?? first.rounds
  const [active, setActive] = useState<string | null>(null)
  const current = active ?? open?.key ?? null
  const choose = (key: string): void => {
    setActive(key)
    // the step is marked at once, and what it did follows: with 500 rounds that took a quarter of a second on a slow computer
    startTransition(() => setChosen({ step: key, rounds }))
  }

  // the address of what is shown, without a new page to go back to
  const at = play.isPlaying || play.at === null ? null : events[play.at]!.number
  useEffect(() => {
    if (play.isPlaying) return
    const query = new URLSearchParams()
    if (chosen && open) query.set('step', nameOfStep(picture, open))
    for (const [key, number] of chosen?.rounds ?? []) query.append('round', `${picture.steps.find((step) => step.key === key)!.id}.${number}`)
    if (at !== null) query.set('at', String(at))
    const path = areaPath(area.id, 'runs', run.id, 'picture') + (query.size > 0 ? `?${query.toString()}` : '')
    if (address.base + path !== location.pathname + location.search) address.go(path, { replace: true })
  }, [chosen, open, at, play.isPlaying])

  const [zoom, setZoom] = useState(1)
  useEffect(() => {
    if (room.current) setZoom(startZoom(arrangement.width, room.current.clientWidth / pixel()))
  }, [run.id])
  // while it plays, the step at which something happens stays in view
  const lastKey = soFar.times.reduce<RunTime | null>((found, time) => (found === null || (time.last ?? time.first) > (found.last ?? found.first) ? time : found), null)?.step
  useEffect(() => {
    if (play.at === null || lastKey === undefined) return
    room.current?.querySelector(`[data-step="${CSS.escape(lastKey)}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [play.at, lastKey])

  const [found, setFound] = useState<ReadonlySet<string>>(new Set())
  const texts = useMemo(() => new Map(searchedIn(picture)), [picture])
  const go = (key: string): void => {
    choose(key)
    const card = room.current?.querySelector<HTMLElement>(`[data-step-key="${CSS.escape(key)}"]`)
    card?.focus({ preventScroll: true })
    card?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }
  const [isBeside, setBeside] = useState(false)
  const slow = useMemo(() => new Set([slowStep(on, picture)].filter((key) => key !== null)), [on, picture])
  const inner = useMemo(() => new Map(answer.inner.map(({ step, run: id }) => [step, id])), [answer.inner])
  const { start } = arrangement
  const isRepeater = mayRepeat(area)
  /** The step that failed and can go again in this run. */
  const goesOn = run.goesOnFrom && !run.goesOnFrom.after ? placeOf(run.goesOnFrom.step).id : null
  return (
    <>
      <div className="mb-4 space-y-3 empty:hidden">
        {answer.workflow === null && <Notice title={t('picture.fromRecord')}>{t('picture.fromRecord.more')}</Notice>}
        {soFar.hasGap && <Notice kind="bad" title={t('picture.gap.short')}>{t('picture.gap.more')}</Notice>}
        {on.elsewhere.length > 0 && <Notice>{t('picture.elsewhere', { steps: words.list([...new Set(on.elsewhere.map(({ key }) => words.stepTitle(key)))]) })}</Notice>}
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(20rem,26rem)]">
        <div className="flex h-[calc(100dvh-13rem)] max-h-[60rem] min-h-[26rem] min-w-0 flex-col overflow-hidden rounded-lg border lg:sticky lg:top-4 print:static print:h-auto print:max-h-none print:min-h-0 print:overflow-visible" data-run-picture="">
          <PictureTools texts={texts} found={found} onFound={(keys) => setFound(new Set(keys))} onStep={go} zoom={zoom} onZoom={setZoom} size={arrangement} room={room}>
            <Button aria-expanded={isBeside} onClick={() => setBeside(!isBeside)}>{t('picture.beside')}</Button>
          </PictureTools>
          {isBeside && <OpenPage<BesideRunsProps> page={BESIDE} area={area.id} run={run} times={times} />}
          <PictureRoom
            id={run.id} label={t('picture.label', { workflow: picture.title })} keys={t('picture.keys')} arrangement={arrangement} zoom={zoom} onZoom={setZoom} room={room}
            current={current} moveTo={(move) => moveFrom(picture, current, move)} onActive={setActive} laneWords={(lane) => laneWords(t, lane, lane === picture.failure)}
          >
            <StartBox box={start}>
              <span className="flex items-center justify-center gap-1.5 text-[0.75rem] font-medium text-accent">
                <START_ICON aria-hidden="true" className="size-4" />
                {t('picture.start')}
              </span>
              <span className="truncate text-[0.8125rem]">{t('picture.start.by', { who: visible(run.startedBy.name ?? run.startedBy.id), at: times.time(run.createdAt) })}</span>
            </StartBox>
            <StepsOnPicture picture={picture} on={on} placed={arrangement.steps} lanes={arrangement.lanes} chosen={rounds} slow={slow} current={current} open={open?.key ?? null} found={found} onActive={setActive} onOpen={choose} words={words} />
          </PictureRoom>
          {play.at !== null && <OpenPage<PlayBarProps> page={PLAY} play={play} speeds={SPEEDS} events={events} index={soFar.index} words={words} times={times} />}
        </div>
        {open && (
          <div className="grid min-w-0 content-start gap-4">
            <OpenPage<StepSideProps>
              page={SIDE}
              area={area.id} run={run.id} step={open} on={on} soFar={soFar} events={shown} chosen={rounds} onRounds={(next) => setChosen({ step: open.key, rounds: next })} inner={inner} words={words} times={times}
              below={isRepeater ? (action, wasDone, of) => <OpenPage key={action} page={LOOK} area={area.id} action={action} wasDone={wasDone} times={times} of={of} /> : undefined}
            />
            {/* while it is played, nobody decides anything */}
            {isRepeater && play.at === null && (
              <OpenPage<RepeatCardProps>
                page={REPEAT} area={area.id} run={run.id} studio={isHere({ feature: 'quality' }, area) && run.values !== 'deleted' ? visible(nameOfRun(run)) : null} isOver={run.endedAt !== null} from={fromStep(on, open, rounds)}
                again={goesOn === null ? null : { button: again, step: goesOn === open.id ? null : (words.stepTitle(goesOn)) }}
              />
            )}
          </div>
        )}
      </div>
    </>
  )
}
