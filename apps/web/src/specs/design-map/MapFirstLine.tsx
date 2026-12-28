/**
 * The line at the lower end of the map (MAP-3): what is most important on this level, with its button. A difference between text and code has its
 * question from its own page, which knows what the reader may see; the map itself only knows that there is one.
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleAlert, FileQuestion, GitCompare, type LucideIcon } from 'lucide-react'
import type { DesignMap, DesignMapMark, SpecProjectDetail } from '@nexgile/platform-client'
import { formatDate } from '../../format'
import { PRIMARY_BUTTON_CLASS, SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { ShellLink } from '../components/parts'
import { openSheet } from '../components/sheet-address'
import { useDifference } from '../differences/useDifference'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { differencePath, openPointPath } from '../paths'
import { projectAllows } from '../permissions'
import { boxSheet } from './map-address'
import { firstOf, type MapFirst } from './map-first'

const ICONS: Readonly<Record<MapFirst['is'], LucideIcon>> = { difference: GitCompare, missing: FileQuestion, mark: CircleAlert }

export interface MapFirstLineProps {
  orgId: string
  at: { orgSlug: string; projectKey: string }
  project: SpecProjectDetail
  client: SpecsClient
  level: DesignMap
}

export function MapFirstLine({ orgId, at, project, client, level }: MapFirstLineProps) {
  const { t } = useTranslation()
  const first = firstOf(level)
  const { difference, problem } = useDifference(client, orgId, project.id, first?.is === 'difference' ? first.number : null)
  if (!first) return null
  const why = (mark: DesignMapMark) => <ShellLink href={openPointPath(at.orgSlug, at.projectKey, mark.number)} className={SECONDARY_BUTTON_CLASS} data-map-first-why={mark.number}>{t('specs.designMap.line.why')}</ShellLink>
  const found = (mark: DesignMapMark) => t(mark.by ? 'specs.designMap.line.foundBy' : 'specs.designMap.line.found', { name: mark.by, date: formatDate(mark.at) })
  const touch = (mark: DesignMapMark, more: ReactNode = null) => ({ title: t('specs.designMap.line.touch', { title: mark.title }), says: <>{mark.why && <span dir="auto">{mark.why}</span>} <span>{found(mark)}</span> {more}</> })
  let line: { title: string; says: ReactNode; buttons: ReactNode }
  if (first.is === 'mark') line = { ...touch(first.mark), buttons: why(first.mark) }
  else if (first.is === 'missing') {
    const { box } = first
    line = {
      title: t('specs.designMap.line.missing', { name: box.name, count: box.missing }),
      says: box.line && <span dir="auto">{box.line}</span>,
      buttons: <SecondaryButton onClick={(event) => openSheet(boxSheet(box.id, 'code'), { from: event.currentTarget })} data-map-first-look={box.id}>{t('specs.designMap.line.look')}</SecondaryButton>,
    }
  } else {
    const more = first.more > 0 && <span data-map-first-more={first.more}>{t('specs.designMap.line.more', { count: first.more })}</span>
    const own = first.mark ? touch(first.mark, more) : { title: first.box ? t('specs.designMap.line.difference', { name: first.box.name }) : t('specs.designMap.line.differenceNowhere'), says: <>{difference && <span dir="auto" data-map-first-question="">{difference.question}</span>} {more}</> }
    const mayDecide = difference ? difference.may.codeWrong || difference.may.textWrong || difference.may.notADifference || difference.may.ask : !problem && projectAllows(project, 'document.edit')
    line = {
      ...own,
      buttons: (
        <>
          {first.mark && why(first.mark)}
          <ShellLink href={differencePath(at.orgSlug, at.projectKey, first.number)} className={mayDecide ? PRIMARY_BUTTON_CLASS : SECONDARY_BUTTON_CLASS} data-map-first-decide={first.number}>{t(mayDecide ? 'specs.designMap.line.decide' : 'specs.designMap.line.read')}</ShellLink>
        </>
      ),
    }
  }
  const Icon = first.is === 'difference' && first.mark ? ICONS.mark : ICONS[first.is]
  return (
    <section className="map-first" aria-label={t('specs.designMap.line.label')} data-map-first={first.is} data-print-hide="">
      <Icon aria-hidden="true" />
      <div>
        <h2 dir="auto">{line.title}</h2>
        <p>{line.says}</p>
      </div>
      <div className="map-first-buttons">{line.buttons}</div>
    </section>
  )
}
