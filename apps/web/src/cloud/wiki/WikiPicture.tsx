/** A picture on a wiki's page: boxes and arrows. A chain is a row of boxes; anything else is drawn as a diagram. What it shows can be read in words too, with its lines. */
import { Suspense } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight } from 'lucide-react'
import type { WikiBlock, WikiLines } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { lazyPart } from '@nexgile/ui/lazy-part'
import { FOCUS, LINK } from '../looks'
import { LineLinks } from './LineLinks'
import { flowchartOf, rowOf, wholeLinesWord } from './shape'

const Drawing = lazyPart(() => import('./WikiDrawing'))
type Picture = Extract<WikiBlock, { type: 'picture' }>
const BOX = 'inline-flex min-h-9 max-w-full items-center rounded-xl border border-[color:var(--border-control)] bg-raised px-3.5 py-1.5 text-label wrap-anywhere'

function Row({ picture, row, lines }: { picture: Picture; row: readonly number[]; lines: readonly WikiLines[] }) {
  return (
    <ol role="list" className="flex flex-wrap items-center justify-center gap-x-2 gap-y-2.5 py-1" data-picture="row">
      {row.map((place, n) => {
        const box = picture.boxes[place]!
        const shown = box.lines.map((at) => lines[at]).find((one) => one?.url)
        const label = n > 0 ? picture.arrows.find(({ from, to }) => from === row[n - 1] && to === place)?.label : ''
        return (
          <li key={place} className="inline-flex max-w-full items-center gap-2">
            {n > 0 && <span className="inline-flex shrink-0 items-center gap-1 text-label-sm text-secondary">{label && <span className="max-w-40 wrap-anywhere">{written(label)}</span>}<ChevronRight aria-hidden="true" className="size-3.5 rtl:rotate-180" /></span>}
            {shown ? <a href={shown.url!} target="_blank" rel="noreferrer" title={written(wholeLinesWord(shown))} dir="auto" className={`${BOX} hover:border-accent hover:text-accent ${FOCUS}`}>{written(box.name)}</a> : <span dir="auto" className={BOX}>{written(box.name)}</span>}
          </li>
        )
      })}
    </ol>
  )
}

export function WikiPicture({ picture, lines }: { picture: Picture; lines: readonly WikiLines[] }) {
  const { t } = useTranslation()
  const row = rowOf(picture)
  const nameOf = (place: number) => written(picture.boxes[place]?.name ?? '')
  const arrows = picture.arrows.filter(({ from, to }) => picture.boxes[from] && picture.boxes[to])
  const alone = picture.boxes.filter((box, place) => box.lines.length > 0 || !arrows.some(({ from, to }) => from === place || to === place))
  const says = arrows.map(({ from, to, label }) => (label ? t('web.wiki.picture.arrowWith', { from: nameOf(from), to: nameOf(to), label: written(label) }) : t('web.wiki.picture.arrow', { from: nameOf(from), to: nameOf(to) })))
  const hasLines = [...arrows, ...picture.boxes].some((one) => one.lines.length > 0)
  if (picture.boxes.length === 0) return null
  return (
    <figure className="flex min-w-0 flex-col gap-1.5">
      {row ? <Row picture={picture} row={row} lines={lines} /> : (
        <div tabIndex={0} role="group" aria-label={t('web.wiki.picture.label')} className={`max-w-full overflow-x-auto rounded-lg border border-border bg-background ${FOCUS}`} data-picture="drawing">
          <Suspense fallback={<div className="h-40" />}><Drawing code={flowchartOf(picture)} label={says.join('. ') || t('web.wiki.picture.label')} /></Suspense>
        </div>
      )}
      {(hasLines || !row) && (
        <details className="min-w-0">
          <summary className={`${LINK} inline-flex min-h-6 cursor-pointer items-center`} data-picture-words="">{t(row ? 'web.wiki.picture.lines' : 'web.wiki.picture.inWords')}</summary>
          <ul className="mt-1 flex list-disc flex-col gap-1 ps-5 text-label">
            {arrows.map((arrow, n) => <li key={`arrow-${n}`} dir="auto" className="wrap-anywhere">{says[n]} <LineLinks places={arrow.lines} lines={lines} /></li>)}
            {alone.map((box, n) => <li key={`box-${n}`} dir="auto" className="wrap-anywhere">{written(box.name)} <LineLinks places={box.lines} lines={lines} /></li>)}
          </ul>
        </details>
      )}
    </figure>
  )
}
