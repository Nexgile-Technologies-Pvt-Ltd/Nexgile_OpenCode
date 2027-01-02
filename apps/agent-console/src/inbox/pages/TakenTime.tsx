import { useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { spanAsWrittenIn } from '../../ui/time.ts'
import type { Approval } from '../words.ts'

/** Two customers must not get the same appointment: whoever decides reads who is busy then, and when all of them are free (docs/agents/appointments.md). */
export function TakenTime({ appointment: { from, until, isSeries, timeZone, taken, more, isPast, free }, readersZone }: { appointment: NonNullable<Approval['appointment']>; readersZone: string }) {
  const { t, language } = useTexts()
  const when = (one: { from: string; until: string }): string => spanAsWrittenIn(language, one.from, one.until)
  return (
    <Notice title={t(taken.length > 0 ? 'inbox.far.time' : 'inbox.far.time.past')}>
      <p className="break-words">
        {t('inbox.far.time.when', { when: when({ from, until }) })}
        {timeZone !== readersZone && ` ${t('inbox.far.time.zone', { zone: visible(timeZone) })}`}
        {isSeries && ` ${t('inbox.far.time.series')}`}
        {isPast && taken.length > 0 && ` ${t('inbox.far.time.over')}`}
      </p>
      {taken.length > 0 && (
        <>
          <p className="mt-1">{t('inbox.far.time.busy')}</p>
          <ul className="my-1 list-disc ps-5">
            {taken.map((one, at) => (
              <li key={at} className="break-words">
                <bdi className="font-medium">{one.of === null ? t('inbox.far.time.this') : visible(one.of)}</bdi>: {when(one)}{one.isOurs && ` (${t('inbox.far.time.ours')})`}
              </li>
            ))}
            {more > 0 && <li>{t('inbox.far.time.more', { count: more })}</li>}
          </ul>
        </>
      )}
      {free.length > 0 && (
        <>
          <p className="mt-1">{t('inbox.far.time.free')}</p>
          <ul className="my-1 list-disc ps-5">{free.map((one) => <li key={one.from}>{when(one)}</li>)}</ul>
        </>
      )}
      {taken.length > 0 && <p>{t('inbox.far.time.look')}</p>}
      {taken.some(({ kind, isOurs }) => kind === 'calendar' && !isOurs) && <p className="mt-1">{t('inbox.far.time.many')}</p>}
    </Notice>
  )
}
