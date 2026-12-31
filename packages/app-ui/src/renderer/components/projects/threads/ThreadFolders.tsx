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
import { WaitsForOthers } from '@/components/WaitsForOthers'
import { useRightsAllow } from '@/host'
import { deniedOnlyChange, mayChangeFolder, mayReadFolder } from '@nexgile/shared/threads/folders'
import type { ProjectChatEntry, ThreadRecord } from '@nexgile/shared/threads/types'

/** The request waiting on the person, with its three answers. */
export function ThreadFolderRequest({ thread, workspaceId, projectSlug }: { thread: ThreadRecord; workspaceId: string; projectSlug: string }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const mayAnswer = useRightsAllow('threads:answerFolderRequest')
  const request = thread.folderRequest
  if (!request) return null
  const mayRead = mayReadFolder(thread, request.path)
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
        <FolderLock className="mt-0.5 size-3.5 shrink-0 text-info" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <div className="break-words font-medium">{t(request.access === 'change' ? 'threads.folders.askChange' : 'threads.folders.askRead', { path: request.path })}</div>
          {request.reason && <div className="whitespace-pre-wrap break-words text-secondary" data-testid="thread-folder-request-reason">{request.reason}</div>}
          <div className="text-label-sm text-tertiary" data-testid="thread-folder-request-facts">
            {t(request.inProject ? 'threads.folders.inProject' : 'threads.folders.notInProject')}
            {request.branch && <> · {t('threads.folders.branch', { branch: request.branch })}</>}
          </div>
          <div className="text-label-sm text-tertiary">{t(mayRead ? 'threads.folders.onlyYouChange' : 'threads.folders.onlyYou')}</div>
        </div>
      </div>
      {!mayAnswer ? <WaitsForOthers className="pl-5" /> : <div className="flex flex-wrap gap-2 pl-5">
        {!mayRead && <Button size="sm" variant="secondary" disabled={busy} onClick={() => void answer('read')} data-testid="thread-folder-allow-read">{t('threads.folders.allowRead')}</Button>}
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
      </div>}
    </div>
  )
}

/** THR-13: an Overview row's short line for a request waiting on the person: "Folder: …" and Open the folder request. */
export function ThreadFolderRequestRow({ thread, onOpen }: { thread: ThreadRecord; onOpen: () => void }) {
  const { t } = useTranslation()
  const request = thread.folderRequest
  if (!request) return null
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2 text-label-sm" data-testid="overview-row-folder-request" data-path={request.path}>
      <FolderLock className="size-3.5 shrink-0 text-info" aria-hidden="true" />
      <span className="min-w-0 truncate text-secondary" title={request.path}>{t('threads.folders.overviewRow', { path: request.path })}</span>
      <Button size="sm" variant="secondary" onClick={onOpen} data-testid="overview-row-open-folder-request">{t('threads.folders.openRequest')}</Button>
    </div>
  )
}

/** THR-13: what the person gave the thread for its folder requests, in the pane: folder, access, worktree and branch. */
export function ThreadFolderGrants({ thread }: { thread: ThreadRecord }) {
  const { t } = useTranslation()
  const grants = thread.folderGrants ?? []
  if (grants.length === 0) return null
  return (
    <table className="w-full table-fixed text-left text-label-sm" data-testid="thread-folder-grants" aria-label={t('threads.folders.grants.title')}>
      <thead className="text-tertiary">
        <tr>
          <th className="w-2/5 font-normal">{t('threads.folders.grants.folder')}</th>
          <th className="w-1/5 font-normal">{t('threads.folders.grants.access')}</th>
          <th className="font-normal">{t('threads.folders.grants.worktree')}</th>
        </tr>
      </thead>
      <tbody className="text-secondary">
        {grants.map((grant, index) => (
          <tr key={`${grant.path}-${grant.at}`} data-testid="thread-folder-grant" data-access={grant.access}>
            <td className="truncate" title={grant.path}>{grant.path}</td>
            <td>{t(`threads.folders.grants.${deniedOnlyChange(thread, index) ? 'changeDenied' : grant.access}`)}</td>
            <td className="truncate" title={grant.worktree}>{grant.worktree ? t('threads.folders.grants.onBranch', { worktree: grant.worktree, branch: grant.branch ?? '' }) : '—'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/** The other repositories it works in (a worktree and branch in each) and the folders it may read or change. */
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
          <span className="truncate">{t(mayChangeFolder(thread, folder) ? 'threads.folders.canChange' : 'threads.folders.canRead', { folder })}</span>
        </span>
      ))}
    </div>
  )
}

/** The person's answer to a folder request, under the thread's card. */
export function FolderAnswerLine({ entry }: { entry: Extract<ProjectChatEntry, { kind: 'event' }> }) {
  const { t } = useTranslation()
  const access = entry.detail === 'read' || entry.detail === 'change' || entry.detail === 'changeDenied' ? entry.detail : 'denied'
  const Icon = access === 'denied' || access === 'changeDenied' ? FolderX : FolderCheck
  return (
    <li className="ml-4 flex min-w-0 items-center gap-1.5 px-1 py-0.5 text-label-sm text-secondary" data-chat-kind="folder-answer" data-thread-id={entry.threadId} data-access={access}>
      <Icon className="size-3.5 shrink-0" aria-hidden="true" />
      <span className="break-words">{t(`threads.folders.answered.${access}`, { folder: entry.folder ?? '' })}</span>
    </li>
  )
}
