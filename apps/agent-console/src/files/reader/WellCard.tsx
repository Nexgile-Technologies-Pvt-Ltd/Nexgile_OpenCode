/** Beside the page of a file: how well its reader reads made-up pages, and what a day may cost. All about it stands on a page of its own. */
import { areaPath } from '../../state/address.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { CARD } from '../../ui/card.ts'
import { dollarsIn } from '../../ui/dollars.ts'
import { Link } from '../../ui/Link.tsx'
import { momentIn } from '../../ui/time.ts'
import type { ReadingView } from '../FoundPart.tsx'
import { ScoreRows } from './ScoreRows.tsx'

export function WellCard({ area, reading: { measured, usdOfDay } }: { area: string; reading: ReadingView }) {
  const { t, language } = useTexts()
  const { address } = useConsole()
  const more = areaPath(area, 'page-reading')
  return (
    <section aria-labelledby="well" data-well className={`${CARD} space-y-3`}>
      <h3 id="well" className="text-label-lg font-semibold">
        {t('reads.well')}
      </h3>
      {measured ? (
        <div>
          <p className="text-label text-secondary">{t('reads.well.of', { count: measured.pages, at: momentIn(language, Date.parse(measured.at)) })}</p>
          <ScoreRows score={measured.score} label={t('reads.well')} isShort />
        </div>
      ) : (
        <p className="text-label">{t('reads.well.none')}</p>
      )}
      {usdOfDay !== null && (
        <p className="text-label">
          <span className="block text-secondary">{t('reads.most')}</span>
          {t('reads.most.day', { day: dollarsIn(language, usdOfDay) })}
        </p>
      )}
      {address.leadsTo(more) !== null && (
        <p className="text-label">
          <Link to={more} className="inline-flex min-h-6 items-center underline underline-offset-2 pointer-coarse:min-h-11">
            {t('reads.title')}
          </Link>
        </p>
      )}
    </section>
  )
}
