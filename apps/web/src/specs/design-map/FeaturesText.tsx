/** The features of the map in words (DGN-4), before the text of the whole system or of a part: each part with those that live on it, and those that stand nowhere. */
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { DesignMap, DesignMapBox, MapFeature } from '@nexgile/platform-client'
import { useFilling } from '../components/filling-list'
import { ShellLink } from '../components/parts'
import { featurePath } from '../paths'
import type { At } from './AboutLists'
import { openWords } from './map-feature-words'
import { featuresOn, hasOpen, type MapFeatureIndex } from './map-features'
import { boxesToTick } from './PlaceFeature'

/** A project has up to 1,000 features (BIG-1): the first rows are drawn at once, the others in the next moments. */
function FeatureList({ features, at }: { features: readonly MapFeature[]; at: At }) {
  const { t } = useTranslation()
  const drawn = useFilling(features.length)
  return (
    <ul>
      {features.slice(0, drawn).map((f) => (
        <li key={f.id} data-text-feature={f.id}>
          <ShellLink href={featurePath(at.orgSlug, at.projectKey, f.name)} dir="auto" className="underline underline-offset-2">{f.title}</ShellLink>{' '}
          <span className="map-row-state" data-state={hasOpen(f) ? 'differs' : undefined}>{openWords(t, f)}</span>
        </li>
      ))}
    </ul>
  )
}

export function FeaturesText({ system, part, index, at }: { system: DesignMap; part: DesignMapBox | null; index: MapFeatureIndex; at: At }) {
  const { t } = useTranslation()
  const rows = useMemo(() => boxesToTick(system).flatMap(({ box }) => {
    if (part !== null && box.id !== part.id && box.parent !== part.id) return []
    const features = featuresOn(index, [box.id])
    return features.length > 0 ? [{ box, features }] : []
  }), [system, part, index])
  const nowhere = part === null ? index.nowhere : []
  if (rows.length + nowhere.length === 0) return null
  return (
    <section className="map-features-text" aria-labelledby="map-features-text" data-map-features-text={rows.length}>
      <h2 id="map-features-text">{t('specs.designMap.features.text')}</h2>
      <dl>
        {rows.map(({ box, features }) => <div key={box.id} data-text-part={box.id}><dt dir="auto">{box.name}</dt><dd><FeatureList features={features} at={at} /></dd></div>)}
        {nowhere.length > 0 && <div data-text-part=""><dt>{t('specs.designMap.features.nowhere')}</dt><dd><FeatureList features={nowhere} at={at} /></dd></div>}
      </dl>
    </section>
  )
}
