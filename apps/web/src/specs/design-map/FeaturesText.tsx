/** The features of the map in words (DGN-4), before the text of the whole system or of a part: each part with those that live on it, and those that stand nowhere. */
import { useTranslation } from 'react-i18next'
import type { DesignMap, DesignMapBox, MapFeature } from '@nexgile/platform-client'
import { ShellLink } from '../components/parts'
import { featurePath } from '../paths'
import type { At } from './AboutLists'
import { openWords } from './map-feature-words'
import { hasOpen, type MapFeatureIndex } from './map-features'
import { boxesToTick } from './PlaceFeature'

export function FeaturesText({ system, part, index, at }: { system: DesignMap; part: DesignMapBox | null; index: MapFeatureIndex; at: At }) {
  const { t } = useTranslation()
  const rows = boxesToTick(system).flatMap(({ box }) => {
    const features = index.on.get(box.id) ?? []
    return features.length > 0 && (part === null || box.id === part.id || box.parent === part.id) ? [{ box, features }] : []
  })
  const nowhere = part === null ? index.nowhere : []
  if (rows.length + nowhere.length === 0) return null
  const list = (features: readonly MapFeature[]) => (
    <ul>
      {features.toSorted((a, b) => Number(hasOpen(b)) - Number(hasOpen(a)) || a.title.localeCompare(b.title)).map((f) => (
        <li key={f.id} data-text-feature={f.id}>
          <ShellLink href={featurePath(at.orgSlug, at.projectKey, f.name)} dir="auto" className="underline underline-offset-2">{f.title}</ShellLink>{' '}
          <span className="map-row-state" data-state={hasOpen(f) ? 'differs' : undefined}>{openWords(t, f)}</span>
        </li>
      ))}
    </ul>
  )
  return (
    <section className="map-features-text" aria-labelledby="map-features-text" data-map-features-text={rows.length}>
      <h2 id="map-features-text">{t('specs.designMap.features.text')}</h2>
      <dl>
        {rows.map(({ box, features }) => <div key={box.id} data-text-part={box.id}><dt dir="auto">{box.name}</dt><dd>{list(features)}</dd></div>)}
        {nowhere.length > 0 && <div data-text-part=""><dt>{t('specs.designMap.features.nowhere')}</dt><dd>{list(nowhere)}</dd></div>}
      </dl>
    </section>
  )
}
