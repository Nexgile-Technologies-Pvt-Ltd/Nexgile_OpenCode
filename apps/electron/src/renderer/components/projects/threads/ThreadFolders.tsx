/**
 * THR-13: what a thread's card, row and pane show about its folders: a request for another folder
 * (Allow reading / Allow changes / Deny; only the person answers, and the thread cannot use the
 * folder before), the folders it was given, its worktrees in the other repositories it works in,
 * and the answer under its card in the project chat.
 */

import * as React from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FolderCheck, FolderGit2, FolderLock, FolderX } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import type { ProjectChatEntry, ThreadRecord } from '@nexgile/shared/threads/types'

/** The request waiting on the person, with its three answers. */
export function ThreadFolderRequest({ thread, workspaceId, projectSlug }: { thread: ThreadRecord; workspaceId: string; projectSlug: string }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const request = thread.folderRequest
  if (!request) return null
  const answer = async (choice: 'read' | 'change' | 'deny') => {
    setBusy(true)
    try {
      await window.electronAPI.threads.answerFolderRequest(workspaceId, projectSlug, thread.id, request.id, choice)
    } catch (err) {
      toast.error(t('threads.folders.answerFailed'), { description: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="flex min-w-0 flex-col gap-1.5 rounded-md bg-fill-hover px-2.5 py-2 text-label" data-testid="thread-folder-request" data-path={request.path} data-access={request.access}>
      <div className="flex min-w-0 items-start gap-1.5">
        <FolderLock className="mt-0.5 size-3.5 shrink-0 text-warning" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <div className="break-all font-medium">{t(request.access === 'change' ? 'threads.folders.askChange' : 'threads.folders.askRead', { path: request.path })}</div>
          {request.reason && <div className="whitespace-pre-wrap text-secondary" data-testid="thread-folder-request-reason">{request.reason}</div>}
          <div className="text-label-sm text-tertiary">{t('threads.folders.onlyYou')}</div>
        </div>
      </div>
      <div className="flex flex-wrap gap-2 pl-5">
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => void answer('read')} data-testid="thread-folder-allow-read">{t('threads.folders.allowRead')}</Button>
        {request.access === 'change' && (
          <Button
            size="sm"
            variant="secondary"
            disabled={busy}
            title={request.git ? t('threads.folders.changeHintGit') : undefined}
            onClick={() => void answer('change')}
            data-testid="thread-folder-allow-change"
          >
            {t('threads.folders.allowChange')}
          </Button>
        )}
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void answer('deny')} data-testid="thread-folder-deny">{t('threads.folders.deny')}</Button>
      </div>
    </div>
  )
}

/** The other repositories it works in (a worktree and branch in each) and the folders it may read. */
export function ThreadFoldersLine({ thread }: { thread: ThreadRecord }) {
  const { t } = useTranslation()
  const repos = thread.repos ?? []
  const reads = thread.readFolders ?? []
  if (repos.length === 0 && reads.length === 0) return null
  return (
    <div className="flex min-w-0 flex-col gap-0.5" data-testid="thread-folders">
      {repos.map(repo => (
        <span key={repo.worktree} className="flex min-w-0 items-center gap-1 text-label-sm text-tertiary" data-testid="thread-repo" data-folder={repo.folder} data-branch={repo.branch}>
          <FolderGit2 className="size-3 shrink-0" aria-hidden="true" />
          <span className="truncate" title={repo.worktree}>{t('threads.folders.repo', { folder: repo.folder, branch: repo.branch })}</span>
        </span>
      ))}
      {reads.map(folder => (
        <span key={folder} className="flex min-w-0 items-center gap-1 text-label-sm text-tertiary" data-testid="thread-read-folder" data-folder={folder}>
          <FolderCheck className="size-3 shrink-0" aria-hidden="true" />
          <span className="truncate">{t('threads.folders.canRead', { folder })}</span>
        </span>
      ))}
    </div>
  )
}

/** The person's answer to a folder request, under the thread's card. */
export function FolderAnswerLine({ entry }: { entry: Extract<ProjectChatEntry, { kind: 'event' }> }) {
  const { t } = useTranslation()
  const access = entry.detail === 'read' || entry.detail === 'change' ? entry.detail : 'denied'
  const Icon = access === 'denied' ? FolderX : FolderCheck
  return (
    <li className="ml-4 flex min-w-0 items-center gap-1.5 px-1 py-0.5 text-label-sm text-secondary" data-chat-kind="folder-answer" data-thread-id={entry.threadId} data-access={access}>
      <Icon className="size-3.5 shrink-0" aria-hidden="true" />
      <span className="break-all">{t(`threads.folders.answered.${access}`, { folder: entry.folder ?? '' })}</span>
    </li>
  )
}
