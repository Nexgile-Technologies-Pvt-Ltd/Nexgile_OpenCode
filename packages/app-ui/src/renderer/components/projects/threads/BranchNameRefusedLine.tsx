import { useTranslation } from 'react-i18next'
import { useSetAtom } from 'jotai'
import { GitBranch } from 'lucide-react'
import type { ProjectChatEntry, ThreadRecord } from '@nexgile/shared/threads/types'
import { projectSettingsOpenAtom } from '@/atoms/project-page'
import { Button } from '@/components/ui/button'

/** #2305: the Git host has a rule for the names of branches and refused a thread's: what it said, and the way to **Names of branches**, so that the next threads fit from the start. */
export function BranchNameRefusedLine({ entry, thread, projectSlug }: {
  entry: Extract<ProjectChatEntry, { kind: 'event' }>
  thread: ThreadRecord | undefined
  projectSlug: string
}) {
  const { t } = useTranslation()
  const openSettings = useSetAtom(projectSettingsOpenAtom)
  return (
    <li className="ml-4 space-y-1.5 px-1 py-1 text-label text-secondary" data-chat-kind="branch-name-refused" data-thread-id={entry.threadId}>
      <div className="flex items-start gap-2">
        <GitBranch className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <div className="min-w-0">
          <div>{t('threads.chat.branchNameRefused', { title: thread?.title ?? '' })}</div>
          {entry.detail && <div className="break-words text-label-sm text-tertiary" dir="auto">{entry.detail}</div>}
        </div>
      </div>
      <div className="pl-6">
        <Button size="sm" variant="secondary" onClick={() => openSettings({ projectSlug, section: 'environment' })} data-testid="branch-name-refused-settings">{t('projectSettings.folders.branchNames.label')}</Button>
      </div>
    </li>
  )
}
