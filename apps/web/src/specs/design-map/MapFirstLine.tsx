/**
 * The line at the lower end of the map (MAP-3): what is most important on this level, with its button, and after it the rest of what must not be
 * touched here (MAP-5), one at a time. A difference between text and code has its question from its own page, which knows what the reader may see;
 * the map itself only knows that there is one.
 */
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronLeft, ChevronRight, CircleAlert, FileQuestion, GitCompare, type LucideIcon } from 'lucide-react'
import type { DesignMap, DesignMapMark, SpecProjectDetail } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PRIMARY_BUTTON_CLASS, SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { ShellLink } from '../components/parts'
import { openSheet } from '../components/sheet-address'
import { sideValues } from '../differences/side-words'
import { useDifference } from '../differences/useDifference'
import { foundWords, standingWords } from '../do-not-touch/mark-words'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { differencePath, openPointPath } from '../paths'
import { projectAllows } from '../permissions'
import { boxSheet } from './map-address'
import { lineId, linesOf, type MapFirst } from './map-first'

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
  const [chosen, setChosen] = useState<string | null>(null)
  const lines = linesOf(level)
  // on another level, or when it was dealt with: the first
  const n = Math.max(0, lines.findIndex((line) => lineId(line) === chosen))
  const shown = lines[n] ?? null
  const mark = shown === null || shown.is === 'missing' ? null : shown.mark
  const number = shown?.is === 'difference' ? shown.number : (mark?.difference ?? null)
  const { difference, problem } = useDifference(client, orgId, project.id, number)
  if (!shown) return null
  const more = shown.is === 'difference' && shown.more > 0 && <span data-map-first-more={shown.more}>{t('specs.designMap.line.more', { count: shown.more })}</span>
  const why = (one: DesignMapMark) => <ShellLink href={openPointPath(at.orgSlug, at.projectKey, one.number)} className={SECONDARY_BUTTON_CLASS} data-map-first-why={one.number}>{t('specs.designMap.line.why')}</ShellLink>
  const mayDecide = difference ? difference.may.codeWrong || difference.may.textWrong || difference.may.notADifference || difference.may.ask : !problem && projectAllows(project, 'document.edit')
  const decide = number !== null && <ShellLink href={differencePath(at.orgSlug, at.projectKey, number)} className={mayDecide ? PRIMARY_BUTTON_CLASS : SECONDARY_BUTTON_CLASS} data-map-first-decide={number}>{t(mayDecide ? 'specs.designMap.line.decide' : 'specs.designMap.line.read')}</ShellLink>
  // which side says what: "The design: midnight · The code: 03:10"
  const values = difference ? sideValues(difference, t) : []
  const sides = values.length > 0 && <span dir="auto" data-map-first-sides="">{values.join(' · ')}</span>
  let line: { title: string; says: ReactNode; facts: ReactNode; buttons: ReactNode }
  if (mark) line = {
    title: t('specs.designMap.line.touch', { title: mark.title }),
    says: mark.why || sides,
    facts: <>{mark.why && sides && <>{sides}<br /></>}<span>{[...standingWords(t, mark), foundWords(t, mark, serverNow())].join(' ')}</span> {more}</>,
    buttons: <>{why(mark)}{decide}</>,
  }
  else if (shown.is === 'missing') {
    const { box } = shown
    line = {
      title: t('specs.designMap.line.missing', { name: box.name, count: box.missing }),
      says: box.line,
      facts: null,
      buttons: <SecondaryButton onClick={(event) => openSheet(boxSheet(box.id, 'code'), { from: event.currentTarget })} data-map-first-look={box.id}>{t('specs.designMap.line.look')}</SecondaryButton>,
    }
  } else line = {
    title: shown.is === 'difference' && shown.box ? t('specs.designMap.line.difference', { name: shown.box.name }) : t('specs.designMap.line.differenceNowhere'),
    says: difference && <span data-map-first-question="">{difference.question}</span>,
    facts: (sides || more) && <>{sides} {more}</>,
    buttons: decide,
  }
  const Icon = mark ? ICONS.mark : ICONS[shown.is]
  const step = (by: number) => setChosen(lineId(lines[(n + by + lines.length) % lines.length]!))
  return (
    <section className="map-first" aria-label={t('specs.designMap.line.label')} data-map-first={shown.is} data-map-first-count={lines.length} data-print-hide="">
      <Icon aria-hidden="true" />
      <div aria-live={lines.length > 1 ? 'polite' : undefined}>
        <h2 dir="auto" title={line.title}>{line.title}</h2>
        {line.says && <p dir="auto" className="map-first-says">{line.says}</p>}
        {line.facts && <p>{line.facts}</p>}
      </div>
      <div className="map-first-buttons">
        {lines.length > 1 && (
          <div className="map-first-steps" role="group" aria-label={t('specs.designMap.line.steps')}>
            <button type="button" onClick={() => step(-1)} aria-label={t('specs.designMap.line.previous')} title={t('specs.designMap.line.previous')} data-map-first-step="previous"><ChevronLeft aria-hidden="true" className="rtl:-scale-x-100" /></button>
            <span>{t('specs.designMap.line.nth', { n: formatNumber(n + 1), count: formatNumber(lines.length) })}</span>
            <button type="button" onClick={() => step(1)} aria-label={t('specs.designMap.line.next')} title={t('specs.designMap.line.next')} data-map-first-step="next"><ChevronRight aria-hidden="true" className="rtl:-scale-x-100" /></button>
          </div>
        )}
        {line.buttons}
      </div>
    </section>
  )
}
