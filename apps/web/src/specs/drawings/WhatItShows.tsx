/**
 * What it shows (KNW-5): the criteria that the parts of the drawing carry, in their words, so that nobody has to see the drawing to know
 * them. A press marks the parts, and a press on a part marks its criterion here. What no part shows is named, and the agent can add it.
 */
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { DrawingDetail, DrawingVersion } from '@nexgile/platform-client'
import { formatList } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { criteriaOf } from './model'

/** So many of the missing are named; the others are a number. */
const NAMED = 8

export function WhatItShows({ drawing, version, drawn, marked, away, onShow, onAdd }: {
  drawing: DrawingDetail
  version: DrawingVersion
  /** The requirement or document, as it is called. */
  drawn: string | null
  marked: string | null
  away: string | null
  onShow(criterion: string): void
  onAdd: ((ids: readonly string[], from: Element) => void) | null
}) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const { shown, missing } = criteriaOf(drawing, version)
  const list = useRef<HTMLUListElement>(null)
  // pressed in the drawing: its card comes into sight, and the focus stays in the drawing
  useEffect(() => {
    if (marked !== null) list.current?.querySelector(`[data-drawing-criterion="${CSS.escape(marked)}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [marked])
  if (drawing.document === null) return null
  const names = missing.slice(0, NAMED).map((c) => c.id)
  const left = missing.length - names.length
  return (
    <section aria-labelledby="drawing-shows" className="drawing-part" data-drawing-shows={shown.length}>
      <h2 id="drawing-shows" className="text-label font-semibold">{t('specs.drawings.shows.title')}</h2>
      {drawing.criteria.length === 0 && <p className="text-label-sm text-foreground/70">{t('specs.drawings.shows.noCriteria')}</p>}
      {drawing.criteria.length > 0 && shown.length === 0 && <p className="text-label-sm text-foreground/70">{t('specs.drawings.shows.none')}</p>}
      {shown.length > 0 && (
        <ul ref={list} className="flex min-w-0 flex-col gap-2">
          {shown.map(({ id, text }) => (
            <li key={id} className="min-w-0">
              <button type="button" aria-pressed={marked === id} className="drawing-card" onClick={() => onShow(id)} data-drawing-criterion={id}>
                <span className="text-label-sm text-foreground/70">{drawing.requirement === null ? `${drawn} ${id}` : `${drawing.document!.title} ${id}`}</span>
                <span className="text-label-sm wrap-anywhere">{text}</span>
              </button>
              {marked === id && away === id && <p role="status" className="pt-1 text-label-sm text-foreground/70" data-drawing-away="">{t('specs.drawings.shows.hidden')}</p>}
            </li>
          ))}
        </ul>
      )}
      {missing.length > 0 && (
        <div className="drawing-card" data-tone="missing" data-drawing-missing={missing.length}>
          <p className="text-label-sm font-semibold wrap-anywhere">
            {t('specs.drawings.shows.missing', { count: missing.length, criteria: formatList(left > 0 ? [...names, t('specs.drawings.shows.more', { count: left })] : names, { locale }) })}
          </p>
          {onAdd && <SecondaryButton className="self-start pointer-coarse:min-h-11" onClick={(event) => onAdd(missing.map((c) => c.id), event.currentTarget)} data-drawing-add="">{t('specs.drawings.shows.add', { count: missing.length })}</SecondaryButton>}
        </div>
      )}
    </section>
  )
}
