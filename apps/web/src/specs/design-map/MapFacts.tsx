/** What is known of the level that the map shows, on the tab Connections (MAP-2): its documents, decisions, and what must not be touched. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { DesignMap } from '@nexgile/platform-client'
import { ShellLink } from '../components/parts'
import { openPointPath } from '../paths'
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
  const groups = [
    group('documents', t('specs.designMap.facts.documents'), level.documents.map((d) => documentRow(d, null))),
    group('marks', t('specs.designMap.tree.marks'), level.marks.map((m) => <li key={m.pointId}><ShellLink href={openPointPath(at.orgSlug, at.projectKey, m.number)} dir="auto">{m.title}</ShellLink>{m.why && <span className="map-facts-fact" dir="auto">{m.why}</span>}</li>)),
    group('decisions', t('specs.designMap.tree.decisions'), level.decisions.map((d) => documentRow(d.document, d.status))),
    group('features', t('specs.designMap.tree.features'), level.features.map((f) => documentRow({ ...f.document, title: f.feature }, null))),
  ].filter(Boolean)
  return groups.length > 0 ? <>{groups}</> : <p className="text-muted-foreground">{t(level.boxes.length > 0 ? 'specs.designMap.facts.none' : 'specs.designMap.facts.empty')}</p>
}
