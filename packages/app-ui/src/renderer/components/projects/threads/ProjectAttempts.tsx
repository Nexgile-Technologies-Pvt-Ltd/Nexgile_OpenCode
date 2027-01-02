/**
 * THR-17 (issue #158): trying several ways at one task, as the Coding Agent's `AttemptsCard.tsx`
 * and `SideBySide.tsx`.
 *
 * - **Attempts card**: what each attempt runs on (profile, model, effort) and what it is expected to
 *   cost, the total and what the estimate is based on, before anything starts. **Start** starts
 *   them (the coordinator can too, when the person says go). Started, the card lists each attempt
 *   with its state (and **Kept**), and **Compare side by side**.
 * - **Side by side**: the attempts in columns, in place of the chat: each one's state, profile and
 *   cost, its result (latest report), what it changed since it left its base (each file with its
 *   line counts, and the diff) and its last steps. A column's title opens the thread; **Keep this
 *   one** resolves the others, their work saved.
 */

import * as React from 'react'
import { useCallback, useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Check, Columns3, Play, Plus, Split, X } from 'lucide-react'
import { toast } from 'sonner'
import { Info_Badge } from '@/components/info'
import { Button } from '@/components/ui/button'
import { useAppShellContext } from '@/context/AppShellContext'
import { ownUseOfHost } from '@/host'
import { builtIn } from '@nexgile/shared/i18n/built-in'
import { formatUsd } from '@nexgile/shared/projects/usage'
import { attemptRunsOn, attemptThreads, attemptsTotal, sideBySideCandidates, type AttemptsCard, type SideBySideColumn } from '@nexgile/shared/threads/attempts'
import { usd } from '@nexgile/shared/threads/waits'
import { DropdownMenu, DropdownMenuTrigger, StyledDropdownMenuContent, StyledDropdownMenuItem } from '@/components/ui/styled-dropdown'
import { cardOutcome, type CardAction, type CardDecision } from '@nexgile/shared/threads/cards'
import { THREAD_STATE_LABEL_KEYS, threadState, type ThreadState } from '@nexgile/shared/threads/state'
import type { PlannedAttempt, ProjectChatEntry, ThreadRecord } from '@nexgile/shared/threads/types'
import { threadStateLabelKey, threadStateLabelValues } from '@nexgile/shared/threads/waits'
import { StepItem } from './ThreadStepItem'
import { TextWithCode } from './TextWithCode'

/** An amount without its sign, which the texts have: cents, or 4 places below a cent, so that $0.004 is not $0.00. */
const dollars = (usd: number) => formatUsd(usd).slice(1)

type BadgeColor = 'success' | 'warning' | 'destructive' | 'default' | 'muted'
const STATE_COLORS: Record<ThreadState, BadgeColor> = {
  working: 'default', queued: 'muted', needs_you: 'warning', finished: 'success', blocked: 'warning', failed: 'destructive', stopped: 'default', resolved: 'muted',
}

const BASIS_KEYS = {
  threads: 'threads.attempts.basis.threads',
  chats: 'threads.attempts.basis.chats',
  typical: 'threads.attempts.basis.typical',
} as const
const NO_DIFF_KEYS = {
  in_folder: 'threads.sideBySide.noDiff.inFolder',
  not_started: 'threads.sideBySide.noDiff.notStarted',
  removed: 'threads.sideBySide.noDiff.removed',
  unreadable: 'threads.sideBySide.noDiff.unreadable',
} as const

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

function StateBadge({ thread }: { thread: ThreadRecord }) {
  const { t } = useTranslation()
  const state = threadState(thread)
  return <Info_Badge color={STATE_COLORS[state]} dot data-thread-state={state}>{t(threadStateLabelKey(thread), threadStateLabelValues(thread))}</Info_Badge>
}

/** "Attempt 2 · Work (claude-sonnet-5-5) · high effort". */
function useAttemptLine(): (attempt: PlannedAttempt) => string {
  const { t } = useTranslation()
  return (attempt) => [
    t('threads.attempts.attempt', { index: attempt.index }),
    attemptRunsOn(attempt) ?? t('threads.attempts.defaultProfile'),
    attempt.effort ? t('threads.attempts.effort', { effort: attempt.effort }) : undefined,
  ].filter(Boolean).join(' · ')
}

