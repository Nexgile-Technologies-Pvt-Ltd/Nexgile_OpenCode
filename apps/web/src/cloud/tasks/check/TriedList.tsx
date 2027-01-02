/** AUT-4: what a check said of each of the last ten, as `tasks.check.try` answers it. Nothing was started. */
import { useTranslation } from 'react-i18next'
import type { TaskCheckTried } from '@nexgile/platform-client'
import { formatRelative } from '../../../format'
import { StateChip } from '../parts'
import { ANSWERS, saidWords } from './check-words'
import { useDrawnEachMinute } from '../../../shell/use-now'

export function TriedList({ results }: { results: TaskCheckTried['results'] }) {
  useDrawnEachMinute()
  const { t } = useTranslation()
  return (
    <ul aria-label={t('cloud.taskStarts.check.tried.list')} className="flex min-w-0 flex-col divide-y divide-separator rounded-md bg-fill-hover px-3">
      {results.map((one, i) => {
        const { key, tone } = ANSWERS[one.answer]
        return (
          <li key={i} className="flex min-w-0 items-start gap-3 py-2" data-task-check-answer={one.answer}>
            <div className="min-w-0 flex-1">
              <p className="line-clamp-2 text-label text-foreground [overflow-wrap:anywhere]"><bdi>{one.title ?? t('cloud.taskStarts.cameIn.untitled')}</bdi></p>
              <p className="text-label-sm text-secondary [overflow-wrap:anywhere]">
                <bdi>{one.reason && one.answer !== 'failed' ? one.reason : saidWords(one, t)}</bdi>
                {one.at && <> · {formatRelative(one.at)}</>}
              </p>
              {one.result.length > 0 && (
                <p className="flex min-w-0 flex-wrap gap-x-2 gap-y-1 text-label-sm text-secondary">
                  <span>{t('cloud.taskStarts.check.tried.gives')}</span>
                  {one.result.map(({ name, value }) => (
                    <span key={name} className="min-w-0 [overflow-wrap:anywhere]"><code className="font-mono text-mono-ui text-accent">{`{{check.${name}}}`}</code> <bdi>{value}</bdi></span>
                  ))}
                </p>
              )}
            </div>
            <StateChip tone={tone}>{t(key)}</StateChip>
          </li>
        )
      })}
    </ul>
  )
}
