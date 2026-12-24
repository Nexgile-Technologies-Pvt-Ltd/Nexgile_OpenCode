import type { ProjectChatEntry, ThreadRecord } from '@nexgile/shared/threads/types'
import { prNewsKey } from '@nexgile/shared/threads/pr-watch'
import { requestName, threadPrLabelKeys } from '@nexgile/shared/threads/pull-requests'

/** THR-16: a line under a thread's card about its request, in the words of the request's own host: "Merge request !12" on GitLab, "Pull request #12" on GitHub. */
export function prNewsText(
  entry: Pick<Extract<ProjectChatEntry, { kind: 'event' }>, 'news' | 'number' | 'folder' | 'detail' | 'method'>,
  thread: Pick<ThreadRecord, 'title' | 'base' | 'pr' | 'repos'> | undefined,
  t: (key: string, values?: Record<string, unknown>) => string,
): string {
  if (!entry.news || !entry.number) return ''
  // THR-16: a request of one of its other repositories has its own base.
  const repo = entry.folder ? thread?.repos?.find(r => r.folder === entry.folder) : undefined
  const url = (entry.folder ? repo?.pr : thread?.pr)?.url ?? ''
  return t(prNewsKey({ news: entry.news, detail: entry.detail }), {
    requestTitle: t(threadPrLabelKeys(url).title, { pr: entry.number }),
    request: requestName(url, entry.number),
    base: (repo ? repo.base : thread?.base)?.replace(/^origin\//, '') ?? t('threads.pr.theBase'),
    method: entry.method ? t(`threads.pr.method.${entry.method}`) : '',
    detail: entry.detail ?? '',
  })
}
