/**
 * A project's Chat, Threads and Overview tabs (THR-01, issue #142), shown on its page while the
 * `threads.enabled` setting is on. They read the project's records from
 * `projects/{slug}/threads/` through the threads service (`threads:getProject`) and reload when it
 * says they changed.
 *
 * THR-01 lays the ground: the chat as it is recorded, each thread with its state, and the
 * Overview's counts. THR-03 adds the message box: each message wakes the project's coordinator,
 * which answers in the chat or starts threads whose cards sit under the message. Running threads
 * (THR-04) and the full Overview (THR-18) build on these.
 */

import * as React from 'react'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, ArrowUp, FolderLock, FolderX, Loader2, MessagesSquare, Square, Telescope } from 'lucide-react'
import { toast } from 'sonner'
import { Info_Alert, Info_Badge, Info_Section } from '@/components/info'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import type { ProjectChatEntry, ProjectThreadsState, ThreadRecord, ThreadReport } from '@nexgile/shared/threads/types'
import { THREAD_STATES, THREAD_STATE_LABEL_KEYS, countThreadStates, orderProjectChat, threadState, type ThreadState } from '@nexgile/shared/threads/state'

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
    <Info_Badge color={THREAD_STATE_COLORS[state]} dot data-thread-state={state}>
      {t(THREAD_STATE_LABEL_KEYS[state])}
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
}

/** The project chat: the person's messages, the coordinator's answers, and each thread's card and report. */
export function ProjectChatTab({ workspaceId, projectSlug, projectId }: TabProps) {
  const { t } = useTranslation()
  const { state, error, reload } = useProjectThreads(workspaceId, projectSlug, projectId)
  if (error) return <LoadError error={error} />
  if (!state) return null
  const threads = new Map(state.threads.map(th => [th.id, th]))
  const chat = orderProjectChat(state.chat)
  return (
    <div className="space-y-3" data-testid="project-chat">
      <ThreadFolderNotice state={state} onTrusted={() => {
        void reload()
        // Queued threads start now that the folder is trusted (THR-04).
        void window.electronAPI.threads.openProject(workspaceId, projectSlug).catch(() => {})
      }} />
      <Info_Section title={t('threads.tab.chat')}>
        {chat.length === 0 ? (
          <div className="flex items-start gap-2 px-3.5 py-6 text-label text-tertiary">
            <MessagesSquare className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>{t('threads.chat.empty')}</span>
          </div>
        ) : (
          <ol className="space-y-2 px-3.5 py-3" data-testid="project-chat-entries">
            {chat.map(entry => (
              <ChatEntry
                key={entry.id}
                entry={entry}
                thread={'threadId' in entry ? threads.get(entry.threadId) : undefined}
                onStop={(threadId) => stopThread(workspaceId, projectSlug, threadId, t)}
              />
            ))}
          </ol>
        )}
        {state.coordinatorWorking && (
          <div className="flex items-center gap-2 px-3.5 pb-3 text-label text-tertiary" data-testid="project-chat-working" role="status">
            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
            <span>{t('threads.chat.working')}</span>
          </div>
        )}
      </Info_Section>
      <ChatComposer workspaceId={workspaceId} projectSlug={projectSlug} />
    </div>
  )
}

/** The message box: Enter sends, Shift+Enter starts a new line. */
function ChatComposer({ workspaceId, projectSlug }: { workspaceId: string; projectSlug: string }) {
  const { t } = useTranslation()
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const send = async () => {
    const message = text.trim()
    if (!message || sending) return
    setSending(true)
    try {
      await window.electronAPI.threads.sendMessage(workspaceId, projectSlug, message)
      setText('')
    } catch (err) {
      toast.error(t('threads.chat.sendFailed'), { description: err instanceof Error ? err.message : String(err) })
    } finally {
      setSending(false)
    }
  }
  return (
    <form
      className="flex items-end gap-2"
      onSubmit={(event) => { event.preventDefault(); void send() }}
      data-testid="project-chat-composer"
    >
      <Textarea
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault()
            void send()
          }
        }}
        placeholder={t('threads.chat.placeholder')}
        aria-label={t('threads.chat.placeholder')}
        rows={2}
        className="min-h-11 flex-1 resize-none"
        data-testid="project-chat-input"
      />
      <Button type="submit" size="icon" disabled={!text.trim() || sending} aria-label={t('threads.chat.send')} title={t('threads.chat.send')} data-testid="project-chat-send">
        <ArrowUp className="size-4" aria-hidden="true" />
      </Button>
    </form>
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

