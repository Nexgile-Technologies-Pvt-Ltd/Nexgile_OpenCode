/**
 * What people answered, `/o/:orgSlug/specs/:projectKey/question-sets/answers` (SCP-6): each question once, however many
 * were asked it, with the answers beside each other, and what became of them. A person decides that here: a requirement is
 * suggested, an open point is made, or there is nothing more to do. Nothing on this page changes a document by itself. Once the project's
 * system was switched off, the answers are only read.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { QUESTION_SET_LIMITS, type MergedQuestion, type MergedQuestions, type PersonsAnswer, type QuestionSetSummary, type SettleQuestionBody, type SpecProjectDetail } from '@nexgile/platform-client'
import { MessageCircleQuestion } from 'lucide-react'
import { formatDate, formatNumber } from '../../format'
import { PRIMARY_BUTTON_CLASS, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useLoaded } from '../../settings/components/use-loaded'
import { useFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch } from '../../shell/router'
import { EditorsOnlyPage } from '../components/ClosedToRole'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { ProjectFrame } from '../components/ProjectFrame'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { SELECT } from '../demands/parts'
import { useProjectEventsOf } from '../design-docs/links-store'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { PointStateBadge } from '../open-points/parts'
import { WithProject } from '../pages/WithProject'
import { openPointPath, questionAnswersPath, questionSetPath, questionSetsPath, specPath } from '../paths'
import { projectAllows, readsRecords } from '../permissions'
import { BADGE } from '../standards/parts'
import { SUGGESTION_WORDS } from '../what-changed/model'
import { ANSWER_FILTERS, answerGroups, answersPlaceOf, answersSearch, countingAnswers, earlierAnswers, questionSetsProblem, setsApart, settleActions, verdictWords, type SettleAction } from './model'
import { LINK, useAnswerWords, useWords, type SetsClient } from './parts'
import type { Place } from './SetFields'
import { NothingMoreDialog, RequirementDialog } from './settle-dialogs'
import { useOneAction } from '../hooks/useOneAction'

const TONES: Readonly<Record<MergedQuestion['verdict'], string>> = { waiting: 'border-border text-foreground/70', same: 'border-success/40 bg-success-tint', differ: 'border-destructive/40 bg-destructive/10', compare: 'border-info/50 bg-info-tint', nobody: 'border-border' }
const FILTER_WORDS = { to_settle: 'specs.questionSets.answers.filter.toSettle', all: 'specs.questionSets.answers.filter.all' } as const
const ACTION_WORDS: Readonly<Record<SettleAction, string>> = { requirement: 'specs.questionSets.settle.requirement', open_point: 'specs.questionSets.settle.openPoint', settled: 'specs.questionSets.settle.settled' }

function Person({ answer: a, withDay = false }: { answer: PersonsAnswer; withDay?: boolean }) {
  const { t } = useTranslation()
  const name = a.personName ?? a.email ?? t('specs.members.unnamed')
  return (
    <span className="wrap-anywhere">
      <span dir="auto">{name}</span>
      {a.role && <span dir="auto"> ({a.role})</span>}
      {withDay && a.at && <span className="text-foreground/70">, {formatDate(a.at)}</span>}
    </span>
  )
}

/** Those who gave no answer, in one line for each reason. */
function Silent({ answers }: { answers: readonly PersonsAnswer[] }) {
  const { t } = useTranslation()
  const { list } = useWords()
  const nameOf = (a: PersonsAnswer) => a.personName ?? a.email ?? t('specs.members.unnamed')
  const of = (state: PersonsAnswer['state']) => answers.filter((a) => a.state === state)
  const waiting = of('waiting')
  const unknown = of('unknown')
  return (
    <div className="flex min-w-0 flex-col gap-1 text-foreground/70 empty:hidden">
      {waiting.length > 0 && <p className="wrap-anywhere" data-answers-waiting={waiting.length}>{t('specs.questionSets.answers.waitingFor', { names: list(waiting.map(nameOf)) })}</p>}
      {unknown.length > 0 && <p className="wrap-anywhere" data-answers-unknown={unknown.length}>{t('specs.questionSets.answers.unknownTo', { names: list(unknown.map(nameOf)) })}</p>}
      {of('passed').map((a) => <p key={a.askId} className="wrap-anywhere" data-answers-passed="">{t(a.who ? 'specs.questionSets.passed.to' : 'specs.questionSets.passed.by', { name: nameOf(a), who: a.who ?? '' })}</p>)}
      {answers.filter((a) => a.note && a.state !== 'answered').map((a) => <p key={`note:${a.askId}`} className="whitespace-pre-wrap wrap-anywhere" dir="auto">{nameOf(a)}: {a.note}</p>)}
    </div>
  )
}

