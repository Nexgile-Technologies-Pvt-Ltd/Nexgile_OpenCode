/** The way to the page of a connected database, for who looks after them. It opens beside, because a form with words in it can be open here. */
import { LINK } from '../cloud/looks'
import { useMapText } from '../studio/ontology/map-text'
import { sourceOf, useSources } from './sources'

export function ToDatabase({ source }: { source: string }) {
  const t = useMapText()
  const { all, databasePath } = useSources()
  const connectionId = sourceOf(all, source)?.ways?.find((way) => way.connectionId)?.connectionId
  if (!connectionId || !databasePath) return null
  return <a href={databasePath(connectionId)} target="_blank" rel="noreferrer noopener" className={`${LINK} whitespace-nowrap`} data-to-database={source}>{t('companyMap.sources.change.ofCoworkGo')}</a>
}
