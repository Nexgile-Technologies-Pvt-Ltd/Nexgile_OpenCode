/**
 * KNW-4: **From this meeting**, at the top of the tab Agent beside a recording, a transcript, notes or a picture: what was decided there and
 * where in the project it belongs. An agent reads when a person presses, and what it finds waits here: the person takes ticks away, chooses
 * other pages, and presses once more. Then it stands as suggestions in the pages, each with the words of the meeting.
 */
import { Suspense, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { MeetingPoint, MeetingPoints, MeetingReading } from '@nexgile/platform-client'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { useWhoCan } from '../../components/only-read'
import { questionSetPath } from '../../paths'
import { PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { useJobInLine } from '../../../cloud/line/JobInLine'
import { useFlag } from '../../../shell/flags'
import { LoadingStatus } from '../../../shell/LoadingState'
import { sessionStore } from '../../../shell/session'
import { wordingOfSpace } from '../../../shell/space-wording'
import { setupCardOf } from '../../agent/AgentSetupCard'
import { JobTrouble } from '../../agent/JobTrouble'
import { jobProblem } from '../../agent/model'
import { priceWords } from '../../agent/price'
import { useAgentReadiness } from '../../agent/readiness'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../../components/parts'
import { clockOf } from '@nexgile/file-readers/transcript-text'
import { lazyPart } from '@nexgile/ui/lazy-part'
import { WhatFollows } from '../../outside-actions/WhatFollows'
import { LINK, MinuteButton, Said } from './card-parts'
import { MeetingCard } from './MeetingCard'
import { MeetingNeeds } from './MeetingNeeds'
import { canMove, canTake, decisionsIn, outcomeWords, resultHref, talkedAbout, todosIn, toSuggest, type PageAddress } from './model'
import { canTakeCriterion, canTakeOver, casesSoFar, changesNumber, isEverything, pageCounts, questionsIn, toTakeOver, type PageCount } from './needs'
import type { MeetingAt, MeetingClient, MeetingProblem } from './store'
import { TalkedAbout } from './TalkedAbout'
import type { OpenMeeting } from './useMeeting'

const MeetingPlaceDialog = lazyPart(() => import('./MeetingPlaceDialog'))

const NOT_READABLE: Record<NonNullable<MeetingPoints['notReadable']>, string> = {
  role: 'specs.knowledge.meeting.not.role',
  private: 'specs.knowledge.meeting.not.private',
  no_text: 'specs.knowledge.meeting.not.no_text',
}
const QUIET = 'text-label-sm text-foreground/70'

interface MeetingPanelProps {
  open: OpenMeeting
  at: MeetingAt
  address: PageAddress
  client: MeetingClient
  /** The name of the file. */
  fileName: string
  /** It is one for sure, by its text or its name (`isMeeting`): without a press the panel says what it can do. */
  isMeeting: boolean
  /** The recording is kept, and a minute can be played. */
  hasRecording: boolean
  /** The picture has no description yet, and the person may write one. */
  onDescribe: (() => void) | null
}

export function MeetingPanel(props: MeetingPanelProps) {
  const { t } = useTranslation()
  const { store, state, isAsked } = props.open
  const { meeting, status } = state
  if (!meeting) {
    // for somebody who sees only a part of the project there is none of this
    if (status === 'failed') return !state.problem?.gone && (isAsked || props.isMeeting) ? <Frame><SpecsProblemNotice problem={state.problem} onRetry={() => void store.load()} /></Frame> : null
    return isAsked ? <Frame><SkeletonRows rows={3} label={t('specs.knowledge.meeting.loading')} /></Frame> : null
  }
  if (!meeting.reading) return <NotRead {...props} meeting={meeting} />
  return <Found {...props} meeting={meeting} reading={meeting.reading} />
}

/** In the middle, while the tab Agent is not open: that there is something, and the way to it. */
export function MeetingHint({ open: { store, state }, isMeeting, onShow }: { open: OpenMeeting; isMeeting: boolean; onShow(): void }) {
  const { t } = useTranslation()
  const { meeting } = state
  if (!meeting || (!meeting.reading && (!isMeeting || meeting.notReadable !== null))) return null
  const { reading, points } = meeting
  const words = !reading ? [t('specs.knowledge.meeting.intro'), ...(meeting.price ? [t(priceWords(meeting.price).key, priceWords(meeting.price).values)] : [])].join(' ') : reading.state === 'reading' ? t('specs.knowledge.meeting.reading') : points.length === 0 ? t(reading.state === 'stopped' ? 'specs.knowledge.meeting.stoppedAtFirst' : 'specs.knowledge.meeting.nothing') : countWords(t, decisionsIn(points).length, todosIn(points).length)
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-border px-3 py-2 text-sm" data-meeting-hint={reading?.state ?? 'none'}>
      <p className="min-w-0 flex-1 basis-48">{words}</p>
      <SecondaryButton
        onClick={() => {
          onShow()
          if (!reading) void store.read(false)
        }}
        data-meeting-hint-open=""
      >
        {t(reading ? 'specs.knowledge.meeting.show' : 'specs.knowledge.meeting.find')}
      </SecondaryButton>
    </div>
  )
}

function Frame({ children, busy = false, reading }: { children: ReactNode; busy?: boolean; reading?: MeetingReading['state'] }) {
  const { t } = useTranslation()
  return (
    <section aria-label={t('specs.knowledge.meeting.title')} aria-busy={busy || undefined} className="meeting-panel flex min-w-0 flex-col gap-3 border-b border-border p-3 text-sm" data-meeting="" data-meeting-reading={reading}>
      <h2 className="text-label-sm font-medium text-foreground/70">{t('specs.knowledge.meeting.title')}</h2>
      {children}
    </section>
  )
}

/** Why the last press was refused, and what to do about it. */
function Problem({ problem, client, at, address }: Pick<MeetingPanelProps, 'client' | 'at' | 'address'> & { problem: MeetingProblem | null }) {
  if (!problem) return null
  const { context } = wordingOfSpace(sessionStore.snapshot().session?.memberships, at.orgId)
  const notice = <SpecsProblemNotice problem={context === undefined ? problem : { ...problem, values: { ...problem.values, context } }} />
  return problem.isSetup ? <NoConnection client={client} at={at} address={address}>{notice}</NoConnection> : notice
}

/**
 * The agent has no AI connection it can use. Who may set one up reads what to do and where (`children` say whom to ask, which is for
 * everybody else), and as soon as there is one, set up in the chat below or in another tab, nothing of this is true any more.
 */
function NoConnection({ client, at, address, children }: Pick<MeetingPanelProps, 'client' | 'at' | 'address'> & { children: ReactNode }) {
  const { t } = useTranslation()
  const { status, readiness } = useAgentReadiness(client, at.orgId, at.projectId)
  // while it is asked nothing is said: an owner is not told first to ask an owner
  if (status !== 'failed' && (!readiness || readiness.ready)) return null
  if (!readiness?.canFix || readiness.ready) return children
  return (
    <div role="status" className="flex min-w-0 flex-col items-start gap-1.5 rounded-lg border border-info/50 px-3 py-2.5" data-meeting-setup="">
      <p className="font-medium">{t(setupCardOf(readiness).titleKey)}</p>
      <ShellLink href={`/o/${encodeURIComponent(address.orgSlug)}/settings/ai`} className={LINK}>{t('specs.agent.setup.openSettings')}</ShellLink>
    </div>
  )
}

/** Nobody had it read yet. */
function NotRead({ open, meeting, isMeeting, onDescribe, client, at, address }: MeetingPanelProps & { meeting: MeetingPoints }) {
  const { t } = useTranslation()
  const who = useWhoCan()
  const { store, state, isAsked } = open
  const why = meeting.notReadable
  // nobody asked, and it is no meeting for sure: one quiet button
  if (!isAsked && !isMeeting) {
    if (why !== null) return null
    return (
      <section aria-label={t('specs.knowledge.meeting.title')} className="border-b border-border px-3 py-2" data-meeting="quiet">
        <SecondaryButton onClick={open.ask} data-meeting-ask="">{t('specs.knowledge.meeting.find')}</SecondaryButton>
      </section>
    )
  }
  return (
    <Frame busy={state.busy === 'read'}>
      <p data-meeting-none={why ?? 'ready'}>{who(why === null ? 'specs.knowledge.meeting.intro' : NOT_READABLE[why])}</p>
      {why === 'no_text' && onDescribe && <SecondaryButton onClick={onDescribe} className="self-start">{t('specs.knowledge.page.describe')}</SecondaryButton>}
      {why === null && (
        <>
          <PrimaryButton onClick={() => void store.read(false)} disabled={state.busy !== null} className="self-start" data-meeting-find-decisions="">{t(state.busy === 'read' ? 'specs.knowledge.meeting.starting' : 'specs.knowledge.meeting.find')}</PrimaryButton>
          <p className={QUIET}>{t('specs.knowledge.meeting.introThen')}{meeting.price && <> <span data-meeting-price="">{t(priceWords(meeting.price).key, priceWords(meeting.price).values)}</span></>}</p>
          {/* NXT-1: what follows elsewhere does not need what was decided first */}
          {isMeeting && state.busy === null && <WhatFollows client={client} at={{ orgId: at.orgId, projectId: at.projectId, ...address }} of={{ from: 'meeting', fileId: at.fileId }} />}
        </>
      )}
      <Problem problem={state.problem} client={client} at={at} address={address} />
    </Frame>
  )
}

type FoundProps = MeetingPanelProps & { meeting: MeetingPoints; reading: MeetingReading }

function Found(props: FoundProps) {
  const { t } = useTranslation()
  const who = useWhoCan()
  const { open, meeting, reading, at, address, client, fileName, hasRecording } = props
  const { store, state } = open
  const { points, mayTake } = meeting
  const me = sessionStore.snapshot().session?.user.id ?? ''
  const decisions = decisionsIn(points)
  const todos = todosIn(points)
  const talked = talkedAbout(points)
  const mayKeep = useFlag('specs.open_points', at.orgId) && mayTake
  // SOU-4: each decision comes with everything it needs
  const isDeep = points.some((p) => p.cases !== null)
  const chosen = isDeep ? toTakeOver(points) : toSuggest(points)
  const counts = isDeep ? pageCounts(meeting, address) : []
  const isBusy = state.busy !== null
  const [isMoving, setMoving] = useState(false)
  const [moved, setMoved] = useState<MeetingPoint | null>(null)
  const list = useRef<HTMLDivElement>(null)
  const said = useRef<HTMLParagraphElement>(null)

  // a line of the text was pressed: its card comes into view with the focus
  const { card } = open
  useEffect(() => {
    if (!card) return
    focusSoon(() => {
      const one = list.current?.querySelector<HTMLElement>(`[data-meeting-card="${CSS.escape(card.id)}"], [data-meeting-question="${CSS.escape(card.id)}"]`)
      one?.scrollIntoView({ block: 'nearest' })
      return one ?? null
    })
  }, [card])

  const suggest = async (ids: readonly string[]) => {
    if (await store.suggest(ids)) {
      setMoving(false)
      focusSoon(() => said.current, { preventScroll: true })
    }
  }
  const taken = points.flatMap((p) => [p, ...p.criteria]).filter((p) => state.taken.includes(p.id))
  const others = chosen.filter((p) => !p.maySuggest).length
  const canPress = mayTake && decisions.some((p) => (isDeep ? canTakeOver(p) || p.criteria.some(canTakeCriterion) : canTake(p)))
  const canChoose = mayTake && decisions.some(canMove)
  const problem$ = <Problem problem={moved ? null : state.problem} client={client} at={at} address={address} />
  // beside a question, a tick or a decision's own button what went wrong is said where it is in sight: with the buttons
  const hasProblemHere = isDeep && (canPress || canChoose)
  const card$ = (point: MeetingPoint) => (
    <MeetingCard
      key={point.id}
      point={point}
      at={address}
      me={me}
      mayTake={mayTake}
      isBusy={isBusy}
      isMoving={isMoving}
      hasRecording={hasRecording}
      onTick={(ticked) => void store.tick(point.id, ticked)}
      onMove={() => {
        store.clearProblem()
        setMoved(point)
      }}
      onShow={open.show}
    >
      {point.cases !== null && (
        <MeetingNeeds
          point={point}
          at={address}
          me={me}
          mayTake={mayTake}
          isBusy={isBusy}
          answering={typeof state.busy === 'object' && state.busy !== null && 'question' in state.busy ? state.busy.question : null}
          hasRecording={hasRecording}
          onTick={(id, ticked) => void store.tick(id, ticked)}
          onShow={open.show}
          onAnswer={(question, body) => store.answer(question, body)}
          onTakeOver={() => void suggest([point.id])}
        />
      )}
    </MeetingCard>
  )
  return (
    <Frame busy={isBusy} reading={reading.state}>
      <div ref={list} className="flex min-w-0 flex-col gap-3">
        <Progress {...props} />
        {points.length > 0 && (
          <p data-meeting-count="">
            <strong className="font-semibold">{countWords(t, decisions.length, todos.length)}</strong>{decisions.some((p) => p.state !== 'done') && <> {t('specs.knowledge.meeting.places', { count: decisions.length })}</>}
          </p>
        )}
        {points.length === 0 && reading.state === 'done' && <p data-meeting-nothing="">{t('specs.knowledge.meeting.nothing')}</p>}
        {isDeep && <Cases {...props} />}
        <p ref={said} role="status" tabIndex={-1} className="font-medium outline-none empty:hidden" data-meeting-taken="">{takenWords(t, taken)}</p>
        {decisions.length > 0 && (
          <div className="flex min-w-0 flex-col gap-3">
            <ul aria-label={t('specs.knowledge.meeting.decisions')} className="flex min-w-0 flex-col gap-2.5">{decisions.map(card$)}</ul>
            {meeting.isRestricted && canPress && <p className={QUIET} data-meeting-restricted="">{t('specs.knowledge.meeting.restricted')}</p>}
            {!mayTake && <p className={QUIET} data-meeting-read-only="">{who('specs.knowledge.meeting.readOnly')}</p>}
            {isDeep && meeting.mayAsk && <AskPeople {...props} />}
            {counts.length > 0 && <WhereItGoes counts={counts} isNumber={mayTake && changesNumber(points)} />}
            {canPress && others > 0 && others < chosen.length && <p className={QUIET} data-meeting-others={others}>{t('specs.knowledge.meeting.others', { count: others })}</p>}
            {(canPress || canChoose) && (
              // in sight however many cards there are, unless the window is so low that they would cover the cards
              <div className="meeting-buttons -mx-3 -mb-1 flex min-w-0 flex-wrap gap-1.5 bg-[var(--surface-raised)] px-3 py-2 [@media(min-height:480px)]:sticky [@media(min-height:480px)]:bottom-0" data-meeting-buttons="">
                {hasProblemHere && <div className="w-full min-w-0">{problem$}</div>}
                {canPress && (
                  <PrimaryButton onClick={() => void suggest(chosen.map((p) => p.id))} className="h-9 !px-2.5 text-label-sm" disabled={isBusy || chosen.length === 0} data-meeting-suggest={chosen.length}>
                    {isDeep ? takeOverWords(t, { isBusy: state.busy === 'suggest', far: state.far ?? null, chosen: chosen.length, others, pages: counts.filter((c) => c.takes > 0).length, isAll: isEverything(points) }) : t(state.busy === 'suggest' ? 'specs.knowledge.meeting.suggesting' : chosen.length === 0 ? 'specs.knowledge.meeting.suggestNone' : others === chosen.length ? 'specs.knowledge.meeting.ask' : 'specs.knowledge.meeting.suggest', { count: chosen.length })}
                  </PrimaryButton>
                )}
                {canChoose && <SecondaryButton onClick={() => setMoving((is) => !is)} className="h-9 !px-2.5 text-label-sm" aria-pressed={isMoving} disabled={isBusy} data-meeting-elsewhere="">{t('specs.knowledge.meeting.move.open', { count: decisions.length })}</SecondaryButton>}
              </div>
            )}
          </div>
        )}
        {!hasProblemHere && problem$}
        {decisions.length > 0 && <p className={QUIET}>{t(decisions.some((p) => p.second !== null) ? 'specs.knowledge.meeting.keepsMinute' : 'specs.knowledge.meeting.keepsWords')}</p>}

        {todos.length > 0 && (
          <section aria-label={t('specs.knowledge.meeting.todos')} className="flex min-w-0 flex-col gap-2" data-meeting-todos="">
            <h3 className="font-semibold">{t('specs.knowledge.meeting.todos')}</h3>
            <ul className="flex min-w-0 flex-col gap-2.5">{todos.map((point) => <Todo key={point.id} point={point} me={me} address={address} mayTake={mayTake} isBusy={isBusy} hasRecording={hasRecording} onMake={() => void suggest([point.id])} onShow={open.show} />)}</ul>
          </section>
        )}
        {talked.length > 0 && (
          <section aria-label={t('specs.knowledge.meeting.talked')} className="flex min-w-0 flex-col gap-2" data-meeting-talked="">
            <h3 className="font-semibold">{t('specs.knowledge.meeting.talked')}</h3>
            {meeting.isRestricted && mayKeep && <p className={QUIET} data-meeting-open-restricted="">{t('specs.knowledge.meeting.restrictedOpen')}</p>}
            <ul className="flex min-w-0 flex-col gap-2">
              {talked.map((point) => <TalkedAbout key={point.id} point={point} at={at} address={address} client={client} file={meeting.isRestricted ? null : fileName} mayKeep={mayKeep} hasRecording={hasRecording} onShow={open.show} />)}
            </ul>
          </section>
        )}
        {points.length > 0 && reading.state === 'done' && !reading.isOld && <WhatFollows client={client} at={{ orgId: at.orgId, projectId: at.projectId, ...address }} of={{ from: 'meeting', fileId: at.fileId }} />}
        {reading.leftOut > 0 && <p className={QUIET} data-meeting-left-out={reading.leftOut}>{t('specs.knowledge.meeting.leftOut', { count: reading.leftOut })}</p>}
        {reading.isCut && <p className={QUIET} data-meeting-cut="">{t('specs.knowledge.meeting.cut')}</p>}
        {reading.state !== 'reading' && !reading.isOld && meeting.notReadable === null && (
          <SecondaryButton onClick={() => void store.read(true)} disabled={isBusy} className="self-start" data-meeting-again="">{t('specs.knowledge.meeting.again')}</SecondaryButton>
        )}
      </div>
      {moved && (
        <Suspense fallback={null}>
          <MeetingPlaceDialog
            point={moved}
            at={at}
            client={client}
            isBusy={isBusy}
            problem={state.problem}
            onPlace={(place) => void store.place(moved.id, place).then((isDone) => isDone && setMoved(null))}
            onClose={() => {
              store.clearProblem()
              setMoved(null)
            }}
          />
        </Suspense>
      )}
    </Frame>
  )
}

/** SOU-4: how far an agent is with the cases of the decisions, why it stopped, and the way to go on. */
function Cases({ open: { store, state }, meeting, client, at, address }: FoundProps) {
  const { t } = useTranslation()
  const { looking, none, stopped, problem: why } = casesSoFar(meeting.points)
  const mayFind = meeting.notReadable === null && meeting.reading?.state === 'done' && !meeting.reading.isOld
  if (looking > 0) {
    return (
      <div className="flex min-w-0 flex-col items-start gap-1" data-meeting-cases="looking">
        <LoadingStatus data-answer-waits={undefined}>{t('specs.knowledge.meeting.needs.looking', { count: looking })}</LoadingStatus>
        <p className={QUIET}>{t('specs.knowledge.meeting.needs.takeAlready')}</p>
      </div>
    )
  }
  if (none + stopped === 0 || !mayFind) return null
  const wording = wordingOfSpace(sessionStore.snapshot().session?.memberships, at.orgId)
  const problem: MeetingProblem | null = why ? { ...jobProblem(why), isSetup: why.code === 'agent_not_ready' } : null
  return (
    <div role="status" className="flex min-w-0 flex-col items-start gap-2 rounded-lg border border-info/50 px-3 py-2.5" data-meeting-cases={stopped > 0 ? 'stopped' : 'none'}>
      <p className="font-medium">{t(stopped > 0 ? 'specs.knowledge.meeting.needs.stopped' : 'specs.knowledge.meeting.needs.none', { count: none + stopped })}</p>
      {problem && !problem.isSetup && <p className="wrap-anywhere">{t(problem.key, { ...problem.values, ...wording })}</p>}
      {problem?.isSetup && <NoConnection client={client} at={at} address={address}><p className="wrap-anywhere">{t(problem.key, { ...problem.values, ...wording })}</p></NoConnection>}
      <SecondaryButton onClick={() => void store.findCases()} disabled={state.busy !== null} data-meeting-find-cases="">{t(state.busy === 'cases' ? 'specs.knowledge.meeting.starting' : stopped > 0 ? 'specs.knowledge.meeting.needs.tryAgain' : 'specs.knowledge.meeting.needs.find')}</SecondaryButton>
    </div>
  )
}

/** What nobody said can go to the people who were there, as a draft of questions that somebody looks at and sends. */
function AskPeople({ open: { store, state }, meeting, address }: FoundProps) {
  const { t } = useTranslation()
  const openOnes = questionsIn(meeting.points, 'open')
  const sent = questionsIn(meeting.points, 'sent').flatMap((q) => q.setId ?? [])
  const link = useRef<HTMLDivElement>(null)
  const ask = async () => {
    if (await store.askPeople(openOnes.map((q) => q.id))) focusSoon(() => link.current, { preventScroll: true })
  }
  if (openOnes.length === 0 && sent.length === 0) return null
  return (
    <div ref={link} tabIndex={-1} className="flex min-w-0 flex-col items-start gap-1 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-accent" data-meeting-ask-people="">
      {[...new Set(sent)].map((id) => <p key={id}><span id={`meeting-sent-${id}`}>{t('specs.knowledge.meeting.needs.sentAll', { count: sent.filter((s) => s === id).length })}</span> <ShellLink aria-describedby={`meeting-sent-${id}`} href={questionSetPath(address.orgSlug, address.projectKey, id)} className={LINK} data-meeting-question-set="">{t('specs.knowledge.meeting.needs.openSet')}</ShellLink></p>)}
      {openOnes.length > 0 && (
        <>
          <SecondaryButton onClick={() => void ask()} disabled={state.busy !== null} data-meeting-ask-them={openOnes.length}>{t(state.busy === 'ask' ? 'specs.knowledge.meeting.needs.asking' : 'specs.knowledge.meeting.needs.askPeople', { count: openOnes.length })}</SecondaryButton>
          <p className={QUIET}>{t('specs.knowledge.meeting.needs.askPeopleThen')}</p>
        </>
      )}
    </div>
  )
}

/** Before anything is taken over: how many statements each page has now, and how many afterwards. */
function WhereItGoes({ counts, isNumber }: { counts: readonly PageCount[]; isNumber: boolean }) {
  const { t } = useTranslation()
  return (
    <section aria-label={t('specs.knowledge.meeting.needs.where')} className="flex min-w-0 flex-col gap-1 rounded-xl border border-border px-3 py-2.5" data-meeting-where={counts.length}>
      <h3 className="font-semibold">{t('specs.knowledge.meeting.needs.where')}</h3>
      <ul className="flex min-w-0 flex-col">
        {counts.map((c) => (
          <li key={c.key} className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 border-t border-border py-1.5 first:border-t-0" data-meeting-page-count={`${c.now ?? 'new'}/${c.after}`}>
            {c.href === null ? <span className="min-w-0 wrap-anywhere" dir="auto">{c.title}</span> : <ShellLink href={c.href} className={`min-w-0 wrap-anywhere ${LINK}`}><span dir="auto">{c.title}</span></ShellLink>}
            <span className={QUIET}>{countOfPage(t, c)}</span>
            {c.waits > 0 && <span className={`basis-full ${QUIET}`} data-meeting-waits={c.waits}>{t('specs.knowledge.meeting.needs.waits', { count: c.waits })}</span>}
          </li>
        ))}
      </ul>
      {isNumber && <p className={QUIET} data-meeting-number="">{t('specs.knowledge.meeting.needs.number')}</p>}
    </section>
  )
}

/** How far the reading is, why it stopped, and that the file has a newer text. */
function Progress({ open, meeting, reading, client, at, address }: FoundProps) {
  const { t } = useTranslation()
  const wording = wordingOfSpace(sessionStore.snapshot().session?.memberships, at.orgId)
  const { store, state } = open
  const mayRead = meeting.notReadable === null
  const isBusy = state.busy !== null
  const far = reading.untilSecond !== null && reading.ofSecond !== null ? t('specs.knowledge.meeting.farTime', { until: clockOf(reading.untilSecond), of: clockOf(reading.ofSecond) }) : t('specs.knowledge.meeting.farParts', { read: reading.partsRead, parts: reading.parts })
  const waits = useJobInLine({ client, projectId: at.projectId, jobId: reading.state === 'reading' && mayRead ? reading.jobId : null, onChanged: () => void store.load() })
  if (reading.state === 'reading') {
    return (
      <div className="flex min-w-0 flex-col items-start gap-2" data-meeting-progress={`${reading.partsRead}/${reading.parts}`}>
        {waits.card}
        {waits.live}
        {!waits.card && <LoadingStatus data-answer-waits={undefined}>{t(reading.parts > 1 ? 'specs.knowledge.meeting.readingPart' : 'specs.knowledge.meeting.reading', { part: reading.partsRead + 1, parts: reading.parts })}</LoadingStatus>}
        <p className={QUIET}>{t(meeting.points.length > 0 ? 'specs.knowledge.meeting.soFar' : 'specs.knowledge.meeting.mayLeave')}</p>
        {reading.jobId !== null && mayRead && !waits.card && <SecondaryButton onClick={() => void store.stop(reading.jobId!)} disabled={isBusy} data-meeting-stop="">{t('specs.knowledge.meeting.stop')}</SecondaryButton>}
      </div>
    )
  }
  const problem: MeetingProblem | null = reading.state === 'stopped' && reading.problem ? { ...jobProblem(reading.problem), isSetup: reading.problem.code === 'agent_not_ready' } : null
  return (
    <>
      {reading.state === 'stopped' && (
        <div role="status" className="flex min-w-0 flex-col items-start gap-2 rounded-lg border border-info/50 px-3 py-2.5" data-meeting-stopped={reading.problem?.code ?? ''}>
          <p className="font-medium">{reading.partsRead === 0 ? t('specs.knowledge.meeting.stoppedAtFirst') : t('specs.knowledge.meeting.stoppedAt', { far })}</p>
          {problem && !problem.isSetup && <p className="wrap-anywhere">{t(problem.key, { ...problem.values, ...wording })}</p>}
          {reading.problem && <JobTrouble projectId={at.projectId} errorCode={reading.problem.code} at={reading.startedAt} />}
          {problem?.isSetup && <NoConnection client={client} at={at} address={address}><p className="wrap-anywhere">{t(problem.key, { ...problem.values, ...wording })}</p></NoConnection>}
          {mayRead && !reading.isOld && <PrimaryButton onClick={() => void store.read(false)} disabled={isBusy} data-meeting-go-on="">{t(state.busy === 'read' ? 'specs.knowledge.meeting.starting' : reading.partsRead === 0 ? 'specs.knowledge.meeting.tryAgain' : 'specs.knowledge.meeting.goOn')}</PrimaryButton>}
        </div>
      )}
      {reading.isOld && (
        <div role="status" className="flex min-w-0 flex-col items-start gap-2 rounded-lg border border-border px-3 py-2.5" data-meeting-old="">
          <p>{t('specs.knowledge.meeting.old')}</p>
          {mayRead && <SecondaryButton onClick={() => void store.read(true)} disabled={isBusy} data-meeting-again="">{t('specs.knowledge.meeting.again')}</SecondaryButton>}
        </div>
      )}
    </>
  )
}

interface TodoProps {
  point: MeetingPoint
  me: string
  address: PageAddress
  mayTake: boolean
  isBusy: boolean
  hasRecording: boolean
  onMake(): void
  onShow(second: number): void
}

/** Something that somebody has to do: a work item, when a person says so. */
function Todo({ point, me, address, mayTake, isBusy, hasRecording, onMake, onShow }: TodoProps) {
  const { t } = useTranslation()
  const id = useId()
  const outcome = outcomeWords(t, point, me)
  const href = resultHref(address, point)
  return (
    <li className="flex min-w-0 flex-col gap-1 rounded-xl border border-border px-3 py-2.5 outline-none" tabIndex={-1} data-meeting-card={point.id} data-meeting-kind="todo" data-meeting-state={point.state}>
      <div className="flex min-w-0 items-start gap-2">
        <p id={`${id}-short`} className="min-w-0 flex-1 wrap-anywhere" dir="auto">{point.short}{point.who !== null && <span className="text-foreground/70"> ({point.who})</span>}</p>
        {point.second !== null && <MinuteButton second={point.second} hasRecording={hasRecording} onShow={onShow} />}
      </div>
      {outcome !== null && <p className="text-label-sm wrap-anywhere" data-meeting-outcome="">{outcome} {href !== null && <ShellLink href={href} aria-describedby={`${id}-short`} className={LINK} data-meeting-result={point.result!.type}>{t('specs.knowledge.meeting.openItem')}</ShellLink>}</p>}
      {point.problem !== null && point.state !== 'done' && <p className="text-label-sm text-destructive" data-meeting-why="">{t('specs.knowledge.meeting.problem.failed')}</p>}
      <details className="text-label-sm">
        <summary aria-describedby={`${id}-short`} className="min-h-6 w-fit cursor-pointer rounded-sm py-0.5 text-foreground/70 outline-none focus-visible:ring-2 focus-visible:ring-accent">{t('specs.knowledge.meeting.words')}</summary>
        <div className="flex min-w-0 flex-col gap-2 pb-1 pt-1"><Said point={point} />{point.text !== '' && <p className="wrap-anywhere" dir="auto">{point.text}</p>}</div>
      </details>
      {mayTake && canTake(point) && <SecondaryButton onClick={onMake} disabled={isBusy} aria-label={t('specs.knowledge.meeting.makeItemOf', { what: point.short })} className="self-start" data-meeting-make-item="">{t('specs.knowledge.meeting.makeItem')}</SecondaryButton>}
    </li>
  )
}

type T = ReturnType<typeof useTranslation>['t']

/** "4 decisions, 1 thing to do." */
export function countWords(t: T, decisions: number, todos: number): string {
  const said = [...(decisions > 0 || todos === 0 ? [t('specs.knowledge.meeting.count.decisions', { count: decisions })] : []), ...(todos > 0 ? [t('specs.knowledge.meeting.count.todos', { count: todos })] : [])]
  return t(said.length === 2 ? 'specs.knowledge.meeting.count.both' : 'specs.knowledge.meeting.count.one', { all: said[0], decisions: said[0], todos: said[1] })
}

/** "10 criteria, 27 afterwards". */
export function countOfPage(t: T, { now, after, changed }: Pick<PageCount, 'now' | 'after' | 'changed'>): string {
  if (now === null) return t('specs.knowledge.meeting.needs.count.new', { count: after })
  const has = t('specs.knowledge.meeting.needs.count.now', { count: now })
  if (after !== now) return t('specs.knowledge.meeting.needs.count.after', { now: has, after })
  return changed === 0 ? has : t('specs.knowledge.meeting.needs.count.changed', { now: has, count: changed })
}

/** What the button for everything says. */
export function takeOverWords(t: T, { isBusy, far, chosen, others, pages, isAll }: { isBusy: boolean; far: { done: number; of: number } | null; chosen: number; others: number; pages: number; isAll: boolean }): string {
  if (isBusy) return far ? t('specs.knowledge.meeting.needs.takingFar', far) : t('specs.knowledge.meeting.needs.taking')
  if (chosen === 0) return t('specs.knowledge.meeting.needs.takeNone')
  if (others === chosen) return t('specs.knowledge.meeting.ask', { count: chosen })
  return t(isAll ? 'specs.knowledge.meeting.needs.takeAll' : 'specs.knowledge.meeting.needs.takeTicked', { count: Math.max(1, pages) })
}

/** What the last press did, in one sentence for each kind of it. */
export function takenWords(t: T, points: ReadonlyArray<Pick<MeetingPoint, 'state' | 'result' | 'problem'>>): string {
  const done = points.filter((p) => p.state === 'done')
  const items = done.filter((p) => p.result?.type === 'work_item').length
  const asked = points.filter((p) => p.state === 'asked').length
  const failed = points.filter((p) => p.problem !== null && p.state !== 'done').length
  return [
    ...(done.length > items ? [t('specs.knowledge.meeting.taken.done', { count: done.length - items })] : []),
    ...(items > 0 ? [t('specs.knowledge.meeting.taken.item')] : []),
    ...(asked > 0 ? [t('specs.knowledge.meeting.taken.asked', { count: asked })] : []),
    ...(failed > 0 ? [t('specs.knowledge.meeting.taken.failed', { count: failed })] : []),
  ].join(' ')
}
