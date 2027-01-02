/**
 * One piece of work of the agent (DRF-1): what it did step by step, what it cost, what it asks, and what it drafted, in groups that belong together. Stop stands in the head of the page, as
 * long as there is something to stop.
 */
import { Bot, Check, Circle, Clock, LoaderCircle, Minus, Square } from 'lucide-react'
import { startTransition, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { type CompanyMapDraftGroup, type CompanyMapDraftQuestion, type CompanyMapDraftRun, MAP_DRAFT_UNKNOWN, memberAllows } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { Refused } from '../../../cloud/data/parts'
import { formatNumber } from '../../../format'
import { DangerButton, Notice, PrimaryButton, SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../../pages/page-parts'
import type { CurrentOrg } from '../../../shell/OrgRoute'
import { ShellLink } from '../../../shell/ShellLink'
import { CARD, SECTION_TITLE } from '../../../studio/layout'
import { useMapText } from '../../../studio/ontology/map-text'
import { LINK } from '../../../studio/ontology/parts'
import { KIND_ICON } from '../../../studio/ontology/entry-name'
import { CHIP, useRowWords } from '../../Chips'
import { InHead } from '../../in-head'
import { mapPath } from '../../paths'
import { BroughtNames, useSourceName } from '../../sources'
import { valueInWords } from '../../versions/words'
import { LeftOver } from './LeftOver'
import { AboutIt, Papers } from './papers'
import { draftProblem } from './problem'
import { answeredQuestions, answerWords, becauseWords, costWords, isActive, openQuestions, optionWords, progressOf, questionWords, readNone, stateWords, stepLines, type StepLine, titleWords, whyWords } from './run-words'
import { choicesOf, choiceWords, daysWords, howWords } from './number-words'
import { Numbers } from './Numbers'
import { TONES } from './tones'
import type { RunState } from './use-runs'

export function RunChip({ run }: { run: Parameters<typeof stateWords>[1] }) {
  const { t } = useTranslation()
  const { text, tone } = stateWords(t, run)
  return <span className={`${CHIP} ${TONES[tone]}`} data-run-state={run.state}>{text}</span>
}

export function RunView({ run, state, org, isFirst }: { run: CompanyMapDraftRun; state: RunState; org: CurrentOrg; /** It was opened by its own address, or begun just now: the name of it gets the focus. */ isFirst: boolean }) {
  return (
    <BroughtNames value={run.sources}><div className="grid min-w-0 items-start gap-4 min-[68rem]:grid-cols-[minmax(0,1fr)_27rem] min-[68rem]:grid-rows-[auto_1fr]" data-draft-run={run.id} data-openings={run.openDrafts}>
      {run.may.stop && <InHead><DangerButton className="min-h-9 gap-1.5" disabled={state.stop.busy} onClick={state.stop.press} data-stop-draft=""><Square aria-hidden="true" className="size-4" /><Words of="companyMap.agent.stop" /></DangerButton></InHead>}
      <RunCard run={run} stopError={state.stop.error} isFirst={isFirst} />
      <div className="flex min-w-0 flex-col gap-4 min-[68rem]:row-span-2">
        <Papers run={run} org={org} />
        <Asks run={run} orgId={org.orgId} answer={state.answer} />
        <NothingCounts run={run} />
      </div>
      <div className="flex min-w-0 flex-col gap-4">
        <Numbers run={run} slug={org.slug} orgId={org.orgId} onAnswer={run.may.answer ? toQuestion : null} />
        <Groups run={run} org={org} />
        <LeftOver run={run} />
      </div>
    </div></BroughtNames>
  )
}
/** The question stands beside the numbers, or far below them on a phone. */
function toQuestion(id: string): void {
  const question = document.querySelector<HTMLElement>(`[data-question="${CSS.escape(id)}"]`)
  question?.scrollIntoView({ block: 'center' })
  question?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true })
}
function Words({ of }: { of: string }) { return <>{useTranslation().t(of)}</> }

