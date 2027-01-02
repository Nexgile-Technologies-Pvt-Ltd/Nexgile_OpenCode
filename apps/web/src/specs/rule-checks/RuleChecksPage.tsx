/**
 * RUL-3.2: `/o/:orgSlug/specs/:projectKey/checks`, the rules that wait for the reader's word, one at a time. It is for
 * people who know the work and may never have seen Specs, so it says in plain words what is asked and hides the rest.
 *
 * An answer brings the next rule at once; it is counted, and **Your last answer** shows it, once the server has it. The
 * place in the queue is what the server says is not answered yet, so it is the same on every device and on every day.
 * **Your answers** (`?show=answered`) lists what the person said, each to be changed.
 *
 * Questions that wait for them (RUL-5, expert-interviews/) come first; the rules wait until those are answered, or the
 * person asks for the rules first.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CheckCheck } from 'lucide-react'
import type { MyRuleChecks, RuleCheck, SpecProjectDetail } from '@nexgile/platform-client'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { formatDate, formatNumber } from '../../format'
import { SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { usePagedList } from '../../settings/components/use-paged-list'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { useFlag } from '../../shell/flags'
import { platform } from '../../shell/platform'
import { useSession } from '../../shell/session'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import type { PeopleLoad } from '../components/PersonPicker'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { ProjectFrame } from '../components/ProjectFrame'
import { SPECS_PANEL } from '../components/SpecsScreen'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useInAddress } from '../hooks/useInAddress'
import { loadOrgPeople } from '../org-people'
import { asksNow, ExpertQuestions, MyAnswersToQuestions, QuestionsLoading, useMyExpertQuestions } from '../expert-interviews/MyExpertQuestions'
import { HandbookOfCheck } from '../old-specs/RuleHandbook'
import { WithProject } from '../pages/WithProject'
import { asksForRulesFirst, featurePath, oldSystemStepPath, openPointPath, ruleCheckProgressPath } from '../paths'
import { projectAllows, readsRecords } from '../permissions'
import { keepKeys, keysAreOn } from './keys'
import { ANSWER_WORDS, checkProblem, storedWords, tookProposal } from './model'
import { ProgressBar } from './ProgressBar'
import type { Queue, QueueNote } from './queue'
import { RuleCard, type Draft } from './RuleCard'
import { RuleCode } from './RuleCode'
import { useRuleQueue } from './useRuleQueue'

export interface CheckPlace {
  orgSlug: string
  projectKey: string
}

/** How far the person is, as the server counts it. */
export function QueueProgress({ counts, sending }: { counts: MyRuleChecks['counts']; sending: number }) {
  const { t, i18n } = useTranslation()
  const n = (value: number) => formatNumber(value, { locale: i18n.language || 'en' })
  const { answered, waiting } = counts
  if (answered + waiting === 0) return null
  const words = t('specs.ruleChecks.counts', { count: waiting, waiting: n(waiting), answered: n(answered) })
  return (
    <div className="flex min-w-0 flex-col gap-1.5" data-rule-checks-waiting={waiting} data-rule-checks-answered={answered}>
      <ProgressBar done={answered} of={answered + waiting} label={t('specs.ruleChecks.progress')} text={words} />
      <p className="flex min-w-0 flex-wrap gap-x-3 text-label-sm">
        <span className="font-medium">{words}</span>
        {sending > 0 && <span className="text-foreground/70" data-rule-checks-sending={sending}>{t('specs.ruleChecks.storing', { count: sending })}</span>}
      </p>
    </div>
  )
}

const NOT_SUGGESTED = { full: 'specs.ruleChecks.last.full', overlap: 'specs.ruleChecks.last.overlap', code_wrong: 'specs.ruleChecks.last.codeWrong' } as const

