/**
 * RUL-5, `/o/:orgSlug/specs/:projectKey/checks/interviews/:interviewId`: the questions to one person, for who asks them.
 *
 * - Before they are sent, the editor changes them (DraftQuestions.tsx).
 * - Then the page follows the answers: what was said, what became of each sentence, and what does not go on by itself: a
 *   question somebody else may know, a sentence without a place, answers that no agent could read.
 * - The interview can be stopped at any time and goes on where it was.
 * - Once the project's system was switched off, all of it is only read.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ExpertInterview, ExpertStatement, PlaceExpertStatementBody, RuleCheckAreas, SpecProjectDetail } from '@nexgile/platform-client'
import { formatDate, formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useLoaded, type Loaded } from '../../settings/components/use-loaded'
import { useFlag } from '../../shell/flags'
import NotFoundPage from '../../shell/NotFoundPage'
import { useShownAs } from '../../shell/was-here'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { JobTrouble } from '../agent/JobTrouble'
import { documentsApart } from '../by-name'
import { WarningNotRead } from '../components/choices'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { EditorsOnlyPage } from '../components/ClosedToRole'
import { ProjectFrame } from '../components/ProjectFrame'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { useProjectEventsOf } from '../design-docs/links-store'
import { sendUnlessSo } from '../hooks/already-so'
import { HeldVersion } from '../hooks/held-version'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useUnsaved } from '../hooks/useUnsaved'
import { WithProject } from '../pages/WithProject'
import { featurePath, openPointPath, ruleCheckProgressPath } from '../paths'
import { projectAllows, readsRecords } from '../permissions'
import { PEOPLE_SELECT } from '../rule-checks/people-parts'
import { useAreas } from '../rule-checks/useAreas'
import type { SpecsProblem } from '../specs-errors'
import { DraftQuestions } from './DraftQuestions'
import { bodyOf, draftOf, draftProblem, failureKey, interviewProblem, mayPass, needsPlace, PROBLEM_WORDS, questionWords, sameDraft, STATE_WORDS, stoppedWords, type DraftQuestion } from './model'
import { PersonField } from './PersonField'

type Question = ExpertInterview['questions'][number]
interface Place {
  orgSlug: string
  projectKey: string
}

const AT_WORK_MS = 5_000

export interface InterviewActions {
  /** The project can only be read: nothing is passed on, placed or read again. */
  readOnly?: boolean
  busy: boolean
  areas: Loaded<RuleCheckAreas>
  onPass(question: Question, personId: string): void
  onPlace(statement: ExpertStatement, body: PlaceExpertStatementBody): void
  onRead(): void
}

const OUTCOMES = {
  pending: 'specs.expertInterviews.outcome.pending',
  accepted: 'specs.expertInterviews.outcome.accepted',
  rejected: 'specs.expertInterviews.outcome.rejected',
  outdated: 'specs.expertInterviews.outcome.outdated',
  withdrawn: 'specs.expertInterviews.outcome.outdated',
} as const

const WHAT: Readonly<Record<ExpertStatement['what'], string>> = {
  new: 'specs.expertInterviews.what.new',
  change: 'specs.expertInterviews.what.change',
  same: 'specs.expertInterviews.what.same',
  reason: 'specs.expertInterviews.what.reason',
}

