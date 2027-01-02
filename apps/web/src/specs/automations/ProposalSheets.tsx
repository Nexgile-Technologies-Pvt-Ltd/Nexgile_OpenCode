/**
 * LRN-5: the two sheets of a proposal, each with an address of its own, so that a link, a reload and a second tab show the same:
 *
 * - `?sheet=proposal:<id>`: everything about it, with every line that it changes and the places it rests on, each with its link. Those that the
 *   reader may not open are counted.
 * - `?sheet=proposal-try:<id>`: the skill as it is and as it would be on questions that people asked before, side by side. What it costs is said
 *   before, and nothing is written. While a try runs it is asked for every few seconds.
 *
 * Both show what was decided meanwhile, and both have the buttons that decide.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { createIdempotencyKey, type LearningPlace, type SkillProposalSummary, type SkillTry, type SkillTryAnswer, type SkillTryView } from '@nexgile/platform-client'
import { LoaderCircle } from 'lucide-react'
import { relativeTime } from '../../cloud/agents/relative-time'
import { formatNumber } from '../../format'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { AnswerMarkdown } from '../agent/chat/AnswerMarkdown'
import { useWithoutPrice, WithoutPrice } from '../agent/without-price'
import { useWhoCan } from '../components/only-read'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { PieceButton, usePiecePresses } from '../components/piece-actions'
import { SheetLink, SideSheet, type SheetContent } from '../components/SideSheet'
import { SPECS_LINK_ACTION, SPECS_LINK_WRAP } from '../components/specs-styles'
import type { SheetRef } from '../components/sheet-address'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { AUTOMATIONS_REFRESH_MS, usdWords } from './model'
import { allLines, ANSWER_KEYS, answerProblemKey, answersThere, canTry, decideProblem, EVENT_KEYS, placeLink, proposalOfSheet, proposalSheet, titleOf, TRY_HINDER_KEYS, triedKey, TRY_REFRESH_MS, type ProposalPlace, type Say } from './proposals-model'
import { ChangeLines, ProposalActs, ProposalWhy } from './ProposalParts'
import type { Proposals, WholeProposal } from './use-proposals'

const HEADING = 'text-label font-semibold outline-none'

export interface ProposalSheetsProps {
  /** The sheet of the address, or null. */
  sheet: SheetRef | null
  proposals: Proposals
  /** The list that the person came from: its neighbours are one key away. */
  neighbours: readonly SkillProposalSummary[]
  canDecide: boolean
  orgId: string
  projectId: string
  at: ProposalPlace
  now: number
  client: SpecsClient
}

export function ProposalSheets(p: ProposalSheetsProps) {
  const { t } = useTranslation()
  const { sheet, proposals } = p
  const open = proposalOfSheet(sheet)
  const id = open?.id
  const { read } = proposals
  useEffect(() => {
    if (id) void read(id)
  }, [id, read])
  usePeriodicRefresh(() => {
    if (id && !proposals.busy.has(id)) void read(id)
  }, AUTOMATIONS_REFRESH_MS)
  if (!sheet || !open) return null
  const whole: WholeProposal = proposals.whole[open.id] ?? { status: 'loading' }
  const is: SheetContent = whole.status === 'ready' ? 'ready' : whole.status === 'error' ? { problem: whole.problem, onRetry: () => void read(open.id) } : whole.status
  const proposal = whole.status === 'ready' ? whole.proposal : null
  const say: Say = (key, values) => t(key, values)
  const title = proposal ? titleOf(proposal, say) : t('specs.automations.learned.title.one')
  const here = p.neighbours.findIndex((n) => n.id === open.id)
  const to = (n: SkillProposalSummary | undefined): SheetRef | null => (n ? proposalSheet(n.id) : null)
  const acts = proposal && <ProposalActs key={proposal.id} proposal={proposal} canDecide={p.canDecide} at={p.at} now={p.now} proposals={proposals} withTry={!open.isTry} />
  return (
    <SideSheet
      sheet={sheet}
      title={open.isTry ? t('specs.automations.learned.try.title', { title }) : title}
      is={is}
      startWidth={open.isTry ? 'wide' : 'half'}
      {...(here >= 0 && !open.isTry ? { before: to(p.neighbours[here - 1]), after: to(p.neighbours[here + 1]) } : {})}
    >
      {proposal && (
        <div className="flex min-w-0 flex-col gap-5 px-4 py-4 sm:px-5" data-proposal-sheet={open.isTry ? 'try' : 'whole'}>
          <section className="flex min-w-0 flex-col gap-2">
            <ProposalWhy proposal={proposal} />
            <ChangeLines lines={allLines(proposal)} />
            {!open.isTry && acts}
          </section>
          {open.isTry ? <TryPart key={proposal.id} {...p} proposal={proposal} acts={acts} /> : <Places evidence={proposal.evidence} hidden={proposal.hidden} at={p.at} now={p.now} />}
          {open.isTry && (
            <SheetLink sheet={proposalSheet(proposal.id)} isInside className={`${SPECS_LINK_ACTION} self-start text-label-sm`}>{t('specs.automations.learned.where')}</SheetLink>
          )}
        </div>
      )}
    </SideSheet>
  )
}

