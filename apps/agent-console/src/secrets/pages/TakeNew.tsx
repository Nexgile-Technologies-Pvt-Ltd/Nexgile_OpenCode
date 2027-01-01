/** The new value holds from now on: with every place that has taken it, or, with a reason, although some have not. */
import { useId, useState } from 'react'
import type { Answer } from '../../api/client.ts'
import { useConsole, useNow, useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { Field } from '../../ui/PageField.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { dayOf } from '../../ui/time.ts'
import { useSaw } from '../../ui/use-saw.ts'
import { keepWords, type OneSecret, titleOf, type Use, useWords } from '../words.ts'
import { Refused } from './Refused.tsx'

interface TakeNewProps {
  area: string
  one: OneSecret & { next: NonNullable<OneSecret['next']> }
  /** The places that have not taken it. */
  missing: readonly Use[]
  isOff: boolean
  at: number | null
  refresh(): Promise<void>
  /** No answer came, and this dialog is gone as soon as the page hears that it was done. */
  onLost(error: unknown): void
  onDone(): void
  toHeading(): HTMLElement | null
  /** Of a key for steps: what becomes of the one before. */
  about?: string
}

export function TakeNew({ area, one, missing, isOff, at, refresh, onLost, onDone, toHeading, about }: TakeNewProps) {
  const { t } = useTexts()
  const { client } = useConsole()
  const id = useId()
  const today = dayOf(useNow(60_000), one.timeZone)
  const [day, setDay] = useState('')
  const [isPast, setPast] = useState(false)
  const [done, setDone] = useState<Answer<'secrets.take'> | null>(null)
  const { next } = one
  /** The one that was tested before their eyes: another one that somebody has put there since is not taken with it. */
  const saw = useSaw(next.id)
  const newOnly = one.uses.filter(({ takesOld }) => !takesOld)
  const words = new Intl.ListFormat(useTexts().language)
  const shared = {
    confirmLook: 'main' as const,
    title: t('secrets.take.title', { name: titleOf(one) }),
    // it is here because a new value waits: then it is another one
    failed: (failure: Parameters<typeof Refused>[0]['failure']) => (failure.error?.reason === 'nothing_waits' ? <Notice kind="bad">{t('secrets.refused.waitsAlready')}</Notice> : <Refused failure={failure} />),
    refresh: () => void refresh(),
    at,
    onOpen: () => {
      saw.open()
      setDay('')
      setPast(false)
      setDone(null)
    },
    // the one that waited is gone: it was taken, or somebody has thrown it away, and then the history says so
    hasArrived: () => false,
    said: () => (done?.renewBy === 'waits' ? t('secrets.said.dayWaits') : null),
    onDone: () => {
      void refresh()
      onDone()
    },
    goesAway: toHeading,
  }
  const send = async (anyway?: string): Promise<void> => {
    try {
      setDone(await saw.send((id) => client('secrets.take', { params: { area, secret: one.name }, body: { id, ...(anyway && { anyway }), ...(day !== '' && { renewBy: day }) } })))
    } catch (error) {
      onLost(error)
      throw error
    }
  }
  const isReady = (): boolean => {
    const past = day !== '' && day <= today
    setPast(past)
    return !past
  }
  const body = (
    <>
      <p className="text-label">{about ?? (next.keepHours === 0 ? t('secrets.take.more.not') : t('secrets.take.more', { time: keepWords(t, next.keepHours) }))}</p>
      {newOnly.length > 0 && <Notice title={t('secrets.take.newOnly')}>{words.format(newOnly.map((use) => useWords(t, use)))}</Notice>}
      {one.from === 'page' && (
        <Field field="renewBy" label={t('secrets.take.day')} hint={t('secrets.take.day.hint')} error={isPast ? t('secrets.day.past') : null}>
          {(given) => <input {...given} type="date" value={day} onChange={(event) => setDay(event.target.value)} />}
        </Field>
      )}
    </>
  )
  const isUntested = missing.length > 0 && next.tested === null
  return (
    <>
      <ReasonDialog {...shared} label={t('secrets.take')} look="main" confirm={t('secrets.take')} offBecause={missing.length > 0 || isOff ? id : null} reasonLabel={null} isReady={isReady} send={() => send()}>
        {body}
      </ReasonDialog>
      <span id={id} className="text-label text-secondary empty:hidden">
        {missing.length > 0 && (isUntested ? t('secrets.take.untested') : t('secrets.take.missing', { count: missing.length }))}
      </span>
      {missing.length > 0 && !isOff && (
        <ReasonDialog {...shared} label={t('secrets.take.anyway')} confirm={t('secrets.take.anyway')} confirmLook="danger" reasonLabel={t('secrets.take.why')} isReady={isReady} send={send}>
          <Notice kind="bad" title={t('secrets.take.fails', { count: missing.length })}>
            {words.format(missing.map((use) => useWords(t, use)))}
          </Notice>
          {body}
        </ReasonDialog>
      )}
    </>
  )
}
