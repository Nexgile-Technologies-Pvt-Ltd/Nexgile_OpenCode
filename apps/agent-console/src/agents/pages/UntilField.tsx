/** Until when a pause holds: until somebody takes it away, or until a day and a time. Its code comes when a dialog with it opens. */
import { useEffect, useRef, useState } from 'react'
import type { TextKey } from '../../i18n/index.ts'
import { useNow, useTexts } from '../../state/console.tsx'
import { Field } from '../../ui/PageField.tsx'
import { wallOf } from '../../ui/time.ts'
import { readUntil, type Until } from '../until.ts'
import type { End } from './PauseEnd.tsx'

export interface UntilFieldProps {
  /** What holds now, or null for no end. */
  first: string | null
  timeZone: string
  /** Somebody has pressed the button: what is wrong is said from now on, and the field with it gets the focus. */
  tried: number
  onChange(end: End): void
}

export function UntilField({ first, timeZone, tried, onChange }: UntilFieldProps) {
  const { t } = useTexts()
  const now = useNow()
  const box = useRef<HTMLDivElement>(null)
  const [draft, setDraft] = useState<Until>({ isSet: first !== null, wall: first === null ? '' : wallOf(Date.parse(first), timeZone) })
  const read = readUntil(draft, now, timeZone)
  const wrong: TextKey | null = 'wrong' in read ? read.wrong : null
  const until = 'until' in read ? read.until : null
  useEffect(() => onChange({ until, isWrong: wrong !== null }), [until, wrong])
  useEffect(() => {
    if (tried > 0 && wrong !== null) box.current?.querySelector<HTMLElement>('[data-field=untilAt] input')?.focus()
  }, [tried])
  return (
    <div ref={box} className="grid gap-3 sm:grid-cols-2">
      <Field field="until" label={t('agents.stop.until')} error={null}>
        {(shared) => (
          <select {...shared} value={draft.isSet ? 'at' : 'open'} onChange={(event) => setDraft({ ...draft, isSet: event.target.value === 'at' })}>
            <option value="open">{t('agents.stop.until.open')}</option>
            <option value="at">{t('agents.stop.until.at')}</option>
          </select>
        )}
      </Field>
      {draft.isSet && (
        <Field field="untilAt" label={t('agents.stop.until.time')} hint={t('agents.stop.until.zone', { zone: timeZone })} error={tried > 0 && wrong ? t(wrong) : null}>
          {(shared) => <input {...shared} type="datetime-local" value={draft.wall} onChange={(event) => setDraft({ ...draft, wall: event.target.value })} />}
        </Field>
      )}
    </div>
  )
}
