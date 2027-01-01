/** The features that nothing places yet (DGN-4), under the map and over the list: a press looks at one, a mouse carries it to its part. */
import { type PointerEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { MapFeature } from '@nexgile/platform-client'
import { apart } from '../../shell/display'
import { useKeptOpen } from '../../shell/kept-place'
import { openWords } from './map-feature-words'
import { hasOpen } from './map-features'

/** So many before the rest is folded. */
const SHOWN = 6

export function FeatureTray({ features, look, onLook, onGrab }: { features: readonly MapFeature[]; look: string | null; onLook(feature: string, from: Element): void; onGrab: ((event: PointerEvent<Element>, feature: MapFeature) => void) | null }) {
  const { t } = useTranslation()
  const [isAll, setAll] = useKeptOpen('map-features')
  if (features.length === 0) return null
  const shown = isAll || features.length <= SHOWN + 1 ? features : features.slice(0, SHOWN)
  return (
    <section className="map-tray" aria-label={t('specs.designMap.features.tray', { count: features.length })} data-map-tray={features.length} data-print-hide="">
      <p>{t('specs.designMap.features.tray', { count: features.length })} {onGrab && <span className="map-tray-hint">{t('specs.designMap.features.trayHint')}</span>}</p>
      <ul data-all={isAll ? '' : undefined} data-keeps-place={isAll ? 'map-features' : undefined}>
        {shown.map((f) => (
          <li key={f.id}>
            <button type="button" className="map-feature-chip" aria-pressed={look === f.id} title={`${apart(f.title)}: ${openWords(t, f)}`} onClick={(event) => onLook(f.id, event.currentTarget)} onPointerDown={(event) => { if (event.button === 0 && event.pointerType !== 'touch') onGrab?.(event, f) }} data-open={hasOpen(f) ? '' : undefined} data-map-tray-feature={f.id}>
              <bdi>{f.title}</bdi>
            </button>
          </li>
        ))}
        {features.length > SHOWN + 1 && <li><button type="button" className="map-feature-chip" data-more="" aria-expanded={isAll} onClick={() => setAll(!isAll)} data-map-tray-more="">{isAll ? t('specs.designMap.tree.fewer') : t('specs.designMap.tree.all', { count: features.length })}</button></li>}
      </ul>
    </section>
  )
}