function StatementRow({ statement, place, actions }: { statement: ExpertStatement; place: Place; actions: InterviewActions }) {
  const { t } = useTranslation()
  const id = useId()
  const [feature, setFeature] = useState('')
  const { outcome, state, what } = statement
  const { busy, areas } = actions
  const words =
    state === 'proposed'
      ? t('specs.expertInterviews.outcome.proposed')
      : state === 'refused'
        ? t('specs.expertInterviews.outcome.wrong')
        : outcome?.kind === 'suggestion'
          ? t(OUTCOMES[outcome.status])
          : outcome?.kind === 'waiting'
            ? t(PROBLEM_WORDS[outcome.problem])
            : outcome?.kind === 'written'
              ? t(what === 'reason' ? 'specs.expertInterviews.outcome.reason' : 'specs.expertInterviews.outcome.confirmed')
              : outcome?.kind === 'counted'
                ? t('specs.expertInterviews.outcome.counted')
                : null
  return (
    <li className="flex min-w-0 flex-col gap-1.5 border-s-2 border-border ps-3" data-statement={statement.id} data-statement-state={state} data-statement-outcome={outcome?.kind === 'suggestion' ? outcome.status : outcome?.kind === 'waiting' ? outcome.problem : (outcome?.kind ?? '')}>
      <p className="min-w-0 wrap-anywhere"><span className="text-foreground/70">{t(WHAT[what])}</span> <span id={`${id}-said`} className="font-medium" dir="auto">{statement.text}</span></p>
      {statement.rule && (what === 'change' || what === 'reason') && <p className="min-w-0 text-foreground/70 wrap-anywhere">{t(what === 'change' ? 'specs.expertInterviews.statement.instead' : 'specs.expertInterviews.statement.of')} <span dir="auto">{statement.rule.text}</span></p>}
      <p className="flex min-w-0 flex-wrap gap-x-3 gap-y-2">
        {words && <span className="min-w-0 wrap-anywhere">{words}</span>}
        {outcome?.kind === 'counted' && <ShellLink href={ruleCheckProgressPath(place.orgSlug, place.projectKey)} className="underline underline-offset-2" data-statement-progress="">{t('specs.ruleChecks.overview.title')}</ShellLink>}
        {outcome?.kind === 'point' && <ShellLink href={openPointPath(place.orgSlug, place.projectKey, outcome.number)} className="underline underline-offset-2" aria-describedby={`${id}-said`} data-statement-point={outcome.number}>{t('specs.expertInterviews.outcome.point')}</ShellLink>}
        {statement.feature && <ShellLink href={featurePath(place.orgSlug, place.projectKey, statement.feature.name)} className="min-w-0 underline underline-offset-2 wrap-anywhere"><span dir="auto">{statement.feature.title}</span></ShellLink>}
      </p>
      {!actions.readOnly && needsPlace(statement) && (
        <div role="group" aria-labelledby={`${id}-said`} className="flex min-w-0 flex-wrap items-end gap-2">
          {what === 'new' && (
            <label className="flex min-w-0 flex-1 basis-56 flex-col gap-1">
              <span className="font-medium">{t('specs.expertInterviews.place.feature')}</span>
              <select className={PEOPLE_SELECT} value={feature} disabled={busy || areas.status !== 'ready'} onChange={(event) => setFeature(event.target.value)} data-place-feature="">
                <option value="">{t(statement.feature ? 'specs.expertInterviews.place.same' : 'specs.expertInterviews.place.choose')}</option>
                {areas.status === 'ready' && Array.from(documentsApart(areas.data.areas.map((a) => a.feature)), ([key, title]) => key !== statement.feature?.id && <option key={key} value={key}>{title}</option>)}
              </select>
            </label>
          )}
          <SecondaryButton className="min-h-9" disabled={busy || (feature === '' && !statement.feature)} onClick={() => actions.onPlace(statement, feature ? { documentId: feature } : {})} data-place-again="">{t(feature || !statement.feature ? 'specs.expertInterviews.place.put' : 'specs.expertInterviews.place.again')}</SecondaryButton>
          <SecondaryButton className="min-h-9" disabled={busy} onClick={() => actions.onPlace(statement, { leave: true })} data-place-leave="">{t('specs.expertInterviews.place.leave')}</SecondaryButton>
        </div>
      )}
    </li>
  )
}

function PassOn({ question, but, actions }: { question: Question; but: string | null; actions: InterviewActions }) {
  const { t } = useTranslation()
  const named = question.who?.person?.id ?? ''
  const { areas, busy } = actions
  const people = areas.status === 'ready' ? areas.data.people.filter((p) => p.id !== but) : []
  const [chosen, setChosen] = useState('')
  const personId = chosen || (people.some((p) => p.id === named) ? named : '')
  if (areas.status === 'loading') return <div data-answer-waits="" />
  if (areas.status !== 'ready') return null
  return (
    <div className="flex min-w-0 flex-wrap items-end gap-2" data-pass-question={question.id}>
      <div className="min-w-0 flex-1 basis-56"><PersonField label={t('specs.expertInterviews.pass.who')} people={people} value={personId} busy={busy} onChange={setChosen} /></div>
      <SecondaryButton className="min-h-9" disabled={busy || personId === ''} onClick={() => actions.onPass(question, personId)} data-pass-submit="">{t('specs.expertInterviews.pass.submit')}</SecondaryButton>
    </div>
  )
}