/** What became of the last thing that happened, and the way back to it. */
export function LastAnswer({ note, place, onChange }: { note: QueueNote; place: CheckPlace; onChange: ((check: RuleCheck) => void) | null }) {
  const { t } = useTranslation()
  const { check } = note
  if (note.kind === 'gone') {
    return (
      <p className="min-w-0 text-label-sm wrap-anywhere" data-rule-checks-gone="">
        {t('specs.ruleChecks.gone')} <span className="text-foreground/70" dir="auto">{check.rule.text}</span>
      </p>
    )
  }
  const answer = check.answer!
  const agents = tookProposal(note)
  const more = note.passedTo
    ? t('specs.ruleChecks.last.passedTo', { name: note.passedTo.name ?? t('specs.ruleChecks.somebody') })
    : note.notSuggested
      ? t(NOT_SUGGESTED[note.notSuggested])
      : answer.state === 'corrected'
        ? t(agents ? 'specs.ruleChecks.last.agents' : 'specs.ruleChecks.last.suggested')
        : answer.state === 'confirmed' && !note.confirmed && check.openPoint === null
          ? t('specs.ruleChecks.last.needsAnother')
          : null
  return (
    <div className="flex min-w-0 flex-col gap-1 text-label-sm" data-rule-checks-last={answer.state}>
      <p className="min-w-0 wrap-anywhere">
        <span className="font-medium">{t('specs.ruleChecks.last.answer', { answer: t(storedWords(note)) })}</span> {!(agents && answer.right) && <span className="text-foreground/70" dir="auto">{check.rule.text}</span>}
      </p>
      {answer.right && <p className="min-w-0 wrap-anywhere" dir="auto" data-rule-checks-right="">{answer.right}</p>}
      {more && <p className="min-w-0 text-foreground/70 wrap-anywhere" data-rule-checks-note="">{more}</p>}
      {check.openPoint !== null && <Disagree place={place} check={check} />}
      {onChange && <SecondaryButton className="mt-1 w-fit" onClick={() => onChange(check)} data-rule-checks-change="">{t('specs.ruleChecks.last.change')}</SecondaryButton>}
    </div>
  )
}

/** RUL-4: the person said that the software does it wrong too: the point is about that, and not about two answers. */
const aboutCode = (check: RuleCheck): boolean => check.answer?.codeWrong === true && check.suggestion === null

function Disagree({ place, check }: { place: CheckPlace; check: RuleCheck }) {
  const { t } = useTranslation()
  const number = check.openPoint!
  const code = aboutCode(check)
  return (
    <p className="min-w-0 text-foreground/70 wrap-anywhere" data-rule-checks-disagree={number}>
      {!code && <>{t('specs.ruleChecks.last.disagree')} </>}
      <ShellLink href={openPointPath(place.orgSlug, place.projectKey, number)} className="underline underline-offset-2">{t(code ? 'specs.ruleChecks.last.codePoint' : 'specs.ruleChecks.last.point')}</ShellLink>
    </p>
  )
}

/** `isMore`: a sample of rules waits still, below; then it thanks, and does not say that nothing waits. */
export function NothingWaits({ counts, sending, isMore = false, headingRef, onAnswers }: { counts: MyRuleChecks['counts']; sending: number; isMore?: boolean; headingRef?: React.Ref<HTMLHeadingElement>; onAnswers(): void }) {
  const { t, i18n } = useTranslation()
  const done = counts.answered > 0
  const thanks = t('specs.ruleChecks.empty.thanks', { count: counts.answered, answered: formatNumber(counts.answered, { locale: i18n.language || 'en' }) })
  return (
    <ProjectEmpty icon={CheckCheck} data-rule-checks-empty={done ? 'done' : 'none'}>
      <h2 ref={headingRef} tabIndex={-1} className="text-label-lg font-semibold outline-none">{sending > 0 ? t('specs.ruleChecks.empty.storing') : done && isMore ? thanks : t(done ? 'specs.ruleChecks.empty.done' : 'specs.ruleChecks.empty.none')}</h2>
      {!isMore && <p className="max-w-xl text-label-sm text-foreground/70">{done ? thanks : t('specs.ruleChecks.empty.how')}</p>}
      {done && <SecondaryButton onClick={onAnswers} data-rule-checks-see-answers="">{t('specs.ruleChecks.empty.see')}</SecondaryButton>}
    </ProjectEmpty>
  )
}

