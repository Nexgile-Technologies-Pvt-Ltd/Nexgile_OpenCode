/**
 * `areas/<area>/page-reading`: who reads everything on the pages of an area that are pictures, what of them leaves the network, what that costs, and how
 * well it goes (docs/agents/files.md#everything-on-a-page). An administrator changes it here, tries a reader, connects a service, and measures.
 */
import { EVERY_MS, useAnswer, useTexts } from '../state/console.tsx'
import { HowWell } from '../files/reader/HowWell.tsx'
import { Readers } from '../files/reader/Readers.tsx'
import { WhoReads } from '../files/reader/WhoReads.tsx'
import { runningOf } from '../files/reader/known.ts'
import { areaPath } from '../state/address.ts'
import { AreaClock } from '../ui/AreaClock.tsx'
import { Link } from '../ui/Link.tsx'
import { Page } from '../ui/Page.tsx'
import { type ConsolePageProps, isHere, maySee } from './index.ts'

/** While somebody measures, the page shows how far it is. */
const SOON_MS = 3_000

export function PageReading({ area, me }: ConsolePageProps) {
  const { t } = useTexts()
  const known = useAnswer('page_reading.get', { params: { area: area.id } }, { every: (last) => (last && runningOf(last.tests) ? SOON_MS : EVERY_MS) })
  const now = known.data
  const back = isHere({ feature: 'files' }, area) && maySee({ needs: 'files.space' }, area.roles)
  return (
    <Page
      title={t('reads.title')}
      known={known}
      above={
        back && (
          <p className="mb-3 text-label">
            <Link to={areaPath(area.id, 'files')} className="inline-flex min-h-8 items-center gap-1 underline underline-offset-2 pointer-coarse:min-h-11">
              <span aria-hidden>←</span>
              {t('areaFiles.title')}
            </Link>
          </p>
        )
      }
    >
      <p className="-mt-2 mb-5 max-w-4xl text-secondary sm:-mt-5">{t('reads.about')}</p>
      {now && (
        <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
          <div className="min-w-0 space-y-5">
            <WhoReads area={area} me={me} known={known} now={now} />
            <Readers area={area} me={me} known={known} now={now} />
          </div>
          <HowWell area={area} me={me} known={known} now={now} />
        </div>
      )}
      <AreaClock timeZone={now?.timeZone} />
    </Page>
  )
}
