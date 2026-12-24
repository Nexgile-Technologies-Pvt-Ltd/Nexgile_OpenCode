/**
 * A project's chat (THR-01, issue #142; THR-03), the main view of a project while the
 * `threads.enabled` setting is on (`ProjectWorkspace`). It reads the project's records from
 * `projects/{slug}/threads/` through the threads service (`threads:getProject`) and reloads when it
 * says they changed.
 *
 * Each message wakes the project's coordinator, which answers in the chat or starts threads whose
 * cards sit under the message. The threads list, the Overview's groups and a thread's pane are in
 * the panel at the right of the chat (`ProjectThreadsPanel`, `ThreadPane`).
 */

import * as React from 'react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, ChevronDown, ChevronRight, CircleCheck, CircleDashed, CircleX, ClipboardList, Lightbulb, FolderInput, FolderPlus, FolderX, GitMerge, History, Loader2, MessagesSquare, Play, RotateCcw, Square, Telescope, Undo2 } from 'lucide-react'
import { toast } from 'sonner'
import { Info_Alert, Info_Badge } from '@/components/info'
import { Button, IconButton } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { CHAT_LAYOUT } from '@/config/layout'
import type { ProjectChatEntry, ProjectThreadsState, ThreadAppCheck, ThreadRecord, ThreadReport } from '@nexgile/shared/threads/types'
import { THREAD_STATE_LABEL_KEYS, orderProjectChat, threadState, type ThreadState } from '@nexgile/shared/threads/state'
import { ThreadColorStripe, ThreadStateIcon } from './ProjectOverview'
import { setupBlocksStart } from '@nexgile/shared/threads/worktrees'
import { ReportDoneWhen, ThreadCardChecks } from './ThreadChecks'
import { cardDecisions, type CardAction, type CardDecision } from '@nexgile/shared/threads/cards'
import { DecisionCardView, FolderRemovalCardView, SetupCardView,
  InstructionsCardView, PlanCardView, SuggestedThreadsCardView, useProjectCardAction } from './ProjectChatCards'
import { AttemptKeptLine, AttemptsCardView } from './ProjectAttempts'
import { ProjectChatComposer } from './ProjectChatComposer'
import { FolderTrustBanner, folderName } from '@/components/app-shell/input/FolderTrustBanner'
import { useTrustFolder } from '@/hooks/useTrustFolder'
import { parseProjectCommand, type ParsedProjectCommand } from '@nexgile/shared/threads/project-commands'
import { ProjectChatMessage } from './ProjectChatMessage'
import type { ThreadPrButton } from '@nexgile/shared/threads/pull-requests'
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
import { ReportArtifacts } from '@/components/projects/ProjectArtifacts'
import { CoordinatorChatMessage } from './CoordinatorChatMessage'
import { useFollowNewest } from './follow-newest'
import { DeliveredFiles } from '@/components/deliverables/DeliveredFiles'
import { CoordinatorModelPicker, ProjectFolderChip } from './ComposerSelect'
import { TextWithCode } from './TextWithCode'
import { useAtom, useSetAtom } from 'jotai'
import { ChatReplyContext, type ChatReply } from '@nexgile/ui'
import { projectReplyKey, replyDraftsAtom, withReplyDraft } from '@/atoms/reply-drafts'
import { projectSettingsOpenAtom } from '@/atoms/project-page'
import { ProcessingIndicator } from '@/components/app-shell/chat-display/ProcessingIndicator'
import type { LoadedProject } from '@nexgile/shared/projects'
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
    // A read the dropped connection cut off, or changes made while it was down (the web app, WEB-05): read again
    const offReconnected = window.electronAPI.onReconnected(() => { void load() })
    return () => { off(); offReconnected() }
  }, [load, workspaceId, projectId])

  return { state, error, reload: load }
}