/** OLD-5: samples of rules that the person was asked to grade: that is done on the page of the old system, so this one leads there. */
export function SamplesToGrade({ samples, place }: { samples: MyRuleChecks['samples']; place: CheckPlace }) {
  const { t, i18n } = useTranslation()
  if (samples.length === 0) return null
  return (
    <ul role="list" className={`${SPECS_PANEL} divide-y divide-border`} data-rule-checks-samples={samples.length}>
      {samples.map((s) => (
        <li key={s.sampleId} className="flex min-w-0 flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between" data-rule-checks-sample={s.waiting}>
          <div className="flex min-w-0 flex-col gap-1">
            <h2 className="text-label font-semibold">{t(s.size !== undefined && s.size > s.waiting ? 'specs.ruleSamples.waiting.titleOf' : 'specs.ruleSamples.waiting.title', { count: s.waiting, number: formatNumber(s.waiting, { locale: i18n.language || 'en' }), size: formatNumber(s.size ?? 0, { locale: i18n.language || 'en' }) })}</h2>
            <p id={`sample-${s.sampleId}`} className="text-label-sm text-foreground/70 wrap-anywhere">{t('specs.ruleSamples.waiting.how', { name: s.systemName })}</p>
          </div>
          <ShellLink href={oldSystemStepPath(place.orgSlug, place.projectKey, s.systemId, 'experts')} className={`${SECONDARY_BUTTON_CLASS} w-fit shrink-0`} aria-describedby={`sample-${s.sampleId}`} data-rule-checks-grade="">{t('specs.ruleSamples.waiting.go')}</ShellLink>
        </li>
      ))}
    </ul>
  )
}

const SUGGESTION_WORDS = {
  pending: 'specs.ruleChecks.mine.pending',
  accepted: 'specs.ruleChecks.mine.accepted',
  rejected: 'specs.ruleChecks.mine.rejected',
  outdated: 'specs.ruleChecks.mine.outdated',
  withdrawn: null,
} as const

/** One answer of the person's, with what became of it. */
export function AnswerRow({ check, place, onChange }: { check: RuleCheck; place: CheckPlace; onChange: ((check: RuleCheck) => void) | null }) {
  const { t, i18n } = useTranslation()
  const answer = check.answer!
  const suggested = check.suggestion ? SUGGESTION_WORDS[check.suggestion.status] : null
  return (
    <li className="flex min-w-0 flex-col gap-1.5 p-4 text-label-sm sm:flex-row sm:items-start sm:justify-between sm:gap-4" data-rule-answer={check.id} data-rule-answer-state={answer.state}>
      <div className="flex min-w-0 flex-col gap-1">
        <p className="min-w-0 text-label font-medium wrap-anywhere" dir="auto">{answer.wording}</p>
        <p className="min-w-0 wrap-anywhere">{t('specs.ruleChecks.mine.answered', { answer: t(ANSWER_WORDS[answer.state]), date: formatDate(answer.at, { locale: i18n.language || 'en' }) })}</p>
        {answer.right && <p className="min-w-0 border-s-2 border-border ps-2 wrap-anywhere" dir="auto">{answer.right}</p>}
        {suggested && <p className="min-w-0 text-foreground/70 wrap-anywhere" data-rule-answer-suggestion={check.suggestion!.status}>{t(suggested)}</p>}
        {check.changed?.from != null && <p className="min-w-0 text-foreground/70 wrap-anywhere" data-rule-answer-changed="">{t('specs.ruleChecks.mine.changed')} <span dir="auto">{check.rule.text}</span></p>}
        {check.openPoint !== null && <Disagree place={place} check={check} />}
        <p className="min-w-0 text-foreground/70 wrap-anywhere" dir="auto">{check.feature.title}</p>
      </div>
      {onChange && <SecondaryButton className="w-fit shrink-0" onClick={() => onChange(check)} aria-label={t('specs.ruleChecks.mine.changeOf', { rule: answer.wording })} data-rule-answer-change="">{t('specs.ruleChecks.last.change')}</SecondaryButton>}
    </li>
  )
}

