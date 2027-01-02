/** The page Watched numbers of the company map, `/o/:orgSlug/map/watched` (USE-6): every number that this person watches, with its last value and what came of each look. Nobody else sees them. */
import { useRef, useState } from 'react'
import { memberAllows, NUMBER_WATCH_LIMITS, type NumberWatch } from '@nexgile/platform-client'
import { NotRead } from '../../cloud/data/parts'
import { GUIDE_LINK, LINK } from '../../cloud/looks'
import { useAnswer } from '../../cloud/use-answer'
import { formatNumber } from '../../format'
import { Notice } from '../../pages/page-parts'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { codeOf } from '../../shell/errors'
import { FeatureDisabledPage } from '../../shell/FlagGate'
import { LoadingRows } from '../../shell/LoadingState'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ShellLink } from '../../shell/ShellLink'
import { CARD, SECTION_TITLE } from '../../studio/layout'
import { useMapText } from '../../studio/ontology/map-text'
import { numbersPath } from '../paths'
import type { MapTabProps } from '../tabs'
import { useFocusAfter } from './use-focus-after'
import { MOVING_MS, QUIET_MS } from './WatchCard'
import { WatchRow } from './WatchRow'
import { byNumber, watchProblem } from './words'

/** The list ends here: a person has 50 watches at most. */
const PAGES = 5

export default function WatchedPage({ rest }: MapTabProps) {
  const t = useMapText()
  const org = useCurrentOrg()
  const { orgId, slug, personal } = org
  const mayAsk = memberAllows(org, 'data.ask')
  const heading = useRef<HTMLHeadingElement>(null)
  const toHeading = useFocusAfter(heading)
  const [isLost, setLost] = useState(false)
  const [fresh, setFresh] = useState<{ id: string; turn: number } | null>(null)
  const read = useAnswer(orgId, async (signal) => {
    const all: NumberWatch[] = []
    let after: string | undefined
    for (let page = 0; page < PAGES; page += 1) {
      const { watches, next } = await platform.call('companyMapWatched.list', { params: { orgId }, query: { ...(after && { after }) } }, { signal })
      all.push(...watches)
      if (next === null) break
      after = next
    }
    return byNumber(all)
  })
  const { value, again, reading, put } = read
  usePeriodicRefresh(() => { if (!reading) again() }, value?.some(({ last, paused }) => paused === null && last?.state === 'waiting') ? MOVING_MS : QUIET_MS)
  if (codeOf(read.error) === 'feature_disabled') return <FeatureDisabledPage flag="cloud.company_map" />
  if (rest !== '') return <div className="p-4 sm:p-6"><Notice>{t('companyMap.watched.wrongAddress')}</Notice></div>
  const change = (next: NumberWatch) => { setLost(false); if (value) put(value.map((one) => (one.id === next.id ? next : one))); setFresh((last) => ({ id: next.id, turn: (last?.turn ?? 0) + 1 })) }
  return (
    <div className="mx-auto flex w-full max-w-[56rem] min-w-0 flex-col gap-4 px-4 py-4 sm:px-6" data-watched-page={value ? value.length : 'loading'}>
      <section aria-labelledby="watched-numbers" className={CARD}>
        <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h2 ref={heading} tabIndex={-1} id="watched-numbers" className={SECTION_TITLE}>{t('companyMap.watched.page')}</h2>
          {value && value.length > 0 && <p className="text-label-sm text-secondary" data-watched-count="">{t('companyMap.watched.count', { count: value.length, number: formatNumber(value.length), max: formatNumber(NUMBER_WATCH_LIMITS.ofPerson) })}</p>}
        </div>
        <p className="text-label-sm text-secondary">{t('companyMap.watched.pageAbout')}</p>
        {value === null && (read.error === null ? <LoadingRows label={t('companyMap.loading')} /> : <NotRead error={read.error} reading={reading} onRetry={again} describe={watchProblem} />)}
        {isLost && <Notice tone="info"><p role="status" data-watch-lost="">{t('companyMap.watched.refused.gone')}</p></Notice>}
        {value?.length === 0 && !mayAsk && <p className="text-label" data-watched-none="">{t('companyMap.watched.noRight')}</p>}
        {value?.length === 0 && mayAsk && (
          <div className="flex min-w-0 flex-col items-start gap-2" data-watched-none="">
            <p className="text-label">{t('companyMap.watched.none')}</p>
            <ShellLink href={numbersPath(slug)} className={GUIDE_LINK}>{t('companyMap.watched.toNumbers')}</ShellLink>
          </div>
        )}
        {value && value.length > 0 && (
          <>
            <p role="status" className="sr-only">{fresh !== null && value.some((one) => one.id === fresh.id) ? t('companyMap.watched.saved') : ''}</p>
            <ul role="list" className="flex min-w-0 flex-col divide-y divide-border border-y border-border">
              {value.map((watch) => (
                <WatchRow
                  key={watch.id} place={{ orgId, slug, client: platform, isPersonal: personal }} watch={watch} isNamed turn={fresh?.id === watch.id ? fresh.turn : 0} onChanged={change} onOld={(isGone) => { setLost(isGone); again() }}
                  onGone={() => { put(value.filter((one) => one.id !== watch.id)); toHeading() }}
                />
              ))}
            </ul>
            <p><ShellLink href={numbersPath(slug)} className={LINK}>{t('companyMap.watched.toNumbers')}</ShellLink></p>
          </>
        )}
      </section>
    </div>
  )
}
