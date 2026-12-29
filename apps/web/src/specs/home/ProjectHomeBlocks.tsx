/**
 * ACC-3: the project home's blocks above its spec list.
 *
 * - **Ask the agent**: a question box (Enter sends, Shift+Enter starts a new line) that starts a new chat with the
 *   project's agent and opens the drawer on it, and up to six prompt chips for what the project needs next, from
 *   `GET …/spec-projects/:projectId/home` (each only for people with the right to act on it). A chip puts its prompt in
 *   the drawer's box and sends nothing (`home-model.ts`).
 * - **Continue where you left off**: the last five documents and work items the person opened in this project in this
 *   browser (`recent.ts`).
 * - **Needs attention**: the person's approvals to give, documents with suggestions to decide or comments they have not
 *   seen, status proposals of **Check against code**, clauses of a contract that are due (SCP-2), and their blocked work
 *   items; each list shows ten at most and says how many there are.
 * - **Rules of the features** (RUL-2): how many were read in the code, concluded, and confirmed by a person.
 *
 * The views take their data as props (unit tests render them with `react-dom/server`); `useProjectHome` reads the
 * route, again when the page asks (the project's events, the minute's refresh, the person coming back to the tab).
 */
import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { emptyAtOnce, writtenSince } from '@nexgile/ui/after-sending'
import { AGENT_CHAT_LIMITS, type ProjectHome, type ProjectHomePrompt } from '@nexgile/platform-client'
import { relativeTime } from '../../cloud/agents/relative-time'
import { browserTimeZone, formatNumber } from '../../format'
import { PrimaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { specsProblem } from '../specs-errors'
import { toolWords } from '../automations/model'
import { countsWords } from '../feature-rules/certainty'
import { memberQuestionsPath } from '../../guest/paths'
import { featuresPath, requirementsWithoutSourcePath, ruleChecksPath, waitingTextsPath } from '../paths'
import {
  approvalHref,
  attentionTotal,
  automationCallHref,
  blockedHref,
  commentsHref,
  contractClauseHref,
  homeDocumentLabel,
  knownPrompts,
  PHASE_DOCUMENT_KEYS,
  promptHref,
  PROMPT_WORDS,
  proposalHref,
  suggestionsHref,
  type HomePlace,
  urgentFixHref,
} from './home-model'
import { DELIVERY_KEYS, todayOf } from '../demands/model'
import { dayWords } from '../urgent/model'
import { RECENT_SHOWN, type RecentEntry } from './recent'
import { nextQuestion } from './use-agents-at-work'

export type HomeSnapshot =
  | { status: 'loading' }
  | { status: 'error'; error: unknown }
  /** `asked`: the place of its question among those of this tab (`use-agents-at-work.ts`). */
  | { status: 'ready'; home: ProjectHome; error: unknown | null; asked: number }

/** The route's answer for the person, read again with `refresh` (a failed refresh keeps the last answer and says so). */
export function useProjectHome(orgId: string, projectId: string, client: SpecsClient): { snapshot: HomeSnapshot; refresh(): Promise<void> } {
  const [snapshot, setSnapshot] = useState<HomeSnapshot>({ status: 'loading' })
  const generation = useRef(0)
  const refresh = useCallback(async () => {
    const gen = ++generation.current
    const asked = nextQuestion()
    try {
      const home = await client.call('specs.projects.home', { params: { orgId, projectId }, query: { tz: browserTimeZone() ?? 'UTC' } })
      if (gen === generation.current) setSnapshot({ status: 'ready', home, error: null, asked })
    } catch (error) {
      if (gen !== generation.current) return
      setSnapshot(before => (before.status === 'ready' ? { ...before, error } : { status: 'error', error }))
    }
  }, [client, orgId, projectId])
  useEffect(() => {
    // an answer that comes after the page left (or the project changed) is not shown
    const answers = generation
    void refresh()
    return () => {
      answers.current++
    }
  }, [refresh])
  return { snapshot, refresh }
}

export interface HomeAskProps {
  place: HomePlace
  /** The chips that apply (null while the home is read: none shown yet). */
  prompts: readonly string[] | null
  /** `from`: the question box, where the focus goes back when the drawer closes. */
  onAsk(text: string, from: Element | null): Promise<'sent' | 'filled' | 'empty'>
  /** `from`: the chip (a click does not focus a button in every browser). */
  onPrompt(prompt: ProjectHomePrompt, from: Element | null): void
}

/** The question box and the prompt chips. */
export function HomeAsk({ place, prompts, onAsk, onPrompt }: HomeAskProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const [text, setText] = useState('')
  const [asking, setAsking] = useState(false)
  const boxId = useId()
  const box = useRef<HTMLTextAreaElement>(null)
  const hintId = useId()
  const chips = knownPrompts(prompts ?? [])
  const chars = [...text].length
  const tooLong = chars > AGENT_CHAT_LIMITS.messageChars

  // a second Enter before the first question went (key repeat, a double press) asks nothing more
  const inFlight = useRef(false)
  const ask = async () => {
    if (inFlight.current || !text.trim()) return
    inFlight.current = true
    setAsking(true)
    try {
      const outcome = await onAsk(text, box.current)
      // sent, or in the drawer's box now: the home's box is free for the next question
      if (outcome !== 'empty') emptyAtOnce(() => setText(now => writtenSince(text, now)))
    } finally {
      inFlight.current = false
      setAsking(false)
    }
  }
  const onSubmit = (event: FormEvent) => {
    event.preventDefault()
    void ask()
  }
  const onKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    // Enter sends; Shift+Enter is a new line; Enter that ends an input method's composition is the composition's
    if (event.key !== 'Enter' || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    void ask()
  }

  return (
    <section aria-labelledby={`${boxId}-heading`} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4 sm:p-5`} data-home-ask="">
      <h2 id={`${boxId}-heading`} className="text-label-lg font-semibold">{t('specs.project.ask.title')}</h2>
      <form onSubmit={onSubmit} className="grid min-w-0 grid-cols-1 gap-x-3 gap-y-1.5 sm:grid-cols-[minmax(0,1fr)_auto]">
        <div className="contents">
          <label htmlFor={boxId} className="sr-only">{t('specs.project.ask.label')}</label>
          <textarea
            ref={box}
            id={boxId}
            value={text}
            onChange={event => setText(event.target.value)}
            onKeyDown={onKeyDown}
            rows={2}
            placeholder={t('specs.project.ask.placeholder')}
            aria-describedby={hintId}
            className="min-h-[3.5rem] w-full min-w-0 resize-y rounded-md border border-border bg-background px-3 py-2 text-label focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            data-home-question=""
          />
          <p id={hintId} className={`text-label-sm sm:col-span-2 ${tooLong ? 'text-destructive' : 'text-foreground/65'}`} data-home-question-hint="">
            {tooLong ? t('specs.project.ask.tooLong', { chars: formatNumber(chars, { locale }), max: formatNumber(AGENT_CHAT_LIMITS.messageChars, { locale }) }) : t('specs.project.ask.hint')}
          </p>
        </div>
        <PrimaryButton type="submit" disabled={asking || !text.trim()} className="min-h-10 sm:col-start-2 sm:row-start-1 sm:min-w-20 sm:self-center" data-home-send="">
          {t('specs.project.ask.send')}
        </PrimaryButton>
      </form>
      {chips.length > 0 && (
        <ul className="flex flex-wrap gap-2" aria-label={t('specs.project.prompts.label')} data-home-prompts="">
          {chips.map((prompt) => {
            const href = promptHref(prompt, place)
            const words = t(PROMPT_WORDS[prompt].label)
            const chip = 'inline-flex min-h-8 max-w-full items-center rounded-full border border-border px-3 py-1 text-left text-label-sm font-medium hover:bg-foreground/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'
            return (
              <li key={prompt} className="min-w-0 max-w-full">
                {href
                  ? <ShellLink href={href} className={`${chip} no-underline`} data-home-prompt={prompt}>{words}</ShellLink>
                  : <button type="button" onClick={event => onPrompt(prompt, event.currentTarget)} className={chip} data-home-prompt={prompt}>{words}</button>}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

function BlockHeading({ id, children, count }: { id: string; children: ReactNode; count?: number }) {
  return (
    <h2 id={id} className="flex items-center gap-2 text-label-lg font-semibold">
      {children}
      {count !== undefined && count > 0 && <span className="rounded-full bg-accent/15 px-2 text-label-sm font-medium" data-count="">{count}</span>}
    </h2>
  )
}

/** **Continue where you left off**: the newest five of this browser's list. */
export function ContinueView({ entries, now, locale }: { entries: readonly RecentEntry[]; now: number; locale: string }) {
  const { t } = useTranslation()
  const id = useId()
  const shown = entries.slice(0, RECENT_SHOWN)
  return (
    <section aria-labelledby={id} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-2 p-4 sm:p-5`} data-home-continue="">
      <BlockHeading id={id}>{t('specs.project.continue.title')}</BlockHeading>
      {shown.length === 0
        ? <p className="text-label-sm text-foreground/70" data-home-continue-empty="">{t('specs.project.continue.empty')}</p>
        : (
            <ul className="flex flex-col gap-1">
              {shown.map(entry => (
                <li key={`${entry.kind}:${entry.id}`} className="min-w-0 text-label-sm" data-home-recent={entry.kind}>
                  <ShellLink href={entry.href} className="-mx-2 flex min-h-9 flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg px-2 py-1.5 text-accent transition-colors hover:bg-accent-tint focus-visible:bg-accent-tint focus-visible:ring-2 focus-visible:ring-accent" data-home-recent-link="">
                    <span className="sr-only">{t(entry.kind === 'workItem' ? 'specs.project.continue.workItem' : 'specs.project.continue.document')}: </span>
                    <span className="min-w-0 wrap-anywhere font-medium" {...nameProps(entry.label, 300)} />
                    <time className="text-foreground/65 tabular-nums" dateTime={new Date(entry.at).toISOString()}>{relativeTime(new Date(entry.at).toISOString(), now, locale) ?? ''}</time>
                  </ShellLink>
                </li>
              ))}
            </ul>
          )}
    </section>
  )
}