function MyAnswers({ client, org, project, place, version, onChange }: { client: SpecsClient; org: CurrentOrg; project: SpecProjectDetail; place: CheckPlace; version: number; onChange: ((check: RuleCheck) => void) | null }) {
  const { t } = useTranslation()
  const [list, store] = usePagedList<RuleCheck>(`rule-answers:${project.id}`, (cursor) => client.call('specs.ruleChecks.mine', { params: { orgId: org.orgId, projectId: project.id }, query: { show: 'answered', limit: 50, ...(cursor ? { cursor } : {}) } }))
  const first = useRef(version)
  useEffect(() => {
    if (first.current !== version) void store.refresh()
  }, [store, version])
  if (list.status === 'loading') return <SkeletonRows rows={4} label={t('specs.ruleChecks.mine.loading')} />
  if (list.status === 'error' && list.items.length === 0) return <SpecsProblemNotice problem={checkProblem(list.error)} onRetry={() => void store.load()} />
  if (list.items.length === 0) return <p className="text-label-sm text-foreground/70" data-rule-answers="0">{t('specs.ruleChecks.mine.none')}</p>
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <ul role="list" className={`${SPECS_PANEL} divide-y divide-border`} aria-label={t('specs.ruleChecks.mine.title')} data-rule-answers={list.items.length}>
        {list.items.map((check) => <AnswerRow key={check.id} check={check} place={place} onChange={onChange} />)}
      </ul>
      {list.error !== null && <SpecsProblemNotice problem={checkProblem(list.error)} />}
      {list.hasMore && <SecondaryButton className="self-center" onClick={() => void store.loadMore()} disabled={list.loadingMore} aria-disabled={list.loadingMore} data-rule-answers-more="">{t(list.loadingMore ? 'specs.ruleChecks.mine.loading' : 'specs.ruleChecks.mine.more')}</SecondaryButton>}
    </div>
  )
}

type Show = 'waiting' | 'answered'
/** What the page shows, and whether the rules come before the questions to an expert. */
interface Shown { show: Show; rulesFirst: boolean }
const shownIn = (search: string): Shown => ({ show: new URLSearchParams(search).get('show') === 'answered' ? 'answered' : 'waiting', rulesFirst: asksForRulesFirst(search) })
const searchOfShown = ({ show, rulesFirst }: Shown): string => (show === 'answered' ? '?show=answered' : rulesFirst ? '?first=rules' : '')

/** What a screen reader hears after an answer was stored, or came back. */
function saidOf(queue: Queue, t: ReturnType<typeof useTranslation>['t']): string {
  if (queue.note?.kind === 'gone') return t('specs.ruleChecks.gone')
  return queue.note?.check.answer ? `${t('specs.ruleChecks.said', { answer: t(storedWords(queue.note)) })} ${t('specs.ruleChecks.left', { count: queue.counts.waiting })}` : ''
}