function ChatEntry({ entry, thread, onStop }: { entry: ProjectChatEntry; thread?: ThreadRecord; onStop: (threadId: string) => void }) {
  const { t } = useTranslation()
  switch (entry.kind) {
    case 'user_message':
      return (
        <li className="ml-auto max-w-[85%] rounded-lg bg-fill-hover px-3 py-2 text-label" data-chat-kind="user" data-entry-id={entry.id}>
          <div className="text-label-sm text-tertiary">{t('threads.chat.you')}</div>
          <div className="whitespace-pre-wrap">{entry.deletedAt ? t('threads.chat.deleted') : entry.text}</div>
        </li>
      )
    case 'coordinator_message':
      return (
        <li className="max-w-[85%] px-1 py-1 text-label" data-chat-kind="coordinator" data-reply-to={entry.replyTo}>
          <div className="text-label-sm text-tertiary">{t('threads.chat.coordinator')}</div>
          <div className="whitespace-pre-wrap">{entry.text}</div>
        </li>
      )
    case 'thread_card':
      return (
        <li className="flex items-center gap-2 rounded-md px-3 py-2 text-label inset-ring inset-ring-border" data-chat-kind="thread-card" data-thread-id={entry.threadId} data-reply-to={entry.replyTo}>
          <span className="min-w-0 truncate font-medium">{thread?.title ?? entry.title}</span>
          {thread && <ThreadStateBadge thread={thread} />}
          {thread?.mode && thread.mode !== 'code' && (
            <Info_Badge color="muted" data-thread-mode={thread.mode}>{t('threads.card.mode', { mode: thread.mode === 'chat' ? t('threads.card.modeChat') : thread.mode })}</Info_Badge>
          )}
          {thread && STOPPABLE.has(threadState(thread)) && (
            <Button size="sm" variant="ghost" className="ml-auto" onClick={() => onStop(thread.id)} data-testid="thread-stop">
              <Square className="size-3" aria-hidden="true" />
              {t('threads.card.stop')}
            </Button>
          )}
        </li>
      )
    case 'thread_report':
      return (
        <li className="ml-4 space-y-1 rounded-md bg-fill-hover px-3 py-2 text-label" data-chat-kind="thread-report" data-thread-id={entry.threadId} data-outcome={entry.report.outcome}>
          <Info_Badge color={OUTCOME_COLORS[entry.report.outcome]} dot>{t(THREAD_STATE_LABEL_KEYS[entry.report.outcome])}</Info_Badge>
          <div className="whitespace-pre-wrap">{entry.report.summary}</div>
          {entry.report.did && <div className="whitespace-pre-wrap text-secondary">{entry.report.did}</div>}
          {entry.report.waitsOn && <div className="text-secondary">{t('threads.report.waitsOn', { what: entry.report.waitsOn })}</div>}
        </li>
      )
    case 'event':
      if (entry.event === 'first_look') {
        return (
          <li className="flex items-start gap-2 px-1 py-1 text-label text-secondary" data-chat-kind="first-look">
            <Telescope className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>{t('threads.chat.firstLook', { folder: entry.folder ?? '' })}</span>
          </li>
        )
      }
      return (
        <li className="flex items-start gap-2 px-1 py-1 text-label text-secondary" data-chat-kind="coordinator-failed">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />
          <span>{t('threads.chat.coordinatorFailed', { detail: entry.detail ?? '' })}</span>
        </li>
      )
  }
}

/** Every thread of the project, newest first, with its state. */
export function ProjectThreadsTab({ workspaceId, projectSlug, projectId }: TabProps) {
  const { t } = useTranslation()
  const { state, error } = useProjectThreads(workspaceId, projectSlug, projectId)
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
            <li key={thread.id} className="flex min-h-11 items-center gap-2 px-3.5 py-2 text-label" data-thread-id={thread.id}>
              <span className="min-w-0 flex-1 truncate">{thread.title}</span>
              <ThreadStateBadge thread={thread} />
            </li>
          ))}
        </ul>
      )}
    </Info_Section>
  )
}

/** Where the project's threads are: how many in each state. THR-18 builds the full Overview. */
export function ProjectOverviewTab({ workspaceId, projectSlug, projectId }: TabProps) {
  const { t } = useTranslation()
  const { state, error } = useProjectThreads(workspaceId, projectSlug, projectId)
  if (error) return <LoadError error={error} />
  if (!state) return null
  const counts = countThreadStates(state.threads)
  return (
    <Info_Section title={t('threads.tab.overview')}>
      {state.threads.length === 0 ? (
        <div className="px-3.5 py-6 text-label text-tertiary" data-testid="project-overview-empty">{t('threads.overview.empty')}</div>
      ) : (
        <ul className="flex flex-wrap gap-2 px-3.5 py-3" data-testid="project-overview">
          {THREAD_STATES.filter(s => counts[s] > 0).map(s => (
            <li key={s}>
              <Info_Badge color={THREAD_STATE_COLORS[s]} dot>
                {t('threads.overview.count', { count: counts[s], state: t(THREAD_STATE_LABEL_KEYS[s]) })}
              </Info_Badge>
            </li>
          ))}
        </ul>
      )}
    </Info_Section>
  )
}
