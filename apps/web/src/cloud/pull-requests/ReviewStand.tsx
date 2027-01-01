/**
 * How the automatic review stands, where the page says what to look at, and the button that has the pull request read once more (#2296): without it a page with no
 * finding looked the same whether nothing was found, nothing was read yet, or a limit left it out.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { RefreshCw } from 'lucide-react'
import { requestHostName } from '@nexgile/shared/threads/pull-requests'
import { isReviewing } from '../review/review-store'
import { keyAt, standKey, type ReviewProblem } from '../review/review-words'
import { LINK } from '../looks'
import type { Found } from './findings'

export const hasReview = ({ answer }: Pick<Found, 'answer'>): boolean => answer !== null && (answer.isOn || answer.review !== null)

export function ReviewStand({ found: { answer, open, url, again } }: { found: Pick<Found, 'answer' | 'open' | 'url' | 'again'> }) {
  const { t } = useTranslation()
  const [isAsking, setAsking] = useState(false)
  const [refused, setRefused] = useState<ReviewProblem | null>(null)
  if (!answer) return null
  const { review } = answer
  const stand = standKey(review)
  const ask = async () => {
    if (isAsking || !again) return
    setAsking(true)
    setRefused(null)
    const problem = await again()
    setRefused(problem?.silent ? null : problem)
    setAsking(false)
  }
  return (
    <div className="flex min-w-0 flex-col items-start gap-1 text-label-sm text-secondary" data-review-stands={review?.status ?? 'none'}>
      <p role="status" className="wrap-anywhere empty:hidden">{stand ? t(keyAt(url, stand), { host: requestHostName(url) }) : open.length === 0 ? t('cloud.review.nothing') : null}</p>
      {review?.status === 'completed' && review.counts && <p className="wrap-anywhere">{t('cloud.review.read', { count: review.counts.files, read: review.counts.filesRead, commit: review.headSha.slice(0, 7) })}</p>}
      {again && answer.isOn && !isReviewing(answer) && (
        <button type="button" className={`${LINK} inline-flex min-h-8 items-center gap-1.5 disabled:opacity-50 max-sm:min-h-11`} disabled={isAsking} aria-busy={isAsking || undefined} onClick={() => void ask()} data-review-again="">
          <RefreshCw aria-hidden="true" className="size-4 shrink-0" />{t(review ? 'cloud.review.again' : 'cloud.review.now.button')}
        </button>
      )}
      {refused && <p role="alert" className="wrap-anywhere text-destructive">{t(keyAt(url, refused.key), refused.values)}</p>}
    </div>
  )
}