function RuleChecks({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t } = useTranslation()
  const me = useSession().session?.user.id ?? ''
  const writing = useRef(false)
  const isWriting = useCallback(() => writing.current, [])
  const { status, queue, answer, reopen, keep, reload } = useRuleQueue(client, org.orgId, project.id, isWriting)
  const [{ show, rulesFirst }, setShown] = useInAddress(shownIn, searchOfShown)
  const setShow = (next: Show) => setShown((now) => ({ ...now, show: next }))
  const setRulesFirst = (next: boolean) => setShown((now) => ({ ...now, rulesFirst: next }))
  const [keysOn, setKeysOn] = useState(keysAreOn)
  const [people, setPeople] = useState<PeopleLoad | null>(null)
  const emptyHeading = useRef<HTMLHeadingElement>(null)
  /** The next rule takes the focus: the person did something that brought it. */
  const acted = useRef(false)
  const shown = useRef<string | null>(null)
  const place: CheckPlace = { orgSlug: org.slug, projectKey: project.key }
  const mayAnswer = projectAllows(project, 'document.suggest')
  const asking = useFlag('specs.expert_interviews', org.orgId)
  const my = useMyExpertQuestions({ client, org, project, on: asking })
  const mine = my.state.status === 'ready' ? my.state.data : null
  // once somebody was asked here, the last answer is followed by a word of thanks
  const wasAsked = useRef(false)
  if (mine && asksNow(mine)) wasAsked.current = true
  const questionsFirst = asking && !rulesFirst && (mine ? asksNow(mine) || mine.reading : my.state.status === 'loading')
  const [check] = queue.items
  const aboutQuestions = show === 'waiting' && mine !== null && !rulesFirst && (asksNow(mine) || mine.reading || (wasAsked.current && !check))

  const needPeople = useCallback(() => {
    setPeople((now) => {
      if (now && now.status !== 'error') return now
      loadOrgPeople(client, org.orgId).then((value) => setPeople({ status: 'ready', value }), (error) => setPeople({ status: 'error', error }))
      return { status: 'loading' }
    })
  }, [client, org.orgId])
  const onWriting = useCallback((now: boolean) => {
    writing.current = now
  }, [])
  /** What was begun for a rule, by its id: it is there again after a look at **Answered** or at the questions. */
  const begun = useRef(new Map<string, Draft>())
  const checkId = check?.id
  const onDraft = useCallback((draft: Draft | null) => {
    if (checkId === undefined) return
    if (draft) begun.current.set(checkId, draft)
    else begun.current.delete(checkId)
  }, [checkId])

  const nothing = status === 'ready' && !check
  useEffect(() => {
    if (nothing && acted.current) emptyHeading.current?.focus()
  }, [nothing])
  // whether the rule that is about to appear takes the focus: after an answer, or when the one that had it is gone
  const focus = acted.current || (shown.current !== null && shown.current !== check?.id && typeof document !== 'undefined' && isFocusLost())
  useEffect(() => {
    shown.current = check?.id ?? null
    if (check) acted.current = false
  }, [check])

  const change = (before: RuleCheck) => {
    acted.current = true
    setShow('waiting')
    reopen(before)
  }
  const choice = (value: Show, label: string) => (
    <button
      type="button"
      aria-pressed={show === value}
      onClick={() => setShow(value)}
      className={`min-h-9 rounded-lg px-3 py-1.5 text-label-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${show === value ? 'bg-accent-tint text-accent' : 'text-muted-foreground hover:bg-fill-hover hover:text-foreground'}`}
      data-rule-checks-show={value}
    >
      {label}
    </button>
  )
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="features" title={t(aboutQuestions ? 'specs.expertInterviews.title' : 'specs.ruleChecks.title')}>
      <div className="mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-4" data-rule-checks={typeof status === 'string' ? status : 'error'}>
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div role="group" aria-label={t('specs.ruleChecks.show')} className="flex min-w-0 flex-wrap gap-1">
            {choice('waiting', t('specs.ruleChecks.showWaiting'))}
            {choice('answered', t('specs.ruleChecks.showAnswered'))}
          </div>
          {readsRecords(project) && <ShellLink href={ruleCheckProgressPath(org.slug, project.key)} className="text-label-sm text-foreground/70 underline underline-offset-2 hover:text-accent" data-rule-checks-progress-link="">{t('specs.ruleChecks.toProgress')}</ShellLink>}
        </div>
        <p role="status" className="sr-only" data-rule-checks-said="">{saidOf(queue, t)}</p>
        {show === 'waiting' && asking && my.state.status === 'error' && <QuestionsLoading my={my} />}
        {show === 'waiting' && asking && mine && (mine.from !== null || wasAsked.current) && (rulesFirst && asksNow(mine) ? (
          <button type="button" className="w-fit rounded-sm text-start text-label-sm underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" onClick={() => setRulesFirst(false)} data-expert-back="">{t('specs.expertInterviews.goOn', { count: mine.questions.length + mine.statements.length })}</button>
        ) : (
          <ExpertQuestions client={client} org={org} project={project} mine={mine} mayAnswer={mayAnswer} onRulesFirst={queue.items.length > 0 ? () => setRulesFirst(true) : null} onMine={my.set} onRefresh={my.refresh} />
        ))}
        {show === 'answered' && mine && <MyAnswersToQuestions answered={mine.answered} busy={false} onChange={null} />}
        {show === 'answered' ? (
          <MyAnswers client={client} org={org} project={project} place={place} version={queue.clock} onChange={mayAnswer ? change : null} />
        ) : questionsFirst && !mine ? (
          <QuestionsLoading my={my} />
        ) : questionsFirst ? null : status === 'loading' ? (
          <SkeletonRows rows={5} label={t('specs.ruleChecks.loading')} />
        ) : status !== 'ready' ? (
          <SpecsProblemNotice problem={checkProblem(status.error)} onRetry={reload} />
        ) : (
          <>
            {check && mayAnswer && <p className="text-label-sm text-foreground/70">{t('specs.ruleChecks.intro')}</p>}
            {(check || queue.samples.length === 0) && <QueueProgress counts={queue.counts} sending={queue.sending.size} />}
            {check ? (
              <RuleCard
                key={`${check.id}:${queue.returned.has(check.id) ? 'back' : ''}`}
                check={check}
                back={queue.returned.get(check.id) ?? null}
                mayAnswer={mayAnswer}
                keysOn={keysOn}
                people={people ?? { status: 'loading' }}
                me={me}
                featureHref={featurePath(org.slug, project.key, check.feature.name)}
                code={
                  <>
                    <RuleCode client={client} orgId={org.orgId} projectId={project.id} check={check} />
                    <HandbookOfCheck source={{ client, orgId: org.orgId, projectId: project.id }} ruleId={check.rule.id} at={{ orgSlug: org.slug, projectKey: project.key }} />
                  </>
                }
                focus={focus}
                begun={begun.current.get(check.id)}
                onDraft={onDraft}
                onAnswer={(body) => {
                  acted.current = true
                  begun.current.delete(check.id)
                  answer(check, body)
                }}
                onWriting={onWriting}
                onNeedPeople={needPeople}
                onKeep={check.answer ? () => {
                  acted.current = true
                  keep(check.id)
                } : null}
              />
            ) : (wasAsked.current || queue.samples.length > 0) && queue.counts.answered === 0 && queue.sending.size === 0 ? null : (
              <NothingWaits counts={queue.counts} sending={queue.sending.size} isMore={queue.samples.length > 0} headingRef={emptyHeading} onAnswers={() => setShow('answered')} />
            )}
            {queue.note && <LastAnswer note={queue.note} place={place} onChange={mayAnswer && queue.note.check.answer ? change : null} />}
            <SamplesToGrade samples={queue.samples} place={place} />
            {check && mayAnswer && (
              <label className="flex w-fit min-w-0 items-start gap-2 text-label-sm text-foreground/70 [@media(pointer:coarse)]:hidden">
                <input
                  type="checkbox"
                  className="mt-0.5 shrink-0"
                  checked={keysOn}
                  onChange={(event) => {
                    setKeysOn(event.target.checked)
                    keepKeys(event.target.checked)
                  }}
                  data-rule-checks-keys=""
                />
                <span className="min-w-0 wrap-anywhere">{t('specs.ruleChecks.keys')}</span>
              </label>
            )}
          </>
        )}
      </div>
    </ProjectFrame>
  )
}

export default function RuleChecksPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <RuleChecks key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}
