/** What is known of the level that the map shows, on the tab Connections (MAP-2, MAP-3): the differences between text and code, its documents,
    decisions, and what must not be touched. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { DesignMap, DesignMapDifference } from '@nexgile/platform-client'
import { formatList } from '../../format'
import { ShellLink } from '../components/parts'
import { differencePath, openPointPath } from '../paths'
import { documentHref } from './MapTree'

export function MapFacts({ at, level }: { at: { orgSlug: string; projectKey: string }; level: DesignMap }) {
  const { t } = useTranslation()
  const group = (id: string, title: string, rows: ReactNode[]) => rows.length > 0 && (
    <section key={id} aria-labelledby={`map-facts-${id}`} className="map-facts" data-map-facts={id}>
      <h2 id={`map-facts-${id}`}>{title}</h2>
      <ul>{rows}</ul>
    </section>
  )
  const documentRow = (document: DesignMap['documents'][number], fact: string | null) => {
    const href = documentHref(at, document)
    return <li key={document.id}>{href ? <ShellLink href={href} dir="auto">{document.title}</ShellLink> : <span dir="auto">{document.title}</span>}{fact !== null && <span className="map-facts-fact">{fact}</span>}</li>
  }
  const names = new Map(level.boxes.map((b) => [b.id, b.name]))
  const differenceRow = (d: DesignMapDifference) => {
    const found = d.boxes.flatMap((id) => names.get(id) ?? [])
    return (
      <li key={d.number}>
        <ShellLink href={differencePath(at.orgSlug, at.projectKey, d.number)} dir="auto" data-map-difference={d.number}>{found.length > 0 ? t('specs.designMap.facts.difference', { number: d.number, names: formatList(found) }) : t('specs.designMap.facts.differenceNowhere', { number: d.number })}</ShellLink>
        <span className="map-facts-fact">{t(d.state === 'decided' ? 'specs.designMap.state.decided' : d.isMine ? 'specs.designMap.facts.waitsForYou' : 'specs.designMap.facts.waits')}</span>
      </li>
    )
  }
  const groups = [
    group('differences', t('specs.designMap.facts.differences'), level.differences.map(differenceRow)),
    group('documents', t('specs.designMap.facts.documents'), level.documents.map((d) => documentRow(d, null))),
    group('marks', t('specs.designMap.tree.marks'), level.marks.map((m) => <li key={m.pointId}><ShellLink href={openPointPath(at.orgSlug, at.projectKey, m.number)} dir="auto">{m.title}</ShellLink>{m.why && <span className="map-facts-fact" dir="auto">{m.why}</span>}</li>)),
    group('decisions', t('specs.designMap.tree.decisions'), level.decisions.map((d) => documentRow(d.document, d.status))),
    group('features', t('specs.designMap.tree.features'), level.features.map((f) => documentRow({ ...f.document, title: f.feature }, null))),
  ].filter(Boolean)
  return groups.length > 0 ? <>{groups}</> : <p className="text-muted-foreground">{t(level.boxes.length > 0 ? 'specs.designMap.facts.none' : 'specs.designMap.facts.empty')}</p>
}
