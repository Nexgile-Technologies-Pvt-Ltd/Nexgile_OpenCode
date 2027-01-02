/** Said before somebody writes a message or fills a form: something holds the work that they ask for (docs/agents/stops.md#who-hears-of-it-before). */
import type { Answer } from '../api/client.ts'
import type { TextKey } from '../i18n/index.ts'
import { useTimes } from '../runs/pages/useTimes.ts'
import { useTexts } from '../state/console.tsx'
import { Notice } from '../ui/Notice.tsx'

export type StoppedNow = Answer<'starts.form'>['stopped']
/** Written out at each place, since a page brings along the texts that it names (`i18n/late.ts`). `waits`: nobody has said until when. `ends`: it does not go on by itself. */
export type StoppedWords = Readonly<Record<'waits' | 'until' | 'ends', TextKey>>

export function ForNow({ stopped, words }: { stopped: StoppedNow; words: StoppedWords }) {
  const { t } = useTexts()
  const until = stopped?.until ?? null
  const { moment } = useTimes(until ?? undefined, until ?? undefined)
  if (stopped === null) return null
  if (stopped.form === 'end') return <Notice kind="bad">{t(words.ends)}</Notice>
  return <Notice>{until === null ? t(words.waits) : t(words.until, { until: moment(until) })}</Notice>
}
