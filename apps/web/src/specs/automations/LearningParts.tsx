/**
 * LRN-4: **What it read** on the page of **Improve our skills** (docs/specs/skills.md#what-is-read): for each run how many places of
 * which kind there were, how many the agent was given, and which shared chats were among them, each with its link. The section says that
 * no chat is read that nobody shared.
 *
 * A chat that is not shared any more is counted and not named. It is read again while the page is open, and at once when a run has
 * ended (`runsKey`). Everybody who sees the automation sees it: the shared chats are the project's.
 */
import { useCallback, useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SKILL_LEARNING_LIMITS, type LearningRead } from '@nexgile/platform-client'
import { relativeTime } from '../../cloud/agents/relative-time'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { useMoreAgain } from '../../shell/kept-place'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_LINK, SPECS_LINK_WRAP, SPECS_SECTION } from '../components/specs-styles'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { automationRunPath, sharedChatPath } from '../paths'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { countLines, PLACE_KIND_KEYS, placesOf, READS_PAGE_SIZE, readsAfter, readsAgain } from './learning-model'
import { AUTOMATIONS_REFRESH_MS } from './model'

export interface LearningReadsPanelProps {
  orgId: string
  orgSlug: string
  projectKey: string
  automationId: string
  client: SpecsClient
  now: number
  /** Changes when a run ended: what it read is asked again. */
  runsKey: string
}

export type LearningReadsState = { status: 'loading' } | { status: 'error'; problem: SpecsProblem } | { status: 'ready'; items: LearningRead[]; nextCursor: string | null }

export function LearningReadsPanel(p: LearningReadsPanelProps) {
  const { client, orgId, automationId } = p
  const [state, setState] = useState<LearningReadsState>({ status: 'loading' })
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const page = useCallback((cursor: string | null) => client.call('specs.automations.reads', { params: { orgId, automationId }, query: { limit: READS_PAGE_SIZE, ...(cursor ? { cursor } : {}) } }), [automationId, client, orgId])
  const read = useCallback(async () => {
    try {
      const newest = await page(null)
      setState((s) => (s.status === 'ready' && s.items.length > 0 ? { ...s, items: readsAgain(s.items, newest.items) } : { status: 'ready', ...newest }))
    } catch (error) {
      // what is on the screen stays when a later read fails
      setState((s) => (s.status === 'ready' ? s : { status: 'error', problem: specsProblem(error) }))
    }
  }, [page])
  useEffect(() => {
    void read()
  }, [read, p.runsKey])
  usePeriodicRefresh(() => void read(), AUTOMATIONS_REFRESH_MS)
  const more = async (cursor: string) => {
    setBusy(true)
    setProblem(null)
    try {
      const next = await page(cursor)
      setState((s) => (s.status === 'ready' ? { status: 'ready', items: readsAfter(s.items, next.items), nextCursor: next.nextCursor } : s))
    } catch (error) {
      setProblem(specsProblem(error))
    } finally {
      setBusy(false)
    }
  }
  const cursor = state.status === 'ready' ? state.nextCursor : null
  useMoreAgain('learning-reads', state.status === 'ready' ? state.items.length : null, cursor && !busy && problem === null ? () => void more(cursor) : null)
  return <LearningReadsView orgSlug={p.orgSlug} projectKey={p.projectKey} now={p.now} state={state} busy={busy} problem={problem} onRetry={() => void read()} onMore={(cursor) => void more(cursor)} />
}

export interface LearningReadsViewProps {
  orgSlug: string
  projectKey: string
  now: number
  state: LearningReadsState
  busy: boolean
  problem: SpecsProblem | null
  onRetry(): void
  onMore(cursor: string): void
}