/** The questions with what was said, and what was made of it (component tests render it without requests). */
export function SentQuestions({ interview, place, actions }: { interview: ExpertInterview; place: Place; actions: InterviewActions }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const statements = Map.groupBy(interview.statements, (s) => s.questionId)
  return (
    <ol role="list" className={`${SPECS_PANEL} divide-y divide-border text-label-sm`} aria-label={t('specs.expertInterviews.page.questions')}>
      {interview.questions.map((q) => (
        <li key={q.id} className="flex min-w-0 flex-col gap-2 p-4" data-interview-question={q.id} data-interview-question-state={q.state}>
          <div className="flex min-w-0 flex-col gap-1">
            {q.follows && <p className="text-foreground/70">{t('specs.expertInterviews.page.further')}</p>}
            <h3 className="min-w-0 text-label font-semibold wrap-anywhere" dir="auto">{questionWords(q, t)}</h3>
            {q.context && <p className="min-w-0 text-foreground/70 wrap-anywhere" dir="auto">{q.context}</p>}
          </div>
          {q.answer && (
            <div className="flex min-w-0 flex-col gap-0.5" data-interview-answer="">
              {q.answer.option && <p className="min-w-0 wrap-anywhere" dir="auto">{q.answer.option}</p>}
              {q.answer.text && <p className="min-w-0 whitespace-pre-line wrap-anywhere" dir="auto">{q.answer.text}</p>}
              <p className="text-foreground/70">{formatDate(q.answer.at, { locale })}</p>
            </div>
          )}
          {q.state === 'waiting' && interview.sentAt && <p className="text-foreground/70">{t('specs.expertInterviews.page.waits')}</p>}
          {q.state === 'unknown' && !(q.passedTo && q.who === null) && <p className="min-w-0 wrap-anywhere" data-interview-unknown="">{q.who ? t('specs.expertInterviews.unknown.knows', { who: q.who.person?.name ?? q.who.words }) : t('specs.expertInterviews.unknown.said')}</p>}
          {q.passedTo && <p className="min-w-0 wrap-anywhere" data-interview-passed={q.passedTo.id}>{t('specs.expertInterviews.pass.passed', { name: q.passedTo.name ?? t('specs.members.unnamed') })}</p>}
          {!actions.readOnly && mayPass(interview, q) && <PassOn question={q} but={interview.expert?.id ?? null} actions={actions} />}
          {(statements.get(q.id) ?? []).length > 0 && (
            <ul role="list" className="flex min-w-0 flex-col gap-3 pt-1">
              {statements.get(q.id)!.map((s) => <StatementRow key={s.id} statement={s} place={place} actions={actions} />)}
            </ul>
          )}
        </li>
      ))}
    </ol>
  )
}

/** Where the interview stands, in one or two sentences. */
export function InterviewState({ projectId, interview, readOnly = false }: { projectId: string; interview: ExpertInterview; readOnly?: boolean }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const { state, gaps, questions, leftOut, unread, error, reading } = interview
  const name = interview.expert?.name ?? t('specs.expertInterviews.somebody')
  const waiting = questions.filter((q) => q.state === 'waiting').length
  const toRead = interview.statements.filter((s) => s.state === 'proposed').length
  const n = (value: number) => formatNumber(value, { locale })
  return (
    <div className="flex min-w-0 flex-col gap-1 text-label-sm" role="status" data-interview-page-state={state}>
      <p className="font-medium">{t(STATE_WORDS[state])}{interview.sentAt && <span className="font-normal text-foreground/70"> · {t('specs.expertInterviews.page.sentOn', { date: formatDate(interview.sentAt, { locale }) })}</span>}</p>
      {state === 'preparing' && <p className="text-foreground/70">{t('specs.expertInterviews.page.preparing')}</p>}
      {state === 'failed' && <p className="min-w-0 wrap-anywhere" data-interview-failed="">{t(failureKey(error))}</p>}
      {!readOnly && state === 'draft' && <p className="text-foreground/70">{t('specs.expertInterviews.page.draft', { name })}</p>}
      {gaps.found > 0 && (state === 'draft' || state === 'sent') && <p className="text-foreground/70" data-interview-gaps={gaps.found}>{t('specs.expertInterviews.page.gaps', { count: gaps.found, found: n(gaps.found), answered: n(gaps.answered) })}</p>}
      {!readOnly && state === 'sent' && waiting > 0 && <p>{t('specs.expertInterviews.page.waiting', { count: waiting, name })}</p>}
      {!readOnly && state === 'sent' && toRead > 0 && <p>{t('specs.expertInterviews.page.toRead', { count: toRead, name })}</p>}
      {reading && <p className="text-foreground/70">{t('specs.expertInterviews.page.reading')}</p>}
      {leftOut > 0 && <p className="text-foreground/70" data-interview-left-out={leftOut}>{t('specs.expertInterviews.page.leftOut', { count: leftOut })}</p>}
      {!readOnly && state === 'sent' && !interview.expertActive && <p data-interview-gone="">{t('specs.expertInterviews.list.gone')}</p>}
      {state === 'sent' && unread > 0 && !reading && error && <p className="min-w-0 wrap-anywhere" data-interview-unread={unread}>{t('specs.expertInterviews.page.unread', { count: unread })} {t(failureKey(error))}</p>}
      {!readOnly && (state === 'failed' || (state === 'sent' && unread > 0 && !reading && error)) && <JobTrouble projectId={projectId} errorCode={error} at={interview.updatedAt} />}
    </div>
  )
}

