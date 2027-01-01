/** Below what agents remember: what the nightly look has found, by what it is, each one press away from the page where somebody repairs it. */
import { serverNow } from '@nexgile/ui/server-clock'
import { useId } from 'react'
import type { TextKey } from '../../i18n/index.ts'
import { type AreaOfMe, maySee } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { LinkButton } from '../../ui/Link.tsx'
import { KnownPart } from '../../ui/Page.tsx'
import { FINDINGS, openIn, type What } from '../findings.ts'
import { lookText, notReadText } from '../health.ts'
import { CARD } from './AroundMemory.tsx'

/** What somebody does about it. */
const DEEDS: Record<What, TextKey> = { same: 'memoryRepair.join', against: 'memoryRepair.chooseOne', old: 'memoryRepair.delete', no_source: 'memoryRepair.look.at', left: 'memoryRepair.look.at' }

export function RepairCard({ area }: { area: AreaOfMe }) {
  const texts = useTexts()
  const { t, language } = texts
  const id = useId()
  const known = useAnswer('memory.health', { params: { area: area.id } })
  const { data } = known
  const notRead = data && notReadText(texts, data, serverNow())
  const mayRepair = maySee({ needs: 'memory.repair' }, area.roles)
  return (
    <section aria-labelledby={id} className={CARD}>
      <h2 id={id} className="text-label-lg font-semibold">
        {t('memoryRepair.title')}
      </h2>
      <KnownPart known={known} isSecond>
        {data && (
          <>
            {openIn(data) === 0 ? (
              <p className="mt-1 text-label text-secondary">{t('memoryRepair.none')}</p>
            ) : (
              <ul className="mt-1 divide-y divide-subtle">
                {FINDINGS.filter((what) => data.open[what] > 0).map((what) => (
                  <li key={what} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-label">
                    <span id={`${id}-${what}`} className="min-w-0 flex-1 basis-32">
                      {t(`memoryRepair.${what}`)}
                    </span>
                    <span className="tabular-nums">{data.open[what].toLocaleString(language)}</span>
                    <LinkButton to={`${areaPath(area.id, 'memory', 'repair')}?what=${what}`} aria-describedby={`${id}-${what}`}>
                      {t(mayRepair ? DEEDS[what] : 'memoryRepair.look.at')}
                    </LinkButton>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-2 text-label text-secondary">{lookText(texts, data, serverNow())}</p>
            {notRead && <p className="mt-2 text-label text-secondary">{notRead}</p>}
          </>
        )}
      </KnownPart>
    </section>
  )
}
