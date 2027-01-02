import type { ProjectChatEntry, ThreadRecord } from '@nexgile/shared/threads/types'
import { prNewsKey } from '@nexgile/shared/threads/pr-watch'
import type { PrQueueOut } from '@nexgile/shared/threads/pr-holds'
import { prWantsText, requestHostName, requestName, requestHostOf, threadPrLabelKeys } from '@nexgile/shared/threads/pull-requests'

/** #2305: why a merge queue threw a request out. */
const OUT_KEYS: Record<PrQueueOut, string> = { checks: 'threads.pr.queue.out.checks', conflict: 'threads.pr.queue.out.conflict', person: 'threads.pr.queue.out.person', unknown: 'threads.pr.queue.out.unknown' }
/** GitLab calls its queue a train. */
const TRAIN_KEYS: Readonly<Record<string, string | undefined>> = { queued: 'threads.pr.news.queuedTrain', left_queue: 'threads.pr.news.leftTrain', repairing_queue: 'threads.pr.news.repairingTrain' }

/** THR-16: a line under a thread's card about its request, in the words of the request's own host: "Merge request !12" on GitLab, "Pull request #12" on GitHub. */
export function prNewsText(
  entry: Pick<Extract<ProjectChatEntry, { kind: 'event' }>, 'news' | 'number' | 'folder' | 'detail' | 'method' | 'wants'>,
  thread: Pick<ThreadRecord, 'title' | 'base' | 'pr' | 'repos'> | undefined,
  t: (key: string, values?: Record<string, unknown>) => string,
): string {
  if (!entry.news || !entry.number) return ''
  // THR-16: a request of one of its other repositories has its own base.
  const repo = entry.folder ? thread?.repos?.find(r => r.folder === entry.folder) : undefined
  const url = (entry.folder ? repo?.pr : thread?.pr)?.url ?? ''
  const train = requestHostOf(url) === 'gitlab' ? TRAIN_KEYS[entry.news] : undefined
  return t(train ?? prNewsKey({ news: entry.news, detail: entry.detail }), {
    requestTitle: t(threadPrLabelKeys(url).title, { pr: entry.number }),
    request: requestName(url, entry.number),
    base: (repo ? repo.base : thread?.base)?.replace(/^origin\//, '') ?? t('threads.pr.theBase'),
    method: entry.method ? t(`threads.pr.method.${entry.method}`) : '',
    detail: entry.detail ?? '',
    why: t(OUT_KEYS[entry.detail as PrQueueOut] ?? OUT_KEYS.unknown, { host: requestHostName(url) }),
    what: (entry.wants?.length ? entry.wants : [{ what: 'rule' as const }]).map(one => `${prWantsText(one, t)}.`).join(' '),
  })
}