function Outcome({ question: q, at, documents }: { question: MergedQuestion; at: Place; documents: MergedQuestions['documents'] }) {
  const { t } = useTranslation()
  const o = q.outcome
  if (!o) return null
  const document = o.suggestion ? documents.find((d) => d.id === o.suggestion!.documentId) : undefined
  const who = o.byName ? t('specs.questionSets.outcome.by', { name: o.byName, date: formatDate(o.at) }) : t('specs.questionSets.outcome.on', { date: formatDate(o.at) })
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-md border border-border bg-foreground/5 px-3 py-2" data-answers-outcome={o.kind} data-answers-changed={o.changedSince || undefined}>
      {o.kind === 'open_point' && (
        <p className="flex min-w-0 flex-wrap items-center gap-2">
          <span>{t(o.byName ? 'specs.questionSets.outcome.openPoint' : o.openPoint && o.openPoint.number === q.openPoint ? 'specs.questionSets.outcome.sameOpenPoint' : 'specs.questionSets.outcome.byItself')}</span>
          {o.openPoint && <ShellLink href={openPointPath(at.orgSlug, at.projectKey, o.openPoint.number)} className={`${LINK} font-mono`} data-answers-point={o.openPoint.number}>{`OP-${o.openPoint.number}`}</ShellLink>}
          {o.openPoint && <PointStateBadge state={o.openPoint.state} />}
        </p>
      )}
      {o.kind === 'requirement' && (
        <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 wrap-anywhere">
          <span>{t('specs.questionSets.outcome.requirement')}</span>
          {document?.specSlug && <ShellLink href={specPath(at.orgSlug, at.projectKey, document.specSlug, 'requirements')} className={LINK} data-answers-document={document.id}><span dir="auto">{document.title}</span></ShellLink>}
          {o.suggestion && <span className={`${BADGE} border-border`} data-answers-suggestion={o.suggestion.status}>{t(SUGGESTION_WORDS[o.suggestion.status])}</span>}
        </p>
      )}
      {o.kind === 'settled' && <p className="whitespace-pre-wrap wrap-anywhere">{t('specs.questionSets.outcome.settled')} <span dir="auto">{o.note}</span></p>}
      <p className="text-foreground/70 wrap-anywhere">{who}</p>
      {o.changedSince && <p data-answers-newer="">{t('specs.questionSets.outcome.newer')}</p>}
    </div>
  )
}

export interface QuestionAnswersProps {
  question: MergedQuestion
  at: Place
  documents: MergedQuestions['documents']
  /** Whether the organisation has open points. */
  points: boolean
  busy: boolean
  problem: ReturnType<typeof questionSetsProblem> | null
  /** The project can only be read: nobody decides any more what becomes of an answer. */
  readOnly?: boolean
  onAction(action: SettleAction, question: MergedQuestion): void
}

function Note({ answer: a }: { answer: PersonsAnswer }) {
  return a.note ? <span className="block border-l-2 border-border pl-2 whitespace-pre-wrap wrap-anywhere" dir="auto" data-answer-note="">{a.note}</span> : null
}