// ── where it comes from ───────────────────────────────────────────────────────

function Places({ evidence, hidden, at, now }: { evidence: readonly LearningPlace[]; hidden: number; at: ProposalPlace; now: number }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-2" data-proposal-places={evidence.length}>
      <h3 id={id} className={HEADING}>{t('specs.automations.learned.whereTitle')}</h3>
      {evidence.length > 0 && (
        <ul className="flex min-w-0 flex-col divide-y divide-border border-y border-border text-label-sm">
          {evidence.map((place, n) => {
            const href = placeLink(place, at)
            const title = place.title.trim() || t('specs.automations.learned.untitled')
            return (
              <li key={n} className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 py-2" data-proposal-place={place.kind}>
                {href ? <ShellLink href={href} className={SPECS_LINK_WRAP}>{title}</ShellLink> : <span className="min-w-0 wrap-anywhere">{title}</span>}
                <span className="text-foreground/70">{t('specs.automations.learned.event.line', { event: t(EVENT_KEYS[place.event]), when: relativeTime(place.at, now, locale) ?? '' })}</span>
              </li>
            )
          })}
        </ul>
      )}
      {hidden > 0 && <p className="text-label-sm text-foreground/70" data-proposal-hidden={hidden}>{t('specs.automations.learned.hidden', { count: hidden })}</p>}
    </section>
  )
}

// ── a try ─────────────────────────────────────────────────────────────────────

type TryState = { status: 'loading' } | { status: 'error'; problem: SpecsProblem } | { status: 'ready'; view: SkillTryView }

function TryPart({ proposal: p, acts, canDecide, orgId, projectId, at, now, client }: Omit<ProposalSheetsProps, 'sheet'> & { proposal: SkillProposalSummary; acts: React.ReactNode }) {
  const { t, i18n } = useTranslation()
  const who = useWhoCan()
  const locale = i18n.language || 'en'
  const id = useId()
  const presses = usePiecePresses()
  const isUnpriced = useWithoutPrice(projectId)
  const [state, setState] = useState<TryState>({ status: 'loading' })
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const newest = useRef(0)
  const isStarting = useRef(false)
  const proposalId = p.id
  const read = useCallback(async () => {
    const mine = ++newest.current
    try {
      const view = await client.call('specs.skillProposals.tried', { params: { orgId, projectId, proposalId } })
      if (mine === newest.current) setState({ status: 'ready', view })
    } catch (error) {
      if (mine === newest.current) setState((was) => (was.status === 'ready' ? was : { status: 'error', problem: specsProblem(error) }))
    }
  }, [client, orgId, projectId, proposalId])
  // decided, or another text of the skill: what can be tried is another thing now
  useEffect(() => {
    if (!canDecide) return
    const turn = newest
    void read()
    return () => void turn.current++
  }, [read, canDecide, p.state, p.revision])
  const isRunning = state.status === 'ready' && state.view.last?.running === true
  usePeriodicRefresh(() => {
    if (canDecide && !isStarting.current) void read()
  }, isRunning ? TRY_REFRESH_MS : AUTOMATIONS_REFRESH_MS)
  const start = async () => {
    if (isStarting.current) return
    isStarting.current = true
    setProblem(null)
    try {
      const view = await client.call('specs.skillProposals.try', { params: { orgId, projectId, proposalId }, body: {} }, { idempotencyKey: createIdempotencyKey() })
      newest.current++
      setState({ status: 'ready', view })
      focusSoon(() => document.getElementById(`${id}-answers`))
    } catch (error) {
      setProblem(decideProblem(error, p.kind))
      await read()
    } finally {
      isStarting.current = false
    }
  }
  const n = (value: number) => formatNumber(value, { locale })
  if (!canDecide) return <p className="text-label-sm text-foreground/75" data-try-hinder="no_right">{who('specs.automations.learned.try.hinder.noRight')}</p>
  if (state.status === 'loading') return <SkeletonRows rows={4} label={t('specs.automations.learned.try.loading')} />
  if (state.status === 'error') return <SpecsProblemNotice problem={state.problem} onRetry={() => void read()} />
  const { view } = state
  const { last } = view
  const count = view.questions.length
  const isPossible = view.hinder === null && canTry(p, canDecide) && count > 0
  return (
    <>
      <section aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-2" data-try={last ? (last.running ? 'running' : 'done') : 'none'}>
        <h3 id={`${id}-title`} className={HEADING}>{t('specs.automations.learned.try.what')}</h3>
        <p className="text-label-sm text-foreground/80">{t('specs.automations.learned.try.about')}</p>
        {view.hinder !== null && !last?.running && <p className="text-label-sm" data-try-hinder={view.hinder}>{t(TRY_HINDER_KEYS[view.hinder])}</p>}
        <SpecsProblemNotice problem={problem} />
        {isPossible && !last?.running && (
          <>
            {!last && (
              <ol className="flex min-w-0 list-decimal flex-col gap-1 ps-5 text-label-sm" aria-label={t('specs.automations.learned.try.questions')} data-try-questions={count}>
                {view.questions.map((q) => (
                  <li key={q.no} className="min-w-0"><Question {...q} at={at} /></li>
                ))}
              </ol>
            )}
            <p className="text-label-sm" data-try-cost={isUnpriced ? 'unknown' : view.maxCostUsd}>{isUnpriced ? <>{t('specs.automations.learned.try.count', { count, shown: n(count) })} <WithoutPrice of="cost" /></> : t('specs.automations.learned.try.cost', { count, shown: n(count), most: usdWords(view.maxCostUsd) })}</p>
            <div className="flex min-w-0 flex-wrap gap-2">
              <PieceButton action={{ label: t(last ? 'specs.automations.learned.try.again' : 'specs.automations.learned.try.start'), onPress: start }} presses={presses} main={!last} />
            </div>
          </>
        )}
      </section>
      {last && <Answers id={`${id}-answers`} run={last} kind={p.kind} at={at} now={now} />}
      {(last && !last.running) || p.state !== 'waits' ? acts : null}
    </>
  )
}