function useCost(): (usd: number | undefined) => string {
  const { t } = useTranslation()
  return (usd) => (usd === undefined ? t('threads.attempts.costUnknown') : t('threads.attempts.cost', { usd: dollars(usd) }))
}

/** The attempts card: each attempt and its expected cost, the total and the basis; Start; then each attempt live and Compare. */
export function AttemptsCardView({ card, decisions, threads, onAction, onOpen, onCompare }: {
  card: AttemptsCard
  decisions: readonly CardDecision[]
  threads: ReadonlyMap<string, ThreadRecord>
  onAction: (cardId: string, action: CardAction) => Promise<boolean>
  onOpen: (threadId: string) => void
  onCompare: (threadIds: readonly string[]) => void
}) {
  const { t } = useTranslation()
  const line = useAttemptLine()
  const cost = useCost()
  const [busy, setBusy] = useState(false)
  const started = attemptThreads(card.id, threads.values())
  const begun = started.length > 0 || !!cardOutcome(decisions)
  const total = attemptsTotal(card.attempts)
  const start = async () => {
    if (busy) return
    setBusy(true)
    try {
      await onAction(card.id, { action: 'start_attempts' })
    } finally {
      setBusy(false)
    }
  }
  return (
    <li className="space-y-2 rounded-md px-3 py-2.5 text-label inset-ring inset-ring-border" data-chat-kind="attempts-card" data-testid="attempts-card" data-card-id={card.id}>
      <div className="flex items-center gap-2 text-label-sm font-medium text-secondary">
        <Split className="size-4 shrink-0" aria-hidden="true" />
        <span>{t('threads.attempts.title', { title: card.title })}</span>
      </div>
      <ol className="space-y-1" aria-label={t('threads.attempts.list')}>
        {card.attempts.map(attempt => (
          <li key={attempt.index} className="flex flex-wrap items-baseline justify-between gap-x-3" data-attempt-index={attempt.index}>
            <span>{line(attempt)}</span>
            <span className="text-secondary" data-testid="attempt-cost">{cost(attempt.expectedCostUsd)}</span>
          </li>
        ))}
      </ol>
      <p className="text-label-sm text-tertiary" data-testid="attempts-basis">
        {[
          total !== undefined ? t('threads.attempts.total', { usd: dollars(total) }) : undefined,
          // A provider whose prices are not known has no estimate, so nothing says what one is based on
          card.attempts.some(attempt => attempt.expectedCostUsd !== undefined) ? t(BASIS_KEYS[card.basis.kind], { count: card.basis.count }) : undefined,
        ].filter(Boolean).join(' ')}
      </p>
      {card.budgetUsd ? <p className="text-label-sm text-tertiary" data-testid="attempts-budget">{t('threads.attempts.budget', { budget: usd(card.budgetUsd) })}</p> : null}
      {!begun ? (
        <div className="flex justify-end">
          <Button size="sm" disabled={busy} onClick={() => void start()} data-testid="attempts-start">
            <Play className="size-3.5" aria-hidden="true" />
            {t('threads.attempts.start', { count: card.attempts.length })}
          </Button>
        </div>
      ) : (
        <div className="space-y-1.5 border-t border-subtle pt-2">
          <p className="text-label-sm text-secondary">{t(started.length > 0 ? 'threads.attempts.started' : 'threads.attempts.starting')}</p>
          {started.length > 0 && (
            <ul className="space-y-1" data-testid="attempts-threads">
              {started.map(thread => (
                <li key={thread.id} className="flex items-center gap-2" data-thread-id={thread.id}>
                  <button type="button" dir="auto" className="min-w-0 truncate text-left hover:underline" onClick={() => onOpen(thread.id)}>{thread.title}</button>
                  <StateBadge thread={thread} />
                  {thread.attempt?.keptAt && <Info_Badge color="success" data-testid="attempt-kept">{t('threads.attempts.kept')}</Info_Badge>}
                </li>
              ))}
            </ul>
          )}
          {started.length > 1 && (
            <Button size="sm" variant="secondary" onClick={() => onCompare(started.map(th => th.id))} data-testid="attempts-compare">
              <Columns3 className="size-3.5" aria-hidden="true" />
              {t('threads.attempts.compare')}
            </Button>
          )}
        </div>
      )}
    </li>
  )
}