/** Why no thread can work in the project's folder yet: none (with the settings that take one), or not trusted (with Trust folder). */
export function ThreadFolderNotice({ state, onTrusted, onAddFolder }: { state: ProjectThreadsState; onTrusted: () => void; onAddFolder: () => void }) {
  const { t } = useTranslation()
  const { busy, trust } = useTrustFolder(onTrusted)
  if (state.folderTrusted === null) {
    return (
      <Info_Alert icon={<FolderX />} data-testid="threads-no-folder">
        <Info_Alert.Title>{t('threads.folder.noneTitle')}</Info_Alert.Title>
        <Info_Alert.Description>{t('threads.folder.noneBody')}</Info_Alert.Description>
        <Button size="sm" variant="secondary" className="mt-2" onClick={onAddFolder} data-testid="threads-add-folder">
          <FolderPlus className="size-3.5" aria-hidden="true" />
          {t('threads.folder.add')}
        </Button>
      </Info_Alert>
    )
  }
  if (state.folderTrusted || !state.folder) return null
  const folder = state.folder
  // The chat's trust banner, just above the message box, with the project's words
  return (
    <FolderTrustBanner
      folder={folder}
      message={t('threads.folder.untrustedBody', { folder: folderName(folder) })}
      neverTrustedMessage={t('threads.folder.neverTrustedBody', { folder: folderName(folder) })}
      busy={busy}
      onTrust={() => void trust(folder)}
      data-testid="threads-untrusted-folder"
    />
  )
}

export function ThreadStateBadge({ thread }: { thread: ThreadRecord }) {
  const { t } = useTranslation()
  const state = threadState(thread)
  return (
    <Info_Badge color={THREAD_STATE_COLORS[state]} dot data-thread-state={state} data-stop-reason={thread.stopped?.reason}>
      {t(threadStateLabelKey(thread))}
    </Info_Badge>
  )
}

export function LoadError({ error }: { error: string }) {
  const { t } = useTranslation()
  return (
    <Info_Alert variant="error">
      <Info_Alert.Description>{t('threads.loadFailed', { error })}</Info_Alert.Description>
    </Info_Alert>
  )
}

/**
 * The project chat (THR-03), as the project's main view: the person's messages, the coordinator's
 * answers, and each thread's card and report, the newest at the bottom above the message box. A
 * thread opened from its card (or What went wrong?), Compare side by side and `/btw` open in the
 * panel at the right of the chat (`ProjectWorkspace`), never in place of it.
 */