function Question({ chat, question, at }: { chat: SkillTryView['questions'][number]['chat']; question: string | null; at: ProposalPlace }) {
  const { t } = useTranslation()
  if (question === null || chat === null) return <span className="text-foreground/70">{t('specs.automations.learned.try.chatGone')}</span>
  const href = placeLink({ target: { type: 'item', itemKey: chat.itemKey, shareId: chat.shareId } }, at)
  return (
    <span className="flex min-w-0 flex-col items-start gap-0.5 wrap-anywhere">
      <span className="line-clamp-3 whitespace-pre-line" title={question.length > 200 ? question : undefined}>{question}</span>
      {href && <ShellLink href={href} className={SPECS_LINK_WRAP} aria-label={chat.title.trim() ? t('specs.automations.learned.try.showChat', { key: chat.itemKey, title: chat.title.trim() }) : undefined}>{t('specs.automations.learned.try.chat', { key: chat.itemKey })}</ShellLink>}
    </span>
  )
}

function Answers({ id, run, kind, at, now }: { id: string; run: SkillTry; kind: SkillProposalSummary['kind']; at: ProposalPlace; now: number }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const { there, of } = answersThere(run)
  const words = ANSWER_KEYS[kind === 'new_skill' || kind === 'remove_skill' ? kind : 'change_skill']
  const when = relativeTime(run.startedAt, now, locale) ?? ''
  return (
    <section aria-labelledby={id} className="@container flex min-w-0 flex-col gap-3" data-try-answers={`${there}/${of}`}>
      <h3 id={id} tabIndex={-1} className={HEADING}>{t('specs.automations.learned.try.answers')}</h3>
      <p role="status" className="text-label-sm text-foreground/80">
        {run.running ? t('specs.automations.learned.try.running', { there, of }) : t(triedKey(run), { name: run.startedBy ?? '', when, cost: usdWords(run.costUsd) })}
      </p>
      {run.outdated && <p className="text-label-sm font-medium" data-try-outdated="">{t('specs.automations.learned.try.outdated')}</p>}
      <ol className="flex min-w-0 flex-col gap-4">
        {run.questions.map((q) => (
          <li key={q.no} className="flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-raised p-3" data-try-question={q.no}>
            <h4 className="flex min-w-0 gap-2 text-label-sm font-medium"><span aria-hidden="true">{q.no}.</span><Question {...q} at={at} /></h4>
            <div className="grid min-w-0 gap-3 @xl:grid-cols-2">
              <Answer answer={q.now} title={t(words.now)} which="now" at={at} />
              <Answer answer={q.changed} title={t(words.changed)} which="changed" at={at} />
            </div>
          </li>
        ))}
      </ol>
    </section>
  )
}

function Answer({ answer, title, which, at }: { answer: SkillTryAnswer; title: string; which: 'now' | 'changed'; at: ProposalPlace }) {
  const { t } = useTranslation()
  const problem = answerProblemKey(answer)
  return (
    <div className={`flex min-w-0 flex-col gap-1.5 rounded-lg border px-3 py-2 text-label-sm ${which === 'changed' ? 'border-accent/40' : 'border-border'}`} data-try-answer={which} data-try-state={answer.state}>
      <h5 className="font-semibold">{title}</h5>
      {(answer.state === 'waits' || answer.state === 'works') && (
        <p className="flex items-center gap-2 text-foreground/75">
          {answer.state === 'works' && <LoaderCircle aria-hidden="true" className="size-4 shrink-0 motion-safe:animate-spin" />}
          {t(answer.state === 'works' ? 'specs.automations.learned.try.works' : 'specs.automations.learned.try.waits')}
        </p>
      )}
      {problem && <p className="text-destructive">{t('specs.automations.learned.try.noAnswer')} {t(problem)}</p>}
      {answer.state === 'done' && (answer.text ? <div className="min-w-0 wrap-anywhere"><AnswerMarkdown text={answer.text} citations={[]} place={at} diagrams /></div> : <p className="text-foreground/70">{t('specs.automations.learned.try.chatGone')}</p>)}
    </div>
  )
}
