/** Whether the traces that go to a collector hold the values of the cases (docs/agents/telemetry.md). An administrator lets them for a time, with a reason. */
import { serverNow } from '@nexgile/ui/server-clock'
import { useState, type FormEvent } from 'react'
import { ApiError } from '../api/client.ts'
import type { TextKey } from '../i18n/index.ts'
import { useAnswer, useConsole, useTexts } from '../state/console.tsx'
import { failureOf, isHeard, Lost } from '../state/lost.ts'
import { Button } from '../ui/Button.tsx'
import { ErrorWords } from '../ui/ErrorNotice.tsx'
import { FIELD } from '../ui/field.ts'
import { NoAnswer } from '../ui/NoAnswer.tsx'
import { Notice } from '../ui/Notice.tsx'
import { momentIn } from '../ui/time.ts'
import { Said } from '../ui/Voice.tsx'
import type { AreaOfMe } from './index.ts'

const HOUR_MS = 3_600_000
const TIMES = [[1, 'traces.hour'], [24, 'traces.day'], [168, 'traces.week']] as const satisfies ReadonlyArray<readonly [number, TextKey]>

export function TraceContent({ area }: { area: AreaOfMe }) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const params = { area: area.id }
  const { data, at, refresh } = useAnswer('telemetry.content', { params })
  const [state, setState] = useState<'asked' | 'sends' | Lost | ApiError>('asked')
  /** What was sent last: that they hold the values, or that they do not. */
  const [wants, setWants] = useState(false)
  // Without a collector there are no traces to say something about
  if (!data?.tracesGoOut) return null
  const change = async (wanted: boolean, send: () => Promise<unknown>): Promise<void> => {
    setWants(wanted)
    setState('sends')
    try {
      await send()
      setState('asked')
    } catch (error) {
      setState(failureOf(error))
    }
    await refresh()
  }
  const show = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const until = new Date(serverNow() + Number(form.get('hours')) * HOUR_MS).toISOString()
    void change(true, () => client('telemetry.show_content', { params, body: { until, reason: String(form.get('reason')) } }))
  }
  const mayChange = area.roles.includes('administrator')
  const wasDone = state instanceof Lost && isHeard(at, state.since) && (data.until !== null) === wants
  return (
    <section aria-labelledby="traces" className="mt-8 max-w-3xl">
      <h2 id="traces" className="mb-2 text-label-lg font-semibold">
        {t('traces.title')}
      </h2>
      <Said>{data.until === null ? <p className="max-w-prose">{t('traces.off')}</p> : <Notice title={t('traces.on', { until: momentIn(language, Date.parse(data.until)) })}>{t('traces.on.more')}</Notice>}</Said>
      {mayChange && data.until !== null && (
        <Button className="mt-3" disabled={state === 'sends'} onClick={() => void change(false, () => client('telemetry.hide_content', { params }))}>
          {t('traces.hide')}
        </Button>
      )}
      {mayChange && data.until === null && (
        <form onSubmit={show} className="mt-3 flex flex-wrap items-end gap-3">
          <label className="min-w-0 flex-1 basis-64 text-label">
            <span className="mb-1 block text-secondary">{t('traces.reason')}</span>
            <input name="reason" required pattern=".*\S.*" maxLength={2000} className={FIELD} />
          </label>
          <label className="basis-40 text-label">
            <span className="mb-1 block text-secondary">{t('traces.howLong')}</span>
            <select name="hours" className={FIELD}>
              {TIMES.map(([hours, name]) => (
                <option key={hours} value={hours}>
                  {t(name)}
                </option>
              ))}
            </select>
          </label>
          <Button type="submit" disabled={state === 'sends'}>
            {t('traces.show')}
          </Button>
          <p className="basis-full text-label text-secondary">{t('traces.show.more')}</p>
        </form>
      )}
      <div role="alert" className="mt-3 empty:hidden">
        {state instanceof Lost && !wasDone && <NoAnswer text="traces.unsure" at={at} lost={state} />}
        {state instanceof ApiError && <ErrorWords error={state} />}
      </div>
    </section>
  )
}
