/**
 * A project's Chat, Threads and Overview tabs (THR-01, issue #142), shown on its page while the
 * `threads.enabled` setting is on. They read the project's records from
 * `projects/{slug}/threads/` through the threads service (`threads:getProject`) and reload when it
 * says they changed.
 *
 * THR-01 lays the ground: the chat as it is recorded, each thread with its state, and the
 * Overview's counts. The coordinator and the message box (THR-03), running threads (THR-04) and
 * the full Overview (THR-18) build on these.
 */

import * as React from 'react'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FolderLock, FolderX, MessagesSquare } from 'lucide-react'
import { toast } from 'sonner'
import { Info_Alert, Info_Badge, Info_Section } from '@/components/info'
import { Button } from '@/components/ui/button'
import type { ProjectChatEntry, ProjectThreadsState, ThreadRecord } from '@nexgile/shared/threads/types'
import { THREAD_STATES, THREAD_STATE_LABEL_KEYS, countThreadStates, threadState, type ThreadState } from '@nexgile/shared/threads/state'

type BadgeColor = 'success' | 'warning' | 'destructive' | 'default' | 'muted'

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
  return (
    <div className="space-y-3" data-testid="project-chat">
      <ThreadFolderNotice state={state} onTrusted={reload} />
      <Info_Section title={t('threads.tab.chat')}>
        {state.chat.length === 0 ? (
          <div className="flex items-start gap-2 px-3.5 py-6 text-label text-tertiary">
            <MessagesSquare className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>{t('threads.chat.empty')}</span>
          </div>
        ) : (
          <ol className="space-y-2 px-3.5 py-3">
            {state.chat.map(entry => <ChatEntry key={entry.id} entry={entry} thread={'threadId' in entry ? threads.get(entry.threadId) : undefined} />)}
          </ol>
        )}
      </Info_Section>
    </div>
  )
}

function ChatEntry({ entry, thread }: { entry: ProjectChatEntry; thread?: ThreadRecord }) {
  const { t } = useTranslation()
  switch (entry.kind) {
    case 'user_message':
      return (
        <li className="ml-auto max-w-[85%] rounded-lg bg-fill-hover px-3 py-2 text-label" data-chat-kind="user">
          <div className="text-label-sm text-tertiary">{t('threads.chat.you')}</div>
          <div className="whitespace-pre-wrap">{entry.deletedAt ? t('threads.chat.deleted') : entry.text}</div>
        </li>
      )
    case 'coordinator_message':
      return (
        <li className="max-w-[85%] px-1 py-1 text-label" data-chat-kind="coordinator">
          <div className="text-label-sm text-tertiary">{t('threads.chat.coordinator')}</div>
          <div className="whitespace-pre-wrap">{entry.text}</div>
        </li>
      )
    case 'thread_card':
      return (
        <li className="flex items-center gap-2 rounded-md px-3 py-2 text-label inset-ring inset-ring-border" data-chat-kind="thread-card" data-thread-id={entry.threadId}>
          <span className="truncate font-medium">{thread?.title ?? entry.title}</span>
          {thread && <ThreadStateBadge thread={thread} />}
        </li>
      )
    case 'thread_report':
      return (
        <li className="ml-4 rounded-md bg-fill-hover px-3 py-2 text-label" data-chat-kind="thread-report" data-thread-id={entry.threadId}>
          <div className="font-medium">{t(THREAD_STATE_LABEL_KEYS[entry.report.outcome])}</div>
          <div className="whitespace-pre-wrap text-secondary">{entry.report.summary}</div>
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
