/**
 * The thread pane (THR-07, issue #148), after the Coding Agent's `ThreadPane.tsx`: a thread opened
 * from its card, its Threads row or its Overview row, in place of the project chat. It shows every
 * step of the thread (each cut at 4,000 characters, with **Show more** / **Show less**), its own
 * **Profile and effort**, its "Done when" lines and checks, **Stop** (the button, or Esc anywhere
 * in the pane), and its own message box: the words go to that thread as the person's, read at its
 * next step while it works, carried on with once it reported, added to its task before it starts.
 *
 * Once it reported or stopped, **What went wrong?** under its steps looks back over it (one
 * request with no tools) and keeps its Insights on the thread: points with their evidence, the
 * smallest change to the project's instructions (**Use this change** saves it) and a fact the
 * coordinator can remember (**Remember this**).
 *
 * ➕ OpenCode: **Open its chat** opens the thread's session in the session view.
 *
 * THR-11: **Review changes** shows what the thread changed in place of its steps (Esc closes it,
 * and never stops the thread); **More actions** has **Apply to my folder** and **Move back to my
 * folder**.
 *
 * THR-23: the header has the project's **Pause** (**Resume** while it is paused); a thread the
 * app's closing stopped has **Resume**; in a window that shows the project read-only (another
 * window runs it) the message box sends nothing.
 */

import * as React from 'react'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, ExternalLink, FileDiff, Lightbulb, Loader2, MoreHorizontal, Square } from 'lucide-react'
import { toast } from 'sonner'
import { Info_Badge } from '@/components/info'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { SettingsMenuSelect } from '@/components/settings'
import { useAppShellContext } from '@/context/AppShellContext'
import { navigate, routes } from '@/lib/navigate'
import { thinkingLevelsForModel } from '@nexgile/shared/agent/thinking-levels'
import type { ThreadRecord, ThreadRewindMode } from '@nexgile/shared/threads/types'
import type { ThreadStep, ThreadStepKind } from '@nexgile/shared/threads/pane'
import type { ProjectModelChoice } from '@nexgile/shared/threads/project-settings'
import { threadState } from '@nexgile/shared/threads/state'
import { ThreadColorStripe } from './ProjectOverview'
import { ThreadCardChecks } from './ThreadChecks'
import { ThreadBudgetLine } from './ThreadWaits'
import { ThreadAsks, ThreadQuestion } from './ThreadAsks'
import { ThreadFolderGrants, ThreadFolderRequest, ThreadFoldersLine } from './ThreadFolders'
import { RewindToHere, ThreadRewoundLine } from './ThreadRewind'
import { threadStateLabelKey } from '@nexgile/shared/threads/waits'
import { ThreadChanges } from './ThreadChanges'
import { ProjectPauseButton, ThreadResumeLine } from './ThreadLifecycle'
import { useThreadFolderActions } from './thread-folder-actions'
import { applyOffered, canReviewChanges, moveBackDisabledKey, moveBackState } from '@nexgile/shared/threads/review'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  StyledDropdownMenuContent,
  StyledDropdownMenuItem,
} from '@/components/ui/styled-dropdown'

const STEP_KIND_KEYS: Record<ThreadStepKind, string> = {
  task: 'threads.pane.kind.task',
  user: 'threads.pane.kind.user',
  project: 'threads.pane.kind.project',
  github: 'threads.pane.kind.github',
  assistant: 'threads.pane.kind.assistant',
  tool: 'threads.pane.kind.tool',
  error: 'threads.pane.kind.error',
  notice: 'threads.pane.kind.notice',
}

type BadgeColor = 'success' | 'warning' | 'destructive' | 'default' | 'muted'
const STATE_COLORS: Record<ReturnType<typeof threadState>, BadgeColor> = {
  working: 'default', queued: 'muted', needs_you: 'warning', finished: 'success', blocked: 'warning', failed: 'destructive', stopped: 'default', resolved: 'muted',
}
const STOPPABLE = new Set(['working', 'queued', 'needs_you'])

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

