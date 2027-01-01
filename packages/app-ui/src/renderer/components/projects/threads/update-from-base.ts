import type { ThreadRecord } from '@nexgile/shared/threads/types'
import { toast } from 'sonner'

type Translate = (key: string, values?: Record<string, unknown>) => string
type UpdateOutcome = Awaited<ReturnType<typeof window.electronAPI.threads.updateFromBase>>

export const updateFromBaseWentWell = (outcome: string | undefined): boolean => outcome === 'merged' || outcome === 'up_to_date'

/** How Update from base went (THR-05), as the project chat keeps it and as whoever pressed it is told. */
export function updateFromBaseText(t: Translate, result: { outcome?: string; detail?: string }, thread?: Pick<ThreadRecord, 'title' | 'base'>): string {
  const values = { title: thread?.title ?? '', base: thread?.base ?? '', detail: result.detail ?? '' }
  switch (result.outcome) {
    case 'merged': return t('threads.chat.updateFromBase.merged', values)
    case 'up_to_date': return t('threads.chat.updateFromBase.upToDate', values)
    case 'conflict': return t('threads.chat.updateFromBase.conflict', values)
    case 'refused': return result.detail === 'asked' ? t('threads.chat.updateFromBase.refusedAsked', values) : result.detail === 'merging' ? t('threads.chat.updateFromBase.refusedMerging', values) : t('threads.chat.updateFromBase.refusedDirty', values)
    default: return t('threads.chat.updateFromBase.failed', values)
  }
}

/**
 * Says how it went where the person is: the line in the project chat stands at its end, out of sight for whoever reads
 * further up or has the thread open wide.
 */
export function tellUpdateFromBase(t: Translate, result: UpdateOutcome, thread: Pick<ThreadRecord, 'title' | 'base'>, say: Pick<typeof toast, 'success' | 'warning'> = toast): void {
  const text = updateFromBaseText(t, result, thread)
  if (updateFromBaseWentWell(result.outcome)) say.success(text)
  else say.warning(text)
}
