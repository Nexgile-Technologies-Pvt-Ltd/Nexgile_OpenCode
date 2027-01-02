/** Said before somebody writes a message or fills a form: something holds the work that they ask for (docs/agents/stops.md#who-hears-of-it-before). */
import type { Answer } from '../api/client.ts'
import { useTimes } from '../runs/pages/useTimes.ts'
import { useTexts } from '../state/console.tsx'
import { Notice } from '../ui/Notice.tsx'

export type StoppedNow = Answer<'starts.form'>['stopped']

export function ForNow({ stopped, of }: { stopped: StoppedNow; of: 'chat' | 'starts.form' }) {
  const { t } = useTexts()
  const until = stopped?.until ?? null
  const { moment } = useTimes(until ?? undefined, until ?? undefined)
  if (stopped === null) return null
  if (stopped.form === 'end') return <Notice kind="bad">{t(`${of}.stopped.end`)}</Notice>
  return <Notice>{until === null ? t(`${of}.stopped`) : t(`${of}.stopped.until`, { until: moment(until) })}</Notice>
}
