/**
 * RUL-5: the questions that wait for the reader, above the rules that wait for them (RUL-3): the questions one by one, then
 * "Did we understand you?", a sentence at a time. What is typed stays when the page is left for another one, and what is sent
 * is on the server at once, so an interview goes on days later and on another device.
 */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ExpertQuestion, MyExpertQuestions, SpecProjectDetail } from '@nexgile/platform-client'
import { formatDate } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { useLoaded, type Loaded } from '../../settings/components/use-loaded'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { useProjectEventsOf } from '../design-docs/links-store'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { ProgressBar } from '../rule-checks/ProgressBar'
import type { SpecsProblem } from '../specs-errors'
import { QuestionCard, StatementCard } from './ExpertCards'
import { interviewProblem, keepTyped, questionNow, questionWords, saidIn, type Typed } from './model'

/** An agent that read the answers is its job's event, not one of the interview. */
const RELEVANT = new Set(['expert_interview.changed', 'agent_job.changed'])
/** While the agent reads, the page asks again: a stream that is away would leave the person waiting. */
const AT_WORK_MS = 5_000

/** Whether something waits for the person, so that the rules wait below. */
export const asksNow = (mine: MyExpertQuestions): boolean => mine.questions.length + mine.statements.length > 0

export interface ExpertPlace {
  client: Pick<SpecsClient, 'call'>
  org: CurrentOrg
  project: SpecProjectDetail
  on: boolean
}

const NOTHING: MyExpertQuestions = { from: null, questions: [], statements: [], answered: [], reading: false }

export interface MyQuestions {
  state: Loaded<MyExpertQuestions>
  reload(): void
  /** Reads again behind what is shown. */
  refresh(): void
  set(mine: MyExpertQuestions): void
}

export function useMyExpertQuestions({ client, org, project, on }: ExpertPlace): MyQuestions {
  const params = { orgId: org.orgId, projectId: project.id }
  const { state, reload, refresh, set } = useLoaded<MyExpertQuestions>(`expert-questions:${project.id}:${on}`, () => (on ? client.call('specs.expertQuestions.mine', { params }) : Promise.resolve(NOTHING)))
  useProjectEventsOf(org.orgId, on ? project.id : null, (event) => RELEVANT.has(event.type), refresh)
  const reading = state.status === 'ready' && state.data.reading
  const again = useRef(refresh)
  again.current = refresh
  useEffect(() => {
    if (!reading) return
    const timer = setInterval(() => again.current(), AT_WORK_MS)
    return () => clearInterval(timer)
  }, [reading])
  return { state, reload, refresh, set }
}

/** What the person said, each to be changed until something of it was confirmed. */
export function MyAnswersToQuestions({ answered, busy, onChange }: { answered: MyExpertQuestions['answered']; busy: boolean; onChange: ((question: ExpertQuestion) => void) | null }) {
  const { t, i18n } = useTranslation()
  if (answered.length === 0) return null
  return (
    <section className="flex min-w-0 flex-col gap-2" aria-label={t('specs.expertInterviews.mine.title')} data-expert-answers={answered.length}>
      <ul role="list" className={`${SPECS_PANEL} divide-y divide-border text-label-sm`}>
        {answered.map((q) => (
          <li key={q.id} className="flex min-w-0 flex-col gap-1.5 p-4 sm:flex-row sm:items-start sm:justify-between sm:gap-4" data-expert-answer={q.id}>
            <div className="flex min-w-0 flex-col gap-1">
              <p className="min-w-0 font-medium wrap-anywhere" dir="auto">{questionWords(q, t)}</p>
              {q.answer?.option && <p className="min-w-0 wrap-anywhere" dir="auto">{q.answer.option}</p>}
              {q.answer?.text && <p className="min-w-0 whitespace-pre-line wrap-anywhere" dir="auto">{q.answer.text}</p>}
              {q.state === 'unknown' && !q.answer && <p>{t('specs.expertInterviews.unknown.said')}</p>}
              {q.who && <p className="min-w-0 wrap-anywhere">{t('specs.expertInterviews.unknown.knows', { who: q.who.person?.name ?? q.who.words })}</p>}
              {q.answer && <p className="text-foreground/70">{formatDate(q.answer.at, { locale: i18n.language || 'en' })}</p>}
            </div>
            {onChange && q.mayChange && <SecondaryButton className="w-fit shrink-0" disabled={busy} onClick={() => onChange(q)} aria-label={t('specs.expertInterviews.mine.changeOf', { question: questionWords(q, t) })} data-expert-change="">{t('specs.expertInterviews.mine.change')}</SecondaryButton>}
          </li>
        ))}
      </ul>
    </section>
  )
}

