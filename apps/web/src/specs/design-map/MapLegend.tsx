/**
 * What the boxes of the map say (MAP-3): the switch Features (DGN-4), State, Work, Tests, Changes, one at a time, and under it what the words that stand on the
 * map now mean. It stands under the picture and over the list, and without the switch on paper. On a phone the list begins at the top:
 * the switch is in the foot of the page (`MapSwitch`), and what the words mean stands under the list.
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { DesignMap } from '@nexgile/platform-client'
import { formatDate } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { ShellLink } from '../components/parts'
import { legendOf, SHOW_KEYS } from './map-states'
import { MAP_SHOWS } from './map-address'
import type { MapShow, ShownMap } from './map-model'

export interface MapLegendProps {
  map: ShownMap
  /** What this project has of these. */
  shows: readonly MapShow[]
  onShow(show: MapShow): void
  /** The release that the boxes are compared with. */
  release: DesignMap['release']
  /** What was asked for is not here yet; `failed`: and could not be read. */
  waits: 'reading' | 'failed' | null
  onRetry(): void
  releases: string
  /** The switch stands somewhere else. */
  isBare?: boolean
}

export function MapSwitch({ show, shows, onShow }: { show: MapShow } & Pick<MapLegendProps, 'shows' | 'onShow'>) {
  const { t } = useTranslation()
  return (
    <div className="map-switch" role="group" aria-label={t('specs.designMap.show.label')} data-print-hide="">
      {MAP_SHOWS.filter((one) => shows.includes(one)).map((one) => <button key={one} type="button" aria-pressed={show === one} onClick={() => one !== show && onShow(one)} data-map-show={one}>{t(SHOW_KEYS[one])}</button>)}
    </div>
  )
}

export function MapLegend({ map, shows, onShow, release, waits, onRetry, releases, isBare = false }: MapLegendProps) {
  const { t } = useTranslation()
  const { show } = map.about
  let says: ReactNode
  if (waits === 'reading') says = <p role="status" data-map-reading="">{t('specs.designMap.legend.reading')}</p>
  else if (waits === 'failed') says = <p role="alert" data-map-not-read="">{t('specs.designMap.legend.notRead')} <SecondaryButton className="map-legend-button" onClick={onRetry} data-map-retry="">{t('specs.project.retry')}</SecondaryButton></p>
  else says = (
    <>
      {show === 'changes' && !map.about.failed.includes('changes') && (release
        ? <p data-map-since={release.id}>{t('specs.designMap.changes.since', { release: release.name, date: formatDate(release.at) })}</p>
        : <p data-map-since="">{t('specs.designMap.changes.noRelease')} <ShellLink href={releases} className="underline underline-offset-2">{t('specs.designMap.changes.releases')}</ShellLink></p>)}
      <Meanings map={map} release={release} />
    </>
  )
  return (
    <section className="map-legend" aria-label={t('specs.designMap.show.label')} data-map-legend={show} data-print-hide="">
      {!isBare && <MapSwitch show={show} shows={shows} onShow={onShow} />}
      <div className="map-legend-says">{says}</div>
    </section>
  )
}

export function Meanings({ map, release }: Pick<MapLegendProps, 'map' | 'release'>) {
  const { t } = useTranslation()
  const entries = legendOf(t, map, release)
  return entries.length > 0 && (
    <dl aria-label={t('specs.designMap.legend.label')} className="map-meanings">
      {entries.map(({ is, words, means }) => (
        <div key={words} data-map-means={is}>
          <dt><span aria-hidden="true" className="map-swatch" data-state={is} />{words}</dt>
          <dd>{means}</dd>
        </div>
      ))}
    </dl>
  )
}