/** One question with its answers (unit tests render it with `react-dom/server`). */
export function QuestionAnswers({ question: q, at, documents, points, busy, problem, readOnly = false, onAction }: QuestionAnswersProps) {
  const { t } = useTranslation()
  const words = useAnswerWords()
  const id = useId()
  const groups = answerGroups(countingAnswers(q.answers))
  const earlier = earlierAnswers(q.answers)
  const actions = readOnly ? [] : settleActions(q, points)
  return (
    <li className="flex min-w-0 flex-col gap-3 px-4 py-4 text-label-sm sm:px-5" data-answers-of={q.key} data-verdict={q.verdict} data-to-settle={q.toSettle || undefined}>
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
        <h3 id={`${id}-q`} tabIndex={-1} className="min-w-0 text-label font-semibold outline-none wrap-anywhere focus-visible:ring-2 focus-visible:ring-accent" dir="auto">{q.text}</h3>
        <span className={`${BADGE} ${TONES[q.verdict]}`}>{t(verdictWords(q))}</span>
      </div>
      {groups.length > 0 && (
        <ul className="grid min-w-0 gap-2 sm:grid-cols-[repeat(auto-fit,minmax(14rem,1fr))]" aria-labelledby={`${id}-q`} data-answer-groups={groups.length}>
          {groups.map(({ group, answers }) => (
            <li key={group ?? 'none'} className="flex min-w-0 flex-col gap-1 rounded-md border border-border px-3 py-2" data-answer-group={group ?? ''}>
              <p className="max-h-60 overflow-auto font-medium whitespace-pre-wrap wrap-anywhere" dir="auto" data-answer-words="">{words(q, answers[0]!.given)}</p>
              <ul className="flex min-w-0 flex-col gap-1 text-foreground/70">
                {answers.map((a) => (
                  <li key={a.askId} className="min-w-0">
                    <Person answer={a} withDay />
                    {/* the same number or option, written with other words */}
                    <Note answer={a} />
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
      {earlier.length > 0 && (
        <details className="min-w-0" data-earlier-answers={earlier.length}>
          <summary className="w-fit cursor-pointer rounded-sm text-foreground/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{t('specs.questionSets.answers.earlier', { count: earlier.length })}</summary>
          <ul className="flex min-w-0 flex-col gap-2 pt-2 text-foreground/70">
            {earlier.map((a) => (
              <li key={a.askId} className="min-w-0">
                <span className="block whitespace-pre-wrap wrap-anywhere" dir="auto">{words(q, a.given)}</span>
                <Person answer={a} withDay />
                <Note answer={a} />
              </li>
            ))}
          </ul>
        </details>
      )}
      <Silent answers={q.answers.filter((a) => a.state !== 'answered')} />
      <p className="text-foreground/70 wrap-anywhere">
        {q.sets.map((s, i) => (
          <span key={s.id}>{i > 0 && ', '}<ShellLink href={questionSetPath(at.orgSlug, at.projectKey, s.id)} className={LINK}><span dir="auto">{s.title}</span></ShellLink></span>
        ))}
        {q.openPoint !== null && <> · {t('specs.questionSets.answers.from')} <ShellLink href={openPointPath(at.orgSlug, at.projectKey, q.openPoint)} className={`${LINK} font-mono`}>{`OP-${q.openPoint}`}</ShellLink></>}
      </p>
      <Outcome question={q} at={at} documents={documents} />
      <SpecsProblemNotice problem={problem} />
      {actions.length > 0 && (
        <div className="flex min-w-0 flex-wrap gap-2">
          {actions.map((action, i) => {
            const Button = i === 0 && q.toSettle ? PrimaryButton : SecondaryButton
            return (
              <Button key={action} disabled={busy} aria-disabled={busy} aria-describedby={`${id}-q`} onClick={() => onAction(action, q)} data-settle={action}>
                {t(action === 'open_point' && q.verdict === 'nobody' ? 'specs.questionSets.settle.assumption' : ACTION_WORDS[action])}
              </Button>
            )
          })}
        </div>
      )}
    </li>
  )
}

function Answers({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SetsClient & SpecsClient }) {
  const { t } = useTranslation()
  const id = useId()
  const params = { orgId: org.orgId, projectId: project.id }
  const at: Place = { orgSlug: org.slug, projectKey: project.key }
  const place = answersPlaceOf(useShellSearch())
  const points = useFlag('specs.open_points', org.orgId)
  const mayWrite = projectAllows(project, 'document.edit')
  const { state, reload, refresh, set: put } = useLoaded(`question-answers:${project.id}:${place.setId ?? ''}`, async () => {
    const [answers, sets] = await Promise.all([client.call('specs.questionAnswers.list', { params, query: place.setId ? { setId: place.setId } : {} }), client.call('specs.questionSets.list', { params })])
    const titles = setsApart(sets.items)
    const items = answers.items.map((q) => ({ ...q, sets: q.sets.map((s) => ({ ...s, title: titles.get(s.id) ?? s.title })) }))
    return { answers: { ...answers, items }, sets: sets.items.filter((s) => s.sentAt !== null) }
  })
  const [dialog, setDialog] = useState<{ action: 'requirement' | 'settled'; key: string } | null>(null)
  const [refused, setRefused] = useState<string | null>(null)
  const [said, setSaid] = useState('')
  /** What was settled on this visit stays in sight under "To decide". */
  const [kept, setKept] = useState<ReadonlySet<string>>(new Set())
  const [goTo, setGoTo] = useState<{ key: string } | null>(null)
  const action = useOneAction(questionSetsProblem)
  const area = useRef<HTMLElement>(null)
  useProjectEventsOf(org.orgId, project.id, (event) => event.type === 'question_set.changed' || event.type === 'open_point.changed', refresh)
  useEffect(() => {
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [refresh])
  // an effect, because a dialog that is still open keeps the focus from the page behind it
  useEffect(() => {
    if (goTo) area.current?.querySelector<HTMLElement>(`[data-answers-of="${CSS.escape(goTo.key)}"] h3`)?.focus()
  }, [goTo])

  const data = state.status === 'ready' ? state.data : null
  const go = (to: Partial<typeof place>) => {
    setKept(new Set())
    setSaid('')
    navigateShell(questionAnswersPath(org.slug, project.key, answersSearch({ ...place, ...to })), { replace: true })
  }
  const settle = async (q: MergedQuestion, outcome: SettleQuestionBody['outcome'], words: string) => {
    const next = await client.call('specs.questionAnswers.settle', { params, body: { key: q.key, answersKey: q.answersKey, outcome } })
    if (data) put({ ...data, answers: { ...data.answers, items: data.answers.items.map((x) => (x.key === next.key ? { ...next, sets: x.sets } : x)) } })
    setKept((now) => new Set(now).add(q.key))
    setDialog(null)
    setSaid(words)
    setGoTo({ key: q.key })
  }
  const problemOf = (error: unknown) => {
    const problem = questionSetsProblem(error)
    if (problem.stale || problem.gone) refresh()
    return problem
  }
  const act = (what: SettleAction, q: MergedQuestion) => {
    setRefused(null)
    action.setProblem(null)
    if (what !== 'open_point') return setDialog({ action: what, key: q.key })
    setRefused(q.key)
    void action.run(async () => {
      try {
        await settle(q, { kind: 'open_point' }, t('specs.questionSets.said.openPoint'))
      } catch (error) {
        problemOf(error)
        throw error
      }
    })
  }
  const items = data?.answers.items ?? []
  const count = items.filter((q) => q.toSettle).length
  const shown = place.show === 'all' ? items : items.filter((q) => q.toSettle || kept.has(q.key))
  const inDialog = dialog ? items.find((q) => q.key === dialog.key) : undefined
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="questionSets">
      <section ref={area} aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-5" data-question-answers={state.status}>
        <ShellLink href={questionSetsPath(org.slug, project.key)} className={`${LINK} w-fit text-label-sm`}>{t('specs.questionSets.all')}</ShellLink>
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id={`${id}-title`} className="text-xl font-semibold tracking-tight">{t('specs.questionSets.answers.title')}</h2>
          {mayWrite && <p className="max-w-3xl text-label-sm text-foreground/70">{t('specs.questionSets.answers.intro')}</p>}
        </div>
        <p role="status" data-press-result="" className="text-label-sm empty:sr-only" data-set-said="">{said}</p>
        {data && data.sets.length > 0 && <Filters show={place.show} setId={place.setId} sets={data.sets} count={count} all={items.length} onShow={(show) => go({ show })} onSet={(setId) => go({ setId })} />}
        {state.status === 'loading' && <SkeletonRows rows={5} label={t('specs.questionSets.answers.loading')} />}
        {state.status === 'error' && <SpecsProblemNotice problem={questionSetsProblem(state.error)} onRetry={reload} />}
        {data && shown.length === 0 && (
          <ProjectEmpty icon={MessageCircleQuestion} data-answers-empty={items.length === 0 ? 'none' : 'settled'}>
            <p className="max-w-xl text-label-sm text-foreground/70">{t(items.length === 0 ? 'specs.questionSets.answers.none' : 'specs.questionSets.answers.allSettled')}</p>
            {items.length === 0 ? (
              <ShellLink href={questionSetsPath(org.slug, project.key)} className={PRIMARY_BUTTON_CLASS}>{t('specs.questionSets.title')}</ShellLink>
            ) : (
              <SecondaryButton onClick={() => go({ show: 'all' })}>{t('specs.questionSets.answers.showAll')}</SecondaryButton>
            )}
          </ProjectEmpty>
        )}
        {data && shown.length > 0 && (
          <ul className={`${SPECS_PANEL} divide-y divide-border`} data-answers={shown.length}>
            {shown.map((q) => <QuestionAnswers key={q.key} question={q} at={at} documents={data.answers.documents} points={points} busy={action.busy} problem={refused === q.key ? action.problem : null} readOnly={!mayWrite} onAction={act} />)}
          </ul>
        )}
        {data?.answers.more && <p className="text-label-sm text-foreground/70" data-answers-more="">{t('specs.questionSets.answers.more', { max: formatNumber(QUESTION_SET_LIMITS.answersListed) })}</p>}
      </section>
      {dialog?.action === 'requirement' && inDialog && data && (
        <RequirementDialog
          question={inDialog}
          documents={data.answers.documents}
          describe={problemOf}
          onClose={() => setDialog(null)}
          onSave={(outcome) => settle(inDialog, outcome, t('specs.questionSets.said.requirement'))}
        />
      )}
      {dialog?.action === 'settled' && inDialog && <NothingMoreDialog question={inDialog} describe={problemOf} onClose={() => setDialog(null)} onSave={(outcome) => settle(inDialog, outcome, t('specs.questionSets.said.settled'))} />}
    </ProjectFrame>
  )
}

function Filters({ show, setId, sets, count, all, onShow, onSet }: { show: 'to_settle' | 'all'; setId: string | null; sets: readonly QuestionSetSummary[]; count: number; all: number; onShow(show: 'to_settle' | 'all'): void; onSet(setId: string | null): void }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div className="flex min-w-0 flex-wrap items-end gap-x-6 gap-y-3">
      <fieldset className="flex min-w-0 flex-wrap gap-x-4 gap-y-1">
        <legend className="mb-1 text-label-sm font-medium">{t('specs.questionSets.answers.filter.label')}</legend>
        {ANSWER_FILTERS.map((f) => (
          <label key={f} className="flex items-center gap-2 text-label-sm">
            <input type="radio" name={`${id}-show`} checked={show === f} onChange={() => onShow(f)} data-answers-show={f} />
            {t(FILTER_WORDS[f], { count: f === 'all' ? all : count })}
          </label>
        ))}
      </fieldset>
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={`${id}-set`} className="text-label-sm font-medium">{t('specs.questionSets.answers.filter.set')}</label>
        <select id={`${id}-set`} value={setId ?? ''} onChange={(e) => onSet(e.target.value || null)} className={`${SELECT} sm:max-w-md`} data-answers-set="">
          <option value="">{t('specs.questionSets.answers.filter.everySet')}</option>
          {setId !== null && !sets.some((s) => s.id === setId) && <option value={setId}>{t('specs.questionSets.answers.filter.gone')}</option>}
          {Array.from(setsApart(sets), ([key, title]) => <option key={key} value={key}>{title}</option>)}
        </select>
      </div>
    </div>
  )
}

export default function AnswersPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  const { t } = useTranslation()
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => (readsRecords(project) ? <Answers key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} /> : <EditorsOnlyPage org={org} project={project} client={client} title={t('specs.questionSets.answers.title')} current="questionSets" />)} />
}
