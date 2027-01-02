/**
 * The thread pane (THR-07, issue #148), after the Coding Agent's `ThreadPane.tsx`: a thread opened
 * from its card, its row in the threads list or a link, in the panel at the right of the project
 * chat (header: Threads › title, Stop, Review changes, Resolve, More actions, expand, close).
 *
 * A thread that started shows its own chat as the session view does (its messages, tools and the
 * working line, newest at the bottom, its message box with Stop; Esc twice stops it): what the person writes
 * there goes to the thread through the runner, read at its next step while it works and carried on
 * with once it reported. Above the chat are what it waits on (its setup, asks, budget, folders, Resume) and
 * its "Done when" checklist. A thread that has not started shows its task, its checklist, and a
 * box whose words are added to its task, with its own **Profile and effort**; Esc does nothing there.
 *
 * ➕ OpenCode: **Open its chat** opens the thread's session in the session view.
 *
 * THR-11: **Review changes** shows what the thread changed in place of its chat (Esc closes it,
 * and never stops the thread); **More actions** has **Steps** (each step, cut at 4,000 characters
 * with **Show more**, and THR-12's **Rewind to here**), **What went wrong?** (once it reported or
 * stopped: one request with no tools that keeps its Insights on the thread), **Open its chat**,
 * **Reopen**, **Update from base**, **Apply to my folder** and **Move back to my folder**.
 *
 * THR-23: **More actions** has the project's **Pause** (**Resume** while it is paused); a thread the
 * app's closing stopped has **Resume**; in a window that shows the project read-only (another
 * window runs it) nothing typed here is sent.
 */

import { emptyAtOnce, writtenSince } from '@nexgile/ui/after-sending'
import { ThreadArtifacts } from '@/components/projects/ProjectArtifacts'
import { DeliveredFiles } from '@/components/deliverables/DeliveredFiles'
import * as React from 'react'
import { lazy, Suspense, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDownToLine, ArrowLeft, AudioLines, CheckCircle2, ChevronRight, ExternalLink, FileDiff, FolderInput, Footprints, GitMerge, Lightbulb, Link2, ListOrdered, Loader2, Maximize2, Minimize2, MoreHorizontal, Pause, Play, RotateCcw, Square, UserPlus, X } from 'lucide-react'
import { toast } from 'sonner'
import { Info_Badge } from '@/components/info'
import { OpenInVsCodeItem } from '@/components/files/OpenInVsCode'
import { Button, IconButton } from '@/components/ui/button'
import { Markdown } from '@/components/markdown'
import { useSetAtom } from 'jotai'
import { replyDraftsAtom, takeOutgoingReply, withReplyDraft } from '@/atoms/reply-drafts'
import { useKeptWords, useWordsMovedToChat } from '@/hooks/useKeptWords'
import { appendRestoredInput } from '@/lib/input-text'
import type { ChatDisplayHandle } from '@/components/app-shell/ChatDisplay'
import { AppShellProvider, useAppShellContext, useOptionalAppShellContext, type AppShellContextType } from '@/context/AppShellContext'
import { useEscapeInterrupt } from '@/context/EscapeInterruptContext'
import { chatSharesOfHost, ownUseOfHost, threadMachinesOfHost, useChatShareOffered, useFeatureOn, useRoleAllows, useTalkOfHost, useLooksOnly } from '@/host'
import { useShowStep } from '@/hooks/useLookBackPane'
import { useMessageBox } from '@/hooks/useMessageBox'
import { useReconnectCount } from '@/hooks/useReconnectCount'
import { useThreadScreen } from '@/hooks/useWorkspaceScreenSync'
import { hasOpenOverlay } from '@/lib/overlay-detection'
import { navigate, routes } from '@/lib/navigate'
import ChatPage from '@/pages/ChatPage'
import type { ThreadRecord, ThreadRewindMode } from '@nexgile/shared/threads/types'
import type { ThreadStep } from '@nexgile/shared/threads/pane'
import { threadState } from '@nexgile/shared/threads/state'
import { ThreadColorStripe } from './ProjectOverview'
import { ThreadCardChecks } from './ThreadChecks'
import { ThreadStartedLine } from './ThreadStarted'
import { ThreadBudgetLine, ThreadWaitsLine } from './ThreadWaits'
import { ThreadIncident } from './ThreadIncident'
import { ThreadOutside } from './ThreadOutside'
import { TextWithCode } from './TextWithCode'
import { ThreadAsks, ThreadQuestion } from './ThreadAsks'
import { ThreadFolderGrants, ThreadFolderRequest, ThreadFoldersLine } from './ThreadFolders'
import { RewindToHere, ThreadRewoundLine } from './ThreadRewind'
import { StepItem } from './ThreadStepItem'
import { threadStateLabelKey, threadStateLabelValues } from '@nexgile/shared/threads/waits'
import { ReviewDecision } from './ReviewDecision'
import { ThreadChanges } from './ThreadChanges'
import { threadPrAction } from './thread-pr-action'
import { ThreadHelperChats } from './ThreadHelperChats'
import { ThreadMemoryNotes, ThreadRunsApp, ThreadWorksOn } from './ThreadOwnMachine'
import { ThreadResumeLine } from './ThreadLifecycle'
import { ThreadSetupLine, threadAction } from './ThreadSetup'
import { setProjectPaused } from './ThreadLimitLines'
import { useThreadFolderActions } from './thread-folder-actions'
import { tellUpdateFromBase } from './update-from-base'
import { stepsState } from './thread-steps-state'
import { cn } from '@/lib/utils'
import { ThreadModelPicker } from './ComposerSelect'
import { ComposerCard, ComposerTextarea } from '@/components/app-shell/input/ComposerCard'
import { SendButton } from '@/components/app-shell/input/SendButton'
import { dispatchFocusInputEvent } from '@/components/app-shell/input/focus-input-events'
import { useThreadDesktopActions } from './desktop-only'
import { applyOffered, canReviewChanges, moveBackDisabledKey, moveBackState } from '@nexgile/shared/threads/review'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  StyledDropdownMenuContent,
  StyledDropdownMenuItem,
  StyledDropdownMenuSeparator,
} from '@/components/ui/styled-dropdown'
import { useThreadEditorPlace } from './thread-editor-place'
import { LooksOnly, LooksOnlyContext, NoStartRight } from '@/components/NoStartRight'

