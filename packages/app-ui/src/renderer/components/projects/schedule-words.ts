/** A schedule in the reader's words, for the list of a project's tasks and for a card that suggests one. */
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import type { ScheduleDescription } from './schedule-view'

type TFn = ReturnType<typeof useTranslation>['t']

/** The schedule in words, e.g. "Every weekday at 09:00". */
export function scheduleInWords(desc: ScheduleDescription, t: TFn, formatDateTime: (ms: number) => string): string {
  switch (desc.kind) {
    case 'everyMinute': return t('projectSchedules.when.everyMinute')
    case 'everyMinutes': return t('projectSchedules.when.everyMinutes', { minutes: desc.minutes })
    case 'hourly': return t('projectSchedules.when.hourly', { minute: String(desc.minute).padStart(2, '0') })
    case 'daily': return t('projectSchedules.when.daily', { time: desc.time })
    case 'weekdays': return t('projectSchedules.when.weekdays', { time: desc.time })
    case 'weekly': return t('projectSchedules.when.weekly', {
      days: desc.days.map(d => t(`projectSchedules.day.${d}`)).join(', '),
      time: desc.time,
    })
    case 'monthly': return t('projectSchedules.when.monthly', { day: desc.day, time: desc.time })
    case 'once': return t('projectSchedules.when.once', { when: formatDateTime(desc.at) })
    case 'none': return t('projectSchedules.when.none')
    case 'custom': return t('projectSchedules.when.custom', { cron: desc.cron })
  }
}

/** A moment in the reader's time. */
export function useDateTimeFormat() {
  const { i18n } = useTranslation()
  return React.useMemo(() => {
    const fmt = new Intl.DateTimeFormat(i18n.resolvedLanguage, { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
    return (ms: number) => fmt.format(ms)
  }, [i18n.resolvedLanguage])
}
