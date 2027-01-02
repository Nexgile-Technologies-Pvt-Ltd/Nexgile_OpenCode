/** The field "When" beside a yes: as soon as it is said, tomorrow morning, or at a day and a time that the person names. */
import { useEffect, useRef } from 'react'
import type { TextKey } from '../../i18n/index.ts'
import type { Times } from '../../runs/times.ts'
import { useNow, useTexts } from '../../state/console.tsx'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { Field } from '../../ui/PageField.tsx'
import { wallOf } from '../../ui/time.ts'
import { MOVED_THEN } from '../far-above.ts'
import { readWhen, tomorrowAt, type When } from '../when.ts'
import type { Approval } from '../words.ts'
import type { MovedThenProps } from './MovedThen.tsx'

export interface WhenFieldProps {
  when: When
  onChange(when: When): void
  /** It goes out before `latest`, and some of its words can be right only until a day before that. */
  view: Pick<Approval, 'moving' | 'inputFields'> & { latest: string }
  times: Times
  /** What is wrong with the time. The field gets the focus with it. */
  wrong: TextKey | null
  /** Somebody has said yes already for a later time, so "at once" is a change too. */
  isMoved?: boolean
}

export function WhenField({ when, onChange, view, times, wrong, isMoved = false }: WhenFieldProps) {
  const { t } = useTexts()
  const { latest } = view
  const now = useNow()
  const box = useRef<HTMLDivElement>(null)
  const zone = times.timeZone
  const tomorrow = tomorrowAt(now, zone, latest)
  const read = readWhen(when, view, now, zone)
  const goesAt = 'goesAt' in read ? read.goesAt : null
  useEffect(() => {
    if (wrong) box.current?.querySelector<HTMLElement>('[aria-invalid=true]')?.focus()
  }, [wrong])
  return (
    <div ref={box} className="grid max-w-xl gap-3 sm:grid-cols-2">
      <Field field="when" label={t('inbox.when')} error={wrong && when.how !== 'at' ? t(wrong) : null}>
        {(shared) => (
          <select {...shared} value={when.how} onChange={(event) => onChange({ ...when, how: event.target.value as When['how'] })}>
            <option value="now">{t(isMoved ? 'inbox.when.now' : 'inbox.when.atOnce')}</option>
            {(tomorrow !== null || when.how === 'tomorrow') && <option value="tomorrow">{tomorrow === null ? '' : t('inbox.when.tomorrow', { at: times.moment(new Date(tomorrow).toISOString()) })}</option>}
            <option value="at">{t('inbox.when.at')}</option>
          </select>
        )}
      </Field>
      {when.how === 'at' && (
        <Field field="goesAt" label={t('inbox.when.time')} hint={t('inbox.when.time.more', { zone, latest: times.moment(latest) })} error={wrong ? t(wrong) : null}>
          {(shared) => <input {...shared} type="datetime-local" min={wallOf(now, zone)} max={wallOf(Date.parse(latest), zone)} value={when.wall} onChange={(event) => onChange({ ...when, wall: event.target.value })} />}
        </Field>
      )}
      <div role="status" className="text-label sm:col-span-2">
        {view.moving !== null && goesAt !== null && <OpenPage<MovedThenProps> page={MOVED_THEN} isQuiet view={view} goesAt={goesAt} times={times} />}
      </div>
    </div>
  )
}
