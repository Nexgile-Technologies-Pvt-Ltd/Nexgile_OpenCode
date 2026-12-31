/**
 * When a scheduled task runs by itself: again and again, once, or (AUT-2) only when something starts it. The last one is there where the
 * platform can start a task, and for a task that has no times already.
 */
import { useTranslation } from 'react-i18next'
import { useTaskStarts } from '@/host'
import { cn } from '@/lib/utils'

export type ScheduleTimes = 'repeat' | 'once' | 'none'

/** Two or more choices beside each other, one of them picked. */
export function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: ReadonlyArray<{ value: T; label: string }>; onChange: (value: T) => void }) {
  return (
    <div>
      <div className="mb-1.5 text-label font-medium text-foreground">{label}</div>
      <div className="flex min-h-control w-fit max-w-full flex-wrap items-center gap-0.5 rounded-md bg-fill-hover p-0.5" role="radiogroup" aria-label={label}>
        {options.map(option => (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={value === option.value}
            onClick={() => onChange(option.value)}
            className={cn(
              'inline-flex min-h-control-sm items-center rounded-sm px-2.5 text-label-sm font-medium',
              value === option.value ? 'bg-floating text-foreground shadow-elev-1' : 'text-secondary hover:text-foreground',
            )}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  )
}

export function ScheduleTimesChoice({ value, onChange }: { value: ScheduleTimes; onChange: (value: ScheduleTimes) => void }) {
  const { t } = useTranslation()
  const canBeStarted = useTaskStarts() !== null
  return (
    <div>
      <Choice
        label={t('projectSchedules.scheduleLabel')}
        value={value}
        options={[
          { value: 'repeat', label: t('projectSchedules.repeats') },
          { value: 'once', label: t('projectSchedules.once') },
          ...(canBeStarted || value === 'none' ? [{ value: 'none' as const, label: t('projectSchedules.noTimes') }] : []),
        ]}
        onChange={onChange}
      />
      {value === 'none' && <div className="mt-1.5 text-label-sm text-secondary" data-testid="schedule-no-times">{t('projectSchedules.noTimesHint')}</div>}
    </div>
  )
}