type BadgeColor = 'success' | 'warning' | 'destructive' | 'default' | 'muted'
const STATE_COLORS: Record<ReturnType<typeof threadState>, BadgeColor> = {
  working: 'default', queued: 'muted', needs_you: 'warning', finished: 'success', blocked: 'warning', failed: 'destructive', stopped: 'default', resolved: 'muted',
}
const STOPPABLE = new Set(['working', 'queued', 'needs_you'])

const LookBackPanel = lazy(async () => ({ default: (await import('@/components/look-back/LookBackPanel')).LookBackPanel }))

/** What the pane's body shows: the thread's chat, or a view More actions opens in its place. */
type PaneView = 'chat' | 'review' | 'steps' | 'insights' | 'look-back' | 'share'

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

/** A thread's steps, kept current while it works. */
function useThreadSteps(workspaceId: string, projectSlug: string, thread: ThreadRecord) {
  const [steps, setSteps] = useState<ThreadStep[] | null>(null)
  const [more, setMore] = useState(false)
  const [rewind, setRewind] = useState<Record<string, ThreadRewindMode[]>>({})
  const [failed, setFailed] = useState(false)
  const reconnects = useReconnectCount()
  const load = useCallback(async () => {
    try {
      const result = await window.electronAPI.threads.getThreadSteps(workspaceId, projectSlug, thread.id)
      setSteps(result.steps)
      setMore(result.more)
      setRewind(result.rewind ?? {})
      setFailed(false)
    } catch {
      setFailed(true)
    }
  }, [workspaceId, projectSlug, thread.id])
  // Again whenever the thread changes (a report, a state), after a lost connection, and every 2 s while it works.
  useEffect(() => { void load() }, [load, reconnects, thread.lastActivityAt, thread.running, thread.sessionId, thread.needsYou, thread.resolvedAt])
  useEffect(() => {
    if (!thread.running) return
    const timer = setInterval(() => { void load() }, 2_000)
    return () => clearInterval(timer)
  }, [load, thread.running])
  return { steps, more, rewind, state: stepsState(steps, failed), load }
}