export function ProjectChatColumn({ workspaceId, projectSlug, projectName, goal, project, state, reload, onOpenThread, onSideQuestion, onCommand, onCompare }: {
  workspaceId: string
  projectSlug: string
  projectName: string
  goal?: string
  /** For the coordinator's profile and effort under the message box. */
  project?: LoadedProject
  state: ProjectThreadsState
  reload: () => void
  onOpenThread: (threadId: string, runInsights?: boolean) => void
  onSideQuestion: (question: string) => void
  /** The project chat's own `/` commands (`/goal`, `/context`, `/model`, …), run by the page. */
  onCommand?: (command: ParsedProjectCommand) => void
  onCompare: (threadIds: readonly string[]) => void
}) {
  const { t } = useTranslation()
  const onCardAction = useProjectCardAction(workspaceId, projectSlug)
  const scrollRef = useRef<HTMLDivElement>(null)
  // Follows the newest entry while the person is at the bottom, as a chat does
  useFollowNewest(scrollRef, `${state.chat.length} ${state.coordinatorWorking} ${state.coordinatorSilent}`)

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
  const openSettings = useSetAtom(projectSettingsOpenAtom)
  // The folder is in the settings' Environment page
  const openFolderSettings = () => openSettings({ projectSlug, section: 'environment' })
  // Stop (or Esc in the box), as in a chat: its reply stops; threads go on.
  const stopCoordinator = () => {
    void window.electronAPI.threads.stopCoordinator(workspaceId, projectSlug).catch((err: unknown) => {
      toast.error(t('threads.chat.stopFailed'), { description: err instanceof Error ? err.message : String(err) })
    })
  }
  // The working line counts from when its reply began, as the chat's does, also on a page that was opened meanwhile.
  const [workingSince, setWorkingSince] = useState<number | undefined>(undefined)
  const workingMs = useRef(state.coordinatorWorkingMs)
  workingMs.current = state.coordinatorWorkingMs
  useEffect(() => {
    setWorkingSince(state.coordinatorWorking ? Date.now() - (workingMs.current ?? 0) : undefined)
  }, [state.coordinatorWorking])

  // Reply to a message: the person's own or the coordinator's. Reply puts it above the box; a
  // reply's quote brings the original back into view and rings it for a moment.
  const replyKey = projectReplyKey(state.projectId)
  const [replyDrafts, setReplyDrafts] = useAtom(replyDraftsAtom)
  const replyDraft = replyDrafts[replyKey]
  // A reply whose message was deleted meanwhile has nothing left to answer: its bar goes
  useEffect(() => {
    if (!replyDraft) return
    const original = state.chat.find(entry => entry.id === replyDraft.messageId)
    const answerable = original?.kind === 'coordinator_message' || (original?.kind === 'user_message' && !original.deletedAt)
    if (!answerable) setReplyDrafts(drafts => withReplyDraft(drafts, replyKey, null))
  }, [replyDraft, state.chat, replyKey, setReplyDrafts])
  const chatReply = React.useMemo<ChatReply>(() => ({
    reply: (ref) => setReplyDrafts(drafts => withReplyDraft(drafts, replyKey, ref)),
    openOriginal: (messageId) => {
      const original = state.chat.find(entry => entry.id === messageId)
      const target = original && !(original.kind === 'user_message' && original.deletedAt)
        ? scrollRef.current?.querySelector<HTMLElement>(`[data-entry-id="${CSS.escape(messageId)}"]`)
        : null
      if (!target) {
        toast.info(t('chat.reply.originalGone'))
        return
      }
      target.scrollIntoView({ behavior: 'smooth', block: 'center' })
      target.setAttribute('data-reply-flash', 'true')
      setTimeout(() => target.removeAttribute('data-reply-flash'), 2400)
    },
    assistantLabel: t('threads.chat.coordinator'),
  }), [replyKey, setReplyDrafts, state.chat, t])

  return (
    <ChatReplyContext.Provider value={chatReply}>
    <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-testid="project-chat">
      <div
        ref={scrollRef}
        // Positioned, so it clips what is positioned inside it (a screen-reader label): out of it, that
        // stretched the whole window's panels, which a focus could then scroll up.
        className="relative min-h-0 flex-1 overflow-y-auto"
      >
        {/* A long path or link breaks where it must: nothing in the column is wider than it, which would
            make the whole project chat scroll sideways (a code block scrolls in its own box) */}
        <div className={cn(CHAT_LAYOUT.maxWidth, 'mx-auto flex min-h-full w-full min-w-0 flex-col gap-3 px-6 py-6 wrap-anywhere')}>
          {chat.length === 0 ? (
            <div className="my-auto flex flex-col items-center gap-2 py-16 text-center" data-testid="project-chat-empty">
              <MessagesSquare className="size-6 text-tertiary" aria-hidden="true" />
              <div className="text-label-lg font-medium text-foreground">{projectName}</div>
              {goal && <div className="max-w-md text-label text-secondary">{goal}</div>}
              <div className="max-w-md text-label text-tertiary">{t('threads.chat.empty')}</div>
            </div>
          ) : (
            <ThreadAppsProvider workspaceId={workspaceId} projectSlug={projectSlug} available={state.appsAvailable === true}>
            <ol
              className={cn(
                'space-y-3',
                CHAT_LAYOUT.agentEntriesFreeSide,
                // The message a reply's quote was clicked for, ringed for a moment
                '[&_[data-reply-flash]]:rounded-lg [&_[data-reply-flash]]:ring-2 [&_[data-reply-flash]]:ring-info [&_[data-reply-flash]]:ring-offset-4 [&_[data-reply-flash]]:ring-offset-paper',
              )}
              data-testid="project-chat-entries"
            >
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
                  onOpen={onOpenThread}
                  onCompare={onCompare}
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
            <div className="flex flex-wrap items-center gap-2 rounded-md px-3 py-2 text-label inset-ring inset-ring-border" role="status" data-testid="project-chat-silent">
              <AlertTriangle className="size-4 shrink-0 text-warning" aria-hidden="true" />
              <span className="flex-1">{t('threads.chat.silent')}</span>
              <Button size="sm" variant="secondary" onClick={() => void restart()} data-testid="project-chat-restart">
                <RotateCcw className="size-3.5" aria-hidden="true" />
                {t('threads.chat.restart')}
              </Button>
            </div>
          )}
          {state.coordinatorWorking && (
            <div className="px-1" data-testid="project-chat-working" role="status" aria-label={t('threads.chat.working')}>
              {/* THR-09: while its request is retried, what failed and the attempt, in place of the working words. */}
              <ProcessingIndicator
                startTime={workingSince}
                statusMessage={state.coordinatorRetrying ? t('threads.chat.retrying', { detail: state.coordinatorRetrying }) : undefined}
              />
              {state.coordinatorRetrying && <span className="sr-only" data-testid="project-chat-retrying">{state.coordinatorRetrying}</span>}
            </div>
          )}
        </div>
      </div>
      {/* What the person must act on stays in view above the box, however far the chat scrolled. */}
      <div className={cn(CHAT_LAYOUT.maxWidth, 'mx-auto flex w-full shrink-0 flex-col gap-2 px-6 pt-2 pb-4')}>
        <ThreadFolderNotice state={state} onTrusted={() => {
          reload()
          // Queued threads start now that the folder is trusted (THR-04).
          void window.electronAPI.threads.openProject(workspaceId, projectSlug).catch(() => {})
        }} onAddFolder={openFolderSettings} />
        <RunningElsewhereBanner runningElsewhere={state.runningElsewhere} />
        <PausedBanner workspaceId={workspaceId} projectSlug={projectSlug} pausedAt={state.pausedAt} />
        <AppClosedBanner workspaceId={workspaceId} projectSlug={projectSlug} state={state} />
        <ProjectChatComposer
          workspaceId={workspaceId}
          projectSlug={projectSlug}
          folder={state.folder}
          folderTrusted={state.folderTrusted}
          onSideQuestion={onSideQuestion}
          onCommand={onCommand}
          paused={!!state.pausedAt}
          runningElsewhere={state.runningElsewhere}
          working={state.coordinatorWorking && !state.runningElsewhere}
          onStop={stopCoordinator}
          leading={state.folder ? <ProjectFolderChip folder={state.folder} onOpen={openFolderSettings} /> : undefined}
          // As the chat's row: the chat's model chip, then its context meter
          toolbar={project && !state.runningElsewhere ? (
            <CoordinatorModelPicker
              workspaceId={workspaceId}
              project={project}
              sessionId={state.coordinatorSessionId}
              working={!!state.coordinatorWorking}
              onOpenContext={onCommand ? () => {
                const context = parseProjectCommand('/context')
                if (context) onCommand(context)
              } : undefined}
            />
          ) : undefined}
          replyKey={replyKey}
        />
      </div>
    </div>
    </ChatReplyContext.Provider>
  )
}