/** A thread's steps, kept current while it works. */
function useThreadSteps(workspaceId: string, projectSlug: string, thread: ThreadRecord) {
  const [steps, setSteps] = useState<ThreadStep[] | null>(null)
  const [more, setMore] = useState(false)
  const [rewind, setRewind] = useState<Record<string, ThreadRewindMode[]>>({})
  const load = useCallback(async () => {
    try {
      const result = await window.electronAPI.threads.getThreadSteps(workspaceId, projectSlug, thread.id)
      setSteps(result.steps)
      setMore(result.more)
      setRewind(result.rewind ?? {})
    } catch {
      setSteps(prev => prev ?? [])
    }
  }, [workspaceId, projectSlug, thread.id])
  // Again whenever the thread changes (a report, a state), and every 2 s while it works.
  useEffect(() => { void load() }, [load, thread.lastActivityAt, thread.running, thread.sessionId, thread.needsYou, thread.resolvedAt])
  useEffect(() => {
    if (!thread.running) return
    const timer = setInterval(() => { void load() }, 2_000)
    return () => clearInterval(timer)
  }, [load, thread.running])
  return { steps, more, rewind }
}

export function ThreadPane({ workspaceId, projectSlug, thread, runInsights, pausedAt, runningElsewhere, onClose, onStop }: {
  workspaceId: string
  projectSlug: string
  thread: ThreadRecord
  /** THR-23: the project is paused (the header offers Resume). */
  pausedAt?: string
  /** THR-23: another window runs the project: this pane is read-only. */
  runningElsewhere?: boolean
  /** Opened from What went wrong? in the project chat: it runs as the pane opens. */
  runInsights?: boolean
  onClose: () => void
  onStop: (threadId: string) => void
}) {
  const { t } = useTranslation()
  const titleId = useId()
  const state = threadState(thread)
  const stoppable = STOPPABLE.has(state)
  const { steps, more, rewind } = useThreadSteps(workspaceId, projectSlug, thread)
  const looksBack = !!thread.lastReport || (!!thread.stopped && thread.stopped.reason !== 'rewound') || !!thread.resolvedAt
  const [reviewing, setReviewing] = useState(false)
  const folderActions = useThreadFolderActions(workspaceId, projectSlug, thread, (sessionId) => {
    onClose()
    navigate(routes.view.allSessions(sessionId))
  })
  const moveBack = moveBackState(thread)
  // THR-20: Copy wake link is in More actions of every thread not yet resolved.
  const wakeLinkOffered = !thread.resolvedAt
  const showMore = applyOffered(thread) || moveBack !== 'hidden' || wakeLinkOffered
  const copyWakeLink = useCallback(async () => {
    try {
      const link = await window.electronAPI.threads.getWakeLink(workspaceId, projectSlug, thread.id, 'thread')
      await navigator.clipboard.writeText(link)
      toast.success(t('threads.wakeLink.copied'), { description: t('threads.wakeLink.copiedHint') })
    } catch (error) {
      toast.error(t('threads.wakeLink.failed'), { description: error instanceof Error ? error.message : String(error) })
    }
  }, [workspaceId, projectSlug, thread.id, t])

  return (
    <section
      className="relative space-y-3"
      aria-labelledby={titleId}
      data-testid="thread-pane"
      data-thread-id={thread.id}
      onKeyDown={(event) => {
        // Esc anywhere in the pane stops the thread (a menu that is open takes it first).
        if (event.key !== 'Escape' || event.defaultPrevented || !stoppable) return
        event.preventDefault()
        onStop(thread.id)
      }}
    >
      <div className="relative flex flex-wrap items-center gap-2 rounded-md px-3 py-2 inset-ring inset-ring-border">
        <ThreadColorStripe color={thread.color} />
        <Button size="sm" variant="ghost" onClick={onClose} aria-label={t('threads.pane.back')} title={t('threads.pane.back')} data-testid="thread-pane-back">
          <ArrowLeft className="size-4" aria-hidden="true" />
        </Button>
        <h2 id={titleId} className="min-w-0 flex-1 truncate text-label font-semibold">{thread.title}</h2>
        <Info_Badge color={STATE_COLORS[state]} dot data-thread-state={state}>{t(threadStateLabelKey(thread))}</Info_Badge>
        {thread.sessionId && (
          <Button size="sm" variant="ghost" onClick={() => navigate(routes.view.allSessions(thread.sessionId!))} data-testid="thread-pane-open-chat">
            <ExternalLink className="size-3.5" aria-hidden="true" />
            {t('threads.pane.openChat')}
          </Button>
        )}
        {canReviewChanges(thread) && (
          <Button size="sm" variant={reviewing ? 'secondary' : 'ghost'} aria-pressed={reviewing} onClick={() => setReviewing(on => !on)} data-testid="thread-pane-review">
            <FileDiff className="size-3.5" aria-hidden="true" />
            {t('threads.review.open')}
          </Button>
        )}
        {stoppable && (
          <Button size="sm" variant="ghost" onClick={() => onStop(thread.id)} title={t('threads.pane.stopHint')} data-testid="thread-pane-stop">
            <Square className="size-3" aria-hidden="true" />
            {t('threads.pane.stop')}
          </Button>
        )}
        <ProjectPauseButton workspaceId={workspaceId} projectSlug={projectSlug} paused={!!pausedAt} disabled={runningElsewhere} />
        {showMore && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="ghost" aria-label={t('threads.pane.moreActions')} title={t('threads.pane.moreActions')} data-testid="thread-pane-more">
                <MoreHorizontal className="size-3.5" aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <StyledDropdownMenuContent align="end">
              {applyOffered(thread) && (
                <StyledDropdownMenuItem disabled={!!folderActions.busy} onClick={() => void folderActions.run('apply')} data-testid="thread-pane-apply">
                  <span className="flex-1">{t('threads.apply.action')}</span>
                </StyledDropdownMenuItem>
              )}
              {moveBack !== 'hidden' && (
                <StyledDropdownMenuItem
                  disabled={moveBack !== 'offered' || !!folderActions.busy}
                  title={moveBackDisabledKey(moveBack) ? t(moveBackDisabledKey(moveBack)!) : undefined}
                  onClick={() => void folderActions.run('move_back')}
                  data-testid="thread-pane-move-back"
                >
                  <span className="flex-1">{t('threads.moveBack.action')}</span>
                </StyledDropdownMenuItem>
              )}
              {wakeLinkOffered && (
                <StyledDropdownMenuItem onClick={() => void copyWakeLink()} data-testid="thread-pane-copy-wake-link">
                  <span className="flex-1">{t('threads.wakeLink.copy')}</span>
                </StyledDropdownMenuItem>
              )}
            </StyledDropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      {/* THR-23: stopped when the app closed (or the project was paused or archived): Resume. */}
      <ThreadResumeLine workspaceId={workspaceId} projectSlug={projectSlug} thread={thread} held={!!pausedAt || !!runningElsewhere} />
      {/* THR-10: its spend, and Approve / Deny at its budget. */}
      {thread.budget && (
        <div className="px-1">
          <ThreadBudgetLine thread={thread} workspaceId={workspaceId} projectSlug={projectSlug} />
        </div>
      )}
      {thread.rewound && (
        <div className="px-3">
          <ThreadRewoundLine thread={thread} undo={{ workspaceId, projectSlug, disabled: !!pausedAt || !!runningElsewhere }} />
        </div>
      )}
      {/* THR-22: the question it put to you: Suggested answers, Your answer, Send. */}
      {thread.lastReport?.report.question && (
        <div className="px-1">
          <ThreadQuestion thread={thread} workspaceId={workspaceId} projectSlug={projectSlug} readOnly={!!runningElsewhere} />
        </div>
      )}
      {/* THR-22: every ask it waits on, with Approve, Allow for this thread and Deny. */}
      {(thread.asks?.length ?? 0) > 0 && (
        <div className="px-1">
          <ThreadAsks thread={thread} workspaceId={workspaceId} projectSlug={projectSlug} />
        </div>
      )}
      {/* THR-13: its other repositories and folders, and its folder request (Allow reading / Allow changes / Deny). */}
      {(thread.folderRequest || thread.repos?.length || thread.readFolders?.length || thread.folderGrants?.length) ? (
        <div className="flex flex-col gap-1.5 px-1">
          <ThreadFoldersLine thread={thread} />
          <ThreadFolderRequest thread={thread} workspaceId={workspaceId} projectSlug={projectSlug} />
          <ThreadFolderGrants thread={thread} />
        </div>
      ) : null}
      {folderActions.refusal && (
        <div className="px-3 text-label text-destructive" role="alert" data-testid="thread-folder-refusal">{folderActions.refusal}</div>
      )}
      {thread.movedToFolderAt && (
        <div className="px-3 text-label text-secondary" data-testid="thread-moved-to-folder">{t('threads.moveBack.paneNote')}</div>
      )}

      <ThreadProfile workspaceId={workspaceId} projectSlug={projectSlug} thread={thread} />
      <div className="px-3">
        <ThreadCardChecks workspaceId={workspaceId} projectSlug={projectSlug} thread={thread} />
      </div>

      {reviewing ? (
        <ThreadChanges workspaceId={workspaceId} projectSlug={projectSlug} thread={thread} onClose={() => setReviewing(false)} />
      ) : (
      <div>
        <h3 className="px-3 pb-1 text-label-sm font-medium text-secondary">{t('threads.pane.steps')}</h3>
        {steps === null ? (
          <div className="flex items-center gap-2 px-3 py-2 text-label text-tertiary" role="status">
            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
            {t('threads.pane.loading')}
          </div>
        ) : steps.length === 0 ? (
          <div className="px-3 py-2 text-label text-tertiary">{t('threads.pane.noSteps')}</div>
        ) : (
          <ol className="space-y-1.5" data-testid="thread-steps">
            {more && <li className="px-3 text-label-sm text-tertiary">{t('threads.pane.more')}</li>}
            {steps.map(step => (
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
      )}

      {looksBack && <ThreadInsightsPanel workspaceId={workspaceId} projectSlug={projectSlug} thread={thread} runNow={runInsights} />}

      <ThreadMessageBox workspaceId={workspaceId} projectSlug={projectSlug} thread={thread} readOnly={runningElsewhere} />
    </section>
  )
}

/** One step: what kind it is, when, and its words with Show more / Show less when they were cut. */
export function StepItem({ step, workspaceId, projectSlug, threadId, children }: { step: ThreadStep; workspaceId: string; projectSlug: string; threadId: string; children?: React.ReactNode }) {
  const { t, i18n } = useTranslation()
  const [full, setFull] = useState<string | null>(null)
  const [shown, setShown] = useState(false)
  const [gone, setGone] = useState(false)
  const cut = step.chars > step.text.length
  const toggle = async () => {
    if (shown) {
      setShown(false)
      return
    }
    if (full === null) {
      const text = await window.electronAPI.threads.getThreadStep(workspaceId, projectSlug, threadId, step.id).catch(() => null)
      if (text === null) {
        setGone(true)
        return
      }
      setFull(text)
    }
    setShown(true)
  }
  const tone = step.kind === 'error' ? 'text-destructive' : step.kind === 'tool' || step.kind === 'notice' ? 'text-secondary' : ''
  return (
    <li className={`rounded-md px-3 py-1.5 text-label ${step.kind === 'user' ? 'bg-fill-hover' : ''}`} data-step-kind={step.kind}>
      <div className="flex items-baseline gap-2 text-label-sm text-tertiary">
        <span className="font-medium">{t(STEP_KIND_KEYS[step.kind])}{step.tool ? ` · ${step.tool}` : ''}</span>
        <time dateTime={new Date(step.at).toISOString()}>{new Date(step.at).toLocaleTimeString(i18n.language, { hour: '2-digit', minute: '2-digit' })}</time>
      </div>
      <div className={`whitespace-pre-wrap break-words ${tone} ${step.kind === 'tool' ? 'font-mono text-label-sm' : ''}`} data-testid="thread-step-text">
        {shown && full !== null ? full : step.text}{cut && !shown ? '…' : ''}
      </div>
      {cut && (
        <Button
          size="sm"
          variant="ghost"
          className="mt-0.5 h-6 px-2"
          onClick={() => void toggle()}
          title={shown ? undefined : t('threads.pane.showMoreHint', { chars: step.chars.toLocaleString(i18n.language) })}
          aria-expanded={shown}
          data-testid="thread-step-more"
        >
          {t(shown ? 'threads.pane.showLess' : 'threads.pane.showMore')}
        </Button>
      )}
      {gone && <div className="text-label-sm text-tertiary">{t('threads.pane.stepGone')}</div>}
      {children}
    </li>
  )
}

/** Profile of this thread: its own connection (until it starts) and effort. */
function ThreadProfile({ workspaceId, projectSlug, thread }: { workspaceId: string; projectSlug: string; thread: ThreadRecord }) {
  const { t } = useTranslation()
  const { llmConnections } = useAppShellContext()
  const labelId = useId()
  const value: ProjectModelChoice = thread.profile ?? {}
  const started = !!thread.sessionId
  const unknown = value.connection && !llmConnections.some(c => c.slug === value.connection)
  const profiles = [
    { value: '', label: t('threads.pane.model.noProfile') },
    ...llmConnections.map(c => ({ value: c.slug, label: c.name })),
    ...(unknown ? [{ value: value.connection!, label: value.connection! }] : []),
  ]
  const efforts = [
    { value: '', label: t('threads.pane.model.profileEffort') },
    // Minimal only where a model is known to take it (PRV-04)
    ...thinkingLevelsForModel(undefined).map(level => ({ value: level.id, label: t(level.nameKey) })),
  ]
  const choose = async (patch: Partial<ProjectModelChoice>) => {
    const next = { ...value, ...patch }
    try {
      await window.electronAPI.threads.setThreadProfile(workspaceId, projectSlug, thread.id, {
        ...(next.connection ? { connection: next.connection } : {}),
        ...(next.effort ? { effort: next.effort } : {}),
      })
    } catch (err) {
      toast.error(t('threads.pane.model.failed'), { description: errorText(err) })
    }
  }
  return (
    <div className="space-y-1 px-3" data-testid="thread-profile">
      <div id={labelId} className="text-label-sm font-medium text-secondary">{t('threads.pane.model.label')}</div>
      <div className="flex flex-wrap gap-2" role="group" aria-labelledby={labelId}>
        <SettingsMenuSelect
          aria-label={t('threads.pane.model.profile')}
          value={value.connection ?? ''}
          options={profiles}
          disabled={started}
          onValueChange={(connection) => void choose({ connection: connection || undefined })}
        />
        <SettingsMenuSelect
          aria-label={t('threads.pane.model.effort')}
          value={value.effort ?? ''}
          options={efforts}
          disabled={!!thread.resolvedAt}
          onValueChange={(effort) => void choose({ effort: (effort || undefined) as ProjectModelChoice['effort'] })}
        />
      </div>
      <div className="text-label-sm text-tertiary">{t(started ? 'threads.pane.model.startedHint' : 'threads.pane.model.hint')}</div>
    </div>
  )
}

/** The thread's own message box: Enter sends, Shift+Enter starts a new line, Esc stops the thread. */
function ThreadMessageBox({ workspaceId, projectSlug, thread, readOnly }: { workspaceId: string; projectSlug: string; thread: ThreadRecord; readOnly?: boolean }) {
  const { t } = useTranslation()
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [sent, setSent] = useState<'steered' | 'resumed' | 'added' | 'budget' | null>(null)
  const ref = useRef<HTMLTextAreaElement>(null)
  const resolved = !!thread.resolvedAt
  const locked = resolved || !!readOnly
  const send = async () => {
    const words = text.trim()
    if (!words || sending || locked) return
    setSending(true)
    try {
      setSent(await window.electronAPI.threads.sendToThread(workspaceId, projectSlug, thread.id, words))
      setText('')
    } catch (err) {
      toast.error(t('threads.pane.sendFailed'), { description: errorText(err) })
    } finally {
      setSending(false)
    }
  }
  const placeholder = readOnly ? t('threads.windows.placeholder') : resolved ? t('threads.pane.resolved') : !thread.sessionId ? t('threads.pane.notStarted') : t('threads.pane.boxPlaceholder')
  return (
    <form className="space-y-1" onSubmit={(event) => { event.preventDefault(); void send() }} data-testid="thread-pane-composer">
      <div className="flex items-end gap-2">
        <Textarea
          ref={ref}
          value={text}
          disabled={locked}
          onChange={(event) => { setText(event.target.value); setSent(null) }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault()
              void send()
            }
          }}
          placeholder={placeholder}
          aria-label={t('threads.pane.box', { title: thread.title })}
          rows={2}
          className="min-h-11 flex-1 resize-none"
          data-testid="thread-pane-input"
        />
        <Button type="submit" disabled={!text.trim() || sending || locked} data-testid="thread-pane-send">{t('threads.pane.send')}</Button>
      </div>
      {sent && <div className="text-label-sm text-tertiary" role="status" data-testid="thread-pane-sent">{t(`threads.pane.sent.${sent}`)}</div>}
    </form>
  )
}

/** What went wrong? and its Insights. */
function ThreadInsightsPanel({ workspaceId, projectSlug, thread, runNow }: { workspaceId: string; projectSlug: string; thread: ThreadRecord; runNow?: boolean }) {
  const { t } = useTranslation()
  const [running, setRunning] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [remembered, setRemembered] = useState(false)
  const insights = thread.insights
  const run = useCallback(async () => {
    setRunning(true)
    setError(null)
    setRemembered(false)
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

  const useChange = async () => {
    try {
      await window.electronAPI.threads.useInsightsChange(workspaceId, projectSlug, thread.id)
    } catch (err) {
      toast.error(t('threads.insights.useFailed'), { description: errorText(err) })
    }
  }
  const remember = async () => {
    if (!insights?.memory) return
    try {
      await window.electronAPI.threads.sendMessage(workspaceId, projectSlug, t('threads.insights.rememberMessage', { title: thread.title, text: insights.memory }))
      setRemembered(true)
    } catch (err) {
      toast.error(t('threads.chat.sendFailed'), { description: errorText(err) })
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
                    <div>{point.text}</div>
                    {point.evidence && <div className="text-label-sm text-secondary">{t('threads.insights.evidence', { evidence: point.evidence })}</div>}
                  </li>
                ))}
              </ol>
            )}
          </div>
          {change && (
            <div className="space-y-1" data-testid="thread-insights-change">
              <h4 className="text-label-sm font-medium text-secondary">{t('threads.insights.change')}</h4>
              {change.why && <div className="text-secondary">{t('threads.insights.changeWhy', { why: change.why })}</div>}
              {change.find ? (
                <div aria-label={t('threads.insights.diff')} className="space-y-1 font-mono text-label-sm">
                  <div className="whitespace-pre-wrap rounded bg-destructive/10 px-2 py-1 line-through">{change.find}</div>
                  <div className="whitespace-pre-wrap rounded bg-success/10 px-2 py-1">{change.replace}</div>
                </div>
              ) : (
                <div>
                  <div className="text-label-sm text-tertiary">{t('threads.insights.changeAtEnd')}</div>
                  <div className="whitespace-pre-wrap rounded bg-success/10 px-2 py-1 font-mono text-label-sm" data-testid="thread-insights-new-text">{change.replace}</div>
                </div>
              )}
              {insights.usedAt ? (
                <div className="text-success" role="status" data-testid="thread-insights-used">{t('threads.insights.used')}</div>
              ) : (
                <Button size="sm" onClick={() => void useChange()} title={t('threads.insights.useChangeHint')} data-testid="thread-insights-use">
                  {t('threads.insights.useChange')}
                </Button>
              )}
            </div>
          )}
          {insights.memory && (
            <div className="space-y-1" data-testid="thread-insights-memory">
              <h4 className="text-label-sm font-medium text-secondary">{t('threads.insights.memory')}</h4>
              <div>{insights.memory}</div>
              {remembered ? (
                <div className="text-label-sm text-tertiary" role="status">{t('threads.insights.remembered')}</div>
              ) : (
                <Button size="sm" variant="secondary" onClick={() => void remember()} title={t('threads.insights.rememberHint')}>{t('threads.insights.remember')}</Button>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