export function LearningReadsView(p: LearningReadsViewProps) {
  const { t } = useTranslation()
  const id = useId()
  const cursor = p.state.status === 'ready' ? p.state.nextCursor : null
  return (
    <section aria-labelledby={`${id}-title`} className={SPECS_SECTION} data-automation-reads="">
      <h2 id={`${id}-title`} className="text-label-lg font-semibold">{t('specs.automations.reads.title')}</h2>
      <p className="text-label-sm text-foreground/70">{t('specs.automations.reads.hint', { days: SKILL_LEARNING_LIMITS.days })}</p>
      {p.state.status === 'loading' && <SkeletonRows rows={2} label={t('specs.automations.reads.loading')} />}
      {p.state.status === 'error' && <SpecsProblemNotice problem={p.state.problem} onRetry={p.onRetry} />}
      {p.state.status === 'ready' && p.state.items.length === 0 && (
        <p className="text-label-sm text-foreground/70" data-automation-reads-empty="">{t('specs.automations.reads.empty')}</p>
      )}
      {p.state.status === 'ready' && p.state.items.length > 0 && (
        <ul className="divide-y divide-border rounded-md border border-border">
          {p.state.items.map((read) => (
            <ReadRow key={read.runId} read={read} orgSlug={p.orgSlug} projectKey={p.projectKey} now={p.now} />
          ))}
        </ul>
      )}
      <SpecsProblemNotice problem={p.problem} />
      {cursor && (
        <SecondaryButton className="self-start" disabled={p.busy} onClick={() => p.onMore(cursor)} data-automation-reads-more="">
          {t('specs.automations.reads.more')}
        </SecondaryButton>
      )}
    </section>
  )
}

function ReadRow({ read, orgSlug, projectKey, now }: { read: LearningRead; orgSlug: string; projectKey: string; now: number }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const n = (value: number) => formatNumber(value, { locale })
  const lines = countLines(read.counts)
  const total = placesOf(read.counts)
  const chats = read.chats.length + read.chatsGone
  return (
    <li className="flex min-w-0 flex-col gap-1.5 px-3 py-2 text-label-sm" data-automation-read={read.runId}>
      <ShellLink href={automationRunPath(orgSlug, projectKey, read.runId)} className={`self-start ${SPECS_LINK}`} data-automation-read-run="">
        {t('specs.automations.reads.when', { when: relativeTime(read.at, now, locale) ?? read.at })}
      </ShellLink>
      {lines.length === 0 ? (
        <p className="text-foreground/70">{t('specs.automations.reads.nothing')}</p>
      ) : (
        <ul className="list-disc pl-5" data-automation-read-counts="">
          {lines.map((l) => (
            <li key={l.kind} data-automation-read-kind={l.kind}>
              {t(PLACE_KIND_KEYS[l.kind], { count: l.found, n: n(l.found) })}
              {l.newest !== null && <span className="text-foreground/70"> {t('specs.automations.reads.newest', { n: n(l.newest) })}</span>}
            </li>
          ))}
        </ul>
      )}
      {lines.length > 0 && read.handed < total && (
        <p className="text-foreground/70" data-automation-read-handed={read.handed}>
          {read.handed === 0 ? t('specs.automations.reads.readNone') : t('specs.automations.reads.readSome', { n: n(read.handed), total: n(total) })}
        </p>
      )}
      {read.handed > 0 && (
        <p data-automation-read-made={read.proposals}>
          {t('specs.automations.reads.made', { patterns: n(read.patterns), proposals: n(read.proposals) })}
        </p>
      )}
      {chats > 0 && (
        <details data-automation-read-chats={chats}>
          <summary className="min-h-6 w-fit cursor-pointer rounded-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{t('specs.automations.reads.chats', { count: chats })}</summary>
          <ul className="mt-1.5 flex list-disc flex-col gap-1.5 pl-5">
            {read.chats.map((c) => (
              <li key={c.shareId} className="min-w-0">
                <ShellLink href={sharedChatPath(orgSlug, projectKey, c.itemKey, c.shareId)} className={SPECS_LINK_WRAP} data-automation-read-chat={c.shareId}>
                  {c.title.trim() || t('specs.workItems.sharedChats.untitled')}
                </ShellLink>
                <span className="text-foreground/70"> · {c.itemKey}</span>
              </li>
            ))}
            {read.chatsGone > 0 && <li className="text-foreground/70" data-automation-read-gone={read.chatsGone}>{t('specs.automations.reads.chatsGone', { count: read.chatsGone })}</li>}
          </ul>
        </details>
      )}
    </li>
  )
}
