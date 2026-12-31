/** `areas/<area>/studio`: with whom in Studio this Runtime is connected, and whose signature under a release counts (FIN-6, docs/agents/connect-studio.md). Both hold in every area. What Studio gets to know of the use is said for each area. */
import { useAnswer, useTexts } from '../state/console.tsx'
import { Connection } from '../studio/pages/Connection.tsx'
import { Keys } from '../studio/pages/Keys.tsx'
import { TellsUse } from '../studio/pages/TellsUse.tsx'
import { Page } from '../ui/Page.tsx'
import type { ConsolePageProps } from './index.ts'

const EVERY_MS = 10_000

export function Studio({ area, me }: ConsolePageProps) {
  const { t } = useTexts()
  const known = useAnswer('studio.page', { params: { area: area.id } }, { every: EVERY_MS })
  const { data } = known
  return (
    <Page title={t('studio.title')} known={known}>
      <p className="-mt-2 mb-6 max-w-4xl text-secondary sm:-mt-5">{t('studio.what')}</p>
      {data && (
        <div className="grid max-w-4xl gap-8">
          {!data.mayDecide && <p className="text-label text-secondary">{t('studio.whoDecides')}</p>}
          <Connection area={area.id} page={data} known={known} />
          {data.connection && <TellsUse area={area} me={me} />}
          <Keys area={area.id} me={me.id} page={data} known={known} />
        </div>
      )}
    </Page>
  )
}