/** RUL-2: how far the rules of the project's features can be relied on, with the way to them; nothing while nobody said anything of them. */
export function RuleCountsView({ rules, place }: { rules: ProjectHome['rules']; place: HomePlace }) {
  const { t } = useTranslation()
  const id = useId()
  if (!rules) return null
  const counts = countsWords(rules.counts)
  return (
    <section aria-labelledby={id} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-2 p-4 sm:p-5`} data-home-rules={rules.features}>
      <BlockHeading id={id}>{t('specs.project.rules.title')}</BlockHeading>
      <p className="min-w-0 break-words text-label-sm">
        <span data-home-rules-counts="">{t(counts.key, counts.values)}</span>. <span className="text-foreground/70">{t('specs.project.rules.detail', { count: rules.features })}</span>
      </p>
      <p className="text-label-sm">
        <ShellLink href={featuresPath(place.orgSlug, place.projectKey)} className="font-medium text-accent hover:text-foreground" data-home-rules-link="">{t('specs.project.rules.open')}</ShellLink>
      </p>
    </section>
  )
}

/**
 * TRC-7: how many of the project's requirements say where they come from, with the way to those that do not; nothing without
 * requirements. `mayOpen` is false for a guest and for somebody with a role on a part of the project: that page is not theirs
 * (`areas/places.ts`), so they read the number without a link to it.
 */
export function SourceCountsView({ sources, place, mayOpen = true }: { sources: ProjectHome['sources']; place: HomePlace; mayOpen?: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  if (!sources || sources.requirements === 0) return null
  const missing = sources.requirements - sources.withSource
  return (
    <section aria-labelledby={id} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-2 p-4 sm:p-5`} data-home-sources={`${sources.withSource}/${sources.requirements}`}>
      <BlockHeading id={id}>{t('specs.project.sources.title')}</BlockHeading>
      <p className="min-w-0 break-words text-label-sm">{t('specs.sources.without.counts', { count: sources.requirements, withSource: sources.withSource })}</p>
      {missing > 0 && mayOpen && (
        <p className="text-label-sm">
          <ShellLink href={requirementsWithoutSourcePath(place.orgSlug, place.projectKey)} className="font-medium text-accent hover:text-foreground" data-home-sources-link="">{t('specs.project.sources.open', { count: missing })}</ShellLink>
        </p>
      )}
    </section>
  )
}

