/**
 * "Do not touch" where a piece of the design is read (MAP-5): on its page beside the map, in its document, at a component. Each with why, who
 * found it, where it is in the code as far as the reader may open it, and the way to its own page. It is read from the entries, so it goes with them.
 */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleAlert } from 'lucide-react'
import type { DesignMark } from '@nexgile/platform-client'
import { serverNow } from '../../server-clock'
import { ShellLink } from '../components/parts'
import { placeWords } from '../open-points/places'
import { differencePath, openPointPath } from '../paths'
import { foundWords, inTurn, standingWords, type Mark } from './mark-words'
import './do-not-touch.css'

export interface MarksBlockProps {
  at: { orgSlug: string; projectKey: string }
  marks: ReadonlyArray<Mark & Partial<Pick<DesignMark, 'places' | 'hasHiddenPlaces'>>>
  mayDecide: boolean
  /** The level of its heading: where it stands among those of the page. Null: what stands around it names it already. */
  heading?: 'h2' | 'h3' | 'h4' | null
}

export function MarksBlock({ at, marks, mayDecide, heading: Heading = 'h3' }: MarksBlockProps) {
  const { t } = useTranslation()
  const id = useId()
  if (marks.length === 0) return null
  const now = serverNow()
  return (
    <section className="marks-block" {...(Heading ? { 'aria-labelledby': id } : { 'aria-label': t('specs.doNotTouch.title') })} data-marks-block={marks.length}>
      {Heading && <Heading id={id} className="marks-block-title"><CircleAlert aria-hidden="true" className="mark-sign" />{t('specs.doNotTouch.title')}</Heading>}
      <ul>
        {inTurn(marks).map((mark) => {
          const { places = [], hasHiddenPlaces = false } = mark
          return (
            <li key={mark.pointId} data-mark={mark.number}>
              <p className="marks-block-name" dir="auto" id={`${id}-${mark.number}`}>{mark.title}</p>
              {mark.why && <p dir="auto">{mark.why}</p>}
              {places.length > 0 && (
                <ul className="marks-block-places">
                  {places.map((place) => (
                    <li key={`${place.repository} ${place.path} ${place.lineFrom}`} data-mark-place={place.path}>
                      <code dir="ltr" title={place.repository}>{placeWords(place, t)}</code>{place.isGone && <> {t('specs.doNotTouch.placeGone')}</>}
                    </li>
                  ))}
                </ul>
              )}
              {hasHiddenPlaces && <p className="marks-block-fact" data-mark-hidden="">{t(places.length > 0 ? 'specs.doNotTouch.alsoHidden' : 'specs.doNotTouch.hidden')}</p>}
              <p className="marks-block-fact">{[...standingWords(t, mark), foundWords(t, mark, now)].join(' ')}</p>
              <p className="marks-block-ways" data-print-hide="">
                <ShellLink href={openPointPath(at.orgSlug, at.projectKey, mark.number)} aria-describedby={`${id}-${mark.number}`} data-mark-why="">{t('specs.designMap.line.why')}</ShellLink>
                {mark.difference !== null && <ShellLink href={differencePath(at.orgSlug, at.projectKey, mark.difference)} aria-describedby={`${id}-${mark.number}`} data-mark-difference={mark.difference}>{t(mayDecide ? 'specs.designMap.line.decide' : 'specs.designMap.line.read')}</ShellLink>}
              </p>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
