import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2 } from 'lucide-react'
import { threadPrButtonKeys, threadPrButtons, threadPrStatusKeys } from '@nexgile/shared/threads/pull-requests'
import { laterWork } from '@nexgile/shared/threads/ended-requests'
import { threadState } from '@nexgile/shared/threads/state'
import type { ThreadRecord } from '@nexgile/shared/threads/types'
import { Button } from '@/components/ui/button'
import { useRoleCheck } from '@/host'

/**
 * What follows from the changes, on a phone only, where the thumb is (EVR-2): how the pull request stands, **Create PR** or
 * **Merge it** as on its card, and **Ask for a change**, which goes to the thread's message box. On a wide screen the card stands beside this pane.
 * Each button is there for whoever has its right (CTL-3), as on the card.
 */
export function ReviewDecision({ thread, onAction, onAskForChange }: { thread: ThreadRecord; onAction: (action: 'create_pr' | 'merge_it') => Promise<void>; onAskForChange: () => void }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const allows = useRoleCheck()
  const { pr } = thread
  const may = threadPrButtons({ state: threadState(thread), pr, branch: thread.branch, pushed: thread.pushed, later: laterWork(thread) })
  const action = (['create_pr', 'merge_it'] as const).find(one => may.includes(one) && allows('threads:prAction', [undefined, undefined, thread.id, one]))
  const mayAsk = allows('threads:sendToThread')
  if (!pr && !action && !mayAsk) return null
  return (
    <div className="hidden shrink-0 flex-col gap-2 border-t border-subtle px-3 py-3 in-data-compact:flex in-[.has-keyboard]:hidden! [@media(max-height:32rem)]:flex-row [@media(max-height:32rem)]:items-center [@media(max-height:32rem)]:py-1.5" data-testid="review-decision">
      {pr && <p className="text-label-sm text-secondary">{t('threads.pr.line', { pr: pr.number, status: threadPrStatusKeys(pr).map(key => t(key)).join(' · ') })}</p>}
      {action && (
        <Button
          size="xl"
          className="w-full shrink"
          disabled={busy}
          title={t(threadPrButtonKeys(action, pr?.url).hint)}
          onClick={() => { setBusy(true); void onAction(action).finally(() => setBusy(false)) }}
          data-pr-action={action}
        >
          {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
          {t(threadPrButtonKeys(action, pr?.url).label)}
        </Button>
      )}
      {mayAsk && <Button size="xl" variant="secondary" className="w-full shrink" onClick={onAskForChange} data-testid="review-ask-for-change">{t('threads.review.askForChange')}</Button>}
    </div>
  )
}
