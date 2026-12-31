/** What a schedule does, for whoever does not change it. */
import type { ReactNode } from 'react'
import { useTexts } from '../../state/console.tsx'
import type { OneSchedule } from '../form.ts'
import { triesWords } from '../tries.ts'
import { catchUpWords } from '../words.ts'
import { ofWorkflow, Times } from './ScheduleList.tsx'

export function ScheduleFacts({ one: { schedule }, isAdministrator }: { one: OneSchedule; isAdministrator: boolean }) {
  const texts = useTexts()
  const { t, language } = texts
  const days = schedule.leaveOut?.days ?? []
  const tried = triesWords(texts, schedule.tryAgain, schedule.safeAgain)
  const day = new Intl.DateTimeFormat(language === 'en' ? 'en-GB' : 'de-DE', { dateStyle: 'medium', timeZone: 'UTC' })
  const facts: ReadonlyArray<readonly [string, ReactNode]> = [
    [t('schedules.facts.does'), ofWorkflow(schedule)],
    [t('schedules.form.when'), <Times key="when" schedule={schedule} />],
    [t('schedules.facts.zone'), schedule.timeZone],
    ...(days.length > 0 ? [[t('schedules.form.ownDays'), days.map((one) => day.format(Date.parse(one))).join(', ')] as const] : []),
    [t('schedules.facts.catchUp'), catchUpWords({ t }, schedule.catchUp)],
    [t('schedules.facts.running'), t(`schedules.running.${schedule.whileRunning}`)],
    ...(tried === null ? [] : [[t('schedules.facts.tries'), tried] as const]),
  ]
  return (
    <div className="space-y-4">
      <dl className="grid gap-x-4 gap-y-2 text-label sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)]">
        {facts.map(([name, value]) => (
          <div key={name} className="contents">
            <dt className="text-secondary">{name}</dt>
            <dd className="wrap-anywhere max-sm:mb-1">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-label text-secondary">{t(isAdministrator ? 'schedules.facts.locked' : 'schedules.facts.who')}</p>
    </div>
  )
}
