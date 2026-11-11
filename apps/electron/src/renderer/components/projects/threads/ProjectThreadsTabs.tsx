/**
 * A project's Chat, Threads and Overview tabs (THR-01, issue #142), shown on its page while the
 * `threads.enabled` setting is on. They read the project's records from
 * `projects/{slug}/threads/` through the threads service (`threads:getProject`) and reload when it
 * says they changed.
 *
 * THR-01 lays the ground: the chat as it is recorded, each thread with its state, and the
 * Overview's counts. THR-03 adds the message box: each message wakes the project's coordinator,
 * which answers in the chat or starts threads whose cards sit under the message. Running threads
 * (THR-04) and the full Overview (THR-18, `ProjectOverview.tsx`) build on these.
 */

import * as React from 'react'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, CheckCircle2, Lightbulb, FolderInput, FolderLock, FolderPlus, FolderX, GitBranch, GitMerge, GitPullRequest, History, Loader2, MessagesSquare, Play, RotateCcw, Square, Telescope, Undo2 } from 'lucide-react'
import { toast } from 'sonner'
import { Info_Alert, Info_Badge, Info_Section } from '@/components/info'
import { Button } from '@/components/ui/button'
import type { ProjectChatEntry, ProjectThreadsState, ThreadRecord, ThreadReport } from '@nexgile/shared/threads/types'
import { THREAD_STATE_LABEL_KEYS, orderProjectChat, threadState, type ThreadState } from '@nexgile/shared/threads/state'
import { ProjectOverview, ThreadColorStripe } from './ProjectOverview'
import { setupBlocksStart, worktreeKeptText } from '@nexgile/shared/threads/worktrees'
import { ReportDoneWhen, ThreadCardChecks } from './ThreadChecks'
import { cardDecisions, type CardAction, type CardDecision } from '@nexgile/shared/threads/cards'
import { DecisionCardView, FolderRemovalCardView, SetupCardView,
  InstructionsCardView, PlanCardView, SuggestedThreadsCardView, useProjectCardAction } from './ProjectChatCards'
import { ThreadPane } from './ThreadPane'
import { AttemptKeptLine, AttemptsCardView, ThreadsSideBySide } from './ProjectAttempts'
import { ProjectChatComposer } from './ProjectChatComposer'
import { ProjectChatMessage } from './ProjectChatMessage'
import { ProjectSidePane, useProjectSideQuestions } from './ProjectSidePane'
import { useAtom } from 'jotai'
import { projectOpenThreadAtom, projectSideBySideAtom, type OpenThreadPane } from '@/atoms/project-page'
import { useShowSideBySide } from './useShowSideBySide'
import { useOpenThreadPane } from './useOpenThreadPane'
import { threadPrStatusKeys, type ThreadPrButton } from '@nexgile/shared/threads/pull-requests'
import { PrCard, PrWatchLine, ThreadPrButtons, threadPrAction } from './ThreadPrControls'
import { threadStateLabelKey } from '@nexgile/shared/threads/waits'
import { ThreadBudgetLine, ThreadMessageLine, ThreadWaitsLine } from './ThreadWaits'
import { FolderAnswerLine, ThreadFolderRequest, ThreadFoldersLine } from './ThreadFolders'
import { LIMIT_EVENTS, LimitEventLine, PausedBanner, ThreadLimitLine } from './ThreadLimitLines'
import { AppClosedBanner, resumeHeld, RunningElsewhereBanner, ThreadResumeLine } from './ThreadLifecycle'
import { ThreadAsks, ThreadQuestion } from './ThreadAsks'
import { ThreadRewoundLine } from './ThreadRewind'
import { OVERVIEW_ASKS_SHOWN } from '@nexgile/shared/threads/approvals'
import { ReportPictures, ThreadAppLine, ThreadAppsProvider } from './ThreadApp'
import { reportCardText } from '@nexgile/shared/threads/pane'

type BadgeColor = 'success' | 'warning' | 'destructive' | 'default' | 'muted'

/** The states a thread can be stopped in (THR-04): Working, Queued, Needs you. */
const STOPPABLE: ReadonlySet<ThreadState> = new Set(['working', 'queued', 'needs_you'])

/** The badge color of each state: amber when it needs you, red when it failed. */
export const THREAD_STATE_COLORS: Record<ThreadState, BadgeColor> = {
  working: 'default',
  queued: 'muted',
  needs_you: 'warning',
  finished: 'success',
  blocked: 'warning',
  failed: 'destructive',
  stopped: 'default',
  resolved: 'muted',
}

/** A project's chat and threads, kept current from `threads:changed`. */
export function useProjectThreads(workspaceId: string, projectSlug: string, projectId: string) {
  const [state, setState] = useState<ProjectThreadsState | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      setState(await window.electronAPI.threads.getProject(workspaceId, projectSlug))
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [workspaceId, projectSlug])

  useEffect(() => {
    void load()
    const off = window.electronAPI.threads.onChanged((event) => {
      if (event.workspaceId === workspaceId && event.projectId === projectId) void load()
    })
    return () => { off() }
  }, [load, workspaceId, projectId])

  return { state, error, reload: load }
}

