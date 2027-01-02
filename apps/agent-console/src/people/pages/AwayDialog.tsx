/** From when until when somebody is away: what a person says of themselves, and an administrator of somebody else, such as of somebody who is ill. Nobody is asked why. */
import { serverNow } from '@nexgile/ui/server-clock'
import { useId, useState } from 'react'
import type { Answer } from '../../api/client.ts'
import { useTexts } from '../../state/console.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { NoAnswer } from '../../ui/NoAnswer.tsx'
import { Field } from '../../ui/PageField.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { dayOf } from '../../ui/time.ts'

export type Absence = NonNullable<Answer<'people.list'>['people'][number]['absence']>
export type DaysAway = Pick<Absence, 'firstDay' | 'lastDay'>

/** The Runtime takes no later day either: whoever writes one means another year. */
const MOST_DAYS = 400

export interface AwayDialogProps {
  label: string
  /** Its whole name, where several of these buttons stand below each other. */
  named?: string
  title: string
  /** What follows from it. */
  more: string
  /** What was said before. */
  absence: Absence | null
  /** When the page heard that. */
  at: number | null
  send(days: DaysAway): Promise<unknown>
  refresh(): void
  onDone(days: DaysAway): void
}

export function AwayDialog({ label, named, title, more, absence, at, send, refresh, onDone }: AwayDialogProps) {
  const { t } = useTexts()
  const id = useId()
  const [today, setToday] = useState('')
  const [days, setDays] = useState<DaysAway>({ firstDay: '', lastDay: '' })
  const [isMissing, setMissing] = useState(false)
  const last = dayOf(serverNow() + MOST_DAYS * 24 * 3_600_000)
  const change = (next: Partial<DaysAway>): void => {
    setDays({ ...days, ...next })
    setMissing(false)
  }
  return (
    <ReasonDialog
      label={label}
      {...(named !== undefined && { named })}
      title={title}
      confirm={t('away.save')}
      confirmLook="main"
      reasonLabel={null}
      onOpen={() => {
        const now = dayOf(serverNow())
        setToday(now)
        // since when somebody has been away changes nothing any more
        setDays({ firstDay: absence && absence.firstDay > now ? absence.firstDay : now, lastDay: absence?.lastDay ?? '' })
        setMissing(false)
      }}
      isReady={() => {
        // a day that is too early or too late is said by the browser, at the field
        const lacks = days.lastDay === ''
        setMissing(lacks)
        if (lacks) document.getElementById(id)?.querySelector<HTMLInputElement>('[name="last"]')?.focus()
        return !lacks
      }}
      send={() => send(days)}
      failed={({ error, since }) => (error === null ? <NoAnswer text="away.unsure" at={at} lost={{ since }} /> : <ErrorNotice error={error} />)}
      refresh={refresh}
      at={at}
      hasArrived={() => absence?.lastDay === days.lastDay && (absence.firstDay === days.firstDay || absence.isNow)}
      said={() => null}
      onDone={() => onDone(days)}
    >
      <p className="text-label">{more}</p>
      <div id={id} className="grid gap-4 sm:grid-cols-2">
        <Field field="first" label={t('away.first')} error={null}>
          {(shared) => <input {...shared} name="first" type="date" required min={today} max={last} value={days.firstDay} onChange={(event) => change({ firstDay: event.target.value })} />}
        </Field>
        <Field field="last" label={t('away.last')} error={isMissing ? t('away.missing') : null}>
          {(shared) => <input {...shared} name="last" type="date" min={days.firstDay || today} max={last} value={days.lastDay} onChange={(event) => change({ lastDay: event.target.value })} />}
        </Field>
      </div>
    </ReasonDialog>
  )
}