export interface ExpertQuestionsProps {
  client: Pick<SpecsClient, 'call'>
  org: CurrentOrg
  project: SpecProjectDetail
  mine: MyExpertQuestions
  mayAnswer: boolean
  /** Rules wait below: the person may do those first. */
  onRulesFirst: (() => void) | null
  onMine(mine: MyExpertQuestions): void
  onRefresh(): void
}

export function ExpertQuestions({ client, org, project, mine, mayAnswer, onRulesFirst, onMine, onRefresh }: ExpertQuestionsProps) {
  const { t, i18n } = useTranslation()
  const [at, setAt] = useState<string | null>(null)
  const [later, setLater] = useState<readonly string[]>([])
  /** An answer that is changed: the question is asked again with what was said. */
  const [again, setAgain] = useState<ExpertQuestion | null>(null)
  const [reading, setReading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [said, setSaid] = useState('')
  /** The next card takes the focus: the person did something that brought it. */
  const acted = useRef(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const running = useRef(false)

  const { questions, statements, answered, from } = mine
  const [statement] = statements
  const wantsSentences = statement !== undefined && (reading || questions.length === 0)
  const question = again ?? (wantsSentences ? null : questionNow(questions, at, later))
  const shown = question?.id ?? (wantsSentences ? statement.id : null)
  useEffect(() => {
    if (question && !again) setAt(question.id)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- when another question is shown
  }, [question?.id, again])
  // all of them are read: the next one waits behind the questions again, and does not push aside what is being written
  const none = statements.length === 0
  useEffect(() => {
    if (none) setReading(false)
  }, [none])
  useEffect(() => {
    if (!shown && acted.current) heading.current?.focus()
    acted.current = false
  }, [shown])
  useEffect(() => {
    if (!busy) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [busy])

  async function send(call: () => Promise<MyExpertQuestions>, words: string, done: () => void) {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    // the live stream can bring the next card before the answer to the request is here
    acted.current = true
    try {
      const now = await call()
      done()
      setAgain(null)
      setSaid(`${words} ${now.questions.length > 0 ? t('specs.expertInterviews.left', { count: now.questions.length }) : ''}`.trim())
      onMine(now)
    } catch (error) {
      acted.current = false
      const refused = interviewProblem(error)
      setProblem(refused)
      // stopped, answered elsewhere, or gone
      if (refused.key === 'specs.expertInterviews.errors.state' || refused.gone) onRefresh()
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  const params = { orgId: org.orgId, projectId: project.id }
  const total = questions.length + answered.length
  const done = t('specs.expertInterviews.counts', { count: questions.length, answered: answered.length })
  const name = from?.person?.name ?? t('specs.expertInterviews.somebody')
  const previous = (q: ExpertQuestion): Typed | null => (q.answer ? { option: q.answer.option, text: q.answer.text } : null)
  return (
    <div className="flex min-w-0 flex-col gap-4" data-expert-questions={questions.length} data-expert-statements={statements.length} data-expert-reading={mine.reading || undefined}>
      {from && shown && (
        <div className="flex min-w-0 flex-col gap-1.5">
          <p className="min-w-0 text-label-sm text-foreground/70 wrap-anywhere">
            {wantsSentences ? t('specs.expertInterviews.understood.intro') : t('specs.expertInterviews.intro', { name, date: formatDate(from.at, { locale: i18n.language || 'en' }) })}
          </p>
          {!wantsSentences && <ProgressBar done={answered.length} of={total} label={t('specs.expertInterviews.progress')} text={done} />}
          <p className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-label-sm">
            <span className="font-medium">{wantsSentences ? t('specs.expertInterviews.understood.left', { count: statements.length }) : done}</span>
            {questions.length > 0 && statements.length > 0 && !again && (
              <button type="button" className="rounded-sm underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" onClick={() => {
                acted.current = true
                setReading(!reading)
              }} data-expert-switch={reading ? 'questions' : 'statements'}>
                {reading ? t('specs.expertInterviews.understood.back') : t('specs.expertInterviews.understood.open', { count: statements.length })}
              </button>
            )}
            {onRulesFirst && !again && <button type="button" className="rounded-sm underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" onClick={onRulesFirst} data-expert-rules-first="">{t('specs.expertInterviews.rulesFirst')}</button>}
          </p>
        </div>
      )}
      <p role="status" className="sr-only" data-expert-said="">{said}</p>
      {wantsSentences && !again && <h2 className="text-label-lg font-semibold" data-expert-understood="">{t('specs.expertInterviews.understood.title')}</h2>}
      {!mayAnswer && shown ? (
        <p className="text-label-sm" data-expert-read-only="">{t('specs.expertInterviews.mayNot')}</p>
      ) : question ? (
        <QuestionCard
          key={`${question.id}:${again ? 'again' : ''}`}
          question={question}
          before={again ? previous(again) : null}
          busy={busy}
          focus={acted.current}
          onSend={(body) => void send(() => client.call('specs.expertQuestions.answer', { params: { ...params, questionId: question.id }, body }), t('specs.expertInterviews.stored'), () => keepTyped(question.id, null))}
          onLater={!again && questions.length > 1 ? () => {
            acted.current = true
            setLater([...later.filter((id) => id !== question.id), question.id])
            setAt(null)
          } : null}
          onKeep={again ? () => {
            keepTyped(question.id, null)
            acted.current = true
            setAgain(null)
          } : null}
        />
      ) : wantsSentences ? (
        <StatementCard key={statement.id} statement={statement} said={saidIn(answered.find((q) => q.id === statement.questionId))} busy={busy} focus={acted.current} onSend={(body) => void send(() => client.call('specs.expertQuestions.decide', { params: { ...params, statementId: statement.id }, body }), t('specs.expertInterviews.stored'), () => {})} />
      ) : mine.reading ? (
        <section className={`${SPECS_PANEL} flex min-w-0 flex-col gap-1 p-4 sm:p-6`} role="status" data-expert-wait="">
          <h2 ref={heading} tabIndex={-1} className="text-label-lg font-semibold outline-none">{t('specs.expertInterviews.reading.title')}</h2>
          <p className="text-label-sm text-foreground/70">{t('specs.expertInterviews.reading.hint')}</p>
        </section>
      ) : (
        <section className={`${SPECS_PANEL} flex min-w-0 flex-col gap-1 p-4 sm:p-6`} data-expert-thanks="">
          <h2 ref={heading} tabIndex={-1} className="text-label-lg font-semibold outline-none">{t('specs.expertInterviews.thanks.title')}</h2>
          <p className="min-w-0 text-label-sm text-foreground/70 wrap-anywhere">{t('specs.expertInterviews.thanks.hint')}</p>
        </section>
      )}
      <SpecsProblemNotice problem={problem} />
      {answered.length > 0 && !again && (
        <details className="min-w-0" data-expert-earlier="">
          <summary className="w-fit cursor-pointer rounded-sm text-label-sm underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{t('specs.expertInterviews.mine.open', { count: answered.length })}</summary>
          <div className="pt-3">
            <MyAnswersToQuestions answered={answered} busy={busy} onChange={mayAnswer ? (q) => {
              acted.current = true
              setProblem(null)
              setAgain(q)
            } : null} />
          </div>
        </details>
      )}
    </div>
  )
}

/** Above the rules while the questions are read, or cannot be. */
export function QuestionsLoading({ my }: { my: MyQuestions }) {
  const { t } = useTranslation()
  if (my.state.status === 'loading') return <SkeletonRows rows={3} label={t('specs.expertInterviews.loading')} />
  return my.state.status === 'error' ? <SpecsProblemNotice problem={interviewProblem(my.state.error)} onRetry={my.reload} /> : null
}