/** Why no thread can work in the project's folder yet: none, or not trusted (with Trust folder). */
export function ThreadFolderNotice({ state, onTrusted }: { state: ProjectThreadsState; onTrusted: () => void }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  if (state.folderTrusted === null) {
    return (
      <Info_Alert icon={<FolderX />} data-testid="threads-no-folder">
        <Info_Alert.Title>{t('threads.folder.noneTitle')}</Info_Alert.Title>
        <Info_Alert.Description>{t('threads.folder.noneBody')}</Info_Alert.Description>
      </Info_Alert>
    )
  }
  if (state.folderTrusted || !state.folder) return null
  const folder = state.folder
  const trust = async () => {
    setBusy(true)
    try {
      const result = await window.electronAPI.addTrustedFolder(folder)
      if (!result.success) throw new Error(result.error ?? '')
      onTrusted()
    } catch (err) {
      toast.error(t('threads.folder.trustFailed'), { description: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusy(false)
    }
  }
  return (
    <Info_Alert variant="info" icon={<FolderLock />} data-testid="threads-untrusted-folder">
      <Info_Alert.Title>{t('threads.folder.untrustedTitle')}</Info_Alert.Title>
      <Info_Alert.Description>{t('threads.folder.untrustedBody', { folder })}</Info_Alert.Description>
      <Button size="sm" variant="secondary" className="mt-2" disabled={busy} onClick={trust}>
        {t('threads.folder.trust')}
      </Button>
    </Info_Alert>
  )
}

function ThreadStateBadge({ thread }: { thread: ThreadRecord }) {
  const { t } = useTranslation()
  const state = threadState(thread)
  return (
    <Info_Badge color={THREAD_STATE_COLORS[state]} dot data-thread-state={state} data-stop-reason={thread.stopped?.reason}>
      {t(threadStateLabelKey(thread))}
    </Info_Badge>
  )
}

function LoadError({ error }: { error: string }) {
  const { t } = useTranslation()
  return (
    <Info_Alert variant="error">
      <Info_Alert.Description>{t('threads.loadFailed', { error })}</Info_Alert.Description>
    </Info_Alert>
  )
}

interface TabProps {
  workspaceId: string
  projectSlug: string
  projectId: string
  /** The project's name (THR-18: an exported thread names its project). */
  projectName?: string
}

/** The project chat: the person's messages, the coordinator's answers, and each thread's card and report. */
export function ProjectChatTab({ workspaceId, projectSlug, projectId }: TabProps) {
  const { t } = useTranslation()
  const { state, error, reload } = useProjectThreads(workspaceId, projectSlug, projectId)
  const onCardAction = useProjectCardAction(workspaceId, projectSlug)
  const [panes, setPanes] = useAtom(projectOpenThreadAtom)
  const pane = panes[projectSlug]
  // THR-09: the /btw side pane, at the right of the chat.
  const side = useProjectSideQuestions(workspaceId, projectSlug)
  const [sideOpen, setSideOpen] = useState(false)
  // THR-17: threads compared side by side, in place of the chat (also from an Overview row's menu).
  const [sideBySide] = useAtom(projectSideBySideAtom)
  const compared = sideBySide[projectSlug]
  const setCompared = useShowSideBySide(projectSlug)
  const closeCompare = useCallback(() => setCompared([]), [setCompared])
  const onSideQuestion = useCallback((question: string) => {
    setSideOpen(true)
    if (question) void side.ask(question)
  }, [side.ask])
  const openPane = useCallback((next: OpenThreadPane | undefined) => {
    setPanes(prev => ({ ...prev, [projectSlug]: next }))
    if (next) void window.electronAPI.threads.markRead(workspaceId, projectSlug, [next.threadId]).catch(() => {})
  }, [setPanes, projectSlug, workspaceId])
  if (error) return <LoadError error={error} />
  if (!state) return null
  const threads = new Map(state.threads.map(th => [th.id, th]))
  const chat = orderProjectChat(state.chat)
  const decisions = cardDecisions(state.chat)
  const startedFor = new Map<string, number>()
  for (const entry of state.chat) if (entry.kind === 'thread_card' && entry.replyTo) startedFor.set(entry.replyTo, (startedFor.get(entry.replyTo) ?? 0) + 1)
  // THR-09: Retry on the coordinator's latest failed turn, while nothing has answered since.
  const lastFailed = [...state.chat].reverse().find(e => e.kind === 'event' && e.event === 'coordinator_failed')
  const answeredSince = lastFailed ? state.chat.slice(state.chat.indexOf(lastFailed) + 1).some(e => e.kind === 'coordinator_message' || e.kind === 'thread_card') : true
  const retryId = !state.coordinatorWorking && lastFailed && !answeredSince ? lastFailed.id : undefined
  const retry = async () => {
    try {
      await window.electronAPI.threads.retryCoordinator(workspaceId, projectSlug)
    } catch (err) {
      toast.error(t('threads.chat.retryFailed'), { description: err instanceof Error ? err.message : String(err) })
    }
  }
  const restart = async () => {
    try {
      await window.electronAPI.threads.restartCoordinator(workspaceId, projectSlug)
    } catch (err) {
      toast.error(t('projectSettings.coordinator.restartFailed'), { description: err instanceof Error ? err.message : String(err) })
    }
  }
  // THR-17: Compare side by side shows the attempts in place of the chat; a column's title opens its thread.
  if (compared && !pane) {
    return (
      <ThreadsSideBySide
        workspaceId={workspaceId}
        projectSlug={projectSlug}
        threadIds={compared}
        threads={threads}
        onChange={setCompared}
        onClose={closeCompare}
        onOpen={(threadId) => openPane({ threadId })}
      />
    )
  }
  // THR-07: a thread opened from its card, its row or What went wrong? shows in place of the chat.
  const paneThread = pane ? threads.get(pane.threadId) : undefined
  if (paneThread) {
    const threadPane = (
      <ThreadPane
        key={paneThread.id}
        workspaceId={workspaceId}
        projectSlug={projectSlug}
        thread={paneThread}
        runInsights={pane?.runInsights}
        pausedAt={state.pausedAt}
        runningElsewhere={state.runningElsewhere}
        onClose={() => openPane(undefined)}
        onStop={(threadId) => stopThread(workspaceId, projectSlug, threadId, t)}
      />
    )
    // The side pane stays while threads are opened.
    if (!sideOpen) return threadPane
    return (
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start">
        <div className="min-w-0 flex-1">{threadPane}</div>
        <ProjectSidePane side={side} onClose={() => setSideOpen(false)} />
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-3 lg:flex-row lg:items-start">
    <div className="min-w-0 flex-1 space-y-3" data-testid="project-chat">
      <ThreadFolderNotice state={state} onTrusted={() => {
        void reload()
        // Queued threads start now that the folder is trusted (THR-04).
        void window.electronAPI.threads.openProject(workspaceId, projectSlug).catch(() => {})
      }} />
      <RunningElsewhereBanner runningElsewhere={state.runningElsewhere} />
      <PausedBanner workspaceId={workspaceId} projectSlug={projectSlug} pausedAt={state.pausedAt} />
      <AppClosedBanner workspaceId={workspaceId} projectSlug={projectSlug} state={state} />
      <Info_Section title={t('threads.tab.chat')}>
        {chat.length === 0 ? (
          <div className="flex items-start gap-2 px-3.5 py-6 text-label text-tertiary">
            <MessagesSquare className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>{t('threads.chat.empty')}</span>
          </div>
        ) : (
          <ThreadAppsProvider workspaceId={workspaceId} projectSlug={projectSlug} available={state.appsAvailable === true}>
          <ol className="space-y-2 px-3.5 py-3" data-testid="project-chat-entries">
            {chat.map(entry => (
              <ChatEntry
                key={entry.id}
                entry={entry}
                thread={'threadId' in entry && entry.threadId ? threads.get(entry.threadId) : undefined}
                workspaceId={workspaceId}
                projectSlug={projectSlug}
                onStop={(threadId) => stopThread(workspaceId, projectSlug, threadId, t)}
                onAction={(action, threadId) => threadAction(action, workspaceId, projectSlug, threadId, t)}
                threads={threads}
                decisions={decisions}
                onCardAction={onCardAction}
                onOpen={(threadId, runInsights) => openPane({ threadId, ...(runInsights ? { runInsights } : {}) })}
                onCompare={setCompared}
                onPrAction={(action, threadId) => threadPrAction(action, workspaceId, projectSlug, threadId, t)}
                startedFor={startedFor}
                retryable={entry.id === retryId}
                onRetry={() => void retry()}
                held={resumeHeld(state)}
              />
            ))}
          </ol>
          </ThreadAppsProvider>
        )}
        {/* THR-09: one turn over 5 minutes: Restart (Project settings > General has it too). */}
        {state.coordinatorSilent && (
          <div className="mx-3.5 mb-3 flex flex-wrap items-center gap-2 rounded-md px-3 py-2 text-label inset-ring inset-ring-border" role="status" data-testid="project-chat-silent">
            <AlertTriangle className="size-4 shrink-0 text-warning" aria-hidden="true" />
            <span className="flex-1">{t('threads.chat.silent')}</span>
            <Button size="sm" variant="secondary" onClick={() => void restart()} data-testid="project-chat-restart">
              <RotateCcw className="size-3.5" aria-hidden="true" />
              {t('threads.chat.restart')}
            </Button>
          </div>
        )}
        {state.coordinatorWorking && (
          <div className="flex items-center gap-2 px-3.5 pb-3 text-label text-tertiary" data-testid="project-chat-working" role="status">
            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
            {/* THR-09: while its request is retried, what failed and the attempt, in place of "working". */}
            {state.coordinatorRetrying
              ? <span data-testid="project-chat-retrying">{t('threads.chat.retrying', { detail: state.coordinatorRetrying })}</span>
              : <span>{t('threads.chat.working')}</span>}
          </div>
        )}
      </Info_Section>
      <ProjectChatComposer workspaceId={workspaceId} projectSlug={projectSlug} folder={state.folder} folderTrusted={state.folderTrusted} onSideQuestion={onSideQuestion} paused={!!state.pausedAt} runningElsewhere={state.runningElsewhere} />
    </div>
    {sideOpen && <ProjectSidePane side={side} onClose={() => setSideOpen(false)} />}
    </div>
  )
}

type ThreadAction = 'resolveThread' | 'reopenThread' | 'updateFromBase' | 'retrySetup' | 'startAnyway'

/** THR-05: a thread's worktree actions (Resolve, Reopen, Update from base, Retry setup, Start anyway). */
async function threadAction(action: ThreadAction, workspaceId: string, projectSlug: string, threadId: string, t: (key: string) => string): Promise<void> {
  try {
    await window.electronAPI.threads[action](workspaceId, projectSlug, threadId)
  } catch (err) {
    toast.error(t('threads.card.actionFailed'), { description: err instanceof Error ? err.message : String(err) })
  }
}

/**
 * THR-05: a thread's worktree setup on its card: running, or failed with Retry setup and Start
 * anyway (and the end of its output).
 */
function ThreadSetupLine({ thread, onAction }: { thread: ThreadRecord; onAction: (action: ThreadAction) => void }) {
  const { t } = useTranslation()
  const setup = thread.setup
  if (!setup || thread.resolvedAt) return null
  if (setup.state === 'running') {
    return (
      <div className="flex items-center gap-2 px-3 pb-2 text-label-sm text-tertiary" data-testid="thread-setup-running" role="status">
        <Loader2 className="size-3 animate-spin" aria-hidden="true" />
        <span>{t('threads.card.settingUp')}</span>
      </div>
    )
  }
  if (!setupBlocksStart(setup)) return null
  return (
    <div className="space-y-1.5 px-3 pb-2 text-label-sm" data-testid="thread-setup-failed">
      <div className="flex items-center gap-2 text-secondary">
        <AlertTriangle className="size-3.5 shrink-0 text-warning" aria-hidden="true" />
        <span>{t(setup.state === 'timed_out' ? 'threads.card.setupTimedOut' : 'threads.card.setupFailed')}</span>
      </div>
      {setup.output && (
        <details>
          <summary className="cursor-pointer text-tertiary">{t('threads.card.setupOutput')}</summary>
          <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap rounded bg-fill-hover p-2 font-mono text-[11px]">{setup.output.slice(-4000)}</pre>
        </details>
      )}
      <div className="flex gap-2">
        <Button size="sm" variant="secondary" onClick={() => onAction('retrySetup')} data-testid="thread-retry-setup">{t('threads.card.retrySetup')}</Button>
        <Button size="sm" variant="ghost" onClick={() => onAction('startAnyway')} data-testid="thread-start-anyway">{t('threads.card.startAnyway')}</Button>
      </div>
    </div>
  )
}

/** THR-05: where a thread works: its branch (the worktree on hover), or why its worktree was kept or that it was removed. */
function ThreadWorktreeLine({ thread }: { thread: ThreadRecord }) {
  const { t } = useTranslation()
  if (!thread.branch) return null
  const kept = worktreeKeptText(thread)
  return (
    <div className="flex min-w-0 flex-col gap-0.5 text-label-sm text-tertiary" data-testid="thread-worktree">
      <span className="flex min-w-0 items-center gap-1" title={thread.worktree ? t('threads.worktree.where', { worktree: thread.worktree, branch: thread.branch }) : undefined}>
        <GitBranch className="size-3 shrink-0" aria-hidden="true" />
        <span className="truncate font-mono" data-thread-branch={thread.branch}>{thread.branch}</span>
      </span>
      {kept && <span className="text-secondary" data-testid="thread-worktree-kept" data-kept-reason={thread.worktreeKept?.reason}>{t(kept.key, kept.values)}</span>}
      {!kept && thread.worktreeRemovedAt && <span data-testid="thread-worktree-removed">{t('threads.worktree.removed')}</span>}
    </div>
  )
}

/** Stop on a thread's card (THR-04). */
async function stopThread(workspaceId: string, projectSlug: string, threadId: string, t: (key: string) => string): Promise<void> {
  try {
    await window.electronAPI.threads.stopThread(workspaceId, projectSlug, threadId)
  } catch (err) {
    toast.error(t('threads.card.stopFailed'), { description: err instanceof Error ? err.message : String(err) })
  }
}

/** The outcome badge color of a report. */
const OUTCOME_COLORS: Record<ThreadReport['outcome'], BadgeColor> = {
  finished: 'success',
  blocked: 'warning',
  failed: 'destructive',
  stopped: 'default',
}

function ChatEntry({ entry, thread, workspaceId, projectSlug, onStop, onAction, onPrAction, threads, decisions, onCardAction, onOpen, onCompare, startedFor, retryable, onRetry, held }: {
  entry: ProjectChatEntry
  /** THR-23: the project is paused or runs in another window: nothing resumes from here. */
  held: boolean
  /** THR-17: Compare side by side. */
  onCompare: (threadIds: readonly string[]) => void
  /** THR-09: how many threads were started for each of the person's messages. */
  startedFor: ReadonlyMap<string, number>
  /** THR-09: this is the coordinator's latest failed turn, with nothing answered since: it offers Retry. */
  retryable: boolean
  onRetry: () => void
  thread?: ThreadRecord
  workspaceId: string
  projectSlug: string
  onStop: (threadId: string) => void
  onAction: (action: ThreadAction, threadId: string) => void
  onPrAction: (action: ThreadPrButton, threadId: string) => void | Promise<void>
  threads: ReadonlyMap<string, ThreadRecord>
  decisions: ReadonlyMap<string, CardDecision[]>
  onCardAction: (cardId: string, action: CardAction) => Promise<boolean>
  /** THR-07: open the thread's pane (and run What went wrong? there). */
  onOpen: (threadId: string, runInsights?: boolean) => void
}) {
  const { t, i18n } = useTranslation()
  switch (entry.kind) {
    // THR-08: the coordinator's cards; what the person did on one shows on it, not as a line.
    case 'suggested_threads':
      return <SuggestedThreadsCardView card={entry} decisions={decisions.get(entry.id) ?? []} threads={threads} onAction={onCardAction} />
    case 'plan_card':
      return <PlanCardView card={entry} decisions={decisions.get(entry.id) ?? []} threads={threads} onAction={onCardAction} />
    case 'decision_card':
      return <DecisionCardView card={entry} decisions={decisions.get(entry.id) ?? []} threads={threads} onAction={onCardAction} />
    case 'instructions_card':
      return <InstructionsCardView card={entry} decisions={decisions.get(entry.id) ?? []} threads={threads} onAction={onCardAction} />
    case 'folder_removal_card':
      return <FolderRemovalCardView card={entry} decisions={decisions.get(entry.id) ?? []} threads={threads} onAction={onCardAction} />
    // THR-24: Setup recommendations.
    case 'setup_card':
      return <SetupCardView card={entry} decisions={decisions.get(entry.id) ?? []} threads={threads} onAction={onCardAction} />
    // THR-17: several attempts at one task.
    case 'attempts_card':
      return <AttemptsCardView card={entry} decisions={decisions.get(entry.id) ?? []} threads={threads} onAction={onCardAction} onOpen={onOpen} onCompare={onCompare} />
    case 'decision':
      return null
    case 'user_message':
      // THR-09: the time it was sent, Edit and Delete.
      return <ProjectChatMessage entry={entry} workspaceId={workspaceId} projectSlug={projectSlug} threadsStarted={startedFor.get(entry.id) ?? 0} />
    case 'coordinator_message':
      return (
        <li className="max-w-[85%] px-1 py-1 text-label" data-chat-kind="coordinator" data-reply-to={entry.replyTo}>
          <div className="text-label-sm text-tertiary">{t('threads.chat.coordinator')}</div>
          <div className="whitespace-pre-wrap">{entry.text}</div>
        </li>
      )
    case 'thread_card':
      return (
        <li
          className={`relative rounded-md text-label inset-ring inset-ring-border ${thread ? 'cursor-pointer hover:bg-fill-hover/50' : ''}`}
          data-chat-kind="thread-card"
          data-thread-id={entry.threadId}
          data-reply-to={entry.replyTo}
          onClick={(event) => {
            // THR-07: a click on the card, not on one of its controls, opens the thread's pane.
            if (!thread || (event.target as HTMLElement).closest('button, a, input, textarea, select, [role="menu"], [role="dialog"]')) return
            onOpen(thread.id)
          }}
        >
          <ThreadColorStripe color={thread?.color} />
        <div className="flex items-center gap-2 px-3 py-2">
          {thread ? (
            <button type="button" className="min-w-0 truncate text-left font-medium hover:underline" onClick={() => onOpen(thread.id)} title={t('threads.card.open')} data-testid="thread-card-open">
              {thread.title}
            </button>
          ) : (
            <span className="min-w-0 truncate font-medium">{entry.title}</span>
          )}
          {thread && <ThreadStateBadge thread={thread} />}
          {thread?.attempt?.keptAt && <Info_Badge color="success" data-testid="attempt-kept">{t('threads.attempts.kept')}</Info_Badge>}
          {thread?.mode && thread.mode !== 'code' && (
            <Info_Badge color="muted" data-thread-mode={thread.mode}>{t('threads.card.mode', { mode: thread.mode === 'chat' ? t('threads.card.modeChat') : thread.mode })}</Info_Badge>
          )}
          {thread && STOPPABLE.has(threadState(thread)) && (
            <Button size="sm" variant="ghost" className="ml-auto" onClick={() => onStop(thread.id)} data-testid="thread-stop">
              <Square className="size-3" aria-hidden="true" />
              {t('threads.card.stop')}
            </Button>
          )}
        </div>
        {thread && <ThreadSetupLine thread={thread} onAction={(action) => onAction(action, thread.id)} />}
        {/* THR-14: Run / "App running on port N" with Stop, when the project has a run command. */}
        {thread && <ThreadAppLine thread={thread} />}
        {/* THR-10: what it waits for, and its budget (with Approve / Deny at it). */}
        {thread && (
          <div className="flex flex-col gap-1 px-3 pb-2 empty:hidden">
            <ThreadWaitsLine thread={thread} threads={[...threads.values()]} />
            <ThreadBudgetLine thread={thread} workspaceId={workspaceId} projectSlug={projectSlug} />
            {/* THR-22: what it asks to approve, with Approve, Allow for this thread and Deny. */}
            <ThreadAsks thread={thread} workspaceId={workspaceId} projectSlug={projectSlug} limit={OVERVIEW_ASKS_SHOWN} onMore={() => onOpen(thread.id)} />
            {/* THR-22: the question it put to you: Suggested answers, Your answer, Send. */}
            <ThreadQuestion thread={thread} workspaceId={workspaceId} projectSlug={projectSlug} />
            {/* THR-13: its other repositories and folders, and a folder request waiting on the person. */}
            <ThreadFoldersLine thread={thread} />
            <ThreadFolderRequest thread={thread} workspaceId={workspaceId} projectSlug={projectSlug} />
            {/* THR-12: "Rewound to your message of …" until it runs again. */}
            <ThreadRewoundLine thread={thread} />
          </div>
        )}
        {thread && <ThreadLimitLine thread={thread} />}
        {thread && <ThreadResumeLine workspaceId={workspaceId} projectSlug={projectSlug} thread={thread} held={held} />}
        {thread && (
          <div className="px-3 pb-2">
            <ThreadCardChecks workspaceId={workspaceId} projectSlug={projectSlug} thread={thread} />
          </div>
        )}
        {/* THR-15: Create PR, for an idle thread whose branch is pushed with no PR (a PR's own buttons are on its card). */}
        {thread && !thread.pr && (
          <div className="px-3 pb-2 empty:hidden">
            <ThreadPrButtons thread={thread} onAction={(action) => onPrAction(action, thread.id)} />
          </div>
        )}
        </li>
      )
    case 'thread_message':
      return <ThreadMessageLine entry={entry} threads={threads} />
    case 'pr_card':
      return <PrCard entry={entry} thread={thread} workspaceId={workspaceId} projectSlug={projectSlug} onAction={(action) => onPrAction(action, entry.threadId)} />
    case 'thread_report':
      return (
        <li className="ml-4 space-y-1 rounded-md bg-fill-hover px-3 py-2 text-label" data-chat-kind="thread-report" data-thread-id={entry.threadId} data-outcome={entry.report.outcome}>
          <Info_Badge color={OUTCOME_COLORS[entry.report.outcome]} dot>{t(THREAD_STATE_LABEL_KEYS[entry.report.outcome])}</Info_Badge>
          <ReportCardText text={entry.report.summary} testId="thread-report-summary" />
          {entry.report.did && <ReportCardText text={entry.report.did} className="text-secondary" />}
          {entry.report.waitsOn && <div className="text-secondary">{t('threads.report.waitsOn', { what: entry.report.waitsOn })}</div>}
          {(entry.report.delivered?.length ?? 0) > 0 && (
            <div className="break-words text-secondary" data-testid="thread-report-delivered">{t('threads.report.delivered', { files: entry.report.delivered!.join(', ') })}</div>
          )}
          <ReportDoneWhen doneWhen={entry.report.doneWhen} />
          {/* THR-14: its screenshots and the recordings of the journeys its reruns passed. */}
          <ReportPictures report={entry.report} threadId={entry.threadId} workspaceId={workspaceId} projectSlug={projectSlug} />
        </li>
      )
    case 'event':
      if (entry.event === 'pr_watch') return <PrWatchLine entry={entry} thread={thread} />
      if (entry.event === 'folder_answer') return <FolderAnswerLine entry={entry} />
      if (entry.event === 'messaging_loop') {
        // THR-10: two threads keep messaging each other; the coordinator was told.
        const title = (id?: string) => (id ? threads.get(id)?.title ?? id : '')
        return (
          <li className="ml-4 flex items-center gap-1.5 px-1 py-0.5 text-label-sm text-secondary" data-chat-kind="messaging-loop" data-thread-id={entry.threadId}>
            <MessagesSquare className="size-3.5 shrink-0" aria-hidden="true" />
            <span>{t('threads.message.loop', { a: title(entry.threadId), b: title(entry.otherThreadId) })}</span>
          </li>
        )
      }
      if (LIMIT_EVENTS.has(entry.event)) return <LimitEventLine entry={entry} thread={thread} />
      if (entry.event === 'update_from_base') {
        return <UpdateFromBaseLine entry={entry} thread={thread} />
      }
      if (entry.event === 'insights_offer') {
        // THR-07: Offer insights when a thread had trouble: nothing runs until it is clicked;
        // Dismiss runs nothing and the offer goes.
        if (!thread || !entry.reason || (decisions.get(entry.id) ?? []).some(d => d.action === 'dismiss')) return null
        return (
          <li className="ml-4 space-y-1.5 rounded-md px-3 py-2 text-label inset-ring inset-ring-border" data-chat-kind="insights-offer" data-thread-id={thread.id} data-reason={entry.reason}>
            <div className="flex items-start gap-2">
              <Lightbulb className="mt-0.5 size-4 shrink-0 text-secondary" aria-hidden="true" />
              <div>
                <div>{t(`threads.insightsOffer.reason.${entry.reason}`, { title: thread.title })}</div>
                <div className="text-label-sm text-tertiary">{t('threads.insightsOffer.text')}</div>
              </div>
            </div>
            <div className="flex gap-2 pl-6">
              <Button size="sm" variant="secondary" onClick={() => onOpen(thread.id, true)} data-testid="insights-offer-run">{t('threads.insightsOffer.run')}</Button>
              <Button size="sm" variant="ghost" onClick={() => onOpen(thread.id)}>{t('threads.insightsOffer.open')}</Button>
              <Button size="sm" variant="ghost" onClick={() => { void onCardAction(entry.id, { action: 'dismiss' }) }} data-testid="insights-offer-dismiss">{t('threads.cards.dismiss')}</Button>
            </div>
          </li>
        )
      }
      if (entry.event === 'attempt_kept') return <AttemptKeptLine entry={entry} thread={thread} />
      if (entry.event === 'first_look') {
        return (
          <li className="flex items-start gap-2 px-1 py-1 text-label text-secondary" data-chat-kind="first-look">
            <Telescope className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>{t('threads.chat.firstLook', { folder: entry.folder ?? '' })}</span>
          </li>
        )
      }
      if (entry.event === 'folder_added') {
        return (
          <li className="flex items-start gap-2 px-1 py-1 text-label text-secondary" data-chat-kind="folder-added">
            <FolderPlus className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>{t('threads.chat.folderAdded', { folder: entry.folder ?? '' })}</span>
          </li>
        )
      }
      if (entry.event === 'moved_to_thread' || entry.event === 'moved_to_folder') {
        // THR-11: a chat moved in as a thread, or a thread's work and chat moved back to the folder.
        return (
          <li className="flex items-start gap-2 px-1 py-1 text-label text-secondary" data-chat-kind={entry.event === 'moved_to_thread' ? 'moved-to-thread' : 'moved-to-folder'} data-thread-id={entry.threadId}>
            <FolderInput className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>
              {entry.event === 'moved_to_thread'
                ? t('threads.chat.movedToThread', { chat: entry.detail ?? '', folder: entry.folder ?? '' })
                : t('threads.chat.movedToFolder', { title: thread?.title ?? '', folder: entry.folder ?? '' })}
            </span>
          </li>
        )
      }
      if (entry.event === 'rewound') {
        // THR-12: the person rewound a thread to before one of its messages.
        return (
          <li className="ml-4 flex items-start gap-2 px-1 py-1 text-label text-secondary" data-chat-kind="rewound" data-thread-id={entry.threadId} data-rewind-mode={entry.mode}>
            <History className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>{t(entry.mode === 'files' ? 'threads.chat.rewound' : 'threads.chat.rewoundConversation', { title: thread?.title ?? '', time: entry.detail ? new Date(entry.detail).toLocaleString(i18n.language) : '' })}</span>
          </li>
        )
      }
      if (entry.event === 'rewind_undone') {
        // THR-12: the person undid a thread's rewind.
        return (
          <li className="ml-4 flex items-start gap-2 px-1 py-1 text-label text-secondary" data-chat-kind="rewind-undone" data-thread-id={entry.threadId}>
            <Undo2 className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>{t('threads.chat.rewindUndone', { title: thread?.title ?? '' })}</span>
          </li>
        )
      }
      if (entry.event === 'app_port') {
        // THR-14: the thread's own port was taken, so its app runs on another one.
        return (
          <li className="ml-4 flex items-start gap-2 px-1 py-1 text-label text-secondary" data-chat-kind="app-port" data-thread-id={entry.threadId} data-port={entry.port}>
            <Play className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>{t('threads.chat.appPort', { title: thread?.title ?? '', port: entry.port ?? 0, wanted: entry.wantedPort ?? 0 })}</span>
          </li>
        )
      }
      if (entry.event === 'coordinator_restarted') {
        return (
          <li className="flex items-start gap-2 px-1 py-1 text-label text-secondary" data-chat-kind="coordinator-restarted">
            <RotateCcw className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>{t('threads.chat.coordinatorRestarted')}</span>
          </li>
        )
      }
      return (
        <li className="flex items-start gap-2 px-1 py-1 text-label text-secondary" data-chat-kind="coordinator-failed">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />
          <span className="flex-1">{t('threads.chat.coordinatorFailed', { detail: entry.detail ?? '' })}</span>
          {/* THR-09: Retry sends what the failed turn carried again. */}
          {retryable && (
            <Button size="sm" variant="secondary" onClick={onRetry} data-testid="coordinator-retry">
              <RotateCcw className="size-3.5" aria-hidden="true" />
              {t('threads.chat.retry')}
            </Button>
          )}
        </li>
      )
  }
}

/** Every thread of the project, newest first, with its state. */
export function ProjectThreadsTab({ workspaceId, projectSlug, projectId }: TabProps) {
  const { t } = useTranslation()
  const { state, error } = useProjectThreads(workspaceId, projectSlug, projectId)
  const openPane = useOpenThreadPane(workspaceId, projectSlug)
  if (error) return <LoadError error={error} />
  if (!state) return null
  const threads = [...state.threads].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  return (
    <Info_Section title={t('threads.tab.threads')}>
      {threads.length === 0 ? (
        <div className="px-3.5 py-6 text-label text-tertiary" data-testid="project-threads-empty">{t('threads.list.empty')}</div>
      ) : (
        <ul className="divide-y divide-separator" data-testid="project-threads">
          {threads.map(thread => (
            <li key={thread.id} className="relative flex min-h-11 items-center gap-2 px-3.5 py-2 text-label" data-thread-id={thread.id}>
              <ThreadColorStripe color={thread.color} />
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <button type="button" className="truncate text-left hover:underline" onClick={() => openPane(thread.id)} title={t('threads.card.open')} data-testid="thread-row-open">
                  {thread.title}
                </button>
                <ThreadWorktreeLine thread={thread} />
                <ThreadWaitsLine thread={thread} threads={state.threads} />
                <ThreadBudgetLine thread={thread} workspaceId={workspaceId} projectSlug={projectSlug} />
                <ThreadFoldersLine thread={thread} />
                <ThreadFolderRequest thread={thread} workspaceId={workspaceId} projectSlug={projectSlug} />
                {thread.pr && (
                  <span className="flex items-center gap-1 text-label-sm text-tertiary" data-thread-pr={thread.pr.number} data-pr-state={thread.pr.state}>
                    <GitPullRequest className="size-3 shrink-0" aria-hidden="true" />
                    {t('threads.pr.line', { pr: thread.pr.number, status: threadPrStatusKeys(thread.pr).map(key => t(key)).join(' · ') })}
                  </span>
                )}
              </div>
              <ThreadStateBadge thread={thread} />
              <ThreadRowActions thread={thread} onAction={(action) => threadAction(action, workspaceId, projectSlug, thread.id, t)} />
            </li>
          ))}
        </ul>
      )}
    </Info_Section>
  )
}

/** THR-05: Update from base (a thread with its worktree), Resolve, and Reopen (a resolved thread). */
function ThreadRowActions({ thread, onAction }: { thread: ThreadRecord; onAction: (action: ThreadAction) => void }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const run = (action: ThreadAction) => {
    setBusy(true)
    void Promise.resolve(onAction(action)).finally(() => setBusy(false))
  }
  const hasWorktree = !!thread.worktree && !thread.worktreeRemovedAt
  return (
    <div className="flex shrink-0 items-center gap-1">
      {busy && <Loader2 className="size-3.5 animate-spin text-tertiary" aria-hidden="true" />}
      {!thread.resolvedAt && hasWorktree && !thread.running && (
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => run('updateFromBase')} data-testid="thread-update-from-base" title={t('threads.row.updateFromBase')}>
          <GitMerge className="size-3.5" aria-hidden="true" />
          {t('threads.row.updateFromBase')}
        </Button>
      )}
      {thread.resolvedAt ? (
        // THR-11: a thread moved back to the person's folder is an ordinary chat now: no Reopen.
        !thread.movedToFolderAt && <Button size="sm" variant="ghost" disabled={busy} onClick={() => run('reopenThread')} data-testid="thread-reopen">
          <RotateCcw className="size-3.5" aria-hidden="true" />
          {t('threads.row.reopen')}
        </Button>
      ) : thread.sessionId && (
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => run('resolveThread')} data-testid="thread-resolve">
          <CheckCircle2 className="size-3.5" aria-hidden="true" />
          {t('threads.row.resolve')}
        </Button>
      )}
    </div>
  )
}

/** THR-05: how Update from base went, in the project chat. */
function UpdateFromBaseLine({ entry, thread }: { entry: Extract<ProjectChatEntry, { kind: 'event' }>; thread?: ThreadRecord }) {
  const { t } = useTranslation()
  const values = { title: thread?.title ?? '', base: thread?.base ?? '', detail: entry.detail ?? '' }
  const text = (() => {
    switch (entry.outcome) {
      case 'merged': return t('threads.chat.updateFromBase.merged', values)
      case 'up_to_date': return t('threads.chat.updateFromBase.upToDate', values)
      case 'conflict': return t('threads.chat.updateFromBase.conflict', values)
      case 'refused': return entry.detail === 'merging' ? t('threads.chat.updateFromBase.refusedMerging', values) : t('threads.chat.updateFromBase.refusedDirty', values)
      default: return t('threads.chat.updateFromBase.failed', values)
    }
  })()
  const warn = entry.outcome !== 'merged' && entry.outcome !== 'up_to_date'
  return (
    <li className="flex items-start gap-2 px-1 py-1 text-label text-secondary" data-chat-kind="update-from-base" data-outcome={entry.outcome}>
      {warn ? <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" /> : <GitMerge className="mt-0.5 size-4 shrink-0" aria-hidden="true" />}
      <span>{text}</span>
    </li>
  )
}

/**
 * The Overview (THR-18): the project's threads grouped by state, needs-you first, with filters,
 * unread dots, and each row's Rename…, Pin, Snooze, Color and Export….
 */
export function ProjectOverviewTab({ workspaceId, projectSlug, projectId, projectName }: TabProps) {
  const { state, error } = useProjectThreads(workspaceId, projectSlug, projectId)
  if (error) return <LoadError error={error} />
  if (!state) return null
  return (
    <ProjectOverview
      workspaceId={workspaceId}
      projectSlug={projectSlug}
      projectName={projectName ?? projectSlug}
      state={state}
      stateColors={THREAD_STATE_COLORS}
    />
  )
}

/** THR-04: a report's text on its card, cut when it is long, with Show more / Show less. */
function ReportCardText({ text, className, testId }: { text: string; className?: string; testId?: string }) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  const shown = reportCardText(text, expanded)
  return (
    <div className={className} data-testid={testId}>
      <div className="whitespace-pre-wrap break-words">{shown.text}</div>
      {shown.cut && (
        <button
          type="button"
          className="mt-0.5 text-label-sm font-medium text-accent hover:underline"
          aria-expanded={expanded}
          onClick={() => setExpanded(v => !v)}
        >
          {expanded ? t('threads.pane.showLess') : t('threads.pane.showMore')}
        </button>
      )}
    </div>
  )
}
