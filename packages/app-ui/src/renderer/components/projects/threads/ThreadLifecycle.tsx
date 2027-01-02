/**
 * THR-23: what the project chat, a thread's card and its pane say around the app's life: the
 * line above the chat when threads stopped as the app closed ("2 threads stopped when the app
 * closed.", with **Resume all**), a stopped thread's **Resume**, the line a window shows when
 * another window runs the project (read-only here), and the project's **Pause** / **Resume** in
 * the thread pane's header.
 */

import * as React from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { AppWindow, Pause, Play, PowerOff } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { ProjectThreadsState, ThreadRecord } from '@nexgile/shared/threads/types'
import { appClosedThreads, resumable } from '@nexgile/shared/threads/lifecycle'
import { setProjectPaused } from './ThreadLimitLines'

/** Resumes threads (absent: every one the app's closing stopped); a refusal shows as a toast. */
export async function resumeThreads(workspaceId: string, projectSlug: string, threadIds: string[] | undefined, t: (key: string) => string): Promise<void> {
  try {
    await window.electronAPI.threads.resumeThreads(workspaceId, projectSlug, threadIds)
  } catch (err) {
    toast.error(t('threads.resume.failed'), { description: err instanceof Error ? err.message : String(err) })
  }
}

/** Whether nothing can be resumed from this window: the project is paused, or another window runs it. */
export function resumeHeld(state: Pick<ProjectThreadsState, 'pausedAt' | 'runningElsewhere'>): boolean {
  return !!state.pausedAt || !!state.runningElsewhere
}

/** The line above the project chat: how many threads stopped when the app closed, with Resume all. */
export function AppClosedBanner({ workspaceId, projectSlug, state }: { workspaceId: string; projectSlug: string; state: ProjectThreadsState }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const stopped = appClosedThreads(state.threads)
  if (stopped.length === 0) return null
  return (
    <div className="flex items-center gap-2 rounded-md bg-fill-hover px-3 py-2 text-label" role="status" data-testid="project-app-closed" data-count={stopped.length}>
      <PowerOff className="size-4 shrink-0 text-secondary" aria-hidden="true" />
      <span className="min-w-0 flex-1">{t('threads.resume.appClosedLine', { count: stopped.length })}</span>
      <Button
        size="sm"
        variant="secondary"
        disabled={busy || resumeHeld(state)}
        onClick={() => {
          setBusy(true)
          void resumeThreads(workspaceId, projectSlug, undefined, t).finally(() => setBusy(false))
        }}
        data-testid="project-resume-all"
      >
        <Play className="size-3" aria-hidden="true" />
        {t('threads.resume.resumeAll')}
      </Button>
    </div>
  )
}

/** A thread's card or pane: it stopped when the app closed (or the project was paused or archived), with Resume. */
export function ThreadResumeLine({ workspaceId, projectSlug, thread, held }: { workspaceId: string; projectSlug: string; thread: ThreadRecord; held: boolean }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  if (!resumable(thread)) return null
  const reason = thread.stopped?.reason
  // A thread Pause stopped says so on its own line (ThreadLimitLine); here only its Resume, once the project runs again.
  if (reason === 'paused' && held) return null
  // CTL-6: its state says what it waits for, and it goes on by itself
  if (reason === 'rules') return null
  return (
    <div className="flex items-center gap-2 px-3 pb-2 text-label-sm text-secondary" data-testid="thread-resume-line" data-stop-reason={reason}>
      {reason !== 'paused' && <PowerOff className="size-3.5 shrink-0" aria-hidden="true" />}
      {reason !== 'paused' && <span className="min-w-0 flex-1">{t(reason === 'archived' ? 'threads.resume.archivedStopped' : thread.stopped?.waited ? 'threads.resume.waitedStopped' : 'threads.resume.appClosedStopped')}</span>}
      <Button
        size="sm"
        variant="secondary"
        className={reason === 'paused' ? 'ml-auto' : undefined}
        disabled={busy || held}
        onClick={() => {
          setBusy(true)
          void resumeThreads(workspaceId, projectSlug, [thread.id], t).finally(() => setBusy(false))
        }}
        data-testid="thread-resume"
      >
        <Play className="size-3" aria-hidden="true" />
        {t('threads.resume.resume')}
      </Button>
    </div>
  )
}

/** The line a window shows while another window runs the project: read-only here. */
export function RunningElsewhereBanner({ runningElsewhere }: { runningElsewhere?: boolean }) {
  const { t } = useTranslation()
  if (!runningElsewhere) return null
  return (
    <div className="flex items-center gap-2 rounded-md bg-fill-hover px-3 py-2 text-label" role="status" data-testid="project-running-elsewhere">
      <AppWindow className="size-4 shrink-0 text-secondary" aria-hidden="true" />
      <span className="min-w-0 flex-1">{t('threads.windows.banner')}</span>
    </div>
  )
}

/** The thread pane's header: the project's Pause, or Resume while it is paused. */
export function ProjectPauseButton({ workspaceId, projectSlug, paused, disabled }: { workspaceId: string; projectSlug: string; paused: boolean; disabled?: boolean }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const Icon = paused ? Play : Pause
  const label = t(paused ? 'threads.pane.resumeProject' : 'threads.pane.pauseProject')
  return (
    <Button
      size="sm"
      variant="ghost"
      disabled={busy || disabled}
      onClick={() => {
        setBusy(true)
        void setProjectPaused(workspaceId, projectSlug, !paused, t).finally(() => setBusy(false))
      }}
      title={label}
      data-testid={paused ? 'thread-pane-resume-project' : 'thread-pane-pause-project'}
    >
      <Icon className="size-3.5" aria-hidden="true" />
      {label}
    </Button>
  )
}