export function ThreadPane({ workspaceId, projectSlug, thread, threads, threadsConnection, runInsights, changes, pausedAt, runningElsewhere, onClose, onBackToList, expanded, onToggleExpand, onStop }: {
  workspaceId: string
  projectSlug: string
  thread: ThreadRecord
  /** Every thread of the project: the ones this one waits for are named. */
  threads: readonly ThreadRecord[]
  /** The project's threads profile (or New sessions one): what a thread without its own runs on. */
  threadsConnection?: string
  /** THR-23: the project is paused (the menu offers Resume). */
  pausedAt?: string
  /** THR-23: another window runs the project: this pane is read-only. */
  runningElsewhere?: boolean
  /** Opened from What went wrong? in the project chat: it runs as the pane opens. */
  runInsights?: boolean
  /** Opens at "Review changes". */
  changes?: boolean
  /** Closes the panel: the project chat alone again. */
  onClose: () => void
  /** "Threads" in the header: back to the project's threads list. */
  onBackToList: () => void
  /** The panel fills the page (the chat hidden), or sits beside the chat. */
  expanded?: boolean
  onToggleExpand?: () => void
  onStop: (threadId: string) => void
}) {
  const { t } = useTranslation()
  const OwnUsePart = ownUseOfHost()?.Part
  const titleId = useId()
  const isPhone = !!useOptionalAppShellContext()?.isCompactMode
  const state = threadState(thread)
  const stoppable = STOPPABLE.has(state)
  const started = !!thread.sessionId
  const looksOnly = useLooksOnly()
  // Sharing its chat (SHW-4): a cloud workspace only
  const canShare = useChatShareOffered(thread.sessionId)
  const talk = useTalkOfHost()
  const SharePanel = chatSharesOfHost()?.Panel
  const canLookBack = useFeatureOn('cloud.look_back') && !!thread.sessionId && started
  const showStep = useShowStep()
  const looksBack = !!thread.lastReport || (!!thread.stopped && thread.stopped.reason !== 'rewound') || !!thread.resolvedAt
  // Another thread opened here starts on its chat (on What went wrong? when opened from it).
  const first: PaneView = runInsights ? 'insights' : changes ? 'review' : 'chat'
  const [view, setView] = useState<PaneView>(first)
  useEffect(() => { setView(first) }, [thread.id, first])
  /** What Review changes lists: "#1 · 2 files, +61 −1". */
  const [changed, setChanged] = useState<string>()
  const toggle = (next: PaneView) => setView(current => (current === next ? 'chat' : next))
  const [busy, setBusy] = useState(false)
  const folderActions = useThreadFolderActions(workspaceId, projectSlug, thread, (sessionId, goFromHere) => {
    if (goFromHere(routes.view.allSessions(sessionId))) onClose()
  })
  const moveBack = moveBackState(thread)
  const held = !!pausedAt || !!runningElsewhere
  const hasWorktree = !!thread.worktree && !thread.worktreeRemovedAt
  const editorPlace = useThreadEditorPlace(thread)
  const showsChat = view === 'chat' && started
  const { handleEscapePress } = useEscapeInterrupt()
  // The pane is "in use" from a click or focus inside it until one elsewhere, as the app's focused
  // panel is: its chat's box lets go of focus on Esc, so the second Esc comes from outside it.
  const paneRef = useRef<HTMLElement>(null)
  const inUse = useRef(false)
  useEffect(() => {
    const note = (event: Event) => {
      if (event.target instanceof Node && event.target !== document.body) inUse.current = !!paneRef.current?.contains(event.target)
    }
    window.addEventListener('pointerdown', note, true)
    window.addEventListener('focusin', note, true)
    return () => {
      window.removeEventListener('pointerdown', note, true)
      window.removeEventListener('focusin', note, true)
    }
  }, [])
  // In its chat, Esc twice stops it, as in a chat (its box says "Press Esc again" first). The app's
  // own Esc, which stops the chat open in the session view, is kept out.
  const working = showsChat && stoppable && !!thread.running
  const threadId = thread.id
  useEffect(() => {
    if (!working) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || !inUse.current || hasOpenOverlay()) return
      event.stopPropagation()
      if (handleEscapePress()) onStop(threadId)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [working, threadId, handleEscapePress, onStop])
  const run = (action: 'resolveThread' | 'reopenThread' | 'updateFromBase') => {
    setBusy(true)
    const { threads } = window.electronAPI
    const done: Promise<unknown> = action === 'updateFromBase'
      ? threads.updateFromBase(workspaceId, projectSlug, thread.id).then(result => tellUpdateFromBase(t, result, thread))
      : threads[action](workspaceId, projectSlug, thread.id)
    void done
      .catch((err: unknown) => toast.error(t('threads.card.actionFailed'), { description: errorText(err) }))
      .finally(() => setBusy(false))
  }
  // THR-20: Copy wake link is in More actions of every thread not yet resolved, where the host has it (not the web app)
  const desktopActions = useThreadDesktopActions()
  const wakeLinkOffered = !thread.resolvedAt && desktopActions.wakeLink
  const copyWakeLink = useCallback(async () => {
    try {
      const link = await window.electronAPI.threads.getWakeLink(workspaceId, projectSlug, thread.id, 'thread')
      await navigator.clipboard.writeText(link)
      toast.success(t('threads.wakeLink.copied'), { description: t('threads.wakeLink.copiedHint') })
    } catch (error) {
      toast.error(t('threads.wakeLink.failed'), { description: error instanceof Error ? error.message : String(error) })
    }
  }, [workspaceId, projectSlug, thread.id, t])

  // What it waits on (asks, budget, folders, Resume) and its "Done when", in view above its chat (a
  // long list scrolls on its own). Once it started they go to its chat (`transcriptTop`): at the top
  // of its chat's column while its browser is beside it, so the browser takes the pane's whole height.
  const Machine = threadMachinesOfHost()
  const beside = useThreadScreen(Machine ? thread.sessionId : undefined)
  // It stands beside the chat, on a phone over it, where the chat has the whole window
  const isChatHere = view === 'chat' && !isPhone
  const screen = beside && {
    isShown: beside.isShown && isChatHere,
    toggle: () => {
      if (isPhone) navigate(routes.view.allSessions(thread.sessionId!))
      else setView('chat')
      if (isChatHere || !beside.isShown) beside.toggle()
    },
  }
  const asksYou = (
    <>
      {/* THR-22: the question it put to you: Suggested answers, Your answer, Send. */}
      {thread.lastReport?.report.question && <ThreadQuestion thread={thread} workspaceId={workspaceId} projectSlug={projectSlug} readOnly={!!runningElsewhere} />}
      {/* THR-22: every ask it waits on, with Approve, Allow for this thread and Deny. */}
      {(thread.asks?.length ?? 0) > 0 && <ThreadAsks thread={thread} workspaceId={workspaceId} projectSlug={projectSlug} />}
    </>
  )
  const waits = (
    <div className="relative flex max-h-[45%] shrink-0 flex-col gap-2 overflow-y-auto px-3 pt-3 empty:hidden">
      {/* What it asks stands above all else, which would push Send and Approve out of sight: a message on a phone leads here. */}
      {asksYou}
      {/* MCH-1: the machine that it has for itself, in a cloud workspace. */}
      {Machine && <Machine.Card threadId={thread.id} {...(screen ? { screen } : {})} />}
      {/* MCH-2: where it will work, until it starts; the app that runs on its machine; what it wants to remember. */}
      <ThreadWorksOn thread={thread} workspaceId={workspaceId} projectSlug={projectSlug} readOnly={!!runningElsewhere} />
      <ThreadRunsApp thread={thread} />
      <ThreadMemoryNotes thread={thread} workspaceId={workspaceId} projectSlug={projectSlug} readOnly={!!runningElsewhere} />
      {/* THR-23: stopped when the app closed (or the project was paused or archived): Resume. */}
      <ThreadResumeLine workspaceId={workspaceId} projectSlug={projectSlug} thread={thread} held={held} />
      {/* THR-05: its setup runs, or failed: Retry setup and Start anyway. */}
      {!runningElsewhere && <ThreadSetupLine thread={thread} className="px-1" onAction={action => void threadAction(action, workspaceId, projectSlug, thread.id, t)} />}
      {/* AUT-1: the message from outside that started this run. */}
      <ThreadStartedLine thread={thread} />
      {/* DOR-1: who started it from outside the app, the words that came, and the way back. */}
      <ThreadOutside thread={thread} />
      {/* AUT-6: what it found out about its alarm. */}
      <ThreadIncident thread={thread} />
      {/* THR-10: what it waits for; its spend, and Approve / Deny at its budget. */}
      <ThreadWaitsLine thread={thread} threads={threads} ways />
      {thread.budget && <ThreadBudgetLine thread={thread} workspaceId={workspaceId} projectSlug={projectSlug} />}
      {!!thread.budget?.spentUsd && OwnUsePart && <OwnUsePart of={{ threadId: thread.id, ...(thread.sessionId ? { sessionId: thread.sessionId } : {}) }} cost={thread.budget.spentUsd} className="px-1" />}
      {thread.rewound && <ThreadRewoundLine thread={thread} undo={{ workspaceId, projectSlug, disabled: held }} />}
      {/* THR-13: its other repositories and folders, and its folder request (Allow reading / Allow changes / Deny). */}
      {(thread.folderRequest || thread.repos?.length || thread.readFolders?.length || thread.folderGrants?.length) ? (
        <div className="flex flex-col gap-1.5">
          <ThreadFoldersLine thread={thread} />
          <ThreadFolderRequest thread={thread} workspaceId={workspaceId} projectSlug={projectSlug} />
          <ThreadFolderGrants thread={thread} />
        </div>
      ) : null}
      {folderActions.refusal && (
        <div className="text-label text-destructive" role="alert" data-testid="thread-folder-refusal">{folderActions.refusal}</div>
      )}
      {thread.movedToFolderAt && (
        <div className="text-label text-secondary" data-testid="thread-moved-to-folder">{t('threads.moveBack.paneNote')}</div>
      )}
      {/* The chats it started (spawn_session): they belong to the thread, not to Recents. */}
      <ThreadHelperChats sessionId={thread.sessionId} />
      {/* ART-25: every artifact it made or changed (kept when its worktree goes). */}
      <ThreadArtifacts workspaceId={workspaceId} projectSlug={projectSlug} threadId={thread.id} reloadKey={thread.lastReport?.at} />
      {/* ART-01: what its latest report delivered, each with Open. */}
      {(thread.lastReport?.report.delivered?.length ?? 0) > 0 && (
        <DeliveredFiles report={thread.lastReport!.report} threadId={thread.id} workspaceId={workspaceId} projectSlug={projectSlug} />
      )}
      {/* Pinned above its chat, open: what it is checked against stays in view while the chat scrolls. */}
      {showsChat && <ThreadCardChecks workspaceId={workspaceId} projectSlug={projectSlug} thread={thread} framed />}
    </div>
  )

  const moreMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton size="md" tooltipSide="bottom" aria-label={t('threads.pane.moreActions')} tooltip icon={<MoreHorizontal className="size-4" />} data-testid="thread-pane-more" />
      </DropdownMenuTrigger>
      <StyledDropdownMenuContent align="end" minWidth="min-w-52">
        {started && (
          <StyledDropdownMenuItem onClick={() => toggle('steps')} data-testid="thread-pane-steps">
            <ListOrdered className="h-3.5 w-3.5" />
            <span className="flex-1">{t('threads.pane.steps')}</span>
          </StyledDropdownMenuItem>
        )}
        {talk && (
          <StyledDropdownMenuItem onClick={() => talk.open({ kind: 'thread', id: thread.id })} data-testid="thread-pane-talk">
            <AudioLines className="size-3.5" />
            <span>{t('talk.button')}</span>
          </StyledDropdownMenuItem>
        )}
        {canShare && (
          <StyledDropdownMenuItem onClick={() => toggle('share')} data-testid="thread-pane-share">
            <UserPlus className="h-3.5 w-3.5" />
            <span className="flex-1">{t('chat.share.title')}</span>
          </StyledDropdownMenuItem>
        )}
        {canLookBack && (
          <StyledDropdownMenuItem onClick={() => toggle('look-back')} data-testid="thread-pane-look-back">
            <Footprints className="h-3.5 w-3.5" />
            <span className="flex-1">{t('lookBack.title')}</span>
          </StyledDropdownMenuItem>
        )}
        {looksBack && (
          <StyledDropdownMenuItem onClick={() => toggle('insights')} data-testid="thread-pane-insights">
            <Lightbulb className="h-3.5 w-3.5" />
            <span className="flex-1">{t('threads.insights.run')}</span>
          </StyledDropdownMenuItem>
        )}
        {thread.sessionId && (
          <StyledDropdownMenuItem onClick={() => navigate(routes.view.allSessions(thread.sessionId!))} data-testid="thread-pane-open-chat">
            <ExternalLink className="h-3.5 w-3.5" />
            <span className="flex-1">{t('threads.pane.openChat')}</span>
          </StyledDropdownMenuItem>
        )}
        <OpenInVsCodeItem place={editorPlace} />
        {thread.resolvedAt && !thread.movedToFolderAt && !looksOnly && (
          <StyledDropdownMenuItem disabled={busy} onClick={() => run('reopenThread')} data-testid="thread-reopen">
            <RotateCcw className="h-3.5 w-3.5" />
            <span className="flex-1">{t('threads.row.reopen')}</span>
          </StyledDropdownMenuItem>
        )}
        {!thread.resolvedAt && hasWorktree && !thread.running && !looksOnly && (
          <StyledDropdownMenuItem disabled={busy} onClick={() => run('updateFromBase')} data-testid="thread-update-from-base">
            <GitMerge className="h-3.5 w-3.5" />
            <span className="flex-1">{t('threads.row.updateFromBase')}</span>
          </StyledDropdownMenuItem>
        )}
        {applyOffered(thread) && !looksOnly && (
          <StyledDropdownMenuItem disabled={!!folderActions.busy} onClick={() => void folderActions.run('apply')} data-testid="thread-pane-apply">
            <ArrowDownToLine className="h-3.5 w-3.5" />
            <span className="flex-1">{t('threads.apply.action')}</span>
          </StyledDropdownMenuItem>
        )}
        {moveBack !== 'hidden' && !looksOnly && (
          <StyledDropdownMenuItem
            disabled={moveBack !== 'offered' || !!folderActions.busy}
            title={moveBackDisabledKey(moveBack) ? t(moveBackDisabledKey(moveBack)!) : undefined}
            onClick={() => void folderActions.run('move_back')}
            data-testid="thread-pane-move-back"
          >
            <FolderInput className="h-3.5 w-3.5" />
            <span className="flex-1">{t('threads.moveBack.action')}</span>
          </StyledDropdownMenuItem>
        )}
        {wakeLinkOffered && (
          <StyledDropdownMenuItem onClick={() => void copyWakeLink()} data-testid="thread-pane-copy-wake-link">
            <Link2 className="h-3.5 w-3.5" />
            <span className="flex-1">{t('threads.wakeLink.copy')}</span>
          </StyledDropdownMenuItem>
        )}
        {!looksOnly && (
          <>
            <StyledDropdownMenuSeparator />
            <StyledDropdownMenuItem
              disabled={!!runningElsewhere}
              onClick={() => void setProjectPaused(workspaceId, projectSlug, !pausedAt, t)}
              data-testid={pausedAt ? 'thread-pane-resume-project' : 'thread-pane-pause-project'}
            >
              {pausedAt ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
              <span className="flex-1">{t(pausedAt ? 'threads.pane.resumeProject' : 'threads.pane.pauseProject')}</span>
            </StyledDropdownMenuItem>
          </>
        )}
      </StyledDropdownMenuContent>
    </DropdownMenu>
  )
  // On a phone, Review changes has the height for the lines: one row says what they are, and its arrow leads back to the chat
  const isPhoneReview = isPhone && view === 'review'

  return (
    <section
      ref={paneRef}
      // In a low window (at a zoom of 200 %, a phone on its side) what stands above and below the chat would leave it no room: the pane
      // scrolls there. Not while a phone's keyboard is open: then the box that is written in stands above it.
      className="@container/threadpane flex h-full min-h-0 flex-col [@media(max-height:32rem)]:overflow-y-auto in-[.has-keyboard]:overflow-hidden!"
      aria-labelledby={titleId}
      data-testid="thread-pane"
      data-thread-id={thread.id}
      data-view={view}
      onKeyDown={(event) => {
        // Esc closes Review changes, Steps and What went wrong?, and never stops the thread there. In its chat
        // it is the window's (above). A thread that has not started has nothing to interrupt: one key would
        // take it out of the queue for good, so only its Stop button does that.
        if (event.key !== 'Escape' || event.defaultPrevented || view === 'chat') return
        event.preventDefault()
        setView('chat')
      }}
    >
      {isPhoneReview ? (
        <header className="relative flex min-h-14 shrink-0 items-center gap-1 border-b border-subtle pr-2 pl-1">
          <ThreadColorStripe color={thread.color} />
          <IconButton size="md" aria-label={t('threads.pane.backToChat')} icon={<ArrowLeft className="size-5" />} onClick={() => setView('chat')} data-testid="thread-pane-back-to-chat" />
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="truncate text-label font-semibold" title={thread.title}>{t('threads.review.title')}</h2>
            {changed && <p className="truncate text-label-sm text-secondary tabular-nums" data-testid="review-sum">{changed}</p>}
          </div>
          {moreMenu}
        </header>
      ) : (
        // On a phone (a compact panel), and filling a narrow page beside the editor, the title takes a row of its own:
        // beside the state and the buttons it had no width left
      <header className={cn('relative flex h-12 shrink-0 items-center gap-1 border-b border-subtle pr-2 pl-4 in-data-compact:h-auto in-data-compact:min-h-12 in-data-compact:flex-wrap in-data-compact:justify-end in-data-compact:py-1', expanded && '@max-[639px]/threadpane:h-auto @max-[639px]/threadpane:min-h-12 @max-[639px]/threadpane:flex-wrap @max-[639px]/threadpane:justify-end @max-[639px]/threadpane:py-1')}>
        <ThreadColorStripe color={thread.color} />
        {/* Filling the page, the way back to the project chat is spelled out, not only ⤡. */}
        {expanded && (
          // On a phone it is the arrow alone, before the title, and closes the pane as its cross does elsewhere
          <Button size="sm" variant="ghost" className="-ml-2 mr-1 shrink-0 in-data-compact:-ml-3 in-data-compact:mr-0 in-data-compact:h-11 in-data-compact:min-w-11" onClick={onToggleExpand ?? onClose} data-testid="thread-pane-back-to-project">
            <ArrowLeft className="size-3.5 in-data-compact:size-5" aria-hidden="true" />
            <span className="in-data-compact:sr-only">{t('threads.pane.back')}</span>
          </Button>
        )}
        <nav className={cn('flex min-w-44 flex-1 items-center gap-1 text-label in-data-compact:h-10 in-data-compact:basis-[calc(100%-3rem)]', expanded && !isPhone && '@max-[639px]/threadpane:order-first @max-[639px]/threadpane:h-9 @max-[639px]/threadpane:basis-full')} aria-label={t('threads.tab.threads')}>
          <button type="button" className="shrink-0 rounded-sm px-1 text-secondary hover:bg-fill-hover hover:text-foreground" onClick={onBackToList} data-testid="thread-pane-back-to-list">
            {t('threads.tab.threads')}
          </button>
          <ChevronRight className="size-3.5 shrink-0 text-tertiary" aria-hidden="true" />
          <h2 id={titleId} dir="auto" className="min-w-0 truncate font-medium text-foreground" title={thread.title}>{thread.title}</h2>
        </nav>
        {/* A long state ("Stopped when Nexgile Code stopped") gives way before the title does */}
        <Info_Badge color={thread.machine?.line && state === 'queued' ? 'warning' : STATE_COLORS[state]} dot data-thread-state={state} className="min-w-16 shrink in-data-compact:mr-auto" title={t(threadStateLabelKey(thread), threadStateLabelValues(thread))}><span className="truncate">{t(threadStateLabelKey(thread), threadStateLabelValues(thread))}</span></Info_Badge>
        {stoppable && !looksOnly && (
          <IconButton size="md" tooltipSide="bottom" aria-label={t('threads.pane.stopHint')} tooltip icon={<Square className="size-3.5" />} onClick={() => onStop(thread.id)} data-testid="thread-pane-stop" />
        )}
        {canReviewChanges(thread) && (
          <IconButton size="md" tooltipSide="bottom" aria-label={t('threads.review.open')} tooltip aria-pressed={view === 'review'} icon={<FileDiff className="size-4" />} onClick={() => toggle('review')} data-testid="thread-pane-review" />
        )}
        {!thread.resolvedAt && thread.sessionId && !looksOnly && (
          <IconButton size="md" tooltipSide="bottom" aria-label={t('threads.row.resolve')} tooltip disabled={busy} icon={<CheckCircle2 className="size-4" />} onClick={() => run('resolveThread')} data-testid="thread-resolve" />
        )}
        {moreMenu}
        {onToggleExpand && (
          <IconButton
            size="md"
            tooltipSide="bottom"
            aria-label={t(expanded ? 'projectWorkspace.collapse' : 'projectWorkspace.expand')}
            tooltip
            icon={expanded ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
            onClick={onToggleExpand}
            data-testid="thread-pane-expand"
          />
        )}
        <IconButton size="md" tooltipSide="bottom" aria-label={t('common.close')} tooltip icon={<X className="size-4" />} onClick={onClose} className={cn(expanded && !onToggleExpand && 'in-data-compact:hidden')} data-testid="thread-pane-close" />
      </header>
      )}

      {/* What it waits on, above its chat: in its chat's column once it started (beside its browser) */}
      {!showsChat && (view === 'review' ? <div className="contents in-data-compact:hidden">{waits}</div> : waits)}

      {/* Its chat is its own `panel` container: the chat box's chips fit this pane's width (they read a
          panel's container queries), not the whole project page's. */}
      {showsChat ? (
        <div className="@container/panel min-h-0 flex-1 [@media(max-height:32rem)]:min-h-88 in-[.has-keyboard]:min-h-0!" data-testid="thread-chat">
          <ThreadChat workspaceId={workspaceId} projectSlug={projectSlug} thread={thread} readOnly={runningElsewhere} top={waits} />
        </div>
      ) : (
        <>
          <div className="relative min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-3 has-[.pane-empty]:flex has-[.pane-empty]:flex-col">
            {view !== 'chat' && !isPhoneReview && (
              <button
                type="button"
                className="-ml-1 flex self-start items-center gap-1 rounded-sm px-1 text-label-sm text-secondary hover:bg-fill-hover hover:text-foreground"
                onClick={() => setView('chat')}
                data-testid="thread-pane-back-to-chat"
              >
                <ArrowLeft className="size-3.5" aria-hidden="true" />
                {t(started ? 'threads.pane.backToChat' : 'common.back')}
              </button>
            )}
            {view === 'review' ? (
              <ThreadChanges key={thread.id} workspaceId={workspaceId} projectSlug={projectSlug} thread={thread} onClose={() => setView('chat')} onSum={setChanged} />
            ) : view === 'insights' ? (
              <ThreadInsightsPanel workspaceId={workspaceId} projectSlug={projectSlug} thread={thread} runNow={runInsights} />
            ) : view === 'look-back' && canLookBack && thread.sessionId ? (
              <Suspense fallback={null}>
                <LookBackPanel key={thread.sessionId} workspaceId={workspaceId} sessionId={thread.sessionId} isWorking={!!thread.running} title={t('lookBack.title')} onStep={place => { setView('chat'); showStep(thread.sessionId!, place) }} />
              </Suspense>
            ) : view === 'share' && canShare && SharePanel && thread.sessionId ? (
              <section className="flex flex-col gap-3" aria-label={t('chat.share.title')} data-testid="thread-share">
                <h3 className="text-label font-medium">{t('chat.share.title')}</h3>
                <SharePanel key={thread.sessionId} chatId={thread.sessionId} isWorking={!!thread.running} />
              </section>
            ) : view === 'steps' ? (
              <ThreadSteps workspaceId={workspaceId} projectSlug={projectSlug} thread={thread} />
            ) : (
              <>
                {/* Not started: what it was asked, then how its result is checked. */}
                <section className="rounded-xl border border-subtle px-3 py-2.5" data-testid="thread-task">
                  <h3 className="mb-1 text-label-sm font-medium text-secondary">{t('threads.pane.kind.task')}</h3>
                  <div className="text-label"><Markdown mode="minimal">{thread.task}</Markdown></div>
                </section>
                <ThreadCardChecks workspaceId={workspaceId} projectSlug={projectSlug} thread={thread} framed />
              </>
            )}
          </div>
          {view === 'review' && !runningElsewhere && (
            <ReviewDecision
              thread={thread}
              onAction={action => threadPrAction(action, workspaceId, projectSlug, thread.id, t)}
              onAskForChange={() => {
                setView('chat')
                dispatchFocusInputEvent({ sessionId: thread.sessionId })
              }}
            />
          )}
          {!started && (
            <div className="shrink-0 px-3 pt-2 pb-3">
              <ThreadMessageBox workspaceId={workspaceId} projectSlug={projectSlug} thread={thread} threadsConnection={threadsConnection} readOnly={runningElsewhere} />
            </div>
          )}
        </>
      )}
      {Machine && <Machine.End threadId={thread.id} />}
    </section>
  )
}

/**
 * The thread's own chat, as the session view shows it: its messages and tools, the working line,
 * newest at the bottom, and its message box (model, effort, Stop, Esc). The words go to the thread
 * through the runner (`threads:sendToThread`), so it is followed as a thread: read at its next step
 * while it works, carried on with once it reported, reopened first when it was resolved. Files are
 * not sent to a thread. The box lets go of the words as it sends them, so a send the app refuses
 * puts them, and the reply they answered, back in the box.
 */
function ThreadChat({ workspaceId, projectSlug, thread, readOnly, top }: { workspaceId: string; projectSlug: string; thread: ThreadRecord; readOnly?: boolean; top?: React.ReactNode }) {
  const { t } = useTranslation()
  const parent = useAppShellContext()
  const setReplyDrafts = useSetAtom(replyDraftsAtom)
  // Its own ref and no list search: the session view's are not this chat's.
  const chatRef = useRef<ChatDisplayHandle>(null)
  const threadId = thread.id
  const looksOnly = useLooksOnly()
  const chatId = thread.sessionId!
  // It has just started, with words in the box it had before
  useWordsMovedToChat(threadBoxKey(threadId), chatId)
  const value = useMemo<AppShellContextType>(() => ({
    ...parent,
    chatDisplayRef: chatRef as React.RefObject<ChatDisplayHandle>,
    sessionListSearchQuery: undefined,
    isSearchModeActive: false,
    onChatMatchInfoChange: undefined,
    // As Claude shows a turn: the model's words between its steps, not folded into "N steps"
    showTurnCommentary: true,
    sendsWordsOnly: true,
    onSendMessage: (sessionId, message, attachments) => {
      // A reply the box handed over goes with the words (taken first, whatever happens next)
      const replyTo = takeOutgoingReply(sessionId)
      if (readOnly) {
        toast.error(t('threads.windows.placeholder'))
        return
      }
      const words = message.trim()
      if (!words) return
      if (attachments?.length) toast.info(t('threads.pane.noAttachments'))
      void window.electronAPI.threads.sendToThread(workspaceId, projectSlug, threadId, words, replyTo)
        .catch((err: unknown) => {
          toast.error(t('threads.pane.sendFailed'), { description: errorText(err) })
          // Back in the box after what was typed since, and the reply bar too unless another took its place
          const restored = appendRestoredInput(parent.getDraft(sessionId), words)
          parent.onInputChange(sessionId, restored)
          window.dispatchEvent(new CustomEvent('craft:restore-input', { detail: { sessionId, text: restored } }))
          if (replyTo) setReplyDrafts(drafts => (drafts[sessionId] ? drafts : withReplyDraft(drafts, sessionId, replyTo)))
        })
    },
  }), [parent, workspaceId, projectSlug, threadId, readOnly, t, setReplyDrafts])
  return (
    <AppShellProvider value={value}>
      <LooksOnlyContext.Provider value={looksOnly}>
        <ChatPage sessionId={chatId} hideHeader transcriptTop={top} />
      </LooksOnlyContext.Provider>
    </AppShellProvider>
  )
}

/** More actions > Steps: each step of the thread, with THR-12's Rewind to here while it is idle. */
function ThreadSteps({ workspaceId, projectSlug, thread }: { workspaceId: string; projectSlug: string; thread: ThreadRecord }) {
  const { t } = useTranslation()
  const { steps, more, rewind, state, load } = useThreadSteps(workspaceId, projectSlug, thread)
  return (
    <div>
      <h3 className="pb-1 text-label-sm font-medium text-secondary">{t('threads.pane.steps')}</h3>
      {state === 'failed' ? (
        <div className="flex items-center gap-2 py-2 text-label text-destructive" role="alert">
          {t('threads.pane.stepsFailed')}
          <Button size="sm" variant="outline" onClick={() => { void load() }}>{t('common.retry')}</Button>
        </div>
      ) : state === 'loading' ? (
        <div className="flex items-center gap-2 py-2 text-label text-tertiary" role="status">
          <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
          {t('threads.pane.loading')}
        </div>
      ) : state === 'empty' ? (
        <div className="py-2 text-label text-tertiary">{t('threads.pane.noSteps')}</div>
      ) : (
        <ol className="-mx-3 space-y-1.5" data-testid="thread-steps">
          {more && <li className="px-3 text-label-sm text-tertiary">{t('threads.pane.more')}</li>}
          {steps?.map(step => (
            <StepItem key={step.id} step={step} workspaceId={workspaceId} projectSlug={projectSlug} threadId={thread.id}>
              {/* THR-12: Rewind to here, on a message with a checkpoint, while the thread is idle. */}
              {!thread.running && rewind[step.id] && (
                <RewindToHere step={step} modes={rewind[step.id]!} thread={thread} workspaceId={workspaceId} projectSlug={projectSlug} />
              )}
            </StepItem>
          ))}
        </ol>
      )}
    </div>
  )
}

/** Where the words of a thread's box are kept while it has no chat yet. */
const threadBoxKey = (threadId: string) => `thread:${threadId}`

/**
 * The box of a thread that has not started: its words are added to its task (a resolved one is
 * reopened by them, Queued again). The chat's box (ComposerCard): the words and Send, the thread's
 * own profile and effort on the row under it.
 */
function ThreadMessageBox({ workspaceId, projectSlug, thread, threadsConnection, readOnly }: { workspaceId: string; projectSlug: string; thread: ThreadRecord; threadsConnection?: string; readOnly?: boolean }) {
  const { t } = useTranslation()
  const OwnUseSign = ownUseOfHost()?.Sign
  const [text, setText] = useKeptWords(threadBoxKey(thread.id))
  const { sends, typed, spellCheck } = useMessageBox()
  const [sending, setSending] = useState(false)
  const [sent, setSent] = useState<'steered' | 'resumed' | 'added' | 'budget' | null>(null)
  const ref = useRef<HTMLTextAreaElement>(null)
  const mayWrite = useRoleAllows('threads:sendToThread')
  const looksOnly = useLooksOnly()
  // A resolved thread takes words too: they reopen it (its placeholder says so)
  const resolved = !!thread.resolvedAt
  const locked = !!readOnly
  const send = async () => {
    const words = text.trim()
    if (!words || sending || locked) return
    setSending(true)
    try {
      setSent(await window.electronAPI.threads.sendToThread(workspaceId, projectSlug, thread.id, words))
      emptyAtOnce(() => setText(now => writtenSince(text, now)))
    } catch (err) {
      toast.error(t('threads.pane.sendFailed'), { description: errorText(err) })
    } finally {
      setSending(false)
    }
  }
  const placeholder = readOnly ? t('threads.windows.placeholder') : resolved ? t('threads.pane.resolved') : !thread.sessionId ? t(thread.stopped ? 'threads.pane.stoppedUnstarted' : 'threads.pane.notStarted') : t('threads.pane.boxPlaceholder')
  if (looksOnly) return <LooksOnly unsent={text} />
  if (!mayWrite) return <NoStartRight unsent={text} />
  return (
    <form className="space-y-1" onSubmit={(event) => { event.preventDefault(); void send() }} data-testid="thread-pane-composer">
      {/* The chat's message box (shared ComposerCard): the words and Send in the card, the
          thread's profile and effort on the row under it */}
      <ComposerCard
        trailing={
          <SendButton
            isProcessing={false}
            disabled={!text.trim() || sending || locked}
            onStop={() => {}}
            sendLabel={t('threads.pane.send')}
            sendTestId="thread-pane-send"
          />
        }
        toolbarEnd={!readOnly ? <>{OwnUseSign && <OwnUseSign work="thread" isWorking={!!thread.running && !thread.retry} />}<ThreadModelPicker workspaceId={workspaceId} projectSlug={projectSlug} thread={thread} inheritedConnection={threadsConnection} /></> : undefined}
        toolbarTestId="thread-profile"
      >
        <ComposerTextarea
          ref={ref}
          value={text}
          disabled={locked}
          onChange={(event) => { setText(typed(event)); setSent(null) }}
          spellCheck={spellCheck}
          onKeyDown={(event) => {
            if (sends(event)) {
              event.preventDefault()
              void send()
            }
          }}
          placeholder={placeholder}
          aria-label={t('threads.pane.box', { title: thread.title })}
          data-testid="thread-pane-input"
        />
      </ComposerCard>
      {sent && <div className="text-label-sm text-tertiary" role="status" data-testid="thread-pane-sent">{t(`threads.pane.sent.${sent}`)}</div>}
    </form>
  )
}

/** What went wrong? and its Insights. */
function ThreadInsightsPanel({ workspaceId, projectSlug, thread, runNow }: { workspaceId: string; projectSlug: string; thread: ThreadRecord; runNow?: boolean }) {
  const { t } = useTranslation()
  const [running, setRunning] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [remembering, setRemembering] = useState(false)
  const insights = thread.insights
  const run = useCallback(async () => {
    setRunning(true)
    setError(null)
    try {
      await window.electronAPI.threads.runInsights(workspaceId, projectSlug, thread.id)
    } catch (err) {
      setError(errorText(err))
    } finally {
      setRunning(false)
    }
  }, [workspaceId, projectSlug, thread.id])
  const ranOnOpen = useRef(false)
  useEffect(() => {
    if (!runNow || ranOnOpen.current) return
    ranOnOpen.current = true
    void run()
  }, [runNow, run])

  const [applying, setApplying] = useState(false)
  const applyChange = async () => {
    setApplying(true)
    try {
      await window.electronAPI.threads.useInsightsChange(workspaceId, projectSlug, thread.id)
    } catch (err) {
      toast.error(t('threads.insights.useFailed'), { description: errorText(err) })
    } finally {
      setApplying(false)
    }
  }
  // Sent once: the thread keeps when (rememberedAt), so Remember this does not come back
  const remember = async () => {
    if (!insights?.memory) return
    setRemembering(true)
    try {
      await window.electronAPI.threads.rememberInsights(workspaceId, projectSlug, thread.id, t('threads.insights.rememberMessage', { title: thread.title, text: insights.memory }))
    } catch (err) {
      toast.error(t('threads.chat.sendFailed'), { description: errorText(err) })
    } finally {
      setRemembering(false)
    }
  }
  const change = insights?.instructions

  return (
    <section className="space-y-2 rounded-md px-3 py-2 inset-ring inset-ring-border" aria-label={t('threads.insights.title')} data-testid="thread-insights">
      <div className="flex flex-wrap items-center gap-2">
        <Lightbulb className="size-4 text-secondary" aria-hidden="true" />
        <h3 className="text-label font-medium">{t('threads.insights.title')}</h3>
        <Button size="sm" variant="secondary" className="ml-auto" onClick={() => void run()} disabled={running} title={t('threads.insights.runHint')} data-testid="thread-insights-run">
          {insights ? t('threads.insights.again') : t('threads.insights.run')}
        </Button>
      </div>
      {!insights && !running && !error && <p className="text-label-sm text-secondary">{t('threads.insights.runHint')}</p>}
      {running && (
        <div className="flex items-center gap-2 text-label text-tertiary" role="status">
          <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
          {t('threads.insights.running')}
        </div>
      )}
      {error && <div className="text-label text-destructive" role="alert">{t('threads.insights.failed', { error })}</div>}
      {insights && !running && (
        <div className="space-y-3 text-label">
          <div className="text-label-sm text-tertiary">{t('threads.insights.byNoModel')}</div>
          <div>
            <h4 className="text-label-sm font-medium text-secondary">{t('threads.insights.wentWrong')}</h4>
            {insights.points.length === 0 ? (
              <div data-testid="thread-insights-nothing">{t('threads.insights.nothing')}</div>
            ) : (
              <ol className="list-decimal space-y-1 pl-5" data-testid="thread-insights-points">
                {insights.points.map((point, index) => (
                  <li key={index}>
                    <div><TextWithCode text={point.text} /></div>
                    {point.evidence && <div className="text-label-sm text-secondary"><TextWithCode text={t('threads.insights.evidence', { evidence: point.evidence })} /></div>}
                  </li>
                ))}
              </ol>
            )}
          </div>
          {change && (
            <div className="space-y-1" data-testid="thread-insights-change">
              <h4 className="text-label-sm font-medium text-secondary">{t('threads.insights.change')}</h4>
              {change.why && <div className="text-secondary"><TextWithCode text={t('threads.insights.changeWhy', { why: change.why })} /></div>}
              {change.find ? (
                <div role="group" aria-label={t('threads.insights.diff')} className="space-y-1 font-mono text-label-sm">
                  <div className="whitespace-pre-wrap break-words rounded bg-destructive/10 px-2 py-1 line-through">{change.find}</div>
                  <div className="whitespace-pre-wrap break-words rounded bg-success/10 px-2 py-1">{change.replace}</div>
                </div>
              ) : (
                <div>
                  <div className="text-label-sm text-tertiary">{t('threads.insights.changeAtEnd')}</div>
                  <div className="whitespace-pre-wrap break-words rounded bg-success/10 px-2 py-1 font-mono text-label-sm" data-testid="thread-insights-new-text">{change.replace}</div>
                </div>
              )}
              {insights.usedAt ? (
                <div className="text-success" role="status" data-testid="thread-insights-used">{t('threads.insights.used')}</div>
              ) : (
                <Button size="sm" onClick={() => void applyChange()} disabled={applying} title={t('threads.insights.useChangeHint')} data-testid="thread-insights-use">
                  {t('threads.insights.useChange')}
                </Button>
              )}
            </div>
          )}
          {insights.memory && (
            <div className="space-y-1" data-testid="thread-insights-memory">
              <h4 className="text-label-sm font-medium text-secondary">{t('threads.insights.memory')}</h4>
              <div><TextWithCode text={insights.memory} /></div>
              {insights.rememberedAt ? (
                <div className="text-label-sm text-tertiary" role="status" data-testid="thread-insights-remembered">{t('threads.insights.remembered')}</div>
              ) : (
                <Button size="sm" variant="secondary" onClick={() => void remember()} disabled={remembering} title={t('threads.insights.rememberHint')} data-testid="thread-insights-remember">{t('threads.insights.remember')}</Button>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