/** The line under the kept attempt's card: what was kept, and what was set aside. */
export function AttemptKeptLine({ entry, thread }: { entry: Extract<ProjectChatEntry, { kind: 'event' }>; thread?: ThreadRecord }) {
  const { t } = useTranslation()
  const title = thread?.title ?? entry.threadId ?? ''
  const others = entry.others ?? 0
  return (
    <li className="ml-4 flex items-start gap-2 px-1 py-1 text-label text-secondary" data-chat-kind="attempt-kept" data-thread-id={entry.threadId}>
      <Check className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
      <span>
        {t(others > 0 ? 'threads.attempts.keptLine' : 'threads.attempts.keptAlone', { title, count: others })}
        {entry.detail ? ` ${t('threads.attempts.notResolved', { titles: entry.detail })}` : ''}
      </span>
    </li>
  )
}

/** Threads side by side, in place of the project chat: each one's result, changes and last steps. */
export function ThreadsSideBySide({ workspaceId, projectSlug, threadIds, threads, onChange, onClose, onOpen }: {
  workspaceId: string
  projectSlug: string
  threadIds: string[]
  threads: ReadonlyMap<string, ThreadRecord>
  /** **Add a thread** and a column's **Remove** change what is shown (up to four). */
  onChange?: (threadIds: readonly string[]) => void
  onClose: () => void
  onOpen: (threadId: string) => void
}) {
  const { t } = useTranslation()
  const titleId = useId()
  const rows = threadIds.flatMap(id => (threads.has(id) ? [threads.get(id)!] : []))
  const [columns, setColumns] = useState<SideBySideColumn[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Read again whenever one of them moves on (a step, a report, Keep this one).
  const stamp = rows.map(th => `${th.id}:${th.lastActivityAt ?? ''}:${th.resolvedAt ?? ''}:${th.running ? 1 : 0}:${th.attempt?.keptAt ?? ''}`).join('|')
  const load = useCallback(async () => {
    try {
      setColumns(await window.electronAPI.threads.compareThreads(workspaceId, projectSlug, threadIds))
      setError(null)
    } catch (err) {
      setError(errorText(err))
    }
  }, [workspaceId, projectSlug, threadIds.join(',')])
  useEffect(() => { void load() }, [load, stamp])
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <section className="space-y-3" aria-labelledby={titleId} data-testid="threads-side-by-side">
      <header className="flex items-center gap-2">
        <Button size="icon" variant="ghost" onClick={onClose} aria-label={t('threads.sideBySide.back')} title={t('threads.sideBySide.back')} data-testid="side-by-side-back">
          <ArrowLeft className="size-4" aria-hidden="true" />
        </Button>
        <h2 id={titleId} className="flex-1 text-[0.9375rem] font-semibold">{t('threads.sideBySide.title')}</h2>
        {onChange && <AddThreadMenu shown={rows.map(th => th.id)} threads={threads} onAdd={(id) => onChange([...rows.map(th => th.id), id])} />}
      </header>
      {error && <div className="text-label text-destructive" role="alert">{error}</div>}
      <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(${Math.max(1, rows.length)}, minmax(16rem, 1fr))` }}>
        {rows.map(thread => (
          <SideBySideColumnView
            key={thread.id}
            workspaceId={workspaceId}
            projectSlug={projectSlug}
            thread={thread}
            column={columns?.find(c => c.threadId === thread.id)}
            onOpen={onOpen}
            {...(onChange && rows.length > 1 ? { onRemove: () => onChange(rows.filter(th => th.id !== thread.id).map(th => th.id)) } : {})}
          />
        ))}
      </div>
    </section>
  )
}

/** THR-17: **Add a thread** to the side-by-side view, while fewer than four are shown. */
function AddThreadMenu({ shown, threads, onAdd }: { shown: readonly string[]; threads: ReadonlyMap<string, ThreadRecord>; onAdd: (threadId: string) => void }) {
  const { t } = useTranslation()
  const candidates = sideBySideCandidates(shown, threads.values())
  if (candidates.length === 0) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" variant="secondary" data-testid="side-by-side-add">
          <Plus className="size-3.5" aria-hidden="true" />
          {t('threads.sideBySide.add')}
        </Button>
      </DropdownMenuTrigger>
      <StyledDropdownMenuContent align="end" className="max-h-80 overflow-y-auto">
        {candidates.map(thread => (
          <StyledDropdownMenuItem key={thread.id} onClick={() => onAdd(thread.id)} data-testid="side-by-side-add-thread" data-thread-id={thread.id}>
            <span dir="auto" className="flex-1 truncate">{thread.title}</span>
          </StyledDropdownMenuItem>
        ))}
      </StyledDropdownMenuContent>
    </DropdownMenu>
  )
}

function SideBySideColumnView({ workspaceId, projectSlug, thread, column, onOpen, onRemove }: {
  workspaceId: string
  projectSlug: string
  thread: ThreadRecord
  column?: SideBySideColumn
  onOpen: (threadId: string) => void
  onRemove?: () => void
}) {
  const { t } = useTranslation()
  const titleId = useId()
  const [keeping, setKeeping] = useState(false)
  const attempt = thread.attempt
  const canKeep = !!attempt && !attempt.keptAt && !thread.resolvedAt
  const { llmConnections } = useAppShellContext()
  const connection = thread.profile?.connection
  const runsOn = llmConnections.find(c => c.slug === connection)?.name ?? connection
  // Nothing counted is not $0.00: the provider's prices are not known, or it has not begun
  const spent = column?.costUsd || thread.budget?.spentUsd || undefined
  const report = column?.report
  const OwnUsePart = ownUseOfHost()?.Part
  const keep = async () => {
    setKeeping(true)
    try {
      await window.electronAPI.threads.keepAttempt(workspaceId, projectSlug, thread.id)
    } catch (err) {
      toast.error(t('threads.sideBySide.keepFailed'), { description: errorText(err) })
    } finally {
      setKeeping(false)
    }
  }
  return (
    <section className="flex min-w-0 flex-col gap-3 rounded-md px-3 py-2.5 text-label inset-ring inset-ring-border" aria-labelledby={titleId} data-testid="side-by-side-column" data-thread-id={thread.id}>
      <header className="space-y-1">
        <div className="flex items-center gap-2">
          <h3 id={titleId} className="min-w-0 flex-1 truncate font-medium">
            <button type="button" dir="auto" className="max-w-full truncate text-left hover:underline" title={thread.title} onClick={() => onOpen(thread.id)}>{thread.title}</button>
          </h3>
          <StateBadge thread={thread} />
          {onRemove && (
            <Button size="icon" variant="ghost" className="size-6" onClick={onRemove} aria-label={t('threads.sideBySide.remove', { title: thread.title })} title={t('threads.sideBySide.remove', { title: thread.title })} data-testid="side-by-side-remove">
              <X className="size-3.5" aria-hidden="true" />
            </Button>
          )}
        </div>
        <p className="text-label-sm text-tertiary">
          {[attempt ? t('threads.attempts.attempt', { index: attempt.index }) : undefined, runsOn, thread.profile?.effort ? t('threads.attempts.effort', { effort: thread.profile.effort }) : undefined, spent !== undefined ? t('threads.sideBySide.spent', { usd: dollars(spent) }) : undefined].filter(Boolean).join(' · ')}
        </p>
        {spent !== undefined && OwnUsePart && <OwnUsePart of={{ threadId: thread.id, ...(thread.sessionId ? { sessionId: thread.sessionId } : {}) }} cost={spent} />}
        {attempt?.keptAt && <Info_Badge color="success" data-testid="attempt-kept">{t('threads.attempts.kept')}</Info_Badge>}
        {canKeep && (
          <Button size="sm" disabled={keeping} onClick={() => void keep()} data-testid="side-by-side-keep">
            <Check className="size-3.5" aria-hidden="true" />
            {t('threads.sideBySide.keep')}
          </Button>
        )}
      </header>

      <div className="space-y-1">
        <h4 className="text-label-sm font-medium text-secondary">{t('threads.sideBySide.result')}</h4>
        {report ? (
          <div data-testid="side-by-side-result" data-outcome={report.outcome}>
            <Info_Badge color={report.outcome === 'finished' ? 'success' : report.outcome === 'failed' ? 'destructive' : 'warning'} dot>{t(THREAD_STATE_LABEL_KEYS[report.outcome])}</Info_Badge>
            {report.summary && <p dir="auto" className="mt-1 whitespace-pre-wrap break-words"><TextWithCode text={builtIn(report.summary)} /></p>}
          </div>
        ) : (
          <p className="text-label-sm text-tertiary">{t(threadState(thread) === 'working' ? 'threads.sideBySide.working' : 'threads.sideBySide.noResult')}</p>
        )}
      </div>

      <div className="space-y-1">
        <h4 className="text-label-sm font-medium text-secondary">{t('threads.sideBySide.changes')}</h4>
        <Changes column={column} />
      </div>

      <div className="min-w-0 space-y-1">
        <h4 className="text-label-sm font-medium text-secondary">{t('threads.sideBySide.steps')}</h4>
        {!column ? (
          <p className="text-label-sm text-tertiary">{t('threads.sideBySide.loading')}</p>
        ) : column.steps.length === 0 ? (
          <p className="text-label-sm text-tertiary">{t('threads.sideBySide.noSteps')}</p>
        ) : (
          <ol className="max-h-96 space-y-1 overflow-y-auto" aria-label={t('threads.sideBySide.stepsOf', { title: thread.title })}>
            {column.more && <li className="px-3 text-label-sm text-tertiary">{t('threads.sideBySide.moreSteps')}</li>}
            {column.steps.map(step => <StepItem key={step.id} step={step} workspaceId={workspaceId} projectSlug={projectSlug} threadId={thread.id} />)}
          </ol>
        )}
      </div>
    </section>
  )
}

/** What a thread changed: each file with its line counts, then the diff, folded. */
function Changes({ column }: { column?: SideBySideColumn }) {
  const { t } = useTranslation()
  if (!column) return <p className="text-label-sm text-tertiary">{t('threads.sideBySide.loading')}</p>
  if (!column.diff) return <p className="text-label-sm text-tertiary">{t(NO_DIFF_KEYS[column.noDiff ?? 'unreadable'])}</p>
  const { files, patch, truncated } = column.diff
  if (files.length === 0) return <p className="text-label-sm text-tertiary">{t('threads.sideBySide.noChanges')}</p>
  return (
    <div className="space-y-1.5" data-testid="side-by-side-changes">
      <ul className="space-y-0.5" aria-label={t('threads.sideBySide.files', { count: files.length })}>
        {files.map(file => (
          <li key={file.path} className="flex items-baseline gap-2 font-mono text-label-sm" data-file={file.path}>
            {/* A long path is cut at its start, so that the file's name stays */}
            <span className="min-w-0 flex-1 truncate text-left [direction:rtl]" title={file.path}><bdi>{file.path}</bdi></span>
            <span role="img" aria-label={t('threads.sideBySide.counts', { added: file.added, removed: file.removed })}>
              <span className="text-success">+{file.added}</span> <span className="text-destructive">−{file.removed}</span>
            </span>
          </li>
        ))}
      </ul>
      {patch && (
        <details>
          <summary className="cursor-pointer text-label-sm text-secondary">{t('threads.sideBySide.showDiff')}</summary>
          <pre className="mt-1 max-h-96 overflow-auto rounded-md bg-fill-hover p-2 font-mono text-label-sm whitespace-pre" data-testid="side-by-side-diff">{patch}</pre>
          {truncated && <p className="text-label-sm text-tertiary">{t('threads.sideBySide.truncated')}</p>}
        </details>
      )}
    </div>
  )
}
