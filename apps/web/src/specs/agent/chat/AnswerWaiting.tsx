/**
 * What a chat shows until the first words of an answer come. An answer that reads many files takes minutes: the time it
 * has taken so far shows after a few seconds, so that a long wait does not look like a stuck page.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { serverNow } from '../../../server-clock'
import { durationWords, elapsedSeconds } from '../model'

/** Below this many seconds the time is not worth showing. */
export const WAITING_TIME_AFTER_S = 5
const TICK_MS = 1000

export function AnswerWaiting({ since, now: fixed }: { since: string; /** Tests give their own. */ now?: number }) {
  const { t } = useTranslation()
  const [clock, setClock] = useState(serverNow)
  useEffect(() => {
    const timer = setInterval(() => setClock(serverNow()), TICK_MS)
    return () => clearInterval(timer)
  }, [])
  const seconds = elapsedSeconds({ createdAt: since, startedAt: null, finishedAt: null }, fixed ?? clock)
  return (
    <p className="flex flex-wrap gap-x-2 text-label-sm text-foreground/65" data-answer-waiting="">
      <span>{t('specs.agent.chat.thinking')}</span>
      {seconds >= WAITING_TIME_AFTER_S && <span className="tabular-nums">{durationWords(seconds, t)}</span>}
    </p>
  )
}