const STEP_ICON = { done: Check, now: LoaderCircle, later: Clock, not: Minus } as const
function RunCard({ run, stopError, isFirst }: { run: CompanyMapDraftRun; stopError: unknown; isFirst: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { if (isFirst) heading.current?.focus() }, [isFirst, run.id])
  const active = isActive(run)
  const why = whyWords(t, run)
  const progress = progressOf(run)
  const name = titleWords(t, run)
  return (
    <section aria-labelledby={id} className={CARD} data-run-card="">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
        <div className="flex min-w-0 items-start gap-3">
          <Bot aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
          <h2 id={id} ref={heading} tabIndex={-1} className={`${SECTION_TITLE} min-w-0 wrap-anywhere`}>{name}</h2>
        </div>
        <span role="status"><RunChip run={run} /></span>
        <p className="ms-auto text-label-sm text-secondary tabular-nums" data-run-cost={run.usd ?? ''}>{costWords(t, run)}</p>
      </div>
      {active && (
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-border" role="progressbar" aria-label={name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
          <div className="h-full rounded-full bg-accent transition-[width] motion-reduce:transition-none" style={{ width: `${progress}%` }} />
        </div>
      )}
      <ol role="list" className="flex min-w-0 flex-col gap-2 text-label-sm" data-run-steps="">{stepLines(t, run).map((line) => <Step key={line.do} line={line} isPaused={run.pause !== null || run.state === 'asking'} />)}</ol>
      {why !== null && <Notice tone="info"><p data-run-why={run.why ?? run.pause?.why ?? run.state}>{why}</p></Notice>}
      <Refused error={stopError} describe={draftProblem} />
    </section>
  )
}
function Step({ line: { do: what, is, text }, isPaused }: { line: StepLine; isPaused: boolean }) {
  const { t } = useTranslation()
  const Icon = is === 'now' && isPaused ? Clock : STEP_ICON[is]
  return (
    <li className={`flex min-w-0 items-start gap-2 ${is === 'later' || is === 'not' ? 'text-secondary' : ''}`} data-run-step={what} data-is={is}>
      <Icon aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${is === 'done' ? 'text-success' : is === 'now' && !isPaused ? 'text-accent motion-safe:animate-spin' : 'text-secondary'}`} />
      <span className="min-w-0 wrap-anywhere">{text}<span className="sr-only"> ({t(`companyMap.agent.step.is.${is}`)})</span></span>
    </li>
  )
}

/** What it cannot know by itself. It goes on with the rest meanwhile. */
function Asks({ run, orgId, answer }: { run: CompanyMapDraftRun; orgId: string; answer: RunState['answer'] }) {
  const { t } = useTranslation()
  const id = useId()
  const heading = useRef<HTMLHeadingElement>(null)
  const active = isActive(run)
  const open = active ? openQuestions(run) : []
  const answered = answeredQuestions(run)
  // the buttons go away with the question: whoever pressed one goes on at the next
  const pressed = useRef(false)
  const count = open.length
  useEffect(() => {
    if (!pressed.current || answer.busy) return
    pressed.current = false
    heading.current?.focus()
  }, [count, answer.busy])
  if (count === 0 && answered.length === 0) return null
  return (
    <section aria-labelledby={id} className={CARD} data-asks={count}>
      <h2 id={id} ref={heading} tabIndex={-1} className={SECTION_TITLE}>{t(count === 0 ? 'companyMap.agent.asks.asked' : 'companyMap.agent.asks.title')}</h2>
      {count > 1 && <p className="text-label-sm text-secondary">{t('companyMap.agent.asks.many', { count, number: formatNumber(count) })}</p>}
      <ul role="list" className="flex min-w-0 flex-col gap-4 empty:hidden">
        {open.map((question) => <Question key={question.id} question={question} run={run} orgId={orgId} mayAnswer={run.may.answer} busy={answer.busy} error={answer.of === question.id ? answer.error : null} onAnswer={(said) => { pressed.current = true; answer.press(question.id, said) }} />)}
      </ul>
      {count > 0 && <p className="text-label-sm text-secondary">{t(run.may.answer ? 'companyMap.agent.asks.goesOn' : 'companyMap.agent.asks.mayNot')}</p>}
      {answered.length > 0 && <ul role="list" className="flex min-w-0 flex-col gap-2 border-t border-border pt-3 text-label-sm first:border-t-0" data-answered={answered.length}>{answered.map((question) => <Answered key={question.id} question={question} run={run} />)}</ul>}
    </section>
  )
}
function Question({ question, run, orgId, mayAnswer, busy, error, onAnswer }: { question: CompanyMapDraftQuestion; run: CompanyMapDraftRun; orgId: string; mayAnswer: boolean; busy: boolean; error: unknown; onAnswer(answer: string): void }) {
  const { t } = useTranslation()
  const nameOf = useSourceName()
  const id = useId()
  const because = becauseWords(t, question)
  return (
    <li className="flex min-w-0 flex-col gap-2" data-question={question.id} data-asks-about={question.asks}>
      <p id={id} className="text-label wrap-anywhere">{questionWords(t, question, nameOf, run)}</p>
      {because !== '' && <p id={`${id}-why`} className="text-label-sm text-secondary wrap-anywhere">{because}</p>}
      {question.asks === 'which_number' && <Choices question={question} run={run} />}
      {question.asks === 'limit' && question.rows === null && choicesOf(question, run).map((number) => <bdi key={number.id} className="block font-mono text-label-sm text-secondary wrap-anywhere" data-limit-of="">{howWords(t, number)}</bdi>)}
      {question.papers.length > 0 && <ul role="list" className="flex min-w-0 flex-col gap-2">{question.papers.map((paper, at) => <AboutIt key={at} paper={paper} orgId={orgId} />)}</ul>}
      {mayAnswer && (
        <div role="group" aria-labelledby={id} aria-describedby={because === '' ? undefined : `${id}-why`} className="flex min-w-0 flex-wrap gap-2">
          {question.options.map(({ id: option, text }, at) => {
            const Button = at === 0 && question.asks === 'which_table' ? PrimaryButton : SecondaryButton
            return <Button key={option} disabled={busy} onClick={() => onAnswer(option)} className="min-h-9 max-w-full text-start wrap-anywhere pointer-coarse:min-h-11" data-answer={option}>{optionWords(t, question, { id: option, text }, run)}</Button>
          })}
          <SecondaryButton disabled={busy} onClick={() => onAnswer(MAP_DRAFT_UNKNOWN)} className="min-h-9 pointer-coarse:min-h-11" data-answer={MAP_DRAFT_UNKNOWN}>{t('companyMap.agent.asks.unknown')}</SecondaryButton>
        </div>
      )}
      <Refused error={error} describe={draftProblem} />
    </li>
  )
}
/** What each of them gave for the same days, and how it is counted, so that somebody can tell which one they mean. */
function Choices({ question, run }: { question: CompanyMapDraftQuestion; run: CompanyMapDraftRun }) {
  const { t } = useTranslation()
  const numbers = choicesOf(question, run)
  const days = new Set(numbers.map(daysWords))
  return (
    <div className="flex min-w-0 flex-col gap-2 text-label-sm" data-choices={numbers.length}>
      <ul role="list" className="flex min-w-0 flex-col gap-2">
        {numbers.map((number) => (
          <li key={number.id} className="min-w-0 wrap-anywhere">
            <span className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3"><bdi className="font-semibold">{choiceWords(t, number, numbers)}</bdi>{number.tried?.value && <span className="tabular-nums">{valueInWords(number.tried.value, number.unit)}</span>}</span>
            <bdi className="block font-mono text-secondary">{howWords(t, number)}</bdi>
          </li>
        ))}
      </ul>
      {days.size === 1 && !days.has(null) && <p className="text-secondary">{[...days][0]}</p>}
    </div>
  )
}
function Answered({ question, run }: { question: CompanyMapDraftQuestion; run: CompanyMapDraftRun }) {
  const { t } = useTranslation()
  const nameOf = useSourceName()
  return (
    <li className="min-w-0 wrap-anywhere" data-answered-question={question.answer ?? ''}>
      <span className="text-secondary">{questionWords(t, question, nameOf, run)}</span>{' '}
      <span>{t('companyMap.agent.asks.said', { name: question.answeredBy?.name ?? t('companyMap.agent.somebody'), answer: answerWords(t, question, run) })}</span>
    </li>
  )
}

function NothingCounts({ run }: { run: CompanyMapDraftRun }) {
  const { t } = useTranslation()
  if (!isActive(run) && run.openDrafts === 0) return null
  return <p className="rounded-xl border border-border bg-sunken p-4 text-label-sm" data-nothing-counts=""><strong className="font-semibold">{t('companyMap.agent.note.title')}</strong> {t('companyMap.agent.note.text')}</p>
}

/** So many are seen at once in a group. */
const SHOWN = 6
/** So many groups are drawn with the page, and those below them right after it. */
const AT_ONCE = 8
function Groups({ run, org }: { run: CompanyMapDraftRun; org: CurrentOrg }) {
  const { t } = useTranslation()
  const id = useId()
  const [isDrawn, setDrawn] = useState(run.groups.length <= AT_ONCE)
  useEffect(() => startTransition(() => setDrawn(true)), [])
  return (
    <section aria-labelledby={id} className={CARD} data-run-groups={run.groups.length}>
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id={id} className={SECTION_TITLE}>{t('companyMap.agent.groups.title')}</h2>
        {run.drafts > 0 && <p className="text-label-sm text-secondary tabular-nums">{t('companyMap.agent.groups.open', { open: formatNumber(run.openDrafts), all: formatNumber(run.drafts) })}</p>}
      </div>
      {run.groups.length === 0 && <p className="text-label-sm text-secondary">{t(isActive(run) ? 'companyMap.agent.groups.notYet' : run.state !== 'done' ? 'companyMap.agent.groups.nothing' : run.sources.length === 0 && readNone(run) ? 'companyMap.agent.groups.nothing' : run.papers.length > 0 && run.papers.every(({ used }) => used === 0) && run.sources.length === 0 ? 'companyMap.agent.papers.saidNothing' : 'companyMap.agent.groups.nothingNew')}</p>}
      {(isDrawn ? run.groups : run.groups.slice(0, AT_ONCE)).map((group) => <Group key={group.id} group={group} run={run} org={org} />)}
    </section>
  )
}
function Group({ group: { id: part, kind, title, entries }, run, org }: { group: CompanyMapDraftGroup; run: CompanyMapDraftRun; org: CurrentOrg }) {
  const t = useMapText()
  const words = useRowWords()
  const id = useId()
  const [isWhole, setWhole] = useState(false)
  const open = entries.filter(({ isOpen }) => isOpen)
  const mayDecide = memberAllows(org, 'company_map.approve')
  const name = t(`companyMap.agent.group.${kind}`, { title: written(title) })
  const ofGroup = (entry: { kind: string; id: string } | null, isForDecision = false) => mapPath(org.slug, 'entries', String(new URLSearchParams({ ...(isForDecision && { state: 'open' }), draft: run.id, group: part, ...(entry && { entry: `${entry.kind}/${entry.id}` }) })))
  const shown = isWhole ? entries : entries.slice(0, SHOWN)
  const left = entries.length - shown.length
  const [first] = open
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-2 border-t border-border pt-3" data-group={part} data-group-open={open.length}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h3 id={id} className="min-w-0 text-label font-semibold wrap-anywhere">{name}</h3>
        {first
          ? <ShellLink href={ofGroup(first, true)} className={`${SECONDARY_BUTTON_CLASS} min-h-8 text-label-sm pointer-coarse:min-h-11`} data-group-decide="">{t(mayDecide ? 'companyMap.agent.group.decide' : 'companyMap.agent.group.look', { count: open.length, number: formatNumber(open.length) })}<span className="sr-only">: {name}</span></ShellLink>
          : <span className="inline-flex items-center gap-1 text-label-sm text-success"><Check aria-hidden="true" className="size-4" />{t('companyMap.agent.group.done')}</span>}
      </div>
      <ul role="list" className="flex min-w-0 flex-col gap-1.5">
        {shown.map((entry) => {
          const Icon = KIND_ICON[entry.kind] ?? Circle
          return (
            <li key={`${entry.kind}/${entry.id}`} className="flex min-w-0 items-center gap-2 text-label-sm" data-group-entry={`${entry.kind}/${entry.id}`}>
              <Icon aria-hidden="true" className="size-4 shrink-0 text-secondary" />
              {/* one text, so that a long name leaves no room of one letter for the words after it */}
              <span className="min-w-0 wrap-anywhere">
                <ShellLink href={ofGroup(entry)} className={`${LINK} me-2 pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center`}><bdi>{written(entry.title)}</bdi></ShellLink>
                <span className="text-secondary">{words(entry)}</span>
              </span>
              {!entry.isOpen && <span className="ms-auto shrink-0 text-secondary">{t(`studio.map.state.${entry.state}`)}</span>}
            </li>
          )
        })}
      </ul>
      {(left > 0 || isWhole) && entries.length > SHOWN && <button type="button" aria-expanded={isWhole} onClick={() => setWhole(!isWhole)} className={`${LINK} w-fit rounded-sm text-label-sm pointer-coarse:min-h-11`} data-group-more="">{isWhole ? t('companyMap.agent.group.fewer') : t('companyMap.agent.group.more', { count: left, number: formatNumber(left) })}<span className="sr-only">: {name}</span></button>}
    </section>
  )
}