export type ThreadAction = 'resolveThread' | 'reopenThread' | 'updateFromBase' | 'retrySetup' | 'startAnyway'

/** THR-05: a thread's worktree actions (Resolve, Reopen, Update from base, Retry setup, Start anyway). */
export async function threadAction(action: ThreadAction, workspaceId: string, projectSlug: string, threadId: string, t: (key: string) => string): Promise<void> {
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

/** Stop on a thread's card (THR-04). */
export async function stopThread(workspaceId: string, projectSlug: string, threadId: string, t: (key: string) => string): Promise<void> {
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
      // Its words and artifacts, its reactions, and React and Copy on hover
      return <CoordinatorChatMessage entry={entry} threads={threads} workspaceId={workspaceId} projectSlug={projectSlug} />
    case 'thread_card':
      return (
        <li
          className={`group relative overflow-hidden rounded-xl border border-subtle bg-background text-label shadow-elev-0 transition-colors duration-micro ${thread ? 'cursor-pointer hover:border-default hover:bg-fill-hover/40' : ''}`}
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
        {/* Its state's mark, its title and badges, then Stop and the arrow that opens it. */}
        <div className="flex items-center gap-2.5 px-3 py-2.5">
          {thread ? <ThreadStateIcon thread={thread} /> : <CircleDashed className="size-4 shrink-0 text-tertiary" aria-hidden="true" />}
          {thread ? (
            <button type="button" className="min-w-0 truncate text-left font-medium hover:underline" onClick={() => onOpen(thread.id)} title={t('threads.card.open')} data-testid="thread-card-open">
              {thread.title}
            </button>
          ) : (
            <span className="min-w-0 truncate font-medium">{entry.title}</span>
          )}
          {thread?.attempt?.keptAt && <Info_Badge color="success" data-testid="attempt-kept">{t('threads.attempts.kept')}</Info_Badge>}
          {thread?.mode && thread.mode !== 'code' && (
            <Info_Badge color="muted" data-thread-mode={thread.mode}>{t('threads.card.mode', { mode: thread.mode === 'chat' ? t('threads.card.modeChat') : thread.mode })}</Info_Badge>
          )}
          <div className="ml-auto flex shrink-0 items-center gap-1">
            {thread && <ThreadStateBadge thread={thread} />}
            {thread && STOPPABLE.has(threadState(thread)) && (
              <IconButton size="sm" aria-label={t('threads.card.stop')} tooltip icon={<Square className="size-3" />} onClick={() => onStop(thread.id)} data-testid="thread-stop" />
            )}
            {thread && <ChevronRight className="size-4 text-tertiary transition-transform duration-micro group-hover:translate-x-0.5" aria-hidden="true" />}
          </div>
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
          <div className="px-3 pb-2.5">
            <ThreadCardChecks workspaceId={workspaceId} projectSlug={projectSlug} thread={thread} folded />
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
      return <ThreadReportItem entry={entry} workspaceId={workspaceId} projectSlug={projectSlug} />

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
      if (entry.event === 'work_item_run') {
        // HND-02: the thread was started from a work item (Run in cloud, or HND-03 on the desktop).
        const person = entry.requestedBy?.trim()
        return (
          <li className="ml-4 flex items-start gap-2 px-1 py-1 text-label text-secondary" data-chat-kind="work-item-run" data-thread-id={entry.threadId} data-work-item={entry.workItemKey}>
            <ClipboardList className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>{person ? t('threads.chat.workItemRun', { key: entry.workItemKey ?? '', person }) : t('threads.chat.workItemRunNoPerson', { key: entry.workItemKey ?? '' })}</span>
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
      if (entry.event === 'coordinator_stopped') {
        return (
          <li className="flex items-start gap-2 px-1 py-1 text-label text-secondary" data-chat-kind="coordinator-stopped">
            <Square className="mt-1 size-3 shrink-0 fill-current" aria-hidden="true" />
            <span>{t('threads.chat.coordinatorStopped')}</span>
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
 * THR-04: a thread's report under its card. It starts folded: the outcome, three lines of the
 * summary, how many "Done when" lines were met, then what waits, what it delivered and its pictures.
 * Show more gives the whole summary, then, as the Coding Agent's report does, what it did, assumed
 * and could not reach, and each line with how it was checked.
 */
/** The label of each thing the app found of a report (#343-#345). */
const APP_CHECK_LABEL_KEYS: Record<ThreadAppCheck['kind'], string> = {
  no_report: 'threads.report.appCheck.noReport',
  no_change: 'threads.report.appCheck.noChange',
  not_verified: 'threads.report.appCheck.notVerified',
}

function ThreadReportItem({ entry, workspaceId, projectSlug }: {
  entry: Extract<ProjectChatEntry, { kind: 'thread_report' }>
  workspaceId: string
  projectSlug: string
}) {
  const { t } = useTranslation()
  const { report } = entry
  const [open, setOpen] = useState(false)
  // Whether the folded summary is longer than its three lines (measured only while folded).
  const [summaryCut, setSummaryCut] = useState(false)
  const summaryRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = summaryRef.current
    if (open || !el) return
    const measure = () => setSummaryCut(el.scrollHeight > el.clientHeight + 1)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [open, report.summary])
  const did = report.did.trim()
  const assumed = report.assumed.filter(item => item.trim())
  const couldNotReach = report.couldNotReach.filter(item => item.trim())
  const lines = report.doneWhen
  const met = lines.filter(item => item.met).length
  const more = summaryCut || !!did || assumed.length > 0 || couldNotReach.length > 0 || lines.length > 0
  const bodyId = `thread-report-${entry.id}`
  return (
    <li className="ml-4 rounded-md bg-fill-hover px-3 py-2 text-label" data-chat-kind="thread-report" data-thread-id={entry.threadId} data-outcome={report.outcome} data-open={open}>
      <div className="flex min-h-6 items-center gap-2">
        <Info_Badge color={OUTCOME_COLORS[report.outcome]} dot>{t(THREAD_STATE_LABEL_KEYS[report.outcome])}</Info_Badge>
        {more && (
          <button
            type="button"
            className="-mr-1 ml-auto flex shrink-0 items-center gap-1 rounded-sm px-1.5 py-0.5 text-label-sm font-medium text-secondary hover:bg-fill-hover hover:text-foreground"
            aria-expanded={open}
            aria-controls={bodyId}
            onClick={() => setOpen(on => !on)}
            data-testid="thread-report-toggle"
          >
            {open ? t('threads.pane.showLess') : t('threads.pane.showMore')}
            <ChevronDown className={cn('size-3.5 transition-transform duration-micro', open && 'rotate-180')} aria-hidden="true" />
          </button>
        )}
      </div>
      <div id={bodyId} className="mt-1.5 space-y-2">
        <div
          ref={summaryRef}
          className={cn('whitespace-pre-wrap break-words', !open && 'line-clamp-3')}
          data-testid="thread-report-summary"
        >
          <TextWithCode text={reportCardText(report.summary, open).text} />
        </div>
        {/* #343-#345: what the app itself found of the report, never folded away. */}
        {report.appChecks?.map(check => (
          <div key={check.kind} className="flex items-start gap-1.5 text-label-sm" data-testid="thread-report-app-check" data-kind={check.kind}>
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" aria-hidden="true" />
            <div className="min-w-0 break-words">
              <span className="font-medium">{t(APP_CHECK_LABEL_KEYS[check.kind])}</span>
              {report.reportedOutcome && check.kind === 'not_verified' && (
                <span className="text-secondary"> · {t('threads.report.reportedOutcome', { outcome: t(THREAD_STATE_LABEL_KEYS[report.reportedOutcome]) })}</span>
              )}
              <div className="text-secondary">{check.note}</div>
            </div>
          </div>
        ))}
        {open && did && (
          <ReportSection label={t('threads.report.did')} testId="thread-report-did">
            <div className="whitespace-pre-wrap break-words"><TextWithCode text={did} /></div>
          </ReportSection>
        )}
        {open && assumed.length > 0 && (
          <ReportSection label={t('threads.report.assumed')} testId="thread-report-assumed">
            <ReportList items={assumed} />
          </ReportSection>
        )}
        {open && couldNotReach.length > 0 && (
          <ReportSection label={t('threads.report.couldNotReach')} testId="thread-report-could-not-reach">
            <ReportList items={couldNotReach} />
          </ReportSection>
        )}
        {report.waitsOn && <div className="text-secondary">{t('threads.report.waitsOn', { what: report.waitsOn })}</div>}
        {/* ART-25: the artifacts it named, as compact cards (the version it reported), before its files. */}
        <ReportArtifacts report={report} />
        {/* ART-01: each file it delivered, with Open (inside the app). */}
        <DeliveredFiles report={report} threadId={entry.threadId} workspaceId={workspaceId} projectSlug={projectSlug} />
        {open
          ? <ReportDoneWhen doneWhen={lines} />
          : lines.length > 0 && (
            <div className="flex items-center gap-1.5 text-label-sm text-secondary" data-testid="thread-report-done-when-count">
              {met === lines.length
                ? <CircleCheck className="size-3.5 shrink-0 text-success" aria-hidden="true" />
                : <CircleX className="size-3.5 shrink-0 text-destructive" aria-hidden="true" />}
              <span className="font-medium">{t('threads.report.doneWhen')}</span>
              <span className="tabular-nums">{met}/{lines.length}</span>
            </div>
          )}
        {/* THR-14: its screenshots and the recordings of the journeys its reruns passed. */}
        <ReportPictures report={report} threadId={entry.threadId} workspaceId={workspaceId} projectSlug={projectSlug} />
      </div>
    </li>
  )
}

/** One labelled part of an open report (Did, Assumed, Could not reach). */
function ReportSection({ label, testId, children }: { label: string; testId: string; children: React.ReactNode }) {
  return (
    <div className="space-y-0.5" data-testid={testId}>
      <div className="text-label-sm font-medium text-secondary">{label}</div>
      {children}
    </div>
  )
}

function ReportList({ items }: { items: string[] }) {
  return (
    <ul className="list-disc space-y-0.5 pl-5 marker:text-tertiary">
      {items.map((item, index) => <li key={index} className="break-words">{item}</li>)}
    </ul>
  )
}
