/**
 * AUT-1: what came in from outside and started a run of a scheduled task, on the thread's card and in its pane: "Started by message 41
 * to the address of “Nightly check”", or by one of its triggers (AUT-2). The task's name opens its page. A run that its schedule or a person started has no such line.
 */

import * as React from 'react'
import { Link2 } from 'lucide-react'
import { TypedTextTrans } from '@/components/ui/typed-text-trans'
import { navigate, routes } from '@/lib/navigate'
import type { ThreadRecord } from '@nexgile/shared/threads/types'

export function ThreadStartedLine({ thread }: { thread: ThreadRecord }) {
  const { taskId, name, start } = thread.scheduled ?? {}
  if (!taskId || !start) return null
  return (
    <span className="flex min-w-0 items-start gap-1 text-label-sm text-tertiary" data-testid="thread-started" data-start-kind={start.kind}>
      <Link2 className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
      <span className="min-w-0 [overflow-wrap:anywhere]">
        <TypedTextTrans
          // a kind of a newer release has no words here yet
          i18nKey={start.kind === 'address' ? 'threads.started.address' : start.kind === 'trigger' ? 'threads.started.trigger' : 'threads.started.outside'}
          values={{ number: String(start.number), name: name || taskId }}
          components={{ task: <button type="button" className="text-left text-secondary hover:underline" onClick={() => navigate(routes.view.automationsScheduled(taskId))} data-testid="thread-started-task" /> }}
        />
      </span>
    </span>
  )
}