function AttentionList({ kind, title, count, shown, children }: { kind: string; title: string; count: number; shown: number; children: ReactNode }) {
  const { t } = useTranslation()
  const id = useId()
  if (count === 0) return null
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-1" data-attention={kind} data-attention-count={count}>
      <h3 id={id} className="text-label font-semibold">{t('specs.project.attention.listTitle', { title, number: count })}</h3>
      <ul className="flex flex-col gap-1">{children}</ul>
      {count > shown && <p className="text-label-sm text-foreground/70" data-attention-more="">{t('specs.project.attention.more', { shown, total: count })}</p>}
    </section>
  )
}

function Entry({ href, label, detail, kind }: { href: string | null; label: string; detail: string; kind: string }) {
  return (
    <li className="flex min-w-0 flex-col text-label-sm" data-attention-entry={kind}>
      {href
        ? <ShellLink href={href} className="min-w-0 break-words font-medium text-accent hover:text-foreground" data-attention-link=""><span {...nameProps(label, 300)} /></ShellLink>
        : <span className="min-w-0 break-words font-medium" {...nameProps(label, 300)} />}
      <span className="min-w-0 break-words text-foreground/70">{detail}</span>
    </li>
  )
}

/** **Needs attention**: the person's lists, or that nothing waits for them. */
export function NeedsAttentionView({ snapshot, place, now, locale, onRetry }: { snapshot: HomeSnapshot; place: HomePlace; now: number; locale: string; onRetry(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const when = (iso: string) => relativeTime(iso, now, locale) ?? ''
  if (snapshot.status === 'loading') {
    return (
      <section aria-labelledby={id} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-2 p-4 sm:p-5`} data-home-attention="" aria-busy="true">
        <BlockHeading id={id}>{t('specs.project.attention.title')}</BlockHeading>
        <SkeletonRows rows={2} label={t('specs.project.attention.loading')} />
      </section>
    )
  }
  if (snapshot.status === 'error') {
    return (
      <section aria-labelledby={id} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-2 p-4 sm:p-5`} data-home-attention="">
        <BlockHeading id={id}>{t('specs.project.attention.title')}</BlockHeading>
        <SpecsProblemNotice problem={specsProblem(snapshot.error)} onRetry={onRetry} />
      </section>
    )
  }
  const n = snapshot.home.needsAttention
  const total = attentionTotal(snapshot.home)
  return (
    <section aria-labelledby={id} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4 sm:p-5`} data-home-attention="" data-attention-total={total}>
      <BlockHeading id={id} count={total}>{t('specs.project.attention.title')}</BlockHeading>
      {total === 0 && <p className="text-label-sm text-foreground/70" data-home-attention-empty="">{t('specs.project.attention.empty')}</p>}
      <AttentionList kind="approvals" title={t('specs.project.attention.approvals')} count={n.approvals.count} shown={n.approvals.items.length}>
        {n.approvals.items.map(a => (
          <Entry
            key={a.requestId}
            kind="approval"
            href={approvalHref(a, place)}
            label={`${a.specName} › ${t(PHASE_DOCUMENT_KEYS[a.phase])}`}
            detail={[
              a.requestedByName ? t('specs.project.attention.askedBy', { name: a.requestedByName, when: when(a.requestedAt) }) : t('specs.project.attention.asked', { when: when(a.requestedAt) }),
              // SGN-8: somebody else was asked, for whom the person stands in
              ...(a.standsInFor ? [t('specs.deputies.home.why', { name: a.standsInFor.displayName ?? t('specs.approvals.someone') })] : []),
            ].join(' · ')}
          />
        ))}
      </AttentionList>
      <AttentionList kind="suggestions" title={t('specs.project.attention.suggestions')} count={n.suggestions.count} shown={n.suggestions.items.length}>
        {n.suggestions.items.map(d => (
          <Entry key={d.documentId} kind="suggestions" href={suggestionsHref(d, place)} label={homeDocumentLabel(d)} detail={t('specs.project.attention.pending', { count: d.pending, when: when(d.latestAt) })} />
        ))}
      </AttentionList>
      <AttentionList kind="comments" title={t('specs.project.attention.comments')} count={n.comments.count} shown={n.comments.items.length}>
        {n.comments.items.map(d => (
          <Entry key={d.documentId} kind="comments" href={commentsHref(d, place)} label={homeDocumentLabel(d)} detail={t('specs.project.attention.threads', { count: d.threads, when: when(d.latestAt) })} />
        ))}
      </AttentionList>
      <AttentionList kind="statusProposals" title={t('specs.project.attention.statusProposals')} count={n.statusProposals.count} shown={n.statusProposals.items.length}>
        {n.statusProposals.items.map(p => (
          <Entry
            key={p.proposalId}
            kind="statusProposal"
            href={proposalHref(place)}
            label={`${p.key} ${p.title}`}
            detail={t(p.verdict === 'done' ? 'specs.project.attention.proposedDone' : 'specs.project.attention.proposedPartial', { when: when(p.createdAt) })}
          />
        ))}
      </AttentionList>
      <AttentionList kind="automationCalls" title={t('specs.project.attention.automationCalls')} count={n.automationCalls.count} shown={n.automationCalls.items.length}>
        {n.automationCalls.items.map(c => (
          <Entry
            key={c.callId}
            kind="automationCall"
            href={automationCallHref(c.runId, place)}
            label={c.automationName}
            detail={t(c.test ? 'specs.project.attention.automationCallTest' : 'specs.project.attention.automationCall', { action: toolWords(c.tool, (k: string) => t(k)), when: when(c.createdAt) })}
          />
        ))}
      </AttentionList>
      <AttentionList kind="urgentFixes" title={t('specs.project.attention.urgentFixes')} count={n.urgentFixes.count} shown={n.urgentFixes.items.length}>
        {n.urgentFixes.items.map(f => (
          <Entry
            key={f.fixId}
            kind="urgentFix"
            href={urgentFixHref(f.fixId, place)}
            label={f.workItemKey ? `${f.workItemKey} ${f.text}` : f.text}
            detail={f.ownerName ? t('specs.project.attention.specOwedBy', { name: f.ownerName, date: dayWords(f.dueOn, locale) }) : t('specs.project.attention.specOwed', { date: dayWords(f.dueOn, locale) })}
          />
        ))}
      </AttentionList>
      <AttentionList kind="restrictedTexts" title={t('specs.restricted.waiting.title')} count={n.restrictedTexts.count} shown={n.restrictedTexts.items.length}>
        {n.restrictedTexts.items.map(r => (
          <Entry key="texts" kind="restrictedTexts" href={waitingTextsPath(place.orgSlug, place.projectKey)} label={t('specs.restricted.waiting.count', { count: r.waiting, n: formatNumber(r.waiting, { locale }) })} detail={t('specs.restricted.waiting.latest', { when: when(r.latestAt) })} />
        ))}
      </AttentionList>
      <AttentionList kind="expertQuestions" title={t('specs.project.attention.expertQuestions')} count={n.expertQuestions.count} shown={n.expertQuestions.items.length}>
        {n.expertQuestions.items.map(q => (
          <Entry
            key="questions"
            kind="expertQuestions"
            href={ruleChecksPath(place.orgSlug, place.projectKey)}
            label={q.waiting > 0 ? t('specs.project.attention.expertQuestionsWaiting', { count: q.waiting }) : t('specs.project.attention.answersToRead', { count: q.toRead })}
            detail={q.sentByName ? t('specs.project.attention.askedBy', { name: q.sentByName, when: when(q.sentAt) }) : t('specs.project.attention.asked', { when: when(q.sentAt) })}
          />
        ))}
      </AttentionList>
      <AttentionList kind="ruleChecks" title={t('specs.ruleChecks.title')} count={n.ruleChecks.count} shown={n.ruleChecks.items.length}>
        {n.ruleChecks.items.map(q => (
          <Entry
            key="queue"
            kind="ruleChecks"
            href={ruleChecksPath(place.orgSlug, place.projectKey)}
            label={t('specs.project.attention.rulesWaiting', { count: q.waiting })}
            detail={q.sentByName ? t('specs.project.attention.askedBy', { name: q.sentByName, when: when(q.sentAt) }) : t('specs.project.attention.asked', { when: when(q.sentAt) })}
          />
        ))}
      </AttentionList>
      <AttentionList kind="questionSets" title={t('specs.project.attention.questionSets')} count={n.questionSets.count} shown={n.questionSets.items.length}>
        {n.questionSets.items.map(s => (
          <Entry key={s.setId} kind="questionSet" href={memberQuestionsPath(place.orgSlug, s.setId)} label={s.title} detail={t('specs.project.attention.questionsWaiting', { count: s.waiting, date: dayWords(s.dueOn, locale) })} />
        ))}
      </AttentionList>
      <AttentionList kind="contractClauses" title={t('specs.project.attention.contractClauses')} count={n.contractClauses.count} shown={n.contractClauses.items.length}>
        {n.contractClauses.items.map(c => (
          <Entry
            key={c.demandId}
            kind="contractClause"
            href={contractClauseHref(c, place)}
            label={c.number ? `${c.number} ${c.text}` : c.text}
            detail={[t(c.dueOn < todayOf(now) ? 'specs.project.attention.clauseOverdue' : 'specs.project.attention.clauseDue', { date: dayWords(c.dueOn, locale) }), t(DELIVERY_KEYS[c.delivery]), c.listName].join(' · ')}
          />
        ))}
      </AttentionList>
      <AttentionList kind="blockedItems" title={t('specs.project.attention.blockedItems')} count={n.blockedItems.count} shown={n.blockedItems.items.length}>
        {n.blockedItems.items.map(b => (
          <Entry key={b.workItemId} kind="blocked" href={blockedHref(b.key, place)} label={`${b.key} ${b.title}`} detail={b.blockedReason ? t('specs.project.attention.blockedBecause', { reason: b.blockedReason }) : t('specs.project.attention.blockedNoReason')} />
        ))}
      </AttentionList>
      {snapshot.error !== null && <SpecsProblemNotice problem={specsProblem(snapshot.error)} onRetry={onRetry} />}
    </section>
  )
}
