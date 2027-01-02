/** AUT-2: what the last event of a kind would have done, as `tasks.triggers.try` says it. Nothing was started. */
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, X } from 'lucide-react'
import type { TaskTriggerTried, TriggerSystem } from '@nexgile/platform-client'
import { formatRelative } from '../../../format'
import { StateChip } from '../parts'
import { checkWords } from './trigger-words'
import { useDrawnEachMinute } from '../../../shell/use-now'

/** `system`: the host or the tool that it was asked of, whose words these are. */
export function Tried({ type, tried, system = null }: { type: string; tried: TaskTriggerTried; system?: TriggerSystem | null }) {
  useDrawnEachMinute()
  const { t } = useTranslation()
  const box = useRef<HTMLDivElement>(null)
  // it stands below the fields, and the button that asked for it below the fold
  useEffect(() => {
    box.current?.scrollIntoView({ block: 'nearest' })
  }, [tried])
  // two rows may ask for the same field
  const line = (check: TaskTriggerTried['matched'][number], isMet: boolean, i: number) => (
    <li key={`${isMet ? 'yes' : 'no'}-${i}`} className="flex min-w-0 items-start gap-2 text-label" data-trigger-tried={isMet ? 'matched' : 'missed'}>
      {isMet ? <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-success" /> : <X aria-hidden className="mt-0.5 size-4 shrink-0 text-destructive" />}
      <span className="min-w-0 [overflow-wrap:anywhere]">
        <span className="sr-only">{t(isMet ? 'cloud.taskStarts.triggers.tried.matches' : 'cloud.taskStarts.triggers.tried.misses')} </span>
        <bdi>{checkWords(type, check, isMet, t, system)}</bdi>
      </span>
    </li>
  )
  return (
    <div ref={box} className="flex min-w-0 scroll-my-4 flex-col gap-2 rounded-md bg-fill-hover p-3" data-trigger-tried-starts={tried.starts ? 'yes' : 'no'}>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <StateChip tone={tried.starts ? 'success' : 'default'}>{t(tried.starts ? 'cloud.taskStarts.triggers.tried.starts' : 'cloud.taskStarts.triggers.tried.not')}</StateChip>
        <span className="text-label-sm text-secondary">{tried.from === 'example' || !tried.at ? t('cloud.taskStarts.triggers.tried.example') : t('cloud.taskStarts.triggers.tried.event', { when: formatRelative(tried.at) })}</span>
      </div>
      <p className="text-label text-foreground [overflow-wrap:anywhere]"><bdi>{tried.title}</bdi></p>
      {tried.matched.length + tried.missed.length > 0 ? (
        <ul className="flex min-w-0 flex-col gap-1">{[...tried.missed.map((check, i) => line(check, false, i)), ...tried.matched.map((check, i) => line(check, true, i))]}</ul>
      ) : (
        // one that is made up is made to fit, whatever the filters are
        tried.from === 'event' && <p className="text-label-sm text-secondary">{t('cloud.taskStarts.triggers.tried.noFilter')}</p>
      )}
      <details className="min-w-0">
        <summary className="cursor-pointer text-label-sm text-accent">{t('cloud.taskStarts.triggers.tried.gets')}</summary>
        <dl className="mt-1.5 grid min-w-0 gap-x-3 gap-y-1 text-label-sm sm:grid-cols-[auto_minmax(0,1fr)]">
          {tried.fields.map((field) => (
            <div key={field.name} className="contents">
              <dt><code className="font-mono text-mono-ui text-accent [overflow-wrap:anywhere]">{`{{event.${field.name}}}`}</code></dt>
              <dd className="line-clamp-4 min-w-0 whitespace-pre-wrap text-foreground [overflow-wrap:anywhere] max-sm:mb-1"><bdi>{field.value}</bdi></dd>
            </div>
          ))}
        </dl>
      </details>
      <p className="text-label-sm text-secondary">{t('cloud.taskStarts.triggers.tried.nothingStarted')}</p>
    </div>
  )
}