function Interview({ org, project, client, id }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; id: string }) {
  const { t } = useTranslation()
  const params = { orgId: org.orgId, projectId: project.id, interviewId: id }
  const place: Place = { orgSlug: org.slug, projectKey: project.key }
  const { state, reload, refresh, set } = useLoaded<ExpertInterview>(`expert-interview:${id}`, () => client.call('specs.expertInterviews.get', { params }))
  const mayWrite = projectAllows(project, 'document.edit')
  const areas = useAreas(client, org.orgId, project.id, mayWrite)
  const interview = state.status === 'ready' ? state.data : null
  const [draft, setDraft] = useState<readonly DraftQuestion[] | null>(null)
  const [expertId, setExpertId] = useState<string | null>(null)
  const [checked, setChecked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [said, setSaid] = useState('')
  const running = useRef(false)
  /** The questions somebody began to change are those of the version from then, whatever the page read since. */
  const version = useRef(new HeldVersion<string>())
  const updatedAt = interview && version.current.of(interview.updatedAt, draft !== null || expertId !== null)

  useProjectEventsOf(org.orgId, project.id, (event) => event.type === 'expert_interview.changed' || event.type === 'agent_job.changed', refresh)
  const atWork = interview !== null && (interview.state === 'preparing' || interview.reading)
  const again = useRef(refresh)
  again.current = refresh
  useEffect(() => {
    if (!atWork) return
    const timer = setInterval(() => again.current(), AT_WORK_MS)
    return () => clearInterval(timer)
  }, [atWork])

  const stored = interview ? draftOf(interview) : []
  const questions = draft ?? stored
  const expert = expertId ?? interview?.expert?.id ?? ''
  const changed = interview?.state === 'draft' && (!sameDraft(questions, stored) || expert !== (interview.expert?.id ?? ''))
  useUnsaved(changed)

  async function press(call: () => Promise<ExpertInterview>, words: string): Promise<void> {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    setSaid('')
    try {
      set(await call())
      setSaid(words)
    } catch (error) {
      const refused = interviewProblem(error)
      setProblem(refused)
      if (refused.key === 'specs.expertInterviews.errors.state') refresh()
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  const save = async (): Promise<ExpertInterview> => {
    const body = bodyOf(updatedAt!, expert, questions)
    const now = await sendUnlessSo(
      { expertId: expert },
      () => client.call('specs.expertInterviews.write', { params, body }),
      () => client.call('specs.expertInterviews.get', { params }),
      (read) => sameDraft(questions, draftOf(read)) && { expertId: read.expert },
    )
    // what is stored is what the form shows from here on
    set(now)
    setDraft(null)
    setExpertId(null)
    setChecked(false)
    return now
  }
  const to = (state: 'sent' | 'stopped') => client.call('specs.expertInterviews.state', { params, body: { to: state } })
  /** Saves what was changed first; nothing leaves the page with an empty question. */
  const send = (sending: boolean) => {
    if (questions.some((q) => draftProblem(q) !== null)) {
      setChecked(true)
      requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-draft-questions] [aria-invalid="true"]')?.focus())
      return
    }
    void press(async () => {
      const now = changed ? await save() : interview!
      return sending ? to('sent') : now
    }, t(sending ? 'specs.expertInterviews.page.wasSent' : 'specs.expertInterviews.page.saved'))
  }
  const actions: InterviewActions = {
    readOnly: !mayWrite,
    busy,
    areas: areas.state,
    onPass: (question, personId) => void press(() => client.call('specs.expertInterviews.pass', { params: { ...params, questionId: question.id }, body: { personId } }), t('specs.expertInterviews.pass.done')),
    onPlace: (statement, body) => void press(() => client.call('specs.expertInterviews.place', { params: { ...params, statementId: statement.id }, body }), t('specs.expertInterviews.place.done')),
    onRead: () => void press(() => client.call('specs.expertInterviews.read', { params }), t('specs.expertInterviews.page.reading')),
  }
  const name = interview?.expert ? (interview.expert.name ?? t('specs.members.unnamed')) : t('specs.ruleChecks.overview.deleted')
  const overview = ruleCheckProgressPath(org.slug, project.key)
  useShownAs(interview && t('specs.expertInterviews.page.title', { name }))
  if (state.status === 'error' && interviewProblem(state.error).gone) return <NotFoundPage />
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="features" title={interview ? t('specs.expertInterviews.page.title', { name }) : t('specs.expertInterviews.list.title')}>
      <div className="flex w-full max-w-4xl min-w-0 flex-col gap-5" data-interview-page={state.status}>
        <ShellLink href={overview} className="w-fit text-label-sm text-foreground/70 underline underline-offset-2 hover:text-accent">{t('specs.expertInterviews.page.back')}</ShellLink>
        {state.status === 'loading' && <SkeletonRows rows={5} label={t('specs.expertInterviews.loading')} />}
        {state.status === 'error' && <SpecsProblemNotice problem={interviewProblem(state.error)} onRetry={reload} />}
        {interview && (
          <>
            <InterviewState projectId={project.id} interview={interview} readOnly={!mayWrite} />
            {interview.features.length > 0 && <p className="min-w-0 text-label-sm wrap-anywhere">{t('specs.expertInterviews.card.about')} <span dir="auto">{interview.features.map((f) => f.title).join(', ')}</span></p>}
            {/* whom to ask, whom to pass a question on to, and the features that an answer can belong to */}
            {areas.state.status === 'error' && <WarningNotRead of="choices" error={areas.state.error} again={areas.reload} />}
            {mayWrite && interview.state === 'draft' && (
              <>
                {areas.state.status === 'ready' && <div className="max-w-sm min-w-0"><PersonField label={t('specs.expertInterviews.start.who')} people={areas.state.data.people} value={areas.state.data.people.some((p) => p.id === expert) ? expert : ''} busy={busy} onChange={setExpertId} /></div>}
                <DraftQuestions questions={questions} busy={busy} checked={checked} onChange={setDraft} />
              </>
            )}
            {(interview.state !== 'draft' || !mayWrite) && interview.questions.length > 0 && <SentQuestions interview={interview} place={place} actions={actions} />}
            <SpecsProblemNotice problem={problem} />
            <p role="status" data-press-result="" className="text-label-sm empty:sr-only" data-interview-said="">{said}</p>
            {mayWrite && <div className="flex min-w-0 flex-wrap gap-2">
              {interview.state === 'draft' && <PrimaryButton className="min-h-11" disabled={busy} aria-disabled={busy} onClick={() => send(true)} data-interview-send="">{t('specs.expertInterviews.page.send')}</PrimaryButton>}
              {interview.state === 'draft' && <SecondaryButton className="min-h-11" disabled={busy || !changed} onClick={() => send(false)} data-interview-save="">{t('specs.expertInterviews.page.save')}</SecondaryButton>}
              {interview.state === 'stopped' && interview.questions.length > 0 && <PrimaryButton className="min-h-11" disabled={busy} aria-disabled={busy} onClick={() => void press(() => to('sent'), t('specs.expertInterviews.page.goesOn'))} data-interview-go-on="">{t('specs.expertInterviews.page.goOn')}</PrimaryButton>}
              {interview.state === 'sent' && interview.unread > 0 && !interview.reading && <SecondaryButton className="min-h-11" disabled={busy} onClick={actions.onRead} data-interview-read="">{t('specs.expertInterviews.page.readAgain')}</SecondaryButton>}
              {(interview.state === 'preparing' || interview.state === 'draft' || interview.state === 'sent') && <SecondaryButton className="min-h-11" disabled={busy} onClick={() => void press(() => to('stopped'), t(stoppedWords(interview)))} data-interview-stop="">{t('specs.expertInterviews.page.stop')}</SecondaryButton>}
            </div>}
          </>
        )}
      </div>
    </ProjectFrame>
  )
}

function InterviewIfOn({ org, project, client, id }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; id: string }) {
  return useFlag('specs.expert_interviews', org.orgId) ? <Interview key={`${org.orgId}:${id}`} org={org} project={project} client={client} id={id} /> : <NotFoundPage />
}

export default function InterviewPage({ projectKey, interviewId, client = platform }: { projectKey: string; interviewId: string; client?: SpecsClient }) {
  const { t } = useTranslation()
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => (readsRecords(project) ? <InterviewIfOn org={org} project={project} client={client} id={interviewId} /> : <EditorsOnlyPage org={org} project={project} client={client} title={t('specs.expertInterviews.list.title')} current="features" />)} />
}
