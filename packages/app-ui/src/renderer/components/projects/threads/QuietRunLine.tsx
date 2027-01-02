import { CalendarClock } from 'lucide-react'
import { useTranslation } from 'react-i18next'

/** LST-3: a run of a scheduled task that found nothing new, in the project chat: one line that opens its thread. `said`: its report, on hovering. */
export function QuietRunLine({ threadId, title, said, onOpen }: { threadId: string; title: string; said?: string | undefined; onOpen: () => void }) {
  const { t } = useTranslation()
  return (
    <li className="flex items-center gap-1.5 px-3 py-0.5 text-label-sm text-secondary" data-chat-kind="quiet-run" data-thread-id={threadId}>
      <CalendarClock className="size-3.5 shrink-0" aria-hidden="true" />
      <button type="button" dir="auto" className="min-w-0 truncate rounded-sm text-left hover:text-foreground hover:underline" onClick={onOpen} title={said}>{title}</button>
      <span className="shrink-0">· {t('projectSchedules.result.nothingNew')}</span>
    </li>
  )
}
