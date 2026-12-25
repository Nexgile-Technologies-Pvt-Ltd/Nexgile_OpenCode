/** What a button of a thread's pull request does, and what the person is told (THR-15). */
import type { TFunction } from 'i18next'
import { toast } from 'sonner'
import { threadPrButtonKeys, threadPrLabelKeys, type ThreadPrButton } from '@nexgile/shared/threads/pull-requests'

export function cleanError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err)
  return message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

/**
 * THR-15: a button of a thread's pull request. **Review PR** opens the address the app gives back
 * (only a PR's https address); the others act in the app. **Create PR** says which one it opened: its
 * card stands below the thread's last report, often far from the button that was pressed. The ones that the
 * thread itself carries out (**Merge it**, **Fix CI**, …) say that it was asked.
 */
export async function threadPrAction(action: ThreadPrButton, workspaceId: string, projectSlug: string, threadId: string, t: TFunction): Promise<void> {
  try {
    const result = await window.electronAPI.threads.prAction(workspaceId, projectSlug, threadId, action)
    if (result.openUrl) await window.electronAPI.openUrl(result.openUrl)
    // The card changes only once the thread has done it, which can take a minute
    if (result.asked) toast.info(t('threads.pr.asked'), { description: t('threads.pr.askedHint') })
    if (action === 'create_pr' && result.pr) {
      const { number, url } = result.pr
      toast.success(t('threads.pr.created', { requestTitle: t(threadPrLabelKeys(url).title, { pr: number }) }), {
        description: t('threads.pr.createdHint'),
        action: {
          label: t(threadPrButtonKeys('review_pr', url).label),
          onClick: () => { void threadPrAction('review_pr', workspaceId, projectSlug, threadId, t) },
        },
      })
    }
  } catch (err) {
    toast.error(t('threads.pr.actionFailed'), { description: cleanError(err) })
  }
}
