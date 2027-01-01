/**
 * The page of a scan or a photo on which a part of a document stands, with a frame around it (`knowledge_bases.document_place`): around the words that say a
 * sentence of an answer, or around the whole part. Whoever changes the documents gets from here to where the page is put right.
 */
import { useId, useState } from 'react'
import { addressOf, ApiError } from '../api/client.ts'
import { areaPath } from '../state/address.ts'
import { useAnswer, useConsole, useTexts } from '../state/console.tsx'
import { Button } from '../ui/Button.tsx'
import { ErrorNotice } from '../ui/ErrorNotice.tsx'
import { LinkButton } from '../ui/Link.tsx'
import { Notice } from '../ui/Notice.tsx'
import { visible } from '../ui/outside.ts'
import { Waiting } from '../ui/Page.tsx'
import { Mark, textOf, turnOf } from './Paper.tsx'
import { boxAround, boxOfPage } from './recognised.ts'

export interface PlaceOnPageProps {
  area: string
  base: string
  /** `version` null: the one that answers now. */
  document: { name: string; title: string; version: number | null }
  /** The number of the part in the document, from 1. */
  part: number
  /** Only these words of it, as `wordsAsked` writes them. */
  words: string | null
}

/** Of the page, counted by its dots. */
const MOST_OF_PAGE = 0.6

export function PlaceOnPage({ area, base, document: { name, title, version }, part, words }: PlaceOnPageProps) {
  const { t } = useTexts()
  const { address } = useConsole()
  const [isWhole, setWhole] = useState(false)
  const [state, setState] = useState<'comes' | 'here' | 'broken'>('comes')
  const id = useId()
  const { data, error, isLost } = useAnswer('knowledge_bases.document_place', { params: { area, base }, query: { name, part, ...(version !== null && { version }), ...(words !== null && { at: words }) } })
  if (error) return error instanceof ApiError && error.code === 'not_found' ? <Notice>{t('onPaper.none')}</Notice> : <ErrorNotice error={error} />
  if (!data) return <Waiting isLost={isLost} />
  const { file, page, places, view } = data
  if (view === null || view.width === 0) return <Notice>{t('onPaper.none')}</Notice>
  if (state === 'broken')
    return (
      <Notice kind="bad" title={t('paper.page.broken')}>
        <Button className="mt-2" onClick={() => setState('comes')}>
          {t('shell.again')}
        </Button>
      </Notice>
    )
  // a frame around nearly all of the page says nothing
  const isAll = places.length === 1 && places[0]!.w * places[0]!.h >= MOST_OF_PAGE * view.width * view.height
  const marked = isAll ? [] : places
  const label = t(marked.length === 0 ? 'onPaper.label.unknown' : 'onPaper.label', { page, title: visible(title) })
  const picture = address.base + addressOf('files.page_picture', { area, file, page })
  const toPage = areaPath(area, 'file', file, String(page))
  const isPart = marked.length > 0 && !isWhole
  return (
    <figure aria-labelledby={id} className="m-0">
      {state === 'comes' && <Waiting label={t('paper.page.comes')} />}
      <div className={state === 'comes' ? 'h-0 overflow-hidden' : 'paper overflow-hidden rounded-lg border bg-sunken'}>
        <svg role="img" aria-label={label} viewBox={textOf(isPart ? boxAround(view, marked) : boxOfPage(view))} className="mx-auto block max-h-[75vh] w-full">
          <g transform={turnOf(view)}>
            <image href={picture} width={view.width} height={view.height} preserveAspectRatio="none" onLoad={() => setState('here')} onError={() => setState('broken')} />
            {marked.map(({ x, y, w, h }, index) => (
              <Mark key={index} word={{ number: index + 1, x, y, w, h }} angle={view.angle} look="chosen" gap={Math.min(h * 0.35, view.height * 0.008)} />
            ))}
          </g>
        </svg>
      </div>
      <figcaption id={id} className="mt-2 text-label text-secondary">
        {t(isAll ? 'onPaper.all' : marked.length === 0 ? 'onPaper.changed' : 'onPaper.marked', { page })}
      </figcaption>
      <div className="mt-2 flex flex-wrap gap-2">
        {marked.length > 0 && (
          <Button aria-pressed={isWhole} onClick={() => setWhole(!isWhole)}>
            {t('onPaper.whole')}
          </Button>
        )}
        {address.leadsTo(toPage) !== null && <LinkButton to={toPage}>{t(view.mayCorrect ? 'onPaper.correct' : 'onPaper.open')}</LinkButton>}
      </div>
    </figure>
  )
}
