import type { Times } from '../../runs/times.ts'
import { useTexts } from '../../state/console.tsx'
import { aheadIn } from '../../ui/time.ts'

/** `Goes out 27 Dec 2026, 10:02 (in 2 days)`: a yes for a later time. */
export function GoesOut({ at, times, now }: { at: string; times: Times; now: number }) {
  const { t, language } = useTexts()
  return <time dateTime={at}>{t('inbox.when.goesOut', { at: times.moment(at), ahead: aheadIn(language, Date.parse(at) - now) })}</time>
}
